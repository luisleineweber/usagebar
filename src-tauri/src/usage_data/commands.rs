//! Tauri commands of docs/roadmap/integration-contract.md. All I/O runs on worker threads.

use super::sources::Provider;
use super::{UsageData, analytics, instant_ms, recommendation, recording, subscriptions};
use crate::plugin_engine::runtime::PluginOutput;
use crate::recommendation::Horizon;
use crate::usage_storage::analytics::subscriptions::SaveRequest;
use serde::Serialize;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

#[derive(Clone, Serialize)]
struct StorageError {
    message: String,
}

async fn on_worker<T: Send + 'static>(
    app: AppHandle,
    run: impl FnOnce(&UsageData, &[Provider], i64) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let providers: Vec<_> = app
            .state::<Mutex<crate::AppState>>()
            .lock()
            .map_err(|e| e.to_string())?
            .plugins
            .iter()
            .map(|plugin| Provider {
                id: plugin.manifest.id.clone(),
                name: plugin.manifest.name.clone(),
            })
            .collect();
        let now_ms = jiff::Timestamp::now().as_millisecond();
        run(&app.state::<UsageData>(), &providers, now_ms)
    })
    .await
    .map_err(|error| format!("The usage worker stopped: {error}"))?
}

#[tauri::command]
pub(crate) async fn get_usage_analytics(
    app_handle: AppHandle,
    query: analytics::Query,
    time_zone: String,
) -> Result<analytics::Data, String> {
    on_worker(app_handle, move |data, providers, now_ms| {
        analytics::analytics(data, providers, &query, &time_zone, now_ms)
    })
    .await
}

#[tauri::command]
pub(crate) async fn get_subscriptions(
    app_handle: AppHandle,
    time_zone: String,
) -> Result<subscriptions::Data, String> {
    on_worker(app_handle, move |data, providers, now_ms| {
        subscriptions::subscriptions(data, providers, &time_zone, now_ms)
    })
    .await
}

#[tauri::command]
pub(crate) async fn save_subscription(
    app_handle: AppHandle,
    request: SaveRequest,
) -> Result<(), String> {
    on_worker(app_handle, move |data, _, _| {
        data.with_store(|store| store.save(&request).map_err(|e| e.to_string()))
    })
    .await
}

#[tauri::command]
pub(crate) async fn compare_subscription_plan(
    app_handle: AppHandle,
    subscription_id: String,
    alternative_plan_id: String,
    time_zone: String,
) -> Result<subscriptions::SimulationResult, String> {
    on_worker(app_handle, move |data, _, now_ms| {
        subscriptions::compare_plan(
            data,
            &subscription_id,
            &alternative_plan_id,
            &time_zone,
            now_ms,
        )
    })
    .await
}

#[tauri::command]
pub(crate) async fn get_recommendation(
    app_handle: AppHandle,
    horizon: Horizon,
    time_zone: String,
) -> Result<serde_json::Value, String> {
    on_worker(app_handle, move |data, providers, now_ms| {
        recommendation::recommendation(data, providers, horizon, &time_zone, now_ms)
    })
    .await
}

/// Stores a successful probe that is already in the snapshot cache, then tells the windows.
pub(crate) async fn store_probe(app: AppHandle, output: PluginOutput) {
    let Some(instance) = output.instance_ref.clone() else {
        return;
    };
    // Without a quota line there is no observation time and nothing to store.
    let observed_at_ms = output
        .freshness
        .as_ref()
        .and_then(|freshness| freshness.quota.as_ref())
        .and_then(|quota| instant_ms(&quota.observed_at));
    let stored = match observed_at_ms {
        Some(at) => {
            on_worker(app.clone(), move |data, _, _| {
                recording::record(data, &instance, &output, at)
            })
            .await
        }
        None => Ok(0),
    };
    if let Err(message) = stored {
        log::error!("quota history could not be stored: {message}");
        if let Err(error) = app.emit("usage-storage:error", StorageError { message }) {
            log::error!("failed to report the storage error: {error}");
        }
    }
    // The snapshot changed even when the quota history could not be stored.
    if let Err(error) = app.emit("usage-data:changed", ()) {
        log::error!("failed to announce new usage data: {error}");
    }
}
