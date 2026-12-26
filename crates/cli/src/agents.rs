//! What coding agents in Offdesk terminals say about their runs
//! (docs/plans/2026-10-14-agent-runs.md, A2): `offdesk hook` turns Claude Code and Codex
//! hook events into signals, `offdesk run` lets an agent report a note, that it's
//! blocked, or that it finished, and `offdesk agents hooks` adds the hooks to Claude
//! Code's settings. All of it goes to the node's agent socket; none of it needs a hub
//! token, and a hook never changes what the agent does: it prints nothing and always
//! exits 0.

use std::io::{IsTerminal, Read, Write};
#[cfg(unix)]
use std::os::unix::net::UnixStream;
#[cfg(windows)]
use uds_windows::UnixStream;
use std::path::{Path, PathBuf};
use std::time::Duration;

use indexmap::IndexMap;
use offdesk_protocol::{
    AgentQuestionOption, AgentReportKind, AgentRequestKind, AgentRunProgress, AgentSignal,
    LocalAgentReport, RunAgent,
};
use serde_json::value::RawValue;
use serde_json::Value;

use crate::CliError;

/// A hook gets this long to hand its signal over (Claude Code's SessionEnd hooks share 1.5 s).
const SOCKET_TIMEOUT: Duration = Duration::from_millis(500);
/// Hook input beyond this is ignored.
const MAX_INPUT_BYTES: u64 = 1024 * 1024;
const MAX_PROMPT_CHARS: usize = 300;

fn clip(text: &str, max: usize) -> String {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    match text.char_indices().nth(max) {
        Some((at, _)) => format!("{}…", &text[..at]),
        None => text,
    }
}

/// "Bash: npm test", "Edit: src/app.ts": what a tool is about to do, for a person.
fn tool_summary(tool: &str, input: &Value) -> String {
    let detail = [
        "command",
        "file_path",
        "path",
        "url",
        "pattern",
        "query",
        "description",
    ]
    .iter()
    .find_map(|key| match input.get(key)? {
        Value::String(text) => Some(text.clone()),
        // Codex gives its command as argv
        Value::Array(parts) => Some(
            parts
                .iter()
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join(" "),
        ),
        _ => None,
    });
    clip(
        &match detail {
            Some(detail) if !detail.trim().is_empty() => format!("{tool}: {detail}"),
            _ => tool.to_string(),
        },
        MAX_PROMPT_CHARS,
    )
}

/// AskUserQuestion's first question and its options, as far as the input shows them.
fn question(input: &Value) -> AgentSignal {
    let first = input
        .get("questions")
        .and_then(|q| q.get(0))
        .unwrap_or(input);
    let prompt = ["question", "header"]
        .iter()
        .find_map(|key| first.get(key).and_then(Value::as_str))
        .map(|text| clip(text, MAX_PROMPT_CHARS));
    let options = first
        .get("options")
        .and_then(Value::as_array)
        .map(|options| {
            options
                .iter()
                .filter_map(|option| {
                    option
                        .get("label")
                        .and_then(Value::as_str)
                        .or(option.as_str())
                })
                .take(10)
                .enumerate()
                .map(|(i, label)| AgentQuestionOption {
                    id: (i + 1).to_string(),
                    label: clip(label, 80),
                    detail: None,
                })
                .collect()
        })
        .unwrap_or_default();
    AgentSignal::Waiting {
        request: AgentRequestKind::Question,
        prompt,
        options,
    }
}

/// TodoWrite's list as progress: how many are done, and the one in progress.
fn todo_progress(input: &Value) -> Option<AgentSignal> {
    let todos = input.get("todos")?.as_array()?;
    if todos.is_empty() {
        return None;
    }
    let status = |todo: &Value| {
        todo.get("status")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string()
    };
    let current = todos
        .iter()
        .find(|todo| status(todo) == "in_progress")
        .and_then(|todo| {
            ["activeForm", "content"]
                .iter()
                .find_map(|key| todo.get(key).and_then(Value::as_str))
        });
    Some(AgentSignal::Progress(AgentRunProgress {
        done: todos
            .iter()
            .filter(|todo| status(todo) == "completed")
            .count() as u32,
        total: todos.len() as u32,
        current: current.map(|text| clip(text, MAX_PROMPT_CHARS)),
    }))
}

/// A Claude Code (or Codex: same event and field names) hook event as a signal; None
/// for events that say nothing about the run's state.
pub fn hook_signal(event: &str, input: &Value) -> Option<AgentSignal> {
    let tool = input
        .get("tool_name")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let tool_input = input.get("tool_input").cloned().unwrap_or(Value::Null);
    match event {
        // At its prompt, waiting for the first instruction
        "SessionStart" => Some(AgentSignal::Idle),
        "UserPromptSubmit" | "PostToolUse" | "PostToolUseFailure" => Some(AgentSignal::Working),
        "PreToolUse" => match tool {
            "AskUserQuestion" => Some(question(&tool_input)),
            "TodoWrite" => todo_progress(&tool_input).or(Some(AgentSignal::Working)),
            _ => Some(AgentSignal::Working),
        },
        // Claude Code asks permission for AskUserQuestion too, right after PreToolUse: it's
        // still the question, not an approval (answering "yes" would pick option 1)
        "PermissionRequest" if tool == "AskUserQuestion" => Some(question(&tool_input)),
        "PermissionRequest" => Some(AgentSignal::Waiting {
            request: AgentRequestKind::Approval,
            prompt: Some(tool_summary(tool, &tool_input)),
            options: Vec::new(),
        }),
        "Notification" => {
            let message = input
                .get("message")
                .and_then(Value::as_str)
                .map(|text| clip(text, MAX_PROMPT_CHARS));
            match input.get("notification_type").and_then(Value::as_str)? {
                "idle_prompt" => Some(AgentSignal::Idle),
                "agent_needs_input" | "elicitation_dialog" => Some(AgentSignal::Waiting {
                    request: AgentRequestKind::Input,
                    prompt: message,
                    options: Vec::new(),
                }),
                // PermissionRequest already said what it asks, more precisely
                _ => None,
            }
        }
        "Stop" => Some(AgentSignal::Idle),
        _ => None,
    }
}

/// Codex's `notify` program gets one JSON argument; only turn completion is sent.
pub fn codex_notify_signal(payload: &str) -> Option<AgentSignal> {
    let value: Value = serde_json::from_str(payload).ok()?;
    (value.get("type")?.as_str()? == "agent-turn-complete").then_some(AgentSignal::Idle)
}

/// An Antigravity (`agy`) hook event as a signal.
pub fn antigravity_hook_signal(event: &str, _input: &Value) -> Option<AgentSignal> {
    match event {
        "SessionStart" | "Stop" => Some(AgentSignal::Idle),
        "PreInvocation" | "PostToolUse" | "PostInvocation" => Some(AgentSignal::Working),
        _ => None,
    }
}

/// The no-op stdout reply an Antigravity hook prints when it has no payload to inject.
/// `PreToolUse` must emit empty stdout (`None`): any JSON — even `{}` — overrides
/// Antigravity's built-in permission reviewer.
pub fn antigravity_hook_noop_stdout(event: &str) -> Option<&'static str> {
    if event == "PreToolUse" {
        None
    } else {
        Some("{}")
    }
}

/// The pane this process runs in, if it's inside tmux: (`$TMUX_PANE`, the socket from `$TMUX`).
fn tmux_pane() -> Option<(String, String)> {
    let pane = std::env::var("TMUX_PANE").ok().filter(|p| !p.is_empty())?;
    let socket = std::env::var("TMUX").ok()?.split(',').next()?.to_string();
    Some((pane, socket))
}

fn send(report: &LocalAgentReport, socket: &Path) -> std::io::Result<()> {
    let mut stream = UnixStream::connect(socket)?;
    stream.set_write_timeout(Some(SOCKET_TIMEOUT))?;
    let mut line = serde_json::to_vec(report).map_err(std::io::Error::other)?;
    line.push(b'\n');
    stream.write_all(&line)
}

