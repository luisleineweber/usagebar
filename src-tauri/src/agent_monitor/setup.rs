//! Turns monitoring of one agent on or off. This needs two things: the stored consent and
//! the hooks in the configuration file of the agent. Only both together count as on.
use super::hooks::{self, Action};
use super::*;
use std::{
    ffi::OsString,
    path::{Path, PathBuf},
};

pub const AGENTS: [Agent; 2] = [Agent::ClaudeCode, Agent::Codex];
const RETENTION_MS: u64 = 24 * 60 * 60 * 1000;

/// The `agentMonitor` object in settings.json.
pub trait Consent {
    fn get(&self, agent: Agent) -> Result<bool, String>;
    /// On failure, `get` must still return the value that is on disk.
    fn set(&self, agent: Agent, enabled: bool) -> Result<(), String>;
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    Off,
    On,
    /// Consent and hooks do not match, or only some hooks exist.
    Incomplete,
    Unknown,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HookStatus {
    pub agent: Agent,
    pub status: Status,
    pub config_path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// The file that the agent itself reads. A relative override depends on the directory in
/// which the agent starts, so it has no single answer.
pub fn config_path(
    agent: Agent,
    env: impl Fn(&str) -> Option<OsString>,
    home: Option<PathBuf>,
) -> Result<PathBuf, String> {
    let (variable, folder, file) = match agent {
        Agent::ClaudeCode => ("CLAUDE_CONFIG_DIR", ".claude", "settings.json"),
        Agent::Codex => ("CODEX_HOME", ".codex", "hooks.json"),
    };
    let directory = match env(variable).filter(|value| !value.is_empty()) {
        Some(value) => PathBuf::from(value),
        None => home
            .ok_or("The user folder could not be found")?
            .join(folder),
    };
    if !directory.is_absolute() {
        return Err(format!("{variable} is not an absolute path"));
    }
    Ok(directory.join(file))
}

pub fn status(path: &Path, exe: &Path, agent: Agent, consent: &impl Consent) -> HookStatus {
    let result = consent.get(agent).and_then(|allowed| {
        let (found, expected) = hooks::installed(path, exe, agent)
            .map_err(|error| format!("The hook configuration could not be read: {error}"))?;
        Ok(match (allowed, found) {
            (true, n) if n == expected => Status::On,
            (false, 0) => Status::Off,
            _ => Status::Incomplete,
        })
    });
    let (status, error) = match result {
        Ok(status) => (status, None),
        Err(error) => (Status::Unknown, Some(error)),
    };
    HookStatus {
        agent,
        status,
        config_path: path.to_string_lossy().into_owned(),
        error,
    }
}

/// The result is always read back. A failed step is reported next to the real status.
pub fn set(
    path: &Path,
    exe: &Path,
    agent: Agent,
    enabled: bool,
    consent: &impl Consent,
) -> HookStatus {
    let configure = |action| {
        hooks::configure(path, exe, agent, action)
            .map(|_| ())
            .map_err(|error| format!("The hook configuration could not be changed: {error}"))
    };
    let result = if enabled {
        // Hooks without consent collect nothing, so a failure in between is harmless.
        configure(Action::EnableWithConsent).and_then(|()| consent.set(agent, true))
    } else {
        // Withdraw the consent first and remove the hooks even if that fails.
        let withdrawn = consent.set(agent, false);
        let removed = configure(Action::Uninstall);
        withdrawn.and(removed)
    };
    let mut current = status(path, exe, agent, consent);
    if let Err(error) = result {
        current.error = Some(error);
    }
    current
}

/// Payload of `get_agent_sessions`. Sessions of an agent without consent stay hidden.
pub fn sessions(path: &Path, consent: &impl Consent, now: u64) -> Result<Value, String> {
    let mut allowed = Vec::new();
    for agent in AGENTS {
        if consent.get(agent)? {
            allowed.push(agent);
        }
    }
    if allowed.is_empty() {
        return Ok(json!({"state": "off"}));
    }
    let mut monitor = Monitor::load(path)
        .map_err(|error| format!("The agent sessions could not be read: {error}"))?;
    monitor.cleanup(now, RETENTION_MS);
    let sessions: Vec<_> = monitor
        .sessions()
        .filter(|session| allowed.contains(&session.agent))
        .collect();
    Ok(json!({"state": "ready", "sessions": sessions}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::RefCell, collections::BTreeSet, fs};

    #[derive(Default)]
    struct Memory {
        allowed: RefCell<BTreeSet<Agent>>,
        broken: bool,
    }

    impl Consent for Memory {
        fn get(&self, agent: Agent) -> Result<bool, String> {
            Ok(self.allowed.borrow().contains(&agent))
        }
        fn set(&self, agent: Agent, enabled: bool) -> Result<(), String> {
            if self.broken {
                return Err("disk full".into());
            }
            if enabled {
                self.allowed.borrow_mut().insert(agent);
            } else {
                self.allowed.borrow_mut().remove(&agent);
            }
            Ok(())
        }
    }

    struct TempDir(PathBuf);
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn directory() -> TempDir {
        let path = std::env::temp_dir().join(format!("agent-setup-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&path).unwrap();
        TempDir(path)
    }

    #[test]
    fn hooks_are_set_and_removed_with_the_consent() {
        let dir = directory();
        let exe = std::env::current_exe().unwrap();
        for agent in AGENTS {
            let path = dir.0.join("hooks.json");
            let original = json!({"theme": "dark", "hooks": {"Stop": [
                {"hooks": [{"type": "command", "command": "existing"}]}]}});
            fs::write(&path, original.to_string()).unwrap();
            let consent = Memory::default();
            assert_eq!(status(&path, &exe, agent, &consent).status, Status::Off);
            let on = set(&path, &exe, agent, true, &consent);
            assert_eq!((on.status, on.error), (Status::On, None));
            let off = set(&path, &exe, agent, false, &consent);
            assert_eq!((off.status, off.error), (Status::Off, None));
            let left: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
            assert_eq!(left, original);
        }
    }

    #[test]
    fn a_partial_change_is_incomplete() {
        let dir = directory();
        let exe = std::env::current_exe().unwrap();
        let path = dir.0.join("settings.json");
        let agent = Agent::ClaudeCode;
        let mut consent = Memory {
            broken: true,
            ..Memory::default()
        };
        let half = set(&path, &exe, agent, true, &consent);
        assert_eq!(half.status, Status::Incomplete);
        assert_eq!(half.error.as_deref(), Some("disk full"));

        consent.broken = false;
        assert_eq!(set(&path, &exe, agent, true, &consent).status, Status::On);
        // The user removes one event by hand.
        let mut doc: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        doc["hooks"].as_object_mut().unwrap().remove("Stop");
        fs::write(&path, doc.to_string()).unwrap();
        assert_eq!(
            status(&path, &exe, agent, &consent).status,
            Status::Incomplete
        );

        consent.broken = true;
        let half = set(&path, &exe, agent, false, &consent);
        assert_eq!(half.status, Status::Incomplete);
        assert!(half.error.is_some());
    }

    #[test]
    fn an_unreadable_file_is_unknown_and_stays_unchanged() {
        let dir = directory();
        let exe = std::env::current_exe().unwrap();
        let path = dir.0.join("settings.json");
        fs::write(&path, "{").unwrap();
        let consent = Memory::default();
        let result = set(&path, &exe, Agent::ClaudeCode, true, &consent);
        assert_eq!(result.status, Status::Unknown);
        assert!(result.error.is_some());
        assert_eq!(consent.get(Agent::ClaudeCode), Ok(false));
        assert_eq!(fs::read_to_string(&path).unwrap(), "{");
    }

    #[test]
    fn payloads_match_the_typescript_contract() {
        let status = HookStatus {
            agent: Agent::ClaudeCode,
            status: Status::Incomplete,
            config_path: "x".into(),
            error: None,
        };
        assert_eq!(
            serde_json::to_value(status).unwrap(),
            json!({"agent": "claudeCode", "status": "incomplete", "configPath": "x"})
        );
        let agent: Agent = serde_json::from_value(json!("claudeCode")).unwrap();
        assert_eq!(agent, Agent::ClaudeCode);

        let dir = directory();
        let path = dir.0.join("agent-sessions.json");
        let consent = Memory::default();
        assert_eq!(
            sessions(&path, &consent, 1).unwrap(),
            json!({"state": "off"})
        );
        for agent in AGENTS {
            let event = r#"{"session_id":"s","cwd":"/work/demo","hook_event_name":"SessionStart"}"#;
            hooks::receive(&path, agent, event.as_bytes(), 10, false, 100).unwrap();
        }
        consent.set(Agent::Codex, true).unwrap();
        assert_eq!(
            sessions(&path, &consent, 20).unwrap(),
            json!({"state": "ready", "sessions": [{
                "agent": "codex", "sessionId": "s", "parentSessionId": null, "project": "demo",
                "workingDirectory": null, "model": null, "lastAttempt": null, "startedAtMs": 10,
                "lastActivityMs": 10, "completedAtMs": null, "state": "starting"}]})
        );
        assert_eq!(
            sessions(&path, &consent, 10 + RETENTION_MS).unwrap()["sessions"],
            json!([])
        );
        fs::write(&path, "{").unwrap();
        assert!(sessions(&path, &consent, 20).is_err());
    }

    #[test]
    fn overrides_of_the_agents_are_respected() {
        let dir = std::env::temp_dir();
        let home = Some(dir.join("home"));
        let none = |_: &str| None;
        assert_eq!(
            config_path(Agent::ClaudeCode, none, home.clone()).unwrap(),
            dir.join("home").join(".claude").join("settings.json")
        );
        assert_eq!(
            config_path(Agent::Codex, none, home.clone()).unwrap(),
            dir.join("home").join(".codex").join("hooks.json")
        );
        let custom = |name: &str| {
            matches!(name, "CLAUDE_CONFIG_DIR" | "CODEX_HOME")
                .then(|| dir.join("custom").into_os_string())
        };
        assert_eq!(
            config_path(Agent::ClaudeCode, custom, None).unwrap(),
            dir.join("custom").join("settings.json")
        );
        assert_eq!(
            config_path(Agent::Codex, custom, None).unwrap(),
            dir.join("custom").join("hooks.json")
        );
        assert!(config_path(Agent::Codex, |_| Some("relative".into()), home).is_err());
        assert!(config_path(Agent::Codex, none, None).is_err());
    }
}
