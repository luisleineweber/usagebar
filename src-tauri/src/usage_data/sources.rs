//! Reads the enabled providers, their cached results and their accounts.

use super::UsageData;
use crate::local_http_api::cache::{
    CachedPluginSnapshot, EnabledProviders, SnapshotReadError, read_enabled_snapshots,
};
use crate::plugin_engine::runtime::{ProviderInstanceRef, UsageHistory};
use crate::provider_account_store::list_profiles;
use serde::Serialize;

/// Histories that the provider reports for the signed-in account. All others are
/// calculated from files on this computer.
const PROVIDER_HISTORIES: &[&str] = &["cursor-usage-events", "openai-organization"];

pub(crate) struct Provider {
    pub id: String,
    pub name: String,
}

/// `ProviderAccount` in src/lib/subscription-contract.ts.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Account {
    pub instance: ProviderInstanceRef,
    pub provider_name: String,
    /// Only set when the provider has more than one account.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account_label: Option<String>,
}

pub(crate) struct Sources {
    pub snapshots: Vec<CachedPluginSnapshot>,
    /// The default account and the saved profiles of every enabled provider.
    pub accounts: Vec<Account>,
}

impl Sources {
    pub(crate) fn read(data: &UsageData, providers: &[Provider]) -> Result<Self, String> {
        let snapshots = match read_enabled_snapshots(data.directory()) {
            Err(SnapshotReadError::CacheMissing) => Vec::new(),
            other => other.map_err(|error| error.to_string())?,
        };
        let enabled = EnabledProviders::read(data.directory()).map_err(|e| e.to_string())?;
        let mut accounts = Vec::new();
        for provider in providers.iter().filter(|p| enabled.contains(&p.id)) {
            let profiles = list_profiles(data.directory(), &provider.id)?;
            let mut add = |instance_id, account_label| {
                accounts.push(Account {
                    instance: ProviderInstanceRef {
                        provider_id: provider.id.clone(),
                        instance_id,
                    },
                    provider_name: provider.name.clone(),
                    account_label,
                });
            };
            add(
                None,
                (!profiles.is_empty()).then(|| "Default account".to_owned()),
            );
            for profile in profiles {
                add(Some(profile.profile_id), Some(profile.label));
            }
        }
        Ok(Self {
            snapshots,
            accounts,
        })
    }

    pub(crate) fn account(&self, instance: &ProviderInstanceRef) -> Option<&Account> {
        self.accounts.iter().find(|a| a.instance == *instance)
    }

    /// "Codex" or "Codex (Work)".
    pub(crate) fn name(&self, instance: &ProviderInstanceRef) -> String {
        match self.account(instance) {
            Some(Account {
                provider_name,
                account_label: Some(label),
                ..
            }) => format!("{provider_name} ({label})"),
            Some(account) => account.provider_name.clone(),
            None => instance.provider_id.clone(),
        }
    }

    /// One history per account and origin. A local history covers all accounts of this
    /// computer, so only the newest one of each provider counts.
    pub(crate) fn histories(&self) -> Vec<History<'_>> {
        let mut found: Vec<History> = Vec::new();
        for snapshot in &self.snapshots {
            let Some(history) = &snapshot.history else {
                continue;
            };
            let next = History {
                instance: instance_of(snapshot),
                local: !PROVIDER_HISTORIES.contains(&history.source.as_str()),
                observed_at_ms: super::instant_ms(
                    snapshot
                        .freshness
                        .as_ref()
                        .and_then(|f| f.history.as_ref())
                        .map_or(&snapshot.fetched_at, |f| &f.observed_at),
                ),
                history,
            };
            let same = found.iter_mut().find(|other| {
                next.local && other.local && other.instance.provider_id == next.instance.provider_id
            });
            match same {
                Some(other) if other.observed_at_ms >= next.observed_at_ms => (),
                Some(other) => *other = next,
                None => found.push(next),
            }
        }
        found
    }
}

pub(crate) struct History<'a> {
    pub instance: ProviderInstanceRef,
    pub local: bool,
    observed_at_ms: Option<i64>,
    pub history: &'a UsageHistory,
}

pub(crate) fn instance_of(snapshot: &CachedPluginSnapshot) -> ProviderInstanceRef {
    snapshot
        .instance_ref
        .clone()
        .unwrap_or_else(|| ProviderInstanceRef {
            provider_id: snapshot.provider_id.clone(),
            instance_id: None,
        })
}
