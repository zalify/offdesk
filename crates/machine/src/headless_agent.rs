//! Direct headless stream-JSON runner for Claude Code and Codex CLI.
//!
//! Unlike the npx-wrapped ACP adapters (which cold-start in ~57s), spawning
//! `claude -p --output-format stream-json --verbose --include-partial-messages`
//! and `codex exec --json` directly starts in <1s, uses the user's already-
//! authenticated local CLI, streams token-by-token deltas + tool calls, and
//! persists multi-turn context via `--resume <session_id>` / `exec resume`.
//!
//! Events are normalized into the exact same `AgentEvent` and `MachineToHub`
//! wire protocol used by `acp.rs`.

use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use offdesk_protocol::{
    AgentEvent, AgentKind, AgentSessionStatus, HeadlessSandboxConfig, MachineToHub,
};
use serde_json::Value;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Child;
use tokio::sync::mpsc;

use crate::acp::SessionCommand;

const TOOL_CONTENT_CAP: usize = 8 * 1024;

/// Locate a direct local CLI binary (`claude` or `codex`) if installed and
/// not explicitly overridden via `acp_agents` in `machine.json`.
///
/// `AgentKind::Antigravity` intentionally returns `None` here so standard
/// Antigravity sessions route to the native persistent `agy acp` driver in
/// `acp.rs` instead of spawning one-shot `agy -p` processes.
pub fn resolve_direct_binary(
    overrides: &HashMap<String, Vec<String>>,
    kind: AgentKind,
) -> Option<String> {
    let key = match kind {
        AgentKind::Claude => "claude",
        AgentKind::Codex => "codex",
        AgentKind::Antigravity | AgentKind::Grok | AgentKind::Kimi => return None,
    };
    if overrides.contains_key(key) {
        return None;
    }
    find_binary(key)
}

pub(crate) fn find_binary(name: &str) -> Option<String> {
    #[cfg(windows)]
    {
        let pathext = std::env::var("PATHEXT").ok();
        let path = std::env::var_os("PATH");
        let npm = dirs::data_dir().map(|appdata| appdata.join("npm"));
        let local = dirs::home_dir().map(|home| home.join(".local").join("bin"));
        let extra = std::env::join_paths(npm.into_iter().chain(local)).ok();
        return crate::agent_launch::find_program(name, path.as_deref(), pathext.as_deref())
            .or_else(|| crate::agent_launch::find_program(name, extra.as_deref(), pathext.as_deref()))
            .map(|p| p.to_string_lossy().into_owned());
    }
    #[allow(unreachable_code)]
    if let Some(path) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path) {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate.to_string_lossy().into_owned());
            }
        }
    }
    let home = std::env::var_os("HOME").map(PathBuf::from)?;
    let candidates = [
        home.join(".local/bin").join(name),
        home.join(".npm-global/bin").join(name),
        home.join(".cargo/bin").join(name),
        PathBuf::from("/usr/local/bin").join(name),
        PathBuf::from("/opt/homebrew/bin").join(name),
    ];
    candidates
        .into_iter()
        .find(|p| p.is_file())
        .map(|p| p.to_string_lossy().into_owned())
}

/// A spawn that fails because the working directory is missing reports the
/// same "No such file or directory" as a missing binary; say which it was.
pub(crate) fn spawn_error_message(binary: &str, cwd: &str, err: &std::io::Error) -> String {
    if !std::path::Path::new(cwd).is_dir() {
        format!("working directory not found: {cwd}")
    } else {
        format!("failed to spawn {binary}: {err}")
    }
}

pub struct HeadlessSessionHandle {
    pub cmd_tx: mpsc::Sender<SessionCommand>,
    pub ended: Arc<AtomicBool>,
}

/// Spawn a headless stream-JSON actor for a Claude, Codex, or Antigravity bot session.
#[allow(clippy::too_many_arguments)]
pub fn spawn_headless_session(
    session_id: String,
    agent_kind: AgentKind,
    binary: String,
    cwd: String,
    auto_run: bool,
    resume_session_id: Option<String>,
    requested_model_id: Option<String>,
    initial_seq: u64,
    env_vars: HashMap<String, String>,
    system_prompt_extra: Option<String>,
    sandbox: Option<HeadlessSandboxConfig>,
    outbound: mpsc::Sender<MachineToHub>,
) -> HeadlessSessionHandle {
    let (cmd_tx, cmd_rx) = mpsc::channel::<SessionCommand>(64);
    let ended = Arc::new(AtomicBool::new(false));

    let actor = HeadlessActor {
        session_id,
        agent_kind,
        binary,
        cwd,
        auto_run,
        cli_session_id: resume_session_id,
        model_id: requested_model_id,
        seq: initial_seq,
        env_vars,
        system_prompt_extra,
        sandbox,
        outbound,
        ended: ended.clone(),
    };
    tokio::spawn(actor.run(cmd_rx));

    HeadlessSessionHandle { cmd_tx, ended }
}

struct HeadlessActor {
    session_id: String,
    agent_kind: AgentKind,
    binary: String,
    cwd: String,
    auto_run: bool,
    cli_session_id: Option<String>,
    model_id: Option<String>,
    seq: u64,
    env_vars: HashMap<String, String>,
    system_prompt_extra: Option<String>,
    sandbox: Option<HeadlessSandboxConfig>,
    outbound: mpsc::Sender<MachineToHub>,
    ended: Arc<AtomicBool>,
}

impl HeadlessActor {
    async fn run(mut self, mut cmd_rx: mpsc::Receiver<SessionCommand>) {
        // Ready immediately — no 57s npx handshake!
        self.send_update(
            Some(AgentSessionStatus::Idle),
            self.cli_session_id.clone(),
            self.model_id.clone(),
        )
        .await;

        while let Some(cmd) = cmd_rx.recv().await {
            match cmd {
                SessionCommand::Prompt {
                    text,
                    system_prompt_delta,
                } => {
                    let killed = self.run_turn(text, system_prompt_delta, &mut cmd_rx).await;
                    if killed {
                        break;
                    }
                }
                SessionCommand::SetModel { model_id } => {
                    self.model_id = Some(model_id.clone());
                    self.send_update(None, None, Some(model_id)).await;
                }
                SessionCommand::Answer { .. } | SessionCommand::Cancel => {
                    // Nothing running right now.
                }
                SessionCommand::Kill | SessionCommand::Detach => {
                    break;
                }
            }
        }

        self.ended.store(true, Ordering::Release);
        let _ = self
            .outbound
            .send(MachineToHub::AgentSessionExited {
                session_id: self.session_id.clone(),
                reason: "session closed".to_string(),
            })
            .await;
    }

