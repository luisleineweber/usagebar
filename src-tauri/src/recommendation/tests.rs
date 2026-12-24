use super::*;
use crate::forecast::Reason as Gap;
use serde_json::json;

const NOW: i64 = 1_800_000_000_000;
const HOUR: i64 = 60 * MINUTE;

fn request(mode: Mode) -> Request {
    Request {
        now_ms: NOW,
        horizon: Horizon::OneHour,
        mode,
        required_capabilities: vec!["code".into()],
        required_model: None,
        preferred_models: vec![],
        prefer_lower_cost: false,
        previous: None,
    }
}

/// A window resetting in `reset` ms, projected to run out after `runtime` ms.
fn window(id: &str, reset: i64, runtime: Option<i64>) -> Window {
    Window {
        reading: Reading::Known {
            used: 90.0,
            limit: Some(100.0),
            format: Format::Percent,
        },
        freshness: Freshness::Fresh,
        observed_at_ms: Some(NOW - 12),
        reset: Reset::Fixed { at_ms: NOW + reset },
        report: Report {
            window_id: id.into(),
            remaining: Some(10.0),
            warning_percent: None,
            current_per_hour: None,
            recent_per_hour: None,
            historical_per_hour: None,
            forecast: Forecast::Estimated {
                confidence: Confidence::Medium,
                exhaustion_at_ms: runtime.map(|t| NOW + t),
                runtime_ms: runtime,
                projected_at_reset: None,
                sustainable_per_hour: Some(2.0),
                at_risk_before_reset: Some(runtime.is_some()),
            },
        },
    }
}

fn exhausted(id: &str, reset: i64) -> Window {
    let mut window = window(id, reset, None);
    window.report.remaining = Some(0.0);
    window.report.forecast = Forecast::Estimated {
        confidence: Confidence::High,
        exhaustion_at_ms: Some(NOW - 12),
        runtime_ms: Some(0),
        projected_at_reset: None,
        sustainable_per_hour: None,
        at_risk_before_reset: None,
    };
    window
}

fn account(id: &str, windows: Vec<Window>) -> Candidate {
    Candidate {
        instance: ProviderInstanceRef {
            provider_id: "provider".into(),
            instance_id: Some(id.into()),
        },
        availability: Availability::Available,
        incident: Incident::None,
        capabilities: Some(vec!["code".into()]),
        models: None,
        provider_priority: 0,
        account_priority: 0,
        cost_micros: None,
        windows,
    }
}

fn healthy(id: &str) -> Candidate {
    account(id, vec![window("session", 4 * HOUR, None)])
}

fn order(request: &Request, candidates: &[Candidate]) -> Vec<String> {
    let receipt = recommend(request, candidates).unwrap();
    receipt
        .ranked
        .iter()
        .map(|a| a.candidate.instance.instance_id.clone().unwrap())
        .collect()
}

fn reasons(request: &Request, candidate: Candidate) -> Vec<Reason> {
    let candidates = [candidate];
    let receipt = recommend(request, &candidates).unwrap();
    assert!(receipt.ranked.is_empty());
    let rejections = &receipt.rejected[0].rejections;
    rejections.iter().map(|r| r.reason).collect()
}

#[test]
fn exhausted_week_rejects_healthy_session() {
    let candidates = [account(
        "a",
        vec![
            window("session", 4 * HOUR, None),
            exhausted("weekly", 90 * HOUR),
        ],
    )];
    let q = request(Mode::Balanced);
    let receipt = recommend(&q, &candidates).unwrap();
    assert_eq!(receipt.outcome, Outcome::AllExhausted);
    let rejected = &receipt.rejected[0];
    assert_eq!(rejected.binding.as_ref().unwrap().window_id, "weekly");
    assert_eq!(
        rejected.rejections,
        [Rejection {
            window_id: Some("weekly"),
            reason: Reason::Exhausted
        }]
    );
}

#[test]
fn last_recovering_exhausted_window_binds() {
    let mut open = exhausted("rolling", HOUR);
    open.reset = Reset::Rolling;
    let mut candidates = [account(
        "a",
        vec![exhausted("session", HOUR), exhausted("weekly", 90 * HOUR)],
    )];
    let q = request(Mode::Balanced);
    let bound = |c: &[Candidate]| {
        let receipt = recommend(&q, c).unwrap();
        receipt.rejected[0]
            .binding
            .as_ref()
            .unwrap()
            .window_id
            .to_string()
    };
    assert_eq!(bound(&candidates), "weekly");
    // A projection that has already elapsed is weaker than observed exhaustion.
    candidates[0]
        .windows
        .push(window("month", 900 * HOUR, Some(0)));
    assert_eq!(bound(&candidates), "weekly");
    candidates[0].windows.push(open);
    assert_eq!(bound(&candidates), "rolling");
}

