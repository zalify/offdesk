//! The coding agents' own MCP servers on this machine (`HubToMachine::McpServers`), so
//! the apps can see and change them without a terminal:
//!
//! - Claude Code: the user scope (`mcpServers` in `~/.claude.json`). Read from the file;
//!   changed only through `claude mcp add-json|remove -s user`, since running sessions
//!   write that file too. `Check` runs `claude mcp list`, which starts every server.
//! - Codex: `[mcp_servers.*]` in `~/.codex/config.toml`, edited in place (comments and
//!   the rest of the file kept). Codex reads it when a session starts.
//!
//! Environment and header values never leave the machine: only their names are listed.
//!
//! Claude Code has no switch to turn a user server off, so turning one off moves its
//! config aside, into `mcp-disabled.json` in Offdesk's config folder (only its owner
//! reads it: it may hold keys), and turning it on adds it back.
//!
//! `Check` also asks a remote server that didn't connect where it lives now: its
//! protected-resource metadata (RFC 9728) or a permanent redirect can name another
//! address (`offdesk.so` → `app.offdesk.so`), shown as `moved_to` so the app can fix it.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use offdesk_protocol::{
    is_mcp_server_name, McpAgentServers, McpServerEntry, McpServerHealth, McpServerSpec,
    McpServersOp, McpServersSnapshot, McpTransport, RunAgent,
};
use tokio::io::AsyncWriteExt;

/// `claude mcp add-json` / `remove`: a CLI start and a config write.
const CLI_TIMEOUT: Duration = Duration::from_secs(30);
/// `claude mcp list` starts every server and waits for it.
const CHECK_TIMEOUT: Duration = Duration::from_secs(60);

pub async fn run(op: McpServersOp) -> Result<McpServersSnapshot, String> {
    let mut checked = false;
    let mut login = None;
    let mut signed_in = None;
    match op {
        McpServersOp::LoginStart { agent, name, fresh } => {
            login = Some(crate::mcp_login::start(agent, &name, fresh).await?);
        }
        McpServersOp::LoginFinish {
            login_id,
            callback_url,
        } => {
            signed_in = Some(crate::mcp_login::finish(&login_id, &callback_url).await?);
        }
        McpServersOp::List => {}
        McpServersOp::Check => checked = true,
        McpServersOp::Add {
            agent,
            name,
            server,
        } => {
            if !is_mcp_server_name(&name) {
                return Err("A server's name is letters, digits, - and _".into());
            }
            server.validate(agent).map_err(str::to_string)?;
            match agent {
                RunAgent::Claude => claude_add(&name, &server).await?,
                RunAgent::Codex => {
                    let path = codex_config_path().ok_or("No home folder")?;
                    tokio::task::spawn_blocking(move || codex_add(&path, &name, &server))
                        .await
                        .map_err(|e| e.to_string())??
                }
                _ => return Err("Only Claude Code and Codex servers can be managed here".into()),
            }
        }
        McpServersOp::Edit {
            agent,
            name,
            url,
            command,
            args,
        } => {
            if !is_mcp_server_name(&name) {
                return Err("No such server".into());
            }
            let edit = Edit { url, command, args };
            match agent {
                RunAgent::Claude => claude_edit(&name, &edit).await?,
                RunAgent::Codex => {
                    let path = codex_config_path().ok_or("No home folder")?;
                    tokio::task::spawn_blocking(move || codex_edit(&path, &name, &edit))
                        .await
                        .map_err(|e| e.to_string())??
                }
                _ => return Err("Only Claude Code and Codex servers can be managed here".into()),
            }
        }
        McpServersOp::SetEnabled {
            agent,
            name,
            enabled,
        } => {
            if !is_mcp_server_name(&name) {
                return Err("No such server".into());
            }
            match agent {
                RunAgent::Claude => claude_set_enabled(&name, enabled).await?,
                RunAgent::Codex => {
                    let path = codex_config_path().ok_or("No home folder")?;
                    tokio::task::spawn_blocking(move || codex_set_enabled(&path, &name, enabled))
                        .await
                        .map_err(|e| e.to_string())??
                }
                _ => return Err("Only Claude Code and Codex servers can be managed here".into()),
            }
        }
        McpServersOp::Remove { agent, name } => {
            if !is_mcp_server_name(&name) {
                return Err("No such server".into());
            }
            match agent {
                RunAgent::Claude => claude_remove_any(&name).await?,
                RunAgent::Codex => {
                    let path = codex_config_path().ok_or("No home folder")?;
                    tokio::task::spawn_blocking(move || codex_remove(&path, &name))
                        .await
                        .map_err(|e| e.to_string())??
                }
                _ => return Err("Only Claude Code and Codex servers can be managed here".into()),
            }
        }
    }
    let mut claude = claude_servers();
    let mut codex = codex_servers();
    if checked && claude.installed && claude.servers.iter().any(|s| s.enabled) {
        match claude_check().await {
            Ok(output) => apply_health(&mut claude.servers, &output),
            Err(error) => claude.error = Some(error),
        }
    }
    if checked {
        find_moved(&mut claude.servers, &mut codex.servers).await;
    }
    if let Some(name) = signed_in {
        if let Some(server) = claude.servers.iter_mut().find(|s| s.name == name) {
            server.health = Some(McpServerHealth::Connected);
            server.detail = None;
        }
    }
    Ok(McpServersSnapshot {
        agents: vec![claude, codex],
        checked,
        login,
    })
}