    /// Execute one prompt turn. Returns `true` if the session was killed.
    async fn run_turn(
        &mut self,
        prompt: String,
        system_prompt_delta: Option<String>,
        cmd_rx: &mut mpsc::Receiver<SessionCommand>,
    ) -> bool {
        self.emit(AgentEvent::UserMessage {
            text: prompt.clone(),
        })
        .await;
        self.send_update(Some(AgentSessionStatus::Working), None, None)
            .await;

        // For sandboxed headless turns, acquire a slot from the global
        // concurrency semaphore before spawning (released automatically on
        // return/cancel/kill).
        let _turn_permit = if self.sandbox.is_some() {
            let sem = crate::bwrap_sandbox::headless_turn_semaphore().clone();
            let acquire = sem.acquire_owned();
            tokio::pin!(acquire);
            loop {
                tokio::select! {
                    permit = &mut acquire => {
                        match permit {
                            Ok(p) => break Some(p),
                            Err(_) => {
                                self.emit(AgentEvent::Error {
                                    message: "headless concurrency semaphore closed".to_string(),
                                })
                                .await;
                                self.emit(AgentEvent::TurnEnded {
                                    stop_reason: "error".to_string(),
                                })
                                .await;
                                self.send_update(Some(AgentSessionStatus::Idle), None, None)
                                    .await;
                                return false;
                            }
                        }
                    }
                    maybe_cmd = cmd_rx.recv() => {
                        match maybe_cmd {
                            Some(SessionCommand::Cancel) => {
                                self.emit(AgentEvent::TurnEnded {
                                    stop_reason: "cancelled".to_string(),
                                })
                                .await;
                                self.send_update(Some(AgentSessionStatus::Idle), None, None)
                                    .await;
                                return false;
                            }
                            Some(SessionCommand::Kill | SessionCommand::Detach) | None => {
                                return true;
                            }
                            Some(SessionCommand::SetModel { model_id }) => {
                                self.model_id = Some(model_id.clone());
                                self.send_update(None, None, Some(model_id)).await;
                            }
                            Some(SessionCommand::Prompt { .. }) | Some(SessionCommand::Answer { .. }) => {}
                        }
                    }
                }
            }
        } else {
            None
        };

        let mut cmd = match self.build_command(&prompt, system_prompt_delta.as_deref()) {
            Ok(cmd) => cmd,
            Err(message) => {
                self.emit(AgentEvent::Error { message }).await;
                self.emit(AgentEvent::TurnEnded {
                    stop_reason: "error".to_string(),
                })
                .await;
                self.send_update(Some(AgentSessionStatus::Idle), None, None)
                    .await;
                return false;
            }
        };
        let mut child: Child = match cmd.spawn() {
            Ok(child) => child,
            Err(err) => {
                self.emit(AgentEvent::Error {
                    message: spawn_error_message(&self.binary, &self.cwd, &err),
                })
                .await;
                self.emit(AgentEvent::TurnEnded {
                    stop_reason: "error".to_string(),
                })
                .await;
                self.send_update(Some(AgentSessionStatus::Idle), None, None)
                    .await;
                return false;
            }
        };

        let stdout = child.stdout.take().expect("stdout was piped");
        let stderr = child.stderr.take().expect("stderr was piped");

        let (line_tx, mut line_rx) = mpsc::channel::<Option<String>>(256);
        tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if line_tx.send(Some(line)).await.is_err() {
                    return;
                }
            }
            let _ = line_tx.send(None).await;
        });

        let stderr_task = tokio::spawn(async move {
            let mut buf = String::new();
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if buf.len() < 4096 {
                    if !buf.is_empty() {
                        buf.push('\n');
                    }
                    buf.push_str(&line);
                }
            }
            buf
        });

        let mut state = TurnParseState::default();
        let mut cancelled = false;
        let mut killed = false;

        loop {
            tokio::select! {
                maybe_line = line_rx.recv() => {
                    match maybe_line {
                        Some(Some(line)) => {
                            self.handle_ndjson_line(&line, &mut state).await;
                        }
                        Some(None) | None => break,
                    }
                }
                maybe_cmd = cmd_rx.recv() => {
                    match maybe_cmd {
                        Some(SessionCommand::Cancel) => {
                            cancelled = true;
                            let _ = child.kill().await;
                            break;
                        }
                        Some(SessionCommand::Kill | SessionCommand::Detach) | None => {
                            killed = true;
                            let _ = child.kill().await;
                            break;
                        }
                        Some(SessionCommand::SetModel { model_id }) => {
                            self.model_id = Some(model_id.clone());
                            self.send_update(None, None, Some(model_id)).await;
                        }
                        Some(SessionCommand::Prompt { .. }) | Some(SessionCommand::Answer { .. }) => {
                            // Ignore overlapping prompts while a turn is active.
                        }
                    }
                }
            }
        }

        let exit_status = child.wait().await.ok();
        let stderr_text = stderr_task.await.unwrap_or_default();

        if killed {
            return true;
        }

        if cancelled {
            self.emit(AgentEvent::TurnEnded {
                stop_reason: "cancelled".to_string(),
            })
            .await;
            self.send_update(Some(AgentSessionStatus::Idle), None, None)
                .await;
            return false;
        }

        if !state.saw_turn_end {
            let failed = exit_status.map(|s| !s.success()).unwrap_or(false);
            if failed {
                let msg = if stderr_text.trim().is_empty() {
                    format!(
                        "{} exited with status {:?}",
                        self.binary,
                        exit_status.and_then(|s| s.code())
                    )
                } else {
                    stderr_text.trim().to_string()
                };
                self.emit(AgentEvent::Error { message: msg }).await;
            }
            self.emit(AgentEvent::TurnEnded {
                stop_reason: if failed { "error" } else { "end_turn" }.to_string(),
            })
            .await;
        }

        self.send_update(Some(AgentSessionStatus::Idle), None, None)
            .await;
        false
    }

    fn build_command(
        &self,
        prompt: &str,
        system_prompt_delta: Option<&str>,
    ) -> Result<tokio::process::Command, String> {
        if self.agent_kind == AgentKind::Antigravity {
            if let Some(ref sandbox_cfg) = self.sandbox {
                if sandbox_cfg.use_bwrap {
                    let host_home = dirs::home_dir()
                        .ok_or_else(|| "cannot determine host HOME directory for sandbox".to_string())?;
                    // Prepare right before every spawn so host OAuth tokens are always fresh.
                    let prepared =
                        crate::bwrap_sandbox::prepare_member_sandbox(sandbox_cfg, &host_home)?;
                    let is_first_turn = self.cli_session_id.is_none();
                    let sandbox_rules = crate::bwrap_sandbox::load_sandbox_rules(&prepared);
                    let final_prompt = compose_antigravity_prompt(
                        prompt,
                        is_first_turn,
                        self.system_prompt_extra.as_deref(),
                        system_prompt_delta,
                        sandbox_rules.as_deref(),
                    );

                    let mut agy_args = vec![
                        "--no-server".to_string(),
                        "--output-format".to_string(),
                        "stream-json".to_string(),
                        "--dangerously-skip-permissions".to_string(),
                        "--settings".to_string(),
                        prepared.sandbox_settings_path.to_string_lossy().into_owned(),
                    ];
                    for ro_dir in &prepared.readonly_dirs {
                        if ro_dir.exists() {
                            agy_args.push("--add-dir".to_string());
                            agy_args.push(ro_dir.to_string_lossy().into_owned());
                        }
                    }
                    if let Some(ref sid) = self.cli_session_id {
                        agy_args.push("--resume".to_string());
                        agy_args.push(sid.clone());
                    }
                    if let Some(ref model) = self.model_id {
                        agy_args.push("--model".to_string());
                        agy_args.push(model.clone());
                    }
                    agy_args.push("-p".to_string());
                    agy_args.push(final_prompt);

                    let mut extra_env = self.env_vars.clone();
                    extra_env.insert(
                        "OFFDESK_BOT_SESSION_ID".to_string(),
                        self.session_id.clone(),
                    );

                    return crate::bwrap_sandbox::build_bwrap_command(
                        &prepared,
                        &self.binary,
                        &agy_args,
                        &extra_env,
                    );
                }
            }
        }

        let mut cmd = crate::agent_launch::agent_command(&self.binary);
        cmd.current_dir(&self.cwd)
            .env_remove("CLAUDECODE")
            .env_remove("CLAUDE_CODE_ENTRYPOINT")
            .env("OFFDESK_BOT_SESSION_ID", &self.session_id)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        let is_read_only =
            crate::bwrap_sandbox::is_read_only_capability_profile(&self.env_vars);
        if is_read_only {
            cmd.env_remove("OFFDESK_SANDBOX_CUSTOMER_ID")
                .env_remove("OFFDESK_CUSTOMER_ACCESS_TOKEN");
        }
        for (k, v) in &self.env_vars {
            if is_read_only && crate::bwrap_sandbox::is_stripped_in_read_only_profile(k) {
                continue;
            }
            cmd.env(k, v);
        }

        match self.agent_kind {
            AgentKind::Claude => {
                cmd.args([
                    "-p",
                    "--output-format",
                    "stream-json",
                    "--verbose",
                    "--include-partial-messages",
                ]);
                if self.auto_run {
                    cmd.args(["--permission-mode", "bypassPermissions"]);
                }
                if let Some(ref sid) = self.cli_session_id {
                    cmd.args(["--resume", sid]);
                } else {
                    let mut sys = String::from(
                        "You are an Offdesk Bot (a headless orchestrator, not bound to a single terminal). \
                         You may dispatch sub-agents natively or spawn/coordinate worker terminals via `offdesk` CLI \
                         (`offdesk open`, `offdesk msg send/post`, `offdesk artifact`, `offdesk task`, `offdesk memo`, `offdesk note`). \
                         For UI screens, wireframes, mockups, or several screens or options to compare, make a design canvas: \
                         write one plain self-contained `.html` file per screen in a folder (inline CSS, no scripts, \
                         `<meta name=\"canvas-size\" content=\"390x844\">` for its size) and push the folder with \
                         `offdesk artifact push ./folder --title \"Title\"`. \
                         For one thing to use (a small tool, a clickable prototype, an explainer or playground), write a \
                         self-contained HTML file (inline CSS + vanilla JS, zero external CDN dependencies; call \
                         `window.offdesk.sendPrompt(\"...\")` on interactive buttons/choices to send selections back) \
                         and push it as a page with `offdesk artifact push ./file.html --title \"Title\"` \
                         (re-run with the same title or `--id` to iterate v2/v3, `artifact watch ./file.html` for live reload, \
                         `artifact open <id>`, `artifact share <id>` for a live public URL only when asked). \
                         For actionable follow-up tasks/reminders for the user use `offdesk task` \
                         (`todo add \"text @today !1 #tag\"`, `todo today`, `todo inbox`, `todo done <id>`, `todo from-note <id>`); \
                         for quick flomo-style notes/memos use `offdesk memo \"text #topic/sub\"` (or `offdesk note add`); \
                         for titled long-form reports use `offdesk note write --title \"Title\"` (or `-f <file>`; `draft` is an alias); \
                         you can also `note append`, `note ls`, `note search`, `note stats`. \
                         Notes support rich embeds: local images (`![alt](/abs/path.png)` or `file://<machine_id>/abs/path.png` via `offdesk fetch --plain`), \
                         Mermaid diagrams (```mermaid```), vector/chart artifacts (```svg``` / ```html```), and inline databases \
                         (`offdesk db create ... --in-note <note-id>` or a ```database\\n<id>\\n``` fence inside the Note). \
                         Notes, memos, and todos can be tagged with `--tag topic/sub` (or inline `#topic/sub`) \
                         so the user can find them by topic. \
                         For structured multi-row datasets with custom columns (comparison tables, bug matrices, CSVs — \
                         not personal checklists or logs) use `offdesk db`: `db create <name> --col Status:select=todo,done [--in-note <note-id>]`, \
                         `db add <db> <title> --set Status=todo`, `db query <db> --where Status=todo`, \
                         `db update`, `db import`; run `offdesk db --help` for details. \
                         `offdesk note share <note>` / `offdesk db share <db>` return a public read-only URL \
                         for showing results to people outside Offdesk — only use it when the user asked for \
                         a shareable/public link.",
                    );
                    let mut secret_keys: Vec<&str> = self
                        .env_vars
                        .keys()
                        .map(String::as_str)
                        .filter(|k| !crate::bwrap_sandbox::is_non_secret_sandbox_env(k))
                        .collect();
                    if !secret_keys.is_empty() {
                        secret_keys.sort_unstable();
                        sys.push_str(&format!(
                            " Scoped Vault credentials are pre-injected in your environment as: {}. \
                             Use them via `$VAR` without printing raw secret values.",
                            secret_keys.join(", ")
                        ));
                    }
                    if let Some(extra) = self
                        .system_prompt_extra
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                    {
                        sys.push_str("\n\n");
                        sys.push_str(extra);
                    }
                    cmd.args(["--append-system-prompt", &sys]);
                }
                if let Some(ref model) = self.model_id {
                    cmd.args(["--model", model]);
                }
                cmd.arg(prompt);
            }
            AgentKind::Codex => {
                cmd.arg("exec");
                let is_first_turn = self.cli_session_id.is_none();
                if let Some(ref thread_id) = self.cli_session_id {
                    cmd.args(["resume", thread_id]);
                }
                cmd.args(["--json", "--skip-git-repo-check"]);
                if self.auto_run {
                    cmd.arg("--full-auto");
                }
                if let Some(ref model) = self.model_id {
                    cmd.args(["-m", model]);
                }
                let final_prompt = compose_codex_prompt(
                    prompt,
                    is_first_turn,
                    self.system_prompt_extra.as_deref(),
                );
                cmd.arg(final_prompt);
            }
            AgentKind::Antigravity => {
                let is_first_turn = self.cli_session_id.is_none();
                cmd.args(["--output-format", "stream-json"]);
                if self.auto_run {
                    cmd.arg("--dangerously-skip-permissions");
                }
                if let Some(ref sid) = self.cli_session_id {
                    cmd.args(["--resume", sid]);
                }
                if let Some(ref model) = self.model_id {
                    cmd.args(["--model", model]);
                }
                let final_prompt = compose_antigravity_prompt(
                    prompt,
                    is_first_turn,
                    self.system_prompt_extra.as_deref(),
                    system_prompt_delta,
                    None,
                );
                cmd.args(["-p", &final_prompt]);
            }
            _ => {
                cmd.arg(prompt);
            }
        }
        Ok(cmd)
    }

    async fn handle_ndjson_line(&mut self, line: &str, state: &mut TurnParseState) {
        let trimmed = line.trim();
        if trimmed.is_empty() || !trimmed.starts_with('{') {
            return;
        }
        let Ok(value) = serde_json::from_str::<Value>(trimmed) else {
            return;
        };

        let parsed = match self.agent_kind {
            AgentKind::Claude => parse_claude_event(&value, state),
            AgentKind::Codex => parse_codex_event(&value, state),
            AgentKind::Antigravity => parse_antigravity_event(&value, state),
            _ => ParsedLine::default(),
        };

        if let Some(new_sid) = parsed.session_id {
            if self.cli_session_id.as_deref() != Some(new_sid.as_str()) {
                self.cli_session_id = Some(new_sid.clone());
                self.send_update(None, Some(new_sid), parsed.model_id.clone())
                    .await;
            } else if let Some(model) = parsed.model_id {
                if self.model_id.as_deref() != Some(model.as_str()) {
                    self.model_id = Some(model.clone());
                    self.send_update(None, None, Some(model)).await;
                }
            }
        } else if let Some(model) = parsed.model_id {
            if self.model_id.as_deref() != Some(model.as_str()) {
                self.model_id = Some(model.clone());
                self.send_update(None, None, Some(model)).await;
            }
        }

        for event in parsed.events {
            if matches!(event, AgentEvent::TurnEnded { .. }) {
                state.saw_turn_end = true;
            }
            self.emit(event).await;
        }
    }

    fn redact(&self, mut text: String) -> String {
        for (name, secret) in &self.env_vars {
            if crate::bwrap_sandbox::is_non_secret_sandbox_env(name.as_str()) {
                continue;
            }
            if secret.len() >= 8 && text.contains(secret.as_str()) {
                text = text.replace(secret.as_str(), &format!("[REDACTED:{name}]"));
            }
        }
        text
    }

    async fn emit(&mut self, event: AgentEvent) {
        let event = match event {
            AgentEvent::AgentMessageChunk { text } => AgentEvent::AgentMessageChunk {
                text: self.redact(text),
            },
            AgentEvent::ThoughtChunk { text } => AgentEvent::ThoughtChunk {
                text: self.redact(text),
            },
            AgentEvent::ToolCallUpdate {
                tool_call_id,
                status,
                content,
            } => AgentEvent::ToolCallUpdate {
                tool_call_id,
                status,
                content: content.map(|c| self.redact(c)),
            },
            AgentEvent::Error { message } => AgentEvent::Error {
                message: self.redact(message),
            },
            other => other,
        };
        self.seq += 1;
        let _ = self
            .outbound
            .send(MachineToHub::AgentSessionEvent {
                session_id: self.session_id.clone(),
                seq: self.seq,
                event,
            })
            .await;
    }

    async fn send_update(
        &self,
        status: Option<AgentSessionStatus>,
        acp_session_id: Option<String>,
        current_model_id: Option<String>,
    ) {
        let _ = self
            .outbound
            .send(MachineToHub::AgentSessionUpdate {
                session_id: self.session_id.clone(),
                status,
                title: None,
                acp_session_id,
                available_models: None,
                current_model_id,
            })
            .await;
    }
}

