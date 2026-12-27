//! Shared utilities for persistent local daemons (`pty-daemon` and `agent-daemon`).
//!
//! Provides:
//! - Length-prefixed JSON and binary IPC framing (`MAX_FRAME_BYTES = 32 MiB`)
//!   used verbatim by both `pty-daemon` and `agent-daemon`.
//! - `~/.offdesk` path resolution and `0700`/`0600` permission hardening.
//! - Detached daemon process spawning (`setsid` on Unix,
//!   `DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP` on Windows).
//! - Crash-safe durable atomic file writes (`write_file_atomic_durable`:
//!   write temp in same dir -> `sync_all()` -> `rename()` -> `fsync(parent_dir)`).
//! - Path boundary validation (`validate_safe_session_id` + canonicalized
//!   component-aware `validate_path_within_boundary`).
//! - Unix advisory `flock` primitives and process-group teardown helpers.

use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

/// Maximum IPC frame payload size (32 MiB), matching `pty-daemon`'s wire limit.
pub const MAX_FRAME_BYTES: usize = 32 * 1024 * 1024;

static TMP_FILE_COUNTER: AtomicU64 = AtomicU64::new(1);

/// Current Unix timestamp in milliseconds.
pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or_default()
}

/// Default per-user `~/.offdesk` runtime directory.
pub fn offdesk_home_dir() -> PathBuf {
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("/tmp"));
    home.join(".offdesk")
}

/// Resolve an env-var path override, falling back to `~/.offdesk/<default_name>`.
pub fn resolve_env_or_offdesk_path(env_var: &str, default_name: &str) -> PathBuf {
    if let Ok(path) = std::env::var(env_var) {
        if !path.trim().is_empty() {
            return PathBuf::from(path);
        }
    }
    offdesk_home_dir().join(default_name)
}

/// Create `dir` (and parents) and restrict permissions to `0700` on Unix.
pub fn ensure_private_dir(dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dir)
        .map_err(|e| format!("create dir {:?} failed: {}", dir, e))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))
            .map_err(|e| format!("chmod 0700 {:?} failed: {}", dir, e))?;
    }
    Ok(())
}

/// Restrict an existing file or Unix socket to owner-only (`0600`) on Unix.
pub fn restrict_file_mode_0600(path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
}

// ── Length-prefixed IPC framing (sync & async) ───────────────────────────

/// Write one length-prefixed JSON frame (`[u32_be len][json bytes]`).
pub fn write_json_frame<W: Write, T: Serialize>(w: &mut W, msg: &T) -> std::io::Result<()> {
    let payload = serde_json::to_vec(msg)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    if payload.len() > MAX_FRAME_BYTES {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "frame too large",
        ));
    }
    let len = payload.len() as u32;
    w.write_all(&len.to_be_bytes())?;
    w.write_all(&payload)?;
    w.flush()
}

/// Read one length-prefixed JSON frame (`[u32_be len][json bytes]`).
pub fn read_json_frame<R: Read, T: for<'de> Deserialize<'de>>(r: &mut R) -> std::io::Result<T> {
    let mut len_buf = [0u8; 4];
    r.read_exact(&mut len_buf)?;
    let len = u32::from_be_bytes(len_buf) as usize;
    if len > MAX_FRAME_BYTES {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "frame too large",
        ));
    }
    let mut buf = vec![0u8; len];
    r.read_exact(&mut buf)?;
    serde_json::from_slice(&buf)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))
}

/// Write one tagged binary frame (`[u8 tag][u32_be len][payload]`).
pub fn write_bin_frame<W: Write>(w: &mut W, tag: u8, payload: &[u8]) -> std::io::Result<()> {
    if payload.len() > MAX_FRAME_BYTES {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "binary frame too large",
        ));
    }
    let mut header = [0u8; 5];
    header[0] = tag;
    header[1..5].copy_from_slice(&(payload.len() as u32).to_be_bytes());
    w.write_all(&header)?;
    if !payload.is_empty() {
        w.write_all(payload)?;
    }
    w.flush()
}

/// Read one tagged binary frame (`[u8 tag][u32_be len][payload]`).
pub fn read_bin_frame<R: Read>(r: &mut R) -> std::io::Result<(u8, Vec<u8>)> {
    let mut header = [0u8; 5];
    r.read_exact(&mut header)?;
    let tag = header[0];
    let len = u32::from_be_bytes([header[1], header[2], header[3], header[4]]) as usize;
    if len > MAX_FRAME_BYTES {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "binary frame too large",
        ));
    }
    let mut buf = vec![0u8; len];
    if len > 0 {
        r.read_exact(&mut buf)?;
    }
    Ok((tag, buf))
}

