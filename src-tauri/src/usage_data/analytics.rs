//! `get_usage_analytics`: reports over the cached provider histories.

use super::quota_windows::{ResetKind, quota_windows, rule_for_id};
use super::sources::{Provider, Sources, instance_of};
use super::{UsageData, time_zone};
use crate::plugin_engine::runtime::{ProviderInstanceRef, UsageHistoryEntry};
use crate::usage_storage::analytics::subscriptions::iso_date;
use crate::usage_storage::analytics::{
    By, Cycle, ParsedRows, Period, Report, Row, bounds, quota_cycles,
};
use jiff::{Timestamp, ToSpan, civil::Date};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum QueryPeriod {
    Last7,
    Last30,
    Last90,
    Custom {
        #[serde(with = "iso_date")]
        first: Date,
        #[serde(with = "iso_date")]
        last: Date,
    },
}

/// `AnalyticsQuery` in src/lib/usage-analytics.ts.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Query {
    period: QueryPeriod,
    provider_id: Option<String>,
    model: Option<String>,
    project: Option<String>,
}

#[derive(Debug, Serialize)]
struct Choice {
    value: String,
    label: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct AccountLabel {
    provider_id: String,
    instance_id: String,
    label: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Comparison {
    id: &'static str,
    label: &'static str,
    current_label: &'static str,
    previous_label: &'static str,
    current: Report,
    previous: Report,
}

#[derive(Debug, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
enum LimitState {
    Ready { cycles: Vec<Cycle> },
    Error { message: String },
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct LimitWindow {
    provider_id: String,
    instance_id: Option<String>,
    window_id: String,
    label: String,
    #[serde(flatten)]
    state: LimitState,
}

/// `AnalyticsData` in src/lib/usage-analytics.ts.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Data {
    time_zone: String,
    generated_at_ms: i64,
    providers: Vec<Choice>,
    models: Vec<Choice>,
    projects: Vec<Choice>,
    accounts: Vec<AccountLabel>,
    by_day: Report,
    by_provider: Report,
    by_model: Report,
    by_project: Report,
    by_session: Report,
    activity: Report,
    comparisons: Vec<Comparison>,
    weekly_recap: Report,
    limits: Vec<LimitWindow>,
}

fn choices<'a>(values: impl Iterator<Item = Option<&'a String>>) -> Vec<Choice> {
    let unique: BTreeSet<_> = values.flatten().collect();
    unique
        .into_iter()
        .map(|value| Choice {
            value: value.clone(),
            label: value.clone(),
        })
        .collect()
}

pub(crate) fn analytics(
    data: &UsageData,
    providers: &[Provider],
    query: &Query,
    zone_name: &str,
    now_ms: i64,
) -> Result<Data, String> {
    let zone = time_zone(zone_name)?;
    let sources = Sources::read(data, providers)?;
    let histories = sources.histories();
    let wanted = |filter: &Option<String>, value: Option<&String>| {
        filter.is_none() || filter.as_ref() == value
    };

    let mut selected: Vec<(&ProviderInstanceRef, bool, UsageHistoryEntry)> = Vec::new();
    for history in &histories {
        if !wanted(&query.provider_id, Some(&history.instance.provider_id)) {
            continue;
        }
        for entry in &history.history.entries {
            if !wanted(&query.model, entry.model.as_ref())
                || !wanted(&query.project, entry.project.as_ref())
            {
                continue;
            }
            let mut entry = entry.clone();
            if query.model.is_some() || query.project.is_some() {
                // This total covers all models and projects of the period.
                entry.period_total_tokens = None;
            }
            selected.push((&history.instance, history.local, entry));
        }
    }
    let rows: Vec<_> = selected
        .iter()
        .map(|(instance, local, entry)| Row {
            instance,
            local: *local,
            entry,
            repository: None,
            session: None,
        })
        .collect();
    let parsed = ParsedRows::parse(&rows).map_err(|e| e.to_string())?;
    let report = |period: Period, by: By| {
        parsed
            .query(period, now_ms, &zone, by)
            .map_err(|e| e.to_string())
    };

    let period = match query.period {
        QueryPeriod::Last7 => Period::Last7,
        QueryPeriod::Last30 => Period::Last30,
        QueryPeriod::Last90 => Period::Last90,
        QueryPeriod::Custom { first, last } => Period::Custom { first, last },
    };
    let full_days = |from: i64, to: i64| -> Result<Period, String> {
        let today = Timestamp::from_millisecond(now_ms)
            .map_err(|e| e.to_string())?
            .to_zoned(zone.clone())
            .date();
        let day = |ago: i64| today.checked_sub(ago.days()).map_err(|e| e.to_string());
        Ok(Period::Custom {
            first: day(from)?,
            last: day(to)?,
        })
    };
    let compare = |id, label, current_label, previous_label, current, previous| {
        Ok::<_, String>(Comparison {
            id,
            label,
            current_label,
            previous_label,
            current: report(current, By::Day)?,
            previous: report(previous, By::Day)?,
        })
    };

    let mut provider_choices: Vec<Choice> = Vec::new();
    for snapshot in &sources.snapshots {
        if provider_choices
            .iter()
            .all(|choice| choice.value != snapshot.provider_id)
        {
            provider_choices.push(Choice {
                value: snapshot.provider_id.clone(),
                label: snapshot.display_name.clone(),
            });
        }
    }
    let entries = || histories.iter().flat_map(|h| &h.history.entries);
    Ok(Data {
        time_zone: zone_name.to_owned(),
        generated_at_ms: now_ms,
        providers: provider_choices,
        models: choices(entries().map(|e| e.model.as_ref())),
        projects: choices(entries().map(|e| e.project.as_ref())),
        accounts: sources
            .accounts
            .iter()
            .filter_map(|account| {
                Some(AccountLabel {
                    provider_id: account.instance.provider_id.clone(),
                    instance_id: account.instance.instance_id.clone()?,
                    label: account.account_label.clone()?,
                })
            })
            .collect(),
        by_day: report(period, By::Day)?,
        by_provider: report(period, By::Provider)?,
        by_model: report(period, By::Model)?,
        by_project: report(period, By::Project)?,
        by_session: report(period, By::Session)?,
        activity: report(Period::Last90, By::Day)?,
        comparisons: vec![
            compare(
                "week",
                "Week",
                "This week",
                "Last week",
                Period::CurrentWeek,
                Period::PreviousWeek,
            )?,
            compare(
                "month",
                "Month",
                "This month",
                "Last month",
                Period::CurrentMonth,
                Period::PreviousMonth,
            )?,
            compare(
                "fullDays",
                "7 full days",
                "Last 7 full days",
                "7 days before",
                full_days(7, 1)?,
                full_days(14, 8)?,
            )?,
        ],
        weekly_recap: report(Period::PreviousWeek, By::Day)?,
        limits: limits(
            data,
            &sources,
            query.provider_id.as_deref(),
            bounds(period, now_ms, &zone).map_err(|e| e.to_string())?,
            now_ms,
        ),
    })
}

/// Cycles exist only for windows with an announced reset. A storage failure is shown on each
/// window that a provider currently reports.
fn limits(
    data: &UsageData,
    sources: &Sources,
    provider: Option<&str>,
    range: std::ops::Range<i64>,
    now_ms: i64,
) -> Vec<LimitWindow> {
    let mut windows: Vec<(ProviderInstanceRef, String)> = Vec::new();
    for snapshot in &sources.snapshots {
        for (_, window) in quota_windows(&snapshot.provider_id, &snapshot.lines) {
            windows.push((instance_of(snapshot), window.window_id));
        }
    }
    let stored = data.with_store(|store| store.windows().map_err(|e| e.to_string()));
    let failure = match stored {
        Ok(stored) => {
            for key in stored {
                if !windows.contains(&key) {
                    windows.push(key);
                }
            }
            None
        }
        Err(message) => {
            log::error!("usage history is not available: {message}");
            Some(message)
        }
    };
    let enabled = |id: &str| {
        sources
            .accounts
            .iter()
            .any(|a| a.instance.provider_id == id)
    };
    windows
        .into_iter()
        .filter_map(|(instance, window_id)| {
            let rule = rule_for_id(&instance.provider_id, &window_id)?;
            if rule.reset != ResetKind::Announced
                || !enabled(&instance.provider_id)
                || provider.is_some_and(|id| id != instance.provider_id)
            {
                return None;
            }
            let cycles = match &failure {
                Some(message) => Err(message.clone()),
                None => data.with_store(|store| {
                    quota_cycles(store, &instance, &window_id, range.clone(), now_ms)
                        .map_err(|e| e.to_string())
                }),
            };
            Some(LimitWindow {
                label: format!("{}, {}", sources.name(&instance), rule.label),
                provider_id: instance.provider_id,
                instance_id: instance.instance_id,
                window_id,
                state: match cycles {
                    Ok(cycles) => LimitState::Ready { cycles },
                    Err(message) => LimitState::Error { message },
                },
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::super::recording::record;
    use super::super::test_support::*;
    use super::*;
    use serde_json::{Value, json};

    const NOW: &str = "2026-06-10T12:00:00Z";

    fn providers() -> Vec<Provider> {
        ["claude", "codex", "cursor"]
            .map(|id| Provider {
                id: id.into(),
                name: id.to_uppercase(),
            })
            .into()
    }

    fn entry(day: u8, model: &str, project: &str, tokens: u32) -> Value {
        json!({
            "periodStart": format!("2026-06-{day:02}T00:00:00Z"),
            "periodEnd": format!("2026-06-{:02}T00:00:00Z", day + 1),
            "model": model, "project": project, "totalTokens": tokens, "costUsd": 1.0,
            "periodTotalTokens": 1000
        })
    }

    fn history(source: &str, entries: Value) -> Value {
        json!({"version": 1, "source": source, "timeZone": "UTC", "entries": entries})
    }

    fn run(data: &UsageData, filters: Value) -> Value {
        let mut query = json!({"period": {"kind": "last30"}, "providerId": null, "model": null,
            "project": null});
        for (key, value) in filters.as_object().unwrap() {
            query[key] = value.clone();
        }
        let query = serde_json::from_value(query).unwrap();
        let result = analytics(data, &providers(), &query, "UTC", ms(NOW)).unwrap();
        serde_json::to_value(result).unwrap()
    }

    fn sample(data: &UsageData) {
        write_snapshots(
            data,
            &[
                snapshot(
                    &instance("claude", None),
                    NOW,
                    json!([]),
                    history(
                        "ccusage",
                        json!([
                            entry(9, "opus", "demo", 100),
                            entry(8, "haiku", "other", 40)
                        ]),
                    ),
                ),
                snapshot(
                    &instance("cursor", None),
                    NOW,
                    json!([]),
                    history("cursor-usage-events", json!([entry(9, "gpt", "demo", 7)])),
                ),
            ],
        );
    }

    #[test]
    fn payload_matches_the_typescript_contract() {
        let dir = directory();
        let data = UsageData::new(dir.to_path_buf());
        sample(&data);
        let result = run(&data, json!({}));
        assert_eq!(
            fields(&result),
            [
                "accounts",
                "activity",
                "byDay",
                "byModel",
                "byProject",
                "byProvider",
                "bySession",
                "comparisons",
                "generatedAtMs",
                "limits",
                "models",
                "projects",
                "providers",
                "timeZone",
                "weeklyRecap"
            ]
        );
        assert_eq!(
            fields(&result["byDay"]),
            [
                "endMs",
                "groups",
                "overlappingLocalRows",
                "startMs",
                "totals"
            ]
        );
        assert_eq!(
            fields(&result["byDay"]["groups"][0][0]),
            ["instance", "provider", "value"]
        );
        assert_eq!(
            fields(&result["comparisons"][0]),
            [
                "current",
                "currentLabel",
                "id",
                "label",
                "previous",
                "previousLabel"
            ]
        );
        assert_eq!(
            result["providers"][0],
            json!({"value": "claude", "label": "claude"})
        );
        // The history does not name sessions. That is unknown, not zero.
        assert_eq!(result["byDay"]["totals"]["sessions"], Value::Null);
        assert_eq!(result["timeZone"], "UTC");
    }

    #[test]
    fn filters_apply_to_rows_and_not_to_the_choices() {
        let dir = directory();
        let data = UsageData::new(dir.to_path_buf());
        sample(&data);
        let tokens = |filters| run(&data, filters)["byDay"]["totals"]["totalTokens"].clone();
        // Without a model or project filter the total of the period wins.
        assert_eq!(tokens(json!({"providerId": "claude"})), json!(2000.0));
        assert_eq!(tokens(json!({"model": "opus"})), json!(100.0));
        assert_eq!(tokens(json!({"project": "demo"})), json!(107.0));
        assert_eq!(
            tokens(json!({"project": "demo", "providerId": "cursor"})),
            json!(7.0)
        );
        assert_eq!(tokens(json!({"model": "missing"})), Value::Null);
        let filtered = run(&data, json!({"model": "opus"}));
        assert_eq!(filtered["models"].as_array().unwrap().len(), 3);
        assert_eq!(filtered["projects"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn local_history_counts_once_for_several_accounts() {
        let dir = directory();
        let data = UsageData::new(dir.to_path_buf());
        let local = |tokens| history("ccusage", json!([entry(9, "opus", "demo", tokens)]));
        write_snapshots(
            &data,
            &[
                snapshot(&instance("claude", None), NOW, json!([]), local(100)),
                snapshot(
                    &instance("claude", Some("a")),
                    "2026-06-09T12:00:00Z",
                    json!([]),
                    local(90),
                ),
            ],
        );
        let result = run(&data, json!({"model": "opus"}));
        assert_eq!(result["byDay"]["totals"]["totalTokens"], json!(100.0));
    }

    #[test]
    fn full_day_comparison_has_two_equal_ranges() {
        let dir = directory();
        let data = UsageData::new(dir.to_path_buf());
        let result = run(&data, json!({}));
        let days = &result["comparisons"][2];
        assert_eq!(days["current"]["endMs"], ms("2026-06-10T00:00:00Z"));
        assert_eq!(days["current"]["startMs"], ms("2026-06-03T00:00:00Z"));
        assert_eq!(days["previous"]["endMs"], days["current"]["startMs"]);
        assert_eq!(days["previous"]["startMs"], ms("2026-05-27T00:00:00Z"));
    }

    #[test]
    fn a_broken_database_is_an_error_on_the_limit_and_keeps_the_rows() {
        let line = json!([{"type":"progress","label":"Weekly","used":10,"limit":100,
            "format":{"kind":"percent"},"resetsAt":"2026-06-12T00:00:00Z",
            "periodDurationMs":604_800_000}]);
        let id = instance("claude", None);
        let current = snapshot(
            &id,
            NOW,
            line.clone(),
            history("ccusage", json!([entry(9, "opus", "demo", 100)])),
        );

        let dir = directory();
        let data = UsageData::new(dir.to_path_buf());
        write_snapshots(&data, std::slice::from_ref(&current));
        record(&data, &id, &output("claude", line), ms(NOW) - 1).unwrap();
        let limit = run(&data, json!({}))["limits"][0].clone();
        assert_eq!(
            fields(&limit),
            [
                "cycles",
                "instanceId",
                "label",
                "providerId",
                "state",
                "windowId"
            ]
        );
        assert_eq!(limit["label"], "CLAUDE, Weekly");
        assert_eq!(limit["state"], "ready");
        assert_eq!(limit["cycles"].as_array().unwrap().len(), 1);
        assert_eq!(
            run(&data, json!({"providerId": "cursor"}))["limits"],
            json!([])
        );

        let dir = directory();
        let data = UsageData::new(dir.to_path_buf());
        write_snapshots(&data, &[current]);
        std::fs::write(dir.join("quota-history.sqlite3"), b"not a database at all").unwrap();
        let result = run(&data, json!({}));
        assert_eq!(result["limits"][0]["state"], "error");
        assert!(result["limits"][0]["message"].is_string());
        assert_eq!(result["byDay"]["groups"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn a_broken_snapshot_cache_is_an_error() {
        let dir = directory();
        let data = UsageData::new(dir.to_path_buf());
        std::fs::write(dir.join("usage-api-cache.json"), "{").unwrap();
        let query = serde_json::from_value(json!({"period": {"kind": "custom",
            "first": "2026-06-01", "last": "2026-06-02"}}))
        .unwrap();
        assert!(analytics(&data, &providers(), &query, "UTC", ms(NOW)).is_err());
        assert!(analytics(&data, &providers(), &query, "Nowhere/City", ms(NOW)).is_err());
    }
}
