# Agent monitor integration

The desktop executable handles --agent-hook before single-instance initialization. No migration or new dependency is required.

`agent_monitor_commands.rs` provides `get_agent_sessions`, `get_agent_hooks` and `set_agent_hooks`. `setup.rs` decides the status: `on` needs the stored consent and all hooks, `off` needs neither. Any other mix is `incomplete`. Enabling writes the hooks first and the consent second. Disabling withdraws the consent first. The result is always read back, so a failed step stays visible. `watch.rs` checks the metadata of agent-sessions.json every three seconds while at least one agent has consent, and sleeps without a timer otherwise.

1. The dispatcher reads settings.json in the app data directory. The agentMonitor object accepts claude, codex and allowDirectory booleans. Each defaults to false. Only explicit true permits collection. Sessions use agent-sessions.json with a 24-hour retention window applied on ingestion. The hook returns {} and reports only an error category. `set_agent_hooks` writes claude and codex. Nothing writes allowDirectory yet. A development build uses its own app data directory.
2. Only on explicit enable call `hooks::configure` with the settings.json in CLAUDE_CONFIG_DIR (default ~/.claude) or the hooks.json in CODEX_HOME (default ~/.codex), trusted absolute installed executable path and EnableWithConsent. Use Uninstall with the same path before moving the binary. Hooks run asynchronously with a three-second timeout. Leave Codex trust review to the user. Strict JSON only. The editor checks hook structure and compares file contents before replacement. Serialize settings edits and avoid concurrent external edits. Formatting changes on write.
3. `setup::sessions` reads the snapshot and hides sessions of agents without consent and sessions older than 24 hours. It does not write. The next hook event removes old sessions from the file. Feed verified instance references to ui_session only. Keep unassigned sessions local. Staleness uses a caller-selected inactivity threshold and maps to unknown. Do not send raw Session values to external APIs.
4. For isolated tests point a temporary Cargo library target at mod.rs with serde (derive), serde_json, fs4 and uuid (v4). Run `cargo test --offline -j 2`. After registration use `cargo test -j 2 agent_monitor`.

## Evidence and limits

[CodeStatus](https://github.com/henriquegpb/codestatus) tracks lifecycle hooks. See [Claude Code](https://code.claude.com/docs/en/hooks) and [Codex](https://developers.openai.com/codex/hooks/) for the stdin schemas. Fixtures use synthetic values. Stop is turn completion. SessionEnd disconnects. PostModelRequest counts describe only the latest attempt. Receipt time cannot reconstruct ordering before delivery. No transcript access or CPU inference.

Leave focus disabled. Neither hook identifies a unique terminal tab or IDE window. Even with a verified handle, [Windows foreground rules](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setforegroundwindow) can deny a focus request. Require a user action and a verified target before adding this feature.
