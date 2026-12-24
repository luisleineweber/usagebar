//! Cost and value of one subscription over a calendar period.

use super::super::super::{Error, Freshness, ProviderInstanceRef, Source, Store, scope};
use super::super::{By, Cycle, Period, Report, Row, Summary, bounds, query, quota_cycles};
use super::billing::{midnight, tomorrow};
use super::money::{Exact, Ratio};
use super::{Amount, Charge, ExchangeRate, Plan, PriceEntry, Subscription};
use jiff::{Timestamp, civil::Date, tz::TimeZone};
use serde::Serialize;
use std::{collections::BTreeMap, ops::Range};

/// Why a metric has no value. None of these mean zero.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Reason {
    Missing,
    Unknown,
    Unsupported,
    Stale,
    OutsideSubscription,
    Ended,
    MixedCurrencies,
    NoExchangeRate,
    ZeroPrice,
    NoActiveDays,
    NoSessions,
    IncompleteUsage,
    InsufficientCoverage,
    CrossesBoundary,
    InconsistentEvidence,
    NotComparable,
}

pub(super) type Outcome<T> = Result<T, Reason>;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Metric<T> {
    Known { value: T },
    Estimated { value: T },
    Unavailable { reason: Reason },
}

impl<T> Metric<T> {
    pub(super) fn known(outcome: Outcome<T>) -> Self {
        match outcome {
            Ok(value) => Self::Known { value },
            Err(reason) => Self::Unavailable { reason },
        }
    }

    pub(super) fn estimated(outcome: Outcome<T>) -> Self {
        match outcome {
            Ok(value) => Self::Estimated { value },
            Err(reason) => Self::Unavailable { reason },
        }
    }
}

/// Intervals in which the producer states that it saw all usage of this account.
/// Without this statement, absent rows prove nothing.
pub struct UsageCoverage<'a> {
    pub source: Source,
    pub freshness: Freshness,
    pub intervals: &'a [Range<i64>],
}

