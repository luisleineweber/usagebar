use super::super::{Format, Freshness, Observation, Reading, Source, Store, Window};
use super::*;
use jiff::civil::date;

fn ms(s: &str) -> i64 {
    s.parse::<Timestamp>().unwrap().as_millisecond()
}
fn now() -> i64 {
    ms("2024-04-01T12:00:00Z")
}
fn account(id: &str) -> ProviderInstanceRef {
    ProviderInstanceRef {
        provider_id: "test".into(),
        instance_id: Some(id.into()),
    }
}
fn entry() -> Entry {
    serde_json::from_value(serde_json::json!({
        "periodStart":"2024-03-31T12:00:00Z","periodEnd":"2024-03-31T12:01:00Z",
        "totalTokens":12,"costUsd":0.5,"requests":1,"model":"a"
    }))
    .unwrap()
}
fn row<'a>(instance: &'a ProviderInstanceRef, entry: &'a Entry) -> Row<'a> {
    Row {
        instance,
        entry,
        local: false,
        session: Some("s"),
        repository: Some("repo"),
    }
}

#[test]
fn calendar() {
    let berlin = TimeZone::get("Europe/Berlin").unwrap();
    for (d, h) in [(date(2024, 3, 31), 23), (date(2024, 10, 27), 25)] {
        let r = bounds(Period::Custom { first: d, last: d }, now(), &berlin).unwrap();
        assert_eq!(r.end - r.start, h * 3600000);
    }
    use Period::*;
    for (p, days) in [
        (Today, 0),
        (CurrentWeek, 0),
        (CurrentMonth, 0),
        (Last7, 6),
        (Last30, 29),
        (Last90, 89),
    ] {
        let r = bounds(p, now(), &TimeZone::UTC).unwrap();
        assert_eq!(r.end - r.start, (days * 24 + 12) * 3600000_i64);
    }
    for (p, days) in [(Yesterday, 1), (PreviousWeek, 7), (PreviousMonth, 31)] {
        let r = bounds(p, now(), &TimeZone::UTC).unwrap();
        assert_eq!(r.end - r.start, days * 86400000_i64);
    }
}

#[test]
fn scoped_overlap_and_partial_charges() {
    let (a, b) = (account("a"), account("b"));
    let e = entry();
    let mut cost = e.clone();
    cost.scope = Some(Lane::Cost);
    cost.charged_cost_usd = Some(0.);
    let rows = [
        row(&a, &cost),
        Row {
            local: true,
            ..row(&a, &e)
        },
        Row {
            local: true,
            ..row(&b, &e)
        },
    ];
    let report = query(&rows, Period::Yesterday, now(), &TimeZone::UTC, By::Account).unwrap();
    assert_eq!(report.overlapping_local_rows, 1);
    assert_eq!(report.totals.metrics.total_tokens, Some(24.));
    assert_eq!(report.totals.metrics.cost_usd, Some(1.));
    assert_eq!(report.totals.metrics.charged_cost_usd, None);
    assert_eq!(report.groups[0].1.metrics.charged_cost_usd, Some(0.));
    assert_eq!(report.totals.sessions, Some(2));
    assert_eq!(report.totals.active_days, Some(1));
}

#[test]
fn recap_and_period_totals() {
    let a = account("a");
    let mut e = entry();
    e.period_total_tokens = Some(50.);
    let mut other = e.clone();
    other.model = Some("b".into());
    let rows = [
        row(&a, &e),
        row(&a, &other),
        Row {
            local: true,
            ..row(&a, &e)
        },
    ];
    let recap = weekly_recap(&rows, now(), &TimeZone::UTC).unwrap();
    assert_eq!(recap.totals.metrics.total_tokens, Some(50.));
    assert_eq!(recap.totals.metrics.requests, Some(2.));
    assert_eq!(recap.groups[0].0.value.as_deref(), Some("2024-03-31"));
    assert_eq!(
        serde_json::to_string(&recap).unwrap(),
        serde_json::to_string(&weekly_recap(&rows, now(), &TimeZone::UTC).unwrap()).unwrap()
    );
    let report = query(&rows, Period::Yesterday, now(), &TimeZone::UTC, By::Model).unwrap();
    assert_eq!(report.groups[0].1.metrics.total_tokens, Some(12.));
    assert_eq!(report.groups.len(), 2);
}

