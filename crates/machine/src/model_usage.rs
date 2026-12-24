//! Collects remaining LLM quota / usage for the coding agent CLIs logged in on
//! this machine (Claude Code, Codex, Antigravity).
//!
//! Each provider is collected independently and concurrently with a short timeout
//! so one slow CLI or unreachable endpoint never delays the others.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use chrono::{DateTime, Utc};
use offdesk_protocol::{MachineModelUsage, ModelUsageBucket, ProviderModelUsage, RunAgent};
use serde_json::Value;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(8);
const CLI_TIMEOUT: Duration = Duration::from_secs(10);

/// Periodic background collection interval on each online node.
pub const MODEL_USAGE_POLL_INTERVAL: Duration = Duration::from_secs(180);

/// Collect remaining usage across all supported coding agents on this machine.
/// `asked` is true when someone pressed refresh: Claude Code's numbers are then read
/// live instead of waiting for the periodic live read.
pub async fn collect_all(asked: bool) -> MachineModelUsage {
    let now_ms = now_unix_ms();
    let (claude, codex, agy) = tokio::join!(
        collect_claude(asked, now_ms),
        collect_codex(now_ms),
        collect_antigravity(now_ms),
    );

    let mut providers = Vec::new();
    if let Some(p) = claude {
        providers.push(p);
    }
    if let Some(p) = codex {
        providers.push(p);
    }
    if let Some(p) = agy {
        providers.push(p);
    }

    MachineModelUsage {
        providers,
        collected_at_ms: now_ms,
    }
}

fn now_unix_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn round1(v: f64) -> f64 {
    (v.clamp(0.0, 100.0) * 10.0).round() / 10.0
}

fn unix_secs_to_iso(secs: i64) -> Option<String> {
    DateTime::<Utc>::from_timestamp(secs, 0).map(|dt| dt.to_rfc3339())
}

// ---------------------------------------------------------------------------
// Claude Code (~/.claude.json cachedUsageUtilization)
// ---------------------------------------------------------------------------

/// Claude Code keeps its quota in `~/.claude.json` but refreshes it only now and then
/// (it was a day old while sessions ran). So read it live from the endpoint Claude Code
/// itself uses, with the token Claude Code saved: on every refresh press, and otherwise at
/// most every `CLAUDE_LIVE_EVERY`. The cache stays the fallback (signed out, token expired,
/// endpoint down); this never refreshes Claude Code's token itself.
async fn collect_claude(asked: bool, now_ms: i64) -> Option<ProviderModelUsage> {
    let home = dirs::home_dir()?;
    // `~/.claude.json`, or inside `CLAUDE_CONFIG_DIR` when Claude Code is pointed there.
    let config = match std::env::var_os("CLAUDE_CONFIG_DIR") {
        Some(dir) => PathBuf::from(dir).join(".claude.json"),
        None => home.join(".claude.json"),
    };
    let raw = tokio::fs::read_to_string(&config).await.ok()?;
    let mut usage = parse_claude_config(&raw)?;

    if claude_live_due(asked, now_ms) {
        if let Some(token) = claude_access_token(&home, now_ms).await {
            match fetch_claude_live(&token).await {
                Ok(buckets) => {
                    *CLAUDE_LIVE.lock().unwrap_or_else(|e| e.into_inner()) =
                        Some((now_ms, buckets));
                }
                Err(err) => tracing::debug!("claude live usage: {err}"),
            }
        }
    }
    let live = CLAUDE_LIVE
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    apply_claude_live(&mut usage, live);
    Some(usage)
}

/// The last live read: when, and what it said.
static CLAUDE_LIVE: std::sync::Mutex<Option<(i64, Vec<ModelUsageBucket>)>> =
    std::sync::Mutex::new(None);
/// When a live read was last tried, to keep the periodic and pressed reads apart.
static CLAUDE_LIVE_TRIED: std::sync::Mutex<i64> = std::sync::Mutex::new(0);
const CLAUDE_LIVE_EVERY_MS: i64 = 10 * 60_000;
const CLAUDE_LIVE_ASKED_GAP_MS: i64 = 15_000;

