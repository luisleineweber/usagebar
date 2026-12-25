# Architecture and integration decisions

## Baseline

Discovery started at origin/main 76df8015. GitHub returned no open PRs. The separate feat/upcoming-quota-resets commit 27c5d3cf adds upcoming-resets.ts, ResetSchedule, tests and overview wiring. In task 07 reuse its selector and tests, then reconcile the component with the design system. Check the calendar-history-periods, ccusage-accuracy and cursor-event-history branches before extending history. Do not replay changes already in main.

## Ownership and data flow

| Existing boundary                                                    | Decision                                                                                                                                                                             |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| plugin_engine/runtime.rs, probe_commands.rs and probe_coordinator.rs | Keep provider I/O in probes. One successful observation feeds all consumers. Never start a probe from a history read or tray paint.                                                  |
| probe_instance_refs.rs and src/lib/plugin-types.ts                   | Keep ProviderInstanceRef intact. Partition by provider, optional instance, stable window ID and reset interval. Never use a display label as an account key.                         |
| src/lib/data-freshness.ts                                            | Keep footer aggregation separate from evidence age. An outage may coexist with a retained observation. Do not advance its observation timestamp.                                     |
| src/lib/usage-history.ts                                             | Preserve local calendar and DST filtering. Task 03 owns the Rust database, transaction boundaries, schema migrations and retention. Keep quota samples separate from billing events. |
| src/lib/pace-status.ts                                               | Keep the current linear indicator until task 04 compares it to historical estimates. Rust owns cross-surface calculations. Reject samples spanning resets, units or accounts.        |
| src/lib/notification-events.ts and notification-delivery.ts          | Task 14 evaluates eligibility and deduplication once. Delivery remains a platform concern. Persist preferences through existing settings stores.                                     |
| src-tauri/src/tray.rs and src/App.tsx                                | Render cached results. Bound history queries and coalesce updates before painting. Measure idle CPU, memory, cold start and probe latency on Windows before changing scheduling.     |
| src-tauri/src/cli and local_http_api                                 | Task 13 adapts the same Rust read model to CLI, HTTP and MCP. Keep current endpoints unchanged. Exclude credentials, prompt text and raw filesystem paths.                           |

## Version 1

[src/lib/domain.ts](../../src/lib/domain.ts) defines the UI contract. [Fixtures](../../src/test/usage-snapshots.ts) are synthetic and require no live credentials. This change registers no commands and writes no database. When implementing producers, test Rust serde output against these fixtures before exposing new commands. Keep one implementation of each calculation in Rust. Transport adapters only serialize results.

Use camelCase JSON and version 1 for snapshots. Use UTC epoch milliseconds for observation and event times and retain the plugin ISO reset timestamp. Reject unsupported versions explicitly. Add optional fields within a version. Require a new version for changed meaning or units.

A provider adapter must declare which windows it supports and supply stable IDs and units. Unknown capability stays unknown. A known value can have a null limit. Missing, unsupported, inactive and unknown windows carry no synthetic amount. A failed probe supplies the existing error category. Do not persist a failure as a new sample. Only authoritative provider observations qualify for quota estimates.

Task 06 owns session events and ordering. Deduplicate by session, status and timestamp and reject older transitions. Task 09 aggregates scoped history. Task 11 compares equivalent API cost with separately sourced plan price for matching intervals. Never report that difference as actual savings. Expected gaps use explicit domain results. Surface unexpected storage or transport errors to the caller.
