//! Delegation between Bots: handoffs, questions, replies, the inbox, and starting workers.
//!
//! Every request sends the caller terminal's id (`terminal_id_from_env`), so the hub knows
//! which Bot is acting. The hub decides who may do what.

use clap::Args;
use offdesk_protocol::{AgentPermissionMode, RunAgent, SpaceInfo, StartAgentRun};
use reqwest::Method;
use serde::Deserialize;
use serde_json::{json, Value};

use super::terminal_bots::{terminal_id_from_env, TerminalBot};
use crate::client::HubClient;
use crate::resolve::{resolve_machine, short_id};
use crate::CliError;

// --- clap definitions -------------------------------------------------------------------

/// `offdesk handoff @bot "<goal>" --done-means "…"`: responsibility moves to that Bot.
#[derive(Args, Debug)]
pub struct HandoffArgs {
    /// The Bot to hand it to (@handle or id)
    pub bot: String,
    /// The goal, in your words
    pub goal: String,
    /// What "done" means: how you will accept it
    #[arg(long)]
    pub done_means: String,
    /// Short title for the item (default: the goal's first line)
    #[arg(long)]
    pub title: Option<String>,
    /// Hand over an item you already have (`12` or `#12`) instead of a new one
    #[arg(long)]
    pub item: Option<String>,
    /// Code work: it can only be handed back for review with a PR or a diff
    #[arg(long)]
    pub code: bool,
    /// Which of its conversations: `main` (default) reuses and wakes its main conversation,
    /// `new` opens a separate parallel one, an id (shown when you sent the earlier message)
    /// continues that one
    #[arg(long, default_value = "main", value_name = "main|new|ID")]
    pub chat: String,
    /// Machine-readable JSON on stdout
    #[arg(long)]
    pub json: bool,
}

/// `offdesk question @bot "<text>"`: you keep the responsibility; they answer with `reply`.
#[derive(Args, Debug)]
pub struct QuestionArgs {
    /// The Bot to ask (@handle or id)
    pub bot: String,
    /// The question
    pub text: String,
    /// Which of its conversations: `main` (default) reuses and wakes its main conversation,
    /// `new` opens a separate parallel one, an id (shown when you sent the earlier message)
    /// continues that one
    #[arg(long, default_value = "main", value_name = "main|new|ID")]
    pub chat: String,
    /// Machine-readable JSON on stdout
    #[arg(long)]
    pub json: bool,
}

/// `offdesk reply <message-id> "<text>"`
#[derive(Args, Debug)]
pub struct ReplyArgs {
    /// The question's message id (from `offdesk inbox`)
    pub message: String,
    /// Your answer
    pub text: String,
    /// Machine-readable JSON on stdout
    #[arg(long)]
    pub json: bool,
}

/// `offdesk inbox`
#[derive(Args, Debug)]
pub struct InboxArgs {
    /// How many messages to show
    #[arg(long, default_value_t = 20)]
    pub limit: i64,
    /// Machine-readable JSON on stdout
    #[arg(long)]
    pub json: bool,
}

/// `offdesk tell "<text>" [--space X]`: the owner talks to the Space's dispatcher.
#[derive(Args, Debug)]
pub struct TellArgs {
    /// What to tell the dispatcher (`-` reads it from stdin)
    pub text: String,
    /// The Space (name or id); default: the Default Space
    #[arg(long)]
    pub space: Option<String>,
    /// Where to start the dispatcher if the Space has none and several machines are online
    #[arg(long)]
    pub machine: Option<String>,
    /// Machine-readable JSON on stdout
    #[arg(long)]
    pub json: bool,
}

// --- hub shapes -------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
struct Message {
    id: String,
    #[serde(default)]
    short_id: String,
    #[serde(default)]
    from_handle: Option<String>,
    #[serde(default)]
    to_handle: String,
    kind: String,
    #[serde(default)]
    item_number: Option<i64>,
    #[serde(default)]
    item_ref: Option<String>,
    #[serde(default)]
    text: String,
    #[serde(default)]
    delivery_status: String,
}

