//! One change made of several writes: all of it happens, or none.

use std::ops::Deref;

use rusqlite::Connection;

/// Takes the database for writing right away. A transaction that reads first and writes later
/// fails with "database is locked" when another connection wrote in between, whatever the busy
/// timeout. Inside another one it is a part of that, so changes can be made of changes.
pub struct WriteTx<'a> {
    conn: &'a Connection,
    nested: bool,
    open: bool,
}

impl<'a> WriteTx<'a> {
    pub fn begin(conn: &'a Connection) -> rusqlite::Result<Self> {
        let nested = !conn.is_autocommit();
        conn.execute_batch(if nested { "SAVEPOINT write_tx" } else { "BEGIN IMMEDIATE" })?;
        Ok(Self { conn, nested, open: true })
    }

    pub fn commit(mut self) -> rusqlite::Result<()> {
        self.conn.execute_batch(if self.nested { "RELEASE write_tx" } else { "COMMIT" })?;
        self.open = false;
        Ok(())
    }
}

impl Deref for WriteTx<'_> {
    type Target = Connection;
    fn deref(&self) -> &Connection {
        self.conn
    }
}

impl Drop for WriteTx<'_> {
    fn drop(&mut self) {
        // Some errors end the whole transaction by themselves: nothing is left to undo then
        if self.open && !self.conn.is_autocommit() {
            let undo = if self.nested { "ROLLBACK TO write_tx; RELEASE write_tx" } else { "ROLLBACK" };
            if let Err(error) = self.conn.execute_batch(undo) {
                tracing::warn!("could not roll back: {error}");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn count(conn: &Connection) -> i64 {
        conn.query_row("SELECT COUNT(*) FROM t", [], |r| r.get(0)).unwrap()
    }

    #[test]
    fn all_of_it_or_none() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE t (n)").unwrap();
        let add = |keep: bool| {
            let tx = WriteTx::begin(&conn).unwrap();
            tx.execute("INSERT INTO t VALUES (1)", []).unwrap();
            if keep {
                tx.commit().unwrap();
            }
        };
        add(true);
        add(false);
        assert_eq!(count(&conn), 1);

        let outer = WriteTx::begin(&conn).unwrap();
        add(true);
        add(false);
        assert_eq!(count(&conn), 2);
        drop(outer);
        assert_eq!(count(&conn), 1);
        assert!(conn.is_autocommit());
    }

    #[test]
    fn reading_first_still_waits_for_another_writer() {
        let dir = std::env::temp_dir().join(format!("offdesk-write-tx-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let open = || {
            let conn = Connection::open(dir.join("t.db")).unwrap();
            conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; CREATE TABLE IF NOT EXISTS t (n)").unwrap();
            conn
        };
        drop(open());
        let work = || {
            let conn = open();
            for _ in 0..40 {
                let tx = WriteTx::begin(&conn).unwrap();
                let n = count(&tx);
                tx.execute("INSERT INTO t VALUES (?1)", [n]).unwrap();
                tx.commit().unwrap();
            }
        };
        std::thread::scope(|s| (0..4).for_each(|_| drop(s.spawn(work))));
        let all = count(&open());
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(all, 160);
    }
}
