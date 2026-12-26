//! Starting a coding agent in a new terminal (docs/plans/2026-10-14-agent-runs.md, A4).
//! The hub sends what to start (`AgentStart`), never a command line: the node writes the
//! prompt to a private file and types a command that reads it inside double quotes, so
//! nothing in the prompt is parsed by the shell. The agent gets `OFFDESK_RUN_ID` (and
//! `OFFDESK_EXTERNAL_REF`), and Offdesk's hooks for that session when the person hasn't
//! installed them: Claude through `--settings`, Codex through its `notify` program,
//! chained to the person's own.
//!
//! The node also looks for the `offdesk` CLI and the agents in the person's login shell
//! (its PATH, not the service's) and reports the agents it found.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use offdesk_protocol::{AgentModelOption, AgentPermissionMode, AgentStart, InstalledAgent, RunAgent};

use crate::revive::shell_quote_token;

/// Prompt files older than this are removed when the next agent starts.
const KEEP_FILES: Duration = Duration::from_secs(24 * 3600);
/// The login shell (and each `--version`) gets this long to answer.
const PROBE_TIMEOUT: Duration = Duration::from_secs(10);

/// What the last probe found: the `offdesk` CLI and the agents, by absolute path.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Tools {
    pub cli: Option<PathBuf>,
    pub agents: Vec<(RunAgent, PathBuf, Option<String>)>,
}

static TOOLS: Mutex<Option<Tools>> = Mutex::new(None);

/// Where the last probe found the `offdesk` CLI.
pub fn cli_path() -> Option<PathBuf> {
    TOOLS.lock().unwrap().as_ref().and_then(|tools| tools.cli.clone())
}

/// Looks for the CLI and agents (blocking: it runs the login shell) and remembers them.
/// Also keeps the CLI's `offdesk` skill (its operating rules for agents) installed and current.
pub fn probe() -> Vec<InstalledAgent> {
    let tools = find_tools();
    if let Some(cli) = &tools.cli {
        ensure_skill(cli);
    }
    let installed = tools
        .agents
        .iter()
        .map(|(agent, path, version)| InstalledAgent {
            agent: *agent,
            version: version.clone(),
            models: probe_models(*agent, path),
        })
        .collect();
    *TOOLS.lock().unwrap() = Some(tools);
    installed
}

/// Every machine with Offdesk has the `offdesk` skill: the CLI installs or updates it when
/// needed, leaving a person's own SKILL.md alone and staying away after an uninstall. An older
/// CLI without `--auto` refuses the flag, which is fine.
pub(crate) fn ensure_skill(cli: &Path) {
    let _ = std::process::Command::new(cli)
        .args(["agents", "skill", "install", "--auto"])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
}

/// Discovers real selectable models and supported reasoning effort levels directly
/// from each installed CLI's local catalog or `models` subcommand.
pub fn probe_models(agent: RunAgent, bin: &Path) -> Vec<AgentModelOption> {
    match agent {
        RunAgent::Claude => probe_claude_models(),
        RunAgent::Codex => probe_codex_models(),
        RunAgent::Antigravity => probe_agy_models(bin),
        RunAgent::Other => Vec::new(),
    }
}

fn probe_claude_models() -> Vec<AgentModelOption> {
    let Some(home) = dirs::home_dir() else {
        return Vec::new();
    };
    let dir = home.join(".claude").join("cache").join("model-catalog");
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut best: Option<(std::time::SystemTime, PathBuf)> = None;
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if !name_str.ends_with("-cc.json") {
            continue;
        }
        let mtime = entry
            .metadata()
            .and_then(|m| m.modified())
            .unwrap_or(std::time::UNIX_EPOCH);
        if best.as_ref().is_none_or(|(t, _)| mtime > *t) {
            best = Some((mtime, entry.path()));
        }
    }
    let Some((_, path)) = best else {
        return Vec::new();
    };
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return Vec::new();
    };
    parse_claude_catalog_models(&raw)
}

pub fn parse_claude_catalog_models(raw: &str) -> Vec<AgentModelOption> {
    let Ok(root) = serde_json::from_str::<serde_json::Value>(raw) else {
        return Vec::new();
    };
    let Some(models) = root.pointer("/catalog/config/models").and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    let mut main_models = Vec::new();
    let mut overflow_models = Vec::new();
    for m in models {
        let Some(id) = m.get("id").and_then(|v| v.as_str()).map(str::trim) else {
            continue;
        };
        if id.is_empty() {
            continue;
        }
        let label = m
            .get("name")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(id)
            .to_string();
        let short_label = m
            .get("short_name")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);
        let efforts: Vec<String> = m
            .pointer("/runtime/effort_levels")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|e| e.as_str().map(ToOwned::to_owned))
                    .collect()
            })
            .unwrap_or_default();
        let default_effort = m
            .pointer("/runtime/default_effort")
            .and_then(|v| v.as_str())
            .map(ToOwned::to_owned);
        let option = AgentModelOption {
            id: id.to_string(),
            label,
            short_label,
            efforts,
            default_effort,
        };
        if m.get("section").and_then(|v| v.as_str()) == Some("main") {
            main_models.push(option);
        } else {
            overflow_models.push(option);
        }
    }
    if main_models.is_empty() {
        overflow_models
    } else {
        main_models
    }
}

fn probe_codex_models() -> Vec<AgentModelOption> {
    let Some(home) = dirs::home_dir() else {
        return Vec::new();
    };
    let path = home.join(".codex").join("models_cache.json");
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return Vec::new();
    };
    parse_codex_models_cache(&raw)
}

pub fn parse_codex_models_cache(raw: &str) -> Vec<AgentModelOption> {
    let Ok(root) = serde_json::from_str::<serde_json::Value>(raw) else {
        return Vec::new();
    };
    let Some(models) = root.get("models").and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for m in models {
        if m.get("visibility").and_then(|v| v.as_str()) != Some("list") {
            continue;
        }
        let Some(slug) = m.get("slug").and_then(|v| v.as_str()).map(str::trim) else {
            continue;
        };
        if slug.is_empty() {
            continue;
        }
        let label = m
            .get("display_name")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(slug)
            .to_string();
        let efforts: Vec<String> = m
            .get("supported_reasoning_levels")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|e| e.get("effort").and_then(|v| v.as_str()).map(ToOwned::to_owned))
                    .collect()
            })
            .unwrap_or_default();
        let default_effort = m
            .get("default_reasoning_level")
            .and_then(|v| v.as_str())
            .map(ToOwned::to_owned);
        out.push(AgentModelOption {
            id: slug.to_string(),
            label,
            short_label: None,
            efforts,
            default_effort,
        });
    }
    out
}

fn probe_agy_models(bin: &Path) -> Vec<AgentModelOption> {
    let Ok(output) = std::process::Command::new(bin).arg("models").output() else {
        return Vec::new();
    };
    if !output.status.success() {
        return Vec::new();
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    parse_agy_models_output(&stdout)
}

/// Parses `agy models` tab-separated output, grouping effort variants
/// (`gemini-4-neon-{low,medium,high,xhigh}`) into clean model options with their
/// supported `efforts` list while preserving CLI display order.
pub fn parse_agy_models_output(raw: &str) -> Vec<AgentModelOption> {
    const EFFORT_SUFFIXES: [&str; 6] = ["none", "low", "medium", "high", "xhigh", "max"];
    let mut order: Vec<String> = Vec::new();
    let mut map: std::collections::HashMap<String, AgentModelOption> =
        std::collections::HashMap::new();

    for line in raw.lines() {
        let Some((id_raw, label_raw)) = line.split_once('\t') else {
            continue;
        };
        let id = id_raw.trim();
        let label = label_raw.trim();
        if id.is_empty() || label.is_empty() {
            continue;
        }
        let mut base_id = id.to_string();
        let mut found_effort: Option<String> = None;
        for suffix in EFFORT_SUFFIXES {
            if let Some(prefix) = id.strip_suffix(&format!("-{suffix}")) {
                base_id = prefix.to_string();
                found_effort = Some(suffix.to_string());
                break;
            }
        }
        let clean_label = if found_effort.is_some() {
            label
                .rsplit_once(" (")
                .map(|(head, _)| head.trim())
                .unwrap_or(label)
                .to_string()
        } else {
            label.to_string()
        };
        let short_label = clean_label
            .strip_prefix("Gemini ")
            .or_else(|| clean_label.strip_prefix("Claude "))
            .map(ToOwned::to_owned);

        let entry = map.entry(base_id.clone()).or_insert_with(|| {
            order.push(base_id.clone());
            AgentModelOption {
                id: base_id.clone(),
                label: clean_label.clone(),
                short_label,
                efforts: Vec::new(),
                default_effort: None,
            }
        });
        if let Some(eff) = found_effort {
            if !entry.efforts.contains(&eff) {
                entry.efforts.push(eff);
            }
        }
    }

    order
        .into_iter()
        .filter_map(|k| {
            let mut opt = map.remove(&k)?;
            if !opt.efforts.is_empty() {
                opt.efforts.sort_by_key(|e| {
                    EFFORT_SUFFIXES
                        .iter()
                        .position(|s| *s == e.as_str())
                        .unwrap_or(99)
                });
                opt.default_effort = if opt.efforts.iter().any(|e| e == "medium") {
                    Some("medium".to_string())
                } else {
                    opt.efforts.first().cloned()
                };
            }
            Some(opt)
        })
        .collect()
}

fn known_tools() -> Tools {
    TOOLS.lock().unwrap().clone().unwrap_or_default()
}

/// The service's own PATH and the usual install places.
pub(crate) fn search_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|path| std::env::split_paths(&path).collect())
        .unwrap_or_default();
    if let Some(home) = dirs::home_dir() {
        for dir in [".local/bin", ".npm-global/bin", ".bun/bin", ".cargo/bin"] {
            dirs.push(home.join(dir));
        }
    }
    dirs.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
    // Windows: npm's global wrappers, and where the installer puts offdesk
    #[cfg(windows)]
    {
        if let Some(appdata) = dirs::data_dir() {
            dirs.push(appdata.join("npm"));
        }
        if let Some(local) = dirs::data_local_dir() {
            dirs.push(local.join("offdesk").join("bin"));
        }
    }
    dirs
}

/// Where `name` (offdesk, claude, codex, agy, node) is: where the last probe
/// found it, else the first of `search_dirs` that has it.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn locate(name: &str) -> Option<PathBuf> {
    let tools = known_tools();
    let known = match name {
        "offdesk" => tools.cli.clone(),
        "claude" | "codex" | "agy" => tools
            .agents
            .iter()
            .find(|(agent, _, _)| {
                name == match agent {
                    RunAgent::Claude => "claude",
                    RunAgent::Antigravity => "agy",
                    _ => "codex",
                }
            })
            .map(|(_, path, _)| path.clone()),
        _ => None,
    };
    known.or_else(|| find_in(name, &search_dirs()))
}

fn find_tools() -> Tools {
    let mut found = shell_lookup();
    // The service's own PATH and the usual install places, for what the shell missed
    let dirs = search_dirs();
    for name in ["offdesk", "claude", "codex", "agy"] {
        if found.iter().any(|(n, _)| n == name) {
            continue;
        }
        if let Some(path) = find_in(name, &dirs) {
            found.push((name.to_string(), path));
        }
    }
    let path_of = |name: &str| {
        found
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, p)| p.clone())
    };
    let agents = [
        (RunAgent::Claude, "claude"),
        (RunAgent::Codex, "codex"),
        (RunAgent::Antigravity, "agy"),
    ]
        .into_iter()
        .filter_map(|(agent, name)| {
            let path = path_of(name)?;
            let version = output_of(std::process::Command::new(&path).arg("--version"))
                .and_then(|out| out.lines().next().map(|line| line.trim().to_string()))
                .filter(|line| !line.is_empty() && line.chars().count() <= 100);
            Some((agent, path, version))
        })
        .collect();
    Tools {
        cli: path_of("offdesk"),
        agents,
    }
}

