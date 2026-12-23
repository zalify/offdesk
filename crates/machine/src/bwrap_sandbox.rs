//! Per-member Linux bubblewrap (`bwrap`) filesystem & credential sandbox for
//! headless embedded `agy` sessions.
//!
//! Each member gets an isolated workspace root (`member_root`) with dedicated
//! `uploads/`, `outputs/`, `.kitik/`, `gaps/`, and `.agy-home/` directories.
//! Inside `bwrap`, the host `$HOME` is hidden behind a `--tmpfs`, only safe
//! runtime tool directories and explicit read-only shared directories are
//! mounted, and only fresh `agy` OAuth auth files are synced into the member's
//! isolated `.agy-home` (never host `brain/`, `conversations/`, `history.jsonl`,
//! or `daemon/`).

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, OnceLock};

use offdesk_protocol::HeadlessSandboxConfig;
use tokio::sync::Semaphore;

const DEFAULT_MAX_CONCURRENCY: usize = 6;
const MIN_MAX_CONCURRENCY: usize = 1;
const MAX_MAX_CONCURRENCY: usize = 32;

/// Safe runtime tool directories under `<host_home>` that may be mounted
/// read-only inside the sandbox when present on the host.
/// NEVER includes `.config`, `.ssh`, `.aws`, `.claude`, or `.gemini`.
const SAFE_HOST_RUNTIME_DIRS: &[&str] = &[
    ".local",
    ".npm-global",
    ".bun",
    ".cargo/bin",
    ".nvm",
    ".pyenv",
];

/// Global concurrency semaphore limiting simultaneous sandboxed headless `agy`
/// turns on this node so concurrent requests queue cleanly without OOM.
///
/// Configured via `OFFDESK_HEADLESS_MAX_CONCURRENCY` (default `6`, clamped `1..=32`).
pub fn headless_turn_semaphore() -> &'static Arc<Semaphore> {
    static SEM: OnceLock<Arc<Semaphore>> = OnceLock::new();
    SEM.get_or_init(|| {
        let limit = parse_concurrency_limit(
            std::env::var("OFFDESK_HEADLESS_MAX_CONCURRENCY")
                .ok()
                .as_deref(),
        );
        Arc::new(Semaphore::new(limit))
    })
}

fn parse_concurrency_limit(raw: Option<&str>) -> usize {
    raw.and_then(|s| s.trim().parse::<usize>().ok())
        .unwrap_or(DEFAULT_MAX_CONCURRENCY)
        .clamp(MIN_MAX_CONCURRENCY, MAX_MAX_CONCURRENCY)
}

#[derive(Debug, Clone)]
pub struct PreparedSandbox {
    pub host_home: PathBuf,
    pub member_root: PathBuf,
    pub agy_home: PathBuf,
    pub sandbox_settings_path: PathBuf,
    pub readonly_dirs: Vec<PathBuf>,
    pub kitik_config_dir: PathBuf,
    pub jiashun_gaps_dir: PathBuf,
}

/// Expand leading `~` or `~/` against an explicit `host_home`.
pub fn expand_tilde_with_home(raw: &str, host_home: &Path) -> PathBuf {
    if raw == "~" {
        return host_home.to_path_buf();
    }
    if let Some(rest) = raw.strip_prefix("~/") {
        return host_home.join(rest);
    }
    PathBuf::from(raw)
}