#[test]
fn each_data_gap_keeps_its_own_reason() {
    let q = request(Mode::Balanced);
    let gap = |edit: fn(&mut Window)| {
        let mut w = window("weekly", 90 * HOUR, None);
        edit(&mut w);
        let candidates = [account("a", vec![window("session", 4 * HOUR, None), w])];
        let receipt = recommend(&q, &candidates).unwrap();
        assert_eq!(receipt.outcome, Outcome::InsufficientData);
        let a = &receipt.rejected[0];
        assert!(a.binding.is_none() && a.headroom_ms.is_none());
        let summary = a.recommendation.as_ref().unwrap();
        assert_eq!(summary.reason, RecommendationReason::InsufficientData);
        assert_eq!(summary.window_id, "weekly");
        assert_eq!(a.rejections.len(), 1);
        a.rejections[0].reason
    };
    let unavailable = |reason| Forecast::Unavailable { reason };
    assert_eq!(
        gap(|w| w.reading = Reading::Unknown),
        Reason::ReadingUnknown
    );
    assert_eq!(
        gap(|w| w.reading = Reading::Missing),
        Reason::ReadingMissing
    );
    assert_eq!(
        gap(|w| w.reading = Reading::Inactive),
        Reason::ReadingInactive
    );
    assert_eq!(
        gap(|w| w.reading = Reading::Unsupported),
        Reason::ReadingUnsupported
    );
    assert_eq!(gap(|w| w.freshness = Freshness::Stale), Reason::Stale);
    assert_eq!(gap(|w| w.freshness = Freshness::Retained), Reason::Retained);
    assert_eq!(gap(|w| w.observed_at_ms = None), Reason::AgeUnknown);
    assert_eq!(
        gap(|w| w.observed_at_ms = Some(NOW + 1)),
        Reason::AgeUnknown
    );
    assert_eq!(gap(|w| w.reset = Reset::Unknown), Reason::ResetUnknown);
    assert_eq!(
        gap(|w| w.reset = Reset::Rolling),
        Reason::RollingRecoveryUnknown
    );
    assert_eq!(
        gap(|w| w.reset = Reset::Fixed { at_ms: NOW }),
        Reason::ResetPassed
    );
    assert_eq!(gap(|w| w.report.remaining = None), Reason::CapacityUnknown);
    for (reason, expected) in [
        (Gap::Stale, Reason::Stale),
        (Gap::NoLimit, Reason::NoLimit),
        (Gap::InsufficientHistory, Reason::InsufficientHistory),
    ] {
        let mut w = window("weekly", 90 * HOUR, None);
        w.report.forecast = unavailable(reason);
        assert_eq!(reasons(&q, account("a", vec![w])), [expected]);
    }
}

#[test]
fn provider_level_rejections_accumulate() {
    let mut q = request(Mode::Performance);
    q.required_model = Some("chosen".into());
    q.preferred_models = vec!["chosen".into()];
    let mut a = healthy("a");
    a.availability = Availability::Unknown;
    a.incident = Incident::Active;
    a.capabilities = Some(vec![]);
    use Reason::*;
    assert_eq!(
        reasons(&q, a),
        [
            AvailabilityUnknown,
            ActiveIncident,
            CapabilityMissing,
            ModelsUnknown
        ]
    );
    let mut b = account("b", vec![]);
    b.availability = Availability::Error;
    b.capabilities = None;
    b.models = Some(vec!["other".into()]);
    assert_eq!(
        reasons(&q, b),
        [ProviderError, CapabilitiesUnknown, ModelMissing, NoWindows]
    );
    let mut c = healthy("c");
    c.availability = Availability::Unavailable;
    c.models = Some(vec!["chosen".into()]);
    assert_eq!(reasons(&q, c), [Unavailable]);
}

#[test]
fn no_recommendation_states_are_distinct() {
    let q = request(Mode::Balanced);
    let outcome = |c: &[Candidate]| recommend(&q, c).unwrap().outcome;
    assert_eq!(outcome(&[]), Outcome::NoCandidates);
    let empty = || account("a", vec![exhausted("weekly", HOUR)]);
    assert_eq!(outcome(&[empty()]), Outcome::AllExhausted);
    let unknown = account("b", vec![]);
    assert_eq!(outcome(&[empty(), unknown]), Outcome::NoEligibleCandidate);
}

