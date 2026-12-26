//! Lightweight `kitik` CLI auth status & device-code onboarding helpers for
//! embedded per-member sandboxes (zero LLM token cost).

use std::collections::HashMap;
use std::fs::{File, OpenOptions};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::Duration;

use offdesk_protocol::MachineToHub;
use serde_json::Value;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::{mpsc, oneshot};

const DEVICE_CODE_CAPTURE_TIMEOUT: Duration = Duration::from_secs(15);
const LOGIN_REAPER_TIMEOUT: Duration = Duration::from_secs(6 * 60);
const KITIK_AUTH_LOCK_FILENAME: &str = ".kitik-auth.lock";

struct PathLock {
    locked: Mutex<bool>,
    cvar: Condvar,
}

fn in_process_kitik_locks() -> &'static Mutex<HashMap<PathBuf, Arc<PathLock>>> {
    static MAP: OnceLock<Mutex<HashMap<PathBuf, Arc<PathLock>>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

struct InProcessPathGuard {
    lock: Arc<PathLock>,
}

impl InProcessPathGuard {
    fn acquire(key: &Path) -> Self {
        let lock = {
            let mut map = in_process_kitik_locks()
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            map.entry(key.to_path_buf())
                .or_insert_with(|| {
                    Arc::new(PathLock {
                        locked: Mutex::new(false),
                        cvar: Condvar::new(),
                    })
                })
                .clone()
        };
        let mut held = lock.locked.lock().unwrap_or_else(|e| e.into_inner());
        while *held {
            held = lock.cvar.wait(held).unwrap_or_else(|e| e.into_inner());
        }
        *held = true;
        drop(held);
        Self { lock }
    }
}

impl Drop for InProcessPathGuard {
    fn drop(&mut self) {
        let mut held = self.lock.locked.lock().unwrap_or_else(|e| e.into_inner());
        *held = false;
        self.lock.cvar.notify_one();
    }
}

/// Return the canonical per-member `kitik` auth serialization lock file path:
/// `<kitik_config_dir>/.kitik-auth.lock`.
pub fn kitik_auth_lock_path(kitik_config_dir: &Path) -> PathBuf {
    kitik_config_dir.join(KITIK_AUTH_LOCK_FILENAME)
}

/// Exclusive in-process + cross-process (`flock`) guard serializing reads,
/// writes, and rotating OAuth token refreshes against `<kitik_config_dir>`.
///
/// Field drop order matters: the OS file lock is unlocked and closed BEFORE
/// releasing the in-process mutex guard.
pub struct KitikAuthLockGuard {
    file: Option<File>,
    _in_process: InProcessPathGuard,
}

impl Drop for KitikAuthLockGuard {
    fn drop(&mut self) {
        if let Some(file) = self.file.take() {
            release_file_lock(&file);
            drop(file);
        }
    }
}

#[cfg(unix)]
fn acquire_file_lock(file: &File) -> Result<(), String> {
    use std::os::unix::io::AsRawFd;
    let fd = file.as_raw_fd();
    loop {
        let rc = unsafe { libc::flock(fd, libc::LOCK_EX) };
        if rc == 0 {
            return Ok(());
        }
        let err = std::io::Error::last_os_error();
        if err.kind() == std::io::ErrorKind::Interrupted {
            continue;
        }
        return Err(format!("failed to acquire kitik auth flock: {err}"));
    }
}

#[cfg(unix)]
fn release_file_lock(file: &File) {
    use std::os::unix::io::AsRawFd;
    let fd = file.as_raw_fd();
    loop {
        let rc = unsafe { libc::flock(fd, libc::LOCK_UN) };
        if rc == 0 {
            return;
        }
        let err = std::io::Error::last_os_error();
        if err.kind() != std::io::ErrorKind::Interrupted {
            return;
        }
    }
}

#[cfg(not(unix))]
fn acquire_file_lock(file: &File) -> Result<(), String> {
    file.lock()
        .map_err(|e| format!("failed to acquire kitik auth file lock: {e}"))
}

#[cfg(not(unix))]
fn release_file_lock(file: &File) {
    let _ = file.unlock();
}

