use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::attach;
use crate::client::HubClient;
use crate::commands::delegation::{self, QuestionArgs};
use crate::commands::terminal_bots;
use crate::commands::{json_pretty, out_line, resolve_terminal};
use crate::config::ResolvedConfig;
use crate::resolve::short_id;
use crate::CliError;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentMessageInfo {
    pub id: String,
    pub thread_id: String,
    pub channel: Option<String>,
    pub from_terminal_id: Option<String>,
    pub from_label: String,
    pub to_terminal_id: Option<String>,
    pub to_label: Option<String>,
    pub body: String,
    pub draft_id: Option<String>,
    pub read_at: Option<i64>,
    pub created_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wake_suppressed_reason: Option<String>,
}

#[derive(Serialize)]
pub struct PostAgentMessagePayload<'a> {
    pub body: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channel: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from_terminal_id: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from_label: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub to_terminal_id: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub to_label: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub draft_id: Option<&'a str>,
}

fn current_terminal_id() -> Option<String> {
    std::env::var("OFFDESK_TERMINAL_ID")
        .ok()
        .or_else(|| std::env::var("OFFDESK_SESSION").ok())
        .filter(|s| !s.trim().is_empty())
}

fn infer_project_channel() -> String {
    let cwd = std::env::current_dir()
        .ok()
        .and_then(|p| p.to_str().map(str::to_string))
        .unwrap_or_default();
    let raw = cwd.trim().trim_end_matches('/');
    if raw.is_empty() || raw == "~" || raw == "/" {
        return "general".to_string();
    }
    let segments: Vec<&str> = raw.split('/').filter(|s| !s.is_empty()).collect();
    for (i, seg) in segments.iter().enumerate() {
        if matches!(
            seg.to_ascii_lowercase().as_str(),
            "projects" | "project" | "repos" | "repo" | "code" | "workspace" | "workspaces" | "work" | "dev" | "github"
        ) {
            if let Some(project) = segments.get(i + 1) {
                return (*project).to_string();
            }
        }
    }
    segments.last().copied().unwrap_or("general").to_string()
}

fn default_sender_label(from_id: Option<&str>) -> String {
    if let Ok(name) = std::env::var("OFFDESK_AGENT_NAME") {
        if !name.trim().is_empty() {
            return name;
        }
    }
    if let Some(id) = from_id {
        return short_id(id).to_string();
    }
    infer_project_channel()
}

