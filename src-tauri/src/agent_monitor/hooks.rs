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

/// The group that UsageBar owns. Ownership means an exact match, nothing less.
fn owned_group(exe: &Path, agent: Agent) -> io::Result<Value> {
    let binary = exe.to_str().ok_or_else(invalid)?.replace('\\', "/");
    if !exe.is_absolute()
        || !binary
            .chars()
            .all(|c| c.is_alphanumeric() || "/: ._()-".contains(c))
    {
        return Err(invalid());
    }
    let arg = match agent {
        Agent::ClaudeCode => "claude",
        Agent::Codex => "codex",
    };
    let command = format!(r#""{binary}" --agent-hook {arg}"#);
    Ok(json!({"hooks":[{"type":"command","command":command,"async":true,"timeout":3}]}))
}

fn events(agent: Agent) -> impl Iterator<Item = &'static str> {
    let extra: &[&str] = match agent {
        Agent::ClaudeCode => &["Notification", "StopFailure", "Interrupt"],
        Agent::Codex => &["PostModelRequest"],
    };
    [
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
    .into_iter()
    .chain(extra.iter().copied())
}

fn read(path: &Path) -> io::Result<Option<Vec<u8>>> {
    match fs::read(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        other => other.map(Some),
    }
}

fn check_groups(hooks: &serde_json::Map<String, Value>) -> io::Result<()> {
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
    Ok(())
}

/// How many of the expected events have the hook of UsageBar. Never changes the file.
pub fn installed(path: &Path, exe: &Path, agent: Agent) -> io::Result<(usize, usize)> {
    let group = owned_group(exe, agent)?;
    let expected = events(agent).count();
    let Some(bytes) = read(path)? else {
        return Ok((0, expected));
    };
    let doc: Value = serde_json::from_slice(&bytes)?;
    let Some(hooks) = doc.as_object().ok_or_else(invalid)?.get("hooks") else {
        return Ok((0, expected));
    };
    let hooks = hooks.as_object().ok_or_else(invalid)?;
    check_groups(hooks)?;
    let found = events(agent)
        .filter(|name| {
            hooks
                .get(*name)
                .and_then(Value::as_array)
                .is_some_and(|groups| groups.contains(&group))
        })
        .count();
    Ok((found, expected))
}

pub fn configure(path: &Path, exe: &Path, agent: Agent, action: Action) -> io::Result<bool> {
    let group = owned_group(exe, agent)?;
    let original = read(path)?;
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
    check_groups(hooks)?;
    let mut changed = false;
    for name in events(agent) {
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
