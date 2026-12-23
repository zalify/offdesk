use std::collections::{HashMap, VecDeque};
use std::convert::Infallible;
use std::time::Duration;

use axum::{
    body::Body,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{header, HeaderValue, StatusCode},
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse, Json, Response,
    },
    routing::{get, post},
    Router,
};
use base64::Engine as _;
use futures::stream;
use offdesk_protocol::{
    AgentKind, AgentSessionStatus, FsOp, FsOpErrorCode, FsReadErrorCode, HeadlessSandboxConfig,
    HubToMachine, OnConflict, UPLOAD_CHUNK_MAX_BYTES,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tokio::sync::broadcast;

use crate::auth::{self, AuthUser, EmbedAuthContext};
use crate::db;
use crate::db::agent_sessions;
use crate::db::embed_sessions::{self, EmbedSessionRow, NewEmbedSession};
use crate::db::terminal_bots::TerminalBotRow;
use crate::machine_manager::{
    AgentSessionLiveEvent, FsOpFailure, FsReadFailure, FsTransferReply,
};
use crate::AppState;

const DEFAULT_SHARED_ROOT: &str = "~/Offdesk/shared";
const DEFAULT_READONLY_DIR: &str = "/home/chareice/projects/jiashun-agents/shared-readonly";
const DEFAULT_KITIK_SERVER: &str = "https://kitik.yunzhua.cc";
const MAX_UPLOAD_BYTES: usize = 25 * 1024 * 1024;
const MAX_UPLOAD_BODY_BYTES: usize = 36 * 1024 * 1024;
const FS_TRANSFER_TIMEOUT: Duration = Duration::from_secs(60);
const READ_RANGE_CHUNK: u64 = 2 * 1024 * 1024;
const EVENTS_PAGE_LIMIT: u64 = 500;
const SSE_REPLAY_LIMIT: u64 = 2000;

type ApiErr = (StatusCode, Json<serde_json::Value>);

fn err_json(status: StatusCode, msg: impl Into<String>) -> ApiErr {
    (status, Json(serde_json::json!({ "error": msg.into() })))
}

fn require_embed(auth: &AuthUser) -> Result<&EmbedAuthContext, ApiErr> {
    auth.embed
        .as_ref()
        .ok_or_else(|| err_json(StatusCode::FORBIDDEN, "Embed authentication required"))
}

/// Map tenant identifier to a clean filesystem slug.
pub fn tenant_slug(tenant_id: &str) -> String {
    let trimmed = tenant_id.trim();
    let lower = trimmed.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "prod-jiashun" | "01kxa0dvqzddveb198zwez1v8b" | "jiashun"
    ) {
        return "jiashun".to_string();
    }
    let mut slug = String::new();
    let mut prev_dash = false;
    for ch in lower.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
            slug.push(ch);
            prev_dash = false;
        } else if !prev_dash && !slug.is_empty() {
            slug.push('-');
            prev_dash = true;
        }
    }
    let slug = slug.trim_matches('-').to_string();
    if slug.is_empty() {
        "default".to_string()
    } else {
        slug
    }
}

/// Sanitize an external user id into a single safe directory name.
pub fn sanitize_external_user_id(external_user_id: &str) -> String {
    let mut out = String::new();
    for ch in external_user_id.trim().chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.') {
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    let cleaned = out.trim_matches('.').to_string();
    let truncated: String = cleaned.chars().take(96).collect();
    if truncated.is_empty() || truncated == "." || truncated == ".." {
        "member".to_string()
    } else {
        truncated
    }
}

pub fn embed_shared_root() -> String {
    std::env::var("OFFDESK_EMBED_SHARED_ROOT")
        .ok()
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_SHARED_ROOT.to_string())
}

pub fn compute_member_root(tenant_id: &str, external_user_id: &str) -> String {
    let shared_root = embed_shared_root();
    let slug = tenant_slug(tenant_id);
    let safe_uid = sanitize_external_user_id(external_user_id);
    format!("{shared_root}/{slug}/{safe_uid}")
}

pub fn embed_readonly_dirs() -> Vec<String> {
    if let Ok(raw) = std::env::var("OFFDESK_EMBED_READONLY_DIRS") {
        let dirs: Vec<String> = raw
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        if !dirs.is_empty() {
            return dirs;
        }
    }
    vec![DEFAULT_READONLY_DIR.to_string()]
}

fn embed_kitik_server_url() -> String {
    std::env::var("OFFDESK_EMBED_KITIK_SERVER")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_KITIK_SERVER.to_string())
}

fn sanitize_upload_filename(raw: &str) -> String {
    let base = raw
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .trim();
    let mut cleaned = String::new();
    for ch in base.chars() {
        if ch.is_control() || matches!(ch, '/' | '\\' | '\0' | '"' | '\'' | '<' | '>' | '|' | ':' | '*' | '?') {
            cleaned.push('_');
        } else {
            cleaned.push(ch);
        }
    }
    let cleaned = cleaned.trim_start_matches('.').trim().to_string();
    if cleaned.is_empty() || cleaned == "." || cleaned == ".." {
        return "upload.bin".to_string();
    }
    if cleaned.chars().count() > 128 {
        cleaned.chars().take(128).collect()
    } else {
        cleaned
    }
}

/// Strictly validate an output relative path: no empty path, leading `/`, `..`, `.`, `\`, or `\0`.
fn validate_output_filename(raw: &str) -> Result<String, ApiErr> {
    if raw.is_empty() || raw.starts_with('/') || raw.contains('\\') || raw.contains('\0') {
        return Err(err_json(StatusCode::BAD_REQUEST, "Invalid output filename"));
    }
    let mut segments = Vec::new();
    for seg in raw.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." {
            return Err(err_json(StatusCode::BAD_REQUEST, "Invalid output filename"));
        }
        segments.push(seg);
    }
    if segments.is_empty() {
        return Err(err_json(StatusCode::BAD_REQUEST, "Invalid output filename"));
    }
    Ok(segments.join("/"))
}

fn detect_mime(filename: &str) -> &'static str {
    let ext = filename
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "pdf" => "application/pdf",
        _ => "application/octet-stream",
    }
}

fn safe_disposition_basename(filename: &str) -> String {
    let base = filename.rsplit('/').next().unwrap_or("download");
    let cleaned: String = base
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '"' | '\\' | '/' | ';'))
        .collect();
    if cleaned.is_empty() {
        "download".to_string()
    } else {
        cleaned
    }
}

fn compute_context_hash(
    customer_id: &str,
    customer_name: &str,
    thread_id: Option<&str>,
    channel: Option<&str>,
) -> String {
    let canonical = format!(
        "customer_id={customer_id}\ncustomer_name={customer_name}\nthread_id={}\nchannel={}",
        thread_id.unwrap_or(""),
        channel.unwrap_or(""),
    );
    auth::hash_token(&canonical)
}

fn load_mother_bot(conn: &Connection, embed: &EmbedAuthContext) -> Result<TerminalBotRow, ApiErr> {
    db::terminal_bots::get_bot(conn, &embed.owner_user_id, &embed.bot_id)
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
        .filter(|b| b.archived_at.is_none())
        .ok_or_else(|| err_json(StatusCode::NOT_FOUND, "Mother bot not found"))
}

