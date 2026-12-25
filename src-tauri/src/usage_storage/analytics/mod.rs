mod calendar;
mod quota;
pub mod subscriptions;
#[cfg(test)]
mod tests;

use super::{Error, ProviderInstanceRef, scope};
use crate::plugin_engine::runtime::{
    UsageHistoryEntry as Entry, UsageHistoryEntryScope as Lane, UsageHistoryTotals,
    history_total_tokens,
};
pub use calendar::{Period, bounds};
use jiff::{Timestamp, tz::TimeZone};
pub use quota::{Cycle, quota_cycles};
use serde::Serialize;
use std::{
    borrow::Cow,
    collections::{BTreeMap, BTreeSet},
};

/// One normalized row from a single snapshot per account and origin.
pub struct Row<'a> {
    pub instance: &'a ProviderInstanceRef,
    pub local: bool,
    pub entry: &'a Entry,
    pub repository: Option<&'a str>,
    pub session: Option<&'a str>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum By {
    Provider,
    Account,
    Project,
    Repository,
    Model,
    Session,
    Weekday,
    Hour,
    Day,
}

#[derive(Debug, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
pub struct Key {
    pub provider: Option<String>,
    pub instance: Option<String>,
    pub value: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    #[serde(flatten)]
    metrics: UsageHistoryTotals,
    pub sessions: Option<usize>,
    pub active_days: Option<usize>,
    pub includes_local: bool,
    pub crosses_boundary: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub start_ms: i64,
    pub end_ms: i64,
    pub totals: Summary,
    pub groups: Vec<(Key, Summary)>,
    pub overlapping_local_rows: usize,
}

/// A validated row with its instants, so that several reports parse each row once.
struct ParsedRow<'a> {
    row: &'a Row<'a>,
    scope: (&'a str, &'a str),
    start: Timestamp,
    end: Timestamp,
    identity: String,
}

pub struct ParsedRows<'a>(Vec<ParsedRow<'a>>);

struct Selected<'a> {
    row: &'a Row<'a>,
    scope: (&'a str, &'a str),
    start: i64,
    end: i64,
    day: Option<String>,
    hour: Option<String>,
    weekday: Option<String>,
    entry: Cow<'a, Entry>,
    identity: &'a str,
    crosses: bool,
}

impl Selected<'_> {
    fn key(&self, by: By) -> Key {
        let scoped = matches!(by, By::Account | By::Session);
        Key {
            provider: (scoped || by == By::Provider).then(|| self.scope.0.to_owned()),
            instance: (scoped && !self.scope.1.is_empty()).then(|| self.scope.1.to_owned()),
            value: match by {
                By::Provider | By::Account => None,
                By::Project => self.entry.project.clone(),
                By::Repository => self.row.repository.map(str::to_owned),
                By::Session => self.row.session.map(str::to_owned),
                By::Model => self.entry.model.clone(),
                By::Day => self.day.clone(),
                By::Weekday => self.weekday.clone(),
                By::Hour => self.hour.clone(),
            },
        }
    }
}

fn summarize(rows: &[&Selected], period_totals: bool) -> Summary {
    let mut metrics = UsageHistoryTotals::default();
    let mut sessions = BTreeSet::new();
    let mut days = BTreeSet::new();
    let mut usage = false;
    let mut known_sessions = true;
    let mut known_days = true;
    for r in rows {
        metrics.add_entry(&r.entry);
        if !r.entry.reports_usage() {
            continue;
        }
        usage = true;
        if let Some(id) = r.row.session {
            sessions.insert((r.scope, id));
        } else {
            known_sessions = false;
        }
        if let Some(day) = &r.day {
            days.insert(day);
        } else {
            known_days = false;
        }
    }
    metrics.set_total_tokens(history_total_tokens(
        rows.iter().map(|r| (r.identity, r.entry.as_ref())),
        period_totals,
    ));
    Summary {
        metrics,
        sessions: (usage && known_sessions).then_some(sessions.len()),
        active_days: (usage && known_days).then_some(days.len()),
        includes_local: rows.iter().any(|r| r.row.local),
        crosses_boundary: rows.iter().any(|r| r.crosses),
    }
}

// Sorted starts and prefix maximum ends answer interval overlap in logarithmic time.
type Intervals = Vec<(i64, i64)>;

pub fn query(
    rows: &[Row],
    period: Period,
    now_ms: i64,
    zone: &TimeZone,
    by: By,
) -> Result<Report, Error> {
    ParsedRows::parse(rows)?.query(period, now_ms, zone, by)
}