/// Prepare the host-side directory layout, sync fresh `agy` auth credentials
/// (and NOTHING else from host `~/.gemini`), and write `sandbox-settings.json`
/// for one member turn.
pub fn prepare_member_sandbox(
    cfg: &HeadlessSandboxConfig,
    host_home: &Path,
) -> Result<PreparedSandbox, String> {
    let member_root_raw = cfg.member_root.trim();
    if member_root_raw.is_empty() {
        return Err("sandbox member_root must not be empty".to_string());
    }
    let member_root = expand_tilde_with_home(member_root_raw, host_home);
    let readonly_dirs: Vec<PathBuf> = cfg
        .readonly_dirs
        .iter()
        .map(|d| d.trim())
        .filter(|d| !d.is_empty())
        .map(|d| expand_tilde_with_home(d, host_home))
        .collect();
    let kitik_config_dir = cfg
        .kitik_config_dir
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|p| expand_tilde_with_home(p, host_home))
        .unwrap_or_else(|| member_root.join(".kitik"));
    let jiashun_gaps_dir = cfg
        .jiashun_gaps_dir
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|p| expand_tilde_with_home(p, host_home))
        .unwrap_or_else(|| member_root.join("gaps"));

    let uploads_dir = member_root.join("uploads");
    let outputs_dir = member_root.join("outputs");
    let default_kitik_dir = member_root.join(".kitik");
    let default_gaps_dir = member_root.join("gaps");
    let agy_home = member_root.join(".agy-home");
    let agy_cli_dir = agy_home.join("antigravity-cli");

    for dir in [
        &member_root,
        &uploads_dir,
        &outputs_dir,
        &default_kitik_dir,
        &default_gaps_dir,
        &kitik_config_dir,
        &jiashun_gaps_dir,
        &agy_home,
        &agy_cli_dir,
    ] {
        std::fs::create_dir_all(dir)
            .map_err(|e| format!("failed to create sandbox dir {}: {e}", dir.display()))?;
    }

    set_dir_mode_0700(&kitik_config_dir);
    set_dir_mode_0700(&agy_home);

    // Sync ONLY fresh host `agy` auth files into `<member_root>/.agy-home/`.
    // NEVER copy host `brain/`, `conversations/`, `history.jsonl`, or `daemon/`.
    let host_gemini = host_home.join(".gemini");
    sync_secret_file_if_exists(
        &host_gemini.join("antigravity-cli/antigravity-oauth-token"),
        &agy_cli_dir.join("antigravity-oauth-token"),
    )?;
    sync_secret_file_if_exists(
        &host_gemini.join("oauth_creds.json"),
        &agy_home.join("oauth_creds.json"),
    )?;
    sync_secret_file_if_exists(
        &host_gemini.join("google_accounts.json"),
        &agy_home.join("google_accounts.json"),
    )?;

    // Build trustedWorkspaces: [member_root, ...existing_readonly_dirs]
    let mut trusted_workspaces = Vec::with_capacity(1 + readonly_dirs.len());
    trusted_workspaces.push(member_root.to_string_lossy().into_owned());
    for ro in &readonly_dirs {
        if ro.exists() {
            let s = ro.to_string_lossy().into_owned();
            if !trusted_workspaces.contains(&s) {
                trusted_workspaces.push(s);
            }
        }
    }

    let sandbox_settings_path = agy_cli_dir.join("sandbox-settings.json");
    let settings_json = serde_json::json!({
        "trustedWorkspaces": trusted_workspaces,
    });
    let settings_bytes = serde_json::to_vec_pretty(&settings_json)
        .map_err(|e| format!("failed to serialize sandbox-settings.json: {e}"))?;
    atomic_write_file(&sandbox_settings_path, &settings_bytes, false)?;

    Ok(PreparedSandbox {
        host_home: host_home.to_path_buf(),
        member_root,
        agy_home,
        sandbox_settings_path,
        readonly_dirs,
        kitik_config_dir,
        jiashun_gaps_dir,
    })
}

/// If any mounted readonly directory contains
/// `knowledge/SALESPERSON_SANDBOX_RULES.md`, return its non-empty contents.
pub fn load_sandbox_rules(prepared: &PreparedSandbox) -> Option<String> {
    let mut parts = Vec::new();
    for ro in &prepared.readonly_dirs {
        let candidate = ro.join("knowledge").join("SALESPERSON_SANDBOX_RULES.md");
        if candidate.is_file() {
            if let Ok(content) = std::fs::read_to_string(&candidate) {
                let trimmed = content.trim();
                if !trimmed.is_empty() {
                    parts.push(trimmed.to_string());
                }
            }
        }
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("\n\n"))
    }
}

/// Locate the `bwrap` binary via `PATH` or `/usr/bin/bwrap`.
pub fn find_bwrap_binary() -> Result<PathBuf, String> {
    if let Some(found) = crate::headless_agent::find_binary("bwrap") {
        return Ok(PathBuf::from(found));
    }
    let fallback = PathBuf::from("/usr/bin/bwrap");
    if fallback.is_file() {
        return Ok(fallback);
    }
    Err("bubblewrap (`bwrap`) binary not found in PATH or /usr/bin/bwrap".to_string())
}