fn claude_live_due(asked: bool, now_ms: i64) -> bool {
    let mut tried = CLAUDE_LIVE_TRIED.lock().unwrap_or_else(|e| e.into_inner());
    let gap = if asked {
        CLAUDE_LIVE_ASKED_GAP_MS
    } else {
        CLAUDE_LIVE_EVERY_MS
    };
    if now_ms - *tried < gap {
        return false;
    }
    *tried = now_ms;
    true
}

/// Use a live read over the cache when it's newer.
pub fn apply_claude_live(
    usage: &mut ProviderModelUsage,
    live: Option<(i64, Vec<ModelUsageBucket>)>,
) {
    let Some((at_ms, buckets)) = live else {
        return;
    };
    if buckets.is_empty() || usage.updated_at_ms.is_some_and(|cached| cached >= at_ms) {
        return;
    }
    usage.buckets = buckets;
    usage.updated_at_ms = Some(at_ms);
    usage.source = Some("live".to_string());
    usage.error = None;
}

fn claude_config_dir(home: &Path) -> PathBuf {
    std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".claude"))
}

/// Claude Code's OAuth access token if it hasn't expired: the macOS Keychain item
/// Claude Code writes, else `.credentials.json` in its config folder (Linux, Windows).
async fn claude_access_token(home: &Path, now_ms: i64) -> Option<String> {
    let mut raw = None;
    #[cfg(target_os = "macos")]
    {
        let user = std::env::var("USER").unwrap_or_default();
        let mut tries: Vec<Vec<&str>> = Vec::new();
        if !user.is_empty() {
            tries.push(vec!["-s", "Claude Code-credentials", "-a", user.as_str()]);
        }
        tries.push(vec!["-s", "Claude Code-credentials"]);
        for args in tries {
            let out = tokio::time::timeout(
                CLI_TIMEOUT,
                tokio::process::Command::new("/usr/bin/security")
                    .arg("find-generic-password")
                    .args(&args)
                    .arg("-w")
                    .kill_on_drop(true)
                    .output(),
            )
            .await;
            if let Ok(Ok(out)) = out {
                if out.status.success() {
                    let text = String::from_utf8_lossy(&out.stdout).into_owned();
                    if claude_token_from_credentials(&text, now_ms).is_some() {
                        raw = Some(text);
                        break;
                    }
                }
            }
        }
    }
    if raw.is_none() {
        raw = tokio::fs::read_to_string(claude_config_dir(home).join(".credentials.json"))
            .await
            .ok();
    }
    claude_token_from_credentials(raw.as_deref()?, now_ms)
}

pub fn claude_token_from_credentials(raw: &str, now_ms: i64) -> Option<String> {
    let root: Value = serde_json::from_str(raw.trim()).ok()?;
    let oauth = root.get("claudeAiOauth")?;
    let expires = oauth.get("expiresAt").and_then(Value::as_i64).unwrap_or(0);
    if expires <= now_ms + 60_000 {
        return None;
    }
    oauth
        .get("accessToken")
        .and_then(Value::as_str)
        .filter(|t| !t.is_empty())
        .map(ToOwned::to_owned)
}