/// Acquire an exclusive in-process + cross-process lock on
/// `<kitik_config_dir>/.kitik-auth.lock`.
///
/// Ensures `<kitik_config_dir>` exists with mode `0700` (on Unix) and opens/creates
/// `.kitik-auth.lock` with mode `0600` (on Unix).
pub fn lock_member_kitik_auth(kitik_config_dir: &Path) -> Result<KitikAuthLockGuard, String> {
    ensure_dir_0700(kitik_config_dir)?;
    let canonical_dir = std::fs::canonicalize(kitik_config_dir)
        .unwrap_or_else(|_| kitik_config_dir.to_path_buf());
    let lock_path = kitik_auth_lock_path(&canonical_dir);
    let in_process = InProcessPathGuard::acquire(&lock_path);

    let mut opts = OpenOptions::new();
    opts.read(true).write(true).create(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let file = opts
        .open(&lock_path)
        .map_err(|e| format!("failed to open kitik auth lock {}: {e}", lock_path.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&lock_path, std::fs::Permissions::from_mode(0o600));
    }

    acquire_file_lock(&file)?;

    Ok(KitikAuthLockGuard {
        file: Some(file),
        _in_process: in_process,
    })
}

/// Execute `f` while holding the exclusive per-member `kitik` auth lock.
pub fn with_member_kitik_auth_lock<T, F>(kitik_config_dir: &Path, f: F) -> Result<T, String>
where
    F: FnOnce() -> T,
{
    let _guard = lock_member_kitik_auth(kitik_config_dir)?;
    Ok(f())
}

struct ActiveKitikLogin {
    id: u64,
    cancel_tx: oneshot::Sender<()>,
    done_rx: oneshot::Receiver<()>,
}

fn active_logins() -> &'static Mutex<HashMap<String, ActiveKitikLogin>> {
    static MAP: OnceLock<Mutex<HashMap<String, ActiveKitikLogin>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

fn next_login_id() -> u64 {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    NEXT.fetch_add(1, Ordering::Relaxed)
}

/// Check whether `<kitik_config_dir>/credentials.json` exists, is non-empty,
/// and parses as a JSON object containing non-empty credential data.
pub fn check_kitik_auth_status(request_id: String, kitik_config_dir: &str) -> MachineToHub {
    let dir = PathBuf::from(crate::hub_conn::expand_tilde(kitik_config_dir.trim()));
    let creds_path = dir.join("credentials.json");

    let authenticated = if dir.as_os_str().is_empty() || !dir.exists() {
        false
    } else {
        with_member_kitik_auth_lock(&dir, || match std::fs::read_to_string(&creds_path) {
            Ok(raw) if !raw.trim().is_empty() => serde_json::from_str::<Value>(&raw)
                .ok()
                .is_some_and(|v| has_valid_credentials(&v)),
            _ => false,
        })
        .unwrap_or(false)
    };

    MachineToHub::EmbedKitikAuthResult {
        request_id,
        ok: true,
        authenticated,
        user_code: None,
        verification_url: None,
        error: None,
    }
}

/// Atomically provision a member's `kitik` CLI `credentials.json` and
/// `config.json` (`0600`) inside their isolated `KITIK_CONFIG_DIR`.
/// Matches the exact schema validated by `@yunzhua/kitik-cli`'s
/// `loadAllCredentials()` and `loadConfig()`.
#[allow(clippy::too_many_arguments)]
pub fn provision_kitik_credentials(
    request_id: String,
    kitik_config_dir: &str,
    server: &str,
    tenant_id: &str,
    access_token: &str,
    refresh_token: &str,
    access_expires_at: &str,
    scopes: &[String],
    context_name: Option<&str>,
) -> MachineToHub {
    let expanded_dir = crate::hub_conn::expand_tilde(kitik_config_dir.trim());
    if expanded_dir.is_empty() {
        return error_result(request_id, "kitik_config_dir must not be empty");
    }
    let server = server.trim().trim_end_matches('/');
    let tenant_id = tenant_id.trim();
    if server.is_empty() || access_token.trim().is_empty() || refresh_token.trim().is_empty() {
        return error_result(
            request_id,
            "server, access_token, and refresh_token must not be empty",
        );
    }
    let ctx_name = context_name
        .map(str::trim)
        .filter(|s| {
            !s.is_empty()
                && s.len() <= 64
                && s.chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        })
        .unwrap_or("default");

    let dir_path = PathBuf::from(&expanded_dir);
    let _lock_guard = match lock_member_kitik_auth(&dir_path) {
        Ok(guard) => guard,
        Err(e) => return error_result(request_id, e),
    };

    let creds_path = dir_path.join("credentials.json");
    let config_path = dir_path.join("config.json");

    // Merge into existing credentials/config maps if present and valid JSON objects.
    let mut creds_map = std::fs::read_to_string(&creds_path)
        .ok()
        .and_then(|raw| serde_json::from_str::<serde_json::Map<String, Value>>(&raw).ok())
        .unwrap_or_default();
    creds_map.insert(
        ctx_name.to_string(),
        serde_json::json!({
            "accessToken": access_token,
            "refreshToken": refresh_token,
            "accessExpiresAt": access_expires_at,
            "scopes": scopes,
        }),
    );

    let mut existing_contexts = std::fs::read_to_string(&config_path)
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|v| v.get("contexts").and_then(Value::as_object).cloned())
        .unwrap_or_default();
    let mut ctx_entry = serde_json::Map::new();
    ctx_entry.insert("server".to_string(), Value::String(server.to_string()));
    ctx_entry.insert("kind".to_string(), Value::String("tenant".to_string()));
    if !tenant_id.is_empty() {
        ctx_entry.insert("tenantId".to_string(), Value::String(tenant_id.to_string()));
    }
    existing_contexts.insert(ctx_name.to_string(), Value::Object(ctx_entry));
    let config_json = serde_json::json!({
        "currentContext": ctx_name,
        "contexts": existing_contexts,
    });

    let creds_bytes = match serde_json::to_string_pretty(&Value::Object(creds_map)) {
        Ok(s) => format!("{s}\n"),
        Err(e) => return error_result(request_id, format!("failed to serialize credentials: {e}")),
    };
    let config_bytes = match serde_json::to_string_pretty(&config_json) {
        Ok(s) => format!("{s}\n"),
        Err(e) => return error_result(request_id, format!("failed to serialize config: {e}")),
    };

    if let Err(e) = write_atomic_0600(&creds_path, creds_bytes.as_bytes()) {
        return error_result(request_id, e);
    }
    if let Err(e) = write_atomic_0600(&config_path, config_bytes.as_bytes()) {
        return error_result(request_id, e);
    }

    MachineToHub::EmbedKitikAuthResult {
        request_id,
        ok: true,
        authenticated: true,
        user_code: None,
        verification_url: None,
        error: None,
    }
}

