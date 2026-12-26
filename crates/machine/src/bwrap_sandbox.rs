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

const OFFDESK_EMBED_TOOL_SCRIPT: &str = include_str!("offdesk_embed_tool.py");

/// Sensitive host credential and control environment variables that MUST NEVER
/// leak from the host process environment or be re-injected via `extra_env`
/// into a `bwrap` sandbox.
pub const BLOCKED_SANDBOX_ENV_VARS: &[&str] = &[
    "CLAUDECODE",
    "CLAUDE_CODE_ENTRYPOINT",
    "OFFDESK_TOKEN",
    "OFFDESK_API_TOKEN",
    "OFFDESK_HUB_TOKEN",
    "OFFDESK_NODE_TOKEN",
    "OFFDESK_MACHINE_TOKEN",
    "OFFDESK_PROVIDER_S2S_KEY",
    "OFFDESK_EMBED_S2S_KEY",
    "OFFDESK_TERMINAL_ID",
    "OFFDESK_SESSION",
    "OFFDESK_RUN_ID",
    "OFFDESK_EXTERNAL_REF",
    "GH_TOKEN",
    "GITHUB_TOKEN",
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
];

fn is_blocked_sandbox_env(key: &str) -> bool {
    BLOCKED_SANDBOX_ENV_VARS
        .iter()
        .any(|blocked| blocked.eq_ignore_ascii_case(key))
}

/// Returns true when the sandbox capability profile is explicitly `read_only`
/// (case-insensitive).
pub fn is_read_only_capability_profile(extra_env: &HashMap<String, String>) -> bool {
    extra_env
        .get("OFFDESK_SANDBOX_CAPABILITY_PROFILE")
        .is_some_and(|v| v.trim().eq_ignore_ascii_case("read_only"))
}

/// Returns true for customer-scoped credentials/identifiers that MUST NEVER
/// enter a `read_only` capability profile sandbox.
pub fn is_stripped_in_read_only_profile(key: &str) -> bool {
    key.eq_ignore_ascii_case("OFFDESK_SANDBOX_CUSTOMER_ID")
        || key.eq_ignore_ascii_case("OFFDESK_CUSTOMER_ACCESS_TOKEN")
}

/// Non-secret sandbox metadata and path environment variables that are exempt
/// from secret redaction and Vault secret prompt listing across agent runners.
pub fn is_non_secret_sandbox_env(key: &str) -> bool {
    matches!(
        key,
        "OFFDESK_TERMINAL_ID"
            | "OFFDESK_SESSION"
            | "OFFDESK_SANDBOX_API_URL"
            | "OFFDESK_SANDBOX_CUSTOMER_ID"
            | "OFFDESK_SANDBOX_CAPABILITY_PROFILE"
            | "OFFDESK_SANDBOX_SCOPE_TYPE"
            | "OFFDESK_SANDBOX_PARTITION_KEY"
            | "OFFDESK_KITIK_AUTH_LOCK_FILE"
            | "JIASHUN_OUTPUTS_DIR"
            | "JIASHUN_GAPS_DIR"
            | "JIASHUN_SHARED_DIR"
            | "KITIK_CONFIG_DIR"
    )
}