/// Async version of `write_json_frame` (`[u32_be len][json bytes]`).
pub async fn write_json_frame_async<W: AsyncWrite + Unpin, T: Serialize>(
    w: &mut W,
    msg: &T,
) -> std::io::Result<()> {
    let payload = serde_json::to_vec(msg)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    if payload.len() > MAX_FRAME_BYTES {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "frame too large",
        ));
    }
    let len = payload.len() as u32;
    w.write_all(&len.to_be_bytes()).await?;
    w.write_all(&payload).await?;
    w.flush().await
}

/// Async version of `read_json_frame` (`[u32_be len][json bytes]`).
pub async fn read_json_frame_async<R: AsyncRead + Unpin, T: for<'de> Deserialize<'de>>(
    r: &mut R,
) -> std::io::Result<T> {
    let mut len_buf = [0u8; 4];
    r.read_exact(&mut len_buf).await?;
    let len = u32::from_be_bytes(len_buf) as usize;
    if len > MAX_FRAME_BYTES {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "frame too large",
        ));
    }
    let mut buf = vec![0u8; len];
    r.read_exact(&mut buf).await?;
    serde_json::from_slice(&buf)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))
}

// ── Detached daemon spawn ────────────────────────────────────────────────

/// Spawn a command detached into its own OS session/process group so restarting
/// or upgrading `offdesk-node` never terminates the daemon.
pub fn spawn_detached_command(cmd: &mut std::process::Command) -> Result<std::process::Child, String> {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        unsafe {
            cmd.pre_exec(|| {
                libc::setsid();
                Ok(())
            });
        }
        cmd.spawn()
            .map_err(|e| format!("spawn detached process failed: {}", e))
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
        let flags = DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP;
        cmd.creation_flags(flags | CREATE_BREAKAWAY_FROM_JOB);
        if let Ok(child) = cmd.spawn() {
            return Ok(child);
        }
        cmd.creation_flags(flags);
        cmd.spawn()
            .map_err(|e| format!("spawn detached process failed: {}", e))
    }

    #[cfg(not(any(unix, windows)))]
    {
        cmd.spawn()
            .map_err(|e| format!("spawn detached process failed: {}", e))
    }
}

// ── Atomic durable file write (Ch 07 `written-whole`) ────────────────────

/// Crash-safe durable atomic file replacement:
/// 1. Write full bytes to a fresh temp file in the **same directory** (`0600` on Unix).
/// 2. `sync_all()` on the temp file (flushes data and inode metadata).
/// 3. Atomic `rename()` onto `path`.
/// 4. `sync_all()` on the parent directory so the rename survives sudden power loss.
pub fn write_file_atomic_durable(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| format!("atomic write path {:?} has no parent directory", path))?;
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| format!("atomic write path {:?} has invalid filename", path))?;

    std::fs::create_dir_all(parent)
        .map_err(|e| format!("create parent dir {:?} failed: {}", parent, e))?;

    let seq = TMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed);
    let tmp_path = parent.join(format!(".{file_name}.tmp.{}.{seq}", std::process::id()));

    let write_res: std::io::Result<()> = (|| {
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut file = opts.open(&tmp_path)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(format!("atomic write temp {:?} failed: {}", tmp_path, err));
    }

    if let Err(err) = std::fs::rename(&tmp_path, path) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(format!(
            "atomic rename {:?} -> {:?} failed: {}",
            tmp_path, path, err
        ));
    }

    #[cfg(unix)]
    {
        let dir = std::fs::File::open(parent)
            .map_err(|e| format!("open parent dir {:?} for fsync failed: {}", parent, e))?;
        if let Err(err) = dir.sync_all() {
            // Some virtual/network filesystems reject fsync on directories with EINVAL.
            if err.raw_os_error() != Some(libc::EINVAL) {
                return Err(format!("fsync parent dir {:?} failed: {}", parent, err));
            }
        }
    }

    Ok(())
}

// ── Path safety validation (Ch 24 `outside`) ─────────────────────────────

