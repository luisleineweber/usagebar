//! `get_subscriptions` and `compare_subscription_plan`.

use super::quota_windows::{ResetKind, rule_for_id};
use super::sources::{Account, Provider, Sources};
use super::{UsageData, time_zone};
use crate::plugin_engine::runtime::ProviderInstanceRef;
use crate::usage_storage::analytics::subscriptions::{
    Plan, PriceEntry, Query, Reason, Simulation, Subscription, SubscriptionReport, simulate_plan,
    subscription_report,
};
use crate::usage_storage::analytics::{Period, Row};
use crate::usage_storage::{Format, Observation, Reading, Source, Store};
use serde::Serialize;
use std::collections::BTreeMap;

/// Prices and limits are entered by hand. After half a year they need a new look.
const PLAN_DATA_STALE_AFTER_MS: i64 = 180 * 24 * 60 * 60 * 1000;

#[derive(Debug, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
enum ReportResult {
    Ready { report: Box<SubscriptionReport> },
    Unavailable { reason: Reason },
    Error { message: String },
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    subscription: Subscription,
    provider_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    account_label: Option<String>,
    report: ReportResult,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct KnownWindow {
    provider_id: String,
    window_id: String,
    label: &'static str,
    format: Format,
    period_duration_ms: Option<i64>,
}

/// `SubscriptionsPayload` in src/lib/workspace-ipc.ts.
#[derive(Debug, Serialize)]
pub(crate) struct Data {
    subscriptions: Vec<Entry>,
    plans: Vec<Plan>,
    prices: BTreeMap<String, Vec<PriceEntry>>,
    accounts: Vec<Account>,
    windows: Vec<KnownWindow>,
}

/// `SimulationResult` in src/lib/subscription-contract.ts.
#[derive(Debug, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub(crate) enum SimulationResult {
    Ready { simulation: Simulation },
    Unavailable { reason: Reason },
}

fn text(error: crate::usage_storage::Error) -> String {
    error.to_string()
}

/// Stored windows of one account with an announced reset. Only these have cycles.
fn cycle_windows<'a>(
    stored: &'a [(ProviderInstanceRef, String)],
    instance: &ProviderInstanceRef,
    every_task: bool,
) -> Vec<&'a str> {
    stored
        .iter()
        .filter(|(owner, id)| {
            owner == instance
                && rule_for_id(&owner.provider_id, id).is_some_and(|rule| {
                    rule.reset == ResetKind::Announced && (!every_task || rule.limits_every_task)
                })
        })
        .map(|(_, id)| id.as_str())
        .collect()
}