fn report(agent: Option<RunAgent>, source: &str, signal: AgentSignal) -> std::io::Result<()> {
    let (pane, socket) = tmux_pane().unzip();
    let terminal_id = terminal_id_env();
    if pane.is_none() && terminal_id.is_none() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            "not inside an Offdesk terminal",
        ));
    }
    send(
        &LocalAgentReport {
            terminal_id,
            tmux_pane: pane.unwrap_or_default(),
            tmux_socket: socket,
            agent,
            source: source.to_string(),
            signal,
        },
        &offdesk_protocol::agent_socket_path(),
    )
}

/// `$OFFDESK_TERMINAL_ID`: set in every terminal the node opens, tmux or not.
fn terminal_id_env() -> Option<String> {
    std::env::var("OFFDESK_TERMINAL_ID").ok().filter(|id| !id.trim().is_empty())
}

/// `offdesk hook <agent> <event> [args]`: never fails, never prints. For Codex's
/// `notify`, the last argument is Codex's JSON and any before it are the person's own
/// notify program, which then runs with that JSON as Codex would have run it.
///
/// `preferred_name` is what the person asked agents to call them, read from the hub for
/// SessionStart: None when the hub wasn't asked or didn't answer, `Some("")` when unset.
pub fn hook(agent: &str, event: &str, args: &[String], preferred_name: Option<&str>) {
    let run_agent = match agent {
        "claude" => RunAgent::Claude,
        "codex" => RunAgent::Codex,
        "antigravity" | "agy" => RunAgent::Antigravity,
        _ => return,
    };
    if event == "notify" {
        let Some((payload, chained)) = args.split_last() else {
            return;
        };
        if let Some(signal) = codex_notify_signal(payload) {
            let _ = report(Some(run_agent), "hooks", signal);
        }
        if let Some((program, program_args)) = chained.split_first() {
            let mut command = std::process::Command::new(program);
            command.args(program_args).arg(payload);
            // Replaces this process; if it can't run, there's nothing to report
            #[cfg(unix)]
            {
                use std::os::unix::process::CommandExt;
                let _ = command.exec();
            }
            // Windows can't replace a process: run it and pass on its exit code
            #[cfg(not(unix))]
            if let Ok(status) = command.status() {
                std::process::exit(status.code().unwrap_or(0));
            }
        }
        return;
    }
    let (signal, milestone) = {
        let mut input = String::new();
        let stdin = std::io::stdin();
        if !stdin.is_terminal() {
            let _ = stdin
                .lock()
                .take(MAX_INPUT_BYTES)
                .read_to_string(&mut input);
        }
        let value = serde_json::from_str(&input).unwrap_or(Value::Null);
        match run_agent {
            RunAgent::Antigravity => (antigravity_hook_signal(event, &value), None),
            _ => (hook_signal(event, &value), crate::milestones::milestone_signal(event, &value)),
        }
    };
    for signal in [signal, milestone].into_iter().flatten() {
        let _ = report(Some(run_agent), "hooks", signal);
    }
    if event == "SessionStart" && in_odk_terminal() {
        let context = odk_session_context_for_agent(run_agent, preferred_name);
        match run_agent {
            RunAgent::Claude => {
                println!(
                    "{}",
                    serde_json::json!({
                        "hookSpecificOutput": {
                            "hookEventName": "SessionStart",
                            "additionalContext": context,
                        }
                    })
                );
                return;
            }
            RunAgent::Antigravity => {
                println!(
                    "{}",
                    serde_json::json!({
                        "additionalContext": context,
                    })
                );
                return;
            }
            _ => {}
        }
    }
    if run_agent == RunAgent::Antigravity {
        // Antigravity hooks expect JSON on stdout EXCEPT `PreToolUse`, where any JSON
        // (even `{}`) overrides agy's own permission reviewer.
        if let Some(stdout) = antigravity_hook_noop_stdout(event) {
            println!("{stdout}");
        }
    }
}

/// Whether this process runs in a terminal Offdesk opened.
pub fn in_odk_terminal() -> bool {
    std::env::var_os("OFFDESK_TERMINAL_ID").is_some() || std::env::var_os("OFFDESK_SESSION").is_some()
}

/// Agents whose SessionStart hook adds Offdesk's context.
pub fn adds_session_context(agent: &str) -> bool {
    matches!(agent, "claude" | "antigravity" | "agy")
}

const ODK_TASK_HINT: &str = "You are running inside ODK. When the user asks to create, track, or update a task/todo (e.g. '设为待办', '建个任务', '加到待办'), run `offdesk task add \"<title>\" --note \"<details>\"` (also supports `offdesk task ls|show|comment|done|edit|defer`). That writes it on the user's list. Work you do yourself needs no new one in a conversation started on a task (report on it with `offdesk run note|done`); otherwise, as a Bot, take it from the list with `offdesk task take <n>` or add it with `--mine`. For long docs/specs or interactive wireframes, use `offdesk draft write --title \"...\"` or `offdesk artifact push`.";

const AGY_AUTO_SWARM_HINT: &str = "Proactive Swarm rule (Antigravity): whenever a user request has 2 or more parallelizable parts (multiple customers/docs/targets, multi-module or frontend+backend edits, parallel research+implementation+verification, or multi-angle analysis), proactively read the `auto-swarm` skill FIRST to unlock `swarm` authorization, then immediately orchestrate concurrent `swarm` workers instead of working serially.";

/// The context a SessionStart hook adds in an Offdesk terminal: the task hint, then how to
/// address the person when the hub said (`Some("")`: they haven't set a name).
pub fn odk_session_context(preferred_name: Option<&str>) -> String {
    match preferred_name.map(str::trim) {
        None => ODK_TASK_HINT.to_string(),
        Some("") => format!(
            "{ODK_TASK_HINT} Address the user as \"you\" (称呼用户为「你」); they haven't set a preferred name in Offdesk."
        ),
        Some(name) => format!(
            "{ODK_TASK_HINT} Address the user as \"{name}\" (称呼用户「{name}」), the name they set in Offdesk's settings."
        ),
    }
}

/// Agent-aware SessionStart context: appends the Antigravity proactive auto-swarm reminder
/// for `agy` sessions while keeping Claude/Codex context unchanged.
pub fn odk_session_context_for_agent(agent: RunAgent, preferred_name: Option<&str>) -> String {
    let base = odk_session_context(preferred_name);
    if agent == RunAgent::Antigravity {
        format!("{base} {AGY_AUTO_SWARM_HINT}")
    } else {
        base
    }
}

/// `offdesk run note|blocked|done`: an agent's report about its own work.
pub fn run_report(kind: AgentReportKind, text: &str, link: Option<&str>) -> Result<(), CliError> {
    let text = text.trim();
    if text.is_empty() {
        return Err(CliError::Usage(
            "say what happened, e.g. offdesk run note \"Found the bug\"".into(),
        ));
    }
    let signal = AgentSignal::Report {
        kind,
        text: text.to_string(),
        link: link.map(str::to_string),
    };
    report(None, "report", signal).map_err(|error| {
        CliError::Usage(format!(
            "couldn't report to Offdesk ({error}); run this from an agent inside an Offdesk terminal"
        ))
    })
}

// ── `offdesk agents hooks install|uninstall` ──

/// Claude Code's user settings: `$CLAUDE_CONFIG_DIR/settings.json`, else `~/.claude/settings.json`.
pub fn claude_settings_path() -> Option<PathBuf> {
    match std::env::var_os("CLAUDE_CONFIG_DIR").filter(|dir| !dir.is_empty()) {
        Some(dir) => Some(PathBuf::from(dir).join("settings.json")),
        None => dirs::home_dir().map(|home| home.join(".claude").join("settings.json")),
    }
}

