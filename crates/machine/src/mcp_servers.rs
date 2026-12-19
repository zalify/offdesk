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
        McpServersOp::LoginStart { agent, name } => {
            login = Some(crate::mcp_login::start(agent, &name).await?);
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
        McpServersOp::Remove { agent, name } => {
            if !is_mcp_server_name(&name) {
                return Err("No such server".into());
            }
            match agent {
                RunAgent::Claude => claude_remove(&name).await?,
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
    if checked && claude.installed && !claude.servers.is_empty() {
        match claude_check().await {
            Ok(output) => apply_health(&mut claude.servers, &output),
            Err(error) => claude.error = Some(error),
        }
    }
    if let Some(name) = signed_in {
        if let Some(server) = claude.servers.iter_mut().find(|s| s.name == name) {
            server.health = Some(McpServerHealth::Connected);
            server.detail = None;
        }
    }
    Ok(McpServersSnapshot {
        agents: vec![claude, codex_servers()],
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
    out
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
    let json = claude_json(server).to_string();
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

/// Writes beside the file and renames over it; the file may hold keys, so only its
/// owner reads it.
fn write_private(path: &Path, text: &str) -> Result<(), String> {
    let dir = path.parent().ok_or("No folder for Codex's config")?;
    std::fs::create_dir_all(dir).map_err(|e| format!("Couldn't create {}: {e}", dir.display()))?;
    let tmp = dir.join(format!(".config.toml.offdesk-{}", uuid::Uuid::new_v4()));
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
