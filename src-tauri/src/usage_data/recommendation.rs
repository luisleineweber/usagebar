//! `get_recommendation`: candidates from the cached snapshots and the stored history.

use super::quota_windows::{ResetKind, WindowRule, is_live, quota_windows};
use super::sources::{Provider, Sources, instance_of};
use super::{UsageData, instant_ms, time_zone};
use crate::forecast::{self, Policy};
use crate::local_http_api::cache::CachedPluginSnapshot;
use crate::plugin_engine::freshness::DataFreshnessState;
use crate::plugin_engine::runtime::ProviderInstanceRef;
use crate::recommendation::{
    Availability, Candidate, Error, Horizon, Incident, Mode, Request, Reset, Window, recommend,
};
use crate::usage_storage::{self, Freshness, Store};
use serde_json::Value;

/// Older readings are not used. The same limit applies to the forecast evidence.
const MAX_AGE_MS: i64 = 2 * 60 * 60 * 1000;

fn candidate(instance: ProviderInstanceRef, failed: bool, windows: Vec<Window>) -> Candidate {
    Candidate {
        instance,
        availability: if failed {
            Availability::Error
        } else {
            Availability::Available
        },
        // UsageBar has no source for these facts yet.
        incident: Incident::Unknown,
        capabilities: None,
        models: None,
        provider_priority: 0,
        account_priority: 0,
        cost_micros: None,
        windows,
    }
}

fn windows(
    store: &Store,
    snapshot: &CachedPluginSnapshot,
    instance: &ProviderInstanceRef,
    failed: bool,
    now_ms: i64,
) -> Result<Vec<Window>, String> {
    let live = is_live(&snapshot.provider_id, &snapshot.lines);
    let quota = snapshot.freshness.as_ref().and_then(|f| f.quota.as_ref());
    // A replayed reading does not say when it was observed.
    let observed_at_ms = live
        .then(|| instant_ms(quota.map_or(&snapshot.fetched_at, |f| &f.observed_at)))
        .flatten();
    let retained =
        failed || !live || quota.is_some_and(|f| matches!(f.state, DataFreshnessState::Retained));
    let freshness = if retained {
        Freshness::Retained
    } else if observed_at_ms.is_some_and(|at| now_ms.saturating_sub(at) > MAX_AGE_MS) {
        Freshness::Stale
    } else {
        Freshness::Fresh
    };
    let build = |(rule, window): (&WindowRule, usage_storage::Window)| {
        let (policy, reset) = match rule.reset {
            ResetKind::Rolling => (Policy::Rolling, Reset::Rolling),
            ResetKind::NotAnnounced => (Policy::Fixed, Reset::Unknown),
            ResetKind::Announced => (
                Policy::Fixed,
                window
                    .resets_at
                    .as_deref()
                    .and_then(instant_ms)
                    .map_or(Reset::Unknown, |at_ms| Reset::Fixed { at_ms }),
            ),
        };
        let report = forecast::read(
            store,
            instance,
            &window.window_id,
            policy,
            now_ms,
            MAX_AGE_MS,
        )
        .map_err(|e| e.to_string())?;
        Ok(Window {
            report,
            reading: window.reading,
            freshness,
            observed_at_ms,
            reset,
        })
    };
    quota_windows(&snapshot.provider_id, &snapshot.lines)
        .into_iter()
        .filter(|(rule, _)| rule.limits_every_task)
        .map(build)
        .collect()
}

