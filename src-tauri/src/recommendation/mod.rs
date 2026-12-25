//! Advisory ranking of provider instances. See docs/recommendations.md.
use crate::forecast::{self, Confidence, Forecast, Report};
use crate::usage_storage::{Format, Freshness, ProviderInstanceRef, Reading};
use serde::{Deserialize, Serialize};
use std::cmp::{Ordering, Reverse};

#[cfg(test)]
mod tests;

const MINUTE: i64 = 60_000;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    Balanced,
    Performance,
    Conserve,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Horizon {
    FifteenMinutes,
    ThirtyMinutes,
    OneHour,
    ThreeHours,
    /// The caller owns the time zone and supplies the end of the local day.
    RestOfDay {
        ends_at_ms: i64,
    },
    Custom {
        duration_ms: i64,
    },
}

impl Horizon {
    fn duration(self, now: i64) -> Option<i64> {
        match self {
            Self::FifteenMinutes => Some(15 * MINUTE),
            Self::ThirtyMinutes => Some(30 * MINUTE),
            Self::OneHour => Some(60 * MINUTE),
            Self::ThreeHours => Some(180 * MINUTE),
            Self::RestOfDay { ends_at_ms } => ends_at_ms.checked_sub(now),
            Self::Custom { duration_ms } => Some(duration_ms),
        }
        .filter(|ms| *ms > 0)
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub now_ms: i64,
    pub horizon: Horizon,
    pub mode: Mode,
    pub required_capabilities: Vec<String>,
    pub required_model: Option<String>,
    /// User-defined order, best first. The engine has no ranking of its own.
    pub preferred_models: Vec<String>,
    pub prefer_lower_cost: bool,
    pub previous: Option<ProviderInstanceRef>,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Availability {
    Available,
    Unavailable,
    Unknown,
    /// The latest probe failed. Retained readings do not override this.
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Incident {
    None,
    Active,
    Unknown,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub instance: ProviderInstanceRef,
    pub availability: Availability,
    pub incident: Incident,
    /// `None` is unknown, an empty list is known to be empty.
    pub capabilities: Option<Vec<String>>,
    pub models: Option<Vec<String>>,
    /// Higher is preferred.
    pub provider_priority: i32,
    pub account_priority: i32,
    /// Caller's cost estimate for this task, in one unit for all candidates.
    pub cost_micros: Option<u64>,
    /// Every window that constrains the task, including those without data.
    pub windows: Vec<Window>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Window {
    pub report: Report,
    pub reading: Reading,
    pub freshness: Freshness,
    pub observed_at_ms: Option<i64>,
    pub reset: Reset,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Reset {
    Fixed { at_ms: i64 },
    Rolling,
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Reason {
    Unavailable,
    AvailabilityUnknown,
    ProviderError,
    ActiveIncident,
    CapabilityMissing,
    CapabilitiesUnknown,
    ModelMissing,
    ModelsUnknown,
    NoWindows,
    AgeUnknown,
    Stale,
    Retained,
    ReadingUnknown,
    ReadingUnsupported,
    ReadingMissing,
    ReadingInactive,
    NoLimit,
    Exhausted,
    RollingRecoveryUnknown,
    ResetUnknown,
    ResetPassed,
    InsufficientHistory,
    CapacityUnknown,
    InsufficientRuntime,
}

impl Reason {
    fn is_data_gap(self) -> bool {
        use Reason::*;
        !matches!(
            self,
            Unavailable
                | ActiveIncident
                | CapabilityMissing
                | ModelMissing
                | Exhausted
                | InsufficientRuntime
        )
    }
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Rejection<'a> {
    /// `None` when the reason concerns the whole provider instance.
    pub window_id: Option<&'a str>,
    pub reason: Reason,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Adjustment {
    /// A fixed reset falls inside the task, so confidence is lowered to low.
    ResetWithinHorizon,
    /// Ranks behind an otherwise equal candidate without an incident.
    IncidentUnknown,
    /// Ranks behind every known cost while cost is considered.
    CostUnknown,
}

/// `RecommendationReason` in src/lib/domain.ts.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RecommendationReason {
    Capacity,
    ResetSoon,
    InsufficientData,
    Exhausted,
}

/// `ProviderRecommendation` in src/lib/domain.ts.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderRecommendation<'a> {
    pub instance: &'a ProviderInstanceRef,
    pub reason: RecommendationReason,
    pub window_id: &'a str,
}

/// Estimated capacity of the most restrictive window, in its original unit.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Binding<'a> {
    pub window_id: &'a str,
    pub remaining: f64,
    pub format: &'a Format,
    pub sustainable_per_hour: Option<f64>,
    /// `None` when no exhaustion is projected before the reset.
    pub runtime_ms: Option<i64>,
    pub reset_in_ms: Option<i64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Assessment<'a> {
    pub candidate: &'a Candidate,
    /// Absent when the four contract reasons cannot explain the result.
    pub recommendation: Option<ProviderRecommendation<'a>>,
    pub rejections: Vec<Rejection<'a>>,
    pub adjustments: Vec<Adjustment>,
    pub binding: Option<Binding<'a>>,
    /// Weakest confidence of all windows.
    pub confidence: Option<&'a Confidence>,
    /// Age of the oldest reading. `None` if any age is unknown.
    pub data_age_ms: Option<i64>,
    pub model_rank: Option<usize>,
    /// Projected runtime, capped at twice the horizon. The ranking input.
    pub headroom_ms: Option<i64>,
    /// Time until the last of all windows has reset.
    pub renews_in_ms: Option<i64>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    Recommended,
    RetainedPrevious,
    NoCandidates,
    AllExhausted,
    InsufficientData,
    NoEligibleCandidate,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Receipt<'a> {
    pub version: u8,
    pub request: &'a Request,
    pub duration_ms: i64,
    pub outcome: Outcome,
    /// The first entry is the recommendation, the rest are alternatives.
    pub ranked: Vec<Assessment<'a>>,
    pub rejected: Vec<Assessment<'a>>,
    /// The instance that would lead without hysteresis.
    pub retained_over: Option<&'a ProviderInstanceRef>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Error {
    InvalidTime,
    InvalidHorizon,
    DuplicateInstance,
}

/// Capacity of one window, or the reason why it cannot support the task.
fn capacity(window: &Window, now: i64) -> Result<(Binding<'_>, &Confidence), Reason> {
    match window.freshness {
        Freshness::Fresh => (),
        Freshness::Stale => return Err(Reason::Stale),
        Freshness::Retained => return Err(Reason::Retained),
    }
    let format = match &window.reading {
        Reading::Known { format, .. } => format,
        Reading::Unknown => return Err(Reason::ReadingUnknown),
        Reading::Unsupported => return Err(Reason::ReadingUnsupported),
        Reading::Missing => return Err(Reason::ReadingMissing),
        Reading::Inactive => return Err(Reason::ReadingInactive),
    };
    let report = &window.report;
    match report.forecast {
        Forecast::Unavailable {
            reason: forecast::Reason::Stale,
        } => return Err(Reason::Stale),
        Forecast::Unavailable {
            reason: forecast::Reason::NoLimit,
        } => return Err(Reason::NoLimit),
        _ => (),
    }
    let reset_in_ms = match window.reset {
        Reset::Fixed { at_ms } if at_ms <= now => return Err(Reason::ResetPassed),
        Reset::Fixed { at_ms } => Some(at_ms.saturating_sub(now)),
        _ => None,
    };
    let binding = |remaining, sustainable_per_hour, runtime_ms| Binding {
        window_id: &report.window_id,
        remaining,
        format,
        sustainable_per_hour,
        runtime_ms,
        reset_in_ms,
    };
    if report.remaining == Some(0.0) {
        return Ok((binding(0.0, None, Some(0)), &Confidence::High));
    }
    match window.reset {
        Reset::Rolling => return Err(Reason::RollingRecoveryUnknown),
        Reset::Unknown => return Err(Reason::ResetUnknown),
        Reset::Fixed { .. } => (),
    }
    let Forecast::Estimated {
        confidence,
        exhaustion_at_ms,
        sustainable_per_hour,
        at_risk_before_reset,
        ..
    } = &report.forecast
    else {
        return Err(Reason::InsufficientHistory);
    };
    let remaining = report
        .remaining
        .filter(|v| v.is_finite() && *v > 0.0)
        .ok_or(Reason::CapacityUnknown)?;
    // The report may be cached: derive the runtime from its absolute timestamp.
    let runtime = match (exhaustion_at_ms, at_risk_before_reset) {
        (Some(at), Some(true)) => Some(at.saturating_sub(now).max(0)),
        (None, Some(false)) => None,
        _ => return Err(Reason::CapacityUnknown),
    };
    Ok((
        binding(remaining, *sustainable_per_hour, runtime),
        confidence,
    ))
}

/// Smaller is more restrictive. Exhausted windows bind by the last recovery,
/// an unknown recovery last of all. Safe windows bind by the earliest reset.
fn restriction(binding: &Binding) -> (i64, i64) {
    let reset = binding.reset_in_ms.unwrap_or(i64::MAX);
    match binding.runtime_ms {
        _ if binding.remaining == 0.0 => (-1, -reset),
        Some(ms) => (ms, reset),
        None => (i64::MAX, reset),
    }
}

fn strength(confidence: &Confidence) -> u8 {
    match confidence {
        Confidence::Low => 1,
        Confidence::Medium => 2,
        Confidence::High => 3,
    }
}

fn considers_cost(request: &Request) -> bool {
    request.prefer_lower_cost || request.mode == Mode::Conserve
}

fn assess<'a>(request: &Request, duration: i64, candidate: &'a Candidate) -> Assessment<'a> {
    let mut rejections = Vec::new();
    let mut reject = |window_id, reason| rejections.push(Rejection { window_id, reason });
    match candidate.availability {
        Availability::Available => (),
        Availability::Unavailable => reject(None, Reason::Unavailable),
        Availability::Unknown => reject(None, Reason::AvailabilityUnknown),
        Availability::Error => reject(None, Reason::ProviderError),
    }
    if candidate.incident == Incident::Active {
        reject(None, Reason::ActiveIncident);
    }
    let required = &request.required_capabilities;
    match &candidate.capabilities {
        _ if required.is_empty() => (),
        None => reject(None, Reason::CapabilitiesUnknown),
        Some(list) if required.iter().all(|c| list.contains(c)) => (),
        Some(_) => reject(None, Reason::CapabilityMissing),
    }
    if let Some(model) = &request.required_model {
        match &candidate.models {
            None => reject(None, Reason::ModelsUnknown),
            Some(list) if list.contains(model) => (),
            Some(_) => reject(None, Reason::ModelMissing),
        }
    }
    if candidate.windows.is_empty() {
        reject(None, Reason::NoWindows);
    }

    let mut binding: Option<Binding> = None;
    let mut confidence: Option<&Confidence> = None;
    let mut data_age_ms = (!candidate.windows.is_empty()).then_some(0);
    let mut renews_in_ms = None;
    let mut resets_within = false;
    let mut gap = None;
    for window in &candidate.windows {
        let id = window.report.window_id.as_str();
        let age = window
            .observed_at_ms
            .and_then(|at| request.now_ms.checked_sub(at))
            .filter(|age| *age >= 0);
        data_age_ms = data_age_ms.zip(age).map(|(a, b)| a.max(b));
        let result = match age {
            None => Err(Reason::AgeUnknown),
            Some(_) => capacity(window, request.now_ms),
        };
        let (current, level) = match result {
            Ok(value) => value,
            Err(reason) => {
                reject(Some(id), reason);
                gap = gap.or(Some(id));
                continue;
            }
        };
        match current.runtime_ms {
            _ if current.remaining == 0.0 => reject(Some(id), Reason::Exhausted),
            Some(ms) if ms < duration => reject(Some(id), Reason::InsufficientRuntime),
            _ => (),
        }
        resets_within |= current.reset_in_ms.is_some_and(|ms| ms < duration);
        renews_in_ms = renews_in_ms.max(current.reset_in_ms);
        if confidence.is_none_or(|prior| strength(level) < strength(prior)) {
            confidence = Some(level);
        }
        if binding
            .as_ref()
            .is_none_or(|prior| restriction(&current) < restriction(prior))
        {
            binding = Some(current);
        }
    }

    let exhausted = binding.as_ref().is_some_and(|b| b.remaining == 0.0);
    // A window without data may be tighter than any known one, unless one is empty.
    if gap.is_some() && !exhausted {
        binding = None;
        confidence = None;
        renews_in_ms = None;
    }
    let mut adjustments = Vec::new();
    if rejections.is_empty() {
        if resets_within {
            adjustments.push(Adjustment::ResetWithinHorizon);
            confidence = Some(&Confidence::Low);
        }
        if candidate.incident == Incident::Unknown {
            adjustments.push(Adjustment::IncidentUnknown);
        }
        if considers_cost(request) && candidate.cost_micros.is_none() {
            adjustments.push(Adjustment::CostUnknown);
        }
    }
    let bound = binding.as_ref().map(|b| b.window_id);
    let summary = if exhausted {
        bound.map(|id| (RecommendationReason::Exhausted, id))
    } else if rejections.is_empty() {
        let soon = binding
            .as_ref()
            .is_some_and(|b| b.runtime_ms.is_none() && b.reset_in_ms.is_some_and(|t| t < duration));
        let reason = if soon {
            RecommendationReason::ResetSoon
        } else {
            RecommendationReason::Capacity
        };
        bound.map(|id| (reason, id))
    } else {
        gap.map(|id| (RecommendationReason::InsufficientData, id))
    };
    let cap = duration.saturating_mul(2);
    Assessment {
        candidate,
        recommendation: summary.map(|(reason, window_id)| ProviderRecommendation {
            instance: &candidate.instance,
            reason,
            window_id,
        }),
        headroom_ms: binding
            .as_ref()
            .map(|b| b.runtime_ms.map_or(cap, |ms| ms.min(cap))),
        rejections,
        adjustments,
        binding,
        confidence,
        data_age_ms,
        model_rank: request.preferred_models.iter().position(|model| {
            request.required_model.as_ref().is_none_or(|m| m == model)
                && candidate.models.as_ref().is_some_and(|l| l.contains(model))
        }),
        renews_in_ms,
    }
}

/// Explicit user preferences that come before measured headroom.
fn preference(request: &Request, a: &Assessment, b: &Assessment) -> Ordering {
    let mut order = Ordering::Equal;
    if request.mode == Mode::Performance {
        let rank = |x: &Assessment| x.model_rank.unwrap_or(usize::MAX);
        order = rank(a).cmp(&rank(b));
    }
    if considers_cost(request) {
        let cost = |x: &Assessment| x.candidate.cost_micros.map_or((1, 0), |c| (0, c));
        order = order.then(cost(a).cmp(&cost(b)));
    }
    order
}

fn priority(a: &Assessment, b: &Assessment) -> Ordering {
    let key =
        |x: &Assessment| Reverse((x.candidate.provider_priority, x.candidate.account_priority));
    key(a).cmp(&key(b))
}

fn rank(request: &Request, a: &Assessment, b: &Assessment) -> Ordering {
    let headroom = b.headroom_ms.cmp(&a.headroom_ms);
    let middle = if request.mode == Mode::Conserve {
        headroom.then(priority(a, b))
    } else {
        priority(a, b).then(headroom)
    };
    let measured = |x: &Assessment| {
        (
            Reverse(x.confidence.map(strength)),
            x.candidate.incident == Incident::Unknown,
            x.renews_in_ms,
        )
    };
    let id = |x: &Assessment<'_>| {
        let instance = &x.candidate.instance;
        (instance.provider_id.clone(), instance.instance_id.clone())
    };
    preference(request, a, b)
        .then(middle)
        .then_with(|| measured(a).cmp(&measured(b)))
        .then_with(|| id(a).cmp(&id(b)))
}

fn no_recommendation(rejected: &[Assessment]) -> Outcome {
    let all = |test: fn(&Assessment) -> bool| rejected.iter().all(test);
    if rejected.is_empty() {
        Outcome::NoCandidates
    } else if all(|a| a.rejections.iter().any(|r| r.reason == Reason::Exhausted)) {
        Outcome::AllExhausted
    } else if all(|a| a.rejections.iter().all(|r| r.reason.is_data_gap())) {
        Outcome::InsufficientData
    } else {
        Outcome::NoEligibleCandidate
    }
}

/// Pure function of its inputs. It never switches accounts or routes requests.
pub fn recommend<'a>(
    request: &'a Request,
    candidates: &'a [Candidate],
) -> Result<Receipt<'a>, Error> {
    if request.now_ms < 0 {
        return Err(Error::InvalidTime);
    }
    let duration_ms = request
        .horizon
        .duration(request.now_ms)
        .ok_or(Error::InvalidHorizon)?;
    if candidates.iter().enumerate().any(|(i, c)| {
        candidates[..i]
            .iter()
            .any(|prior| prior.instance == c.instance)
    }) {
        return Err(Error::DuplicateInstance);
    }
    let (mut ranked, rejected): (Vec<_>, Vec<_>) = candidates
        .iter()
        .map(|c| assess(request, duration_ms, c))
        .partition(|a| a.rejections.is_empty());
    ranked.sort_by(|a, b| rank(request, a, b));

    let mut outcome = if ranked.is_empty() {
        no_recommendation(&rejected)
    } else {
        Outcome::Recommended
    };
    let mut retained_over = None;
    let previous = ranked
        .iter()
        .position(|a| Some(&a.candidate.instance) == request.previous.as_ref());
    if let Some(index) = previous.filter(|i| *i > 0) {
        let (top, held) = (&ranked[0], &ranked[index]);
        let equal = preference(request, top, held).is_eq() && priority(top, held).is_eq();
        let close = top
            .headroom_ms
            .zip(held.headroom_ms)
            .is_some_and(|(a, b)| a - b <= duration_ms / 10);
        if equal && close {
            retained_over = Some(&top.candidate.instance);
            ranked[..=index].rotate_right(1);
            outcome = Outcome::RetainedPrevious;
        }
    }
    Ok(Receipt {
        version: 1,
        request,
        duration_ms,
        outcome,
        ranked,
        rejected,
        retained_over,
    })
}
