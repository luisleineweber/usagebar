use super::super::super::{Freshness, Observation, Reading, Window};
use super::super::{Entry, Period, Row};
use super::*;
use jiff::{Timestamp, civil::date};
use serde_json::{Value, json};
use std::ops::Range;

const DAY: i64 = 86_400_000;

fn ms(text: &str) -> i64 {
    text.parse::<Timestamp>().unwrap().as_millisecond()
}
fn day(text: &str) -> Date {
    text.parse().unwrap()
}
fn account(id: &str) -> ProviderInstanceRef {
    ProviderInstanceRef {
        provider_id: "test".into(),
        instance_id: Some(id.into()),
    }
}
fn store() -> Store {
    let db = rusqlite::Connection::open_in_memory().unwrap();
    db.execute_batch(include_str!("../../001.sql")).unwrap();
    db.execute_batch(include_str!("../../002.sql")).unwrap();
    Store(db)
}
fn manual(observed_at_ms: i64) -> Evidence {
    Evidence {
        source: Source::Manual,
        reference: None,
        observed_at_ms,
    }
}
fn plan(id: &str, limits: Vec<PlanLimit>) -> Plan {
    Plan {
        id: id.into(),
        provider_id: "test".into(),
        name: format!("Plan {id}"),
        limits,
    }
}
fn price(from: &str, amount: &str, currency: &str, unit: CycleUnit, count: u16) -> PriceEntry {
    PriceEntry {
        effective_date: day(from),
        charge: Charge::Known {
            price: Money::parse(amount, currency).unwrap(),
            cycle: BillingCycle { unit, count },
        },
        evidence: manual(ms("2024-01-01T00:00:00Z")),
    }
}
fn monthly_price(amount: &str) -> PriceEntry {
    price("2024-01-01", amount, "USD", CycleUnit::Month, 1)
}
fn subscription(plan: &str) -> Subscription {
    Subscription {
        id: "sub".into(),
        instance: account("a"),
        plan_id: plan.into(),
        start_date: date(2024, 1, 1),
        end_date: None,
        renewal_date: None,
        time_zone: "UTC".into(),
    }
}
fn subscribed(prices: &[PriceEntry]) -> Store {
    let mut store = store();
    store.save_plan(&plan("p", vec![])).unwrap();
    for entry in prices {
        store.record_price("p", entry).unwrap();
    }
    store.save_subscription(&subscription("p")).unwrap();
    store
}
fn march() -> Period {
    Period::Custom {
        first: date(2024, 3, 1),
        last: date(2024, 3, 31),
    }
}
fn ask<'a>(rows: &'a [Row<'a>]) -> Query<'a> {
    Query {
        rows,
        coverage: None,
        windows: &[],
        rates: &[],
        period: march(),
        now_ms: ms("2024-04-10T12:00:00Z"),
        stale_after_ms: None,
    }
}
fn full_march() -> Range<i64> {
    ms("2024-03-01T00:00:00Z")..ms("2024-04-01T00:00:00Z")
}

fn entry(day: u32, extra: Value) -> Entry {
    let mut value = json!({
        "periodStart": format!("2024-03-{day:02}T10:00:00Z"),
        "periodEnd": format!("2024-03-{day:02}T11:00:00Z"),
    });
    value
        .as_object_mut()
        .unwrap()
        .extend(extra.as_object().unwrap().clone());
    serde_json::from_value(value).unwrap()
}
fn row<'a>(instance: &'a ProviderInstanceRef, entry: &'a Entry, session: &'a str) -> Row<'a> {
    Row {
        instance,
        entry,
        local: false,
        repository: None,
        session: Some(session),
    }
}
fn run(store: &Store, q: &Query) -> SubscriptionReport {
    subscription_report(store, "sub", q).unwrap().unwrap()
}
fn value(metric: &Metric<Amount>) -> (i64, &str) {
    match metric {
        Metric::Known { value } | Metric::Estimated { value } => {
            (value.amount_minor, value.currency.as_str())
        }
        Metric::Unavailable { reason } => panic!("unavailable: {reason:?}"),
    }
}
fn reason<T>(metric: &Metric<T>) -> Reason {
    match metric {
        Metric::Unavailable { reason } => *reason,
        _ => panic!("available"),
    }
}