async fn fetch_claude_live(token: &str) -> Result<Vec<ModelUsageBucket>, String> {
    let client = reqwest::Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get("https://api.anthropic.com/api/oauth/usage")
        .header("Authorization", format!("Bearer {token}"))
        .header("anthropic-beta", "oauth-2025-04-20")
        .header("User-Agent", "offdesk-node")
        .send()
        .await
        .map_err(|e| e.without_url().to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    let body: Value = resp.json().await.map_err(|e| e.without_url().to_string())?;
    let buckets = claude_buckets(&body);
    if buckets.is_empty() {
        return Err("no quota windows in the reply".to_string());
    }
    Ok(buckets)
}

pub fn parse_claude_config(raw: &str) -> Option<ProviderModelUsage> {
    let root: Value = serde_json::from_str(raw).ok()?;
    let oauth = root.get("oauthAccount");
    let cached = root.get("cachedUsageUtilization");

    if oauth.is_none() && cached.is_none() {
        return None;
    }

    let account = oauth
        .and_then(|o| o.get("emailAddress"))
        .and_then(Value::as_str)
        .map(ToOwned::to_owned);

    let plan_name = oauth
        .and_then(|o| o.get("planDisplayName"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let tier = oauth
        .and_then(|o| o.get("organizationRateLimitTier"))
        .and_then(Value::as_str)
        .and_then(humanize_claude_tier);
    let plan = match (plan_name, tier) {
        (Some(p), Some(t)) => Some(format!("{p} ({t})")),
        (Some(p), None) => Some(p.to_string()),
        (None, Some(t)) => Some(t),
        (None, None) => None,
    };

    let updated_at_ms = cached
        .and_then(|c| c.get("fetchedAtMs"))
        .and_then(Value::as_i64);

    let buckets = cached
        .and_then(|c| c.get("utilization"))
        .map(claude_buckets)
        .unwrap_or_default();

    let error = if buckets.is_empty() {
        Some("暂无本地缓存配额数据".to_string())
    } else {
        None
    };

    Some(ProviderModelUsage {
        agent: RunAgent::Claude,
        account,
        plan,
        buckets,
        credits_balance: None,
        source: Some("cache".to_string()),
        error,
        updated_at_ms,
        cli_version: None,
        latest_cli_version: None,
        active_session_count: None,
    })
}

/// Quota windows from Claude's usage reply (the same shape Claude Code caches).
pub fn claude_buckets(util: &Value) -> Vec<ModelUsageBucket> {
    let mut buckets = Vec::new();
    if let Some(five_h) = util.get("five_hour").filter(|v| v.is_object()) {
        if let Some(used) = five_h
            .get("utilization_precise")
            .and_then(Value::as_f64)
            .or_else(|| five_h.get("utilization").and_then(Value::as_f64))
        {
            buckets.push(ModelUsageBucket {
                id: "5h".to_string(),
                label: "5h".to_string(),
                remaining_percent: round1(100.0 - used),
                group: None,
                window: Some("5h".to_string()),
                resets_at: five_h
                    .get("resets_at")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
            });
        }
    }

    if let Some(seven_d) = util.get("seven_day").filter(|v| v.is_object()) {
        if let Some(used) = seven_d
            .get("utilization_precise")
            .and_then(Value::as_f64)
            .or_else(|| seven_d.get("utilization").and_then(Value::as_f64))
        {
            buckets.push(ModelUsageBucket {
                id: "7d".to_string(),
                label: "7d".to_string(),
                remaining_percent: round1(100.0 - used),
                group: None,
                window: Some("7d".to_string()),
                resets_at: seven_d
                    .get("resets_at")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
            });
        }
    }

    // Fallback to `limits[]` if top-level five_hour / seven_day weren't populated.
    if buckets.is_empty() {
        if let Some(limits) = util.get("limits").and_then(Value::as_array) {
            for lim in limits {
                let kind = lim.get("kind").and_then(Value::as_str).unwrap_or("");
                let is_active = lim
                    .get("is_active")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                if !is_active && kind != "weekly_all" && kind != "five_hour" {
                    continue;
                }
                let Some(used) = lim
                    .get("percent_precise")
                    .and_then(Value::as_f64)
                    .or_else(|| lim.get("percent").and_then(Value::as_f64))
                else {
                    continue;
                };
                let (id, label, window) = match kind {
                    "five_hour" => ("5h", "5h", "5h"),
                    "weekly_all" => ("7d", "7d", "7d"),
                    other => (other, other, other),
                };
                buckets.push(ModelUsageBucket {
                    id: id.to_string(),
                    label: label.to_string(),
                    remaining_percent: round1(100.0 - used),
                    group: None,
                    window: Some(window.to_string()),
                    resets_at: lim
                        .get("resets_at")
                        .and_then(Value::as_str)
                        .map(ToOwned::to_owned),
                });
            }
        }
    }
    buckets
}

fn humanize_claude_tier(raw: &str) -> Option<String> {
    if raw.contains("max_20x") {
        Some("Max 20x".to_string())
    } else if raw.contains("max_5x") {
        Some("Max 5x".to_string())
    } else if raw.contains("pro") {
        Some("Pro".to_string())
    } else {
        None
    }
}

// ---------------------------------------------------------------------------
// Codex (live chatgpt.com/backend-api/wham/usage + session jsonl fallback)
// ---------------------------------------------------------------------------

async fn collect_codex(now_ms: i64) -> Option<ProviderModelUsage> {
    let home = dirs::home_dir()?;
    let codex_dir = home.join(".codex");
    if !codex_dir.exists() {
        return None;
    }

    let auth_path = codex_dir.join("auth.json");
    if let Ok(raw) = tokio::fs::read_to_string(&auth_path).await {
        if let Ok(auth) = serde_json::from_str::<Value>(&raw) {
            let access_token = auth
                .pointer("/tokens/access_token")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned);
            let account_id = auth
                .pointer("/tokens/account_id")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned);

            if let Some(token) = access_token {
                if let Ok(usage) = fetch_codex_wham(&token, account_id.as_deref(), now_ms).await {
                    return Some(usage);
                }
            }
        }
    }

    // Fallback to latest local Codex session JSONL rate_limits
    let sessions_dir = codex_dir.join("sessions");
    tokio::task::spawn_blocking(move || read_codex_session_fallback(&sessions_dir))
        .await
        .ok()
        .flatten()
}

async fn fetch_codex_wham(
    access_token: &str,
    account_id: Option<&str>,
    now_ms: i64,
) -> Result<ProviderModelUsage, String> {
    let client = reqwest::Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .build()
        .map_err(|e| e.to_string())?;

    let mut req = client
        .get("https://chatgpt.com/backend-api/wham/usage")
        .header("Authorization", format!("Bearer {access_token}"))
        .header("User-Agent", "codex-cli");
    if let Some(acct) = account_id {
        req = req.header("ChatGPT-Account-Id", acct);
    }

    let resp = req.send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    let body = resp.text().await.map_err(|e| e.to_string())?;
    parse_codex_wham_response(&body, now_ms).ok_or_else(|| "invalid wham payload".to_string())
}

pub fn parse_codex_wham_response(raw: &str, now_ms: i64) -> Option<ProviderModelUsage> {
    let root: Value = serde_json::from_str(raw).ok()?;
    let account = root
        .get("email")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned);
    let plan = root
        .get("plan_type")
        .and_then(Value::as_str)
        .map(capitalize_first);

    let mut buckets = Vec::new();
    if let Some(rl) = root.get("rate_limit") {
        if let Some(p) = rl.get("primary_window").filter(|v| v.is_object()) {
            if let Some(used) = p.get("used_percent").and_then(Value::as_f64) {
                let win_secs = p
                    .get("limit_window_seconds")
                    .and_then(Value::as_i64)
                    .unwrap_or(18000);
                let win = format_window_secs(win_secs);
                buckets.push(ModelUsageBucket {
                    id: win.clone(),
                    label: win.clone(),
                    remaining_percent: round1(100.0 - used),
                    group: None,
                    window: Some(win),
                    resets_at: p
                        .get("reset_at")
                        .and_then(Value::as_i64)
                        .and_then(unix_secs_to_iso),
                });
            }
        }
        if let Some(s) = rl.get("secondary_window").filter(|v| v.is_object()) {
            if let Some(used) = s.get("used_percent").and_then(Value::as_f64) {
                let win_secs = s
                    .get("limit_window_seconds")
                    .and_then(Value::as_i64)
                    .unwrap_or(604800);
                let win = format_window_secs(win_secs);
                buckets.push(ModelUsageBucket {
                    id: win.clone(),
                    label: win.clone(),
                    remaining_percent: round1(100.0 - used),
                    group: None,
                    window: Some(win),
                    resets_at: s
                        .get("reset_at")
                        .and_then(Value::as_i64)
                        .and_then(unix_secs_to_iso),
                });
            }
        }
    }

    let credits_balance = root
        .pointer("/credits/balance")
        .and_then(|v| {
            v.as_str()
                .map(ToOwned::to_owned)
                .or_else(|| v.as_f64().map(|n| format!("{n:.2}")))
        })
        .map(|s| format_credits_balance(&s));

    Some(ProviderModelUsage {
        agent: RunAgent::Codex,
        account,
        plan,
        buckets,
        credits_balance,
        source: Some("live".to_string()),
        error: None,
        updated_at_ms: Some(now_ms),
        cli_version: None,
        latest_cli_version: None,
        active_session_count: None,
    })
}

