//! What a member of the Space does with a Bot shared with them (db/bot_shares.rs),
//! as it arrives over the person's Cloud bridge: start a conversation, send it a
//! message, read it, answer what it asks, attach a file. Each goes through the same code
//! as the HTTP API, as a scoped caller made from the share (`share:<id>`): only the
//! Bot's machine, only Claude, only the member's own folder, only the member's own runs,
//! within hourly limits and the share's monthly limit, and audited like a token.

use axum::http::StatusCode;
use offdesk_protocol::{
    AgentAnswer, AgentPermissionMode, AgentSandbox, ContentLevel, RunAgent, StartAgentRun, StartedAgentRun,
    TokenAccess, TokenScope,
};
use rusqlite::{params, OptionalExtension};

use crate::auth::AuthUser;
use crate::db::bot_shares::{self, BotShare, ShareState};
use crate::db::terminal_bots::TerminalBotRow;
use crate::routes::agent_runs::{self as runs, files, Refusal};
use crate::AppState;

/// The largest file a member may attach (a raw video).
pub const MAX_FILE_BYTES: u64 = 20 * 1024 * 1024 * 1024;
const STARTS_PER_HOUR: u32 = 30;
const ANSWERS_PER_HOUR: u32 = 600;

fn refused(status: StatusCode, reason: impl Into<String>) -> Refusal {
    (status, reason.into())
}

fn failed(error: impl std::fmt::Display) -> Refusal {
    tracing::warn!("shared bot: {}", error);
    (StatusCode::INTERNAL_SERVER_ERROR, "Something went wrong on the hub".to_string())
}

/// The share and its Bot, when the share is the member's and the Bot is still there.
struct Shared {
    share: BotShare,
    bot: TerminalBotRow,
    folder: String,
}

fn load(state: &AppState, user_id: &str, share_id: &str, member_id: &str) -> Result<Shared, Refusal> {
    let conn = state.db.get().map_err(failed)?;
    let share = bot_shares::for_member(&conn, user_id, share_id, member_id)
        .map_err(failed)?
        .ok_or_else(|| refused(StatusCode::NOT_FOUND, "This Bot isn't shared with you"))?;
    let bot = crate::db::terminal_bots::get_bot(&conn, user_id, &share.bot_id)
        .map_err(failed)?
        .filter(|bot| bot.archived_at.is_none())
        .ok_or_else(|| refused(StatusCode::NOT_FOUND, "This Bot isn't shared with you"))?;
    let folder = bot_shares::member_folder(&share, &bot.handle);
    Ok(Shared { share, bot, folder })
}

/// The member as a caller: the share's id stands for the token, so hourly limits and the
/// audit are the share's.
fn caller(user_id: &str, shared: &Shared) -> AuthUser {
    let name = if shared.share.member_name.is_empty() { &shared.share.member_id } else { &shared.share.member_name };
    AuthUser {
        user_id: user_id.to_string(),
        api_token_name: Some(format!("share:{}:{}", shared.bot.handle, name)),
        api_token_id: Some(format!("share:{}", shared.share.id)),
        access: Some(TokenAccess {
            scopes: vec![
                TokenScope::RunsRead,
                TokenScope::RunsAnswer,
                TokenScope::RunsApprove,
                TokenScope::RunsStart,
                TokenScope::RunsMessage,
            ],
            machines: Some(vec![shared.bot.machine_id.clone()]),
            include_production: true,
            dirs: Some(vec![shared.folder.clone()]),
            agents: Some(vec![RunAgent::Claude]),
            content: ContentLevel::Conversation,
            max_starts_per_hour: Some(STARTS_PER_HOUR),
            max_answers_per_hour: Some(ANSWERS_PER_HOUR),
        }),
        embed: None,
        sandbox: None,
    }
}

/// Refuses while the share is paused or this month's use reached its limit.
fn check_open(state: &AppState, shared: &Shared) -> Result<(), Refusal> {
    if shared.share.state == ShareState::Paused {
        return Err(refused(StatusCode::FORBIDDEN, "This Bot is paused for now"));
    }
    let conn = state.db.get().map_err(failed)?;
    let usage = bot_shares::month_usage(&conn, &shared.share).map_err(failed)?;
    if usage.over() {
        return Err(refused(
            StatusCode::TOO_MANY_REQUESTS,
            "This Bot reached this month's limit; ask the person who shared it to raise it",
        ));
    }
    Ok(())
}

/// A run of this member's under this share, or 404 (another member's runs, or the
/// person's own, are never theirs).
fn own_run(state: &AppState, shared: &Shared, run_id: &str) -> Result<i64, Refusal> {
    let conn = state.db.get().map_err(failed)?;
    conn.query_row(
        "SELECT started_at FROM agent_runs WHERE id = ?1 AND share_id = ?2 AND member_id = ?3",
        params![run_id, shared.share.id, shared.share.member_id],
        |r| r.get::<_, i64>(0),
    )
    .optional()
    .map_err(failed)?
    .ok_or_else(|| refused(StatusCode::NOT_FOUND, "Conversation not found"))
}

