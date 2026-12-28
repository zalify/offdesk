//! Owner-only Embed Ops Dashboard & Knowledge Gaps API (`/api/embed-ops/*`).
//!
//! Gives the Space owner full operational visibility over embed salespersons,
//! real-time concurrency, read-only consultation whitelist, aggregated knowledge
//! gaps (`~/Offdesk/shared/<tenant>/<uid>/gaps/knowledge-gaps.jsonl`), one-click
//! promotion to work items / Bot rules / Space `team_rules`, session quality review
//! transcripts (with consultations + customer Memory v2), and customer revocation.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};
use std::convert::Infallible;
use std::path::PathBuf;
use std::time::Duration;

use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse, Json, Response,
    },
    routing::{get, post},
    Router,
};
use base64::Engine as _;
use chrono::{TimeZone, Utc};
use futures::stream;
use offdesk_protocol::{AgentKind, AgentSessionStatus, HeadlessSandboxConfig, HubToMachine};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tokio::sync::broadcast;

use super::embed::{
    self, consult_denylist_handles, default_consult_whitelist_handles, is_handle_denylisted,
    EmbedConsultationDto, EmbedEventEntry,
};
use super::terminal_bots::actor_from_headers;
use crate::auth::{self, AuthUser, EmbedAuthContext, SandboxAuthContext};
use crate::db;
use crate::db::agent_sessions;
use crate::db::bot_dossier::{self, MemoryRow};
use crate::db::bot_messages::{self, SendInput};
use crate::db::bot_work_items::{self, NewItem};
use crate::db::embed_sessions::{
    self, EmbedAutoReplyEventRow, EmbedGapActionRow, NewEmbedAutoReplyEvent, NewEmbedSession,
};
use crate::db::terminal_bots::{self, Actor, BotError, SpaceScope, TerminalBotRow};
use crate::machine_manager::AgentSessionLiveEvent;
use crate::AppState;

type ApiErr = (StatusCode, Json<serde_json::Value>);

const DEFAULT_MAX_CONCURRENCY: usize = 10;
const DAY_MS: i64 = 86_400_000;
const PREVIEW_MAX_CHARS: usize = 160;

fn err_json(status: StatusCode, msg: impl Into<String>) -> ApiErr {
    (status, Json(serde_json::json!({ "error": msg.into() })))
}

fn require_owner(auth_user: &AuthUser) -> Result<(), ApiErr> {
    if !auth_user.is_full() {
        return Err(err_json(
            StatusCode::FORBIDDEN,
            "Owner full authentication required",
        ));
    }
    Ok(())
}

fn map_bot_err(e: BotError) -> ApiErr {
    let status = match &e {
        BotError::Invalid(_) => StatusCode::BAD_REQUEST,
        BotError::Forbidden(_) => StatusCode::FORBIDDEN,
        BotError::NotFound(_) => StatusCode::NOT_FOUND,
        BotError::Conflict(_) => StatusCode::CONFLICT,
        BotError::Db(_) => StatusCode::INTERNAL_SERVER_ERROR,
    };
    err_json(status, e.to_string())
}

fn clean_opt(s: Option<&str>) -> Option<&str> {
    s.map(str::trim).filter(|v| !v.is_empty())
}

fn verify_optional_space(
    conn: &Connection,
    user_id: &str,
    space_id: Option<&str>,
) -> Result<(), ApiErr> {
    if let Some(sid) = clean_opt(space_id) {
        let ok = db::spaces::space_belongs_to_user(conn, user_id, sid)
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        if !ok {
            return Err(err_json(StatusCode::NOT_FOUND, "space not found"));
        }
    }
    Ok(())
}

fn max_concurrency() -> usize {
    std::env::var("OFFDESK_EMBED_MAX_CONCURRENCY")
        .ok()
        .and_then(|v| v.trim().parse::<usize>().ok())
        .filter(|&n| n > 0)
        .unwrap_or(DEFAULT_MAX_CONCURRENCY)
}

fn clip_preview(raw: &str, max_chars: usize) -> String {
    let collapsed = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.chars().count() <= max_chars {
        collapsed
    } else {
        let cut: String = collapsed.chars().take(max_chars).collect();
        format!("{cut}…")
    }
}

fn utc_date_from_ms(ms: i64) -> String {
    let secs = ms.div_euclid(1000);
    Utc.timestamp_opt(secs, 0)
        .single()
        .map(|dt| dt.format("%Y-%m-%d").to_string())
        .unwrap_or_else(|| "1970-01-01".to_string())
}

fn start_of_today_utc_ms(now_ms: i64) -> i64 {
    let secs = now_ms.div_euclid(1000);
    let day_start_secs = secs - secs.rem_euclid(86_400);
    day_start_secs * 1000
}

fn is_active_status(status: &str) -> bool {
    matches!(status, "starting" | "working" | "asked")
}

// ── GET /api/embed-ops/overview ──