pub struct Query<'a> {
    pub rows: &'a [Row<'a>],
    pub coverage: Option<UsageCoverage<'a>>,
    /// Quota windows to report in addition to those named in the plan limits.
    pub windows: &'a [&'a str],
    pub rates: &'a [ExchangeRate],
    pub period: Period,
    pub now_ms: i64,
    /// Age at which plan prices and limits count as stale. `None` disables the check.
    pub stale_after_ms: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Confidence {
    Low,
    Medium,
    High,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Activity {
    Active,
    /// Complete, fresh provider coverage without any usage.
    Inactive,
    Unknown {
        reason: Reason,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum PriceStatus {
    Known { entry: PriceEntry },
    Stale { entry: PriceEntry },
    Unknown { entry: PriceEntry },
    Unsupported { entry: PriceEntry },
    Missing,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Renewal {
    pub date: String,
    /// Start of the local renewal day. Providers rarely publish the exact time.
    pub at_ms: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverageReport {
    pub subscribed_days: usize,
    pub covered_days: usize,
    pub source: Option<Source>,
    pub freshness: Option<Freshness>,
    pub includes_local: bool,
    pub crosses_boundary: bool,
    pub overlapping_local_rows: usize,
    /// Usage and API-equivalent value are lower bounds. Costs per unit are upper bounds.
    pub usage_may_be_understated: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Utilization {
    pub completed_cycles: usize,
    pub exhausted_cycles: usize,
    /// Most cycles that fit the period, when the window has a known duration.
    pub possible_cycles: Option<usize>,
    pub exhaustion_frequency: f64,
    pub average_utilization: f64,
    pub average_unused: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowReport {
    pub window_id: String,
    /// Fractions from 0 to 1 over completed cycles with evidence.
    pub utilization: Metric<Utilization>,
    pub cycles: Vec<Cycle>,
}

/// `SubscriptionPlan` in src/lib/domain.ts.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanSummary {
    pub instance: ProviderInstanceRef,
    pub name: String,
    pub monthly_price_usd: Option<f64>,
    pub provenance: Provenance,
}

/// `DataProvenance` in src/lib/domain.ts.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Provenance {
    pub source: Source,
    pub observed_at_ms: i64,
    pub freshness: Freshness,
}

/// `SubscriptionValue` in src/lib/domain.ts. Estimated only for one completed calendar
/// month with a full subscription, so both amounts describe the same interval.
#[derive(Debug, PartialEq, Serialize)]
#[serde(
    tag = "state",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SubscriptionValue {
    Unknown,
    Estimated {
        equivalent_api_cost_usd: f64,
        monthly_price_usd: f64,
    },
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubscriptionReport {
    pub subscription_id: String,
    /// Null without any price entry, because then no provenance exists.
    pub plan: Option<PlanSummary>,
    pub start_ms: i64,
    pub end_ms: i64,
    pub price: PriceStatus,
    pub next_renewal: Metric<Renewal>,
    pub monthly_cost: Metric<Amount>,
    pub annualized_cost: Metric<Amount>,
    /// Subscription cost of the evaluated days, by share of each calendar month.
    pub period_cost: Metric<Amount>,
    pub active_days: Metric<usize>,
    pub cost_per_active_day: Metric<Amount>,
    pub cost_per_session: Metric<Amount>,
    /// Usage at API list prices. An estimate, not money saved.
    pub api_equivalent_cost: Metric<Amount>,
    /// Amount the provider reported as charged. Never derived from the estimate.
    pub charged_cost_usd: Metric<f64>,
    /// API-equivalent cost divided by the subscription cost of the same days.
    pub api_equivalent_multiplier: Metric<f64>,
    pub value: SubscriptionValue,
    pub activity: Activity,
    pub windows: Vec<WindowReport>,
    pub coverage: CoverageReport,
    pub confidence: Confidence,
    /// Caller-supplied rates, echoed because converted values depend on them.
    pub exchange_rates: Vec<ExchangeRate>,
}

/// Subscribed local days within the requested period, up to today.
pub(super) struct Span {
    pub(super) zone: TimeZone,
    pub(super) first: Date,
    pub(super) last: Date,
    pub(super) start_ms: i64,
    pub(super) end_ms: i64,
}

pub(super) fn local_date(ms: i64, zone: &TimeZone) -> Result<Date, Error> {
    Timestamp::from_millisecond(ms)
        .map(|t| t.to_zoned(zone.clone()).date())
        .map_err(|_| Error::Invalid("calendar out of range"))
}

impl Span {
    pub(super) fn new(
        subscription: &Subscription,
        period: Period,
        now_ms: i64,
    ) -> Result<Option<Self>, Error> {
        let zone = subscription.zone()?;
        let range = bounds(period, now_ms, &zone)?;
        let first = local_date(range.start, &zone)?.max(subscription.start_date);
        // Exactly at midnight a current period is empty but its first day has begun.
        let mut last =
            local_date((range.end - 1).max(range.start), &zone)?.min(local_date(now_ms, &zone)?);
        if let Some(end) = subscription.end_date {
            last = last.min(
                end.yesterday()
                    .map_err(|_| Error::Invalid("calendar out of range"))?,
            );
        }
        if first > last {
            return Ok(None);
        }
        let start_ms = midnight(first, &zone)?;
        let end_ms = midnight(tomorrow(last)?, &zone)?.min(now_ms);
        Ok(Some(Self {
            zone,
            first,
            last,
            start_ms,
            end_ms,
        }))
    }

    fn days(&self) -> impl Iterator<Item = Date> + '_ {
        std::iter::successors(Some(self.first), |day| day.tomorrow().ok())
            .take_while(|day| *day <= self.last)
    }

    fn is_complete_month(&self, now_ms: i64) -> Result<bool, Error> {
        Ok(self.first == self.first.first_of_month()
            && self.last == self.first.last_of_month()
            && midnight(tomorrow(self.last)?, &self.zone)? <= now_ms)
    }
}

pub(super) fn is_stale(observed_at_ms: i64, now_ms: i64, stale_after_ms: Option<i64>) -> bool {
    stale_after_ms.is_some_and(|age| now_ms.saturating_sub(observed_at_ms) >= age)
}

/// Latest observation of the latest entry effective on that day.
fn effective(prices: &[PriceEntry], day: Date) -> Option<&PriceEntry> {
    prices.iter().rfind(|entry| entry.effective_date <= day)
}

pub(super) fn monthly(prices: &[PriceEntry], day: Date) -> Result<Outcome<Exact>, Error> {
    Ok(match effective(prices, day).map(|entry| &entry.charge) {
        Some(Charge::Known { price, cycle }) => Ok(cycle.monthly(&price.exact()?)?),
        Some(Charge::Unknown) => Err(Reason::Unknown),
        Some(Charge::Unsupported) => Err(Reason::Unsupported),
        None => Err(Reason::Missing),
    })
}

pub(super) fn price_status(prices: &[PriceEntry], day: Date, q: &Query) -> PriceStatus {
    let Some(entry) = effective(prices, day).cloned() else {
        return PriceStatus::Missing;
    };
    match entry.charge {
        Charge::Unknown => PriceStatus::Unknown { entry },
        Charge::Unsupported => PriceStatus::Unsupported { entry },
        Charge::Known { .. }
            if is_stale(entry.evidence.observed_at_ms, q.now_ms, q.stale_after_ms) =>
        {
            PriceStatus::Stale { entry }
        }
        Charge::Known { .. } => PriceStatus::Known { entry },
    }
}

fn period_cost(
    prices: &[PriceEntry],
    span: &Span,
    rates: &[ExchangeRate],
) -> Result<Outcome<Exact>, Error> {
    // Group days by price entry and month so every full month costs exactly one month.
    let mut shares = BTreeMap::<_, i128>::new();
    for day in span.days() {
        let entry = prices.iter().rposition(|p| p.effective_date <= day);
        *shares.entry((entry, day.first_of_month())).or_default() += 1;
    }
    let mut parts = Vec::new();
    for ((entry, month), days) in shares {
        let price = match entry {
            Some(index) => monthly(&prices[index..=index], prices[index].effective_date)?,
            None => Err(Reason::Missing),
        };
        match price {
            Ok(price) => parts.push(price.times(days, month.days_in_month().into())?),
            Err(reason) => return Ok(Err(reason)),
        }
    }
    let currency = match parts.first() {
        Some(first) if parts.iter().all(|p| p.currency == first.currency) => first.currency.clone(),
        _ => "USD".to_owned(),
    };
    let mut major = Ratio::ZERO;
    for part in parts {
        let Some(part) = part.convert(&currency, rates)? else {
            return Ok(Err(Reason::MixedCurrencies));
        };
        major = major.add(part.major)?;
    }
    Ok(Ok(Exact { major, currency }))
}

fn next_renewal(
    subscription: &Subscription,
    prices: &[PriceEntry],
    now_ms: i64,
) -> Result<Outcome<Renewal>, Error> {
    let zone = subscription.zone()?;
    let day = local_date(now_ms, &zone)?.max(subscription.start_date);
    if subscription.end_date.is_some_and(|end| end <= day) {
        return Ok(Err(Reason::Ended));
    }
    let Some(renewal) = subscription.renewal_date else {
        return Ok(Err(Reason::Missing));
    };
    let cycle = match effective(prices, day).map(|entry| &entry.charge) {
        Some(Charge::Known { cycle, .. }) => cycle,
        Some(Charge::Unknown) => return Ok(Err(Reason::Unknown)),
        Some(Charge::Unsupported) => return Ok(Err(Reason::Unsupported)),
        None => return Ok(Err(Reason::Missing)),
    };
    let anchor = cycle.anchor(subscription.start_date, renewal)?;
    let date = cycle.next(anchor, day)?;
    if subscription.end_date.is_some_and(|end| end <= date) {
        return Ok(Err(Reason::Ended));
    }
    Ok(Ok(Renewal {
        date: date.to_string(),
        at_ms: midnight(date, &zone)?,
    }))
}

/// `None` when the metrics can neither confirm nor rule out usage.
fn used(summary: &Summary) -> Option<bool> {
    let m = &summary.metrics;
    let any = [m.total_tokens, m.requests, m.cost_usd, m.charged_cost_usd]
        .iter()
        .flatten()
        .any(|value| *value > 0.);
    if any {
        return Some(true);
    }
    (m.total_tokens == Some(0.) || m.requests == Some(0.)).then_some(false)
}

/// Analytics counts days with rows. Here a day with known zero usage is not active.
fn active_days(usage: &Report) -> Outcome<usize> {
    let mut days = 0;
    for (key, summary) in &usage.groups {
        match (used(summary), &key.value) {
            (Some(false), _) => (),
            (Some(true), Some(_)) => days += 1,
            (Some(true), None) => return Err(Reason::CrossesBoundary),
            (None, _) => return Err(Reason::IncompleteUsage),
        }
    }
    if usage.groups.is_empty() {
        return Err(Reason::Missing);
    }
    Ok(days)
}

fn covered_days(span: &Span, intervals: &[Range<i64>]) -> Result<usize, Error> {
    let mut sorted: Vec<_> = intervals.iter().filter(|i| i.start < i.end).collect();
    sorted.sort_unstable_by_key(|i| i.start);
    let mut merged = Vec::<Range<i64>>::new();
    for interval in sorted {
        match merged.last_mut() {
            Some(last) if interval.start <= last.end => last.end = last.end.max(interval.end),
            _ => merged.push(interval.clone()),
        }
    }
    let mut covered = 0;
    for day in span.days() {
        let start = midnight(day, &span.zone)?;
        let end = midnight(tomorrow(day)?, &span.zone)?.min(span.end_ms);
        covered += usize::from(merged.iter().any(|i| i.start <= start && i.end >= end));
    }
    Ok(covered)
}

/// Cycles of one window. Contradictory samples make the window unavailable, not the report.
pub(super) fn window_cycles(
    store: &Store,
    instance: &ProviderInstanceRef,
    window: &str,
    span: &Span,
    now_ms: i64,
) -> Result<Outcome<Vec<Cycle>>, Error> {
    let range = span.start_ms..span.end_ms;
    match quota_cycles(store, instance, window, range, now_ms) {
        Ok(cycles) => Ok(Ok(cycles)),
        Err(Error::Invalid(_)) => Ok(Err(Reason::InconsistentEvidence)),
        Err(error) => Err(error),
    }
}

/// Most whole or partial cycles in the span, if all cycles share a known duration.
pub(super) fn possible_cycles(cycles: &[Cycle], span: &Span) -> Option<usize> {
    let duration = cycles.first()?.duration_ms.filter(|ms| *ms > 0)?;
    if cycles.iter().any(|c| c.duration_ms != Some(duration)) {
        return None;
    }
    let length = span.end_ms - span.start_ms;
    let whole = length / duration + i64::from(length % duration != 0);
    usize::try_from(whole).ok()
}

fn utilization(cycles: &[Cycle], span: &Span) -> Outcome<Utilization> {
    let unused: Vec<_> = cycles
        .iter()
        .filter_map(|c| Some((c, c.estimated_unused_at_reset? / c.limit)))
        .collect();
    if unused.is_empty() {
        return Err(Reason::Missing);
    }
    let exhausted = unused
        .iter()
        .filter(|(c, _)| c.first_observed_exhausted_ms.is_some())
        .count();
    let count = unused.len() as f64;
    let average_unused = unused.iter().map(|(_, share)| share).sum::<f64>() / count;
    Ok(Utilization {
        completed_cycles: unused.len(),
        exhausted_cycles: exhausted,
        possible_cycles: possible_cycles(cycles, span),
        exhaustion_frequency: exhausted as f64 / count,
        average_utilization: 1. - average_unused,
        average_unused,
    })
}

pub(super) fn window_ids<'a>(q: &Query<'a>, plans: &[&'a Plan]) -> Vec<&'a str> {
    let mut ids: Vec<&str> = q.windows.to_vec();
    ids.extend(
        plans
            .iter()
            .flat_map(|plan| plan.limits.iter().map(|limit| limit.window_id.as_str())),
    );
    ids.sort_unstable();
    ids.dedup();
    ids
}

fn activity(
    usage: &Report,
    windows: &[WindowReport],
    coverage: &CoverageReport,
    span: &Span,
) -> Activity {
    let unknown = |reason| Activity::Unknown { reason };
    if usage.groups.iter().any(|(_, s)| used(s) == Some(true)) {
        return Activity::Active;
    }
    // Quota consumption also proves usage, if its window began inside the period.
    let mut consumed = windows.iter().flat_map(|w| &w.cycles).filter(|c| {
        c.first_observed_exhausted_ms.is_some()
            || c.estimated_unused_at_reset.is_some_and(|n| n < c.limit)
    });
    let mut earlier = false;
    if consumed.any(|c| {
        let inside = c
            .duration_ms
            .is_some_and(|ms| c.reset_ms - ms >= span.start_ms);
        earlier |= !inside;
        inside
    }) {
        return Activity::Active;
    }
    if earlier {
        return unknown(Reason::CrossesBoundary);
    }
    if usage.groups.iter().any(|(_, s)| used(s).is_none()) {
        return unknown(Reason::IncompleteUsage);
    }
    match coverage.freshness {
        None => return unknown(Reason::Missing),
        Some(Freshness::Fresh) => (),
        Some(_) => return unknown(Reason::Stale),
    }
    if coverage.source != Some(Source::Provider) || coverage.usage_may_be_understated {
        return unknown(Reason::InsufficientCoverage);
    }
    Activity::Inactive
}

fn confidence(coverage: &CoverageReport, price: &PriceStatus) -> Confidence {
    let fresh = coverage.freshness == Some(Freshness::Fresh);
    let half = coverage.covered_days * 2 >= coverage.subscribed_days;
    if !fresh
        || !half
        || coverage.overlapping_local_rows > 0
        || !matches!(price, PriceStatus::Known { .. })
    {
        return Confidence::Low;
    }
    if coverage.source == Some(Source::Provider)
        && !coverage.usage_may_be_understated
        && !coverage.includes_local
        && !coverage.crosses_boundary
    {
        return Confidence::High;
    }
    Confidence::Medium
}

fn amount(outcome: &Outcome<Exact>) -> Result<Outcome<Amount>, Error> {
    match outcome {
        Ok(exact) => exact.amount().map(Ok),
        Err(reason) => Ok(Err(*reason)),
    }
}

pub(super) fn in_usd(
    outcome: &Outcome<Exact>,
    rates: &[ExchangeRate],
) -> Result<Outcome<Exact>, Error> {
    match outcome {
        Ok(exact) => Ok(exact.convert("USD", rates)?.ok_or(Reason::NoExchangeRate)),
        Err(reason) => Ok(Err(*reason)),
    }
}

/// Split a cost over a count. A count of zero has no meaningful average.
fn per_unit(
    cost: &Outcome<Exact>,
    units: Outcome<usize>,
    empty: Reason,
) -> Result<Outcome<Amount>, Error> {
    match (cost, units) {
        (Err(reason), _) => Ok(Err(*reason)),
        (_, Err(reason)) => Ok(Err(reason)),
        (_, Ok(0)) => Ok(Err(empty)),
        (Ok(cost), Ok(units)) => amount(&Ok(cost.times(1, units as i128)?)),
    }
}

/// Evaluate one subscription. Only rows of its own account count. Rows must follow the
/// contract of `analytics::query`. Expected gaps are states, `Err` means invalid input
/// or a storage failure.
pub fn subscription_report(
    store: &Store,
    subscription_id: &str,
    q: &Query,
) -> Result<Outcome<SubscriptionReport>, Error> {
    for rate in q.rates {
        rate.validate()?;
    }
    let subscription = store.subscription(subscription_id)?;
    let plan = store.plan(&subscription.plan_id)?;
    let prices = store.prices(&plan.id)?;
    let Some(span) = Span::new(&subscription, q.period, q.now_ms)? else {
        return Ok(Err(Reason::OutsideSubscription));
    };

    let account = scope(&subscription.instance)?;
    let mut rows = Vec::new();
    for row in q.rows {
        if scope(row.instance)? == account {
            rows.push(Row { ..*row });
        }
    }
    let period = Period::Custom {
        first: span.first,
        last: span.last,
    };
    let usage = query(&rows, period, q.now_ms, &span.zone, By::Day)?;

    let mut windows = Vec::new();
    for id in window_ids(q, &[&plan]) {
        let found = window_cycles(store, &subscription.instance, id, &span, q.now_ms)?;
        windows.push(WindowReport {
            window_id: id.to_owned(),
            utilization: Metric::estimated(match &found {
                Ok(cycles) => utilization(cycles, &span),
                Err(reason) => Err(*reason),
            }),
            cycles: found.unwrap_or_default(),
        });
    }

    let subscribed_days = span.days().count();
    let covered_days = match &q.coverage {
        Some(coverage) => covered_days(&span, coverage.intervals)?,
        None => 0,
    };
    let coverage = CoverageReport {
        subscribed_days,
        covered_days,
        source: q.coverage.as_ref().map(|c| c.source),
        freshness: q.coverage.as_ref().map(|c| c.freshness),
        includes_local: usage.totals.includes_local,
        crosses_boundary: usage.totals.crosses_boundary,
        overlapping_local_rows: usage.overlapping_local_rows,
        usage_may_be_understated: covered_days < subscribed_days
            || usage.overlapping_local_rows > 0,
    };
    let activity = activity(&usage, &windows, &coverage, &span);

    let price = price_status(&prices, span.last, q);
    let monthly = monthly(&prices, span.last)?;
    let annual = match &monthly {
        Ok(cost) => Ok(cost.times(12, 1)?),
        Err(reason) => Err(*reason),
    };
    let cost = period_cost(&prices, &span, q.rates)?;
    let cost_usd = in_usd(&cost, q.rates)?;
    // Without rows, only proven inactivity makes a zero.
    let gap = if usage.groups.is_empty() {
        Reason::Missing
    } else {
        Reason::IncompleteUsage
    };
    let api = match usage.totals.metrics.cost_usd {
        Some(value) => Ok(Exact::usd(value)?),
        None if activity == Activity::Inactive => Ok(Exact::usd(0.)?),
        None => Err(gap),
    };
    let multiplier = match (&api, &cost_usd) {
        (Err(reason), _) | (_, Err(reason)) => Err(*reason),
        (_, Ok(cost)) if cost.major.is_zero() => Err(Reason::ZeroPrice),
        (Ok(api), Ok(cost)) => Ok(api.major.to_f64() / cost.major.to_f64()),
    };
    let value = match (&api, &cost_usd) {
        (Ok(api), Ok(cost)) if span.is_complete_month(q.now_ms)? => SubscriptionValue::Estimated {
            equivalent_api_cost_usd: api.major.to_f64(),
            monthly_price_usd: cost.major.to_f64(),
        },
        _ => SubscriptionValue::Unknown,
    };
    let days = match active_days(&usage) {
        Err(Reason::Missing) if activity == Activity::Inactive => Ok(0),
        days => days,
    };
    let sessions = match usage.totals.sessions {
        Some(count) => Ok(count),
        None if activity == Activity::Inactive => Ok(0),
        None => Err(gap),
    };
    let monthly_usd = in_usd(&monthly, q.rates)?.ok().map(|m| m.major.to_f64());
    let summary = effective(&prices, span.last).map(|entry| PlanSummary {
        instance: subscription.instance.clone(),
        name: plan.name.clone(),
        monthly_price_usd: monthly_usd,
        provenance: Provenance {
            source: entry.evidence.source,
            observed_at_ms: entry.evidence.observed_at_ms,
            freshness: if is_stale(entry.evidence.observed_at_ms, q.now_ms, q.stale_after_ms) {
                Freshness::Stale
            } else {
                Freshness::Fresh
            },
        },
    });
    Ok(Ok(SubscriptionReport {
        subscription_id: subscription.id.clone(),
        plan: summary,
        start_ms: span.start_ms,
        end_ms: span.end_ms,
        next_renewal: Metric::known(next_renewal(&subscription, &prices, q.now_ms)?),
        monthly_cost: Metric::known(amount(&monthly)?),
        annualized_cost: Metric::known(amount(&annual)?),
        period_cost: Metric::known(amount(&cost)?),
        cost_per_active_day: Metric::estimated(per_unit(&cost, days, Reason::NoActiveDays)?),
        active_days: Metric::known(days),
        cost_per_session: Metric::estimated(per_unit(&cost, sessions, Reason::NoSessions)?),
        api_equivalent_cost: Metric::estimated(amount(&api)?),
        charged_cost_usd: Metric::known(usage.totals.metrics.charged_cost_usd.ok_or(gap)),
        api_equivalent_multiplier: Metric::estimated(multiplier),
        value,
        activity,
        windows,
        confidence: confidence(&coverage, &price),
        price,
        coverage,
        exchange_rates: q.rates.to_vec(),
    }))
}