#[test]
fn money_is_exact_and_currency_aware() {
    for (text, currency, minor) in [
        ("19.99", "USD", 1999),
        ("0", "EUR", 0),
        ("20.5", "EUR", 2050),
        ("1500", "JPY", 1500),
        ("1.234", "KWD", 1234),
        ("0.290", "USD", 29),
    ] {
        assert_eq!(Money::parse(text, currency).unwrap().amount_minor, minor);
    }
    for (text, currency) in [
        ("19.999", "USD"),
        ("1.5", "JPY"),
        ("-1", "USD"),
        ("1,5", "EUR"),
        ("1e3", "USD"),
        ("", "USD"),
        ("1.", "USD"),
        ("5", "usd"),
        ("99999999999999999999999", "USD"),
    ] {
        assert!(Money::parse(text, currency).is_err(), "{text} {currency}");
    }
}

#[test]
fn cycles_normalize_without_rounding_drift() {
    use CycleUnit::*;
    for (amount, unit, count, month, year) in [
        ("20", Month, 1, 2000, 24000),
        ("100", Year, 1, 833, 10000),
        ("30", Month, 3, 1000, 12000),
        ("7", Week, 1, 3044, 36524),
        ("1", Day, 1, 3044, 36524),
        ("0", Month, 1, 0, 0),
    ] {
        let store = subscribed(&[price("2024-01-01", amount, "USD", unit, count)]);
        let report = run(&store, &ask(&[]));
        assert_eq!(value(&report.monthly_cost), (month, "USD"));
        assert_eq!(value(&report.annualized_cost), (year, "USD"));
        assert_eq!(value(&report.period_cost), (month, "USD"));
    }
}

#[test]
fn renewals_follow_the_calendar() {
    let month = BillingCycle {
        unit: CycleUnit::Month,
        count: 1,
    };
    let year = BillingCycle {
        unit: CycleUnit::Year,
        count: 1,
    };
    let fortnight = BillingCycle {
        unit: CycleUnit::Week,
        count: 2,
    };
    for (cycle, anchor, from, expected) in [
        (month, "2024-01-31", "2024-02-01", "2024-02-29"),
        (month, "2024-01-31", "2024-03-01", "2024-03-31"),
        (month, "2023-01-31", "2023-02-28", "2023-02-28"),
        (month, "2024-01-31", "2024-04-30", "2024-04-30"),
        (month, "2024-12-15", "2024-12-16", "2025-01-15"),
        (month, "2024-06-15", "2024-02-20", "2024-03-15"),
        (year, "2024-02-29", "2024-03-01", "2025-02-28"),
        (year, "2024-02-29", "2027-03-01", "2028-02-29"),
        (fortnight, "2024-02-20", "2024-02-21", "2024-03-05"),
        (fortnight, "2024-02-20", "2024-02-06", "2024-02-06"),
    ] {
        assert_eq!(cycle.next(day(anchor), day(from)).unwrap(), day(expected));
    }
    // A clamped renewal keeps the original day, an unrelated one replaces it.
    let start = date(2023, 1, 31);
    assert_eq!(month.anchor(start, date(2023, 2, 28)).unwrap(), start);
    let moved = date(2023, 2, 27);
    assert_eq!(month.anchor(start, moved).unwrap(), moved);
}

#[test]
fn renewal_uses_the_subscription_time_zone() {
    let mut store = subscribed(&[monthly_price("20")]);
    let mut sub = subscription("p");
    let mut q = ask(&[]);
    q.now_ms = ms("2024-03-30T23:30:00Z");
    assert_eq!(reason(&run(&store, &q).next_renewal), Reason::Missing);
    sub.renewal_date = Some(date(2024, 1, 30));
    // Already March 31 in Berlin, still March 30 in New York.
    for (zone, date, at) in [
        ("Europe/Berlin", "2024-04-30", "2024-04-29T22:00:00Z"),
        ("America/New_York", "2024-03-30", "2024-03-30T04:00:00Z"),
    ] {
        sub.time_zone = zone.into();
        store.save_subscription(&sub).unwrap();
        let Metric::Known { value } = run(&store, &q).next_renewal else {
            panic!()
        };
        assert_eq!((value.date.as_str(), value.at_ms), (date, ms(at)));
    }
    sub.end_date = Some(date(2024, 4, 15));
    sub.time_zone = "Europe/Berlin".into();
    store.save_subscription(&sub).unwrap();
    assert_eq!(reason(&run(&store, &q).next_renewal), Reason::Ended);
    sub.time_zone = "Mars/Base".into();
    assert!(store.save_subscription(&sub).is_err());
}