#[derive(Default)]
struct TurnParseState {
    saw_stream_text: bool,
    saw_turn_end: bool,
}

#[derive(Default)]
struct ParsedLine {
    session_id: Option<String>,
    model_id: Option<String>,
    events: Vec<AgentEvent>,
}

fn truncate_cap(s: &str, max: usize) -> String {
    if s.len() <= max {
        return s.to_string();
    }
    let mut end = max;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}…", &s[..end])
}

/// Parse one NDJSON line from `claude -p --output-format stream-json --verbose --include-partial-messages`.
fn parse_claude_event(value: &Value, state: &mut TurnParseState) -> ParsedLine {
    let mut out = ParsedLine::default();
    let kind = value.get("type").and_then(Value::as_str).unwrap_or("");

    if let Some(sid) = value.get("session_id").and_then(Value::as_str) {
        if !sid.is_empty() {
            out.session_id = Some(sid.to_string());
        }
    }

    match kind {
        "system" => {
            if value.get("subtype").and_then(Value::as_str) == Some("init") {
                if let Some(model) = value.get("model").and_then(Value::as_str) {
                    if !model.is_empty() {
                        out.model_id = Some(model.to_string());
                    }
                }
            }
        }
        "stream_event" => {
            let Some(ev) = value.get("event") else {
                return out;
            };
            let ev_type = ev.get("type").and_then(Value::as_str).unwrap_or("");
            match ev_type {
                "content_block_start" => {
                    if let Some(block) = ev.get("content_block") {
                        if block.get("type").and_then(Value::as_str) == Some("tool_use") {
                            let id = block
                                .get("id")
                                .and_then(Value::as_str)
                                .unwrap_or("tool")
                                .to_string();
                            let name = block
                                .get("name")
                                .and_then(Value::as_str)
                                .unwrap_or("Tool")
                                .to_string();
                            out.events.push(AgentEvent::ToolCall {
                                tool_call_id: id,
                                title: name,
                                kind: Some("tool".to_string()),
                                status: "running".to_string(),
                            });
                        }
                    }
                }
                "content_block_delta" => {
                    if let Some(delta) = ev.get("delta") {
                        match delta.get("type").and_then(Value::as_str) {
                            Some("text_delta") => {
                                if let Some(text) = delta.get("text").and_then(Value::as_str) {
                                    if !text.is_empty() {
                                        state.saw_stream_text = true;
                                        out.events.push(AgentEvent::AgentMessageChunk {
                                            text: text.to_string(),
                                        });
                                    }
                                }
                            }
                            Some("thinking_delta") => {
                                if let Some(text) = delta.get("thinking").and_then(Value::as_str) {
                                    if !text.is_empty() {
                                        out.events.push(AgentEvent::ThoughtChunk {
                                            text: text.to_string(),
                                        });
                                    }
                                }
                            }
                            _ => {}
                        }
                    }
                }
                _ => {}
            }
        }
        "assistant" => {
            // If partial streaming wasn't emitted for this turn, fall back to the
            // complete assistant message content blocks.
            if !state.saw_stream_text {
                if let Some(blocks) = value
                    .get("message")
                    .and_then(|m| m.get("content"))
                    .and_then(Value::as_array)
                {
                    for block in blocks {
                        match block.get("type").and_then(Value::as_str) {
                            Some("text") => {
                                if let Some(text) = block.get("text").and_then(Value::as_str) {
                                    if !text.is_empty() {
                                        out.events.push(AgentEvent::AgentMessageChunk {
                                            text: text.to_string(),
                                        });
                                    }
                                }
                            }
                            Some("tool_use") => {
                                let id = block
                                    .get("id")
                                    .and_then(Value::as_str)
                                    .unwrap_or("tool")
                                    .to_string();
                                let name = block
                                    .get("name")
                                    .and_then(Value::as_str)
                                    .unwrap_or("Tool")
                                    .to_string();
                                out.events.push(AgentEvent::ToolCall {
                                    tool_call_id: id,
                                    title: name,
                                    kind: Some("tool".to_string()),
                                    status: "running".to_string(),
                                });
                            }
                            _ => {}
                        }
                    }
                }
            }
            // Reset per-message flag so a second assistant turn after tool_use
            // still falls back cleanly if needed.
            state.saw_stream_text = false;
        }
        "user" => {
            // Claude emits tool_result blocks inside `type: "user"` messages.
            if let Some(blocks) = value
                .get("message")
                .and_then(|m| m.get("content"))
                .and_then(Value::as_array)
            {
                for block in blocks {
                    if block.get("type").and_then(Value::as_str) == Some("tool_result") {
                        let tool_call_id = block
                            .get("tool_use_id")
                            .and_then(Value::as_str)
                            .unwrap_or("tool")
                            .to_string();
                        let is_error = block
                            .get("is_error")
                            .and_then(Value::as_bool)
                            .unwrap_or(false);
                        let content = extract_tool_result_text(block.get("content"))
                            .map(|s| truncate_cap(&s, TOOL_CONTENT_CAP));
                        out.events.push(AgentEvent::ToolCallUpdate {
                            tool_call_id,
                            status: Some(if is_error { "error" } else { "completed" }.to_string()),
                            content,
                        });
                    }
                }
            }
        }
        "result" => {
            let is_error = value
                .get("is_error")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            if is_error {
                let message = value
                    .get("result")
                    .and_then(Value::as_str)
                    .unwrap_or("Claude returned an error")
                    .to_string();
                out.events.push(AgentEvent::Error { message });
            }
            let stop_reason = value
                .get("stop_reason")
                .and_then(Value::as_str)
                .unwrap_or(if is_error { "error" } else { "end_turn" })
                .to_string();
            out.events.push(AgentEvent::TurnEnded { stop_reason });
        }
        _ => {}
    }

    out
}