// --- payloads ---------------------------------------------------------------------------

pub fn handoff_payload(args: &HandoffArgs) -> Result<Value, CliError> {
    if args.done_means.trim().is_empty() {
        return Err(CliError::Usage("--done-means can't be empty".into()));
    }
    let mut payload = json!({
        "kind": "handoff",
        "to": normalize_handle(&args.bot),
        "text": args.goal,
        "done_means": args.done_means,
        "work_kind": if args.code { "code" } else { "general" },
        "chat": args.chat,
    });
    if let Some(title) = &args.title {
        payload["title"] = json!(title);
    }
    if let Some(item) = &args.item {
        payload["item"] = json!(super::terminal_bots::parse_item_key(item).unwrap_or_else(|_| item.clone()));
    }
    Ok(payload)
}

fn normalize_handle(bot: &str) -> String {
    let bot = bot.trim();
    if bot.starts_with('@') { bot.to_string() } else { format!("@{bot}") }
}

fn need_terminal(what: &str) -> Result<String, CliError> {
    terminal_id_from_env().ok_or_else(|| {
        CliError::Usage(format!("{what} must run inside an Offdesk terminal (a Bot's)"))
    })
}

async fn send(client: &HubClient, payload: Value, terminal: &str) -> Result<Value, CliError> {
    client.call_bot(Method::POST, "/bot-messages", Some(&payload), Some(terminal)).await
}

fn print_sent(raw: &Value, json_out: bool, what: &str) -> Result<(), CliError> {
    if json_out {
        super::out_line(&super::json_pretty(raw)?);
        return Ok(());
    }
    let to = raw.get("to_handle").and_then(Value::as_str).unwrap_or("?");
    let id = raw.get("short_id").and_then(Value::as_str).unwrap_or("");
    let status = raw.get("delivery_status").and_then(Value::as_str).unwrap_or("");
    let item = raw
        .get("item_ref")
        .and_then(Value::as_str)
        .map(|task| format!(" ({task})"))
        .unwrap_or_default();
    super::out_line(&format!("{what} to @{to}{item}: message {id}, {}{status}", chat_note(raw)));
    Ok(())
}

/// Where the message went, with the id to pass as `--chat` next time.
fn chat_note(raw: &Value) -> String {
    match raw.get("chat").and_then(Value::as_str) {
        Some("new") => "new conversation, ".to_string(),
        Some(id) => format!("conversation {} (continue it with --chat {0}), ", short_id(id)),
        None => String::new(),
    }
}

// --- commands ---------------------------------------------------------------------------

pub async fn handoff(client: &HubClient, args: HandoffArgs) -> Result<(), CliError> {
    let terminal = need_terminal("`offdesk handoff`")?;
    let mut payload = handoff_payload(&args)?;
    if let Some(item) = &args.item {
        payload["item"] = json!(super::task::item_id(client, item).await?);
    }
    let raw = send(client, payload, &terminal).await?;
    print_sent(&raw, args.json, "Handed off")
}

pub async fn question(client: &HubClient, args: QuestionArgs) -> Result<(), CliError> {
    let terminal = need_terminal("`offdesk question`")?;
    let payload = json!({ "kind": "question", "to": normalize_handle(&args.bot), "text": args.text, "chat": args.chat });
    let raw = send(client, payload, &terminal).await?;
    print_sent(&raw, args.json, "Asked")
}

pub async fn reply(client: &HubClient, args: ReplyArgs) -> Result<(), CliError> {
    let terminal = need_terminal("`offdesk reply`")?;
    let payload = json!({ "kind": "reply", "reply_to": args.message, "text": args.text });
    let raw = send(client, payload, &terminal).await?;
    print_sent(&raw, args.json, "Replied")
}