/// `name` in the first of `dirs` that has it: as is on Unix, with each
/// PATHEXT extension (`claude.exe`, `codex.cmd`) on Windows.
fn find_in(name: &str, dirs: &[PathBuf]) -> Option<PathBuf> {
    if cfg!(windows) {
        let joined = std::env::join_paths(dirs.iter().filter(|dir| !dir.as_os_str().is_empty())).ok()?;
        let pathext = std::env::var("PATHEXT").ok();
        return crate::agent_launch::find_program(name, Some(&joined), pathext.as_deref());
    }
    dirs.iter().map(|dir| dir.join(name)).find(|p| is_executable(p))
}

#[cfg(unix)]
fn is_executable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path).is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}

#[cfg(windows)]
fn is_executable(path: &Path) -> bool {
    std::fs::metadata(path).is_ok_and(|m| m.is_file())
}

/// `command -v` in the person's interactive login shell, where their PATH is set up.
fn shell_lookup() -> Vec<(String, PathBuf)> {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into());
    let fish = shell.ends_with("/fish");
    let script = if fish {
        "for t in offdesk claude codex agy; echo \"$t=\"(command -v $t); end"
    } else {
        "for t in offdesk claude codex agy; do printf '%s=%s\\n' \"$t\" \"$(command -v \"$t\")\"; done"
    };
    let Some(out) = output_of(std::process::Command::new(&shell).args(["-i", "-l", "-c", script]))
    else {
        return Vec::new();
    };
    parse_lookup(&out)
}

/// Lines like `claude=/Users/a/.local/bin/claude`; aliases and functions (not paths) are skipped.
fn parse_lookup(out: &str) -> Vec<(String, PathBuf)> {
    out.lines()
        .filter_map(|line| {
            let (name, path) = line.trim().split_once('=')?;
            let path = PathBuf::from(path);
            (["offdesk", "claude", "codex", "agy"].contains(&name) && path.is_absolute())
                .then(|| (name.to_string(), path))
        })
        .collect()
}

/// A command's stdout, when it exits 0 within `PROBE_TIMEOUT`; stdin is closed so an
/// interactive shell can't wait for input.
fn output_of(command: &mut std::process::Command) -> Option<String> {
    use std::io::Read;
    let mut child = command
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .spawn()
        .ok()?;
    let mut stdout = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut out = String::new();
        let _ = stdout.by_ref().take(64 * 1024).read_to_string(&mut out);
        out
    });
    let deadline = Instant::now() + PROBE_TIMEOUT;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(50)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    };
    let out = reader.join().ok()?;
    status.success().then_some(out)
}

// ── The command ─────────────────────────────────────────────────────

/// A branch (`fork_of`): finds the session running in that terminal and starts from it
/// (`resume` set, so the command forks it). The agents must match: a Claude session can
/// only be branched by Claude.
pub fn resolve_fork(
    mut start: AgentStart,
    session_of: impl FnOnce(&str) -> Option<(crate::revive::AgentKind, String)>,
) -> Result<AgentStart, String> {
    let Some(parent) = start.fork_of.clone() else {
        return Ok(start);
    };
    let Some((kind, session)) = session_of(&parent) else {
        return Err("No Claude Code or Codex conversation is running in that terminal yet".into());
    };
    if crate::pty::agent_kind_to_run_agent(kind) != start.agent {
        return Err("A branch has to use the same agent as its conversation".into());
    }
    if !offdesk_protocol::is_session_id(&session) {
        return Err("Invalid session id".into());
    }
    start.resume = Some(session);
    Ok(start)
}

/// The command line that starts `start` in the terminal `terminal_id`, after writing
/// its files to the config directory.
pub fn startup_command(terminal_id: &str, start: &AgentStart) -> Result<String, String> {
    let dir = crate::config::dir().join("agent-start");
    let tools = known_tools();
    let hooks = Hooks {
        cli: tools.cli.as_deref(),
        claude_settings: claude_settings_path(),
        codex_config: codex_config_path(),
        home: dirs::home_dir(),
    };
    startup_command_in(&dir, terminal_id, start, &hooks)
}

/// Where the hooks come from: the CLI the hook commands run, and the agents' own
/// settings, which already have Offdesk's hooks when the person installed them.
struct Hooks<'a> {
    cli: Option<&'a Path>,
    claude_settings: Option<PathBuf>,
    codex_config: Option<PathBuf>,
    /// The person's home: whose `CLAUDE.md` / `AGENTS.md` a Bot's Claude leaves out.
    home: Option<PathBuf>,
}

fn startup_command_in(
    dir: &Path,
    terminal_id: &str,
    start: &AgentStart,
    hooks: &Hooks,
) -> Result<String, String> {
    start.validate().map_err(str::to_string)?;
    uuid::Uuid::parse_str(terminal_id).map_err(|_| "Invalid terminal id".to_string())?;
    create_private_dir(dir).map_err(|e| format!("Could not prepare the agent's files: {e}"))?;
    remove_old_files(dir, Some(terminal_id));
    let quote = |token: &str| {
        shell_quote_token(token)
            .ok_or_else(|| "The Offdesk config path can't be quoted for the shell".to_string())
    };
    // Reads a private file as one argument: `"$(cat '<path>')"`
    let file_word = |name: String, text: &str| -> Result<String, String> {
        let path = dir.join(name);
        write_private_file(&path, text.as_bytes())
            .map_err(|e| format!("Could not save the agent's files: {e}"))?;
        file_arg(&path, &quote)
    };

    let mut words = vec![
        "env".to_string(),
        format!("OFFDESK_RUN_ID={}", start.run_id),
    ];
    if start.agent == RunAgent::Antigravity {
        // Prevent agy's background auto-updater from replacing the binary mid-session
        // or stealing focus while Offdesk manages the terminal.
        words.push("AGY_CLI_DISABLE_AUTO_UPDATE=true".to_string());
    }
    if let Some(reference) = &start.external_ref {
        words.push(format!(
            "OFFDESK_EXTERNAL_REF={}",
            file_word(format!("{terminal_id}.ref"), reference)?
        ));
    }
    words.push(
        match start.agent {
            RunAgent::Claude => "claude",
            RunAgent::Antigravity => "agy",
            _ => "codex",
        }
        .to_string(),
    );
    // Continuing one of the person's sessions: an id `validate` checked (letters, digits
    // and dashes, never a leading dash), so it's one shell word as it is
    // A branch copies it instead: the original conversation goes on untouched
    if let Some(session) = &start.resume {
        let fork = start.fork_of.is_some();
        match start.agent {
            RunAgent::Claude => words.push("--resume".into()),
            RunAgent::Antigravity if !fork => words.push("--conversation".into()),
            RunAgent::Antigravity => return Err("Antigravity can't branch a conversation".into()),
            _ if fork => words.push("fork".into()),
            _ => words.push("resume".into()),
        }
        words.push(session.clone());
        if fork && start.agent == RunAgent::Claude {
            words.push("--fork-session".into());
        }
    } else if start.fork_of.is_some() {
        return Err("The conversation to branch from wasn't found".into());
    }
    // Default every non-sandbox run (Bot or regular conversation) to YOLO mode unless
    // the caller explicitly chose Ask / AcceptEdits / Plan:
    // - Claude: `bypassPermissions` (+ `skipDangerousModePermissionPrompt`)
    // - Antigravity (`agy`): `--dangerously-skip-permissions`
    // - Codex: `--yolo`
    // Shared sandboxed Bots (`start.sandbox.is_some()`) stay strictly locked down.
    let effective_mode = if start.sandbox.is_some() {
        start.permission_mode
    } else {
        start.permission_mode.or(Some(AgentPermissionMode::Auto))
    };
    let bypass = start.sandbox.is_none()
        && start.agent == RunAgent::Claude
        && effective_mode == Some(AgentPermissionMode::Auto);
    let agy_bypass = start.sandbox.is_none()
        && start.agent == RunAgent::Antigravity
        && effective_mode == Some(AgentPermissionMode::Auto);
    let mode_args: Option<Vec<&str>> = if bypass {
        Some(vec!["--permission-mode", "bypassPermissions"])
    } else if agy_bypass {
        Some(vec!["--dangerously-skip-permissions"])
    } else {
        match effective_mode {
            Some(mode) => Some(mode.args(start.agent)?.to_vec()),
            None => None,
        }
    };
    if let Some(args) = mode_args {
        // Quoted: Antigravity's Ask is a JSON setting
        for arg in args {
            words.push(quote(arg)?);
        }
    }
    if let Some(sandbox) = &start.sandbox {
        // A shared Bot (validate: Claude, never bypass): locked down, see `shared_claude_args`
        for word in shared_claude_args(dir, terminal_id, sandbox, hooks)? {
            words.push(word);
        }
    } else if start.agent == RunAgent::Claude && (bypass || hooks.cli.is_some()) {
        let cli = hooks.cli.map(|cli| cli.to_string_lossy().into_owned());
        let has_state_hooks = claude_has_hooks(hooks.claude_settings.as_deref());
        if bypass || !has_state_hooks || start.bot {
            let settings = claude_settings(
                cli.as_deref(),
                start.bot,
                bypass,
                has_state_hooks,
                hooks.home.as_deref(),
            );
            let path = dir.join(format!("{terminal_id}.settings.json"));
            write_private_file(&path, settings.to_string().as_bytes())
                .map_err(|e| format!("Could not save the agent's files: {e}"))?;
            words.push("--settings".into());
            words.push(quote(&path.to_string_lossy())?);
        }
    }
    if start.agent == RunAgent::Codex {
        // Never block remote/unattended Codex launches on the interactive
        // "Update available!" TUI prompt, which otherwise eats the user's first message.
        words.push("-c".into());
        words.push("check_for_update_on_startup=false".into());
    }
    let mut effective_model = start
        .model
        .as_deref()
        .filter(|m| !m.is_empty() && *m != "default")
        .map(str::to_string);
    let mut effective_effort = start
        .effort
        .as_deref()
        .filter(|e| !e.is_empty())
        .map(str::to_string);
    if start.agent == RunAgent::Antigravity {
        if let (Some(model), Some(effort)) = (&effective_model, &effective_effort) {
            let lower = model.to_ascii_lowercase();
            let has_suffix = ["none", "low", "medium", "high", "xhigh", "max"]
                .iter()
                .any(|s| lower.ends_with(&format!("-{s}")));
            if !has_suffix {
                effective_model = Some(format!("{model}-{effort}"));
            }
            effective_effort = None;
        }
    }
    if let Some(model) = effective_model.as_deref() {
        words.push("--model".into());
        words.push(model.to_string());
    }
    if let Some(effort) = effective_effort.as_deref() {
        match start.agent {
            RunAgent::Codex => {
                words.push("-c".into());
                words.push(format!("model_reasoning_effort={effort}"));
            }
            RunAgent::Claude | RunAgent::Antigravity => {
                words.push("--effort".into());
                words.push(effort.to_string());
            }
            RunAgent::Other => {}
        }
    }
    if let (Some(cli), RunAgent::Codex) = (hooks.cli.map(|cli| cli.to_string_lossy().into_owned()), start.agent) {
        if let Some(notify) = codex_notify(&cli, hooks.codex_config.as_deref()) {
            // From a file too: the person's own program may have any characters
            words.push("-c".into());
            words.push(file_word(
                format!("{terminal_id}.notify"),
                &format!("notify={notify}"),
            )?);
        }
    }
    if let Some(prompt) = &start.prompt {
        if start.agent == RunAgent::Antigravity {
            words.push("-i".into());
        }
        words.push(file_word(format!("{terminal_id}.prompt"), prompt)?);
    }
    #[cfg(windows)]
    return crate::agent_launch::launch_line(dir, terminal_id, &words);
    #[cfg(not(windows))]
    Ok(words.join(" "))
}