fn write_atomic_0600(path: &PathBuf, bytes: &[u8]) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| format!("invalid path: {}", path.display()))?;
    let tmp = parent.join(format!(
        ".{}.tmp.{}",
        path.file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("file"),
        uuid::Uuid::new_v4().simple()
    ));
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&tmp)
            .map_err(|e| format!("failed to create temp file {}: {e}", tmp.display()))?;
        f.write_all(bytes)
            .map_err(|e| format!("failed to write temp file {}: {e}", tmp.display()))?;
        f.sync_all()
            .map_err(|e| format!("failed to sync temp file {}: {e}", tmp.display()))?;
    }
    #[cfg(not(unix))]
    {
        std::fs::write(&tmp, bytes)
            .map_err(|e| format!("failed to write temp file {}: {e}", tmp.display()))?;
    }
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("failed to rename {} -> {}: {e}", tmp.display(), path.display())
    })
}

fn has_valid_credentials(value: &Value) -> bool {
    let Some(map) = value.as_object() else {
        return false;
    };
    if map.is_empty() {
        return false;
    }
    map.values().any(|v| match v {
        Value::String(s) => !s.trim().is_empty(),
        Value::Object(obj) => !obj.is_empty(),
        Value::Array(arr) => !arr.is_empty(),
        _ => false,
    })
}