#[test]
fn price_history_applies_by_effective_date() {
    let mut store = subscribed(&[
        monthly_price("31"),
        price("2024-03-11", "62", "USD", CycleUnit::Month, 1),
    ]);
    // 10 days at 1.00 and 21 days at 2.00.
    let report = run(&store, &ask(&[]));
    assert_eq!(value(&report.period_cost), (5200, "USD"));
    assert_eq!(value(&report.monthly_cost), (6200, "USD"));

    // A later observation corrects the same date without erasing the first.
    let mut fix = price("2024-03-11", "31", "USD", CycleUnit::Month, 1);
    assert!(store.record_price("p", &fix).is_err());
    fix.evidence.observed_at_ms += 1;
    store.record_price("p", &fix).unwrap();
    store.record_price("p", &fix).unwrap();
    assert_eq!(store.prices("p").unwrap().len(), 3);
    let report = run(&store, &ask(&[]));
    assert_eq!(value(&report.period_cost), (3100, "USD"));
}

#[test]
fn unavailable_prices_stay_distinct() {
    let with = |charge: Charge| PriceEntry {
        charge,
        ..monthly_price("1")
    };
    for (prices, expected, state) in [
        (vec![], Reason::Missing, "missing"),
        (vec![with(Charge::Unknown)], Reason::Unknown, "unknown"),
        (
            vec![with(Charge::Unsupported)],
            Reason::Unsupported,
            "unsupported",
        ),
    ] {
        let report = run(&subscribed(&prices), &ask(&[]));
        assert_eq!(reason(&report.monthly_cost), expected);
        assert_eq!(reason(&report.period_cost), expected);
        assert_eq!(serde_json::to_value(&report.price).unwrap()["state"], state);
        assert_eq!(report.plan.is_none(), prices.is_empty());
        assert!(report.plan.is_none_or(|p| p.monthly_price_usd.is_none()));
    }
    let store = subscribed(&[monthly_price("0")]);
    let mut q = ask(&[]);
    assert!(matches!(run(&store, &q).price, PriceStatus::Known { .. }));
    q.stale_after_ms = Some(30 * DAY);
    let report = run(&store, &q);
    assert!(matches!(report.price, PriceStatus::Stale { .. }));
    assert_eq!(value(&report.monthly_cost), (0, "USD"));
    assert_eq!(report.plan.unwrap().provenance.freshness, Freshness::Stale);
}

#[test]
fn currencies_need_an_explicit_rate() {
    let a = account("a");
    let e = entry(5, json!({"costUsd": 44.0, "totalTokens": 1, "requests": 1}));
    let rows = [row(&a, &e, "s")];
    let store = subscribed(&[price("2024-01-01", "20", "EUR", CycleUnit::Month, 1)]);
    let mut q = ask(&rows);
    let report = run(&store, &q);
    assert_eq!(value(&report.period_cost), (2000, "EUR"));
    assert_eq!(
        reason(&report.api_equivalent_multiplier),
        Reason::NoExchangeRate
    );
    assert_eq!(report.value, SubscriptionValue::Unknown);

    let rates = [ExchangeRate {
        from: "EUR".into(),
        to: "USD".into(),
        rate: "1.10".into(),
        source: "user".into(),
        as_of_ms: 1,
    }];
    q.rates = &rates;
    let report = run(&store, &q);
    assert_eq!(
        report.api_equivalent_multiplier,
        Metric::Estimated { value: 2. }
    );
    assert_eq!(report.exchange_rates, rates);
    assert_eq!(value(&report.period_cost), (2000, "EUR"));

    let mixed = subscribed(&[
        monthly_price("31"),
        price("2024-03-11", "31", "EUR", CycleUnit::Month, 1),
    ]);
    assert_eq!(value(&run(&mixed, &q).period_cost), (3310, "USD"));
    q.rates = &[];
    assert_eq!(
        reason(&run(&mixed, &q).period_cost),
        Reason::MixedCurrencies
    );
    let mut zero = rates.clone();
    zero[0].rate = "0".into();
    q.rates = &zero;
    assert!(subscription_report(&store, "sub", &q).is_err());
}

