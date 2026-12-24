//! Shared Bot Group Chat Room CLI commands (`offdesk group ls | read | reply | stop`).
//!
//! Bots inside a terminal run `offdesk group reply <group-id> "<text>"` to post their
//! reply to the shared group room (carrying `$OFFDESK_TERMINAL_ID` in `X-Offdesk-Terminal-Id`).

use std::io::Read;

use clap::Subcommand;
use reqwest::Method;
use serde::Deserialize;
use serde_json::{json, Value};

use super::terminal_bots::{terminal_id_from_env, urlencode};
use crate::client::HubClient;
use crate::resolve::short_id;
use crate::CliError;

#[derive(Subcommand, Debug)]
pub enum GroupAction {
    /// List active Bot group chat rooms
    #[command(visible_alias = "list")]
    Ls {
        /// Optional Space id to filter by
        #[arg(long)]
        space: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Read members and recent messages of a Bot group chat room
    Read {
        /// Group id (or unique prefix)
        group: String,
        /// Maximum messages to fetch
        #[arg(long, default_value_t = 50)]
        limit: i64,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Post a Bot reply into a shared group chat room (mentioning @handle hands off to that teammate)
    Reply {
        /// Group id (or unique prefix)
        group: String,
        /// Optional triggering root message id
        #[arg(long)]
        root: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
        /// Reply text (`-` reads from stdin)
        #[arg(required = true)]
        text: Vec<String>,
    },
    /// Trigger the Human Stop Circuit-Breaker for a group room (owner only)
    Stop {
        /// Group id (or unique prefix)
        group: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
}

#[derive(Debug, Deserialize)]
struct GroupMember {
    bot_name: String,
    bot_handle: String,
}

#[derive(Debug, Deserialize)]
struct GroupMessage {
    seq: i64,
    author_kind: String,
    author_name: String,
    text: String,
    #[serde(default)]
    hop_depth: i64,
    #[serde(default)]
    status: String,
}

#[derive(Debug, Deserialize)]
struct GroupSummary {
    id: String,
    name: String,
    #[serde(default)]
    stopped_through_seq: i64,
    #[serde(default)]
    latest_seq: i64,
    #[serde(default)]
    members: Vec<GroupMember>,
    #[serde(default)]
    last_message: Option<GroupMessage>,
}

#[derive(Debug, Deserialize)]
struct GroupDetail {
    id: String,
    name: String,
    #[serde(default)]
    stopped_through_seq: i64,
    #[serde(default)]
    members: Vec<GroupMember>,
    #[serde(default)]
    messages: Vec<GroupMessage>,
}

pub async fn run(client: &HubClient, action: GroupAction) -> Result<(), CliError> {
    match action {
        GroupAction::Ls { space, json } => ls(client, space.as_deref(), json).await,
        GroupAction::Read { group, limit, json } => read(client, &group, limit, json).await,
        GroupAction::Reply {
            group,
            root,
            json,
            text,
        } => reply(client, &group, root.as_deref(), &text, json).await,
        GroupAction::Stop { group, json } => stop(client, &group, json).await,
    }
}

async fn ls(client: &HubClient, space: Option<&str>, json_out: bool) -> Result<(), CliError> {
    let terminal = terminal_id_from_env();
    let path = match space.map(str::trim).filter(|s| !s.is_empty()) {
        Some(sid) => format!("/bot-groups?space_id={}", urlencode(sid)),
        None => "/bot-groups".to_string(),
    };
    let raw: Value = client
        .call_bot(Method::GET, &path, None, terminal.as_deref())
        .await?;
    if json_out {
        super::out_line(&super::json_pretty(&raw)?);
        return Ok(());
    }
    let groups: Vec<GroupSummary> = serde_json::from_value(raw)
        .map_err(|e| CliError::Protocol(format!("unexpected hub response: {e}")))?;
    if groups.is_empty() {
        super::out_line("(no bot groups)");
        return Ok(());
    }
    for g in groups {
        let handles: Vec<String> = g
            .members
            .iter()
            .map(|m| format!("@{}", m.bot_handle))
            .collect();
        let preview = g
            .last_message
            .as_ref()
            .map(|m| {
                let compact = m.text.split_whitespace().collect::<Vec<_>>().join(" ");
                let clipped: String = if compact.chars().count() > 60 {
                    format!("{}…", compact.chars().take(60).collect::<String>())
                } else {
                    compact
                };
                format!(" | #{}: {}: {}", m.seq, m.author_name, clipped)
            })
            .unwrap_or_default();
        let stopped_tag = if g.stopped_through_seq > 0 && g.stopped_through_seq >= g.latest_seq {
            " [stopped]"
        } else {
            ""
        };
        super::out_line(&format!(
            "{}  {} ({}){stopped_tag}{preview}",
            short_id(&g.id),
            g.name,
            handles.join(", ")
        ));
    }
    Ok(())
}

async fn read(
    client: &HubClient,
    group: &str,
    limit: i64,
    json_out: bool,
) -> Result<(), CliError> {
    let terminal = terminal_id_from_env();
    let path = format!(
        "/bot-groups/{}?limit={}",
        urlencode(group.trim()),
        limit.clamp(1, 500)
    );
    let raw: Value = client
        .call_bot(Method::GET, &path, None, terminal.as_deref())
        .await?;
    if json_out {
        super::out_line(&super::json_pretty(&raw)?);
        return Ok(());
    }
    let detail: GroupDetail = serde_json::from_value(raw)
        .map_err(|e| CliError::Protocol(format!("unexpected hub response: {e}")))?;
    let roster: Vec<String> = detail
        .members
        .iter()
        .map(|m| format!("@{} ({})", m.bot_handle, m.bot_name))
        .collect();
    super::out_line(&format!("{} ({})", detail.name, detail.id));
    super::out_line(&format!("Members: {}", roster.join(", ")));
    if detail.stopped_through_seq > 0 {
        super::out_line(&format!(
            "Stopped through seq: #{}",
            detail.stopped_through_seq
        ));
    }
    super::out_line("");
    if detail.messages.is_empty() {
        super::out_line("(no messages yet)");
        return Ok(());
    }
    for m in detail.messages {
        let tag = if m.status == "stopped" {
            " [stopped]"
        } else if m.hop_depth > 0 {
            ""
        } else {
            ""
        };
        super::out_line(&format!(
            "[#{}] {} ({}){tag}: {}",
            m.seq, m.author_name, m.author_kind, m.text
        ));
    }
    Ok(())
}

fn resolve_reply_text(parts: &[String]) -> Result<String, CliError> {
    let joined = parts.join(" ");
    let text = if joined.trim() == "-" {
        let mut buf = String::new();
        std::io::stdin()
            .read_to_string(&mut buf)
            .map_err(|e| CliError::Usage(format!("failed reading stdin: {e}")))?;
        buf
    } else {
        joined
    };
    if text.trim().is_empty() {
        return Err(CliError::Usage("reply text cannot be empty".into()));
    }
    Ok(text)
}

async fn reply(
    client: &HubClient,
    group: &str,
    root: Option<&str>,
    text_parts: &[String],
    json_out: bool,
) -> Result<(), CliError> {
    let terminal = terminal_id_from_env();
    let text = resolve_reply_text(text_parts)?;
    let mut payload = json!({ "text": text });
    if let Some(root_id) = root.map(str::trim).filter(|s| !s.is_empty()) {
        payload["root_message_id"] = json!(root_id);
    }
    // Bot terminal calls `/reply`; owner outside a Bot terminal posts via `/messages`.
    let path = if terminal.is_some() {
        format!("/bot-groups/{}/reply", urlencode(group.trim()))
    } else {
        format!("/bot-groups/{}/messages", urlencode(group.trim()))
    };
    let raw: Value = client
        .call_bot(Method::POST, &path, Some(&payload), terminal.as_deref())
        .await?;
    if json_out {
        super::out_line(&super::json_pretty(&raw)?);
        return Ok(());
    }
    let seq = raw
        .get("message")
        .and_then(|m| m.get("seq"))
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let halted = raw.get("halted").and_then(Value::as_bool).unwrap_or(false);
    let dispatched = raw
        .get("dispatched_bot_ids")
        .and_then(Value::as_array)
        .map(|a| a.len())
        .unwrap_or(0);
    if halted {
        let reason = raw
            .get("halt_reason")
            .and_then(Value::as_str)
            .unwrap_or("halted");
        super::out_line(&format!(
            "Posted #{seq} (handoffs halted: {reason})"
        ));
    } else if dispatched > 0 {
        super::out_line(&format!(
            "Posted #{seq} (handed off to {dispatched} teammate(s))"
        ));
    } else {
        super::out_line(&format!("Posted #{seq}"));
    }
    Ok(())
}

async fn stop(client: &HubClient, group: &str, json_out: bool) -> Result<(), CliError> {
    let terminal = terminal_id_from_env();
    let path = format!("/bot-groups/{}/stop", urlencode(group.trim()));
    let raw: Value = client
        .call_bot(Method::POST, &path, None, terminal.as_deref())
        .await?;
    if json_out {
        super::out_line(&super::json_pretty(&raw)?);
        return Ok(());
    }
    let seq = raw
        .get("stopped_through_seq")
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let canceled = raw
        .get("canceled_deliveries")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    super::out_line(&format!(
        "Stopped group through #{seq} ({canceled} pending delivery(ies) canceled)"
    ));
    Ok(())
}
