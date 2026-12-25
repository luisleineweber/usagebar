use super::UsageData;
use crate::plugin_engine::runtime::{PluginOutput, ProviderInstanceRef};
use serde_json::{Value, json};
use std::ops::Deref;
use std::path::PathBuf;

/// An own app data directory for one test. Removed at the end.
pub(super) struct TempDir(PathBuf);

impl Deref for TempDir {
    type Target = PathBuf;
    fn deref(&self) -> &PathBuf {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

pub(super) fn directory() -> TempDir {
    let path = std::env::temp_dir().join(format!("usagebar-usage-data-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&path).unwrap();
    TempDir(path)
}

pub(super) fn ms(text: &str) -> i64 {
    super::instant_ms(text).unwrap()
}

pub(super) fn instance(provider: &str, account: Option<&str>) -> ProviderInstanceRef {
    ProviderInstanceRef {
        provider_id: provider.into(),
        instance_id: account.map(Into::into),
    }
}

pub(super) fn output(provider: &str, lines: Value) -> PluginOutput {
    PluginOutput {
        provider_id: provider.into(),
        instance_ref: Some(instance(provider, None)),
        display_name: provider.into(),
        plan: None,
        lines: serde_json::from_value(lines).unwrap(),
        details: None,
        icon_url: String::new(),
        error: None,
        history: None,
        freshness: None,
        setup_detection: None,
        account_key: None,
        account_scoped: false,
    }
}

/// A cached snapshot as `usage-api-cache.json` stores it.
pub(super) fn snapshot(id: &ProviderInstanceRef, at: &str, lines: Value, history: Value) -> Value {
    json!({
        "providerId": id.provider_id, "instanceRef": id, "displayName": id.provider_id,
        "plan": null, "lines": lines, "fetchedAt": at,
        "history": history,
        "freshness": {"quota": {"state": "fresh", "observedAt": at}},
    })
}

pub(super) fn write_snapshots(data: &UsageData, snapshots: &[Value]) {
    let by_key: serde_json::Map<_, _> = snapshots
        .iter()
        .enumerate()
        .map(|(index, value)| (index.to_string(), value.clone()))
        .collect();
    std::fs::write(
        data.directory().join("usage-api-cache.json"),
        json!({"version": 2, "snapshots": by_key}).to_string(),
    )
    .unwrap();
}

/// The top-level fields of a serialized payload, sorted.
pub(super) fn fields(value: &Value) -> Vec<&str> {
    let mut names: Vec<_> = value
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    names.sort_unstable();
    names
}