#[allow(clippy::too_many_arguments)]
pub async fn send(
    client: &HubClient,
    config: &ResolvedConfig,
    to: &str,
    body_parts: Vec<String>,
    thread: Option<String>,
    draft: Option<String>,
    from_label: Option<String>,
    wake: bool,
    json: bool,
) -> Result<(), CliError> {
    let body = body_parts.join(" ");
    if body.trim().is_empty() {
        return Err(CliError::Usage("message body must not be empty".into()));
    }

    let from_id = current_terminal_id();

    // If the caller is an active Bot terminal and `--to` targets another Bot (by `@handle`,
    // handle, name, bot id, or any of its primary/sub-session terminal ids — even while
    // hibernated!), automatically route via `offdesk question @handle` so the Hub wakes the
    // hibernated Bot and delivers reliably instead of silently dropping the message into the
    // unpolled `agent_messages` inbox. Plain non-Bot terminals and archived Bots return `None`
    // here and fall through to `POST /api/messages` (preserving `--thread` / `--wake`).
    if from_id.is_some() {
        if let Ok(bots) = terminal_bots::list_bots_raw(client, None).await {
            if let Some(handle) =
                match_bot_handle_for_msg_target(to, &bots, from_id.as_deref())
            {
                return delegation::question(
                    client,
                    QuestionArgs {
                        bot: handle,
                        text: body,
                        chat: "main".to_string(),
                        json,
                    },
                )
                .await;
            }
        }
    }

    let sender = from_label.unwrap_or_else(|| default_sender_label(from_id.as_deref()));

    // Try resolving `--to` as a live terminal id/prefix; if not found, still allow sending by role label.
    let resolved_term = resolve_terminal(client, to).await.ok();
    let (to_terminal_id, to_label) = match &resolved_term {
        Some(t) => (Some(t.id.as_str()), Some(t.title.as_str())),
        None => (None, Some(to)),
    };

    let msg = client
        .post_agent_message(&PostAgentMessagePayload {
            body: &body,
            thread_id: thread.as_deref(),
            channel: None,
            from_terminal_id: from_id.as_deref(),
            from_label: Some(&sender),
            to_terminal_id,
            to_label,
            draft_id: draft.as_deref(),
        })
        .await?;

    // Optional `--wake`: gently nudge the recipient terminal if resolved so it checks its inbox.
    // Skip PTY injection if targeting self, if a human is actively typing in the recipient
    // terminal, or if the recipient is already polling `offdesk msg wait`.
    if wake {
        if let Some(t) = &resolved_term {
            let is_self = from_id.as_deref() == Some(t.id.as_str());
            if !is_self && msg.wake_suppressed_reason.is_none() {
                let nudge = format!(
                    "# [offdesk msg from {} | thread {}] run: offdesk msg inbox --unread --mark-read",
                    msg.from_label,
                    short_id(&msg.thread_id)
                );
                let frames = attach::plan_send_frames(&nudge, true);
                let device_id = format!("cli-msg-wake-{}", std::process::id());
                let _ =
                    attach::send_inputs(config, &t.machine_id, &t.id, &device_id, &frames).await;
            }
        }
    }

    if json {
        out_line(&json_pretty(&msg)?);
    } else {
        out_line(&format!(
            "sent msg {} (thread {}) -> {}",
            short_id(&msg.id),
            short_id(&msg.thread_id),
            to
        ));
    }
    Ok(())
}

pub async fn post(
    client: &HubClient,
    channel: Option<String>,
    body_parts: Vec<String>,
    draft: Option<String>,
    from_label: Option<String>,
    json: bool,
) -> Result<(), CliError> {
    let body = body_parts.join(" ");
    if body.trim().is_empty() {
        return Err(CliError::Usage("message body must not be empty".into()));
    }
    let ch = channel.unwrap_or_else(infer_project_channel);
    let from_id = current_terminal_id();
    let sender = from_label.unwrap_or_else(|| default_sender_label(from_id.as_deref()));

    let msg = client
        .post_agent_message(&PostAgentMessagePayload {
            body: &body,
            thread_id: None,
            channel: Some(&ch),
            from_terminal_id: from_id.as_deref(),
            from_label: Some(&sender),
            to_terminal_id: None,
            to_label: None,
            draft_id: draft.as_deref(),
        })
        .await?;

    if json {
        out_line(&json_pretty(&msg)?);
    } else {
        out_line(&format!(
            "posted {} to #{} ({})",
            short_id(&msg.id),
            ch,
            msg.from_label
        ));
    }
    Ok(())
}

pub async fn inbox(
    client: &HubClient,
    to: Option<String>,
    unread: bool,
    mark_read: bool,
    limit: usize,
    json: bool,
) -> Result<(), CliError> {
    let target = to.or_else(current_terminal_id);
    let msgs = client
        .list_agent_messages(target.as_deref(), None, None, unread, limit)
        .await?;

    if mark_read && !msgs.is_empty() {
        let ids: Vec<String> = msgs.iter().map(|m| m.id.clone()).collect();
        let _ = client.mark_agent_messages_read(&ids).await;
    }

    if json {
        out_line(&json_pretty(&msgs)?);
        return Ok(());
    }
    if msgs.is_empty() {
        out_line("inbox empty");
        return Ok(());
    }
    for m in msgs {
        let draft_tag = m
            .draft_id
            .as_deref()
            .map(|d| format!(" [draft:{}]", short_id(d)))
            .unwrap_or_default();
        let status = if m.read_at.is_none() { "●" } else { "○" };
        out_line(&format!(
            "{} [thread {}] {}{}: {}",
            status,
            short_id(&m.thread_id),
            m.from_label,
            draft_tag,
            m.body
        ));
    }
    Ok(())
}