#[test]
fn usage_metrics_are_scoped_and_costs_stay_separate() {
    let (a, b) = (account("a"), account("b"));
    let first = entry(
        5,
        json!({"costUsd": 30.0, "chargedCostUsd": 2.0, "totalTokens": 9, "requests": 1}),
    );
    let second = entry(
        6,
        json!({"costUsd": 10.0, "chargedCostUsd": 0.0, "totalTokens": 1, "requests": 1}),
    );
    let zero = entry(
        7,
        json!({"costUsd": 0.0, "chargedCostUsd": 0.0, "totalTokens": 0, "requests": 0}),
    );
    let rows = [
        row(&a, &first, "s1"),
        row(&a, &second, "s2"),
        row(&a, &zero, "s2"),
        row(&b, &first, "s3"),
    ];
    let store = subscribed(&[monthly_price("20")]);
    let march = [full_march()];
    let mut q = ask(&rows);
    q.coverage = Some(UsageCoverage {
        source: Source::Provider,
        freshness: Freshness::Fresh,
        intervals: &march,
    });
    let report = run(&store, &q);
    assert_eq!(value(&report.api_equivalent_cost), (4000, "USD"));
    assert_eq!(report.charged_cost_usd, Metric::Known { value: 2. });
    assert_eq!(
        report.api_equivalent_multiplier,
        Metric::Estimated { value: 2. }
    );
    assert_eq!(report.active_days, Metric::Known { value: 2 });
    assert_eq!(value(&report.cost_per_active_day), (1000, "USD"));
    assert_eq!(value(&report.cost_per_session), (1000, "USD"));
    assert_eq!(report.activity, Activity::Active);
    assert_eq!(report.confidence, Confidence::High);
    assert_eq!(
        serde_json::to_value(&report.value).unwrap(),
        json!({"state": "estimated", "equivalentApiCostUsd": 40.0, "monthlyPriceUsd": 20.0})
    );
    assert_eq!(
        serde_json::to_value(report.plan.unwrap()).unwrap()["monthlyPriceUsd"],
        20.0
    );

    // A free plan has no multiplier. A partial month has no monthly comparison.
    let free = subscribed(&[monthly_price("0")]);
    assert_eq!(
        reason(&run(&free, &q).api_equivalent_multiplier),
        Reason::ZeroPrice
    );
    q.period = Period::Custom {
        first: date(2024, 3, 2),
        last: date(2024, 3, 31),
    };
    let report = run(&store, &q);
    assert_eq!(report.value, SubscriptionValue::Unknown);
    assert_eq!(value(&report.period_cost), (1935, "USD"));
}

#[test]
fn incomplete_usage_is_not_zero() {
    let a = account("a");
    let e = entry(5, json!({"requests": 3}));
    let rows = [Row {
        session: None,
        ..row(&a, &e, "")
    }];
    let store = subscribed(&[monthly_price("20")]);
    let report = run(&store, &ask(&rows));
    assert_eq!(reason(&report.api_equivalent_cost), Reason::IncompleteUsage);
    assert_eq!(reason(&report.charged_cost_usd), Reason::IncompleteUsage);
    assert_eq!(reason(&report.cost_per_session), Reason::IncompleteUsage);
    assert_eq!(report.active_days, Metric::Known { value: 1 });
    let report = run(&store, &ask(&[]));
    assert_eq!(reason(&report.api_equivalent_cost), Reason::Missing);
    assert_eq!(reason(&report.active_days), Reason::Missing);
    assert_eq!(report.confidence, Confidence::Low);
}