fn load_owned_embed_session(
    conn: &Connection,
    session_id: &str,
    auth: &AuthUser,
    embed: &EmbedAuthContext,
) -> Result<EmbedSessionRow, ApiErr> {
    embed_sessions::find_session_for_member(conn, session_id, &auth.user_id, &embed.tenant_id)
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
        .ok_or_else(|| err_json(StatusCode::NOT_FOUND, "Session not found"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EmbedEventEntry {
    seq: u64,
    event: serde_json::Value,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EmbedOutputFile {
    name: String,
    size: u64,
    modified_at: u64,
    mime: String,
}

async fn list_outputs_best_effort(
    state: &AppState,
    machine_id: &str,
    member_root: &str,
) -> Vec<EmbedOutputFile> {
    let outputs_dir = format!("{member_root}/outputs");
    match state
        .manager
        .list_directory(machine_id, &outputs_dir, false)
        .await
    {
        Ok(entries) => entries
            .into_iter()
            .filter(|e| !e.is_dir)
            .map(|e| {
                let mime = detect_mime(&e.name).to_string();
                EmbedOutputFile {
                    name: e.name,
                    size: e.size.unwrap_or(0),
                    modified_at: e.modified_ms.unwrap_or(0),
                    mime,
                }
            })
            .collect(),
        Err(_) => Vec::new(),
    }
}

fn load_events_from_db(
    conn: &Connection,
    session_id: &str,
    from_seq: u64,
    limit: u64,
) -> Result<(Vec<EmbedEventEntry>, u64), ApiErr> {
    let page = agent_sessions::events_page(conn, session_id, from_seq, limit)
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    let mut last_seq = agent_sessions::last_event_seq(conn, session_id)
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
        .unwrap_or(0);
    let mut events = Vec::with_capacity(page.len());
    for (seq, json_str) in page {
        if seq > last_seq {
            last_seq = seq;
        }
        let event = serde_json::from_str::<serde_json::Value>(&json_str)
            .unwrap_or_else(|_| serde_json::json!({ "raw": json_str }));
        events.push(EmbedEventEntry { seq, event });
    }
    Ok((events, last_seq))
}

/// Assemble the embed sandbox system prompt from the mother Bot's live dossier
/// (SOUL, active rules, team rules, non-forgotten memories) + sales-rep read-only
/// safety rules + current customer context.
fn build_embed_system_prompt(
    conn: &Connection,
    bot: &TerminalBotRow,
    embed: &EmbedAuthContext,
    display_name: &str,
    customer_id: &str,
    customer_name: &str,
    thread_id: Option<&str>,
    channel: Option<&str>,
    readonly_dirs: &[String],
) -> Result<String, ApiErr> {
    let soul_text: String = conn
        .query_row(
            "SELECT text FROM bot_souls WHERE bot_id = ?1",
            params![bot.id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
        .unwrap_or_default();

    let active_rules: Vec<String> = {
        let mut stmt = conn
            .prepare(
                "SELECT text FROM bot_rules
                 WHERE bot_id = ?1 AND status = 'active'
                 ORDER BY created_at ASC, rowid ASC",
            )
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        let rows = stmt
            .query_map(params![bot.id], |r| r.get::<_, String>(0))
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
    };

    let team_rules: String = conn
        .query_row(
            "SELECT text FROM team_rules WHERE user_id = ?1",
            params![bot.user_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
        .unwrap_or_default();

    let now = db::now_ms();
    let memories: Vec<(String, String)> = {
        let mut stmt = conn
            .prepare(
                "SELECT topic, text FROM bot_memories
                 WHERE bot_id = ?1 AND forgotten_at IS NULL
                   AND (valid_until IS NULL OR valid_until > ?2)
                 ORDER BY pinned DESC, updated_at DESC, rowid DESC
                 LIMIT 100",
            )
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        let rows = stmt
            .query_map(params![bot.id, now], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
    };

    let mut sections = Vec::new();
    sections.push(format!(
        "# Mother Bot Dossier: {} (@{}) [dossier_version={}]\nRole: {}",
        bot.name,
        bot.handle,
        bot.dossier_version,
        if bot.role.is_empty() {
            "Embedded Sales Assistant"
        } else {
            &bot.role
        }
    ));

    if !soul_text.trim().is_empty() {
        sections.push(format!("## SOUL\n{}", soul_text.trim()));
    }

    if !active_rules.is_empty() {
        let mut block = String::from("## Active Rules\n");
        for rule in &active_rules {
            block.push_str("- ");
            block.push_str(rule.trim());
            block.push('\n');
        }
        sections.push(block.trim_end().to_string());
    }

    if !team_rules.trim().is_empty() {
        sections.push(format!("## Team Rules\n{}", team_rules.trim()));
    }

    if !memories.is_empty() {
        let mut block = String::from("## Mother Bot Memories\n");
        for (topic, text) in &memories {
            let trimmed = text.trim();
            if !trimmed.is_empty() {
                block.push_str(&format!("- [{topic}] {trimmed}\n"));
            }
        }
        sections.push(block.trim_end().to_string());
    }

    let rules_ref = readonly_dirs
        .first()
        .map(|d| format!("{d}/knowledge/SALESPERSON_SANDBOX_RULES.md"))
        .unwrap_or_else(|| "SALESPERSON_SANDBOX_RULES.md".to_string());

    sections.push(format!(
        "## Sales-Rep Read-Only Sandbox Boundaries\n\
         You are operating inside an isolated per-salesperson sandbox (also see `{rules_ref}` mounted read-only in this sandbox).\n\
         1. Read-only CRM access: Use `kitik` CLI with the member's isolated `KITIK_CONFIG_DIR`. NEVER send external messages (`communication.send`), issue official invoices (`invoice.issue`), merge customers, or mutate CRM records on the salesperson's behalf.\n\
         2. Draft hygiene gate: Before presenting an English customer reply draft, validate it with `jiashun check` when available, then present clean copyable English plus a Chinese translation.\n\
         3. Visual outputs: Write generated images, comparison boards, and quote sheets into `./outputs/` so the salesperson can preview and download them directly in chat.\n\
         4. Knowledge gaps: Record missing rules/processes via `jiashun gap add` (stored in `$JIASHUN_GAPS_DIR`) instead of editing shared files.\n\
         5. Strict isolation: Stay within your workspace (`./uploads`, `./outputs`, `./gaps`) and mounted read-only shared directories."
    ));

    let mut ctx_lines = vec![
        "## Active Embed Session Context".to_string(),
        format!("- Tenant ID: {}", embed.tenant_id),
        format!("- Salesperson: {} ({})", display_name, embed.external_user_id),
        format!("- Customer ID: {customer_id}"),
    ];
    if !customer_name.is_empty() {
        ctx_lines.push(format!("- Customer Name: {customer_name}"));
    }
    if let Some(tid) = thread_id.filter(|s| !s.is_empty()) {
        ctx_lines.push(format!("- Thread ID: {tid}"));
    }
    if let Some(ch) = channel.filter(|s| !s.is_empty()) {
        ctx_lines.push(format!("- Channel: {ch}"));
    }
    sections.push(ctx_lines.join("\n"));

    Ok(sections.join("\n\n"))
}

// ── POST /api/embed/sessions/resolve ──

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ResolveSessionRequest {
    customer_id: String,
    #[serde(default)]
    customer_name: Option<String>,
    #[serde(default)]
    thread_id: Option<String>,
    #[serde(default)]
    channel: Option<String>,
    #[serde(default)]
    force_new: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ResolveSessionResponse {
    session_id: String,
    customer_id: String,
    customer_name: String,
    thread_id: Option<String>,
    channel: Option<String>,
    status: String,
    events: Vec<EmbedEventEntry>,
    last_seq: u64,
    outputs: Vec<EmbedOutputFile>,
}

async fn resolve_session(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(req): Json<ResolveSessionRequest>,
) -> Result<Json<ResolveSessionResponse>, ApiErr> {
    let embed = require_embed(&auth_user)?.clone();
    let customer_id = req.customer_id.trim().to_string();
    if customer_id.is_empty() {
        return Err(err_json(StatusCode::BAD_REQUEST, "customerId is required"));
    }
    let customer_name_in = req
        .customer_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let thread_id_in = req
        .thread_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let channel_in = req
        .channel
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let (embed_row, status, events, last_seq) = {
        let conn = state
            .db
            .get()
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        let bot = load_mother_bot(&conn, &embed)?;
        let member_root = compute_member_root(&embed.tenant_id, &embed.external_user_id);

        if req.force_new {
            embed_sessions::archive_active_sessions(
                &conn,
                &embed.tenant_id,
                &embed.external_user_id,
                &bot.id,
                &customer_id,
            )
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        }

        let existing = embed_sessions::find_active_session(
            &conn,
            &embed.tenant_id,
            &embed.external_user_id,
            &bot.id,
            &customer_id,
        )
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;

        let (embed_row, agent_status) = match existing {
            Some(mut row) => {
                if customer_name_in.is_some() || thread_id_in.is_some() || channel_in.is_some() {
                    embed_sessions::update_session_context(
                        &conn,
                        &row.id,
                        customer_name_in.as_deref(),
                        thread_id_in.as_deref(),
                        channel_in.as_deref(),
                    )
                    .map_err(|e| {
                        err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}"))
                    })?;
                    if let Some(ref cn) = customer_name_in {
                        row.customer_name = cn.clone();
                    }
                    if let Some(ref tid) = thread_id_in {
                        row.thread_id = Some(tid.clone());
                    }
                    if let Some(ref ch) = channel_in {
                        row.channel = Some(ch.clone());
                    }
                }
                let st = agent_sessions::find_session(&conn, &row.id)
                    .map_err(|e| {
                        err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}"))
                    })?
                    .map(|a| a.status)
                    .unwrap_or_else(|| "disconnected".to_string());
                (row, st)
            }
            None => {
                let session_id = uuid::Uuid::new_v4().to_string();
                let cname = customer_name_in.as_deref().unwrap_or("");
                let title = if cname.is_empty() {
                    format!("{} · {}", bot.name, customer_id)
                } else {
                    format!("{} · {}", bot.name, cname)
                };
                agent_sessions::insert_session(
                    &conn,
                    &session_id,
                    &auth_user.user_id,
                    &bot.machine_id,
                    AgentKind::Antigravity,
                    &member_root,
                    &title,
                    AgentSessionStatus::Disconnected,
                    true,
                    None,
                    None,
                )
                .map_err(|e| {
                    err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}"))
                })?;

                let row = embed_sessions::insert_embed_session(
                    &conn,
                    &NewEmbedSession {
                        id: &session_id,
                        owner_user_id: &embed.owner_user_id,
                        embed_user_id: &auth_user.user_id,
                        tenant_id: &embed.tenant_id,
                        external_user_id: &embed.external_user_id,
                        customer_id: &customer_id,
                        customer_name: cname,
                        thread_id: thread_id_in.as_deref(),
                        channel: channel_in.as_deref(),
                        bot_id: &bot.id,
                        machine_id: &bot.machine_id,
                        member_root: &member_root,
                    },
                )
                .map_err(|e| {
                    err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}"))
                })?;
                (row, "disconnected".to_string())
            }
        };

        let (events, last_seq) =
            load_events_from_db(&conn, &embed_row.id, 0, EVENTS_PAGE_LIMIT)?;
        (embed_row, agent_status, events, last_seq)
    };

    let outputs =
        list_outputs_best_effort(&state, &embed_row.machine_id, &embed_row.member_root).await;

    Ok(Json(ResolveSessionResponse {
        session_id: embed_row.id,
        customer_id: embed_row.customer_id,
        customer_name: embed_row.customer_name,
        thread_id: embed_row.thread_id,
        channel: embed_row.channel,
        status,
        events,
        last_seq,
        outputs,
    }))
}

// ── GET /api/embed/sessions/{session_id}/events ──

#[derive(Deserialize)]
struct EmbedEventsQuery {
    from_seq: Option<u64>,
    stream: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EmbedEventsPageResponse {
    events: Vec<EmbedEventEntry>,
    last_seq: u64,
}

async fn session_events(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<String>,
    Query(query): Query<EmbedEventsQuery>,
) -> Result<Response, ApiErr> {
    let embed = require_embed(&auth_user)?;
    let from_seq = query.from_seq.unwrap_or(0);
    let is_stream = matches!(
        query.stream.as_deref(),
        Some("1" | "true" | "TRUE" | "yes")
    );

    // Subscribe BEFORE querying DB so no event is lost in the handoff window.
    let live_rx = if is_stream {
        Some(state.manager.subscribe_agent_session_events())
    } else {
        None
    };

    let (events, last_seq) = {
        let conn = state
            .db
            .get()
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        let _row = load_owned_embed_session(&conn, &session_id, &auth_user, embed)?;
        let limit = if is_stream {
            SSE_REPLAY_LIMIT
        } else {
            EVENTS_PAGE_LIMIT
        };
        load_events_from_db(&conn, &session_id, from_seq, limit)?
    };

    if !is_stream {
        return Ok(Json(EmbedEventsPageResponse { events, last_seq }).into_response());
    }

    let mut pending: VecDeque<Event> = VecDeque::with_capacity(events.len());
    let mut last_sent_seq = from_seq;
    for entry in events {
        if entry.seq > last_sent_seq {
            last_sent_seq = entry.seq;
        }
        pending.push_back(
            Event::default()
                .id(entry.seq.to_string())
                .event("agent_event")
                .data(entry.event.to_string()),
        );
    }

    let db_pool = state.db.clone();
    let target_session_id = session_id;
    let rx = live_rx.expect("subscribed for stream");

    struct SseState {
        pending: VecDeque<Event>,
        rx: broadcast::Receiver<AgentSessionLiveEvent>,
        db: db::DbPool,
        session_id: String,
        last_sent_seq: u64,
    }

    let sse_stream = stream::unfold(
        SseState {
            pending,
            rx,
            db: db_pool,
            session_id: target_session_id,
            last_sent_seq,
        },
        |mut st| async move {
            loop {
                if let Some(ev) = st.pending.pop_front() {
                    return Some((Ok::<Event, Infallible>(ev), st));
                }
                match st.rx.recv().await {
                    Ok(AgentSessionLiveEvent::Event {
                        session_id,
                        seq,
                        event,
                    }) => {
                        if session_id != st.session_id || seq <= st.last_sent_seq {
                            continue;
                        }
                        st.last_sent_seq = seq;
                        let ev = Event::default()
                            .id(seq.to_string())
                            .event("agent_event")
                            .data(event.to_string());
                        return Some((Ok(ev), st));
                    }
                    Ok(AgentSessionLiveEvent::Status { session_id, status }) => {
                        if session_id != st.session_id {
                            continue;
                        }
                        let payload = serde_json::json!({
                            "status": agent_sessions::status_name(status)
                        });
                        let ev = Event::default()
                            .event("session_status")
                            .data(payload.to_string());
                        return Some((Ok(ev), st));
                    }
                    Err(broadcast::error::RecvError::Lagged(_)) => {
                        if let Ok(conn) = st.db.get() {
                            if let Ok((missed, _)) = load_events_from_db(
                                &conn,
                                &st.session_id,
                                st.last_sent_seq,
                                SSE_REPLAY_LIMIT,
                            ) {
                                for entry in missed {
                                    if entry.seq > st.last_sent_seq {
                                        st.last_sent_seq = entry.seq;
                                        st.pending.push_back(
                                            Event::default()
                                                .id(entry.seq.to_string())
                                                .event("agent_event")
                                                .data(entry.event.to_string()),
                                        );
                                    }
                                }
                            }
                        }
                    }
                    Err(broadcast::error::RecvError::Closed) => return None,
                }
            }
        },
    );

    Ok(Sse::new(sse_stream)
        .keep_alive(KeepAlive::new().interval(Duration::from_secs(15)).text("keep-alive"))
        .into_response())
}

// ── POST /api/embed/sessions/{session_id}/turns ──

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EmbedTurnRequest {
    text: String,
    #[serde(default)]
    customer_name: Option<String>,
    #[serde(default)]
    thread_id: Option<String>,
    #[serde(default)]
    channel: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EmbedTurnResponse {
    ok: bool,
    session_id: String,
    dossier_version: i64,
    injected_delta: bool,
}

async fn send_turn(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<String>,
    Json(req): Json<EmbedTurnRequest>,
) -> Result<Json<EmbedTurnResponse>, ApiErr> {
    let embed = require_embed(&auth_user)?.clone();
    let text = req.text.trim().to_string();
    if text.is_empty() {
        return Err(err_json(StatusCode::BAD_REQUEST, "text is required"));
    }

    let customer_name_in = req
        .customer_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let thread_id_in = req
        .thread_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let channel_in = req
        .channel
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let readonly_dirs = embed_readonly_dirs();

    let (
        embed_row,
        agent_row,
        bot,
        full_prompt,
        context_hash,
    ) = {
        let conn = state
            .db
            .get()
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        let mut embed_row = load_owned_embed_session(&conn, &session_id, &auth_user, &embed)?;
        if customer_name_in.is_some() || thread_id_in.is_some() || channel_in.is_some() {
            embed_sessions::update_session_context(
                &conn,
                &embed_row.id,
                customer_name_in.as_deref(),
                thread_id_in.as_deref(),
                channel_in.as_deref(),
            )
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
            if let Some(ref cn) = customer_name_in {
                embed_row.customer_name = cn.clone();
            }
            if let Some(ref tid) = thread_id_in {
                embed_row.thread_id = Some(tid.clone());
            }
            if let Some(ref ch) = channel_in {
                embed_row.channel = Some(ch.clone());
            }
        }

        let agent_row = agent_sessions::find_session(&conn, &session_id)
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
            .ok_or_else(|| err_json(StatusCode::NOT_FOUND, "Session not found"))?;
        let bot = load_mother_bot(&conn, &embed)?;

        let display_name = db::users::find_user_by_id(&conn, &auth_user.user_id)
            .ok()
            .flatten()
            .map(|u| u.display_name)
            .unwrap_or_else(|| embed.external_user_id.clone());

        let full_prompt = build_embed_system_prompt(
            &conn,
            &bot,
            &embed,
            &display_name,
            &embed_row.customer_id,
            &embed_row.customer_name,
            embed_row.thread_id.as_deref(),
            embed_row.channel.as_deref(),
            &readonly_dirs,
        )?;
        let context_hash = compute_context_hash(
            &embed_row.customer_id,
            &embed_row.customer_name,
            embed_row.thread_id.as_deref(),
            embed_row.channel.as_deref(),
        );

        (embed_row, agent_row, bot, full_prompt, context_hash)
    };

    let needs_start = embed_row.last_dossier_version < 0
        || !matches!(
            agent_row.status.as_str(),
            "starting" | "working" | "asked" | "idle"
        );

    if needs_start {
        let kitik_config_dir = format!("{}/.kitik", embed_row.member_root);
        let jiashun_gaps_dir = format!("{}/gaps", embed_row.member_root);
        let mut env_vars = HashMap::new();
        env_vars.insert("KITIK_CONFIG_DIR".to_string(), kitik_config_dir.clone());
        env_vars.insert("JIASHUN_GAPS_DIR".to_string(), jiashun_gaps_dir.clone());
        if let Some(first_ro) = readonly_dirs.first() {
            env_vars.insert("JIASHUN_SHARED_DIR".to_string(), first_ro.clone());
        }

        state
            .manager
            .send_to_machine(
                &embed_row.machine_id,
                HubToMachine::AgentSessionStart {
                    session_id: session_id.clone(),
                    agent_kind: AgentKind::Antigravity,
                    cwd: embed_row.member_root.clone(),
                    auto_run: true,
                    resume_acp_session_id: agent_row.acp_session_id.clone(),
                    model_id: agent_row.requested_model_id.clone(),
                    initial_seq: Some(agent_row.last_event_seq.max(0) as u64),
                    env_vars,
                    system_prompt_extra: Some(full_prompt.clone()),
                    sandbox: Some(HeadlessSandboxConfig {
                        member_root: embed_row.member_root.clone(),
                        readonly_dirs,
                        kitik_config_dir: Some(kitik_config_dir),
                        jiashun_gaps_dir: Some(jiashun_gaps_dir),
                        use_bwrap: true,
                    }),
                },
            )
            .await
            .map_err(|e| err_json(StatusCode::CONFLICT, e))?;

        if let Ok(conn) = state.db.get() {
            let _ = agent_sessions::set_status(&conn, &session_id, AgentSessionStatus::Starting);
        }
        state
            .manager
            .publish_agent_session_live_status(&session_id, AgentSessionStatus::Starting);
    }

    let changed = bot.dossier_version != embed_row.last_dossier_version
        || context_hash != embed_row.last_context_hash;
    let system_prompt_delta = if changed { Some(full_prompt) } else { None };

    state
        .manager
        .send_to_machine(
            &embed_row.machine_id,
            HubToMachine::AgentSessionPrompt {
                session_id: session_id.clone(),
                text,
                system_prompt_delta,
            },
        )
        .await
        .map_err(|e| err_json(StatusCode::CONFLICT, e))?;

    {
        let conn = state
            .db
            .get()
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        embed_sessions::update_session_sync_state(
            &conn,
            &session_id,
            bot.dossier_version,
            &context_hash,
        )
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    }

    Ok(Json(EmbedTurnResponse {
        ok: true,
        session_id,
        dossier_version: bot.dossier_version,
        injected_delta: changed,
    }))
}

// ── POST /api/embed/sessions/{session_id}/cancel ──

async fn cancel_session(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiErr> {
    let embed = require_embed(&auth_user)?;
    let embed_row = {
        let conn = state
            .db
            .get()
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        load_owned_embed_session(&conn, &session_id, &auth_user, embed)?
    };
    state
        .manager
        .send_to_machine(
            &embed_row.machine_id,
            HubToMachine::AgentSessionCancel { session_id },
        )
        .await
        .map_err(|e| err_json(StatusCode::CONFLICT, e))?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

// ── POST /api/embed/sessions/{session_id}/uploads ──

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EmbedUploadRequest {
    name: String,
    data_base64: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EmbedUploadResponse {
    path: String,
    filename: String,
    size: u64,
}

fn map_fs_op_failure(err: FsOpFailure) -> ApiErr {
    match err {
        FsOpFailure::Machine { code, message, .. } => {
            let status = match code {
                FsOpErrorCode::NotFound => StatusCode::NOT_FOUND,
                FsOpErrorCode::Exists => StatusCode::CONFLICT,
                FsOpErrorCode::PermissionDenied => StatusCode::FORBIDDEN,
                FsOpErrorCode::Invalid => StatusCode::BAD_REQUEST,
                FsOpErrorCode::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
                FsOpErrorCode::NoSpace => StatusCode::INSUFFICIENT_STORAGE,
                FsOpErrorCode::Io => StatusCode::BAD_GATEWAY,
            };
            err_json(status, message)
        }
        FsOpFailure::Outdated => err_json(StatusCode::CONFLICT, "Machine does not support fs-ops-v1"),
        FsOpFailure::NoMachine => err_json(StatusCode::BAD_GATEWAY, "Machine is not connected"),
        FsOpFailure::Disconnected => err_json(StatusCode::BAD_GATEWAY, "Machine disconnected"),
        FsOpFailure::Timeout => err_json(StatusCode::GATEWAY_TIMEOUT, "Machine timed out"),
    }
}

async fn ensure_uploads_dir(
    state: &AppState,
    machine_id: &str,
    member_root: &str,
) -> Result<String, ApiErr> {
    let uploads_dir = format!("{member_root}/uploads");
    // Build directory segments so Mkdir works even if parent dirs do not exist yet.
    let mut dirs_to_create: Vec<String> = Vec::new();
    let trimmed = member_root.trim_end_matches('/');
    if let Some((parent_tenant, _uid)) = trimmed.rsplit_once('/') {
        if let Some((shared_root, _tenant)) = parent_tenant.rsplit_once('/') {
            if !shared_root.is_empty() && shared_root != "~" && shared_root != "/" {
                dirs_to_create.push(shared_root.to_string());
            }
        }
        if !parent_tenant.is_empty() && parent_tenant != "~" && parent_tenant != "/" {
            dirs_to_create.push(parent_tenant.to_string());
        }
    }
    dirs_to_create.push(trimmed.to_string());
    dirs_to_create.push(uploads_dir.clone());

    for dir in dirs_to_create {
        match state
            .manager
            .fs_op(machine_id, FsOp::Mkdir { path: dir })
            .await
        {
            Ok(_) => {}
            Err(FsOpFailure::Machine {
                code: FsOpErrorCode::Exists,
                ..
            }) => {}
            Err(other) => return Err(map_fs_op_failure(other)),
        }
    }
    Ok(uploads_dir)
}

async fn upload_file(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<String>,
    Json(req): Json<EmbedUploadRequest>,
) -> Result<Json<EmbedUploadResponse>, ApiErr> {
    let embed = require_embed(&auth_user)?;
    let embed_row = {
        let conn = state
            .db
            .get()
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        load_owned_embed_session(&conn, &session_id, &auth_user, embed)?
    };

    let b64_clean: String = req.data_base64.chars().filter(|c| !c.is_whitespace()).collect();
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(&b64_clean)
        .map_err(|_| err_json(StatusCode::BAD_REQUEST, "Invalid base64 payload"))?;
    if bytes.len() > MAX_UPLOAD_BYTES {
        return Err(err_json(
            StatusCode::PAYLOAD_TOO_LARGE,
            format!("Upload exceeds max size of {MAX_UPLOAD_BYTES} bytes"),
        ));
    }

    let safe_name = sanitize_upload_filename(&req.name);
    let uploads_dir =
        ensure_uploads_dir(&state, &embed_row.machine_id, &embed_row.member_root).await?;

    let upload_id = uuid::Uuid::new_v4().to_string();
    let total_size = bytes.len() as u64;
    let begin_req_id = uuid::Uuid::new_v4().to_string();
    state
        .manager
        .fs_transfer(
            &embed_row.machine_id,
            begin_req_id.clone(),
            HubToMachine::FsUploadBegin {
                request_id: begin_req_id,
                upload_id: upload_id.clone(),
                dest_dir: uploads_dir,
                filename: safe_name.clone(),
                size: total_size,
                on_conflict: OnConflict::Replace,
                chunk_bytes: None,
            },
            FS_TRANSFER_TIMEOUT,
        )
        .await
        .map_err(map_fs_op_failure)?;

    let chunk_size = UPLOAD_CHUNK_MAX_BYTES.min(1024 * 1024);
    for (idx, chunk) in bytes.chunks(chunk_size).enumerate() {
        let chunk_req_id = uuid::Uuid::new_v4().to_string();
        let encoded = base64::engine::general_purpose::STANDARD.encode(chunk);
        if let Err(err) = state
            .manager
            .fs_transfer(
                &embed_row.machine_id,
                chunk_req_id.clone(),
                HubToMachine::FsUploadChunk {
                    request_id: chunk_req_id,
                    upload_id: upload_id.clone(),
                    index: idx as u32,
                    data: encoded,
                },
                FS_TRANSFER_TIMEOUT,
            )
            .await
        {
            state
                .manager
                .fs_upload_abort(&embed_row.machine_id, upload_id)
                .await;
            return Err(map_fs_op_failure(err));
        }
    }

    let end_req_id = uuid::Uuid::new_v4().to_string();
    let done = state
        .manager
        .fs_transfer(
            &embed_row.machine_id,
            end_req_id.clone(),
            HubToMachine::FsUploadEnd {
                request_id: end_req_id,
                upload_id,
            },
            FS_TRANSFER_TIMEOUT,
        )
        .await
        .map_err(map_fs_op_failure)?;

    let size = match done {
        FsTransferReply::Done { size, .. } => size,
        _ => total_size,
    };

    Ok(Json(EmbedUploadResponse {
        path: format!("./uploads/{safe_name}"),
        filename: safe_name,
        size,
    }))
}

// ── GET /api/embed/sessions/{session_id}/outputs ──

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EmbedOutputsListResponse {
    files: Vec<EmbedOutputFile>,
}

async fn list_outputs(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<String>,
) -> Result<Json<EmbedOutputsListResponse>, ApiErr> {
    let embed = require_embed(&auth_user)?;
    let embed_row = {
        let conn = state
            .db
            .get()
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        load_owned_embed_session(&conn, &session_id, &auth_user, embed)?
    };
    let files =
        list_outputs_best_effort(&state, &embed_row.machine_id, &embed_row.member_root).await;
    Ok(Json(EmbedOutputsListResponse { files }))
}

// ── GET /api/embed/sessions/{session_id}/outputs/{*filename} ──

async fn read_binary_from_machine(
    state: &AppState,
    machine_id: &str,
    path: &str,
) -> Result<Vec<u8>, ApiErr> {
    match state.manager.read_file(machine_id, path, None).await {
        Ok(file) => base64::engine::general_purpose::STANDARD
            .decode(file.data_base64)
            .map_err(|_| err_json(StatusCode::BAD_GATEWAY, "Invalid base64 from machine")),
        Err(FsReadFailure::Machine {
            code: FsReadErrorCode::TooLarge,
            ..
        }) => {
            // Fall back to chunked binary range reads for >20 MiB outputs.
            let mut out = Vec::new();
            let mut offset = 0u64;
            loop {
                let req_id = uuid::Uuid::new_v4().to_string();
                let reply = state
                    .manager
                    .fs_transfer(
                        machine_id,
                        req_id.clone(),
                        HubToMachine::FsReadRange {
                            request_id: req_id,
                            path: path.to_string(),
                            offset,
                            length: READ_RANGE_CHUNK,
                        },
                        FS_TRANSFER_TIMEOUT,
                    )
                    .await
                    .map_err(map_fs_op_failure)?;
                match reply {
                    FsTransferReply::Range {
                        data_base64, eof, ..
                    } => {
                        let chunk = base64::engine::general_purpose::STANDARD
                            .decode(data_base64)
                            .map_err(|_| {
                                err_json(StatusCode::BAD_GATEWAY, "Invalid base64 chunk")
                            })?;
                        offset += chunk.len() as u64;
                        out.extend_from_slice(&chunk);
                        if eof || chunk.is_empty() {
                            break;
                        }
                    }
                    _ => return Err(err_json(StatusCode::BAD_GATEWAY, "Unexpected range reply")),
                }
            }
            Ok(out)
        }
        Err(FsReadFailure::Machine { code, message, .. }) => {
            let status = match code {
                FsReadErrorCode::NotFound => StatusCode::NOT_FOUND,
                FsReadErrorCode::IsDirectory => StatusCode::BAD_REQUEST,
                FsReadErrorCode::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
                FsReadErrorCode::PermissionDenied => StatusCode::FORBIDDEN,
                FsReadErrorCode::Io => StatusCode::BAD_GATEWAY,
            };
            Err(err_json(status, message))
        }
        Err(FsReadFailure::Outdated) => Err(err_json(
            StatusCode::CONFLICT,
            "Machine does not support fs-read-v1",
        )),
        Err(FsReadFailure::NoMachine) => {
            Err(err_json(StatusCode::BAD_GATEWAY, "Machine is not connected"))
        }
        Err(FsReadFailure::Disconnected) => {
            Err(err_json(StatusCode::BAD_GATEWAY, "Machine disconnected"))
        }
        Err(FsReadFailure::Timeout) => {
            Err(err_json(StatusCode::GATEWAY_TIMEOUT, "Machine timed out"))
        }
    }
}

async fn download_output(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((session_id, filename)): Path<(String, String)>,
) -> Result<Response, ApiErr> {
    let embed = require_embed(&auth_user)?;
    let embed_row = {
        let conn = state
            .db
            .get()
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        load_owned_embed_session(&conn, &session_id, &auth_user, embed)?
    };
    let clean_rel = validate_output_filename(&filename)?;
    let full_path = format!("{}/outputs/{clean_rel}", embed_row.member_root);
    let bytes = read_binary_from_machine(&state, &embed_row.machine_id, &full_path).await?;
    let mime = detect_mime(&clean_rel);
    let basename = safe_disposition_basename(&clean_rel);

    let mut response = Response::new(Body::from(bytes));
    *response.status_mut() = StatusCode::OK;
    response
        .headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
    if let Ok(disp) = HeaderValue::from_str(&format!("attachment; filename=\"{basename}\"")) {
        response
            .headers_mut()
            .insert(header::CONTENT_DISPOSITION, disp);
    }
    Ok(response)
}

// ── GET /api/embed/kitik-auth/status & POST /api/embed/kitik-auth/start ──

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EmbedKitikAuthResponse {
    authenticated: bool,
    user_code: Option<String>,
    verification_url: Option<String>,
    error: Option<String>,
}

async fn kitik_auth_status(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> Result<Json<EmbedKitikAuthResponse>, ApiErr> {
    let embed = require_embed(&auth_user)?;
    let machine_id = {
        let conn = state
            .db
            .get()
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        load_mother_bot(&conn, embed)?.machine_id
    };
    let member_root = compute_member_root(&embed.tenant_id, &embed.external_user_id);
    let kitik_config_dir = format!("{member_root}/.kitik");

    match state
        .manager
        .embed_kitik_auth_status(&machine_id, &kitik_config_dir)
        .await
    {
        Ok(reply) => Ok(Json(EmbedKitikAuthResponse {
            authenticated: reply.authenticated,
            user_code: reply.user_code,
            verification_url: reply.verification_url,
            error: reply.error,
        })),
        Err(err) => Ok(Json(EmbedKitikAuthResponse {
            authenticated: false,
            user_code: None,
            verification_url: None,
            error: Some(err),
        })),
    }
}

async fn kitik_auth_start(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> Result<Json<EmbedKitikAuthResponse>, ApiErr> {
    let embed = require_embed(&auth_user)?;
    let machine_id = {
        let conn = state
            .db
            .get()
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        load_mother_bot(&conn, embed)?.machine_id
    };
    let member_root = compute_member_root(&embed.tenant_id, &embed.external_user_id);
    let kitik_config_dir = format!("{member_root}/.kitik");
    let server_url = embed_kitik_server_url();

    match state
        .manager
        .embed_kitik_auth_start(&machine_id, &kitik_config_dir, &server_url)
        .await
    {
        Ok(reply) => Ok(Json(EmbedKitikAuthResponse {
            authenticated: reply.authenticated,
            user_code: reply.user_code,
            verification_url: reply.verification_url,
            error: reply.error,
        })),
        Err(err) => Ok(Json(EmbedKitikAuthResponse {
            authenticated: false,
            user_code: None,
            verification_url: None,
            error: Some(err),
        })),
    }
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/embed/sessions/resolve", post(resolve_session))
        .route("/api/embed/sessions/{session_id}/events", get(session_events))
        .route("/api/embed/sessions/{session_id}/turns", post(send_turn))
        .route("/api/embed/sessions/{session_id}/cancel", post(cancel_session))
        .route(
            "/api/embed/sessions/{session_id}/uploads",
            post(upload_file).layer(DefaultBodyLimit::max(MAX_UPLOAD_BODY_BYTES)),
        )
        .route("/api/embed/sessions/{session_id}/outputs", get(list_outputs))
        .route(
            "/api/embed/sessions/{session_id}/outputs/{*filename}",
            get(download_output),
        )
        .route("/api/embed/kitik-auth/status", get(kitik_auth_status))
        .route("/api/embed/kitik-auth/start", post(kitik_auth_start))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    use axum::body::to_bytes;
    use axum::http::{Method, Request};
    use offdesk_protocol::{
        AgentEvent, MachineInfo, MachineToHub, FS_OPS_CAPABILITY, FS_READ_CAPABILITY,
    };
    use r2d2::Pool;
    use r2d2_sqlite::SqliteConnectionManager;
    use serde_json::{json, Value};
    use tokio::sync::mpsc;
    use tower::ServiceExt;

    use crate::attach_router::HubRouter;
    use crate::db::bot_dossier;
    use crate::db::terminal_bots::{self, Actor, AdoptRequest};
    use crate::machine_manager::MachineManager;

    /// Serializes tests that touch process-wide `OFFDESK_EMBED_*` / `OFFDESK_PROVIDER_S2S_KEY` env vars.
    static ENV_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    fn make_state_with_bot() -> (AppState, String) {
        let manager = SqliteConnectionManager::memory();
        let pool = Pool::builder().max_size(1).build(manager).unwrap();
        {
            let conn = pool.get().unwrap();
            db::init_db(&conn).unwrap();
            db::users::create_user(&conn, "owner-1", "test", "owner-1", "Owner", None, "admin")
                .unwrap();
            db::machines::ensure_machine_for_user(
                &conn,
                "machine-1",
                "owner-1",
                "Host 1",
                Some("linux"),
                Some("/home/owner"),
            )
            .unwrap();
            db::terminal_sessions::insert(
                &conn,
                "term-mother",
                "machine-1",
                "Mother Bot",
                "/work/jiashun",
                80,
                24,
            )
            .unwrap();
            let bot = terminal_bots::adopt_terminal(
                &conn,
                "owner-1",
                &AdoptRequest {
                    terminal_id: "term-mother",
                    name: "Jiashun Assistant",
                    role: Some("Garment Sales Helper"),
                    handle: Some("bot-6867"),
                    space_id: None,
                    is_manager: false,
                },
            )
            .unwrap();
            bot_dossier::set_soul(
                &conn,
                "owner-1",
                &Actor::Owner,
                &bot.id,
                "Initial SOUL v1 for Jiashun.",
            )
            .unwrap();
            bot_dossier::create_rule(
                &conn,
                "owner-1",
                &Actor::Owner,
                &bot.id,
                "Always cite EXW price disclaimer.",
            )
            .unwrap();
            bot_dossier::add_memory(
                &conn,
                "owner-1",
                &Actor::Owner,
                &bot.id,
                "washing",
                "Heavy enzyme wash adds 2 days lead time.",
            )
            .unwrap();
            let bot_id = bot.id;
            drop(conn);

            let state = AppState {
                manager: Arc::new(MachineManager::new(pool.clone())),
                router: Arc::new(HubRouter::new()),
                db: pool,
                jwt_secret: "test-embed-secret-key".to_string(),
                base_url: "http://localhost:4317".to_string(),
                dev_mode: false,
                github_client_id: None,
                github_client_secret: None,
                google_client_id: None,
                google_client_secret: None,
            };
            return (state, bot_id);
        }
    }

    async fn register_online_machine(state: &AppState) -> mpsc::Receiver<HubToMachine> {
        let (_conn_id, cmd_rx) = state
            .manager
            .register_machine_with_capabilities(
                MachineInfo {
                    id: "machine-1".to_string(),
                    name: "Host 1".to_string(),
                    os: "linux".to_string(),
                    home_dir: "/home/owner".to_string(),
                    production: false,
                },
                Some("owner-1".to_string()),
                vec![
                    FS_READ_CAPABILITY.to_string(),
                    FS_OPS_CAPABILITY.to_string(),
                ],
            )
            .await;
        cmd_rx
    }

    async fn call_app(
        state: &AppState,
        method: Method,
        uri: &str,
        bearer: Option<&str>,
        body: Option<Value>,
    ) -> (StatusCode, header::HeaderMap, Vec<u8>) {
        let app = crate::routes::router().with_state(state.clone());
        let mut builder = Request::builder().method(method).uri(uri);
        if let Some(tok) = bearer {
            builder = builder.header(header::AUTHORIZATION, format!("Bearer {tok}"));
        }
        let req_body = match body {
            Some(v) => {
                builder = builder.header(header::CONTENT_TYPE, "application/json");
                Body::from(v.to_string())
            }
            None => Body::empty(),
        };
        let resp = app.oneshot(builder.body(req_body).unwrap()).await.unwrap();
        let status = resp.status();
        let headers = resp.headers().clone();
        let bytes = to_bytes(resp.into_body(), usize::MAX).await.unwrap().to_vec();
        (status, headers, bytes)
    }

    async fn call_json(
        state: &AppState,
        method: Method,
        uri: &str,
        bearer: Option<&str>,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let (status, _headers, bytes) = call_app(state, method, uri, bearer, body).await;
        let val = if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes)
                .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).to_string()))
        };
        (status, val)
    }

    async fn mint_and_redeem(
        state: &AppState,
        api_token: &str,
        tenant_id: &str,
        external_user_id: &str,
        display_name: &str,
        bot_handle: &str,
    ) -> Value {
        let (mint_status, mint_body) = call_json(
            state,
            Method::POST,
            "/api/auth/sso/mint",
            Some(api_token),
            Some(json!({
                "tenantId": tenant_id,
                "externalUserId": external_user_id,
                "displayName": display_name,
                "botHandle": bot_handle,
            })),
        )
        .await;
        assert_eq!(mint_status, StatusCode::OK, "mint failed: {mint_body}");
        let code = mint_body["code"].as_str().unwrap();
        let (redeem_status, redeem_body) = call_json(
            state,
            Method::POST,
            "/api/auth/sso/redeem",
            None,
            Some(json!({ "code": code })),
        )
        .await;
        assert_eq!(redeem_status, StatusCode::OK, "redeem failed: {redeem_body}");
        redeem_body
    }

    fn create_owner_api_token(state: &AppState) -> String {
        let raw = format!("odk_{}", uuid::Uuid::new_v4().simple());
        let conn = state.db.get().unwrap();
        db::tokens::create_api_token(
            &conn,
            &uuid::Uuid::new_v4().to_string(),
            "owner-1",
            "kitik-s2s",
            &auth::hash_token(&raw),
            None,
        )
        .unwrap();
        raw
    }

    #[tokio::test]
    async fn sso_mint_and_redeem_handle_normalization_single_use_expiry_and_auth() {
        let _guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let (state, _bot_id) = make_state_with_bot();

        std::env::set_var("OFFDESK_PROVIDER_S2S_KEY", "super-secret-s2s-key");

        // 1. Invalid S2S key rejected with 401
        let (status, _) = call_json(
            &state,
            Method::POST,
            "/api/auth/sso/mint",
            Some("wrong-key"),
            Some(json!({
                "tenantId": "prod-jiashun",
                "externalUserId": "mary",
                "displayName": "Mary",
                "botHandle": "@bot-6867",
            })),
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);

        // 2. Missing auth rejected with 401
        let (status, _) = call_json(
            &state,
            Method::POST,
            "/api/auth/sso/mint",
            None,
            Some(json!({
                "tenantId": "prod-jiashun",
                "externalUserId": "mary",
                "displayName": "Mary",
                "botHandle": "@bot-6867",
            })),
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);

        // 3. Unknown bot handle returns 404
        let (status, _) = call_json(
            &state,
            Method::POST,
            "/api/auth/sso/mint",
            Some("super-secret-s2s-key"),
            Some(json!({
                "tenantId": "prod-jiashun",
                "externalUserId": "mary",
                "displayName": "Mary",
                "botHandle": "@nonexistent",
            })),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        // 4. Valid S2S key + `@BOT-6867` normalizes to `bot-6867`
        let (status, mint_body) = call_json(
            &state,
            Method::POST,
            "/api/auth/sso/mint",
            Some("super-secret-s2s-key"),
            Some(json!({
                "tenantId": "prod-jiashun",
                "externalUserId": "mary",
                "displayName": "Mary Lin",
                "botHandle": "@BOT-6867",
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "mint failed: {mint_body}");
        let code = mint_body["code"].as_str().unwrap().to_string();
        assert!(code.starts_with("sso_"));
        assert_eq!(code.len(), 4 + 32);
        assert_eq!(mint_body["expiresIn"], 60);
        assert_eq!(mint_body["embedPath"], "/?embed=chat&bot=bot-6867");

        // 5. Redeem succeeds once
        let (status, redeem_body) = call_json(
            &state,
            Method::POST,
            "/api/auth/sso/redeem",
            None,
            Some(json!({ "code": code })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "redeem failed: {redeem_body}");
        assert_eq!(redeem_body["expiresIn"], 7200);
        assert_eq!(redeem_body["botHandle"], "bot-6867");
        assert_eq!(redeem_body["user"]["displayName"], "Mary Lin");
        assert_eq!(redeem_body["user"]["externalUserId"], "mary");
        assert_eq!(redeem_body["user"]["tenantId"], "prod-jiashun");
        let origins = redeem_body["allowedOrigins"].as_array().unwrap();
        assert!(origins.iter().any(|v| v == "https://kitik.yunzhua.cc"));
        assert!(origins.iter().any(|v| v == "https://kitik-cn.yunzhua.cc"));
        assert!(origins.iter().any(|v| v == "https://console.kitik.ai"));

        // 6. Second redeem of same code is rejected with 401 (single-use)
        let (status, _) = call_json(
            &state,
            Method::POST,
            "/api/auth/sso/redeem",
            None,
            Some(json!({ "code": code })),
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);

        // 7. Expired code is rejected with 401
        let (status, expired_mint) = call_json(
            &state,
            Method::POST,
            "/api/auth/sso/mint",
            Some("super-secret-s2s-key"),
            Some(json!({
                "tenantId": "prod-jiashun",
                "externalUserId": "mary",
                "displayName": "Mary Lin",
                "botHandle": "bot-6867",
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let expired_code = expired_mint["code"].as_str().unwrap().to_string();
        {
            let conn = state.db.get().unwrap();
            conn.execute(
                "UPDATE embed_sso_codes SET expires_at = ?1 WHERE code_hash = ?2",
                params![db::now_ms() - 10_000, auth::hash_token(&expired_code)],
            )
            .unwrap();
        }
        let (status, _) = call_json(
            &state,
            Method::POST,
            "/api/auth/sso/redeem",
            None,
            Some(json!({ "code": expired_code })),
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);

        // 8. Legacy `/api/auth/code` also redeems `sso_` codes (case-insensitive prefix)
        let api_token = create_owner_api_token(&state);
        let (status, mint2) = call_json(
            &state,
            Method::POST,
            "/api/auth/sso/mint",
            Some(&api_token),
            Some(json!({
                "tenantId": "prod-jiashun",
                "externalUserId": "mary",
                "displayName": "Mary Lin",
                "botHandle": "bot-6867",
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let legacy_code = mint2["code"].as_str().unwrap().to_ascii_uppercase();
        let (status, legacy_redeem) = call_json(
            &state,
            Method::POST,
            "/api/auth/code",
            None,
            Some(json!({ "code": legacy_code })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "legacy redeem failed: {legacy_redeem}");
        let jwt = legacy_redeem["token"].as_str().unwrap();
        assert!(auth::verify_embed_jwt(jwt, &state.jwt_secret).is_ok());

        std::env::remove_var("OFFDESK_PROVIDER_S2S_KEY");
    }

    #[tokio::test]
    async fn embed_jwt_is_blocked_from_all_non_embed_routes() {
        let (state, _bot_id) = make_state_with_bot();
        let api_token = create_owner_api_token(&state);
        let redeemed = mint_and_redeem(
            &state,
            &api_token,
            "prod-jiashun",
            "mary",
            "Mary",
            "@bot-6867",
        )
        .await;
        let embed_jwt = redeemed["token"].as_str().unwrap();

        // Allowed: /api/auth/me
        let (status, me_body) =
            call_json(&state, Method::GET, "/api/auth/me", Some(embed_jwt), None).await;
        assert_eq!(status, StatusCode::OK, "me failed: {me_body}");
        assert_eq!(me_body["role"], "embed_member");

        // Forbidden (403): owner routes
        for forbidden_path in [
            "/api/machines",
            "/api/terminal-bots",
            "/api/drafts",
            "/api/vault",
            "/api/terminals",
        ] {
            let (status, body) =
                call_json(&state, Method::GET, forbidden_path, Some(embed_jwt), None).await;
            assert_eq!(
                status,
                StatusCode::FORBIDDEN,
                "expected 403 for {forbidden_path}, got {status}: {body}"
            );
        }

        // Also ensure regular verify_bearer_token (used by WS) rejects embed JWT
        assert!(auth::verify_bearer_token(embed_jwt, &state.db, &state.jwt_secret).is_err());

        // And a regular owner JWT cannot access /api/embed/* (403)
        let owner_jwt = auth::sign_jwt("owner-1", &state.jwt_secret);
        let (status, _) = call_json(
            &state,
            Method::POST,
            "/api/embed/sessions/resolve",
            Some(&owner_jwt),
            Some(json!({ "customerId": "cust-1" })),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
    }

    #[tokio::test]
    async fn two_sales_reps_in_same_tenant_have_isolated_roots_and_sessions() {
        let (state, _bot_id) = make_state_with_bot();
        let _cmd_rx = register_online_machine(&state).await;
        let api_token = create_owner_api_token(&state);

        let mary = mint_and_redeem(
            &state,
            &api_token,
            "prod-jiashun",
            "mary",
            "Mary",
            "bot-6867",
        )
        .await;
        let mia = mint_and_redeem(
            &state,
            &api_token,
            "prod-jiashun",
            "mia",
            "Mia",
            "bot-6867",
        )
        .await;
        let mary_jwt = mary["token"].as_str().unwrap();
        let mia_jwt = mia["token"].as_str().unwrap();

        let (s1, mary_sess) = call_json(
            &state,
            Method::POST,
            "/api/embed/sessions/resolve",
            Some(mary_jwt),
            Some(json!({ "customerId": "cust-acme", "customerName": "Acme Co" })),
        )
        .await;
        assert_eq!(s1, StatusCode::OK);
        let mary_sid = mary_sess["sessionId"].as_str().unwrap().to_string();

        let (s2, mia_sess) = call_json(
            &state,
            Method::POST,
            "/api/embed/sessions/resolve",
            Some(mia_jwt),
            Some(json!({ "customerId": "cust-acme", "customerName": "Acme Co" })),
        )
        .await;
        assert_eq!(s2, StatusCode::OK);
        let mia_sid = mia_sess["sessionId"].as_str().unwrap().to_string();

        assert_ne!(mary_sid, mia_sid, "each sales rep gets an isolated session");

        // Verify distinct member_root persisted in DB
        {
            let conn = state.db.get().unwrap();
            let mary_row = embed_sessions::find_session_for_member(
                &conn,
                &mary_sid,
                mary["user"]["id"].as_str().unwrap(),
                "prod-jiashun",
            )
            .unwrap()
            .unwrap();
            let mia_row = embed_sessions::find_session_for_member(
                &conn,
                &mia_sid,
                mia["user"]["id"].as_str().unwrap(),
                "prod-jiashun",
            )
            .unwrap()
            .unwrap();
            assert!(mary_row.member_root.ends_with("/jiashun/mary"));
            assert!(mia_row.member_root.ends_with("/jiashun/mia"));
            assert_ne!(mary_row.member_root, mia_row.member_root);
        }

        // Cross-member access returns 404 (never leaks existence)
        let (st_events, _) = call_json(
            &state,
            Method::GET,
            &format!("/api/embed/sessions/{mary_sid}/events"),
            Some(mia_jwt),
            None,
        )
        .await;
        assert_eq!(st_events, StatusCode::NOT_FOUND);

        let (st_turn, _) = call_json(
            &state,
            Method::POST,
            &format!("/api/embed/sessions/{mary_sid}/turns"),
            Some(mia_jwt),
            Some(json!({ "text": "peek" })),
        )
        .await;
        assert_eq!(st_turn, StatusCode::NOT_FOUND);

        let (st_outputs, _) = call_json(
            &state,
            Method::GET,
            &format!("/api/embed/sessions/{mary_sid}/outputs"),
            Some(mia_jwt),
            None,
        )
        .await;
        assert_eq!(st_outputs, StatusCode::NOT_FOUND);

        let (st_cancel, _) = call_json(
            &state,
            Method::POST,
            &format!("/api/embed/sessions/{mary_sid}/cancel"),
            Some(mia_jwt),
            None,
        )
        .await;
        assert_eq!(st_cancel, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn dossier_version_change_triggers_system_prompt_delta_on_resume_while_unchanged_sends_none() {
        let (state, bot_id) = make_state_with_bot();
        let mut cmd_rx = register_online_machine(&state).await;
        let api_token = create_owner_api_token(&state);

        let mary = mint_and_redeem(
            &state,
            &api_token,
            "01KXA0DVQZDDVEB198ZWEZ1V8B",
            "mary",
            "Mary",
            "bot-6867",
        )
        .await;
        let mary_jwt = mary["token"].as_str().unwrap();

        let (st, resolved) = call_json(
            &state,
            Method::POST,
            "/api/embed/sessions/resolve",
            Some(mary_jwt),
            Some(json!({
                "customerId": "cust-99",
                "customerName": "Zara EU",
                "threadId": "th-1",
                "channel": "whatsapp"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let sid = resolved["sessionId"].as_str().unwrap().to_string();

        // Drain best-effort FsListDir from resolve
        while cmd_rx.try_recv().is_ok() {}

        // Turn 1: cold start -> sends AgentSessionStart (with sandbox) + AgentSessionPrompt (with delta)
        let (st1, turn1) = call_json(
            &state,
            Method::POST,
            &format!("/api/embed/sessions/{sid}/turns"),
            Some(mary_jwt),
            Some(json!({ "text": "Quote 300gsm hoodie" })),
        )
        .await;
        assert_eq!(st1, StatusCode::OK, "turn 1 failed: {turn1}");
        assert_eq!(turn1["injectedDelta"], true);

        let cmd1 = cmd_rx.recv().await.expect("AgentSessionStart");
        match cmd1 {
            HubToMachine::AgentSessionStart {
                session_id,
                agent_kind,
                cwd,
                auto_run,
                env_vars,
                system_prompt_extra,
                sandbox,
                ..
            } => {
                assert_eq!(session_id, sid);
                assert_eq!(agent_kind, AgentKind::Antigravity);
                assert!(cwd.ends_with("/jiashun/mary"));
                assert!(auto_run);
                assert!(env_vars.get("KITIK_CONFIG_DIR").unwrap().ends_with("/jiashun/mary/.kitik"));
                assert!(env_vars.get("JIASHUN_GAPS_DIR").unwrap().ends_with("/jiashun/mary/gaps"));
                let prompt = system_prompt_extra.expect("system_prompt_extra");
                assert!(prompt.contains("Initial SOUL v1 for Jiashun."));
                assert!(prompt.contains("Always cite EXW price disclaimer."));
                assert!(prompt.contains("Heavy enzyme wash adds 2 days lead time."));
                assert!(prompt.contains("Zara EU"));
                let sb = sandbox.expect("sandbox config");
                assert!(sb.use_bwrap);
                assert!(sb.member_root.ends_with("/jiashun/mary"));
                assert!(!sb.readonly_dirs.is_empty());
            }
            other => panic!("expected AgentSessionStart, got {other:?}"),
        }

        let cmd2 = cmd_rx.recv().await.expect("AgentSessionPrompt 1");
        match cmd2 {
            HubToMachine::AgentSessionPrompt {
                session_id,
                text,
                system_prompt_delta,
            } => {
                assert_eq!(session_id, sid);
                assert_eq!(text, "Quote 300gsm hoodie");
                assert!(system_prompt_delta.is_some());
            }
            other => panic!("expected AgentSessionPrompt, got {other:?}"),
        }

        // Simulate node reporting session idle + acp_session_id
        state
            .manager
            .handle_machine_message(
                "machine-1",
                MachineToHub::AgentSessionUpdate {
                    session_id: sid.clone(),
                    status: Some(AgentSessionStatus::Idle),
                    title: None,
                    acp_session_id: Some("acp-conv-123".to_string()),
                    available_models: None,
                    current_model_id: None,
                },
            )
            .await;

        // Turn 2: unchanged dossier & unchanged context -> NO AgentSessionStart, system_prompt_delta: None!
        let (st2, turn2) = call_json(
            &state,
            Method::POST,
            &format!("/api/embed/sessions/{sid}/turns"),
            Some(mary_jwt),
            Some(json!({ "text": "What about 400gsm?" })),
        )
        .await;
        assert_eq!(st2, StatusCode::OK);
        assert_eq!(turn2["injectedDelta"], false);

        let cmd3 = cmd_rx.recv().await.expect("AgentSessionPrompt 2");
        match cmd3 {
            HubToMachine::AgentSessionPrompt {
                session_id,
                text,
                system_prompt_delta,
            } => {
                assert_eq!(session_id, sid);
                assert_eq!(text, "What about 400gsm?");
                assert_eq!(system_prompt_delta, None);
            }
            other => panic!("expected AgentSessionPrompt with None delta, got {other:?}"),
        }

        // Update mother Bot SOUL (bumps dossier_version)
        let new_version = {
            let conn = state.db.get().unwrap();
            bot_dossier::set_soul(
                &conn,
                "owner-1",
                &Actor::Owner,
                &bot_id,
                "Updated SOUL v2: MOQ is now 200 pcs.",
            )
            .unwrap();
            terminal_bots::get_bot(&conn, "owner-1", &bot_id)
                .unwrap()
                .unwrap()
                .dossier_version
        };

        // Turn 3: dossier_version bumped -> system_prompt_delta: Some(...) containing new SOUL!
        let (st3, turn3) = call_json(
            &state,
            Method::POST,
            &format!("/api/embed/sessions/{sid}/turns"),
            Some(mary_jwt),
            Some(json!({ "text": "Check MOQ please" })),
        )
        .await;
        assert_eq!(st3, StatusCode::OK);
        assert_eq!(turn3["injectedDelta"], true);
        assert_eq!(turn3["dossierVersion"], new_version);

        let cmd4 = cmd_rx.recv().await.expect("AgentSessionPrompt 3");
        match cmd4 {
            HubToMachine::AgentSessionPrompt {
                session_id,
                text,
                system_prompt_delta,
            } => {
                assert_eq!(session_id, sid);
                assert_eq!(text, "Check MOQ please");
                let delta = system_prompt_delta.expect("expected delta after dossier bump");
                assert!(delta.contains("Updated SOUL v2: MOQ is now 200 pcs."));
            }
            other => panic!("expected AgentSessionPrompt with Some delta, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn outputs_rejects_path_traversal_and_serves_valid_png_as_attachment() {
        let (state, _bot_id) = make_state_with_bot();
        let mut cmd_rx = register_online_machine(&state).await;
        let api_token = create_owner_api_token(&state);

        let mary = mint_and_redeem(
            &state,
            &api_token,
            "prod-jiashun",
            "mary",
            "Mary",
            "bot-6867",
        )
        .await;
        let mary_jwt = mary["token"].as_str().unwrap();

        let (st, resolved) = call_json(
            &state,
            Method::POST,
            "/api/embed/sessions/resolve",
            Some(mary_jwt),
            Some(json!({ "customerId": "cust-img" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let sid = resolved["sessionId"].as_str().unwrap().to_string();

        // Drain the best-effort FsListDir from resolve if any arrived
        while cmd_rx.try_recv().is_ok() {}

        // Path traversal attempts must return 400
        for bad in [
            "../.kitik/credentials.json",
            "..%2F.kitik%2Fcredentials.json",
            "sub/../../secret.txt",
            "a\\b.png",
        ] {
            let (status, _headers, _bytes) = call_app(
                &state,
                Method::GET,
                &format!("/api/embed/sessions/{sid}/outputs/{bad}"),
                Some(mary_jwt),
                None,
            )
            .await;
            assert_eq!(
                status,
                StatusCode::BAD_REQUEST,
                "expected 400 for traversal path {bad}, got {status}"
            );
        }

        // Valid PNG download returns Content-Type: image/png and Content-Disposition: attachment
        let png_bytes: Vec<u8> = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01];
        let png_b64 = base64::engine::general_purpose::STANDARD.encode(&png_bytes);
        let state_for_node = state.clone();
        let node_responder = tokio::spawn(async move {
            let cmd = cmd_rx.recv().await.expect("FsReadFile command");
            match cmd {
                HubToMachine::FsReadFile {
                    request_id, path, ..
                } => {
                    assert!(
                        path.ends_with("/jiashun/mary/outputs/quote-sheet.png"),
                        "unexpected path: {path}"
                    );
                    state_for_node
                        .manager
                        .handle_machine_message(
                            "machine-1",
                            MachineToHub::FsReadResult {
                                request_id,
                                name: "quote-sheet.png".to_string(),
                                path,
                                mime: "image/png".to_string(),
                                size: 10,
                                data_base64: png_b64,
                                sha256: None,
                            },
                        )
                        .await;
                }
                other => panic!("expected FsReadFile, got {other:?}"),
            }
        });

        let (status, headers, body) = call_app(
            &state,
            Method::GET,
            &format!("/api/embed/sessions/{sid}/outputs/quote-sheet.png"),
            Some(mary_jwt),
            None,
        )
        .await;
        node_responder.await.unwrap();

        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()),
            Some("image/png")
        );
        assert_eq!(
            headers
                .get(header::CONTENT_DISPOSITION)
                .and_then(|v| v.to_str().ok()),
            Some("attachment; filename=\"quote-sheet.png\"")
        );
        assert_eq!(body, png_bytes);
    }

    #[tokio::test]
    async fn kitik_auth_rpc_and_sse_live_events_work_end_to_end() {
        let (state, _bot_id) = make_state_with_bot();
        let mut cmd_rx = register_online_machine(&state).await;
        let api_token = create_owner_api_token(&state);

        let mary = mint_and_redeem(
            &state,
            &api_token,
            "prod-jiashun",
            "mary",
            "Mary",
            "bot-6867",
        )
        .await;
        let mary_jwt = mary["token"].as_str().unwrap().to_string();
        // Drain any best-effort EmbedKitikAuthStatus probe queued during sso/mint.
        while cmd_rx.try_recv().is_ok() {}

        // 1. Kitik auth start RPC round-trip
        let state_for_node = state.clone();
        let auth_task = tokio::spawn(async move {
            let cmd = cmd_rx.recv().await.expect("EmbedKitikAuthStart");
            match cmd {
                HubToMachine::EmbedKitikAuthStart {
                    request_id,
                    kitik_config_dir,
                    server_url,
                } => {
                    assert!(kitik_config_dir.ends_with("/jiashun/mary/.kitik"));
                    assert_eq!(server_url, "https://kitik.yunzhua.cc");
                    state_for_node
                        .manager
                        .handle_machine_message(
                            "machine-1",
                            MachineToHub::EmbedKitikAuthResult {
                                request_id,
                                ok: true,
                                authenticated: false,
                                user_code: Some("ABCD-1234".to_string()),
                                verification_url: Some(
                                    "https://kitik.yunzhua.cc/p/cli-authorize".to_string(),
                                ),
                                error: None,
                            },
                        )
                        .await;
                }
                other => panic!("expected EmbedKitikAuthStart, got {other:?}"),
            }
            cmd_rx
        });

        let (status, auth_body) = call_json(
            &state,
            Method::POST,
            "/api/embed/kitik-auth/start",
            Some(&mary_jwt),
            None,
        )
        .await;
        let _cmd_rx = auth_task.await.unwrap();
        assert_eq!(status, StatusCode::OK);
        assert_eq!(auth_body["authenticated"], false);
        assert_eq!(auth_body["userCode"], "ABCD-1234");
        assert_eq!(
            auth_body["verificationUrl"],
            "https://kitik.yunzhua.cc/p/cli-authorize"
        );

        // 2. Live SSE broadcast receives persisted + live AgentEvent & Status
        let (st, resolved) = call_json(
            &state,
            Method::POST,
            "/api/embed/sessions/resolve",
            Some(&mary_jwt),
            Some(json!({ "customerId": "cust-sse" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let sid = resolved["sessionId"].as_str().unwrap().to_string();

        // Persist seq=1 before opening SSE
        state
            .manager
            .handle_machine_message(
                "machine-1",
                MachineToHub::AgentSessionEvent {
                    session_id: sid.clone(),
                    seq: 1,
                    event: AgentEvent::UserMessage {
                        text: "hello".to_string(),
                    },
                },
            )
            .await;

        let app = crate::routes::router().with_state(state.clone());
        let resp = app
            .oneshot(
                Request::builder()
                    .method(Method::GET)
                    .uri(format!("/api/embed/sessions/{sid}/events?from_seq=0&stream=1"))
                    .header(header::AUTHORIZATION, format!("Bearer {mary_jwt}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);

        // Push live seq=2 and status=idle after stream opened
        let state_bg = state.clone();
        let sid_bg = sid.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(20)).await;
            state_bg
                .manager
                .handle_machine_message(
                    "machine-1",
                    MachineToHub::AgentSessionEvent {
                        session_id: sid_bg.clone(),
                        seq: 2,
                        event: AgentEvent::AgentMessageChunk {
                            text: "Hi Mary!".to_string(),
                        },
                    },
                )
                .await;
            state_bg
                .manager
                .handle_machine_message(
                    "machine-1",
                    MachineToHub::AgentSessionUpdate {
                        session_id: sid_bg,
                        status: Some(AgentSessionStatus::Idle),
                        title: None,
                        acp_session_id: None,
                        available_models: None,
                        current_model_id: None,
                    },
                )
                .await;
        });

        use http_body_util::BodyExt;
        let mut body = resp.into_body();
        let mut collected = String::new();
        let deadline = tokio::time::Instant::now() + Duration::from_secs(2);
        while tokio::time::Instant::now() < deadline {
            match tokio::time::timeout(Duration::from_millis(300), body.frame()).await {
                Ok(Some(Ok(frame))) => {
                    if let Some(data) = frame.data_ref() {
                        collected.push_str(&String::from_utf8_lossy(data));
                        if collected.contains("Hi Mary!") && collected.contains("session_status") {
                            break;
                        }
                    }
                }
                _ => break,
            }
        }
        assert!(collected.contains("event: agent_event"), "missing agent_event: {collected}");
        assert!(collected.contains("id: 1"), "missing replay id 1: {collected}");
        assert!(collected.contains("id: 2"), "missing live id 2: {collected}");
        assert!(collected.contains("Hi Mary!"), "missing live chunk: {collected}");
        assert!(collected.contains("event: session_status"), "missing session_status: {collected}");
        assert!(collected.contains("\"status\":\"idle\""), "missing idle status: {collected}");
    }

    #[tokio::test]
    async fn uploads_creates_dir_streams_chunks_and_returns_relative_path() {
        let (state, _bot_id) = make_state_with_bot();
        let mut cmd_rx = register_online_machine(&state).await;
        let api_token = create_owner_api_token(&state);

        let mary = mint_and_redeem(
            &state,
            &api_token,
            "prod-jiashun",
            "mary",
            "Mary",
            "bot-6867",
        )
        .await;
        let mary_jwt = mary["token"].as_str().unwrap().to_string();

        // Answer best-effort FsListDir from resolve immediately so resolve is fast
        let state_bg = state.clone();
        let resolver_node = tokio::spawn(async move {
            if let Some(HubToMachine::FsListDir { request_id, .. }) = cmd_rx.recv().await {
                state_bg
                    .manager
                    .handle_machine_message(
                        "machine-1",
                        MachineToHub::FsListResult {
                            request_id,
                            entries: vec![],
                        },
                    )
                    .await;
            }
            cmd_rx
        });
        let (st, resolved) = call_json(
            &state,
            Method::POST,
            "/api/embed/sessions/resolve",
            Some(&mary_jwt),
            Some(json!({ "customerId": "cust-up" })),
        )
        .await;
        let mut cmd_rx = resolver_node.await.unwrap();
        assert_eq!(st, StatusCode::OK);
        let sid = resolved["sessionId"].as_str().unwrap().to_string();

        let payload = b"fake-jpeg-bytes-12345";
        let payload_b64 = base64::engine::general_purpose::STANDARD.encode(payload);

        let state_node = state.clone();
        let node_task = tokio::spawn(async move {
            let mut saw_mkdir_uploads = false;
            let mut saw_begin = false;
            let mut saw_chunk = false;
            let mut saw_end = false;
            while let Some(cmd) = cmd_rx.recv().await {
                match cmd {
                    HubToMachine::FsOp { request_id, op } => {
                        if let FsOp::Mkdir { path } = op {
                            if path.ends_with("/jiashun/mary/uploads") {
                                saw_mkdir_uploads = true;
                            }
                            state_node
                                .manager
                                .handle_machine_message(
                                    "machine-1",
                                    MachineToHub::FsOpResult {
                                        request_id,
                                        paths: vec![path],
                                    },
                                )
                                .await;
                        }
                    }
                    HubToMachine::FsUploadBegin {
                        request_id,
                        dest_dir,
                        filename,
                        ..
                    } => {
                        assert!(dest_dir.ends_with("/jiashun/mary/uploads"));
                        assert_eq!(filename, "sample.jpg");
                        saw_begin = true;
                        state_node
                            .manager
                            .handle_machine_message(
                                "machine-1",
                                MachineToHub::FsUploadAck {
                                    request_id,
                                    received: 0,
                                    parallel: false,
                                },
                            )
                            .await;
                    }
                    HubToMachine::FsUploadChunk {
                        request_id, data, ..
                    } => {
                        let decoded = base64::engine::general_purpose::STANDARD
                            .decode(data)
                            .unwrap();
                        assert_eq!(decoded, b"fake-jpeg-bytes-12345");
                        saw_chunk = true;
                        state_node
                            .manager
                            .handle_machine_message(
                                "machine-1",
                                MachineToHub::FsUploadAck {
                                    request_id,
                                    received: decoded.len() as u64,
                                    parallel: false,
                                },
                            )
                            .await;
                    }
                    HubToMachine::FsUploadEnd { request_id, .. } => {
                        saw_end = true;
                        state_node
                            .manager
                            .handle_machine_message(
                                "machine-1",
                                MachineToHub::FsUploadDone {
                                    request_id,
                                    path: "~/Offdesk/shared/jiashun/mary/uploads/sample.jpg"
                                        .to_string(),
                                    size: 21,
                                },
                            )
                            .await;
                        break;
                    }
                    _ => {}
                }
            }
            assert!(saw_mkdir_uploads && saw_begin && saw_chunk && saw_end);
        });

        let (status, body) = call_json(
            &state,
            Method::POST,
            &format!("/api/embed/sessions/{sid}/uploads"),
            Some(&mary_jwt),
            Some(json!({
                "name": "../../evil/path/sample.jpg",
                "dataBase64": payload_b64,
            })),
        )
        .await;
        node_task.await.unwrap();

        assert_eq!(status, StatusCode::OK, "upload failed: {body}");
        assert_eq!(body["path"], "./uploads/sample.jpg");
        assert_eq!(body["filename"], "sample.jpg");
        assert_eq!(body["size"], 21);
    }
}