/// Spawn `kitik login --server <server_url> --json` with `KITIK_CONFIG_DIR`
/// pointing at the member's isolated directory, capture the 8-char device code
/// and verification URL, and keep the child running in the background (with a
/// 6-minute reaper timeout) until the user authorizes it.
pub async fn start_kitik_auth(
    request_id: String,
    kitik_config_dir: &str,
    server_url: &str,
) -> MachineToHub {
    let expanded_dir = crate::hub_conn::expand_tilde(kitik_config_dir.trim());
    if expanded_dir.is_empty() {
        return error_result(request_id, "kitik_config_dir must not be empty");
    }
    let server_url = server_url.trim();
    if server_url.is_empty() {
        return error_result(request_id, "server_url must not be empty");
    }

    let dir_path = PathBuf::from(&expanded_dir);
    if let Err(e) = ensure_dir_0700(&dir_path) {
        return error_result(request_id, e);
    }

    // Kill any previous background `kitik login` child for this same config dir.
    kill_previous_login(&expanded_dir).await;

    let Some(kitik_bin) = crate::headless_agent::find_binary("kitik") else {
        return error_result(request_id, "kitik binary not found on node");
    };

    let mut cmd = tokio::process::Command::new(&kitik_bin);
    cmd.args(["login", "--server", server_url, "--json"])
        .env("KITIK_CONFIG_DIR", &expanded_dir)
        .env_remove("KITIK_CONTEXT")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            return error_result(request_id, format!("failed to spawn kitik login: {e}"));
        }
    };

    let stdout = child.stdout.take().expect("stdout piped");
    let stderr = child.stderr.take().expect("stderr piped");
    let (line_tx, mut line_rx) = mpsc::channel::<String>(64);

    // Keep draining stdout and stderr until EOF even after `line_rx` is dropped
    // so `kitik login` never receives SIGPIPE before writing `credentials.json`.
    let tx_out = line_tx.clone();
    tokio::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let _ = tx_out.send(line).await;
        }
    });
    tokio::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let _ = line_tx.send(line).await;
        }
    });

    let mut captured_code: Option<String> = None;
    let mut captured_url: Option<String> = None;
    let mut recent_lines: Vec<String> = Vec::new();

    let capture_res = tokio::time::timeout(DEVICE_CODE_CAPTURE_TIMEOUT, async {
        while let Some(line) = line_rx.recv().await {
            if let Some((code, url)) = parse_kitik_device_auth_line(&line) {
                captured_code = Some(code);
                captured_url = Some(url);
                break;
            }
            if captured_code.is_none() {
                captured_code = extract_device_code(&line);
            }
            if captured_url.is_none() {
                captured_url = extract_verification_url(&line);
            }
            if captured_code.is_some() && captured_url.is_some() {
                break;
            }
            let trimmed = line.trim();
            if !trimmed.is_empty() {
                if recent_lines.len() >= 8 {
                    recent_lines.remove(0);
                }
                recent_lines.push(trimmed.to_string());
            }
        }
    })
    .await;

    if let (Some(user_code), Some(verification_url)) = (captured_code, captured_url) {
        let login_id = next_login_id();
        let (cancel_tx, cancel_rx) = oneshot::channel::<()>();
        let (done_tx, done_rx) = oneshot::channel::<()>();

        {
            let mut map = active_logins().lock().unwrap();
            map.insert(
                expanded_dir.clone(),
                ActiveKitikLogin {
                    id: login_id,
                    cancel_tx,
                    done_rx,
                },
            );
        }

        // Background reaper: lets `kitik login` complete up to 6 minutes, then kills it.
        let dir_key = expanded_dir;
        tokio::spawn(async move {
            let timeout = tokio::time::sleep(LOGIN_REAPER_TIMEOUT);
            tokio::pin!(timeout);
            tokio::select! {
                _ = child.wait() => {}
                _ = cancel_rx => {
                    let _ = child.kill().await;
                    let _ = child.wait().await;
                }
                _ = &mut timeout => {
                    tracing::info!(kitik_config_dir = %dir_key, "reaping timed-out kitik login child after 6m");
                    let _ = child.kill().await;
                    let _ = child.wait().await;
                }
            }
            let _ = done_tx.send(());
            if let Ok(mut map) = active_logins().lock() {
                if map.get(&dir_key).is_some_and(|entry| entry.id == login_id) {
                    map.remove(&dir_key);
                }
            }
        });

        MachineToHub::EmbedKitikAuthResult {
            request_id,
            ok: true,
            authenticated: false,
            user_code: Some(user_code),
            verification_url: Some(verification_url),
            error: None,
        }
    } else {
        let _ = child.kill().await;
        let _ = child.wait().await;
        let detail = if capture_res.is_err() {
            if recent_lines.is_empty() {
                "timed out waiting for kitik device authorization code".to_string()
            } else {
                format!(
                    "timed out waiting for kitik device authorization code: {}",
                    recent_lines.join(" | ")
                )
            }
        } else if recent_lines.is_empty() {
            "kitik login exited before emitting device authorization code".to_string()
        } else {
            format!("kitik login failed: {}", recent_lines.join(" | "))
        };
        error_result(request_id, detail)
    }
}