pub(crate) fn recommendation(
    data: &UsageData,
    providers: &[Provider],
    horizon: Horizon,
    zone_name: &str,
    now_ms: i64,
) -> Result<Value, String> {
    time_zone(zone_name)?;
    let sources = Sources::read(data, providers)?;
    let failed = data.failed_instances();
    let mut candidates = data.with_store(|store| {
        sources
            .snapshots
            .iter()
            .map(|snapshot| {
                let instance = instance_of(snapshot);
                let failed = failed.contains(&instance);
                let windows = windows(store, snapshot, &instance, failed, now_ms)?;
                Ok(candidate(instance, failed, windows))
            })
            .collect::<Result<Vec<_>, String>>()
    })?;
    // An account that has never answered is still a failed candidate, not a missing one.
    for account in &sources.accounts {
        if failed.contains(&account.instance)
            && candidates.iter().all(|c| c.instance != account.instance)
        {
            candidates.push(candidate(account.instance.clone(), true, Vec::new()));
        }
    }
    let request = Request {
        now_ms,
        horizon,
        mode: Mode::Balanced,
        required_capabilities: Vec::new(),
        required_model: None,
        preferred_models: Vec::new(),
        prefer_lower_cost: false,
        previous: None,
    };
    let receipt = recommend(&request, &candidates).map_err(|error| match error {
        Error::InvalidTime => "The system clock is not valid".to_string(),
        Error::InvalidHorizon => "The selected time range has already ended".to_string(),
        Error::DuplicateInstance => "The usage cache lists one account twice".to_string(),
    })?;
    serde_json::to_value(receipt).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::super::recording::record;
    use super::super::test_support::*;
    use super::*;
    use serde_json::json;

    const NOW: &str = "2026-06-10T12:00:00Z";

    fn providers() -> Vec<Provider> {
        ["claude", "codex", "cursor"]
            .map(|id| Provider {
                id: id.into(),
                name: id.into(),
            })
            .into()
    }

    fn lines(used: Value) -> Value {
        json!([
            {"type":"progress","label":"Weekly","used":used,"limit":100,
             "format":{"kind":"percent"},"resetsAt":"2026-06-13T12:00:00Z",
             "periodDurationMs":604_800_000},
            {"type":"progress","label":"Sonnet","used":100,"limit":100,
             "format":{"kind":"percent"}}
        ])
    }

    fn run(data: &UsageData) -> Value {
        let horizon = serde_json::from_value(json!({"kind": "oneHour"})).unwrap();
        recommendation(data, &providers(), horizon, "UTC", ms(NOW)).unwrap()
    }

    #[test]
    fn receipt_matches_the_typescript_contract() {
        let dir = directory();
        let data = UsageData::new(dir.to_path_buf());
        let claude = instance("claude", None);
        for (before, used) in [(3_600_000, 30), (0, 31)] {
            let at = ms(NOW) - before - 60_000;
            record(&data, &claude, &output("claude", lines(json!(used))), at).unwrap();
        }
        let shot = |id, used: Value| {
            snapshot(
                &instance(id, None),
                "2026-06-10T11:59:00Z",
                used,
                Value::Null,
            )
        };
        write_snapshots(
            &data,
            &[
                shot("claude", lines(json!(31))),
                shot("codex", lines(json!(null))),
                shot("cursor", json!([])),
            ],
        );
        let receipt = run(&data);
        assert_eq!(receipt["version"], 1);
        assert_eq!(receipt["outcome"], "recommended");
        assert_eq!(receipt["request"]["nowMs"], ms(NOW));
        assert_eq!(receipt["request"]["horizon"], json!({"kind": "oneHour"}));
        for name in ["durationMs", "ranked", "rejected", "retainedOver"] {
            assert!(receipt.get(name).is_some(), "{name}");
        }
        let best = &receipt["ranked"][0];
        assert_eq!(
            best["candidate"]["instance"],
            json!({"providerId": "claude"})
        );
        // A window for one model does not limit every task.
        assert_eq!(best["candidate"]["windows"].as_array().unwrap().len(), 1);
        assert_eq!(best["binding"]["windowId"], "weekly");
        assert_eq!(best["dataAgeMs"], 60_000);
        assert_eq!(best["adjustments"], json!(["incidentUnknown"]));
        assert_eq!(
            receipt["rejected"][0]["rejections"],
            json!([{"windowId": "weekly", "reason": "readingUnknown"}])
        );
        assert_eq!(
            receipt["rejected"][1]["rejections"],
            json!([{"windowId": null, "reason": "noWindows"}])
        );
    }

    #[test]
    fn failed_and_old_results_are_never_recommended() {
        let dir = directory();
        let data = UsageData::new(dir.to_path_buf());
        write_snapshots(
            &data,
            &[
                snapshot(&instance("claude", None), NOW, lines(json!(1)), Value::Null),
                snapshot(
                    &instance("cursor", None),
                    "2026-06-10T09:00:00Z",
                    json!([{"type":"progress","label":"Total usage","used":1,"limit":100,
                        "format":{"kind":"percent"},"resetsAt":"2026-06-13T12:00:00Z"}]),
                    Value::Null,
                ),
            ],
        );
        data.note_probe(&instance("claude", None), false);
        data.note_probe(&instance("codex", None), false);
        let receipt = run(&data);
        assert_eq!(receipt["outcome"], "insufficientData");
        assert_eq!(receipt["ranked"], json!([]));
        let reasons: Vec<_> = receipt["rejected"]
            .as_array()
            .unwrap()
            .iter()
            .map(|a| {
                a["rejections"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|r| r["reason"].as_str().unwrap().to_owned())
                    .collect::<Vec<_>>()
            })
            .collect();
        assert_eq!(
            reasons,
            [
                vec!["providerError", "retained"],
                vec!["stale"],
                vec!["providerError", "noWindows"]
            ]
        );
        data.note_probe(&instance("claude", None), true);
        assert_eq!(
            run(&data)["rejected"][0]["rejections"][0]["reason"],
            "insufficientHistory"
        );
    }

    #[test]
    fn horizons_match_the_typescript_contract() {
        for horizon in [
            json!({"kind": "fifteenMinutes"}),
            json!({"kind": "thirtyMinutes"}),
            json!({"kind": "threeHours"}),
            json!({"kind": "restOfDay", "endsAtMs": 5}),
            json!({"kind": "custom", "durationMs": 5}),
        ] {
            let parsed: Horizon = serde_json::from_value(horizon.clone()).unwrap();
            assert_eq!(serde_json::to_value(parsed).unwrap(), horizon);
        }
    }
}