/// Construct a `tokio::process::Command` executing `binary` with `agy_args`
/// inside a Linux bubblewrap (`bwrap`) mount/PID namespace sandbox.
///
/// Note: intentionally does NOT pass `--unshare-net` so `agy` research and
/// `kitik` CLI continue to have network access.
pub fn build_bwrap_command(
    prepared: &PreparedSandbox,
    binary: &str,
    agy_args: &[String],
    extra_env: &HashMap<String, String>,
) -> Result<tokio::process::Command, String> {
    let bwrap = find_bwrap_binary()?;
    let mut cmd = tokio::process::Command::new(bwrap);
    cmd.env_remove("CLAUDECODE")
        .env_remove("CLAUDE_CODE_ENTRYPOINT")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    // Base read-only rootfs + virtual filesystems + clean /tmp + hidden host $HOME
    cmd.args(["--ro-bind", "/", "/"])
        .args(["--dev", "/dev"])
        .args(["--proc", "/proc"])
        .args(["--tmpfs", "/tmp"])
        .arg("--tmpfs")
        .arg(&prepared.host_home);

    // Selectively expose safe runtime tool directories under <host_home> (read-only).
    for rel in SAFE_HOST_RUNTIME_DIRS {
        let host_dir = prepared.host_home.join(rel);
        if host_dir.exists() {
            cmd.arg("--ro-bind").arg(&host_dir).arg(&host_dir);
        }
    }

    // Member's writable workspace root (includes uploads/, outputs/, .kitik/, gaps/, .agy-home/).
    cmd.arg("--bind")
        .arg(&prepared.member_root)
        .arg(&prepared.member_root);

    // If kitik_config_dir or jiashun_gaps_dir lives outside member_root, bind it writable too.
    if !prepared.kitik_config_dir.starts_with(&prepared.member_root)
        && prepared.kitik_config_dir.exists()
    {
        cmd.arg("--bind")
            .arg(&prepared.kitik_config_dir)
            .arg(&prepared.kitik_config_dir);
    }
    if !prepared.jiashun_gaps_dir.starts_with(&prepared.member_root)
        && prepared.jiashun_gaps_dir.exists()
    {
        cmd.arg("--bind")
            .arg(&prepared.jiashun_gaps_dir)
            .arg(&prepared.jiashun_gaps_dir);
    }

    // Isolate `agy` home by bind-mounting `<member_root>/.agy-home` over `<host_home>/.gemini`.
    let sandbox_gemini = prepared.host_home.join(".gemini");
    cmd.arg("--bind")
        .arg(&prepared.agy_home)
        .arg(&sandbox_gemini);

    // Mount host `agy` builtin/bin read-only if present on host.
    for sub in ["antigravity-cli/builtin", "antigravity-cli/bin"] {
        let host_sub = sandbox_gemini.join(sub);
        if host_sub.exists() {
            cmd.arg("--ro-bind").arg(&host_sub).arg(&host_sub);
        }
    }

    // Mount each existing readonly_dir read-only, collect `<ro_dir>/bin` for PATH,
    // collect `<ro_dir>/skills` for native `agy` skill discovery, and detect
    // JIASHUN_SHARED_DIR when `<ro_dir>/bin/jiashun` exists.
    let mut ro_bin_dirs: Vec<PathBuf> = Vec::new();
    let mut ro_skills_dirs: Vec<PathBuf> = Vec::new();
    let mut detected_jiashun_shared_dir: Option<PathBuf> = None;

    for ro_dir in &prepared.readonly_dirs {
        if !ro_dir.exists() {
            continue;
        }
        cmd.arg("--ro-bind").arg(ro_dir).arg(ro_dir);

        let bin_dir = ro_dir.join("bin");
        if bin_dir.is_dir() {
            ro_bin_dirs.push(bin_dir.clone());
            if detected_jiashun_shared_dir.is_none() && bin_dir.join("jiashun").is_file() {
                detected_jiashun_shared_dir = Some(ro_dir.clone());
            }
        }

        let skills_dir = ro_dir.join("skills");
        if skills_dir.is_dir() {
            ro_skills_dirs.push(skills_dir);
        }
    }

    // Mount shared skills read-only into `<host_home>/.gemini/skills` and
    // `<host_home>/.gemini/config/skills` so `agy` natively discovers all
    // shared skills inside the sandbox without allowing writes.
    mount_readonly_skills(&mut cmd, &ro_skills_dirs, &sandbox_gemini.join("skills"));
    mount_readonly_skills(
        &mut cmd,
        &ro_skills_dirs,
        &sandbox_gemini.join("config").join("skills"),
    );

    // Namespace isolation & lifecycle flags (no --unshare-net in Phase 1).
    cmd.arg("--unshare-pid")
        .arg("--die-with-parent")
        .arg("--chdir")
        .arg(&prepared.member_root);

    // Clean sensitive inherited env vars that must never leak into the sandbox.
    cmd.args(["--unsetenv", "CLAUDECODE"])
        .args(["--unsetenv", "CLAUDE_CODE_ENTRYPOINT"]);
    if !extra_env.contains_key("KITIK_CONTEXT") {
        cmd.args(["--unsetenv", "KITIK_CONTEXT"]);
    }

    // Core sandbox environment variables.
    let computed_path = build_sandbox_path(&ro_bin_dirs, &prepared.host_home, extra_env.get("PATH"));
    cmd.arg("--setenv")
        .arg("HOME")
        .arg(&prepared.host_home)
        .arg("--setenv")
        .arg("PATH")
        .arg(&computed_path)
        .arg("--setenv")
        .arg("KITIK_CONFIG_DIR")
        .arg(&prepared.kitik_config_dir)
        .arg("--setenv")
        .arg("JIASHUN_GAPS_DIR")
        .arg(&prepared.jiashun_gaps_dir);

    if let Some(shared_dir) = detected_jiashun_shared_dir {
        if !extra_env.contains_key("JIASHUN_SHARED_DIR") {
            cmd.arg("--setenv")
                .arg("JIASHUN_SHARED_DIR")
                .arg(&shared_dir);
        }
    }

    // Deterministic ordering of extra_env, skipping blocked or sandbox-managed keys.
    let mut extra_keys: Vec<&String> = extra_env.keys().collect();
    extra_keys.sort();
    for key in extra_keys {
        if matches!(
            key.as_str(),
            "HOME" | "PATH" | "CLAUDECODE" | "CLAUDE_CODE_ENTRYPOINT" | "KITIK_CONFIG_DIR" | "JIASHUN_GAPS_DIR"
        ) {
            continue;
        }
        if let Some(val) = extra_env.get(key) {
            cmd.arg("--setenv").arg(key).arg(val);
        }
    }

    cmd.arg("--").arg(binary).args(agy_args);
    Ok(cmd)
}