/// Validate that `session_id` is a safe single path component (no slashes,
/// `..`, whitespace, null bytes, or special characters).
pub fn validate_safe_session_id(session_id: &str) -> Result<(), String> {
    if session_id.is_empty() {
        return Err("session_id must not be empty".to_string());
    }
    if session_id.len() > 128 {
        return Err("session_id exceeds 128 bytes".to_string());
    }
    if !session_id
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err(format!(
            "session_id {:?} contains forbidden characters (allowed: [A-Za-z0-9_-])",
            session_id
        ));
    }
    Ok(())
}

/// Resolve symlinks and verify that `candidate` lies strictly inside `root`
/// using component-aware `Path::starts_with` (no string-prefix bug).
///
/// Designed to be called **twice** (at registration/proposal time AND again
/// immediately before filesystem mutation) to defend against symlink swaps.
pub fn validate_path_within_boundary(root: &Path, candidate: &Path) -> Result<PathBuf, String> {
    let canon_root = std::fs::canonicalize(root)
        .map_err(|e| format!("canonicalize boundary root {:?} failed: {}", root, e))?;

    // Reject explicit parent-dir traversal (`..`) in the candidate before resolving.
    for comp in candidate.components() {
        if matches!(comp, Component::ParentDir) {
            return Err(format!(
                "path {:?} contains parent-directory traversal ('..')",
                candidate
            ));
        }
    }

    // If the candidate (or a dangling symlink at that path) exists in the directory,
    // canonicalize directly so symlinks pointing outside `canon_root` are caught.
    let resolved = if candidate.symlink_metadata().is_ok() {
        std::fs::canonicalize(candidate)
            .map_err(|e| format!("canonicalize target {:?} failed: {}", candidate, e))?
    } else {
        // Walk up to the deepest existing ancestor, canonicalize it, then rejoin
        // the remaining normal path components.
        let mut tail: Vec<&std::ffi::OsStr> = Vec::new();
        let mut cursor = candidate;
        loop {
            if cursor.symlink_metadata().is_ok() {
                break;
            }
            let Some(name) = cursor.file_name() else {
                return Err(format!(
                    "path {:?} has no existing ancestor within boundary",
                    candidate
                ));
            };
            tail.push(name);
            let Some(parent) = cursor.parent() else {
                return Err(format!(
                    "path {:?} has no existing parent within boundary",
                    candidate
                ));
            };
            cursor = parent;
        }
        let mut base = std::fs::canonicalize(cursor)
            .map_err(|e| format!("canonicalize ancestor {:?} failed: {}", cursor, e))?;
        for name in tail.into_iter().rev() {
            base.push(name);
        }
        base
    };

    if !resolved.starts_with(&canon_root) {
        return Err(format!(
            "resolved path {:?} escapes boundary {:?}",
            resolved, canon_root
        ));
    }

    Ok(resolved)
}

// ── Advisory file locks (`flock`, Ch 08 & Ch 22) ─────────────────────────

/// Acquire an exclusive non-blocking `flock` on `path` (creating the lock file
/// with `0600` permissions if absent). Never unlinks the lock file!
///
/// Returns:
/// - `Ok(Some(file))`: lock acquired; held until `file` (and any inherited dup) closes.
/// - `Ok(None)`: lock is currently held by another live process (`EWOULDBLOCK`).
#[cfg(unix)]
pub fn acquire_flock_exclusive_nonblocking(path: &Path) -> Result<Option<std::fs::File>, String> {
    use std::os::unix::fs::OpenOptionsExt;
    use std::os::unix::io::AsRawFd;

    if let Some(parent) = path.parent() {
        ensure_private_dir(parent)?;
    }
    let file = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .mode(0o600)
        .open(path)
        .map_err(|e| format!("open lock file {:?} failed: {}", path, e))?;

    let rc = unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
    if rc == 0 {
        return Ok(Some(file));
    }
    let err = std::io::Error::last_os_error();
    if err.kind() == std::io::ErrorKind::WouldBlock
        || err.raw_os_error() == Some(libc::EWOULDBLOCK)
        || err.raw_os_error() == Some(libc::EAGAIN)
    {
        return Ok(None);
    }
    Err(format!("flock {:?} failed: {}", path, err))
}

