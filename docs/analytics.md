# Rust analytics queries

The command `get_usage_analytics` runs these queries over the cached snapshots of the enabled providers. [usage-data.md](usage-data.md) describes where the rows come from. The model, project and provider filters apply to the rows before the query. With a model or project filter, `periodTotalTokens` is dropped, because it covers all models and projects. The histories contain no session IDs, so session counts are unknown.

Use `usage_storage::analytics::query` on a worker. For several reports over the same rows, use `ParsedRows`, which reads each row once. Supply one validated version 1 history snapshot per provider instance and origin. Map each existing plugin or ccusage entry to a borrowed `Row`. Set `local` from producer provenance. Supply only stable, non-sensitive repository and session IDs when known. Never use an account label or raw path as an ID. The caller selects accounts, resolves the reporting time zone and carries snapshot freshness and coverage alongside the report. No probes or database writes occur.

## Reading a report

- Bounds are UTC milliseconds, start inclusive and end exclusive. Weeks start Monday. Rolling ranges include today. Current periods end at the supplied instant. Custom dates include both local dates.
- As in history, an intersecting row contributes its whole amount. Check `crossesBoundary` before comparing periods. No prorating. The row of the running day does not cross a period that ends now. Day trends, ISO weekday (1–7) and hour (00–23) use local time. Rows spanning several buckets appear under a null key.
- Provider rows take precedence over intersecting local rows for the same provider and instance, separately for cost and usage. Check `overlappingLocalRows` for suppressed rows or parts. A partial overlap can lose the uncovered portion. Resolve duplicates within each upstream snapshot before querying.
- `costUsd` is estimated API-equivalent value. Only `chargedCostUsd` represents a reported charge or plan deduction. Never subtract them to calculate savings. A null metric means incomplete or unavailable. Known zero remains zero. A row without `totalTokens` uses the sum of its input, output, cache read and cache creation counts, plus reasoning when reported. If one of the four is missing, the total is null. Other metrics and groups remain available. `includesLocal` flags local evidence.
- The runtime sums repeated period totals once. Model, repository and session breakdowns use entry counts because a period total may span several groups. Session counts use distinct IDs per instance. Active days count distinct local dates with usage rows. Missing session IDs or ambiguous dates make the corresponding count unknown.
- `weekly_recap` returns the previous complete calendar week with sorted daily groups and totals. Absent days have no evidence. Do not fill gaps with zeros.

## Quota evidence

Call `quota_cycles` separately for each stable window and provider instance. Each result describes one announced reset observed within the query. Count non-null first exhaustion observations once per cycle. The first observation may occur after the actual crossing. Unused quota is an estimate based on the last fresh provider sample before a completed reset in range. Show the observation time with it. Missing limits, missing resets, retained samples and local readings cannot establish exhaustion. Empty results mean no qualifying evidence.

## Verification

Run `cargo test -j 2 --manifest-path src-tauri/Cargo.toml --lib usage_storage -- --nocapture`. The large overlap fixture prints elapsed query time without a hardware-dependent pass threshold.
