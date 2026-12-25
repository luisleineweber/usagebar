use super::*;
use crate::usage_storage::{Format, Window};

/// Hourly cumulative readings, same UTC weekday and hour on successive weeks.
/// The last point is held out until all predictions have been made.
#[test]
fn replay_against_window_average() {
    let weeks = [
        [10., 20., 30., 40., 50.],
        [30., 50., 50., 50., 50.],
        [5., 10., 20., 40., 60.],
        [20., 40., 60., 60., 60.],
        [10., 20., 30., 40., 50.],
    ];
    let mut errors = [0.0; 5];
    for (index, week) in weeks.iter().enumerate().skip(1) {
        fixture(|store| {
            for (i, &used) in week[..4].iter().enumerate() {
                store
                    .record(&account("a"), &sample((i as i64 + 1) * 60, used))
                    .unwrap();
            }
            let Forecast::Estimated {
                projected_at_reset: Some(engine),
                ..
            } = get(store, 240).forecast
            else {
                panic!("missing forecast")
            };
            let [a, b, c, d] = <[f64; 4]>::try_from(&week[..4]).unwrap();
            let baseline = d * 1.25;
            // Least squares on x = 1..4 and exponentially smoothed hourly deltas.
            let regression = d + (-1.5 * a - 0.5 * b + 0.5 * c + 1.5 * d) / 5.;
            let ewma = d + 0.5 * (d - c) + 0.25 * (c - b) + 0.25 * (b - a);
            let seasonal =
                d + weeks[..index].iter().map(|w| w[4] - w[3]).sum::<f64>() / index as f64;
            for (error, prediction) in errors
                .iter_mut()
                .zip([baseline, regression, ewma, seasonal, engine])
            {
                *error += (prediction - week[4]).abs();
            }
        });
    }
    let mae = errors.map(|total| total / (weeks.len() - 1) as f64);
    eprintln!("MAE baseline, regression, EWMA, seasonal, engine: {mae:?}");
    assert_eq!(mae[0], 9.375);
    assert_eq!(mae[4], 2.5);
}

fn account(name: &str) -> ProviderInstanceRef {
    ProviderInstanceRef {
        provider_id: "example".into(),
        instance_id: Some(name.into()),
    }
}

fn fixture(run: impl FnOnce(&mut Store)) {
    let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir(&path).unwrap();
    run(&mut Store::open(&path).unwrap());
    std::fs::remove_dir_all(path).unwrap();
}

fn sample(minute: i64, used: f64) -> Observation {
    Observation {
        observed_at_ms: minute * 60_000,
        source: Source::Provider,
        freshness: Freshness::Fresh,
        windows: vec![Window {
            window_id: "session".into(),
            period_duration_ms: Some(5 * HOUR),
            resets_at: Some("1970-01-01T05:00:00Z".into()),
            reading: Reading::Known {
                used,
                limit: Some(100.0),
                format: Format::Percent,
            },
        }],
    }
}

fn get(store: &Store, minute: i64) -> Report {
    read(
        store,
        &account("a"),
        "session",
        Policy::Fixed,
        minute * 60_000,
        HOUR,
    )
    .unwrap()
}

#[test]
fn unknown_limits_and_expired_windows_have_no_live_warning() {
    fixture(|store| {
        let mut missing = sample(45, 99.);
        missing.windows[0].reading = Reading::Known {
            used: 99.,
            limit: None,
            format: Format::Percent,
        };
        store.record(&account("a"), &missing).unwrap();
        let report = get(store, 45);
        assert_eq!(report.remaining, None);
        assert_eq!(
            serde_json::to_value(report.forecast).unwrap(),
            serde_json::json!({"state":"unavailable","reason":"noLimit"})
        );
        let mut local = sample(46, 100.);
        local.source = Source::Local;
        store.record(&account("a"), &local).unwrap();
        assert_eq!(get(store, 46).warning_percent, None);
        store.record(&account("a"), &sample(299, 100.)).unwrap();
        let expired = get(store, 300);
        assert_eq!(expired.warning_percent, None);
        assert!(matches!(
            expired.forecast,
            Forecast::Unavailable {
                reason: Reason::Stale
            }
        ));
    })
}