pub async fn inbox(client: &HubClient, args: InboxArgs) -> Result<(), CliError> {
    let terminal = terminal_id_from_env();
    let path = format!("/bot-messages?limit={}", args.limit.clamp(1, 200));
    let mut raw: Vec<Value> = client.call_bot(Method::GET, &path, None, terminal.as_deref()).await?;
    raw.sort_by_key(|m| std::cmp::Reverse(m.get("created_at").and_then(Value::as_i64).unwrap_or(0)));
    if args.json {
        super::out_line(&super::json_pretty(&raw)?);
        return Ok(());
    }
    if raw.is_empty() {
        super::out_line("(no messages)");
        return Ok(());
    }
    let me = match terminal.as_deref() {
        Some(id) => super::terminal_bots::bot_for_terminal(client, id).await?,
        None => None,
    };
    for value in raw {
        let msg: Message = serde_json::from_value(value)
            .map_err(|e| CliError::Protocol(format!("unexpected hub response: {e}")))?;
        super::out_line(&message_line(&msg, me.as_ref().map(|b| b.handle.as_str())));
    }
    Ok(())
}

fn message_line(msg: &Message, me: Option<&str>) -> String {
    let from = msg.from_handle.as_deref().unwrap_or("owner");
    let sent_by_me = me == Some(from);
    let peer = if sent_by_me { format!("-> @{}", msg.to_handle) } else { format!("<- @{from}") };
    let id = if msg.short_id.is_empty() { short_id(&msg.id) } else { msg.short_id.as_str() };
    let item = msg.item_ref.clone().or(msg.item_number.map(|n| format!("#{n}"))).map(|n| format!(" {n}")).unwrap_or_default();
    let text: String = msg.text.split_whitespace().collect::<Vec<_>>().join(" ");
    let text = if text.chars().count() > 100 {
        format!("{}…", text.chars().take(100).collect::<String>())
    } else {
        text
    };
    format!("{id:<9} {peer:<18} {:<9}{item} [{}] {text}", msg.kind, msg.delivery_status)
}

// --- bot spawn --------------------------------------------------------------------------

pub struct SpawnArgs {
    pub name: String,
    pub role: Option<String>,
    pub dir: Option<String>,
    pub worktree: bool,
    pub engine: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub manager: bool,
    pub space: Option<String>,
    pub machine: Option<String>,
    pub json: bool,
}

const EFFORT_SUFFIXES: [&str; 6] = ["none", "low", "medium", "high", "xhigh", "max"];

fn strip_effort_suffix(model: &str) -> (&str, Option<&str>) {
    let trimmed = model.trim();
    let lower = trimmed.to_ascii_lowercase();
    for suffix in EFFORT_SUFFIXES {
        if lower.ends_with(&format!("-{suffix}")) && trimmed.len() > suffix.len() + 1 {
            return (&trimmed[..trimmed.len() - suffix.len() - 1], Some(suffix));
        }
    }
    (trimmed, None)
}

fn catalog_matches_model(agent: &offdesk_protocol::InstalledAgent, model: &str) -> bool {
    let q = model.trim();
    if q.is_empty() {
        return false;
    }
    let (q_base, _) = strip_effort_suffix(q);
    agent.models.iter().any(|opt| {
        opt.id.eq_ignore_ascii_case(q)
            || opt.id.eq_ignore_ascii_case(q_base)
            || opt.label.eq_ignore_ascii_case(q)
            || opt
                .short_label
                .as_deref()
                .is_some_and(|s| s.eq_ignore_ascii_case(q))
    })
}