/// Settings with Offdesk's hooks removed (`install` false) or added once per event.
/// Other keys keep their order and text; the person's own hooks stay as they are.
pub fn update_claude_settings(original: &str, exe: &Path, install: bool) -> Result<String, String> {
    let mut settings: IndexMap<String, Box<RawValue>> = if original.trim().is_empty() {
        IndexMap::new()
    } else {
        serde_json::from_str(original).map_err(|error| format!("isn't a JSON object: {error}"))?
    };
    let mut hooks: IndexMap<String, Vec<Value>> = match settings.get("hooks") {
        Some(raw) => serde_json::from_str(raw.get())
            .map_err(|error| format!("its \"hooks\" isn't valid: {error}"))?,
        None => IndexMap::new(),
    };
    // Drop ours first, so installing twice (or with a moved binary) leaves one each
    for groups in hooks.values_mut() {
        for group in groups.iter_mut() {
            if let Some(handlers) = group.get_mut("hooks").and_then(Value::as_array_mut) {
                handlers.retain(|handler| !offdesk_protocol::is_offdesk_claude_hook(handler));
            }
        }
        groups.retain(|group| {
            group
                .get("hooks")
                .and_then(Value::as_array)
                .is_none_or(|h| !h.is_empty())
        });
    }
    hooks.retain(|_, groups| !groups.is_empty());
    if install {
        for (event, group) in offdesk_protocol::claude_hook_groups(&exe.to_string_lossy()) {
            hooks.entry(event.to_string()).or_default().push(group);
        }
    }
    if hooks.is_empty() {
        settings.shift_remove("hooks");
    } else {
        let raw = serde_json::to_string(&hooks).map_err(|error| error.to_string())?;
        settings.insert(
            "hooks".into(),
            RawValue::from_string(raw).map_err(|error| error.to_string())?,
        );
    }
    // Two-space JSON; other keys keep their own text, only "hooks" is laid out anew
    let mut out = String::from("{\n");
    for (i, (key, raw)) in settings.iter().enumerate() {
        let pretty = match serde_json::from_str::<Value>(raw.get()) {
            Ok(v) if key == "hooks" => {
                serde_json::to_string_pretty(&v).unwrap_or_else(|_| raw.get().to_string())
            }
            _ => raw.get().to_string(),
        };
        let indented = pretty.replace('\n', "\n  ");
        out.push_str(&format!(
            "  {}: {}{}\n",
            serde_json::to_string(key).unwrap(),
            indented,
            if i + 1 < settings.len() { "," } else { "" }
        ));
    }
    out.push_str("}\n");
    Ok(out)
}

/// Codex's config: `$CODEX_HOME/config.toml`, else `~/.codex/config.toml`.
pub fn codex_config_path() -> Option<PathBuf> {
    match std::env::var_os("CODEX_HOME").filter(|dir| !dir.is_empty()) {
        Some(dir) => Some(PathBuf::from(dir).join("config.toml")),
        None => dirs::home_dir().map(|home| home.join(".codex").join("config.toml")),
    }
}

/// Whether a notify command starts with Offdesk's hook: `<…offdesk…> hook codex notify`.
fn runs_offdesk_first(argv: &[String]) -> bool {
    argv.len() >= 4 && argv[0].contains("offdesk") && argv[1..4] == ["hook", "codex", "notify"]
}

/// Codex's config with Offdesk's `notify` put in front of the person's own (install), or
/// taken out of it (uninstall). Codex runs one notify program, so the person's own keeps
/// running after Offdesk's, with the same JSON (`offdesk hook codex notify` passes it on).
/// Everything else in the file keeps its text, comments included.
pub fn update_codex_config(original: &str, exe: &Path, install: bool) -> Result<String, String> {
    let mut doc: toml_edit::DocumentMut = original
        .parse()
        .map_err(|error| format!("isn't valid TOML: {error}"))?;
    let not_a_list = || "its \"notify\" isn't a list of strings".to_string();
    let current: Option<Vec<String>> = match doc.get("notify") {
        None => None,
        Some(item) => Some(
            item.as_array()
                .ok_or_else(not_a_list)?
                .iter()
                .map(|value| value.as_str().map(str::to_string))
                .collect::<Option<Vec<_>>>()
                .ok_or_else(not_a_list)?,
        ),
    };
    // The person's own program, without Offdesk's in front (which may name a moved binary)
    let own: Vec<String> = match current {
        Some(argv) if runs_offdesk_first(&argv) => argv[4..].to_vec(),
        Some(argv) => argv,
        None => Vec::new(),
    };
    let next: Vec<String> = if install {
        let mut argv = vec![
            exe.to_string_lossy().into_owned(),
            "hook".into(),
            "codex".into(),
            "notify".into(),
        ];
        argv.extend(own);
        argv
    } else {
        own
    };
    if next.is_empty() {
        doc.remove("notify");
    } else {
        let mut array = toml_edit::Array::new();
        for arg in next {
            array.push(arg);
        }
        doc["notify"] = toml_edit::value(array);
    }
    Ok(doc.to_string())
}

/// Writes one agent's settings file through `update`: printed instead with `print`, left
/// alone when nothing changes, else backed up first and replaced in one rename.
fn apply(
    path: &Path,
    print: bool,
    update: impl FnOnce(&str) -> Result<String, String>,
) -> Result<bool, CliError> {
    let original = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(error) => {
            return Err(CliError::Usage(format!(
                "can't read {}: {error}",
                path.display()
            )))
        }
    };
    let updated = update(&original).map_err(|error| {
        CliError::Usage(format!(
            "{} {error}; fix it, then try again",
            path.display()
        ))
    })?;
    if print {
        crate::commands::out_line(&format!("# {}", path.display()));
        crate::commands::out_line(updated.trim_end());
        return Ok(false);
    }
    if updated == original {
        crate::commands::out_line(&format!("Nothing to change in {}", path.display()));
        return Ok(false);
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)
            .map_err(|error| CliError::Usage(format!("can't create {}: {error}", dir.display())))?;
    }
    if !original.is_empty() {
        let mut backup = path.as_os_str().to_owned();
        backup.push(".offdesk-backup");
        std::fs::write(&backup, &original).map_err(|error| {
            CliError::Usage(format!(
                "can't back up to {}: {error}",
                PathBuf::from(&backup).display()
            ))
        })?;
    }
    let mut temp = path.as_os_str().to_owned();
    temp.push(".offdesk-tmp");
    std::fs::write(&temp, &updated)
        .and_then(|_| std::fs::rename(&temp, path))
        .map_err(|error| CliError::Usage(format!("can't write {}: {error}", path.display())))?;
    Ok(true)
}

/// Antigravity's global hooks file: `~/.gemini/config/hooks.json`.
pub fn antigravity_hooks_path() -> Option<PathBuf> {
    dirs::home_dir().map(|home| home.join(".gemini").join("config").join("hooks.json"))
}

/// Antigravity CLI's data directory: `~/.gemini/antigravity-cli`.
fn antigravity_cli_dir() -> Option<PathBuf> {
    dirs::home_dir().map(|home| home.join(".gemini").join("antigravity-cli"))
}

/// Antigravity's `hooks.json` with Offdesk's `"offdesk"` named hook added (`install` true)
/// or removed (`install` false). Other named hooks keep their order and text.
pub fn update_antigravity_hooks(original: &str, exe: &Path, install: bool) -> Result<String, String> {
    let mut hooks: IndexMap<String, Box<RawValue>> = if original.trim().is_empty() {
        IndexMap::new()
    } else {
        serde_json::from_str(original).map_err(|error| format!("isn't a JSON object: {error}"))?
    };
    if install {
        let entry = offdesk_protocol::antigravity_hooks_entry(&exe.to_string_lossy());
        let raw = serde_json::to_string(&entry).map_err(|error| error.to_string())?;
        hooks.insert(
            "offdesk".into(),
            RawValue::from_string(raw).map_err(|error| error.to_string())?,
        );
    } else {
        hooks.shift_remove("offdesk");
    }
    if hooks.is_empty() {
        return Ok("{}\n".to_string());
    }
    let mut out = String::from("{\n");
    for (i, (key, raw)) in hooks.iter().enumerate() {
        let pretty = match serde_json::from_str::<Value>(raw.get()) {
            Ok(v) if key == "offdesk" => {
                serde_json::to_string_pretty(&v).unwrap_or_else(|_| raw.get().to_string())
            }
            _ => raw.get().to_string(),
        };
        let indented = pretty.replace('\n', "\n  ");
        out.push_str(&format!(
            "  {}: {}{}\n",
            serde_json::to_string(key).unwrap(),
            indented,
            if i + 1 < hooks.len() { "," } else { "" }
        ));
    }
    out.push_str("}\n");
    Ok(out)
}

