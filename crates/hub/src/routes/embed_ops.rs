//! Owner-only Embed Ops Dashboard & Knowledge Gaps API (`/api/embed-ops/*`).
//!
//! Gives the Space owner full operational visibility over embed salespersons,
//! real-time concurrency, read-only consultation whitelist, aggregated knowledge
//! gaps (`~/Offdesk/shared/<tenant>/<uid>/gaps/knowledge-gaps.jsonl`), one-click
//! promotion to work items / Bot rules / Space `team_rules`, session quality review
//! transcripts (with consultations + customer Memory v2), and customer revocation.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::PathBuf;

use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::Json,
    routing::{get, post},
    Router,
};
use base64::Engine as _;
use chrono::{TimeZone, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::embed::{
    self, consult_denylist_handles, default_consult_whitelist_handles, is_handle_denylisted,
    EmbedConsultationDto,
};
use super::terminal_bots::actor_from_headers;
use crate::auth::{self, AuthUser};
use crate::db;
use crate::db::agent_sessions;
use crate::db::bot_dossier::{self, MemoryRow};
use crate::db::bot_work_items::{self, NewItem};
use crate::db::embed_sessions::{
    self, EmbedAutoReplyEventRow, EmbedGapActionRow, NewEmbedAutoReplyEvent,
};
use crate::db::terminal_bots::{self, Actor, BotError, SpaceScope, TerminalBotRow};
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
                 WHERE es.owner_user_id = ?1",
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
                 WHERE owner_user_id = ?1",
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
                         WHERE owner_user_id = ?1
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
    space_id: Option<String>,
    member: Option<String>,
    customer: Option<String>,
    limit: Option<usize>,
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
        last_user_preview,
        last_assistant_preview,
    })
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

    let mut stmt = conn
        .prepare(
            "SELECT es.id, es.tenant_id, es.external_user_id,
                    COALESCE(u.display_name, es.external_user_id),
                    es.customer_id, es.customer_name, es.thread_id, es.channel,
                    es.bot_id, COALESCE(b.handle, ''), COALESCE(b.name, ''),
                    COALESCE(a.status, 'disconnected'), es.turn_count,
                    (SELECT COUNT(*) FROM embed_consultations c WHERE c.session_id = es.id),
                    es.last_dossier_version, es.created_at, es.updated_at, es.last_turn_at,
                    b.space_id
             FROM embed_sessions es
             LEFT JOIN terminal_bots b ON b.id = es.bot_id
             LEFT JOIN agent_sessions a ON a.id = es.id
             LEFT JOIN users u ON u.id = es.embed_user_id
             WHERE es.owner_user_id = ?1
               AND (?2 IS NULL OR b.space_id = ?2)
             ORDER BY COALESCE(es.last_turn_at, es.updated_at) DESC, es.created_at DESC",
        )
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;

    let raw_rows = stmt
        .query_map(params![auth_user.user_id, space_id], |r| {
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
                    es.last_dossier_version, es.created_at, es.updated_at, es.last_turn_at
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
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::body::{to_bytes, Body};
    use axum::http::{header, Method, Request, StatusCode};
    use offdesk_protocol::{AgentKind, AgentSessionStatus, MachineInfo};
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
}
