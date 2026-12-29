//! Encrypted per-user 1Password Service Account configuration for Agent Browser.
//!
//! Stored in a dedicated table (`user_onepassword_config`) with domain-separated
//! ChaCha20-Poly1305 AAD (`op-connector:{user_id}`) — strictly isolated from
//! `vault_secrets` so `offdesk vault` CLI/Bot commands can NEVER list or exec
//! the 1Password Service Account token.

use offdesk_protocol::Secret;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::now_ms;
use super::vault::mask_secret;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CachedOnePasswordVault {
    pub id: String,
    pub name: String,
}

/// Safe metadata returned to Settings UI (never contains plaintext token).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OnePasswordConfigStatus {
    pub connected: bool,
    pub masked_preview: Option<String>,
    pub allowed_vaults: Vec<String>,
    pub allowed_machine_ids: Vec<String>,
    pub cached_vaults: Vec<CachedOnePasswordVault>,
    pub updated_at: Option<i64>,
}

/// Decrypted runtime credentials used exclusively by the Hub when dispatching
/// `AgentBrowserCommand::OnePasswordLogins` / `OnePasswordLogin` to an allowed Node.
pub struct OnePasswordRuntimeConfig {
    pub token: Secret,
    pub allowed_vaults: Vec<String>,
    pub allowed_machine_ids: Vec<String>,
}

fn aad_for(user_id: &str) -> Vec<u8> {
    format!("op-connector:{user_id}").into_bytes()
}

fn clean_string_list(items: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    for item in items {
        let trimmed = item.trim();
        if !trimmed.is_empty() && !out.iter().any(|existing: &String| existing == trimmed) {
            out.push(trimmed.to_string());
        }
    }
    out
}

pub fn get_status(conn: &Connection, user_id: &str) -> Result<OnePasswordConfigStatus, String> {
    let row = conn
        .query_row(
            "SELECT masked_preview, allowed_vaults_json, allowed_machine_ids_json,
                    cached_vaults_json, updated_at
             FROM user_onepassword_config
             WHERE user_id = ?1",
            params![user_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, i64>(4)?,
                ))
            },
        )
        .optional()
        .map_err(|e| format!("DB error: {e}"))?;

    let Some((masked_preview, vaults_json, machines_json, cached_json, updated_at)) = row else {
        return Ok(OnePasswordConfigStatus {
            connected: false,
            masked_preview: None,
            allowed_vaults: Vec::new(),
            allowed_machine_ids: Vec::new(),
            cached_vaults: Vec::new(),
            updated_at: None,
        });
    };

    Ok(OnePasswordConfigStatus {
        connected: true,
        masked_preview: Some(masked_preview),
        allowed_vaults: serde_json::from_str(&vaults_json).unwrap_or_default(),
        allowed_machine_ids: serde_json::from_str(&machines_json).unwrap_or_default(),
        cached_vaults: serde_json::from_str(&cached_json).unwrap_or_default(),
        updated_at: Some(updated_at),
    })
}

pub fn load_runtime_config(
    conn: &Connection,
    master_key: &[u8; 32],
    user_id: &str,
) -> Result<Option<OnePasswordRuntimeConfig>, String> {
    let row = conn
        .query_row(
            "SELECT token_enc, allowed_vaults_json, allowed_machine_ids_json
             FROM user_onepassword_config
             WHERE user_id = ?1",
            params![user_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            },
        )
        .optional()
        .map_err(|e| format!("DB error: {e}"))?;

    let Some((token_enc, vaults_json, machines_json)) = row else {
        return Ok(None);
    };

    let aad = aad_for(user_id);
    let plain_bytes = offdesk_secure::open_secret(master_key, &aad, &token_enc)
        .map_err(|e| format!("decrypt 1Password config failed: {e}"))?;
    let plain = std::str::from_utf8(&plain_bytes)
        .map_err(|_| "decrypted 1Password token is not valid UTF-8".to_string())?;
    let token = Secret::new(plain);

    Ok(Some(OnePasswordRuntimeConfig {
        token,
        allowed_vaults: serde_json::from_str(&vaults_json).unwrap_or_default(),
        allowed_machine_ids: serde_json::from_str(&machines_json).unwrap_or_default(),
    }))
}