async fn kill_previous_login(dir_key: &str) {
    let prev = {
        let mut map = active_logins().lock().unwrap();
        map.remove(dir_key)
    };
    if let Some(prev) = prev {
        let _ = prev.cancel_tx.send(());
        let _ = tokio::time::timeout(Duration::from_secs(2), prev.done_rx).await;
    }
}

fn ensure_dir_0700(dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dir)
        .map_err(|e| format!("failed to create kitik config dir {}: {e}", dir.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))
            .map_err(|e| format!("failed to chmod 0700 {}: {e}", dir.display()))?;
    }
    Ok(())
}

fn error_result(request_id: String, msg: impl Into<String>) -> MachineToHub {
    MachineToHub::EmbedKitikAuthResult {
        request_id,
        ok: false,
        authenticated: false,
        user_code: None,
        verification_url: None,
        error: Some(msg.into()),
    }
}

/// Parse one output line from `kitik login --json` (or plain-text fallback)
/// returning `(user_code, verification_url)`.
///
/// Supports:
/// 1. JSON line with `"event": "device_authorization"` carrying `userCode` and
///    `verificationUri` (or `verificationUriComplete` / snake_case aliases).
/// 2. Plain-text fallback containing an 8-char `XXXX-XXXX` code and an
///    `https?://.../p/cli-authorize...` URL on the same line.
pub fn parse_kitik_device_auth_line(line: &str) -> Option<(String, String)> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return None;
    }

    // 1. Structured JSON event
    if trimmed.starts_with('{') {
        if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
            if val.get("event").and_then(Value::as_str) == Some("device_authorization") {
                let code = val
                    .get("userCode")
                    .or_else(|| val.get("user_code"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let url = val
                    .get("verificationUri")
                    .or_else(|| val.get("verification_uri"))
                    .or_else(|| val.get("verificationUriComplete"))
                    .or_else(|| val.get("verification_url"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                if let (Some(c), Some(u)) = (code, url) {
                    return Some((c.to_string(), u.to_string()));
                }
            }
        }
    }

    // 2. Plain-text fallback
    let url = extract_verification_url(trimmed)?;
    let code = extract_device_code(trimmed)?;
    Some((code, url))
}

fn extract_verification_url(line: &str) -> Option<String> {
    let mut offset = 0;
    while offset < line.len() {
        let rest = &line[offset..];
        let rel_pos = rest
            .find("https://")
            .into_iter()
            .chain(rest.find("http://"))
            .min()?;
        let start = offset + rel_pos;
        let candidate_slice = &line[start..];
        let end_rel = candidate_slice
            .find(|c: char| {
                c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>' | ')' | ']' | ',')
            })
            .unwrap_or(candidate_slice.len());
        let candidate = candidate_slice[..end_rel].trim_end_matches('.');
        if candidate.contains("/p/cli-authorize") {
            return Some(candidate.to_string());
        }
        offset = start + end_rel.max(1);
    }
    None
}