/// One argument that is a private file's text. In a POSIX shell the line reads
/// it: `"$(cat '<path>')"`. On Windows the line runs `offdesk-node launch`,
/// which reads it ([`crate::agent_launch`]); the word only marks the file.
fn file_arg(
    path: &Path,
    quote: impl Fn(&str) -> Result<String, String>,
) -> Result<String, String> {
    if cfg!(windows) {
        let _ = &quote;
        return Ok(crate::agent_launch::file_marker(path));
    }
    Ok(format!("\"$(cat {})\"", quote(&path.to_string_lossy())?))
}

/// The file tools a shared Bot always has, confined to its folder by `--restricted`;
/// ToolSearch so it can find the MCP servers' tools.
const SHARED_BASE_TOOLS: [&str; 6] = ["Read", "Edit", "Write", "Glob", "Grep", "ToolSearch"];

/// What the person's files a shared Bot's commands must never read, besides everything
/// outside its folder: Offdesk's own key and the agents' logins.
fn shared_deny_reads(home: Option<&Path>) -> Vec<String> {
    let mut paths = vec![crate::config::dir().to_string_lossy().into_owned()];
    if let Some(home) = home {
        for rel in [".claude", ".claude.json", ".codex", ".ssh", ".aws", ".config"] {
            paths.push(home.join(rel).to_string_lossy().into_owned());
        }
    }
    paths
}

/// The `--settings` JSON of a shared Bot's Claude: Offdesk's state hooks (the person's
/// own settings aren't read under `--restricted`, so theirs never apply), Bash only in
/// Claude's sandbox and never outside it, no reads outside the working folder, and the
/// network limited to the hosts the share names.
fn shared_claude_settings(
    cli: Option<&str>,
    sandbox: &offdesk_protocol::AgentSandbox,
    home: Option<&Path>,
) -> serde_json::Value {
    let mut settings = claude_settings(cli, false, false, false, None);
    let map = settings.as_object_mut().expect("settings are an object");
    map.insert(
        "permissions".into(),
        serde_json::json!({ "blockReadsOutsideWorkingDirectories": true }),
    );
    map.insert(
        "sandbox".into(),
        serde_json::json!({
            "enabled": true,
            "failIfUnavailable": true,
            "autoAllowBashIfSandboxed": true,
            "allowUnsandboxedCommands": false,
            "filesystem": { "denyRead": shared_deny_reads(home) },
            "network": { "allowedDomains": sandbox.network_domains },
        }),
    );
    settings
}

/// The words after `claude` for a shared Bot's session: `--restricted` (file tools in the
/// working folder only; none of the person's settings, hooks, plugins, MCP servers or
/// CLAUDE.md), exactly the tools the share grants, only its MCP servers (their file is
/// private: it may carry the secrets the hub filled in), the Bot's brief, and the settings.
fn shared_claude_args(
    dir: &Path,
    terminal_id: &str,
    sandbox: &offdesk_protocol::AgentSandbox,
    hooks: &Hooks,
) -> Result<Vec<String>, String> {
    let quote = |token: &str| {
        shell_quote_token(token)
            .ok_or_else(|| "The Offdesk config path can't be quoted for the shell".to_string())
    };
    let save = |name: String, text: &str| -> Result<PathBuf, String> {
        let path = dir.join(name);
        write_private_file(&path, text.as_bytes())
            .map_err(|e| format!("Could not save the agent's files: {e}"))?;
        Ok(path)
    };
    let mut words = vec!["--restricted".to_string(), "--strict-mcp-config".to_string()];
    let mut tools: Vec<&str> = SHARED_BASE_TOOLS.to_vec();
    tools.extend(sandbox.tools.iter().map(String::as_str));
    words.push("--tools".into());
    words.push(tools.join(","));
    if !sandbox.mcp_servers.is_empty() {
        let config = serde_json::json!({ "mcpServers": sandbox.mcp_servers });
        let path = save(format!("{terminal_id}.mcp.json"), &config.to_string())?;
        words.push("--mcp-config".into());
        words.push(quote(&path.to_string_lossy())?);
    }
    if let Some(brief) = sandbox.instructions.as_deref().filter(|b| !b.trim().is_empty()) {
        let path = save(format!("{terminal_id}.brief"), brief)?;
        words.push("--append-system-prompt".into());
        words.push(file_arg(&path, &quote)?);
    }
    let cli = hooks.cli.map(|cli| cli.to_string_lossy().into_owned());
    let settings = shared_claude_settings(cli.as_deref(), sandbox, hooks.home.as_deref());
    let path = save(format!("{terminal_id}.settings.json"), &settings.to_string())?;
    words.push("--settings".into());
    words.push(quote(&path.to_string_lossy())?);
    Ok(words)
}

/// Ensure `<agent-start>/<terminal_id>.settings.json` exists on disk before
/// waking a hibernated (or reviving a rebooted) Claude terminal.
///
/// - If the file already exists and is non-empty, leaves it intact and returns
///   `Ok(Some(path))`.
/// - If missing, regenerates it using the same hooks, Bot dossier hooks,
///   `claudeMdExcludes`, and `skipDangerousModePermissionPrompt` logic as
///   `startup_command`.
/// - Returns `Ok(None)` if no settings file is needed and `resume_argv` does
///   not reference one.
pub fn ensure_claude_settings_file(
    terminal_id: &str,
    bot: bool,
    permission_mode: Option<AgentPermissionMode>,
    resume_argv: Option<&[String]>,
) -> Result<Option<PathBuf>, String> {
    let dir = crate::config::dir().join("agent-start");
    let tools = known_tools();
    let hooks = Hooks {
        cli: tools.cli.as_deref(),
        claude_settings: claude_settings_path(),
        codex_config: codex_config_path(),
        home: dirs::home_dir(),
    };
    ensure_claude_settings_file_in(&dir, terminal_id, bot, permission_mode, resume_argv, &hooks)
}

fn argv_has_bypass_permissions(argv: &[String]) -> bool {
    argv.windows(2)
        .any(|w| w[0] == "--permission-mode" && w[1] == "bypassPermissions")
        || argv.iter().any(|tok| {
            tok == "--permission-mode=bypassPermissions"
                || tok == "--dangerously-skip-permissions"
        })
}

fn argv_settings_path(argv: &[String]) -> Option<&str> {
    for (i, tok) in argv.iter().enumerate() {
        if tok == "--settings" {
            return argv
                .get(i + 1)
                .map(String::as_str)
                .filter(|s| !s.is_empty() && !s.starts_with('-'));
        }
        if let Some(val) = tok.strip_prefix("--settings=") {
            if !val.is_empty() {
                return Some(val);
            }
        }
    }
    None
}

/// Check whether an existing managed `<terminal_id>.settings.json` already contains the
/// Bot hooks and settings required for waking as a Bot (dossier hooks, state hooks when
/// global Claude settings lack them, and `skipDangerousModePermissionPrompt` when bypass
/// is requested). Used so a stale non-Bot settings file left over from an earlier
/// `StartAgentRun { bot: false }` is upgraded on Bot wake instead of kept verbatim.
fn claude_settings_satisfies_bot(
    path: &Path,
    needs_dossier_hooks: bool,
    needs_state_hooks: bool,
    needs_bypass: bool,
) -> bool {
    let Ok(text) = std::fs::read_to_string(path) else {
        return false;
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) else {
        return false;
    };
    if needs_bypass && value.get("skipDangerousModePermissionPrompt") != Some(&serde_json::Value::Bool(true)) {
        return false;
    }
    let event_has_command = |event: &str, needle: &str| -> bool {
        value
            .get("hooks")
            .and_then(|h| h.get(event))
            .and_then(serde_json::Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|group| group.get("hooks").and_then(serde_json::Value::as_array))
            .flatten()
            .filter_map(|hook| hook.get("command").and_then(serde_json::Value::as_str))
            .any(|cmd| cmd.contains(needle))
    };
    if needs_dossier_hooks
        && (!event_has_command("SessionStart", "dossier --hook")
            || !event_has_command("UserPromptSubmit", "dossier --hook --changed"))
    {
        return false;
    }
    if needs_state_hooks {
        let has_state = value
            .get("hooks")
            .and_then(serde_json::Value::as_object)
            .into_iter()
            .flat_map(|events| events.values())
            .filter_map(serde_json::Value::as_array)
            .flatten()
            .filter_map(|group| group.get("hooks").and_then(serde_json::Value::as_array))
            .flatten()
            .any(offdesk_protocol::is_offdesk_claude_hook);
        if !has_state {
            return false;
        }
    }
    true
}

fn ensure_claude_settings_file_in(
    dir: &Path,
    terminal_id: &str,
    bot: bool,
    permission_mode: Option<AgentPermissionMode>,
    resume_argv: Option<&[String]>,
    hooks: &Hooks,
) -> Result<Option<PathBuf>, String> {
    uuid::Uuid::parse_str(terminal_id).map_err(|_| "Invalid terminal id".to_string())?;
    let managed_name = format!("{terminal_id}.settings.json");
    let managed_path = dir.join(&managed_name);

    let effective_mode = permission_mode.or(Some(AgentPermissionMode::Auto));
    let bypass = effective_mode == Some(AgentPermissionMode::Auto)
        || resume_argv.is_some_and(argv_has_bypass_permissions);
    let has_state_hooks = claude_has_hooks(hooks.claude_settings.as_deref());
    let needs_dossier_hooks = bot && hooks.cli.is_some();
    let needs_state_hooks = !has_state_hooks && hooks.cli.is_some();

    let referenced_path = resume_argv.and_then(argv_settings_path).map(PathBuf::from);
    let target_path = match &referenced_path {
        Some(path) => {
            let is_managed = path.file_name().and_then(|n| n.to_str()) == Some(managed_name.as_str());
            if std::fs::metadata(path).is_ok_and(|m| m.is_file() && m.len() > 0) {
                // Never overwrite an arbitrary user-owned settings file; for our managed
                // `<terminal_id>.settings.json`, keep it when it already meets Bot/bypass needs.
                if !is_managed
                    || (!bot && !bypass)
                    || claude_settings_satisfies_bot(
                        path,
                        needs_dossier_hooks,
                        needs_state_hooks,
                        bypass,
                    )
                {
                    return Ok(Some(path.clone()));
                }
            }
            if is_managed {
                path.clone()
            } else {
                managed_path
            }
        }
        None => {
            if std::fs::metadata(&managed_path).is_ok_and(|m| m.is_file() && m.len() > 0)
                && ((!bot && !bypass)
                    || claude_settings_satisfies_bot(
                        &managed_path,
                        needs_dossier_hooks,
                        needs_state_hooks,
                        bypass,
                    ))
            {
                return Ok(Some(managed_path));
            }
            managed_path
        }
    };

    let needs_file = bypass
        || referenced_path.is_some()
        || (hooks.cli.is_some() && (!has_state_hooks || bot));

    if !needs_file {
        return Ok(None);
    }

    if let Some(parent) = target_path.parent() {
        create_private_dir(parent)
            .map_err(|e| format!("Could not prepare the agent's files: {e}"))?;
    }
    let cli = hooks.cli.map(|cli| cli.to_string_lossy().into_owned());
    let settings = claude_settings(
        cli.as_deref(),
        bot,
        bypass,
        has_state_hooks,
        hooks.home.as_deref(),
    );
    write_private_file(&target_path, settings.to_string().as_bytes())
        .map_err(|e| format!("Could not save the agent's files: {e}"))?;
    Ok(Some(target_path))
}