/// Resolve the effective `(engine, model, effort)` for `offdesk bot spawn`:
/// - Explicit `--engine` wins; otherwise infer from `--model` (against installed catalogs,
///   then prefix heuristics); otherwise inherit the calling Bot's current engine; otherwise
///   prefer installed `antigravity` -> `claude` -> `codex` (matching the UI dialog).
/// - Explicit `--model` wins; otherwise inherit the calling Bot's live model when spawning
///   on the same engine.
/// - For Antigravity, if `--effort` is explicitly provided alongside a model carrying an
///   existing effort suffix (e.g. inherited `gemini-4-neon-high` + `--effort low`), strip
///   the old suffix so the node constructs `gemini-4-neon-low`.
pub fn resolve_spawn_runtime(
    explicit_engine: Option<&str>,
    explicit_model: Option<&str>,
    explicit_effort: Option<&str>,
    caller_engine: Option<RunAgent>,
    caller_model: Option<&str>,
    installed_agents: &[offdesk_protocol::InstalledAgent],
) -> Result<(RunAgent, Option<String>, Option<String>), CliError> {
    let explicit_model = explicit_model
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let explicit_effort = explicit_effort
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_ascii_lowercase());
    let caller_engine = caller_engine.filter(|a| *a != RunAgent::Other);
    let caller_model = caller_model
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let agent = if let Some(raw_engine) = explicit_engine.map(str::trim).filter(|s| !s.is_empty()) {
        spawn_engine(raw_engine)?
    } else if let Some(ref m) = explicit_model {
        // Prefer staying on caller's engine if its catalog already offers this model.
        let matched_caller = caller_engine.and_then(|cur| {
            installed_agents
                .iter()
                .find(|a| a.agent == cur && catalog_matches_model(a, m))
                .map(|a| a.agent)
        });
        let matched_any = matched_caller.or_else(|| {
            installed_agents
                .iter()
                .find(|a| a.agent != RunAgent::Other && catalog_matches_model(a, m))
                .map(|a| a.agent)
        });
        if let Some(found) = matched_any {
            found
        } else {
            let lower = m.to_ascii_lowercase();
            if lower.starts_with("gpt-")
                || lower.starts_with("o1")
                || lower.starts_with("o3")
                || lower.starts_with("o4")
                || lower.contains("codex")
            {
                RunAgent::Codex
            } else if lower.starts_with("gemini-") {
                RunAgent::Antigravity
            } else if lower.starts_with("claude-") {
                if caller_engine == Some(RunAgent::Antigravity) {
                    RunAgent::Antigravity
                } else {
                    RunAgent::Claude
                }
            } else {
                caller_engine.unwrap_or(RunAgent::Claude)
            }
        }
    } else if let Some(cur) = caller_engine {
        cur
    } else {
        // Match UI new-agent dialog preference: antigravity -> claude -> codex -> fallback claude.
        installed_agents
            .iter()
            .find(|a| a.agent == RunAgent::Antigravity)
            .or_else(|| installed_agents.iter().find(|a| a.agent == RunAgent::Claude))
            .or_else(|| installed_agents.iter().find(|a| a.agent == RunAgent::Codex))
            .map(|a| a.agent)
            .unwrap_or(RunAgent::Claude)
    };

    let mut model = if explicit_model.is_some() {
        explicit_model
    } else if Some(agent) == caller_engine {
        caller_model
    } else {
        None
    };

    if agent == RunAgent::Antigravity && explicit_effort.is_some() {
        if let Some(ref m) = model {
            let (base, existing_eff) = strip_effort_suffix(m);
            if existing_eff.is_some() {
                model = Some(base.to_string());
            }
        }
    }

    Ok((agent, model, explicit_effort))
}

pub fn spawn_engine(engine: &str) -> Result<RunAgent, CliError> {
    match engine.trim().to_ascii_lowercase().as_str() {
        "claude" => Ok(RunAgent::Claude),
        "codex" => Ok(RunAgent::Codex),
        "antigravity" | "agy" => Ok(RunAgent::Antigravity),
        other => Err(CliError::Usage(format!("unknown engine '{other}' (claude, codex or antigravity)"))),
    }
}

/// The folder a new Bot starts in: `--dir`, else the Space's default folder.
pub fn spawn_dir(dir: Option<&str>, space: Option<&SpaceInfo>) -> Result<String, CliError> {
    dir.map(str::trim)
        .filter(|d| !d.is_empty())
        .map(str::to_string)
        .or_else(|| space.and_then(|s| s.default_cwd.clone()).filter(|d| !d.trim().is_empty()))
        .ok_or_else(|| {
            CliError::Usage("give --dir: this Space has no default folder to start in".into())
        })
}

