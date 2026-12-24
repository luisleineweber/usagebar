# Agent monitor UI

These components show local Claude Code and Codex sessions. They take data and callbacks as props. No route, Tauri command, hook, or setting uses them yet.

| Module                    | Purpose                                                            |
| ------------------------- | ------------------------------------------------------------------ |
| `agent-monitor-view`      | Full list with groups, the attention filter, and finished sessions |
| `agent-monitor-tray`      | Compact block for the tray panel with at most three open sessions  |
| `hook-setup`              | Review, add, repair, and remove hooks for each agent               |
| `src/lib/agent-monitor`   | Data types, session order, groups, durations, and the summary text |
| `src/test/agent-sessions` | Synthetic sessions in the JSON shape of the Rust `Session`         |

## States

| Rust state           | Label             | Group              |
| -------------------- | ----------------- | ------------------ |
| `waitingForApproval` | Approval needed   | Needs attention    |
| `waitingForInput`    | Waiting for input | Needs attention    |
| `failed`             | Failed            | Needs attention    |
| `working`            | Working           | Active             |
| `starting`           | Started           | Active             |
| `idle`               | Idle              | Active             |
| `completed`          | Completed         | Recently finished  |
| `disconnected`       | Session ended     | Recently finished  |
| `unknown`            | Status unknown    | No recent activity |

- An approval has its own icon and an outline. A question for the user has a different icon and no outline.
- A session without events for 30 minutes shows "No recent activity" and its last reported state. It stays in the attention filter if that state needs the user. The confirmed counts do not include it, and the tray does not list it.
- An approval without events for 30 minutes is the exception. It shows "Approval needed, unconfirmed" in the neutral tone without an outline. It stays in the tray list after confirmed attention and before active sessions, and the summary counts it separately. It leaves the list when its session ends or its parent disconnects.
- `completed` means that the agent finished a turn. The session can continue.
- `disconnected` does not say whether the work succeeded.
- A subagent can raise its parent to a more urgent group. It ends when its parent disconnects.
- Active sessions keep their start order. New events do not move their rows.

## Missing data

| Data               | Behavior                                                                      |
| ------------------ | ----------------------------------------------------------------------------- |
| Start time         | "Duration unknown". Hooks that start during a session do not see its start.   |
| Model              | "Model not reported"                                                          |
| Project            | "Project not reported"                                                        |
| Parent of subagent | "Subagent, parent not tracked"                                                |
| Session usage      | Always "not available". `lastAttempt` describes one request, not the session. |
| Agent window       | No focus button. Pass `focus` only for windows that the backend identified.   |
| Failed snapshot    | An error. Pass `retained` to also show the last list with its age.            |

Duration is the time from the first `SessionStart` to now, or to the last event of a silent or finished session. It includes idle time.

`workingDirectory` is a raw path. The components never show it.

## Integration

1. Send the full `Session` fields to the UI. `Session::ui_session` maps approval and input to the same `waiting` status, so it is not sufficient here.
2. Map load results to `AgentMonitorData`. Use `off` only when no agent has consent. Do not map a read failure to an empty list.
3. Pass a clock such as `useNowTicker`. Stop it while the view is hidden.
4. Use one stale limit for the UI and Rust. The UI default is `DEFAULT_STALE_AFTER_MS`.
5. Use `describeSummary` for the tray tooltip if the tray needs text.
6. Connect `HookSetup` to consent, `hooks::configure`, and a status check. Report `incomplete` when consent and the installed hooks disagree.
7. Keep `allowDirectory` false. The setup text says that full folder paths are never stored.
