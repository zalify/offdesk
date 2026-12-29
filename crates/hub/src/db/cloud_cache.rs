//! What the apps last read from Cloud (a task list, the lists themselves), kept per person so
//! every device paired to this Hub opens with it and asks Cloud only what changed since.
//! A copy and nothing more: Cloud stays the place the data lives, and signing out drops it.

use rusqlite::{params, Connection};
use serde::Serialize;

use super::now_ms;

/// A kept answer: `etag` is the tag Cloud gave it ("" when the app changed it since).
#[derive(Debug, Serialize, PartialEq)]
pub struct CloudCacheEntry {
    pub key: String,
    pub etag: String,
    pub body: String,
    pub updated_at: i64,
}

pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS cloud_cache (
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            key TEXT NOT NULL,
            etag TEXT NOT NULL DEFAULT '',
            body TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (user_id, key)
        );",
    )
}

pub fn list(conn: &Connection, user_id: &str) -> rusqlite::Result<Vec<CloudCacheEntry>> {
    let mut stmt = conn.prepare(
        "SELECT key, etag, body, updated_at FROM cloud_cache WHERE user_id = ?1 ORDER BY key",
    )?;
    let rows = stmt.query_map(params![user_id], |row| {
        Ok(CloudCacheEntry {
            key: row.get(0)?,
            etag: row.get(1)?,
            body: row.get(2)?,
            updated_at: row.get(3)?,
        })
    })?;
    rows.collect()
}

pub fn put(
    conn: &Connection,
    user_id: &str,
    key: &str,
    etag: &str,
    body: &str,
) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO cloud_cache (user_id, key, etag, body, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(user_id, key) DO UPDATE SET etag = excluded.etag, body = excluded.body,
           updated_at = excluded.updated_at",
        params![user_id, key, etag, body, now_ms()],
    )?;
    Ok(())
}

pub fn remove(conn: &Connection, user_id: &str, key: &str) -> rusqlite::Result<()> {
    conn.execute(
        "DELETE FROM cloud_cache WHERE user_id = ?1 AND key = ?2",
        params![user_id, key],
    )?;
    Ok(())
}

/// Everything kept for the person: they signed out of Cloud.
pub fn clear(conn: &Connection, user_id: &str) -> rusqlite::Result<()> {
    conn.execute(
        "DELETE FROM cloud_cache WHERE user_id = ?1",
        params![user_id],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use rusqlite::Connection;

    use super::*;

    #[test]
    fn keeps_each_persons_copy_apart_and_drops_it_on_sign_out() {
        let conn = Connection::open_in_memory().unwrap();
        crate::db::init_db(&conn).unwrap();
        for id in ["user-a", "user-b"] {
            crate::db::users::create_user(&conn, id, "test", id, id, None, "user").unwrap();
        }

        put(&conn, "user-a", "tasks:personal", "W/\"1\"", "[1]").unwrap();
        put(&conn, "user-a", "lists", "", "[]").unwrap();
        put(&conn, "user-b", "tasks:personal", "W/\"9\"", "[9]").unwrap();
        // The same list read again replaces what was kept
        put(&conn, "user-a", "tasks:personal", "W/\"2\"", "[2]").unwrap();

        let mine = list(&conn, "user-a").unwrap();
        assert_eq!(
            mine.iter()
                .map(|e| (e.key.as_str(), e.etag.as_str(), e.body.as_str()))
                .collect::<Vec<_>>(),
            vec![("lists", "", "[]"), ("tasks:personal", "W/\"2\"", "[2]")]
        );

        remove(&conn, "user-a", "lists").unwrap();
        assert_eq!(list(&conn, "user-a").unwrap().len(), 1);
        clear(&conn, "user-a").unwrap();
        assert!(list(&conn, "user-a").unwrap().is_empty());
        assert_eq!(list(&conn, "user-b").unwrap().len(), 1);
    }
}
