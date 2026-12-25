//! Tauri side of the agent monitor. All I/O runs on worker threads.

use crate::agent_monitor::Agent;
use crate::agent_monitor::setup::{self, AGENTS, Consent, HookStatus};
use crate::agent_monitor::watch::{INTERVAL, Watcher};
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_store::StoreExt;

const SESSIONS_FILE: &str = "agent-sessions.json";
const SETTINGS_KEY: &str = "agentMonitor";
const CHANGED_EVENT: &str = "agent-sessions:changed";

/// One change at a time. Two would overwrite each other in the configuration file.
#[derive(Default)]
pub(crate) struct HookChange(Mutex<()>);

fn field(agent: Agent) -> &'static str {
    match agent {
        Agent::ClaudeCode => "claude",
        Agent::Codex => "codex",
    }
}

/// The hook process reads the same `agentMonitor` object from settings.json.
struct StoredConsent<'a>(&'a AppHandle);

impl Consent for StoredConsent<'_> {
    fn get(&self, agent: Agent) -> Result<bool, String> {
        let store = self.0.store("settings.json").map_err(|e| e.to_string())?;
        Ok(store
            .get(SETTINGS_KEY)
            .is_some_and(|value| value[field(agent)] == true))
    }

    fn set(&self, agent: Agent, enabled: bool) -> Result<(), String> {
        let store = self.0.store("settings.json").map_err(|e| e.to_string())?;
        let previous = store.get(SETTINGS_KEY);
        let mut next = previous.clone().unwrap_or_else(|| json!({}));
        next.as_object_mut()
            .ok_or("The stored agent monitor settings are not valid")?
            .insert(field(agent).into(), Value::Bool(enabled));
        store.set(SETTINGS_KEY, next);
        store.save().map_err(|error| {
            match previous {
                Some(value) => store.set(SETTINGS_KEY, value),
                None => {
                    store.delete(SETTINGS_KEY);
                }
            }
            format!("The consent could not be saved: {error}")
        })
    }
}

fn sessions_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join(SESSIONS_FILE))
        .map_err(|e| e.to_string())
}

fn hook_target(agent: Agent) -> Result<(PathBuf, PathBuf), String> {
    let path = setup::config_path(agent, |name| std::env::var_os(name), dirs::home_dir())?;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    Ok((path, exe))
}

fn update_watcher(app: &AppHandle) -> Result<(), String> {
    let consent = StoredConsent(app);
    let mut on = false;
    for agent in AGENTS {
        on |= consent.get(agent)?;
    }
    app.state::<Watcher>().set(on);
    Ok(())
}

pub(crate) fn start(app: &AppHandle) -> Result<(), String> {
    let handle = app.clone();
    let watcher = Watcher::start(sessions_path(app)?, INTERVAL, move || {
        if let Err(error) = handle.emit(CHANGED_EVENT, ()) {
            log::error!("failed to announce agent sessions: {error}");
        }
    })
    .map_err(|e| e.to_string())?;
    app.manage(watcher);
    app.manage(HookChange::default());
    update_watcher(app)
}

async fn on_worker<T: Send + 'static>(
    run: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(run)
        .await
        .map_err(|error| format!("The agent monitor worker stopped: {error}"))?
}

#[tauri::command]
pub(crate) async fn get_agent_sessions(app_handle: AppHandle) -> Result<Value, String> {
    on_worker(move || {
        let now = jiff::Timestamp::now().as_millisecond();
        setup::sessions(
            &sessions_path(&app_handle)?,
            &StoredConsent(&app_handle),
            u64::try_from(now).map_err(|e| e.to_string())?,
        )
    })
    .await
}

#[tauri::command]
pub(crate) async fn get_agent_hooks(
    app_handle: AppHandle,
    agent: Agent,
) -> Result<HookStatus, String> {
    on_worker(move || {
        let (path, exe) = hook_target(agent)?;
        Ok(setup::status(
            &path,
            &exe,
            agent,
            &StoredConsent(&app_handle),
        ))
    })
    .await
}

#[tauri::command]
pub(crate) async fn set_agent_hooks(
    app_handle: AppHandle,
    agent: Agent,
    enabled: bool,
) -> Result<HookStatus, String> {
    on_worker(move || {
        let (path, exe) = hook_target(agent)?;
        let change = app_handle.state::<HookChange>();
        let _guard = change.0.lock().unwrap_or_else(|e| e.into_inner());
        let status = setup::set(&path, &exe, agent, enabled, &StoredConsent(&app_handle));
        update_watcher(&app_handle)?;
        app_handle
            .emit(CHANGED_EVENT, ())
            .map_err(|e| e.to_string())?;
        Ok(status)
    })
    .await
}
