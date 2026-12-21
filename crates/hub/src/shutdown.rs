//! Stopping on SIGTERM/SIGINT: quickly, with the database left tidy. A deploy
//! waits on this, and open WebSockets never drain by themselves.

use std::future::Future;
use std::sync::Arc;
use std::time::Duration;

use rusqlite::{Connection, OpenFlags};

use crate::machine_manager::MachineManager;

/// The process exits by this long after the signal, whatever is still busy.
const DEADLINE: Duration = Duration::from_secs(2);
const TASK_TIMEOUT: Duration = Duration::from_millis(500);
const CHECKPOINT_BUSY_TIMEOUT: Duration = Duration::from_millis(500);

/// Installs the handlers now; the returned future resolves on the first signal.
#[cfg(unix)]
pub fn signal() -> impl Future<Output = ()> {
    use tokio::signal::unix::{signal, SignalKind};
    let mut terminate = signal(SignalKind::terminate()).expect("Failed to handle SIGTERM");
    let mut interrupt = signal(SignalKind::interrupt()).expect("Failed to handle SIGINT");
    async move {
        tokio::select! {
            _ = terminate.recv() => {}
            _ = interrupt.recv() => {}
        }
    }
}

#[cfg(not(unix))]
pub fn signal() -> impl Future<Output = ()> {
    async {
        if tokio::signal::ctrl_c().await.is_err() {
            std::future::pending::<()>().await;
        }
    }
}

/// A hub that was told to stop and still has to put its state away.
pub struct Stopped {
    manager: Arc<MachineManager>,
    database: String,
}

impl Stopped {
    pub fn new(manager: Arc<MachineManager>, database: String) -> Self {
        tracing::info!("Shutting down");
        std::thread::spawn(|| {
            std::thread::sleep(DEADLINE);
            tracing::warn!("Shutdown took too long; exiting now");
            std::process::exit(0);
        });
        Self { manager, database }
    }

    /// Must be called outside the runtime. Ending the runtime first cancels
    /// the connection tasks, which outlive the serve futures, so nothing
    /// writes after the flush.
    pub fn finish(self, runtime: tokio::runtime::Runtime) {
        runtime.shutdown_timeout(TASK_TIMEOUT);
        self.manager.flush_event_seq();
        if let Err(error) = checkpoint(&self.database) {
            tracing::warn!("Could not checkpoint the database: {error}");
        }
    }
}

thread_local! {
    /// When the checkpoint on this thread stops waiting for other connections.
    static CHECKPOINT_GIVE_UP_AT: std::cell::Cell<Option<std::time::Instant>> = const { std::cell::Cell::new(None) };
}

/// Busy handler for the checkpoint: keep retrying until `CHECKPOINT_GIVE_UP_AT`. A plain
/// `busy_timeout` restarts for every lock a TRUNCATE checkpoint waits on (the writer lock,
/// each reader, the truncate), so one reader held it up for about 2 s: the whole deadline.
fn checkpoint_busy(_retries: i32) -> bool {
    let until = CHECKPOINT_GIVE_UP_AT.with(|at| at.get());
    match until {
        Some(until) if std::time::Instant::now() < until => {
            std::thread::sleep(Duration::from_millis(5));
            true
        }
        _ => false,
    }
}

/// Best effort: a reader in another process (a backup) delays it by at most
/// `CHECKPOINT_BUSY_TIMEOUT` in all.
fn checkpoint(database: &str) -> rusqlite::Result<()> {
    let conn = Connection::open_with_flags(database, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    CHECKPOINT_GIVE_UP_AT.with(|at| at.set(Some(std::time::Instant::now() + CHECKPOINT_BUSY_TIMEOUT)));
    conn.busy_handler(Some(checkpoint_busy))?;
    let result = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |row| row.get::<_, i64>(0));
    CHECKPOINT_GIVE_UP_AT.with(|at| at.set(None));
    let busy = result?;
    if busy != 0 {
        tracing::warn!("The database was in use; its WAL was not fully checkpointed");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checkpoint_empties_the_wal_and_gives_up_quickly_behind_a_reader() {
        let dir = std::env::temp_dir().join(format!("offdesk-hub-checkpoint-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let database = dir.join("hub.db");
        let path = database.to_str().unwrap();
        let wal = dir.join("hub.db-wal");
        let writer = Connection::open(&database).unwrap();
        writer
            .execute_batch("PRAGMA journal_mode = WAL; CREATE TABLE t (x); INSERT INTO t VALUES (1);")
            .unwrap();

        let reader = Connection::open(&database).unwrap();
        reader.execute_batch("BEGIN; SELECT * FROM t;").unwrap();
        writer.execute_batch("INSERT INTO t VALUES (2);").unwrap();
        let started = std::time::Instant::now();
        checkpoint(path).unwrap();
        // The busy wait is bounded in total, not per lock, so this stays well inside the deadline
        assert!(started.elapsed() < CHECKPOINT_BUSY_TIMEOUT * 2, "{:?}", started.elapsed());
        assert!(std::fs::metadata(&wal).unwrap().len() > 0);

        reader.execute_batch("COMMIT;").unwrap();
        checkpoint(path).unwrap();
        assert_eq!(std::fs::metadata(&wal).unwrap().len(), 0);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