#[test]
fn inactivity_needs_complete_fresh_provider_coverage() {
    let store = subscribed(&[monthly_price("20")]);
    let whole = [
        ms("2024-03-15T00:00:00Z")..ms("2024-05-01T00:00:00Z"),
        ms("2024-02-01T00:00:00Z")..ms("2024-03-15T00:00:00Z"),
    ];
    let gap = [
        ms("2024-03-01T00:00:00Z")..ms("2024-03-15T05:00:00Z"),
        ms("2024-03-15T06:00:00Z")..ms("2024-04-01T00:00:00Z"),
    ];
    let unknown = |reason| Activity::Unknown { reason };
    let check = |source, freshness, intervals: &[Range<i64>]| {
        let mut q = ask(&[]);
        q.coverage = Some(UsageCoverage {
            source,
            freshness,
            intervals,
        });
        run(&store, &q)
    };
    assert_eq!(run(&store, &ask(&[])).activity, unknown(Reason::Missing));
    let report = check(Source::Provider, Freshness::Fresh, &gap);
    assert_eq!(report.coverage.covered_days, 30);
    assert_eq!(report.activity, unknown(Reason::InsufficientCoverage));
    assert_eq!(
        check(Source::Local, Freshness::Fresh, &whole).activity,
        unknown(Reason::InsufficientCoverage)
    );
    assert_eq!(
        check(Source::Provider, Freshness::Retained, &whole).activity,
        unknown(Reason::Stale)
    );
    let report = check(Source::Provider, Freshness::Fresh, &whole);
    assert_eq!(report.activity, Activity::Inactive);
    assert_eq!(value(&report.api_equivalent_cost), (0, "USD"));
    assert_eq!(report.active_days, Metric::Known { value: 0 });
    assert_eq!(reason(&report.cost_per_active_day), Reason::NoActiveDays);
    assert_eq!(reason(&report.cost_per_session), Reason::NoSessions);
    assert_eq!(reason(&report.charged_cost_usd), Reason::Missing);
}

#[test]
fn suppressed_local_rows_lower_confidence_and_block_inactivity() {
    let a = account("a");
    let zero = entry(5, json!({"costUsd": 0.0, "totalTokens": 0, "requests": 0}));
    let mut wide = entry(5, json!({"costUsd": 9.0, "totalTokens": 9, "requests": 1}));
    wide.period_end = "2024-03-05T23:00:00Z".into();
    let rows = [
        row(&a, &zero, "s"),
        Row {
            local: true,
            ..row(&a, &wide, "s")
        },
    ];
    let store = subscribed(&[monthly_price("20")]);
    let march = [full_march()];
    let mut q = ask(&rows);
    q.coverage = Some(UsageCoverage {
        source: Source::Provider,
        freshness: Freshness::Fresh,
        intervals: &march,
    });
    let report = run(&store, &q);
    assert_eq!(report.coverage.overlapping_local_rows, 1);
    assert!(report.coverage.usage_may_be_understated);
    assert_eq!(report.confidence, Confidence::Low);
    assert_eq!(
        report.activity,
        Activity::Unknown {
            reason: Reason::InsufficientCoverage
        }
    );
}

#[test]
fn periods_clip_to_the_subscription() {
    let mut store = subscribed(&[monthly_price("31")]);
    let mut sub = subscription("p");
    sub.start_date = date(2024, 3, 11);
    sub.end_date = Some(date(2024, 3, 21));
    store.save_subscription(&sub).unwrap();
    let a = account("a");
    let before = entry(5, json!({"costUsd": 9.0, "totalTokens": 9, "requests": 1}));
    let rows = [row(&a, &before, "s")];
    let mut q = ask(&rows);
    let report = run(&store, &q);
    assert_eq!(report.coverage.subscribed_days, 10);
    assert_eq!(value(&report.period_cost), (1000, "USD"));
    assert_eq!(reason(&report.api_equivalent_cost), Reason::Missing);
    q.period = Period::Yesterday;
    assert_eq!(
        subscription_report(&store, "sub", &q).unwrap().unwrap_err(),
        Reason::OutsideSubscription
    );
    // The first instant of a day belongs to that day.
    q.period = Period::Today;
    q.now_ms = ms("2024-03-11T00:00:00Z");
    assert_eq!(run(&store, &q).coverage.subscribed_days, 1);
}

