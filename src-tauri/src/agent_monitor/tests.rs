#[test]
fn dispatch_checks_current_consent_before_reading_input() {
    let dir = file().with_extension("dir");
    fs::create_dir(&dir).unwrap();
    let settings = dir.join("settings.json");
    let snapshot = dir.join("agent-sessions.json");
    dispatch(&dir, "claude", &b"invalid"[..]).unwrap();
    fs::write(&settings, r#"{"agentMonitor":{"claude":true}}"#).unwrap();
    dispatch(&dir, "codex", &b"invalid"[..]).unwrap();
    assert!(!snapshot.exists());
    dispatch(&dir, "claude", CLAUDE.as_bytes()).unwrap();
    let saved = fs::read_to_string(&snapshot).unwrap();
    assert!(!saved.contains("private"));
    assert!(!saved.contains("secret"));
    assert_eq!(Monitor::load(&snapshot).unwrap().sessions().count(), 1);
    fs::write(&settings, r#"{"agentMonitor":{"claude":false}}"#).unwrap();
    dispatch(&dir, "claude", &b"invalid"[..]).unwrap();
    assert_eq!(fs::read_to_string(&snapshot).unwrap(), saved);
}

use super::{hooks::*, *};
use std::{fs, path::PathBuf};
const CLAUDE: &str = r#"{"session_id":"abc","cwd":"C:\\private\\demo","transcript_path":"secret","permission_mode":"default","hook_event_name":"UserPromptSubmit","prompt":"secret"}"#;
const CODEX: &str = r#"{"session_id":"abc","cwd":"/private/demo","hook_event_name":"SubagentStart","agent_id":"child","agent_type":"explorer","model":"gpt-5","turn_id":"turn","transcript_path":null}"#;
fn file() -> PathBuf {
    std::env::temp_dir().join(format!("monitor-{}.json", uuid::Uuid::new_v4()))
}
#[test]
fn ordering_and_projection() {
    let mut m = Monitor::default();
    let mut v: Value = serde_json::from_str(CLAUDE).unwrap();
    let mut send = |name: &str, t| {
        v["hook_event_name"] = json!(name);
        m.ingest(Agent::ClaudeCode, &v, t, false)
    };
    assert_eq!(send("SessionStart", 1), Outcome::Applied);
    assert_eq!(send("PermissionRequest", 3), Outcome::Applied);
    assert_eq!(send("PreToolUse", 2), Outcome::Older);
    assert_eq!(send("PreToolUse", 3), Outcome::LowerPriority);
    assert_eq!(send("PermissionRequest", 3), Outcome::Duplicate);
    assert_eq!(send("NewHook", 5), Outcome::Unsupported);
    let s = m.sessions().next().unwrap();
    assert_eq!(s.started_at_ms, Some(1));
    assert_eq!(
        s.ui_session(&json!({}), 4, 5)["lastEvent"],
        json!({"sessionId":"abc","status":"waiting","occurredAtMs":3})
    );
    assert!(s.stale(8, 5));
}
#[test]
fn simultaneous_writers_restart_privacy_and_cleanup() {
    let p = file();
    std::thread::scope(|scope| {
        for (agent, data) in [(Agent::ClaudeCode, CLAUDE), (Agent::Codex, CODEX)] {
            let path = &p;
            scope.spawn(move || {
                assert_eq!(
                    receive(path, agent, data.as_bytes(), 10, false, 100).unwrap(),
                    Outcome::Applied
                )
            });
        }
    });
    let raw = fs::read_to_string(&p).unwrap();
    for sensitive in ["private", "secret", "prompt", "transcript"] {
        assert!(!raw.contains(sensitive));
    }
    let mut m = Monitor::load(&p).unwrap();
    assert_eq!(m.sessions().count(), 2);
    let mut child: Value = serde_json::from_str(CODEX).unwrap();
    child["hook_event_name"] = json!("SubagentStop");
    m.ingest(Agent::Codex, &child, 20, true);
    m.cleanup(21, 11);
    assert_eq!(m.sessions().count(), 1);
    let s = m.sessions().next().unwrap();
    assert_eq!(s.parent_session_id.as_deref(), Some("abc"));
    assert_eq!(s.completed_at_ms, Some(20));
    assert_eq!(s.working_directory.as_deref(), Some("/private/demo"));
    assert_eq!(s.project.as_deref(), Some("demo"));
}
#[test]
fn reversible_hooks() {
    let p = file();
    let exe = std::env::current_exe().unwrap();
    let original = json!({"color":"blue","hooks":{"Stop":[{"hooks":[{"type":"command","command":"existing"}]}]}});
    for agent in [Agent::ClaudeCode, Agent::Codex] {
        fs::write(&p, original.to_string()).unwrap();
        let change = |action| configure(&p, &exe, agent, action).unwrap();
        assert!(change(Action::EnableWithConsent));
        assert!(!change(Action::EnableWithConsent));
        assert!(change(Action::Uninstall));
        assert!(!change(Action::Uninstall));
        assert_eq!(
            serde_json::from_slice::<Value>(&fs::read(&p).unwrap()).unwrap(),
            original
        );
    }
}
#[test]
fn corrupt_files_are_preserved() {
    let p = file();
    for raw in [
        "{",
        r#"{"hooks":{"Stop":[{}]}}"#,
        r#"{"version":2,"sessions":[],"hooks":null}"#,
    ] {
        fs::write(&p, raw).unwrap();
        assert!(
            configure(
                &p,
                &std::env::current_exe().unwrap(),
                Agent::Codex,
                Action::EnableWithConsent
            )
            .is_err()
        );
        assert!(Monitor::update(&p, |_| ()).is_err());
        assert_eq!(fs::read_to_string(&p).unwrap(), raw);
    }
}
