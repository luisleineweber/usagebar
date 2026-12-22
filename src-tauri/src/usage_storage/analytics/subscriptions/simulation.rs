//! Replays observed quota cycles against another plan's limits.
//! Reports evidence only. It never recommends a plan.

use super::super::super::{Error, Format, Freshness, ProviderInstanceRef, Reading, Source, Store};
use super::super::Cycle;
use super::report::{
    Confidence, Metric, Outcome, PriceStatus, Query, Reason, Span, in_usd, is_stale, local_date,
    monthly, possible_cycles, price_status, window_cycles, window_ids,
};
use super::{Amount, LimitValue, PlanLimit};
use jiff::{Timestamp, civil::Date};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

/// Fewer completed cycles, or less than half of the possible ones, say too little.
const MIN_CYCLES: usize = 3;
const MIN_COVERAGE: f64 = 0.5;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(
    tag = "state",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum LimitImpact {
    Estimated {
        completed_cycles: usize,
        /// Cycles in which observed usage reached the other plan's limit.
        limit_violations: usize,
        /// Cycles that already exhausted the current plan below the other plan's
        /// limit. Their unconstrained demand is unknown.
        unresolved_cycles: usize,
        /// Local days from the first violation of a cycle until its reset.
        affected_days: usize,
        coverage: f64,
        confidence: Confidence,
    },
    InsufficientData {
        completed_cycles: usize,
        possible_cycles: usize,
    },
    Unavailable {
        reason: Reason,
    },
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowImpact {
    pub window_id: String,
    pub impact: LimitImpact,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Assumption {
    UsageStaysTheSame,
    LimitsAppliedRetroactively,
    LastSampleBeforeResetIsLowerBound,
    SuppliedExchangeRate,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Simulation {
    pub subscription_id: String,
    pub alternative_plan_id: String,
    /// Alternative minus current monthly price. Says nothing about suitability.
    pub monthly_price_difference: Metric<Amount>,
    /// Worst window state. Estimated only if every relevant window is.
    pub impact: LimitImpact,
    pub windows: Vec<WindowImpact>,
    pub assumptions: Vec<Assumption>,
}

/// Compare a subscription with another plan of the same provider over the same period.
/// Usage rows are not needed, because only provider quota samples share units with limits.
pub fn simulate_plan(
    store: &Store,
    subscription_id: &str,
    alternative_plan_id: &str,
    q: &Query,
) -> Result<Outcome<Simulation>, Error> {
    for rate in q.rates {
        rate.validate()?;
    }
    let subscription = store.subscription(subscription_id)?;
    let current = store.plan(&subscription.plan_id)?;
    let alternative = store.plan(alternative_plan_id)?;
    if alternative.provider_id != current.provider_id || alternative.id == current.id {
        return Err(Error::Invalid("not an alternative plan"));
    }
    let Some(span) = Span::new(&subscription, q.period, q.now_ms)? else {
        return Ok(Err(Reason::OutsideSubscription));
    };

    let mut assumptions = vec![
        Assumption::UsageStaysTheSame,
        Assumption::LimitsAppliedRetroactively,
        Assumption::LastSampleBeforeResetIsLowerBound,
    ];
    let current_price = |plan_id: &str| {
        let prices = store.prices(plan_id)?;
        match price_status(&prices, span.last, q) {
            PriceStatus::Stale { .. } => Ok(Err(Reason::Stale)),
            _ => monthly(&prices, span.last),
        }
    };
    let old = current_price(&current.id)?;
    let new = current_price(&alternative.id)?;
    let same_currency = matches!((&old, &new), (Ok(a), Ok(b)) if a.currency == b.currency);
    let (old, new) = if same_currency {
        (old, new)
    } else {
        (in_usd(&old, q.rates)?, in_usd(&new, q.rates)?)
    };
    let difference = match (old, new) {
        (Ok(old), Ok(mut new)) => {
            if !same_currency {
                assumptions.push(Assumption::SuppliedExchangeRate);
            }
            new.major = new.major.sub(old.major)?;
            Ok(new.amount()?)
        }
        (Err(reason), _) | (_, Err(reason)) => Err(reason),
    };

    let mut windows = Vec::new();
    let mut days = BTreeSet::new();
    for id in window_ids(q, &[&current, &alternative]) {
        let impact = match usable_limit(alternative.limits.iter().find(|l| l.window_id == id), q) {
            Ok(limit) => replay(store, &subscription.instance, limit, &span, q, &mut days)?,
            Err(reason) => LimitImpact::Unavailable { reason },
        };
        windows.push(WindowImpact {
            window_id: id.to_owned(),
            impact,
        });
    }
    Ok(Ok(Simulation {
        subscription_id: subscription.id,
        alternative_plan_id: alternative.id,
        monthly_price_difference: Metric::known(difference),
        impact: combine(&windows, days.len()),
        windows,
        assumptions,
    }))
}

/// Percentages of different plans have different denominators and never compare.
fn usable_limit<'a>(limit: Option<&'a PlanLimit>, q: &Query) -> Outcome<&'a PlanLimit> {
    let limit = limit.ok_or(Reason::Missing)?;
    match &limit.value {
        LimitValue::Unknown => return Err(Reason::Unknown),
        LimitValue::Unsupported => return Err(Reason::Unsupported),
        LimitValue::Known {
            format: Format::Percent,
            ..
        } => return Err(Reason::NotComparable),
        LimitValue::Known { .. } | LimitValue::Unlimited => (),
    }
    if is_stale(limit.evidence.observed_at_ms, q.now_ms, q.stale_after_ms) {
        return Err(Reason::Stale);
    }
    Ok(limit)
}

fn replay(
    store: &Store,
    instance: &ProviderInstanceRef,
    limit: &PlanLimit,
    span: &Span,
    q: &Query,
    all_days: &mut BTreeSet<Date>,
) -> Result<LimitImpact, Error> {
    let unavailable = |reason| Ok(LimitImpact::Unavailable { reason });
    let cycles = match window_cycles(store, instance, &limit.window_id, span, q.now_ms)? {
        Ok(cycles) if cycles.is_empty() => return unavailable(Reason::Missing),
        Ok(cycles) => cycles,
        Err(reason) => return unavailable(reason),
    };
    let Some(possible_cycles) = possible_cycles(&cycles, span) else {
        return unavailable(Reason::NotComparable);
    };
    if let LimitValue::Known { format, .. } = &limit.value
        && cycles
            .iter()
            .any(|c| c.format != *format || c.duration_ms != limit.period_duration_ms)
    {
        return unavailable(Reason::NotComparable);
    }
    let completed: Vec<_> = cycles
        .iter()
        .filter(|c| c.estimated_unused_at_reset.is_some())
        .collect();
    let coverage = (completed.len() as f64 / possible_cycles.max(1) as f64).min(1.);
    if completed.len() < MIN_CYCLES || coverage < MIN_COVERAGE {
        return Ok(LimitImpact::InsufficientData {
            completed_cycles: completed.len(),
            possible_cycles,
        });
    }

    let mut violations = BTreeMap::new();
    let mut unresolved_cycles = 0;
    if let LimitValue::Known { limit: ceiling, .. } = limit.value {
        violations =
            first_violations(store, instance, &limit.window_id, span, &completed, ceiling)?;
        unresolved_cycles = completed
            .iter()
            .filter(|c| {
                c.first_observed_exhausted_ms.is_some() && !violations.contains_key(&c.reset_ms)
            })
            .count();
    }
    let mut days = BTreeSet::new();
    for (reset_ms, first_ms) in &violations {
        let last = local_date(reset_ms - 1, &span.zone)?;
        let first = local_date(*first_ms, &span.zone)?;
        days.extend(
            std::iter::successors(Some(first), |d| d.tomorrow().ok()).take_while(|d| *d <= last),
        );
    }
    all_days.extend(&days);
    let confidence = if unresolved_cycles > 0 || coverage < 0.75 {
        Confidence::Low
    } else if coverage < 0.9 || completed.len() < 10 {
        Confidence::Medium
    } else {
        Confidence::High
    };
    Ok(LimitImpact::Estimated {
        completed_cycles: completed.len(),
        limit_violations: violations.len(),
        unresolved_cycles,
        affected_days: days.len(),
        coverage,
        confidence,
    })
}

/// First authoritative sample per completed cycle that reaches the limit, by reset.
fn first_violations(
    store: &Store,
    instance: &ProviderInstanceRef,
    window: &str,
    span: &Span,
    completed: &[&Cycle],
    ceiling: f64,
) -> Result<BTreeMap<i64, i64>, Error> {
    let resets: BTreeSet<_> = completed.iter().map(|c| c.reset_ms).collect();
    let mut first = BTreeMap::new();
    store.history(
        instance,
        window,
        span.start_ms..span.end_ms,
        None,
        |sample| {
            let w = &sample.windows[0];
            let reset = w
                .resets_at
                .as_deref()
                .and_then(|r| r.parse::<Timestamp>().ok())
                .map(Timestamp::as_millisecond);
            if let (Some(reset), Reading::Known { used, .. }) = (reset, &w.reading)
                && sample.source == Source::Provider
                && sample.freshness == Freshness::Fresh
                && sample.observed_at_ms < reset
                && *used >= ceiling
                && resets.contains(&reset)
            {
                first.entry(reset).or_insert(sample.observed_at_ms);
            }
        },
    )?;
    Ok(first)
}

fn combine(windows: &[WindowImpact], days: usize) -> LimitImpact {
    let mut total = (0, 0, 0);
    let mut lowest = (1_f64, Confidence::High);
    let mut insufficient = None;
    for window in windows {
        match &window.impact {
            LimitImpact::Unavailable { .. } => return window.impact.clone(),
            LimitImpact::InsufficientData { .. } => {
                insufficient.get_or_insert_with(|| window.impact.clone());
            }
            LimitImpact::Estimated {
                completed_cycles,
                limit_violations,
                unresolved_cycles,
                coverage,
                confidence,
                ..
            } => {
                total.0 += completed_cycles;
                total.1 += limit_violations;
                total.2 += unresolved_cycles;
                lowest = (lowest.0.min(*coverage), lowest.1.min(*confidence));
            }
        }
    }
    if windows.is_empty() {
        return LimitImpact::Unavailable {
            reason: Reason::Missing,
        };
    }
    insufficient.unwrap_or(LimitImpact::Estimated {
        completed_cycles: total.0,
        limit_violations: total.1,
        unresolved_cycles: total.2,
        affected_days: days,
        coverage: lowest.0,
        confidence: lowest.1,
    })
}