/// `offdesk agents hooks install|uninstall [--agent claude|codex|antigravity] [--print]`:
/// Claude Code's hooks, Codex's notify, and Antigravity's hooks, or just the one named.
/// Codex and Antigravity are skipped when not set up here and not explicitly named.
pub fn hooks(install: bool, print: bool, agent: Option<RunAgent>) -> Result<(), CliError> {
    let exe = std::env::current_exe()
        .map_err(|error| CliError::Usage(format!("can't find this program: {error}")))?;
    let home_missing = || CliError::Usage("can't find your home directory".into());
    if matches!(agent, None | Some(RunAgent::Claude)) {
        let path = claude_settings_path().ok_or_else(home_missing)?;
        if apply(&path, print, |original| update_claude_settings(original, &exe, install))? {
            crate::commands::out_line(&if install {
                format!(
                    "Added Offdesk's hooks to {}. Claude Code sessions started in Offdesk terminals now report their state (new sessions; restart running ones).",
                    path.display()
                )
            } else {
                format!("Removed Offdesk's hooks from {}", path.display())
            });
        }
    }
    if matches!(agent, None | Some(RunAgent::Codex)) {
        let path = codex_config_path().ok_or_else(home_missing)?;
        let installed = path.parent().is_some_and(Path::exists);
        if agent.is_none() && !installed {
            if !print {
                crate::commands::out_line(&format!(
                    "Codex isn't set up here (no {}); skipped it",
                    path.parent().map(|p| p.display().to_string()).unwrap_or_default()
                ));
            }
        } else if apply(&path, print, |original| update_codex_config(original, &exe, install))? {
            crate::commands::out_line(&if install {
                format!(
                    "Added Offdesk's notify to {}. Codex sessions in Offdesk terminals now report when a turn ends (new sessions); your own notify program, if any, still runs after it.",
                    path.display()
                )
            } else {
                format!("Removed Offdesk's notify from {}; your own notify program, if any, is as it was", path.display())
            });
        }
    }
    if matches!(agent, None | Some(RunAgent::Antigravity)) {
        let path = antigravity_hooks_path().ok_or_else(home_missing)?;
        let installed = antigravity_cli_dir().is_some_and(|dir| dir.exists()) || path.exists();
        if agent.is_none() && !installed {
            if !print {
                crate::commands::out_line(&format!(
                    "Antigravity isn't set up here (no {}); skipped it",
                    antigravity_cli_dir()
                        .map(|p| p.display().to_string())
                        .unwrap_or_default()
                ));
            }
        } else if apply(&path, print, |original| {
            update_antigravity_hooks(original, &exe, install)
        })? {
            crate::commands::out_line(&if install {
                format!(
                    "Added Offdesk's hooks to {}. Antigravity sessions started in Offdesk terminals now report their state (new sessions; restart running ones).",
                    path.display()
                )
            } else {
                format!("Removed Offdesk's hooks from {}", path.display())
            });
        }
    }
    Ok(())
}

const SKILL_TEMPLATE: &str = include_str!("offdesk-skill.md");
const AUTO_SWARM_SKILL_TEMPLATE: &str = include_str!("auto-swarm-skill.md");
const SKILL_MARKER_PREFIX: &str = "<!-- managed-by: offdesk-cli v";

pub fn render_skill(version: &str) -> String {
    SKILL_TEMPLATE.replace("{{VERSION}}", version)
}

pub fn render_auto_swarm_skill(version: &str) -> String {
    AUTO_SWARM_SKILL_TEMPLATE.replace("{{VERSION}}", version)
}

fn parse_managed_skill_version(content: &str) -> Option<&str> {
    let start = content.find(SKILL_MARKER_PREFIX)? + SKILL_MARKER_PREFIX.len();
    let rest = &content[start..];
    let end = rest.find(" -->")?;
    Some(&rest[..end])
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum SkillInstallState {
    NotInstalled,
    UpToDate(String),
    Outdated { installed: String, current: String },
    CustomUnmanaged,
}

fn inspect_skill_file(path: &Path, current_version: &str) -> Result<SkillInstallState, CliError> {
    if !path.exists() {
        return Ok(SkillInstallState::NotInstalled);
    }
    let content = std::fs::read_to_string(path)
        .map_err(|e| CliError::Config(format!("failed to read {}: {e}", path.display())))?;
    match parse_managed_skill_version(&content) {
        Some(v) if v == current_version => Ok(SkillInstallState::UpToDate(v.to_string())),
        Some(v) => Ok(SkillInstallState::Outdated {
            installed: v.to_string(),
            current: current_version.to_string(),
        }),
        None => Ok(SkillInstallState::CustomUnmanaged),
    }
}

fn link_or_copy_skill(canonical_dir: &Path, target_dir: &Path, skill_content: &str) -> Result<(), CliError> {
    if let Some(parent) = target_dir.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| CliError::Config(format!("failed to create {}: {e}", parent.display())))?;
    }
    #[cfg(unix)]
    {
        let _ = skill_content;
        if let Ok(meta) = std::fs::symlink_metadata(target_dir) {
            if meta.file_type().is_symlink() {
                std::fs::remove_file(target_dir).map_err(|e| {
                    CliError::Config(format!("failed to replace symlink {}: {e}", target_dir.display()))
                })?;
            } else {
                // Keep existing real directory untouched if user put a custom dir there.
                let file = target_dir.join("SKILL.md");
                if file.exists() {
                    let existing = std::fs::read_to_string(&file).unwrap_or_default();
                    if parse_managed_skill_version(&existing).is_none() {
                        return Ok(());
                    }
                }
                std::fs::remove_dir_all(target_dir).map_err(|e| {
                    CliError::Config(format!("failed to replace {}: {e}", target_dir.display()))
                })?;
            }
        }
        std::os::unix::fs::symlink(canonical_dir, target_dir).map_err(|e| {
            CliError::Config(format!(
                "failed to symlink {} -> {}: {e}",
                target_dir.display(),
                canonical_dir.display()
            ))
        })?;
        Ok(())
    }
    #[cfg(not(unix))]
    {
        let _ = canonical_dir;
        std::fs::create_dir_all(target_dir)
            .map_err(|e| CliError::Config(format!("failed to create {}: {e}", target_dir.display())))?;
        std::fs::write(target_dir.join("SKILL.md"), skill_content).map_err(|e| {
            CliError::Config(format!("failed to write {}: {e}", target_dir.join("SKILL.md").display()))
        })?;
        Ok(())
    }
}

/// Where each agent looks for user skills, relative to home: `(agent, the folder whose
/// presence says the agent is used here, the skills folder the offdesk link goes in)`.
/// - Gemini CLI: `~/.gemini/skills/`.
/// - Antigravity CLI (`agy`): its global customization root is `~/.gemini/config/` (where
///   its `hooks.json` lives too), so skills go in `~/.gemini/config/skills/`.
const AGENT_SKILL_DIRS: &[(&str, &str, &str)] = &[
    ("claude", ".claude", ".claude/skills"),
    ("codex", ".codex", ".codex/skills"),
    ("gemini", ".gemini", ".gemini/skills"),
    (
        "antigravity",
        ".gemini/antigravity-cli",
        ".gemini/config/skills",
    ),
];

/// The agents used on this machine, each with the path of its offdesk skill link.
fn agent_skill_links(home: &Path) -> Vec<(&'static str, PathBuf)> {
    AGENT_SKILL_DIRS
        .iter()
        .filter(|(_, marker, _)| home.join(marker).is_dir())
        .map(|(agent, _, skills)| (*agent, home.join(skills).join("offdesk")))
        .collect()
}

/// Antigravity / Gemini skill directories that should also receive the lightweight
/// `auto-swarm` skill so `agy` can unlock proactive `swarm` orchestration with one read.
fn auto_swarm_skill_links(home: &Path) -> Vec<(&'static str, PathBuf)> {
    AGENT_SKILL_DIRS
        .iter()
        .filter(|(agent, marker, _)| {
            matches!(*agent, "antigravity" | "gemini") && home.join(marker).is_dir()
        })
        .map(|(agent, _, skills)| (*agent, home.join(skills).join("auto-swarm")))
        .collect()
}