/// What `bot spawn` sends to start the agent.
pub fn spawn_request(
    args: &SpawnArgs,
    agent: RunAgent,
    cwd: String,
    machine_id: String,
    space_id: Option<String>,
    model: Option<String>,
    effort: Option<String>,
) -> StartAgentRun {
    StartAgentRun {
        fork_of: None,
        machine_id,
        agent,
        cwd,
        prompt: None,
        label: Some(args.name.clone()),
        external_ref: None,
        task_id: None,
        permission_mode: Some(AgentPermissionMode::Auto),
        resume: None,
        device_id: None,
        space_id,
        bot: true,
        worktree: args.worktree,
        manager: args.manager,
        model,
        effort,
        sandbox: None,
    }
}

/// Starts an agent as a new Bot, then adopts its terminal. Owners and the Space's manager
/// Bot may; the hub refuses any other Bot, and a Bot asking for a manager.
pub async fn spawn(client: &HubClient, args: SpawnArgs) -> Result<(), CliError> {
    let terminal = terminal_id_from_env();
    let me: Option<TerminalBot> = match terminal.as_deref() {
        Some(id) => super::terminal_bots::bot_for_terminal(client, id).await?,
        None => None,
    };
    let spaces = client.spaces().await.unwrap_or_default();
    let (space_id, machine_query, actor_terminal, caller_engine, caller_model, installed_agents) =
        match &me {
            Some(bot) => {
                if !bot.is_manager {
                    return Err(CliError::Usage("only the Space's manager can start Bots".into()));
                }
                if args.manager {
                    return Err(CliError::Usage("only the owner can appoint a manager".into()));
                }
                if args.space.is_some() {
                    return Err(CliError::Usage("a manager starts Bots in its own Space; drop --space".into()));
                }
                // The worker goes on the machine this manager's terminal runs on
                let terminals = client.terminals().await?;
                let machine = terminals
                    .iter()
                    .find(|t| Some(&t.id) == terminal.as_ref())
                    .map(|t| t.machine_id.clone())
                    .or_else(|| (!bot.machine_id.is_empty()).then(|| bot.machine_id.clone()))
                    .ok_or_else(|| CliError::Usage("can't tell which machine this terminal is on".into()))?;
                // Best-effort fetch caller's live engine/model & installed catalogs so spawned
                // teammates inherit the same engine & model by default.
                let runtime_info = super::terminal_bots::fetch_bot_runtime_info(
                    client,
                    &bot.id,
                    terminal.as_deref(),
                )
                .await
                .ok();
                let caller_engine = runtime_info
                    .as_ref()
                    .and_then(|info| info.engine.as_deref())
                    .or(bot.engine.as_deref())
                    .and_then(|e| spawn_engine(e).ok());
                let caller_model = runtime_info.as_ref().and_then(|info| info.model.clone());
                let installed = runtime_info
                    .map(|info| info.installed_agents)
                    .unwrap_or_default();
                (
                    bot.space_id.clone(),
                    machine,
                    terminal.clone(),
                    caller_engine,
                    caller_model,
                    installed,
                )
            }
            None => {
                let space_id = match &args.space {
                    Some(arg) => super::terminal_bots::resolve_space_choice(arg, &spaces)?,
                    None => None,
                };
                let machines = client.machines().await?;
                let machine = match &args.machine {
                    Some(query) => resolve_machine(query, &machines)?.id.clone(),
                    None => machines
                        .first()
                        .map(|m| m.id.clone())
                        .ok_or_else(|| CliError::Usage("no machine is registered".into()))?,
                };
                let installed: Vec<offdesk_protocol::InstalledAgent> = client
                    .call_bot(Method::GET, &format!("/machines/{machine}/agents"), None, None)
                    .await
                    .unwrap_or_default();
                (space_id, machine, None, None, None, installed)
            }
        };
    let (agent, resolved_model, resolved_effort) = resolve_spawn_runtime(
        args.engine.as_deref(),
        args.model.as_deref(),
        args.effort.as_deref(),
        caller_engine,
        caller_model.as_deref(),
        &installed_agents,
    )?;
    let space = space_id.as_ref().and_then(|id| spaces.iter().find(|s| &s.id == id));
    let cwd = spawn_dir(args.dir.as_deref(), space)?;
    let start = spawn_request(
        &args,
        agent,
        cwd,
        String::new(),
        space_id.clone(),
        resolved_model.clone(),
        resolved_effort.clone(),
    );
    let started = super::runs::start_run_as(client, &machine_query, start, actor_terminal.as_deref()).await?;

    let mut body = json!({
        "terminal_id": started.terminal.id,
        "name": args.name,
    });
    if let Some(role) = &args.role {
        body["role"] = json!(role);
    }
    if let Some(space) = &space_id {
        body["space_id"] = json!(space);
    }
    if args.manager {
        body["is_manager"] = json!(true);
    }
    let raw: Value = client
        .call_bot(Method::POST, "/terminal-bots", Some(&body), actor_terminal.as_deref())
        .await?;
    if args.json {
        super::out_line(&super::json_pretty(&raw)?);
        return Ok(());
    }
    let bot: TerminalBot = serde_json::from_value(raw)
        .map_err(|e| CliError::Protocol(format!("unexpected hub response: {e}")))?;
    let model_suffix = match (&resolved_model, &resolved_effort) {
        (Some(m), Some(e)) => format!(" ({m}, effort={e})"),
        (Some(m), None) => format!(" ({m})"),
        (None, Some(e)) => format!(" (effort={e})"),
        (None, None) => String::new(),
    };
    super::out_line(&format!(
        "Started {}{} as {} {} (@{}) in {}. Hand it work with `offdesk handoff @{} \"<goal>\" --done-means \"...\" --chat main`.",
        started.run.agent.as_str(),
        model_suffix,
        if bot.is_manager { "manager Bot" } else { "Bot" },
        bot.name,
        bot.handle,
        started.terminal.cwd,
        bot.handle,
    ));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn space(cwd: Option<&str>) -> SpaceInfo {
        SpaceInfo {
            id: "s1".into(),
            name: "S".into(),
            icon: None,
            color: None,
            default_cwd: cwd.map(str::to_string),
            cloud_list_id: None,
            cloud_key: None,
            cloud_org_id: None,
            cloud_org_name: None,
            role: None,
            owner_name: None,
            member_count: None,
            bot_group_order: Vec::new(),
            sort_order: 0,
            created_at: 0,
            updated_at: 0,
        }
    }

    #[test]
    fn handoff_payload_carries_goal_done_means_and_kind() {
        let args = HandoffArgs {
            bot: "dev".into(),
            goal: "Fix the tax rounding".into(),
            done_means: "tests pass".into(),
            title: Some("Tax".into()),
            item: Some("#7".into()),
            code: true,
            chat: "new".into(),
            json: false,
        };
        let payload = handoff_payload(&args).unwrap();
        assert_eq!(payload["chat"], "new");
        assert_eq!(payload["kind"], "handoff");
        assert_eq!(payload["to"], "@dev");
        assert_eq!(payload["done_means"], "tests pass");
        assert_eq!(payload["work_kind"], "code");
        assert_eq!(payload["title"], "Tax");
        assert_eq!(payload["item"], "7");
        let plain = HandoffArgs { bot: "@dev".into(), code: false, title: None, item: None, ..args };
        let payload = handoff_payload(&plain).unwrap();
        assert_eq!((payload["to"].as_str(), payload["work_kind"].as_str()), (Some("@dev"), Some("general")));
        assert!(payload.get("title").is_none() && payload.get("item").is_none());
        let empty = HandoffArgs { done_means: "  ".into(), ..plain };
        assert!(handoff_payload(&empty).is_err());
    }

    #[test]
    fn spawn_uses_the_space_folder_and_names_the_engine() {
        assert_eq!(spawn_dir(Some("/work"), Some(&space(Some("/other")))).unwrap(), "/work");
        assert_eq!(spawn_dir(None, Some(&space(Some("/other")))).unwrap(), "/other");
        assert!(spawn_dir(None, Some(&space(None))).is_err());
        assert!(spawn_dir(Some(" "), None).is_err());
        assert_eq!(spawn_engine("agy").unwrap(), RunAgent::Antigravity);
        assert!(spawn_engine("gpt").is_err());
        let args = SpawnArgs {
            name: "Dev".into(),
            role: None,
            dir: None,
            worktree: true,
            engine: Some("claude".into()),
            model: Some("claude-sonnet-5-5".into()),
            effort: Some("high".into()),
            manager: false,
            space: None,
            machine: None,
            json: false,
        };
        let start = spawn_request(
            &args,
            RunAgent::Claude,
            "/w".into(),
            "m1".into(),
            Some("s1".into()),
            args.model.clone(),
            args.effort.clone(),
        );
        assert!(start.bot && start.worktree && !start.manager);
        assert_eq!(start.permission_mode, Some(AgentPermissionMode::Auto));
        assert_eq!(start.space_id.as_deref(), Some("s1"));
        assert_eq!(start.model.as_deref(), Some("claude-sonnet-5-5"));
        assert_eq!(start.effort.as_deref(), Some("high"));

        // Manager Bot inherits its own engine & live model when flags are omitted.
        let (eng, mdl, eff) = resolve_spawn_runtime(
            None,
            None,
            None,
            Some(RunAgent::Antigravity),
            Some("gemini-4-neon-high"),
            &[],
        )
        .unwrap();
        assert_eq!(eng, RunAgent::Antigravity);
        assert_eq!(mdl.as_deref(), Some("gemini-4-neon-high"));
        assert_eq!(eff, None);

        // Explicit --effort overrides inherited Antigravity suffix cleanly.
        let (eng, mdl, eff) = resolve_spawn_runtime(
            None,
            None,
            Some("low"),
            Some(RunAgent::Antigravity),
            Some("gemini-4-neon-high"),
            &[],
        )
        .unwrap();
        assert_eq!(eng, RunAgent::Antigravity);
        assert_eq!(mdl.as_deref(), Some("gemini-4-neon"));
        assert_eq!(eff.as_deref(), Some("low"));

        // Explicit --engine switching away from caller drops caller's incompatible model.
        let (eng, mdl, eff) = resolve_spawn_runtime(
            Some("codex"),
            None,
            None,
            Some(RunAgent::Antigravity),
            Some("gemini-4-neon-high"),
            &[],
        )
        .unwrap();
        assert_eq!(eng, RunAgent::Codex);
        assert_eq!(mdl, None);
        assert_eq!(eff, None);

        // Explicit --model without --engine infers the right engine.
        let (eng, mdl, eff) = resolve_spawn_runtime(
            None,
            Some("gpt-6.3-astra"),
            Some("high"),
            Some(RunAgent::Antigravity),
            Some("gemini-4-neon-high"),
            &[],
        )
        .unwrap();
        assert_eq!(eng, RunAgent::Codex);
        assert_eq!(mdl.as_deref(), Some("gpt-6.3-astra"));
        assert_eq!(eff.as_deref(), Some("high"));
    }

    #[test]
    fn inbox_lines_show_direction() {
        let msg = Message {
            id: "abcdef123456".into(),
            short_id: "abcdef".into(),
            from_handle: Some("boss".into()),
            to_handle: "dev".into(),
            kind: "handoff".into(),
            item_number: Some(4),
            item_ref: Some("ODK-4".into()),
            text: "Fix\nit".into(),
            delivery_status: "delivered".into(),
        };
        assert!(message_line(&msg, Some("dev")).contains("<- @boss"));
        assert!(message_line(&msg, Some("boss")).contains("-> @dev"));
        assert!(message_line(&msg, Some("dev")).contains("ODK-4 [delivered] Fix it"));
    }
}