#[test]
fn ambiguous_buckets_and_missing_metrics_stay_unknown() {
    let a = account("a");
    let mut e = entry();
    e.period_start = "2024-03-30T23:59:00Z".into();
    e.total_tokens = None;
    let rows = [Row {
        session: None,
        ..row(&a, &e)
    }];
    for by in [By::Hour, By::Weekday, By::Day, By::Session] {
        let report = query(&rows, Period::Yesterday, now(), &TimeZone::UTC, by).unwrap();
        assert!(report.totals.crosses_boundary);
        assert_eq!(report.groups[0].0.value, None);
        assert_eq!(report.totals.sessions, None);
        assert_eq!(report.totals.active_days, None);
        assert_eq!(report.totals.metrics.total_tokens, None);
        assert_eq!(report.totals.metrics.requests, Some(1.));
    }
}

#[test]
fn adjacent_intervals_are_disjoint() {
    let a = account("a");
    let e = entry();
    let mut next = e.clone();
    next.period_start = e.period_end.clone();
    next.period_end = "2024-04-01T00:00:00Z".into();
    let rows = [
        row(&a, &e),
        Row {
            local: true,
            ..row(&a, &next)
        },
    ];
    let report = query(
        &rows,
        Period::Yesterday,
        now(),
        &TimeZone::UTC,
        By::Provider,
    )
    .unwrap();
    assert_eq!(report.overlapping_local_rows, 0);
    assert_eq!(report.totals.metrics.total_tokens, Some(24.));
    let today = query(&rows, Period::Today, now(), &TimeZone::UTC, By::Provider).unwrap();
    assert!(today.groups.is_empty());
    assert_eq!(today.totals.metrics.total_tokens, None);
}

#[test]
fn quota_evidence() {
    let mut store = Store(rusqlite::Connection::open_in_memory().unwrap());
    store.0.execute_batch(include_str!("../001.sql")).unwrap();
    let a = account("a");
    for (t, used, freshness) in [
        (1, 100., Freshness::Fresh),
        (2, 101., Freshness::Fresh),
        (3, 1., Freshness::Retained),
    ] {
        store
            .record(
                &a,
                &Observation {
                    observed_at_ms: t,
                    source: Source::Provider,
                    freshness,
                    windows: vec![Window {
                        window_id: "w".into(),
                        resets_at: Some("1970-01-01T00:00:01Z".into()),
                        period_duration_ms: Some(1000),
                        reading: Reading::Known {
                            used,
                            limit: Some(100.),
                            format: Format::Percent,
                        },
                    }],
                },
            )
            .unwrap();
    }
    let cycles = quota_cycles(&store, &a, "w", 0..1001, 1001).unwrap();
    assert_eq!(cycles.len(), 1);
    assert_eq!(cycles[0].first_observed_exhausted_ms, Some(1));
    assert_eq!(cycles[0].last_observed_ms, 2);
    assert_eq!(cycles[0].estimated_unused_at_reset, Some(0.));
}

#[test]
fn large_overlap_query() {
    let a = account("a");
    let e = entry();
    let rows: Vec<_> = (0..20000)
        .map(|i| Row {
            local: i % 2 == 0,
            ..row(&a, &e)
        })
        .collect();
    let start = std::time::Instant::now();
    let report = query(&rows, Period::Last90, now(), &TimeZone::UTC, By::Hour).unwrap();
    eprintln!("20000 rows: {:?}", start.elapsed());
    assert_eq!(report.overlapping_local_rows, 10000);
    assert_eq!(report.totals.metrics.requests, Some(10000.));
}

#[test]
fn the_running_day_does_not_cross_a_period_that_ends_now() {
    let a = account("a");
    let mut e = entry();
    e.period_start = "2024-04-01T00:00:00Z".into();
    e.period_end = "2024-04-02T00:00:00Z".into();
    let rows = [row(&a, &e)];
    let report = query(&rows, Period::Last7, now(), &TimeZone::UTC, By::Day).unwrap();
    assert!(!report.totals.crosses_boundary);
    assert_eq!(report.totals.active_days, Some(1));
}
