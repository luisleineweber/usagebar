//! Which progress lines are quota windows, and what their reset time means.
//!
//! A progress line carries only a display label. The label is a stable identity when the
//! plugin manifest declares it and one meter always stands behind it. Each entry below was
//! checked against the plugin source. Lines that are not listed are not recorded.

use crate::plugin_engine::runtime::{MetricAvailability, MetricLine, ProgressFormat};
use crate::usage_storage::{Format, Reading, Window};
use ResetKind::{Announced, NotAnnounced, Rolling};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ResetKind {
    /// The provider reports when the whole window starts again.
    Announced,
    /// Capacity returns gradually. A reported time is not a full reset, so it is not stored.
    Rolling,
    /// The plugin has no provider time for the reset, or it calculated one. Not stored.
    NotAnnounced,
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct WindowRule {
    pub provider: &'static str,
    pub label: &'static str,
    pub reset: ResetKind,
    /// False for windows that only limit one model, feature or optional extra spending.
    pub limits_every_task: bool,
}

const fn rule(
    provider: &'static str,
    label: &'static str,
    reset: ResetKind,
    limits_every_task: bool,
) -> WindowRule {
    WindowRule {
        provider,
        label,
        reset,
        limits_every_task,
    }
}

#[rustfmt::skip]
const RULES: &[WindowRule] = &[
    rule("abacus", "Credits", Announced, true),
    rule("alibaba", "5-hour", Announced, true),
    rule("alibaba", "Weekly", Announced, true),
    rule("alibaba", "Monthly", Announced, true),
    rule("amp", "Free", Rolling, true),
    rule("antigravity", "Gemini session", Announced, true),
    rule("antigravity", "Gemini weekly", Announced, true),
    rule("antigravity", "Claude/GPT session", Announced, true),
    rule("antigravity", "Claude/GPT weekly", Announced, true),
    rule("antigravity", "Gemini Pro", Announced, true),
    rule("antigravity", "Gemini Flash", Announced, true),
    rule("antigravity", "Gemini Image", Announced, false),
    rule("antigravity", "Claude", Announced, true),
    rule("augment", "Credits", Announced, true),
    rule("chutes", "4-hour", Rolling, true),
    rule("chutes", "Monthly", Announced, true),
    rule("claude", "Session", Announced, true),
    rule("claude", "Weekly", Announced, true),
    rule("claude", "Sonnet", Announced, false),
    rule("claude", "Fable", Announced, false),
    rule("claude", "Extra usage", NotAnnounced, false),
    rule("codebuff", "Credits", Announced, true),
    rule("codebuff", "Weekly", Announced, true),
    rule("codex", "Session", Announced, true),
    rule("codex", "Weekly", Announced, true),
    rule("codex", "Spark", Announced, false),
    rule("codex", "Spark Weekly", Announced, false),
    rule("codex", "Reviews", Announced, false),
    rule("copilot", "AI Credits", Announced, true),
    rule("copilot", "Legacy Premium", Announced, true),
    rule("copilot", "Chat", Announced, true),
    rule("copilot", "Completions", Announced, false),
    rule("cursor", "Total usage", Announced, true),
    // The plugin adds 30 days to the start of the period.
    rule("cursor", "Requests", NotAnnounced, true),
    rule("cursor", "On-demand", NotAnnounced, false),
    rule("cursor", "Auto usage", Announced, false),
    rule("cursor", "API usage", Announced, false),
    rule("devin", "Daily", Announced, true),
    rule("devin", "Weekly", Announced, true),
    rule("factory", "Standard", Announced, true),
    rule("factory", "Premium", Announced, false),
    rule("gemini", "Pro", Announced, true),
    rule("gemini", "Flash", Announced, true),
    rule("gemini", "Flash Lite", Announced, true),
    rule("grok", "Credits", Announced, true),
    rule("kimi", "Session", Announced, true),
    rule("kimi", "Weekly", Announced, true),
    rule("kiro", "Credits", Announced, true),
    rule("minimax", "Session", Announced, true),
    rule("ollama", "Session", Announced, true),
    rule("ollama", "Weekly", Announced, true),
    rule("opencode-go", "5h", Rolling, true),
    rule("opencode-go", "Weekly", Announced, true),
    rule("opencode-go", "Monthly", Announced, true),
    rule("perplexity", "Recurring credits", NotAnnounced, true),
    rule("qoder", "Credits", Announced, true),
    rule("stepfun", "5-hour", Announced, true),
    rule("stepfun", "Weekly", Announced, true),
    rule("warp", "Requests", Announced, true),
    rule("windsurf", "Daily quota", Announced, true),
    rule("windsurf", "Weekly quota", Announced, true),
    rule("zai", "Session", Announced, true),
    rule("zai", "Weekly", Announced, true),
    // Without a provider time the plugin assumes the first day of the next month.
    rule("zai", "Web Searches", NotAnnounced, false),
    rule("zed", "Spend", Announced, true),
];

/// Declared progress lines that are deliberately not recorded.
#[cfg(test)]
#[rustfmt::skip]
const NOT_RECORDED: &[(&str, &str, &str)] = &[
    ("alibaba", "Token credits", "The time is the expiry of a credit pack, not a reset."),
    ("codex", "Credits", "Prepaid balance. The plugin assumes the limit."),
    ("cursor", "Credits", "Grants plus prepaid balance, not a window."),
    ("doubao", "Requests", "API rate limit from response headers, not a plan quota."),
    ("jetbrains-ai-assistant", "Quota", "Local IDE file of unknown age."),
    ("kilo", "Credits", "One label for two meters: pass or prepaid credits."),
    ("kiro", "Bonus Credits", "The time is the expiry of a bonus, not a reset."),
    ("opencode-go", "Free", "Counted from local files against an assumed limit."),
    ("openrouter", "Credits", "Prepaid balance, not a window."),
    ("perplexity", "Purchased credits", "Prepaid balance, not a window."),
    ("perplexity", "Bonus credits", "Bonus balance, not a window."),
    ("synthetic", "Credits", "The first quota of the response. Its identity is not stable."),
    ("vertex-ai", "Quota usage", "The fullest of many quotas. Its identity changes."),
];

/// Values of the "Source" line that prove a live provider reading. These plugins can also
/// return values that they stored earlier, without saying when.
#[rustfmt::skip]
const LIVE_SOURCES: &[(&str, &[&str])] = &[
    ("antigravity", &[
        "Cloud Code quota summary",
        "Cloud Code fallback",
        "Live Antigravity language server",
    ]),
    ("kiro", &["Live usage API"]),
];

/// False when the plugin may have replayed an older reading.
pub(crate) fn is_live(provider: &str, lines: &[MetricLine]) -> bool {
    let Some((_, live)) = LIVE_SOURCES.iter().find(|(id, _)| *id == provider) else {
        return true;
    };
    lines.iter().any(|line| {
        matches!(line, MetricLine::Text { label, value, .. }
            if label == "Source" && live.contains(&value.as_str()))
    })
}

/// "Claude/GPT weekly" becomes "claude-gpt-weekly". The UI maps it back to the label.
pub(crate) fn window_id(label: &str) -> String {
    label
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("-")
        .to_ascii_lowercase()
}

pub(crate) fn rule_for_id(provider: &str, id: &str) -> Option<&'static WindowRule> {
    RULES
        .iter()
        .find(|rule| rule.provider == provider && window_id(rule.label) == id)
}

