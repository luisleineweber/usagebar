use super::*;
use std::{
    fs,
    io::{self, Read},
    path::Path,
};

#[derive(Clone, Copy, PartialEq)]
pub enum Action {
    EnableWithConsent,
    Uninstall,
}

fn invalid() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "invalid hook configuration")
}

pub fn configure(path: &Path, exe: &Path, agent: Agent, action: Action) -> io::Result<bool> {
    let binary = exe.to_str().ok_or_else(invalid)?.replace('\\', "/");
    if !exe.is_absolute()
        || !binary
            .chars()
            .all(|c| c.is_alphanumeric() || "/: ._()-".contains(c))
    {
        return Err(invalid());
    }
    let original = match fs::read(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => None,
        other => Some(other?),
    };
    let mut doc: Value = serde_json::from_slice(original.as_deref().unwrap_or(b"{}"))?;
    let root = doc.as_object_mut().ok_or_else(invalid)?;
    if !root.contains_key("hooks") && action == Action::Uninstall {
        return Ok(false);
    }
    let hooks = root
        .entry("hooks")
        .or_insert(json!({}))
        .as_object_mut()
        .ok_or_else(invalid)?;
    for groups in hooks.values() {
        for group in groups.as_array().ok_or_else(invalid)? {
            let handlers = group
                .get("hooks")
                .and_then(Value::as_array)
                .ok_or_else(invalid)?;
            if handlers
                .iter()
                .any(|h| h.get("type").and_then(Value::as_str).is_none())
            {
                return Err(invalid());
            }
        }
    }
    let (arg, extra): (&str, &[&str]) = match agent {
        Agent::ClaudeCode => ("claude", &["Notification", "StopFailure", "Interrupt"]),
        Agent::Codex => ("codex", &["PostModelRequest"]),
    };
    let group = json!({"hooks":[{"type":"command","command":format!(r#""{binary}" --agent-hook {arg}"#),"async":true,"timeout":3}]});
    let mut changed = false;
    for &name in [
        "SessionStart",
        "UserPromptSubmit",
        "PreToolUse",
        "PostToolUse",
        "PermissionRequest",
        "SubagentStart",
        "SubagentStop",
        "Stop",
        "SessionEnd",
    ]
    .iter()
    .chain(extra)
    {
        match action {
            Action::EnableWithConsent => {
                let groups = hooks
                    .entry(name)
                    .or_insert(json!([]))
                    .as_array_mut()
                    .ok_or_else(invalid)?;
                if !groups.contains(&group) {
                    groups.push(group.clone());
                    changed = true;
                }
            }
            Action::Uninstall => {
                if let Some(groups) = hooks.get_mut(name).and_then(Value::as_array_mut) {
                    let before = groups.len();
                    groups.retain(|g| g != &group);
                    if groups.len() != before {
                        changed = true;
                        if groups.is_empty() {
                            hooks.remove(name);
                        }
                    }
                }
            }
        }
    }
    if !changed {
        return Ok(false);
    }
    if hooks.is_empty() {
        root.remove("hooks");
    }
    let updated = serde_json::to_vec_pretty(&doc)?;
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() && Some(fs::read(path)?) == original => (),
        Err(e) if e.kind() == io::ErrorKind::NotFound && original.is_none() => (),
        _ => {
            return Err(io::Error::other(
                "hook file changed or is not a regular file",
            ));
        }
    }
    storage::replace(path, &updated)?;
    Ok(true)
}

/// Read the live store on each invocation so a disabled hook cannot collect events.
pub fn dispatch(dir: &Path, name: &str, stdin: impl Read) -> io::Result<()> {
    let agent = match name {
        "claude" => Agent::ClaudeCode,
        "codex" => Agent::Codex,
        _ => return Ok(()),
    };
    let bytes = match fs::read(dir.join("settings.json")) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        result => result?,
    };
    let settings: Value = serde_json::from_slice(&bytes)?;
    let consent = &settings["agentMonitor"];
    if consent[name].as_bool() != Some(true) {
        return Ok(());
    }
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(io::Error::other)?;
    receive(
        &dir.join("agent-sessions.json"),
        agent,
        stdin,
        now.as_millis() as u64,
        consent["allowDirectory"].as_bool() == Some(true),
        24 * 60 * 60 * 1000,
    )?;
    Ok(())
}

pub fn receive(
    path: &Path,
    agent: Agent,
    stdin: impl Read,
    at: u64,
    allow_directory: bool,
    retention: u64,
) -> io::Result<Outcome> {
    let input: Value = serde_json::from_reader(stdin)?;
    Monitor::update(path, |m| {
        if !allow_directory {
            m.forget_directories();
        }
        m.cleanup(at, retention);
        m.ingest(agent, &input, at, allow_directory)
    })
}
