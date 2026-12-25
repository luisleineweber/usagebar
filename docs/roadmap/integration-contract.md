# Integration contract

This is the IPC contract between the Rust engines and the roadmap views. All payloads use camelCase. A rejected command returns a readable string, and the UI shows it as an error.

## Commands

| Command                     | Arguments                                                                  | Result                                                                                                      |
| --------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `get_usage_analytics`       | `query: AnalyticsQuery`, `timeZone: string`                                | `AnalyticsData` from `src/lib/usage-analytics.ts`                                                           |
| `get_subscriptions`         | `timeZone: string`                                                         | `{ subscriptions, plans, prices, accounts, windows }`, types from `src/lib/subscription-contract.ts`        |
| `save_subscription`         | `request: SaveRequest`                                                     | nothing. Plan, price and subscription are saved in one transaction                                          |
| `compare_subscription_plan` | `subscriptionId`, `alternativePlanId`, `timeZone`                          | `SimulationResult`                                                                                          |
| `get_recommendation`        | `horizon` in the serialized form of the Rust `Horizon`, `timeZone: string` | `RecommendationReceipt` from `src/lib/recommendation-receipt.ts`                                            |
| `get_agent_sessions`        | none                                                                       | `{ state: "off" }` or `{ state: "ready", sessions }`, types from `src/lib/agent-monitor.ts`                 |
| `get_agent_hooks`           | `agent: AgentKind`                                                         | `{ agent, status, configPath, error? }`, with `status` one of `off`, `on`, `incomplete`, `unknown`          |
| `set_agent_hooks`           | `agent: AgentKind`, `enabled: boolean`                                     | the same as `get_agent_hooks`, read back after the change. Only a confirmed user action may call it         |
| `open_workspace_window`     | `view: "analytics" \| "subscriptions" \| "agents"`                         | nothing. Opens or focuses the window with the label `workspace` and URL `index.html?window=workspace&view=` |

## Events

| Event                    | Payload               | Meaning                                                    |
| ------------------------ | --------------------- | ---------------------------------------------------------- |
| `usage-data:changed`     | none                  | A successful probe was stored. Reload open reports         |
| `agent-sessions:changed` | none                  | The local session snapshot changed. Reload the sessions    |
| `usage-storage:error`    | `{ message: string }` | Quota history could not be stored. Show it, do not hide it |
| `workspace:open`         | `{ view }`            | The open workspace window must switch to this view         |

## Rules

- Rust reads usage rows from the cached provider snapshots and quota readings from `quota-history.sqlite3`. It never fills a gap.
- Missing, unknown, unsupported, inactive, retained and zero stay distinct from the probe to the screen.
- Production code never imports from `src/test`.