#[test]
fn scopes_history_and_selects_first_limit() {
    fixture(|store| {
        for (minute, used) in [(30, 10.), (45, 20.), (60, 40.), (61, 99.)] {
            store.record(&account("a"), &sample(minute, used)).unwrap();
        }
        store.record(&account("b"), &sample(59, 95.)).unwrap();
        let report = get(store, 60);
        assert_eq!(report.remaining, Some(60.));
        assert_eq!(report.current_per_hour, Some(80.));
        assert_eq!(report.recent_per_hour, Some(60.));
        assert_eq!(report.historical_per_hour, Some(60.));
        assert!(matches!(
            report.forecast,
            Forecast::Estimated {
                projected_at_reset: Some(200.),
                sustainable_per_hour: Some(15.),
                exhaustion_at_ms: Some(9_000_000),
                runtime_ms: Some(5_400_000),
                confidence: Confidence::Medium,
                at_risk_before_reset: Some(true)
            }
        ));
        let mut weekly = sample(60, 99.);
        weekly.windows[0].window_id = "weekly".into();
        weekly.windows[0].period_duration_ms = Some(168 * HOUR);
        weekly.windows[0].resets_at = Some("1970-01-07T00:00:00Z".into());
        store.record(&account("a"), &weekly).unwrap();
        let other = read(store, &account("a"), "weekly", Policy::Fixed, HOUR, 0).unwrap();
        assert_eq!(limiting(&[report, other]).unwrap().window_id, "weekly");
    })
}

#[test]
fn warnings_are_measured_and_idle_blocks_extrapolation() {
    fixture(|store| {
        for (minute, used, warning) in [
            (1, 0., None),
            (2, 69., None),
            (15, 70., Some(70)),
            (30, 85., Some(85)),
            (80, 85., Some(85)),
            (95, 85., Some(85)),
            (96, 95., Some(95)),
            (97, 101., Some(95)),
        ] {
            store.record(&account("a"), &sample(minute, used)).unwrap();
            let report = get(store, minute);
            assert_eq!(report.warning_percent, warning);
            match minute {
                1 => assert!(matches!(
                    report.forecast,
                    Forecast::Estimated {
                        projected_at_reset: Some(0.),
                        ..
                    }
                )),
                2 => assert!(matches!(report.forecast, Forecast::Unavailable { .. })),
                95 => assert!(matches!(
                    report.forecast,
                    Forecast::Estimated {
                        exhaustion_at_ms: None,
                        ..
                    }
                )),
                97 => assert_eq!(report.remaining, Some(0.)),
                _ => {}
            }
        }
    })
}

#[test]
fn excludes_incompatible_evidence_and_never_models_rolling_refills() {
    fixture(|store| {
        let mut old = sample(35, 12.);
        old.windows[0].resets_at = Some("1970-01-01T04:00:00Z".into());
        store.record(&account("a"), &old).unwrap();
        let mut dollars = sample(36, 15.);
        dollars.windows[0].reading = Reading::Known {
            used: 15.,
            limit: Some(100.),
            format: Format::Dollars,
        };
        store.record(&account("a"), &dollars).unwrap();
        store.record(&account("a"), &sample(45, 30.)).unwrap();
        assert_eq!(get(store, 45).historical_per_hour, None);
        store.record(&account("a"), &sample(60, 40.)).unwrap();
        let rolling = read(store, &account("a"), "session", Policy::Rolling, HOUR, 0).unwrap();
        assert_eq!(rolling.current_per_hour, Some(40.));
        assert!(matches!(rolling.forecast, Forecast::Unavailable { .. }));
        let mut retained = sample(61, 55.);
        retained.freshness = Freshness::Retained;
        store.record(&account("a"), &retained).unwrap();
        assert!(matches!(
            get(store, 61).forecast,
            Forecast::Unavailable {
                reason: Reason::Stale
            }
        ));
        assert_eq!(get(store, 125).remaining, None);
    })
}