/// What the session may use: the share's grants, its MCP servers' secrets filled from
/// the person's vault, and its brief (or the Bot's role).
fn sandbox(state: &AppState, user_id: &str, shared: &Shared) -> Result<AgentSandbox, Refusal> {
    let conn = state.db.get().map_err(failed)?;
    let key = crate::db::vault::derive_vault_key(&state.jwt_secret);
    let secrets = crate::db::vault::list_secrets(&conn, user_id, None, None).map_err(failed)?;
    let mcp_servers = bot_shares::fill_secrets(&shared.share.mcp_servers, |name| {
        let id = &secrets.iter().find(|s| s.name == name || s.env_var.as_deref() == Some(name))?.id;
        crate::db::vault::reveal_secret(&conn, &key, user_id, id).ok().flatten()
    })
    .map_err(|e| refused(StatusCode::CONFLICT, e))?;
    let brief = shared.share.instructions.clone().or_else(|| {
        Some(shared.bot.role.trim().to_string()).filter(|role| !role.is_empty())
    });
    let who = if shared.share.member_name.is_empty() { "a member of the Space".to_string() } else { shared.share.member_name.clone() };
    let instructions = format!(
        "You are {name}, a Bot shared with {who}, who is talking to you now. Work only in \
         the current folder: their files arrive in ./uploads and what you make for them \
         goes in ./outputs. The person who shared you can read this conversation.{brief}",
        name = shared.bot.name,
        brief = brief.map(|b| format!("\n\n{b}")).unwrap_or_default(),
    );
    Ok(AgentSandbox {
        tools: shared.share.tools.clone(),
        mcp_servers,
        network_domains: shared.share.network_domains.clone(),
        instructions: Some(instructions.chars().take(8000).collect()),
    })
}

/// Makes the member's folder and its uploads/outputs on the Bot's machine.
async fn make_folder(state: &AppState, machine_id: &str, folder: &str) -> Result<(), Refusal> {
    use offdesk_protocol::{FsOp, FsOpErrorCode};
    let mut path = String::from("~");
    let rel = folder.strip_prefix("~/").unwrap_or(folder);
    let mut dirs = Vec::new();
    for part in rel.split('/') {
        path.push('/');
        path.push_str(part);
        dirs.push(path.clone());
    }
    dirs.push(format!("{folder}/uploads"));
    dirs.push(format!("{folder}/outputs"));
    for dir in dirs {
        match state.manager.fs_op(machine_id, FsOp::Mkdir { path: dir }).await {
            Ok(_) | Err(crate::machine_manager::FsOpFailure::Machine { code: FsOpErrorCode::Exists, .. }) => {}
            Err(_) => return Err(refused(StatusCode::SERVICE_UNAVAILABLE, "The Bot's computer couldn't make the member's folder")),
        }
    }
    Ok(())
}

/// Starts a conversation with the shared Bot: a new Claude in the member's folder, in
/// the Bot's Space (so the person sees it beside the Bot), labelled with the member.
pub async fn start(
    state: &AppState,
    user_id: &str,
    share_id: &str,
    member_id: &str,
    prompt: Option<String>,
    device: String,
) -> Result<StartedAgentRun, Refusal> {
    let shared = load(state, user_id, share_id, member_id)?;
    check_open(state, &shared)?;
    let caller = caller(user_id, &shared);
    let sandbox = sandbox(state, user_id, &shared)?;
    if !state.manager.user_can_access_machine(user_id, &shared.bot.machine_id).await {
        return Err(refused(StatusCode::SERVICE_UNAVAILABLE, "The Bot's computer is offline"));
    }
    make_folder(state, &shared.bot.machine_id, &shared.folder).await?;
    let first_line = prompt.as_deref().and_then(|p| p.lines().next()).unwrap_or("").trim().to_string();
    let who = if shared.share.member_name.is_empty() { "member" } else { shared.share.member_name.as_str() };
    let label: String = format!("{who}: {first_line}").trim_end_matches([':', ' ']).chars().take(120).collect();
    let started = runs::start_as(
        state,
        &caller,
        StartAgentRun {
            machine_id: shared.bot.machine_id.clone(),
            agent: RunAgent::Claude,
            cwd: shared.folder.clone(),
            prompt,
            label: Some(label),
            external_ref: None,
            task_id: None,
            permission_mode: Some(AgentPermissionMode::AcceptEdits),
            resume: None,
            fork_of: None,
            device_id: Some(device),
            space_id: shared.bot.space_id.clone(),
            bot: false,
            worktree: false,
            manager: false,
            model: None,
            effort: None,
            sandbox: Some(sandbox),
        },
    )
    .await?;
    let conn = state.db.get().map_err(failed)?;
    conn.execute(
        "UPDATE agent_runs SET share_id = ?1, member_id = ?2 WHERE id = ?3",
        params![shared.share.id, shared.share.member_id, started.run.id],
    )
    .map_err(failed)?;
    Ok(started)
}