fn mount_readonly_skills(
    cmd: &mut tokio::process::Command,
    skills_dirs: &[PathBuf],
    target_dir: &Path,
) {
    if skills_dirs.is_empty() {
        return;
    }
    if skills_dirs.len() == 1 {
        cmd.arg("--ro-bind").arg(&skills_dirs[0]).arg(target_dir);
        return;
    }
    // Multiple readonly_dirs provide skills/: overlay them into a tmpfs target
    // by binding each individual skill subdirectory read-only.
    cmd.arg("--tmpfs").arg(target_dir);
    let mut seen: HashSet<String> = HashSet::new();
    for dir in skills_dirs {
        if let Ok(entries) = std::fs::read_dir(dir) {
            let mut children: Vec<(String, PathBuf)> = entries
                .filter_map(|e| e.ok())
                .map(|e| (e.file_name().to_string_lossy().into_owned(), e.path()))
                .collect();
            children.sort_by(|a, b| a.0.cmp(&b.0));
            for (name, path) in children {
                if seen.insert(name.clone()) {
                    cmd.arg("--ro-bind").arg(&path).arg(target_dir.join(name));
                }
            }
        }
    }
}

fn build_sandbox_path(
    ro_bin_dirs: &[PathBuf],
    host_home: &Path,
    extra_path: Option<&String>,
) -> String {
    let mut parts: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    let mut push_unique = |p: String| {
        if !p.is_empty() && seen.insert(p.clone()) {
            parts.push(p);
        }
    };

    // 1. Prepend `<ro_dir>/bin` so shared CLIs (e.g. `jiashun`) resolve first.
    for dir in ro_bin_dirs {
        push_unique(dir.to_string_lossy().into_owned());
    }

    // 2. Include extra_env PATH entries if provided.
    if let Some(ep) = extra_path {
        for segment in std::env::split_paths(ep) {
            push_unique(segment.to_string_lossy().into_owned());
        }
    }

    // 3. Include current host PATH.
    if let Some(host_path) = std::env::var_os("PATH") {
        for segment in std::env::split_paths(&host_path) {
            push_unique(segment.to_string_lossy().into_owned());
        }
    }

    // 4. Ensure safe runtime tool bin dirs under host_home (important when
    //    running under systemd with a minimal default PATH).
    for rel in [".local/bin", ".npm-global/bin", ".bun/bin", ".cargo/bin"] {
        let dir = host_home.join(rel);
        if dir.is_dir() {
            push_unique(dir.to_string_lossy().into_owned());
        }
    }

    for sys in ["/usr/local/bin", "/usr/bin", "/bin"] {
        push_unique(sys.to_string());
    }

    parts.join(":")
}

fn sync_secret_file_if_exists(src: &Path, dst: &Path) -> Result<(), String> {
    if !src.is_file() {
        return Ok(());
    }
    let bytes = std::fs::read(src)
        .map_err(|e| format!("failed to read host auth file {}: {e}", src.display()))?;
    atomic_write_file(dst, &bytes, true)
}