impl<'a> ParsedRows<'a> {
    pub fn parse(rows: &'a [Row<'a>]) -> Result<Self, Error> {
        let instant = |text: &str| {
            text.parse::<Timestamp>()
                .map_err(|_| Error::Invalid("invalid history timestamp"))
        };
        rows.iter()
            .map(|row| {
                let scope = scope(row.instance)?;
                let start = instant(&row.entry.period_start)?;
                let end = instant(&row.entry.period_end)?;
                if start.as_millisecond() >= end.as_millisecond() {
                    return Err(Error::Invalid("empty history interval"));
                }
                Ok(ParsedRow {
                    row,
                    scope,
                    start,
                    end,
                    identity: serde_json::to_string(&(scope, row.local))?,
                })
            })
            .collect::<Result<_, _>>()
            .map(Self)
    }

    pub fn query(
        &self,
        period: Period,
        now_ms: i64,
        zone: &TimeZone,
        by: By,
    ) -> Result<Report, Error> {
        let range = bounds(period, now_ms, zone)?;
        let mut selected = Vec::new();
        let mut coverage = BTreeMap::<_, Intervals>::new();
        for parsed in &self.0 {
            let ParsedRow {
                row, scope, start, ..
            } = parsed;
            let (row, scope) = (*row, *scope);
            let (a, b) = (start.as_millisecond(), parsed.end.as_millisecond());
            if range.is_empty() || b <= range.start || a >= range.end {
                continue;
            }
            if !row.local {
                for (cost, reports) in [
                    (true, row.entry.reports_cost()),
                    (false, row.entry.reports_usage()),
                ] {
                    if reports {
                        coverage.entry((scope, cost)).or_default().push((a, b));
                    }
                }
            }
            let local = start.to_zoned(zone.clone());
            let last = Timestamp::from_millisecond(b - 1)
                .map_err(|_| Error::Invalid("invalid end"))?
                .to_zoned(zone.clone());
            let same_day = local.date() == last.date();
            let same_hour = same_day && local.hour() == last.hour();
            selected.push(Selected {
                row,
                scope,
                start: a,
                end: b,
                day: same_day.then(|| local.date().to_string()),
                weekday: same_day.then(|| local.weekday().to_monday_one_offset().to_string()),
                hour: same_hour.then(|| format!("{:02}", local.hour())),
                entry: Cow::Borrowed(row.entry),
                identity: &parsed.identity,
                // A row of the running day ends after now, but holds no usage from the future.
                crosses: a < range.start || (b > range.end && range.end < now_ms),
            });
        }
        for intervals in coverage.values_mut() {
            intervals.sort_unstable();
            let mut max = i64::MIN;
            for (_, end) in intervals {
                max = max.max(*end);
                *end = max;
            }
        }
        let mut skipped = 0;
        selected.retain_mut(|r| {
            if !r.row.local {
                return true;
            }
            let overlaps = |cost| {
                coverage.get(&(r.scope, cost)).is_some_and(|v| {
                    let n = v.partition_point(|&(start, _)| start < r.end);
                    n > 0 && v[n - 1].1 > r.start
                })
            };
            let cost = r.entry.reports_cost() && overlaps(true);
            let usage = r.entry.reports_usage() && overlaps(false);
            if cost || usage {
                skipped += 1;
            }
            match (
                r.entry.reports_cost() && !cost,
                r.entry.reports_usage() && !usage,
            ) {
                (false, false) => return false,
                (true, false) => r.entry.to_mut().scope = Some(Lane::Cost),
                (false, true) => r.entry.to_mut().scope = Some(Lane::Usage),
                _ => (),
            }
            true
        });
        let mut groups = BTreeMap::<_, Vec<_>>::new();
        for r in &selected {
            groups.entry(r.key(by)).or_default().push(r);
        }
        Ok(Report {
            start_ms: range.start,
            end_ms: range.end,
            totals: summarize(&selected.iter().collect::<Vec<_>>(), true),
            groups: groups
                .into_iter()
                .map(|(key, rows)| {
                    (
                        key,
                        summarize(
                            &rows,
                            !matches!(by, By::Model | By::Session | By::Repository),
                        ),
                    )
                })
                .collect(),
            overlapping_local_rows: skipped,
        })
    }
}

pub fn weekly_recap(rows: &[Row], now_ms: i64, zone: &TimeZone) -> Result<Report, Error> {
    query(rows, Period::PreviousWeek, now_ms, zone, By::Day)
}