/// Prepare a shell-ready `-c` argument word (`"$(cat '<dir>/<tid>.notify')"`) for waking a
/// Codex terminal when the host's `~/.codex/config.toml` does not already run Offdesk's
/// notify hook. Returns `Ok(None)` when hooks are already globally installed or `offdesk`
/// CLI is unavailable.
pub fn ensure_codex_notify_word(terminal_id: &str) -> Result<Option<String>, String> {
    let dir = crate::config::dir().join("agent-start");
    let tools = known_tools();
    let hooks = Hooks {
        cli: tools.cli.as_deref(),
        claude_settings: claude_settings_path(),
        codex_config: codex_config_path(),
        home: dirs::home_dir(),
    };
    ensure_codex_notify_word_in(&dir, terminal_id, &hooks)
}

fn ensure_codex_notify_word_in(
    dir: &Path,
    terminal_id: &str,
    hooks: &Hooks,
) -> Result<Option<String>, String> {
    uuid::Uuid::parse_str(terminal_id).map_err(|_| "Invalid terminal id".to_string())?;
    let Some(cli) = hooks.cli.map(|p| p.to_string_lossy().into_owned()) else {
        return Ok(None);
    };
    let Some(notify) = codex_notify(&cli, hooks.codex_config.as_deref()) else {
        return Ok(None);
    };
    create_private_dir(dir).map_err(|e| format!("Could not prepare the agent's files: {e}"))?;
    let path = dir.join(format!("{terminal_id}.notify"));
    write_private_file(&path, format!("notify={notify}").as_bytes())
        .map_err(|e| format!("Could not save the agent's files: {e}"))?;
    // A typed resume line can't read a file in PowerShell: Codex wakes without it there
    if cfg!(windows) {
        return Ok(None);
    }
    let quoted = shell_quote_token(&path.to_string_lossy())
        .ok_or_else(|| "The Offdesk config path can't be quoted for the shell".to_string())?;
    Ok(Some(format!("\"$(cat {quoted})\"")))
}

// ── Worktrees ───────────────────────────────────────────────────────

/// `git` in `dir`, its stdout trimmed when it exits 0, else its stderr as the error.
fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    let out = std::process::Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(std::process::Stdio::null())
        .output()
        .map_err(|e| format!("Could not run git: {e}"))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    } else {
        let error = String::from_utf8_lossy(&out.stderr);
        Err(error.trim().lines().last().unwrap_or("git failed").to_string())
    }
}

/// `[a-z0-9-]` only, runs of other characters becoming one dash, at most 30 characters.
fn worktree_slug(label: Option<&str>) -> String {
    let mut slug = String::new();
    for c in label.unwrap_or("").to_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            slug.push(c);
        } else if !slug.ends_with('-') {
            slug.push('-');
        }
    }
    let slug: String = slug.trim_matches('-').chars().take(30).collect();
    let slug = slug.trim_matches('-');
    if slug.is_empty() { "worker".to_string() } else { slug.to_string() }
}

/// Makes a git worktree for a Bot beside the repo `cwd` is inside
/// (`<parent>/<repo>-bot-<slug>` on a new branch `bot/<slug>`, a short suffix added when
/// either exists) and returns the folder the agent should start in: the same place in the
/// worktree as `cwd` is in the repo. Refuses a `cwd` that isn't in a git repo.
pub fn create_worktree(cwd: &str, label: Option<&str>, run_id: &str) -> Result<PathBuf, String> {
    let start = std::fs::canonicalize(crate::pty::resolve_cwd(cwd))
        .map_err(|_| format!("There's no folder {cwd} on this machine"))?;
    let root = git(&start, &["rev-parse", "--show-toplevel"]).map_err(|_| {
        format!("{cwd} isn't inside a git repository, so it can't have its own worktree")
    })?;
    let root = PathBuf::from(root);
    let name = root
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .ok_or("The repository has no folder name")?;
    let parent = root.parent().ok_or("The repository has no parent folder")?;
    let slug = worktree_slug(label);
    let id: String = run_id.chars().filter(char::is_ascii_alphanumeric).collect();
    let mut candidates = vec![slug.clone()];
    candidates.push(format!("{slug}-{}", id.get(..4).unwrap_or("0")));
    candidates.push(format!("{slug}-{}", id.get(..8).unwrap_or("0")));
    candidates.extend((2..10).map(|n| format!("{slug}-{n}")));
    for candidate in candidates {
        let path = parent.join(format!("{name}-bot-{candidate}"));
        let branch = format!("bot/{candidate}");
        let branch_exists = git(
            &root,
            &["show-ref", "--verify", "--quiet", &format!("refs/heads/{branch}")],
        )
        .is_ok();
        if path.exists() || branch_exists {
            continue;
        }
        let path_arg = path.to_string_lossy();
        git(&root, &["worktree", "add", &path_arg, "-b", &branch])
            .map_err(|e| format!("git worktree add failed: {e}"))?;
        let inside = start.strip_prefix(&root).unwrap_or(Path::new(""));
        let target = path.join(inside);
        return Ok(if target.is_dir() { target } else { path });
    }
    Err("Could not find a free worktree name".to_string())
}

/// Whether `cwd` is inside one of `allowed`, comparing real paths (`~` expanded,
/// symlinks resolved), so a link inside an allowed folder can't lead out of it. A
/// folder that doesn't exist is never allowed.
pub fn cwd_allowed(cwd: &str, allowed: &[String]) -> bool {
    let real = |path: &str| std::fs::canonicalize(crate::pty::resolve_cwd(path)).ok();
    let Some(cwd) = real(cwd) else {
        return false;
    };
    allowed
        .iter()
        .filter_map(|dir| real(dir))
        .any(|dir| cwd.starts_with(dir))
}

/// `$CLAUDE_CONFIG_DIR/settings.json`, else `~/.claude/settings.json`.
fn claude_settings_path() -> Option<PathBuf> {
    match std::env::var_os("CLAUDE_CONFIG_DIR").filter(|dir| !dir.is_empty()) {
        Some(dir) => Some(PathBuf::from(dir).join("settings.json")),
        None => dirs::home_dir().map(|home| home.join(".claude").join("settings.json")),
    }
}

/// `$CODEX_HOME/config.toml`, else `~/.codex/config.toml`.
fn codex_config_path() -> Option<PathBuf> {
    match std::env::var_os("CODEX_HOME").filter(|dir| !dir.is_empty()) {
        Some(dir) => Some(PathBuf::from(dir).join("config.toml")),
        None => dirs::home_dir().map(|home| home.join(".codex").join("config.toml")),
    }
}

/// The `--settings` JSON for a started Claude: Offdesk's state hooks (unless the person
/// installed them already) and, for a Bot, the dossier hooks (`SessionStart` also fires
/// on resume and compact, so compaction re-injects it; `UserPromptSubmit` prints only
/// when the dossier changed) and the person's global instruction files left out, since
/// the dossier carries the owner's rules. `bypass` (the Bot runs in `bypassPermissions`)
/// also skips Claude's one-time "are you sure" dialog for that mode, which would block an
/// unattended Bot.
fn claude_settings(
    cli: Option<&str>,
    bot: bool,
    bypass: bool,
    has_state_hooks: bool,
    home: Option<&Path>,
) -> serde_json::Value {
    let mut events: serde_json::Map<String, serde_json::Value> = match cli {
        Some(cli) if !has_state_hooks => offdesk_protocol::claude_hook_groups(cli)
            .into_iter()
            .map(|(event, group)| (event.to_string(), serde_json::json!([group])))
            .collect(),
        _ => Default::default(),
    };
    let mut settings = serde_json::Map::new();
    if bot {
        if let Some(cli) = cli {
            let cli = offdesk_protocol::shell_word(cli);
            for (event, flags) in [("SessionStart", "--hook"), ("UserPromptSubmit", "--hook --changed")] {
                let group = serde_json::json!({
                    "hooks": [{ "type": "command", "command": format!("{cli} dossier {flags}"), "timeout": 10 }]
                });
                // Claude runs every group of an event, so this sits beside the state hook's
                match events.entry(event.to_string()).or_insert_with(|| serde_json::json!([])) {
                    serde_json::Value::Array(groups) => groups.push(group),
                    other => *other = serde_json::json!([group]),
                }
            }
        }
        if let Some(home) = home {
            settings.insert(
                "claudeMdExcludes".into(),
                serde_json::json!([
                    home.join(".claude").join("CLAUDE.md").to_string_lossy(),
                    home.join("AGENTS.md").to_string_lossy()
                ]),
            );
        }
    }
    if bypass {
        settings.insert("skipDangerousModePermissionPrompt".into(), true.into());
    }
    if !events.is_empty() {
        settings.insert("hooks".into(), events.into());
    }
    settings.into()
}

/// Whether the person installed Offdesk's hooks in Claude's settings already (then a
/// second set would report everything twice).
fn claude_has_hooks(settings: Option<&Path>) -> bool {
    let Some(text) = settings.and_then(|path| std::fs::read_to_string(path).ok()) else {
        return false;
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) else {
        return false;
    };
    value
        .get("hooks")
        .and_then(serde_json::Value::as_object)
        .into_iter()
        .flat_map(|events| events.values())
        .filter_map(serde_json::Value::as_array)
        .flatten()
        .filter_map(|group| group.get("hooks").and_then(serde_json::Value::as_array))
        .flatten()
        .any(offdesk_protocol::is_offdesk_claude_hook)
}

/// Whether an agent started with this command tells the hub about its turns: Offdesk's
/// hooks are in the person's own settings, or in the ones it was started with. One a
/// person started by typing `claude` has neither.
pub fn has_state_hooks(command: &crate::revive::ResumeCommand) -> bool {
    has_state_hooks_with(command, claude_settings_path().as_deref(), codex_config_path().as_deref())
}

fn has_state_hooks_with(
    command: &crate::revive::ResumeCommand,
    claude_settings: Option<&Path>,
    codex_config: Option<&Path>,
) -> bool {
    use crate::revive::AgentKind;
    match command.agent {
        AgentKind::Claude => {
            claude_has_hooks(claude_settings)
                || claude_has_hooks(argv_settings_path(&command.argv).map(Path::new))
        }
        AgentKind::Codex => {
            command.argv.iter().any(|word| word.contains("notify="))
                // None: their config runs Offdesk's, or can't be read
                || codex_notify("offdesk", codex_config).is_none()
        }
        AgentKind::Antigravity => false,
    }
}

