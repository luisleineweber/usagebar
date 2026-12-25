//! Local quota history. Open once on a worker with the app data directory.
//! Only pass successful observations. On probe failure, keep the original
//! evidence and report the error separately. No probe or billing I/O here.

pub use crate::plugin_engine::runtime::ProviderInstanceRef;
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use std::{ops::Range, path::Path};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};

pub mod analytics;
#[cfg(test)]
mod tests;

#[derive(Debug)]
pub enum Error {
    Database(rusqlite::Error),
    Encoding(serde_json::Error),
    UnsupportedVersion(i64),
    Invalid(&'static str),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Database(error) => write!(f, "The local usage database failed: {error}"),
            Self::Encoding(error) => write!(f, "A stored usage record is unreadable: {error}"),
            Self::UnsupportedVersion(version) => write!(
                f,
                "The local usage database has version {version}, which this UsageBar cannot read"
            ),
            Self::Invalid(reason) => write!(f, "Invalid usage data: {reason}"),
        }
    }
}

impl From<rusqlite::Error> for Error {
    fn from(error: rusqlite::Error) -> Self {
        Self::Database(error)
    }
}
impl From<serde_json::Error> for Error {
    fn from(error: serde_json::Error) -> Self {
        Self::Encoding(error)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Source {
    Provider,
    Local,
    Manual,
    Derived,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Freshness {
    Fresh,
    Stale,
    Retained,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Format {
    Percent,
    Dollars,
    Count { suffix: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Reading {
    Known {
        used: f64,
        limit: Option<f64>,
        format: Format,
    },
    Unknown,
    Unsupported,
    Missing,
    Inactive,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Window {
    pub window_id: String,
    pub resets_at: Option<String>,
    pub period_duration_ms: Option<i64>,
    pub reading: Reading,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Observation {
    pub observed_at_ms: i64,
    pub source: Source,
    pub freshness: Freshness,
    pub windows: Vec<Window>,
}

pub struct Store(Connection);

/// Neighbouring readings are mostly equal, so a column is decoded only when its text changes.
struct Decoded<T>(Option<(String, T)>);

impl<T> Default for Decoded<T> {
    fn default() -> Self {
        Self(None)
    }
}

impl<T: Clone + serde::de::DeserializeOwned> Decoded<T> {
    fn read(&mut self, row: &rusqlite::Row, column: usize) -> Result<T, Error> {
        let text = row
            .get_ref(column)?
            .as_str()
            .map_err(rusqlite::Error::from)?;
        if let Some((last, value)) = &self.0
            && last == text
        {
            return Ok(value.clone());
        }
        let value: T = serde_json::from_str(text)?;
        self.0 = Some((text.to_owned(), value.clone()));
        Ok(value)
    }
}

fn scope(instance: &ProviderInstanceRef) -> Result<(&str, &str), Error> {
    let provider = instance.provider_id.trim();
    if provider.is_empty() {
        return Err(Error::Invalid("empty provider"));
    }
    Ok((
        provider,
        instance.instance_id.as_deref().unwrap_or_default().trim(),
    ))
}

impl Store {
    /// Migrations are atomic. Return errors without replacing an unreadable database.
    pub fn open(directory: &Path) -> Result<Self, Error> {
        let mut db = Connection::open(directory.join("quota-history.sqlite3"))?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let version = tx.query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))?;
        let migrations = [include_str!("001.sql"), include_str!("002.sql")];
        let pending = usize::try_from(version)
            .ok()
            .and_then(|applied| migrations.get(applied..))
            .ok_or(Error::UnsupportedVersion(version))?;
        for migration in pending {
            tx.execute_batch(migration)?;
        }
        tx.prepare(
            "SELECT provider, instance, window_id, observed_ms, source,
                    freshness, reset_iso, duration_ms, reading FROM quota LIMIT 0",
        )?;
        tx.commit()?;
        Ok(Self(db))
    }

    /// Insert all windows atomically. First result per scope, window, instant
    /// and source wins. Replaying a retained result cannot refresh it.
    pub fn record(
        &mut self,
        instance: &ProviderInstanceRef,
        sample: &Observation,
    ) -> Result<usize, Error> {
        let (provider, account) = scope(instance)?;
        if sample.observed_at_ms < 0 {
            return Err(Error::Invalid("negative observation time"));
        }
        let source = serde_json::to_string(&sample.source)?;
        let freshness = serde_json::to_string(&sample.freshness)?;
        let tx = self.0.transaction()?;
        let mut inserted = 0;
        for window in &sample.windows {
            if window.window_id.trim().is_empty()
                || window.period_duration_ms.is_some_and(|ms| ms <= 0)
            {
                return Err(Error::Invalid("invalid quota window"));
            }
            if let Some(reset) = &window.resets_at {
                OffsetDateTime::parse(reset, &Rfc3339)
                    .map_err(|_| Error::Invalid("invalid reset"))?;
            }
            if let Reading::Known { used, limit, .. } = &window.reading
                && (!used.is_finite() || limit.is_some_and(|n| !n.is_finite()))
            {
                return Err(Error::Invalid("non-finite amount"));
            }
            inserted += tx.execute(
                "INSERT INTO quota(provider, instance, window_id, observed_ms, source,
                    freshness, reset_iso, duration_ms, reading)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT(provider, instance, window_id, observed_ms, source) DO NOTHING",
                params![
                    provider,
                    account,
                    window.window_id,
                    sample.observed_at_ms,
                    source,
                    freshness,
                    window.resets_at,
                    window.period_duration_ms,
                    serde_json::to_string(&window.reading)?
                ],
            )?;
        }
        tx.commit()?;
        Ok(inserted)
    }

    /// Forecasts, analytics, subscriptions and notifications can stream one
    /// window in UTC [start, end) order, with one window per observation.
    /// Resolve local calendar boundaries before calling. For estimates use
    /// only authoritative provider readings with matching resets and units.
    /// For charts, pass a positive bucket width in ms to get the last reading
    /// per UTC bucket, source, reset, duration and format. Gaps stay empty.
    pub fn history(
        &self,
        instance: &ProviderInstanceRef,
        window_id: &str,
        range: Range<i64>,
        bucket_ms: Option<i64>,
        mut visit: impl FnMut(Observation),
    ) -> Result<(), Error> {
        let (provider, account) = scope(instance)?;
        if range.start > range.end || bucket_ms.is_some_and(|ms| ms <= 0) {
            return Err(Error::Invalid("invalid range or resolution"));
        }
        let base = "SELECT observed_ms, source, freshness, reset_iso, duration_ms, reading
                    FROM quota WHERE provider=?1 AND instance=?2 AND window_id=?3
                    AND observed_ms>=?4 AND observed_ms<?5";
        let sql = match bucket_ms {
            None => format!("{base} ORDER BY observed_ms, source"),
            Some(_) => format!(
                "WITH samples AS ({base}), ranked AS (
                SELECT *, row_number() OVER (
                    PARTITION BY observed_ms / ?6, source, reset_iso, duration_ms,
                                 json_extract(reading, '$.format')
                    ORDER BY observed_ms DESC) AS position FROM samples)
                SELECT observed_ms, source, freshness, reset_iso, duration_ms, reading
                FROM ranked WHERE position=1 ORDER BY observed_ms, source"
            ),
        };
        let mut stmt = self.0.prepare(&sql)?;
        let args = params![
            provider,
            account,
            window_id,
            range.start,
            range.end,
            bucket_ms
        ];
        let mut rows = stmt.query(&args[..stmt.parameter_count()])?;
        let (mut source, mut freshness) = (Decoded::default(), Decoded::default());
        let mut reading = Decoded::default();
        while let Some(row) = rows.next()? {
            visit(Observation {
                observed_at_ms: row.get(0)?,
                source: source.read(row, 1)?,
                freshness: freshness.read(row, 2)?,
                windows: vec![Window {
                    window_id: window_id.to_owned(),
                    resets_at: row.get(3)?,
                    period_duration_ms: row.get(4)?,
                    reading: reading.read(row, 5)?,
                }],
            });
        }
        Ok(())
    }

    /// Every scope and window with stored readings. Seeks from key to key, so the
    /// cost depends on the number of windows and not on the length of the history.
    /// A single row value comparison would read every row of the current window.
    pub fn windows(&self) -> Result<Vec<(ProviderInstanceRef, String)>, Error> {
        let mut stmt = self.0.prepare(
            "SELECT provider, instance, window_id FROM (
                 SELECT * FROM (SELECT 0 AS step, provider, instance, window_id FROM quota
                     WHERE provider=?1 AND instance=?2 AND window_id>?3
                     ORDER BY window_id LIMIT 1)
                 UNION ALL
                 SELECT * FROM (SELECT 1, provider, instance, window_id FROM quota
                     WHERE provider=?1 AND instance>?2
                     ORDER BY instance, window_id LIMIT 1)
                 UNION ALL
                 SELECT * FROM (SELECT 2, provider, instance, window_id FROM quota
                     WHERE provider>?1
                     ORDER BY provider, instance, window_id LIMIT 1)
             ) ORDER BY step LIMIT 1",
        )?;
        let mut found = Vec::new();
        let mut last = (String::new(), String::new(), String::new());
        while let Some(next) = stmt
            .query_row(params![last.0, last.1, last.2], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?))
            })
            .optional()?
        {
            last = next;
            let (provider_id, instance, window_id) = last.clone();
            found.push((
                ProviderInstanceRef {
                    provider_id,
                    instance_id: (!instance.is_empty()).then_some(instance),
                },
                window_id,
            ));
        }
        Ok(found)
    }

