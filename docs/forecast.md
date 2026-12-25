# Quota forecasts

Call `forecast::read` on a worker for each declared window of one provider
instance. Pass a trusted UTC time in milliseconds and the maximum observation
age allowed by the caller's refresh policy. Pass the resulting slice to
`limiting` to select the earliest supported exhaustion. An unknown window
can still constrain usage. Keep each result alongside the original reading,
unit and freshness. Storage errors propagate. No probe, command, scheduling
or notification changes are needed to run the engine.

The command `get_recommendation` reads these forecasts with a maximum age of two
hours. See [recommendations.md](recommendations.md).

Only provider evidence qualifies. The age filter can leave no eligible history.
A retained or stale latest provider reading explicitly returns stale. Never
use a retained value as a fresh sample after a failed probe. The caller must
invalidate cached results on account or freshness changes.

## Interpretation

- Fixed sessions, weeks, months and custom periods use the supplied duration
  and ISO reset. Supply the actual duration for each calendar interval.
  At 5% elapsed, extrapolate cumulative use from the start as in
  [pace-status](../src/lib/pace-status.ts). Confirmed zero and exhaustion
  need no warm-up. A flat recent interval suppresses projected consumption.
  Capacity and sustainable rate refer to the observation. Runtime counts
  from the query time. Only exhaustion strictly before reset signals risk.
- Rates use the original unit per hour. Current uses the last pair, recent
  uses up to one hour, historical uses the compatible observed segment
  within the window. A reset, duration, format, limit or counter discontinuity
  breaks the segment. Never combine observations from separate accounts.
- Explicit rolling limits expose capacity and observed net increases.
  Expirations can mask consumption. Without a provider release schedule,
  leave future exhaustion, sustainable rate and reset risk unknown.
- Low confidence covers the baseline and idle suppression. Medium requires
  at least two recent intervals. High is reserved for observed exhaustion.
  Timestamps are arithmetic estimates. Round for display. Risk is a
  conditional comparison, not a calibrated probability.
- Following [QuotaMeter](https://www.quotameter.app/), report the highest
  inclusive usage threshold reached at 70%, 85% or 95%. This is measured
  use. A projection alone cannot cross a warning threshold. Task 14 owns
  preferences, threshold transitions, deduplication and delivery.

[CodexBar](https://github.com/steipete/CodexBar/blob/main/docs/ui.md)
distinguishes pace from time to exhaustion.
[Quotabot](https://github.com/blisspixel/quotabot) uses remaining capacity
for routing. [AI Usage Monitor](https://github.com/showf68/ai-usage-monitor)
compares burn across limits. Keep these decisions separate so recommendations
can inspect all windows and preserve gaps.

## Replay

Run `cargo test --manifest-path src-tauri/Cargo.toml -j 2 --lib forecast -- --nocapture`.
The synthetic benchmark holds out hour five of four sessions following one
training session. It compares mean absolute error in percentage points for
the window average, a four-point least-squares slope, exponentially weighted
deltas, prior matching weekday/hour deltas and the production estimate.
Only earlier weeks supply seasonal evidence. This small fixture checks idle
and accelerating use. It cannot establish accuracy for live providers or
justify combining models. Keep the existing UI pace indicator pending broader
replay and transport integration.
