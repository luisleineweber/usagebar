//! Stores the quota windows of a successful probe.

use super::quota_windows::{is_live, quota_windows};
use super::{UsageData, instant_ms};
use crate::plugin_engine::runtime::{MetricLine, PluginOutput, ProviderInstanceRef};
use crate::usage_storage::{Error, Freshness, Observation, Source, Store};

/// Providers calculate some reset times on each request, so one reset can differ by a few
/// seconds between readings. Within this distance the first stored time is kept.
const SAME_RESET_MS: i64 = 60_000;

/// `None` when the output holds no new provider reading: an error, or replayed values.
fn observation(provider: &str, output: &PluginOutput, observed_at_ms: i64) -> Option<Observation> {
    let failed = output.error.is_some()
        || output
            .lines
            .iter()
            .any(|line| matches!(line, MetricLine::Badge { label, .. } if label == "Error"));
    if failed || !is_live(provider, &output.lines) {
        return None;
    }
    let windows: Vec<_> = quota_windows(provider, &output.lines)
        .into_iter()
        .map(|(_, window)| window)
        .collect();
    (!windows.is_empty()).then_some(Observation {
        observed_at_ms,
        source: Source::Provider,
        freshness: Freshness::Fresh,
        windows,
    })
}

fn keep_stored_resets(
    store: &Store,
    instance: &ProviderInstanceRef,
    sample: &mut Observation,
) -> Result<(), Error> {
    for window in &mut sample.windows {
        let Some(reset) = window.resets_at.as_deref().and_then(instant_ms) else {
            continue;
        };
        let Some(previous) = store.latest(instance, &window.window_id, sample.source, false)?
        else {
            continue;
        };
        let previous = &previous.windows[0];
        let same = previous.period_duration_ms == window.period_duration_ms
            && previous
                .resets_at
                .as_deref()
                .and_then(instant_ms)
                .is_some_and(|stored| (stored - reset).abs() <= SAME_RESET_MS);
        if same {
            window.resets_at.clone_from(&previous.resets_at);
        }
    }
    Ok(())
}

/// Returns the number of stored readings. Call it on a worker thread.
pub(crate) fn record(
    data: &UsageData,
    instance: &ProviderInstanceRef,
    output: &PluginOutput,
    observed_at_ms: i64,
) -> Result<usize, String> {
    let Some(mut sample) = observation(&instance.provider_id, output, observed_at_ms) else {
        return Ok(0);
    };
    data.with_store(|store| {
        keep_stored_resets(store, instance, &mut sample)
            .and_then(|()| store.record(instance, &sample))
            .map_err(|error| error.to_string())
    })
}

#[cfg(test)]
mod tests {
    use super::super::test_support::{directory, instance, ms, output};
    use super::*;
    use crate::plugin_engine::probe_error::{ProbeError, ProbeErrorCategory};
    use crate::usage_storage::{Format, Reading, analytics::quota_cycles};
    use serde_json::json;

    fn stored(data: &UsageData, id: &ProviderInstanceRef, window: &str) -> Vec<Observation> {
        data.with_store(|store| {
            let mut found = Vec::new();
            store
                .history(id, window, 0..i64::MAX, None, |sample| found.push(sample))
                .unwrap();
            Ok(found)
        })
        .unwrap()
    }

    #[test]
    fn a_probe_result_keeps_zero_unknown_and_unsupported_apart() {
        let dir = directory();
        let data = UsageData::new(dir.to_path_buf());
        let id = instance("claude", Some("profile-a"));
        let result = output(
            "claude",
            json!([
                {"type":"progress","label":"Session","used":0,"limit":100,"format":{"kind":"percent"},
                 "resetsAt":"2026-06-01T15:00:00.000Z","periodDurationMs":18_000_000},
                {"type":"progress","label":"Weekly","used":null,"limit":100,"format":{"kind":"percent"}},
                {"type":"progress","label":"Sonnet","used":null,"limit":null,"format":{"kind":"percent"},
                 "availability":"unsupported"},
                {"type":"progress","label":"Extra usage","used":2.5,"limit":50,"format":{"kind":"dollars"}},
                {"type":"progress","label":"Something new","used":5,"limit":100,"format":{"kind":"percent"}},
                {"type":"text","label":"Today","value":"$1.00"}
            ]),
        );
        let at = ms("2026-06-01T12:00:00Z");
        assert_eq!(record(&data, &id, &result, at), Ok(4));
        assert_eq!(
            stored(&data, &id, "session")[0].windows[0].reading,
            Reading::Known {
                used: 0.,
                limit: Some(100.),
                format: Format::Percent
            }
        );
        let reading = |window| stored(&data, &id, window)[0].windows[0].reading.clone();
        assert_eq!(reading("weekly"), Reading::Unknown);
        assert_eq!(reading("sonnet"), Reading::Unsupported);
        assert_eq!(
            stored(&data, &id, "extra-usage")[0].windows[0].resets_at,
            None
        );
        // Another account of the same provider has its own history.
        assert!(stored(&data, &instance("claude", None), "session").is_empty());
    }