pub async fn tail(
    client: &HubClient,
    channel: Option<String>,
    thread: Option<String>,
    limit: usize,
    json: bool,
) -> Result<(), CliError> {
    let ch = if thread.is_some() {
        channel
    } else {
        Some(channel.unwrap_or_else(infer_project_channel))
    };
    let msgs = client
        .list_agent_messages(None, ch.as_deref(), thread.as_deref(), false, limit)
        .await?;

    if json {
        out_line(&json_pretty(&msgs)?);
        return Ok(());
    }
    if msgs.is_empty() {
        out_line("no messages");
        return Ok(());
    }
    for m in msgs {
        let scope = m
            .channel
            .as_deref()
            .map(|c| format!("#{c}"))
            .unwrap_or_else(|| format!("thread {}", short_id(&m.thread_id)));
        let draft_tag = m
            .draft_id
            .as_deref()
            .map(|d| format!(" [draft:{}]", short_id(d)))
            .unwrap_or_default();
        out_line(&format!("[{}] {}{}: {}", scope, m.from_label, draft_tag, m.body));
    }
    Ok(())
}

pub async fn wait(
    client: &HubClient,
    thread: &str,
    timeout_secs: u64,
    json: bool,
) -> Result<(), CliError> {
    let my_id = current_terminal_id();
    let deadline = Instant::now() + Duration::from_secs(timeout_secs.max(1));

    // Snapshot existing message count so we wait for a NEW reply.
    let initial = client
        .list_agent_messages_with_waiter(None, None, Some(thread), my_id.as_deref(), false, 50)
        .await?;
    let mut seen_ids: std::collections::HashSet<String> =
        initial.into_iter().map(|m| m.id).collect();

    loop {
        if Instant::now() >= deadline {
            return Err(CliError::WaitTimeout);
        }
        tokio::time::sleep(Duration::from_millis(800)).await;
        let msgs = client
            .list_agent_messages_with_waiter(None, None, Some(thread), my_id.as_deref(), false, 50)
            .await?;
        if let Some(reply) = msgs.into_iter().find(|m| {
            !seen_ids.contains(&m.id)
                && (my_id.is_none() || m.from_terminal_id.as_deref() != my_id.as_deref())
        }) {
            let _ = client.mark_agent_messages_read(&[reply.id.clone()]).await;
            if json {
                out_line(&json_pretty(&reply)?);
            } else {
                out_line(&format!("{}: {}", reply.from_label, reply.body));
            }
            return Ok(());
        }
        seen_ids.extend(
            client
                .list_agent_messages_with_waiter(
                    None,
                    None,
                    Some(thread),
                    my_id.as_deref(),
                    false,
                    50,
                )
                .await?
                .into_iter()
                .filter(|m| my_id.is_some() && m.from_terminal_id.as_deref() == my_id.as_deref())
                .map(|m| m.id),
        );
    }
}

fn bot_owns_terminal(bot: &Value, terminal_id: &str) -> bool {
    if bot.get("terminal_id").and_then(Value::as_str) == Some(terminal_id) {
        return true;
    }
    bot.get("sessions")
        .and_then(Value::as_array)
        .is_some_and(|sessions| {
            sessions
                .iter()
                .any(|s| s.get("terminal_id").and_then(Value::as_str) == Some(terminal_id))
        })
}

fn terminal_id_matches(candidate: &str, query: &str) -> bool {
    if candidate.is_empty() || query.is_empty() {
        return false;
    }
    candidate == query || (query.len() >= 6 && candidate.starts_with(query))
}

