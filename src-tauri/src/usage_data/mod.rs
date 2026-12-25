//! Connects the usage engines to real data: probe results, cached snapshots, accounts
//! and the quota history. See docs/usage-data.md.

pub(crate) mod analytics;
#[cfg(not(test))]
pub(crate) mod commands;
pub(crate) mod quota_windows;
pub(crate) mod recommendation;
pub(crate) mod recording;
pub(crate) mod sources;
pub(crate) mod subscriptions;
#[cfg(test)]
mod test_support;

use crate::plugin_engine::runtime::ProviderInstanceRef;
use crate::usage_storage::Store;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// The one quota history store of the app. Only call `with_store` on a worker thread.
pub(crate) struct UsageData {
    directory: PathBuf,
    store: Mutex<Option<Store>>,
    /// Instances whose latest probe in this run failed. The snapshot cache keeps only
    /// successful results, so it cannot tell.
    failed: Mutex<HashSet<ProviderInstanceRef>>,
}

impl UsageData {
    pub(crate) fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            store: Mutex::new(None),
            failed: Mutex::default(),
        }
    }

    pub(crate) fn directory(&self) -> &Path {
        &self.directory
    }

    /// Opens the database on first use. A failed open is reported to every caller and tried
    /// again on the next call. It never replaces the file.
    pub(crate) fn with_store<T>(
        &self,
        run: impl FnOnce(&mut Store) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut slot = self
            .store
            .lock()
            .map_err(|_| "The local usage database stopped after an internal error".to_string())?;
        let store = match &mut *slot {
            Some(store) => store,
            empty => empty.insert(Store::open(&self.directory).map_err(|e| e.to_string())?),
        };
        run(store)
    }

    pub(crate) fn note_probe(&self, instance: &ProviderInstanceRef, succeeded: bool) {
        let mut failed = self.failed.lock().unwrap_or_else(|e| e.into_inner());
        if succeeded {
            failed.remove(instance);
        } else {
            failed.insert(instance.clone());
        }
    }

    pub(crate) fn failed_instances(&self) -> HashSet<ProviderInstanceRef> {
        self.failed
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }
}

pub(crate) fn time_zone(name: &str) -> Result<jiff::tz::TimeZone, String> {
    jiff::tz::TimeZone::get(name).map_err(|_| format!("Unknown time zone: {name}"))
}

pub(crate) fn instant_ms(text: &str) -> Option<i64> {
    text.parse::<jiff::Timestamp>()
        .ok()
        .map(|at| at.as_millisecond())
}

#[cfg(test)]
mod tests {
    use super::test_support::directory;
    use super::*;

    #[test]
    fn a_failed_open_stays_an_error_and_keeps_the_file() {
        let dir = directory();
        let path = dir.join("quota-history.sqlite3");
        let content = b"this is not a database, it must survive";
        std::fs::write(&path, content).unwrap();
        let data = UsageData::new(dir.to_path_buf());
        for _ in 0..2 {
            assert!(data.with_store(|_| Ok(())).is_err());
        }
        assert_eq!(std::fs::read(&path).unwrap(), content);
        std::fs::remove_file(&path).unwrap();
        assert!(data.with_store(|_| Ok(())).is_ok());
    }

    #[test]
    fn nothing_opens_before_the_first_use() {
        let dir = directory();
        let _data = UsageData::new(dir.to_path_buf());
        assert_eq!(std::fs::read_dir(&*dir).unwrap().count(), 0);
    }
}