fn atomic_write_file(dst: &Path, bytes: &[u8], secret_0600: bool) -> Result<(), String> {
    use std::io::Write;

    let parent = dst
        .parent()
        .ok_or_else(|| format!("destination has no parent dir: {}", dst.display()))?;
    let tmp_name = format!(
        ".{}.tmp.{}",
        dst.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("sandbox"),
        uuid::Uuid::new_v4()
    );
    let tmp_path = parent.join(tmp_name);

    let write_res = (|| -> Result<(), String> {
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            if secret_0600 {
                opts.mode(0o600);
            }
        }
        let mut file = opts
            .open(&tmp_path)
            .map_err(|e| format!("failed to create temp file {}: {e}", tmp_path.display()))?;
        file.write_all(bytes)
            .map_err(|e| format!("failed to write temp file {}: {e}", tmp_path.display()))?;
        file.flush()
            .map_err(|e| format!("failed to flush temp file {}: {e}", tmp_path.display()))?;

        #[cfg(unix)]
        if secret_0600 {
            use std::os::unix::fs::PermissionsExt;
            let perms = std::fs::Permissions::from_mode(0o600);
            std::fs::set_permissions(&tmp_path, perms)
                .map_err(|e| format!("failed to chmod 0600 {}: {e}", tmp_path.display()))?;
        }

        std::fs::rename(&tmp_path, dst)
            .map_err(|e| format!("failed to install {}: {e}", dst.display()))?;
        Ok(())
    })();

    if write_res.is_err() {
        let _ = std::fs::remove_file(&tmp_path);
    }
    write_res
}

