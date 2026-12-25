use super::super::{Error, Format, Freshness, ProviderInstanceRef, Reading, Source, Store};
use jiff::Timestamp;
use serde::Serialize;
use std::{collections::BTreeMap, ops::Range};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Cycle {
    pub reset_ms: i64,
    pub format: Format,
    pub duration_ms: Option<i64>,
    pub limit: f64,
    pub first_observed_exhausted_ms: Option<i64>,
    pub last_observed_ms: i64,
    pub estimated_unused_at_reset: Option<f64>,
}

/// A window that has not started yet reports zero use and a reset one full period ahead,
/// which moves with every probe. Such a reading announces no cycle.
const NOT_STARTED_TOLERANCE_MS: i64 = 120_000;

/// One result per observed reset. No interpolation across missing cycles.
pub fn quota_cycles(
    store: &Store,
    instance: &ProviderInstanceRef,
    window: &str,
    range: Range<i64>,
    now_ms: i64,
) -> Result<Vec<Cycle>, Error> {
    let mut cycles = BTreeMap::<i64, Cycle>::new();
    let mut invalid = false;
    let mut last_reset: Option<(String, i64)> = None;
    store.history(instance, window, range.clone(), None, |sample| {
        if sample.source != Source::Provider
            || sample.freshness != Freshness::Fresh
            || sample.observed_at_ms > now_ms
        {
            return;
        }
        let w = &sample.windows[0];
        let (
            Some(reset),
            Reading::Known {
                used,
                limit: Some(limit),
                format,
            },
        ) = (&w.resets_at, &w.reading)
        else {
            return;
        };
        // Every reading of a cycle repeats its reset, so parse it once.
        let reset_ms = match &last_reset {
            Some((text, ms)) if text == reset => *ms,
            _ => {
                let Ok(at) = reset.parse::<Timestamp>() else {
                    invalid = true;
                    return;
                };
                last_reset = Some((reset.clone(), at.as_millisecond()));
                at.as_millisecond()
            }
        };
        if *limit <= 0.
            || *used < 0.
            || reset_ms <= sample.observed_at_ms
            || w.period_duration_ms.is_some_and(|d| {
                let ahead = reset_ms - sample.observed_at_ms;
                ahead > d
                    || (*used == 0.
                        && d > NOT_STARTED_TOLERANCE_MS
                        && ahead >= d - NOT_STARTED_TOLERANCE_MS)
            })
        {
            return;
        }
        let cycle = cycles.entry(reset_ms).or_insert_with(|| Cycle {
            reset_ms,
            format: format.clone(),
            duration_ms: w.period_duration_ms,
            limit: *limit,
            first_observed_exhausted_ms: None,
            last_observed_ms: sample.observed_at_ms,
            estimated_unused_at_reset: None,
        });
        if cycle.format != *format
            || cycle.duration_ms != w.period_duration_ms
            || cycle.limit != *limit
        {
            invalid = true;
            return;
        }
        if used >= limit {
            cycle
                .first_observed_exhausted_ms
                .get_or_insert(sample.observed_at_ms);
        }
        cycle.last_observed_ms = sample.observed_at_ms;
        if range.contains(&reset_ms) && reset_ms <= now_ms {
            cycle.estimated_unused_at_reset = Some((limit - used).max(0.));
        }
    })?;
    if invalid {
        return Err(Error::Invalid("inconsistent quota cycle"));
    }
    Ok(cycles.into_values().collect())
}
