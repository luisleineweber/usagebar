//! Read-only forecasts for one provider instance. See docs/forecast.md.
use crate::usage_storage::{
    Error, Freshness, Observation, ProviderInstanceRef, Reading, Source, Store,
};
use serde::Serialize;
use time::{OffsetDateTime, format_description::well_known::Rfc3339};

#[cfg(test)]
mod tests;

#[derive(Clone, Copy)]
pub enum Policy {
    Fixed,
    Rolling,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Reason {
    InsufficientHistory,
    Stale,
    NoLimit,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Confidence {
    Low,
    Medium,
    High,
}

#[derive(Debug, Serialize)]
#[serde(
    tag = "state",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Forecast {
    Unavailable {
        reason: Reason,
    },
    Estimated {
        confidence: Confidence,
        exhaustion_at_ms: Option<i64>,
        runtime_ms: Option<i64>,
        projected_at_reset: Option<f64>,
        sustainable_per_hour: Option<f64>,
        at_risk_before_reset: Option<bool>,
    },
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub window_id: String,
    pub remaining: Option<f64>,
    pub warning_percent: Option<u8>,
    pub current_per_hour: Option<f64>,
    pub recent_per_hour: Option<f64>,
    pub historical_per_hour: Option<f64>,
    pub forecast: Forecast,
}

/// Earliest supported exhaustion. Ties follow input order.
pub fn limiting(reports: &[Report]) -> Option<&Report> {
    reports
        .iter()
        .filter_map(|report| match report.forecast {
            Forecast::Estimated {
                exhaustion_at_ms: Some(at),
                ..
            } => Some((at, report)),
            _ => None,
        })
        .min_by_key(|(at, _)| *at)
        .map(|(_, report)| report)
}

const HOUR: i64 = 3_600_000;
type Point = (i64, f64);

fn rate((start, a): Point, (end, b): Point) -> Option<f64> {
    let value = (b - a) / (end - start) as f64 * HOUR as f64;
    value.is_finite().then_some(value)
}

/// Caller supplies the provider's window policy and maximum evidence age.
pub fn read(
    store: &Store,
    instance: &ProviderInstanceRef,
    id: &str,
    policy: Policy,
    now: i64,
    max_age_ms: i64,
) -> Result<Report, Error> {
    if now < 0 || now == i64::MAX || max_age_ms < 0 || id.trim().is_empty() {
        return Err(Error::Invalid("invalid forecast query"));
    }
    let mut latest = None;
    store.history(
        instance,
        id,
        (now - max_age_ms).max(0)..now + 1,
        None,
        |sample| {
            if sample.source == Source::Provider {
                latest = Some(sample);
            }
        },
    )?;
    let mut report = Report {
        window_id: id.into(),
        remaining: None,
        warning_percent: None,
        current_per_hour: None,
        recent_per_hour: None,
        historical_per_hour: None,
        forecast: Forecast::Unavailable {
            reason: Reason::InsufficientHistory,
        },
    };
    let Some(latest) = latest else {
        return Ok(report);
    };
    if latest.freshness != Freshness::Fresh {
        report.forecast = Forecast::Unavailable {
            reason: Reason::Stale,
        };
        return Ok(report);
    }
    let at = latest.observed_at_ms;
    let window = &latest.windows[0];
    let Reading::Known {
        used,
        limit,
        format,
    } = &window.reading
    else {
        return Ok(report);
    };
    let used = *used;
    let Some(limit) = limit.filter(|l| *l > 0.0 && l.is_finite()) else {
        report.forecast = Forecast::Unavailable {
            reason: Reason::NoLimit,
        };
        return Ok(report);
    };
    if !used.is_finite() || used < 0.0 {
        return Ok(report);
    }
    let remaining = (limit - used).max(0.0);
    report.remaining = Some(remaining);
    report.warning_percent = [95, 85, 70]
        .into_iter()
        .find(|p| used / limit >= f64::from(*p) / 100.0);
    let fixed = matches!(policy, Policy::Fixed);
    if remaining == 0.0 {
        report.forecast = Forecast::Estimated {
            confidence: Confidence::High,
            exhaustion_at_ms: Some(at),
            runtime_ms: Some(0),
            projected_at_reset: None,
            sustainable_per_hour: None,
            at_risk_before_reset: None,
        };
    }
    let reset = window.resets_at.as_deref().and_then(|iso| {
        OffsetDateTime::parse(iso, &Rfc3339)
            .ok()
            .map(|t| (t.unix_timestamp_nanos() / 1_000_000) as i64)
    });
    if fixed && reset.is_some_and(|end| end <= now) {
        report.remaining = None;
        report.warning_percent = None;
        report.forecast = Forecast::Unavailable {
            reason: Reason::Stale,
        };
        return Ok(report);
    }
    let Some(duration) = window.period_duration_ms.filter(|d| *d > 0) else {
        return Ok(report);
    };
    let end = if fixed {
        let Some(end) = reset else { return Ok(report) };
        end
    } else {
        at
    };
    let start = end - duration;
    if at < start {
        return Ok(Report {
            remaining: None,
            warning_percent: None,
            forecast: Forecast::Unavailable {
                reason: Reason::InsufficientHistory,
            },
            ..report
        });
    }
    let mut first = None;
    let mut previous = None;
    let mut recent = None;
    store.history(
        instance,
        id,
        start.max(0)..at,
        None,
        |sample: Observation| {
            if sample.source != Source::Provider || sample.freshness != Freshness::Fresh {
                return;
            }
            let w = &sample.windows[0];
            let t = sample.observed_at_ms;
            let point = match &w.reading {
                Reading::Known {
                    used: value,
                    limit: Some(l),
                    format: unit,
                } if w.resets_at == window.resets_at
                    && w.period_duration_ms == Some(duration)
                    && *l == limit
                    && unit == format
                    && *value >= 0.0
                    && *value <= used =>
                {
                    Some((t, *value))
                }
                _ => None,
            };
            if point.is_none() || previous.zip(point).is_some_and(|((_, a), (_, b))| a > b) {
                first = None;
                recent = None;
            }
            previous = point;
            first = first.or(point);
            if t >= at - HOUR {
                recent = recent.or(point)
            }
        },
    )?;
    let current = (at, used);
    report.current_per_hour = previous.and_then(|p| rate(p, current));
    report.recent_per_hour = recent.and_then(|p| rate(p, current));
    report.historical_per_hour = first.and_then(|p| rate(p, current));
    if !fixed || remaining == 0.0 || at == start {
        return Ok(report);
    }
    let elapsed = at - start;
    let left = end - at;
    let idle = report.recent_per_hour == Some(0.0);
    if used > 0.0 && elapsed as f64 / (duration as f64) < 0.05 {
        return Ok(report);
    }
    let slope = if idle { 0.0 } else { used / elapsed as f64 };
    let projected = used + slope * left as f64;
    let sustainable = remaining / left as f64 * HOUR as f64;
    if !projected.is_finite() || !sustainable.is_finite() {
        return Ok(report);
    }
    let risk = projected > limit;
    let exhaustion = risk.then(|| at + (remaining / slope).ceil() as i64);
    if exhaustion.is_some_and(|t| t <= now) {
        return Ok(report);
    }
    report.forecast = Forecast::Estimated {
        confidence: if !idle && recent != previous && recent.is_some() {
            Confidence::Medium
        } else {
            Confidence::Low
        },
        exhaustion_at_ms: exhaustion,
        runtime_ms: exhaustion.map(|t| t - now),
        projected_at_reset: Some(projected),
        sustainable_per_hour: Some(sustainable),
        at_risk_before_reset: Some(risk),
    };
    Ok(report)
}