#[derive(Deserialize)]
struct OverviewQuery {
    space_id: Option<String>,
    days: Option<usize>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EmbedOpsSummary {
    total_members: usize,
    active_members_today: usize,
    active_members_period: usize,
    active_concurrency: usize,
    max_concurrency: usize,
    total_sessions: usize,
    active_sessions_24h: usize,
    total_turns: i64,
    total_consultations: usize,
    replied_consultations: usize,
    customer_scope_count: usize,
    customer_memory_count: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EmbedOpsMemberRow {
    external_user_id: String,
    display_name: String,
    tenant_id: String,
    active_concurrency: usize,
    customer_count: usize,
    session_count: usize,
    turn_count: i64,
    consult_count: usize,
    replied_consult_count: usize,
    last_active_at: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EmbedOpsDailyPoint {
    date: String,
    active_members: usize,
    sessions: usize,
    turns: i64,
    consultations: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EmbedOpsBotInfo {
    id: String,
    handle: String,
    name: String,
    role: String,
    space_id: Option<String>,
    dossier_version: i64,
    machine_id: String,
    machine_online: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EmbedOpsAutoReplyHandoffDto {
    id: String,
    bot_handle: String,
    customer_id: String,
    customer_name: String,
    outcome: String,
    summary: String,
    created_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EmbedOpsAutoReplySummary {
    bot_id: Option<String>,
    bot_handle: Option<String>,
    bot_name: Option<String>,
    active_locks_count: usize,
    handoffs_total: usize,
    handoffs_period: usize,
    replied_count: usize,
    skipped_count: usize,
    recent_handoffs: Vec<EmbedOpsAutoReplyHandoffDto>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OverviewResponse {
    space_id: Option<String>,
    days: usize,
    summary: EmbedOpsSummary,
    members: Vec<EmbedOpsMemberRow>,
    daily: Vec<EmbedOpsDailyPoint>,
    bots: Vec<EmbedOpsBotInfo>,
    auto_reply: EmbedOpsAutoReplySummary,
}

struct OverviewSessionRaw {
    tenant_id: String,
    external_user_id: String,
    display_name: String,
    customer_id: String,
    bot_id: String,
    status: String,
    archived: bool,
    turn_count: i64,
    created_at: i64,
    updated_at: i64,
    last_turn_at: Option<i64>,
}

struct OverviewConsultRaw {
    tenant_id: String,
    external_user_id: String,
    display_name: String,
    status: String,
    created_at: i64,
}

async fn get_overview(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Query(query): Query<OverviewQuery>,
) -> Result<Json<OverviewResponse>, ApiErr> {
    require_owner(&auth_user)?;
    let days = query.days.unwrap_or(7).clamp(1, 90);
    let online_machines: HashSet<String> = state
        .manager
        .list_machines_for_user(&auth_user.user_id)
        .await
        .into_iter()
        .map(|m| m.id)
        .collect();

    let conn = state
        .db
        .get()
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    let space_id = clean_opt(query.space_id.as_deref()).map(str::to_string);
    verify_optional_space(&conn, &auth_user.user_id, space_id.as_deref())?;

    let scope = match space_id.as_deref() {
        Some(sid) => SpaceScope::Space(sid),
        None => SpaceScope::All,
    };
    let bot_rows = terminal_bots::list_bots(&conn, &auth_user.user_id, scope).map_err(map_bot_err)?;
    let bot_id_set: HashSet<String> = bot_rows.iter().map(|b| b.id.clone()).collect();

    let sessions: Vec<OverviewSessionRaw> = {
        let mut stmt = conn
            .prepare(
                "SELECT es.tenant_id, es.external_user_id, COALESCE(u.display_name, es.external_user_id),
                        es.customer_id, es.bot_id, COALESCE(a.status, 'disconnected'),
                        es.archived, es.turn_count, es.created_at, es.updated_at, es.last_turn_at
                 FROM embed_sessions es
                 LEFT JOIN agent_sessions a ON a.id = es.id
                 LEFT JOIN users u ON u.id = es.embed_user_id
                 WHERE es.owner_user_id = ?1
                   AND es.is_debug = 0",
            )
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        let rows = stmt
            .query_map(params![auth_user.user_id], |r| {
                Ok(OverviewSessionRaw {
                    tenant_id: r.get(0)?,
                    external_user_id: r.get(1)?,
                    display_name: r.get(2)?,
                    customer_id: r.get(3)?,
                    bot_id: r.get(4)?,
                    status: r.get(5)?,
                    archived: r.get::<_, i64>(6)? != 0,
                    turn_count: r.get(7)?,
                    created_at: r.get(8)?,
                    updated_at: r.get(9)?,
                    last_turn_at: r.get(10)?,
                })
            })
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
            .into_iter()
            .filter(|s| space_id.is_none() || bot_id_set.contains(&s.bot_id))
            .collect()
    };

    let consultations: Vec<OverviewConsultRaw> = {
        let mut stmt = conn
            .prepare(
                "SELECT tenant_id, external_user_id, display_name, status, created_at, space_id, mother_bot_id
                 FROM embed_consultations
                 WHERE owner_user_id = ?1
                   AND session_id NOT IN (
                     SELECT id FROM embed_sessions WHERE owner_user_id = ?1 AND is_debug = 1
                   )",
            )
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        let rows = stmt
            .query_map(params![auth_user.user_id], |r| {
                Ok((
                    OverviewConsultRaw {
                        tenant_id: r.get(0)?,
                        external_user_id: r.get(1)?,
                        display_name: r.get(2)?,
                        status: r.get(3)?,
                        created_at: r.get(4)?,
                    },
                    r.get::<_, Option<String>>(5)?,
                    r.get::<_, String>(6)?,
                ))
            })
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
            .into_iter()
            .filter(|(_, c_space, m_bot)| match space_id.as_deref() {
                Some(sid) => c_space.as_deref() == Some(sid) || bot_id_set.contains(m_bot),
                None => true,
            })
            .map(|(c, _, _)| c)
            .collect()
    };

    // Customer scopes & memories count across bots in scope.
    let mut customer_scope_count: usize = 0;
    let mut customer_memory_count: usize = 0;
    let now = db::now_ms();
    for bot in &bot_rows {
        let scopes_n: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM bot_memory_scopes
                 WHERE bot_id = ?1 AND scope_key LIKE 'customer:%'",
                params![bot.id],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let mems_n: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM bot_memories
                 WHERE bot_id = ?1 AND scope_key LIKE 'customer:%'
                   AND forgotten_at IS NULL
                   AND (valid_until IS NULL OR valid_until > ?2)",
                params![bot.id, now],
                |r| r.get(0),
            )
            .unwrap_or(0);
        customer_scope_count += scopes_n.max(0) as usize;
        customer_memory_count += mems_n.max(0) as usize;
    }

    let today_start = start_of_today_utc_ms(now);
    let cutoff_24h = now - DAY_MS;
    let period_start = today_start - ((days as i64 - 1) * DAY_MS);

    #[derive(Default)]
    struct MemberAcc {
        display_name: String,
        active_concurrency: usize,
        customers: HashSet<String>,
        session_count: usize,
        turn_count: i64,
        consult_count: usize,
        replied_consult_count: usize,
        last_active_at: Option<i64>,
    }

    let mut member_map: HashMap<(String, String), MemberAcc> = HashMap::new();
    let mut active_members_today: HashSet<(String, String)> = HashSet::new();
    let mut active_members_period: HashSet<(String, String)> = HashSet::new();
    let mut active_concurrency: usize = 0;
    let mut active_sessions_24h: usize = 0;
    let mut total_turns: i64 = 0;

    // Prepare daily buckets oldest -> newest.
    #[derive(Default)]
    struct DailyAcc {
        members: HashSet<(String, String)>,
        sessions: usize,
        turns: i64,
        consultations: usize,
    }
    let mut daily_dates: Vec<String> = Vec::with_capacity(days);
    let mut daily_map: HashMap<String, DailyAcc> = HashMap::with_capacity(days);
    for i in 0..days {
        let ts = period_start + (i as i64) * DAY_MS;
        let d = utc_date_from_ms(ts);
        daily_map.entry(d.clone()).or_default();
        daily_dates.push(d);
    }

    for s in &sessions {
        let key = (s.tenant_id.clone(), s.external_user_id.clone());
        let acc = member_map.entry(key.clone()).or_default();
        if acc.display_name.is_empty() && !s.display_name.is_empty() {
            acc.display_name = s.display_name.clone();
        }
        acc.customers.insert(s.customer_id.clone());
        acc.session_count += 1;
        acc.turn_count += s.turn_count;
        total_turns += s.turn_count;

        let active_ts = s.last_turn_at.unwrap_or(s.updated_at).max(s.created_at);
        acc.last_active_at = Some(acc.last_active_at.map_or(active_ts, |prev| prev.max(active_ts)));

        if !s.archived && is_active_status(&s.status) {
            acc.active_concurrency += 1;
            active_concurrency += 1;
        }
        if active_ts >= cutoff_24h {
            active_sessions_24h += 1;
        }
        if active_ts >= today_start {
            active_members_today.insert(key.clone());
        }
        if active_ts >= period_start {
            active_members_period.insert(key.clone());
        }

        let created_date = utc_date_from_ms(s.created_at);
        if let Some(bucket) = daily_map.get_mut(&created_date) {
            bucket.sessions += 1;
            bucket.members.insert(key.clone());
        }
        let turn_date = utc_date_from_ms(active_ts);
        if let Some(bucket) = daily_map.get_mut(&turn_date) {
            bucket.turns += s.turn_count;
            bucket.members.insert(key);
        }
    }

    let mut replied_consultations: usize = 0;
    for c in &consultations {
        let key = (c.tenant_id.clone(), c.external_user_id.clone());
        let acc = member_map.entry(key.clone()).or_default();
        if acc.display_name.is_empty() {
            acc.display_name = if c.display_name.is_empty() {
                c.external_user_id.clone()
            } else {
                c.display_name.clone()
            };
        }
        acc.consult_count += 1;
        if c.status == "replied" {
            acc.replied_consult_count += 1;
            replied_consultations += 1;
        }
        acc.last_active_at = Some(
            acc.last_active_at
                .map_or(c.created_at, |prev| prev.max(c.created_at)),
        );
        if c.created_at >= today_start {
            active_members_today.insert(key.clone());
        }
        if c.created_at >= period_start {
            active_members_period.insert(key.clone());
        }
        let c_date = utc_date_from_ms(c.created_at);
        if let Some(bucket) = daily_map.get_mut(&c_date) {
            bucket.consultations += 1;
            bucket.members.insert(key);
        }
    }

    let mut members: Vec<EmbedOpsMemberRow> = member_map
        .into_iter()
        .map(|((tenant_id, external_user_id), acc)| EmbedOpsMemberRow {
            display_name: if acc.display_name.is_empty() {
                external_user_id.clone()
            } else {
                acc.display_name
            },
            external_user_id,
            tenant_id,
            active_concurrency: acc.active_concurrency,
            customer_count: acc.customers.len(),
            session_count: acc.session_count,
            turn_count: acc.turn_count,
            consult_count: acc.consult_count,
            replied_consult_count: acc.replied_consult_count,
            last_active_at: acc.last_active_at,
        })
        .collect();
    members.sort_by(|a, b| {
        b.turn_count
            .cmp(&a.turn_count)
            .then_with(|| b.last_active_at.cmp(&a.last_active_at))
            .then_with(|| a.external_user_id.cmp(&b.external_user_id))
    });

    let daily: Vec<EmbedOpsDailyPoint> = daily_dates
        .into_iter()
        .map(|date| {
            let acc = daily_map.remove(&date).unwrap_or_default();
            EmbedOpsDailyPoint {
                date,
                active_members: acc.members.len(),
                sessions: acc.sessions,
                turns: acc.turns,
                consultations: acc.consultations,
            }
        })
        .collect();

    let auto_reply_events =
        embed_sessions::list_auto_reply_events(&conn, &auth_user.user_id, space_id.as_deref())
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    let active_locks = query_active_locks(
        &conn,
        &auth_user.user_id,
        space_id.as_deref(),
        false,
        None,
        None,
        900,
        now,
    )?;

    let auto_reply_bot = bot_rows
        .iter()
        .find(|b| b.handle.eq_ignore_ascii_case("bot-3211"))
        .or_else(|| {
            auto_reply_events
                .first()
                .and_then(|ev| bot_rows.iter().find(|b| b.id == ev.bot_id))
        });
    let handoffs_total = auto_reply_events.len();
    let handoffs_period = auto_reply_events
        .iter()
        .filter(|e| e.created_at >= period_start)
        .count();
    let replied_count = auto_reply_events
        .iter()
        .filter(|e| e.outcome == "replied")
        .count();
    let skipped_count = auto_reply_events
        .iter()
        .filter(|e| e.outcome == "skipped")
        .count();
    let recent_handoffs: Vec<EmbedOpsAutoReplyHandoffDto> = auto_reply_events
        .into_iter()
        .take(20)
        .map(|e| EmbedOpsAutoReplyHandoffDto {
            id: e.id,
            bot_handle: e.bot_handle,
            customer_id: e.customer_id,
            customer_name: e.customer_name,
            outcome: e.outcome,
            summary: e.summary,
            created_at: e.created_at,
        })
        .collect();
    let auto_reply = EmbedOpsAutoReplySummary {
        bot_id: auto_reply_bot.map(|b| b.id.clone()),
        bot_handle: auto_reply_bot.map(|b| b.handle.clone()),
        bot_name: auto_reply_bot.map(|b| b.name.clone()),
        active_locks_count: active_locks.len(),
        handoffs_total,
        handoffs_period,
        replied_count,
        skipped_count,
        recent_handoffs,
    };

    let bots: Vec<EmbedOpsBotInfo> = bot_rows
        .into_iter()
        .map(|b| EmbedOpsBotInfo {
            machine_online: online_machines.contains(&b.machine_id),
            id: b.id,
            handle: b.handle,
            name: b.name,
            role: b.role,
            space_id: b.space_id,
            dossier_version: b.dossier_version,
            machine_id: b.machine_id,
        })
        .collect();

    let summary = EmbedOpsSummary {
        total_members: members.len(),
        active_members_today: active_members_today.len(),
        active_members_period: active_members_period.len(),
        active_concurrency,
        max_concurrency: max_concurrency(),
        total_sessions: sessions.len(),
        active_sessions_24h,
        total_turns,
        total_consultations: consultations.len(),
        replied_consultations,
        customer_scope_count,
        customer_memory_count,
    };

    Ok(Json(OverviewResponse {
        space_id,
        days,
        summary,
        members,
        daily,
        bots,
        auto_reply,
    }))
}

// ── GET /api/embed-ops/gaps ──

#[derive(Deserialize)]
struct GapsQuery {
    space_id: Option<String>,
    tenant: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct KnowledgeGapRecord {
    #[serde(default)]
    #[allow(dead_code)]
    id: Option<String>,
    #[serde(default)]
    fingerprint: Option<String>,
    #[serde(default)]
    created_at: Option<String>,
    #[serde(default)]
    updated_at: Option<String>,
    #[serde(default)]
    count: Option<u64>,
    #[serde(default)]
    topic: String,
    #[serde(default)]
    question: String,
    #[serde(default)]
    stage: Option<String>,
    #[serde(default)]
    category: Option<String>,
    #[serde(default)]
    reporter: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EmbedOpsGapItem {
    fingerprint: String,
    topic: String,
    question: String,
    stage: Option<String>,
    category: Option<String>,
    total_count: u64,
    member_count: usize,
    reporters: Vec<String>,
    member_ids: Vec<String>,
    first_seen_at: String,
    last_seen_at: String,
    actions: Vec<EmbedGapActionRow>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GapsResponse {
    tenant_slug: String,
    scanned_members: usize,
    warnings: Vec<String>,
    gaps: Vec<EmbedOpsGapItem>,
}

struct GapAgg {
    topic: String,
    question: String,
    stage: Option<String>,
    category: Option<String>,
    total_count: u64,
    reporters: BTreeSet<String>,
    member_ids: BTreeSet<String>,
    first_seen_at: String,
    last_seen_at: String,
}

fn ingest_gap_jsonl(
    member_id: &str,
    content: &str,
    agg: &mut BTreeMap<String, GapAgg>,
    warnings: &mut Vec<String>,
) {
    for (idx, line) in content.lines().enumerate() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let rec: KnowledgeGapRecord = match serde_json::from_str(trimmed) {
            Ok(r) => r,
            Err(e) => {
                warnings.push(format!(
                    "member {member_id}: skipped malformed JSONL line {}: {e}",
                    idx + 1
                ));
                continue;
            }
        };
        let topic = rec.topic.trim().to_string();
        let question = rec.question.trim().to_string();
        if topic.is_empty() && question.is_empty() {
            continue;
        }
        let fp = rec
            .fingerprint
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| {
                let raw = format!("{}\n{}", topic.to_lowercase(), question.to_lowercase());
                auth::hash_token(&raw)[..16].to_string()
            });
        let count = rec.count.unwrap_or(1).max(1);
        let created = rec
            .created_at
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("")
            .to_string();
        let updated = rec
            .updated_at
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| created.clone());
        let reporter = rec
            .reporter
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(member_id)
            .to_string();

        let entry = agg.entry(fp).or_insert_with(|| GapAgg {
            topic: topic.clone(),
            question: question.clone(),
            stage: rec.stage.clone().filter(|s| !s.trim().is_empty()),
            category: rec.category.clone().filter(|s| !s.trim().is_empty()),
            total_count: 0,
            reporters: BTreeSet::new(),
            member_ids: BTreeSet::new(),
            first_seen_at: created.clone(),
            last_seen_at: updated.clone(),
        });
        entry.total_count = entry.total_count.saturating_add(count);
        entry.member_ids.insert(member_id.to_string());
        entry.reporters.insert(reporter);
        if !created.is_empty()
            && (entry.first_seen_at.is_empty() || created < entry.first_seen_at)
        {
            entry.first_seen_at = created;
        }
        if !updated.is_empty() && updated >= entry.last_seen_at {
            entry.last_seen_at = updated;
            if !topic.is_empty() {
                entry.topic = topic;
            }
            if !question.is_empty() {
                entry.question = question;
            }
            if let Some(st) = rec.stage.filter(|s| !s.trim().is_empty()) {
                entry.stage = Some(st);
            }
            if let Some(cat) = rec.category.filter(|s| !s.trim().is_empty()) {
                entry.category = Some(cat);
            }
        }
    }
}

async fn list_gaps(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Query(query): Query<GapsQuery>,
) -> Result<Json<GapsResponse>, ApiErr> {
    require_owner(&auth_user)?;

    let (space_id, tenant_slug, machine_ids, actions_map) = {
        let conn = state
            .db
            .get()
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        let space_id = clean_opt(query.space_id.as_deref()).map(str::to_string);
        verify_optional_space(&conn, &auth_user.user_id, space_id.as_deref())?;

        let scope = match space_id.as_deref() {
            Some(sid) => SpaceScope::Space(sid),
            None => SpaceScope::All,
        };
        let bots = terminal_bots::list_bots(&conn, &auth_user.user_id, scope).map_err(map_bot_err)?;
        let mut machines: Vec<String> = Vec::new();
        for b in &bots {
            if !machines.contains(&b.machine_id) {
                machines.push(b.machine_id.clone());
            }
        }

        let tenant_slug = match clean_opt(query.tenant.as_deref()) {
            Some(t) => embed::tenant_slug(t),
            None => {
                let latest_tenant: Option<String> = conn
                    .query_row(
                        "SELECT tenant_id FROM embed_sessions
                         WHERE owner_user_id = ?1 AND is_debug = 0
                         ORDER BY updated_at DESC LIMIT 1",
                        params![auth_user.user_id],
                        |r| r.get(0),
                    )
                    .ok();
                latest_tenant
                    .as_deref()
                    .map(embed::tenant_slug)
                    .unwrap_or_else(|| "jiashun".to_string())
            }
        };

        let actions_map = embed_sessions::list_gap_actions_by_fingerprint(
            &conn,
            &auth_user.user_id,
            space_id.as_deref(),
        )
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;

        (space_id, tenant_slug, machines, actions_map)
    };
    let _ = space_id;

    let mut agg: BTreeMap<String, GapAgg> = BTreeMap::new();
    let mut warnings: Vec<String> = Vec::new();
    let mut scanned_members_set: HashSet<String> = HashSet::new();

    if let Ok(local_dir) = std::env::var("OFFDESK_EMBED_GAPS_LOCAL_DIR") {
        let trimmed = local_dir.trim();
        if !trimmed.is_empty() {
            let candidate = PathBuf::from(trimmed).join(&tenant_slug);
            let root = if candidate.is_dir() {
                candidate
            } else {
                PathBuf::from(trimmed)
            };
            match std::fs::read_dir(&root) {
                Ok(entries) => {
                    for entry in entries.flatten() {
                        let path = entry.path();
                        if !path.is_dir() {
                            continue;
                        }
                        let Some(member_id) = path.file_name().and_then(|n| n.to_str()) else {
                            continue;
                        };
                        if member_id.starts_with('.') {
                            continue;
                        }
                        scanned_members_set.insert(member_id.to_string());
                        let gap_file = path.join("gaps").join("knowledge-gaps.jsonl");
                        if let Ok(content) = std::fs::read_to_string(&gap_file) {
                            ingest_gap_jsonl(member_id, &content, &mut agg, &mut warnings);
                        }
                    }
                }
                Err(e) => {
                    warnings.push(format!("Could not read local gaps dir {}: {e}", root.display()));
                }
            }
        }
    } else {
        let online_set: HashSet<String> = state
            .manager
            .list_machines_for_user(&auth_user.user_id)
            .await
            .into_iter()
            .map(|m| m.id)
            .collect();
        let connected: Vec<String> = machine_ids
            .into_iter()
            .filter(|m| online_set.contains(m))
            .collect();

        if connected.is_empty() {
            warnings.push("No online machine found for bots in scope".to_string());
        } else {
            let shared_root = embed::embed_shared_root();
            let tenant_dir = format!("{shared_root}/{tenant_slug}");
            for machine_id in connected {
                match state
                    .manager
                    .list_directory(&machine_id, &tenant_dir, false)
                    .await
                {
                    Ok(entries) => {
                        for entry in entries {
                            if !entry.is_dir || entry.name.starts_with('.') {
                                continue;
                            }
                            let member_id = entry.name;
                            scanned_members_set.insert(member_id.clone());
                            let gap_path =
                                format!("{tenant_dir}/{member_id}/gaps/knowledge-gaps.jsonl");
                            match state.manager.read_file(&machine_id, &gap_path, None).await {
                                Ok(file) => {
                                    match base64::engine::general_purpose::STANDARD
                                        .decode(file.data_base64)
                                    {
                                        Ok(bytes) => {
                                            let content = String::from_utf8_lossy(&bytes);
                                            ingest_gap_jsonl(
                                                &member_id,
                                                &content,
                                                &mut agg,
                                                &mut warnings,
                                            );
                                        }
                                        Err(e) => {
                                            warnings.push(format!(
                                                "member {member_id}: failed to decode gaps file: {e}"
                                            ));
                                        }
                                    }
                                }
                                Err(_) => {
                                    // Member has no knowledge-gaps.jsonl yet — completely normal.
                                }
                            }
                        }
                    }
                    Err(e) => {
                        warnings.push(format!(
                            "Could not list {tenant_dir} on machine {machine_id}: {e}"
                        ));
                    }
                }
            }
        }
    }

    let mut gaps: Vec<EmbedOpsGapItem> = agg
        .into_iter()
        .map(|(fingerprint, g)| {
            let actions = actions_map.get(&fingerprint).cloned().unwrap_or_default();
            let member_ids: Vec<String> = g.member_ids.into_iter().collect();
            let reporters: Vec<String> = g.reporters.into_iter().collect();
            EmbedOpsGapItem {
                fingerprint,
                topic: g.topic,
                question: g.question,
                stage: g.stage,
                category: g.category,
                total_count: g.total_count,
                member_count: member_ids.len(),
                reporters,
                member_ids,
                first_seen_at: g.first_seen_at,
                last_seen_at: g.last_seen_at,
                actions,
            }
        })
        .collect();
    gaps.sort_by(|a, b| {
        b.total_count
            .cmp(&a.total_count)
            .then_with(|| b.last_seen_at.cmp(&a.last_seen_at))
            .then_with(|| a.fingerprint.cmp(&b.fingerprint))
    });

    Ok(Json(GapsResponse {
        tenant_slug,
        scanned_members: scanned_members_set.len(),
        warnings,
        gaps,
    }))
}

// ── POST /api/embed-ops/gaps/promote-work-item ──

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PromoteWorkItemRequest {
    bot_id: String,
    #[serde(default)]
    space_id: Option<String>,
    fingerprint: String,
    topic: String,
    question: String,
    #[serde(default)]
    stage: Option<String>,
    #[serde(default)]
    category: Option<String>,
    #[serde(default)]
    total_count: Option<u64>,
    #[serde(default)]
    reporters: Vec<String>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    done_means: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PromoteWorkItemResponse {
    item_number: i64,
    item_ref: String,
    item_id: String,
    title: String,
    action: EmbedGapActionRow,
}

async fn promote_gap_to_work_item(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(req): Json<PromoteWorkItemRequest>,
) -> Result<(StatusCode, Json<PromoteWorkItemResponse>), ApiErr> {
    require_owner(&auth_user)?;
    let fp = req.fingerprint.trim();
    if fp.is_empty() {
        return Err(err_json(StatusCode::BAD_REQUEST, "fingerprint is required"));
    }
    let conn = state
        .db
        .get()
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    verify_optional_space(&conn, &auth_user.user_id, req.space_id.as_deref())?;

    let title = req
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| {
            let topic = req.topic.trim();
            let q_clip = clip_preview(req.question.trim(), 60);
            if topic.is_empty() {
                format!("[知识缺口] {q_clip}")
            } else {
                format!("[知识缺口] {topic}: {q_clip}")
            }
        });

    let mut body_lines = vec![
        format!("来源：一线销售知识缺口（fingerprint: `{fp}`）"),
        format!("主题：{}", req.topic.trim()),
        format!("高频问题：{}", req.question.trim()),
    ];
    if let Some(stage) = clean_opt(req.stage.as_deref()) {
        body_lines.push(format!("阶段：{stage}"));
    }
    if let Some(cat) = clean_opt(req.category.as_deref()) {
        body_lines.push(format!("分类：{cat}"));
    }
    if let Some(cnt) = req.total_count {
        body_lines.push(format!("累计频次：{cnt}"));
    }
    if !req.reporters.is_empty() {
        body_lines.push(format!("反馈业务员：{}", req.reporters.join("、")));
    }
    let body = body_lines.join("\n");

    let done_means = req
        .done_means
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("补齐对应 SOP/知识库或规则，并确认母体 Bot / 团队规矩生效");

    let item = bot_work_items::create_item(
        &conn,
        &auth_user.user_id,
        &Actor::Owner,
        Some(req.bot_id.trim()),
        &NewItem {
            title: &title,
            body: &body,
            done_means,
            status: Some("planned"),
        },
    )
    .map_err(map_bot_err)?;

    let effective_space = req
        .space_id
        .as_deref()
        .and_then(|s| clean_opt(Some(s)))
        .or(item.space_id.as_deref());
    let target_ref = item.task_ref.clone();
    let action = embed_sessions::insert_gap_action(
        &conn,
        &auth_user.user_id,
        effective_space,
        fp,
        "work_item",
        &target_ref,
        &item.title,
    )
    .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;

    Ok((
        StatusCode::CREATED,
        Json(PromoteWorkItemResponse {
            item_number: item.number,
            item_ref: item.task_ref,
            item_id: item.id,
            title: item.title,
            action,
        }),
    ))
}

// ── POST /api/embed-ops/gaps/promote-rule ──

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PromoteRuleRequest {
    target: String,
    #[serde(default)]
    bot_id: Option<String>,
    #[serde(default)]
    space_id: Option<String>,
    fingerprint: String,
    rule_text: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PromoteRuleResponse {
    ok: bool,
    target: String,
    target_ref: String,
    dossier_version: Option<i64>,
    bumped_bots: Option<usize>,
    action: EmbedGapActionRow,
}

async fn promote_gap_to_rule(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(req): Json<PromoteRuleRequest>,
) -> Result<Json<PromoteRuleResponse>, ApiErr> {
    require_owner(&auth_user)?;
    let fp = req.fingerprint.trim();
    let rule_text = req.rule_text.trim();
    if fp.is_empty() || rule_text.is_empty() {
        return Err(err_json(
            StatusCode::BAD_REQUEST,
            "fingerprint and ruleText are required",
        ));
    }

    let conn = state
        .db
        .get()
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    let space_id = clean_opt(req.space_id.as_deref());
    verify_optional_space(&conn, &auth_user.user_id, space_id)?;

    match req.target.trim() {
        "bot_rule" => {
            let bot_id = clean_opt(req.bot_id.as_deref())
                .ok_or_else(|| err_json(StatusCode::BAD_REQUEST, "botId is required for bot_rule"))?;
            let rule = bot_dossier::create_rule(
                &conn,
                &auth_user.user_id,
                &Actor::Owner,
                bot_id,
                rule_text,
            )
            .map_err(map_bot_err)?;
            let bot = terminal_bots::get_bot(&conn, &auth_user.user_id, bot_id)
                .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
            let dossier_version = bot.as_ref().map(|b| b.dossier_version);
            let action_space = space_id.or_else(|| bot.as_ref().and_then(|b| b.space_id.as_deref()));
            let action = embed_sessions::insert_gap_action(
                &conn,
                &auth_user.user_id,
                action_space,
                fp,
                "bot_rule",
                &rule.id,
                &rule.text,
            )
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;

            Ok(Json(PromoteRuleResponse {
                ok: true,
                target: "bot_rule".to_string(),
                target_ref: rule.id,
                dossier_version,
                bumped_bots: Some(1),
                action,
            }))
        }
        "team_rule" => {
            let current = bot_dossier::get_team_rules_for_space(&conn, &auth_user.user_id, space_id)
                .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
            let bullet = if rule_text.starts_with('-') || rule_text.starts_with("•") {
                rule_text.to_string()
            } else {
                format!("- {rule_text}")
            };
            let combined = if current.text.trim().is_empty() {
                bullet
            } else {
                format!("{}\n{bullet}", current.text.trim_end())
            };
            let updated = bot_dossier::set_team_rules_for_space(
                &conn,
                &auth_user.user_id,
                &Actor::Owner,
                space_id,
                &combined,
            )
            .map_err(map_bot_err)?;
            let target_ref = space_id.unwrap_or("global").to_string();
            let action = embed_sessions::insert_gap_action(
                &conn,
                &auth_user.user_id,
                space_id,
                fp,
                "team_rule",
                &target_ref,
                rule_text,
            )
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;

            Ok(Json(PromoteRuleResponse {
                ok: true,
                target: "team_rule".to_string(),
                target_ref,
                dossier_version: None,
                bumped_bots: updated.bumped_bots,
                action,
            }))
        }
        other => Err(err_json(
            StatusCode::BAD_REQUEST,
            format!("Invalid target '{other}'; expected 'bot_rule' or 'team_rule'"),
        )),
    }
}

// ── GET /api/embed-ops/sessions & /sessions/{session_id}/transcript ──

#[derive(Deserialize)]
struct SessionsQuery {
    #[serde(default, alias = "spaceId")]
    space_id: Option<String>,
    member: Option<String>,
    customer: Option<String>,
    limit: Option<usize>,
    #[serde(default, alias = "includeDebug")]
    include_debug: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EmbedOpsSessionSummary {
    session_id: String,
    tenant_id: String,
    external_user_id: String,
    display_name: String,
    customer_id: String,
    customer_name: String,
    thread_id: Option<String>,
    channel: Option<String>,
    bot_id: String,
    bot_handle: String,
    bot_name: String,
    status: String,
    turn_count: i64,
    last_dossier_version: i64,
    consult_count: usize,
    created_at: i64,
    updated_at: i64,
    last_turn_at: Option<i64>,
    is_debug: bool,
    last_user_preview: Option<String>,
    last_assistant_preview: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionsListResponse {
    sessions: Vec<EmbedOpsSessionSummary>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TranscriptEventEntry {
    seq: u64,
    event: serde_json::Value,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TranscriptResponse {
    session: EmbedOpsSessionSummary,
    events: Vec<TranscriptEventEntry>,
    consultations: Vec<EmbedConsultationDto>,
    customer_scope_key: String,
    customer_memories: Vec<MemoryRow>,
}

fn extract_previews_from_events(
    conn: &Connection,
    session_id: &str,
) -> (Option<String>, Option<String>) {
    let Ok(events) = agent_sessions::events_page(conn, session_id, 0, 500) else {
        return (None, None);
    };
    let mut last_user: Option<String> = None;
    let mut last_assistant: Option<String> = None;
    let mut cur_assistant = String::new();
    for (_seq, raw) in events {
        let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
            continue;
        };
        let ev_type = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
        match ev_type {
            "user_message" => {
                if let Some(t) = val.get("text").and_then(|v| v.as_str()) {
                    let trimmed = t.trim();
                    if !trimmed.is_empty() {
                        last_user = Some(clip_preview(trimmed, PREVIEW_MAX_CHARS));
                    }
                }
                cur_assistant.clear();
            }
            "agent_message_chunk" => {
                if let Some(t) = val.get("text").and_then(|v| v.as_str()) {
                    cur_assistant.push_str(t);
                    let trimmed = cur_assistant.trim();
                    if !trimmed.is_empty() {
                        last_assistant = Some(clip_preview(trimmed, PREVIEW_MAX_CHARS));
                    }
                }
            }
            _ => {}
        }
    }
    (last_user, last_assistant)
}

fn map_session_summary(
    conn: &Connection,
    r: &rusqlite::Row<'_>,
) -> rusqlite::Result<EmbedOpsSessionSummary> {
    let session_id: String = r.get(0)?;
    let (last_user_preview, last_assistant_preview) = extract_previews_from_events(conn, &session_id);
    let consult_count: i64 = r.get(13)?;
    Ok(EmbedOpsSessionSummary {
        session_id,
        tenant_id: r.get(1)?,
        external_user_id: r.get(2)?,
        display_name: r.get(3)?,
        customer_id: r.get(4)?,
        customer_name: r.get(5)?,
        thread_id: r.get(6)?,
        channel: r.get(7)?,
        bot_id: r.get(8)?,
        bot_handle: r.get(9)?,
        bot_name: r.get(10)?,
        status: r.get(11)?,
        turn_count: r.get(12)?,
        consult_count: consult_count.max(0) as usize,
        last_dossier_version: r.get(14)?,
        created_at: r.get(15)?,
        updated_at: r.get(16)?,
        last_turn_at: r.get(17)?,
        is_debug: r.get::<_, i64>(18)? != 0,
        last_user_preview,
        last_assistant_preview,
    })
}

fn parse_bool_flag(raw: Option<&str>) -> bool {
    matches!(
        raw.map(str::trim),
        Some("1" | "true" | "TRUE" | "True" | "yes" | "YES")
    )
}

async fn list_sessions(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Query(query): Query<SessionsQuery>,
) -> Result<Json<SessionsListResponse>, ApiErr> {
    require_owner(&auth_user)?;
    let conn = state
        .db
        .get()
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    let space_id = clean_opt(query.space_id.as_deref());
    verify_optional_space(&conn, &auth_user.user_id, space_id)?;

    let member_filter = clean_opt(query.member.as_deref()).map(str::to_ascii_lowercase);
    let customer_filter = clean_opt(query.customer.as_deref()).map(str::to_ascii_lowercase);
    let limit = query.limit.unwrap_or(50).clamp(1, 200);
    let include_debug = if parse_bool_flag(query.include_debug.as_deref()) {
        1i64
    } else {
        0i64
    };

    let mut stmt = conn
        .prepare(
            "SELECT es.id, es.tenant_id, es.external_user_id,
                    COALESCE(u.display_name, es.external_user_id),
                    es.customer_id, es.customer_name, es.thread_id, es.channel,
                    es.bot_id, COALESCE(b.handle, ''), COALESCE(b.name, ''),
                    COALESCE(a.status, 'disconnected'), es.turn_count,
                    (SELECT COUNT(*) FROM embed_consultations c WHERE c.session_id = es.id),
                    es.last_dossier_version, es.created_at, es.updated_at, es.last_turn_at,
                    es.is_debug
             FROM embed_sessions es
             LEFT JOIN terminal_bots b ON b.id = es.bot_id
             LEFT JOIN agent_sessions a ON a.id = es.id
             LEFT JOIN users u ON u.id = es.embed_user_id
             WHERE es.owner_user_id = ?1
               AND (?2 IS NULL OR b.space_id = ?2)
               AND (?3 = 1 OR es.is_debug = 0)
             ORDER BY COALESCE(es.last_turn_at, es.updated_at) DESC, es.created_at DESC",
        )
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;

    let raw_rows = stmt
        .query_map(params![auth_user.user_id, space_id, include_debug], |r| {
            map_session_summary(&conn, r)
        })
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;

    let sessions: Vec<EmbedOpsSessionSummary> = raw_rows
        .into_iter()
        .filter(|s| {
            if let Some(ref m) = member_filter {
                let uid_lc = s.external_user_id.to_ascii_lowercase();
                let name_lc = s.display_name.to_ascii_lowercase();
                if !uid_lc.contains(m) && !name_lc.contains(m) {
                    return false;
                }
            }
            if let Some(ref c) = customer_filter {
                let cid_lc = s.customer_id.to_ascii_lowercase();
                let cname_lc = s.customer_name.to_ascii_lowercase();
                if !cid_lc.contains(c) && !cname_lc.contains(c) {
                    return false;
                }
            }
            true
        })
        .take(limit)
        .collect();

    Ok(Json(SessionsListResponse { sessions }))
}

async fn get_session_transcript(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<String>,
) -> Result<Json<TranscriptResponse>, ApiErr> {
    require_owner(&auth_user)?;
    let conn = state
        .db
        .get()
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;

    let session: EmbedOpsSessionSummary = conn
        .query_row(
            "SELECT es.id, es.tenant_id, es.external_user_id,
                    COALESCE(u.display_name, es.external_user_id),
                    es.customer_id, es.customer_name, es.thread_id, es.channel,
                    es.bot_id, COALESCE(b.handle, ''), COALESCE(b.name, ''),
                    COALESCE(a.status, 'disconnected'), es.turn_count,
                    (SELECT COUNT(*) FROM embed_consultations c WHERE c.session_id = es.id),
                    es.last_dossier_version, es.created_at, es.updated_at, es.last_turn_at,
                    es.is_debug
             FROM embed_sessions es
             LEFT JOIN terminal_bots b ON b.id = es.bot_id
             LEFT JOIN agent_sessions a ON a.id = es.id
             LEFT JOIN users u ON u.id = es.embed_user_id
             WHERE es.id = ?1 AND es.owner_user_id = ?2",
            params![session_id, auth_user.user_id],
            |r| map_session_summary(&conn, r),
        )
        .map_err(|e| match e {
            rusqlite::Error::QueryReturnedNoRows => {
                err_json(StatusCode::NOT_FOUND, "Embed session not found")
            }
            other => err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {other}")),
        })?;

    let page = agent_sessions::events_page(&conn, &session.session_id, 0, 2000)
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    let events: Vec<TranscriptEventEntry> = page
        .into_iter()
        .map(|(seq, raw)| TranscriptEventEntry {
            seq,
            event: serde_json::from_str::<serde_json::Value>(&raw)
                .unwrap_or_else(|_| serde_json::json!({ "raw": raw })),
        })
        .collect();

    let consultations: Vec<EmbedConsultationDto> =
        embed_sessions::list_consultations_for_session(&conn, &session.session_id)
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
            .into_iter()
            .map(Into::into)
            .collect();

    let customer_scope_key = bot_dossier::derive_customer_scope_key(&session.customer_id)
        .unwrap_or_else(|_| format!("customer:{}", session.customer_id));
    let mother_space_id: Option<String> = terminal_bots::get_bot(&conn, &auth_user.user_id, &session.bot_id)
        .ok()
        .flatten()
        .and_then(|b| b.space_id);
    let same_space = mother_space_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|sid| (auth_user.user_id.as_str(), sid));
    let customer_memories = bot_dossier::list_embed_customer_memories_with_space(
        &conn,
        &session.bot_id,
        same_space,
        &customer_scope_key,
        None,
        false,
    )
    .unwrap_or_default();

    Ok(Json(TranscriptResponse {
        session,
        events,
        consultations,
        customer_scope_key,
        customer_memories,
    }))
}

// ── GET / PUT /api/embed-ops/consult-whitelist ──

#[derive(Deserialize)]
struct WhitelistQuery {
    space_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PutWhitelistRequest {
    #[serde(default)]
    space_id: Option<String>,
    #[serde(default)]
    allowed_bot_ids: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WhitelistBotEntry {
    id: String,
    handle: String,
    name: String,
    role: String,
    allowed: bool,
    denylisted: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WhitelistResponse {
    space_id: Option<String>,
    default_handles: Vec<String>,
    denylisted_handles: Vec<String>,
    bots: Vec<WhitelistBotEntry>,
}

fn build_whitelist_response(
    conn: &Connection,
    owner_user_id: &str,
    space_id: Option<&str>,
) -> Result<WhitelistResponse, ApiErr> {
    let sid = clean_opt(space_id);
    verify_optional_space(conn, owner_user_id, sid)?;
    let scope = match sid {
        Some(s) => SpaceScope::Space(s),
        None => SpaceScope::Unscoped,
    };
    let bot_rows = terminal_bots::list_bots(conn, owner_user_id, scope).map_err(map_bot_err)?;
    let stored = embed_sessions::list_consult_whitelist(conn, owner_user_id, sid)
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    let has_explicit = !stored.is_empty();
    let enabled_ids: HashSet<String> = stored
        .into_iter()
        .filter_map(|(id, en)| en.then_some(id))
        .collect();
    let default_handles = default_consult_whitelist_handles();
    let denylisted_handles = consult_denylist_handles();

    let bots = bot_rows
        .into_iter()
        .map(|b| {
            let denylisted = is_handle_denylisted(&b.handle);
            let allowed = if denylisted {
                false
            } else if has_explicit {
                enabled_ids.contains(&b.id)
            } else {
                default_handles
                    .iter()
                    .any(|h| h.eq_ignore_ascii_case(&b.handle))
            };
            let reason = if denylisted {
                Some("Hard red-line denylisted: outbound/write Bot cannot be consulted from salesperson sandbox".to_string())
            } else {
                None
            };
            WhitelistBotEntry {
                id: b.id,
                handle: b.handle,
                name: b.name,
                role: b.role,
                allowed,
                denylisted,
                reason,
            }
        })
        .collect();

    Ok(WhitelistResponse {
        space_id: sid.map(str::to_string),
        default_handles,
        denylisted_handles,
        bots,
    })
}

async fn get_consult_whitelist(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Query(query): Query<WhitelistQuery>,
) -> Result<Json<WhitelistResponse>, ApiErr> {
    require_owner(&auth_user)?;
    let conn = state
        .db
        .get()
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    Ok(Json(build_whitelist_response(
        &conn,
        &auth_user.user_id,
        query.space_id.as_deref(),
    )?))
}

async fn put_consult_whitelist(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(req): Json<PutWhitelistRequest>,
) -> Result<Json<WhitelistResponse>, ApiErr> {
    require_owner(&auth_user)?;
    let conn = state
        .db
        .get()
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    let sid = clean_opt(req.space_id.as_deref());
    verify_optional_space(&conn, &auth_user.user_id, sid)?;

    let scope = match sid {
        Some(s) => SpaceScope::Space(s),
        None => SpaceScope::Unscoped,
    };
    let space_bots: Vec<TerminalBotRow> =
        terminal_bots::list_bots(&conn, &auth_user.user_id, scope).map_err(map_bot_err)?;
    let space_bot_map: HashMap<String, &TerminalBotRow> =
        space_bots.iter().map(|b| (b.id.clone(), b)).collect();

    let mut allowed_set: HashSet<String> = HashSet::new();
    for raw_id in &req.allowed_bot_ids {
        let id = raw_id.trim();
        if id.is_empty() {
            continue;
        }
        let Some(bot) = space_bot_map.get(id) else {
            return Err(err_json(
                StatusCode::FORBIDDEN,
                format!("Bot '{id}' is not in this Space or does not exist"),
            ));
        };
        if is_handle_denylisted(&bot.handle) {
            return Err(err_json(
                StatusCode::FORBIDDEN,
                format!(
                    "Cannot enable hard-denylisted Bot @{} in consult whitelist",
                    bot.handle
                ),
            ));
        }
        allowed_set.insert(bot.id.clone());
    }

    // Persist explicit enabled/disabled state for every non-denylisted bot in the Space so
    // an empty `allowedBotIds` overrides default handles instead of falling back to defaults.
    let entries: Vec<(String, bool)> = space_bots
        .iter()
        .map(|b| (b.id.clone(), !is_handle_denylisted(&b.handle) && allowed_set.contains(&b.id)))
        .collect();
    embed_sessions::replace_consult_whitelist(&conn, &auth_user.user_id, sid, &entries)
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;

    Ok(Json(build_whitelist_response(&conn, &auth_user.user_id, sid)?))
}

// ── POST /api/embed-ops/revoke-customer ──

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RevokeCustomerRequest {
    tenant_id: String,
    external_user_id: String,
    customer_id: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RevokeCustomerResponse {
    ok: bool,
    archived_sessions: usize,
}

async fn revoke_customer(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(req): Json<RevokeCustomerRequest>,
) -> Result<Json<RevokeCustomerResponse>, ApiErr> {
    require_owner(&auth_user)?;
    let tenant_id = req.tenant_id.trim();
    let external_user_id = req.external_user_id.trim();
    let customer_id = req.customer_id.trim();
    if tenant_id.is_empty() || external_user_id.is_empty() || customer_id.is_empty() {
        return Err(err_json(
            StatusCode::BAD_REQUEST,
            "tenantId, externalUserId, and customerId are required",
        ));
    }
    let conn = state
        .db
        .get()
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    let archived_sessions =
        embed_sessions::revoke_customer_access(&conn, tenant_id, external_user_id, customer_id)
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    Ok(Json(RevokeCustomerResponse {
        ok: true,
        archived_sessions,
    }))
}

// ── Hook 1: GET /api/embed/active-locks (15-min Salesperson Active-Chat Avoidance Lock) ──

#[derive(Deserialize)]
struct ActiveLocksQuery {
    #[serde(default, alias = "tenantId")]
    tenant_id: Option<String>,
    #[serde(default, alias = "customerId")]
    customer_id: Option<String>,
    #[serde(default, alias = "spaceId")]
    space_id: Option<String>,
    #[serde(default, alias = "windowSecs")]
    window_secs: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct EmbedActiveLockItem {
    tenant_id: String,
    customer_id: String,
    customer_name: String,
    external_user_id: String,
    display_name: String,
    session_id: String,
    bot_handle: String,
    status: String,
    last_activity_at: i64,
    expires_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EmbedActiveLocksResponse {
    window_secs: i64,
    now: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    locked: Option<bool>,
    locked_customer_ids: Vec<String>,
    locks: Vec<EmbedActiveLockItem>,
}

#[allow(clippy::too_many_arguments)]
fn query_active_locks(
    conn: &Connection,
    owner_user_id: &str,
    space_id: Option<&str>,
    strict_unscoped_space: bool,
    tenant_id: Option<&str>,
    customer_id: Option<&str>,
    window_secs: i64,
    now: i64,
) -> Result<Vec<EmbedActiveLockItem>, ApiErr> {
    let window_ms = window_secs.saturating_mul(1000);
    let cutoff = now.saturating_sub(window_ms);
    let mut stmt = conn
        .prepare(
            "SELECT es.tenant_id, es.customer_id, es.customer_name,
                    es.external_user_id, COALESCE(u.display_name, es.external_user_id),
                    es.id, COALESCE(b.handle, ''), COALESCE(a.status, 'disconnected'),
                    es.last_turn_at, es.updated_at, a.updated_at, b.space_id
             FROM embed_sessions es
             JOIN terminal_bots b ON b.id = es.bot_id
             LEFT JOIN agent_sessions a ON a.id = es.id
             LEFT JOIN users u ON u.id = es.embed_user_id
             WHERE es.owner_user_id = ?1
               AND es.archived = 0
               AND es.is_debug = 0
               AND b.archived_at IS NULL
               AND (?2 IS NULL OR es.tenant_id = ?2)
               AND (?3 IS NULL OR es.customer_id = ?3)
               AND (
                 (es.last_turn_at IS NOT NULL AND es.last_turn_at >= ?4)
                 OR (
                   COALESCE(a.status, '') IN ('starting', 'working')
                   AND COALESCE(a.updated_at, es.updated_at) >= ?4
                 )
               )
             ORDER BY COALESCE(es.last_turn_at, es.updated_at) DESC, es.rowid DESC",
        )
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;

    let rows = stmt
        .query_map(params![owner_user_id, tenant_id, customer_id, cutoff], |r| {
            let last_turn_at: Option<i64> = r.get(8)?;
            let es_updated: i64 = r.get(9)?;
            let a_updated: Option<i64> = r.get(10)?;
            let status: String = r.get(7)?;
            let bot_space: Option<String> = r.get(11)?;
            let active_stream_ts = if matches!(status.as_str(), "starting" | "working") {
                a_updated.unwrap_or(es_updated).max(es_updated)
            } else {
                0
            };
            let last_activity_at = last_turn_at.unwrap_or(0).max(active_stream_ts);
            Ok((
                EmbedActiveLockItem {
                    tenant_id: r.get(0)?,
                    customer_id: r.get(1)?,
                    customer_name: r.get(2)?,
                    external_user_id: r.get(3)?,
                    display_name: r.get(4)?,
                    session_id: r.get(5)?,
                    bot_handle: r.get(6)?,
                    status,
                    last_activity_at,
                    expires_at: last_activity_at.saturating_add(window_ms),
                },
                bot_space,
            ))
        })
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;

    let filtered = rows
        .into_iter()
        .filter(|(_, bot_space)| match (space_id, strict_unscoped_space) {
            (Some(sid), _) => bot_space.as_deref() == Some(sid),
            (None, true) => bot_space.is_none(),
            (None, false) => true,
        })
        .map(|(item, _)| item)
        .collect();
    Ok(filtered)
}

async fn get_active_locks(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Query(query): Query<ActiveLocksQuery>,
) -> Result<Json<EmbedActiveLocksResponse>, ApiErr> {
    require_owner(&auth_user)?;
    let window_secs = query.window_secs.unwrap_or(900).clamp(1, 86_400);
    let conn = state
        .db
        .get()
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    let actor = actor_from_headers(&conn, &auth_user.user_id, &headers)?;

    let req_space = clean_opt(query.space_id.as_deref());
    let (effective_space, strict_unscoped): (Option<String>, bool) = match &actor {
        Actor::Bot(bot_id) => {
            let bot = terminal_bots::get_bot(&conn, &auth_user.user_id, bot_id)
                .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
                .filter(|b| b.archived_at.is_none())
                .ok_or_else(|| err_json(StatusCode::NOT_FOUND, "Bot not found"))?;
            if let Some(sid) = req_space {
                if bot.space_id.as_deref() != Some(sid) {
                    return Err(err_json(
                        StatusCode::FORBIDDEN,
                        "Cross-Space active-locks query is forbidden",
                    ));
                }
            }
            match bot.space_id {
                Some(sid) => (Some(sid), false),
                None => (None, true),
            }
        }
        _ => {
            verify_optional_space(&conn, &auth_user.user_id, req_space)?;
            (req_space.map(str::to_string), false)
        }
    };

    let tenant_id = clean_opt(query.tenant_id.as_deref());
    let customer_id = clean_opt(query.customer_id.as_deref());
    let now = db::now_ms();
    let locks = query_active_locks(
        &conn,
        &auth_user.user_id,
        effective_space.as_deref(),
        strict_unscoped,
        tenant_id,
        customer_id,
        window_secs,
        now,
    )?;
    let mut locked_customer_ids: Vec<String> = Vec::new();
    for lock in &locks {
        if !locked_customer_ids.contains(&lock.customer_id) {
            locked_customer_ids.push(lock.customer_id.clone());
        }
    }
    let locked = customer_id.map(|_| !locks.is_empty());

    Ok(Json(EmbedActiveLocksResponse {
        window_secs,
        now,
        locked,
        locked_customer_ids,
        locks,
    }))
}

// ── Hook 2: POST /api/embed/customer-memories/handoff ──

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CustomerMemoryHandoffRequest {
    customer_id: String,
    #[serde(default)]
    customer_name: Option<String>,
    #[serde(default)]
    target_bot_handle: Option<String>,
    #[serde(default)]
    topic: Option<String>,
    text: String,
    #[serde(default)]
    outcome: Option<String>,
    #[serde(default)]
    pinned: Option<bool>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CustomerMemoryHandoffResponse {
    ok: bool,
    scope_key: String,
    target_bot_handle: String,
    memory: MemoryRow,
    event: EmbedAutoReplyEventRow,
}

fn resolve_space_mother_bot(
    conn: &Connection,
    owner_user_id: &str,
    space_id: Option<&str>,
    caller_bot: Option<&TerminalBotRow>,
) -> Result<TerminalBotRow, ApiErr> {
    // 1. Prefer a live bot in the same Space that already owns embed_sessions.
    let from_sessions: Option<String> = conn
        .query_row(
            "SELECT b.id
             FROM embed_sessions es
             JOIN terminal_bots b ON b.id = es.bot_id
             WHERE es.owner_user_id = ?1
               AND es.is_debug = 0
               AND b.archived_at IS NULL
               AND COALESCE(b.space_id, '') = COALESCE(?2, '')
             ORDER BY es.updated_at DESC
             LIMIT 1",
            params![owner_user_id, space_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    if let Some(bid) = from_sessions {
        if let Some(bot) = terminal_bots::get_bot(conn, owner_user_id, &bid)
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
        {
            return Ok(bot);
        }
    }

    // 2. Otherwise pick a live non-denylisted bot in the same Space (preferring bot-6867),
    //    or fall back to the caller bot itself.
    let scope = match space_id {
        Some(sid) => SpaceScope::Space(sid),
        None => SpaceScope::Unscoped,
    };
    let bots = terminal_bots::list_bots(conn, owner_user_id, scope).map_err(map_bot_err)?;
    if let Some(b) = bots.iter().find(|b| b.handle.eq_ignore_ascii_case("bot-6867")) {
        return Ok(b.clone());
    }
    if let Some(b) = bots
        .iter()
        .find(|b| caller_bot.is_none_or(|cb| cb.id != b.id) && !is_handle_denylisted(&b.handle))
    {
        return Ok(b.clone());
    }
    if let Some(cb) = caller_bot {
        return Ok(cb.clone());
    }
    bots.into_iter()
        .next()
        .ok_or_else(|| err_json(StatusCode::NOT_FOUND, "No target bot found in Space"))
}

async fn customer_memory_handoff(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Json(req): Json<CustomerMemoryHandoffRequest>,
) -> Result<(StatusCode, Json<CustomerMemoryHandoffResponse>), ApiErr> {
    require_owner(&auth_user)?;
    let customer_id = req.customer_id.trim();
    let text = req.text.trim();
    if customer_id.is_empty() || text.is_empty() {
        return Err(err_json(
            StatusCode::BAD_REQUEST,
            "customerId and text are required",
        ));
    }
    let outcome = req
        .outcome
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("handoff");
    if !matches!(outcome, "replied" | "skipped" | "handoff") {
        return Err(err_json(
            StatusCode::BAD_REQUEST,
            "outcome must be one of replied, skipped, or handoff",
        ));
    }

    let conn = state
        .db
        .get()
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    let actor = actor_from_headers(&conn, &auth_user.user_id, &headers)?;

    let caller_bot = match &actor {
        Actor::Bot(bot_id) => Some(
            terminal_bots::get_bot(&conn, &auth_user.user_id, bot_id)
                .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
                .filter(|b| b.archived_at.is_none())
                .ok_or_else(|| err_json(StatusCode::NOT_FOUND, "Caller bot not found"))?,
        ),
        _ => None,
    };

    let target_bot = match clean_opt(req.target_bot_handle.as_deref()) {
        Some(raw) => {
            let found = terminal_bots::find_active_bot_by_handle(&conn, &auth_user.user_id, raw)
                .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
                .or_else(|| {
                    terminal_bots::get_bot(&conn, &auth_user.user_id, raw)
                        .ok()
                        .flatten()
                        .filter(|b| b.archived_at.is_none())
                })
                .ok_or_else(|| {
                    err_json(StatusCode::NOT_FOUND, format!("Target bot '{raw}' not found"))
                })?;
            if let Some(ref cb) = caller_bot {
                if found.space_id != cb.space_id {
                    return Err(err_json(
                        StatusCode::FORBIDDEN,
                        "Cross-Space customer memory handoff is forbidden",
                    ));
                }
            }
            found
        }
        None => resolve_space_mother_bot(
            &conn,
            &auth_user.user_id,
            caller_bot.as_ref().and_then(|b| b.space_id.as_deref()),
            caller_bot.as_ref(),
        )?,
    };

    let customer_name = req.customer_name.as_deref().map(str::trim).unwrap_or("");
    let topic = req
        .topic
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("自动回复交接");
    let source = match &caller_bot {
        Some(cb) => format!("bot_handoff:{}", cb.handle),
        None => "bot_handoff:owner".to_string(),
    };
    let event_bot_id = caller_bot
        .as_ref()
        .map(|b| b.id.as_str())
        .unwrap_or(&target_bot.id);
    let event_bot_handle = caller_bot
        .as_ref()
        .map(|b| b.handle.as_str())
        .unwrap_or("owner");

    let scope_key =
        bot_dossier::ensure_customer_scope(&conn, &target_bot.id, customer_id, customer_name)
            .map_err(map_bot_err)?;
    let memory = bot_dossier::add_embed_customer_memory_with_source(
        &conn,
        &auth_user.user_id,
        &target_bot.id,
        &scope_key,
        topic,
        text,
        Some("note"),
        None,
        None,
        req.pinned.unwrap_or(false),
        None,
        &source,
    )
    .map_err(map_bot_err)?;

    let event = embed_sessions::insert_auto_reply_event(
        &conn,
        &NewEmbedAutoReplyEvent {
            owner_user_id: &auth_user.user_id,
            space_id: target_bot.space_id.as_deref(),
            bot_id: event_bot_id,
            bot_handle: event_bot_handle,
            customer_id,
            customer_name,
            outcome,
            summary: text,
            memory_id: Some(&memory.id),
        },
    )
    .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;

    Ok((
        StatusCode::CREATED,
        Json(CustomerMemoryHandoffResponse {
            ok: true,
            scope_key,
            target_bot_handle: target_bot.handle,
            memory,
            event,
        }),
    ))
}

// ── Owner-Only Ops Debug Console (`/api/embed-ops/debug/*`) ──

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct DebugScenarioInput {
    #[serde(default)]
    brand: Option<String>,
    #[serde(default)]
    country: Option<String>,
    #[serde(default)]
    stage: Option<String>,
    #[serde(default)]
    notes: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct DebugSessionMeta {
    mode: String,
    #[serde(default)]
    scenario: Option<DebugScenarioInput>,
    #[serde(default)]
    kitik_config_dir: Option<String>,
}

#[derive(Deserialize)]
struct DebugCustomersQuery {
    #[serde(default, alias = "spaceId")]
    space_id: Option<String>,
    #[serde(default, alias = "botId")]
    bot_id: Option<String>,
    #[serde(default)]
    q: Option<String>,
    #[serde(default)]
    limit: Option<usize>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DebugCustomerItem {
    customer_id: String,
    customer_name: Option<String>,
    thread_id: Option<String>,
    channel: Option<String>,
    last_turn_at: i64,
    session_count: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DebugCustomersResponse {
    customers: Vec<DebugCustomerItem>,
}

async fn list_debug_customers(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Query(query): Query<DebugCustomersQuery>,
) -> Result<Json<DebugCustomersResponse>, ApiErr> {
    require_owner(&auth_user)?;
    let conn = state
        .db
        .get()
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    let space_id = clean_opt(query.space_id.as_deref());
    verify_optional_space(&conn, &auth_user.user_id, space_id)?;

    let bot_id = match clean_opt(query.bot_id.as_deref()) {
        Some(raw_bid) => {
            let bot = terminal_bots::get_bot(&conn, &auth_user.user_id, raw_bid)
                .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
                .or_else(|| {
                    terminal_bots::find_active_bot_by_handle(
                        &conn,
                        &auth_user.user_id,
                        raw_bid.trim_start_matches('@'),
                    )
                    .ok()
                    .flatten()
                })
                .ok_or_else(|| err_json(StatusCode::NOT_FOUND, "Bot not found"))?;
            Some(bot.id)
        }
        None => None,
    };

    let q_filter = clean_opt(query.q.as_deref()).map(str::to_ascii_lowercase);
    let limit = query.limit.unwrap_or(30).clamp(1, 200);

    let mut stmt = conn
        .prepare(
            "SELECT es.customer_id, es.customer_name, es.thread_id, es.channel,
                    COALESCE(es.last_turn_at, es.updated_at) AS activity_ts
             FROM embed_sessions es
             LEFT JOIN terminal_bots b ON b.id = es.bot_id
             WHERE es.owner_user_id = ?1
               AND es.is_debug = 0
               AND TRIM(es.customer_id) != ''
               AND (?2 IS NULL OR b.space_id = ?2)
               AND (?3 IS NULL OR es.bot_id = ?3)
             ORDER BY activity_ts DESC, es.updated_at DESC, es.rowid DESC",
        )
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;

    struct CustomerAgg {
        customer_name: Option<String>,
        thread_id: Option<String>,
        channel: Option<String>,
        last_turn_at: i64,
        session_count: usize,
    }

    let rows = stmt
        .query_map(params![auth_user.user_id, space_id, bot_id.as_deref()], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, Option<String>>(3)?,
                r.get::<_, i64>(4)?,
            ))
        })
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;

    let mut agg: HashMap<String, CustomerAgg> = HashMap::new();
    for (cid_raw, cname_raw, thread_raw, channel_raw, activity_ts) in rows {
        let cid = cid_raw.trim().to_string();
        if cid.is_empty() {
            continue;
        }
        let cname = clean_opt(Some(cname_raw.as_str())).map(str::to_string);
        let thread = clean_opt(thread_raw.as_deref()).map(str::to_string);
        let channel = clean_opt(channel_raw.as_deref()).map(str::to_string);

        let entry = agg.entry(cid).or_insert_with(|| CustomerAgg {
            customer_name: None,
            thread_id: None,
            channel: None,
            last_turn_at: activity_ts,
            session_count: 0,
        });
        entry.session_count += 1;
        if activity_ts > entry.last_turn_at {
            entry.last_turn_at = activity_ts;
        }
        // Rows arrive newest-first, so fill first non-empty value seen.
        if entry.customer_name.is_none() && cname.is_some() {
            entry.customer_name = cname;
        }
        if entry.thread_id.is_none() && thread.is_some() {
            entry.thread_id = thread;
        }
        if entry.channel.is_none() && channel.is_some() {
            entry.channel = channel;
        }
    }

    let mut customers: Vec<DebugCustomerItem> = agg
        .into_iter()
        .map(|(customer_id, a)| DebugCustomerItem {
            customer_id,
            customer_name: a.customer_name,
            thread_id: a.thread_id,
            channel: a.channel,
            last_turn_at: a.last_turn_at,
            session_count: a.session_count,
        })
        .filter(|c| match q_filter.as_deref() {
            Some(q) => {
                let id_match = c.customer_id.to_ascii_lowercase().contains(q);
                let name_match = c
                    .customer_name
                    .as_deref()
                    .is_some_and(|n| n.to_ascii_lowercase().contains(q));
                id_match || name_match
            }
            None => true,
        })
        .collect();

    customers.sort_by(|a, b| {
        b.last_turn_at
            .cmp(&a.last_turn_at)
            .then_with(|| a.customer_id.cmp(&b.customer_id))
    });
    customers.truncate(limit);

    Ok(Json(DebugCustomersResponse { customers }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateDebugSessionRequest {
    #[serde(default, alias = "bot_id")]
    bot_id: Option<String>,
    #[serde(default, alias = "space_id")]
    space_id: Option<String>,
    mode: String,
    #[serde(default)]
    scenario: Option<DebugScenarioInput>,
    #[serde(default, alias = "customer_id")]
    customer_id: Option<String>,
    #[serde(default, alias = "customer_name")]
    customer_name: Option<String>,
    #[serde(default, alias = "thread_id")]
    thread_id: Option<String>,
    #[serde(default)]
    channel: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CreateDebugSessionResponse {
    session_id: String,
    bot_id: String,
    bot_name: String,
    bot_handle: String,
    mode: String,
    customer_id: String,
    customer_name: String,
    thread_id: Option<String>,
    channel: Option<String>,
    is_debug: bool,
    last_seq: u64,
}

fn resolve_debug_target_bot(
    conn: &Connection,
    owner_user_id: &str,
    bot_id: Option<&str>,
    space_id: Option<&str>,
) -> Result<TerminalBotRow, ApiErr> {
    if let Some(raw_bid) = clean_opt(bot_id) {
        let found = terminal_bots::get_bot(conn, owner_user_id, raw_bid)
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
            .filter(|b| b.archived_at.is_none())
            .or_else(|| {
                terminal_bots::find_active_bot_by_handle(
                    conn,
                    owner_user_id,
                    raw_bid.trim_start_matches('@'),
                )
                .ok()
                .flatten()
            })
            .ok_or_else(|| err_json(StatusCode::NOT_FOUND, "Target bot not found"))?;
        return Ok(found);
    }

    if let Some(sid) = clean_opt(space_id) {
        verify_optional_space(conn, owner_user_id, Some(sid))?;
        return resolve_space_mother_bot(conn, owner_user_id, Some(sid), None);
    }

    // No botId and no spaceId: prefer live bot with recent non-debug embed sessions,
    // else prefer bot-6867, else first non-denylisted live bot.
    let from_sessions: Option<String> = conn
        .query_row(
            "SELECT b.id
             FROM embed_sessions es
             JOIN terminal_bots b ON b.id = es.bot_id
             WHERE es.owner_user_id = ?1
               AND es.is_debug = 0
               AND b.archived_at IS NULL
             ORDER BY COALESCE(es.last_turn_at, es.updated_at) DESC
             LIMIT 1",
            params![owner_user_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    if let Some(bid) = from_sessions {
        if let Some(bot) = terminal_bots::get_bot(conn, owner_user_id, &bid)
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
        {
            return Ok(bot);
        }
    }

    let bots = terminal_bots::list_bots(conn, owner_user_id, SpaceScope::All).map_err(map_bot_err)?;
    if let Some(b) = bots.iter().find(|b| b.handle.eq_ignore_ascii_case("bot-6867")) {
        return Ok(b.clone());
    }
    if let Some(b) = bots.iter().find(|b| !is_handle_denylisted(&b.handle)) {
        return Ok(b.clone());
    }
    bots.into_iter()
        .next()
        .ok_or_else(|| err_json(StatusCode::NOT_FOUND, "No available bot found for debugging"))
}

fn find_donor_sandbox(
    conn: &Connection,
    owner_user_id: &str,
    bot: &TerminalBotRow,
    customer_id: Option<&str>,
) -> Option<(String, String)> {
    // 1. Exact customer + bot match
    if let Some(cid) = customer_id {
        if let Ok(Some(pair)) = conn
            .query_row(
                "SELECT tenant_id, member_root
                 FROM embed_sessions
                 WHERE owner_user_id = ?1 AND bot_id = ?2 AND customer_id = ?3 AND is_debug = 0
                 ORDER BY COALESCE(last_turn_at, updated_at) DESC, rowid DESC
                 LIMIT 1",
                params![owner_user_id, bot.id, cid],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
            )
            .optional()
        {
            return Some(pair);
        }
    }
    // 2. Most recent active member sandbox for the same bot
    if let Ok(Some(pair)) = conn
        .query_row(
            "SELECT tenant_id, member_root
             FROM embed_sessions
             WHERE owner_user_id = ?1 AND bot_id = ?2 AND is_debug = 0
             ORDER BY COALESCE(last_turn_at, updated_at) DESC, rowid DESC
             LIMIT 1",
            params![owner_user_id, bot.id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()
    {
        return Some(pair);
    }
    // 3. Most recent active member sandbox in the same space
    if let Some(ref sid) = bot.space_id {
        if let Ok(Some(pair)) = conn
            .query_row(
                "SELECT es.tenant_id, es.member_root
                 FROM embed_sessions es
                 JOIN terminal_bots b ON b.id = es.bot_id
                 WHERE es.owner_user_id = ?1 AND b.space_id = ?2 AND es.is_debug = 0
                 ORDER BY COALESCE(es.last_turn_at, es.updated_at) DESC, es.rowid DESC
                 LIMIT 1",
                params![owner_user_id, sid],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
            )
            .optional()
        {
            return Some(pair);
        }
    }
    // 4. Most recent non-debug session for this owner
    conn.query_row(
        "SELECT tenant_id, member_root
         FROM embed_sessions
         WHERE owner_user_id = ?1 AND is_debug = 0
         ORDER BY COALESCE(last_turn_at, updated_at) DESC, rowid DESC
         LIMIT 1",
        params![owner_user_id],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
    )
    .optional()
    .ok()
    .flatten()
}

fn format_synthetic_scenario_label(scenario: Option<&DebugScenarioInput>) -> String {
    let mut parts: Vec<&str> = Vec::new();
    if let Some(sc) = scenario {
        if let Some(brand) = clean_opt(sc.brand.as_deref()) {
            parts.push(brand);
        }
        if let Some(country) = clean_opt(sc.country.as_deref()) {
            parts.push(country);
        }
        if let Some(stage) = clean_opt(sc.stage.as_deref()) {
            parts.push(stage);
        }
    }
    if parts.is_empty() {
        "模拟场景".to_string()
    } else {
        format!("模拟场景 · {}", parts.join(" / "))
    }
}

fn build_debug_system_prompt_addendum(
    meta: &DebugSessionMeta,
    customer_id: &str,
    customer_name: &str,
) -> String {
    let mut lines = vec![
        "## [只读调试模式：严禁外发任何消息、严禁写入客户记忆]".to_string(),
    ];
    if meta.mode == "synthetic" {
        lines.push(
            "当前会话为老板/管理员发起的**模拟场景调试沙盒**（is_debug=1），无真实 CRM 客户档案：".to_string(),
        );
        lines.push(format!("- 模拟场景标签：{customer_name}"));
        if let Some(sc) = &meta.scenario {
            if let Some(brand) = clean_opt(sc.brand.as_deref()) {
                lines.push(format!("- 品牌：{brand}"));
            }
            if let Some(country) = clean_opt(sc.country.as_deref()) {
                lines.push(format!("- 国家/地区：{country}"));
            }
            if let Some(stage) = clean_opt(sc.stage.as_deref()) {
                lines.push(format!("- 沟通阶段：{stage}"));
            }
            if let Some(notes) = clean_opt(sc.notes.as_deref()) {
                lines.push(format!("- 补充场景说明：{notes}"));
            }
        }
        lines.push(
            "- **严禁**外发任何消息、**严禁**写入或删除客户记忆（后端已强制 403 拦截）、**不要**尝试在真实 CRM 中查询模拟客户 ID；请基于上述模拟场景上下文 + 最新 Mother Bot 规矩 + Space Team Rules + shared-readonly 知识库正常作答。".to_string(),
        );
    } else {
        lines.push(format!(
            "当前会话为老板/管理员发起的**真实客户只读调试沙盒**（is_debug=1，目标客户：{} ({})）：",
            if customer_name.is_empty() {
                customer_id
            } else {
                customer_name
            },
            customer_id
        ));
        lines.push(
            "- 允许使用 `kitik` CLI 只读查询该真实客户的消息、订单、PI 及客户长期记忆（`offdesk-embed-tool memory list/search`）。".to_string(),
        );
        lines.push(
            "- **严禁**外发任何消息给客户、**严禁**修改任何 CRM 数据、**严禁**写入或删除客户记忆（任何记忆写/删接口已由后端强制 403 拦截）。".to_string(),
        );
        lines.push(
            "- 请按最新 Mother Bot 规矩、Space Team Rules 与 shared-readonly 知识库正常作答，便于管理员检查回复质量与工具调用轨迹。".to_string(),
        );
    }
    lines.join("\n")
}

async fn create_debug_session(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(req): Json<CreateDebugSessionRequest>,
) -> Result<(StatusCode, Json<CreateDebugSessionResponse>), ApiErr> {
    require_owner(&auth_user)?;
    let mode = req.mode.trim().to_ascii_lowercase();
    if mode != "synthetic" && mode != "customer" {
        return Err(err_json(
            StatusCode::BAD_REQUEST,
            "mode must be 'synthetic' or 'customer'",
        ));
    }

    let conn = state
        .db
        .get()
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;

    let bot = resolve_debug_target_bot(
        &conn,
        &auth_user.user_id,
        req.bot_id.as_deref(),
        req.space_id.as_deref(),
    )?;

    let (customer_id, customer_name, thread_id, channel, tenant_id, donor_member_root) =
        if mode == "customer" {
            let cid = clean_opt(req.customer_id.as_deref())
                .ok_or_else(|| {
                    err_json(
                        StatusCode::BAD_REQUEST,
                        "customerId is required when mode is 'customer'",
                    )
                })?
                .to_string();

            // Resolve latest known customer metadata from existing non-debug embed_sessions if omitted.
            let known: Option<(String, Option<String>, Option<String>, String, String)> = conn
                .query_row(
                    "SELECT customer_name, thread_id, channel, tenant_id, member_root
                     FROM embed_sessions
                     WHERE owner_user_id = ?1 AND customer_id = ?2 AND is_debug = 0
                     ORDER BY CASE WHEN bot_id = ?3 THEN 0 ELSE 1 END,
                              COALESCE(last_turn_at, updated_at) DESC, rowid DESC
                     LIMIT 1",
                    params![auth_user.user_id, cid, bot.id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
                )
                .optional()
                .map_err(|e| {
                    err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}"))
                })?;

            let (known_name, known_thread, known_channel, known_tenant, known_root) = match known {
                Some((n, t, c, ten, root)) => (Some(n), t, c, Some(ten), Some(root)),
                None => (None, None, None, None, None),
            };

            let cname = clean_opt(req.customer_name.as_deref())
                .or_else(|| clean_opt(known_name.as_deref()))
                .unwrap_or("")
                .to_string();
            let tid = clean_opt(req.thread_id.as_deref())
                .or_else(|| clean_opt(known_thread.as_deref()))
                .map(str::to_string);
            let ch = clean_opt(req.channel.as_deref())
                .or_else(|| clean_opt(known_channel.as_deref()))
                .map(str::to_string);

            let (tenant, donor_root) = match (known_tenant, known_root) {
                (Some(t), Some(r)) => (t, Some(r)),
                _ => match find_donor_sandbox(&conn, &auth_user.user_id, &bot, Some(&cid)) {
                    Some((t, r)) => (t, Some(r)),
                    None => ("default".to_string(), None),
                },
            };

            (cid, cname, tid, ch, tenant, donor_root)
        } else {
            let short_id = &uuid::Uuid::new_v4().simple().to_string()[..8];
            let cid = format!("debug-synthetic-{short_id}");
            let label = format_synthetic_scenario_label(req.scenario.as_ref());
            let tenant = find_donor_sandbox(&conn, &auth_user.user_id, &bot, None)
                .map(|(t, _)| t)
                .unwrap_or_else(|| "default".to_string());
            (cid, label, None, None, tenant, None)
        };

    // Dedicated hidden debug sandbox directory (`.debug-<uid>`) so `list_gaps` skips it
    // automatically and debug outputs/uploads never pollute any real salesperson directory.
    let debug_member_root = format!(
        "{}/{}/.debug-{}",
        embed::embed_shared_root(),
        embed::tenant_slug(&tenant_id),
        embed::sanitize_external_user_id(&auth_user.user_id)
    );
    let kitik_config_dir = if mode == "customer" {
        donor_member_root
            .as_deref()
            .map(|r| format!("{}/.kitik", r.trim_end_matches('/')))
            .unwrap_or_else(|| format!("{debug_member_root}/.kitik"))
    } else {
        format!("{debug_member_root}/.kitik")
    };

    let meta = DebugSessionMeta {
        mode: mode.clone(),
        scenario: if mode == "synthetic" {
            req.scenario.clone()
        } else {
            None
        },
        kitik_config_dir: Some(kitik_config_dir),
    };
    let meta_json = serde_json::to_string(&meta)
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("JSON error: {e}")))?;

    let session_id = uuid::Uuid::new_v4().to_string();
    let title_label = if customer_name.is_empty() {
        customer_id.as_str()
    } else {
        customer_name.as_str()
    };
    let title = format!("[调试] {} · {}", bot.name, title_label);

    agent_sessions::insert_session(
        &conn,
        &session_id,
        &auth_user.user_id,
        &bot.machine_id,
        AgentKind::Antigravity,
        &debug_member_root,
        &title,
        AgentSessionStatus::Disconnected,
        true,
        None,
        None,
    )
    .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;

    let debug_ext_uid = format!("debug-owner-{}", auth_user.user_id);
    let row = embed_sessions::insert_debug_embed_session(
        &conn,
        &NewEmbedSession {
            id: &session_id,
            owner_user_id: &auth_user.user_id,
            embed_user_id: &auth_user.user_id,
            tenant_id: &tenant_id,
            external_user_id: &debug_ext_uid,
            customer_id: &customer_id,
            customer_name: &customer_name,
            thread_id: thread_id.as_deref(),
            channel: channel.as_deref(),
            bot_id: &bot.id,
            machine_id: &bot.machine_id,
            member_root: &debug_member_root,
        },
        Some(&meta_json),
    )
    .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;

    Ok((
        StatusCode::CREATED,
        Json(CreateDebugSessionResponse {
            session_id: row.id,
            bot_id: bot.id,
            bot_name: bot.name,
            bot_handle: bot.handle,
            mode,
            customer_id: row.customer_id,
            customer_name: row.customer_name,
            thread_id: row.thread_id,
            channel: row.channel,
            is_debug: true,
            last_seq: 0,
        }),
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SendDebugMessageRequest {
    text: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SendDebugMessageResponse {
    ok: bool,
    session_id: String,
    turn_seq: i64,
}

async fn send_debug_message(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<String>,
    Json(req): Json<SendDebugMessageRequest>,
) -> Result<Json<SendDebugMessageResponse>, ApiErr> {
    require_owner(&auth_user)?;
    let text = req.text.trim().to_string();
    if text.is_empty() {
        return Err(err_json(StatusCode::BAD_REQUEST, "text is required"));
    }

    let readonly_dirs = embed::embed_readonly_dirs();

    let (embed_row, agent_row, bot, display_name, meta, full_prompt, context_hash) = {
        let conn = state
            .db
            .get()
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;

        let embed_row =
            embed_sessions::find_debug_session_for_owner(&conn, &session_id, &auth_user.user_id)
                .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
                .ok_or_else(|| err_json(StatusCode::NOT_FOUND, "Debug session not found"))?;
        if embed_row.archived {
            return Err(err_json(
                StatusCode::FORBIDDEN,
                "Debug session is archived",
            ));
        }

        let agent_row = agent_sessions::find_session(&conn, &session_id)
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
            .ok_or_else(|| err_json(StatusCode::NOT_FOUND, "Debug session not found"))?;

        let bot = terminal_bots::get_bot(&conn, &auth_user.user_id, &embed_row.bot_id)
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
            .filter(|b| b.archived_at.is_none())
            .ok_or_else(|| err_json(StatusCode::NOT_FOUND, "Mother bot not found"))?;

        let meta: DebugSessionMeta = embed_row
            .debug_context
            .as_deref()
            .and_then(|s| serde_json::from_str(s).ok())
            .unwrap_or_else(|| DebugSessionMeta {
                mode: if embed_row.customer_id.starts_with("debug-synthetic-") {
                    "synthetic".to_string()
                } else {
                    "customer".to_string()
                },
                scenario: None,
                kitik_config_dir: None,
            });

        let customer_scope_changed_seq = if meta.mode == "customer" {
            bot_dossier::derive_customer_scope_key(&embed_row.customer_id)
                .ok()
                .map(|sk| bot_dossier::get_space_customer_scope_changed_seq(&conn, &bot, &sk).unwrap_or(0))
                .unwrap_or(0)
        } else {
            0
        };

        let display_name = db::users::find_user_by_id(&conn, &auth_user.user_id)
            .ok()
            .flatten()
            .map(|u| u.display_name)
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "Owner (Debug)".to_string());

        let embed_ctx = EmbedAuthContext {
            tenant_id: embed_row.tenant_id.clone(),
            external_user_id: embed_row.external_user_id.clone(),
            owner_user_id: embed_row.owner_user_id.clone(),
            bot_id: bot.id.clone(),
            bot_handle: bot.handle.clone(),
        };

        let base_prompt = embed::build_embed_system_prompt(
            &conn,
            &bot,
            &embed_ctx,
            &display_name,
            &embed_row.customer_id,
            &embed_row.customer_name,
            embed_row.thread_id.as_deref(),
            embed_row.channel.as_deref(),
            &readonly_dirs,
        )?;
        let debug_addendum = build_debug_system_prompt_addendum(
            &meta,
            &embed_row.customer_id,
            &embed_row.customer_name,
        );
        let full_prompt = format!("{base_prompt}\n\n{debug_addendum}");

        let context_hash = embed::compute_context_hash(
            &embed_row.customer_id,
            &embed_row.customer_name,
            embed_row.thread_id.as_deref(),
            embed_row.channel.as_deref(),
            customer_scope_changed_seq,
        );

        (
            embed_row,
            agent_row,
            bot,
            display_name,
            meta,
            full_prompt,
            context_hash,
        )
    };

    let needs_start = embed_row.last_dossier_version < 0
        || !matches!(
            agent_row.status.as_str(),
            "starting" | "working" | "asked" | "idle"
        );

    if needs_start {
        let kitik_config_dir = meta
            .kitik_config_dir
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("{}/.kitik", embed_row.member_root));
        let jiashun_gaps_dir = format!("{}/gaps", embed_row.member_root);
        let sandbox_token = auth::sign_sandbox_jwt(
            &auth_user.user_id,
            &SandboxAuthContext {
                tenant_id: embed_row.tenant_id.clone(),
                external_user_id: embed_row.external_user_id.clone(),
                display_name: display_name.clone(),
                owner_user_id: embed_row.owner_user_id.clone(),
                bot_id: bot.id.clone(),
                bot_handle: bot.handle.clone(),
                space_id: bot.space_id.clone(),
                session_id: embed_row.id.clone(),
                customer_id: embed_row.customer_id.clone(),
                customer_name: embed_row.customer_name.clone(),
                scope_type: embed_row.scope_type.clone(),
                capability_profile: "entity_default".to_string(),
            },
            &state.jwt_secret,
        );

        let mut env_vars = HashMap::new();
        env_vars.insert("KITIK_CONFIG_DIR".to_string(), kitik_config_dir.clone());
        env_vars.insert("JIASHUN_GAPS_DIR".to_string(), jiashun_gaps_dir.clone());
        env_vars.insert(
            "JIASHUN_OUTPUTS_DIR".to_string(),
            format!("{}/outputs", embed_row.member_root),
        );
        env_vars.insert("OFFDESK_SANDBOX_TOKEN".to_string(), sandbox_token);
        env_vars.insert(
            "OFFDESK_SANDBOX_CUSTOMER_ID".to_string(),
            embed_row.customer_id.clone(),
        );
        env_vars.insert("OFFDESK_SANDBOX_READONLY_DEBUG".to_string(), "1".to_string());
        if let Ok(public_url) = std::env::var("OFFDESK_PUBLIC_URL") {
            let trimmed = public_url.trim().trim_end_matches('/');
            if !trimmed.is_empty() {
                env_vars.insert("OFFDESK_SANDBOX_API_URL".to_string(), trimmed.to_string());
            }
        }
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
                text: text.clone(),
                system_prompt_delta,
                checkpoint_key: None,
            },
        )
        .await
        .map_err(|e| err_json(StatusCode::CONFLICT, e))?;

    let turn_seq = embed_row.turn_count + 1;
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
        embed_sessions::record_embed_turn_with_preview(&conn, &session_id, &text)
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    }

    Ok(Json(SendDebugMessageResponse {
        ok: true,
        session_id,
        turn_seq,
    }))
}

#[derive(Deserialize)]
struct DebugEventsQuery {
    #[serde(default, alias = "afterSeq", alias = "from_seq", alias = "fromSeq")]
    after_seq: Option<u64>,
    #[serde(default)]
    stream: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DebugEventsResponse {
    session_id: String,
    status: String,
    events: Vec<EmbedEventEntry>,
    last_seq: u64,
}

fn build_debug_sse_event(seq: u64, event: &serde_json::Value) -> Event {
    let payload = serde_json::json!({ "seq": seq, "event": event });
    Event::default()
        .id(seq.to_string())
        .event("embed_event")
        .data(payload.to_string())
}

async fn debug_session_events(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<String>,
    Query(query): Query<DebugEventsQuery>,
) -> Result<Response, ApiErr> {
    require_owner(&auth_user)?;
    let after_seq = query.after_seq.unwrap_or(0);
    let is_stream = parse_bool_flag(query.stream.as_deref());

    // Subscribe BEFORE querying DB so no live event is lost in the handoff window.
    let live_rx = if is_stream {
        Some(state.manager.subscribe_agent_session_events())
    } else {
        None
    };

    let (status, loaded) = {
        let conn = state
            .db
            .get()
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        let _row =
            embed_sessions::find_debug_session_for_owner(&conn, &session_id, &auth_user.user_id)
                .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
                .ok_or_else(|| err_json(StatusCode::NOT_FOUND, "Debug session not found"))?;
        let status = agent_sessions::find_session(&conn, &session_id)
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
            .map(|a| a.status)
            .unwrap_or_else(|| "disconnected".to_string());
        let limit = if is_stream {
            embed::SSE_REPLAY_LIMIT
        } else {
            embed::EVENTS_PAGE_LIMIT
        };
        let loaded = embed::load_events_from_db(&conn, &session_id, after_seq, limit)?;
        (status, loaded)
    };

    if !is_stream {
        return Ok(Json(DebugEventsResponse {
            session_id,
            status,
            events: loaded.events,
            last_seq: loaded.last_seq,
        })
        .into_response());
    }

    let mut pending: VecDeque<Event> = VecDeque::with_capacity(loaded.events.len());
    let mut last_sent_seq = after_seq;
    for entry in loaded.events {
        if entry.seq > last_sent_seq {
            last_sent_seq = entry.seq;
        }
        pending.push_back(build_debug_sse_event(entry.seq, &entry.event));
    }

    struct DebugSseState {
        pending: VecDeque<Event>,
        rx: broadcast::Receiver<AgentSessionLiveEvent>,
        db: db::DbPool,
        session_id: String,
        last_sent_seq: u64,
        db_has_more: bool,
    }

    let sse_stream = stream::unfold(
        DebugSseState {
            pending,
            rx: live_rx.expect("subscribed for stream"),
            db: state.db.clone(),
            session_id,
            last_sent_seq,
            db_has_more: loaded.has_more,
        },
        |mut st| async move {
            loop {
                if let Some(ev) = st.pending.pop_front() {
                    return Some((Ok::<Event, Infallible>(ev), st));
                }
                if st.db_has_more {
                    st.db_has_more = false;
                    if let Ok(conn) = st.db.get() {
                        if let Ok(next_page) = embed::load_events_from_db(
                            &conn,
                            &st.session_id,
                            st.last_sent_seq,
                            embed::SSE_REPLAY_LIMIT,
                        ) {
                            let mut pushed = false;
                            for entry in next_page.events {
                                if entry.seq > st.last_sent_seq {
                                    st.last_sent_seq = entry.seq;
                                    pushed = true;
                                    st.pending
                                        .push_back(build_debug_sse_event(entry.seq, &entry.event));
                                }
                            }
                            if pushed {
                                st.db_has_more = next_page.has_more;
                                continue;
                            }
                        }
                    }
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
                        return Some((Ok(build_debug_sse_event(seq, &event)), st));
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
                            if let Ok(missed) = embed::load_events_from_db(
                                &conn,
                                &st.session_id,
                                st.last_sent_seq,
                                embed::SSE_REPLAY_LIMIT,
                            ) {
                                let mut pushed = false;
                                for entry in missed.events {
                                    if entry.seq > st.last_sent_seq {
                                        st.last_sent_seq = entry.seq;
                                        pushed = true;
                                        st.pending.push_back(build_debug_sse_event(
                                            entry.seq,
                                            &entry.event,
                                        ));
                                    }
                                }
                                if pushed {
                                    st.db_has_more = missed.has_more;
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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DebugCorrectRequest {
    #[serde(default)]
    question: String,
    #[serde(default)]
    assistant_reply: String,
    #[serde(default)]
    tool_summary: Option<String>,
    correction: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DebugCorrectResponse {
    ok: bool,
    message_id: String,
    bot_id: String,
    bot_name: String,
    bot_handle: String,
    delivered: bool,
}

async fn correct_debug_session(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<String>,
    Json(req): Json<DebugCorrectRequest>,
) -> Result<Json<DebugCorrectResponse>, ApiErr> {
    require_owner(&auth_user)?;
    let correction = req.correction.trim();
    if correction.is_empty() {
        return Err(err_json(
            StatusCode::BAD_REQUEST,
            "correction is required",
        ));
    }

    let (msg, bot) = {
        let conn = state
            .db
            .get()
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;

        let session =
            embed_sessions::find_debug_session_for_owner(&conn, &session_id, &auth_user.user_id)
                .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
                .ok_or_else(|| err_json(StatusCode::NOT_FOUND, "Debug session not found"))?;

        let bot = terminal_bots::get_bot(&conn, &auth_user.user_id, &session.bot_id)
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
            .filter(|b| b.archived_at.is_none())
            .ok_or_else(|| err_json(StatusCode::NOT_FOUND, "Mother bot not found"))?;

        let meta: Option<DebugSessionMeta> = session
            .debug_context
            .as_deref()
            .and_then(|s| serde_json::from_str(s).ok());
        let is_synthetic = meta
            .as_ref()
            .map(|m| m.mode == "synthetic")
            .unwrap_or_else(|| session.customer_id.starts_with("debug-synthetic-"));

        let context_desc = if is_synthetic {
            let label = if session.customer_name.trim().is_empty() {
                "模拟场景".to_string()
            } else {
                session.customer_name.trim().to_string()
            };
            let notes = meta
                .as_ref()
                .and_then(|m| m.scenario.as_ref())
                .and_then(|s| clean_opt(s.notes.as_deref()));
            match notes {
                Some(n) => format!("{}（补充：{}）", label, embed::truncate_chars_safe(n, 200)),
                None => label,
            }
        } else if session.customer_name.trim().is_empty() {
            format!("真实客户（只读）：{}", session.customer_id)
        } else {
            format!(
                "真实客户（只读）：{} ({})",
                session.customer_name.trim(),
                session.customer_id
            )
        };

        let question_clip = embed::truncate_chars_safe(req.question.trim(), 600);
        let reply_clip = embed::truncate_chars_safe(req.assistant_reply.trim(), 1000);
        let correction_clip = embed::truncate_chars_safe(correction, 1200);
        let tool_clip = clean_opt(req.tool_summary.as_deref())
            .map(|t| embed::truncate_chars_safe(t, 600));

        let mut lines = vec![
            "【运营调试纠偏】".to_string(),
            format!("- 模式与客户上下文：{context_desc}"),
        ];
        if !question_clip.is_empty() {
            lines.push(format!("- 原考题：{question_clip}"));
        }
        if !reply_clip.is_empty() {
            lines.push(format!("- 调试沙盒回复摘要：{reply_clip}"));
        }
        if let Some(tools) = tool_clip {
            lines.push(format!("- 工具调用轨迹：{tools}"));
        }
        lines.push(format!("- 老板口述纠偏意见：{correction_clip}"));
        lines.push(
            "请评估上述纠偏意见，并更新对应的 Space Team Rules、母体 Bot 规则或 shared-readonly 知识库/门禁规则，落库完成后回复确认。"
                .to_string(),
        );

        let formatted = embed::truncate_chars_safe(&lines.join("\n"), bot_messages::MAX_MESSAGE_TEXT - 50);

        let msg = bot_messages::send_message(
            &conn,
            &auth_user.user_id,
            &Actor::Owner,
            &SendInput {
                kind: "question",
                to: Some(&bot.id),
                text: &formatted,
                ..Default::default()
            },
        )
        .map_err(map_bot_err)?;

        (msg, bot)
    };

    crate::routes::bot_messages::kick_delivery(&state, &auth_user.user_id, &bot.id).await;

    Ok(Json(DebugCorrectResponse {
        ok: true,
        message_id: msg.id,
        bot_id: bot.id,
        bot_name: bot.name,
        bot_handle: bot.handle,
        delivered: true,
    }))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/embed/active-locks", get(get_active_locks))
        .route(
            "/api/embed/customer-memories/handoff",
            post(customer_memory_handoff),
        )
        .route("/api/embed-ops/overview", get(get_overview))
        .route("/api/embed-ops/gaps", get(list_gaps))
        .route(
            "/api/embed-ops/gaps/promote-work-item",
            post(promote_gap_to_work_item),
        )
        .route("/api/embed-ops/gaps/promote-rule", post(promote_gap_to_rule))
        .route("/api/embed-ops/sessions", get(list_sessions))
        .route(
            "/api/embed-ops/sessions/{session_id}/transcript",
            get(get_session_transcript),
        )
        .route(
            "/api/embed-ops/consult-whitelist",
            get(get_consult_whitelist).put(put_consult_whitelist),
        )
        .route("/api/embed-ops/revoke-customer", post(revoke_customer))
        .route(
            "/api/embed-ops/debug/customers",
            get(list_debug_customers),
        )
        .route(
            "/api/embed-ops/debug/sessions",
            post(create_debug_session),
        )
        .route(
            "/api/embed-ops/debug/sessions/{id}/messages",
            post(send_debug_message),
        )
        .route(
            "/api/embed-ops/debug/sessions/{id}/events",
            get(debug_session_events),
        )
        .route(
            "/api/embed-ops/debug/sessions/{id}/correct",
            post(correct_debug_session),
        )
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::body::{to_bytes, Body};
    use axum::http::{header, Method, Request, StatusCode};
    use offdesk_protocol::{AgentKind, AgentSessionStatus, HubToMachine, MachineInfo};
    use r2d2::Pool;
    use r2d2_sqlite::SqliteConnectionManager;
    use serde_json::{json, Value};
    use tower::ServiceExt;

    use crate::attach_router::HubRouter;
    use crate::auth::{self, EmbedAuthContext};
    use crate::db::{self, agent_sessions, bot_dossier, embed_sessions, terminal_bots};
    use crate::db::embed_sessions::{NewEmbedConsultation, NewEmbedSession};
    use crate::db::terminal_bots::AdoptRequest;
    use crate::machine_manager::MachineManager;
    use crate::AppState;

    static GAPS_ENV_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    struct TestFixture {
        state: AppState,
        owner_jwt: String,
        bot_mother: String,
        bot_finance: String,
        bot_deny: String,
        bot_web: String,
    }

    async fn setup_fixture() -> TestFixture {
        let pool = Pool::builder()
            .max_size(1)
            .build(SqliteConnectionManager::memory())
            .unwrap();
        let (bot_mother, bot_finance, bot_deny, bot_web) = {
            let conn = pool.get().unwrap();
            db::init_db(&conn).unwrap();
            db::users::create_user(&conn, "owner-1", "test", "owner-1", "Owner", None, "admin")
                .unwrap();
            db::machines::ensure_machine_for_user(
                &conn,
                "m-1",
                "owner-1",
                "Host 1",
                Some("linux"),
                Some("/home/owner"),
            )
            .unwrap();
            db::spaces::create_space(&conn, "sp-js", "owner-1", "嘉顺服装", None, None, None, 0)
                .unwrap();
            db::spaces::create_space(&conn, "sp-web", "owner-1", "建站运营", None, None, None, 1)
                .unwrap();
            for tid in ["t-mother", "t-81b4", "t-3211", "t-web"] {
                db::terminal_sessions::insert(&conn, tid, "m-1", tid, "/work", 80, 24).unwrap();
            }
            let b_m = terminal_bots::adopt_terminal(
                &conn,
                "owner-1",
                &AdoptRequest {
                    terminal_id: "t-mother",
                    name: "嘉顺业务回复",
                    role: Some("Sales Helper"),
                    handle: Some("bot-6867"),
                    space_id: Some("sp-js"),
                    is_manager: false,
                },
            )
            .unwrap();
            let b_f = terminal_bots::adopt_terminal(
                &conn,
                "owner-1",
                &AdoptRequest {
                    terminal_id: "t-81b4",
                    name: "嘉顺对账助手",
                    role: Some("Finance"),
                    handle: Some("bot-81b4"),
                    space_id: Some("sp-js"),
                    is_manager: false,
                },
            )
            .unwrap();
            let b_d = terminal_bots::adopt_terminal(
                &conn,
                "owner-1",
                &AdoptRequest {
                    terminal_id: "t-3211",
                    name: "企微外发",
                    role: Some("Outbound"),
                    handle: Some("bot-3211"),
                    space_id: Some("sp-js"),
                    is_manager: false,
                },
            )
            .unwrap();
            let b_w = terminal_bots::adopt_terminal(
                &conn,
                "owner-1",
                &AdoptRequest {
                    terminal_id: "t-web",
                    name: "建站助手",
                    role: Some("Web Ops"),
                    handle: Some("bot-web"),
                    space_id: Some("sp-web"),
                    is_manager: false,
                },
            )
            .unwrap();
            (b_m.id, b_f.id, b_d.id, b_w.id)
        };
        let state = AppState {
            manager: Arc::new(MachineManager::new(pool.clone())),
            router: Arc::new(HubRouter::new()),
            db: pool,
            jwt_secret: "ops-test-secret".to_string(),
            base_url: "http://localhost:4317".to_string(),
            dev_mode: false,
            github_client_id: None,
            github_client_secret: None,
            google_client_id: None,
            google_client_secret: None,
        };
        let _ = state
            .manager
            .register_machine(
                MachineInfo {
                    id: "m-1".to_string(),
                    name: "Host 1".to_string(),
                    os: "linux".to_string(),
                    home_dir: "/home/owner".to_string(),
                    production: false,
                },
                Some("owner-1".to_string()),
            )
            .await;
        let owner_jwt = auth::sign_jwt("owner-1", &state.jwt_secret);
        TestFixture {
            state,
            owner_jwt,
            bot_mother,
            bot_finance,
            bot_deny,
            bot_web,
        }
    }

    async fn call_json(
        state: &AppState,
        method: Method,
        uri: &str,
        bearer: &str,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let app = crate::routes::router().with_state(state.clone());
        let mut builder = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {bearer}"));
        let req_body = match body {
            Some(v) => {
                builder = builder.header(header::CONTENT_TYPE, "application/json");
                Body::from(v.to_string())
            }
            None => Body::empty(),
        };
        let resp = app.oneshot(builder.body(req_body).unwrap()).await.unwrap();
        let status = resp.status();
        let bytes = to_bytes(resp.into_body(), usize::MAX).await.unwrap();
        let val = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        (status, val)
    }

    #[tokio::test]
    async fn embed_ops_overview_sessions_transcript_and_whitelist_enforcement() {
        let fx = setup_fixture().await;

        // Seed Mary & Mia embed sessions, events, consultation, and customer memory.
        {
            let conn = fx.state.db.get().unwrap();
            let u_mary = db::users::upsert_embed_user(&conn, "prod-jiashun", "mary", "Mary Lin").unwrap();
            let u_mia = db::users::upsert_embed_user(&conn, "prod-jiashun", "mia", "Mia Chen").unwrap();

            agent_sessions::insert_session(
                &conn,
                "sess-mary-1",
                &u_mary.id,
                "m-1",
                AgentKind::Antigravity,
                "~/Offdesk/shared/jiashun/mary",
                "Mary · Acme",
                AgentSessionStatus::Working,
                true,
                None,
                None,
            )
            .unwrap();
            embed_sessions::insert_embed_session(
                &conn,
                &NewEmbedSession {
                    id: "sess-mary-1",
                    owner_user_id: "owner-1",
                    embed_user_id: &u_mary.id,
                    tenant_id: "prod-jiashun",
                    external_user_id: "mary",
                    customer_id: "cust-acme",
                    customer_name: "Acme Garments",
                    thread_id: Some("th-1"),
                    channel: Some("whatsapp"),
                    bot_id: &fx.bot_mother,
                    machine_id: "m-1",
                    member_root: "~/Offdesk/shared/jiashun/mary",
                },
            )
            .unwrap();
            embed_sessions::record_embed_turn(&conn, "sess-mary-1").unwrap();
            embed_sessions::record_embed_turn(&conn, "sess-mary-1").unwrap();

            agent_sessions::insert_event(
                &conn,
                "sess-mary-1",
                1,
                &json!({ "type": "user_message", "text": "Quote 300gsm hoodie for Acme" }).to_string(),
            )
            .unwrap();
            agent_sessions::insert_event(
                &conn,
                "sess-mary-1",
                2,
                &json!({ "type": "agent_message_chunk", "text": "EXW unit price is " }).to_string(),
            )
            .unwrap();
            agent_sessions::insert_event(
                &conn,
                "sess-mary-1",
                3,
                &json!({ "type": "agent_message_chunk", "text": "$12.50 (MOQ 200)." }).to_string(),
            )
            .unwrap();

            agent_sessions::insert_session(
                &conn,
                "sess-mia-1",
                &u_mia.id,
                "m-1",
                AgentKind::Antigravity,
                "~/Offdesk/shared/jiashun/mia",
                "Mia · Beta",
                AgentSessionStatus::Idle,
                true,
                None,
                None,
            )
            .unwrap();
            embed_sessions::insert_embed_session(
                &conn,
                &NewEmbedSession {
                    id: "sess-mia-1",
                    owner_user_id: "owner-1",
                    embed_user_id: &u_mia.id,
                    tenant_id: "prod-jiashun",
                    external_user_id: "mia",
                    customer_id: "cust-beta",
                    customer_name: "Beta Co",
                    thread_id: None,
                    channel: Some("email"),
                    bot_id: &fx.bot_mother,
                    machine_id: "m-1",
                    member_root: "~/Offdesk/shared/jiashun/mia",
                },
            )
            .unwrap();
            embed_sessions::record_embed_turn(&conn, "sess-mia-1").unwrap();

            embed_sessions::insert_consultation(
                &conn,
                &NewEmbedConsultation {
                    id: "consult-1",
                    owner_user_id: "owner-1",
                    space_id: Some("sp-js"),
                    session_id: "sess-mary-1",
                    tenant_id: "prod-jiashun",
                    external_user_id: "mary",
                    display_name: "Mary Lin",
                    customer_id: "cust-acme",
                    customer_name: "Acme Garments",
                    mother_bot_id: &fx.bot_mother,
                    target_bot_id: &fx.bot_finance,
                    target_bot_handle: "bot-81b4",
                    question_message_id: "msg-q-1",
                    question_text: "Acme 尾款到账了吗",
                },
            )
            .unwrap();
            conn.execute(
                "UPDATE embed_consultations SET status = 'replied', reply_text = '已到账' WHERE id = 'consult-1'",
                [],
            )
            .unwrap();

            let sk = bot_dossier::ensure_customer_scope(&conn, &fx.bot_mother, "cust-acme", "Acme Garments")
                .unwrap();
            bot_dossier::add_embed_customer_memory(
                &conn,
                "owner-1",
                &fx.bot_mother,
                &sk,
                "packaging",
                "Requires woven neck label + frosted zip bag.",
                Some("preference"),
                None,
                None,
                true,
                Some("sess-mary-1"),
            )
            .unwrap();
        }

        // Embed JWT is refused on /api/embed-ops/*
        let embed_jwt = auth::sign_embed_jwt(
            "embed-u",
            &EmbedAuthContext {
                tenant_id: "prod-jiashun".to_string(),
                external_user_id: "mary".to_string(),
                owner_user_id: "owner-1".to_string(),
                bot_id: fx.bot_mother.clone(),
                bot_handle: "bot-6867".to_string(),
            },
            &fx.state.jwt_secret,
        );
        let (st_forbid, _) = call_json(
            &fx.state,
            Method::GET,
            "/api/embed-ops/overview?space_id=sp-js&days=7",
            &embed_jwt,
            None,
        )
        .await;
        assert_eq!(st_forbid, StatusCode::FORBIDDEN);

        // 1. Overview
        let (st, ov) = call_json(
            &fx.state,
            Method::GET,
            "/api/embed-ops/overview?space_id=sp-js&days=7",
            &fx.owner_jwt,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{ov}");
        assert_eq!(ov["spaceId"], "sp-js");
        assert_eq!(ov["days"], 7);
        assert_eq!(ov["summary"]["totalMembers"], 2);
        assert_eq!(ov["summary"]["activeConcurrency"], 1);
        assert_eq!(ov["summary"]["totalSessions"], 2);
        assert_eq!(ov["summary"]["totalTurns"], 3);
        assert_eq!(ov["summary"]["totalConsultations"], 1);
        assert_eq!(ov["summary"]["repliedConsultations"], 1);
        assert_eq!(ov["summary"]["customerScopeCount"], 1);
        assert_eq!(ov["summary"]["customerMemoryCount"], 1);
        assert_eq!(ov["daily"].as_array().unwrap().len(), 7);
        assert_eq!(ov["bots"].as_array().unwrap().len(), 3);
        assert_eq!(ov["bots"][0]["machineOnline"], true);

        // 2. Sessions filter & previews
        let (st, sess_resp) = call_json(
            &fx.state,
            Method::GET,
            "/api/embed-ops/sessions?space_id=sp-js&member=mary&customer=acme",
            &fx.owner_jwt,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{sess_resp}");
        let sessions = sess_resp["sessions"].as_array().unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0]["sessionId"], "sess-mary-1");
        assert_eq!(sessions[0]["consultCount"], 1);
        assert_eq!(sessions[0]["lastUserPreview"], "Quote 300gsm hoodie for Acme");
        assert_eq!(sessions[0]["lastAssistantPreview"], "EXW unit price is $12.50 (MOQ 200).");

        // 3. Transcript includes events, consultations, and customer Memory v2
        let (st, tr) = call_json(
            &fx.state,
            Method::GET,
            "/api/embed-ops/sessions/sess-mary-1/transcript",
            &fx.owner_jwt,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{tr}");
        assert_eq!(tr["events"].as_array().unwrap().len(), 3);
        assert_eq!(tr["consultations"].as_array().unwrap().len(), 1);
        assert_eq!(tr["customerScopeKey"], "customer:cust-acme");
        assert_eq!(tr["customerMemories"].as_array().unwrap().len(), 1);

        // 4. Consult whitelist GET & PUT red-line enforcement
        let (st, wl) = call_json(
            &fx.state,
            Method::GET,
            "/api/embed-ops/consult-whitelist?space_id=sp-js",
            &fx.owner_jwt,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{wl}");
        let wl_bots = wl["bots"].as_array().unwrap();
        let b81 = wl_bots.iter().find(|b| b["handle"] == "bot-81b4").unwrap();
        let b32 = wl_bots.iter().find(|b| b["handle"] == "bot-3211").unwrap();
        assert_eq!(b81["allowed"], true);
        assert_eq!(b81["denylisted"], false);
        assert_eq!(b32["allowed"], false);
        assert_eq!(b32["denylisted"], true);

        // Refuses enabling hard-denylisted @bot-3211
        let (st_deny, _) = call_json(
            &fx.state,
            Method::PUT,
            "/api/embed-ops/consult-whitelist",
            &fx.owner_jwt,
            Some(json!({ "spaceId": "sp-js", "allowedBotIds": [fx.bot_deny] })),
        )
        .await;
        assert_eq!(st_deny, StatusCode::FORBIDDEN);

        // Refuses enabling cross-Space @bot-web
        let (st_cross, _) = call_json(
            &fx.state,
            Method::PUT,
            "/api/embed-ops/consult-whitelist",
            &fx.owner_jwt,
            Some(json!({ "spaceId": "sp-js", "allowedBotIds": [fx.bot_web] })),
        )
        .await;
        assert_eq!(st_cross, StatusCode::FORBIDDEN);

        // Setting empty allowedBotIds explicitly disables default @bot-81b4!
        let (st_empty, wl_empty) = call_json(
            &fx.state,
            Method::PUT,
            "/api/embed-ops/consult-whitelist",
            &fx.owner_jwt,
            Some(json!({ "spaceId": "sp-js", "allowedBotIds": [] })),
        )
        .await;
        assert_eq!(st_empty, StatusCode::OK, "{wl_empty}");
        let b81_after = wl_empty["bots"]
            .as_array()
            .unwrap()
            .iter()
            .find(|b| b["handle"] == "bot-81b4")
            .unwrap();
        assert_eq!(b81_after["allowed"], false);
    }

    #[tokio::test]
    async fn embed_ops_gaps_aggregation_and_promote_to_work_item_bot_rule_and_space_team_rule() {
        let _guard = GAPS_ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let fx = setup_fixture().await;

        let tmp = std::env::temp_dir().join(format!("offdesk-gaps-test-{}", uuid::Uuid::new_v4()));
        let mary_gaps = tmp.join("jiashun").join("mary").join("gaps");
        let mia_gaps = tmp.join("jiashun").join("mia").join("gaps");
        std::fs::create_dir_all(&mary_gaps).unwrap();
        std::fs::create_dir_all(&mia_gaps).unwrap();

        std::fs::write(
            mary_gaps.join("knowledge-gaps.jsonl"),
            concat!(
                r#"{"id":"g1","fingerprint":"fp-moq","createdAt":"2026-12-20T08:00:00Z","updatedAt":"2026-12-21T08:00:00Z","count":3,"topic":"小单起订量","question":"100件定制卫衣是否加收打版费？","stage":"quoting","category":"pricing","reporter":"Mary"}"#,
                "\n",
                r#"{"id":"g2","fingerprint":"fp-wash","createdAt":"2026-12-22T09:00:00Z","updatedAt":"2026-12-22T09:00:00Z","count":1,"topic":"重水洗色差","question":"重酵素洗色差允许范围是多少？","reporter":"Mary"}"#,
                "\n"
            ),
        )
        .unwrap();
        std::fs::write(
            mia_gaps.join("knowledge-gaps.jsonl"),
            concat!(
                r#"{"id":"g3","fingerprint":"fp-moq","createdAt":"2026-12-21T10:00:00Z","updatedAt":"2026-12-23T11:00:00Z","count":2,"topic":"小单起订量","question":"100件定制卫衣是否加收打版费？","stage":"quoting","category":"pricing","reporter":"Mia"}"#,
                "\n"
            ),
        )
        .unwrap();

        std::env::set_var("OFFDESK_EMBED_GAPS_LOCAL_DIR", tmp.to_str().unwrap());

        let (st, gaps_resp) = call_json(
            &fx.state,
            Method::GET,
            "/api/embed-ops/gaps?space_id=sp-js&tenant=jiashun",
            &fx.owner_jwt,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{gaps_resp}");
        assert_eq!(gaps_resp["tenantSlug"], "jiashun");
        assert_eq!(gaps_resp["scannedMembers"], 2);
        let gaps = gaps_resp["gaps"].as_array().unwrap();
        assert_eq!(gaps.len(), 2);
        // Sorted by totalCount DESC -> fp-moq (3 + 2 = 5) first!
        assert_eq!(gaps[0]["fingerprint"], "fp-moq");
        assert_eq!(gaps[0]["totalCount"], 5);
        assert_eq!(gaps[0]["memberCount"], 2);
        assert_eq!(gaps[0]["reporters"].as_array().unwrap().len(), 2);

        // 1. Promote fp-moq to a real work item on mother bot
        let (st_wi, wi) = call_json(
            &fx.state,
            Method::POST,
            "/api/embed-ops/gaps/promote-work-item",
            &fx.owner_jwt,
            Some(json!({
                "botId": fx.bot_mother,
                "spaceId": "sp-js",
                "fingerprint": "fp-moq",
                "topic": "小单起订量",
                "question": "100件定制卫衣是否加收打版费？",
                "totalCount": 5,
                "reporters": ["Mary", "Mia"]
            })),
        )
        .await;
        assert_eq!(st_wi, StatusCode::CREATED, "{wi}");
        assert!(wi["itemNumber"].as_i64().unwrap() >= 1);
        assert_eq!(wi["action"]["actionType"], "work_item");

        // 2. Promote fp-wash to an active bot_rule
        let (st_br, br) = call_json(
            &fx.state,
            Method::POST,
            "/api/embed-ops/gaps/promote-rule",
            &fx.owner_jwt,
            Some(json!({
                "target": "bot_rule",
                "botId": fx.bot_mother,
                "spaceId": "sp-js",
                "fingerprint": "fp-wash",
                "ruleText": "重酵素洗色差允许范围为 ±5%，需在报价单提前告知客户。"
            })),
        )
        .await;
        assert_eq!(st_br, StatusCode::OK, "{br}");
        assert_eq!(br["ok"], true);
        assert_eq!(br["target"], "bot_rule");
        assert!(br["dossierVersion"].as_i64().unwrap() >= 2);

        // 3. Promote fp-moq to Space team_rule -> bumps ONLY sp-js bots (3 bots), NOT sp-web!
        let web_ver_before = {
            let conn = fx.state.db.get().unwrap();
            terminal_bots::get_bot(&conn, "owner-1", &fx.bot_web)
                .unwrap()
                .unwrap()
                .dossier_version
        };
        let (st_tr, tr) = call_json(
            &fx.state,
            Method::POST,
            "/api/embed-ops/gaps/promote-rule",
            &fx.owner_jwt,
            Some(json!({
                "target": "team_rule",
                "spaceId": "sp-js",
                "fingerprint": "fp-moq",
                "ruleText": "100件以下小单统一加收 $80 打版费。"
            })),
        )
        .await;
        assert_eq!(st_tr, StatusCode::OK, "{tr}");
        assert_eq!(tr["ok"], true);
        assert_eq!(tr["target"], "team_rule");
        assert_eq!(tr["bumpedBots"], 3);
        let web_ver_after = {
            let conn = fx.state.db.get().unwrap();
            terminal_bots::get_bot(&conn, "owner-1", &fx.bot_web)
                .unwrap()
                .unwrap()
                .dossier_version
        };
        assert_eq!(web_ver_before, web_ver_after);

        // Re-fetching gaps shows the recorded actions joined by fingerprint!
        let (st2, gaps2) = call_json(
            &fx.state,
            Method::GET,
            "/api/embed-ops/gaps?space_id=sp-js&tenant=jiashun",
            &fx.owner_jwt,
            None,
        )
        .await;
        assert_eq!(st2, StatusCode::OK);
        let moq_actions = gaps2["gaps"][0]["actions"].as_array().unwrap();
        assert_eq!(moq_actions.len(), 2);

        std::env::remove_var("OFFDESK_EMBED_GAPS_LOCAL_DIR");
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn auto_reply_fusion_active_locks_handoff_memory_and_overview_stats() {
        let fx = setup_fixture().await;

        // Also register an online machine cmd channel so we can inspect embed turn prompts.
        let (_conn_id, mut cmd_rx) = fx
            .state
            .manager
            .register_machine(
                MachineInfo {
                    id: "m-1".to_string(),
                    name: "Host 1".to_string(),
                    os: "linux".to_string(),
                    home_dir: "/home/owner".to_string(),
                    production: false,
                },
                Some("owner-1".to_string()),
            )
            .await;

        let call_with_terminal = |method: Method, uri: &str, bearer: &str, tid: Option<&str>, body: Option<Value>| {
            let state = fx.state.clone();
            let uri = uri.to_string();
            let bearer = bearer.to_string();
            let tid = tid.map(str::to_string);
            async move {
                let app = crate::routes::router().with_state(state);
                let mut builder = Request::builder()
                    .method(method)
                    .uri(&uri)
                    .header(header::AUTHORIZATION, format!("Bearer {bearer}"));
                if let Some(t) = tid {
                    builder = builder.header(terminal_bots::TERMINAL_ID_HEADER, t);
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
                let bytes = to_bytes(resp.into_body(), usize::MAX).await.unwrap();
                let val = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
                (status, val)
            }
        };

        // Mint & redeem Mary's embed JWT for mother bot (@bot-6867 in sp-js).
        let embed_user_id = {
            let conn = fx.state.db.get().unwrap();
            db::users::upsert_embed_user(&conn, "prod-jiashun", "mary", "Mary Lin")
                .unwrap()
                .id
        };
        let mary_jwt = auth::sign_embed_jwt(
            &embed_user_id,
            &EmbedAuthContext {
                tenant_id: "prod-jiashun".to_string(),
                external_user_id: "mary".to_string(),
                owner_user_id: "owner-1".to_string(),
                bot_id: fx.bot_mother.clone(),
                bot_handle: "bot-6867".to_string(),
            },
            &fx.state.jwt_secret,
        );

        // Mary resolves cust-lock-1 and sends a turn (records last_turn_at = now).
        let (st, resolved) = call_json(
            &fx.state,
            Method::POST,
            "/api/embed/sessions/resolve",
            &mary_jwt,
            Some(json!({ "customerId": "cust-lock-1", "customerName": "Nordic Studio" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{resolved}");
        let sid = resolved["sessionId"].as_str().unwrap().to_string();
        while cmd_rx.try_recv().is_ok() {}

        let (st, _) = call_json(
            &fx.state,
            Method::POST,
            &format!("/api/embed/sessions/{sid}/turns"),
            &mary_jwt,
            Some(json!({ "text": "Checking Nordic Studio's sample" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let mary_sandbox_jwt = match cmd_rx.recv().await.unwrap() {
            offdesk_protocol::HubToMachine::AgentSessionStart { env_vars, .. } => {
                env_vars.get("OFFDESK_SANDBOX_TOKEN").unwrap().clone()
            }
            other => panic!("unexpected cmd: {other:?}"),
        };
        let _ = cmd_rx.recv().await; // AgentSessionPrompt

        // Mark session idle so we verify lock comes from last_turn_at within 15-min window.
        {
            let conn = fx.state.db.get().unwrap();
            agent_sessions::set_status(&conn, &sid, AgentSessionStatus::Idle).unwrap();
            // Also seed an old session (outside 15-min window) and an archived session.
            agent_sessions::insert_session(
                &conn,
                "sess-stale",
                &embed_user_id,
                "m-1",
                AgentKind::Antigravity,
                "~/Offdesk/shared/jiashun/mary",
                "Stale",
                AgentSessionStatus::Idle,
                true,
                None,
                None,
            )
            .unwrap();
            embed_sessions::insert_embed_session(
                &conn,
                &NewEmbedSession {
                    id: "sess-stale",
                    owner_user_id: "owner-1",
                    embed_user_id: &embed_user_id,
                    tenant_id: "prod-jiashun",
                    external_user_id: "mary",
                    customer_id: "cust-old",
                    customer_name: "Old Co",
                    thread_id: None,
                    channel: None,
                    bot_id: &fx.bot_mother,
                    machine_id: "m-1",
                    member_root: "~/Offdesk/shared/jiashun/mary",
                },
            )
            .unwrap();
            let old_ts = db::now_ms() - 30 * 60 * 1000;
            conn.execute(
                "UPDATE embed_sessions SET turn_count = 1, last_turn_at = ?1, updated_at = ?1 WHERE id = 'sess-stale'",
                rusqlite::params![old_ts],
            )
            .unwrap();

            agent_sessions::insert_session(
                &conn,
                "sess-arch",
                &embed_user_id,
                "m-1",
                AgentKind::Antigravity,
                "~/Offdesk/shared/jiashun/mary",
                "Arch",
                AgentSessionStatus::Working,
                true,
                None,
                None,
            )
            .unwrap();
            embed_sessions::insert_embed_session(
                &conn,
                &NewEmbedSession {
                    id: "sess-arch",
                    owner_user_id: "owner-1",
                    embed_user_id: &embed_user_id,
                    tenant_id: "prod-jiashun",
                    external_user_id: "mary",
                    customer_id: "cust-arch",
                    customer_name: "Archived Co",
                    thread_id: None,
                    channel: None,
                    bot_id: &fx.bot_mother,
                    machine_id: "m-1",
                    member_root: "~/Offdesk/shared/jiashun/mary",
                },
            )
            .unwrap();
            embed_sessions::record_embed_turn(&conn, "sess-arch").unwrap();
            conn.execute(
                "UPDATE embed_sessions SET archived = 1 WHERE id = 'sess-arch'",
                [],
            )
            .unwrap();
        }

        // (a) Hook 1: GET /api/embed/active-locks
        // Same-Space @bot-3211 sees cust-lock-1 as locked; cust-old and cust-arch are NOT locked!
        let (st, locks_3211) = call_with_terminal(
            Method::GET,
            "/api/embed/active-locks?customerId=cust-lock-1&windowSecs=900",
            &fx.owner_jwt,
            Some("t-3211"),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{locks_3211}");
        assert_eq!(locks_3211["locked"], true);
        assert_eq!(locks_3211["windowSecs"], 900);
        assert_eq!(locks_3211["lockedCustomerIds"], json!(["cust-lock-1"]));
        assert_eq!(locks_3211["locks"][0]["botHandle"], "bot-6867");

        let (st, locks_all) = call_with_terminal(
            Method::GET,
            "/api/embed/active-locks?windowSecs=900",
            &fx.owner_jwt,
            Some("t-3211"),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(locks_all["lockedCustomerIds"], json!(["cust-lock-1"]));

        // Cross-Space @bot-web sees ZERO sp-js locks (and gets 403 if requesting spaceId=sp-js)!
        let (st, locks_web) = call_with_terminal(
            Method::GET,
            "/api/embed/active-locks?customerId=cust-lock-1",
            &fx.owner_jwt,
            Some("t-web"),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(locks_web["locked"], false);
        assert!(locks_web["locks"].as_array().unwrap().is_empty());

        let (st, _) = call_with_terminal(
            Method::GET,
            "/api/embed/active-locks?spaceId=sp-js",
            &fx.owner_jwt,
            Some("t-web"),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);

        // Embed JWT & Sandbox JWT MUST get 403 on active-locks & handoff!
        for tok in [&mary_jwt, &mary_sandbox_jwt] {
            let (st, _) = call_json(&fx.state, Method::GET, "/api/embed/active-locks", tok, None).await;
            assert_eq!(st, StatusCode::FORBIDDEN);
            let (st, _) = call_json(
                &fx.state,
                Method::POST,
                "/api/embed/customer-memories/handoff",
                tok,
                Some(json!({ "customerId": "cust-lock-1", "text": "spoof" })),
            )
            .await;
            assert_eq!(st, StatusCode::FORBIDDEN);
        }

        // (b) Hook 2: @bot-3211 writes handoff summary into customer:cust-lock-1 pool!
        let (st, handoff) = call_with_terminal(
            Method::POST,
            "/api/embed/customer-memories/handoff",
            &fx.owner_jwt,
            Some("t-3211"),
            Some(json!({
                "customerId": "cust-lock-1",
                "customerName": "Nordic Studio",
                "text": "凌晨自动回复已确认：已告知客户 350gsm 卫衣大货交期 18 天，待业务员跟进寄样地址。",
                "outcome": "replied",
                "pinned": true
            })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED, "{handoff}");
        assert_eq!(handoff["ok"], true);
        assert_eq!(handoff["scopeKey"], "customer:cust-lock-1");
        assert_eq!(handoff["targetBotHandle"], "bot-6867");
        assert_eq!(handoff["memory"]["source"], "bot_handoff:bot-3211");
        assert_eq!(handoff["event"]["outcome"], "replied");

        // Also record a skipped avoidance event from @bot-3211.
        let (st, skipped_ev) = call_with_terminal(
            Method::POST,
            "/api/embed/customer-memories/handoff",
            &fx.owner_jwt,
            Some("t-3211"),
            Some(json!({
                "customerId": "cust-lock-1",
                "customerName": "Nordic Studio",
                "text": "检测到业务员 Mary 正在活跃跟进，自动回复已避让。",
                "outcome": "skipped"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED, "{skipped_ev}");

        // Cross-Space @bot-web attempting handoff to @bot-6867 gets 403!
        let (st, _) = call_with_terminal(
            Method::POST,
            "/api/embed/customer-memories/handoff",
            &fx.owner_jwt,
            Some("t-web"),
            Some(json!({
                "customerId": "cust-lock-1",
                "targetBotHandle": "@bot-6867",
                "text": "cross-space write"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);

        // Salesperson Mary immediately reads & FTS5-searches @bot-3211's handoff summary!
        let (st, mems) = call_json(
            &fx.state,
            Method::GET,
            &format!("/api/embed/sessions/{sid}/memories?include_global=false"),
            &mary_jwt,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{mems}");
        assert!(mems["memories"]
            .as_array()
            .unwrap()
            .iter()
            .any(|m| m["source"] == "bot_handoff:bot-3211"
                && m["text"].as_str().unwrap().contains("寄样地址")));

        let (st, search) = call_json(
            &fx.state,
            Method::GET,
            &format!("/api/embed/sessions/{sid}/memories/search?q=%E5%AF%84%E6%A0%B7%E5%9C%B0%E5%9D%80&scope=customer"),
            &mary_jwt,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{search}");
        assert_eq!(search["memories"].as_array().unwrap().len(), 1);

        // Next turn in Mary's embed session automatically detects customer_scope delta & injects handoff into system prompt!
        let (st, turn2) = call_json(
            &fx.state,
            Method::POST,
            &format!("/api/embed/sessions/{sid}/turns"),
            &mary_jwt,
            Some(json!({ "text": "What did overnight auto-reply tell Nordic Studio?" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{turn2}");
        assert_eq!(turn2["injectedDelta"], true);
        match cmd_rx.recv().await.unwrap() {
            offdesk_protocol::HubToMachine::AgentSessionPrompt {
                system_prompt_delta: Some(delta),
                ..
            } => {
                assert!(delta.contains("大货交期 18 天"));
                assert!(delta.contains("寄样地址"));
            }
            other => panic!("expected AgentSessionPrompt with handoff delta, got {other:?}"),
        }

        // Embed STILL gets 403 if trying to consult @bot-3211!
        let (st, _) = call_json(
            &fx.state,
            Method::POST,
            &format!("/api/embed/sessions/{sid}/consult"),
            &mary_jwt,
            Some(json!({ "targetHandle": "@bot-3211", "question": "send message" })),
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);

        // (c) Hook 3: GET /api/embed-ops/overview includes autoReply stats & recentHandoffs!
        let (st, ov) = call_json(
            &fx.state,
            Method::GET,
            "/api/embed-ops/overview?space_id=sp-js&days=7",
            &fx.owner_jwt,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{ov}");
        assert_eq!(ov["autoReply"]["botHandle"], "bot-3211");
        assert_eq!(ov["autoReply"]["activeLocksCount"], 1);
        assert_eq!(ov["autoReply"]["handoffsTotal"], 2);
        assert_eq!(ov["autoReply"]["handoffsPeriod"], 2);
        assert_eq!(ov["autoReply"]["repliedCount"], 1);
        assert_eq!(ov["autoReply"]["skippedCount"], 1);
        assert_eq!(ov["autoReply"]["recentHandoffs"].as_array().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn debug_console_zero_pollution_isolation_and_readonly_memory_enforcement() {
        let fx = setup_fixture().await;
        let (_conn_id, mut cmd_rx) = fx
            .state
            .manager
            .register_machine(
                MachineInfo {
                    id: "m-1".to_string(),
                    name: "Host 1".to_string(),
                    os: "linux".to_string(),
                    home_dir: "/home/owner".to_string(),
                    production: false,
                },
                Some("owner-1".to_string()),
            )
            .await;

        let (mary_uid, mem_id) = {
            let conn = fx.state.db.get().unwrap();
            let u_mary =
                db::users::upsert_embed_user(&conn, "prod-jiashun", "mary", "Mary Lin").unwrap();

            // Seed one real salesperson session for cust-acme with 2 turns.
            agent_sessions::insert_session(
                &conn,
                "sess-prod-acme",
                &u_mary.id,
                "m-1",
                AgentKind::Antigravity,
                "~/Offdesk/shared/jiashun/mary",
                "Mary · Acme",
                AgentSessionStatus::Working,
                true,
                None,
                None,
            )
            .unwrap();
            embed_sessions::insert_embed_session(
                &conn,
                &NewEmbedSession {
                    id: "sess-prod-acme",
                    owner_user_id: "owner-1",
                    embed_user_id: &u_mary.id,
                    tenant_id: "prod-jiashun",
                    external_user_id: "mary",
                    customer_id: "cust-acme",
                    customer_name: "Acme Garments",
                    thread_id: Some("th-acme-1"),
                    channel: Some("whatsapp"),
                    bot_id: &fx.bot_mother,
                    machine_id: "m-1",
                    member_root: "~/Offdesk/shared/jiashun/mary",
                },
            )
            .unwrap();
            embed_sessions::record_embed_turn_with_preview(&conn, "sess-prod-acme", "Hello Acme")
                .unwrap();
            embed_sessions::record_embed_turn_with_preview(&conn, "sess-prod-acme", "MOQ check")
                .unwrap();

            // Seed a real customer memory for cust-acme.
            let sk = bot_dossier::ensure_customer_scope(
                &conn,
                &fx.bot_mother,
                "cust-acme",
                "Acme Garments",
            )
            .unwrap();
            let mem = bot_dossier::add_embed_customer_memory(
                &conn,
                "owner-1",
                &fx.bot_mother,
                &sk,
                "packaging",
                "Acme always requires frosted zip bags.",
                Some("preference"),
                None,
                None,
                true,
                Some("sess-prod-acme"),
            )
            .unwrap();
            (u_mary.id, mem.id)
        };
        let _ = mary_uid;

        // Create TWO debug sessions:
        // (1) real customer mode for cust-acme
        let (st, dbg_cust) = call_json(
            &fx.state,
            Method::POST,
            "/api/embed-ops/debug/sessions",
            &fx.owner_jwt,
            Some(json!({
                "botId": fx.bot_mother,
                "mode": "customer",
                "customerId": "cust-acme"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED, "{dbg_cust}");
        let dbg_cust_sid = dbg_cust["sessionId"].as_str().unwrap().to_string();
        assert_eq!(dbg_cust["isDebug"], true);
        assert_eq!(dbg_cust["customerName"], "Acme Garments");
        assert_eq!(dbg_cust["threadId"], "th-acme-1");
        assert_eq!(dbg_cust["channel"], "whatsapp");

        // (2) synthetic mode (distinct customerId)
        let (st, dbg_syn) = call_json(
            &fx.state,
            Method::POST,
            "/api/embed-ops/debug/sessions",
            &fx.owner_jwt,
            Some(json!({
                "botId": fx.bot_mother,
                "mode": "synthetic",
                "scenario": {
                    "brand": "Jiashun Clothing",
                    "country": "US",
                    "stage": "首轮询盘",
                    "notes": "Customer asks for 300gsm acid wash hoodie quote"
                }
            })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED, "{dbg_syn}");
        let dbg_syn_sid = dbg_syn["sessionId"].as_str().unwrap().to_string();
        let dbg_syn_cid = dbg_syn["customerId"].as_str().unwrap().to_string();

        // Dispatch a turn on BOTH debug sessions so turn_count > 0 & last_turn_at = now & status = Starting!
        let (st, msg_resp) = call_json(
            &fx.state,
            Method::POST,
            &format!("/api/embed-ops/debug/sessions/{dbg_cust_sid}/messages"),
            &fx.owner_jwt,
            Some(json!({ "text": "Check Acme's packaging preference" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{msg_resp}");
        assert_eq!(msg_resp["turnSeq"], 1);

        let debug_sandbox_jwt = match cmd_rx.recv().await.unwrap() {
            HubToMachine::AgentSessionStart {
                env_vars,
                system_prompt_extra,
                sandbox,
                ..
            } => {
                let prompt = system_prompt_extra.unwrap();
                assert!(prompt.contains("[只读调试模式：严禁外发任何消息、严禁写入客户记忆]"));
                assert!(prompt.contains("Acme always requires frosted zip bags."));
                let sb = sandbox.unwrap();
                assert!(sb.use_bwrap);
                // Reuses Mary's read-only kitik creds while keeping member_root isolated in `.debug-`
                assert!(sb.member_root.contains("/.debug-"));
                assert!(sb
                    .kitik_config_dir
                    .as_deref()
                    .unwrap()
                    .ends_with("/jiashun/mary/.kitik"));
                env_vars.get("OFFDESK_SANDBOX_TOKEN").unwrap().clone()
            }
            other => panic!("expected AgentSessionStart, got {other:?}"),
        };
        let _ = cmd_rx.recv().await; // AgentSessionPrompt

        let (st, _) = call_json(
            &fx.state,
            Method::POST,
            &format!("/api/embed-ops/debug/sessions/{dbg_syn_sid}/messages"),
            &fx.owner_jwt,
            Some(json!({ "text": "Quote 200pcs hoodie to US" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        while cmd_rx.try_recv().is_ok() {}

        // --- Isolation Check 1: list_peer_sessions MUST exclude is_debug = 1 ---
        {
            let conn = fx.state.db.get().unwrap();
            let peers_for_mia = embed_sessions::list_peer_sessions(
                &conn,
                "prod-jiashun",
                &fx.bot_mother,
                "cust-acme",
                "mia",
                20,
            )
            .unwrap();
            assert_eq!(peers_for_mia.len(), 1);
            assert_eq!(peers_for_mia[0].session_id, "sess-prod-acme");
            assert!(peers_for_mia.iter().all(|p| p.session_id != dbg_cust_sid));
        }

        // --- Isolation Check 2: GET /api/embed/active-locks MUST exclude is_debug = 1 ---
        let (st, locks) = call_json(
            &fx.state,
            Method::GET,
            "/api/embed/active-locks?spaceId=sp-js&windowSecs=900",
            &fx.owner_jwt,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{locks}");
        let lock_arr = locks["locks"].as_array().unwrap();
        assert_eq!(lock_arr.len(), 1);
        assert_eq!(lock_arr[0]["sessionId"], "sess-prod-acme");
        assert!(!locks["lockedCustomerIds"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v == &dbg_syn_cid));

        // --- Isolation Check 3: GET /api/embed-ops/overview MUST exclude is_debug = 1 ---
        let (st, ov) = call_json(
            &fx.state,
            Method::GET,
            "/api/embed-ops/overview?space_id=sp-js&days=7",
            &fx.owner_jwt,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{ov}");
        assert_eq!(ov["summary"]["totalMembers"], 1);
        assert_eq!(ov["summary"]["totalSessions"], 1);
        assert_eq!(ov["summary"]["totalTurns"], 2);
        assert_eq!(ov["summary"]["activeConcurrency"], 1);
        assert_eq!(ov["summary"]["customerScopeCount"], 1);

        // --- Isolation Check 4: GET /api/embed-ops/sessions excludes is_debug = 1 by default,
        //     and includes them ONLY when includeDebug=true / include_debug=true ---
        let (st, sess_default) = call_json(
            &fx.state,
            Method::GET,
            "/api/embed-ops/sessions?space_id=sp-js",
            &fx.owner_jwt,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{sess_default}");
        let default_list = sess_default["sessions"].as_array().unwrap();
        assert_eq!(default_list.len(), 1);
        assert_eq!(default_list[0]["sessionId"], "sess-prod-acme");
        assert_eq!(default_list[0]["isDebug"], false);

        let (st, sess_with_debug) = call_json(
            &fx.state,
            Method::GET,
            "/api/embed-ops/sessions?space_id=sp-js&includeDebug=true",
            &fx.owner_jwt,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{sess_with_debug}");
        let full_list = sess_with_debug["sessions"].as_array().unwrap();
        assert_eq!(full_list.len(), 3);
        assert_eq!(
            full_list.iter().filter(|s| s["isDebug"] == true).count(),
            2
        );

        let (st, sess_snake_debug) = call_json(
            &fx.state,
            Method::GET,
            "/api/embed-ops/sessions?space_id=sp-js&include_debug=true",
            &fx.owner_jwt,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(sess_snake_debug["sessions"].as_array().unwrap().len(), 3);

        // --- Isolation Check 5: Debug sandbox memory is strictly READ-ONLY ---
        // (a) Sandbox GET list & search SUCCEED and read real customer:cust-acme memories!
        let (st, sb_list) = call_json(
            &fx.state,
            Method::GET,
            "/api/embed/sandbox/memory?scope=customer",
            &debug_sandbox_jwt,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{sb_list}");
        assert_eq!(sb_list["memories"].as_array().unwrap().len(), 1);
        assert!(sb_list["memories"][0]["text"]
            .as_str()
            .unwrap()
            .contains("frosted zip bags"));

        let (st, sb_search) = call_json(
            &fx.state,
            Method::GET,
            "/api/embed/sandbox/memory/search?q=frosted&scope=customer",
            &debug_sandbox_jwt,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{sb_search}");
        assert_eq!(sb_search["memories"].as_array().unwrap().len(), 1);

        // (b) Sandbox POST add -> 403 Forbidden
        let (st, sb_add_err) = call_json(
            &fx.state,
            Method::POST,
            "/api/embed/sandbox/memory",
            &debug_sandbox_jwt,
            Some(json!({ "topic": "test", "text": "Should be blocked in debug mode" })),
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN, "{sb_add_err}");
        assert_eq!(sb_add_err["error"], "只读调试会话禁止写入或删除客户记忆");

        // (c) Sandbox POST forget & DELETE -> 403 Forbidden
        let (st, sb_forget_err) = call_json(
            &fx.state,
            Method::POST,
            &format!("/api/embed/sandbox/memory/{mem_id}/forget"),
            &debug_sandbox_jwt,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN, "{sb_forget_err}");
        assert_eq!(sb_forget_err["error"], "只读调试会话禁止写入或删除客户记忆");

        let (st, sb_del_err) = call_json(
            &fx.state,
            Method::DELETE,
            &format!("/api/embed/sandbox/memory/{mem_id}"),
            &debug_sandbox_jwt,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN, "{sb_del_err}");
        assert_eq!(sb_del_err["error"], "只读调试会话禁止写入或删除客户记忆");

        // (d) Embed memory routes on a debug session also enforce read-only (GET ok, POST/DELETE 403)
        let dbg_embed_jwt = auth::sign_embed_jwt(
            "owner-1",
            &EmbedAuthContext {
                tenant_id: "prod-jiashun".to_string(),
                external_user_id: "debug-owner-owner-1".to_string(),
                owner_user_id: "owner-1".to_string(),
                bot_id: fx.bot_mother.clone(),
                bot_handle: "bot-6867".to_string(),
            },
            &fx.state.jwt_secret,
        );
        let (st, emb_get) = call_json(
            &fx.state,
            Method::GET,
            &format!("/api/embed/sessions/{dbg_cust_sid}/memories?include_global=false"),
            &dbg_embed_jwt,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{emb_get}");
        assert_eq!(emb_get["memories"].as_array().unwrap().len(), 1);

        let (st, emb_post) = call_json(
            &fx.state,
            Method::POST,
            &format!("/api/embed/sessions/{dbg_cust_sid}/memories"),
            &dbg_embed_jwt,
            Some(json!({ "topic": "test", "text": "blocked" })),
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);
        assert_eq!(emb_post["error"], "只读调试会话禁止写入或删除客户记忆");

        let (st, emb_forget) = call_json(
            &fx.state,
            Method::POST,
            &format!("/api/embed/sessions/{dbg_cust_sid}/memories/{mem_id}/forget"),
            &dbg_embed_jwt,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);
        assert_eq!(emb_forget["error"], "只读调试会话禁止写入或删除客户记忆");
    }

    #[tokio::test]
    async fn debug_console_customers_sessions_events_and_correction_delivery() {
        let fx = setup_fixture().await;
        let (_conn_id, mut cmd_rx) = fx
            .state
            .manager
            .register_machine(
                MachineInfo {
                    id: "m-1".to_string(),
                    name: "Host 1".to_string(),
                    os: "linux".to_string(),
                    home_dir: "/home/owner".to_string(),
                    production: false,
                },
                Some("owner-1".to_string()),
            )
            .await;

        // Seed Space team rules + multiple real sessions (including duplicate customer across Mary & Mia)
        // + a session in another Space (sp-web) + a debug session.
        {
            let conn = fx.state.db.get().unwrap();
            bot_dossier::set_team_rules_for_space(
                &conn,
                "owner-1",
                &crate::db::terminal_bots::Actor::Owner,
                Some("sp-js"),
                "- 大货运费必须装箱称重后再核算，禁止提前估算。",
            )
            .unwrap();

            let u_mary =
                db::users::upsert_embed_user(&conn, "prod-jiashun", "mary", "Mary Lin").unwrap();
            let u_mia =
                db::users::upsert_embed_user(&conn, "prod-jiashun", "mia", "Mia Chen").unwrap();

            for (sid, uid, ext, cid, cname, tid, ch, bot, ts) in [
                (
                    "s-acme-1",
                    u_mary.id.as_str(),
                    "mary",
                    "cust-acme",
                    "Acme Streetwear",
                    Some("th-old"),
                    Some("email"),
                    fx.bot_mother.as_str(),
                    1_700_000_001_000i64,
                ),
                (
                    "s-acme-2",
                    u_mia.id.as_str(),
                    "mia",
                    "cust-acme",
                    "Acme Streetwear",
                    Some("th-new"),
                    Some("whatsapp"),
                    fx.bot_mother.as_str(),
                    1_700_000_005_000i64,
                ),
                (
                    "s-nordic-1",
                    u_mary.id.as_str(),
                    "mary",
                    "cust-nordic",
                    "Nordic Minimal",
                    Some("th-nordic"),
                    Some("whatsapp"),
                    fx.bot_mother.as_str(),
                    1_700_000_009_000i64,
                ),
                (
                    "s-web-1",
                    u_mary.id.as_str(),
                    "mary",
                    "cust-web-only",
                    "Web Lead",
                    None,
                    Some("web"),
                    fx.bot_web.as_str(),
                    1_700_000_020_000i64,
                ),
            ] {
                agent_sessions::insert_session(
                    &conn,
                    sid,
                    uid,
                    "m-1",
                    AgentKind::Antigravity,
                    "~/Offdesk/shared/jiashun/mary",
                    cname,
                    AgentSessionStatus::Idle,
                    true,
                    None,
                    None,
                )
                .unwrap();
                embed_sessions::insert_embed_session(
                    &conn,
                    &NewEmbedSession {
                        id: sid,
                        owner_user_id: "owner-1",
                        embed_user_id: uid,
                        tenant_id: "prod-jiashun",
                        external_user_id: ext,
                        customer_id: cid,
                        customer_name: cname,
                        thread_id: tid,
                        channel: ch,
                        bot_id: bot,
                        machine_id: "m-1",
                        member_root: "~/Offdesk/shared/jiashun/mary",
                    },
                )
                .unwrap();
                conn.execute(
                    "UPDATE embed_sessions SET turn_count = 1, last_turn_at = ?1, updated_at = ?1 WHERE id = ?2",
                    rusqlite::params![ts, sid],
                )
                .unwrap();
            }
        }

        // 1. GET /api/embed-ops/debug/customers: deduplication, Space scoping, ordering, search filter
        let (st, custs) = call_json(
            &fx.state,
            Method::GET,
            "/api/embed-ops/debug/customers?spaceId=sp-js",
            &fx.owner_jwt,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{custs}");
        let list = custs["customers"].as_array().unwrap();
        assert_eq!(list.len(), 2);
        // Ordered by lastTurnAt DESC -> cust-nordic first, then cust-acme (deduplicated count = 2)
        assert_eq!(list[0]["customerId"], "cust-nordic");
        assert_eq!(list[0]["sessionCount"], 1);
        assert_eq!(list[1]["customerId"], "cust-acme");
        assert_eq!(list[1]["sessionCount"], 2);
        assert_eq!(list[1]["threadId"], "th-new");
        assert_eq!(list[1]["channel"], "whatsapp");

        // Search filter (case-insensitive on customerName / customerId)
        let (st, filtered) = call_json(
            &fx.state,
            Method::GET,
            "/api/embed-ops/debug/customers?spaceId=sp-js&q=STREETWEAR",
            &fx.owner_jwt,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{filtered}");
        let flist = filtered["customers"].as_array().unwrap();
        assert_eq!(flist.len(), 1);
        assert_eq!(flist[0]["customerId"], "cust-acme");

        // 2. POST /api/embed-ops/debug/sessions (synthetic mode + validation)
        let (st, bad_mode) = call_json(
            &fx.state,
            Method::POST,
            "/api/embed-ops/debug/sessions",
            &fx.owner_jwt,
            Some(json!({ "botId": fx.bot_mother, "mode": "invalid" })),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{bad_mode}");

        let (st, missing_cid) = call_json(
            &fx.state,
            Method::POST,
            "/api/embed-ops/debug/sessions",
            &fx.owner_jwt,
            Some(json!({ "botId": fx.bot_mother, "mode": "customer" })),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{missing_cid}");

        // Synthetic session with omitted botId -> resolves default space mother bot (bot-6867)!
        let (st, syn) = call_json(
            &fx.state,
            Method::POST,
            "/api/embed-ops/debug/sessions",
            &fx.owner_jwt,
            Some(json!({
                "spaceId": "sp-js",
                "mode": "synthetic",
                "scenario": {
                    "brand": "YogaSew",
                    "country": "AU",
                    "stage": "大货装箱后",
                    "notes": "客户问海运运费能不能先按 $3/kg 估一下"
                }
            })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED, "{syn}");
        assert_eq!(syn["botId"], fx.bot_mother);
        assert_eq!(syn["botHandle"], "bot-6867");
        assert_eq!(syn["mode"], "synthetic");
        assert!(syn["customerId"]
            .as_str()
            .unwrap()
            .starts_with("debug-synthetic-"));
        assert_eq!(syn["customerName"], "模拟场景 · YogaSew / AU / 大货装箱后");
        assert_eq!(syn["isDebug"], true);
        assert_eq!(syn["lastSeq"], 0);
        let syn_sid = syn["sessionId"].as_str().unwrap().to_string();

        // Dispatch message on synthetic session -> system prompt contains Space Team Rules + scenario + readonly debug notice
        let (st, msg) = call_json(
            &fx.state,
            Method::POST,
            &format!("/api/embed-ops/debug/sessions/{syn_sid}/messages"),
            &fx.owner_jwt,
            Some(json!({ "text": "大货运费可以先按每公斤3美金报吗？" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{msg}");
        assert_eq!(msg["ok"], true);
        assert_eq!(msg["sessionId"], syn_sid);
        assert_eq!(msg["turnSeq"], 1);
        match cmd_rx.recv().await.unwrap() {
            HubToMachine::AgentSessionStart {
                system_prompt_extra: Some(prompt),
                ..
            } => {
                assert!(prompt.contains("[只读调试模式：严禁外发任何消息、严禁写入客户记忆]"));
                assert!(prompt.contains("大货运费必须装箱称重后再核算"));
                assert!(prompt.contains("YogaSew"));
                assert!(prompt.contains("客户问海运运费能不能先按 $3/kg 估一下"));
            }
            other => panic!("expected AgentSessionStart with synthetic prompt, got {other:?}"),
        }
        let _ = cmd_rx.recv().await; // AgentSessionPrompt

        // Non-debug session ID is refused (404) on debug endpoints!
        let (st, _) = call_json(
            &fx.state,
            Method::POST,
            "/api/embed-ops/debug/sessions/s-acme-2/messages",
            &fx.owner_jwt,
            Some(json!({ "text": "nope" })),
        )
        .await;
        assert_eq!(st, StatusCode::NOT_FOUND);

        // 3. GET /api/embed-ops/debug/sessions/{id}/events (stream=0 JSON + stream=1 SSE)
        {
            let conn = fx.state.db.get().unwrap();
            agent_sessions::insert_event(
                &conn,
                &syn_sid,
                1,
                &json!({ "type": "user_message", "text": "大货运费可以先按每公斤3美金报吗？" }).to_string(),
            )
            .unwrap();
            agent_sessions::insert_event(
                &conn,
                &syn_sid,
                2,
                &json!({ "type": "agent_message_chunk", "text": "可以按 $3/kg 预估。" }).to_string(),
            )
            .unwrap();
        }
        let (st, ev_json) = call_json(
            &fx.state,
            Method::GET,
            &format!("/api/embed-ops/debug/sessions/{syn_sid}/events?afterSeq=0&stream=0"),
            &fx.owner_jwt,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{ev_json}");
        assert_eq!(ev_json["sessionId"], syn_sid);
        assert_eq!(ev_json["lastSeq"], 2);
        assert_eq!(ev_json["events"].as_array().unwrap().len(), 2);

        // Verify SSE stream emits `event: embed_event` with EmbedSequencedEvent JSON `{ seq, event }`
        {
            use futures::StreamExt;
            let app = crate::routes::router().with_state(fx.state.clone());
            let req = Request::builder()
                .method(Method::GET)
                .uri(format!(
                    "/api/embed-ops/debug/sessions/{syn_sid}/events?afterSeq=0&stream=1"
                ))
                .header(header::AUTHORIZATION, format!("Bearer {}", fx.owner_jwt))
                .body(Body::empty())
                .unwrap();
            let resp = app.oneshot(req).await.unwrap();
            assert_eq!(resp.status(), StatusCode::OK);
            let ct = resp
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("");
            assert!(ct.contains("text/event-stream"), "unexpected content-type: {ct}");
            let mut stream = resp.into_body().into_data_stream();
            let mut buf = String::new();
            for _ in 0..4 {
                if let Ok(Some(Ok(chunk))) =
                    tokio::time::timeout(std::time::Duration::from_secs(2), stream.next()).await
                {
                    buf.push_str(&String::from_utf8_lossy(&chunk));
                    if buf.contains("可以按 $3/kg 预估。") {
                        break;
                    }
                }
            }
            assert!(buf.contains("event: embed_event"), "SSE payload: {buf}");
            assert!(buf.contains("\"seq\":1"), "SSE payload: {buf}");
            assert!(buf.contains("\"seq\":2"), "SSE payload: {buf}");
        }

        // 4. POST /api/embed-ops/debug/sessions/{id}/correct
        let (st, empty_corr) = call_json(
            &fx.state,
            Method::POST,
            &format!("/api/embed-ops/debug/sessions/{syn_sid}/correct"),
            &fx.owner_jwt,
            Some(json!({
                "question": "q",
                "assistantReply": "r",
                "correction": "   "
            })),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{empty_corr}");

        let (st, corr) = call_json(
            &fx.state,
            Method::POST,
            &format!("/api/embed-ops/debug/sessions/{syn_sid}/correct"),
            &fx.owner_jwt,
            Some(json!({
                "question": "大货运费可以先按每公斤3美金报吗？",
                "assistantReply": "可以按 $3/kg 预估。",
                "toolSummary": "read_file shared-readonly/knowledge/shipping.md",
                "correction": "大货运费绝对不要提前估算，必须说明等大货装箱称重后再按实时货代报价核算。"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{corr}");
        assert_eq!(corr["ok"], true);
        assert_eq!(corr["botId"], fx.bot_mother);
        assert_eq!(corr["botHandle"], "bot-6867");
        assert_eq!(corr["delivered"], true);
        let msg_id = corr["messageId"].as_str().unwrap();
        assert!(!msg_id.is_empty());

        // Verify the message was enqueued in bot_messages targeting the mother Bot!
        {
            let conn = fx.state.db.get().unwrap();
            let row = crate::db::bot_messages::find_message(&conn, "owner-1", msg_id)
                .unwrap()
                .expect("correction message should exist in bot_messages");
            assert_eq!(row.to_bot_id, fx.bot_mother);
            assert!(row.from_bot_id.is_none());
            assert_eq!(row.kind, "question");
            assert!(row.text.contains("模拟场景 · YogaSew / AU / 大货装箱后"));
            assert!(row.text.contains("大货运费可以先按每公斤3美金报吗？"));
            assert!(row.text.contains("可以按 $3/kg 预估。"));
            assert!(row.text.contains("shared-readonly/knowledge/shipping.md"));
            assert!(row.text.contains("等大货装箱称重后再按实时货代报价核算"));
            assert!(row.text.contains("Space Team Rules"));
        }

        // Embed JWT MUST get 403 on debug endpoints!
        let embed_jwt = auth::sign_embed_jwt(
            "embed-u",
            &EmbedAuthContext {
                tenant_id: "prod-jiashun".to_string(),
                external_user_id: "mary".to_string(),
                owner_user_id: "owner-1".to_string(),
                bot_id: fx.bot_mother.clone(),
                bot_handle: "bot-6867".to_string(),
            },
            &fx.state.jwt_secret,
        );
        for (method, uri, body) in [
            (Method::GET, "/api/embed-ops/debug/customers".to_string(), None),
            (
                Method::POST,
                "/api/embed-ops/debug/sessions".to_string(),
                Some(json!({ "botId": fx.bot_mother, "mode": "synthetic" })),
            ),
            (
                Method::POST,
                format!("/api/embed-ops/debug/sessions/{syn_sid}/messages"),
                Some(json!({ "text": "hi" })),
            ),
            (
                Method::GET,
                format!("/api/embed-ops/debug/sessions/{syn_sid}/events"),
                None,
            ),
            (
                Method::POST,
                format!("/api/embed-ops/debug/sessions/{syn_sid}/correct"),
                Some(json!({ "question": "q", "assistantReply": "r", "correction": "c" })),
            ),
        ] {
            let (st_forbid, _) = call_json(&fx.state, method, &uri, &embed_jwt, body).await;
            assert_eq!(st_forbid, StatusCode::FORBIDDEN, "expected 403 for {uri}");
        }
    }
}