fn read_codex_session_fallback(sessions_dir: &Path) -> Option<ProviderModelUsage> {
    use std::io::{Read, Seek, SeekFrom};

    const INITIAL_TAIL_BYTES: u64 = 256 * 1024;
    const MAX_TAIL_BYTES: u64 = 2 * 1024 * 1024;

    let newest = find_newest_jsonl(sessions_dir)?;
    let mut file = std::fs::File::open(&newest).ok()?;
    let meta = file.metadata().ok()?;
    let len = meta.len();
    if len == 0 {
        return None;
    }
    let modified_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64);

    // Progressive bounded tail seek: avoids reading multi-hundred-MB Codex rollout
    // JSONL files into RAM just to find the latest `rate_limits` entry near EOF.
    let mut window = INITIAL_TAIL_BYTES.min(len);
    let mut bytes = Vec::new();
    loop {
        let start = len.saturating_sub(window);
        file.seek(SeekFrom::Start(start)).ok()?;
        bytes.clear();
        (&mut file).take(window).read_to_end(&mut bytes).ok()?;
        let text = String::from_utf8_lossy(&bytes);

        for line in text.lines().rev() {
            if !line.contains("\"rate_limits\"") {
                continue;
            }
            let Ok(val) = serde_json::from_str::<Value>(line) else {
                continue;
            };
            let rl = val
                .pointer("/payload/rate_limits")
                .or_else(|| val.get("rate_limits"));
            let Some(rl) = rl.filter(|v| v.is_object()) else {
                continue;
            };
            let mut buckets = Vec::new();
            for (key, default_secs) in [("primary", 18000i64), ("secondary", 604800i64)] {
                if let Some(w) = rl.get(key).filter(|v| v.is_object()) {
                    if let Some(used) = w.get("used_percent").and_then(Value::as_f64) {
                        let win_secs = w
                            .get("window_minutes")
                            .and_then(Value::as_i64)
                            .map(|m| m * 60)
                            .unwrap_or(default_secs);
                        let win = format_window_secs(win_secs);
                        buckets.push(ModelUsageBucket {
                            id: win.clone(),
                            label: win.clone(),
                            remaining_percent: round1(100.0 - used),
                            group: None,
                            window: Some(win),
                            resets_at: w
                                .get("resets_at")
                                .and_then(Value::as_i64)
                                .and_then(unix_secs_to_iso),
                        });
                    }
                }
            }
            if !buckets.is_empty() {
                return Some(ProviderModelUsage {
                    agent: RunAgent::Codex,
                    account: None,
                    plan: rl
                        .get("plan_type")
                        .and_then(Value::as_str)
                        .map(capitalize_first),
                    buckets,
                    credits_balance: None,
                    source: Some("session_log".to_string()),
                    error: None,
                    updated_at_ms: modified_ms,
                    cli_version: None,
                    latest_cli_version: None,
                    active_session_count: None,
                });
            }
        }

        if start == 0 || window >= MAX_TAIL_BYTES {
            break;
        }
        window = (window * 4).min(MAX_TAIL_BYTES).min(len);
    }
    None
}

