use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use rusqlite::Connection;
use sha2::{Digest, Sha256};

static TMP_NONCE: AtomicU64 = AtomicU64::new(0);

/// Thread-safe, content-addressed on-disk object store.
///
/// Objects are sharded by the first two lowercase hex characters of their
/// SHA-256 digest: `<root>/<sha256[0..2]>/<sha256>`.
#[derive(Debug, Clone)]
pub struct CasStore {
    root: PathBuf,
}

/// Returns true iff `s` is a strict 64-character lowercase hexadecimal SHA-256 digest.
pub fn is_valid_sha256(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// Compute the lowercase hex SHA-256 digest of `bytes`.
pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

/// Derive the CAS root directory (`<db_dir>/cas`) from a SQLite database path.
/// Returns `None` for in-memory or temporary database paths.
pub fn cas_dir_for_db_path(db_path: &str) -> Option<PathBuf> {
    let trimmed = db_path.trim();
    if trimmed.is_empty() || trimmed == ":memory:" || trimmed.starts_with("file::memory:") {
        return None;
    }
    let path = Path::new(trimmed);
    let parent = match path.parent() {
        Some(p) if !p.as_os_str().is_empty() => p.to_path_buf(),
        Some(_) => PathBuf::from("."),
        None => return None,
    };
    Some(parent.join("cas"))
}

/// Derive the CAS root directory (`<db_dir>/cas`) for an open SQLite connection
/// by inspecting `PRAGMA database_list` for the `main` database file.
/// Returns `None` for `:memory:` and temporary databases.
pub fn cas_dir_for_connection(conn: &Connection) -> Option<PathBuf> {
    let mut stmt = conn.prepare("PRAGMA database_list").ok()?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?.unwrap_or_default(),
            ))
        })
        .ok()?;
    for row in rows.flatten() {
        let (name, file) = row;
        if name == "main" {
            return cas_dir_for_db_path(&file);
        }
    }
    None
}

impl CasStore {
    /// Create a new CAS store rooted at `root`.
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    /// Derive a `CasStore` rooted at `<db_dir>/cas` from an open SQLite connection.
    /// Returns `None` for `:memory:` or temporary SQLite databases.
    pub fn for_connection(conn: &Connection) -> Option<Self> {
        cas_dir_for_connection(conn).map(Self::new)
    }

    /// Return the root directory of this CAS store.
    pub fn root(&self) -> &Path {
        &self.root
    }