fn home() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

/// `$CLAUDE_CONFIG_DIR/.claude.json`, else `~/.claude.json`.
fn claude_config_path() -> Option<PathBuf> {
    match std::env::var_os("CLAUDE_CONFIG_DIR") {
        Some(dir) if !dir.is_empty() => Some(PathBuf::from(dir).join(".claude.json")),
        _ => home().map(|h| h.join(".claude.json")),
    }
}

/// `$CODEX_HOME/config.toml`, else `~/.codex/config.toml`.
fn codex_config_path() -> Option<PathBuf> {
    match std::env::var_os("CODEX_HOME") {
        Some(dir) if !dir.is_empty() => Some(PathBuf::from(dir).join("config.toml")),
        _ => home().map(|h| h.join(".codex").join("config.toml")),
    }
}

fn keys_of(value: Option<&serde_json::Value>) -> Vec<String> {
    value
        .and_then(|v| v.as_object())
        .map(|m| m.keys().cloned().collect())
        .unwrap_or_default()
}

fn claude_servers() -> McpAgentServers {
    let installed = crate::headless_agent::find_binary("claude").is_some();
    let mut out = McpAgentServers {
        agent: RunAgent::Claude,
        installed,
        servers: Vec::new(),
        error: None,
    };
    let Some(path) = claude_config_path() else {
        return out;
    };
    let text = match std::fs::read_to_string(&path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return out,
        Err(e) => {
            out.error = Some(format!("Couldn't read {}: {e}", path.display()));
            return out;
        }
    };
    match serde_json::from_str::<serde_json::Value>(&text) {
        Ok(config) => out.servers = parse_claude_servers(&config),
        Err(e) => out.error = Some(format!("Couldn't read {}: {e}", path.display())),
    }
    // The ones turned off, kept aside
    if let Ok(stash) = read_stash(&stash_path()) {
        let off = serde_json::json!({
            "mcpServers": stash.get("claude").cloned().unwrap_or_default()
        });
        for mut server in parse_claude_servers(&off) {
            if out.servers.iter().all(|s| s.name != server.name) {
                server.enabled = false;
                out.servers.push(server);
            }
        }
    }
    out
}

/// One server's config as `~/.claude.json` has it, keys included.
fn claude_raw_entry(name: &str) -> Result<Option<serde_json::Value>, String> {
    let Some(path) = claude_config_path() else {
        return Ok(None);
    };
    let text = match std::fs::read_to_string(&path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("Couldn't read {}: {e}", path.display())),
    };
    let config: serde_json::Value = serde_json::from_str(&text)
        .map_err(|e| format!("Couldn't read {}: {e}", path.display()))?;
    Ok(config.get("mcpServers").and_then(|m| m.get(name)).cloned())
}

/// Where Claude Code servers that are turned off wait: `{"claude": {name: config}}`.
fn stash_path() -> PathBuf {
    offdesk_protocol::config_dir().join("mcp-disabled.json")
}

