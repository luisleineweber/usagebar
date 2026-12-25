use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

const WORKSPACE_WINDOW_LABEL: &str = "workspace";
const WORKSPACE_OPEN_EVENT: &str = "workspace:open";

#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum View {
    Analytics,
    Subscriptions,
    Agents,
}

impl View {
    fn as_str(self) -> &'static str {
        match self {
            Self::Analytics => "analytics",
            Self::Subscriptions => "subscriptions",
            Self::Agents => "agents",
        }
    }
}

#[derive(Clone, Serialize)]
struct Payload {
    view: View,
}

// Async, because creating a window in a synchronous command deadlocks on Windows.
#[tauri::command]
pub(crate) async fn open_workspace_window(app_handle: AppHandle, view: View) -> Result<(), String> {
    let failed = |action: &str, error: tauri::Error| {
        format!("failed to {action} the workspace window: {error}")
    };
    if let Some(window) = app_handle.get_webview_window(WORKSPACE_WINDOW_LABEL) {
        app_handle
            .emit_to(
                WORKSPACE_WINDOW_LABEL,
                WORKSPACE_OPEN_EVENT,
                Payload { view },
            )
            .map_err(|e| failed("retarget", e))?;
        window.unminimize().map_err(|e| failed("restore", e))?;
        window.show().map_err(|e| failed("show", e))?;
        return window.set_focus().map_err(|e| failed("focus", e));
    }
    let path = format!("index.html?window=workspace&view={}", view.as_str());
    let window = WebviewWindowBuilder::new(
        &app_handle,
        WORKSPACE_WINDOW_LABEL,
        WebviewUrl::App(path.into()),
    )
    .title("UsageBar Workspace")
    .inner_size(1100.0, 760.0)
    .min_inner_size(480.0, 480.0)
    .resizable(true)
    .center()
    .icon(crate::settings_window::app_icon(&app_handle)?)
    .map_err(|e| failed("set the icon of", e))?
    .build()
    .map_err(|e| failed("build", e))?;
    window.set_focus().map_err(|e| failed("focus", e))
}