fn find_newest_jsonl(dir: &Path) -> Option<PathBuf> {
    let mut best: Option<(SystemTime, PathBuf)> = None;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(curr) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&curr) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if path.extension().and_then(|e| e.to_str()) == Some("jsonl") {
                if let Ok(modified) = entry.metadata().and_then(|m| m.modified()) {
                    if best.as_ref().is_none_or(|(t, _)| modified > *t) {
                        best = Some((modified, path));
                    }
                }
            }
        }
    }
    best.map(|(_, p)| p)
}

fn format_window_secs(secs: i64) -> String {
    if secs >= 86400 && secs % 86400 == 0 {
        format!("{}d", secs / 86400)
    } else if secs >= 3600 && secs % 3600 == 0 {
        format!("{}h", secs / 3600)
    } else {
        format!("{}m", (secs / 60).max(1))
    }
}

fn format_credits_balance(raw: &str) -> String {
    if let Ok(n) = raw.parse::<f64>() {
        format!("{n:.2}")
    } else {
        raw.to_string()
    }
}

fn capitalize_first(s: &str) -> String {
    let mut chars = s.chars();
    match chars.next() {
        None => String::new(),
        Some(c) => c.to_uppercase().collect::<String>() + chars.as_str(),
    }
}

// ---------------------------------------------------------------------------
// Antigravity (`agy usage --json`)
// ---------------------------------------------------------------------------