pub async fn message(
    state: &AppState,
    user_id: &str,
    share_id: &str,
    member_id: &str,
    run_id: &str,
    text: String,
    device: String,
) -> Result<offdesk_protocol::AgentRunInfo, Refusal> {
    let shared = load(state, user_id, share_id, member_id)?;
    own_run(state, &shared, run_id)?;
    check_open(state, &shared)?;
    let message = offdesk_protocol::AgentRunMessage { text, device_id: Some(device) };
    runs::message_as(state, &caller(user_id, &shared), run_id, message).await
}

/// The conversation; what it used so far is recorded on the way.
pub async fn conversation(
    state: &AppState,
    user_id: &str,
    share_id: &str,
    member_id: &str,
    run_id: &str,
    query: runs::ConversationQuery,
) -> Result<offdesk_protocol::AgentConversation, Refusal> {
    let shared = load(state, user_id, share_id, member_id)?;
    let started_at = own_run(state, &shared, run_id)?;
    let conversation = runs::conversation_as(state, &caller(user_id, &shared), run_id, query).await?;
    if let Some(usage) = &conversation.usage {
        if let Ok(conn) = state.db.get() {
            if let Err(e) = bot_shares::record_usage(&conn, &shared.share.id, member_id, run_id, started_at, usage) {
                tracing::warn!("shared bot usage: {}", e);
            }
        }
    }
    Ok(conversation)
}

/// The member decides what the agent asks (their own conversation, their own call).
pub async fn answer(
    state: &AppState,
    user_id: &str,
    share_id: &str,
    member_id: &str,
    run_id: &str,
    answer: AgentAnswer,
) -> Result<offdesk_protocol::AgentRunInfo, Refusal> {
    let shared = load(state, user_id, share_id, member_id)?;
    own_run(state, &shared, run_id)?;
    runs::answer_as(state, &caller(user_id, &shared), run_id, answer).await
}

/// A file for the conversation, saved in the member's `uploads` folder (up to 20 GB, a
/// raw video), where the agent can read it.
pub async fn upload_begin(
    state: &AppState,
    user_id: &str,
    share_id: &str,
    member_id: &str,
    run_id: &str,
    name: &str,
    size: u64,
) -> Result<files::Begun, Refusal> {
    let shared = load(state, user_id, share_id, member_id)?;
    own_run(state, &shared, run_id)?;
    check_open(state, &shared)?;
    let target = files::Target { dirs: vec![format!("{}/uploads", shared.folder)], max_bytes: MAX_FILE_BYTES };
    files::upload_begin_into(state, &caller(user_id, &shared), run_id, name, size, target).await
}

pub async fn upload_chunk(
    state: &AppState,
    user_id: &str,
    share_id: &str,
    member_id: &str,
    upload_id: &str,
    index: u32,
    data: String,
) -> Result<u64, Refusal> {
    let shared = load(state, user_id, share_id, member_id)?;
    files::upload_chunk_as(state, &caller(user_id, &shared), None, upload_id, index, data).await
}

pub async fn upload_end(
    state: &AppState,
    user_id: &str,
    share_id: &str,
    member_id: &str,
    upload_id: &str,
) -> Result<(String, u64), Refusal> {
    let shared = load(state, user_id, share_id, member_id)?;
    files::upload_end_as(state, &caller(user_id, &shared), None, upload_id).await
}

/// What a share looks like to Cloud (in the bridge's snapshot): who may use which Bot,
/// never its MCP servers or secrets.
pub fn shares_for_bridge(state: &AppState, user_id: &str) -> Vec<serde_json::Value> {
    let Ok(conn) = state.db.get() else { return Vec::new() };
    let shares = bot_shares::list(&conn, user_id, None).unwrap_or_default();
    shares
        .into_iter()
        .filter_map(|share| {
            let bot = crate::db::terminal_bots::get_bot(&conn, user_id, &share.bot_id).ok().flatten()?;
            if bot.archived_at.is_some() {
                return None;
            }
            let usage = bot_shares::month_usage(&conn, &share).ok();
            Some(serde_json::json!({
                "id": share.id,
                "member_id": share.member_id,
                "member_name": share.member_name,
                "bot": { "id": bot.id, "name": bot.name, "handle": bot.handle, "role": bot.role, "machine_id": bot.machine_id },
                "tools": share.tools,
                "state": share.state,
                "usage": usage,
            }))
        })
        .collect()
}