#[test]
fn every_horizon_uses_the_tightest_runtime() {
    for (horizon, ms) in [
        (Horizon::FifteenMinutes, HOUR / 4),
        (Horizon::ThirtyMinutes, HOUR / 2),
        (Horizon::OneHour, HOUR),
        (Horizon::ThreeHours, 3 * HOUR),
        (
            Horizon::RestOfDay {
                ends_at_ms: NOW + 5 * HOUR,
            },
            5 * HOUR,
        ),
        (Horizon::Custom { duration_ms: 12345 }, 12345),
    ] {
        let mut q = request(Mode::Balanced);
        q.horizon = horizon;
        let with = |runtime| {
            account(
                "a",
                vec![
                    window("session", 20 * HOUR, None),
                    window("weekly", 90 * HOUR, Some(runtime)),
                ],
            )
        };
        let candidates = [with(ms)];
        let receipt = recommend(&q, &candidates).unwrap();
        assert_eq!(receipt.duration_ms, ms);
        assert_eq!(
            receipt.ranked[0].binding.as_ref().unwrap().window_id,
            "weekly"
        );
        assert_eq!(reasons(&q, with(ms - 1)), [Reason::InsufficientRuntime]);
    }
}

#[test]
fn invalid_requests_fail_explicitly() {
    let mut q = request(Mode::Balanced);
    let twice = [healthy("a"), healthy("a")];
    assert_eq!(recommend(&q, &twice).err(), Some(Error::DuplicateInstance));
    for horizon in [
        Horizon::Custom { duration_ms: 0 },
        Horizon::RestOfDay { ends_at_ms: NOW },
    ] {
        q.horizon = horizon;
        assert_eq!(recommend(&q, &[]).err(), Some(Error::InvalidHorizon));
    }
    q.now_ms = -1;
    assert_eq!(recommend(&q, &[]).err(), Some(Error::InvalidTime));
}

#[test]
fn fixed_reset_inside_task_lowers_confidence() {
    let candidates = [account(
        "a",
        vec![
            window("session", HOUR / 2, None),
            window("weekly", 90 * HOUR, None),
        ],
    )];
    let q = request(Mode::Balanced);
    let receipt = recommend(&q, &candidates).unwrap();
    let a = &receipt.ranked[0];
    assert_eq!(a.adjustments, [Adjustment::ResetWithinHorizon]);
    assert_eq!(a.confidence, Some(&Confidence::Low));
    let summary = a.recommendation.as_ref().unwrap();
    assert_eq!(summary.reason, RecommendationReason::ResetSoon);
    assert_eq!(summary.window_id, "session");
    // Running dry before that reset still interrupts the task.
    let dry = account("b", vec![window("session", HOUR / 2, Some(HOUR / 3))]);
    assert_eq!(reasons(&q, dry), [Reason::InsufficientRuntime]);
}

#[test]
fn modes_follow_only_explicit_preferences() {
    let mut candidates = [healthy("a"), healthy("b"), healthy("c")];
    candidates[0].provider_priority = 1;
    candidates[0].windows = vec![window("session", 4 * HOUR, Some(HOUR + 1))];
    candidates[1].models = Some(vec!["chosen".into()]);
    candidates[1].cost_micros = Some(5);
    candidates[2].cost_micros = Some(0);
    let mut q = request(Mode::Balanced);
    assert_eq!(order(&q, &candidates), ["a", "b", "c"]);
    // Without a user-defined list, performance knows no better model.
    q.mode = Mode::Performance;
    assert_eq!(order(&q, &candidates), ["a", "b", "c"]);
    q.preferred_models = vec!["chosen".into()];
    assert_eq!(order(&q, &candidates), ["b", "a", "c"]);
    // A known zero cost leads and an unknown cost comes last.
    q.mode = Mode::Conserve;
    assert_eq!(order(&q, &candidates), ["c", "b", "a"]);
    q.mode = Mode::Balanced;
    q.prefer_lower_cost = true;
    assert_eq!(order(&q, &candidates), ["c", "b", "a"]);
}