async fn collect_antigravity(now_ms: i64) -> Option<ProviderModelUsage> {
    let bin = find_binary("agy")?;
    let output = tokio::time::timeout(
        CLI_TIMEOUT,
        tokio::process::Command::new(&bin)
            .args(["usage", "--json"])
            .output(),
    )
    .await
    .ok()?
    .ok()?;

    if !output.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut usage = parse_agy_usage_json(&stdout, now_ms)?;
    // `agy usage` carries no identity; `agy login --status` prints
    // "Signed in as <email> (<method>)." The plan/tier is not exposed by any agy command.
    usage.account = agy_signed_in_account(&bin).await;
    Some(usage)
}

async fn agy_signed_in_account(bin: &Path) -> Option<String> {
    let output = tokio::time::timeout(
        CLI_TIMEOUT,
        tokio::process::Command::new(bin)
            .args(["login", "--status"])
            .output(),
    )
    .await
    .ok()?
    .ok()?;
    if !output.status.success() {
        return None;
    }
    parse_agy_login_status(&String::from_utf8_lossy(&output.stdout))
}

pub fn parse_agy_login_status(raw: &str) -> Option<String> {
    raw.lines().find_map(|line| {
        let rest = line.trim().strip_prefix("Signed in as")?;
        let rest = rest.trim_start_matches(':').trim();
        let account = rest
            .split(" (")
            .next()
            .unwrap_or(rest)
            .trim()
            .trim_end_matches('.');
        (!account.is_empty()).then(|| account.to_string())
    })
}

pub fn parse_agy_usage_json(raw: &str, now_ms: i64) -> Option<ProviderModelUsage> {
    let root: Value = serde_json::from_str(raw).ok()?;
    let groups = root.pointer("/command/data/groups")?.as_array()?;
    let mut buckets = Vec::new();

    for group in groups {
        let group_name = group
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("Models");
        let short_group = shorten_agy_group(group_name);
        let Some(group_buckets) = group.get("buckets").and_then(Value::as_array) else {
            continue;
        };
        for b in group_buckets {
            let Some(frac) = b.get("remaining_fraction").and_then(Value::as_f64) else {
                continue;
            };
            let id = b
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or("quota")
                .to_string();
            let window = b.get("window").and_then(Value::as_str).map(|w| match w {
                "weekly" => "7d".to_string(),
                other => other.to_string(),
            });
            let win_label = window.as_deref().unwrap_or("");
            let label = if win_label.is_empty() {
                short_group.clone()
            } else {
                format!("{short_group} · {win_label}")
            };
            buckets.push(ModelUsageBucket {
                id,
                label,
                remaining_percent: round1(frac * 100.0),
                group: Some(group_name.to_string()),
                window,
                resets_at: b
                    .get("reset_time")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .map(ToOwned::to_owned),
            });
        }
    }

    if buckets.is_empty() {
        return None;
    }

    Some(ProviderModelUsage {
        agent: RunAgent::Antigravity,
        account: None,
        plan: None,
        buckets,
        credits_balance: None,
        source: Some("live".to_string()),
        error: None,
        updated_at_ms: Some(now_ms),
        cli_version: None,
        latest_cli_version: None,
        active_session_count: None,
    })
}

fn shorten_agy_group(name: &str) -> String {
    let lower = name.to_lowercase();
    if lower.contains("gemini") {
        "Gemini".to_string()
    } else if lower.contains("claude") && lower.contains("gpt") {
        "Claude & GPT".to_string()
    } else {
        name.trim_end_matches(" Models")
            .trim_end_matches(" models")
            .to_string()
    }
}