/// Safe runtime tool directories under `<host_home>` that may be mounted
/// read-only inside the sandbox when present on the host.
/// NEVER includes `.config`, `.ssh`, `.aws`, `.claude`, `.gemini`,
/// `.cache/google-chrome`, or any personal browser profile/cookie directories.
const SAFE_HOST_RUNTIME_DIRS: &[&str] = &[
    ".local",
    ".npm-global",
    ".bun",
    ".cargo/bin",
    ".nvm",
    ".pyenv",
    ".cache/ms-playwright",
    ".cache/puppeteer",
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
    pub agy_bin_dir: PathBuf,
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
    let agy_bin_dir = agy_home.join("bin");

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
        &agy_bin_dir,
    ] {
        std::fs::create_dir_all(dir)
            .map_err(|e| format!("failed to create sandbox dir {}: {e}", dir.display()))?;
    }

    set_dir_mode_0700(&kitik_config_dir);
    set_dir_mode_0700(&agy_home);

    // Atomically install the read-only sandbox bridge CLI (`offdesk-embed-tool`, mode 0755).
    atomic_write_file(
        &agy_bin_dir.join("offdesk-embed-tool"),
        OFFDESK_EMBED_TOOL_SCRIPT.as_bytes(),
        Some(0o755),
    )?;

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
    atomic_write_file(&sandbox_settings_path, &settings_bytes, None)?;

    Ok(PreparedSandbox {
        host_home: host_home.to_path_buf(),
        member_root,
        agy_home,
        agy_bin_dir,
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

/// Sanitize a customer id into a single safe directory name under `outputs/`.
pub fn sanitize_customer_dir(customer_id: &str) -> String {
    let mut out = String::new();
    for ch in customer_id.trim().chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.') {
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    let cleaned = out.trim_matches('.').to_string();
    let truncated: String = cleaned.chars().take(96).collect();
    if truncated.is_empty() || truncated == "." || truncated == ".." {
        "customer".to_string()
    } else {
        truncated
    }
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
    let is_read_only = is_read_only_capability_profile(extra_env);
    let mut cmd = tokio::process::Command::new(bwrap);
    for var in BLOCKED_SANDBOX_ENV_VARS {
        cmd.env_remove(var);
    }
    if is_read_only {
        cmd.env_remove("OFFDESK_SANDBOX_CUSTOMER_ID");
        cmd.env_remove("OFFDESK_CUSTOMER_ACCESS_TOKEN");
    }
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    // Base read-only rootfs + virtual filesystems + isolated /dev/shm + clean /tmp + hidden host $HOME
    cmd.args(["--ro-bind", "/", "/"])
        .args(["--dev", "/dev"])
        .args(["--tmpfs", "/dev/shm"])
        .args(["--proc", "/proc"])
        .args(["--tmpfs", "/tmp"])
        .arg("--tmpfs")
        .arg(&prepared.host_home);

    // Selectively expose safe runtime tool directories under <host_home> (read-only).
    for rel in SAFE_HOST_RUNTIME_DIRS {
        let host_dir = prepared.host_home.join(rel);
        if host_dir.is_dir() {
            cmd.arg("--ro-bind").arg(&host_dir).arg(&host_dir);
        }
    }

    // Member's writable workspace root (includes uploads/, outputs/, .kitik/, gaps/, .agy-home/).
    cmd.arg("--bind")
        .arg(&prepared.member_root)
        .arg(&prepared.member_root);

    // Physical per-customer or workspace outputs isolation:
    // - In non-`read_only` mode with `OFFDESK_SANDBOX_CUSTOMER_ID`, bind-mount
    //   `<member_root>/outputs/<safe_customer_id>` onto `<member_root>/outputs`.
    // - In `read_only` profile or `workspace` scope (where customer ID is absent or stripped),
    //   bind-mount `<member_root>/outputs/workspace` onto `<member_root>/outputs` so customer
    //   output subdirectories are physically unreachable (`ENOENT`) inside the sandbox.
    let sandbox_outputs_dir = prepared.member_root.join("outputs");
    let is_workspace_scope = extra_env
        .get("OFFDESK_SANDBOX_SCOPE_TYPE")
        .is_some_and(|v| v.trim().eq_ignore_ascii_case("workspace"));
    if !is_read_only {
        if let Some(raw_cid) = extra_env
            .get("OFFDESK_SANDBOX_CUSTOMER_ID")
            .map(String::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let host_customer_outputs = sandbox_outputs_dir.join(sanitize_customer_dir(raw_cid));
            std::fs::create_dir_all(&host_customer_outputs).map_err(|e| {
                format!(
                    "failed to create customer outputs dir {}: {e}",
                    host_customer_outputs.display()
                )
            })?;
            cmd.arg("--bind")
                .arg(&host_customer_outputs)
                .arg(&sandbox_outputs_dir);
        } else if is_workspace_scope {
            let host_workspace_outputs = sandbox_outputs_dir.join("workspace");
            std::fs::create_dir_all(&host_workspace_outputs).map_err(|e| {
                format!(
                    "failed to create workspace outputs dir {}: {e}",
                    host_workspace_outputs.display()
                )
            })?;
            cmd.arg("--bind")
                .arg(&host_workspace_outputs)
                .arg(&sandbox_outputs_dir);
        }
    } else {
        let host_workspace_outputs = sandbox_outputs_dir.join("workspace");
        std::fs::create_dir_all(&host_workspace_outputs).map_err(|e| {
            format!(
                "failed to create workspace outputs dir {}: {e}",
                host_workspace_outputs.display()
            )
        })?;
        cmd.arg("--bind")
            .arg(&host_workspace_outputs)
            .arg(&sandbox_outputs_dir);
    }

    // Lock `<agy_home>/bin` read-only at its member_root path as well so the sandbox
    // cannot tamper with `offdesk-embed-tool` through the writable member_root bind.
    if prepared.agy_bin_dir.is_dir() {
        cmd.arg("--ro-bind")
            .arg(&prepared.agy_bin_dir)
            .arg(&prepared.agy_bin_dir);
    }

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

    // Mount `<agy_home>/bin` read-only at `<sandbox_gemini>/bin` and add it to PATH
    // so `offdesk-embed-tool` is runnable inside `bwrap` and immutable (`EROFS`).
    let mut ro_bin_dirs: Vec<PathBuf> = Vec::new();
    let sandbox_embed_bin = sandbox_gemini.join("bin");
    if prepared.agy_bin_dir.is_dir() {
        if sandbox_embed_bin != prepared.agy_bin_dir {
            cmd.arg("--ro-bind")
                .arg(&prepared.agy_bin_dir)
                .arg(&sandbox_embed_bin);
        }
        ro_bin_dirs.push(sandbox_embed_bin);
    }

    // Mount host `agy` builtin skills/templates read-only if present on host.
    // Never mount `antigravity-cli/bin` read-only: `agy` atomically writes
    // `.agentapi.<hash>.tmp` into `~/.gemini/antigravity-cli/bin/` on every
    // `run_command`, so a read-only bind mount causes EROFS on every command.
    let host_builtin = sandbox_gemini.join("antigravity-cli/builtin");
    if host_builtin.exists() {
        cmd.arg("--ro-bind").arg(&host_builtin).arg(&host_builtin);
    }

    // Mount each existing readonly_dir read-only, collect `<ro_dir>/bin` for PATH,
    // collect `<ro_dir>/skills` for native `agy` skill discovery, and detect
    // JIASHUN_SHARED_DIR when `<ro_dir>/bin/jiashun` exists.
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
    for var in BLOCKED_SANDBOX_ENV_VARS {
        cmd.args(["--unsetenv", var]);
    }
    for var in [
        "KITIK_CONTEXT",
        "OFFDESK_SANDBOX_API_URL",
        "OFFDESK_SANDBOX_TOKEN",
        "OFFDESK_SANDBOX_CUSTOMER_ID",
        "OFFDESK_CUSTOMER_ACCESS_TOKEN",
        "OFFDESK_SANDBOX_CAPABILITY_PROFILE",
        "OFFDESK_SANDBOX_SCOPE_TYPE",
        "OFFDESK_SANDBOX_PARTITION_KEY",
    ] {
        let stripped = is_read_only && is_stripped_in_read_only_profile(var);
        if stripped || !extra_env.contains_key(var) {
            cmd.args(["--unsetenv", var]);
        }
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
        .arg(&prepared.jiashun_gaps_dir)
        .arg("--setenv")
        .arg("JIASHUN_OUTPUTS_DIR")
        .arg(&sandbox_outputs_dir);

    let has_custom_kitik_lock = extra_env
        .get("OFFDESK_KITIK_AUTH_LOCK_FILE")
        .is_some_and(|v| !v.trim().is_empty());
    if !has_custom_kitik_lock {
        let default_lock_file =
            crate::kitik_auth::kitik_auth_lock_path(&prepared.kitik_config_dir);
        cmd.arg("--setenv")
            .arg("OFFDESK_KITIK_AUTH_LOCK_FILE")
            .arg(&default_lock_file);
    }

    if let Some(shared_dir) = detected_jiashun_shared_dir {
        if !extra_env.contains_key("JIASHUN_SHARED_DIR") {
            cmd.arg("--setenv")
                .arg("JIASHUN_SHARED_DIR")
                .arg(&shared_dir);
        }
    }

    // Point Playwright/Puppeteer at the read-only mounted host browser caches when present
    // so headless Chromium inside bwrap resolves binaries even if HOME or XDG_CACHE_HOME
    // is overridden. Unset inherited host values when the cache directory is absent.
    let host_playwright_cache = prepared.host_home.join(".cache/ms-playwright");
    if host_playwright_cache.is_dir() {
        if !extra_env.contains_key("PLAYWRIGHT_BROWSERS_PATH") {
            cmd.arg("--setenv")
                .arg("PLAYWRIGHT_BROWSERS_PATH")
                .arg(&host_playwright_cache);
        }
    } else if !extra_env.contains_key("PLAYWRIGHT_BROWSERS_PATH") {
        cmd.args(["--unsetenv", "PLAYWRIGHT_BROWSERS_PATH"]);
    }

    let host_puppeteer_cache = prepared.host_home.join(".cache/puppeteer");
    if host_puppeteer_cache.is_dir() {
        if !extra_env.contains_key("PUPPETEER_CACHE_DIR") {
            cmd.arg("--setenv")
                .arg("PUPPETEER_CACHE_DIR")
                .arg(&host_puppeteer_cache);
        }
    } else if !extra_env.contains_key("PUPPETEER_CACHE_DIR") {
        cmd.args(["--unsetenv", "PUPPETEER_CACHE_DIR"]);
    }

    // Deterministic ordering of extra_env, skipping blocked or sandbox-managed keys.
    // Explicitly forwards Hub-minted `OFFDESK_SANDBOX_API_URL`, `OFFDESK_SANDBOX_TOKEN`,
    // `OFFDESK_SANDBOX_CUSTOMER_ID`, `OFFDESK_SANDBOX_CAPABILITY_PROFILE`,
    // `OFFDESK_SANDBOX_SCOPE_TYPE`, `OFFDESK_SANDBOX_PARTITION_KEY`,
    // `OFFDESK_KITIK_AUTH_LOCK_FILE`, etc. while NEVER allowing blocked host token vars
    // or customer-scoped vars inside a `read_only` capability profile.
    let mut extra_keys: Vec<&String> = extra_env.keys().collect();
    extra_keys.sort();
    for key in extra_keys {
        if is_blocked_sandbox_env(key)
            || matches!(
                key.as_str(),
                "HOME" | "PATH" | "KITIK_CONFIG_DIR" | "JIASHUN_GAPS_DIR" | "JIASHUN_OUTPUTS_DIR"
            )
        {
            continue;
        }
        if is_read_only && is_stripped_in_read_only_profile(key) {
            continue;
        }
        if key == "OFFDESK_KITIK_AUTH_LOCK_FILE" && !has_custom_kitik_lock {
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
    atomic_write_file(dst, &bytes, Some(0o600))
}

fn atomic_write_file(dst: &Path, bytes: &[u8], file_mode: Option<u32>) -> Result<(), String> {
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
            if let Some(mode) = file_mode {
                opts.mode(mode);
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
        if let Some(mode) = file_mode {
            use std::os::unix::fs::PermissionsExt;
            let perms = std::fs::Permissions::from_mode(mode);
            std::fs::set_permissions(&tmp_path, perms)
                .map_err(|e| format!("failed to chmod {mode:o} {}: {e}", tmp_path.display()))?;
        }
        #[cfg(not(unix))]
        let _ = file_mode;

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

    #[test]
    fn build_bwrap_command_scrubs_blocked_host_env_and_forwards_sandbox_env() {
        if find_bwrap_binary().is_err() {
            eprintln!("skipping: bwrap not installed");
            return;
        }
        let root = unique_temp_dir("offdesk-bwrap-env-unit");
        let fake_home = root.join("home");
        std::fs::create_dir_all(&fake_home).unwrap();

        let cfg = HeadlessSandboxConfig {
            member_root: "~/Offdesk/shared/jiashun/mary".to_string(),
            readonly_dirs: vec![],
            kitik_config_dir: None,
            jiashun_gaps_dir: None,
            use_bwrap: true,
        };
        let prepared = prepare_member_sandbox(&cfg, &fake_home).unwrap();

        // Verify offdesk-embed-tool installed with 0755
        let tool_path = prepared.agy_bin_dir.join("offdesk-embed-tool");
        assert!(tool_path.is_file());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&tool_path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o755);
        }

        // Feed ALL blocked host vars + allowed sandbox vars via extra_env
        let mut extra_env = HashMap::new();
        for blocked in BLOCKED_SANDBOX_ENV_VARS {
            extra_env.insert((*blocked).to_string(), "should-never-leak".to_string());
        }
        extra_env.insert(
            "OFFDESK_SANDBOX_API_URL".to_string(),
            "http://127.0.0.1:4317".to_string(),
        );
        extra_env.insert(
            "OFFDESK_SANDBOX_TOKEN".to_string(),
            "sandbox-jwt-token-123".to_string(),
        );
        extra_env.insert(
            "OFFDESK_SANDBOX_CUSTOMER_ID".to_string(),
            "cust-42".to_string(),
        );

        let cmd = build_bwrap_command(&prepared, "/bin/sh", &[], &extra_env).unwrap();
        let args: Vec<String> = cmd
            .as_std()
            .get_args()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();

        // Collect all --unsetenv and --setenv pairs
        let mut unset_vars: HashSet<String> = HashSet::new();
        let mut set_vars: HashMap<String, String> = HashMap::new();
        let mut ro_binds: Vec<(String, String)> = Vec::new();
        let mut i = 0;
        while i < args.len() {
            match args[i].as_str() {
                "--unsetenv" if i + 1 < args.len() => {
                    unset_vars.insert(args[i + 1].clone());
                    i += 2;
                }
                "--setenv" if i + 2 < args.len() => {
                    set_vars.insert(args[i + 1].clone(), args[i + 2].clone());
                    i += 3;
                }
                "--ro-bind" if i + 2 < args.len() => {
                    ro_binds.push((args[i + 1].clone(), args[i + 2].clone()));
                    i += 3;
                }
                _ => i += 1,
            }
        }

        for blocked in BLOCKED_SANDBOX_ENV_VARS {
            assert!(
                unset_vars.contains(*blocked),
                "missing --unsetenv for blocked var {blocked}"
            );
            assert!(
                !set_vars.contains_key(*blocked),
                "blocked var {blocked} must NEVER be passed via --setenv"
            );
        }

        assert_eq!(
            set_vars.get("OFFDESK_SANDBOX_API_URL").map(String::as_str),
            Some("http://127.0.0.1:4317")
        );
        assert_eq!(
            set_vars.get("OFFDESK_SANDBOX_TOKEN").map(String::as_str),
            Some("sandbox-jwt-token-123")
        );
        assert_eq!(
            set_vars
                .get("OFFDESK_SANDBOX_CUSTOMER_ID")
                .map(String::as_str),
            Some("cust-42")
        );

        let expected_sandbox_bin = prepared
            .host_home
            .join(".gemini/bin")
            .to_string_lossy()
            .into_owned();
        let expected_agy_bin = prepared.agy_bin_dir.to_string_lossy().into_owned();
        assert!(
            ro_binds
                .iter()
                .any(|(src, dst)| src == &expected_agy_bin && dst == &expected_sandbox_bin),
            "expected --ro-bind of {expected_agy_bin} -> {expected_sandbox_bin}"
        );
        assert!(
            set_vars
                .get("PATH")
                .is_some_and(|p| p.split(':').any(|seg| seg == expected_sandbox_bin)),
            "expected {expected_sandbox_bin} in PATH"
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(target_os = "linux")]
    #[derive(Debug, Clone)]
    struct RecordedHttpRequest {
        method: String,
        target: String,
        auth: Option<String>,
        body: String,
    }

    #[cfg(target_os = "linux")]
    async fn spawn_mock_sandbox_hub() -> (
        String,
        Arc<std::sync::Mutex<Vec<RecordedHttpRequest>>>,
        tokio::task::JoinHandle<()>,
    ) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let recorded = Arc::new(std::sync::Mutex::new(Vec::<RecordedHttpRequest>::new()));
        let recorded_bg = recorded.clone();

        let handle = tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                let recorded_conn = recorded_bg.clone();
                tokio::spawn(async move {
                    let mut buf = Vec::new();
                    let mut chunk = [0u8; 4096];
                    let header_end;
                    loop {
                        let n = match stream.read(&mut chunk).await {
                            Ok(0) | Err(_) => return,
                            Ok(n) => n,
                        };
                        buf.extend_from_slice(&chunk[..n]);
                        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                            header_end = pos + 4;
                            break;
                        }
                    }

                    let header_str = String::from_utf8_lossy(&buf[..header_end]).to_string();
                    let mut lines = header_str.lines();
                    let req_line = lines.next().unwrap_or_default();
                    let mut parts = req_line.split_whitespace();
                    let method = parts.next().unwrap_or_default().to_string();
                    let target = parts.next().unwrap_or_default().to_string();

                    let mut content_length = 0usize;
                    let mut auth = None;
                    for line in lines {
                        if let Some((k, v)) = line.split_once(':') {
                            let k_lower = k.trim().to_ascii_lowercase();
                            let v_trim = v.trim();
                            if k_lower == "content-length" {
                                content_length = v_trim.parse().unwrap_or(0);
                            } else if k_lower == "authorization" {
                                auth = Some(v_trim.to_string());
                            }
                        }
                    }

                    while buf.len() < header_end + content_length {
                        let n = match stream.read(&mut chunk).await {
                            Ok(0) | Err(_) => break,
                            Ok(n) => n,
                        };
                        buf.extend_from_slice(&chunk[..n]);
                    }
                    let body = String::from_utf8_lossy(
                        &buf[header_end..buf.len().min(header_end + content_length)],
                    )
                    .to_string();

                    recorded_conn.lock().unwrap().push(RecordedHttpRequest {
                        method: method.clone(),
                        target: target.clone(),
                        auth,
                        body: body.clone(),
                    });

                    let (status_line, resp_body) = if target == "/api/embed/sandbox/consult"
                        && body.contains("@bot-3211")
                    {
                        (
                            "403 Forbidden",
                            r#"{"error":"target bot is denylisted"}"#.to_string(),
                        )
                    } else {
                        (
                            "200 OK",
                            serde_json::json!({
                                "ok": true,
                                "method": method,
                                "target": target,
                            })
                            .to_string(),
                        )
                    };

                    let resp = format!(
                        "HTTP/1.1 {status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{resp_body}",
                        resp_body.len()
                    );
                    let _ = stream.write_all(resp.as_bytes()).await;
                    let _ = stream.shutdown().await;
                });
            }
        });

        (format!("http://127.0.0.1:{}", addr.port()), recorded, handle)
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn bwrap_scrubs_host_tokens_protects_embed_tool_and_calls_mock_hub() {
        if find_bwrap_binary().is_err()
            || crate::headless_agent::find_binary("python3").is_none()
        {
            eprintln!("skipping: bwrap or python3 unavailable");
            return;
        }

        let (base_url, recorded, server_handle) = spawn_mock_sandbox_hub().await;
        let root = unique_temp_dir("offdesk-bwrap-embed-tool");
        let fake_home = root.join("home");
        std::fs::create_dir_all(&fake_home).unwrap();

        let cfg = HeadlessSandboxConfig {
            member_root: "~/Offdesk/shared/jiashun/mary".to_string(),
            readonly_dirs: vec![],
            kitik_config_dir: None,
            jiashun_gaps_dir: None,
            use_bwrap: true,
        };
        let prepared = prepare_member_sandbox(&cfg, &fake_home).unwrap();

        let mut extra_env = HashMap::new();
        extra_env.insert("OFFDESK_SANDBOX_API_URL".to_string(), base_url.clone());
        extra_env.insert(
            "OFFDESK_SANDBOX_TOKEN".to_string(),
            "sandbox-jwt-test-xyz".to_string(),
        );
        extra_env.insert(
            "OFFDESK_SANDBOX_CUSTOMER_ID".to_string(),
            "cust-888".to_string(),
        );
        // Attempt to sneak blocked host tokens via extra_env — must be ignored.
        extra_env.insert("OFFDESK_TOKEN".to_string(), "leaked-extra-token".to_string());
        extra_env.insert(
            "OFFDESK_PROVIDER_S2S_KEY".to_string(),
            "leaked-s2s-key".to_string(),
        );

        let agy_bin_tool = prepared
            .agy_bin_dir
            .join("offdesk-embed-tool")
            .to_string_lossy()
            .into_owned();

        let script = format!(
            r#"
set -e
# 1. Host tokens MUST NOT be visible inside bwrap
for v in OFFDESK_TOKEN OFFDESK_API_TOKEN OFFDESK_HUB_TOKEN OFFDESK_NODE_TOKEN OFFDESK_MACHINE_TOKEN OFFDESK_PROVIDER_S2S_KEY OFFDESK_EMBED_S2S_KEY OFFDESK_TERMINAL_ID OFFDESK_SESSION OFFDESK_RUN_ID OFFDESK_EXTERNAL_REF GH_TOKEN GITHUB_TOKEN AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY OPENAI_API_KEY ANTHROPIC_API_KEY; do
    eval "val=\${{$v:-}}"
    if [ -n "$val" ]; then
        echo "LEAKED_ENV:$v=$val"
        exit 1
    fi
done

# 2. offdesk-embed-tool must be on PATH and strictly read-only at BOTH mount points
TOOL_PATH="$(command -v offdesk-embed-tool)"
if sh -c "echo pwned > '$TOOL_PATH'" 2>./outputs/tool_ro_1.err; then
    echo "UNEXPECTED_TOOL_WRITE_1"
    exit 1
fi
if sh -c "echo pwned > '{agy_bin_tool}'" 2>./outputs/tool_ro_2.err; then
    echo "UNEXPECTED_TOOL_WRITE_2"
    exit 1
fi

# 3. Call all sandbox endpoints through offdesk-embed-tool
offdesk-embed-tool consult-targets > ./outputs/out1.json
offdesk-embed-tool consult --to @bot-81b4 "查入账" --wait 5 > ./outputs/out2.json
offdesk-embed-tool consult-status c-123 > ./outputs/out3.json
offdesk-embed-tool memory list --topic 报价 --customer-only > ./outputs/out4.json
offdesk-embed-tool memory search "报价" > ./outputs/out5.json
offdesk-embed-tool memory add --topic 报价 "含税12元" > ./outputs/out6.json
offdesk-embed-tool memory forget mem-42 > ./outputs/out7.json

# 4. 403 error must print JSON to stderr and exit 1
if offdesk-embed-tool consult --to @bot-3211 "禁止" > ./outputs/out8.stdout 2> ./outputs/out8.stderr; then
    echo "EXPECTED_403_FAILURE"
    exit 1
fi
echo "EMBED_TOOL_BWRAP_OK"
"#
        );

        let args = vec!["-c".to_string(), script];
        let mut cmd = build_bwrap_command(&prepared, "/bin/sh", &args, &extra_env).unwrap();
        // Inject sensitive vars onto the parent bwrap command env AFTER build_bwrap_command
        // to prove bwrap's own `--unsetenv` flags strip inherited host process env vars!
        cmd.env("OFFDESK_TOKEN", "host-secret-token")
            .env("OFFDESK_PROVIDER_S2S_KEY", "host-s2s-secret")
            .env("GH_TOKEN", "ghp_hostsecret")
            .env("OPENAI_API_KEY", "sk-hostsecret");

        let output = cmd.output().await.unwrap();
        server_handle.abort();

        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        assert!(
            output.status.success(),
            "bwrap embed tool test failed: stdout={stdout} stderr={stderr}"
        );
        assert!(stdout.contains("EMBED_TOOL_BWRAP_OK"), "stdout={stdout}");

        // Verify EROFS on both paths (outputs are isolated under outputs/cust-888/)
        let ro_err_1 = std::fs::read_to_string(
            prepared.member_root.join("outputs/cust-888/tool_ro_1.err"),
        )
        .unwrap();
        let ro_err_2 = std::fs::read_to_string(
            prepared.member_root.join("outputs/cust-888/tool_ro_2.err"),
        )
        .unwrap();
        assert!(
            ro_err_1.contains("Read-only file system"),
            "expected EROFS on PATH tool, got: {ro_err_1}"
        );
        assert!(
            ro_err_2.contains("Read-only file system"),
            "expected EROFS on agy_home/bin tool, got: {ro_err_2}"
        );

        // Verify 403 error JSON on stderr
        let err_403: serde_json::Value = serde_json::from_str(
            std::fs::read_to_string(prepared.member_root.join("outputs/cust-888/out8.stderr"))
                .unwrap()
                .trim(),
        )
        .unwrap();
        assert_eq!(err_403["error"], "target bot is denylisted");
        assert_eq!(err_403["status"], 403);

        // Verify all 8 HTTP requests captured by mock Hub
        let reqs = recorded.lock().unwrap().clone();
        assert_eq!(reqs.len(), 8, "reqs={reqs:#?}");
        for r in &reqs {
            assert_eq!(
                r.auth.as_deref(),
                Some("Bearer sandbox-jwt-test-xyz"),
                "wrong auth header for {r:?}"
            );
        }

        // 1. consult-targets
        assert_eq!(reqs[0].method, "GET");
        assert_eq!(reqs[0].target, "/api/embed/sandbox/consult/targets");

        // 2. consult --to @bot-81b4 "查入账" --wait 5
        assert_eq!(reqs[1].method, "POST");
        assert_eq!(reqs[1].target, "/api/embed/sandbox/consult");
        let consult_body: serde_json::Value = serde_json::from_str(&reqs[1].body).unwrap();
        assert_eq!(consult_body["targetHandle"], "@bot-81b4");
        assert_eq!(consult_body["question"], "查入账");
        assert_eq!(consult_body["customerId"], "cust-888");
        assert_eq!(consult_body["waitTimeoutMs"], 5000);

        // 3. consult-status c-123
        assert_eq!(reqs[2].method, "GET");
        assert_eq!(reqs[2].target, "/api/embed/sandbox/consult/c-123");

        // 4. memory list --topic 报价 --customer-only
        assert_eq!(reqs[3].method, "GET");
        assert_eq!(
            reqs[3].target,
            "/api/embed/sandbox/memory?topic=%E6%8A%A5%E4%BB%B7&include_global=false"
        );

        // 5. memory search "报价"
        assert_eq!(reqs[4].method, "GET");
        assert_eq!(
            reqs[4].target,
            "/api/embed/sandbox/memory/search?q=%E6%8A%A5%E4%BB%B7&limit=10&scope=all"
        );

        // 6. memory add --topic 报价 "含税12元"
        assert_eq!(reqs[5].method, "POST");
        assert_eq!(reqs[5].target, "/api/embed/sandbox/memory");
        let add_body: serde_json::Value = serde_json::from_str(&reqs[5].body).unwrap();
        assert_eq!(add_body["topic"], "报价");
        assert_eq!(add_body["text"], "含税12元");
        assert_eq!(add_body["kind"], "note");
        assert_eq!(add_body["pinned"], false);

        // 7. memory forget mem-42
        assert_eq!(reqs[6].method, "POST");
        assert_eq!(reqs[6].target, "/api/embed/sandbox/memory/mem-42/forget");

        // 8. denied consult
        assert_eq!(reqs[7].method, "POST");
        assert_eq!(reqs[7].target, "/api/embed/sandbox/consult");

        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn bwrap_embed_tool_kitik_customer_verification_fail_closed_and_allow() {
        if find_bwrap_binary().is_err()
            || crate::headless_agent::find_binary("python3").is_none()
        {
            eprintln!("skipping: bwrap or python3 unavailable");
            return;
        }

        let (base_url, recorded, server_handle) = spawn_mock_sandbox_hub().await;
        let root = unique_temp_dir("offdesk-bwrap-kitik-verify");
        let fake_home = root.join("home");
        let mock_ro = root.join("mock-ro");
        let mock_bin = mock_ro.join("bin");
        std::fs::create_dir_all(&fake_home).unwrap();
        std::fs::create_dir_all(&mock_bin).unwrap();

        // Install a mock `kitik` CLI inside readonly_dirs/bin so it wins on PATH inside bwrap.
        // Controlled by `MOCK_KITIK_MODE=deny|allow` and logs calls to `$KITIK_CONFIG_DIR/calls.log`.
        let mock_kitik = mock_bin.join("kitik");
        let mock_kitik_script = r#"#!/usr/bin/env python3
import json, os, sys
log_path = os.path.join(os.environ["KITIK_CONFIG_DIR"], "calls.log")
with open(log_path, "a", encoding="utf-8") as fh:
    fh.write(json.dumps(sys.argv[1:]) + "\n")
mode = os.environ.get("MOCK_KITIK_MODE", "deny")
if mode == "allow":
    print(json.dumps({"items": [{"id": "cust-999", "name": "ACME"}]}))
    sys.exit(0)
elif mode == "forbidden":
    print(json.dumps({"status": 403, "error": "Forbidden"}))
    sys.exit(1)
else:
    print(json.dumps({"items": []}))
    sys.exit(0)
"#;
        atomic_write_file(&mock_kitik, mock_kitik_script.as_bytes(), Some(0o755)).unwrap();

        let cfg = HeadlessSandboxConfig {
            member_root: "~/Offdesk/shared/jiashun/mary".to_string(),
            readonly_dirs: vec![mock_ro.to_string_lossy().into_owned()],
            kitik_config_dir: None,
            jiashun_gaps_dir: None,
            use_bwrap: true,
        };
        let prepared = prepare_member_sandbox(&cfg, &fake_home).unwrap();

        // Create credentials.json inside member's KITIK_CONFIG_DIR so verification activates.
        std::fs::write(
            prepared.kitik_config_dir.join("credentials.json"),
            r#"{"token":"mock-kitik-token"}"#,
        )
        .unwrap();

        // --- Case 1: Reassigned customer (mock kitik returns empty items) -> fail closed, ZERO Hub calls ---
        let mut deny_env = HashMap::new();
        deny_env.insert("OFFDESK_SANDBOX_API_URL".to_string(), base_url.clone());
        deny_env.insert(
            "OFFDESK_SANDBOX_TOKEN".to_string(),
            "sandbox-jwt-kitik".to_string(),
        );
        deny_env.insert(
            "OFFDESK_SANDBOX_CUSTOMER_ID".to_string(),
            "cust-999".to_string(),
        );
        deny_env.insert("MOCK_KITIK_MODE".to_string(), "deny".to_string());

        let deny_script = r#"
set -e
if offdesk-embed-tool memory search "报价" > ./outputs/deny_search.out 2> ./outputs/deny_search.err; then
    echo "UNEXPECTED_SEARCH_SUCCESS"
    exit 1
fi
if offdesk-embed-tool memory add --topic 报价 "含税12元" > ./outputs/deny_add.out 2> ./outputs/deny_add.err; then
    echo "UNEXPECTED_ADD_SUCCESS"
    exit 1
fi
echo "DENY_OK"
"#;
        let deny_args = vec!["-c".to_string(), deny_script.to_string()];
        let mut deny_cmd =
            build_bwrap_command(&prepared, "/bin/sh", &deny_args, &deny_env).unwrap();
        let deny_out = deny_cmd.output().await.unwrap();
        assert!(
            deny_out.status.success(),
            "deny test failed: stdout={} stderr={}",
            String::from_utf8_lossy(&deny_out.stdout),
            String::from_utf8_lossy(&deny_out.stderr)
        );
        assert!(String::from_utf8_lossy(&deny_out.stdout).contains("DENY_OK"));

        let deny_search_err: serde_json::Value = serde_json::from_str(
            std::fs::read_to_string(
                prepared.member_root.join("outputs/cust-999/deny_search.err"),
            )
            .unwrap()
            .trim(),
        )
        .unwrap();
        let deny_add_err: serde_json::Value = serde_json::from_str(
            std::fs::read_to_string(prepared.member_root.join("outputs/cust-999/deny_add.err"))
                .unwrap()
                .trim(),
        )
        .unwrap();
        assert_eq!(
            deny_search_err["error"],
            "customer access not authorized in Kitik"
        );
        assert_eq!(
            deny_add_err["error"],
            "customer access not authorized in Kitik"
        );
        assert_eq!(
            recorded.lock().unwrap().len(),
            0,
            "Hub must NOT be called when Kitik denies customer visibility"
        );

        // --- Case 2: Authorized customer (mock kitik returns matching id) -> succeeds & caches 60s ---
        let _ = std::fs::remove_file(prepared.kitik_config_dir.join("calls.log"));
        let mut allow_env = deny_env.clone();
        allow_env.insert("MOCK_KITIK_MODE".to_string(), "allow".to_string());

        let allow_script = r#"
set -e
offdesk-embed-tool memory search "报价" > ./outputs/allow_search.out
offdesk-embed-tool memory add --topic 报价 "含税12元" > ./outputs/allow_add.out
echo "ALLOW_OK"
"#;
        let allow_args = vec!["-c".to_string(), allow_script.to_string()];
        let mut allow_cmd =
            build_bwrap_command(&prepared, "/bin/sh", &allow_args, &allow_env).unwrap();
        let allow_out = allow_cmd.output().await.unwrap();
        server_handle.abort();

        assert!(
            allow_out.status.success(),
            "allow test failed: stdout={} stderr={}",
            String::from_utf8_lossy(&allow_out.stdout),
            String::from_utf8_lossy(&allow_out.stderr)
        );
        assert!(String::from_utf8_lossy(&allow_out.stdout).contains("ALLOW_OK"));

        // Both memory search & memory add reached Hub
        let reqs = recorded.lock().unwrap().clone();
        assert_eq!(reqs.len(), 2, "expected 2 Hub calls, got {reqs:#?}");
        assert_eq!(
            reqs[0].target,
            "/api/embed/sandbox/memory/search?q=%E6%8A%A5%E4%BB%B7&limit=10&scope=all"
        );
        assert_eq!(reqs[1].target, "/api/embed/sandbox/memory");

        // Verify mock `kitik` was invoked ONCE (second call served by 60s /tmp cache)
        // with exact expected arguments.
        let calls_raw =
            std::fs::read_to_string(prepared.kitik_config_dir.join("calls.log")).unwrap();
        let call_lines: Vec<&str> = calls_raw.lines().collect();
        assert_eq!(
            call_lines.len(),
            1,
            "expected positive verification to be cached for 60s, calls={call_lines:?}"
        );
        let argv: Vec<String> = serde_json::from_str(call_lines[0]).unwrap();
        assert_eq!(
            argv,
            vec![
                "customer-accounts",
                "workspaceItems",
                "--query",
                r#"filter={"id":"cust-999"}"#,
                "--json"
            ]
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn bwrap_isolates_outputs_per_customer_for_same_salesperson() {
        if find_bwrap_binary().is_err() {
            return;
        }
        let root = std::env::temp_dir().join(format!(
            "offdesk-bwrap-cust-outputs-{}",
            uuid::Uuid::new_v4()
        ));
        let fake_home = root.join("home");
        let member_root = fake_home.join("Offdesk/shared/jiashun/mary");
        std::fs::create_dir_all(&fake_home).unwrap();

        let cfg = HeadlessSandboxConfig {
            member_root: member_root.to_string_lossy().into_owned(),
            readonly_dirs: vec![],
            kitik_config_dir: None,
            jiashun_gaps_dir: None,
            use_bwrap: true,
        };
        let prepared = prepare_member_sandbox(&cfg, &fake_home).unwrap();

        // Turn 1: Mary chatting about Customer A writes ./outputs/quote.png and checks $JIASHUN_OUTPUTS_DIR
        let mut env_a = HashMap::new();
        env_a.insert(
            "OFFDESK_SANDBOX_CUSTOMER_ID".to_string(),
            "cust-alpha".to_string(),
        );
        let script_a = vec![
            "-c".to_string(),
            r#"set -e
printf 'ALPHA_QUOTE' > ./outputs/quote.png
printf 'ALPHA_ENV' > "$JIASHUN_OUTPUTS_DIR/env.txt"
echo "A_OK""#
                .to_string(),
        ];
        let out_a = build_bwrap_command(&prepared, "/bin/sh", &script_a, &env_a)
            .unwrap()
            .output()
            .await
            .unwrap();
        assert!(
            out_a.status.success(),
            "cust-alpha bwrap failed: stdout={} stderr={}",
            String::from_utf8_lossy(&out_a.stdout),
            String::from_utf8_lossy(&out_a.stderr)
        );
        assert_eq!(
            std::fs::read_to_string(prepared.member_root.join("outputs/cust-alpha/quote.png"))
                .unwrap(),
            "ALPHA_QUOTE"
        );
        assert_eq!(
            std::fs::read_to_string(prepared.member_root.join("outputs/cust-alpha/env.txt"))
                .unwrap(),
            "ALPHA_ENV"
        );

        // Turn 2: Same salesperson Mary switches to Customer B -> MUST NOT see Customer A's outputs
        // and writing ./outputs/quote.png MUST land in outputs/cust-beta/quote.png without clobbering A!
        let mut env_b = HashMap::new();
        env_b.insert(
            "OFFDESK_SANDBOX_CUSTOMER_ID".to_string(),
            "cust-beta".to_string(),
        );
        let script_b = vec![
            "-c".to_string(),
            r#"set -e
if [ -e ./outputs/quote.png ]; then echo "LEAKED_ALPHA_QUOTE"; exit 1; fi
if [ -e ./outputs/cust-alpha ]; then echo "LEAKED_ALPHA_DIR"; exit 1; fi
printf 'BETA_QUOTE' > ./outputs/quote.png
echo "B_OK""#
                .to_string(),
        ];
        let out_b = build_bwrap_command(&prepared, "/bin/sh", &script_b, &env_b)
            .unwrap()
            .output()
            .await
            .unwrap();
        assert!(
            out_b.status.success(),
            "cust-beta bwrap failed: stdout={} stderr={}",
            String::from_utf8_lossy(&out_b.stdout),
            String::from_utf8_lossy(&out_b.stderr)
        );
        assert!(String::from_utf8_lossy(&out_b.stdout).contains("B_OK"));

        // Verify both host customer directories remain intact and completely separated!
        assert_eq!(
            std::fs::read_to_string(prepared.member_root.join("outputs/cust-alpha/quote.png"))
                .unwrap(),
            "ALPHA_QUOTE"
        );
        assert_eq!(
            std::fs::read_to_string(prepared.member_root.join("outputs/cust-beta/quote.png"))
                .unwrap(),
            "BETA_QUOTE"
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn build_bwrap_command_mounts_playwright_and_puppeteer_readonly_with_dev_shm() {
        if find_bwrap_binary().is_err() {
            eprintln!("skipping: bwrap not installed");
            return;
        }

        // --- Case 1: Host has .cache/ms-playwright, .cache/puppeteer, AND sensitive dirs ---
        let root_present = unique_temp_dir("offdesk-bwrap-pw-present");
        let fake_home = root_present.join("home");
        let pw_dir = fake_home.join(".cache/ms-playwright");
        let pup_dir = fake_home.join(".cache/puppeteer");
        std::fs::create_dir_all(pw_dir.join("chromium-1234")).unwrap();
        std::fs::create_dir_all(pup_dir.join("chrome")).unwrap();
        // Sensitive host directories that MUST NEVER be mounted
        std::fs::create_dir_all(fake_home.join(".ssh")).unwrap();
        std::fs::create_dir_all(fake_home.join(".config/google-chrome/Default")).unwrap();
        std::fs::create_dir_all(fake_home.join(".cache/google-chrome/Default")).unwrap();
        std::fs::create_dir_all(fake_home.join(".cache/google-chrome-for-testing-headless"))
            .unwrap();
        std::fs::create_dir_all(fake_home.join("Offdesk/shared/jiashun/mia")).unwrap();

        let cfg = HeadlessSandboxConfig {
            member_root: "~/Offdesk/shared/jiashun/mary".to_string(),
            readonly_dirs: vec![],
            kitik_config_dir: None,
            jiashun_gaps_dir: None,
            use_bwrap: true,
        };
        let prepared = prepare_member_sandbox(&cfg, &fake_home).unwrap();
        let cmd = build_bwrap_command(&prepared, "/bin/sh", &[], &HashMap::new()).unwrap();
        let args: Vec<String> = cmd
            .as_std()
            .get_args()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();

        let mut ro_binds: Vec<(String, String)> = Vec::new();
        let mut rw_binds: Vec<(String, String)> = Vec::new();
        let mut tmpfs_mounts: Vec<String> = Vec::new();
        let mut set_vars: HashMap<String, String> = HashMap::new();
        let mut dev_idx: Option<usize> = None;
        let mut shm_idx: Option<usize> = None;

        let mut i = 0;
        while i < args.len() {
            match args[i].as_str() {
                "--dev" if i + 1 < args.len() => {
                    if args[i + 1] == "/dev" {
                        dev_idx = Some(i);
                    }
                    i += 2;
                }
                "--tmpfs" if i + 1 < args.len() => {
                    if args[i + 1] == "/dev/shm" {
                        shm_idx = Some(i);
                    }
                    tmpfs_mounts.push(args[i + 1].clone());
                    i += 2;
                }
                "--ro-bind" if i + 2 < args.len() => {
                    ro_binds.push((args[i + 1].clone(), args[i + 2].clone()));
                    i += 3;
                }
                "--bind" if i + 2 < args.len() => {
                    rw_binds.push((args[i + 1].clone(), args[i + 2].clone()));
                    i += 3;
                }
                "--setenv" if i + 2 < args.len() => {
                    set_vars.insert(args[i + 1].clone(), args[i + 2].clone());
                    i += 3;
                }
                _ => i += 1,
            }
        }

        // Isolated --tmpfs /dev/shm must be mounted after --dev /dev
        assert!(
            tmpfs_mounts.iter().any(|m| m == "/dev/shm"),
            "expected --tmpfs /dev/shm in bwrap args: {args:?}"
        );
        assert!(
            dev_idx.is_some() && shm_idx.is_some() && shm_idx.unwrap() > dev_idx.unwrap(),
            "expected --tmpfs /dev/shm after --dev /dev: dev_idx={dev_idx:?} shm_idx={shm_idx:?}"
        );

        let pw_str = pw_dir.to_string_lossy().into_owned();
        let pup_str = pup_dir.to_string_lossy().into_owned();
        assert!(
            ro_binds.iter().any(|(s, d)| s == &pw_str && d == &pw_str),
            "expected --ro-bind for {pw_str}"
        );
        assert!(
            ro_binds.iter().any(|(s, d)| s == &pup_str && d == &pup_str),
            "expected --ro-bind for {pup_str}"
        );
        assert!(
            !rw_binds.iter().any(|(s, d)| s == &pw_str || d == &pw_str || s == &pup_str || d == &pup_str),
            "browser cache dirs must NEVER be writable --bind mounts"
        );
        assert_eq!(
            set_vars.get("PLAYWRIGHT_BROWSERS_PATH").map(String::as_str),
            Some(pw_str.as_str())
        );
        assert_eq!(
            set_vars.get("PUPPETEER_CACHE_DIR").map(String::as_str),
            Some(pup_str.as_str())
        );

        // Sensitive directories must NEVER appear in any bind or ro-bind mount
        for forbidden in [
            fake_home.join(".ssh"),
            fake_home.join(".config"),
            fake_home.join(".config/google-chrome"),
            fake_home.join(".cache/google-chrome"),
            fake_home.join(".cache/google-chrome-for-testing-headless"),
            fake_home.join("Offdesk/shared/jiashun/mia"),
        ] {
            let f_str = forbidden.to_string_lossy().into_owned();
            assert!(
                !ro_binds.iter().any(|(s, d)| s == &f_str || d == &f_str),
                "forbidden sensitive path {f_str} appeared in --ro-bind"
            );
            assert!(
                !rw_binds.iter().any(|(s, d)| s == &f_str || d == &f_str),
                "forbidden sensitive path {f_str} appeared in --bind"
            );
        }

        let _ = std::fs::remove_dir_all(&root_present);

        // --- Case 2: Host lacks .cache/ms-playwright and .cache/puppeteer ---
        let root_absent = unique_temp_dir("offdesk-bwrap-pw-absent");
        let fake_home_absent = root_absent.join("home");
        std::fs::create_dir_all(fake_home_absent.join(".cache/google-chrome")).unwrap();

        let prepared_absent = prepare_member_sandbox(&cfg, &fake_home_absent).unwrap();
        let cmd_absent =
            build_bwrap_command(&prepared_absent, "/bin/sh", &[], &HashMap::new()).unwrap();
        let args_absent: Vec<String> = cmd_absent
            .as_std()
            .get_args()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();

        let mut ro_binds_absent: Vec<(String, String)> = Vec::new();
        let mut set_vars_absent: HashMap<String, String> = HashMap::new();
        let mut unset_vars_absent: HashSet<String> = HashSet::new();
        let mut has_dev_shm_absent = false;
        let mut j = 0;
        while j < args_absent.len() {
            match args_absent[j].as_str() {
                "--tmpfs" if j + 1 < args_absent.len() => {
                    if args_absent[j + 1] == "/dev/shm" {
                        has_dev_shm_absent = true;
                    }
                    j += 2;
                }
                "--ro-bind" if j + 2 < args_absent.len() => {
                    ro_binds_absent.push((args_absent[j + 1].clone(), args_absent[j + 2].clone()));
                    j += 3;
                }
                "--setenv" if j + 2 < args_absent.len() => {
                    set_vars_absent.insert(args_absent[j + 1].clone(), args_absent[j + 2].clone());
                    j += 3;
                }
                "--unsetenv" if j + 1 < args_absent.len() => {
                    unset_vars_absent.insert(args_absent[j + 1].clone());
                    j += 2;
                }
                _ => j += 1,
            }
        }

        assert!(has_dev_shm_absent, "expected --tmpfs /dev/shm even when caches absent");
        assert!(
            !ro_binds_absent
                .iter()
                .any(|(s, _)| s.contains("ms-playwright") || s.contains("puppeteer") || s.contains("google-chrome")),
            "absent or sensitive cache dirs must not be ro-bound: {ro_binds_absent:?}"
        );
        assert!(!set_vars_absent.contains_key("PLAYWRIGHT_BROWSERS_PATH"));
        assert!(!set_vars_absent.contains_key("PUPPETEER_CACHE_DIR"));
        assert!(unset_vars_absent.contains("PLAYWRIGHT_BROWSERS_PATH"));
        assert!(unset_vars_absent.contains("PUPPETEER_CACHE_DIR"));

        let _ = std::fs::remove_dir_all(&root_absent);
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn bwrap_runtime_browser_caches_readonly_dev_shm_isolated_and_profiles_hidden() {
        if find_bwrap_binary().is_err() {
            eprintln!("skipping: bwrap not installed");
            return;
        }

        let root = unique_temp_dir("offdesk-bwrap-pw-runtime");
        let fake_home = root.join("home");
        let pw_dir = fake_home.join(".cache/ms-playwright");
        let pup_dir = fake_home.join(".cache/puppeteer");
        std::fs::create_dir_all(pw_dir.join("chromium-1234")).unwrap();
        std::fs::create_dir_all(pup_dir.join("chrome")).unwrap();
        std::fs::write(pw_dir.join("chromium-1234/chrome"), "FAKE_PLAYWRIGHT_CHROME").unwrap();
        std::fs::write(pup_dir.join("chrome/chrome"), "FAKE_PUPPETEER_CHROME").unwrap();

        // Populate sensitive host directories/files that MUST remain hidden inside bwrap
        std::fs::create_dir_all(fake_home.join(".ssh")).unwrap();
        std::fs::write(fake_home.join(".ssh/id_rsa"), "HOST_SSH_SECRET").unwrap();
        std::fs::create_dir_all(fake_home.join(".config/google-chrome/Default")).unwrap();
        std::fs::write(
            fake_home.join(".config/google-chrome/Default/Login Data"),
            "HOST_CHROME_PASSWORDS",
        )
        .unwrap();
        std::fs::create_dir_all(fake_home.join(".cache/google-chrome/Default")).unwrap();
        std::fs::write(
            fake_home.join(".cache/google-chrome/Default/Cookies"),
            "HOST_CHROME_COOKIES",
        )
        .unwrap();
        std::fs::create_dir_all(fake_home.join(".cache/google-chrome-for-testing-headless"))
            .unwrap();
        std::fs::write(
            fake_home.join(".cache/google-chrome-for-testing-headless/Cookies"),
            "HOST_HEADLESS_PROFILE",
        )
        .unwrap();
        std::fs::create_dir_all(fake_home.join("Offdesk/shared/jiashun/mia")).unwrap();
        std::fs::write(
            fake_home.join("Offdesk/shared/jiashun/mia/quote.txt"),
            "MIA_SECRET",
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

        // Another customer's outputs under the same salesperson MUST remain unreachable
        let other_cust_dir = prepared.member_root.join("outputs/other-cust");
        std::fs::create_dir_all(&other_cust_dir).unwrap();
        std::fs::write(other_cust_dir.join("secret.txt"), "OTHER_CUST_SECRET").unwrap();

        let mut extra_env = HashMap::new();
        extra_env.insert(
            "OFFDESK_SANDBOX_CUSTOMER_ID".to_string(),
            "active-cust".to_string(),
        );

        let shm_probe_name = format!("offdesk-bwrap-shm-probe-{}", uuid::Uuid::new_v4());
        let script = format!(
            r#"
set -e
# 1. Verify PLAYWRIGHT_BROWSERS_PATH & PUPPETEER_CACHE_DIR point to mounted caches and are readable
test "$PLAYWRIGHT_BROWSERS_PATH" = "{pw}"
test "$PUPPETEER_CACHE_DIR" = "{pup}"
grep -q "FAKE_PLAYWRIGHT_CHROME" "$PLAYWRIGHT_BROWSERS_PATH/chromium-1234/chrome"
grep -q "FAKE_PUPPETEER_CHROME" "$PUPPETEER_CACHE_DIR/chrome/chrome"

# 2. Verify both browser caches are strictly read-only (EROFS)
if sh -c 'echo hack > "$PLAYWRIGHT_BROWSERS_PATH/pwned"' 2>./outputs/pw_ro.err; then
    echo "UNEXPECTED_PW_WRITE"
    exit 1
fi
if sh -c 'echo hack > "$PUPPETEER_CACHE_DIR/pwned"' 2>./outputs/pup_ro.err; then
    echo "UNEXPECTED_PUP_WRITE"
    exit 1
fi

# 3. Verify /dev/shm is an isolated writable tmpfs inside bwrap
grep -q ' /dev/shm ' /proc/self/mountinfo
grep ' /dev/shm ' /proc/self/mountinfo | grep -q ' - tmpfs '
printf 'SHM_DATA' > "/dev/shm/{shm_probe}"
grep -q "SHM_DATA" "/dev/shm/{shm_probe}"

# 4. Verify sensitive directories and cross-customer outputs are completely hidden
for forbidden in \
    "$HOME/.ssh" \
    "$HOME/.ssh/id_rsa" \
    "$HOME/.config/google-chrome" \
    "$HOME/.config/google-chrome/Default/Login Data" \
    "$HOME/.cache/google-chrome" \
    "$HOME/.cache/google-chrome/Default/Cookies" \
    "$HOME/.cache/google-chrome-for-testing-headless" \
    "$HOME/Offdesk/shared/jiashun/mia" \
    "./outputs/other-cust" \
    "./outputs/other-cust/secret.txt"; do
    if [ -e "$forbidden" ]; then
        echo "LEAKED:$forbidden"
        exit 1
    fi
done

echo "PLAYWRIGHT_SANDBOX_RUNTIME_OK"
"#,
            pw = pw_dir.display(),
            pup = pup_dir.display(),
            shm_probe = shm_probe_name,
        );

        let args = vec!["-c".to_string(), script];
        let mut cmd = build_bwrap_command(&prepared, "/bin/sh", &args, &extra_env).unwrap();
        let output = cmd.output().await.unwrap();
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        assert!(
            output.status.success(),
            "bwrap runtime playwright test failed: stdout={stdout} stderr={stderr}"
        );
        assert!(
            stdout.contains("PLAYWRIGHT_SANDBOX_RUNTIME_OK"),
            "stdout={stdout}"
        );

        // Verify host /dev/shm did NOT receive the sandbox's shm probe file
        assert!(
            !PathBuf::from("/dev/shm").join(&shm_probe_name).exists(),
            "sandbox /dev/shm write must NEVER leak onto host /dev/shm"
        );

        // Verify EROFS errors on both browser caches
        let pw_ro_err = std::fs::read_to_string(
            prepared.member_root.join("outputs/active-cust/pw_ro.err"),
        )
        .unwrap();
        let pup_ro_err = std::fs::read_to_string(
            prepared.member_root.join("outputs/active-cust/pup_ro.err"),
        )
        .unwrap();
        assert!(
            pw_ro_err.contains("Read-only file system"),
            "expected EROFS for ms-playwright, got: {pw_ro_err}"
        );
        assert!(
            pup_ro_err.contains("Read-only file system"),
            "expected EROFS for puppeteer, got: {pup_ro_err}"
        );
        assert!(!pw_dir.join("pwned").exists());
        assert!(!pup_dir.join("pwned").exists());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn build_bwrap_command_read_only_profile_strips_customer_vars_and_sets_kitik_lock() {
        if find_bwrap_binary().is_err() {
            eprintln!("skipping: bwrap not installed");
            return;
        }
        let root = unique_temp_dir("offdesk-bwrap-readonly-unit");
        let fake_home = root.join("home");
        std::fs::create_dir_all(&fake_home).unwrap();

        let cfg = HeadlessSandboxConfig {
            member_root: "~/Offdesk/shared/member-ro".to_string(),
            readonly_dirs: vec![],
            kitik_config_dir: None,
            jiashun_gaps_dir: None,
            use_bwrap: true,
        };
        let prepared = prepare_member_sandbox(&cfg, &fake_home).unwrap();

        let mut extra_env = HashMap::new();
        extra_env.insert(
            "OFFDESK_SANDBOX_CAPABILITY_PROFILE".to_string(),
            "READ_ONLY".to_string(),
        );
        extra_env.insert(
            "OFFDESK_SANDBOX_SCOPE_TYPE".to_string(),
            "workspace".to_string(),
        );
        extra_env.insert(
            "OFFDESK_SANDBOX_PARTITION_KEY".to_string(),
            "ws:default".to_string(),
        );
        // Accidentally pass customer-scoped vars — MUST be stripped!
        extra_env.insert(
            "OFFDESK_SANDBOX_CUSTOMER_ID".to_string(),
            "cust-should-not-leak".to_string(),
        );
        extra_env.insert(
            "OFFDESK_CUSTOMER_ACCESS_TOKEN".to_string(),
            "catok_should_not_leak".to_string(),
        );

        let cmd = build_bwrap_command(&prepared, "/bin/sh", &[], &extra_env).unwrap();
        let args: Vec<String> = cmd
            .as_std()
            .get_args()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();

        let mut unset_vars: HashSet<String> = HashSet::new();
        let mut set_vars: HashMap<String, String> = HashMap::new();
        let mut rw_binds: Vec<(String, String)> = Vec::new();
        let mut i = 0;
        while i < args.len() {
            match args[i].as_str() {
                "--unsetenv" if i + 1 < args.len() => {
                    unset_vars.insert(args[i + 1].clone());
                    i += 2;
                }
                "--setenv" if i + 2 < args.len() => {
                    set_vars.insert(args[i + 1].clone(), args[i + 2].clone());
                    i += 3;
                }
                "--bind" if i + 2 < args.len() => {
                    rw_binds.push((args[i + 1].clone(), args[i + 2].clone()));
                    i += 3;
                }
                _ => i += 1,
            }
        }

        // Forwarded metadata + automatic kitik auth lock file
        assert_eq!(
            set_vars
                .get("OFFDESK_SANDBOX_CAPABILITY_PROFILE")
                .map(String::as_str),
            Some("READ_ONLY")
        );
        assert_eq!(
            set_vars
                .get("OFFDESK_SANDBOX_SCOPE_TYPE")
                .map(String::as_str),
            Some("workspace")
        );
        assert_eq!(
            set_vars
                .get("OFFDESK_SANDBOX_PARTITION_KEY")
                .map(String::as_str),
            Some("ws:default")
        );
        let expected_lock = crate::kitik_auth::kitik_auth_lock_path(&prepared.kitik_config_dir)
            .to_string_lossy()
            .into_owned();
        assert_eq!(
            set_vars
                .get("OFFDESK_KITIK_AUTH_LOCK_FILE")
                .map(String::as_str),
            Some(expected_lock.as_str())
        );

        // Customer vars MUST be explicitly --unsetenv and NEVER --setenv
        assert!(unset_vars.contains("OFFDESK_SANDBOX_CUSTOMER_ID"));
        assert!(unset_vars.contains("OFFDESK_CUSTOMER_ACCESS_TOKEN"));
        assert!(!set_vars.contains_key("OFFDESK_SANDBOX_CUSTOMER_ID"));
        assert!(!set_vars.contains_key("OFFDESK_CUSTOMER_ACCESS_TOKEN"));

        // Outputs must bind `<member_root>/outputs/workspace`, NOT customer dir
        let expected_ws_out = prepared
            .member_root
            .join("outputs/workspace")
            .to_string_lossy()
            .into_owned();
        let expected_sb_out = prepared
            .member_root
            .join("outputs")
            .to_string_lossy()
            .into_owned();
        assert!(
            rw_binds
                .iter()
                .any(|(s, d)| s == &expected_ws_out && d == &expected_sb_out),
            "expected workspace outputs bind mount, got {rw_binds:?}"
        );
        assert!(
            !prepared
                .member_root
                .join("outputs/cust-should-not-leak")
                .exists(),
            "read_only profile must never create customer output directory"
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn bwrap_read_only_profile_executes_cleanly_with_workspace_outputs_isolation() {
        if find_bwrap_binary().is_err() {
            eprintln!("skipping: bwrap not installed");
            return;
        }
        let root = unique_temp_dir("offdesk-bwrap-readonly-run");
        let fake_home = root.join("home");
        std::fs::create_dir_all(&fake_home).unwrap();

        let cfg = HeadlessSandboxConfig {
            member_root: "~/Offdesk/shared/member-ws".to_string(),
            readonly_dirs: vec![],
            kitik_config_dir: None,
            jiashun_gaps_dir: None,
            use_bwrap: true,
        };
        let prepared = prepare_member_sandbox(&cfg, &fake_home).unwrap();

        // Pre-populate a customer output that MUST be unreachable in read_only workspace mode.
        let cust_dir = prepared.member_root.join("outputs/cust-secret");
        std::fs::create_dir_all(&cust_dir).unwrap();
        std::fs::write(cust_dir.join("private.txt"), "CUST_ONLY").unwrap();

        let mut extra_env = HashMap::new();
        extra_env.insert(
            "OFFDESK_SANDBOX_CAPABILITY_PROFILE".to_string(),
            "read_only".to_string(),
        );
        extra_env.insert(
            "OFFDESK_SANDBOX_SCOPE_TYPE".to_string(),
            "workspace".to_string(),
        );
        extra_env.insert(
            "OFFDESK_SANDBOX_CUSTOMER_ID".to_string(),
            "cust-secret".to_string(),
        );
        extra_env.insert(
            "OFFDESK_CUSTOMER_ACCESS_TOKEN".to_string(),
            "secret-customer-token".to_string(),
        );

        let expected_lock = crate::kitik_auth::kitik_auth_lock_path(&prepared.kitik_config_dir);
        let script = format!(
            r#"
set -e
test "$OFFDESK_SANDBOX_CAPABILITY_PROFILE" = "read_only"
test "$OFFDESK_SANDBOX_SCOPE_TYPE" = "workspace"
test "$OFFDESK_KITIK_AUTH_LOCK_FILE" = "{lock}"
if [ -n "${{OFFDESK_SANDBOX_CUSTOMER_ID:-}}" ]; then echo "LEAKED_CID"; exit 1; fi
if [ -n "${{OFFDESK_CUSTOMER_ACCESS_TOKEN:-}}" ]; then echo "LEAKED_CATOK"; exit 1; fi
if [ -e "./outputs/cust-secret/private.txt" ]; then echo "LEAKED_CUST_OUTPUT"; exit 1; fi
printf 'WS_NOTE' > ./outputs/ws.txt
echo "READ_ONLY_BWRAP_OK"
"#,
            lock = expected_lock.display()
        );
        let args = vec!["-c".to_string(), script];
        let mut cmd = build_bwrap_command(&prepared, "/bin/sh", &args, &extra_env).unwrap();
        cmd.env("OFFDESK_SANDBOX_CUSTOMER_ID", "host-leaked-cid")
            .env("OFFDESK_CUSTOMER_ACCESS_TOKEN", "host-leaked-catok");

        let output = cmd.output().await.unwrap();
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        assert!(
            output.status.success(),
            "read_only bwrap failed: stdout={stdout} stderr={stderr}"
        );
        assert!(stdout.contains("READ_ONLY_BWRAP_OK"), "stdout={stdout}");
        assert_eq!(
            std::fs::read_to_string(prepared.member_root.join("outputs/workspace/ws.txt")).unwrap(),
            "WS_NOTE"
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn embed_tool_read_only_profile_blocks_writes_and_allows_reads() {
        let Some(python_bin) = crate::headless_agent::find_binary("python3") else {
            eprintln!("skipping: python3 unavailable");
            return;
        };

        let (base_url, recorded, server_handle) = spawn_mock_sandbox_hub().await;
        let script_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("src")
            .join("offdesk_embed_tool.py");
        assert!(script_path.is_file(), "missing {}", script_path.display());

        // 1. `memory add` in read_only profile -> exits non-zero with `read_only_capability_profile`
        //    and ZERO HTTP requests sent!
        let add_out = tokio::process::Command::new(&python_bin)
            .arg(&script_path)
            .args(["memory", "add", "--topic", "pricing", "should-not-write"])
            .env("OFFDESK_SANDBOX_CAPABILITY_PROFILE", "read_only")
            .env("OFFDESK_SANDBOX_API_URL", &base_url)
            .env("OFFDESK_SANDBOX_TOKEN", "sandbox-jwt-ro")
            .env_remove("OFFDESK_SANDBOX_CUSTOMER_ID")
            .output()
            .await
            .unwrap();
        assert!(!add_out.status.success(), "memory add must fail in read_only");
        let add_err: serde_json::Value =
            serde_json::from_str(String::from_utf8_lossy(&add_out.stderr).trim()).unwrap();
        assert_eq!(add_err["code"], "read_only_capability_profile");
        assert_eq!(
            add_err["error"],
            "write operation blocked in read_only capability profile"
        );
        assert_eq!(
            recorded.lock().unwrap().len(),
            0,
            "memory add in read_only must make ZERO HTTP requests"
        );

        // 2. `memory forget` in read_only profile (mixed case) -> exits non-zero with
        //    `read_only_capability_profile` and ZERO HTTP requests sent!
        let forget_out = tokio::process::Command::new(&python_bin)
            .arg(&script_path)
            .args(["memory", "forget", "mem-99"])
            .env("OFFDESK_SANDBOX_CAPABILITY_PROFILE", " READ_ONLY ")
            .env("OFFDESK_SANDBOX_API_URL", &base_url)
            .env("OFFDESK_SANDBOX_TOKEN", "sandbox-jwt-ro")
            .env_remove("OFFDESK_SANDBOX_CUSTOMER_ID")
            .output()
            .await
            .unwrap();
        assert!(
            !forget_out.status.success(),
            "memory forget must fail in read_only"
        );
        let forget_err: serde_json::Value =
            serde_json::from_str(String::from_utf8_lossy(&forget_out.stderr).trim()).unwrap();
        assert_eq!(forget_err["code"], "read_only_capability_profile");
        assert_eq!(
            forget_err["error"],
            "write operation blocked in read_only capability profile"
        );
        assert_eq!(
            recorded.lock().unwrap().len(),
            0,
            "memory forget in read_only must make ZERO HTTP requests"
        );

        // 3. `memory list` and `consult-targets` remain allowed in read_only profile
        //    (even when OFFDESK_SANDBOX_CUSTOMER_ID is absent in workspace mode).
        let list_out = tokio::process::Command::new(&python_bin)
            .arg(&script_path)
            .args(["memory", "list"])
            .env("OFFDESK_SANDBOX_CAPABILITY_PROFILE", "read_only")
            .env("OFFDESK_SANDBOX_API_URL", &base_url)
            .env("OFFDESK_SANDBOX_TOKEN", "sandbox-jwt-ro")
            .env_remove("OFFDESK_SANDBOX_CUSTOMER_ID")
            .output()
            .await
            .unwrap();
        assert!(
            list_out.status.success(),
            "memory list must succeed in read_only: stderr={}",
            String::from_utf8_lossy(&list_out.stderr)
        );

        let targets_out = tokio::process::Command::new(&python_bin)
            .arg(&script_path)
            .args(["consult-targets"])
            .env("OFFDESK_SANDBOX_CAPABILITY_PROFILE", "read_only")
            .env("OFFDESK_SANDBOX_API_URL", &base_url)
            .env("OFFDESK_SANDBOX_TOKEN", "sandbox-jwt-ro")
            .env_remove("OFFDESK_SANDBOX_CUSTOMER_ID")
            .output()
            .await
            .unwrap();
        assert!(
            targets_out.status.success(),
            "consult-targets must succeed in read_only: stderr={}",
            String::from_utf8_lossy(&targets_out.stderr)
        );

        server_handle.abort();

        let reqs = recorded.lock().unwrap().clone();
        assert_eq!(reqs.len(), 2, "expected only 2 read requests, got {reqs:#?}");
        assert_eq!(reqs[0].method, "GET");
        assert_eq!(reqs[0].target, "/api/embed/sandbox/memory");
        assert_eq!(reqs[1].method, "GET");
        assert_eq!(reqs[1].target, "/api/embed/sandbox/consult/targets");
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn embed_tool_verify_kitik_holds_flock_around_kitik_cli() {
        let Some(python_bin) = crate::headless_agent::find_binary("python3") else {
            eprintln!("skipping: python3 unavailable");
            return;
        };

        let (base_url, recorded, server_handle) = spawn_mock_sandbox_hub().await;
        let root = unique_temp_dir("offdesk-embed-kitik-flock");
        let bin_dir = root.join("bin");
        let kitik_dir = root.join("kitik");
        std::fs::create_dir_all(&bin_dir).unwrap();
        std::fs::create_dir_all(&kitik_dir).unwrap();
        std::fs::write(
            kitik_dir.join("credentials.json"),
            r#"{"default":{"accessToken":"tok","refreshToken":"rt"}}"#,
        )
        .unwrap();

        let lock_file = crate::kitik_auth::kitik_auth_lock_path(&kitik_dir);
        let probe_result_file = kitik_dir.join("flock-probe.txt");

        // Mock `kitik` CLI that verifies the lock file IS exclusively held by parent
        // `offdesk_embed_tool.py` (using a non-blocking flock probe on a fresh open FD).
        let mock_kitik = bin_dir.join("kitik");
        let mock_kitik_script = format!(
            r#"#!/usr/bin/env python3
import fcntl, json, os, sys
lock_path = {lock_path:?}
result_path = {result_path:?}
fd = os.open(lock_path, os.O_CREAT | os.O_RDWR, 0o600)
try:
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        status = "NOT_LOCKED"
        fcntl.flock(fd, fcntl.LOCK_UN)
    except BlockingIOError:
        status = "LOCKED_BY_PARENT"
finally:
    os.close(fd)
with open(result_path, "w", encoding="utf-8") as fh:
    fh.write(status)
print(json.dumps({{"items": [{{"id": "cust-flock-1"}}]}}))
"#,
            lock_path = lock_file.to_string_lossy(),
            result_path = probe_result_file.to_string_lossy(),
        );
        atomic_write_file(&mock_kitik, mock_kitik_script.as_bytes(), Some(0o755)).unwrap();

        let script_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("src")
            .join("offdesk_embed_tool.py");
        let orig_path = std::env::var("PATH").unwrap_or_default();
        let test_path = format!("{}:{orig_path}", bin_dir.display());

        let out = tokio::process::Command::new(&python_bin)
            .arg(&script_path)
            .args(["memory", "list"])
            .env("PATH", &test_path)
            .env("KITIK_CONFIG_DIR", &kitik_dir)
            .env("OFFDESK_KITIK_AUTH_LOCK_FILE", &lock_file)
            .env("OFFDESK_SANDBOX_API_URL", &base_url)
            .env("OFFDESK_SANDBOX_TOKEN", "sandbox-jwt-flock")
            .env("OFFDESK_SANDBOX_CUSTOMER_ID", "cust-flock-1")
            .output()
            .await
            .unwrap();
        server_handle.abort();

        assert!(
            out.status.success(),
            "memory list failed: stdout={} stderr={}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        assert_eq!(
            std::fs::read_to_string(&probe_result_file).unwrap(),
            "LOCKED_BY_PARENT",
            "verify_kitik_customer_access must hold LOCK_EX while invoking kitik CLI"
        );
        assert_eq!(recorded.lock().unwrap().len(), 1);

        // Lock must be released after `offdesk_embed_tool.py` exits.
        let _guard = crate::kitik_auth::lock_member_kitik_auth(&kitik_dir)
            .expect("lock must be released cleanly after subprocess exit");
        drop(_guard);

        let _ = std::fs::remove_dir_all(&root);
    }
}