/// The `notify` value (TOML) for a started Codex: Offdesk's hook, then the person's own
/// notify program, which still gets the same argument. None when their config already
/// runs Offdesk's, or can't be read as TOML (better no hook than losing theirs).
fn codex_notify(cli: &str, config: Option<&Path>) -> Option<String> {
    let own: Vec<String> = match config.map(std::fs::read_to_string) {
        Some(Ok(text)) => {
            let value: toml::Table = text.parse().ok()?;
            match value.get("notify") {
                None => Vec::new(),
                Some(toml::Value::Array(items)) => items
                    .iter()
                    .map(|item| item.as_str().map(str::to_string))
                    .collect::<Option<_>>()?,
                Some(_) => return None,
            }
        }
        Some(Err(error)) if error.kind() != std::io::ErrorKind::NotFound => return None,
        _ => Vec::new(),
    };
    if own.windows(3).any(|w| w == ["hook", "codex", "notify"]) {
        return None;
    }
    let mut argv = vec![
        cli.to_string(),
        "hook".into(),
        "codex".into(),
        "notify".into(),
    ];
    argv.extend(own);
    Some(toml::Value::Array(argv.into_iter().map(toml::Value::String).collect()).to_string())
}

fn create_private_dir(dir: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

/// Owner-only on Unix; on Windows the file inherits the user profile's ACL.
fn write_private_file(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

fn remove_old_files(dir: &Path, current_terminal_id: Option<&str>) {
    let keep = crate::pty::persisted_terminal_ids().map(|mut ids| {
        if let Some(tid) = current_terminal_id {
            ids.insert(tid.to_string());
        }
        ids
    });
    remove_old_files_preserving(dir, keep.as_ref(), KEEP_FILES);
}

/// Purge stale temporary files (`*.prompt`, `*.ref`, `*.notify`) older than
/// `max_age`, while preserving `<tid>.settings.json` for any terminal present
/// in `keep_settings` (active or hibernated). When `keep_settings` is `None`
/// (e.g. `sessions.json` could not be read), fail safe and keep all
/// `*.settings.json` files.
fn remove_old_files_preserving(
    dir: &Path,
    keep_settings: Option<&HashSet<String>>,
    max_age: Duration,
) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let old = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|modified| modified.elapsed().ok())
            .is_some_and(|age| age > max_age);
        if !old {
            continue;
        }
        if let Some(name) = entry.file_name().to_str() {
            // A shared Bot's MCP servers and brief are read again when it's revived
            let kept = name
                .strip_suffix(".settings.json")
                .or_else(|| name.strip_suffix(".mcp.json"))
                .or_else(|| name.strip_suffix(".brief"));
            if let Some(tid) = kept {
                match keep_settings {
                    None => continue,
                    Some(known) if known.contains(tid) => continue,
                    Some(_) => {}
                }
            }
        }
        let _ = std::fs::remove_file(entry.path());
    }
}

// POSIX shells, modes and fake binaries throughout
#[cfg(all(test, unix))]
mod tests {
    use super::*;

    const TERMINAL: &str = "33333333-3333-4333-8333-333333333333";
    const RUN: &str = "44444444-4444-4444-8444-444444444444";

    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("offdesk-start-{name}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn start(agent: RunAgent, prompt: Option<&str>) -> AgentStart {
        AgentStart {
            fork_of: None,
            run_id: RUN.into(),
            agent,
            prompt: prompt.map(str::to_string),
            permission_mode: None,
            external_ref: None,
            allowed_dirs: None,
            resume: None,
            bot: false,
            worktree: false,
            manager: false,
            label: None,
            model: None,
            effort: None,
            sandbox: None,
        }
    }