fn find_binary(name: &str) -> Option<PathBuf> {
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    if let Some(home) = dirs::home_dir() {
        for rel in [".local/bin", ".cargo/bin"] {
            let candidate = home.join(rel).join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    for dir in ["/opt/homebrew/bin", "/usr/local/bin"] {
        let candidate = Path::new(dir).join(name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_claude_token_only_while_valid() {
        let now = 1_800_000_000_000_i64;
        let creds = |expires: i64| {
            format!(
                r#"{{"claudeAiOauth":{{"accessToken":"tok","expiresAt":{expires}}},"mcpOAuth":{{}}}}"#
            )
        };
        assert_eq!(
            claude_token_from_credentials(&creds(now + 3_600_000), now).as_deref(),
            Some("tok")
        );
        assert_eq!(claude_token_from_credentials(&creds(now - 1), now), None);
        assert_eq!(
            claude_token_from_credentials(r#"{"mcpOAuth":{}}"#, now),
            None
        );
        assert_eq!(claude_token_from_credentials("not json", now), None);
    }

    #[test]
    fn live_claude_read_replaces_an_older_cache() {
        let reply: Value = serde_json::from_str(
            r#"{"five_hour":null,"seven_day":{"utilization":31.0,"utilization_precise":30.1,"resets_at":"2026-12-23T15:00:00+00:00"}}"#,
        )
        .unwrap();
        let live = claude_buckets(&reply);
        assert_eq!(live.len(), 1);
        assert_eq!(live[0].remaining_percent, 69.9);

        let cached = |at: i64| ProviderModelUsage {
            agent: RunAgent::Claude,
            account: None,
            plan: None,
            buckets: vec![ModelUsageBucket {
                id: "7d".into(),
                label: "7d".into(),
                remaining_percent: 79.8,
                group: None,
                window: Some("7d".into()),
                resets_at: None,
            }],
            credits_balance: None,
            source: Some("cache".into()),
            error: None,
            updated_at_ms: Some(at),
            cli_version: None,
            latest_cli_version: None,
            active_session_count: None,
        };
        let mut older = cached(100);
        apply_claude_live(&mut older, Some((200, live.clone())));
        assert_eq!(older.buckets[0].remaining_percent, 69.9);
        assert_eq!(older.source.as_deref(), Some("live"));
        assert_eq!(older.updated_at_ms, Some(200));

        let mut newer = cached(300);
        apply_claude_live(&mut newer, Some((200, live)));
        assert_eq!(newer.buckets[0].remaining_percent, 79.8);
        assert_eq!(newer.source.as_deref(), Some("cache"));
    }

    #[test]
    fn parses_claude_cached_usage() {
        let raw = r#"{
            "oauthAccount": {
                "emailAddress": "ryan@zalify.com",
                "planDisplayName": "Ultra",
                "organizationRateLimitTier": "default_claude_max_20x"
            },
            "cachedUsageUtilization": {
                "fetchedAtMs": 1797221924041,
                "utilization": {
                    "five_hour": null,
                    "seven_day": {
                        "utilization": 8,
                        "utilization_precise": 7.1,
                        "resets_at": "2026-12-16T14:59:59+00:00"
                    }
                }
            }
        }"#;
        let parsed = parse_claude_config(raw).expect("claude usage");
        assert_eq!(parsed.agent, RunAgent::Claude);
        assert_eq!(parsed.account.as_deref(), Some("ryan@zalify.com"));
        assert_eq!(parsed.plan.as_deref(), Some("Ultra (Max 20x)"));
        assert_eq!(parsed.buckets.len(), 1);
        assert_eq!(parsed.buckets[0].id, "7d");
        assert_eq!(parsed.buckets[0].remaining_percent, 92.9);
        assert_eq!(
            parsed.buckets[0].resets_at.as_deref(),
            Some("2026-12-16T14:59:59+00:00")
        );
    }

    #[test]
    fn parses_codex_wham_usage() {
        let raw = r#"{
            "email": "ryan@zalify.com",
            "plan_type": "plus",
            "rate_limit": {
                "primary_window": {
                    "used_percent": 0,
                    "limit_window_seconds": 18000,
                    "reset_at": 1797261385
                },
                "secondary_window": {
                    "used_percent": 12,
                    "limit_window_seconds": 604800,
                    "reset_at": 1797729905
                }
            },
            "credits": { "balance": "54156.9613400000" }
        }"#;
        let parsed = parse_codex_wham_response(raw, 123456).expect("codex usage");
        assert_eq!(parsed.agent, RunAgent::Codex);
        assert_eq!(parsed.account.as_deref(), Some("ryan@zalify.com"));
        assert_eq!(parsed.plan.as_deref(), Some("Plus"));
        assert_eq!(parsed.credits_balance.as_deref(), Some("54156.96"));
        assert_eq!(parsed.buckets.len(), 2);
        assert_eq!(parsed.buckets[0].id, "5h");
        assert_eq!(parsed.buckets[0].remaining_percent, 100.0);
        assert_eq!(parsed.buckets[1].id, "7d");
        assert_eq!(parsed.buckets[1].remaining_percent, 88.0);
    }

    #[test]
    fn parses_agy_login_status() {
        assert_eq!(
            parse_agy_login_status("Signed in as someone@example.com (Google OAuth).\n").as_deref(),
            Some("someone@example.com")
        );
        assert_eq!(
            parse_agy_login_status("Signed in as someone@example.com.").as_deref(),
            Some("someone@example.com")
        );
        assert_eq!(
            parse_agy_login_status("Signed in as: someone@example.com").as_deref(),
            Some("someone@example.com")
        );
        assert_eq!(parse_agy_login_status("Not signed in."), None);
    }

    #[test]
    fn parses_agy_usage_json() {
        let raw = r#"{
            "status": "SUCCESS",
            "command": {
                "name": "usage",
                "data": {
                    "groups": [
                        {
                            "name": "Gemini Models",
                            "buckets": [
                                {
                                    "id": "gemini-weekly",
                                    "window": "weekly",
                                    "remaining_fraction": 0.85725,
                                    "reset_time": "2026-12-20T04:21:12Z"
                                },
                                {
                                    "id": "gemini-5h",
                                    "window": "5h",
                                    "remaining_fraction": 0.93178,
                                    "reset_time": "2026-12-14T13:01:33Z"
                                }
                            ]
                        },
                        {
                            "name": "Claude and GPT models",
                            "buckets": [
                                {
                                    "id": "3p-weekly",
                                    "window": "weekly",
                                    "remaining_fraction": 1.0
                                }
                            ]
                        }
                    ]
                }
            }
        }"#;
        let parsed = parse_agy_usage_json(raw, 999).expect("agy usage");
        assert_eq!(parsed.agent, RunAgent::Antigravity);
        assert_eq!(parsed.buckets.len(), 3);
        assert_eq!(parsed.buckets[0].label, "Gemini · 7d");
        assert_eq!(parsed.buckets[0].remaining_percent, 85.7);
        assert_eq!(parsed.buckets[1].label, "Gemini · 5h");
        assert_eq!(parsed.buckets[1].remaining_percent, 93.2);
        assert_eq!(parsed.buckets[2].label, "Claude & GPT · 7d");
        assert_eq!(parsed.buckets[2].remaining_percent, 100.0);
    }

    #[test]
    fn codex_session_fallback_reads_bounded_tail_on_large_rollout() {
        let dir = std::env::temp_dir().join(format!(
            "offdesk-codex-tail-usage-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("rollout-2026-12-24-test.jsonl");

        let mut buf = Vec::new();
        let filler = format!("{{\"type\":\"filler\",\"data\":\"{}\"}}\n", "X".repeat(8192));
        for _ in 0..80 {
            buf.extend_from_slice(filler.as_bytes());
        }
        let rl = r#"{"type":"event_msg","payload":{"type":"token_count","rate_limits":{"plan_type":"pro","primary":{"used_percent":22.5,"window_minutes":300},"secondary":{"used_percent":10.0,"window_minutes":10080}}}}"#;
        buf.extend_from_slice(rl.as_bytes());
        buf.push(b'\n');
        std::fs::write(&path, &buf).unwrap();

        let parsed = read_codex_session_fallback(&dir).expect("codex fallback usage");
        assert_eq!(parsed.agent, RunAgent::Codex);
        assert_eq!(parsed.plan.as_deref(), Some("Pro"));
        assert_eq!(parsed.buckets.len(), 2);
        assert_eq!(parsed.buckets[0].remaining_percent, 77.5);
        assert_eq!(parsed.buckets[1].remaining_percent, 90.0);

        std::fs::remove_dir_all(&dir).unwrap();
    }
}