fn set_dir_mode_0700(dir: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
    }
    #[cfg(not(unix))]
    {
        let _ = dir;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn unique_temp_dir(prefix: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("{prefix}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn concurrency_limit_parses_and_clamps() {
        assert_eq!(parse_concurrency_limit(None), 6);
        assert_eq!(parse_concurrency_limit(Some("")), 6);
        assert_eq!(parse_concurrency_limit(Some("abc")), 6);
        assert_eq!(parse_concurrency_limit(Some("0")), 1);
        assert_eq!(parse_concurrency_limit(Some("12")), 12);
        assert_eq!(parse_concurrency_limit(Some("999")), 32);
    }

    #[test]
    fn prepare_member_sandbox_syncs_only_auth_files_and_writes_settings() {
        let root = unique_temp_dir("offdesk-sb-prep");
        let fake_home = root.join("home");
        let host_agy = fake_home.join(".gemini/antigravity-cli");
        std::fs::create_dir_all(host_agy.join("brain")).unwrap();
        std::fs::create_dir_all(host_agy.join("conversations")).unwrap();
        std::fs::create_dir_all(host_agy.join("daemon")).unwrap();

        // Host auth files
        std::fs::write(host_agy.join("antigravity-oauth-token"), "oauth-secret-v1").unwrap();
        std::fs::write(fake_home.join(".gemini/oauth_creds.json"), r#"{"token":"x"}"#).unwrap();
        std::fs::write(fake_home.join(".gemini/google_accounts.json"), r#"{"active":"a"}"#).unwrap();
        // Host private state that MUST NEVER be copied
        std::fs::write(host_agy.join("history.jsonl"), "host-secret-history").unwrap();
        std::fs::write(host_agy.join("brain/secret.md"), "host-brain").unwrap();
        std::fs::write(host_agy.join("conversations/c1.pb"), "host-conv").unwrap();
        std::fs::write(host_agy.join("daemon/sock"), "host-daemon").unwrap();

        let shared_ro = root.join("shared-readonly");
        std::fs::create_dir_all(&shared_ro).unwrap();

        let cfg = HeadlessSandboxConfig {
            member_root: "~/Offdesk/shared/jiashun/mary".to_string(),
            readonly_dirs: vec![
                shared_ro.to_string_lossy().into_owned(),
                root.join("does-not-exist").to_string_lossy().into_owned(),
            ],
            kitik_config_dir: None,
            jiashun_gaps_dir: None,
            use_bwrap: true,
        };

        let prepared = prepare_member_sandbox(&cfg, &fake_home).unwrap();
        assert_eq!(
            prepared.member_root,
            fake_home.join("Offdesk/shared/jiashun/mary")
        );
        assert!(prepared.member_root.join("uploads").is_dir());
        assert!(prepared.member_root.join("outputs").is_dir());
        assert!(prepared.member_root.join(".kitik").is_dir());
        assert!(prepared.member_root.join("gaps").is_dir());
        assert!(prepared.agy_home.join("antigravity-cli").is_dir());

        // Auth files copied with 0600
        let copied_token = prepared.agy_home.join("antigravity-cli/antigravity-oauth-token");
        assert_eq!(std::fs::read_to_string(&copied_token).unwrap(), "oauth-secret-v1");
        assert_eq!(
            std::fs::read_to_string(prepared.agy_home.join("oauth_creds.json")).unwrap(),
            r#"{"token":"x"}"#
        );
        assert_eq!(
            std::fs::read_to_string(prepared.agy_home.join("google_accounts.json")).unwrap(),
            r#"{"active":"a"}"#
        );

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&copied_token).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }

        // Private host state NOT copied
        assert!(!prepared.agy_home.join("antigravity-cli/brain").exists());
        assert!(!prepared.agy_home.join("antigravity-cli/conversations").exists());
        assert!(!prepared.agy_home.join("antigravity-cli/history.jsonl").exists());
        assert!(!prepared.agy_home.join("antigravity-cli/daemon").exists());

        // sandbox-settings.json lists member_root + existing readonly_dirs only
        let settings: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&prepared.sandbox_settings_path).unwrap())
                .unwrap();
        let trusted = settings["trustedWorkspaces"].as_array().unwrap();
        assert_eq!(trusted.len(), 2);
        assert_eq!(
            trusted[0].as_str().unwrap(),
            prepared.member_root.to_string_lossy()
        );
        assert_eq!(trusted[1].as_str().unwrap(), shared_ro.to_string_lossy());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn bwrap_hides_host_credentials_and_colleague_dir() {
        let root = unique_temp_dir("offdesk-bwrap-hide");
        let fake_home = root.join("home");
        std::fs::create_dir_all(fake_home.join(".config/kitik")).unwrap();
        std::fs::create_dir_all(fake_home.join(".ssh")).unwrap();
        std::fs::create_dir_all(fake_home.join(".claude")).unwrap();
        std::fs::create_dir_all(fake_home.join("Offdesk/shared/jiashun/mia")).unwrap();
        std::fs::write(fake_home.join(".config/kitik/credentials.json"), "host-kitik-secret").unwrap();
        std::fs::write(fake_home.join(".ssh/id_rsa"), "host-ssh-secret").unwrap();
        std::fs::write(fake_home.join(".claude/credentials.json"), "host-claude-secret").unwrap();
        std::fs::write(
            fake_home.join("Offdesk/shared/jiashun/mia/secret.txt"),
            "mia-only-secret",
        )
        .unwrap();

        let cfg = HeadlessSandboxConfig {
            member_root: "~/Offdesk/shared/jiashun/mary".to_string(),
            readonly_dirs: vec![],
            kitik_config_dir: None,
            jiashun_gaps_dir: None,
            use_bwrap: true,
        };
        let prepared = prepare_member_sandbox(&cfg, &fake_home).unwrap();

        let script = r#"
check_missing() {
    if [ -e "$1" ]; then
        echo "LEAKED:$1"
        exit 1
    fi
}
check_missing "$HOME/.config/kitik/credentials.json"
check_missing "$HOME/.config/kitik"
check_missing "$HOME/.ssh/id_rsa"
check_missing "$HOME/.ssh"
check_missing "$HOME/.claude/credentials.json"
check_missing "$HOME/.claude"
check_missing "$HOME/Offdesk/shared/jiashun/mia/secret.txt"
check_missing "$HOME/Offdesk/shared/jiashun/mia"
echo "ALL_HIDDEN_OK"
"#;
        let args = vec!["-c".to_string(), script.to_string()];
        let mut cmd = build_bwrap_command(&prepared, "/bin/sh", &args, &HashMap::new()).unwrap();
        let output = cmd.output().await.unwrap();
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        assert!(
            output.status.success(),
            "bwrap command failed: stdout={stdout} stderr={stderr}"
        );
        assert!(stdout.contains("ALL_HIDDEN_OK"), "stdout={stdout}");

        // Also explicitly verify ENOENT via cat on each sensitive path.
        for path in [
            fake_home.join(".config/kitik/credentials.json"),
            fake_home.join(".ssh/id_rsa"),
            fake_home.join(".claude/credentials.json"),
            fake_home.join("Offdesk/shared/jiashun/mia/secret.txt"),
        ] {
            let args = vec![path.to_string_lossy().into_owned()];
            let mut cmd = build_bwrap_command(&prepared, "/bin/cat", &args, &HashMap::new()).unwrap();
            let out = cmd.output().await.unwrap();
            assert!(!out.status.success(), "cat unexpectedly succeeded for {}", path.display());
            let err = String::from_utf8_lossy(&out.stderr);
            assert!(
                err.contains("No such file or directory"),
                "expected ENOENT for {}, got stderr={err}",
                path.display()
            );
        }

        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn bwrap_allows_member_rw_and_enforces_readonly_dirs() {
        let root = unique_temp_dir("offdesk-bwrap-rw-ro");
        let fake_home = root.join("home");
        let ro_dir = root.join("shared-readonly");
        std::fs::create_dir_all(&fake_home).unwrap();
        std::fs::create_dir_all(&ro_dir).unwrap();
        std::fs::write(ro_dir.join("skill.md"), "# Shared Skill Content").unwrap();

        let cfg = HeadlessSandboxConfig {
            member_root: "~/Offdesk/shared/jiashun/mary".to_string(),
            readonly_dirs: vec![ro_dir.to_string_lossy().into_owned()],
            kitik_config_dir: None,
            jiashun_gaps_dir: None,
            use_bwrap: true,
        };
        let prepared = prepare_member_sandbox(&cfg, &fake_home).unwrap();

        let ro_str = ro_dir.to_string_lossy().into_owned();
        let script = format!(
            r#"
set -e
printf 'PNGDATA' > ./outputs/test.png
printf '{{"gap":"g1"}}' > ./gaps/g1.json
cat "{ro_str}/skill.md"
if sh -c 'echo hack > "{ro_str}/pwned.txt"' 2>./outputs/ro_err.txt; then
    echo "UNEXPECTED_WRITE_SUCCESS"
    exit 1
fi
echo "RW_AND_RO_OK"
"#
        );
        let args = vec!["-c".to_string(), script];
        let mut cmd = build_bwrap_command(&prepared, "/bin/sh", &args, &HashMap::new()).unwrap();
        let output = cmd.output().await.unwrap();
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        assert!(
            output.status.success(),
            "bwrap rw/ro test failed: stdout={stdout} stderr={stderr}"
        );
        assert!(stdout.contains("# Shared Skill Content"), "stdout={stdout}");
        assert!(stdout.contains("RW_AND_RO_OK"), "stdout={stdout}");

        // Verify writes persisted in member_root on host, and readonly write failed with EROFS.
        assert_eq!(
            std::fs::read_to_string(prepared.member_root.join("outputs/test.png")).unwrap(),
            "PNGDATA"
        );
        assert_eq!(
            std::fs::read_to_string(prepared.member_root.join("gaps/g1.json")).unwrap(),
            r#"{"gap":"g1"}"#
        );
        let ro_err =
            std::fs::read_to_string(prepared.member_root.join("outputs/ro_err.txt")).unwrap();
        assert!(
            ro_err.contains("Read-only file system"),
            "expected EROFS, got: {ro_err}"
        );
        assert!(!ro_dir.join("pwned.txt").exists());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn bwrap_env_and_concurrent_two_members() {
        let root = unique_temp_dir("offdesk-bwrap-concurrent");
        let fake_home = root.join("home");
        std::fs::create_dir_all(&fake_home).unwrap();

        let mary_cfg = HeadlessSandboxConfig {
            member_root: "~/Offdesk/shared/jiashun/mary".to_string(),
            readonly_dirs: vec![],
            kitik_config_dir: None,
            jiashun_gaps_dir: None,
            use_bwrap: true,
        };
        let mia_cfg = HeadlessSandboxConfig {
            member_root: "~/Offdesk/shared/jiashun/mia".to_string(),
            readonly_dirs: vec![],
            kitik_config_dir: None,
            jiashun_gaps_dir: None,
            use_bwrap: true,
        };

        let mary_prep = prepare_member_sandbox(&mary_cfg, &fake_home).unwrap();
        let mia_prep = prepare_member_sandbox(&mia_cfg, &fake_home).unwrap();

        std::fs::write(mary_prep.member_root.join("marker.txt"), "MARY_SECRET_123").unwrap();
        std::fs::write(mia_prep.member_root.join("marker.txt"), "MIA_SECRET_456").unwrap();

        let mary_script = format!(
            r#"
set -e
test "$KITIK_CONFIG_DIR" = "{}"
test "$JIASHUN_GAPS_DIR" = "{}"
grep -q "MARY_SECRET_123" ./marker.txt
if [ -e "{}/marker.txt" ]; then echo "SAW_MIA"; exit 1; fi
echo "MARY_OK:$KITIK_CONFIG_DIR:$JIASHUN_GAPS_DIR"
"#,
            mary_prep.kitik_config_dir.display(),
            mary_prep.jiashun_gaps_dir.display(),
            mia_prep.member_root.display(),
        );
        let mia_script = format!(
            r#"
set -e
test "$KITIK_CONFIG_DIR" = "{}"
test "$JIASHUN_GAPS_DIR" = "{}"
grep -q "MIA_SECRET_456" ./marker.txt
if [ -e "{}/marker.txt" ]; then echo "SAW_MARY"; exit 1; fi
echo "MIA_OK:$KITIK_CONFIG_DIR:$JIASHUN_GAPS_DIR"
"#,
            mia_prep.kitik_config_dir.display(),
            mia_prep.jiashun_gaps_dir.display(),
            mary_prep.member_root.display(),
        );

        let mary_task = tokio::spawn(async move {
            let args = vec!["-c".to_string(), mary_script];
            let mut cmd = build_bwrap_command(&mary_prep, "/bin/sh", &args, &HashMap::new()).unwrap();
            cmd.output().await.unwrap()
        });
        let mia_task = tokio::spawn(async move {
            let args = vec!["-c".to_string(), mia_script];
            let mut cmd = build_bwrap_command(&mia_prep, "/bin/sh", &args, &HashMap::new()).unwrap();
            cmd.output().await.unwrap()
        });

        let (mary_out, mia_out) = tokio::join!(mary_task, mia_task);
        let mary_out = mary_out.unwrap();
        let mia_out = mia_out.unwrap();

        assert!(
            mary_out.status.success(),
            "mary failed: stdout={} stderr={}",
            String::from_utf8_lossy(&mary_out.stdout),
            String::from_utf8_lossy(&mary_out.stderr)
        );
        assert!(
            mia_out.status.success(),
            "mia failed: stdout={} stderr={}",
            String::from_utf8_lossy(&mia_out.stdout),
            String::from_utf8_lossy(&mia_out.stderr)
        );
        assert!(String::from_utf8_lossy(&mary_out.stdout).contains("MARY_OK:"));
        assert!(String::from_utf8_lossy(&mia_out.stdout).contains("MIA_OK:"));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn bwrap_runs_real_jiashun_cli_and_writes_member_gaps() {
        let shared_ro = PathBuf::from("/home/chareice/projects/jiashun-agents/shared-readonly");
        if !shared_ro.join("bin/jiashun").is_file() {
            eprintln!("skipping: {} not present on this host", shared_ro.display());
            return;
        }
        let host_home = dirs::home_dir().expect("host HOME");
        let scratch = unique_temp_dir("offdesk-bwrap-jiashun");
        let member_root = scratch.join("mary");

        let cfg = HeadlessSandboxConfig {
            member_root: member_root.to_string_lossy().into_owned(),
            readonly_dirs: vec![shared_ro.to_string_lossy().into_owned()],
            kitik_config_dir: None,
            jiashun_gaps_dir: None,
            use_bwrap: true,
        };
        let prepared = prepare_member_sandbox(&cfg, &host_home).unwrap();

        // Verify:
        // 1) `jiashun` is on PATH (via prepended `<ro_dir>/bin`) and `jiashun capabilities` works
        // 2) `$HOME/.gemini/skills` and `$HOME/.gemini/config/skills` contain jiashun-* skills (read-only)
        // 3) `jiashun gap add` writes into `$JIASHUN_GAPS_DIR/knowledge-gaps.jsonl`
        // 4) `SALESPERSON_SANDBOX_RULES.md` is loaded by `load_sandbox_rules`
        let rules = load_sandbox_rules(&prepared);
        assert!(
            rules.as_deref().is_some_and(|r| r.contains("铁律")),
            "expected SALESPERSON_SANDBOX_RULES.md to be loaded"
        );

        let script = r#"
set -e
command -v jiashun
jiashun capabilities | grep -q '"ok": true'
test -d "$HOME/.gemini/skills/jiashun-customer-reply"
test -d "$HOME/.gemini/config/skills/jiashun-customer-reply"
jiashun gap add --topic "bwrap-test-topic" --question "Can we do reflective puff print?" --reporter "mary-test"
test -f "$JIASHUN_GAPS_DIR/knowledge-gaps.jsonl"
grep -q "bwrap-test-topic" "$JIASHUN_GAPS_DIR/knowledge-gaps.jsonl"
echo "JIASHUN_SANDBOX_OK"
"#;
        let args = vec!["-c".to_string(), script.to_string()];
        let mut cmd = build_bwrap_command(&prepared, "/bin/sh", &args, &HashMap::new()).unwrap();
        let output = cmd.output().await.unwrap();
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        assert!(
            output.status.success(),
            "jiashun bwrap test failed: stdout={stdout} stderr={stderr}"
        );
        assert!(stdout.contains("JIASHUN_SANDBOX_OK"), "stdout={stdout}");

        // Verify the gap file exists on host inside member's isolated gaps dir.
        let gap_file = prepared.jiashun_gaps_dir.join("knowledge-gaps.jsonl");
        let gap_contents = std::fs::read_to_string(&gap_file).unwrap();
        assert!(gap_contents.contains("bwrap-test-topic"));

        let _ = std::fs::remove_dir_all(&scratch);
    }
}