fn install_skill_in_home(home: &Path, version: &str, force: bool) -> Result<Vec<PathBuf>, CliError> {
    let canonical_dir = home.join(".agents").join("skills").join("offdesk");
    let canonical_file = canonical_dir.join("SKILL.md");

    if canonical_file.exists() && !force {
        if let SkillInstallState::CustomUnmanaged = inspect_skill_file(&canonical_file, version)? {
            return Err(CliError::Usage(format!(
                "{} exists and was not installed by offdesk; pass --force to overwrite it",
                canonical_file.display()
            )));
        }
    }

    std::fs::create_dir_all(&canonical_dir)
        .map_err(|e| CliError::Config(format!("failed to create {}: {e}", canonical_dir.display())))?;
    let _ = std::fs::remove_file(skill_opt_out_marker(home));
    let content = render_skill(version);
    std::fs::write(&canonical_file, &content)
        .map_err(|e| CliError::Config(format!("failed to write {}: {e}", canonical_file.display())))?;

    let mut installed = vec![canonical_file];
    for (_, link_path) in agent_skill_links(home) {
        link_or_copy_skill(&canonical_dir, &link_path, &content)?;
        installed.push(link_path);
    }

    // Install companion `auto-swarm` skill for Antigravity / Gemini hosts, leaving
    // any user-authored custom `auto-swarm/SKILL.md` untouched unless `--force`.
    let swarm_links = auto_swarm_skill_links(home);
    if !swarm_links.is_empty() {
        let swarm_dir = home.join(".agents").join("skills").join("auto-swarm");
        let swarm_file = swarm_dir.join("SKILL.md");
        let allow_write = force
            || !swarm_file.exists()
            || !matches!(
                inspect_skill_file(&swarm_file, version)?,
                SkillInstallState::CustomUnmanaged
            );
        if allow_write {
            std::fs::create_dir_all(&swarm_dir).map_err(|e| {
                CliError::Config(format!("failed to create {}: {e}", swarm_dir.display()))
            })?;
            let swarm_content = render_auto_swarm_skill(version);
            std::fs::write(&swarm_file, &swarm_content).map_err(|e| {
                CliError::Config(format!("failed to write {}: {e}", swarm_file.display()))
            })?;
            installed.push(swarm_file);
            for (_, link_path) in swarm_links {
                link_or_copy_skill(&swarm_dir, &link_path, &swarm_content)?;
                installed.push(link_path);
            }
        }
    }
    Ok(installed)
}

/// Left by `skill uninstall` so the Node stops putting the skill back; `skill install` clears it.
fn skill_opt_out_marker(home: &Path) -> PathBuf {
    home.join(".agents").join("skills").join(".offdesk-skill-uninstalled")
}

/// The Node's quiet install (`skill install --auto`), on every machine Offdesk runs on: puts
/// the managed skill in place when it is missing or older than this CLI, or when an agent's
/// skills folder lacks its link. Leaves a person's own SKILL.md alone, and does nothing after
/// they uninstalled it. Returns whether it wrote anything.
fn auto_install_skill_in_home(home: &Path, version: &str) -> Result<bool, CliError> {
    if skill_opt_out_marker(home).exists() {
        return Ok(false);
    }
    let canonical = home.join(".agents").join("skills").join("offdesk").join("SKILL.md");
    let offdesk_needed = match inspect_skill_file(&canonical, version)? {
        SkillInstallState::CustomUnmanaged => return Ok(false),
        SkillInstallState::NotInstalled | SkillInstallState::Outdated { .. } => true,
        SkillInstallState::UpToDate(_) => agent_skill_links(home)
            .iter()
            .any(|(_, link)| std::fs::symlink_metadata(link).is_err()),
    };
    let swarm_links = auto_swarm_skill_links(home);
    let swarm_needed = if swarm_links.is_empty() {
        false
    } else {
        let swarm_canonical = home
            .join(".agents")
            .join("skills")
            .join("auto-swarm")
            .join("SKILL.md");
        match inspect_skill_file(&swarm_canonical, version)? {
            SkillInstallState::CustomUnmanaged => false,
            SkillInstallState::NotInstalled | SkillInstallState::Outdated { .. } => true,
            SkillInstallState::UpToDate(_) => swarm_links
                .iter()
                .any(|(_, link)| std::fs::symlink_metadata(link).is_err()),
        }
    };
    let needed = offdesk_needed || swarm_needed;
    if needed {
        install_skill_in_home(home, version, false)?;
    }
    Ok(needed)
}

fn uninstall_skill_in_home(home: &Path, force: bool) -> Result<Vec<PathBuf>, CliError> {
    let mut removed = Vec::new();
    let canonical_dir = home.join(".agents").join("skills").join("offdesk");
    let canonical_file = canonical_dir.join("SKILL.md");

    if canonical_file.exists() && !force {
        if let SkillInstallState::CustomUnmanaged = inspect_skill_file(&canonical_file, "")? {
            return Err(CliError::Usage(format!(
                "{} was not installed by offdesk; pass --force to remove it",
                canonical_file.display()
            )));
        }
    }

    for (_, _, skills) in AGENT_SKILL_DIRS {
        for skill_name in ["offdesk", "auto-swarm"] {
            let link_path = home.join(skills).join(skill_name);
            if let Ok(meta) = std::fs::symlink_metadata(&link_path) {
                if meta.file_type().is_symlink() {
                    std::fs::remove_file(&link_path).map_err(|e| {
                        CliError::Config(format!("failed to remove {}: {e}", link_path.display()))
                    })?;
                    removed.push(link_path);
                } else if meta.is_dir() {
                    let file = link_path.join("SKILL.md");
                    let managed = file.exists()
                        && std::fs::read_to_string(&file)
                            .ok()
                            .and_then(|s| parse_managed_skill_version(&s).map(|_| ()))
                            .is_some();
                    if managed || force {
                        std::fs::remove_dir_all(&link_path).map_err(|e| {
                            CliError::Config(format!("failed to remove {}: {e}", link_path.display()))
                        })?;
                        removed.push(link_path);
                    }
                }
            }
        }
    }

    let swarm_dir = home.join(".agents").join("skills").join("auto-swarm");
    let swarm_file = swarm_dir.join("SKILL.md");
    if swarm_dir.exists() {
        let managed = swarm_file.exists()
            && !matches!(
                inspect_skill_file(&swarm_file, "")?,
                SkillInstallState::CustomUnmanaged
            );
        if managed || force {
            std::fs::remove_dir_all(&swarm_dir).map_err(|e| {
                CliError::Config(format!("failed to remove {}: {e}", swarm_dir.display()))
            })?;
            removed.push(swarm_dir);
        }
    }

    if canonical_dir.exists() {
        std::fs::remove_dir_all(&canonical_dir).map_err(|e| {
            CliError::Config(format!("failed to remove {}: {e}", canonical_dir.display()))
        })?;
        removed.push(canonical_dir);
    }
    let marker = skill_opt_out_marker(home);
    if let Some(parent) = marker.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::write(&marker, "Removed with `offdesk agents skill uninstall`; `offdesk agents skill install` puts it back.\n");
    Ok(removed)
}

pub fn skill_install(print: bool, force: bool, auto: bool) -> Result<(), CliError> {
    let version = env!("CARGO_PKG_VERSION");
    if print {
        print!("{}", render_skill(version));
        return Ok(());
    }
    if auto {
        // Quiet and never fails: the Node runs this each time it looks for agents
        if let Some(home) = dirs::home_dir() {
            let _ = auto_install_skill_in_home(&home, version);
        }
        return Ok(());
    }
    let home = dirs::home_dir()
        .ok_or_else(|| CliError::Config("could not determine home directory".to_string()))?;
    let paths = install_skill_in_home(&home, version, force)?;
    println!("Installed offdesk skill (v{version}):");
    for p in paths {
        println!("  {}", p.display());
    }
    Ok(())
}

pub fn skill_status() -> Result<(), CliError> {
    let version = env!("CARGO_PKG_VERSION");
    let home = dirs::home_dir()
        .ok_or_else(|| CliError::Config("could not determine home directory".to_string()))?;
    let canonical = home.join(".agents").join("skills").join("offdesk").join("SKILL.md");
    let state = inspect_skill_file(&canonical, version)?;
    println!("offdesk CLI: v{version}");
    match state {
        SkillInstallState::NotInstalled => {
            println!("skill:       not installed ({})", canonical.display());
            println!("hint:        run `offdesk agents skill install`");
        }
        SkillInstallState::UpToDate(v) => {
            println!("skill:       up to date (v{v}) — {}", canonical.display());
        }
        SkillInstallState::Outdated { installed, current } => {
            println!(
                "skill:       outdated (v{installed} -> v{current}) — {}",
                canonical.display()
            );
            println!("hint:        run `offdesk agents skill install` to update");
        }
        SkillInstallState::CustomUnmanaged => {
            println!("skill:       custom unmanaged file — {}", canonical.display());
        }
    }
    for (agent, link_path) in agent_skill_links(&home) {
        let linked = std::fs::symlink_metadata(&link_path).is_ok();
        println!(
            "  {agent:<12} {}",
            if linked {
                format!("linked ({})", link_path.display())
            } else {
                "not linked".to_string()
            }
        );
    }
    Ok(())
}