#[cfg(not(unix))]
pub fn acquire_flock_exclusive_nonblocking(path: &Path) -> Result<Option<std::fs::File>, String> {
    if let Some(parent) = path.parent() {
        ensure_private_dir(parent)?;
    }
    let file = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .open(path)
        .map_err(|e| format!("open lock file {:?} failed: {}", path, e))?;
    Ok(Some(file))
}

/// Probe whether `path`'s advisory `flock` is currently held by a live process.
///
/// Returns `Ok(true)` if held (`EWOULDBLOCK`), `Ok(false)` if free (or file absent).
#[cfg(unix)]
pub fn probe_flock_held(path: &Path) -> Result<bool, String> {
    if !path.exists() {
        return Ok(false);
    }
    match acquire_flock_exclusive_nonblocking(path)? {
        Some(file) => {
            drop(file);
            Ok(false)
        }
        None => Ok(true),
    }
}

#[cfg(not(unix))]
pub fn probe_flock_held(_path: &Path) -> Result<bool, String> {
    Ok(false)
}

/// Clear `FD_CLOEXEC` on `fd` so an explicitly chosen lock descriptor is
/// inherited by a freshly spawned child across `exec()`.
#[cfg(unix)]
pub fn clear_cloexec(fd: std::os::unix::io::RawFd) -> std::io::Result<()> {
    let flags = unsafe { libc::fcntl(fd, libc::F_GETFD) };
    if flags < 0 {
        return Err(std::io::Error::last_os_error());
    }
    if unsafe { libc::fcntl(fd, libc::F_SETFD, flags & !libc::FD_CLOEXEC) } < 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}

// ── Process-group signaling & graceful teardown (`proc_tree`) ────────────

/// Returns `true` if OS process `pid` is alive (excluding Linux zombies).
#[cfg(target_os = "linux")]
pub fn is_pid_alive(pid: u32) -> bool {
    if pid <= 1 {
        return false;
    }
    let Ok(stat) = std::fs::read_to_string(format!("/proc/{pid}/stat")) else {
        return false;
    };
    let Some(after_comm) = stat.rsplit_once(')').map(|(_, r)| r) else {
        return false;
    };
    let Some(state) = after_comm.split_whitespace().next().and_then(|s| s.chars().next()) else {
        return false;
    };
    !matches!(state, 'Z' | 'X' | 'x')
}

#[cfg(all(unix, not(target_os = "linux")))]
pub fn is_pid_alive(pid: u32) -> bool {
    if pid <= 1 {
        return false;
    }
    unsafe { libc::kill(pid as libc::pid_t, 0) == 0 }
}

#[cfg(windows)]
pub fn is_pid_alive(pid: u32) -> bool {
    if pid <= 4 {
        return false;
    }
    let target = sysinfo::Pid::from_u32(pid);
    let mut system = sysinfo::System::new();
    system.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[target]), true);
    system.process(target).is_some()
}

#[cfg(not(any(unix, windows)))]
pub fn is_pid_alive(_pid: u32) -> bool {
    false
}

/// Send `SIGTERM` (`kill = false`) or `SIGKILL` (`kill = true`) to a single PID.
#[cfg(unix)]
pub fn send_sig_pid(pid: u32, kill: bool) {
    if pid <= 1 || pid == std::process::id() {
        return;
    }
    let sig = if kill { libc::SIGKILL } else { libc::SIGTERM };
    unsafe {
        let _ = libc::kill(pid as libc::pid_t, sig);
    }
}

#[cfg(windows)]
pub fn send_sig_pid(pid: u32, kill: bool) {
    if pid <= 4 || !kill || pid == std::process::id() {
        return;
    }
    let target = sysinfo::Pid::from_u32(pid);
    let mut system = sysinfo::System::new();
    system.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[target]), true);
    if let Some(process) = system.process(target) {
        process.kill();
    }
}

#[cfg(not(any(unix, windows)))]
pub fn send_sig_pid(_pid: u32, _kill: bool) {}

/// Send `SIGTERM` (`kill = false`) or `SIGKILL` (`kill = true`) to a Unix process group.
#[cfg(unix)]
pub fn send_sig_pgid(pgid: u32, kill: bool) {
    if pgid <= 1 {
        return;
    }
    let own_pgid = unsafe { libc::getpgrp() };
    if pgid as libc::pid_t == own_pgid {
        return;
    }
    let sig = if kill { libc::SIGKILL } else { libc::SIGTERM };
    unsafe {
        let _ = libc::kill(-(pgid as libc::pid_t), sig);
    }
}