#[test]
fn conserve_puts_scarcity_before_priority() {
    let mut scarce = account("scarce", vec![window("weekly", 90 * HOUR, Some(HOUR))]);
    scarce.provider_priority = 9;
    let candidates = [scarce, healthy("ample")];
    let mut q = request(Mode::Balanced);
    assert_eq!(order(&q, &candidates), ["scarce", "ample"]);
    q.mode = Mode::Conserve;
    assert_eq!(order(&q, &candidates), ["ample", "scarce"]);
}

#[test]
fn balanced_uses_time_and_never_compares_percentages() {
    let q = request(Mode::Balanced);
    let mut later = account("a", vec![window("weekly", 90 * HOUR, None)]);
    later.windows[0].report.remaining = Some(99.0);
    let sooner = account("b", vec![window("weekly", 20 * HOUR, None)]);
    let risky = account("c", vec![window("weekly", 20 * HOUR, Some(HOUR))]);
    assert_eq!(order(&q, &[risky, later, sooner]), ["b", "a", "c"]);
    let mut unknown = healthy("a");
    unknown.incident = Incident::Unknown;
    assert_eq!(order(&q, &[unknown, healthy("b")]), ["b", "a"]);
}

#[test]
fn hysteresis_holds_small_differences_only() {
    let with = |id, runtime| account(id, vec![window("weekly", 90 * HOUR, Some(runtime))]);
    let mut q = request(Mode::Balanced);
    let mut candidates = [with("a", HOUR + HOUR / 10), with("b", HOUR), healthy("x")];
    candidates[2].availability = Availability::Unavailable;
    assert_eq!(order(&q, &candidates), ["a", "b"]);
    q.previous = Some(candidates[1].instance.clone());
    let receipt = recommend(&q, &candidates).unwrap();
    assert_eq!(receipt.outcome, Outcome::RetainedPrevious);
    assert_eq!(receipt.retained_over, Some(&candidates[0].instance));
    assert_eq!(order(&q, &candidates), ["b", "a"]);

    candidates[0] = with("a", HOUR + HOUR / 10 + 1);
    assert_eq!(order(&q, &candidates), ["a", "b"]);
    // An explicit priority always wins over stability.
    candidates[0] = with("a", HOUR);
    candidates[0].account_priority = 1;
    assert_eq!(order(&q, &candidates), ["a", "b"]);
    // An ineligible previous choice is never held.
    candidates[1] = with("b", HOUR - 1);
    let receipt = recommend(&q, &candidates).unwrap();
    assert_eq!(receipt.outcome, Outcome::Recommended);
    assert_eq!(receipt.ranked.len(), 1);
}

#[test]
fn cached_reports_are_measured_from_the_request_time() {
    let mut q = request(Mode::Balanced);
    q.now_ms = NOW + HOUR;
    let make = || account("a", vec![window("weekly", 90 * HOUR, Some(3 * HOUR / 2))]);
    assert_eq!(reasons(&q, make()), [Reason::InsufficientRuntime]);
    q.horizon = Horizon::ThirtyMinutes;
    let candidates = [make()];
    let receipt = recommend(&q, &candidates).unwrap();
    assert_eq!(receipt.ranked[0].data_age_ms, Some(HOUR + 12));
}

#[test]
fn receipt_matches_the_domain_contract() {
    let candidates = [healthy("a"), account("b", vec![exhausted("weekly", HOUR)])];
    let q = request(Mode::Balanced);
    let value = serde_json::to_value(recommend(&q, &candidates).unwrap()).unwrap();
    assert_eq!(value["version"], 1);
    assert_eq!(value["outcome"], "recommended");
    assert_eq!(value["request"]["horizon"], json!({ "kind": "oneHour" }));
    let first = &value["ranked"][0];
    assert_eq!(
        first["recommendation"],
        json!({
            "instance": { "providerId": "provider", "instanceId": "a" },
            "reason": "capacity",
            "windowId": "session",
        })
    );
    assert_eq!(
        first["binding"],
        json!({
            "windowId": "session",
            "remaining": 10.0,
            "format": { "kind": "percent" },
            "sustainablePerHour": 2.0,
            "runtimeMs": null,
            "resetInMs": 4 * HOUR,
        })
    );
    assert_eq!(first["dataAgeMs"], 12);
    assert_eq!(first["confidence"], "medium");
    assert_eq!(
        first["candidate"]["windows"][0]["reset"],
        json!({ "kind": "fixed", "atMs": NOW + 4 * HOUR })
    );
    assert_eq!(
        value["rejected"][0]["recommendation"]["reason"],
        "exhausted"
    );
}
