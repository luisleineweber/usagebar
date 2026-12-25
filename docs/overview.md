# Tray overview

The overview answers one question in a few seconds: which AI capacity is
available now? `src/pages/overview.tsx` composes these blocks in order:

1. **Needs attention.** One line per provider: failed update, reached limit,
   incident or a pace that ends before the reset. It is absent when there is
   nothing to report. If every provider has reached a limit, one summary names
   the earliest known reset. If several limits of a provider are at risk, the
   line names the one that runs out first. A limit without a known time comes
   after every limit with one.
2. **Recommendation.** Present only with a receipt from the Rust engine.
3. **Capacity.** Pinned metrics, then the providers in the user's order.
4. **Upcoming resets.** A collapsed schedule, present from two resets.
5. **Agent activity.** The `agentActivity` slot. The caller supplies the
   complete section with a level 2 heading.

A provider row shows its first two limits and every reached or risky limit.
The arrow reveals other metrics, the pace and the update time. The provider
name opens the detail view, unless the provider is hidden from the navigation.

## Data states

`src/lib/overview-presentation.ts` maps plugin output to `QuotaWindow`.

| State                | Shown as                                                     |
| -------------------- | ------------------------------------------------------------ |
| Zero                 | A meter with 0                                               |
| Unknown, unsupported | Their own text, without a meter                              |
| No limit             | The used amount and "No limit reported"                      |
| No overview metrics  | "No usage data reported"                                     |
| Retained             | "Last known value", with the error if the last update failed |
| Stale                | "Stale": no success for two hours, or the reset time passed  |
| First load, refresh  | Placeholders, or the current values with "Refreshing"        |

Only fresh values produce a pace warning. A limit whose reset time has passed
is no longer reported as reached. The two hour threshold is a product choice:
two updates at the longest refresh interval.

Providers are never sorted by percentage, because their units differ.

## Recommendation input

`OverviewPage` accepts `recommendation`, a version 1 receipt typed in
`src/lib/recommendation-receipt.ts`. TypeScript words the result and calculates
no ranking. Without a receipt there is no recommendation section. An unreadable
receipt is an error, and a receipt older than its planning period is withdrawn.
Each rejection reason has its own explanation.

## Data flow

`src/hooks/app/use-tray-insights.ts` loads the receipt, the account names and the
agent sessions. It loads only while the overview is open and the panel is
visible. Events that arrive in the meantime cause one refresh on the next focus.

- `get_recommendation` runs again after each stored probe. For the rest of the
  day, the horizon ends at the next local midnight.
- `accountLabels` comes from the managed account profiles, keyed by
  `providerInstanceKey`.
- A failed request shows its error. An older recommendation can stay below it.
- Window IDs match the manifest labels when spaces and case are ignored. Other
  IDs are shown as readable text.

`src/test/overview-fixtures.ts` contains synthetic data for tests and previews.
Production code must not import it.