    /// Latest stored reading of one window from one source, optionally only a known one.
    pub fn latest(
        &self,
        instance: &ProviderInstanceRef,
        window_id: &str,
        source: Source,
        known: bool,
    ) -> Result<Option<Observation>, Error> {
        let (provider, account) = scope(instance)?;
        let at: Option<i64> = self
            .0
            .query_row(
                "SELECT observed_ms FROM quota
                 WHERE provider=? AND instance=? AND window_id=? AND source=?
                 AND (NOT ? OR json_extract(reading, '$.state')='known')
                 ORDER BY observed_ms DESC LIMIT 1",
                params![
                    provider,
                    account,
                    window_id,
                    serde_json::to_string(&source)?,
                    known
                ],
                |row| row.get(0),
            )
            .optional()?;
        let mut latest = None;
        if let Some(at) = at {
            self.history(instance, window_id, at..at + 1, None, |sample| {
                if sample.source == source {
                    latest = Some(sample);
                }
            })?;
        }
        Ok(latest)
    }

    /// Explicit maintenance only. Supply a trusted UTC time after resume or
    /// clock changes. No automatic pruning on open or out-of-order inserts.
    pub fn prune(&self, now_ms: i64, retention_ms: i64) -> Result<usize, Error> {
        if now_ms < 0 || retention_ms <= 0 {
            return Err(Error::Invalid("invalid retention"));
        }
        Ok(self.0.execute(
            "DELETE FROM quota WHERE observed_ms < ?",
            [now_ms - retention_ms],
        )?)
    }
}
