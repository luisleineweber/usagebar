# Provider recommendations

`recommendation::recommend` ranks provider instances for one task and returns
a receipt. It is a pure function: no probes, storage, clock or network. The
result is advisory. Nothing switches accounts or routes requests.

The command `get_recommendation` supplies one candidate per cached snapshot of
an enabled provider, and one for each account whose latest probe failed. It
passes only windows that limit every task and rejects readings older than two
hours. Incident status, models, capabilities and costs have no source yet and
stay unknown. The mode is balanced, and `previous` is not used. See
[usage-data.md](usage-data.md).

## Input

- Pass one `Candidate` per `ProviderInstanceRef`. Never merge accounts. A
  duplicate instance is an error.
- Pass every window that constrains the task, including windows without data.
  Leave out only windows that cannot apply, such as a weekly limit for another
  model. The engine cannot detect an omitted window.
- Each `Window` carries the [forecast](forecast.md) report, the original
  reading, its freshness and observation time, and the declared reset. Use
  `Reset::Fixed` only for a provider-supplied reset time.
- `Availability::Error` means that the latest probe failed. A retained reading
  does not override it.
- Priorities, preferred models and costs come from the user. Capabilities and
  model lists need a documented provider source. Use `None` for unknown. The
  engine contains no model quality ranking.
- Give all costs in one unit for the same task. Zero is a known cost.
- Horizons are 15 minutes, 30 minutes, 1 hour, 3 hours, rest of day and custom.
  For rest of day, the caller supplies the end of the local day because it
  owns the time zone. An empty or past horizon is an error.

## Eligibility

A candidate is ranked only if every check passes. All failures are listed.

- It is available, has no active incident and meets the required capabilities
  and model.
- Every window has a fresh known reading, a limit, a future fixed reset and a
  forecast. A missing, unknown, unsupported, inactive, stale or retained
  window has its own reason and rejects the candidate.
- No window is exhausted. An exhausted weekly limit rejects a healthy session.
- No window is projected to run out during the task.

An unknown incident status does not reject, since few providers publish one.
It ranks behind an otherwise equal candidate and appears as an adjustment.

A fixed reset inside the task is acceptable if the forecast shows no
exhaustion before it. The receipt then lowers confidence to low, because use
after the reset is not forecast. Rolling windows get no such credit. Their
recovery is unknown, so a rolling window with capacity left is rejected as
`rollingRecoveryUnknown`.

## Binding window and headroom

The binding window is the one with the shortest projected runtime. If no
window is at risk, it is the one that resets first. If several are exhausted,
it is the last to recover. When a window lacks data and none is exhausted,
there is no binding window, since the unknown one may be tighter.

Remaining capacity keeps its original unit and is never compared between
candidates. Headroom is time: the runtime of the binding window, capped at
twice the horizon. A window without projected exhaustion gets the cap.

## Order

| Mode        | Order                                  |
| ----------- | -------------------------------------- |
| Balanced    | priority, headroom                     |
| Performance | user's model order, priority, headroom |
| Conserve    | known lower cost, headroom, priority   |

`preferLowerCost` also puts cost before priority in the first two modes.
Provider priority precedes account priority. Remaining ties go to higher
confidence, then a known clear incident status, then the candidate whose last
window resets soonest, so that expiring capacity is used first. Instance IDs
make the order deterministic.

Hysteresis keeps `previous` first while it is eligible, its explicit
preferences equal those of the leader, and the leader has at most 10% of the
horizon more headroom. Differences in confidence or reset time alone never
cause a switch. The 10% margin and the cap are product choices, not
calibrated values.

## Receipt

The JSON uses camelCase and `version: 1`. It contains the full request and
candidates, the resolved duration, and for each candidate the rejections,
adjustments, binding capacity, confidence, oldest data age and ranking inputs.
`ranked[0]` is the recommendation and the rest are alternatives.

`recommendation` in each entry is a `ProviderRecommendation` from
[domain.ts](../src/lib/domain.ts). It is null when its four reasons cannot
explain a rejection, such as an incident. Use `rejections` there.

| Outcome               | Meaning                                         |
| --------------------- | ----------------------------------------------- |
| `recommended`         | The first ranked entry leads on its own         |
| `retainedPrevious`    | Hysteresis applied, see `retainedOver`          |
| `noCandidates`        | The input was empty                             |
| `allExhausted`        | Every candidate has an exhausted window         |
| `insufficientData`    | Every candidate was rejected for data gaps only |
| `noEligibleCandidate` | Any other mix of rejections                     |

## Limits

- Forecasts need 5% of a window to elapse unless usage is zero. A used weekly
  window therefore has no recommendation for about the first 8 hours.
- Runtime follows past use. It does not know how heavy the next task is.
- Confidence is the weakest forecast confidence, not a probability.

[Quotabot](https://github.com/blisspixel/quotabot/blob/main/docs/ROUTING-MATH.md)
also lets a spent longer window override a healthy shorter one and prefers
capacity that would expire. It compares normalized percentages and estimates a
stranding probability. UsageBar compares time instead and makes no probability
claim without calibration data.