fn read_stash(path: &Path) -> Result<serde_json::Map<String, serde_json::Value>, String> {
    match std::fs::read_to_string(path) {
        Ok(text) => serde_json::from_str::<serde_json::Value>(&text)
            .ok()
            .and_then(|v| v.as_object().cloned())
            .ok_or_else(|| format!("Couldn't read {}", path.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Default::default()),
        Err(e) => Err(format!("Couldn't read {}: {e}", path.display())),
    }
}

fn stashed(path: &Path, name: &str) -> Result<Option<serde_json::Value>, String> {
    Ok(read_stash(path)?
        .get("claude")
        .and_then(|m| m.get(name))
        .cloned())
}

/// Puts a server's config aside (`Some`) or takes it out (`None`).
fn set_stashed(path: &Path, name: &str, config: Option<serde_json::Value>) -> Result<(), String> {
    let mut stash = read_stash(path)?;
    let claude = stash
        .entry("claude")
        .or_insert_with(|| serde_json::json!({}));
    if !claude.is_object() {
        *claude = serde_json::json!({});
    }
    let map = claude.as_object_mut().expect("an object");
    match config {
        Some(config) => {
            map.insert(name.to_string(), config);
        }
        None => {
            map.remove(name);
        }
    }
    let text = serde_json::to_string_pretty(&serde_json::Value::Object(stash))
        .map_err(|e| e.to_string())?;
    write_private(path, &text)
}

/// What `Edit` changes.
struct Edit {
    url: Option<String>,
    command: Option<String>,
    args: Option<Vec<String>>,
}

impl Edit {
    fn check(&self, remote: bool) -> Result<(), String> {
        if self.url.is_none() && self.command.is_none() && self.args.is_none() {
            return Err("Nothing to change".into());
        }
        if let Some(url) = &self.url {
            if !remote {
                return Err("This server runs a command; it has no address".into());
            }
            let url = url.trim();
            if !(url.starts_with("https://") || url.starts_with("http://"))
                || reqwest::Url::parse(url).is_err()
            {
                return Err("The server's address starts with https:// or http://".into());
            }
        }
        if self.command.is_some() || self.args.is_some() {
            if remote {
                return Err("This server is reached by its address, not a command".into());
            }
            if self.command.as_deref().is_some_and(|c| c.trim().is_empty()) {
                return Err("A stdio server needs a command".into());
            }
        }
        Ok(())
    }
}

/// A Claude Code server's config with the edit applied; its keys stay as they were.
fn edit_claude_json(config: &serde_json::Value, edit: &Edit) -> Result<serde_json::Value, String> {
    let mut config = config.clone();
    let object = config
        .as_object_mut()
        .ok_or("This server's config isn't an object")?;
    let remote = object.get("url").and_then(|v| v.as_str()).is_some();
    edit.check(remote)?;
    if let Some(url) = &edit.url {
        object.insert("url".into(), url.trim().into());
    }
    if let Some(command) = &edit.command {
        object.insert("command".into(), command.trim().into());
    }
    if let Some(args) = &edit.args {
        object.insert("args".into(), serde_json::json!(args));
    }
    Ok(config)
}

async fn claude_edit(name: &str, edit: &Edit) -> Result<(), String> {
    if let Some(old) = claude_raw_entry(name)? {
        let new = edit_claude_json(&old, edit)?;
        // Claude Code has no edit: remove and add back, the old one again if that fails
        claude_remove(name).await?;
        if let Err(error) = claude_add_json(name, &new).await {
            let _ = claude_add_json(name, &old).await;
            return Err(error);
        }
        return Ok(());
    }
    let path = stash_path();
    let Some(old) = stashed(&path, name)? else {
        return Err(format!("Claude Code has no server named {name}"));
    };
    let new = edit_claude_json(&old, edit)?;
    set_stashed(&path, name, Some(new))
}

async fn claude_set_enabled(name: &str, enabled: bool) -> Result<(), String> {
    let path = stash_path();
    let active = claude_raw_entry(name)?;
    if enabled {
        if active.is_some() {
            // Already on; forget a stale copy
            return set_stashed(&path, name, None);
        }
        let Some(config) = stashed(&path, name)? else {
            return Err(format!("Claude Code has no server named {name}"));
        };
        claude_add_json(name, &config).await?;
        return set_stashed(&path, name, None);
    }
    let Some(config) = active else {
        if stashed(&path, name)?.is_some() {
            return Ok(());
        }
        return Err(format!("Claude Code has no server named {name}"));
    };
    set_stashed(&path, name, Some(config))?;
    if let Err(error) = claude_remove(name).await {
        let _ = set_stashed(&path, name, None);
        return Err(error);
    }
    Ok(())
}

/// Removes a server, on or off.
async fn claude_remove_any(name: &str) -> Result<(), String> {
    let path = stash_path();
    let off = stashed(&path, name)?.is_some();
    if off {
        set_stashed(&path, name, None)?;
    }
    if claude_raw_entry(name)?.is_some() || !off {
        claude_remove(name).await?;
    }
    Ok(())
}

fn parse_claude_servers(config: &serde_json::Value) -> Vec<McpServerEntry> {
    let Some(servers) = config.get("mcpServers").and_then(|v| v.as_object()) else {
        return Vec::new();
    };
    servers
        .iter()
        .map(|(name, server)| {
            let text = |key: &str| server.get(key).and_then(|v| v.as_str()).map(str::to_string);
            let url = text("url");
            let transport = match server.get("type").and_then(|v| v.as_str()) {
                Some("sse") => McpTransport::Sse,
                Some("http") | Some("ws") => McpTransport::Http,
                Some(_) | None if url.is_some() => McpTransport::Http,
                _ => McpTransport::Stdio,
            };
            McpServerEntry {
                name: name.clone(),
                transport,
                command: text("command"),
                args: server
                    .get("args")
                    .and_then(|v| v.as_array())
                    .map(|a| {
                        a.iter()
                            .filter_map(|v| v.as_str().map(str::to_string))
                            .collect()
                    })
                    .unwrap_or_default(),
                url,
                env_keys: keys_of(server.get("env")),
                header_keys: keys_of(server.get("headers")),
                enabled: true,
                health: None,
                detail: None,
                moved_to: None,
            }
        })
        .collect()
}

fn claude_json(server: &McpServerSpec) -> serde_json::Value {
    match server.transport {
        McpTransport::Stdio => serde_json::json!({
            "type": "stdio",
            "command": server.command.as_deref().unwrap_or("").trim(),
            "args": server.args,
            "env": server.env,
        }),
        McpTransport::Http | McpTransport::Sse => serde_json::json!({
            "type": if server.transport == McpTransport::Sse { "sse" } else { "http" },
            "url": server.url.as_deref().unwrap_or("").trim(),
            "headers": server.headers,
        }),
    }
}

/// Runs the Claude CLI in the home folder. `stdin` keeps keys off the command line.
async fn claude_cli(
    args: &[&str],
    stdin: Option<String>,
    timeout: Duration,
) -> Result<String, String> {
    let binary = crate::headless_agent::find_binary("claude")
        .ok_or("Claude Code isn't installed on this machine")?;
    let mut cmd = tokio::process::Command::new(&binary);
    cmd.args(args)
        .stdin(if stdin.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    if let Some(home) = home() {
        cmd.current_dir(home);
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Couldn't start Claude Code: {e}"))?;
    if let (Some(text), Some(mut pipe)) = (stdin, child.stdin.take()) {
        let _ = pipe.write_all(text.as_bytes()).await;
        let _ = pipe.shutdown().await;
    }
    let output = tokio::time::timeout(timeout, child.wait_with_output())
        .await
        .map_err(|_| "Claude Code didn't answer in time".to_string())?
        .map_err(|e| e.to_string())?;
    let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
    if output.status.success() {
        Ok(stdout)
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let said = if stderr.trim().is_empty() {
            stdout.trim()
        } else {
            stderr.trim()
        };
        Err(said
            .lines()
            .last()
            .unwrap_or("Claude Code refused")
            .to_string())
    }
}

async fn claude_add(name: &str, server: &McpServerSpec) -> Result<(), String> {
    if claude_servers().servers.iter().any(|s| s.name == name) {
        return Err(format!("Claude Code already has a server named {name}"));
    }
    claude_add_json(name, &claude_json(server)).await
}

async fn claude_add_json(name: &str, config: &serde_json::Value) -> Result<(), String> {
    let json = config.to_string();
    // Through stdin the keys stay off the command line; Claude Code refuses stdin when
    // the node itself was started inside one of its sessions (its prompt would hide the
    // server), so then the JSON goes as a visible argument instead
    if std::env::var_os("CLAUDECODE").is_some() {
        claude_cli(
            &["mcp", "add-json", "-s", "user", name, &json],
            None,
            CLI_TIMEOUT,
        )
        .await
    } else {
        claude_cli(
            &["mcp", "add-json", "-s", "user", name, "-"],
            Some(json),
            CLI_TIMEOUT,
        )
        .await
    }
    .map(|_| ())
}

pub(crate) async fn claude_logout(name: &str) -> Result<(), String> {
    claude_cli(&["mcp", "logout", name], None, CLI_TIMEOUT)
        .await
        .map(|_| ())
}

async fn claude_remove(name: &str) -> Result<(), String> {
    claude_cli(&["mcp", "remove", "-s", "user", name], None, CLI_TIMEOUT)
        .await
        .map(|_| ())
}

async fn claude_check() -> Result<String, String> {
    claude_cli(&["mcp", "list"], None, CHECK_TIMEOUT).await
}

/// Reads `claude mcp list` lines (`name: target - ✔ Connected`) into the servers.
fn apply_health(servers: &mut [McpServerEntry], output: &str) {
    for server in servers.iter_mut() {
        let prefix = format!("{}: ", server.name);
        let Some(line) = output.lines().find(|l| l.starts_with(&prefix)) else {
            continue;
        };
        let rest = &line[prefix.len()..];
        // The status follows the last " - " that a status mark follows: the target can
        // hold " - " too
        let status = rest
            .match_indices(" - ")
            .map(|(at, _)| rest[at + 3..].trim())
            .filter(|s| {
                s.starts_with(['✔', '✓', '!', '✘', '✗', '⏸', '⚠'])
                    || s.starts_with("Connected")
                    || s.starts_with("Failed")
                    || s.starts_with("Needs")
                    || s.starts_with("Not checked")
            })
            .next();
        let Some(status) = status else { continue };
        let words = status.trim_start_matches(['✔', '✓', '!', '✘', '✗', '⏸', '⚠', ' ']);
        let lower = words.to_ascii_lowercase();
        let (health, detail) = if lower.starts_with("connected") {
            (McpServerHealth::Connected, None)
        } else if lower.contains("auth") {
            (McpServerHealth::NeedsAuth, None)
        } else if lower.starts_with("failed") {
            let why = words
                .split_once('—')
                .map(|(_, why)| why.trim().to_string())
                .filter(|why| !why.is_empty());
            (McpServerHealth::Failed, why)
        } else {
            (McpServerHealth::Unknown, Some(words.to_string()))
        };
        server.health = Some(health);
        server.detail = detail.map(|d| d.chars().take(300).collect());
    }
}

/// How long a remote server has to say where it lives.
const PROBE_TIMEOUT: Duration = Duration::from_secs(6);

/// Asks the remote servers that didn't connect (and Codex's, which aren't checked)
/// whether they moved.
async fn find_moved(claude: &mut [McpServerEntry], codex: &mut [McpServerEntry]) {
    let worth = |s: &McpServerEntry, checked: bool| {
        s.transport != McpTransport::Stdio
            && s.url.is_some()
            && (!checked || s.health != Some(McpServerHealth::Connected))
    };
    let mut urls: Vec<String> = Vec::new();
    for server in claude.iter_mut() {
        // Claude Code's own words may already name the new address
        let named = server
            .detail
            .as_deref()
            .and_then(|d| moved_from_detail(d, server.url.as_deref().unwrap_or("")));
        if named.is_some() {
            server.moved_to = named;
        } else if worth(server, server.enabled) {
            urls.extend(server.url.clone());
        }
    }
    for server in codex.iter() {
        if worth(server, false) {
            urls.extend(server.url.clone());
        }
    }
    urls.sort();
    urls.dedup();
    if urls.is_empty() {
        return;
    }
    let Ok(client) = reqwest::Client::builder()
        .timeout(PROBE_TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .build()
    else {
        return;
    };
    let mut asks = tokio::task::JoinSet::new();
    for url in urls {
        let client = client.clone();
        asks.spawn(async move {
            let to = probe_moved(&client, &url).await;
            (url, to)
        });
    }
    let mut found = std::collections::HashMap::new();
    while let Some(answer) = asks.join_next().await {
        if let Ok((url, Some(to))) = answer {
            found.insert(url, to);
        }
    }
    for server in claude.iter_mut().chain(codex.iter_mut()) {
        if server.moved_to.is_none() {
            if let Some(to) = server.url.as_ref().and_then(|u| found.get(u)) {
                server.moved_to = Some(to.clone());
            }
        }
    }
}

/// The MCP SDK's refusal when a server's metadata names another address:
/// `Protected resource <new> does not match expected <old> (or origin)`.
fn moved_from_detail(detail: &str, url: &str) -> Option<String> {
    let rest = detail.split("Protected resource ").nth(1)?;
    let named = rest.split_whitespace().next()?;
    moved_target(url, named)
}

/// Where a server lives now, from its protected-resource metadata or a permanent
/// redirect.
async fn probe_moved(client: &reqwest::Client, url: &str) -> Option<String> {
    let parsed = reqwest::Url::parse(url).ok()?;
    let origin = parsed.origin().ascii_serialization();
    let path = parsed.path().trim_end_matches('/');
    let mut wells = vec![format!(
        "{origin}/.well-known/oauth-protected-resource{path}"
    )];
    if !path.is_empty() {
        wells.push(format!("{origin}/.well-known/oauth-protected-resource"));
    }
    for well in wells {
        let Ok(answer) = client.get(&well).send().await else {
            continue;
        };
        if !answer.status().is_success() {
            continue;
        }
        let Ok(meta) = answer.json::<serde_json::Value>().await else {
            continue;
        };
        if let Some(resource) = meta.get("resource").and_then(|v| v.as_str()) {
            return moved_target(url, resource);
        }
    }
    let answer = client
        .get(url)
        .header("accept", "application/json, text/event-stream")
        .send()
        .await
        .ok()?;
    if matches!(answer.status().as_u16(), 301 | 308) {
        let location = answer.headers().get("location")?.to_str().ok()?;
        let to = parsed.join(location).ok()?;
        return moved_target(url, to.as_str());
    }
    None
}

/// The address to use instead of `url` when a server says it is `resource`; `None`
/// when `url` is already it (or within it, as the MCP SDK accepts).
fn moved_target(url: &str, resource: &str) -> Option<String> {
    let old = reqwest::Url::parse(url.trim()).ok()?;
    let named = reqwest::Url::parse(resource).ok()?;
    if !matches!(named.scheme(), "https" | "http") || named.host_str().is_none() {
        return None;
    }
    let named_path = named.path().trim_end_matches('/');
    let same_origin = old.origin() == named.origin();
    let new = if named_path.is_empty() {
        if same_origin {
            return None;
        }
        // Only the host moved: keep the path
        let mut new = old.clone();
        new.set_scheme(named.scheme()).ok()?;
        new.set_host(named.host_str()).ok()?;
        new.set_port(named.port()).ok()?;
        new.to_string()
    } else {
        if same_origin && old.path().trim_end_matches('/').starts_with(named_path) {
            return None;
        }
        named.to_string()
    };
    (new.trim_end_matches('/') != url.trim().trim_end_matches('/')).then_some(new)
}

fn codex_servers() -> McpAgentServers {
    let installed = crate::headless_agent::find_binary("codex").is_some();
    let mut out = McpAgentServers {
        agent: RunAgent::Codex,
        installed,
        servers: Vec::new(),
        error: None,
    };
    let Some(path) = codex_config_path() else {
        return out;
    };
    match read_codex_doc(&path) {
        Ok(doc) => out.servers = parse_codex_servers(&doc),
        Err(error) => out.error = Some(error),
    }
    out
}

/// The names of the MCP servers in the person's Codex config (`[mcp_servers.<name>]`), so a
/// background run can turn each one off with `-c mcp_servers.<name>.enabled=false`
/// (a `-c mcp_servers={}` override is merged into the config, not put in its place).
pub(crate) fn codex_mcp_server_names() -> Vec<String> {
    let Some(doc) = codex_config_path().and_then(|path| read_codex_doc(&path).ok()) else {
        return Vec::new();
    };
    doc.get("mcp_servers")
        .and_then(|v| v.as_table_like())
        .map(|servers| servers.iter().map(|(name, _)| name.to_string()).collect())
        .unwrap_or_default()
}

fn read_codex_doc(path: &Path) -> Result<toml_edit::DocumentMut, String> {
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(format!("Couldn't read {}: {e}", path.display())),
    };
    text.parse::<toml_edit::DocumentMut>()
        .map_err(|e| format!("Couldn't read {}: {e}", path.display()))
}

fn parse_codex_servers(doc: &toml_edit::DocumentMut) -> Vec<McpServerEntry> {
    let Some(servers) = doc.get("mcp_servers").and_then(|v| v.as_table_like()) else {
        return Vec::new();
    };
    let keys = |item: Option<&toml_edit::Item>| -> Vec<String> {
        item.and_then(|v| v.as_table_like())
            .map(|t| t.iter().map(|(k, _)| k.to_string()).collect())
            .unwrap_or_default()
    };
    servers
        .iter()
        .filter_map(|(name, item)| {
            let server = item.as_table_like()?;
            let text = |key: &str| server.get(key).and_then(|v| v.as_str()).map(str::to_string);
            let url = text("url");
            let mut header_keys = keys(server.get("http_headers"));
            header_keys.extend(keys(server.get("env_http_headers")));
            if server.get("bearer_token_env_var").is_some() {
                header_keys.push("Authorization".into());
            }
            Some(McpServerEntry {
                name: name.to_string(),
                transport: if url.is_some() {
                    McpTransport::Http
                } else {
                    McpTransport::Stdio
                },
                command: text("command"),
                args: server
                    .get("args")
                    .and_then(|v| v.as_array())
                    .map(|a| {
                        a.iter()
                            .filter_map(|v| v.as_str().map(str::to_string))
                            .collect()
                    })
                    .unwrap_or_default(),
                url,
                env_keys: keys(server.get("env")),
                header_keys,
                enabled: server
                    .get("enabled")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(true),
                health: None,
                detail: None,
                moved_to: None,
            })
        })
        .collect()
}

fn string_table(map: &BTreeMap<String, String>) -> toml_edit::Table {
    let mut table = toml_edit::Table::new();
    for (key, value) in map {
        table.insert(key, toml_edit::value(value.as_str()));
    }
    table
}

fn codex_add(path: &Path, name: &str, server: &McpServerSpec) -> Result<(), String> {
    let mut doc = read_codex_doc(path)?;
    if !doc.contains_key("mcp_servers") {
        let mut parent = toml_edit::Table::new();
        parent.set_implicit(true);
        doc.insert("mcp_servers", toml_edit::Item::Table(parent));
    }
    let servers = doc["mcp_servers"]
        .as_table_mut()
        .ok_or("mcp_servers in Codex's config isn't a table")?;
    if servers.contains_key(name) {
        return Err(format!("Codex already has a server named {name}"));
    }
    let mut table = toml_edit::Table::new();
    match server.transport {
        McpTransport::Stdio => {
            table.insert(
                "command",
                toml_edit::value(server.command.as_deref().unwrap_or("").trim()),
            );
            if !server.args.is_empty() {
                let mut args = toml_edit::Array::new();
                for arg in &server.args {
                    args.push(arg.as_str());
                }
                table.insert("args", toml_edit::value(args));
            }
            if !server.env.is_empty() {
                table.insert("env", toml_edit::Item::Table(string_table(&server.env)));
            }
        }
        McpTransport::Http | McpTransport::Sse => {
            table.insert(
                "url",
                toml_edit::value(server.url.as_deref().unwrap_or("").trim()),
            );
            if !server.headers.is_empty() {
                table.insert(
                    "http_headers",
                    toml_edit::Item::Table(string_table(&server.headers)),
                );
            }
        }
    }
    servers.insert(name, toml_edit::Item::Table(table));
    write_private(path, &doc.to_string())
}

fn codex_remove(path: &Path, name: &str) -> Result<(), String> {
    let mut doc = read_codex_doc(path)?;
    let removed = doc
        .get_mut("mcp_servers")
        .and_then(|v| v.as_table_like_mut())
        .and_then(|t| t.remove(name));
    if removed.is_none() {
        return Err(format!("Codex has no server named {name}"));
    }
    write_private(path, &doc.to_string())
}

fn codex_server_mut<'a>(
    doc: &'a mut toml_edit::DocumentMut,
    name: &str,
) -> Result<&'a mut dyn toml_edit::TableLike, String> {
    doc.get_mut("mcp_servers")
        .and_then(|v| v.as_table_like_mut())
        .and_then(|t| t.get_mut(name))
        .and_then(|v| v.as_table_like_mut())
        .ok_or_else(|| format!("Codex has no server named {name}"))
}

fn codex_edit(path: &Path, name: &str, edit: &Edit) -> Result<(), String> {
    let mut doc = read_codex_doc(path)?;
    let server = codex_server_mut(&mut doc, name)?;
    edit.check(server.contains_key("url"))?;
    if let Some(url) = &edit.url {
        server.insert("url", toml_edit::value(url.trim()));
    }
    if let Some(command) = &edit.command {
        server.insert("command", toml_edit::value(command.trim()));
    }
    if let Some(args) = &edit.args {
        if args.is_empty() {
            server.remove("args");
        } else {
            let mut list = toml_edit::Array::new();
            for arg in args {
                list.push(arg.as_str());
            }
            server.insert("args", toml_edit::value(list));
        }
    }
    write_private(path, &doc.to_string())
}

fn codex_set_enabled(path: &Path, name: &str, enabled: bool) -> Result<(), String> {
    let mut doc = read_codex_doc(path)?;
    let server = codex_server_mut(&mut doc, name)?;
    if enabled {
        server.remove("enabled");
    } else {
        server.insert("enabled", toml_edit::value(false));
    }
    write_private(path, &doc.to_string())
}

/// Writes beside the file and renames over it; the file may hold keys, so only its
/// owner reads it.
fn write_private(path: &Path, text: &str) -> Result<(), String> {
    let dir = path.parent().ok_or("No folder for the config")?;
    std::fs::create_dir_all(dir).map_err(|e| format!("Couldn't create {}: {e}", dir.display()))?;
    let file = path
        .file_name()
        .map(|f| f.to_string_lossy().into_owned())
        .unwrap_or_default();
    let tmp = dir.join(format!(".{file}.offdesk-{}", uuid::Uuid::new_v4()));
    std::fs::write(&tmp, text).map_err(|e| format!("Couldn't write {}: {e}", tmp.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(path)
            .map(|m| m.permissions().mode() & 0o777)
            .unwrap_or(0o600);
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(mode));
    }
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("Couldn't write {}: {e}", path.display())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(name: &str) -> McpServerEntry {
        McpServerEntry {
            name: name.into(),
            transport: McpTransport::Http,
            command: None,
            args: vec![],
            url: None,
            env_keys: vec![],
            header_keys: vec![],
            enabled: true,
            health: None,
            detail: None,
            moved_to: None,
        }
    }

    #[test]
    fn reads_claude_user_servers_without_secret_values() {
        let config = serde_json::json!({
            "mcpServers": {
                "pencil": { "type": "stdio", "command": "/bin/pencil", "args": ["--app", "x"], "env": { "TOKEN": "secret" } },
                "zalify": { "type": "http", "url": "https://x.test/mcp", "headers": { "Authorization": "Bearer secret" } },
                "old": { "command": "npx", "args": ["foo"] }
            },
            "projects": { "/a": { "mcpServers": { "project-only": { "command": "x" } } } }
        });
        let servers = parse_claude_servers(&config);
        assert_eq!(servers.len(), 3);
        let pencil = servers.iter().find(|s| s.name == "pencil").unwrap();
        assert_eq!(pencil.transport, McpTransport::Stdio);
        assert_eq!(pencil.env_keys, vec!["TOKEN"]);
        let zalify = servers.iter().find(|s| s.name == "zalify").unwrap();
        assert_eq!(zalify.transport, McpTransport::Http);
        assert_eq!(zalify.header_keys, vec!["Authorization"]);
        assert!(!serde_json::to_string(&servers).unwrap().contains("secret"));
    }

    #[test]
    fn reads_health_from_claude_mcp_list() {
        let output = "Checking MCP server health…\n\n\
            claude.ai Zalify: https://app.zalify.com/api/mcp - ✔ Connected\n\
            pencil: /bin/pencil --app a - b - ✔ Connected\n\
            offdesk: https://offdesk.so/api/mcp (HTTP) - ✘ Failed to connect — Protected resource does not match\n\
            mogiu: https://api.mogiu.com/mcp (HTTP) - ! Needs authentication\n";
        let mut servers = vec![
            entry("pencil"),
            entry("offdesk"),
            entry("mogiu"),
            entry("gone"),
        ];
        apply_health(&mut servers, output);
        assert_eq!(servers[0].health, Some(McpServerHealth::Connected));
        assert_eq!(servers[1].health, Some(McpServerHealth::Failed));
        assert_eq!(
            servers[1].detail.as_deref(),
            Some("Protected resource does not match")
        );
        assert_eq!(servers[2].health, Some(McpServerHealth::NeedsAuth));
        assert_eq!(servers[3].health, None);
    }

    #[test]
    fn adds_and_removes_codex_servers_keeping_the_rest_of_the_file() {
        let dir = std::env::temp_dir().join(format!("offdesk-mcp-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("config.toml");
        std::fs::write(
            &path,
            "# my settings\nmodel = \"gpt-5\"\n\n[mcp_servers.existing]\ncommand = \"x\"\nenabled = false\n",
        )
        .unwrap();
        let stdio = McpServerSpec {
            transport: McpTransport::Stdio,
            command: Some("npx".into()),
            args: vec!["-y".into(), "@x/mcp".into()],
            env: BTreeMap::from([("API_KEY".to_string(), "k".to_string())]),
            url: None,
            headers: BTreeMap::new(),
        };
        codex_add(&path, "tools", &stdio).unwrap();
        let http = McpServerSpec {
            transport: McpTransport::Http,
            command: None,
            args: vec![],
            env: BTreeMap::new(),
            url: Some("https://x.test/mcp".into()),
            headers: BTreeMap::from([("Authorization".to_string(), "Bearer t".to_string())]),
        };
        codex_add(&path, "remote", &http).unwrap();
        assert!(codex_add(&path, "remote", &http)
            .unwrap_err()
            .contains("already"));

        let text = std::fs::read_to_string(&path).unwrap();
        assert!(
            text.starts_with("# my settings\nmodel = \"gpt-5\""),
            "{text}"
        );
        let servers = parse_codex_servers(&read_codex_doc(&path).unwrap());
        let names: Vec<_> = servers.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, vec!["existing", "tools", "remote"]);
        assert!(!servers[0].enabled);
        assert_eq!(servers[1].args, vec!["-y", "@x/mcp"]);
        assert_eq!(servers[1].env_keys, vec!["API_KEY"]);
        assert_eq!(servers[2].transport, McpTransport::Http);
        assert_eq!(servers[2].header_keys, vec!["Authorization"]);
        // What Codex itself reads
        let parsed: toml::Value = toml::from_str(&text).unwrap();
        assert_eq!(
            parsed["mcp_servers"]["tools"]["env"]["API_KEY"].as_str(),
            Some("k")
        );
        assert_eq!(
            parsed["mcp_servers"]["remote"]["http_headers"]["Authorization"].as_str(),
            Some("Bearer t")
        );

        codex_remove(&path, "tools").unwrap();
        assert!(codex_remove(&path, "tools").is_err());
        let names: Vec<_> = parse_codex_servers(&read_codex_doc(&path).unwrap())
            .into_iter()
            .map(|s| s.name)
            .collect();
        assert_eq!(names, vec!["existing", "remote"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn finds_where_a_server_moved() {
        // offdesk.so's metadata names app.offdesk.so
        assert_eq!(
            moved_target(
                "https://offdesk.so/api/mcp",
                "https://app.offdesk.so/api/mcp"
            )
            .as_deref(),
            Some("https://app.offdesk.so/api/mcp")
        );
        // Only the host: the path is kept
        assert_eq!(
            moved_target("https://old.test/mcp?x=1", "https://new.test").as_deref(),
            Some("https://new.test/mcp?x=1")
        );
        // The same address, or one within the resource, isn't a move
        assert_eq!(
            moved_target("https://a.test/mcp", "https://a.test/mcp/"),
            None
        );
        assert_eq!(moved_target("https://a.test/mcp", "https://a.test"), None);
        assert_eq!(
            moved_target("https://a.test/v1/mcp", "https://a.test/v1"),
            None
        );
        assert_eq!(moved_target("https://a.test/mcp", "not a url"), None);
        assert_eq!(
            moved_target("https://a.test/mcp", "file:///etc/passwd"),
            None
        );
        assert_eq!(
            moved_from_detail(
                "Protected resource https://app.offdesk.so/api/mcp does not match expected \
                 https://offdesk.so/api/mcp (or origin)",
                "https://offdesk.so/api/mcp"
            )
            .as_deref(),
            Some("https://app.offdesk.so/api/mcp")
        );
        assert_eq!(
            moved_from_detail(
                "Protected resource does not match",
                "https://offdesk.so/api/mcp"
            ),
            None
        );
    }

    #[test]
    fn edits_keep_the_keys() {
        let remote = serde_json::json!({
            "type": "http", "url": "https://offdesk.so/api/mcp",
            "headers": { "Authorization": "Bearer k" }
        });
        let edit = Edit {
            url: Some(" https://app.offdesk.so/api/mcp ".into()),
            command: None,
            args: None,
        };
        let new = edit_claude_json(&remote, &edit).unwrap();
        assert_eq!(new["url"], "https://app.offdesk.so/api/mcp");
        assert_eq!(new["headers"]["Authorization"], "Bearer k");
        let command = Edit {
            url: None,
            command: Some("npx".into()),
            args: Some(vec!["-y".into()]),
        };
        assert!(edit_claude_json(&remote, &command).is_err());
        let local = serde_json::json!({ "type": "stdio", "command": "x", "env": { "T": "s" } });
        assert!(edit_claude_json(&local, &edit).is_err());
        let new = edit_claude_json(&local, &command).unwrap();
        assert_eq!(new["command"], "npx");
        assert_eq!(new["args"], serde_json::json!(["-y"]));
        assert_eq!(new["env"]["T"], "s");
        let bad = Edit {
            url: Some("ftp://x".into()),
            command: None,
            args: None,
        };
        assert!(edit_claude_json(&remote, &bad).is_err());
    }

    #[test]
    fn keeps_claude_servers_aside_while_off() {
        let dir = std::env::temp_dir().join(format!("offdesk-mcp-{}", uuid::Uuid::new_v4()));
        let path = dir.join("mcp-disabled.json");
        assert!(stashed(&path, "x").unwrap().is_none());
        let config = serde_json::json!({ "type": "http", "url": "https://x.test/mcp" });
        set_stashed(&path, "x", Some(config.clone())).unwrap();
        set_stashed(&path, "y", Some(config.clone())).unwrap();
        assert_eq!(stashed(&path, "x").unwrap(), Some(config));
        set_stashed(&path, "x", None).unwrap();
        assert!(stashed(&path, "x").unwrap().is_none());
        assert!(stashed(&path, "y").unwrap().is_some());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn edits_and_turns_off_codex_servers() {
        let dir = std::env::temp_dir().join(format!("offdesk-mcp-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("config.toml");
        std::fs::write(
            &path,
            "# mine\n[mcp_servers.offdesk]\nurl = \"https://offdesk.so/api/mcp\"\n\
             bearer_token_env_var = \"T\"\n\n[mcp_servers.tool]\ncommand = \"x\"\nargs = [\"a\"]\n",
        )
        .unwrap();
        let url = Edit {
            url: Some("https://app.offdesk.so/api/mcp".into()),
            command: None,
            args: None,
        };
        codex_edit(&path, "offdesk", &url).unwrap();
        assert!(codex_edit(&path, "tool", &url).is_err());
        assert!(codex_edit(&path, "gone", &url).is_err());
        let command = Edit {
            url: None,
            command: Some("y".into()),
            args: Some(vec![]),
        };
        codex_edit(&path, "tool", &command).unwrap();
        codex_set_enabled(&path, "tool", false).unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.starts_with("# mine"), "{text}");
        let parsed: toml::Value = toml::from_str(&text).unwrap();
        let offdesk = &parsed["mcp_servers"]["offdesk"];
        assert_eq!(
            offdesk["url"].as_str(),
            Some("https://app.offdesk.so/api/mcp")
        );
        assert_eq!(offdesk["bearer_token_env_var"].as_str(), Some("T"));
        let tool = &parsed["mcp_servers"]["tool"];
        assert_eq!(tool["command"].as_str(), Some("y"));
        assert!(tool.get("args").is_none());
        assert_eq!(tool["enabled"].as_bool(), Some(false));
        codex_set_enabled(&path, "tool", true).unwrap();
        let servers = parse_codex_servers(&read_codex_doc(&path).unwrap());
        assert!(servers.iter().all(|s| s.enabled));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn refuses_bad_specs() {
        let mut spec = McpServerSpec {
            transport: McpTransport::Sse,
            command: None,
            args: vec![],
            env: BTreeMap::new(),
            url: Some("https://x.test/sse".into()),
            headers: BTreeMap::new(),
        };
        assert!(spec.validate(RunAgent::Claude).is_ok());
        assert!(spec.validate(RunAgent::Codex).is_err());
        spec.url = Some("ftp://x".into());
        assert!(spec.validate(RunAgent::Claude).is_err());
        spec.transport = McpTransport::Stdio;
        assert!(spec.validate(RunAgent::Claude).is_err());
        assert!(!is_mcp_server_name("a b"));
        assert!(is_mcp_server_name("zalify-staff_2"));
    }
}