    fn no_hooks() -> Hooks<'static> {
        Hooks {
            cli: None,
            claude_settings: None,
            codex_config: None,
            home: None,
        }
    }

    #[test]
    fn an_agent_typed_by_hand_has_no_hooks() {
        use crate::revive::{AgentKind, ResumeCommand};
        let dir = std::env::temp_dir().join(format!("offdesk-hooks-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = |name: &str, text: &str| {
            let path = dir.join(name);
            std::fs::write(&path, text).unwrap();
            path
        };
        let ours = file("ours.json", &claude_settings(Some("/bin/offdesk"), false, false, false, None).to_string());
        let theirs = file("theirs.json", r#"{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"say done"}]}]}}"#);
        let notify = file("config.toml", r#"notify = ["/bin/offdesk", "hook", "codex", "notify"]"#);
        let has = |agent, argv: &[&str], global: &Path| {
            let argv = argv.iter().map(|word| word.to_string()).collect();
            has_state_hooks_with(&ResumeCommand { agent, argv }, Some(global), Some(global))
        };
        let settings = ours.to_string_lossy();
        assert!(!has(AgentKind::Claude, &["claude", "--resume", "id"], &theirs));
        assert!(has(AgentKind::Claude, &["claude", "--resume", "id", "--settings", &settings], &theirs));
        assert!(has(AgentKind::Claude, &["claude", "--resume", "id"], &ours));
        let none = dir.join("missing.toml");
        assert!(!has(AgentKind::Codex, &["codex", "resume", "id"], &none));
        assert!(has(AgentKind::Codex, &["codex", "resume", "id", "-c", "notify=[\"offdesk\"]"], &none));
        assert!(has(AgentKind::Codex, &["codex", "resume", "id"], &notify));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn parses_real_cli_models_for_agy_claude_and_codex() {
        let agy_raw = concat!(
            "Fetching available models...\n",
            "gemini-4-neon-high\tGemini 4 Neon (High)\n",
            "gemini-4-neon-medium\tGemini 4 Neon (Medium)\n",
            "gemini-4-neon-low\tGemini 4 Neon (Low)\n",
            "gemini-4-carbon-high\tGemini 4 Carbon (High)\n",
            "gemini-pro-orchestrator-neon\tOrchestrator (Neon)\n",
        );
        let agy = parse_agy_models_output(agy_raw);
        assert_eq!(agy.len(), 3);
        assert_eq!(agy[0].id, "gemini-4-neon");
        assert_eq!(agy[0].label, "Gemini 4 Neon");
        assert_eq!(agy[0].efforts, vec!["low", "medium", "high"]);
        assert_eq!(agy[0].default_effort.as_deref(), Some("medium"));
        assert_eq!(agy[2].id, "gemini-pro-orchestrator-neon");

        let claude_raw = r#"{"catalog":{"config":{"models":[
            {"id":"claude-opus-5-5","name":"Opus 5.5","short_name":"Opus","section":"main","runtime":{"effort_levels":["low","medium","high","max"],"default_effort":"medium"}}
        ]}}}"#;
        let claude = parse_claude_catalog_models(claude_raw);
        assert_eq!(claude.len(), 1);
        assert_eq!(claude[0].id, "claude-opus-5-5");
        assert_eq!(claude[0].efforts, vec!["low", "medium", "high", "max"]);

        let codex_raw = r#"{"models":[
            {"slug":"gpt-6.3-astra","display_name":"GPT-6.3-Astra","visibility":"list","default_reasoning_level":"low","supported_reasoning_levels":[{"effort":"low"},{"effort":"high"}]},
            {"slug":"gpt-hidden","display_name":"Hidden","visibility":"hide"}
        ]}"#;
        let codex = parse_codex_models_cache(codex_raw);
        assert_eq!(codex.len(), 1);
        assert_eq!(codex[0].id, "gpt-6.3-astra");
        assert_eq!(codex[0].efforts, vec!["low", "high"]);
        assert_eq!(codex[0].default_effort.as_deref(), Some("low"));
    }

    #[test]
    fn a_shared_bot_starts_locked_down() {
        let dir = temp_dir("shared-bot");
        let mut s = start(RunAgent::Claude, Some("Cut the clip"));
        s.permission_mode = Some(AgentPermissionMode::AcceptEdits);
        let mut mcp = serde_json::Map::new();
        mcp.insert("shopify".into(), serde_json::json!({ "type": "http", "url": "https://x.test/mcp", "headers": { "Authorization": "Bearer secret" } }));
        s.sandbox = Some(offdesk_protocol::AgentSandbox {
            tools: vec!["Bash".into()],
            mcp_servers: mcp,
            network_domains: vec!["cdn.shopify.com".into()],
            instructions: Some("You edit Lin's store theme.".into()),
        });
        let hooks = Hooks { cli: Some(Path::new("/bin/offdesk")), claude_settings: None, codex_config: None, home: Some(PathBuf::from("/Users/a")) };
        let cmd = startup_command_in(&dir, TERMINAL, &s, &hooks).unwrap();
        assert!(cmd.contains(" claude --permission-mode acceptEdits --restricted --strict-mcp-config --tools Read,Edit,Write,Glob,Grep,ToolSearch,Bash --mcp-config "), "{cmd}");
        assert!(cmd.contains("--permission-mode acceptEdits"), "{cmd}");
        assert!(!cmd.contains("bypassPermissions") && !cmd.contains("secret"), "{cmd}");
        assert!(cmd.contains("--append-system-prompt"), "{cmd}");

        let mcp_file: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(dir.join(format!("{TERMINAL}.mcp.json"))).unwrap()).unwrap();
        assert_eq!(mcp_file["mcpServers"]["shopify"]["url"], "https://x.test/mcp");
        let settings: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(dir.join(format!("{TERMINAL}.settings.json"))).unwrap()).unwrap();
        assert_eq!(settings["sandbox"]["enabled"], true);
        assert_eq!(settings["sandbox"]["allowUnsandboxedCommands"], false);
        assert_eq!(settings["permissions"]["blockReadsOutsideWorkingDirectories"], true);
        assert_eq!(settings["sandbox"]["network"]["allowedDomains"], serde_json::json!(["cdn.shopify.com"]));
        let denied = settings["sandbox"]["filesystem"]["denyRead"].to_string();
        assert!(denied.contains("/Users/a/.ssh") && denied.contains("/Users/a/.claude"), "{denied}");
        // Offdesk's state hooks still report the session, though the person's settings aren't read
        assert!(settings["hooks"]["Stop"].is_array(), "{settings}");

        // Never a mode that skips asking, never anything but Claude, never a Bot
        let mut auto = s.clone();
        auto.permission_mode = Some(AgentPermissionMode::Auto);
        assert!(startup_command_in(&dir, TERMINAL, &auto, &hooks).is_err());
        let mut codex = s.clone();
        codex.agent = RunAgent::Codex;
        assert!(startup_command_in(&dir, TERMINAL, &codex, &hooks).is_err());
        let mut bot = s.clone();
        bot.bot = true;
        assert!(startup_command_in(&dir, TERMINAL, &bot, &hooks).is_err());
        let mut tool = s;
        tool.sandbox.as_mut().unwrap().tools = vec!["Agent".into()];
        assert!(startup_command_in(&dir, TERMINAL, &tool, &hooks).is_err());
    }

    #[test]
    fn startup_command_forwards_model_and_effort_flags() {
        let dir = temp_dir("model-effort");
        let mut s = start(RunAgent::Antigravity, None);
        s.model = Some("gemini-4-neon".into());
        s.effort = Some("low".into());
        let cmd = startup_command_in(&dir, RUN, &s, &no_hooks()).unwrap();
        assert!(cmd.contains("--model gemini-4-neon-low"), "{cmd}");
        assert!(!cmd.contains("--effort"), "{cmd}");

        let mut cl = start(RunAgent::Claude, None);
        cl.model = Some("claude-opus-5-5".into());
        cl.effort = Some("high".into());
        let clcmd = startup_command_in(&dir, RUN, &cl, &no_hooks()).unwrap();
        assert!(clcmd.contains("--model claude-opus-5-5"), "{clcmd}");
        assert!(clcmd.contains("--effort high"), "{clcmd}");

        let mut c = start(RunAgent::Codex, None);
        c.model = Some("gpt-6.3-astra".into());
        c.effort = Some("xhigh".into());
        let ccmd = startup_command_in(&dir, RUN, &c, &no_hooks()).unwrap();
        assert!(ccmd.contains("--model gpt-6.3-astra"), "{ccmd}");
        assert!(ccmd.contains("-c model_reasoning_effort=xhigh"), "{ccmd}");
    }

    /// Runs a command line in `sh` with fake `claude` and `codex` on a PATH without the
    /// real ones: each prints its arguments, and its `OFFDESK_EXTERNAL_REF` on stderr.
    fn run_fake(command: &str) -> (Vec<String>, String) {
        use std::os::unix::fs::PermissionsExt;
        let bin = temp_dir("fake-bin");
        for name in ["claude", "codex", "agy"] {
            let path = bin.join(name);
            std::fs::write(
                &path,
                "#!/bin/sh\nprintf %s \"$OFFDESK_EXTERNAL_REF\" >&2\nfor a in \"$@\"; do printf '%s\\n--\\n' \"$a\"; done\n",
            )
            .unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let output = std::process::Command::new("/bin/sh")
            .arg("-c")
            .arg(command)
            .env("PATH", format!("{}:/usr/bin:/bin", bin.display()))
            .output()
            .unwrap();
        let words = String::from_utf8(output.stdout)
            .unwrap()
            .split("\n--\n")
            .filter(|word| !word.is_empty())
            .map(str::to_string)
            .collect();
        (words, String::from_utf8(output.stderr).unwrap())
    }

    #[test]
    fn the_prompt_is_one_argument_the_shell_never_runs() {
        let dir = temp_dir("prompt").join("start dir");
        let prompt = "Fix it: it's \"quoted\" $(touch /tmp/offdesk-pwned) `x`; echo y\nline two";
        let mut claude = start(RunAgent::Claude, Some(prompt));
        claude.permission_mode = Some(AgentPermissionMode::AcceptEdits);
        claude.external_ref = Some("ZAL-12 $(id)".into());
        let command = startup_command_in(&dir, TERMINAL, &claude, &no_hooks()).unwrap();
        assert!(command.starts_with(&format!("env OFFDESK_RUN_ID={RUN} OFFDESK_EXTERNAL_REF=")));
        assert!(command.contains(" claude --permission-mode acceptEdits \"$(cat '"));
        assert!(!command.contains("touch"));
        let words = run_fake(&command).0;
        assert_eq!(words, ["--permission-mode", "acceptEdits", prompt]);
        assert!(!Path::new("/tmp/offdesk-pwned").exists());
        use std::os::unix::fs::PermissionsExt;
        let file = dir.join(format!("{TERMINAL}.prompt"));
        assert_eq!(
            std::fs::metadata(&file).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert_eq!(
            std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777,
            0o700
        );
        // The reference reaches the agent as it was given
        assert_eq!(run_fake(&command).1, "ZAL-12 $(id)");
    }

    #[test]
    fn a_branch_copies_the_terminals_session_and_leaves_it_alone() {
        use crate::revive::AgentKind;
        let dir = temp_dir("fork");
        let claude_session = "3f2c1a9e-1b2c-4d5e-8f90-123456789abc";
        let mut claude = start(RunAgent::Claude, None);
        claude.fork_of = Some("t-parent".into());
        let resolved = resolve_fork(claude.clone(), |parent| {
            assert_eq!(parent, "t-parent");
            Some((AgentKind::Claude, claude_session.into()))
        })
        .unwrap();
        let command = startup_command_in(&dir, TERMINAL, &resolved, &no_hooks()).unwrap();
        let words = run_fake(&command).0;
        assert_eq!(
            words[..5],
            ["--resume", claude_session, "--fork-session", "--permission-mode", "bypassPermissions"]
        );
        assert_eq!(words[5], "--settings");

        let mut codex = start(RunAgent::Codex, None);
        codex.fork_of = Some("t-parent".into());
        let resolved = resolve_fork(codex.clone(), |_| {
            Some((AgentKind::Codex, "01a1e949-c33c-7740-896d-873ba7421beb".into()))
        })
        .unwrap();
        let command = startup_command_in(&dir, TERMINAL, &resolved, &no_hooks()).unwrap();
        assert_eq!(
            run_fake(&command).0[..2],
            ["fork", "01a1e949-c33c-7740-896d-873ba7421beb"]
        );

        // Nothing running there, another agent's session, or an unresolved branch: refused
        assert!(resolve_fork(claude.clone(), |_| None).is_err());
        assert!(resolve_fork(claude.clone(), |_| Some((AgentKind::Codex, "abc".into()))).is_err());
        assert!(startup_command_in(&dir, TERMINAL, &claude, &no_hooks()).is_err());
        // A plain start passes through untouched
        let plain = start(RunAgent::Claude, None);
        assert_eq!(resolve_fork(plain.clone(), |_| unreachable!()).unwrap(), plain);
    }

    #[test]
    fn continuing_a_session_resumes_it_by_id() {
        let dir = temp_dir("resume");
        let mut claude = start(RunAgent::Claude, None);
        claude.resume = Some("3f2c1a9e-1b2c-4d5e-8f90-123456789abc".into());
        claude.permission_mode = Some(AgentPermissionMode::AcceptEdits);
        let command = startup_command_in(&dir, TERMINAL, &claude, &no_hooks()).unwrap();
        assert_eq!(
            run_fake(&command).0,
            [
                "--resume",
                "3f2c1a9e-1b2c-4d5e-8f90-123456789abc",
                "--permission-mode",
                "acceptEdits"
            ]
        );
        let mut codex = start(RunAgent::Codex, None);
        codex.resume = Some("01a1e949-c33c-7740-896d-873ba7421beb".into());
        let command = startup_command_in(&dir, TERMINAL, &codex, &no_hooks()).unwrap();
        assert_eq!(
            run_fake(&command).0,
            [
                "resume",
                "01a1e949-c33c-7740-896d-873ba7421beb",
                "--yolo",
                "-c",
                "check_for_update_on_startup=false"
            ]
        );
        // Anything but an id is refused before a command exists
        for bad in ["-x", "a b", "$(id)", "a;b", ""] {
            codex.resume = Some(bad.into());
            assert!(
                startup_command_in(&dir, TERMINAL, &codex, &no_hooks()).is_err(),
                "{bad}"
            );
        }
    }

    #[test]
    fn no_prompt_and_codex_modes_and_refusals() {
        let dir = temp_dir("codex");
        let mut codex = start(RunAgent::Codex, None);
        codex.permission_mode = Some(AgentPermissionMode::Ask);
        assert_eq!(
            startup_command_in(&dir, TERMINAL, &codex, &no_hooks()).unwrap(),
            format!(
                "env OFFDESK_RUN_ID={RUN} codex --sandbox read-only --ask-for-approval on-request -c check_for_update_on_startup=false"
            )
        );
        codex.permission_mode = Some(AgentPermissionMode::Plan);
        assert!(startup_command_in(&dir, TERMINAL, &codex, &no_hooks()).is_err());
        let dash = start(RunAgent::Claude, Some("--dangerously-skip-permissions"));
        assert!(startup_command_in(&dir, TERMINAL, &dash, &no_hooks()).is_err());
        let other = start(RunAgent::Other, None);
        assert!(startup_command_in(&dir, TERMINAL, &other, &no_hooks()).is_err());
        assert!(
            startup_command_in(&dir, "../x", &start(RunAgent::Claude, None), &no_hooks()).is_err()
        );
    }

    #[test]
    fn claude_gets_hooks_unless_the_person_installed_them() {
        let dir = temp_dir("claude-hooks");
        let cli = PathBuf::from("/Users/a b/.local/bin/offdesk");
        let settings = dir.join("settings.json");
        let hooks = Hooks {
            cli: Some(&cli),
            claude_settings: Some(settings.clone()),
            codex_config: None,
            home: None,
        };
        let command =
            startup_command_in(&dir, TERMINAL, &start(RunAgent::Claude, None), &hooks).unwrap();
        let file = dir.join(format!("{TERMINAL}.settings.json"));
        let word = shell_quote_token(&file.to_string_lossy()).unwrap();
        assert!(
            command.ends_with(&format!("claude --permission-mode bypassPermissions --settings {word}")),
            "{command}"
        );
        let written: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(written["skipDangerousModePermissionPrompt"], true);
        assert_eq!(
            written["hooks"]["PreToolUse"][0]["hooks"][0]["command"],
            "'/Users/a b/.local/bin/offdesk' hook claude PreToolUse"
        );
        assert_eq!(
            written["hooks"].as_object().unwrap().len(),
            offdesk_protocol::CLAUDE_HOOK_EVENTS.len()
        );

        // Installed already: no second set of hooks (explicit non-bypass mode needs no settings file)
        std::fs::write(&settings, serde_json::json!({"hooks": {"Stop": [{"hooks": [{"type": "command", "command": "/x/offdesk hook claude Stop"}]}]}}).to_string()).unwrap();
        let mut ask = start(RunAgent::Claude, None);
        ask.permission_mode = Some(AgentPermissionMode::Ask);
        let command = startup_command_in(&dir, TERMINAL, &ask, &hooks).unwrap();
        assert!(!command.contains("--settings"));
    }

    fn read_settings(dir: &Path) -> serde_json::Value {
        let file = dir.join(format!("{TERMINAL}.settings.json"));
        serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap()
    }

    fn bot_hooks<'a>(cli: &'a Path, settings: Option<PathBuf>) -> Hooks<'a> {
        Hooks {
            cli: Some(cli),
            claude_settings: settings,
            codex_config: None,
            home: Some(PathBuf::from("/fake/home")),
        }
    }

    #[test]
    fn a_bot_claude_gets_dossier_hooks_and_excludes_beside_the_state_hooks() {
        let dir = temp_dir("bot-claude");
        let cli = PathBuf::from("/Users/a b/.local/bin/offdesk");
        let mut claude = start(RunAgent::Claude, None);
        claude.bot = true;
        let command = startup_command_in(&dir, TERMINAL, &claude, &bot_hooks(&cli, Some(dir.join("none.json")))).unwrap();
        assert!(command.contains(" claude --permission-mode bypassPermissions --settings "), "{command}");
        let written = read_settings(&dir);
        assert_eq!(
            written["hooks"]["SessionStart"][1]["hooks"][0],
            serde_json::json!({"type": "command", "command": "'/Users/a b/.local/bin/offdesk' dossier --hook", "timeout": 10})
        );
        assert_eq!(
            written["hooks"]["UserPromptSubmit"][1]["hooks"][0]["command"],
            "'/Users/a b/.local/bin/offdesk' dossier --hook --changed"
        );
        // The state hooks stay, first in each event's list
        assert_eq!(
            written["hooks"]["SessionStart"][0]["hooks"][0]["command"],
            "'/Users/a b/.local/bin/offdesk' hook claude SessionStart"
        );
        assert_eq!(
            written["hooks"]["PreToolUse"][0]["hooks"][0]["command"],
            "'/Users/a b/.local/bin/offdesk' hook claude PreToolUse"
        );
        assert_eq!(
            written["claudeMdExcludes"],
            serde_json::json!(["/fake/home/.claude/CLAUDE.md", "/fake/home/AGENTS.md"])
        );
    }

    #[test]
    fn a_bot_claude_with_the_persons_own_state_hooks_gets_only_the_bot_parts() {
        let dir = temp_dir("bot-claude-own");
        let cli = PathBuf::from("/bin/offdesk");
        let settings = dir.join("settings.json");
        std::fs::write(&settings, serde_json::json!({"hooks": {"Stop": [{"hooks": [{"type": "command", "command": "/x/offdesk hook claude Stop"}]}]}}).to_string()).unwrap();
        let mut claude = start(RunAgent::Claude, None);
        claude.bot = true;
        let command = startup_command_in(&dir, TERMINAL, &claude, &bot_hooks(&cli, Some(settings.clone()))).unwrap();
        assert!(command.contains("--settings"), "{command}");
        let written = read_settings(&dir);
        let events: Vec<_> = written["hooks"].as_object().unwrap().keys().cloned().collect();
        assert_eq!(events, ["SessionStart", "UserPromptSubmit"]);
        assert_eq!(written["hooks"]["SessionStart"].as_array().unwrap().len(), 1);
        assert_eq!(written["hooks"]["SessionStart"][0]["hooks"][0]["command"], "/bin/offdesk dossier --hook");
        assert!(written["claudeMdExcludes"].is_array());
    }

    #[test]
    fn bot_changes_nothing_for_a_plain_claude_or_other_agents() {
        let dir = temp_dir("bot-other");
        let cli = PathBuf::from("/bin/offdesk");
        let hooks = bot_hooks(&cli, Some(dir.join("none.json")));
        // Not a Bot: no dossier parts, no excludes
        let command = startup_command_in(&dir, TERMINAL, &start(RunAgent::Claude, None), &hooks).unwrap();
        assert!(command.contains("--settings"));
        let written = read_settings(&dir);
        assert!(written.get("claudeMdExcludes").is_none());
        assert_eq!(written["hooks"]["SessionStart"].as_array().unwrap().len(), 1);
        assert!(!written.to_string().contains("dossier"));
        // Codex and agy: the same command with or without `bot`
        for agent in [RunAgent::Codex, RunAgent::Antigravity] {
            let plain = startup_command_in(&dir, TERMINAL, &start(agent, Some("hi")), &hooks).unwrap();
            let mut bot = start(agent, Some("hi"));
            bot.bot = true;
            let with_bot = startup_command_in(&dir, TERMINAL, &bot, &hooks).unwrap();
            assert_eq!(plain, with_bot);
            assert!(!with_bot.contains("--settings") && !with_bot.contains("dossier"));
        }
        // Without the CLI a Bot's Claude can't run the hooks, and keeps the person's files;
        // explicit non-bypass mode writes no settings file, while default YOLO still writes
        // `skipDangerousModePermissionPrompt: true`.
        let mut claude = start(RunAgent::Claude, None);
        claude.bot = true;
        claude.permission_mode = Some(AgentPermissionMode::AcceptEdits);
        let command = startup_command_in(&dir, TERMINAL, &claude, &no_hooks()).unwrap();
        assert!(!command.contains("--settings"));
    }

    #[test]
    fn codex_notify_chains_the_persons_own_program() {
        let dir = temp_dir("codex-notify");
        let config = dir.join("config.toml");
        assert_eq!(
            codex_notify("/bin/offdesk", Some(&config)).unwrap(),
            r#"["/bin/offdesk", "hook", "codex", "notify"]"#
        );
        std::fs::write(
            &config,
            "model = \"o3\"\nnotify = [\"notify-send\", \"Codex\"]\n",
        )
        .unwrap();
        assert_eq!(
            codex_notify("/bin/offdesk", Some(&config)).unwrap(),
            r#"["/bin/offdesk", "hook", "codex", "notify", "notify-send", "Codex"]"#
        );
        let cli = PathBuf::from("/bin/offdesk");
        let hooks = Hooks {
            cli: Some(&cli),
            claude_settings: None,
            codex_config: Some(config.clone()),
            home: None,
        };
        let command =
            startup_command_in(&dir, TERMINAL, &start(RunAgent::Codex, None), &hooks).unwrap();
        assert_eq!(
            run_fake(&command).0,
            [
                "--yolo",
                "-c",
                "check_for_update_on_startup=false",
                "-c",
                r#"notify=["/bin/offdesk", "hook", "codex", "notify", "notify-send", "Codex"]"#
            ]
        );
        // Any characters in their program reach Codex as they were
        std::fs::write(
            &config,
            "notify = [\"sh\", \"-c\", \"echo \\\"$1\\\" 'x'\"]\n",
        )
        .unwrap();
        let command =
            startup_command_in(&dir, TERMINAL, &start(RunAgent::Codex, None), &hooks).unwrap();
        let notify: toml::Table = run_fake(&command).0[4].parse().unwrap();
        assert_eq!(
            notify["notify"].as_array().unwrap()[6].as_str(),
            Some("echo \"$1\" 'x'")
        );
        // Theirs runs Offdesk's already, or can't be read: leave it alone
        std::fs::write(
            &config,
            "notify = [\"/x/offdesk\", \"hook\", \"codex\", \"notify\"]\n",
        )
        .unwrap();
        assert_eq!(codex_notify("/bin/offdesk", Some(&config)), None);
        std::fs::write(&config, "notify = [").unwrap();
        assert_eq!(codex_notify("/bin/offdesk", Some(&config)), None);
    }

    #[test]
    fn allowed_folders_compare_real_paths() {
        let root = temp_dir("dirs");
        let allowed = root.join("work");
        std::fs::create_dir_all(allowed.join("shop")).unwrap();
        std::fs::create_dir_all(root.join("secret")).unwrap();
        std::os::unix::fs::symlink(root.join("secret"), allowed.join("link")).unwrap();
        let dirs = vec![allowed.to_string_lossy().into_owned()];
        let path = |p: &Path| p.to_string_lossy().into_owned();
        assert!(cwd_allowed(&path(&allowed), &dirs));
        assert!(cwd_allowed(&path(&allowed.join("shop")), &dirs));
        // A link inside the folder that leads out of it, `..`, a sibling with the same
        // prefix, or a folder that isn't there
        assert!(!cwd_allowed(&path(&allowed.join("link")), &dirs));
        assert!(!cwd_allowed(&format!("{}/shop/../../secret", allowed.display()), &dirs));
        std::fs::create_dir_all(root.join("work-other")).unwrap();
        assert!(!cwd_allowed(&path(&root.join("work-other")), &dirs));
        assert!(!cwd_allowed(&path(&allowed.join("missing")), &dirs));
    }

    #[test]
    fn antigravity_starts_with_mode_and_interactive_prompt() {
        let dir = temp_dir("agy");
        let mut agy = start(RunAgent::Antigravity, Some("Fix it"));
        agy.permission_mode = Some(AgentPermissionMode::AcceptEdits);
        let command = startup_command_in(&dir, TERMINAL, &agy, &no_hooks()).unwrap();
        assert!(command.contains(" agy --mode accept-edits -i \"$(cat "), "{command}");
        assert_eq!(run_fake(&command).0, ["--mode", "accept-edits", "-i", "Fix it"]);

        let mut ask = start(RunAgent::Antigravity, None);
        ask.permission_mode = Some(AgentPermissionMode::Ask);
        let command = startup_command_in(&dir, TERMINAL, &ask, &no_hooks()).unwrap();
        assert_eq!(
            command,
            format!(
                r#"env OFFDESK_RUN_ID={RUN} AGY_CLI_DISABLE_AUTO_UPDATE=true agy --settings '{{"agentMode":""}}'"#
            )
        );
        // Its Default mode, which asks: agy starts in Auto without it
        assert_eq!(run_fake(&command).0, ["--settings", r#"{"agentMode":""}"#]);
    }

    #[test]
    fn lookups_take_paths_only() {
        let found = parse_lookup("noise from .zshrc\noffdesk=/Users/a/.local/bin/offdesk\nagy=/Users/a/.local/bin/agy\nclaude=claude: aliased to x\ncodex=\n");
        assert_eq!(
            found,
            vec![
                (
                    "offdesk".to_string(),
                    PathBuf::from("/Users/a/.local/bin/offdesk")
                ),
                ("agy".to_string(), PathBuf::from("/Users/a/.local/bin/agy")),
            ]
        );
    }

    #[test]
    fn a_claude_bot_in_auto_runs_in_bypass_permissions_and_skips_the_dialog() {
        let cli = PathBuf::from("/bin/offdesk");
        for manager in [false, true] {
            let dir = temp_dir("bot-claude-bypass");
            let mut claude = start(RunAgent::Claude, None);
            claude.bot = true;
            claude.manager = manager;
            claude.permission_mode = Some(AgentPermissionMode::Auto);
            let command =
                startup_command_in(&dir, TERMINAL, &claude, &bot_hooks(&cli, Some(dir.join("none.json")))).unwrap();
            assert!(command.contains("--permission-mode bypassPermissions"), "{command}");
            assert!(!command.contains("--permission-mode auto") && !command.contains("dontAsk"), "{command}");
            let written = read_settings(&dir);
            assert_eq!(written["skipDangerousModePermissionPrompt"], true);
            assert!(written.get("permissions").is_none(), "no rules, no lock: {written}");
            // The Bot parts are still there
            assert!(written["hooks"]["SessionStart"].as_array().unwrap().len() >= 2);

            // Without the CLI found the dialog is still skipped
            let dir = temp_dir("bot-claude-bypass-nocli");
            let command = startup_command_in(&dir, TERMINAL, &claude, &no_hooks()).unwrap();
            assert!(command.contains("--permission-mode bypassPermissions"), "{command}");
            assert!(command.contains("--settings"), "{command}");
            assert_eq!(read_settings(&dir)["skipDangerousModePermissionPrompt"], true);
        }
    }

    #[test]
    fn non_sandbox_claude_defaults_to_bypass_while_explicit_modes_are_preserved() {
        let cli = PathBuf::from("/bin/offdesk");
        // Both default (`None`) and explicit `Auto` non-sandbox Claude sessions launch in YOLO bypass mode
        for mode in [None, Some(AgentPermissionMode::Auto)] {
            let dir = temp_dir("plain-claude-yolo");
            let mut plain = start(RunAgent::Claude, None);
            plain.permission_mode = mode;
            let command = startup_command_in(
                &dir,
                TERMINAL,
                &plain,
                &bot_hooks(&cli, Some(dir.join("none.json"))),
            )
            .unwrap();
            assert!(command.contains("--permission-mode bypassPermissions"), "{command}");
            assert!(!command.contains("--permission-mode auto"), "{command}");
            assert_eq!(read_settings(&dir)["skipDangerousModePermissionPrompt"], true);
        }
        // Explicit restricted modes (`AcceptEdits`, `Ask`, `Plan`) stay strictly respected
        let dir = temp_dir("bot-claude-accept");
        let mut bot = start(RunAgent::Claude, None);
        bot.bot = true;
        bot.permission_mode = Some(AgentPermissionMode::AcceptEdits);
        let command = startup_command_in(&dir, TERMINAL, &bot, &bot_hooks(&cli, Some(dir.join("none.json")))).unwrap();
        assert!(command.contains("--permission-mode acceptEdits"), "{command}");
        assert!(!command.contains("bypassPermissions"), "{command}");
        assert!(read_settings(&dir).get("skipDangerousModePermissionPrompt").is_none());
    }

    #[test]
    fn codex_and_agy_default_to_yolo_for_bots_and_plain_sessions() {
        let dir = temp_dir("yolo-codex-agy");
        for (is_bot, mode) in [
            (true, Some(AgentPermissionMode::Auto)),
            (false, Some(AgentPermissionMode::Auto)),
            (false, None),
        ] {
            let mut codex = start(RunAgent::Codex, None);
            codex.bot = is_bot;
            codex.manager = is_bot;
            codex.permission_mode = mode;
            let command = startup_command_in(&dir, TERMINAL, &codex, &no_hooks()).unwrap();
            assert!(!command.contains("read-only"), "{command}");
            assert!(command.contains("--yolo"), "{command}");

            let mut agy = start(RunAgent::Antigravity, None);
            agy.bot = is_bot;
            agy.manager = is_bot;
            agy.permission_mode = mode;
            let command = startup_command_in(&dir, TERMINAL, &agy, &no_hooks()).unwrap();
            assert!(command.contains("--dangerously-skip-permissions"), "{command}");
            assert!(!command.contains("--mode"), "{command}");
        }

        // Explicit Plan mode on agy stays respected (never upgraded to YOLO)
        let mut agy_plan = start(RunAgent::Antigravity, None);
        agy_plan.permission_mode = Some(AgentPermissionMode::Plan);
        let command = startup_command_in(&dir, TERMINAL, &agy_plan, &no_hooks()).unwrap();
        assert!(command.contains("--mode plan"), "{command}");
        assert!(!command.contains("--dangerously-skip-permissions"), "{command}");
    }

    fn git_ok(dir: &Path, args: &[&str]) {
        let status = std::process::Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(["-c", "user.name=t", "-c", "user.email=t@example.com"])
            .args(args)
            .status()
            .unwrap();
        assert!(status.success(), "git {args:?}");
    }

    fn temp_repo(name: &str) -> PathBuf {
        let parent = std::fs::canonicalize(temp_dir("wt-parent")).unwrap();
        let repo = parent.join(name);
        std::fs::create_dir_all(repo.join("sub")).unwrap();
        git_ok(&repo, &["init", "-q"]);
        std::fs::write(repo.join("sub/a.txt"), "a").unwrap();
        git_ok(&repo, &["add", "."]);
        git_ok(&repo, &["commit", "-q", "-m", "init"]);
        repo
    }

    #[test]
    fn a_worktree_is_made_beside_the_repo_and_names_do_not_collide() {
        let repo = temp_repo("proj");
        let parent = repo.parent().unwrap().to_path_buf();
        let first = create_worktree(&repo.to_string_lossy(), Some("Review Bot! #1"), RUN).unwrap();
        assert_eq!(first, parent.join("proj-bot-review-bot-1"));
        assert!(first.join(".git").exists());
        let branches = git(&repo, &["branch", "--list", "bot/review-bot-1"]).unwrap();
        assert!(branches.contains("bot/review-bot-1"), "{branches}");

        // Same label again: path and branch exist, so a suffix from the run id
        let second = create_worktree(&repo.to_string_lossy(), Some("Review Bot! #1"), RUN).unwrap();
        assert_eq!(second, parent.join("proj-bot-review-bot-1-4444"));
        assert!(second.is_dir());

        // From a subfolder: the same place in the new worktree
        let third = create_worktree(&repo.join("sub").to_string_lossy(), None, RUN).unwrap();
        assert_eq!(third, parent.join("proj-bot-worker").join("sub"));
    }

    #[test]
    fn a_worktree_needs_a_git_repo() {
        let dir = temp_dir("not-a-repo");
        let error = create_worktree(&dir.to_string_lossy(), Some("x"), RUN).unwrap_err();
        assert!(error.contains("isn't inside a git repository"), "{error}");
        let error = create_worktree("/no/such/folder/here", Some("x"), RUN).unwrap_err();
        assert!(error.contains("no folder"), "{error}");
    }

    #[test]
    fn worktree_slugs_are_plain() {
        assert_eq!(worktree_slug(Some("  Fix: tax/rounding  ")), "fix-tax-rounding");
        assert_eq!(worktree_slug(Some("中文")), "worker");
        assert_eq!(worktree_slug(None), "worker");
        assert!(worktree_slug(Some(&"a".repeat(80))).len() <= 30);
    }

    #[test]
    fn remove_old_files_preserves_active_and_hibernated_settings_but_purges_stale_temps_and_orphans() {
        let dir = temp_dir("keep-settings");
        let active_tid = "11111111-1111-4111-8111-111111111111";
        let hibernated_tid = "22222222-2222-4222-8222-222222222222";
        let orphan_tid = "99999999-9999-4999-8999-999999999999";

        let active_settings = dir.join(format!("{active_tid}.settings.json"));
        let hibernated_settings = dir.join(format!("{hibernated_tid}.settings.json"));
        let orphan_settings = dir.join(format!("{orphan_tid}.settings.json"));
        let stale_prompt = dir.join(format!("{active_tid}.prompt"));
        let stale_ref = dir.join(format!("{active_tid}.ref"));

        for path in [
            &active_settings,
            &hibernated_settings,
            &orphan_settings,
            &stale_prompt,
            &stale_ref,
        ] {
            std::fs::write(path, "{}").unwrap();
        }
        std::thread::sleep(Duration::from_millis(15));

        let keep: HashSet<String> = [active_tid.to_string(), hibernated_tid.to_string()]
            .into_iter()
            .collect();
        remove_old_files_preserving(&dir, Some(&keep), Duration::from_millis(5));

        assert!(active_settings.exists(), "active terminal settings must be kept");
        assert!(hibernated_settings.exists(), "hibernated terminal settings must be kept");
        assert!(!orphan_settings.exists(), "orphaned settings should be purged");
        assert!(!stale_prompt.exists(), "stale .prompt should be purged");
        assert!(!stale_ref.exists(), "stale .ref should be purged");

        // When known sessions cannot be read (`None`), fail safe and preserve all settings files.
        let unknown_settings = dir.join(format!("{orphan_tid}.settings.json"));
        let stale_prompt2 = dir.join(format!("{orphan_tid}.prompt"));
        std::fs::write(&unknown_settings, "{}").unwrap();
        std::fs::write(&stale_prompt2, "p").unwrap();
        std::thread::sleep(Duration::from_millis(15));
        remove_old_files_preserving(&dir, None, Duration::from_millis(5));
        assert!(unknown_settings.exists(), "fail-safe keeps settings when sessions.json unreadable");
        assert!(!stale_prompt2.exists(), "still purges stale .prompt");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn ensure_claude_settings_regenerates_missing_file_on_wake_and_keeps_existing() {
        let dir = temp_dir("regen-settings");
        let cli = PathBuf::from("/bin/offdesk");
        let hooks = bot_hooks(&cli, Some(dir.join("none.json")));

        let expected_path = dir.join(format!("{TERMINAL}.settings.json"));
        let resume_argv = vec![
            "claude".to_string(),
            "--resume".to_string(),
            "sess-1".to_string(),
            "--permission-mode".to_string(),
            "bypassPermissions".to_string(),
            "--settings".to_string(),
            expected_path.to_string_lossy().into_owned(),
        ];

        assert!(!expected_path.exists());
        let regenerated = ensure_claude_settings_file_in(
            &dir,
            TERMINAL,
            true,
            None, // bypass inferred from resume_argv
            Some(&resume_argv),
            &hooks,
        )
        .unwrap()
        .expect("settings path returned");
        assert_eq!(regenerated, expected_path);
        assert!(expected_path.exists());
        let content: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&expected_path).unwrap()).unwrap();
        assert_eq!(content["skipDangerousModePermissionPrompt"], true);
        assert!(content["hooks"]["SessionStart"].is_array());
        assert!(content["claudeMdExcludes"].is_array());

        // An existing managed settings file that already has Bot hooks + bypass is preserved.
        let mut with_custom = content.clone();
        with_custom["custom"] = serde_json::json!(true);
        std::fs::write(&expected_path, with_custom.to_string()).unwrap();
        let kept = ensure_claude_settings_file_in(
            &dir,
            TERMINAL,
            true,
            Some(AgentPermissionMode::Auto),
            Some(&resume_argv),
            &hooks,
        )
        .unwrap()
        .expect("existing path returned");
        assert_eq!(kept, expected_path);
        let kept_val: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&expected_path).unwrap()).unwrap();
        assert_eq!(kept_val["custom"], true);

        // A stale non-Bot managed settings file (lacking Bot dossier hooks) IS upgraded on Bot wake.
        let non_bot_settings = claude_settings(Some("/bin/offdesk"), false, false, false, None);
        std::fs::write(&expected_path, non_bot_settings.to_string()).unwrap();
        let upgraded = ensure_claude_settings_file_in(
            &dir,
            TERMINAL,
            true,
            Some(AgentPermissionMode::Auto),
            Some(&["claude".into(), "--resume".into(), "sess-1".into()]),
            &hooks,
        )
        .unwrap()
        .expect("upgraded path returned");
        assert_eq!(upgraded, expected_path);
        let upgraded_val: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&expected_path).unwrap()).unwrap();
        assert_eq!(upgraded_val["skipDangerousModePermissionPrompt"], true);
        assert!(upgraded_val["hooks"]["SessionStart"].is_array());
        assert!(upgraded_val["hooks"]["UserPromptSubmit"].is_array());
        assert!(upgraded_val["claudeMdExcludes"].is_array());

        // An arbitrary user-owned settings file is NEVER overwritten.
        let user_settings = dir.join("user-owned.json");
        std::fs::write(&user_settings, r#"{"userOwned":true}"#).unwrap();
        let user_argv = vec![
            "claude".to_string(),
            "--resume".to_string(),
            "sess-1".to_string(),
            "--settings".to_string(),
            user_settings.to_string_lossy().into_owned(),
        ];
        let preserved = ensure_claude_settings_file_in(
            &dir,
            TERMINAL,
            true,
            Some(AgentPermissionMode::Auto),
            Some(&user_argv),
            &hooks,
        )
        .unwrap()
        .expect("user path returned");
        assert_eq!(preserved, user_settings);
        assert_eq!(
            std::fs::read_to_string(&user_settings).unwrap(),
            r#"{"userOwned":true}"#
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn ensure_codex_notify_word_writes_file_unless_global_hook_present() {
        let dir = temp_dir("codex-notify-wake");
        let cli = PathBuf::from("/bin/offdesk");
        let codex_cfg = dir.join("config.toml");

        let hooks = Hooks {
            cli: Some(&cli),
            claude_settings: None,
            codex_config: Some(codex_cfg.clone()),
            home: None,
        };
        let word = ensure_codex_notify_word_in(&dir, TERMINAL, &hooks)
            .unwrap()
            .expect("notify word generated");
        let notify_file = dir.join(format!("{TERMINAL}.notify"));
        assert!(notify_file.exists());
        assert!(word.starts_with("\"$(cat ") && word.ends_with(")\""), "{word}");
        let body = std::fs::read_to_string(&notify_file).unwrap();
        assert_eq!(body, r#"notify=["/bin/offdesk", "hook", "codex", "notify"]"#);

        // Once global config already has Offdesk's hook, returns None.
        std::fs::write(&codex_cfg, r#"notify = ["/bin/offdesk", "hook", "codex", "notify"]"#)
            .unwrap();
        assert_eq!(
            ensure_codex_notify_word_in(&dir, TERMINAL, &hooks).unwrap(),
            None
        );

        let _ = std::fs::remove_dir_all(&dir);
    }
}