fn format(format: &ProgressFormat) -> Format {
    match format {
        ProgressFormat::Percent => Format::Percent,
        ProgressFormat::Dollars => Format::Dollars,
        ProgressFormat::Count { suffix } => Format::Count {
            suffix: suffix.clone(),
        },
    }
}

/// The quota windows of one probe result. A label that occurs twice has no identity.
pub(crate) fn quota_windows(
    provider: &str,
    lines: &[MetricLine],
) -> Vec<(&'static WindowRule, Window)> {
    let count = |wanted: &str| {
        lines
            .iter()
            .filter(|line| matches!(line, MetricLine::Progress { label, .. } if label == wanted))
            .count()
    };
    lines
        .iter()
        .filter_map(|line| {
            let MetricLine::Progress {
                label,
                used,
                limit,
                format: unit,
                availability,
                resets_at,
                period_duration_ms,
                ..
            } = line
            else {
                return None;
            };
            let rule = RULES
                .iter()
                .find(|rule| rule.provider == provider && rule.label == label)?;
            if count(label) != 1 {
                return None;
            }
            let reading = match (availability, used) {
                (Some(MetricAvailability::Unknown), _) | (None, None) => Reading::Unknown,
                (Some(MetricAvailability::Unsupported), _) => Reading::Unsupported,
                (None, Some(used)) => Reading::Known {
                    used: *used,
                    limit: *limit,
                    format: format(unit),
                },
            };
            Some((
                rule,
                Window {
                    window_id: window_id(label),
                    resets_at: resets_at
                        .clone()
                        .filter(|_| rule.reset == ResetKind::Announced),
                    period_duration_ms: period_duration_ms.and_then(|ms| i64::try_from(ms).ok()),
                    reading,
                },
            ))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    /// A new or renamed progress line must be classified before it can be recorded.
    #[test]
    fn every_declared_progress_line_is_classified_once() {
        let plugins = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugins");
        let mut declared = BTreeSet::new();
        for entry in std::fs::read_dir(plugins).unwrap() {
            let Ok(text) = std::fs::read_to_string(entry.unwrap().path().join("plugin.json"))
            else {
                continue;
            };
            let manifest: serde_json::Value = serde_json::from_str(&text).unwrap();
            // Demo data. It is not part of a release bundle.
            if manifest["id"] == "mock" {
                continue;
            }
            for line in manifest["lines"].as_array().unwrap() {
                if line["type"] == "progress" {
                    declared.insert((
                        manifest["id"].as_str().unwrap().to_owned(),
                        line["label"].as_str().unwrap().to_owned(),
                    ));
                }
            }
        }
        let classified: Vec<_> = RULES
            .iter()
            .map(|rule| (rule.provider.to_owned(), rule.label.to_owned()))
            .chain(
                NOT_RECORDED
                    .iter()
                    .map(|(provider, label, _)| ((*provider).to_owned(), (*label).to_owned())),
            )
            .collect();
        let unique: BTreeSet<_> = classified.iter().cloned().collect();
        assert_eq!(unique.len(), classified.len());
        assert_eq!(unique, declared);
        let ids: BTreeSet<_> = RULES
            .iter()
            .map(|rule| (rule.provider, window_id(rule.label)))
            .collect();
        assert_eq!(ids.len(), RULES.len());
    }
}
