CREATE TABLE quota (
    provider TEXT NOT NULL,
    instance TEXT NOT NULL,
    window_id TEXT NOT NULL,
    observed_ms INTEGER NOT NULL,
    source TEXT NOT NULL,
    freshness TEXT NOT NULL,
    reset_iso TEXT,
    duration_ms INTEGER,
    reading TEXT NOT NULL,
    PRIMARY KEY (provider, instance, window_id, observed_ms, source)
) STRICT, WITHOUT ROWID;

CREATE INDEX quota_cleanup ON quota(observed_ms);
PRAGMA user_version = 1;
