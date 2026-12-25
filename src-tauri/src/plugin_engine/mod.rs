#[cfg(not(test))]
pub mod browser_bridge;
#[cfg(test)]
pub mod browser_bridge {
    #[derive(Debug, Clone)]
    pub struct BrowserRequestWithCookiesParams {
        pub url: String,
        pub cookie_header: String,
        pub source_url: Option<String>,
        pub timeout_ms: Option<u64>,
    }

    #[derive(Debug, Clone)]
    pub struct BrowserRequestResponse {
        pub status: u16,
        pub body_text: String,
        pub final_url: String,
    }

    pub fn request_with_cookies(
        _app_handle: &(),
        _params: &BrowserRequestWithCookiesParams,
    ) -> Result<BrowserRequestResponse, String> {
        Err("browser-backed requests are unavailable in Rust unit tests".to_string())
    }
}
pub(crate) mod account_key;
mod approved_cookies;
pub(crate) mod env;
pub mod freshness;
pub mod host_api;
pub(crate) mod language_server;
pub mod manifest;
pub mod probe_error;
pub(crate) mod redaction;
pub mod runtime;
pub(crate) mod setup_detection;

use manifest::LoadedPlugin;
use std::path::{Path, PathBuf};

pub fn initialize_plugins(
    app_data_dir: &Path,
    resource_dir: &Path,
) -> (PathBuf, Vec<LoadedPlugin>) {
    if let Some(dev_dir) = find_dev_plugins_dir() {
        if !is_dir_empty(&dev_dir) {
            let plugins = manifest::load_plugins_from_dir(&dev_dir);
            return (dev_dir, plugins);
        }
    }

    let install_dir = app_data_dir.join("plugins");
    if let Err(err) = std::fs::create_dir_all(&install_dir) {
        log::warn!(
            "failed to create install dir {}: {}",
            install_dir.display(),
            err
        );
    }

    let bundled_dir = resolve_bundled_dir(resource_dir);
    if bundled_dir.exists() {
        copy_dir_recursive(&bundled_dir, &install_dir);
    }

    let plugins = manifest::load_plugins_from_dir(&install_dir);
    (install_dir, plugins)
}

fn find_dev_plugins_dir() -> Option<PathBuf> {
    let cwd = std::env::current_dir().ok()?;
    let direct = cwd.join("plugins");
    if direct.exists() {
        return Some(direct);
    }
    let parent = cwd.join("..").join("plugins");
    if parent.exists() {
        return Some(parent);
    }
    None
}

fn resolve_bundled_dir(resource_dir: &Path) -> PathBuf {
    let nested = resource_dir.join("resources/bundled_plugins");
    if nested.exists() {
        nested
    } else {
        resource_dir.join("bundled_plugins")
    }
}

fn is_dir_empty(path: &Path) -> bool {
    match std::fs::read_dir(path) {
        Ok(mut entries) => entries.next().is_none(),
        Err(err) => {
            log::warn!("failed to read dir {}: {}", path.display(), err);
            true
        }
    }
}

/// True when the size and modification time match, which `std::fs::copy` keeps on Windows.
/// Writing every plugin again made each start wait more than a second for file scans.
fn is_same_copy(src: &Path, dst: &Path) -> bool {
    let stamp = |path: &Path| {
        let metadata = std::fs::metadata(path).ok()?;
        Some((metadata.len(), metadata.modified().ok()?))
    };
    stamp(src).is_some_and(|source| stamp(dst) == Some(source))
}

fn copy_dir_recursive(src: &Path, dst: &Path) {
    match std::fs::read_dir(src) {
        Ok(entries) => {
            for entry in entries {
                let entry = match entry {
                    Ok(entry) => entry,
                    Err(err) => {
                        log::warn!("failed to read entry in {}: {}", src.display(), err);
                        continue;
                    }
                };
                let src_path = entry.path();
                let dst_path = dst.join(entry.file_name());
                let file_type = match entry.file_type() {
                    Ok(file_type) => file_type,
                    Err(err) => {
                        log::warn!(
                            "failed to read file type for {}: {}",
                            src_path.display(),
                            err
                        );
                        continue;
                    }
                };
                if file_type.is_symlink() {
                    continue;
                }
                if file_type.is_dir() {
                    if let Err(err) = std::fs::create_dir_all(&dst_path) {
                        log::warn!("failed to create dir {}: {}", dst_path.display(), err);
                        continue;
                    }
                    copy_dir_recursive(&src_path, &dst_path);
                } else if file_type.is_file() && !is_same_copy(&src_path, &dst_path) {
                    if let Err(err) = std::fs::copy(&src_path, &dst_path) {
                        log::warn!(
                            "failed to copy {} to {}: {}",
                            src_path.display(),
                            dst_path.display(),
                            err
                        );
                    }
                }
            }
        }
        Err(err) => {
            log::warn!("failed to read dir {}: {}", src.display(), err);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::copy_dir_recursive;
    use std::fs::{self, File, FileTimes};
    use std::time::{Duration, SystemTime};

    #[test]
    fn bundled_plugins_replace_only_changed_copies() {
        let root = std::env::temp_dir().join(format!("usagebar-plugins-{}", uuid::Uuid::new_v4()));
        let (src, dst) = (root.join("bundled"), root.join("installed"));
        fs::create_dir_all(src.join("demo")).unwrap();
        fs::create_dir_all(&dst).unwrap();
        let (source, copy) = (src.join("demo/plugin.js"), dst.join("demo/plugin.js"));
        let write = |path: &std::path::Path, text: &str, at: SystemTime| {
            fs::write(path, text).unwrap();
            let file = File::options().write(true).open(path).unwrap();
            file.set_times(FileTimes::new().set_modified(at)).unwrap();
        };
        let first = SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000);

        write(&source, "one", first);
        copy_dir_recursive(&src, &dst);
        assert_eq!(fs::read_to_string(&copy).unwrap(), "one");

        // An update can keep the size of a file.
        write(&source, "two", first + Duration::from_secs(60));
        copy_dir_recursive(&src, &dst);
        assert_eq!(fs::read_to_string(&copy).unwrap(), "two");

        // An unchanged file is not written again.
        write(&copy, "2.0", first + Duration::from_secs(60));
        copy_dir_recursive(&src, &dst);
        assert_eq!(fs::read_to_string(&copy).unwrap(), "2.0");
        fs::remove_dir_all(root).unwrap();
    }
}
