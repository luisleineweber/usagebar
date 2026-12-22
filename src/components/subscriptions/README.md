# Subscription UI

These components show what subscriptions cost and whether they are used. They take data and callbacks as props. No route, Tauri command, or setting uses them yet. The Rust engine they describe is in `docs/subscriptions.md`.

| Module                              | Purpose                                                            |
| ----------------------------------- | ------------------------------------------------------------------ |
| `subscriptions-view`                | Recurring cost, cost by provider, renewals, unused, and the list   |
| `subscription-detail`               | Price provenance, activity, usage figures, and price history       |
| `plan-comparison`                   | Current plan against another plan of the same provider             |
| `plan-form`                         | Manual subscriptions, alternative plans, edits, and price changes  |
| `src/lib/subscription-contract`     | The JSON shape of the engine and the input of the missing commands |
| `src/lib/subscription-presentation` | Money, reason, bound, and comparison text                          |
| `src/lib/subscription-form`         | Input validation and save requests                                 |
| `src/test/subscription-reports`     | Synthetic data for tests. Production code must not import it.      |

## Wording rules

- API-equivalent value is an estimate at list prices. It is never called savings.
- With `usageMayBeUnderstated`, usage, API-equivalent value, and the multiplier read "at least". Costs per day and session read "at most".
- With `crossesBoundary`, usage can also be too high. Those figures then read "about", because neither bound holds.
- "Not used in this period" requires activity `inactive`. Activity `unknown` shows its reason.
- Each unavailable reason has its own text. A missing value is never shown as zero.
- The plan comparison describes evidence. It does not recommend a plan.

## Totals

The engine reports no portfolio total. The view adds only the recorded charges, separately for each currency and billing cycle. It converts nothing and derives no combined monthly or yearly amount.

## Integration

1. Merge the engine (`feature/subscription-engine`) and add commands that run on a worker. Test their serde output against `src/lib/subscription-contract`.
2. Return each report as a `ReportResult`. Map the engine's `Err(reason)` to `unavailable` and a failed command to `error`. Use the current calendar month for the overview.
3. Implement `onSave` for a `SaveRequest`: pass `amount` and `currency` to `Money::parse`, then save the plan, the price, and the subscription in this order. Make it one transaction, or keep the IDs so that a retry completes it. Reload the data before the promise resolves.
4. Implement `onCompare` with `simulate_plan`, using the same period, rates, and stale age as the report.
5. Fill `accounts` with provider instances and their display names, and `windows` with the window IDs, labels, units, and durations of the stored quota history. Without `windows`, limits cannot be entered.
6. Add a route and navigation entry, and pass a clock such as `useNowTicker`.

## Limitations

- The engine has no delete, so the UI cannot remove a plan or a subscription. To stop one, set its end date.
- A limit keeps its evidence until its value changes. There is no action to confirm an unchanged limit as current.
- The end date of a subscription says when it stops. The engine reports "ended" for the renewal of a cancelled subscription that still runs.
- Dates and amounts use the `en-US` format, like the rest of the app.