fn query<'a>(rows: &'a [Row<'a>], windows: &'a [&'a str], now_ms: i64) -> Query<'a> {
    Query {
        rows,
        // No provider history states that it is complete for an account.
        coverage: None,
        windows,
        rates: &[],
        period: Period::CurrentMonth,
        now_ms,
        stale_after_ms: Some(PLAN_DATA_STALE_AFTER_MS),
    }
}

/// The latest known reading of each stored window, once per provider.
fn known_windows(
    store: &Store,
    stored: &[(ProviderInstanceRef, String)],
) -> Result<Vec<KnownWindow>, String> {
    let mut latest = BTreeMap::<_, (i64, &'static str, Observation)>::new();
    for (instance, id) in stored {
        let Some(rule) = rule_for_id(&instance.provider_id, id) else {
            continue;
        };
        let Some(sample) = store
            .latest(instance, id, Source::Provider, true)
            .map_err(text)?
        else {
            continue;
        };
        let key = (&instance.provider_id, id);
        if latest
            .get(&key)
            .is_none_or(|(at, ..)| *at < sample.observed_at_ms)
        {
            latest.insert(key, (sample.observed_at_ms, rule.label, sample));
        }
    }
    Ok(latest
        .into_iter()
        .filter_map(|((provider_id, window_id), (_, label, sample))| {
            let window = sample.windows.into_iter().next()?;
            let Reading::Known { format, .. } = window.reading else {
                return None;
            };
            Some(KnownWindow {
                provider_id: provider_id.clone(),
                window_id: window_id.clone(),
                label,
                format,
                period_duration_ms: window.period_duration_ms,
            })
        })
        .collect())
}

pub(crate) fn subscriptions(
    data: &UsageData,
    providers: &[Provider],
    zone_name: &str,
    now_ms: i64,
) -> Result<Data, String> {
    // Each subscription has its own zone. An invalid caller is still an error.
    time_zone(zone_name)?;
    let sources = Sources::read(data, providers)?;
    let histories = sources.histories();
    let rows: Vec<_> = histories
        .iter()
        .filter(|history| {
            // Files of this computer do not say which of several accounts was used.
            let accounts = sources
                .accounts
                .iter()
                .filter(|a| a.instance.provider_id == history.instance.provider_id);
            !history.local || accounts.count() == 1
        })
        .flat_map(|history| {
            history.history.entries.iter().map(|entry| Row {
                instance: &history.instance,
                local: history.local,
                entry,
                repository: None,
                session: None,
            })
        })
        .collect();

    let (entries, plans, prices, windows) = data.with_store(|store| {
        let stored = store.windows().map_err(text)?;
        let plans = store.all_plans().map_err(text)?;
        let mut prices = BTreeMap::new();
        for plan in &plans {
            prices.insert(plan.id.clone(), store.prices(&plan.id).map_err(text)?);
        }
        let mut entries = Vec::new();
        for subscription in store.all_subscriptions().map_err(text)? {
            let ids = cycle_windows(&stored, &subscription.instance, false);
            let report =
                match subscription_report(store, &subscription.id, &query(&rows, &ids, now_ms)) {
                    Ok(Ok(report)) => ReportResult::Ready {
                        report: Box::new(report),
                    },
                    Ok(Err(reason)) => ReportResult::Unavailable { reason },
                    Err(error) => ReportResult::Error {
                        message: error.to_string(),
                    },
                };
            let provider_id = &subscription.instance.provider_id;
            entries.push(Entry {
                provider_name: providers
                    .iter()
                    .find(|p| p.id == *provider_id)
                    .map_or_else(|| provider_id.clone(), |p| p.name.clone()),
                account_label: sources
                    .account(&subscription.instance)
                    .and_then(|a| a.account_label.clone()),
                subscription,
                report,
            });
        }
        let windows = known_windows(store, &stored)?;
        Ok((entries, plans, prices, windows))
    })?;
    Ok(Data {
        subscriptions: entries,
        plans,
        prices,
        accounts: sources.accounts,
        windows,
    })
}

pub(crate) fn compare_plan(
    data: &UsageData,
    subscription_id: &str,
    alternative_plan_id: &str,
    zone_name: &str,
    now_ms: i64,
) -> Result<SimulationResult, String> {
    time_zone(zone_name)?;
    data.with_store(|store| {
        let stored = store.windows().map_err(text)?;
        let instance = store.subscription(subscription_id).map_err(text)?.instance;
        let ids = cycle_windows(&stored, &instance, true);
        let result = simulate_plan(
            store,
            subscription_id,
            alternative_plan_id,
            &query(&[], &ids, now_ms),
        )
        .map_err(text)?;
        Ok(match result {
            Ok(simulation) => SimulationResult::Ready { simulation },
            Err(reason) => SimulationResult::Unavailable { reason },
        })
    })
}

#[cfg(test)]
mod tests {
    use super::super::recording::record;
    use super::super::test_support::*;
    use super::*;
    use crate::usage_storage::analytics::subscriptions::SaveRequest;
    use serde_json::{Value, json};

    const NOW: &str = "2026-06-10T12:00:00Z";

    fn providers() -> Vec<Provider> {
        vec![Provider {
            id: "claude".into(),
            name: "Claude".into(),
        }]
    }

    fn plan(id: &str) -> Value {
        json!({"id": id, "providerId": "claude", "name": id, "limits": [
            {"windowId": "weekly", "periodDurationMs": 604_800_000,
             "value": {"state": "unknown"},
             "evidence": {"source": "manual", "reference": null, "observedAtMs": 1}}]})
    }

    fn price(amount: &str) -> Value {
        json!({"effectiveDate": "2026-01-01",
            "charge": {"state": "known", "amount": amount, "currency": "USD",
                "cycle": {"unit": "month", "count": 1}},
            "evidence": {"source": "manual", "reference": null, "observedAtMs": ms(NOW)}})
    }

    fn subscription(plan: &str) -> Value {
        json!({"id": "sub", "instance": {"providerId": "claude"}, "planId": plan,
            "startDate": "2026-01-01", "endDate": null, "renewalDate": "2026-07-01",
            "timeZone": "UTC"})
    }

    fn save(data: &UsageData, request: Value) -> Result<(), String> {
        let request: SaveRequest = serde_json::from_value(request).map_err(|e| e.to_string())?;
        data.with_store(|store| store.save(&request).map_err(text))
    }

    fn load(data: &UsageData) -> Value {
        serde_json::to_value(subscriptions(data, &providers(), "UTC", ms(NOW)).unwrap()).unwrap()
    }

    #[test]
    fn payloads_match_the_typescript_contract() {
        let dir = directory();
        let data = UsageData::new(dir.to_path_buf());
        let weekly = output(
            "claude",
            json!([{"type":"progress","label":"Weekly","used":10,"limit":100,
                "format":{"kind":"percent"},"resetsAt":"2026-06-12T00:00:00Z",
                "periodDurationMs":604_800_000}]),
        );
        record(&data, &instance("claude", None), &weekly, ms(NOW) - 1).unwrap();
        save(
            &data,
            json!({"kind": "subscription", "plan": plan("pro"), "price": price("20.00"),
                "subscription": subscription("pro")}),
        )
        .unwrap();
        save(
            &data,
            json!({"kind": "plan", "plan": plan("max"), "price": null}),
        )
        .unwrap();
        save(
            &data,
            json!({"kind": "price", "planId": "max", "price": price("100")}),
        )
        .unwrap();

        let result = load(&data);
        assert_eq!(
            fields(&result),
            ["accounts", "plans", "prices", "subscriptions", "windows"]
        );
        let entry = &result["subscriptions"][0];
        assert_eq!(
            fields(entry),
            ["providerName", "report", "subscription"],
            "one account needs no label"
        );
        assert_eq!(entry["report"]["state"], "ready");
        let report = &entry["report"]["report"];
        assert_eq!(
            fields(report),
            [
                "activeDays",
                "activity",
                "annualizedCost",
                "apiEquivalentCost",
                "apiEquivalentMultiplier",
                "chargedCostUsd",
                "confidence",
                "costPerActiveDay",
                "costPerSession",
                "coverage",
                "endMs",
                "exchangeRates",
                "monthlyCost",
                "nextRenewal",
                "periodCost",
                "plan",
                "price",
                "startMs",
                "subscriptionId",
                "value",
                "windows"
            ]
        );
        assert_eq!(report["monthlyCost"]["value"]["amountMinor"], 2000);
        assert_eq!(report["windows"][0]["windowId"], "weekly");
        assert_eq!(
            result["prices"]["max"][0]["charge"]["price"],
            json!({"amountMinor": 10000, "currency": "USD"})
        );
        assert_eq!(
            result["accounts"],
            json!([{"instance": {"providerId": "claude"}, "providerName": "Claude"}])
        );
        assert_eq!(
            result["windows"],
            json!([{"providerId": "claude", "windowId": "weekly", "label": "Weekly",
                "format": {"kind": "percent"}, "periodDurationMs": 604_800_000}])
        );

        let simulation =
            serde_json::to_value(compare_plan(&data, "sub", "max", "UTC", ms(NOW)).unwrap())
                .unwrap();
        assert_eq!(simulation["state"], "ready");
        assert_eq!(
            fields(&simulation["simulation"]),
            [
                "alternativePlanId",
                "assumptions",
                "impact",
                "monthlyPriceDifference",
                "subscriptionId",
                "windows"
            ]
        );
        assert!(compare_plan(&data, "sub", "missing", "UTC", ms(NOW)).is_err());
    }

    #[test]
    fn a_failed_save_stores_nothing() {
        let dir = directory();
        let data = UsageData::new(dir.to_path_buf());
        // The subscription fails after the plan and the price were written.
        let mut broken = subscription("pro");
        broken["endDate"] = json!("2025-01-01");
        for request in [
            json!({"kind": "subscription", "plan": plan("pro"), "price": price("20"),
                "subscription": broken}),
            json!({"kind": "subscription", "plan": plan("pro"), "price": price("20"),
                "subscription": subscription("other")}),
            json!({"kind": "plan", "plan": plan("pro"), "price": price("20.001")}),
            json!({"kind": "price", "planId": "pro", "price": price("20")}),
        ] {
            assert!(save(&data, request).is_err());
            let result = load(&data);
            assert_eq!(result["plans"], json!([]));
            assert_eq!(result["prices"], json!({}));
            assert_eq!(result["subscriptions"], json!([]));
        }
    }

    #[test]
    fn local_usage_is_not_assigned_to_one_of_several_accounts() {
        let dir = directory();
        let data = UsageData::new(dir.to_path_buf());
        write_snapshots(
            &data,
            &[snapshot(
                &instance("claude", None),
                NOW,
                json!([]),
                json!({"version": 1, "source": "ccusage", "timeZone": "UTC", "entries": [
                    {"periodStart": "2026-06-09T00:00:00Z", "periodEnd": "2026-06-10T00:00:00Z",
                     "totalTokens": 5, "costUsd": 1.5}]}),
            )],
        );
        save(
            &data,
            json!({"kind": "subscription", "plan": plan("pro"), "price": price("20"),
                "subscription": subscription("pro")}),
        )
        .unwrap();
        let cost = |result: &Value| {
            result["subscriptions"][0]["report"]["report"]["apiEquivalentCost"].clone()
        };
        assert_eq!(cost(&load(&data))["state"], "estimated");

        let accounts = dir.join("plugins_data").join("claude");
        std::fs::create_dir_all(&accounts).unwrap();
        std::fs::write(
            accounts.join("accounts.json"),
            r#"{"profiles":[{"profileId":"p1","label":"Second","sourceKind":"test","lastImportedAt":1}]}"#,
        )
        .unwrap();
        let result = load(&data);
        assert_eq!(cost(&result)["state"], "unavailable");
        assert_eq!(
            result["subscriptions"][0]["accountLabel"],
            "Default account"
        );
        assert_eq!(result["accounts"][1]["accountLabel"], "Second");
    }
}