pub fn upsert_config(
    conn: &Connection,
    master_key: &[u8; 32],
    user_id: &str,
    service_account_token: Option<&str>,
    allowed_vaults: Option<&[String]>,
    allowed_machine_ids: Option<&[String]>,
    cached_vaults: Option<&[CachedOnePasswordVault]>,
) -> Result<OnePasswordConfigStatus, String> {
    let now = now_ms();
    let existing = conn
        .query_row(
            "SELECT token_enc, masked_preview, allowed_vaults_json, allowed_machine_ids_json, cached_vaults_json, created_at
             FROM user_onepassword_config
             WHERE user_id = ?1",
            params![user_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, i64>(5)?,
                ))
            },
        )
        .optional()
        .map_err(|e| format!("DB error: {e}"))?;

    let (token_enc, masked_preview, created_at) = match service_account_token
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(raw_token) => {
            let aad = aad_for(user_id);
            let sealed = offdesk_secure::seal_secret(master_key, &aad, raw_token.as_bytes())
                .map_err(|e| format!("encrypt 1Password token failed: {e}"))?;
            let preview = mask_secret(raw_token);
            let created = existing.as_ref().map(|e| e.5).unwrap_or(now);
            (sealed, preview, created)
        }
        None => {
            let Some(prev) = existing.as_ref() else {
                return Err("service_account_token is required".to_string());
            };
            (prev.0.clone(), prev.1.clone(), prev.5)
        }
    };

    let next_vaults = match allowed_vaults {
        Some(list) => clean_string_list(list),
        None => existing
            .as_ref()
            .and_then(|e| serde_json::from_str(&e.2).ok())
            .unwrap_or_default(),
    };
    let next_machines = match allowed_machine_ids {
        Some(list) => clean_string_list(list),
        None => existing
            .as_ref()
            .and_then(|e| serde_json::from_str(&e.3).ok())
            .unwrap_or_default(),
    };
    let next_cached: Vec<CachedOnePasswordVault> = match cached_vaults {
        Some(list) => list.to_vec(),
        None => existing
            .as_ref()
            .and_then(|e| serde_json::from_str(&e.4).ok())
            .unwrap_or_default(),
    };

    let vaults_json =
        serde_json::to_string(&next_vaults).map_err(|e| format!("serialize error: {e}"))?;
    let machines_json =
        serde_json::to_string(&next_machines).map_err(|e| format!("serialize error: {e}"))?;
    let cached_json =
        serde_json::to_string(&next_cached).map_err(|e| format!("serialize error: {e}"))?;

    conn.execute(
        "INSERT INTO user_onepassword_config
            (user_id, token_enc, masked_preview, allowed_vaults_json, allowed_machine_ids_json,
             cached_vaults_json, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(user_id) DO UPDATE SET
            token_enc = excluded.token_enc,
            masked_preview = excluded.masked_preview,
            allowed_vaults_json = excluded.allowed_vaults_json,
            allowed_machine_ids_json = excluded.allowed_machine_ids_json,
            cached_vaults_json = excluded.cached_vaults_json,
            updated_at = excluded.updated_at",
        params![
            user_id,
            token_enc,
            masked_preview,
            vaults_json,
            machines_json,
            cached_json,
            created_at,
            now
        ],
    )
    .map_err(|e| format!("DB error: {e}"))?;

    Ok(OnePasswordConfigStatus {
        connected: true,
        masked_preview: Some(masked_preview),
        allowed_vaults: next_vaults,
        allowed_machine_ids: next_machines,
        cached_vaults: next_cached,
        updated_at: Some(now),
    })
}

pub fn update_cached_vaults(
    conn: &Connection,
    user_id: &str,
    cached_vaults: &[CachedOnePasswordVault],
) -> Result<(), String> {
    let cached_json =
        serde_json::to_string(cached_vaults).map_err(|e| format!("serialize error: {e}"))?;
    conn.execute(
        "UPDATE user_onepassword_config SET cached_vaults_json = ?1, updated_at = ?2 WHERE user_id = ?3",
        params![cached_json, now_ms(), user_id],
    )
    .map_err(|e| format!("DB error: {e}"))?;
    Ok(())
}

pub fn delete_config(conn: &Connection, user_id: &str) -> Result<bool, String> {
    let changed = conn
        .execute(
            "DELETE FROM user_onepassword_config WHERE user_id = ?1",
            params![user_id],
        )
        .map_err(|e| format!("DB error: {e}"))?;
    Ok(changed > 0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::vault::derive_vault_key;

    fn test_db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE users (id TEXT PRIMARY KEY);
             INSERT INTO users (id) VALUES ('u1'), ('u2');
             CREATE TABLE user_onepassword_config (
                 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                 token_enc TEXT NOT NULL,
                 masked_preview TEXT NOT NULL,
                 allowed_vaults_json TEXT NOT NULL DEFAULT '[]',
                 allowed_machine_ids_json TEXT NOT NULL DEFAULT '[]',
                 cached_vaults_json TEXT NOT NULL DEFAULT '[]',
                 created_at INTEGER NOT NULL,
                 updated_at INTEGER NOT NULL
             );",
        )
        .unwrap();
        conn
    }

    #[test]
    fn roundtrip_and_aad_isolation() {
        let conn = test_db();
        let key = derive_vault_key("test-secret");
        let empty = get_status(&conn, "u1").unwrap();
        assert!(!empty.connected);

        let saved = upsert_config(
            &conn,
            &key,
            "u1",
            Some("ops_eyJhbGciOiJFUzI1NiJ9_secret_tail99"),
            Some(&["Shared with Offdesk".to_string()]),
            Some(&["m-linux".to_string()]),
            Some(&[CachedOnePasswordVault {
                id: "v1".to_string(),
                name: "Shared with Offdesk".to_string(),
            }]),
        )
        .unwrap();
        assert!(saved.connected);
        assert_eq!(saved.masked_preview.as_deref(), Some("ops_••••il99"));
        assert_eq!(saved.allowed_vaults, vec!["Shared with Offdesk"]);
        assert_eq!(saved.allowed_machine_ids, vec!["m-linux"]);

        // Updating policy without resending token preserves encrypted token.
        let updated = upsert_config(
            &conn,
            &key,
            "u1",
            None,
            Some(&["Shared with Offdesk".to_string(), "Staging".to_string()]),
            None,
            None,
        )
        .unwrap();
        assert_eq!(updated.allowed_vaults.len(), 2);

        let runtime = load_runtime_config(&conn, &key, "u1").unwrap().unwrap();
        assert_eq!(
            runtime.token.expose(),
            "ops_eyJhbGciOiJFUzI1NiJ9_secret_tail99"
        );
        assert!(load_runtime_config(&conn, &key, "u2").unwrap().is_none());

        // Deleting wipes config completely.
        assert!(delete_config(&conn, "u1").unwrap());
        assert!(!get_status(&conn, "u1").unwrap().connected);
    }
}