fn extract_device_code(line: &str) -> Option<String> {
    let bytes = line.as_bytes();
    if bytes.len() < 9 {
        return None;
    }
    for i in 0..=bytes.len() - 9 {
        if bytes[i + 4] != b'-' {
            continue;
        }
        let left_ok = bytes[i..i + 4]
            .iter()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit());
        let right_ok = bytes[i + 5..i + 9]
            .iter()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit());
        if !left_ok || !right_ok {
            continue;
        }
        let before_ok = i == 0 || !(bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'-');
        let after_ok =
            i + 9 == bytes.len() || !(bytes[i + 9].is_ascii_alphanumeric() || bytes[i + 9] == b'-');
        if before_ok && after_ok {
            return Some(line[i..i + 9].to_string());
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_kitik_device_auth_line_handles_json_and_plaintext() {
        // 1. JSON event format
        let json_line = r#"{"event":"device_authorization","userCode":"ABCD-1234","verificationUri":"https://kitik.example.com/p/cli-authorize","expiresIn":300}"#;
        assert_eq!(
            parse_kitik_device_auth_line(json_line),
            Some((
                "ABCD-1234".to_string(),
                "https://kitik.example.com/p/cli-authorize".to_string()
            ))
        );

        // 2. Plain-text format with URL and code on same line
        let plain = "Open https://app.jiashun.com/p/cli-authorize and enter code WXYZ-9876 to continue.";
        assert_eq!(
            parse_kitik_device_auth_line(plain),
            Some((
                "WXYZ-9876".to_string(),
                "https://app.jiashun.com/p/cli-authorize".to_string()
            ))
        );

        // 3. Plain-text URL with query string carrying the code
        let plain_query = "Authorize at https://app.jiashun.com/p/cli-authorize?code=Q7K2-M9P4";
        assert_eq!(
            parse_kitik_device_auth_line(plain_query),
            Some((
                "Q7K2-M9P4".to_string(),
                "https://app.jiashun.com/p/cli-authorize?code=Q7K2-M9P4".to_string()
            ))
        );

        // 4. Unrelated JSON / UUID lines do not false-positive
        assert_eq!(
            parse_kitik_device_auth_line(r#"{"event":"ready","id":"78d54455-2082-41aa-aba9-6ed0511b2dd7"}"#),
            None
        );
        assert_eq!(
            extract_device_code("request_id=78D54455-2082-41AA-ABA9-6ED0511B2DD7"),
            None
        );
        assert_eq!(
            parse_kitik_device_auth_line("Visit https://example.com/docs for help"),
            None
        );

        // 5. Multi-line plain-text helpers extract URL and code independently
        assert_eq!(
            extract_verification_url("  1. Open https://kitik.example.com/p/cli-authorize"),
            Some("https://kitik.example.com/p/cli-authorize".to_string())
        );
        assert_eq!(
            extract_device_code("  2. Enter code: H4K9-P2T8"),
            Some("H4K9-P2T8".to_string())
        );
    }

    #[test]
    fn check_kitik_auth_status_validates_credentials_json() {
        let dir = std::env::temp_dir().join(format!("offdesk-kitik-auth-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let dir_str = dir.to_string_lossy().into_owned();

        // Missing credentials.json -> authenticated: false
        let res = check_kitik_auth_status("req-1".into(), &dir_str);
        assert!(matches!(
            res,
            MachineToHub::EmbedKitikAuthResult {
                ref request_id,
                ok: true,
                authenticated: false,
                ..
            } if request_id == "req-1"
        ));

        // Empty object -> authenticated: false
        std::fs::write(dir.join("credentials.json"), "{}").unwrap();
        let res = check_kitik_auth_status("req-2".into(), &dir_str);
        assert!(matches!(
            res,
            MachineToHub::EmbedKitikAuthResult {
                ok: true,
                authenticated: false,
                ..
            }
        ));

        // Context with empty object -> authenticated: false
        std::fs::write(dir.join("credentials.json"), r#"{"prod-jiashun":{}}"#).unwrap();
        let res = check_kitik_auth_status("req-3".into(), &dir_str);
        assert!(matches!(
            res,
            MachineToHub::EmbedKitikAuthResult {
                ok: true,
                authenticated: false,
                ..
            }
        ));

        // Valid populated context -> authenticated: true
        std::fs::write(
            dir.join("credentials.json"),
            r#"{"prod-jiashun":{"accessToken":"tok_123","serverUrl":"https://kitik.example.com"}}"#,
        )
        .unwrap();
        let res = check_kitik_auth_status("req-4".into(), &dir_str);
        assert!(matches!(
            res,
            MachineToHub::EmbedKitikAuthResult {
                ref request_id,
                ok: true,
                authenticated: true,
                ..
            } if request_id == "req-4"
        ));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn provision_kitik_credentials_writes_0600_valid_kitik_cli_files() {
        let dir = std::env::temp_dir().join(format!(
            "offdesk-kitik-provision-test-{}",
            uuid::Uuid::new_v4()
        ));
        let dir_str = dir.to_string_lossy().to_string();

        let res = provision_kitik_credentials(
            "prov-1".into(),
            &dir_str,
            "https://kitik.yunzhua.cc/",
            "01KXA0DVQZDDVEB198ZWEZ1V8B",
            "tenonat_sample_access_token",
            "tenonrt_sample_refresh_token",
            "2026-12-24T01:00:00.000Z",
            &["messages.read".to_string(), "customers.read".to_string()],
            None,
        );
        assert!(matches!(
            res,
            MachineToHub::EmbedKitikAuthResult {
                ok: true,
                authenticated: true,
                ..
            }
        ));

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let creds_mode = std::fs::metadata(dir.join("credentials.json"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(creds_mode, 0o600);
        }

        let status = check_kitik_auth_status("stat-1".into(), &dir_str);
        assert!(matches!(
            status,
            MachineToHub::EmbedKitikAuthResult {
                ok: true,
                authenticated: true,
                ..
            }
        ));

        // If `kitik` CLI is installed on this host, verify it accepts our written config.json!
        if let Some(kitik_bin) = crate::headless_agent::find_binary("kitik") {
            let out = std::process::Command::new(kitik_bin)
                .args(["context", "list"])
                .env("KITIK_CONFIG_DIR", &dir_str)
                .output()
                .expect("run kitik context list");
            assert!(
                out.status.success(),
                "kitik context list failed: {}",
                String::from_utf8_lossy(&out.stderr)
            );
            let stdout = String::from_utf8_lossy(&out.stdout);
            assert!(stdout.contains("default"), "stdout: {stdout}");
            assert!(stdout.contains("https://kitik.yunzhua.cc"), "stdout: {stdout}");
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn kitik_auth_lock_serializes_concurrent_threads_and_provisions_cleanly() {
        use std::sync::atomic::AtomicUsize;

        let dir = std::env::temp_dir().join(format!(
            "offdesk-kitik-lock-serial-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();

        assert_eq!(
            kitik_auth_lock_path(&dir),
            dir.join(".kitik-auth.lock")
        );

        // 1. Prove strict mutual exclusion (zero overlap) across concurrent threads.
        let active = Arc::new(AtomicUsize::new(0));
        let overlap_count = Arc::new(AtomicUsize::new(0));
        let completed = Arc::new(AtomicUsize::new(0));
        let barrier = Arc::new(std::sync::Barrier::new(8));

        let mut handles = Vec::new();
        for _ in 0..8 {
            let dir_c = dir.clone();
            let active_c = active.clone();
            let overlap_c = overlap_count.clone();
            let completed_c = completed.clone();
            let barrier_c = barrier.clone();
            handles.push(std::thread::spawn(move || {
                barrier_c.wait();
                for _ in 0..3 {
                    with_member_kitik_auth_lock(&dir_c, || {
                        let prev = active_c.fetch_add(1, Ordering::SeqCst);
                        if prev > 0 {
                            overlap_c.fetch_add(1, Ordering::SeqCst);
                        }
                        std::thread::sleep(Duration::from_millis(5));
                        active_c.fetch_sub(1, Ordering::SeqCst);
                        completed_c.fetch_add(1, Ordering::SeqCst);
                    })
                    .unwrap();
                }
            }));
        }
        for h in handles {
            h.join().unwrap();
        }
        assert_eq!(completed.load(Ordering::SeqCst), 24);
        assert_eq!(
            overlap_count.load(Ordering::SeqCst),
            0,
            "concurrent lock holders overlapped on same member_root"
        );

        // Verify lock file mode 0600 on Unix.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let lock_mode = std::fs::metadata(kitik_auth_lock_path(&dir))
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(lock_mode, 0o600);
        }

        // 2. Concurrent `provision_kitik_credentials` calls merge cleanly with zero lost updates
        //    and zero JSON corruption.
        let dir_str = dir.to_string_lossy().to_string();
        let prov_barrier = Arc::new(std::sync::Barrier::new(8));
        let mut prov_handles = Vec::new();
        for idx in 0..8 {
            let d = dir_str.clone();
            let b = prov_barrier.clone();
            prov_handles.push(std::thread::spawn(move || {
                b.wait();
                let ctx = format!("ctx-{idx}");
                let res = provision_kitik_credentials(
                    format!("req-{idx}"),
                    &d,
                    "https://kitik.example.com",
                    "tenant-1",
                    &format!("access-{idx}"),
                    &format!("refresh-{idx}"),
                    "2026-12-31T00:00:00.000Z",
                    &["messages.read".to_string()],
                    Some(&ctx),
                );
                assert!(matches!(
                    res,
                    MachineToHub::EmbedKitikAuthResult {
                        ok: true,
                        authenticated: true,
                        ..
                    }
                ));
                let status = check_kitik_auth_status(format!("chk-{idx}"), &d);
                assert!(matches!(
                    status,
                    MachineToHub::EmbedKitikAuthResult {
                        ok: true,
                        authenticated: true,
                        ..
                    }
                ));
            }));
        }
        for h in prov_handles {
            h.join().unwrap();
        }

        let creds: serde_json::Map<String, Value> = serde_json::from_str(
            &std::fs::read_to_string(dir.join("credentials.json")).unwrap(),
        )
        .expect("credentials.json must remain valid JSON");
        assert_eq!(creds.len(), 8, "all 8 concurrent contexts must be preserved");
        for idx in 0..8 {
            let key = format!("ctx-{idx}");
            assert_eq!(
                creds[&key]["refreshToken"].as_str(),
                Some(format!("refresh-{idx}").as_str())
            );
        }

        let cfg_val: Value =
            serde_json::from_str(&std::fs::read_to_string(dir.join("config.json")).unwrap())
                .expect("config.json must remain valid JSON");
        assert_eq!(cfg_val["contexts"].as_object().unwrap().len(), 8);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn kitik_auth_lock_different_member_roots_do_not_block_each_other() {
        let root = std::env::temp_dir().join(format!(
            "offdesk-kitik-lock-indep-{}",
            uuid::Uuid::new_v4()
        ));
        let dir_a = root.join("member-a/.kitik");
        let dir_b = root.join("member-b/.kitik");
        std::fs::create_dir_all(&dir_a).unwrap();
        std::fs::create_dir_all(&dir_b).unwrap();

        let _guard_a = lock_member_kitik_auth(&dir_a).unwrap();
        assert!(kitik_auth_lock_path(&dir_a).is_file());

        let (tx, rx) = std::sync::mpsc::channel();
        let dir_b_c = dir_b.clone();
        let handle = std::thread::spawn(move || {
            let _guard_b = lock_member_kitik_auth(&dir_b_c).unwrap();
            tx.send(()).unwrap();
        });

        rx.recv_timeout(Duration::from_secs(2))
            .expect("locking member-b must NOT block while member-a lock is held");
        handle.join().unwrap();

        drop(_guard_a);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn kitik_auth_lock_interoperates_with_python_fcntl_flock() {
        let Some(python_bin) = crate::headless_agent::find_binary("python3") else {
            return;
        };
        let dir = std::env::temp_dir().join(format!(
            "offdesk-kitik-lock-py-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let lock_file = kitik_auth_lock_path(&dir);

        let guard = lock_member_kitik_auth(&dir).unwrap();
        let probe = r#"
import fcntl, os, sys
fd = os.open(sys.argv[1], os.O_CREAT | os.O_RDWR, 0o600)
try:
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print("LOCKED")
        sys.exit(0)
    fcntl.flock(fd, fcntl.LOCK_UN)
    print("ACQUIRED")
finally:
    os.close(fd)
"#;

        // While Rust holds the guard, Python non-blocking flock must see LOCKED.
        let out_locked = std::process::Command::new(&python_bin)
            .args(["-c", probe, &lock_file.to_string_lossy()])
            .output()
            .unwrap();
        assert!(out_locked.status.success());
        assert_eq!(String::from_utf8_lossy(&out_locked.stdout).trim(), "LOCKED");

        // After Rust drops the guard, Python must immediately acquire it.
        drop(guard);
        let out_free = std::process::Command::new(&python_bin)
            .args(["-c", probe, &lock_file.to_string_lossy()])
            .output()
            .unwrap();
        assert!(out_free.status.success());
        assert_eq!(String::from_utf8_lossy(&out_free.stdout).trim(), "ACQUIRED");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