// --- tell (the owner to the dispatcher) -------------------------------------------------

/// The body for `POST /api/spaces/{space}/dispatcher/messages`.
pub fn tell_payload(text: &str, machine_id: Option<&str>, device_id: &str) -> Result<Value, CliError> {
    let text = text.trim();
    if text.is_empty() {
        return Err(CliError::Usage("nothing to tell the dispatcher: the text is empty".into()));
    }
    let mut payload = json!({ "text": text, "device_id": device_id });
    if let Some(machine) = machine_id.map(str::trim).filter(|m| !m.is_empty()) {
        payload["machine_id"] = json!(machine);
    }
    Ok(payload)
}

/// One line saying what happened, from the hub's `{bot, created, delivery}`.
pub fn tell_summary(raw: &Value) -> String {
    let bot = raw.get("bot");
    let name = bot.and_then(|b| b.get("name")).and_then(Value::as_str).unwrap_or("调度");
    let handle = bot.and_then(|b| b.get("handle")).and_then(Value::as_str).unwrap_or("");
    let who = if handle.is_empty() { name.to_string() } else { format!("{name} (@{handle})") };
    if raw.get("created").and_then(Value::as_bool).unwrap_or(false) {
        format!("Started the dispatcher {who} with your message")
    } else {
        format!("Queued your message for the dispatcher {who}; it is typed in when its terminal is idle")
    }
}