#[cfg(not(unix))]
pub fn send_sig_pgid(_pgid: u32, _kill: bool) {}

/// Send `SIGINT` to a Unix process group (falling back to single `pid`).
#[cfg(unix)]
pub fn send_sigint_pgid(pid: u32, pgid: Option<u32>) {
    let target_pgid = pgid.unwrap_or(pid);
    if target_pgid > 1 {
        let own_pgid = unsafe { libc::getpgrp() };
        if target_pgid as libc::pid_t != own_pgid {
            unsafe {
                if libc::kill(-(target_pgid as libc::pid_t), libc::SIGINT) == 0 {
                    return;
                }
            }
        }
    }
    if pid > 1 && pid != std::process::id() {
        unsafe {
            let _ = libc::kill(pid as libc::pid_t, libc::SIGINT);
        }
    }
}

#[cfg(not(unix))]
pub fn send_sigint_pgid(_pid: u32, _pgid: Option<u32>) {}

/// Gracefully terminate a process group (`SIGTERM` -> wait up to `timeout_ms` -> `SIGKILL`).
pub fn graceful_kill_pgid(pid: Option<u32>, pgid: Option<u32>, timeout_ms: u64) {
    let effective_pgid = pgid.or(pid);
    if let Some(pg) = effective_pgid {
        send_sig_pgid(pg, false);
    }
    if let Some(p) = pid {
        send_sig_pid(p, false);
    }

    let deadline = std::time::Instant::now() + Duration::from_millis(timeout_ms);
    while let Some(p) = pid {
        if !is_pid_alive(p) {
            break;
        }
        if std::time::Instant::now() >= deadline {
            break;
        }
        std::thread::sleep(Duration::from_millis(25));
    }

    if let Some(pg) = effective_pgid {
        send_sig_pgid(pg, true);
    }
    if let Some(p) = pid {
        if is_pid_alive(p) {
            send_sig_pid(p, true);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_safe_session_id_accepts_clean_and_rejects_traversal() {
        assert!(validate_safe_session_id("sess_01-abcDEF").is_ok());
        assert!(validate_safe_session_id("").is_err());
        assert!(validate_safe_session_id("..").is_err());
        assert!(validate_safe_session_id("a/b").is_err());
        assert!(validate_safe_session_id("a\\b").is_err());
        assert!(validate_safe_session_id("a..b").is_err());
        assert!(validate_safe_session_id("a b").is_err());
        assert!(validate_safe_session_id(&"x".repeat(129)).is_err());
    }

    #[test]
    fn atomic_durable_write_replaces_file_with_0600_mode() {
        let dir = std::env::temp_dir().join(format!(
            "offdesk-daemon-common-test-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let target = dir.join("meta.json");

        write_file_atomic_durable(&target, b"{\"v\":1}").unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"{\"v\":1}");

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&target).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }

        write_file_atomic_durable(&target, b"{\"v\":2}").unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"{\"v\":2}");

        // No stray temp files left behind.
        let entries: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .collect();
        assert_eq!(entries.len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn path_boundary_rejects_prefix_trick_and_symlink_escape() {
        let base = std::env::temp_dir().join(format!(
            "offdesk-boundary-test-{}",
            uuid::Uuid::new_v4()
        ));
        let root = base.join("spool");
        let sibling = base.join("spool_outside");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::create_dir_all(&sibling).unwrap();

        // Legitimate new file inside boundary succeeds.
        let ok = validate_path_within_boundary(&root, &root.join("sess1.meta.json"));
        assert!(ok.is_ok(), "expected ok, got {:?}", ok);

        // String-prefix sibling `/.../spool_outside/x` MUST be rejected.
        let prefix_trick = validate_path_within_boundary(&root, &sibling.join("x.json"));
        assert!(prefix_trick.is_err());

        // `..` traversal MUST be rejected.
        let dotdot = validate_path_within_boundary(&root, &root.join("../spool_outside/x.json"));
        assert!(dotdot.is_err());

        // Symlink inside `root` pointing to `sibling` MUST be rejected!
        let link = root.join("escape");
        std::os::unix::fs::symlink(&sibling, &link).unwrap();
        let sym_escape = validate_path_within_boundary(&root, &link.join("secret.json"));
        assert!(sym_escape.is_err());

        let _ = std::fs::remove_dir_all(&base);
    }
}