#[test]
fn records_are_validated_and_isolated() {
    let mut store = subscribed(&[monthly_price("20")]);
    let sub = subscription("p");
    let mut other = sub.clone();
    other.id = "other".into();
    assert!(store.save_subscription(&other).is_err());
    other.instance = account("b");
    store.save_subscription(&other).unwrap();
    assert_eq!(
        store.subscriptions(&account("a")).unwrap(),
        vec![sub.clone()]
    );
    assert_eq!(store.subscriptions(&account("b")).unwrap(), [other]);

    // End first, then switch plans from that same day.
    store.save_plan(&plan("p2", vec![])).unwrap();
    let mut changed = sub.clone();
    changed.plan_id = "p2".into();
    assert!(store.save_subscription(&changed).is_err());
    changed.id = "next".into();
    changed.start_date = date(2024, 6, 1);
    let mut ended = sub.clone();
    ended.end_date = Some(changed.start_date);
    store.save_subscription(&ended).unwrap();
    store.save_subscription(&changed).unwrap();
    assert_eq!(
        store.subscriptions(&account("a")).unwrap(),
        [ended, changed]
    );

    let mut foreign = plan("p", vec![]);
    foreign.provider_id = "x".into();
    assert!(store.save_plan(&foreign).is_err());
    assert_eq!(store.plans("test").unwrap().len(), 2);
    assert!(store.record_price("nope", &monthly_price("1")).is_err());
    let mut unsourced = monthly_price("1");
    unsourced.evidence.observed_at_ms = 5;
    for source in [Source::Provider, Source::Local, Source::Derived] {
        unsourced.evidence.source = source;
        assert!(store.record_price("p", &unsourced).is_err());
    }
    unsourced.evidence.source = Source::Provider;
    unsourced.evidence.reference = Some("https://example.com/pricing".into());
    store.record_price("p", &unsourced).unwrap();
}

#[test]
fn records_use_camel_case_json() {
    let mut sub = subscription("p");
    sub.end_date = Some(date(2024, 3, 1));
    let value = serde_json::to_value(&sub).unwrap();
    assert_eq!(value["startDate"], "2024-01-01");
    assert_eq!(value["endDate"], "2024-03-01");
    assert_eq!(value["renewalDate"], Value::Null);
    assert_eq!(serde_json::from_value::<Subscription>(value).unwrap(), sub);
    let value = serde_json::to_value(monthly_price("20")).unwrap();
    assert_eq!(value["charge"]["price"]["amountMinor"], 2000);
    assert_eq!(value["charge"]["cycle"]["unit"], "month");
    assert_eq!(value["evidence"]["source"], "manual");
}

fn requests() -> Format {
    Format::Count {
        suffix: "requests".into(),
    }
}
fn limit(value: LimitValue) -> PlanLimit {
    PlanLimit {
        window_id: "day".into(),
        period_duration_ms: Some(DAY),
        value,
        evidence: manual(ms("2024-03-01T00:00:00Z")),
    }
}
fn known(amount: f64, format: Format) -> LimitValue {
    LimitValue::Known {
        limit: amount,
        format,
    }
}
/// One sample at 12:00 per day in March, reset at the following midnight.
fn sample(store: &mut Store, day: i64, used: f64, format: Format) {
    let start = full_march().start + (day - 1) * DAY;
    store
        .record(
            &account("a"),
            &Observation {
                observed_at_ms: start + DAY / 2,
                source: Source::Provider,
                freshness: Freshness::Fresh,
                windows: vec![Window {
                    window_id: "day".into(),
                    resets_at: Some(
                        Timestamp::from_millisecond(start + DAY)
                            .unwrap()
                            .to_string(),
                    ),
                    period_duration_ms: Some(DAY),
                    reading: Reading::Known {
                        used,
                        limit: Some(100.),
                        format,
                    },
                }],
            },
        )
        .unwrap();
}
fn first_days(last: i8) -> Query<'static> {
    let mut q = ask(&[]);
    q.period = Period::Custom {
        first: date(2024, 3, 1),
        last: date(2024, 3, last),
    };
    q
}

#[test]
fn utilization_counts_completed_cycles() {
    let mut store = subscribed(&[monthly_price("20")]);
    for (day, used) in [(1, 100.), (2, 50.), (3, 0.), (4, 50.)] {
        sample(&mut store, day, used, Format::Percent);
    }
    let mut q = first_days(5);
    q.windows = &["day", "other"];
    let report = run(&store, &q);
    // The reset at the exclusive end of the period would not count.
    let Metric::Estimated { value } = &report.windows[0].utilization else {
        panic!()
    };
    assert_eq!((value.completed_cycles, value.exhausted_cycles), (4, 1));
    assert_eq!(value.possible_cycles, Some(5));
    assert_eq!(value.exhaustion_frequency, 0.25);
    assert_eq!(value.average_utilization, 0.5);
    assert_eq!(value.average_unused, 0.5);
    assert_eq!(reason(&report.windows[1].utilization), Reason::Missing);
    // Quota use proves activity even without history rows.
    assert_eq!(report.activity, Activity::Active);
}

