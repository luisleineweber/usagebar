use super::*;

struct TestDir(std::path::PathBuf);

impl std::ops::Deref for TestDir {
    type Target = std::path::Path;

    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

impl Drop for TestDir {
    fn drop(&mut self) {
        std::fs::remove_dir_all(&self.0).unwrap();
    }
}

fn directory() -> TestDir {
    let path = std::env::temp_dir().join(format!("usagebar-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&path).unwrap();
    TestDir(path)
}

fn account(id: Option<&str>) -> ProviderInstanceRef {
    ProviderInstanceRef {
        provider_id: "example".into(),
        instance_id: id.map(String::from),
    }
}

fn sample(ms: i64) -> Observation {
    Observation {
        observed_at_ms: ms,
        source: Source::Provider,
        freshness: Freshness::Fresh,
        windows: vec![Window {
            window_id: "weekly".into(),
            resets_at: Some("2026-10-25T02:30:00+02:00".into()),
            period_duration_ms: Some(604800000),
            reading: Reading::Known {
                used: 0.,
                limit: None,
                format: Format::Percent,
            },
        }],
    }
}

fn read(store: &Store, id: &ProviderInstanceRef, bucket: Option<i64>) -> Vec<Observation> {
    let mut found = Vec::new();
    store
        .history(id, "weekly", 10..100, bucket, |s| found.push(s))
        .unwrap();
    found
}

#[test]
fn restart_replay_and_account_switches() {
    let dir = directory();
    let id = account(Some("a"));
    let mut store = Store::open(&dir).unwrap();
    for ms in [90, 10, 9, 100] {
        assert_eq!(store.record(&id, &sample(ms)).unwrap(), 1);
    }
    drop(store);
    let mut store = Store::open(&dir).unwrap();
    let mut replay = sample(10);
    replay.freshness = Freshness::Retained;
    assert_eq!(store.record(&account(Some(" a ")), &replay).unwrap(), 0);
    let mut other = id.clone();
    other.provider_id = "other".into();
    for scope in [other, account(None), account(Some("b"))] {
        store.record(&scope, &sample(50)).unwrap();
        assert_eq!(read(&store, &scope, None), [sample(50)]);
    }
    assert_eq!(read(&store, &id, None), [sample(10), sample(90)]);
    assert!(store.prune(100, 0).is_err());
    assert_eq!(store.prune(100, 90).unwrap(), 1);
    assert_eq!(store.prune(100, 89).unwrap(), 1);
    assert_eq!(read(&store, &id, None), [sample(90)]);
}

#[test]
fn bucket_preserves_dst_reset_units_and_sources() {
    let dir = directory();
    let mut store = Store::open(&dir).unwrap();
    let id = account(None);
    let mut reset = sample(40);
    reset.windows[0].resets_at = Some("2026-10-25T02:30:00+01:00".into());
    let mut local = sample(30);
    local.source = Source::Local;
    local.freshness = Freshness::Stale;
    let mut dollars = sample(50);
    dollars.windows[0].reading = Reading::Known {
        used: 1.,
        limit: Some(2.),
        format: Format::Dollars,
    };
    for s in [&sample(10), &sample(20), &reset, &local, &dollars] {
        store.record(&id, s).unwrap();
    }
    assert_eq!(
        read(&store, &id, Some(100)),
        [sample(20), local, reset, dollars]
    );
    assert!(read(&store, &account(Some("x")), None).is_empty());
}

#[test]
fn invalid_window_rolls_back_whole_observation() {
    let dir = directory();
    let mut store = Store::open(&dir).unwrap();
    let id = account(None);
    let mut s = sample(10);
    let mut second = s.windows[0].clone();
    second.window_id = "daily".into();
    second.resets_at = Some("invalid".into());
    s.windows.push(second);
    assert!(matches!(store.record(&id, &s), Err(Error::Invalid(_))));
    assert!(read(&store, &id, None).is_empty());
    s.windows[1].resets_at = None;
    for reading in [
        Reading::Unknown,
        Reading::Unsupported,
        Reading::Missing,
        Reading::Inactive,
    ] {
        s.windows[1].reading = reading.clone();
        assert_eq!(store.record(&id, &s).unwrap(), 2);
        let mut result = Vec::new();
        store
            .history(
                &id,
                "daily",
                s.observed_at_ms..s.observed_at_ms + 1,
                None,
                |row| result.push(row.windows[0].reading.clone()),
            )
            .unwrap();
        assert_eq!(result, [reading]);
        s.observed_at_ms += 1;
    }
}

#[test]
fn failed_migration_rolls_back_and_can_retry_without_losing_existing_rows() {
    let dir = directory();
    let db = Connection::open(dir.join("quota-history.sqlite3")).unwrap();
    db.execute_batch(
        "CREATE TABLE legacy(n INTEGER); INSERT INTO legacy VALUES (42);
                      CREATE INDEX quota_cleanup ON legacy(n);",
    )
    .unwrap();
    assert!(matches!(Store::open(&dir), Err(Error::Database(_))));
    assert_eq!(
        db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        0
    );
    db.execute_batch("DROP INDEX quota_cleanup").unwrap();
    Store::open(&dir).unwrap();
    assert_eq!(
        db.query_row("SELECT n FROM legacy", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        42
    );
}

#[test]
fn unreadable_database_is_not_replaced() {
    let dir = directory();
    let path = dir.join("quota-history.sqlite3");
    let bytes = b"unreadable history";
    std::fs::write(&path, bytes).unwrap();
    assert!(matches!(Store::open(&dir), Err(Error::Database(_))));
    assert_eq!(std::fs::read(path).unwrap(), bytes);
}

#[test]
fn future_database_is_left_intact() {
    let dir = directory();
    let mut store = Store::open(&dir).unwrap();
    store.record(&account(None), &sample(15)).unwrap();
    store.0.execute_batch("PRAGMA user_version=3").unwrap();
    drop(store);
    assert!(matches!(
        Store::open(&dir),
        Err(Error::UnsupportedVersion(3))
    ));
    let db = Connection::open(dir.join("quota-history.sqlite3")).unwrap();
    assert_eq!(
        db.query_row("SELECT observed_ms FROM quota", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        15
    );
}

#[test]
fn version_1_database_gains_subscriptions_and_keeps_quota_rows() {
    let dir = directory();
    let path = dir.join("quota-history.sqlite3");
    let db = Connection::open(&path).unwrap();
    db.execute_batch(include_str!("001.sql")).unwrap();
    let mut store = Store(db);
    store.record(&account(None), &sample(15)).unwrap();
    drop(store);
    for _ in 0..2 {
        let store = Store::open(&dir).unwrap();
        assert_eq!(read(&store, &account(None), None), [sample(15)]);
        assert!(store.plans("example").unwrap().is_empty());
    }
    let db = Connection::open(path).unwrap();
    assert_eq!(
        db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        2
    );
}

#[test]
fn windows_lists_each_scope_once_in_order() {
    let dir = directory();
    let mut store = Store::open(&dir).unwrap();
    assert_eq!(store.windows().unwrap(), []);
    let mut expected = Vec::new();
    for provider in ["alpha", "beta"] {
        for instance in [None, Some("one"), Some("two")] {
            let id = ProviderInstanceRef {
                provider_id: provider.into(),
                instance_id: instance.map(Into::into),
            };
            for window in ["session", "weekly"] {
                for at in [1, 2, 3] {
                    let mut observation = sample(at);
                    observation.windows.truncate(1);
                    observation.windows[0].window_id = window.into();
                    store.record(&id, &observation).unwrap();
                }
                expected.push((id.clone(), window.to_owned()));
            }
        }
    }
    assert_eq!(store.windows().unwrap(), expected);
}