pub async fn tell(client: &HubClient, args: TellArgs) -> Result<(), CliError> {
    // A Bot never speaks as the owner: refuse before anything is sent
    if let Some(id) = terminal_id_from_env() {
        if super::terminal_bots::bot_for_terminal(client, &id).await?.is_some() {
            return Err(CliError::Usage(
                "`offdesk tell` is for the owner; a Bot can't talk to the dispatcher this way (use `offdesk question` or `offdesk handoff`)".into(),
            ));
        }
    }
    let text = if args.text == "-" {
        super::draft::read_stdin_string()?
    } else {
        args.text.clone()
    };
    let payload = tell_payload(&text, args.machine.as_deref(), client.device_id())?;
    let space = match args.space.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(query) => {
            let spaces = client.spaces().await?;
            super::spaces::resolve_space(query, &spaces)?.id.clone()
        }
        None => "default".to_string(),
    };
    // No terminal header: this is the owner speaking
    let path = format!("/spaces/{space}/dispatcher/messages");
    let raw: Value = client.call_bot(Method::POST, &path, Some(&payload), None).await?;
    if args.json {
        super::out_line(&super::json_pretty(&raw)?);
    } else {
        super::out_line(&tell_summary(&raw));
    }
    Ok(())
}

#[cfg(test)]
mod tell_tests {
    use super::*;

    #[test]
    fn payload_and_summary() {
        assert!(tell_payload("  ", None, "cli-x").is_err());
        let p = tell_payload(" plan the week ", Some(" m1 "), "cli-x").unwrap();
        assert_eq!(p, json!({ "text": "plan the week", "device_id": "cli-x", "machine_id": "m1" }));
        assert!(tell_payload("hi", None, "cli-x").unwrap().get("machine_id").is_none());
        let started = json!({ "bot": { "name": "调度", "handle": "bot-ab12" }, "created": true, "delivery": "started" });
        assert!(tell_summary(&started).starts_with("Started the dispatcher 调度 (@bot-ab12)"));
        let queued = json!({ "bot": { "name": "调度", "handle": "d" }, "created": false, "delivery": "queued" });
        assert!(tell_summary(&queued).starts_with("Queued your message"));
    }
}
