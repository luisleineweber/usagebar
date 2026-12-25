# Usage data in the host

`src-tauri/src/usage_data` connects the engines to real data. It implements the usage commands and events of the [integration contract](roadmap/integration-contract.md). All I/O runs in `spawn_blocking`.

| Module              | Purpose                                                                           |
| ------------------- | --------------------------------------------------------------------------------- |
| `mod.rs`            | `UsageData`, the one managed store, and the accounts whose latest probe failed    |
| `quota_windows.rs`  | The table of recordable windows and the conversion of progress lines              |
| `recording.rs`      | Stores the windows of a successful probe                                          |
| `sources.rs`        | Enabled snapshots, accounts and histories                                         |
| `analytics.rs`      | `get_usage_analytics`. See [analytics.md](analytics.md)                           |
| `subscriptions.rs`  | `get_subscriptions`, `compare_subscription_plan`. See [subscriptions.md](subscriptions.md) |
| `recommendation.rs` | `get_recommendation`. See [recommendations.md](recommendations.md)                |
| `commands.rs`       | The Tauri commands, and the step after each successful probe                      |

## Store

The first access opens `quota-history.sqlite3` in the app data directory. The start of the app does not wait for it. A failed open is returned to every caller, tried again on the next access and never replaces the file. There is no automatic pruning.

## Recording

After a successful probe has reached the snapshot cache, its quota windows are stored for the exact provider instance. The panel gets its result first. Then `usage-data:changed` is sent. If the database fails, `usage-storage:error` is sent as well.

A failed probe records nothing. The same applies to a plugin that replays earlier values: Antigravity and Kiro say in their `Source` line whether the reading is live.

A progress line has only a display label. The table in `quota_windows.rs` lists each label that names one stable meter, and says what its reset time means:

- **Announced:** the provider reports when the window starts again. Only these windows form cycles.
- **Rolling:** capacity returns gradually. The reported time is not stored.
- **Not announced:** no provider time exists, or the plugin calculated one. The reading is stored without a reset.

The window ID is the label in lower case with hyphens, such as `gemini-weekly`. Renaming a label starts a new history. A test compares the table with every `plugin.json`, so a new progress line must be classified first.

| Not recorded                                                                                         | Reason                                         |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Codex Credits, Cursor Credits, OpenRouter Credits, Perplexity Purchased credits and Bonus credits    | Prepaid balance, not a window                  |
| Alibaba Token credits, Kiro Bonus Credits                                                            | The time is an expiry, not a reset             |
| Doubao Requests                                                                                      | API rate limit, not a plan quota               |
| Kilo Credits, Synthetic Credits, Vertex AI Quota usage                                               | One label for changing meters                  |
| JetBrains AI Quota, OpenCode Go Free                                                                 | Local data of unknown age or an assumed limit  |

Zero, unknown and unsupported are stored as they are. A label that occurs twice in one result is skipped.

Some providers calculate the reset time on each request. If it differs by at most 60 seconds from the stored one, the stored time is kept, so that one cycle stays one cycle. A window that has not started reports zero use and a reset one full period ahead. Such a reading is stored, but announces no cycle.

## Origins and accounts

- Only `cursor-usage-events` and `openai-organization` histories come from the provider. All others are read from files on this computer and count as local.
- A local history covers the whole computer. If a provider has several accounts, only the newest local history counts in analytics. Subscription reports leave it out, because the files do not name the account.
- An account is `ProviderInstanceRef`. If the user signs in to another account under the same default instance, both share one history.
- Account names come from the account store. They are sent to the UI and never logged.