/// Resolve an `offdesk msg send --to <target>` value to a Bot's `@handle` when it
/// matches an active Bot (by `@handle`, handle, name, bot id, or any primary/sub-session
/// terminal id/prefix), excluding the caller's own Bot so self-messages never loop.
///
/// When `self_terminal_id` is `Some(tid)`, only auto-routes if `tid` belongs to an active
/// (non-archived) Bot in `bots`. Plain non-Bot terminals and archived Bots return `None`
/// so `offdesk msg send` falls through to `POST /api/messages` instead of failing with
/// `400 not a bot terminal` from `POST /api/bot-messages`.
pub(crate) fn match_bot_handle_for_msg_target(
    to: &str,
    bots: &[Value],
    self_terminal_id: Option<&str>,
) -> Option<String> {
    let raw = to.trim();
    if raw.is_empty() {
        return None;
    }
    let clean = raw.trim_start_matches('@');
    if clean.is_empty() {
        return None;
    }

    if let Some(self_tid) = self_terminal_id {
        let sender_is_active_bot = bots.iter().any(|b| {
            b.get("archived_at").is_none_or(Value::is_null) && bot_owns_terminal(b, self_tid)
        });
        if !sender_is_active_bot {
            return None;
        }
    }

    let is_eligible = |bot: &Value| -> bool {
        if bot.get("archived_at").is_some_and(|v| !v.is_null()) {
            return false;
        }
        if let Some(self_tid) = self_terminal_id {
            if bot_owns_terminal(bot, self_tid) {
                return false;
            }
        }
        bot.get("handle")
            .and_then(Value::as_str)
            .is_some_and(|h| !h.is_empty())
    };

    let handle_of = |bot: &Value| -> Option<String> {
        bot.get("handle")
            .and_then(Value::as_str)
            .map(ToString::to_string)
    };

    // 1. Exact handle / @handle match (case-insensitive)
    if let Some(bot) = bots.iter().filter(|b| is_eligible(b)).find(|b| {
        b.get("handle")
            .and_then(Value::as_str)
            .is_some_and(|h| h.eq_ignore_ascii_case(clean))
    }) {
        return handle_of(bot);
    }

    // 2. Exact bot id or terminal_id / sub-session terminal_id match (exact or >=6-char unique prefix)
    let id_matches: Vec<&Value> = bots
        .iter()
        .filter(|b| is_eligible(b))
        .filter(|b| {
            b.get("id").and_then(Value::as_str) == Some(clean)
                || b.get("terminal_id")
                    .and_then(Value::as_str)
                    .is_some_and(|tid| terminal_id_matches(tid, clean))
                || b.get("sessions")
                    .and_then(Value::as_array)
                    .is_some_and(|sessions| {
                        sessions.iter().any(|s| {
                            s.get("terminal_id")
                                .and_then(Value::as_str)
                                .is_some_and(|tid| terminal_id_matches(tid, clean))
                        })
                    })
        })
        .collect();
    if id_matches.len() == 1 {
        return handle_of(id_matches[0]);
    }

    // 3. Exact Bot display name match (case-insensitive, only if unique)
    let name_matches: Vec<&Value> = bots
        .iter()
        .filter(|b| is_eligible(b))
        .filter(|b| {
            b.get("name")
                .and_then(Value::as_str)
                .is_some_and(|n| n.eq_ignore_ascii_case(clean))
        })
        .collect();
    if name_matches.len() == 1 {
        return handle_of(name_matches[0]);
    }

    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn match_bot_handle_routes_hibernated_bot_by_handle_terminal_prefix_subsession_and_name() {
        let bots = vec![
            json!({
                "id": "bot-yunjiu",
                "handle": "yunjiu",
                "name": "运久运营",
                "terminal_id": "1748472c-c6e6-4f22-bf19-13119eb8cb51",
                "sleep_state": "hibernated",
                "sessions": [
                    { "terminal_id": "1748472c-c6e6-4f22-bf19-13119eb8cb51" },
                    { "terminal_id": "sub998877-aaaa-bbbb-cccc-ddddeeeeffff" }
                ]
            }),
            json!({
                "id": "bot-self",
                "handle": "agy",
                "name": "调度",
                "terminal_id": "self-term-0001",
                "sessions": []
            }),
        ];

        assert_eq!(
            match_bot_handle_for_msg_target("@yunjiu", &bots, Some("self-term-0001")),
            Some("yunjiu".to_string())
        );
        assert_eq!(
            match_bot_handle_for_msg_target("yunjiu", &bots, Some("self-term-0001")),
            Some("yunjiu".to_string())
        );
        assert_eq!(
            match_bot_handle_for_msg_target("1748472c", &bots, Some("self-term-0001")),
            Some("yunjiu".to_string())
        );
        assert_eq!(
            match_bot_handle_for_msg_target("sub998877", &bots, Some("self-term-0001")),
            Some("yunjiu".to_string())
        );
        assert_eq!(
            match_bot_handle_for_msg_target("运久运营", &bots, Some("self-term-0001")),
            Some("yunjiu".to_string())
        );
        // Never self-route to caller's own Bot
        assert_eq!(
            match_bot_handle_for_msg_target("@agy", &bots, Some("self-term-0001")),
            None
        );
        // Plain non-Bot terminal id returns None so raw terminal inbox still works
        assert_eq!(
            match_bot_handle_for_msg_target("plain-term-9999", &bots, Some("self-term-0001")),
            None
        );
    }

    #[test]
    fn match_bot_handle_skips_auto_route_for_non_bot_and_archived_bot_senders() {
        let bots = vec![
            json!({
                "id": "bot-yunjiu",
                "handle": "yunjiu",
                "name": "运久运营",
                "terminal_id": "1748472c-c6e6-4f22-bf19-13119eb8cb51",
                "sleep_state": "hibernated",
                "archived_at": null,
                "sessions": [
                    { "terminal_id": "1748472c-c6e6-4f22-bf19-13119eb8cb51" }
                ]
            }),
            json!({
                "id": "bot-active",
                "handle": "kitik",
                "name": "Kitik",
                "terminal_id": "30aaff34-1111-2222-3333-444455556666",
                "archived_at": null,
                "sessions": [
                    { "terminal_id": "30aaff34-1111-2222-3333-444455556666" },
                    { "terminal_id": "sub-kitik-9999" }
                ]
            }),
            json!({
                "id": "bot-archived",
                "handle": "oldbot",
                "name": "Archived Bot",
                "terminal_id": "archived-sender-term",
                "archived_at": "2026-01-01T00:00:00Z",
                "sessions": []
            }),
        ];

        // Plain non-Bot terminal sender must NOT auto-route to /api/bot-messages
        assert_eq!(
            match_bot_handle_for_msg_target("@yunjiu", &bots, Some("plain-sender-term")),
            None
        );
        assert_eq!(
            match_bot_handle_for_msg_target("1748472c", &bots, Some("plain-sender-term")),
            None
        );
        assert_eq!(
            match_bot_handle_for_msg_target("30aaff34", &bots, Some("ce517d96-plain-term")),
            None
        );

        // Archived Bot sender must NOT auto-route to /api/bot-messages
        assert_eq!(
            match_bot_handle_for_msg_target("@yunjiu", &bots, Some("archived-sender-term")),
            None
        );
        assert_eq!(
            match_bot_handle_for_msg_target("1748472c", &bots, Some("archived-sender-term")),
            None
        );

        // Active Bot sender (primary or sub-session terminal) targeting another active/hibernated Bot still routes
        assert_eq!(
            match_bot_handle_for_msg_target(
                "@yunjiu",
                &bots,
                Some("30aaff34-1111-2222-3333-444455556666")
            ),
            Some("yunjiu".to_string())
        );
        assert_eq!(
            match_bot_handle_for_msg_target("1748472c", &bots, Some("sub-kitik-9999")),
            Some("yunjiu".to_string())
        );

        // Unbound caller (self_terminal_id == None) still resolves active target Bots
        assert_eq!(
            match_bot_handle_for_msg_target("@yunjiu", &bots, None),
            Some("yunjiu".to_string())
        );
    }
}
