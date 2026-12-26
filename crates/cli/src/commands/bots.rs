use clap::Subcommand;
use offdesk_protocol::AgentSessionInfo;
use reqwest::Method;
use serde::{Deserialize, Serialize};

use crate::client::HubClient;
use crate::resolve::{resolve_prefix, short_id};
use crate::CliError;

#[derive(Subcommand)]
pub enum BotAction {
    /// List Terminal Bots (adopted terminals) and the legacy persistent/active Bots
    Ls {
        /// Filter by space id
        #[arg(long)]
        space: Option<String>,
        /// List only Terminal Bots (Space by name, id or prefix; `default` = Default Space)
        #[arg(long)]
        terminal: bool,
        /// List archived Terminal Bots (recycle bin)
        #[arg(long)]
        archived: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Make a terminal a Bot: a named worker with a role and a ledger
    Adopt {
        /// Terminal id or prefix (default: this terminal, `$OFFDESK_TERMINAL_ID`)
        #[arg(long)]
        terminal: Option<String>,
        /// Bot name
        #[arg(long)]
        name: String,
        /// What this Bot is for, one line
        #[arg(long)]
        role: Option<String>,
        /// Unique @handle (default: derived from the name)
        #[arg(long)]
        handle: Option<String>,
        /// Optional sidebar group within the Space (e.g. "核心中台")
        #[arg(long)]
        group: Option<String>,
        /// Space name, id or prefix (`default` = the Default Space)
        #[arg(long)]
        space: Option<String>,
        /// Make it the Space's manager (the current manager becomes a regular Bot)
        #[arg(long)]
        manager: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Start an agent as a new Bot in this Space (owner, or the Space's manager)
    Spawn {
        /// Bot name
        #[arg(long)]
        name: String,
        /// What this Bot is for, one line
        #[arg(long)]
        role: Option<String>,
        /// Folder to start in (default: the Space's default folder)
        #[arg(long)]
        dir: Option<String>,
        /// Work in its own git worktree beside the repo (for code)
        #[arg(long)]
        worktree: bool,
        /// Agent engine to start (default: inherit the calling Bot's engine, or machine default)
        #[arg(long, value_parser = ["claude", "codex", "antigravity", "agy"])]
        engine: Option<String>,
        /// Model id to start with (default: inherit calling Bot's live model when same engine)
        #[arg(long)]
        model: Option<String>,
        /// Reasoning effort (`none`, `low`, `medium`, `high`, `xhigh`, `max`)
        #[arg(long, value_parser = ["none", "low", "medium", "high", "xhigh", "max"])]
        effort: Option<String>,
        /// Start it as the Space's manager (owner only)
        #[arg(long)]
        manager: bool,
        /// Space name, id or prefix (owner only; a manager uses its own)
        #[arg(long)]
        space: Option<String>,
        /// Machine name or id (owner only; default: the first online machine)
        #[arg(long)]
        machine: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Show or switch a Bot's model, reasoning effort, or engine (default: this terminal's Bot)
    Model {
        /// Target model id (e.g. `gemini-4-carbon`, `claude-sonnet-5-5`, `gpt-6.3-astra`)
        model: Option<String>,
        /// Target engine (`claude`, `codex`, `antigravity`/`agy`); optional when same engine or inferred from model
        #[arg(long, value_parser = ["claude", "codex", "antigravity", "agy"])]
        engine: Option<String>,
        /// Reasoning effort (`none`, `low`, `medium`, `high`, `xhigh`, `max`)
        #[arg(long, value_parser = ["none", "low", "medium", "high", "xhigh", "max"])]
        effort: Option<String>,
        /// Target Bot @handle or id (owner only; a Bot can only inspect/switch itself)
        #[arg(long)]
        bot: Option<String>,
        /// List available engines and models on the Bot's machine without switching
        #[arg(long)]
        list: bool,
        /// Do not carry recent conversation context when switching across engines
        #[arg(long)]
        no_carry_context: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Show which Bot this terminal is (exit 1 if it is not a Bot)
    Whoami {
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Show detailed info for a Terminal Bot (including due date, label, status note); default: this terminal's Bot
    Show {
        /// Bot @handle or id
        bot: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Archive a Terminal Bot (the terminal is untouched); default: this terminal's Bot
    Archive {
        /// Bot @handle or id
        bot: Option<String>,
        /// Force archive even when external embed sessions are bound to this Bot
        #[arg(long)]
        force: bool,
    },
    /// Restore an archived Terminal Bot from the recycle bin
    Restore {
        /// Archived Bot @handle or id
        bot: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Restart a Terminal Bot in place under the same terminal_id (wakes if hibernated)
    Restart {
        /// Bot @handle or id
        bot: String,
        /// Force restart even if stuck in hibernating/waking state
        #[arg(long)]
        force: bool,
        /// Clear the saved resume/conversation session ID and start a fresh conversation in place
        #[arg(long)]
        fresh: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Switch a Terminal Bot's runtime mode between native structured driver (`structured`) and PTY (`pty`)
    RuntimeMode {
        /// Bot @handle or id (omit when using `--all`)
        bot: Option<String>,
        /// Target runtime mode (`structured` or `pty`)
        #[arg(value_parser = ["structured", "pty"])]
        mode: Option<String>,
        /// Switch all active Terminal Bots (hibernated Bots migrate lazily without waking)
        #[arg(long)]
        all: bool,
        /// Start the live structured process immediately even for hibernated Bots
        #[arg(long, conflicts_with = "no_wake")]
        wake: bool,
        /// Lazily rebind to structured mode without spawning a live process right now
        #[arg(long, conflicts_with = "wake")]
        no_wake: bool,
        /// Do not carry conversation context across the mode switch
        #[arg(long)]
        no_carry_context: bool,
        /// Force switch even if the Bot is currently busy
        #[arg(long)]
        force: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Fork an existing terminal session into a new independent Terminal Bot
    Fork {
        /// Terminal session id or unique prefix
        terminal_id: String,
        /// New Bot name
        #[arg(long)]
        name: String,
        /// Unique @handle (default: derived from the name)
        #[arg(long)]
        handle: Option<String>,
        /// What this Bot is for, one line
        #[arg(long)]
        role: Option<String>,
        /// Optional sidebar group within the Space
        #[arg(long)]
        group: Option<String>,
        /// Space name, id or prefix (`default` = the Default Space)
        #[arg(long)]
        space: Option<String>,
        /// Do not copy SOUL from the source Bot
        #[arg(long)]
        no_soul: bool,
        /// Do not copy active rules from the source Bot
        #[arg(long)]
        no_rules: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Rename a Terminal Bot or change its handle, role, group, avatar, color, Space or manager status; default: this terminal's Bot
    Set {
        /// Bot @handle or id
        bot: Option<String>,
        /// New name
        #[arg(long)]
        name: Option<String>,
        /// New unique @handle (1-32 chars of a-z, 0-9, '-')
        #[arg(long)]
        handle: Option<String>,
        /// New role (one line)
        #[arg(long)]
        role: Option<String>,
        /// Sidebar group within its Space (e.g. "核心中台"; pass "" to clear)
        #[arg(long)]
        group: Option<String>,
        /// Calendar due date YYYY-MM-DD (pass "" to clear)
        #[arg(long)]
        due: Option<String>,
        /// Short countdown label <=12 chars (e.g. "交期", "上线"; pass "" to clear)
        #[arg(long)]
        due_label: Option<String>,
        /// One-line progress/blocker note <=40 chars (pass "" to clear)
        #[arg(long)]
        status_text: Option<String>,
        /// Built-in portrait id (e.g. `dev`, `design`, `research`; `auto` resets; run `offdesk bot avatars` to list)
        #[arg(long)]
        avatar: Option<String>,
        /// Portrait background color `#RRGGBB` (e.g. `#6EE7B7`; `auto` resets)
        #[arg(long)]
        color: Option<String>,
        /// Upload a local PNG/JPEG/WebP/GIF/SVG image as this Bot's custom avatar (max ~512 KB)
        #[arg(long, conflicts_with = "clear_avatar_image")]
        avatar_file: Option<String>,
        /// Remove the custom uploaded avatar image and revert to the built-in portrait
        #[arg(long, conflicts_with = "avatar_file")]
        clear_avatar_image: bool,
        /// Space name, id or prefix (`default` = the Default Space)
        #[arg(long)]
        space: Option<String>,
        /// Make this Bot its Space's manager (owner only; replaces any current manager in that Space)
        #[arg(long, conflicts_with = "no_manager")]
        manager: bool,
        /// Remove manager status from this Bot (owner only)
        #[arg(long, conflicts_with = "manager")]
        no_manager: bool,
    },
    /// List all 20 built-in Agent portrait IDs and curated background colors
    Avatars {
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Read or update a Bot's SOUL.md
    Soul {
        /// Bot session id, unique prefix, handle, or title
        bot: String,
        /// Replace SOUL.md with this inline text
        #[arg(long)]
        set: Option<String>,
        /// Replace SOUL.md with the contents of a local file
        #[arg(long)]
        file: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Read, replace, or append to a Bot's MEMORY.md
    Memory {
        /// Bot session id, unique prefix, handle, or title
        bot: String,
        /// Replace MEMORY.md with this inline text
        #[arg(long)]
        set: Option<String>,
        /// Append a line/note to MEMORY.md
        #[arg(long)]
        append: Option<String>,
        /// Replace MEMORY.md with the contents of a local file
        #[arg(long)]
        file: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// View or update a Bot's profile (handle, space, persistent flag)
    Profile {
        /// Bot session id, unique prefix, handle, or title
        bot: String,
        /// Set or update the Bot's @handle
        #[arg(long)]
        handle: Option<String>,
        /// Bind the Bot to a Space id
        #[arg(long)]
        space: Option<String>,
        /// Toggle persistent auto-resume on @mention
        #[arg(long)]
        persistent: Option<bool>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Manage Bot work items / tickets (`open`, `working`, `needs_you`, `done`, `failed`)
    Item {
        #[command(subcommand)]
        action: BotItemAction,
    },
    /// Manage a Space's default Coordinator Bot ("Offdesk Bot")
    Coordinator {
        #[command(subcommand)]
        action: CoordinatorAction,
    },
}

#[derive(Subcommand)]
pub enum CoordinatorAction {
    /// Show the Space's current Coordinator Bot and Space Bot directory
    Get {
        /// Space id, prefix, or name
        #[arg(long)]
        space: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Promote an existing Bot to be the Space's Coordinator Bot
    Set {
        /// Bot session id, unique prefix, handle, or title
        bot: String,
        /// Space id, prefix, or name
        #[arg(long)]
        space: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Auto-provision a default "Offdesk Bot" coordinator in a Space
    Provision {
        /// Space id, prefix, or name
        #[arg(long)]
        space: String,
        /// Target machine id or name (defaults to the only online machine)
        #[arg(long)]
        machine: Option<String>,
        /// Agent engine (claude|codex|grok|kimi)
        #[arg(long, default_value = "claude")]
        agent: String,
        /// Working directory (defaults to Space's default_cwd)
        #[arg(long)]
        cwd: Option<String>,
        /// Optional custom title (defaults to "Offdesk Bot")
        #[arg(long)]
        title: Option<String>,
        /// Optional custom @handle (defaults to "offdesk-bot")
        #[arg(long)]
        handle: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Unset the Space's Coordinator Bot without deleting the Bot
    Unset {
        /// Space id, prefix, or name
        #[arg(long)]
        space: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
}

#[derive(Subcommand)]
pub enum BotItemAction {
    /// List items for a Bot (or all Bots when omitted)
    Ls {
        /// Optional Bot session id, prefix, handle, or title
        bot: Option<String>,
        /// Filter by status (open|working|needs_you|done|failed)
        #[arg(long)]
        status: Option<String>,
        /// Shortcut for `--status needs_you`
        #[arg(long)]
        needs_you: bool,
        /// Filter by space id (when listing across all bots)
        #[arg(long)]
        space: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Create a new Bot work item
    Add {
        /// Bot session id, prefix, handle, or title
        bot: String,
        /// Short title for the work item
        title: String,
        /// Optional details/description
        #[arg(long, default_value = "")]
        body: String,
        /// Item kind (task|ticket|question|pr|draft|handoff)
        #[arg(long, default_value = "task")]
        kind: String,
        /// Initial status (open|working|needs_you|done|failed)
        #[arg(long, default_value = "open")]
        status: String,
        /// Optional linked draft id
        #[arg(long)]
        draft: Option<String>,
        /// Optional linked todo id
        #[arg(long)]
        todo: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Update a Bot work item's status or details
    Update {
        /// Item id
        item_id: String,
        /// New status (open|working|needs_you|done|failed)
        #[arg(long)]
        status: Option<String>,
        /// New title
        #[arg(long)]
        title: Option<String>,
        /// New body
        #[arg(long)]
        body: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Delete a Bot work item
    Rm {
        /// Item id
        item_id: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct DocResponse {
    session_id: String,
    content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct BotProfile {
    session_id: String,
    title: String,
    handle: Option<String>,
    space_id: Option<String>,
    persistent: bool,
    soul_md: String,
    memory_md: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct BotItem {
    id: String,
    user_id: String,
    space_id: Option<String>,
    bot_session_id: String,
    kind: String,
    title: String,
    body: String,
    status: String,
    metadata_json: String,
    draft_id: Option<String>,
    todo_id: Option<String>,
    created_at: i64,
    updated_at: i64,
}

/// Resolve a Bot by exact id, unique id prefix, `@handle`, or case-insensitive title.
pub fn resolve_bot<'a>(
    query: &str,
    sessions: &'a [AgentSessionInfo],
) -> Result<&'a AgentSessionInfo, CliError> {
    let trimmed = query.trim().trim_start_matches('@');
    if let Ok(bot) = resolve_prefix(trimmed, sessions, |s| s.id.as_str()) {
        return Ok(bot);
    }

    let handle_matches: Vec<&AgentSessionInfo> = sessions
        .iter()
        .filter(|s| {
            s.handle
                .as_deref()
                .map(|h| h.eq_ignore_ascii_case(trimmed))
                .unwrap_or(false)
        })
        .collect();
    if handle_matches.len() == 1 {
        return Ok(handle_matches[0]);
    }

    let title_matches: Vec<&AgentSessionInfo> = sessions
        .iter()
        .filter(|s| s.title.eq_ignore_ascii_case(trimmed))
        .collect();
    match title_matches.len() {
        1 => Ok(title_matches[0]),
        0 => Err(CliError::Usage(format!("no bot matching '{query}'"))),
        _ => {
            let candidates = title_matches
                .iter()
                .map(|b| format!("  {}  {}", b.id, b.title))
                .collect::<Vec<_>>()
                .join("\n");
            Err(CliError::Usage(format!(
                "'{query}' is ambiguous — candidates:\n{candidates}"
            )))
        }
    }
}

async fn list_sessions(client: &HubClient) -> Result<Vec<AgentSessionInfo>, CliError> {
    client.call(Method::GET, "/agent-sessions", None).await
}

pub async fn run(client: &HubClient, action: BotAction) -> Result<(), CliError> {
    match action {
        BotAction::Adopt { terminal, name, role, handle, group, space, manager, json } => {
            super::terminal_bots::adopt(client, terminal, name, role, handle, group, space, manager, json).await
        }
        BotAction::Spawn {
            name,
            role,
            dir,
            worktree,
            engine,
            model,
            effort,
            manager,
            space,
            machine,
            json,
        } => {
            super::delegation::spawn(
                client,
                super::delegation::SpawnArgs {
                    name,
                    role,
                    dir,
                    worktree,
                    engine,
                    model,
                    effort,
                    manager,
                    space,
                    machine,
                    json,
                },
            )
            .await
        }
        BotAction::Model {
            model,
            engine,
            effort,
            bot,
            list,
            no_carry_context,
            json,
        } => {
            super::terminal_bots::model(
                client,
                super::terminal_bots::BotModelArgs {
                    model,
                    engine,
                    effort,
                    bot,
                    list,
                    carry_context: !no_carry_context,
                    json,
                },
            )
            .await
        }
        BotAction::Whoami { json } => super::terminal_bots::whoami(client, json).await,
        BotAction::Show { bot, json } => super::terminal_bots::show(client, bot, json).await,
        BotAction::Archive { bot, force } => super::terminal_bots::archive(client, bot, force).await,
        BotAction::Restore { bot, json } => super::terminal_bots::restore(client, bot, json).await,
        BotAction::Restart { bot, force, fresh, json } => {
            super::terminal_bots::restart(client, bot, force, fresh, json).await
        }
        BotAction::RuntimeMode {
            bot,
            mode,
            all,
            wake,
            no_wake,
            no_carry_context,
            force,
            json,
        } => {
            let wake_opt = if wake {
                Some(true)
            } else if no_wake {
                Some(false)
            } else {
                None
            };
            super::terminal_bots::runtime_mode(
                client,
                bot,
                mode,
                all,
                wake_opt,
                !no_carry_context,
                force,
                json,
            )
            .await
        }
        BotAction::Fork {
            terminal_id,
            name,
            handle,
            role,
            group,
            space,
            no_soul,
            no_rules,
            json,
        } => {
            super::terminal_bots::fork(
                client,
                super::terminal_bots::ForkBotArgs {
                    terminal_id,
                    name,
                    handle,
                    role,
                    group,
                    space,
                    inherit_soul: !no_soul,
                    inherit_rules: !no_rules,
                    json,
                },
            )
            .await
        }
        BotAction::Set {
            bot,
            name,
            handle,
            role,
            group,
            due,
            due_label,
            status_text,
            avatar,
            color,
            avatar_file,
            clear_avatar_image,
            space,
            manager,
            no_manager,
        } => {
            let is_manager = if manager {
                Some(true)
            } else if no_manager {
                Some(false)
            } else {
                None
            };
            super::terminal_bots::set(
                client,
                super::terminal_bots::SetBotArgs {
                    bot,
                    name,
                    handle,
                    role,
                    group,
                    due,
                    due_label,
                    status_text,
                    avatar,
                    color,
                    avatar_file,
                    clear_avatar_image,
                    space,
                    is_manager,
                },
            )
            .await
        }
        BotAction::Avatars { json } => {
            super::terminal_bots::list_avatars(json);
            Ok(())
        }
        BotAction::Ls { space, archived: true, json, .. } => {
            let bots = super::terminal_bots::list_archived_bots_raw(client, space.as_deref()).await?;
            if json {
                super::out_line(&super::json_pretty(&bots)?);
            } else if bots.is_empty() {
                super::out_line("(no archived terminal bots)");
            } else {
                super::terminal_bots::print_terminal_bots(client, &bots).await;
            }
            Ok(())
        }
        BotAction::Ls { space, terminal: true, archived: false, json } => {
            let bots = super::terminal_bots::list_bots_raw(client, space.as_deref()).await?;
            if json {
                super::out_line(&super::json_pretty(&bots)?);
            } else if bots.is_empty() {
                super::out_line("(no terminal bots)");
            } else {
                super::terminal_bots::print_terminal_bots(client, &bots).await;
            }
            Ok(())
        }
        BotAction::Ls { space, terminal: false, archived: false, json } => {
            let mut sessions = list_sessions(client).await?;
            if let Some(ref sp) = space {
                sessions.retain(|s| s.space_id.as_deref() == Some(sp.as_str()));
            }
            if json {
                super::out_line(&super::json_pretty(&sessions)?);
                return Ok(());
            }
            // Terminal Bots first; best effort so an older hub never breaks the legacy list
            let terminal_bots = super::terminal_bots::list_bots_raw(client, None)
                .await
                .unwrap_or_default();
            if !terminal_bots.is_empty() {
                super::terminal_bots::print_terminal_bots(client, &terminal_bots).await;
                if !sessions.is_empty() {
                    super::out_line("");
                    super::out_line("Legacy Bots");
                }
            }
            if sessions.is_empty() {
                if terminal_bots.is_empty() {
                    super::out_line("(no bots)");
                }
                return Ok(());
            }
            super::out_line(&format!(
                "{:<10} {:<16} {:<16} {:<10} {:<12} {}",
                "ID", "HANDLE", "TITLE", "ENGINE", "STATUS", "PERSISTENT"
            ));
            for s in &sessions {
                let handle = s
                    .handle
                    .as_deref()
                    .map(|h| format!("@{h}"))
                    .unwrap_or_else(|| "-".to_string());
                let persistent = if s.persistent.unwrap_or(false) { "yes" } else { "no" };
                super::out_line(&format!(
                    "{:<10} {:<16} {:<16} {:<10} {:<12} {}",
                    short_id(&s.id),
                    handle,
                    s.title,
                    format!("{:?}", s.agent_kind).to_ascii_lowercase(),
                    format!("{:?}", s.status).to_ascii_lowercase(),
                    persistent,
                ));
            }
            Ok(())
        }
        BotAction::Soul {
            bot,
            set,
            file,
            json,
        } => {
            let sessions = list_sessions(client).await?;
            let target = resolve_bot(&bot, &sessions)?;
            let path = format!("/bots/{}/soul", target.id);
            let resp: DocResponse = if let Some(file_path) = file {
                let content = std::fs::read_to_string(&file_path)
                    .map_err(|e| CliError::Usage(format!("failed to read '{file_path}': {e}")))?;
                let body = serde_json::json!({ "content": content });
                client.call(Method::PUT, &path, Some(&body)).await?
            } else if let Some(content) = set {
                let body = serde_json::json!({ "content": content });
                client.call(Method::PUT, &path, Some(&body)).await?
            } else {
                client.call(Method::GET, &path, None).await?
            };
            if json {
                super::out_line(&super::json_pretty(&resp)?);
            } else if resp.content.is_empty() {
                super::out_line("(SOUL.md is empty)");
            } else {
                super::out_line(&resp.content);
            }
            Ok(())
        }
        BotAction::Memory {
            bot,
            set,
            append,
            file,
            json,
        } => {
            let sessions = list_sessions(client).await?;
            let target = resolve_bot(&bot, &sessions)?;
            let path = format!("/bots/{}/memory", target.id);
            let resp: DocResponse = if let Some(file_path) = file {
                let content = std::fs::read_to_string(&file_path)
                    .map_err(|e| CliError::Usage(format!("failed to read '{file_path}': {e}")))?;
                let body = serde_json::json!({ "content": content, "append": false });
                client.call(Method::PUT, &path, Some(&body)).await?
            } else if let Some(content) = append {
                let body = serde_json::json!({ "content": content, "append": true });
                client.call(Method::PUT, &path, Some(&body)).await?
            } else if let Some(content) = set {
                let body = serde_json::json!({ "content": content, "append": false });
                client.call(Method::PUT, &path, Some(&body)).await?
            } else {
                client.call(Method::GET, &path, None).await?
            };
            if json {
                super::out_line(&super::json_pretty(&resp)?);
            } else if resp.content.is_empty() {
                super::out_line("(MEMORY.md is empty)");
            } else {
                super::out_line(&resp.content);
            }
            Ok(())
        }
        BotAction::Profile {
            bot,
            handle,
            space,
            persistent,
            json,
        } => {
            let sessions = list_sessions(client).await?;
            let target = resolve_bot(&bot, &sessions)?;
            let path = format!("/bots/{}/profile", target.id);
            let profile: BotProfile =
                if handle.is_some() || space.is_some() || persistent.is_some() {
                    let mut body = serde_json::Map::new();
                    if let Some(h) = handle {
                        body.insert("handle".to_string(), serde_json::json!(h));
                    }
                    if let Some(s) = space {
                        body.insert("space_id".to_string(), serde_json::json!(s));
                    }
                    if let Some(p) = persistent {
                        body.insert("persistent".to_string(), serde_json::json!(p));
                    }
                    let val = serde_json::Value::Object(body);
                    client.call(Method::PATCH, &path, Some(&val)).await?
                } else {
                    client.call(Method::GET, &path, None).await?
                };
            if json {
                super::out_line(&super::json_pretty(&profile)?);
            } else {
                super::out_line(&format!(
                    "{} ({}) handle={} persistent={} space={}",
                    profile.title,
                    short_id(&profile.session_id),
                    profile.handle.as_deref().unwrap_or("-"),
                    profile.persistent,
                    profile.space_id.as_deref().unwrap_or("-"),
                ));
            }
            Ok(())
        }
        BotAction::Item { action } => run_item(client, action).await,
        BotAction::Coordinator { action } => run_coordinator(client, action).await,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SpaceBotDirectoryEntry {
    session_id: String,
    title: String,
    handle: String,
    status: String,
    is_coordinator: bool,
    persistent: bool,
    soul_excerpt: String,
    active_items_count: usize,
    needs_you_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SpaceCoordinatorResponse {
    space_id: String,
    coordinator: Option<AgentSessionInfo>,
    directory: Vec<SpaceBotDirectoryEntry>,
}

fn print_coordinator_response(resp: &SpaceCoordinatorResponse, json: bool) -> Result<(), CliError> {
    if json {
        super::out_line(&super::json_pretty(resp)?);
        return Ok(());
    }
    match &resp.coordinator {
        Some(c) => {
            let handle = c
                .handle
                .as_deref()
                .map(|h| format!("@{h}"))
                .unwrap_or_else(|| c.title.clone());
            super::out_line(&format!(
                "Coordinator: {} ({}) [{}] {:?}",
                handle,
                short_id(&c.id),
                c.title,
                c.status
            ));
        }
        None => super::out_line("Coordinator: (none)"),
    }
    if !resp.directory.is_empty() {
        super::out_line(&format!(
            "{:<10} {:<16} {:<10} {:<6} {:<8} {}",
            "ID", "HANDLE", "STATUS", "COORD", "ITEMS", "TITLE"
        ));
        for entry in &resp.directory {
            super::out_line(&format!(
                "{:<10} {:<16} {:<10} {:<6} {:<8} {}",
                short_id(&entry.session_id),
                format!("@{}", entry.handle),
                entry.status,
                if entry.is_coordinator { "yes" } else { "-" },
                entry.active_items_count,
                entry.title,
            ));
        }
    }
    Ok(())
}

async fn run_coordinator(client: &HubClient, action: CoordinatorAction) -> Result<(), CliError> {
    let spaces = client.spaces().await?;
    match action {
        CoordinatorAction::Get { space, json } => {
            let sp = super::spaces::resolve_space(&space, &spaces)?;
            let path = format!("/spaces/{}/coordinator", sp.id);
            let resp: SpaceCoordinatorResponse = client.call(Method::GET, &path, None).await?;
            print_coordinator_response(&resp, json)
        }
        CoordinatorAction::Set { bot, space, json } => {
            let sp = super::spaces::resolve_space(&space, &spaces)?;
            let sessions = list_sessions(client).await?;
            let target = resolve_bot(&bot, &sessions)?;
            let path = format!("/spaces/{}/coordinator", sp.id);
            let body = serde_json::json!({ "session_id": target.id });
            let resp: SpaceCoordinatorResponse =
                client.call(Method::PUT, &path, Some(&body)).await?;
            print_coordinator_response(&resp, json)
        }
        CoordinatorAction::Provision {
            space,
            machine,
            agent,
            cwd,
            title,
            handle,
            json,
        } => {
            let sp = super::spaces::resolve_space(&space, &spaces)?;
            let machines = client.machines().await?;
            let target_machine = if let Some(ref query) = machine {
                machines
                    .iter()
                    .find(|m| m.id == *query || m.name.eq_ignore_ascii_case(query))
                    .ok_or_else(|| CliError::Usage(format!("no online machine matching '{query}'")))?
            } else if machines.len() == 1 {
                &machines[0]
            } else {
                return Err(CliError::Usage(
                    "specify --machine <id|name> when multiple or zero machines are online"
                        .to_string(),
                ));
            };

            let mut body = serde_json::Map::new();
            body.insert("machine_id".to_string(), serde_json::json!(target_machine.id));
            body.insert("agent_kind".to_string(), serde_json::json!(agent));
            if let Some(c) = cwd {
                body.insert("cwd".to_string(), serde_json::json!(c));
            }
            if let Some(t) = title {
                body.insert("title".to_string(), serde_json::json!(t));
            }
            if let Some(h) = handle {
                body.insert("handle".to_string(), serde_json::json!(h));
            }
            let val = serde_json::Value::Object(body);
            let path = format!("/spaces/{}/coordinator", sp.id);
            let resp: SpaceCoordinatorResponse =
                client.call(Method::PUT, &path, Some(&val)).await?;
            print_coordinator_response(&resp, json)
        }
        CoordinatorAction::Unset { space, json } => {
            let sp = super::spaces::resolve_space(&space, &spaces)?;
            let path = format!("/spaces/{}/coordinator", sp.id);
            let resp: SpaceCoordinatorResponse = client.call(Method::DELETE, &path, None).await?;
            print_coordinator_response(&resp, json)
        }
    }
}

async fn run_item(client: &HubClient, action: BotItemAction) -> Result<(), CliError> {
    match action {
        BotItemAction::Ls {
            bot,
            status,
            needs_you,
            space,
            json,
        } => {
            let effective_status = if needs_you {
                Some("needs_you".to_string())
            } else {
                status
            };
            let items: Vec<BotItem> = if let Some(bot_query) = bot {
                let sessions = list_sessions(client).await?;
                let target = resolve_bot(&bot_query, &sessions)?;
                let path = match effective_status.as_deref() {
                    Some(st) => format!("/bots/{}/items?status={}", target.id, st),
                    None => format!("/bots/{}/items", target.id),
                };
                client.call(Method::GET, &path, None).await?
            } else {
                let mut qs: Vec<String> = Vec::new();
                if let Some(st) = effective_status.as_deref() {
                    qs.push(format!("status={st}"));
                }
                if let Some(sp) = space.as_deref() {
                    qs.push(format!("space_id={sp}"));
                }
                let path = if qs.is_empty() {
                    "/bot-items".to_string()
                } else {
                    format!("/bot-items?{}", qs.join("&"))
                };
                client.call(Method::GET, &path, None).await?
            };
            if json {
                super::out_line(&super::json_pretty(&items)?);
                return Ok(());
            }
            if items.is_empty() {
                super::out_line("(no bot items)");
                return Ok(());
            }
            super::out_line(&format!(
                "{:<10} {:<10} {:<10} {:<10} {}",
                "ID", "STATUS", "KIND", "BOT", "TITLE"
            ));
            for item in &items {
                super::out_line(&format!(
                    "{:<10} {:<10} {:<10} {:<10} {}",
                    short_id(&item.id),
                    item.status,
                    item.kind,
                    short_id(&item.bot_session_id),
                    item.title,
                ));
            }
            Ok(())
        }
        BotItemAction::Add {
            bot,
            title,
            body,
            kind,
            status,
            draft,
            todo,
            json,
        } => {
            let sessions = list_sessions(client).await?;
            let target = resolve_bot(&bot, &sessions)?;
            let payload = serde_json::json!({
                "title": title,
                "body": body,
                "kind": kind,
                "status": status,
                "draft_id": draft,
                "todo_id": todo,
            });
            let path = format!("/bots/{}/items", target.id);
            let created: BotItem = client.call(Method::POST, &path, Some(&payload)).await?;
            if json {
                super::out_line(&super::json_pretty(&created)?);
            } else {
                super::out_line(&format!(
                    "created item {} [{}] {}",
                    short_id(&created.id),
                    created.status,
                    created.title
                ));
            }
            Ok(())
        }
        BotItemAction::Update {
            item_id,
            status,
            title,
            body,
            json,
        } => {
            let mut map = serde_json::Map::new();
            if let Some(st) = status {
                map.insert("status".to_string(), serde_json::json!(st));
            }
            if let Some(t) = title {
                map.insert("title".to_string(), serde_json::json!(t));
            }
            if let Some(b) = body {
                map.insert("body".to_string(), serde_json::json!(b));
            }
            let payload = serde_json::Value::Object(map);
            let path = format!("/bot-items/{item_id}");
            let updated: BotItem = client.call(Method::PATCH, &path, Some(&payload)).await?;
            if json {
                super::out_line(&super::json_pretty(&updated)?);
            } else {
                super::out_line(&format!(
                    "updated item {} [{}] {}",
                    short_id(&updated.id),
                    updated.status,
                    updated.title
                ));
            }
            Ok(())
        }
        BotItemAction::Rm { item_id } => {
            let path = format!("/bot-items/{item_id}");
            client.call_empty(Method::DELETE, &path, None).await?;
            super::out_line(&format!("deleted item {}", short_id(&item_id)));
            Ok(())
        }
    }
}
