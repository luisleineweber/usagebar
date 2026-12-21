# Agent monitor integration

Register `mod agent_monitor;` in the Rust crate. No migration or new dependency is required. This module is dormant until registration.

1. Before Tauri or single-instance initialization, dispatch exactly `--agent-hook claude` or `--agent-hook codex`. Check the local opt-in again. Call `hooks::receive` with a private per-user app-data path (parent must exist), harness, stdin, UTC receipt milliseconds, directory consent (default false) and retention in milliseconds. Use a dedicated JSON file with its sibling lock. Emit `{}` and exit zero even on failure. Report only an error category to local diagnostics. Never forward stdin, paths, or parser errors to logs. No running tray process is required.
2. Only on explicit enable call `hooks::configure` with the user's Claude settings.json or CODEX_HOME/hooks.json, trusted absolute installed executable path and EnableWithConsent. Use Uninstall with the same path before moving the binary. Hooks run asynchronously with a three-second timeout. Leave Codex trust review to the user. Strict JSON only. The editor checks hook structure and compares file contents before replacement. Serialize settings edits and avoid concurrent external edits. Formatting changes on write.
3. Call `Monitor::load` on startup and after file changes. Use `Monitor::update` for periodic cleanup and immediately forget directories when consent is revoked. Feed verified instance references to ui_session only. Keep unassigned sessions local. Staleness uses a caller-selected inactivity threshold and maps to unknown. Do not send raw Session values to external APIs.
4. For isolated tests point a temporary Cargo library target at mod.rs with serde (derive), serde_json and uuid (v4). Run `cargo test --offline -j 2`. After registration use `cargo test -j 2 agent_monitor`.

## Evidence and limits

[CodeStatus](https://github.com/henriquegpb/codestatus) tracks lifecycle hooks. See [Claude Code](https://code.claude.com/docs/en/hooks) and [Codex](https://developers.openai.com/codex/hooks/) for the stdin schemas. Fixtures use synthetic values. Stop is turn completion. SessionEnd disconnects. PostModelRequest counts describe only the latest attempt. Receipt time cannot reconstruct ordering before delivery. No transcript access or CPU inference.

Leave focus disabled. Neither hook identifies a unique terminal tab or IDE window. Even with a verified handle, [Windows foreground rules](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setforegroundwindow) can deny a focus request. Require a user action and a verified target before adding this feature.
