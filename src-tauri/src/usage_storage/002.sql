CREATE TABLE subscription_plan (
    id TEXT NOT NULL PRIMARY KEY,
    provider TEXT NOT NULL,
    name TEXT NOT NULL,
    limits TEXT NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE subscription_price (
    plan_id TEXT NOT NULL REFERENCES subscription_plan(id),
    effective_date TEXT NOT NULL,
    observed_ms INTEGER NOT NULL,
    price TEXT NOT NULL,
    PRIMARY KEY (plan_id, effective_date, observed_ms)
) STRICT, WITHOUT ROWID;

CREATE TABLE subscription (
    id TEXT NOT NULL PRIMARY KEY,
    provider TEXT NOT NULL,
    instance TEXT NOT NULL,
    plan_id TEXT NOT NULL REFERENCES subscription_plan(id),
    start_date TEXT NOT NULL,
    end_date TEXT,
    renewal_date TEXT,
    time_zone TEXT NOT NULL
) STRICT, WITHOUT ROWID;

CREATE INDEX subscription_scope ON subscription(provider, instance);
PRAGMA user_version = 2;
