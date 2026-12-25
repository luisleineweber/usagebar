use crate::plugin_engine::freshness::DataFreshnessGroups;
use crate::plugin_engine::host_api;
use crate::plugin_engine::manifest::{DetailChartKind, DetailFieldType, LoadedPlugin};
use crate::plugin_engine::probe_error::{
    ProbeError, ProbeErrorCategory, classify_legacy_probe_error,
};
use crate::plugin_engine::setup_detection::{self, SetupDetection};
use rquickjs::{Array, Context, Ctx, Error, Object, Promise, Runtime, Value};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

const PROBE_MEMORY_LIMIT_BYTES: usize = 64 * 1024 * 1024;
const PROBE_STACK_LIMIT_BYTES: usize = 1024 * 1024;
const PROBE_EXECUTION_LIMIT: Duration = Duration::from_secs(30);

#[cfg(not(test))]
type RuntimeAppHandle = tauri::AppHandle;
#[cfg(test)]
type RuntimeAppHandle = ();

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ProgressFormat {
    Percent,
    Dollars,
    Count { suffix: String },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MetricAvailability {
    Unknown,
    Unsupported,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum MetricLine {
    Text {
        label: String,
        value: String,
        color: Option<String>,
        subtitle: Option<String>,
    },
    Progress {
        label: String,
        used: Option<f64>,
        limit: Option<f64>,
        format: ProgressFormat,
        #[serde(skip_serializing_if = "Option::is_none")]
        availability: Option<MetricAvailability>,
        #[serde(rename = "resetsAt")]
        resets_at: Option<String>,
        #[serde(rename = "periodDurationMs")]
        period_duration_ms: Option<u64>,
        color: Option<String>,
    },
    Badge {
        label: String,
        text: String,
        color: Option<String>,
        subtitle: Option<String>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DetailChartPoint {
    pub label: String,
    pub value: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DetailNoticeTone {
    Info,
    Warning,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum PluginDetailValue {
    Text {
        id: String,
        value: String,
        color: Option<String>,
    },
    Badge {
        id: String,
        text: String,
        color: Option<String>,
        subtitle: Option<String>,
    },
    Window {
        id: String,
        used: Option<f64>,
        limit: Option<f64>,
        format: ProgressFormat,
        #[serde(skip_serializing_if = "Option::is_none")]
        availability: Option<MetricAvailability>,
        #[serde(rename = "resetsAt")]
        resets_at: Option<String>,
        #[serde(rename = "periodDurationMs")]
        period_duration_ms: Option<u64>,
        color: Option<String>,
    },
    Chart {
        id: String,
        kind: DetailChartKind,
        points: Vec<DetailChartPoint>,
        format: Option<ProgressFormat>,
        color: Option<String>,
    },
    Notice {
        id: String,
        text: String,
        tone: DetailNoticeTone,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderInstanceRef {
    pub provider_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub instance_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginOutput {
    pub provider_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub instance_ref: Option<ProviderInstanceRef>,
    pub display_name: String,
    pub plan: Option<String>,
    pub lines: Vec<MetricLine>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<Vec<PluginDetailValue>>,
    pub icon_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<ProbeError>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub history: Option<UsageHistory>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub freshness: Option<DataFreshnessGroups>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub setup_detection: Option<Vec<SetupDetection>>,
    /// SHA-256 digest of the account identifier that the plugin reported.
    /// Cached data is reused only for the same account key.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account_key: Option<String>,
    /// Copied from the manifest. When true, retained data needs a present, matching account key.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub account_scoped: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageHistory {
    pub version: u32,
    pub source: String,
    pub time_zone: String,
    pub entries: Vec<UsageHistoryEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageHistoryEntry {
    pub period_start: String,
    pub period_end: String,
    /// Metrics this row reports. Absent means every metric; a missing value is unknown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scope: Option<UsageHistoryEntryScope>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
    /// Token cost at the model vendor's list price (API rate).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cost_usd: Option<f64>,
    /// Amount the provider charged or deducted from the plan. Never derived from `cost_usd`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub charged_cost_usd: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub requests: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub input_tokens: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output_tokens: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_read_tokens: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_creation_tokens: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning_tokens: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_tokens: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub period_total_tokens: Option<f64>,
}

/// A provider that reports cost and usage in separate rows marks each row. A `Cost` row
/// carries only cost metrics (`costUsd`, optionally `chargedCostUsd`); a `Usage` row carries
/// only token and request metrics.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum UsageHistoryEntryScope {
    Cost,
    Usage,
}

impl UsageHistoryEntry {
    pub(crate) fn reports_cost(&self) -> bool {
        self.scope != Some(UsageHistoryEntryScope::Usage)
    }

    pub(crate) fn reports_usage(&self) -> bool {
        self.scope != Some(UsageHistoryEntryScope::Cost)
    }
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UsageHistoryTotals {
    pub(crate) cost_usd: Option<f64>,
    pub(crate) charged_cost_usd: Option<f64>,
    pub(crate) requests: Option<f64>,
    pub(crate) input_tokens: Option<f64>,
    pub(crate) output_tokens: Option<f64>,
    pub(crate) cache_read_tokens: Option<f64>,
    pub(crate) cache_creation_tokens: Option<f64>,
    pub(crate) reasoning_tokens: Option<f64>,
    pub(crate) total_tokens: Option<f64>,
    #[serde(skip)]
    initialized: bool,
    #[serde(skip)]
    cost_complete: bool,
    #[serde(skip)]
    charged_cost_complete: bool,
    #[serde(skip)]
    requests_complete: bool,
    #[serde(skip)]
    input_complete: bool,
    #[serde(skip)]
    output_complete: bool,
    #[serde(skip)]
    cache_read_complete: bool,
    #[serde(skip)]
    cache_creation_complete: bool,
    #[serde(skip)]
    reasoning_complete: bool,
    #[serde(skip)]
    total_complete: bool,
}

impl UsageHistoryTotals {
    pub(crate) fn set_total_tokens(&mut self, value: Option<f64>) {
        self.total_tokens = value;
        self.total_complete = value.is_some();
    }

    pub(crate) fn add_entry(&mut self, entry: &UsageHistoryEntry) {
        if !self.initialized {
            self.initialized = true;
            self.cost_complete = true;
            self.charged_cost_complete = true;
            self.requests_complete = true;
            self.input_complete = true;
            self.output_complete = true;
            self.cache_read_complete = true;
            self.cache_creation_complete = true;
            self.reasoning_complete = true;
            self.total_complete = true;
        }

        if entry.reports_cost() {
            add_metric(&mut self.cost_usd, &mut self.cost_complete, entry.cost_usd);
            // The charged amount is a cost: rows that report cost must report it too.
            add_metric(
                &mut self.charged_cost_usd,
                &mut self.charged_cost_complete,
                entry.charged_cost_usd,
            );
        }
        if !entry.reports_usage() {
            return;
        }
        add_metric(
            &mut self.requests,
            &mut self.requests_complete,
            entry.requests,
        );
        add_metric(
            &mut self.input_tokens,
            &mut self.input_complete,
            entry.input_tokens,
        );
        add_metric(
            &mut self.output_tokens,
            &mut self.output_complete,
            entry.output_tokens,
        );
        add_metric(
            &mut self.cache_read_tokens,
            &mut self.cache_read_complete,
            entry.cache_read_tokens,
        );
        add_metric(
            &mut self.cache_creation_tokens,
            &mut self.cache_creation_complete,
            entry.cache_creation_tokens,
        );
        add_metric(
            &mut self.reasoning_tokens,
            &mut self.reasoning_complete,
            entry.reasoning_tokens,
        );
        add_metric(
            &mut self.total_tokens,
            &mut self.total_complete,
            entry_total_tokens(entry),
        );
    }

    pub(crate) fn add(&mut self, other: &Self) {
        if !other.initialized {
            return;
        }
        if !self.initialized {
            *self = other.clone();
            return;
        }

        add_totals(
            &mut self.cost_usd,
            &mut self.cost_complete,
            other.cost_usd,
            other.cost_complete,
        );
        add_totals(
            &mut self.charged_cost_usd,
            &mut self.charged_cost_complete,
            other.charged_cost_usd,
            other.charged_cost_complete,
        );
        add_totals(
            &mut self.requests,
            &mut self.requests_complete,
            other.requests,
            other.requests_complete,
        );
        add_totals(
            &mut self.input_tokens,
            &mut self.input_complete,
            other.input_tokens,
            other.input_complete,
        );
        add_totals(
            &mut self.output_tokens,
            &mut self.output_complete,
            other.output_tokens,
            other.output_complete,
        );
        add_totals(
            &mut self.cache_read_tokens,
            &mut self.cache_read_complete,
            other.cache_read_tokens,
            other.cache_read_complete,
        );
        add_totals(
            &mut self.cache_creation_tokens,
            &mut self.cache_creation_complete,
            other.cache_creation_tokens,
            other.cache_creation_complete,
        );
        add_totals(
            &mut self.reasoning_tokens,
            &mut self.reasoning_complete,
            other.reasoning_tokens,
            other.reasoning_complete,
        );
        add_totals(
            &mut self.total_tokens,
            &mut self.total_complete,
            other.total_tokens,
            other.total_complete,
        );
    }
}

fn add_metric(target: &mut Option<f64>, complete: &mut bool, value: Option<f64>) {
    if !*complete {
        return;
    }
    let Some(value) = value else {
        *complete = false;
        *target = None;
        return;
    };
    *target = Some(target.unwrap_or_default() + value);
}

fn add_totals(
    target: &mut Option<f64>,
    complete: &mut bool,
    other: Option<f64>,
    other_complete: bool,
) {
    if !*complete || !other_complete {
        *complete = false;
        *target = None;
        return;
    }
    // A complete `None` means no row reported this metric, so it adds nothing.
    *target = match (*target, other) {
        (Some(left), Some(right)) => Some(left + right),
        (left, right) => left.or(right),
    };
}

pub(crate) fn history_total_tokens<'a>(
    entries: impl IntoIterator<Item = (&'a str, &'a UsageHistoryEntry)>,
    use_period_totals: bool,
) -> Option<f64> {
    let mut groups = std::collections::HashMap::new();
    let mut sum = 0.0;
    let mut found = false;
    for (scope, entry) in entries {
        if matches!(entry.scope, Some(UsageHistoryEntryScope::Cost)) {
            continue;
        }
        found = true;
        if let Some(value) = entry.period_total_tokens.filter(|_| use_period_totals) {
            let key = (
                scope,
                &entry.period_start,
                &entry.period_end,
                &entry.project,
                &entry.account,
            );
            if let Some(previous) = groups.insert(key, value) {
                if previous != value {
                    return None;
                }
            }
        } else {
            sum += entry_total_tokens(entry)?;
        }
    }
    if !found {
        return None;
    }
    Some(sum + groups.values().sum::<f64>())
}

/// Many sources, ccusage among them, do not report reasoning tokens separately. The other four
/// counts stay required. `entryTotalTokens` in src/lib/usage-history.ts follows the same rule.
fn entry_total_tokens(entry: &UsageHistoryEntry) -> Option<f64> {
    entry.total_tokens.or_else(|| {
        Some(
            entry.input_tokens?
                + entry.output_tokens?
                + entry.cache_read_tokens?
                + entry.cache_creation_tokens?
                + entry.reasoning_tokens.unwrap_or_default(),
        )
    })
}

#[cfg(test)]
pub fn run_probe(
    plugin: &LoadedPlugin,
    app_data_dir: &Path,
    app_version: &str,
    app_handle: Option<&RuntimeAppHandle>,
) -> PluginOutput {
    run_probe_unstamped(
        plugin,
        app_data_dir,
        app_version,
        app_handle,
        None,
        PROBE_EXECUTION_LIMIT,
        None,
    )
}

#[cfg(test)]
fn run_probe_with_timeout(
    plugin: &LoadedPlugin,
    app_data_dir: &Path,
    app_version: &str,
    timeout: Duration,
) -> PluginOutput {
    run_probe_unstamped(plugin, app_data_dir, app_version, None, None, timeout, None)
}

pub fn run_probe_for_instance_with_cache(
    plugin: &LoadedPlugin,
    app_data_dir: &Path,
    app_version: &str,
    app_handle: Option<&RuntimeAppHandle>,
    instance_ref: &ProviderInstanceRef,
    ccusage_cache: Option<Arc<host_api::CcusageQueryCache>>,
) -> PluginOutput {
    let mut output = run_probe_unstamped(
        plugin,
        app_data_dir,
        app_version,
        app_handle,
        Some(instance_ref),
        PROBE_EXECUTION_LIMIT,
        ccusage_cache,
    );
    output.instance_ref = Some(instance_ref.clone());
    output
}

fn run_probe_unstamped(
    plugin: &LoadedPlugin,
    app_data_dir: &Path,
    app_version: &str,
    app_handle: Option<&RuntimeAppHandle>,
    instance_ref: Option<&ProviderInstanceRef>,
    execution_limit: Duration,
    ccusage_cache: Option<Arc<host_api::CcusageQueryCache>>,
) -> PluginOutput {
    let fallback = error_output(plugin, "runtime error".to_string());
    let timeout_message = probe_timeout_message(execution_limit);
    let deadline_at = Instant::now()
        .checked_add(execution_limit)
        .unwrap_or_else(Instant::now);

    let rt = match Runtime::new() {
        Ok(rt) => rt,
        Err(_) => return fallback,
    };
    rt.set_memory_limit(PROBE_MEMORY_LIMIT_BYTES);
    rt.set_max_stack_size(PROBE_STACK_LIMIT_BYTES);
    rt.set_interrupt_handler(Some(Box::new(move || Instant::now() >= deadline_at)));

    let ctx = match Context::full(&rt) {
        Ok(ctx) => ctx,
        Err(_) => return execution_error_output(plugin, deadline_at, &timeout_message, fallback),
    };

    let plugin_id = plugin.manifest.id.clone();
    let display_name = plugin.manifest.name.clone();
    let entry_script = plugin.entry_script.clone();
    let icon_url = plugin.icon_data_url.clone();
    let app_data = app_data_dir.to_path_buf();

    ctx.with(|ctx| {
        if host_api::inject_host_api_with_instance_and_cache(
            &ctx,
            &plugin_id,
            &app_data,
            app_version,
            app_handle.cloned(),
            &plugin.manifest.capabilities,
            instance_ref.cloned(),
            ccusage_cache,
        )
        .is_err()
        {
            return execution_error_output(
                plugin,
                deadline_at,
                &timeout_message,
                error_output(plugin, "host api injection failed".to_string()),
            );
        }
        if host_api::patch_http_wrapper(&ctx).is_err() {
            return execution_error_output(
                plugin,
                deadline_at,
                &timeout_message,
                error_output(plugin, "http wrapper patch failed".to_string()),
            );
        }
        if host_api::patch_browser_wrapper(&ctx).is_err() {
            return execution_error_output(
                plugin,
                deadline_at,
                &timeout_message,
                error_output(plugin, "browser wrapper patch failed".to_string()),
            );
        }
        if host_api::patch_ls_wrapper(&ctx).is_err() {
            return execution_error_output(
                plugin,
                deadline_at,
                &timeout_message,
                error_output(plugin, "ls wrapper patch failed".to_string()),
            );
        }
        if host_api::patch_ccusage_wrapper(&ctx).is_err() {
            return execution_error_output(
                plugin,
                deadline_at,
                &timeout_message,
                error_output(plugin, "ccusage wrapper patch failed".to_string()),
            );
        }
        if host_api::inject_utils(&ctx).is_err() {
            return execution_error_output(
                plugin,
                deadline_at,
                &timeout_message,
                error_output(plugin, "utils injection failed".to_string()),
            );
        }

        if ctx.eval::<(), _>(entry_script.as_bytes()).is_err() {
            return execution_error_output(
                plugin,
                deadline_at,
                &timeout_message,
                error_output(plugin, "script eval failed".to_string()),
            );
        }
        if Instant::now() >= deadline_at {
            return error_output(plugin, timeout_message.clone());
        }

        let globals = ctx.globals();
        let plugin_obj: Object = match globals.get("__openusage_plugin") {
            Ok(obj) => obj,
            Err(_) => {
                return execution_error_output(
                    plugin,
                    deadline_at,
                    &timeout_message,
                    error_output(plugin, "missing __openusage_plugin".to_string()),
                );
            }
        };

        let probe_fn: rquickjs::Function = match plugin_obj.get("probe") {
            Ok(f) => f,
            Err(_) => {
                return execution_error_output(
                    plugin,
                    deadline_at,
                    &timeout_message,
                    error_output(plugin, "missing probe()".to_string()),
                );
            }
        };

        let setup_probe_ctx: Value = globals
            .get("__openusage_ctx")
            .unwrap_or_else(|_| Value::new_undefined(ctx.clone()));

        let setup_detection = match setup_detection::run(&plugin_obj, setup_probe_ctx) {
            Ok(detection) => detection,
            Err(error) => {
                log::warn!("setup detector failed for {}: {}", plugin_id, error);
                Some(Vec::new())
            }
        };

        let probe_ctx: Value = globals
            .get("__openusage_ctx")
            .unwrap_or_else(|_| Value::new_undefined(ctx.clone()));
        let result_value: Value = match probe_fn.call((probe_ctx,)) {
            Ok(r) => r,
            Err(_) => {
                if Instant::now() >= deadline_at {
                    return with_setup_detection(
                        error_output(plugin, timeout_message.clone()),
                        &setup_detection,
                    );
                }
                return with_setup_detection(
                    probe_error_output(plugin, extract_probe_error(&ctx)),
                    &setup_detection,
                );
            }
        };
        if Instant::now() >= deadline_at {
            return with_setup_detection(
                error_output(plugin, timeout_message.clone()),
                &setup_detection,
            );
        }
        let result: Object = if result_value.is_promise() {
            let promise: Promise = match result_value.into_promise() {
                Some(promise) => promise,
                None => {
                    return with_setup_detection(
                        error_output(plugin, "probe() returned invalid promise".to_string()),
                        &setup_detection,
                    );
                }
            };
            match promise.finish::<Object>() {
                Ok(obj) => obj,
                Err(Error::WouldBlock) => {
                    if Instant::now() >= deadline_at {
                        return with_setup_detection(
                            error_output(plugin, timeout_message.clone()),
                            &setup_detection,
                        );
                    }
                    return with_setup_detection(
                        error_output(plugin, "probe() returned unresolved promise".to_string()),
                        &setup_detection,
                    );
                }
                Err(_) => {
                    if Instant::now() >= deadline_at {
                        return with_setup_detection(
                            error_output(plugin, timeout_message.clone()),
                            &setup_detection,
                        );
                    }
                    return with_setup_detection(
                        probe_error_output(plugin, extract_probe_error(&ctx)),
                        &setup_detection,
                    );
                }
            }
        } else {
            match result_value.into_object() {
                Some(obj) => obj,
                None => {
                    return with_setup_detection(
                        error_output(plugin, "probe() returned non-object".to_string()),
                        &setup_detection,
                    );
                }
            }
        };
        if Instant::now() >= deadline_at {
            return with_setup_detection(
                error_output(plugin, timeout_message.clone()),
                &setup_detection,
            );
        }

        let plan: Option<String> = result
            .get::<_, String>("plan")
            .ok()
            .filter(|s| !s.trim().is_empty());

        let lines = match parse_lines(&result) {
            Ok(lines) if !lines.is_empty() => lines,
            Ok(_) => vec![error_line("no lines returned".to_string())],
            Err(msg) => vec![error_line(msg)],
        };
        let history = parse_history(&result);
        let details = parse_details(&result, &plugin.manifest.detail);
        let account_key = parse_account_key(&result, &plugin_id);
        if plugin.manifest.account_scoped && account_key.is_none() {
            log::warn!(
                "account-scoped plugin {} returned no accountKey; retained history is not reused",
                plugin_id
            );
        }

        let error = lines.iter().find_map(|line| match line {
            MetricLine::Badge { label, text, .. } if label == "Error" => Some(ProbeError {
                category: classify_legacy_probe_error(text),
                message: text.clone(),
            }),
            _ => None,
        });

        PluginOutput {
            provider_id: plugin_id,
            instance_ref: None,
            display_name,
            plan,
            lines,
            details,
            icon_url,
            error,
            history,
            freshness: None,
            setup_detection,
            account_key,
            account_scoped: plugin.manifest.account_scoped,
        }
    })
}

fn parse_details(
    result: &Object<'_>,
    manifest: &Option<crate::plugin_engine::manifest::ManifestDetail>,
) -> Option<Vec<PluginDetailValue>> {
    let manifest = manifest.as_ref()?;
    let details_value: Value = match result.get("details") {
        Ok(value) => value,
        Err(_) => return None,
    };
    let Some(details) = details_value.into_array() else {
        log::warn!("plugin details must be an array; omitting details");
        return None;
    };

    let mut values = Vec::new();
    let mut seen = HashSet::new();
    for index in 0..details.len() {
        let value: Object = match details.get(index) {
            Ok(value) => value,
            Err(_) => {
                log::warn!("invalid detail at index {}; omitting detail", index);
                continue;
            }
        };
        let id = match value.get::<_, String>("id") {
            Ok(id) if !id.trim().is_empty() => id.trim().to_string(),
            _ => {
                log::warn!("detail at index {} has no valid id; omitting detail", index);
                continue;
            }
        };
        if !seen.insert(id.clone()) {
            log::warn!("duplicate detail id '{}'; omitting duplicate", id);
            continue;
        }

        let Some(field) = manifest
            .sections
            .iter()
            .flat_map(|section| section.fields.iter())
            .find(|field| field.id == id)
        else {
            log::warn!(
                "detail '{}' is not declared in the manifest; omitting detail",
                id
            );
            continue;
        };
        let detail_type = value.get::<_, String>("type").unwrap_or_default();
        let expected_type = match field.field_type {
            DetailFieldType::Text => "text",
            DetailFieldType::Badge => "badge",
            DetailFieldType::Window => "window",
            DetailFieldType::Chart => "chart",
            DetailFieldType::Notice => "notice",
        };
        if detail_type != expected_type {
            log::warn!(
                "detail '{}' has type '{}', expected '{}'; omitting detail",
                id,
                detail_type,
                expected_type
            );
            continue;
        }

        let parsed = match field.field_type {
            DetailFieldType::Text => parse_detail_text(&value, id.clone()),
            DetailFieldType::Badge => parse_detail_badge(&value, id.clone()),
            DetailFieldType::Window => parse_detail_window(&value, id.clone()),
            DetailFieldType::Chart => parse_detail_chart(&value, id.clone(), field),
            DetailFieldType::Notice => parse_detail_notice(&value, id.clone()),
        };
        match parsed {
            Ok(value) => values.push(value),
            Err(message) => log::warn!("invalid detail '{}': {}; omitting detail", id, message),
        }
    }

    Some(values)
}

fn parse_detail_text(object: &Object<'_>, id: String) -> Result<PluginDetailValue, String> {
    let value = required_detail_string(object, "value")?;
    Ok(PluginDetailValue::Text {
        id,
        value,
        color: object.get::<_, String>("color").ok(),
    })
}

fn parse_detail_badge(object: &Object<'_>, id: String) -> Result<PluginDetailValue, String> {
    let text = required_detail_string(object, "text")?;
    Ok(PluginDetailValue::Badge {
        id,
        text,
        color: object.get::<_, String>("color").ok(),
        subtitle: object.get::<_, String>("subtitle").ok(),
    })
}

fn parse_detail_window(object: &Object<'_>, id: String) -> Result<PluginDetailValue, String> {
    let used = optional_detail_number(object, "used")?;
    let limit = optional_detail_number(object, "limit")?;
    if used.is_some_and(|value| value < 0.0) || limit.is_some_and(|value| value <= 0.0) {
        return Err(
            "used must be non-negative and limit must be positive when present".to_string(),
        );
    }
    let availability = match object.get::<_, Value>("availability") {
        Ok(value) if !value.is_null() && !value.is_undefined() => {
            let value = value
                .as_string()
                .ok_or_else(|| "availability must be a string".to_string())?;
            match value.to_string().unwrap_or_default().as_str() {
                "unknown" => Some(MetricAvailability::Unknown),
                "unsupported" => Some(MetricAvailability::Unsupported),
                other => return Err(format!("invalid availability: {}", other)),
            }
        }
        _ => None,
    };
    let format = parse_detail_progress_format(object)?;
    let resets_at = object
        .get::<_, String>("resetsAt")
        .ok()
        .filter(|value| parse_rfc3339(value, "resetsAt").is_ok());
    let period_duration_ms = object
        .get::<_, f64>("periodDurationMs")
        .ok()
        .filter(|value| value.is_finite() && *value > 0.0)
        .map(|value| value as u64);
    Ok(PluginDetailValue::Window {
        id,
        used,
        limit,
        format,
        availability,
        resets_at,
        period_duration_ms,
        color: object.get::<_, String>("color").ok(),
    })
}

fn parse_detail_chart(
    object: &Object<'_>,
    id: String,
    field: &crate::plugin_engine::manifest::ManifestDetailField,
) -> Result<PluginDetailValue, String> {
    let kind = object
        .get::<_, String>("kind")
        .map_err(|_| "kind must be sparkline".to_string())?;
    if kind != "sparkline" {
        return Err("kind must be sparkline".to_string());
    }
    let points: rquickjs::Array = object
        .get("points")
        .map_err(|_| "points must be an array".to_string())?;
    let max_points = field
        .chart
        .as_ref()
        .map(|chart| chart.max_points)
        .unwrap_or(24);
    if max_points == 0 || max_points > 64 {
        return Err("chart maxPoints must be between 1 and 64".to_string());
    }
    let start = points.len().saturating_sub(max_points as usize);
    let mut parsed_points = Vec::new();
    for index in start..points.len() {
        let point: Object = points
            .get(index)
            .map_err(|_| format!("point {} must be an object", index))?;
        let label = required_detail_string(&point, "label")?;
        let value = required_detail_number(&point, "value")?;
        parsed_points.push(DetailChartPoint { label, value });
    }
    if parsed_points.is_empty() {
        return Err("points must not be empty".to_string());
    }
    Ok(PluginDetailValue::Chart {
        id,
        kind: DetailChartKind::Sparkline,
        points: parsed_points,
        format: parse_optional_detail_progress_format(object)?,
        color: object.get::<_, String>("color").ok(),
    })
}

fn parse_detail_notice(object: &Object<'_>, id: String) -> Result<PluginDetailValue, String> {
    let text = required_detail_string(object, "text")?;
    let tone = match object
        .get::<_, String>("tone")
        .unwrap_or_else(|_| "info".to_string())
        .as_str()
    {
        "info" => DetailNoticeTone::Info,
        "warning" => DetailNoticeTone::Warning,
        "error" => DetailNoticeTone::Error,
        _ => return Err("tone must be info, warning, or error".to_string()),
    };
    Ok(PluginDetailValue::Notice { id, text, tone })
}

fn required_detail_string(object: &Object<'_>, field: &str) -> Result<String, String> {
    let value = object
        .get::<_, String>(field)
        .map_err(|_| format!("{} must be a non-empty string", field))?;
    let value = value.trim().to_string();
    if value.is_empty() {
        return Err(format!("{} must be a non-empty string", field));
    }
    Ok(value)
}

fn required_detail_number(object: &Object<'_>, field: &str) -> Result<f64, String> {
    let value = object
        .get::<_, f64>(field)
        .map_err(|_| format!("{} must be a finite number", field))?;
    if !value.is_finite() {
        return Err(format!("{} must be a finite number", field));
    }
    Ok(value)
}

fn optional_detail_number(object: &Object<'_>, field: &str) -> Result<Option<f64>, String> {
    let value: Value = match object.get(field) {
        Ok(value) => value,
        Err(_) => return Ok(None),
    };
    if value.is_null() || value.is_undefined() {
        return Ok(None);
    }
    let Some(value) = value.as_number() else {
        return Err(format!("{} must be a finite number when present", field));
    };
    if !value.is_finite() {
        return Err(format!("{} must be a finite number when present", field));
    }
    Ok(Some(value))
}

fn parse_optional_detail_progress_format(
    object: &Object<'_>,
) -> Result<Option<ProgressFormat>, String> {
    match object.get::<_, rquickjs::Value>("format") {
        Ok(value) if value.is_null() || value.is_undefined() => Ok(None),
        Ok(_) => Ok(Some(parse_detail_progress_format(object)?)),
        Err(_) => Ok(None),
    }
}

fn parse_detail_progress_format(object: &Object<'_>) -> Result<ProgressFormat, String> {
    let format: Object = object
        .get("format")
        .map_err(|_| "format must be an object".to_string())?;
    let kind = format
        .get::<_, String>("kind")
        .map_err(|_| "format.kind must be a string".to_string())?;
    match kind.as_str() {
        "percent" => Ok(ProgressFormat::Percent),
        "dollars" => Ok(ProgressFormat::Dollars),
        "count" => {
            let suffix = required_detail_string(&format, "suffix")?;
            Ok(ProgressFormat::Count { suffix })
        }
        _ => Err("format.kind must be percent, dollars, or count".to_string()),
    }
}

/// Parses optional provider activity history without making the probe fail.
///
/// The envelope is all-or-nothing: malformed version/source/timeZone/entries
/// omits the complete history value. Entries are isolated from one another:
/// malformed entries are logged and omitted while valid siblings are retained.
fn parse_history(result: &Object<'_>) -> Option<UsageHistory> {
    let history_value: Value = match result.get("history") {
        Ok(value) => value,
        Err(_) => return None,
    };
    if history_value.is_null() || history_value.is_undefined() {
        return None;
    }

    let Some(history) = history_value.into_object() else {
        log::warn!("plugin history must be an object; omitting history");
        return None;
    };

    let version = match required_number(&history, "version") {
        Ok(1.0) => 1,
        Ok(version) => {
            log::warn!(
                "plugin history version must be 1 (got {}); omitting history",
                version
            );
            return None;
        }
        Err(message) => {
            log::warn!("{}; omitting history", message);
            return None;
        }
    };
    let source = match required_non_empty_string(&history, "source") {
        Ok(source) => source,
        Err(message) => {
            log::warn!("{}; omitting history", message);
            return None;
        }
    };
    let time_zone = match required_non_empty_string(&history, "timeZone") {
        Ok(time_zone) => time_zone,
        Err(message) => {
            log::warn!("{}; omitting history", message);
            return None;
        }
    };
    let entries: Array = match history.get("entries") {
        Ok(entries) => entries,
        Err(_) => {
            log::warn!("plugin history entries must be an array; omitting history");
            return None;
        }
    };

    let mut parsed_entries = Vec::new();
    for index in 0..entries.len() {
        let entry: Object = match entries.get(index) {
            Ok(entry) => entry,
            Err(_) => {
                log::warn!(
                    "plugin history entry {} must be an object; omitting entry",
                    index
                );
                continue;
            }
        };
        match parse_history_entry(&entry) {
            Ok(entry) => parsed_entries.push(entry),
            Err(message) => log::warn!(
                "invalid plugin history entry {}: {}; omitting entry",
                index,
                message
            ),
        }
    }

    Some(UsageHistory {
        version,
        source,
        time_zone,
        entries: parsed_entries,
    })
}

fn parse_account_key(result: &Object<'_>, provider_id: &str) -> Option<String> {
    match optional_non_empty_string(result, "accountKey") {
        Ok(Some(raw)) => {
            let key = crate::plugin_engine::account_key::hash_account_key(provider_id, &raw);
            if key.is_none() {
                log::warn!("plugin accountKey is longer than 512 bytes; omitting account key");
            }
            key
        }
        Ok(None) => None,
        Err(message) => {
            log::warn!("{}; omitting account key", message);
            None
        }
    }
}

fn parse_history_entry(entry: &Object<'_>) -> Result<UsageHistoryEntry, String> {
    let period_start = required_non_empty_string(entry, "periodStart")?;
    let period_end = required_non_empty_string(entry, "periodEnd")?;
    let parsed_start = parse_rfc3339(&period_start, "periodStart")?;
    let parsed_end = parse_rfc3339(&period_end, "periodEnd")?;
    if parsed_start >= parsed_end {
        return Err("periodStart must be before periodEnd".to_string());
    }

    let scope = match optional_non_empty_string(entry, "scope")?.as_deref() {
        None => None,
        Some("cost") => Some(UsageHistoryEntryScope::Cost),
        Some("usage") => Some(UsageHistoryEntryScope::Usage),
        Some(_) => return Err("scope must be \"cost\" or \"usage\" when present".to_string()),
    };
    let model = optional_non_empty_string(entry, "model")?;
    let project = optional_non_empty_string(entry, "project")?;
    let account = optional_non_empty_string(entry, "account")?;
    let cost_usd = optional_non_negative_number(entry, "costUsd")?;
    let charged_cost_usd = optional_non_negative_number(entry, "chargedCostUsd")?;
    let requests = optional_non_negative_number(entry, "requests")?;
    let input_tokens = optional_non_negative_number(entry, "inputTokens")?;
    let output_tokens = optional_non_negative_number(entry, "outputTokens")?;
    let cache_read_tokens = optional_non_negative_number(entry, "cacheReadTokens")?;
    let cache_creation_tokens = optional_non_negative_number(entry, "cacheCreationTokens")?;
    let reasoning_tokens = optional_non_negative_number(entry, "reasoningTokens")?;
    let total_tokens = optional_non_negative_number(entry, "totalTokens")?;
    let period_total_tokens = optional_non_negative_number(entry, "periodTotalTokens")?;

    if cost_usd.is_none()
        && charged_cost_usd.is_none()
        && requests.is_none()
        && input_tokens.is_none()
        && output_tokens.is_none()
        && cache_read_tokens.is_none()
        && cache_creation_tokens.is_none()
        && reasoning_tokens.is_none()
        && total_tokens.is_none()
        && period_total_tokens.is_none()
    {
        return Err("at least one usage metric is required".to_string());
    }
    let has_usage_metric = requests.is_some()
        || input_tokens.is_some()
        || output_tokens.is_some()
        || cache_read_tokens.is_some()
        || cache_creation_tokens.is_some()
        || reasoning_tokens.is_some()
        || total_tokens.is_some()
        || period_total_tokens.is_some();
    match scope {
        Some(UsageHistoryEntryScope::Cost) if cost_usd.is_none() || has_usage_metric => {
            return Err("cost scope requires costUsd and no usage metrics".to_string());
        }
        Some(UsageHistoryEntryScope::Usage)
            if cost_usd.is_some() || charged_cost_usd.is_some() || !has_usage_metric =>
        {
            return Err(
                "usage scope requires a usage metric and no costUsd or chargedCostUsd".to_string(),
            );
        }
        _ => {}
    }

    Ok(UsageHistoryEntry {
        period_start,
        period_end,
        scope,
        model,
        project,
        account,
        cost_usd,
        charged_cost_usd,
        requests,
        input_tokens,
        output_tokens,
        cache_read_tokens,
        cache_creation_tokens,
        reasoning_tokens,
        total_tokens,
        period_total_tokens,
    })
}

fn required_non_empty_string(object: &Object<'_>, field: &str) -> Result<String, String> {
    let value: Value = object
        .get(field)
        .map_err(|_| format!("history {} must be a non-empty string", field))?;
    let Some(value) = value.as_string() else {
        return Err(format!("history {} must be a non-empty string", field));
    };
    let value = value.to_string().unwrap_or_default().trim().to_string();
    if value.is_empty() {
        return Err(format!("history {} must be a non-empty string", field));
    }
    Ok(value)
}

fn optional_non_empty_string(object: &Object<'_>, field: &str) -> Result<Option<String>, String> {
    let value: Value = match object.get(field) {
        Ok(value) => value,
        Err(_) => return Ok(None),
    };
    if value.is_null() || value.is_undefined() {
        return Ok(None);
    }
    let Some(value) = value.as_string() else {
        return Err(format!("{} must be a non-empty string when present", field));
    };
    let value = value.to_string().unwrap_or_default().trim().to_string();
    if value.is_empty() {
        return Err(format!("{} must be a non-empty string when present", field));
    }
    Ok(Some(value))
}

fn required_number(object: &Object<'_>, field: &str) -> Result<f64, String> {
    let value: Value = object
        .get(field)
        .map_err(|_| format!("history {} must be a finite number", field))?;
    let Some(value) = value.as_number() else {
        return Err(format!("history {} must be a finite number", field));
    };
    if !value.is_finite() {
        return Err(format!("history {} must be a finite number", field));
    }
    Ok(value)
}

fn optional_non_negative_number(object: &Object<'_>, field: &str) -> Result<Option<f64>, String> {
    let value: Value = match object.get(field) {
        Ok(value) => value,
        Err(_) => return Ok(None),
    };
    if value.is_null() || value.is_undefined() {
        return Ok(None);
    }
    let Some(value) = value.as_number() else {
        return Err(format!("{} must be a finite non-negative number", field));
    };
    if !value.is_finite() || value < 0.0 {
        return Err(format!("{} must be a finite non-negative number", field));
    }
    Ok(Some(value))
}

fn optional_progress_number(object: &Object<'_>, field: &str) -> Result<Option<f64>, String> {
    let value: Value = match object.get(field) {
        Ok(value) => value,
        Err(_) => return Ok(None),
    };
    if value.is_null() || value.is_undefined() {
        return Ok(None);
    }
    let Some(value) = value.as_number() else {
        return Err(format!("invalid {} (expected number)", field));
    };
    if !value.is_finite() {
        return Err(format!("invalid {} (expected finite number)", field));
    }
    Ok(Some(value))
}

fn parse_rfc3339(value: &str, field: &str) -> Result<time::OffsetDateTime, String> {
    time::OffsetDateTime::parse(value, &time::format_description::well_known::Rfc3339)
        .map_err(|_| format!("{} must be an RFC3339 timestamp", field))
}

fn parse_lines(result: &Object) -> Result<Vec<MetricLine>, String> {
    let lines: Array = result
        .get("lines")
        .map_err(|_| "missing lines".to_string())?;

    let mut out = Vec::new();
    let len = lines.len();
    for idx in 0..len {
        let line: Object = lines
            .get(idx)
            .map_err(|_| format!("invalid line at index {}", idx))?;

        let line_type: String = line.get("type").unwrap_or_default();
        let label = line.get::<_, String>("label").unwrap_or_default();
        let color = line.get::<_, String>("color").ok();
        let subtitle = line.get::<_, String>("subtitle").ok();

        match line_type.as_str() {
            "text" => {
                let value = line.get::<_, String>("value").unwrap_or_default();
                out.push(MetricLine::Text {
                    label,
                    value,
                    color,
                    subtitle,
                });
            }
            "progress" => {
                let availability = match line.get::<_, Value>("availability") {
                    Ok(value) if !value.is_null() && !value.is_undefined() => {
                        let value = value.as_string().ok_or_else(|| {
                            format!(
                                "progress line at index {} invalid availability (expected string)",
                                idx
                            )
                        })?;
                        match value.to_string().unwrap_or_default().as_str() {
                            "unknown" => Some(MetricAvailability::Unknown),
                            "unsupported" => Some(MetricAvailability::Unsupported),
                            other => {
                                out.push(error_line(format!(
                                    "progress line at index {} invalid availability: {}",
                                    idx, other
                                )));
                                continue;
                            }
                        }
                    }
                    _ => None,
                };

                let used = match optional_progress_number(&line, "used") {
                    Ok(value) => value,
                    Err(message) => {
                        out.push(error_line(format!(
                            "progress line at index {} {}",
                            idx, message
                        )));
                        continue;
                    }
                };
                let limit = match optional_progress_number(&line, "limit") {
                    Ok(value) => value,
                    Err(message) => {
                        out.push(error_line(format!(
                            "progress line at index {} {}",
                            idx, message
                        )));
                        continue;
                    }
                };

                if used.is_some_and(|value| value < 0.0) {
                    out.push(error_line(format!(
                        "progress line at index {} invalid used",
                        idx
                    )));
                    continue;
                }
                if limit.is_some_and(|value| value <= 0.0) {
                    out.push(error_line(format!(
                        "progress line at index {} invalid limit",
                        idx
                    )));
                    continue;
                }

                let format_obj: Object = match line.get("format") {
                    Ok(obj) => obj,
                    Err(_) => {
                        out.push(error_line(format!(
                            "progress line at index {} missing format",
                            idx
                        )));
                        continue;
                    }
                };
                let kind_value: Value = match format_obj.get("kind") {
                    Ok(v) => v,
                    Err(_) => {
                        out.push(error_line(format!(
                            "progress line at index {} missing format.kind",
                            idx
                        )));
                        continue;
                    }
                };
                let kind = match kind_value.as_string() {
                    Some(s) => s.to_string().unwrap_or_default(),
                    None => {
                        out.push(error_line(format!(
                            "progress line at index {} invalid format.kind (expected string)",
                            idx
                        )));
                        continue;
                    }
                };
                let format = match kind.as_str() {
                    "percent" => {
                        if limit.is_some_and(|value| value != 100.0) {
                            out.push(error_line(format!(
                                "progress line at index {}: percent format requires limit=100 (got {})",
                                idx,
                                limit.unwrap_or_default()
                            )));
                            continue;
                        }
                        ProgressFormat::Percent
                    }
                    "dollars" => ProgressFormat::Dollars,
                    "count" => {
                        let suffix_value: Value = match format_obj.get("suffix") {
                            Ok(v) => v,
                            Err(_) => {
                                out.push(error_line(format!(
                                    "progress line at index {}: count format missing suffix",
                                    idx
                                )));
                                continue;
                            }
                        };
                        let suffix = match suffix_value.as_string() {
                            Some(s) => s.to_string().unwrap_or_default(),
                            None => {
                                out.push(error_line(format!(
                                    "progress line at index {}: count format suffix must be a string",
                                    idx
                                )));
                                continue;
                            }
                        };
                        let suffix = suffix.trim().to_string();
                        if suffix.is_empty() {
                            out.push(error_line(format!(
                                "progress line at index {}: count format suffix must be non-empty",
                                idx
                            )));
                            continue;
                        }
                        ProgressFormat::Count { suffix }
                    }
                    _ => {
                        out.push(error_line(format!(
                            "progress line at index {} invalid format.kind: {}",
                            idx, kind
                        )));
                        continue;
                    }
                };

                let resets_at = match line.get::<_, Value>("resetsAt") {
                    Ok(v) => {
                        if v.is_null() || v.is_undefined() {
                            None
                        } else if let Some(s) = v.as_string() {
                            let raw = s.to_string().unwrap_or_default();
                            let value = raw.trim().to_string();
                            if value.is_empty() {
                                None
                            } else {
                                let parsed = time::OffsetDateTime::parse(
                                    &value,
                                    &time::format_description::well_known::Rfc3339,
                                );
                                if parsed.is_ok() {
                                    Some(value)
                                } else {
                                    // ISO-like but missing timezone: assume UTC.
                                    let is_missing_tz =
                                        value.contains('T') && !value.ends_with('Z') && {
                                            let tail = value
                                                .split_once('T')
                                                .map(|(_, tail)| tail)
                                                .unwrap_or("");
                                            !tail.contains('+') && !tail.contains('-')
                                        };
                                    if is_missing_tz {
                                        let with_z = format!("{}Z", value);
                                        let parsed_with_z = time::OffsetDateTime::parse(
                                            &with_z,
                                            &time::format_description::well_known::Rfc3339,
                                        );
                                        if parsed_with_z.is_ok() {
                                            Some(with_z)
                                        } else {
                                            log::warn!(
                                                "invalid resetsAt at index {} (value='{}'), omitting",
                                                idx,
                                                raw
                                            );
                                            None
                                        }
                                    } else {
                                        log::warn!(
                                            "invalid resetsAt at index {} (value='{}'), omitting",
                                            idx,
                                            raw
                                        );
                                        None
                                    }
                                }
                            }
                        } else {
                            log::warn!("invalid resetsAt at index {} (non-string), omitting", idx);
                            None
                        }
                    }
                    Err(_) => None,
                };

                // Parse optional periodDurationMs
                let period_duration_ms: Option<u64> = match line.get::<_, Value>("periodDurationMs")
                {
                    Ok(val) => {
                        if val.is_null() || val.is_undefined() {
                            None
                        } else if let Some(n) = val.as_number() {
                            let ms = n as u64;
                            if ms > 0 {
                                Some(ms)
                            } else {
                                log::warn!(
                                    "periodDurationMs at index {} must be positive, omitting",
                                    idx
                                );
                                None
                            }
                        } else {
                            log::warn!(
                                "invalid periodDurationMs at index {} (non-number), omitting",
                                idx
                            );
                            None
                        }
                    }
                    Err(_) => None,
                };

                out.push(MetricLine::Progress {
                    label,
                    used,
                    limit,
                    format,
                    availability,
                    resets_at,
                    period_duration_ms,
                    color,
                });
            }
            "badge" => {
                let text = line.get::<_, String>("text").unwrap_or_default();
                out.push(MetricLine::Badge {
                    label,
                    text,
                    color,
                    subtitle,
                });
            }
            _ => {
                out.push(error_line(format!(
                    "unknown line type at index {}: {}",
                    idx, line_type
                )));
            }
        }
    }

    Ok(out)
}

pub(crate) fn error_output(plugin: &LoadedPlugin, message: String) -> PluginOutput {
    let error = ProbeError {
        category: classify_legacy_probe_error(&message),
        message: message.clone(),
    };
    probe_error_output(plugin, error)
}

fn execution_error_output(
    plugin: &LoadedPlugin,
    deadline_at: Instant,
    timeout_message: &str,
    fallback: PluginOutput,
) -> PluginOutput {
    if Instant::now() >= deadline_at {
        error_output(plugin, timeout_message.to_string())
    } else {
        fallback
    }
}

fn probe_timeout_message(timeout: Duration) -> String {
    if timeout.subsec_millis() == 0 {
        return format!("probe timed out after {}s", timeout.as_secs());
    }
    if timeout.as_secs() == 0 {
        return format!("probe timed out after {}ms", timeout.as_millis());
    }
    format!("probe timed out after {:.3}s", timeout.as_secs_f64())
}

fn probe_error_output(plugin: &LoadedPlugin, error: ProbeError) -> PluginOutput {
    PluginOutput {
        provider_id: plugin.manifest.id.clone(),
        instance_ref: None,
        display_name: plugin.manifest.name.clone(),
        plan: None,
        lines: vec![error_line(error.message.clone())],
        details: None,
        icon_url: plugin.icon_data_url.clone(),
        error: Some(error),
        history: None,
        freshness: None,
        setup_detection: None,
        account_key: None,
        account_scoped: plugin.manifest.account_scoped,
    }
}

fn with_setup_detection(
    mut output: PluginOutput,
    setup_detection: &Option<Vec<SetupDetection>>,
) -> PluginOutput {
    output.setup_detection = setup_detection.clone();
    output
}

fn extract_probe_error(ctx: &Ctx<'_>) -> ProbeError {
    let exc = ctx.catch();
    if exc.is_null() || exc.is_undefined() {
        return ProbeError {
            category: ProbeErrorCategory::Unknown,
            message: "The plugin failed, try again or contact plugin author.".to_string(),
        };
    }
    if let Some(object) = exc.as_object() {
        let message = object
            .get::<_, String>("message")
            .ok()
            .filter(|message| !message.trim().is_empty());
        let category = object
            .get::<_, String>("category")
            .ok()
            .and_then(|value| ProbeErrorCategory::from_wire_name(&value));
        if let Some(message) = message {
            return ProbeError {
                category: category.unwrap_or_else(|| classify_legacy_probe_error(&message)),
                message,
            };
        }
    }
    if let Some(str_val) = exc.as_string() {
        let message: String = str_val.to_string().unwrap_or_default();
        let trimmed = message.trim();
        if !trimmed.is_empty() {
            return ProbeError {
                category: classify_legacy_probe_error(trimmed),
                message: trimmed.to_string(),
            };
        }
    }
    ProbeError {
        category: ProbeErrorCategory::Unknown,
        message: "The plugin failed, try again or contact plugin author.".to_string(),
    }
}

fn error_line(message: String) -> MetricLine {
    MetricLine::Badge {
        label: "Error".to_string(),
        text: message,
        color: Some("#ef4444".to_string()),
        subtitle: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plugin_engine::manifest::{
        HostCapabilities, LoadedPlugin, PlatformSupport, PluginManifest,
    };
    use serde_json::Value as JsonValue;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_plugin(entry_script: &str) -> LoadedPlugin {
        LoadedPlugin {
            manifest: PluginManifest {
                schema_version: 1,
                id: "test".to_string(),
                name: "Test".to_string(),
                version: "0.0.0".to_string(),
                entry: "plugin.js".to_string(),
                icon: "icon.svg".to_string(),
                dark_icon: None,
                icon_color_mode: crate::plugin_engine::manifest::IconColorMode::default(),
                icon_aspect_ratio: None,
                brand_color: None,
                lines: vec![],
                detail: None,
                links: vec![],
                status: None,
                platform_support: PlatformSupport::default(),
                capabilities: HostCapabilities::default(),
                source_provenance: None,
                account_scoped: false,
            },
            plugin_dir: PathBuf::from("."),
            entry_script: entry_script.to_string(),
            icon_data_url: "data:image/svg+xml;base64,".to_string(),
            dark_icon_data_url: None,
        }
    }

    fn temp_app_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        std::env::temp_dir().join(format!("openusage-test-{}-{}", label, nanos))
    }

    fn error_text(output: PluginOutput) -> String {
        match output.lines.first() {
            Some(MetricLine::Badge { text, .. }) => text.clone(),
            other => panic!("expected error badge, got {:?}", other),
        }
    }

    #[test]
    fn run_probe_returns_thrown_string_from_sync_error() {
        let plugin = test_plugin(
            r#"
            globalThis.__openusage_plugin = {
                probe() {
                    throw "boom";
                }
            };
            "#,
        );
        let output = run_probe(&plugin, &temp_app_dir("sync"), "0.0.0", None);
        assert_eq!(error_text(output), "boom");
    }

    #[test]
    fn run_probe_carries_local_setup_detection_on_success_and_error() {
        let plugin = test_plugin(
            r#"
            globalThis.__openusage_plugin = {
                detectSetup() {
                    return [
                        { id: "local-login", state: "found" },
                        { id: "api-key", state: "missing" }
                    ];
                },
                probe() {
                    throw "not logged in";
                }
            };
            "#,
        );

        let output = run_probe(&plugin, &temp_app_dir("setup-detection"), "0.0.0", None);
        let detection = output.setup_detection.expect("setup detection");
        assert_eq!(detection.len(), 2);
        assert_eq!(detection[0].id, "local-login");
        assert!(matches!(
            detection[0].state,
            crate::plugin_engine::setup_detection::SetupDetectionState::Found
        ));
        assert!(matches!(
            detection[1].state,
            crate::plugin_engine::setup_detection::SetupDetectionState::Missing
        ));
    }

    #[test]
    fn run_probe_returns_thrown_string_from_async_error() {
        let plugin = test_plugin(
            r#"
            globalThis.__openusage_plugin = {
                probe: async function () {
                    throw "boom";
                }
            };
            "#,
        );
        let output = run_probe(&plugin, &temp_app_dir("async"), "0.0.0", None);
        assert_eq!(error_text(output), "boom");
    }

    #[test]
    fn run_probe_interrupts_cpu_bound_script() {
        let plugin = test_plugin(
            r#"
            globalThis.__openusage_plugin = {
                probe() {
                    while (true) {}
                }
            };
            "#,
        );

        let output = run_probe_with_timeout(
            &plugin,
            &temp_app_dir("interrupt"),
            "0.0.0",
            Duration::from_millis(50),
        );

        assert_eq!(error_text(output), "probe timed out after 50ms");
    }

    #[test]
    fn run_probe_preserves_structured_error_category() {
        let plugin = test_plugin(
            r#"
            globalThis.__openusage_plugin = {
                probe() {
                    const error = new Error("Cursor auth state could not be read");
                    error.category = "credentialUnavailable";
                    throw error;
                }
            };
            "#,
        );
        let output = run_probe(&plugin, &temp_app_dir("structured-error"), "0.0.0", None);
        let error = output.error.expect("structured probe error");
        assert_eq!(error.category, ProbeErrorCategory::CredentialUnavailable);
        assert_eq!(error.message, "Cursor auth state could not be read");
    }

    #[test]
    fn run_probe_preserves_unstructured_error_object_message() {
        let plugin = test_plugin(
            r#"
            globalThis.__openusage_plugin = {
                probe() {
                    throw new Error("specific failure detail");
                }
            };
            "#,
        );
        let output = run_probe(&plugin, &temp_app_dir("object-error"), "0.0.0", None);
        let error = output.error.expect("probe error");
        assert_eq!(error.category, ProbeErrorCategory::Unknown);
        assert_eq!(error.message, "specific failure detail");
    }

    #[test]
    fn progress_resets_at_serializes_as_resets_at_camelcase() {
        let line = MetricLine::Progress {
            label: "Session".to_string(),
            used: Some(1.0),
            limit: Some(100.0),
            format: ProgressFormat::Percent,
            availability: None,
            resets_at: Some("2099-01-01T00:00:00.000Z".to_string()),
            period_duration_ms: None,
            color: None,
        };

        let json: JsonValue = serde_json::to_value(&line).expect("serialize");
        let obj = json.as_object().expect("object");
        assert!(obj.get("resetsAt").is_some(), "expected resetsAt key");
        assert!(
            obj.get("resets_at").is_none(),
            "did not expect resets_at key"
        );
    }

    #[test]
    fn run_probe_preserves_zero_and_missing_progress_values() {
        let plugin = test_plugin(
            r#"
            globalThis.__openusage_plugin = {
                probe() {
                    return {
                        lines: [
                            { type: "progress", label: "Zero", used: 0, limit: 100, format: { kind: "percent" } },
                            { type: "progress", label: "Unknown", limit: 100, format: { kind: "percent" } },
                            { type: "progress", label: "Unsupported", availability: "unsupported", format: { kind: "percent" } }
                        ]
                    };
                }
            };
            "#,
        );

        let output = run_probe(
            &plugin,
            &temp_app_dir("progress-availability"),
            "0.0.0",
            None,
        );
        assert_eq!(output.lines.len(), 3);
        assert!(matches!(
            &output.lines[0],
            MetricLine::Progress {
                used: Some(0.0),
                limit: Some(100.0),
                availability: None,
                ..
            }
        ));
        assert!(matches!(
            &output.lines[1],
            MetricLine::Progress {
                used: None,
                limit: Some(100.0),
                availability: None,
                ..
            }
        ));
        assert!(matches!(
            &output.lines[2],
            MetricLine::Progress {
                used: None,
                limit: None,
                availability: Some(MetricAvailability::Unsupported),
                ..
            }
        ));

        let json: JsonValue = serde_json::to_value(output).expect("serialize");
        assert_eq!(json["lines"][0]["used"], 0.0);
        assert!(json["lines"][1]["used"].is_null());
        assert_eq!(json["lines"][2]["availability"], "unsupported");
    }

    #[test]
    fn run_probe_for_instance_stamps_the_captured_provider_identity() {
        let plugin = test_plugin(
            r#"
            globalThis.__openusage_plugin = {
                probe() {
                    return { lines: [{ type: "text", label: "Status", value: "ok" }] };
                }
            };
            "#,
        );
        let instance_ref = ProviderInstanceRef {
            provider_id: "codex".to_string(),
            instance_id: Some("profile-a".to_string()),
        };

        let output = run_probe_for_instance_with_cache(
            &plugin,
            &temp_app_dir("instance-ref"),
            "0.0.0",
            None,
            &instance_ref,
            None,
        );

        assert_eq!(output.instance_ref, Some(instance_ref));
    }

    #[test]
    fn run_probe_parses_and_serializes_normalized_usage_history() {
        let plugin = test_plugin(
            r#"
            globalThis.__openusage_plugin = {
                probe() {
                    return {
                        lines: [{ type: "text", label: "Today", value: "$1.25" }],
                        history: {
                            version: 1,
                            source: " ccusage ",
                            timeZone: " Europe/Berlin ",
                            entries: [{
                                periodStart: "2026-07-09T22:00:00Z",
                                periodEnd: "2026-07-10T22:00:00Z",
                                model: " claude-sonnet-4 ",
                                project: " usagebar ",
                                account: " work ",
                                costUsd: 1.25,
                                requests: 3,
                                inputTokens: 100,
                                outputTokens: 20,
                                cacheReadTokens: 30,
                                cacheCreationTokens: 10,
                                reasoningTokens: 5,
                                totalTokens: 160,
                                periodTotalTokens: 174
                            }]
                        }
                    };
                }
            };
            "#,
        );

        let output = run_probe(&plugin, &temp_app_dir("valid-history"), "0.0.0", None);
        let history = output.history.as_ref().expect("history");
        assert_eq!(history.version, 1);
        assert_eq!(history.source, "ccusage");
        assert_eq!(history.time_zone, "Europe/Berlin");
        assert_eq!(history.entries.len(), 1);
        assert_eq!(history.entries[0].model.as_deref(), Some("claude-sonnet-4"));
        assert_eq!(history.entries[0].total_tokens, Some(160.0));
        assert_eq!(history.entries[0].period_total_tokens, Some(174.0));

        let json: JsonValue = serde_json::to_value(output).expect("serialize");
        assert_eq!(json["history"]["timeZone"], "Europe/Berlin");
        assert_eq!(
            json["history"]["entries"][0]["periodStart"],
            "2026-07-09T22:00:00Z"
        );
        assert_eq!(json["history"]["entries"][0]["costUsd"], 1.25);
        assert_eq!(json["history"]["entries"][0]["periodTotalTokens"], 174.0);
        assert!(json["history"]["entries"][0].get("cost_usd").is_none());
    }

    #[test]
    fn run_probe_reports_only_the_plugin_plan() {
        let mut plugin = test_plugin(
            r#"
            globalThis.__openusage_plugin = {
                probe() {
                    return { lines: [{ type: "text", label: "Status", value: "ok" }] };
                }
            };
            "#,
        );

        let output = run_probe(&plugin, &temp_app_dir("missing-plan"), "0.0.0", None);
        assert_eq!(output.plan, None);

        plugin.entry_script = r#"
            globalThis.__openusage_plugin = {
                probe() {
                    return { plan: "Pro", lines: [{ type: "text", label: "Status", value: "ok" }] };
                }
            };
        "#
        .to_string();
        let output = run_probe(&plugin, &temp_app_dir("reported-plan"), "0.0.0", None);
        assert_eq!(output.plan.as_deref(), Some("Pro"));
    }

    #[test]
    fn run_probe_omits_invalid_history_envelopes_without_failing_lines() {
        let invalid_histories = [
            r#""not-an-object""#,
            r#"({ source: "ccusage", timeZone: "UTC", entries: [] })"#,
            r#"({ version: 2, source: "ccusage", timeZone: "UTC", entries: [] })"#,
            r#"({ version: 1, source: "", timeZone: "UTC", entries: [] })"#,
            r#"({ version: 1, source: "ccusage", timeZone: "", entries: [] })"#,
            r#"({ version: 1, source: "ccusage", timeZone: "UTC", entries: {} })"#,
        ];

        for (index, history) in invalid_histories.iter().enumerate() {
            let plugin = test_plugin(&format!(
                r#"
                globalThis.__openusage_plugin = {{
                    probe() {{
                        return {{
                            lines: [{{ type: "text", label: "Today", value: "$1.25" }}],
                            history: {history}
                        }};
                    }}
                }};
                "#
            ));

            let output = run_probe(
                &plugin,
                &temp_app_dir(&format!("invalid-envelope-{index}")),
                "0.0.0",
                None,
            );
            assert!(output.history.is_none(), "case {index} should omit history");
            assert!(matches!(
                output.lines.first(),
                Some(MetricLine::Text { .. })
            ));
        }
    }

    #[test]
    fn run_probe_parses_only_declared_provider_details() {
        let mut plugin = test_plugin(
            r#"
            globalThis.__openusage_plugin = {
                probe(ctx) {
                    return {
                        lines: [{ type: "text", label: "Status", value: "ok" }],
                        details: [
                            ctx.detail.text({ id: "email", value: "user@example.com" }),
                            ctx.detail.window({
                                id: "quota",
                                used: 25,
                                limit: 100,
                                format: { kind: "percent" },
                                resetsAt: "2026-09-01T00:00:00Z"
                            }),
                            ctx.detail.chart({
                                id: "trend",
                                points: [
                                    { label: "Mon", value: 1 },
                                    { label: "Tue", value: 2 }
                                ]
                            }),
                            ctx.detail.text({ id: "not-declared", value: "ignore" })
                        ]
                    };
                }
            };
            "#,
        );
        plugin.manifest.detail = Some(
            serde_json::from_str(
                r#"
                {
                  "sections": [
                    {
                      "id": "account",
                      "label": "Account",
                      "fields": [
                        { "id": "email", "label": "Email", "type": "text" },
                        { "id": "quota", "label": "Quota", "type": "window" },
                        {
                          "id": "trend",
                          "label": "Trend",
                          "type": "chart",
                          "chart": { "kind": "sparkline", "maxPoints": 2 }
                        }
                      ]
                    }
                  ]
                }
                "#,
            )
            .expect("detail schema"),
        );

        let output = run_probe(&plugin, &temp_app_dir("details"), "0.0.0", None);
        let details = output.details.expect("details");
        assert_eq!(details.len(), 3);
        assert!(matches!(details[0], PluginDetailValue::Text { .. }));
        assert!(matches!(details[1], PluginDetailValue::Window { .. }));
        assert!(matches!(details[2], PluginDetailValue::Chart { .. }));
    }

    #[test]
    fn run_probe_preserves_zero_and_missing_detail_window_values() {
        let mut plugin = test_plugin(
            r#"
            globalThis.__openusage_plugin = {
                probe(ctx) {
                    return {
                        lines: [],
                        details: [
                            ctx.detail.window({ id: "zero", used: 0, limit: 100, format: { kind: "percent" } }),
                            ctx.detail.window({ id: "unknown", limit: 100, format: { kind: "percent" } }),
                            ctx.detail.window({ id: "unsupported", availability: "unsupported", format: { kind: "percent" } })
                        ]
                    };
                }
            };
            "#,
        );
        plugin.manifest.detail = Some(
            serde_json::from_str(
                r#"
                {
                  "sections": [{
                    "id": "quota",
                    "label": "Quota",
                    "fields": [
                      { "id": "zero", "label": "Zero", "type": "window" },
                      { "id": "unknown", "label": "Unknown", "type": "window" },
                      { "id": "unsupported", "label": "Unsupported", "type": "window" }
                    ]
                  }]
                }
                "#,
            )
            .expect("detail schema"),
        );

        let output = run_probe(
            &plugin,
            &temp_app_dir("detail-window-availability"),
            "0.0.0",
            None,
        );
        let details = output.details.expect("details");
        assert!(matches!(
            &details[0],
            PluginDetailValue::Window {
                used: Some(0.0),
                limit: Some(100.0),
                availability: None,
                ..
            }
        ));
        assert!(matches!(
            &details[1],
            PluginDetailValue::Window {
                used: None,
                limit: Some(100.0),
                availability: None,
                ..
            }
        ));
        assert!(matches!(
            &details[2],
            PluginDetailValue::Window {
                used: None,
                limit: None,
                availability: Some(MetricAvailability::Unsupported),
                ..
            }
        ));
    }

    #[test]
    fn run_probe_omits_only_invalid_history_entries() {
        let plugin = test_plugin(
            r#"
            globalThis.__openusage_plugin = {
                probe() {
                    return {
                        lines: [{ type: "text", label: "Today", value: "$1.25" }],
                        history: {
                            version: 1,
                            source: "ccusage",
                            timeZone: "UTC",
                            entries: [
                                {
                                    periodStart: "2026-07-10T00:00:00Z",
                                    periodEnd: "2026-07-11T00:00:00Z",
                                    totalTokens: 42
                                },
                                "not-an-object",
                                {
                                    periodStart: "not-a-date",
                                    periodEnd: "2026-07-11T00:00:00Z",
                                    totalTokens: 1
                                },
                                {
                                    periodStart: "2026-07-11T00:00:00Z",
                                    periodEnd: "2026-07-10T00:00:00Z",
                                    totalTokens: 1
                                },
                                {
                                    periodStart: "2026-07-10T00:00:00Z",
                                    periodEnd: "2026-07-11T00:00:00Z",
                                    costUsd: -1
                                },
                                {
                                    periodStart: "2026-07-10T00:00:00Z",
                                    periodEnd: "2026-07-11T00:00:00Z",
                                    requests: Infinity
                                },
                                {
                                    periodStart: "2026-07-10T00:00:00Z",
                                    periodEnd: "2026-07-11T00:00:00Z",
                                    model: ""
                                },
                                {
                                    periodStart: "2026-07-10T00:00:00Z",
                                    periodEnd: "2026-07-11T00:00:00Z"
                                }
                            ]
                        }
                    };
                }
            };
            "#,
        );

        let output = run_probe(&plugin, &temp_app_dir("invalid-entries"), "0.0.0", None);
        let history = output.history.expect("valid envelope should remain");
        assert_eq!(history.entries.len(), 1);
        assert_eq!(history.entries[0].total_tokens, Some(42.0));
    }

    #[test]
    fn run_probe_keeps_charged_cost_apart_from_list_price_cost() {
        let plugin = test_plugin(
            r#"
            globalThis.__openusage_plugin = {
                probe() {
                    return {
                        lines: [{ type: "text", label: "Today", value: "ok" }],
                        history: {
                            version: 1,
                            source: "cursor-usage-events",
                            timeZone: "UTC",
                            entries: [
                                {
                                    periodStart: "2026-07-10T00:00:00Z",
                                    periodEnd: "2026-07-11T00:00:00Z",
                                    costUsd: 2.5,
                                    chargedCostUsd: 0.4
                                },
                                {
                                    periodStart: "2026-07-10T00:00:00Z",
                                    periodEnd: "2026-07-11T00:00:00Z",
                                    chargedCostUsd: 0
                                },
                                {
                                    periodStart: "2026-07-10T00:00:00Z",
                                    periodEnd: "2026-07-11T00:00:00Z",
                                    chargedCostUsd: -1
                                }
                            ]
                        }
                    };
                }
            };
            "#,
        );

        let output = run_probe(&plugin, &temp_app_dir("charged-cost"), "0.0.0", None);
        let history = output.history.as_ref().expect("history");
        assert_eq!(history.entries.len(), 2);
        assert_eq!(history.entries[0].cost_usd, Some(2.5));
        assert_eq!(history.entries[0].charged_cost_usd, Some(0.4));
        assert_eq!(history.entries[1].cost_usd, None);
        assert_eq!(history.entries[1].charged_cost_usd, Some(0.0));

        let mut totals = UsageHistoryTotals::default();
        for entry in &history.entries {
            totals.add_entry(entry);
        }
        assert_eq!(totals.charged_cost_usd, Some(0.4));
        assert_eq!(totals.cost_usd, None);

        let json: JsonValue = serde_json::to_value(output).expect("serialize");
        assert_eq!(json["history"]["entries"][0]["chargedCostUsd"], 0.4);
        assert!(json["history"]["entries"][1].get("costUsd").is_none());
    }

    #[test]
    fn run_probe_hashes_the_reported_account_key() {
        let mut plugin = test_plugin(
            r#"
            globalThis.__openusage_plugin = {
                probe() {
                    return {
                        accountKey: " user_abc123 ",
                        lines: [{ type: "text", label: "Status", value: "ok" }]
                    };
                }
            };
            "#,
        );

        let output = run_probe(&plugin, &temp_app_dir("account-key"), "0.0.0", None);
        let key = output.account_key.clone().expect("account key");
        assert_eq!(
            Some(key.clone()),
            crate::plugin_engine::account_key::hash_account_key(&plugin.manifest.id, "user_abc123")
        );
        let json = serde_json::to_string(&output).expect("serialize");
        assert!(json.contains(&format!(r#""accountKey":"{key}""#)));
        assert!(!json.contains("user_abc123"));
        assert!(!output.account_scoped);
        assert!(!json.contains("accountScoped"));

        plugin.manifest.account_scoped = true;
        let scoped = run_probe(&plugin, &temp_app_dir("account-scoped"), "0.0.0", None);
        assert!(scoped.account_scoped);
        let json = serde_json::to_string(&scoped).expect("serialize");
        assert!(json.contains(r#""accountScoped":true"#));

        for invalid in [
            "accountKey: \"\"",
            "accountKey: 42",
            "accountKey: \"x\".repeat(600)",
        ] {
            plugin.entry_script = format!(
                r#"globalThis.__openusage_plugin = {{
                    probe() {{
                        return {{ {invalid}, lines: [{{ type: "text", label: "Status", value: "ok" }}] }};
                    }}
                }};"#
            );
            let output = run_probe(&plugin, &temp_app_dir("invalid-account-key"), "0.0.0", None);
            assert_eq!(output.account_key, None, "{invalid}");
            assert_eq!(output.lines.len(), 1, "{invalid}");
        }
    }

    #[test]
    fn run_probe_keeps_valid_scoped_history_entries_only() {
        let plugin = test_plugin(
            r#"
            globalThis.__openusage_plugin = {
                probe() {
                    const day = { periodStart: "2026-07-10T00:00:00Z", periodEnd: "2026-07-11T00:00:00Z" };
                    return {
                        lines: [{ type: "text", label: "Today", value: "$1.25" }],
                        history: {
                            version: 1,
                            source: "openai-organization",
                            timeZone: "UTC",
                            entries: [
                                { ...day, scope: "cost", costUsd: 3 },
                                { ...day, scope: "usage", model: "gpt-5", totalTokens: 10, requests: 1 },
                                { ...day, scope: "cost", costUsd: 3, totalTokens: 1 },
                                { ...day, scope: "cost", costUsd: 3, periodTotalTokens: 10 },
                                { ...day, scope: "usage", costUsd: 3, totalTokens: 1 },
                                { ...day, scope: "usage", costUsd: 3 },
                                { ...day, scope: "cost", totalTokens: 1 },
                                { ...day, scope: "other", totalTokens: 1 }
                            ]
                        }
                    };
                }
            };
            "#,
        );

        let output = run_probe(&plugin, &temp_app_dir("scoped-entries"), "0.0.0", None);
        let history = output.history.expect("valid envelope should remain");
        assert_eq!(history.entries.len(), 2);
        assert_eq!(history.entries[0].scope, Some(UsageHistoryEntryScope::Cost));
        assert_eq!(
            history.entries[1].scope,
            Some(UsageHistoryEntryScope::Usage)
        );
        let json = serde_json::to_value(&history).expect("history should serialize");
        assert_eq!(json["entries"][0]["scope"], "cost");
        assert_eq!(json["entries"][1]["scope"], "usage");
    }

    #[test]
    fn run_probe_treats_charged_cost_as_a_cost_metric_of_scoped_entries() {
        let plugin = test_plugin(
            r#"
            globalThis.__openusage_plugin = {
                probe() {
                    const day = { periodStart: "2026-07-10T00:00:00Z", periodEnd: "2026-07-11T00:00:00Z" };
                    return {
                        lines: [{ type: "text", label: "Today", value: "ok" }],
                        history: {
                            version: 1,
                            source: "scoped-charged",
                            timeZone: "UTC",
                            entries: [
                                { ...day, scope: "cost", costUsd: 3, chargedCostUsd: 1 },
                                { ...day, scope: "usage", totalTokens: 10, chargedCostUsd: 1 }
                            ]
                        }
                    };
                }
            };
            "#,
        );

        let output = run_probe(&plugin, &temp_app_dir("scoped-charged"), "0.0.0", None);
        let history = output.history.expect("valid envelope should remain");
        assert_eq!(history.entries.len(), 1);
        assert_eq!(history.entries[0].scope, Some(UsageHistoryEntryScope::Cost));
        assert_eq!(history.entries[0].charged_cost_usd, Some(1.0));
    }

    fn scoped_entry(scope: Option<UsageHistoryEntryScope>) -> UsageHistoryEntry {
        UsageHistoryEntry {
            period_start: "2026-07-10T00:00:00Z".to_string(),
            period_end: "2026-07-11T00:00:00Z".to_string(),
            scope,
            model: None,
            project: None,
            account: None,
            cost_usd: None,
            charged_cost_usd: None,
            requests: None,
            input_tokens: None,
            output_tokens: None,
            cache_read_tokens: None,
            cache_creation_tokens: None,
            reasoning_tokens: None,
            total_tokens: None,
            period_total_tokens: None,
        }
    }

    #[test]
    fn a_missing_total_is_the_sum_of_the_reported_counts() {
        let counts = UsageHistoryEntry {
            input_tokens: Some(1.0),
            output_tokens: Some(20.0),
            cache_read_tokens: Some(300.0),
            cache_creation_tokens: Some(0.0),
            ..scoped_entry(None)
        };
        let total = |entry: &UsageHistoryEntry| history_total_tokens([("claude", entry)], true);
        assert_eq!(total(&counts), Some(321.0));
        let reasoning = UsageHistoryEntry {
            reasoning_tokens: Some(4000.0),
            ..counts.clone()
        };
        assert_eq!(total(&reasoning), Some(4321.0));
        let incomplete = UsageHistoryEntry {
            cache_creation_tokens: None,
            ..counts
        };
        assert_eq!(total(&incomplete), None);
    }

    #[test]
    fn totals_sum_scoped_rows_over_the_rows_that_report_each_metric() {
        let cost = UsageHistoryEntry {
            cost_usd: Some(3.0),
            ..scoped_entry(Some(UsageHistoryEntryScope::Cost))
        };
        let usage = UsageHistoryEntry {
            requests: Some(2.0),
            total_tokens: Some(100.0),
            ..scoped_entry(Some(UsageHistoryEntryScope::Usage))
        };
        let mut totals = UsageHistoryTotals::default();
        totals.add_entry(&cost);
        totals.add_entry(&usage);
        assert_eq!(totals.cost_usd, Some(3.0));
        assert_eq!(totals.requests, Some(2.0));
        assert_eq!(totals.total_tokens, Some(100.0));
        assert_eq!(
            history_total_tokens([("openai", &cost), ("openai", &usage)], true),
            Some(100.0)
        );
        assert_eq!(totals.input_tokens, None);

        // Combining a cost-only and a usage-only provider keeps each known total.
        let mut cost_only = UsageHistoryTotals::default();
        cost_only.add_entry(&cost);
        let mut usage_only = UsageHistoryTotals::default();
        usage_only.add_entry(&usage);
        cost_only.add(&usage_only);
        assert_eq!(cost_only.cost_usd, Some(3.0));
        assert_eq!(cost_only.total_tokens, Some(100.0));

        // Two cost-only totals never invent a zero token total.
        let mut first = UsageHistoryTotals::default();
        first.add_entry(&cost);
        let mut second = UsageHistoryTotals::default();
        second.add_entry(&cost);
        first.add(&second);
        assert_eq!(first.cost_usd, Some(6.0));
        assert_eq!(first.total_tokens, None);
    }

    #[test]
    fn totals_keep_unscoped_and_partly_reported_metrics_unknown() {
        let unscoped_without_cost = UsageHistoryEntry {
            total_tokens: Some(10.0),
            ..scoped_entry(None)
        };
        let cost = UsageHistoryEntry {
            cost_usd: Some(3.0),
            ..scoped_entry(Some(UsageHistoryEntryScope::Cost))
        };
        let mut totals = UsageHistoryTotals::default();
        totals.add_entry(&cost);
        totals.add_entry(&unscoped_without_cost);
        assert_eq!(totals.cost_usd, None);
        assert_eq!(totals.total_tokens, Some(10.0));

        let usage_without_requests = UsageHistoryEntry {
            total_tokens: Some(5.0),
            ..scoped_entry(Some(UsageHistoryEntryScope::Usage))
        };
        let usage_with_requests = UsageHistoryEntry {
            requests: Some(1.0),
            total_tokens: Some(5.0),
            ..scoped_entry(Some(UsageHistoryEntryScope::Usage))
        };
        let mut usage = UsageHistoryTotals::default();
        usage.add_entry(&usage_with_requests);
        usage.add_entry(&usage_without_requests);
        assert_eq!(usage.requests, None);
        assert_eq!(usage.total_tokens, Some(10.0));
    }

    #[test]
    fn totals_count_charged_cost_over_the_rows_that_report_cost() {
        let charged = UsageHistoryEntry {
            cost_usd: Some(3.0),
            charged_cost_usd: Some(1.0),
            ..scoped_entry(None)
        };
        let usage = UsageHistoryEntry {
            total_tokens: Some(10.0),
            ..scoped_entry(Some(UsageHistoryEntryScope::Usage))
        };
        let cost_without_charged = UsageHistoryEntry {
            cost_usd: Some(2.0),
            ..scoped_entry(Some(UsageHistoryEntryScope::Cost))
        };

        // A usage row reports no cost, so it keeps the charged total known.
        let mut with_usage = UsageHistoryTotals::default();
        with_usage.add_entry(&charged);
        with_usage.add_entry(&usage);
        assert_eq!(with_usage.charged_cost_usd, Some(1.0));

        // A cost row without a charged amount makes the charged total unknown.
        let mut with_cost = UsageHistoryTotals::default();
        with_cost.add_entry(&charged);
        with_cost.add_entry(&cost_without_charged);
        assert_eq!(with_cost.cost_usd, Some(5.0));
        assert_eq!(with_cost.charged_cost_usd, None);
    }

    #[test]
    fn run_probe_omits_absent_history_from_serialized_output() {
        let plugin = test_plugin(
            r#"
            globalThis.__openusage_plugin = {
                probe() {
                    return { lines: [{ type: "text", label: "Today", value: "$1.25" }] };
                }
            };
            "#,
        );

        let output = run_probe(&plugin, &temp_app_dir("absent-history"), "0.0.0", None);
        assert!(output.history.is_none());
        let json: JsonValue = serde_json::to_value(output).expect("serialize");
        assert!(json.get("history").is_none());
    }

    #[test]
    fn error_outputs_never_include_history() {
        let plugin = test_plugin(
            r#"
            globalThis.__openusage_plugin = {
                probe() { throw "boom"; }
            };
            "#,
        );

        let output = run_probe(&plugin, &temp_app_dir("error-history"), "0.0.0", None);
        assert!(output.history.is_none());
        assert_eq!(output.plan, None);
    }
}
