use clap::Subcommand;
use offdesk_protocol::AgentSessionInfo;
use reqwest::Method;
use serde::{Deserialize, Serialize};

use crate::client::HubClient;
use crate::resolve::{resolve_prefix, short_id};
use crate::CliError;

#[derive(Subcommand)]
pub enum BotAction {
    /// List persistent and active Bots
    Ls {
        /// Filter by space id
        #[arg(long)]
        space: Option<String>,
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
        BotAction::Ls { space, json } => {
            let mut sessions = list_sessions(client).await?;
            if let Some(ref sp) = space {
                sessions.retain(|s| s.space_id.as_deref() == Some(sp.as_str()));
            }
            if json {
                super::out_line(&super::json_pretty(&sessions)?);
                return Ok(());
            }
            if sessions.is_empty() {
                super::out_line("(no bots)");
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