fn extract_tool_result_text(content: Option<&Value>) -> Option<String> {
    let val = content?;
    if let Some(s) = val.as_str() {
        return Some(s.to_string());
    }
    if let Some(arr) = val.as_array() {
        let joined: Vec<&str> = arr
            .iter()
            .filter_map(|item| item.get("text").and_then(Value::as_str))
            .collect();
        if !joined.is_empty() {
            return Some(joined.join("\n"));
        }
    }
    None
}

/// Parse one NDJSON line from `codex exec --json`.
fn parse_codex_event(value: &Value, _state: &mut TurnParseState) -> ParsedLine {
    let mut out = ParsedLine::default();
    let kind = value.get("type").and_then(Value::as_str).unwrap_or("");

    match kind {
        "thread.started" => {
            if let Some(tid) = value.get("thread_id").and_then(Value::as_str) {
                if !tid.is_empty() {
                    out.session_id = Some(tid.to_string());
                }
            }
        }
        "item.started" => {
            if let Some(item) = value.get("item") {
                let item_type = item.get("type").and_then(Value::as_str).unwrap_or("");
                let id = item
                    .get("id")
                    .and_then(Value::as_str)
                    .unwrap_or("item")
                    .to_string();
                match item_type {
                    "command_execution" => {
                        let cmd = item
                            .get("command")
                            .and_then(Value::as_str)
                            .unwrap_or("shell");
                        out.events.push(AgentEvent::ToolCall {
                            tool_call_id: id,
                            title: format!("Bash: {}", truncate_cap(cmd, 80)),
                            kind: Some("command".to_string()),
                            status: "running".to_string(),
                        });
                    }
                    "mcp_tool_call" => {
                        let tool = item
                            .get("tool")
                            .and_then(Value::as_str)
                            .unwrap_or("mcp");
                        out.events.push(AgentEvent::ToolCall {
                            tool_call_id: id,
                            title: tool.to_string(),
                            kind: Some("mcp".to_string()),
                            status: "running".to_string(),
                        });
                    }
                    _ => {}
                }
            }
        }
        "item.completed" => {
            if let Some(item) = value.get("item") {
                let item_type = item.get("type").and_then(Value::as_str).unwrap_or("");
                let id = item
                    .get("id")
                    .and_then(Value::as_str)
                    .unwrap_or("item")
                    .to_string();
                match item_type {
                    "agent_message" => {
                        if let Some(text) = item.get("text").and_then(Value::as_str) {
                            if !text.is_empty() {
                                out.events.push(AgentEvent::AgentMessageChunk {
                                    text: text.to_string(),
                                });
                            }
                        }
                    }
                    "reasoning" => {
                        if let Some(text) = item.get("text").and_then(Value::as_str) {
                            if !text.is_empty() {
                                out.events.push(AgentEvent::ThoughtChunk {
                                    text: text.to_string(),
                                });
                            }
                        }
                    }
                    "command_execution" => {
                        let output = item
                            .get("aggregated_output")
                            .and_then(Value::as_str)
                            .map(|s| truncate_cap(s, TOOL_CONTENT_CAP));
                        let exit_code = item.get("exit_code").and_then(Value::as_i64).unwrap_or(0);
                        out.events.push(AgentEvent::ToolCallUpdate {
                            tool_call_id: id,
                            status: Some(
                                if exit_code == 0 { "completed" } else { "error" }.to_string(),
                            ),
                            content: output,
                        });
                    }
                    "file_change" => {
                        out.events.push(AgentEvent::ToolCall {
                            tool_call_id: id,
                            title: "File change".to_string(),
                            kind: Some("edit".to_string()),
                            status: "completed".to_string(),
                        });
                    }
                    _ => {}
                }
            }
        }
        "turn.completed" => {
            out.events.push(AgentEvent::TurnEnded {
                stop_reason: "end_turn".to_string(),
            });
        }
        "turn.failed" => {
            let msg = value
                .get("error")
                .and_then(|e| e.get("message"))
                .and_then(Value::as_str)
                .unwrap_or("Codex turn failed")
                .to_string();
            out.events.push(AgentEvent::Error { message: msg });
            out.events.push(AgentEvent::TurnEnded {
                stop_reason: "error".to_string(),
            });
        }
        _ => {}
    }

    out
}

