//! Watches the session snapshot that the hook process writes. The thread sleeps without a
//! timer while monitoring is off.
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Condvar, Mutex, MutexGuard},
    time::{Duration, SystemTime},
};

/// Each check reads only the file metadata.
pub const INTERVAL: Duration = Duration::from_secs(3);

type Shared = Arc<(Mutex<bool>, Condvar)>;

pub struct Watcher(Shared);

fn lock(shared: &Shared) -> MutexGuard<'_, bool> {
    shared.0.lock().unwrap_or_else(|e| e.into_inner())
}

fn stamp(path: &Path) -> Option<(SystemTime, u64)> {
    let meta = std::fs::metadata(path).ok()?;
    Some((meta.modified().ok()?, meta.len()))
}

impl Watcher {
    pub fn start(
        path: PathBuf,
        interval: Duration,
        changed: impl Fn() + Send + 'static,
    ) -> std::io::Result<Self> {
        let shared = Shared::default();
        let state = Arc::clone(&shared);
        std::thread::Builder::new()
            .name("agent-sessions".into())
            .spawn(move || {
                loop {
                    let on = lock(&state);
                    drop(
                        state
                            .1
                            .wait_while(on, |on| !*on)
                            .unwrap_or_else(|e| e.into_inner()),
                    );
                    let mut last = stamp(&path);
                    loop {
                        let on = lock(&state);
                        let (on, _) = state
                            .1
                            .wait_timeout_while(on, interval, |on| *on)
                            .unwrap_or_else(|e| e.into_inner());
                        if !*on {
                            break;
                        }
                        drop(on);
                        let next = stamp(&path);
                        if next != last {
                            last = next;
                            changed();
                        }
                    }
                }
            })?;
        Ok(Self(shared))
    }

    pub fn set(&self, on: bool) {
        *lock(&self.0) = on;
        self.0.1.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn reports_changes_only_while_monitoring_is_on() {
        let path = std::env::temp_dir().join(format!("agent-watch-{}", uuid::Uuid::new_v4()));
        let (send, changes) = mpsc::channel();
        let watcher = Watcher::start(path.clone(), Duration::from_millis(20), move || {
            let _ = send.send(());
        })
        .unwrap();
        std::fs::write(&path, "1").unwrap();
        assert!(changes.recv_timeout(Duration::from_millis(200)).is_err());

        watcher.set(true);
        // The state at the start is the baseline.
        assert!(changes.recv_timeout(Duration::from_millis(200)).is_err());
        std::fs::write(&path, "22").unwrap();
        changes.recv_timeout(Duration::from_secs(20)).unwrap();

        watcher.set(false);
        std::thread::sleep(Duration::from_millis(100));
        while changes.try_recv().is_ok() {}
        std::fs::write(&path, "333").unwrap();
        assert!(changes.recv_timeout(Duration::from_millis(200)).is_err());
        std::fs::remove_file(path).unwrap();
    }
}
