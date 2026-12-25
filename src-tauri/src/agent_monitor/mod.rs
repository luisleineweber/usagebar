//! Local hook ingestion. The UI reads the same snapshot as the background hook.
pub mod hooks;
pub mod setup;
mod storage;
#[cfg(test)]
mod tests;
pub mod watch;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
pub enum Agent {
    ClaudeCode,
    Codex,
}

// At equal timestamps, stronger evidence takes precedence regardless of delivery order.
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
pub enum State {
    Unknown,
    Starting,
    Idle,
    Working,
    WaitingForInput,
    WaitingForApproval,
    Completed,
    Failed,
    Disconnected,
}

#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Tokens {
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
    pub total_tokens: Option<u64>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub agent: Agent,
    pub session_id: String,
    pub parent_session_id: Option<String>,
    pub project: Option<String>,
    pub working_directory: Option<String>,
    pub model: Option<String>,
    pub last_attempt: Option<Tokens>,
    pub started_at_ms: Option<u64>,
    pub last_activity_ms: u64,
    pub completed_at_ms: Option<u64>,
    pub state: State,
}

impl Session {
    pub fn stale(&self, now: u64, timeout: u64) -> bool {
        !matches!(
            self.state,
            State::Completed | State::Failed | State::Disconnected
        ) && now.saturating_sub(self.last_activity_ms) >= timeout
    }

    // Caller supplies the verified ProviderInstanceRef. Never guess an account.
    pub fn ui_session(&self, instance: &Value, now: u64, timeout: u64) -> Value {
        use State::*;
        let status = if self.stale(now, timeout) {
            "unknown"
        } else {
            match self.state {
                Working | Starting => "running",
                WaitingForApproval | WaitingForInput => "waiting",
                Completed => "completed",
                Failed => "failed",
                _ => "unknown",
            }
        };
        json!({"instance":instance,"lastEvent":{"sessionId":self.session_id,"status":status,"occurredAtMs":self.last_activity_ms}})
    }
}

#[derive(Debug, PartialEq)]
pub enum Outcome {
    Applied,
    Duplicate,
    Older,
    LowerPriority,
    Unsupported,
    Invalid,
}

#[derive(Default)]
pub struct Monitor {
    sessions: BTreeMap<(Agent, String, Option<String>), Session>,
}

impl Monitor {
    pub fn sessions(&self) -> impl Iterator<Item = &Session> {
        self.sessions.values()
    }
    pub fn cleanup(&mut self, now: u64, retention: u64) {
        self.sessions
            .retain(|_, s| now.saturating_sub(s.last_activity_ms) < retention)
    }
    pub fn forget_directories(&mut self) {
        for s in self.sessions.values_mut() {
            s.working_directory = None;
        }
    }

    pub fn ingest(
        &mut self,
        agent: Agent,
        input: &Value,
        at: u64,
        allow_directory: bool,
    ) -> Outcome {
        use Outcome::*;
        use State::*;
        let field = |key: &str| {
            input
                .get(key)
                .and_then(Value::as_str)
                .filter(|v| !v.is_empty())
        };
        let (Some(root), Some(name)) = (field("session_id"), field("hook_event_name")) else {
            return Invalid;
        };
        let child = field("agent_id");
        if matches!(name, "SubagentStart" | "SubagentStop") && child.is_none() {
            return Invalid;
        }
        let state = match (agent, name) {
            (_, "SessionStart" | "SubagentStart") => Starting,
            (_, "UserPromptSubmit" | "PreToolUse" | "PostToolUse")
            | (Agent::Codex, "PostModelRequest") => Working,
            (_, "PermissionRequest") => WaitingForApproval,
            (_, "SubagentStop" | "Stop") => Completed,
            (_, "SessionEnd") => Disconnected,
            (Agent::ClaudeCode, "StopFailure") => Failed,
            (Agent::ClaudeCode, "Interrupt") => Idle,
            (Agent::ClaudeCode, "Notification") => match field("notification_type") {
                Some("permission_prompt") => WaitingForApproval,
                Some("idle_prompt" | "elicitation_dialog") => WaitingForInput,
                _ => return Unsupported,
            },
            _ => return Unsupported,
        };
        let key = (agent, root.to_owned(), child.map(str::to_owned));
        if let Some(old) = self.sessions.get(&key) {
            if at < old.last_activity_ms {
                return Older;
            }
            if at == old.last_activity_ms {
                if old.state == state {
                    return Duplicate;
                }
                if old.state > state {
                    return LowerPriority;
                }
            }
        }
        let s = self.sessions.entry(key).or_insert_with(|| Session {
            agent,
            session_id: child.unwrap_or(root).into(),
            parent_session_id: child.map(|_| root.into()),
            project: None,
            working_directory: None,
            model: None,
            last_attempt: None,
            started_at_ms: None,
            last_activity_ms: at,
            completed_at_ms: None,
            state: Unknown,
        });
        s.last_activity_ms = at;
        s.state = state;
        if state == Starting {
            s.started_at_ms.get_or_insert(at);
        }
        if state != Disconnected {
            s.completed_at_ms = matches!(state, Completed | Failed).then_some(at);
        }
        if let Some(model) = field("model") {
            s.model = Some(model.into());
        }
        if !allow_directory {
            s.working_directory = None;
        }
        if let Some(dir) = field("cwd") {
            s.project = dir
                .rsplit(['/', '\\'])
                .find(|p| !p.is_empty() && !p.ends_with(':'))
                .map(str::to_owned);
            if allow_directory {
                s.working_directory = Some(dir.into());
            }
        }
        if name == "PostModelRequest" {
            let usage = &input["token_usage"];
            s.last_attempt = usage.as_object().map(|_| Tokens {
                input_tokens: usage["input_tokens"].as_u64(),
                output_tokens: usage["output_tokens"].as_u64(),
                total_tokens: usage["total_tokens"].as_u64(),
            });
        }
        Applied
    }
}