    #[test]
    fn failed_retained_and_ambiguous_results_are_not_recorded() {
        let dir = directory();
        let data = UsageData::new(dir.to_path_buf());
        let line = json!({"type":"progress","label":"Gemini Pro","used":5,"limit":100,
            "format":{"kind":"percent"}});
        let source = |text: &str| json!({"type":"text","label":"Source","value":text});
        let live = source("Cloud Code quota summary");
        let id = instance("antigravity", None);
        let retained = output(
            "antigravity",
            json!([line, source("Cached live Antigravity language server")]),
        );
        assert_eq!(record(&data, &id, &retained, 1), Ok(0));
        let partial = output(
            "antigravity",
            json!([line, live, {"type":"badge","label":"Error","text":"progress line invalid"}]),
        );
        assert_eq!(record(&data, &id, &partial, 2), Ok(0));
        let mut failed = output("antigravity", json!([line, live]));
        failed.error = Some(ProbeError {
            category: ProbeErrorCategory::ProviderResponse,
            message: "failed".into(),
        });
        assert_eq!(record(&data, &id, &failed, 3), Ok(0));
        let twice = output("antigravity", json!([line, line, live]));
        assert_eq!(record(&data, &id, &twice, 4), Ok(0));
        // Nothing above opened the database.
        assert_eq!(std::fs::read_dir(&*dir).unwrap().count(), 0);
        let good = output("antigravity", json!([line, live]));
        assert_eq!(record(&data, &id, &good, 5), Ok(1));
    }

    #[test]
    fn rolling_reset_times_are_not_stored() {
        let dir = directory();
        let data = UsageData::new(dir.to_path_buf());
        let id = instance("amp", None);
        let result = output(
            "amp",
            json!([{"type":"progress","label":"Free","used":3,"limit":10,"format":{"kind":"dollars"},
                "resetsAt":"2026-06-01T15:00:00Z","periodDurationMs":86_400_000}]),
        );
        assert_eq!(record(&data, &id, &result, 1), Ok(1));
        assert_eq!(stored(&data, &id, "free")[0].windows[0].resets_at, None);
    }

    #[test]
    fn small_differences_of_one_reset_do_not_split_the_cycle() {
        let dir = directory();
        let data = UsageData::new(dir.to_path_buf());
        let id = instance("claude", None);
        let start = ms("2026-06-01T12:00:00Z");
        for (at, used, reset) in [
            (start, 10, "2026-06-01T14:59:59.943Z"),
            (start + 3_600_000, 20, "2026-06-01T15:00:00.120Z"),
            (start + 7_200_000, 100, "2026-06-01T15:00:01Z"),
            (start + 10_860_000, 4, "2026-06-01T20:00:00Z"),
        ] {
            let result = output(
                "claude",
                json!([{"type":"progress","label":"Session","used":used,"limit":100,
                    "format":{"kind":"percent"},"resetsAt":reset,"periodDurationMs":18_000_000}]),
            );
            assert_eq!(record(&data, &id, &result, at), Ok(1));
        }
        let cycles = data
            .with_store(|store| {
                quota_cycles(
                    store,
                    &id,
                    "session",
                    start..start + 86_400_000,
                    start + 14_400_000,
                )
                .map_err(|e| e.to_string())
            })
            .unwrap();
        assert_eq!(cycles.len(), 2);
    }

    #[test]
    fn a_window_that_has_not_started_announces_no_cycle() {
        let dir = directory();
        let data = UsageData::new(dir.to_path_buf());
        let id = instance("codex", None);
        let start = ms("2026-06-01T12:00:00Z");
        for index in 0..4 {
            let at = start + index * 600_000;
            let reset = jiff::Timestamp::from_millisecond(at + 17_998_000).unwrap();
            let result = output(
                "codex",
                json!([{"type":"progress","label":"Session","used":0,"limit":100,
                    "format":{"kind":"percent"},"resetsAt":reset.to_string(),
                    "periodDurationMs":18_000_000}]),
            );
            assert_eq!(record(&data, &id, &result, at), Ok(1));
        }
        data.with_store(|store| {
            let end = start + 86_400_000;
            let cycles = quota_cycles(store, &id, "session", start..end, end).unwrap();
            assert!(cycles.is_empty());
            assert_eq!(store.windows().unwrap().len(), 1);
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn a_storage_failure_is_reported() {
        let dir = directory();
        std::fs::write(dir.join("quota-history.sqlite3"), b"not a database at all").unwrap();
        let data = UsageData::new(dir.to_path_buf());
        let result = output(
            "claude",
            json!([{"type":"progress","label":"Weekly","used":1,"limit":100,"format":{"kind":"percent"}}]),
        );
        assert!(record(&data, &instance("claude", None), &result, 1).is_err());
    }
}