pub fn skill_uninstall(force: bool) -> Result<(), CliError> {
    let home = dirs::home_dir()
        .ok_or_else(|| CliError::Config("could not determine home directory".to_string()))?;
    let removed = uninstall_skill_in_home(&home, force)?;
    if removed.is_empty() {
        println!("offdesk skill was not installed.");
    } else {
        println!("Removed offdesk skill:");
        for p in removed {
            println!("  {}", p.display());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn session_context_says_how_to_address_the_user() {
        assert_eq!(odk_session_context(None), ODK_TASK_HINT);
        let unset = odk_session_context(Some("  "));
        assert!(unset.starts_with(ODK_TASK_HINT) && unset.contains("称呼用户为「你」"), "{unset}");
        let named = odk_session_context(Some("Ryan"));
        assert!(named.starts_with(ODK_TASK_HINT), "{named}");
        assert!(named.contains("Address the user as \"Ryan\"") && named.contains("称呼用户「Ryan」"), "{named}");
        for text in [unset, named] {
            assert!(!text.contains("主人") && !text.to_lowercase().contains("master"), "{text}");
        }
    }

    /// Regression: Offdesk's native terminals have no tmux, so a hook that needed `$TMUX_PANE`
    /// reported nothing there (every Bot's `run_reporting` stayed false). It names its
    /// terminal from `$OFFDESK_TERMINAL_ID` instead.
    #[cfg(unix)]
    #[test]
    fn a_hook_in_a_terminal_without_tmux_reports_its_terminal_id() {
        use std::io::Read;
        let dir = std::env::temp_dir().join(format!("offdesk-hook-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let saved: Vec<_> = ["OFFDESK_CONFIG_DIR", "OFFDESK_TERMINAL_ID", "TMUX", "TMUX_PANE"]
            .into_iter()
            .map(|key| (key, std::env::var_os(key)))
            .collect();
        std::env::set_var("OFFDESK_CONFIG_DIR", &dir);
        std::env::set_var("OFFDESK_TERMINAL_ID", "term-native");
        std::env::remove_var("TMUX");
        std::env::remove_var("TMUX_PANE");
        let socket = offdesk_protocol::agent_socket_path();
        let listener = std::os::unix::net::UnixListener::bind(&socket).unwrap();
        let sent = report(Some(RunAgent::Claude), "hooks", AgentSignal::Idle);
        let mut line = String::new();
        let received = listener.accept().map(|(mut stream, _)| stream.read_to_string(&mut line));
        // Outside any Offdesk terminal there is still nothing to report
        std::env::remove_var("OFFDESK_TERMINAL_ID");
        let outside = report(None, "report", AgentSignal::Idle);
        for (key, value) in saved {
            match value {
                Some(value) => std::env::set_var(key, value),
                None => std::env::remove_var(key),
            }
        }
        std::fs::remove_dir_all(&dir).ok();
        sent.unwrap();
        received.unwrap().unwrap();
        let report: LocalAgentReport = serde_json::from_str(line.trim()).unwrap();
        assert_eq!(report.terminal_id.as_deref(), Some("term-native"));
        assert_eq!(report.tmux_pane, "");
        assert_eq!(report.signal, AgentSignal::Idle);
        assert!(outside.is_err());
    }

    #[test]
    fn claude_hook_events_become_signals() {
        assert_eq!(
            hook_signal("SessionStart", &json!({"source": "startup"})),
            Some(AgentSignal::Idle)
        );
        assert_eq!(
            hook_signal("UserPromptSubmit", &json!({})),
            Some(AgentSignal::Working)
        );
        assert_eq!(
            hook_signal("PreToolUse", &json!({"tool_name": "Bash"})),
            Some(AgentSignal::Working)
        );
        assert_eq!(hook_signal("Stop", &json!({})), Some(AgentSignal::Idle));
        assert_eq!(hook_signal("SessionEnd", &json!({})), None);
        assert_eq!(
            hook_signal(
                "PermissionRequest",
                &json!({"tool_name": "Bash", "tool_input": {"command": "psql $PROD\n  -f 0012.sql"}})
            ),
            Some(AgentSignal::Waiting {
                request: AgentRequestKind::Approval,
                prompt: Some("Bash: psql $PROD -f 0012.sql".into()),
                options: vec![]
            })
        );
        // Codex gives argv
        assert_eq!(
            hook_signal(
                "PermissionRequest",
                &json!({"tool_name": "shell", "tool_input": {"command": ["cargo", "test"]}})
            ),
            Some(AgentSignal::Waiting {
                request: AgentRequestKind::Approval,
                prompt: Some("shell: cargo test".into()),
                options: vec![]
            })
        );
        assert_eq!(
            hook_signal(
                "Notification",
                &json!({"notification_type": "idle_prompt", "message": "waiting"})
            ),
            Some(AgentSignal::Idle)
        );
        assert_eq!(
            hook_signal(
                "Notification",
                &json!({"notification_type": "permission_prompt", "message": "needs permission"})
            ),
            None
        );
        assert!(matches!(
            hook_signal("Notification", &json!({"notification_type": "agent_needs_input", "message": "Need the API key name"})),
            Some(AgentSignal::Waiting { request: AgentRequestKind::Input, prompt: Some(p), .. }) if p == "Need the API key name"
        ));
    }

    #[test]
    fn questions_and_task_lists_are_read_as_far_as_they_go() {
        let input = json!({"tool_name": "AskUserQuestion", "tool_input": {"questions": [{"question": "Which plan?", "options": [{"label": "Pro"}, {"label": "Team"}]}]}});
        // The permission Claude Code asks for it is the same question (seen in a real session)
        assert_eq!(hook_signal("PermissionRequest", &input), hook_signal("PreToolUse", &input));
        let asked = hook_signal("PreToolUse", &input);
        assert_eq!(
            asked,
            Some(AgentSignal::Waiting {
                request: AgentRequestKind::Question,
                prompt: Some("Which plan?".into()),
                options: vec![
                    AgentQuestionOption {
                        id: "1".into(),
                        label: "Pro".into(),
                        detail: None
                    },
                    AgentQuestionOption {
                        id: "2".into(),
                        label: "Team".into(),
                        detail: None
                    },
                ],
            })
        );
        // An unknown shape still says it's a question
        assert_eq!(
            hook_signal(
                "PreToolUse",
                &json!({"tool_name": "AskUserQuestion", "tool_input": {"something": 1}})
            ),
            Some(AgentSignal::Waiting {
                request: AgentRequestKind::Question,
                prompt: None,
                options: vec![]
            })
        );
        let todos = json!({"tool_name": "TodoWrite", "tool_input": {"todos": [
            {"content": "Find the bug", "status": "completed"},
            {"content": "Fix it", "activeForm": "Fixing it", "status": "in_progress"},
            {"content": "Add a test", "status": "pending"}
        ]}});
        assert_eq!(
            hook_signal("PreToolUse", &todos),
            Some(AgentSignal::Progress(AgentRunProgress {
                done: 1,
                total: 3,
                current: Some("Fixing it".into())
            }))
        );
        assert_eq!(
            codex_notify_signal(r#"{"type":"agent-turn-complete","thread-id":"t"}"#),
            Some(AgentSignal::Idle)
        );
        assert_eq!(codex_notify_signal(r#"{"type":"other"}"#), None);
        assert_eq!(codex_notify_signal("not json"), None);
    }

    #[test]
    fn codex_notify_goes_in_front_of_the_persons_own_and_comes_out_cleanly() {
        let exe = Path::new("/Users/a/.local/bin/offdesk");
        let original = "# my settings\nmodel = \"o3\" # the good one\nnotify = [\"notify-send\", \"Codex\"]\n\n[profiles.fast]\nmodel = \"o4-mini\"\n";
        let installed = update_codex_config(original, exe, true).unwrap();
        let doc: toml::Table = installed.parse().unwrap();
        assert_eq!(
            doc["notify"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect::<Vec<_>>(),
            ["/Users/a/.local/bin/offdesk", "hook", "codex", "notify", "notify-send", "Codex"]
        );
        assert!(installed.contains("# my settings") && installed.contains("# the good one"), "{installed}");
        assert_eq!(doc["profiles"]["fast"]["model"].as_str(), Some("o4-mini"));
        // Twice, or from a moved binary: still one Offdesk in front
        let moved = update_codex_config(&installed, Path::new("/opt/offdesk/bin/offdesk"), true).unwrap();
        let argv: toml::Table = moved.parse().unwrap();
        assert_eq!(argv["notify"].as_array().unwrap().len(), 6);
        assert_eq!(argv["notify"][0].as_str(), Some("/opt/offdesk/bin/offdesk"));
        // Uninstalled: theirs exactly as it was
        let removed = update_codex_config(&moved, exe, false).unwrap();
        let doc: toml::Table = removed.parse().unwrap();
        assert_eq!(doc["notify"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect::<Vec<_>>(), ["notify-send", "Codex"]);
        assert!(removed.contains("# the good one"));

        // Nothing of theirs: ours alone, and gone again on uninstall
        let alone = update_codex_config("model = \"o3\"\n", exe, true).unwrap();
        assert!(alone.starts_with("model = \"o3\"\nnotify = ["), "{alone}");
        assert_eq!(update_codex_config(&alone, exe, false).unwrap(), "model = \"o3\"\n");
        assert_eq!(update_codex_config("", exe, false).unwrap(), "");
        // Something it can't safely change
        assert!(update_codex_config("notify = \"script.sh\"\n", exe, true).is_err());
        assert!(update_codex_config("notify = [", exe, true).is_err());
    }

    #[test]
    fn installing_hooks_keeps_the_persons_settings_and_hooks() {
        let exe = Path::new("/Users/a/.local/bin/offdesk");
        let original = r#"{
  "model": "opus",
  "permissions": {"allow": ["Bash(npm test)"], "deny": []},
  "hooks": {"Stop": [{"hooks": [{"type": "command", "command": "say done"}]}]}
}
"#;
        let installed = update_claude_settings(original, exe, true).unwrap();
        let value: Value = serde_json::from_str(&installed).unwrap();
        // Key order and the other keys' text stay
        assert!(installed.find("\"model\"").unwrap() < installed.find("\"permissions\"").unwrap());
        assert!(installed.contains(r#""permissions": {"allow": ["Bash(npm test)"], "deny": []}"#));
        // Their own Stop hook stays beside ours
        let stop = value["hooks"]["Stop"].as_array().unwrap();
        assert_eq!(stop.len(), 2);
        assert_eq!(stop[0]["hooks"][0]["command"], "say done");
        assert_eq!(
            stop[1]["hooks"][0]["command"],
            "/Users/a/.local/bin/offdesk hook claude Stop"
        );
        assert_eq!(
            value["hooks"].as_object().unwrap().len(),
            offdesk_protocol::CLAUDE_HOOK_EVENTS.len()
        );
        // Installing again changes nothing; uninstalling gives their hooks back alone
        assert_eq!(
            update_claude_settings(&installed, exe, true).unwrap(),
            installed
        );
        let removed: Value =
            serde_json::from_str(&update_claude_settings(&installed, exe, false).unwrap()).unwrap();
        assert_eq!(
            removed["hooks"],
            json!({"Stop": [{"hooks": [{"type": "command", "command": "say done"}]}]})
        );
        assert_eq!(removed["model"], "opus");
        // No settings yet; and an odd path is quoted
        let fresh: Value = serde_json::from_str(
            &update_claude_settings("", Path::new("/Applications/Off Desk/offdesk"), true).unwrap(),
        )
        .unwrap();
        assert_eq!(
            fresh["hooks"]["PreToolUse"][0]["hooks"][0]["command"],
            "'/Applications/Off Desk/offdesk' hook claude PreToolUse"
        );
        // Uninstalling with only ours leaves no hooks key
        let empty = update_claude_settings(
            &update_claude_settings("{}", exe, true).unwrap(),
            exe,
            false,
        )
        .unwrap();
        assert_eq!(serde_json::from_str::<Value>(&empty).unwrap(), json!({}));
        assert!(update_claude_settings("[1]", exe, true).is_err());
    }

    #[test]
    fn antigravity_hooks_install_preserve_and_uninstall_cleanly() {
        assert_eq!(antigravity_hook_signal("SessionStart", &json!({})), Some(AgentSignal::Idle));
        assert_eq!(antigravity_hook_signal("PreInvocation", &json!({})), Some(AgentSignal::Working));
        assert_eq!(antigravity_hook_signal("PostToolUse", &json!({})), Some(AgentSignal::Working));
        assert_eq!(antigravity_hook_signal("Stop", &json!({})), Some(AgentSignal::Idle));
        assert_eq!(antigravity_hook_signal("PreToolUse", &json!({})), None);
        assert_eq!(antigravity_hook_noop_stdout("PreToolUse"), None);
        assert_eq!(antigravity_hook_noop_stdout("PostToolUse"), Some("{}"));
        assert_eq!(antigravity_hook_noop_stdout("Stop"), Some("{}"));

        let exe = Path::new("/Users/a/.local/bin/offdesk");
        let original = r#"{
  "my-lint": {"PostToolUse": [{"matcher": "run_command", "hooks": [{"command": "./lint.sh"}]}]}
}
"#;
        let installed = update_antigravity_hooks(original, exe, true).unwrap();
        let value: Value = serde_json::from_str(&installed).unwrap();
        assert_eq!(value["my-lint"]["PostToolUse"][0]["matcher"], "run_command");
        assert_eq!(
            value["offdesk"]["SessionStart"][0]["command"],
            "/Users/a/.local/bin/offdesk hook antigravity SessionStart"
        );
        assert_eq!(
            value["offdesk"]["PreInvocation"][0]["command"],
            "/Users/a/.local/bin/offdesk hook antigravity PreInvocation"
        );
        assert_eq!(
            value["offdesk"]["PostToolUse"][0]["matcher"],
            "*"
        );
        assert_eq!(
            value["offdesk"]["PostToolUse"][0]["hooks"][0]["command"],
            "/Users/a/.local/bin/offdesk hook antigravity PostToolUse"
        );
        assert_eq!(
            value["offdesk"]["Stop"][0]["command"],
            "/Users/a/.local/bin/offdesk hook antigravity Stop"
        );
        // PreToolUse must not be registered so Offdesk never makes permission decisions.
        assert!(value["offdesk"].get("PreToolUse").is_none());
        // Idempotent reinstall
        assert_eq!(update_antigravity_hooks(&installed, exe, true).unwrap(), installed);
        // Uninstall keeps user's hooks
        let removed: Value =
            serde_json::from_str(&update_antigravity_hooks(&installed, exe, false).unwrap())
                .unwrap();
        assert!(removed.get("offdesk").is_none());
        assert_eq!(removed["my-lint"]["PostToolUse"][0]["matcher"], "run_command");
        // Empty file install & uninstall
        let fresh = update_antigravity_hooks("", exe, true).unwrap();
        assert_eq!(update_antigravity_hooks(&fresh, exe, false).unwrap(), "{}\n");
        assert!(update_antigravity_hooks("[1]", exe, true).is_err());
    }

    #[test]
    fn skill_install_update_status_and_uninstall_roundtrip() {
        let dir = std::env::temp_dir().join(format!(
            "offdesk-skill-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(dir.join(".claude")).unwrap();
        std::fs::create_dir_all(dir.join(".codex")).unwrap();

        let canonical = dir.join(".agents/skills/offdesk/SKILL.md");
        assert_eq!(
            inspect_skill_file(&canonical, "0.34.0").unwrap(),
            SkillInstallState::NotInstalled
        );

        let paths = install_skill_in_home(&dir, "0.34.0", false).unwrap();
        assert_eq!(paths.len(), 3);
        assert_eq!(
            inspect_skill_file(&canonical, "0.34.0").unwrap(),
            SkillInstallState::UpToDate("0.34.0".into())
        );
        assert_eq!(
            inspect_skill_file(&canonical, "0.35.0").unwrap(),
            SkillInstallState::Outdated {
                installed: "0.34.0".into(),
                current: "0.35.0".into(),
            }
        );

        // Idempotent upgrade to newer CLI version
        install_skill_in_home(&dir, "0.35.0", false).unwrap();
        assert_eq!(
            inspect_skill_file(&canonical, "0.35.0").unwrap(),
            SkillInstallState::UpToDate("0.35.0".into())
        );

        // Unmanaged custom skill is protected unless --force is passed
        std::fs::write(&canonical, "# my custom offdesk skill\n").unwrap();
        assert_eq!(
            inspect_skill_file(&canonical, "0.35.0").unwrap(),
            SkillInstallState::CustomUnmanaged
        );
        assert!(install_skill_in_home(&dir, "0.35.0", false).is_err());
        assert!(uninstall_skill_in_home(&dir, false).is_err());

        // --force overwrites and uninstalls cleanly
        install_skill_in_home(&dir, "0.35.0", true).unwrap();
        assert_eq!(
            inspect_skill_file(&canonical, "0.35.0").unwrap(),
            SkillInstallState::UpToDate("0.35.0".into())
        );
        let removed = uninstall_skill_in_home(&dir, false).unwrap();
        assert_eq!(removed.len(), 3);
        assert!(!canonical.exists());
        assert!(std::fs::symlink_metadata(dir.join(".claude/skills/offdesk")).is_err());
        assert!(std::fs::symlink_metadata(dir.join(".codex/skills/offdesk")).is_err());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_nodes_auto_install_keeps_the_skill_current_but_respects_people() {
        let dir = std::env::temp_dir().join(format!(
            "offdesk-skill-auto-{}-{}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(dir.join(".claude")).unwrap();
        let canonical = dir.join(".agents/skills/offdesk/SKILL.md");

        // Missing: installed and linked; then nothing to do
        assert!(auto_install_skill_in_home(&dir, "0.52.0").unwrap());
        assert!(std::fs::read_to_string(&canonical).unwrap().contains("## Operating rules"));
        assert!(std::fs::symlink_metadata(dir.join(".claude/skills/offdesk")).is_ok());
        assert!(!auto_install_skill_in_home(&dir, "0.52.0").unwrap());
        // An agent installed later gets its link
        std::fs::create_dir_all(dir.join(".codex")).unwrap();
        assert!(auto_install_skill_in_home(&dir, "0.52.0").unwrap());
        assert!(std::fs::symlink_metadata(dir.join(".codex/skills/offdesk")).is_ok());
        // A newer CLI updates it
        assert!(auto_install_skill_in_home(&dir, "0.53.0").unwrap());
        assert_eq!(inspect_skill_file(&canonical, "0.53.0").unwrap(), SkillInstallState::UpToDate("0.53.0".into()));
        // After an uninstall it stays away until installed by hand
        uninstall_skill_in_home(&dir, false).unwrap();
        assert!(!auto_install_skill_in_home(&dir, "0.53.0").unwrap());
        assert!(!canonical.exists());
        install_skill_in_home(&dir, "0.53.0", false).unwrap();
        std::fs::remove_dir_all(dir.join(".agents/skills/offdesk")).unwrap();
        assert!(auto_install_skill_in_home(&dir, "0.53.0").unwrap());
        // A person's own SKILL.md is left alone
        std::fs::write(&canonical, "# mine\n").unwrap();
        assert!(!auto_install_skill_in_home(&dir, "0.54.0").unwrap());
        assert_eq!(std::fs::read_to_string(&canonical).unwrap(), "# mine\n");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn gemini_and_antigravity_get_the_skill_too() {
        let dir = std::env::temp_dir().join(format!(
            "offdesk-skill-gemini-{}-{}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(dir.join(".gemini/antigravity-cli")).unwrap();

        let paths = install_skill_in_home(&dir, "0.56.0", false).unwrap();
        assert_eq!(paths.len(), 6, "{paths:?}");
        for link in [
            ".gemini/skills/offdesk",
            ".gemini/config/skills/offdesk",
            ".gemini/skills/auto-swarm",
            ".gemini/config/skills/auto-swarm",
        ] {
            let skill = std::fs::read_to_string(dir.join(link).join("SKILL.md")).unwrap();
            assert!(skill.contains("managed-by: offdesk-cli v0.56.0"), "{link}");
        }
        // Agents that aren't here get no folder
        assert!(!dir.join(".claude").exists());
        assert!(!auto_install_skill_in_home(&dir, "0.56.0").unwrap());

        let removed = uninstall_skill_in_home(&dir, false).unwrap();
        assert_eq!(removed.len(), 6);
        assert!(std::fs::symlink_metadata(dir.join(".gemini/config/skills/offdesk")).is_err());
        assert!(std::fs::symlink_metadata(dir.join(".gemini/config/skills/auto-swarm")).is_err());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_skill_asks_for_absolute_paths_to_local_files() {
        let skill = render_skill("1.0.0");
        assert!(skill.contains("full absolute path"));
        assert!(skill.contains("![caption](/abs/path.png)"));
    }

    #[test]
    fn the_skill_keeps_deliverables_out_of_folders_macos_guards() {
        let skill = render_skill("1.0.0");
        for folder in ["~/Documents", "~/Desktop", "~/Downloads", "iCloud Drive", "~/Offdesk/outputs/"] {
            assert!(skill.contains(folder), "{folder}");
        }
        assert!(!skill.to_lowercase().contains("owner"), "the person is the user, never the owner");
    }

    #[test]
    fn the_skill_instructs_agy_auto_swarm_for_parallel_work() {
        let skill = render_skill("1.0.0");
        assert!(skill.contains("Auto-Swarm for complex parallel tasks"));
        assert!(skill.contains("use `swarm` automatically"));
        assert!(skill.contains("When NOT to start a swarm"));

        let swarm_skill = render_auto_swarm_skill("1.0.0");
        assert!(swarm_skill.contains("name: auto-swarm"));
        assert!(swarm_skill.contains("explicitly authorizes and instructs you to call the `swarm` tool"));
        assert!(swarm_skill.contains("managed-by: offdesk-cli v1.0.0"));

        let agy_ctx = odk_session_context_for_agent(RunAgent::Antigravity, Some("Boss"));
        assert!(agy_ctx.contains("auto-swarm"));
        assert!(agy_ctx.contains("Boss"));
        let claude_ctx = odk_session_context_for_agent(RunAgent::Claude, Some("Boss"));
        assert!(!claude_ctx.contains("auto-swarm"));
    }

    #[test]
    fn antigravity_install_also_installs_and_uninstalls_auto_swarm_skill() {
        let dir = std::env::temp_dir().join(format!(
            "offdesk-auto-swarm-skill-{}-{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(dir.join(".gemini/antigravity-cli")).unwrap();
        std::fs::create_dir_all(dir.join(".claude")).unwrap();

        install_skill_in_home(&dir, "1.2.3", false).unwrap();
        let agy_swarm = std::fs::read_to_string(
            dir.join(".gemini/config/skills/auto-swarm/SKILL.md"),
        )
        .unwrap();
        assert!(agy_swarm.contains("managed-by: offdesk-cli v1.2.3"));
        assert!(agy_swarm.contains("Proactive Auto-Swarm"));
        // Claude doesn't have Antigravity's native `swarm` tool so it doesn't get a redundant link.
        assert!(std::fs::symlink_metadata(dir.join(".claude/skills/auto-swarm")).is_err());

        // Deleting only the auto-swarm symlink triggers auto-install repair.
        std::fs::remove_file(dir.join(".gemini/config/skills/auto-swarm")).unwrap();
        assert!(auto_install_skill_in_home(&dir, "1.2.3").unwrap());
        assert!(std::fs::symlink_metadata(dir.join(".gemini/config/skills/auto-swarm")).is_ok());

        // Uninstall cleanly removes both skills and links.
        uninstall_skill_in_home(&dir, false).unwrap();
        assert!(std::fs::symlink_metadata(dir.join(".gemini/config/skills/auto-swarm")).is_err());
        assert!(!dir.join(".agents/skills/auto-swarm").exists());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
