use super::*;
use std::{
    fs,
    io::{self, Write},
    path::Path,
};

#[derive(Serialize, Deserialize)]
struct Snapshot<T> {
    version: u8,
    sessions: T,
}

pub(super) fn replace(path: &Path, data: &[u8]) -> io::Result<()> {
    let temp = path.with_file_name(format!(".usagebar-{}.tmp", uuid::Uuid::new_v4()));
    let mut file = fs::File::create_new(&temp)?;
    let result = (|| {
        file.write_all(data)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temp, path)
    })();
    if result.is_err() {
        fs::remove_file(temp)?;
    }
    result
}

impl Monitor {
    pub fn load(path: &Path) -> io::Result<Self> {
        let bytes = match fs::read(path) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Self::default()),
            other => other?,
        };
        let snapshot: Snapshot<Vec<Session>> = serde_json::from_slice(&bytes)?;
        if snapshot.version != 1 {
            return Err(io::Error::other("unsupported monitor snapshot"));
        }
        let mut monitor = Self::default();
        for s in snapshot.sessions {
            let root = s.parent_session_id.as_ref().unwrap_or(&s.session_id);
            let key = (
                s.agent,
                root.clone(),
                s.parent_session_id.as_ref().map(|_| s.session_id.clone()),
            );
            if monitor.sessions.insert(key, s).is_some() {
                return Err(io::Error::other("duplicate session"));
            }
        }
        Ok(monitor)
    }

    // All writers (including periodic cleanup) use the same sibling lock.
    pub fn update<T>(path: &Path, change: impl FnOnce(&mut Self) -> T) -> io::Result<T> {
        let lock = fs::File::options()
            .create(true)
            .truncate(false)
            .write(true)
            .open(path.with_extension("lock"))?;
        // `File::lock` needs a newer Rust than this project supports.
        fs4::fs_std::FileExt::lock_exclusive(&lock)?;
        let mut monitor = Self::load(path)?;
        let result = change(&mut monitor);
        let snapshot = Snapshot {
            version: 1,
            sessions: monitor.sessions().collect::<Vec<_>>(),
        };
        replace(path, &serde_json::to_vec(&snapshot)?)?;
        Ok(result)
    }
}