    fn object_path(&self, sha256: &str) -> io::Result<PathBuf> {
        if !is_valid_sha256(sha256) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "invalid sha256 hex digest",
            ));
        }
        Ok(self.root.join(&sha256[..2]).join(sha256))
    }

    /// Store `bytes` in the CAS and return its lowercase 64-char SHA-256 hex digest.
    ///
    /// If the object already exists on disk, skips writing (instant deduplication).
    /// Otherwise writes to a unique temporary file in the shard directory and
    /// atomically renames it into place.
    pub fn put(&self, bytes: &[u8]) -> io::Result<String> {
        let sha256 = sha256_hex(bytes);
        let target = self.object_path(&sha256)?;
        if target.is_file() {
            return Ok(sha256);
        }

        let shard_dir = target
            .parent()
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "invalid cas shard dir"))?;
        fs::create_dir_all(shard_dir)?;

        let pid = std::process::id();
        let (mut file, tmp_path) = loop {
            let nonce = TMP_NONCE.fetch_add(1, Ordering::Relaxed);
            let candidate = shard_dir.join(format!(".tmp.{pid}.{nonce}"));
            match OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&candidate)
            {
                Ok(f) => break (f, candidate),
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(e),
            }
        };

        if let Err(err) = file.write_all(bytes).and_then(|()| file.flush()) {
            drop(file);
            let _ = fs::remove_file(&tmp_path);
            return Err(err);
        }
        drop(file);

        if let Err(err) = fs::rename(&tmp_path, &target) {
            let _ = fs::remove_file(&tmp_path);
            // If another concurrent writer won the race, the content-addressed
            // object is already safely in place.
            if target.is_file() {
                return Ok(sha256);
            }
            return Err(err);
        }

        Ok(sha256)
    }

    /// Read the object identified by `sha256`.
    ///
    /// Returns `Err(InvalidInput)` if `sha256` is not a valid 64-char lowercase hex
    /// digest, `Ok(None)` if the object does not exist, and `Ok(Some(bytes))` if found.
    pub fn get(&self, sha256: &str) -> io::Result<Option<Vec<u8>>> {
        let path = self.object_path(sha256)?;
        match fs::read(&path) {
            Ok(bytes) => Ok(Some(bytes)),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e),
        }
    }

    /// Return true iff `sha256` is a valid digest and the object exists on disk.
    pub fn exists(&self, sha256: &str) -> bool {
        self.object_path(sha256)
            .map(|p| p.is_file())
            .unwrap_or(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Barrier};

    fn temp_cas_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "offdesk-hub-cas-{label}-{}",
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn put_get_round_trip_and_missing_key() {
        let dir = temp_cas_dir("roundtrip");
        let store = CasStore::new(dir.join("cas"));

        let payload = b"hello content-addressed storage!";
        let digest = store.put(payload).unwrap();
        assert!(is_valid_sha256(&digest));
        assert_eq!(digest, sha256_hex(payload));
        assert!(store.exists(&digest));

        // Verify shard layout: <cas_root>/<first-2-hex>/<full-sha256-hex>
        let expected_path = dir.join("cas").join(&digest[..2]).join(&digest);
        assert!(expected_path.is_file());

        let loaded = store.get(&digest).unwrap().expect("object should exist");
        assert_eq!(loaded, payload);

        let missing = "0".repeat(64);
        assert!(!store.exists(&missing));
        assert_eq!(store.get(&missing).unwrap(), None);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn deduplication_skips_rewrite() {
        let dir = temp_cas_dir("dedup");
        let store = CasStore::new(dir.join("cas"));

        let payload = b"duplicate blob payload";
        let d1 = store.put(payload).unwrap();
        let obj_path = dir.join("cas").join(&d1[..2]).join(&d1);
        let meta1 = fs::metadata(&obj_path).unwrap();

        let d2 = store.put(payload).unwrap();
        assert_eq!(d1, d2);
        let meta2 = fs::metadata(&obj_path).unwrap();

        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            assert_eq!(
                meta1.ino(),
                meta2.ino(),
                "second put of identical bytes must skip rewriting the object"
            );
        }
        let _ = (meta1, meta2);

        let shard_entries: Vec<_> = fs::read_dir(dir.join("cas").join(&d1[..2]))
            .unwrap()
            .collect();
        assert_eq!(shard_entries.len(), 1);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_path_traversal_and_invalid_hex() {
        let dir = temp_cas_dir("traversal");
        let store = CasStore::new(dir.join("cas"));

        let slash_64 = format!("{}/{}", "a".repeat(2), "a".repeat(61));
        let nul_64 = format!("{}\0{}", "a".repeat(31), "b".repeat(32));
        let upper_64 = "A".repeat(64);
        let non_hex_64 = "g".repeat(64);
        let too_long = "a".repeat(65);
        let dotdot_64 = format!("..{}", "a".repeat(62));

        let invalid_keys = [
            "",
            "deadbeef",
            "../etc/passwd",
            "../../secret",
            slash_64.as_str(),
            nul_64.as_str(),
            upper_64.as_str(),
            non_hex_64.as_str(),
            too_long.as_str(),
            dotdot_64.as_str(),
        ];

        for bad in invalid_keys {
            let err = store.get(bad).expect_err(&format!("must reject {bad:?}"));
            assert_eq!(err.kind(), io::ErrorKind::InvalidInput);
            assert!(!store.exists(bad));
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn concurrent_puts_of_identical_content_succeed_cleanly() {
        let dir = temp_cas_dir("concurrent");
        let store = Arc::new(CasStore::new(dir.join("cas")));
        let payload = Arc::new(vec![0xABu8; 128 * 1024]);
        let expected_hash = sha256_hex(&payload);

        let threads = 16;
        let barrier = Arc::new(Barrier::new(threads));
        let mut handles = Vec::with_capacity(threads);

        for _ in 0..threads {
            let s = Arc::clone(&store);
            let p = Arc::clone(&payload);
            let b = Arc::clone(&barrier);
            handles.push(std::thread::spawn(move || {
                b.wait();
                s.put(&p).unwrap()
            }));
        }

        for h in handles {
            assert_eq!(h.join().unwrap(), expected_hash);
        }

        let read_back = store.get(&expected_hash).unwrap().unwrap();
        assert_eq!(read_back, *payload);

        // Verify no orphan .tmp files remain in the shard directory.
        let shard_entries: Vec<_> = fs::read_dir(dir.join("cas").join(&expected_hash[..2]))
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(shard_entries, vec![expected_hash]);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn for_connection_derives_cas_dir_for_file_db_and_none_for_memory() {
        let mem = Connection::open_in_memory().unwrap();
        assert!(CasStore::for_connection(&mem).is_none());

        let dir = temp_cas_dir("conn");
        let db_path = dir.join("hub.db");
        let conn = Connection::open(&db_path).unwrap();
        let cas = CasStore::for_connection(&conn).expect("file-backed DB should have CAS");
        assert_eq!(cas.root(), dir.join("cas"));

        drop(conn);
        let _ = fs::remove_dir_all(&dir);
    }
}