/// Parse one NDJSON line emitted by `agy --output-format stream-json -p ...`.
fn parse_antigravity_event(value: &Value, state: &mut TurnParseState) -> ParsedLine {
    let mut out = ParsedLine::default();
    let kind = value.get("event").and_then(Value::as_str).unwrap_or("");

    match kind {
        "init" => {
            if let Some(cid) = value.get("conversation_id").and_then(Value::as_str) {
                if !cid.is_empty() {
                    out.session_id = Some(cid.to_string());
                }
            }
        }
        "step_update" => {
            if let Some(step) = value.get("step_update") {
                if let Some(cid) = step.get("conversation_id").and_then(Value::as_str) {
                    if !cid.is_empty() {
                        out.session_id = Some(cid.to_string());
                    }
                }
                let step_type = step.get("step_type").and_then(Value::as_str).unwrap_or("");
                let step_state = step.get("state").and_then(Value::as_str).unwrap_or("");
                let step_index = step.get("step_index").and_then(Value::as_u64).unwrap_or(0);
                let text_delta = step.get("text_delta").and_then(Value::as_str).unwrap_or("");

                match step_type {
                    "agent_response" => {
                        if !text_delta.is_empty() {
                            state.saw_stream_text = true;
                            out.events.push(AgentEvent::AgentMessageChunk {
                                text: text_delta.to_string(),
                            });
                        }
                    }
                    "thought" | "thinking" => {
                        if !text_delta.is_empty() {
                            out.events.push(AgentEvent::ThoughtChunk {
                                text: text_delta.to_string(),
                            });
                        }
                    }
                    "user_input" | "error_message" | "" => {}
                    other => {
                        let call_id = format!("agy-step-{step_index}");
                        let tool_info = step.get("tool_info");
                        let tool_name = step
                            .get("tool_name")
                            .and_then(Value::as_str)
                            .or_else(|| {
                                tool_info
                                    .and_then(|ti| ti.get("name"))
                                    .and_then(Value::as_str)
                            })
                            .unwrap_or(other);
                        let params = tool_info.and_then(|ti| ti.get("parameters"));
                        let summary = params.and_then(|p| {
                            p.get("toolSummary")
                                .or_else(|| p.get("CommandLine"))
                                .or_else(|| p.get("Path"))
                                .or_else(|| p.get("AbsolutePath"))
                                .or_else(|| p.get("query"))
                                .or_else(|| p.get("Query"))
                                .or_else(|| p.get("Url"))
                                .and_then(Value::as_str)
                        });
                        let title = match summary {
                            Some(s) if !s.trim().is_empty() => {
                                let clean = s.lines().next().unwrap_or(s).trim();
                                let clipped = truncate_cap(clean, 120);
                                format!("{tool_name}: {clipped}")
                            }
                            _ => tool_name.to_string(),
                        };
                        let output_text = tool_info
                            .and_then(|ti| ti.get("output"))
                            .and_then(Value::as_str)
                            .filter(|s| !s.is_empty())
                            .or_else(|| (!text_delta.is_empty()).then_some(text_delta));
                        if step_state == "DONE" {
                            out.events.push(AgentEvent::ToolCallUpdate {
                                tool_call_id: call_id,
                                status: Some("completed".to_string()),
                                content: output_text
                                    .map(|s| truncate_cap(s, TOOL_CONTENT_CAP)),
                            });
                        } else if step_state == "ACTIVE" || step_state == "PENDING" {
                            out.events.push(AgentEvent::ToolCall {
                                tool_call_id: call_id,
                                title,
                                kind: Some(tool_name.to_string()),
                                status: "running".to_string(),
                            });
                        }
                    }
                }
            }
        }
        "result" => {
            let res = value.get("result").unwrap_or(value);
            if let Some(cid) = res
                .get("conversation_id")
                .or_else(|| value.get("conversation_id"))
                .and_then(Value::as_str)
            {
                if !cid.is_empty() {
                    out.session_id = Some(cid.to_string());
                }
            }
            let status = res.get("status").and_then(Value::as_str).unwrap_or("SUCCESS");
            let is_error = status != "SUCCESS"
                && !status.eq_ignore_ascii_case("ok")
                && !status.eq_ignore_ascii_case("completed");
            if !state.saw_stream_text {
                if let Some(resp) = res.get("response").and_then(Value::as_str) {
                    if !resp.trim().is_empty() {
                        out.events.push(AgentEvent::AgentMessageChunk {
                            text: resp.to_string(),
                        });
                    }
                }
            }
            if is_error {
                let err_msg = res
                    .get("error")
                    .and_then(Value::as_str)
                    .unwrap_or("Antigravity turn failed");
                out.events.push(AgentEvent::Error {
                    message: err_msg.to_string(),
                });
                out.events.push(AgentEvent::TurnEnded {
                    stop_reason: "error".to_string(),
                });
            } else {
                out.events.push(AgentEvent::TurnEnded {
                    stop_reason: "end_turn".to_string(),
                });
            }
        }
        "turn_ended" => {
            if let Some(cid) = value.get("conversation_id").and_then(Value::as_str) {
                if !cid.is_empty() {
                    out.session_id = Some(cid.to_string());
                }
            }
            let stop_reason = value
                .get("stop_reason")
                .and_then(Value::as_str)
                .unwrap_or("end_turn")
                .to_string();
            out.events.push(AgentEvent::TurnEnded { stop_reason });
        }
        "error" => {
            let err_msg = value
                .get("error")
                .or_else(|| value.get("message"))
                .and_then(Value::as_str)
                .unwrap_or("Antigravity turn failed");
            out.events.push(AgentEvent::Error {
                message: err_msg.to_string(),
            });
            out.events.push(AgentEvent::TurnEnded {
                stop_reason: "error".to_string(),
            });
        }
        _ => {}
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_real_antigravity_stream_json_sequence() {
        let mut state = TurnParseState::default();

        let init = parse_antigravity_event(
            &json!({
                "event": "init",
                "conversation_id": "78d54455-2082-41aa-aba9-6ed0511b2dd7",
                "init": { "cwd": "/tmp" }
            }),
            &mut state,
        );
        assert_eq!(
            init.session_id.as_deref(),
            Some("78d54455-2082-41aa-aba9-6ed0511b2dd7")
        );

        let delta = parse_antigravity_event(
            &json!({
                "event": "step_update",
                "step_update": {
                    "conversation_id": "78d54455-2082-41aa-aba9-6ed0511b2dd7",
                    "step_index": 2,
                    "state": "ACTIVE",
                    "step_type": "agent_response",
                    "text_delta": "OK"
                }
            }),
            &mut state,
        );
        assert_eq!(
            delta.events,
            vec![AgentEvent::AgentMessageChunk {
                text: "OK".to_string()
            }]
        );

        let result = parse_antigravity_event(
            &json!({
                "event": "result",
                "result": {
                    "conversation_id": "78d54455-2082-41aa-aba9-6ed0511b2dd7",
                    "status": "SUCCESS",
                    "response": "OK\n"
                }
            }),
            &mut state,
        );
        // Should not duplicate already-streamed delta
        assert_eq!(
            result.events,
            vec![AgentEvent::TurnEnded {
                stop_reason: "end_turn".to_string()
            }]
        );
    }

    #[test]
    fn parses_real_claude_stream_json_sequence() {
        let mut state = TurnParseState::default();

        let init = parse_claude_event(
            &json!({
                "type": "system",
                "subtype": "init",
                "session_id": "ff17eed8-ab8d-4bc5-849a-29145fef5694",
                "model": "claude-sonnet-4-6"
            }),
            &mut state,
        );
        assert_eq!(
            init.session_id.as_deref(),
            Some("ff17eed8-ab8d-4bc5-849a-29145fef5694")
        );
        assert_eq!(init.model_id.as_deref(), Some("claude-sonnet-4-6"));

        let delta = parse_claude_event(
            &json!({
                "type": "stream_event",
                "event": {
                    "type": "content_block_delta",
                    "index": 0,
                    "delta": { "type": "text_delta", "text": "PONG" }
                }
            }),
            &mut state,
        );
        assert_eq!(
            delta.events,
            vec![AgentEvent::AgentMessageChunk {
                text: "PONG".to_string()
            }]
        );

        // Complete assistant message should NOT duplicate already-streamed text
        let assistant = parse_claude_event(
            &json!({
                "type": "assistant",
                "message": { "content": [{ "type": "text", "text": "PONG" }] }
            }),
            &mut state,
        );
        assert!(assistant.events.is_empty());

        let result = parse_claude_event(
            &json!({
                "type": "result",
                "is_error": false,
                "stop_reason": "end_turn",
                "result": "PONG"
            }),
            &mut state,
        );
        assert_eq!(
            result.events,
            vec![AgentEvent::TurnEnded {
                stop_reason: "end_turn".to_string()
            }]
        );
    }

    #[test]
    fn parses_real_codex_json_sequence() {
        let mut state = TurnParseState::default();

        let started = parse_codex_event(
            &json!({
                "type": "thread.started",
                "thread_id": "01a21147-0141-7800-af50-fcc0b526549a"
            }),
            &mut state,
        );
        assert_eq!(
            started.session_id.as_deref(),
            Some("01a21147-0141-7800-af50-fcc0b526549a")
        );

        let msg = parse_codex_event(
            &json!({
                "type": "item.completed",
                "item": { "id": "item_4", "type": "agent_message", "text": "PONG" }
            }),
            &mut state,
        );
        assert_eq!(
            msg.events,
            vec![AgentEvent::AgentMessageChunk {
                text: "PONG".to_string()
            }]
        );

        let done = parse_codex_event(&json!({ "type": "turn.completed" }), &mut state);
        assert_eq!(
            done.events,
            vec![AgentEvent::TurnEnded {
                stop_reason: "end_turn".to_string()
            }]
        );
    }

    #[test]
    fn codex_prompt_injects_extra_only_on_first_turn() {
        let first = compose_codex_prompt("hello", true, Some("## SOUL.md\nBe helpful."));
        assert!(first.contains("## SOUL.md"));
        assert!(first.contains("Be helpful."));
        assert!(first.ends_with("hello"));

        let resumed = compose_codex_prompt("follow up", false, Some("## SOUL.md\nBe helpful."));
        assert_eq!(resumed, "follow up");

        let empty = compose_codex_prompt("hello", true, Some("   "));
        assert_eq!(empty, "hello");
    }

    #[test]
    fn agy_prompt_delta_injected_on_resume() {
        // On a --resume turn (is_first_turn = false), system_prompt_delta = Some(...)
        // MUST be prepended cleanly to the user prompt.
        let with_delta = compose_antigravity_prompt(
            "Please quote 200 hoodies",
            false,
            Some("## SOUL v1"),
            Some("## Updated Dossier v2\nCustomer: Acme Apparel"),
            Some("# Sandbox Rules"),
        );
        assert!(with_delta.contains("## Updated Dossier v2"));
        assert!(with_delta.contains("Customer: Acme Apparel"));
        assert!(!with_delta.contains("## SOUL v1"));
        assert!(with_delta.ends_with("Please quote 200 hoodies"));

        // On a --resume turn with delta = None (or whitespace), bare prompt is passed.
        let bare = compose_antigravity_prompt(
            "follow up question",
            false,
            Some("## SOUL v1"),
            None,
            Some("# Sandbox Rules"),
        );
        assert_eq!(bare, "follow up question");

        let blank_delta = compose_antigravity_prompt(
            "follow up question",
            false,
            Some("## SOUL v1"),
            Some("   \n  "),
            None,
        );
        assert_eq!(blank_delta, "follow up question");

        // On the first turn without delta, system_prompt_extra + sandbox_rules are included (deduped).
        let first = compose_antigravity_prompt(
            "hi",
            true,
            Some("## SOUL v1"),
            None,
            Some("# Sandbox Rules\nNever send messages."),
        );
        assert!(first.contains("## SOUL v1"));
        assert!(first.contains("# Sandbox Rules"));
        assert!(first.ends_with("hi"));

        // If extra already includes the sandbox rules heading, don't duplicate it.
        let first_dedup = compose_antigravity_prompt(
            "hi",
            true,
            Some("## SOUL v1\n\n# Sandbox Rules\nAlready included."),
            None,
            Some("# Sandbox Rules\nNever send messages."),
        );
        assert_eq!(first_dedup.matches("# Sandbox Rules").count(), 1);
    }

    #[test]
    fn parses_antigravity_result_error_and_turn_ended() {
        let mut state = TurnParseState::default();
        let err_res = parse_antigravity_event(
            &json!({
                "event": "result",
                "result": {
                    "conversation_id": "conv-1",
                    "status": "ERROR",
                    "error": "rate limited"
                }
            }),
            &mut state,
        );
        assert_eq!(err_res.session_id.as_deref(), Some("conv-1"));
        assert_eq!(
            err_res.events,
            vec![
                AgentEvent::Error {
                    message: "rate limited".to_string()
                },
                AgentEvent::TurnEnded {
                    stop_reason: "error".to_string()
                }
            ]
        );

        let mut state2 = TurnParseState::default();
        let ended = parse_antigravity_event(
            &json!({
                "event": "turn_ended",
                "conversation_id": "conv-2",
                "stop_reason": "end_turn"
            }),
            &mut state2,
        );
        assert_eq!(ended.session_id.as_deref(), Some("conv-2"));
        assert_eq!(
            ended.events,
            vec![AgentEvent::TurnEnded {
                stop_reason: "end_turn".to_string()
            }]
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn antigravity_bwrap_command_includes_required_flags_and_resume_delta() {
        let root = std::env::temp_dir().join(format!("offdesk-agy-cmd-{}", uuid::Uuid::new_v4()));
        let ro_dir = root.join("ro");
        let member_dir = root.join("member");
        std::fs::create_dir_all(&ro_dir).unwrap();

        let (tx, _rx) = mpsc::channel(8);
        let actor = HeadlessActor {
            session_id: "sess-1".to_string(),
            agent_kind: AgentKind::Antigravity,
            binary: "/usr/local/bin/agy".to_string(),
            cwd: member_dir.to_string_lossy().into_owned(),
            auto_run: true,
            cli_session_id: Some("conv-resume-42".to_string()),
            model_id: Some("gemini-2.5-pro".to_string()),
            seq: 0,
            env_vars: HashMap::new(),
            system_prompt_extra: Some("SOUL v1".to_string()),
            sandbox: Some(HeadlessSandboxConfig {
                member_root: member_dir.to_string_lossy().into_owned(),
                readonly_dirs: vec![ro_dir.to_string_lossy().into_owned()],
                kitik_config_dir: None,
                jiashun_gaps_dir: None,
                use_bwrap: true,
            }),
            outbound: tx,
            ended: Arc::new(AtomicBool::new(false)),
        };

        let cmd = actor
            .build_command("check quote", Some("Updated dossier v2"))
            .unwrap();
        let std_cmd = cmd.as_std();
        let args: Vec<String> = std_cmd
            .get_args()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();

        assert!(args.contains(&"--no-server".to_string()));
        assert!(args.contains(&"--output-format".to_string()));
        assert!(args.contains(&"stream-json".to_string()));
        assert!(args.contains(&"--dangerously-skip-permissions".to_string()));
        assert!(args.contains(&"--settings".to_string()));
        assert!(args.contains(&"--add-dir".to_string()));
        assert!(args.contains(&ro_dir.to_string_lossy().into_owned()));
        assert!(args.contains(&"--resume".to_string()));
        assert!(args.contains(&"conv-resume-42".to_string()));
        assert!(args.contains(&"--model".to_string()));
        assert!(args.contains(&"gemini-2.5-pro".to_string()));
        assert!(!args.contains(&"--unshare-net".to_string()));

        let p_idx = args.iter().position(|a| a == "-p").expect("-p flag");
        let final_prompt = &args[p_idx + 1];
        assert!(final_prompt.contains("Updated dossier v2"));
        assert!(final_prompt.ends_with("check quote"));
        assert!(!final_prompt.contains("SOUL v1"));

        let _ = std::fs::remove_dir_all(&root);
    }
}

fn compose_codex_prompt(
    prompt: &str,
    is_first_turn: bool,
    system_prompt_extra: Option<&str>,
) -> String {
    if !is_first_turn {
        return prompt.to_string();
    }
    match system_prompt_extra.map(str::trim).filter(|s| !s.is_empty()) {
        Some(extra) => format!("[Bot Context]\n{extra}\n\n[User Message]\n{prompt}"),
        None => prompt.to_string(),
    }
}

/// Escape lines beginning with `/command` inside Antigravity `[Bot Context]`
/// headers so `agy acp`'s slash-command parser does not misinterpret injected
/// context instructions (e.g. `/path` or `/plan`) as interactive CLI commands.
pub(crate) fn escape_agy_context_commands(context: &str) -> String {
    context
        .split('\n')
        .map(|line| {
            let trimmed = line.trim_start();
            if trimmed.starts_with('/') {
                let indent_len = line.len() - trimmed.len();
                format!("{}\\{}", &line[..indent_len], trimmed)
            } else {
                line.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Compose the `-p` prompt for `AgentKind::Antigravity`.
///
/// - If `system_prompt_delta` is `Some(delta)` (non-empty), prepend it on ANY
///   turn (including `--resume` turns!).
/// - Else if `is_first_turn`, prepend `system_prompt_extra` (and optional
///   `sandbox_rules` if not already contained in `system_prompt_extra`).
/// - Else pass `prompt` directly.
pub(crate) fn compose_antigravity_prompt(
    prompt: &str,
    is_first_turn: bool,
    system_prompt_extra: Option<&str>,
    system_prompt_delta: Option<&str>,
    sandbox_rules: Option<&str>,
) -> String {
    if let Some(delta) = system_prompt_delta.map(str::trim).filter(|s| !s.is_empty()) {
        let safe = escape_agy_context_commands(delta);
        return format!("[Bot Context]\n{safe}\n\n[User Message]\n{prompt}");
    }
    if !is_first_turn {
        return prompt.to_string();
    }
    let extra = system_prompt_extra.map(str::trim).filter(|s| !s.is_empty());
    let rules = sandbox_rules.map(str::trim).filter(|s| !s.is_empty());
    match (extra, rules) {
        (Some(e), Some(r)) => {
            let first_line = r.lines().find(|l| !l.trim().is_empty()).unwrap_or("");
            let body = if !first_line.is_empty() && e.contains(first_line.trim()) {
                escape_agy_context_commands(e)
            } else {
                escape_agy_context_commands(&format!("{e}\n\n{r}"))
            };
            format!("[Bot Context]\n{body}\n\n[User Message]\n{prompt}")
        }
        (Some(e), None) => {
            let safe = escape_agy_context_commands(e);
            format!("[Bot Context]\n{safe}\n\n[User Message]\n{prompt}")
        }
        (None, Some(r)) => {
            let safe = escape_agy_context_commands(r);
            format!("[Bot Context]\n{safe}\n\n[User Message]\n{prompt}")
        }
        (None, None) => prompt.to_string(),
    }
}