#[test]
fn simulation_replays_comparable_limits() {
    let mut store = subscribed(&[monthly_price("20")]);
    for (day, used) in [(1, 10.), (2, 60.), (3, 100.), (4, 49.), (5, 50.)] {
        sample(&mut store, day, used, requests());
    }
    store
        .save_plan(&plan("small", vec![limit(known(50., requests()))]))
        .unwrap();
    store.record_price("small", &monthly_price("5")).unwrap();
    let q = first_days(6);
    let result = simulate_plan(&store, "sub", "small", &q).unwrap().unwrap();
    assert_eq!(value(&result.monthly_price_difference), (-1500, "USD"));
    let expected = LimitImpact::Estimated {
        completed_cycles: 5,
        limit_violations: 3,
        unresolved_cycles: 0,
        affected_days: 3,
        coverage: 5. / 6.,
        confidence: Confidence::Medium,
    };
    assert_eq!(result.impact, expected);
    assert_eq!(
        serde_json::to_value(&result.impact).unwrap()["limitViolations"],
        3
    );

    let mut aged = first_days(6);
    aged.stale_after_ms = Some(DAY);
    let result = simulate_plan(&store, "sub", "small", &aged)
        .unwrap()
        .unwrap();
    assert_eq!(reason(&result.monthly_price_difference), Reason::Stale);

    // Demand beyond an exhausted current limit is unknown, not absent.
    store
        .save_plan(&plan("large", vec![limit(known(200., requests()))]))
        .unwrap();
    let result = simulate_plan(&store, "sub", "large", &q).unwrap().unwrap();
    assert_eq!(reason(&result.monthly_price_difference), Reason::Missing);
    let LimitImpact::Estimated {
        limit_violations,
        unresolved_cycles,
        confidence,
        ..
    } = result.impact
    else {
        panic!()
    };
    assert_eq!((limit_violations, unresolved_cycles), (0, 1));
    assert_eq!(confidence, Confidence::Low);

    store
        .save_plan(&plan("open", vec![limit(LimitValue::Unlimited)]))
        .unwrap();
    let result = simulate_plan(&store, "sub", "open", &q).unwrap().unwrap();
    assert!(matches!(
        result.impact,
        LimitImpact::Estimated {
            limit_violations: 0,
            unresolved_cycles: 0,
            ..
        }
    ));
    assert!(simulate_plan(&store, "sub", "p", &q).is_err());
}

#[test]
fn simulation_refuses_unreliable_limits() {
    let mut store = subscribed(&[monthly_price("20")]);
    for day in 1..=3 {
        sample(&mut store, day, 40., requests());
    }
    let mut q = first_days(4);
    q.windows = &["day"];
    let mut weekly = limit(known(50., requests()));
    weekly.period_duration_ms = Some(7 * DAY);
    for (id, limits, expected) in [
        ("none", vec![], Reason::Missing),
        ("unknown", vec![limit(LimitValue::Unknown)], Reason::Unknown),
        (
            "unsupported",
            vec![limit(LimitValue::Unsupported)],
            Reason::Unsupported,
        ),
        (
            "percent",
            vec![limit(known(50., Format::Percent))],
            Reason::NotComparable,
        ),
        (
            "unit",
            vec![limit(known(50., Format::Dollars))],
            Reason::NotComparable,
        ),
        ("duration", vec![weekly], Reason::NotComparable),
    ] {
        store.save_plan(&plan(id, limits)).unwrap();
        let result = simulate_plan(&store, "sub", id, &q).unwrap().unwrap();
        assert_eq!(
            result.impact,
            LimitImpact::Unavailable { reason: expected },
            "{id}"
        );
    }
    store
        .save_plan(&plan("ok", vec![limit(known(50., requests()))]))
        .unwrap();
    let ok = |q: &Query| {
        simulate_plan(&store, "sub", "ok", q)
            .unwrap()
            .unwrap()
            .impact
    };
    assert!(matches!(ok(&q), LimitImpact::Estimated { .. }));
    q.stale_after_ms = Some(DAY);
    assert_eq!(
        ok(&q),
        LimitImpact::Unavailable {
            reason: Reason::Stale
        }
    );
    q.stale_after_ms = None;
    q.period = march();
    assert_eq!(
        ok(&q),
        LimitImpact::InsufficientData {
            completed_cycles: 3,
            possible_cycles: 31
        }
    );
}
