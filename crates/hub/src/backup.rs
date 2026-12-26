//! `offdesk-hub backup <path>`: a consistent copy of the database, taken while
//! the hub keeps using it.

use std::fs::{self, OpenOptions};
use std::io::ErrorKind;
use std::path::Path;
use std::time::Duration;

use rusqlite::{Connection, OpenFlags};

/// Copies `database` to `target` and returns the copy's size. The copy is made
/// beside the target and moved into place only once complete.
pub fn backup(database: &Path, target: &Path) -> Result<u64, String> {
    if !database.is_file() {
        return Err(format!("no database at {}", database.display()));
    }
    let exists = || format!("{} already exists", target.display());
    if target.symlink_metadata().is_ok() {
        return Err(exists());
    }
    let name = target
        .file_name()
        .ok_or_else(|| format!("{} is not a file path", target.display()))?;
    let mut partial_name = name.to_os_string();
    partial_name.push(format!(".partial-{}", uuid::Uuid::new_v4()));
    let partial = target.with_file_name(partial_name);

    // Created empty first so that it is never readable by others: the
    // database holds credentials. VACUUM INTO accepts an empty file.
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options
        .open(&partial)
        .map_err(|e| format!("could not create {}: {e}", partial.display()))?;

    let result = copy_into(database, &partial).and_then(|size| {
        // Unlike rename, a hard link never replaces a file that appeared
        // meanwhile. Not every filesystem has them.
        match fs::hard_link(&partial, target) {
            Ok(()) => Ok(size),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => Err(exists()),
            Err(_) => fs::rename(&partial, target)
                .map(|()| size)
                .map_err(|e| format!("could not write {}: {e}", target.display())),
        }
    });
    let _ = fs::remove_file(&partial);
    result
}

/// A copy of the database as it was before its rows got task ids (`db::task_ids`), kept beside
/// it: the first start of a hub that adds them. That only adds columns, so a copy that can't be
/// made (a full disk) is no reason not to start.
pub fn before_task_ids(conn: &Connection, database: &Path) {
    let is_there = |name: &str| {
        conn.query_row("SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)", [name], |r| {
            r.get::<_, bool>(0)
        })
        .unwrap_or(false)
    };
    if !is_there("bot_work_items") || is_there("task_refs") {
        return;
    }
    let target = database.with_extension("before-task-ids.db");
    if target.exists() {
        return;
    }
    match backup(database, &target) {
        Ok(_) => tracing::info!("kept a copy of the database from before task ids at {}", target.display()),
        Err(error) => tracing::warn!("could not copy the database before adding task ids: {error}"),
    }
}

fn copy_into(database: &Path, partial: &Path) -> Result<u64, String> {
    let partial_str = partial.to_str().ok_or("the target path is not valid UTF-8")?;
    // Read-only: never creates, migrates or checkpoints the source.
    let source = Connection::open_with_flags(database, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| format!("could not open {}: {e}", database.display()))?;
    source
        .busy_timeout(Duration::from_secs(5))
        .map_err(|e| e.to_string())?;
    source
        .execute("VACUUM INTO ?1", [partial_str])
        .map_err(|e| format!("backup failed: {e}"))?;
    let file = OpenOptions::new()
        .write(true)
        .open(partial)
        .map_err(|e| e.to_string())?;
    file.sync_all().map_err(|e| e.to_string())?;
    Ok(file.metadata().map_err(|e| e.to_string())?.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("offdesk-hub-backup-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn copies_uncheckpointed_rows_while_the_database_is_in_use() {
        let dir = temp_dir();
        let database = dir.join("hub.db");
        let live = Connection::open(&database).unwrap();
        live.execute_batch(
            "PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;
             CREATE TABLE t (x); INSERT INTO t VALUES (1), (2), (3);",
        )
        .unwrap();
        let main_before = fs::read(&database).unwrap();
        let wal_before = fs::read(dir.join("hub.db-wal")).unwrap();
        assert!(!wal_before.is_empty());

        let target = dir.join("copy.db");
        let size = backup(&database, &target).unwrap();

        assert_eq!(size, fs::metadata(&target).unwrap().len());
        assert_eq!(fs::read(&database).unwrap(), main_before);
        assert_eq!(fs::read(dir.join("hub.db-wal")).unwrap(), wal_before);
        let copy = Connection::open(&target).unwrap();
        let rows: i64 = copy.query_row("SELECT count(*) FROM t", [], |r| r.get(0)).unwrap();
        assert_eq!(rows, 3);
        let check: String = copy.query_row("PRAGMA integrity_check", [], |r| r.get(0)).unwrap();
        assert_eq!(check, "ok");
        assert!(!names(&dir).iter().any(|name| name.contains("partial")));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&target).unwrap().permissions().mode() & 0o777, 0o600);
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn refuses_an_existing_target() {
        let dir = temp_dir();
        let database = dir.join("hub.db");
        Connection::open(&database).unwrap().execute_batch("CREATE TABLE t (x);").unwrap();
        let target = dir.join("copy.db");
        fs::write(&target, "keep me").unwrap();

        assert!(backup(&database, &target).unwrap_err().contains("already exists"));
        assert_eq!(fs::read_to_string(&target).unwrap(), "keep me");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_missing_or_broken_source_leaves_nothing_behind() {
        let dir = temp_dir();
        let database = dir.join("hub.db");
        let target = dir.join("copy.db");

        assert!(backup(&database, &target).is_err());
        assert!(names(&dir).is_empty());

        fs::write(&database, "not a database ".repeat(100)).unwrap();
        assert!(backup(&database, &target).is_err());
        assert_eq!(names(&dir), ["hub.db"]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_database_is_copied_once_before_it_gets_task_ids() {
        let dir = temp_dir();
        let database = dir.join("hub.db");
        let copy = dir.join("hub.before-task-ids.db");
        let conn = Connection::open(&database).unwrap();
        before_task_ids(&conn, &database);
        assert!(!copy.exists(), "a new hub has nothing to keep");
        conn.execute_batch("CREATE TABLE bot_work_items (id TEXT); INSERT INTO bot_work_items VALUES ('a');").unwrap();
        before_task_ids(&conn, &database);
        let kept = || Connection::open(&copy).unwrap().query_row("SELECT count(*) FROM bot_work_items", [], |r| r.get::<_, i64>(0)).unwrap();
        assert_eq!(kept(), 1);
        conn.execute_batch("INSERT INTO bot_work_items VALUES ('b');").unwrap();
        before_task_ids(&conn, &database);
        assert_eq!(kept(), 1, "the first copy stays as it was");
        fs::remove_file(&copy).unwrap();
        conn.execute_batch("CREATE TABLE task_refs (ref TEXT);").unwrap();
        before_task_ids(&conn, &database);
        assert!(!copy.exists(), "it has them already");
        drop(conn);
        fs::remove_dir_all(dir).unwrap();
    }
}
