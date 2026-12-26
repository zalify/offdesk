//! Shared Bot Group Chat Room CLI commands (`offdesk group ls | create | read | reply | stop`).
//!
//! Bots inside a terminal run `offdesk group reply <group-id> [--thread <tid>] "<text>"` to post
//! their reply to the shared group room (carrying `$OFFDESK_TERMINAL_ID` in `X-Offdesk-Terminal-Id`).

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
    /// Create a new Bot group chat room (owner only)
    Create {
        /// Group name
        name: String,
        /// Member Bot ids (repeat or comma-separate)
        #[arg(long = "member", short = 'm', required = true, value_delimiter = ',')]
        members: Vec<String>,
        /// Optional Space id to scope the group to
        #[arg(long)]
        space: Option<String>,
        /// Default reply mode: all, mentions, or bot:<bot_id>
        #[arg(long)]
        reply_mode: Option<String>,
        /// Optional group charter / goal (max 500 chars)
        #[arg(long)]
        topic: Option<String>,
        /// Share Bot main terminals instead of isolating per-(group, thread, bot) sessions
        #[arg(long)]
        no_isolate_sessions: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Read members and recent messages of a Bot group chat room
    Read {
        /// Group id (or unique prefix)
        group: String,
        /// Optional topic thread id
        #[arg(long)]
        thread: Option<String>,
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
        /// Optional topic thread id
        #[arg(long)]
        thread: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
        /// Reply text (`-` reads from stdin)
        #[arg(required = true)]
        text: Vec<String>,
    },
    /// Trigger the Human Stop Circuit-Breaker for a group room, thread, or single Bot (owner only)
    Stop {
        /// Group id (or unique prefix)
        group: String,
        /// Optional member Bot id to stop individually without halting other members
        #[arg(long)]
        bot: Option<String>,
        /// Optional topic thread id to stop
        #[arg(long)]
        thread: Option<String>,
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
    status: String,
}

#[derive(Debug, Deserialize)]
struct GroupSummary {
    id: String,
    name: String,
    #[serde(default)]
    reply_mode: String,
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
    topic: String,
    #[serde(default)]
    reply_mode: String,
    #[serde(default)]
    active_thread_id: Option<String>,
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
        GroupAction::Create {
            name,
            members,
            space,
            reply_mode,
            topic,
            no_isolate_sessions,
            json,
        } => {
            create(
                client,
                &name,
                &members,
                space.as_deref(),
                reply_mode.as_deref(),
                topic.as_deref(),
                !no_isolate_sessions,
                json,
            )
            .await
        }
        GroupAction::Read {
            group,
            thread,
            limit,
            json,
        } => read(client, &group, thread.as_deref(), limit, json).await,
        GroupAction::Reply {
            group,
            root,
            thread,
            json,
            text,
        } => reply(client, &group, root.as_deref(), thread.as_deref(), &text, json).await,
        GroupAction::Stop {
            group,
            bot,
            thread,
            json,
        } => stop(client, &group, bot.as_deref(), thread.as_deref(), json).await,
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
        let mode_tag = if !g.reply_mode.is_empty() && g.reply_mode != "all" {
            format!(" [{}]", g.reply_mode)
        } else {
            String::new()
        };
        let stopped_tag = if g.stopped_through_seq > 0 && g.stopped_through_seq >= g.latest_seq {
            " [stopped]"
        } else {
            ""
        };
        super::out_line(&format!(
            "{}  {} ({}){mode_tag}{stopped_tag}{preview}",
            short_id(&g.id),
            g.name,
            handles.join(", ")
        ));
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn create(
    client: &HubClient,
    name: &str,
    members: &[String],
    space: Option<&str>,
    reply_mode: Option<&str>,
    topic: Option<&str>,
    isolate_sessions: bool,
    json_out: bool,
) -> Result<(), CliError> {
    let terminal = terminal_id_from_env();
    let member_bot_ids: Vec<String> = members
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if member_bot_ids.is_empty() {
        return Err(CliError::Usage(
            "at least one --member <bot-id> is required".into(),
        ));
    }
    let mut payload = json!({
        "name": name.trim(),
        "member_bot_ids": member_bot_ids,
        "isolate_sessions": isolate_sessions,
    });
    if let Some(sid) = space.map(str::trim).filter(|s| !s.is_empty()) {
        payload["space_id"] = json!(sid);
    }
    if let Some(mode) = reply_mode.map(str::trim).filter(|s| !s.is_empty()) {
        payload["reply_mode"] = json!(mode);
    }
    if let Some(t) = topic.map(str::trim).filter(|s| !s.is_empty()) {
        payload["topic"] = json!(t);
    }
    let raw: Value = client
        .call_bot(Method::POST, "/bot-groups", Some(&payload), terminal.as_deref())
        .await?;
    if json_out {
        super::out_line(&super::json_pretty(&raw)?);
        return Ok(());
    }
    let created: GroupSummary = serde_json::from_value(raw)
        .map_err(|e| CliError::Protocol(format!("unexpected hub response: {e}")))?;
    let handles: Vec<String> = created
        .members
        .iter()
        .map(|m| format!("@{}", m.bot_handle))
        .collect();
    super::out_line(&format!(
        "Created group {} ({}) with {} [reply_mode={}]",
        created.name,
        created.id,
        handles.join(", "),
        if created.reply_mode.is_empty() {
            "all"
        } else {
            &created.reply_mode
        }
    ));
    Ok(())
}

async fn read(
    client: &HubClient,
    group: &str,
    thread: Option<&str>,
    limit: i64,
    json_out: bool,
) -> Result<(), CliError> {
    let terminal = terminal_id_from_env();
    let mut path = format!(
        "/bot-groups/{}?limit={}",
        urlencode(group.trim()),
        limit.clamp(1, 500)
    );
    if let Some(tid) = thread.map(str::trim).filter(|s| !s.is_empty()) {
        path.push_str(&format!("&thread_id={}", urlencode(tid)));
    }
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
    if let Some(tid) = detail.active_thread_id.as_deref() {
        super::out_line(&format!("Thread: {tid}"));
    }
    if !detail.topic.trim().is_empty() {
        super::out_line(&format!("Topic: {}", detail.topic.trim()));
    }
    if !detail.reply_mode.is_empty() {
        super::out_line(&format!("Reply mode: {}", detail.reply_mode));
    }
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
        } else if m.status == "command" {
            " [command]"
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
    thread: Option<&str>,
    text_parts: &[String],
    json_out: bool,
) -> Result<(), CliError> {
    let terminal = terminal_id_from_env();
    let text = resolve_reply_text(text_parts)?;
    let mut payload = json!({ "text": text });
    if let Some(root_id) = root.map(str::trim).filter(|s| !s.is_empty()) {
        payload["root_message_id"] = json!(root_id);
    }
    if let Some(tid) = thread.map(str::trim).filter(|s| !s.is_empty()) {
        payload["thread_id"] = json!(tid);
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
        super::out_line(&format!("Posted #{seq} (handoffs halted: {reason})"));
    } else if dispatched > 0 {
        super::out_line(&format!(
            "Posted #{seq} (handed off to {dispatched} teammate(s))"
        ));
    } else {
        super::out_line(&format!("Posted #{seq}"));
    }
    Ok(())
}

async fn stop(
    client: &HubClient,
    group: &str,
    bot: Option<&str>,
    thread: Option<&str>,
    json_out: bool,
) -> Result<(), CliError> {
    let terminal = terminal_id_from_env();
    let path = format!("/bot-groups/{}/stop", urlencode(group.trim()));
    let mut payload = serde_json::Map::new();
    if let Some(bid) = bot.map(str::trim).filter(|s| !s.is_empty()) {
        payload.insert("bot_id".to_string(), json!(bid));
    }
    if let Some(tid) = thread.map(str::trim).filter(|s| !s.is_empty()) {
        payload.insert("thread_id".to_string(), json!(tid));
    }
    let body_val = if payload.is_empty() {
        None
    } else {
        Some(Value::Object(payload))
    };
    let raw: Value = client
        .call_bot(Method::POST, &path, body_val.as_ref(), terminal.as_deref())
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
    let scope = match (
        raw.get("stopped_bot_id").and_then(Value::as_str),
        raw.get("thread_id").and_then(Value::as_str),
    ) {
        (Some(bid), Some(tid)) => format!("bot {bid} in thread {tid}"),
        (Some(bid), None) => format!("bot {bid}"),
        (None, Some(tid)) => format!("thread {tid}"),
        (None, None) => "group".to_string(),
    };
    super::out_line(&format!(
        "Stopped {scope} through #{seq} ({canceled} pending delivery(ies) canceled)"
    ));
    Ok(())
}

#[cfg(test)]
mod tests {
    use clap::Parser;

    use super::GroupAction;

    #[derive(Parser)]
    struct TestCli {
        #[command(subcommand)]
        action: GroupAction,
    }

    #[test]
    fn group_v2_subcommands_parse_flags() {
        let create = TestCli::try_parse_from([
            "group",
            "create",
            "War Room",
            "--member",
            "bot-1,bot-2",
            "--reply-mode",
            "bot:bot-1",
            "--topic",
            "Ship v2 cleanly",
            "--no-isolate-sessions",
        ])
        .unwrap();
        match create.action {
            GroupAction::Create {
                name,
                members,
                reply_mode,
                topic,
                no_isolate_sessions,
                ..
            } => {
                assert_eq!(name, "War Room");
                assert_eq!(members, vec!["bot-1", "bot-2"]);
                assert_eq!(reply_mode.as_deref(), Some("bot:bot-1"));
                assert_eq!(topic.as_deref(), Some("Ship v2 cleanly"));
                assert!(no_isolate_sessions);
            }
            other => panic!("expected Create, got {other:?}"),
        }

        let reply = TestCli::try_parse_from([
            "group",
            "reply",
            "g-123",
            "--thread",
            "th-9",
            "--root",
            "m-1",
            "Done",
            "now",
        ])
        .unwrap();
        match reply.action {
            GroupAction::Reply {
                group,
                thread,
                root,
                text,
                ..
            } => {
                assert_eq!(group, "g-123");
                assert_eq!(thread.as_deref(), Some("th-9"));
                assert_eq!(root.as_deref(), Some("m-1"));
                assert_eq!(text, vec!["Done", "now"]);
            }
            other => panic!("expected Reply, got {other:?}"),
        }

        let stop = TestCli::try_parse_from([
            "group",
            "stop",
            "g-123",
            "--bot",
            "bot-1",
            "--thread",
            "th-9",
        ])
        .unwrap();
        match stop.action {
            GroupAction::Stop {
                group,
                bot,
                thread,
                ..
            } => {
                assert_eq!(group, "g-123");
                assert_eq!(bot.as_deref(), Some("bot-1"));
                assert_eq!(thread.as_deref(), Some("th-9"));
            }
            other => panic!("expected Stop, got {other:?}"),
        }
    }
}
