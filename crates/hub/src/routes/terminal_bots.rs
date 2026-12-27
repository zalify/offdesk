//! Terminal Bots and their work-item ledger.
//!
//! Actor model: requests from the CLI inside a terminal carry that terminal's id in the
//! `X-Offdesk-Terminal-Id` header. If it belongs to a non-archived Bot of the caller, the
//! request acts as that Bot; any other terminal id on an item/comment write is a 400
//! `not a bot terminal`. Only requests without the header (the UI) act as the owner;
//! there is no override, so an agent in a Bot terminal cannot impersonate the owner.
//!
//! Spaces: a NULL `space_id` is the Default Space. List routes take `space_id=<id>`
//! (that Space only, must be the caller's), `unscoped=true` (Default only), or neither
//! (all). `PATCH /api/terminal-bots/{id}` moves a Bot with `"space_id": "<id>"`, or to
//! Default with `"space_id": null` (a blank string means Default too); omit to keep it.
//!
//! Scope: these routes are not listed in `auth::scoped_route`, so (like the legacy bot
//! routes) they are reachable with full access only, never with a scoped API token.

use std::collections::{HashMap, HashSet};

use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::Json,
    routing::{get, patch, post, put},
    Router,
};
use serde::{Deserialize, Serialize};

use crate::auth::AuthUser;
use crate::db::bot_work_items::{
    self, ItemExtra, ItemFilter, ItemPatch, NewItem, ReviewInput, WorkItemEvent, WorkItemView, DEFAULT_STALE_DAYS,
};
use crate::db::terminal_bots::{
    self, Actor, AdoptRequest, BotError, BotPatch, LiveTerminal, SpaceScope, TerminalBotRow,
    TerminalBotView, TERMINAL_ID_HEADER,
};
use crate::db::bot_item_cloud::{self, FirstOn};
use crate::db::hot_cache;
use crate::db::now_ms;
use crate::db::todo_items;
use crate::AppState;

pub(super) type ApiErr = (StatusCode, Json<serde_json::Value>);

pub(super) fn err_resp(status: StatusCode, msg: impl Into<String>) -> ApiErr {
    (status, Json(serde_json::json!({ "error": msg.into() })))
}

pub(super) fn bot_err(e: BotError) -> ApiErr {
    match e {
        BotError::Invalid(m) => err_resp(StatusCode::BAD_REQUEST, m),
        BotError::Forbidden(m) => err_resp(StatusCode::FORBIDDEN, m),
        BotError::NotFound(m) => err_resp(StatusCode::NOT_FOUND, m),
        BotError::Conflict(m) => err_resp(StatusCode::CONFLICT, m),
        BotError::Db(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")),
    }
}

pub(super) fn db_err(e: impl std::fmt::Display) -> ApiErr {
    err_resp(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}"))
}

pub(super) async fn db_blocking<T, F>(state: &AppState, f: F) -> Result<T, ApiErr>
where
    T: Send + 'static,
    F: FnOnce(&rusqlite::Connection) -> Result<T, ApiErr> + Send + 'static,
{
    let pool = state.db.clone();
    tokio::task::spawn_blocking(move || {
        let conn = pool.get().map_err(db_err)?;
        f(&conn)
    })
    .await
    .map_err(|e| db_err(format!("blocking task failed: {e}")))?
}

fn check_owner(
    conn: &rusqlite::Connection,
    user_id: &str,
    headers: &HeaderMap,
    denied: &str,
) -> Result<(), ApiErr> {
    // Only an adopted Bot terminal is blocked; an unadopted plain terminal opened by the
    // authenticated owner (which still carries `X-Offdesk-Terminal-Id`) is the owner.
    if let Some(tid) = header_str(headers, TERMINAL_ID_HEADER)
        .map(str::trim)
        .filter(|t| !t.is_empty())
    {
        if terminal_bots::find_bot_for_terminal(conn, user_id, tid)
            .map_err(db_err)?
            .is_some()
        {
            return Err(err_resp(StatusCode::FORBIDDEN, denied));
        }
    }
    Ok(())
}

fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|v| v.to_str().ok())
}

pub(super) fn actor_from_headers(
    conn: &rusqlite::Connection,
    user_id: &str,
    headers: &HeaderMap,
) -> Result<Actor, ApiErr> {
    terminal_bots::resolve_actor(conn, user_id, header_str(headers, TERMINAL_ID_HEADER))
        .map_err(bot_err)
}

/// A Bot touching one of its items from a terminal puts that terminal on the item: what
/// the agent reports there afterwards (`offdesk run progress`, `offdesk report`) is
/// written into the item's log. Best effort: a failed link never fails the request.
pub(super) fn link_terminal_to_item(
    conn: &rusqlite::Connection,
    actor: &Actor,
    headers: &HeaderMap,
    item: &bot_work_items::WorkItemRow,
) {
    let terminal = header_str(headers, TERMINAL_ID_HEADER);
    if let Err(e) = crate::db::bot_item_progress::link_if_bot(conn, actor, terminal, item, now_ms()) {
        tracing::warn!("could not link terminal to work item {}: {e}", item.id);
    }
}

// --- bots ---------------------------------------------------------------------------------

#[derive(Deserialize)]
struct AdoptBody {
    terminal_id: String,
    name: String,
    #[serde(default)]
    role: Option<String>,
    #[serde(default)]
    handle: Option<String>,
    #[serde(default)]
    group: Option<String>,
    #[serde(default)]
    space_id: Option<String>,
    /// Make it the Space's manager. Owner only (no terminal-id header).
    #[serde(default)]
    is_manager: bool,
}

/// Live state of the user's terminals, keyed by id, for the Bot list.
async fn live_terminals(state: &AppState, user_id: &str) -> HashMap<String, LiveTerminal> {
    state
        .manager
        .list_terminals_for_user(user_id, None)
        .await
        .into_iter()
        .map(|t| (t.id, LiveTerminal { title: t.title, cwd: t.cwd, reachable: t.reachable, machine_id: t.machine_id }))
        .collect()
}

/// Ids of the user's machines that are connected now.
async fn online_machines(state: &AppState, user_id: &str) -> HashSet<String> {
    state.manager.list_machines_for_user(user_id).await.into_iter().map(|m| m.id).collect()
}

async fn adopt_bot(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Json(body): Json<AdoptBody>,
) -> Result<(StatusCode, Json<TerminalBotView>), ApiErr> {
    let user_id = auth_user.user_id.clone();
    let bot = db_blocking(&state, move |conn| {
        // A plain (non-Bot) terminal may promote *itself* into a regular Agent when asked by
        // the user (e.g. via `promote_to_agent` MCP tool or `offdesk bot adopt`), but may never
        // appoint itself as a Space manager or adopt a different terminal.
        let caller_terminal = header_str(&headers, TERMINAL_ID_HEADER)
            .map(str::trim)
            .filter(|t| !t.is_empty());
        let is_self_promote = match caller_terminal {
            Some(tid) if tid == body.terminal_id.trim() => {
                terminal_bots::find_bot_for_terminal(conn, &user_id, tid)
                    .map_err(db_err)?
                    .is_none()
            }
            _ => false,
        };

        let space_id = if is_self_promote {
            if body.is_manager {
                return Err(err_resp(
                    StatusCode::FORBIDDEN,
                    "a terminal cannot promote itself as a Space manager",
                ));
            }
            body.space_id.clone()
        } else {
            // Only the user (UI, no terminal id) may appoint a manager; a Bot actor gets 403
            // and any other terminal id is `not a bot terminal`.
            let actor = actor_from_headers(conn, &user_id, &headers)?;
            if body.is_manager {
                terminal_bots::check_manager_actor(&actor).map_err(bot_err)?;
            }
            // A Bot adopts only as its Space's manager (it just started a worker), into that Space.
            match &actor {
                Actor::Bot(id) => terminal_bots::check_spawn_actor(
                    conn,
                    &user_id,
                    id,
                    body.space_id.as_deref(),
                )
                .map_err(bot_err)?,
                _ => body.space_id.clone(),
            }
        };
        let bot = terminal_bots::adopt_terminal(
            conn,
            &user_id,
            &AdoptRequest {
                terminal_id: &body.terminal_id,
                name: &body.name,
                role: body.role.as_deref(),
                handle: body.handle.as_deref(),
                space_id: space_id.as_deref(),
                is_manager: body.is_manager,
            },
        )
        .map_err(bot_err)?;
        if let Some(ref group) = body.group {
            terminal_bots::update_bot(
                conn,
                &user_id,
                &bot.id,
                &BotPatch {
                    group: Some(Some(group.as_str())),
                    ..Default::default()
                },
            )
            .map_err(bot_err)
        } else {
            Ok(bot)
        }
    })
    .await?;
    hot_cache::invalidate_terminal_bots(&state, &auth_user.user_id);
    state.manager.send_event(
        Some(auth_user.user_id.clone()),
        offdesk_protocol::BrowserEvent::TerminalBotsChanged {
            bot_id: bot.id.clone(),
            action: "created".to_string(),
        },
    );
    let view = view_one(&state, &auth_user.user_id, bot).await?;
    Ok((StatusCode::CREATED, Json(view)))
}

/// Stamp live `sleep_state` onto every `BotSessionLink` (including transient
/// in-memory `waking` / `hibernating` states for Bot sub-sessions after
/// `TerminalWoke` clears `hibernated_at` in SQLite).
fn overlay_session_sleep_states(state: &AppState, views: &mut [TerminalBotView]) {
    for view in views {
        for session in &mut view.sessions {
            session.sleep_state = Some(if !view.bot.terminal_id.is_empty() && session.terminal_id == view.bot.terminal_id {
                view.bot.sleep_state
            } else if let Some(transient) = state
                .manager
                .sub_session_transient_sleep_state(&session.terminal_id)
            {
                transient
            } else if session.hibernated_at.is_some() {
                offdesk_protocol::BotSleepState::Hibernated
            } else {
                offdesk_protocol::BotSleepState::Active
            });
        }
    }
}

/// One Bot with its live state.
pub(super) async fn view_one(state: &AppState, user_id: &str, bot: TerminalBotRow) -> Result<TerminalBotView, ApiErr> {
    let live = live_terminals(state, user_id).await;
    let online = online_machines(state, user_id).await;
    let uid = user_id.to_string();
    let mut views = db_blocking(state, move |conn| {
        terminal_bots::bot_views(conn, &uid, vec![bot], &live, &online).map_err(db_err)
    })
    .await?;
    overlay_session_sleep_states(state, &mut views);
    views.pop().ok_or_else(|| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "bot view missing"))
}

#[derive(Deserialize)]
struct SpaceQuery {
    space_id: Option<String>,
    #[serde(default)]
    unscoped: bool,
}

/// Tells a missing field (keep) from an explicit `null` (Default Space).
fn double_option<'de, D>(d: D) -> Result<Option<Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Option::<String>::deserialize(d).map(Some)
}

/// Tells a missing field (keep) from an explicit `null` (clear per-Bot idle TTL override).
fn double_option_i64<'de, D>(d: D) -> Result<Option<Option<i64>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Option::<i64>::deserialize(d).map(Some)
}

async fn list_bots(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Query(query): Query<SpaceQuery>,
) -> Result<Json<Vec<TerminalBotView>>, ApiErr> {
    let scope_key = {
        let scope =
            SpaceScope::from_query(query.space_id.as_deref(), query.unscoped).map_err(bot_err)?;
        hot_cache::bot_scope_key(scope)
    };
    let (owned_bots, shared_bots) = {
        let user_id = auth_user.user_id.clone();
        let cached_owned = hot_cache::get_terminal_bots(&state, &auth_user.user_id, &scope_key);
        let q_space = query.space_id.clone();
        let q_unscoped = query.unscoped;
        let (owned, shared) = db_blocking(&state, move |conn| {
            let scope =
                SpaceScope::from_query(q_space.as_deref(), q_unscoped).map_err(bot_err)?;
            let shared =
                terminal_bots::list_shared_bots_for_user(conn, &user_id, scope).map_err(db_err)?;
            let owned = match cached_owned {
                Some(bots) => bots,
                None => match terminal_bots::list_bots(conn, &user_id, scope) {
                    Ok(bots) => bots,
                    Err(BotError::NotFound(_)) => {
                        // When `space_id` is a joined Space (not owned by caller),
                        // verify membership before returning empty owned list.
                        if let SpaceScope::Space(sid) = scope {
                            if crate::db::space_members::resolve_space_access(conn, &user_id, sid)
                                .map_err(db_err)?
                                .is_some()
                            {
                                Vec::new()
                            } else {
                                return Err(bot_err(BotError::NotFound("space not found".into())));
                            }
                        } else {
                            Vec::new()
                        }
                    }
                    Err(e) => return Err(bot_err(e)),
                },
            };
            Ok((owned, shared))
        })
        .await?;
        hot_cache::put_terminal_bots(&state, &auth_user.user_id, scope_key, owned.clone());
        (owned, shared)
    };
    // Bots without a recent preview are read in the background; the list never waits
    crate::bot_previews::refresh_stale_in_background(&state.manager);
    if owned_bots.is_empty() && shared_bots.is_empty() {
        return Ok(Json(Vec::new()));
    }

    let mut all_views = Vec::with_capacity(owned_bots.len() + shared_bots.len());
    if !owned_bots.is_empty() {
        let live = live_terminals(&state, &auth_user.user_id).await;
        let online = online_machines(&state, &auth_user.user_id).await;
        let user_id = auth_user.user_id.clone();
        let mut views = db_blocking(&state, move |conn| {
            terminal_bots::bot_views(conn, &user_id, owned_bots, &live, &online).map_err(db_err)
        })
        .await?;
        overlay_session_sleep_states(&state, &mut views);
        all_views.extend(views);
    }

    if !shared_bots.is_empty() {
        let mut by_owner: std::collections::BTreeMap<String, Vec<TerminalBotRow>> =
            std::collections::BTreeMap::new();
        for bot in shared_bots {
            by_owner.entry(bot.user_id.clone()).or_default().push(bot);
        }
        for (owner_id, bots) in by_owner {
            let live = live_terminals(&state, &owner_id).await;
            let online = online_machines(&state, &owner_id).await;
            let oid = owner_id.clone();
            let mut views = db_blocking(&state, move |conn| {
                terminal_bots::bot_views(conn, &oid, bots, &live, &online).map_err(db_err)
            })
            .await?;
            overlay_session_sleep_states(&state, &mut views);
            for view in &mut views {
                view.shared_role = Some(crate::db::space_members::ROLE_MEMBER.to_string());
            }
            all_views.extend(views);
        }
    }
    Ok(Json(all_views))
}

#[derive(Deserialize)]
struct SayBody {
    text: String,
}

#[derive(Serialize)]
struct SayResponse {
    queued: bool,
    message_id: String,
}

/// The owner (or an invited Space Member) talks to a Bot: the same guarded line as the
/// dispatcher's (`[Offdesk] 用户：…`), with `[来自: 名字]` attribution in shared Spaces.
async fn say_to_bot(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<SayBody>,
) -> Result<Json<SayResponse>, ApiErr> {
    let caller_id = auth_user.user_id.clone();
    let bot_id = id.clone();
    let text = super::dispatcher::clean_message(&body.text)
        .map_err(|m| err_resp(StatusCode::BAD_REQUEST, m))?;
    let (owner_id, attributed_text) = db_blocking(&state, move |conn| {
        check_owner(conn, &caller_id, &headers, "仅限用户本人对 Bot 说话")?;
        let bot = terminal_bots::find_bot_by_id(conn, &bot_id)
            .map_err(db_err)?
            .filter(|b| b.archived_at.is_none())
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Bot not found"))?;
        let is_owner = if bot.user_id == caller_id {
            true
        } else if let Some(ref sid) = bot.space_id {
            crate::db::space_members::resolve_space_access(conn, &caller_id, sid)
                .map_err(db_err)?
                .is_some()
        } else {
            false
        };
        if bot.user_id != caller_id && !is_owner {
            return Err(err_resp(StatusCode::NOT_FOUND, "Bot not found"));
        }
        let caller_is_owner = bot.user_id == caller_id;
        let formatted = crate::db::space_members::format_shared_space_message(
            conn,
            &caller_id,
            bot.space_id.as_deref(),
            caller_is_owner,
            &text,
        );
        Ok((bot.user_id, formatted))
    })
    .await?;
    match super::dispatcher::queue_owner_line(&state, &owner_id, &id, &attributed_text).await? {
        Some(message_id) => {
            hot_cache::invalidate_terminal_bots(&state, &owner_id);
            Ok(Json(SayResponse { queued: true, message_id }))
        }
        None => Err(err_resp(StatusCode::NOT_FOUND, "Bot not found")),
    }
}

/// The owner (or an invited Space Member) has looked at a Bot's conversation:
/// clears its unread mark for that user's devices.
async fn mark_bot_seen(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let seen_at = db_blocking(&state, move |conn| {
        check_owner(conn, &user_id, &headers, "仅限用户本人标记已读")?;
        crate::db::space_members::resolve_bot_space_owner(conn, &user_id, &id)
            .map_err(db_err)?
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Bot not found"))?;
        crate::db::bot_previews::mark_seen(conn, &user_id, &id, now_ms()).map_err(db_err)
    })
    .await?;
    hot_cache::invalidate_terminal_bots(&state, &auth_user.user_id);
    Ok(Json(serde_json::json!({ "seen_at": seen_at })))
}

const AGENT_AVATARS_SETTING_KEY: &str = "agent.avatars";
const MAX_BOT_AVATAR_IMAGE_DATA_URL_BYTES: usize = 700 * 1024;
const BUILTIN_AGENT_AVATAR_IDS: &[&str] = &[
    "product", "dev", "design", "growth", "support", "writing", "data", "qa", "ops", "security",
    "finance", "legal", "translate", "research", "schedule", "hr", "sales", "marketing", "night",
    "intern",
];

fn validate_avatar_id(raw: &str) -> Result<String, ApiErr> {
    let trimmed = raw.trim().to_ascii_lowercase();
    if BUILTIN_AGENT_AVATAR_IDS.contains(&trimmed.as_str()) {
        Ok(trimmed)
    } else {
        Err(err_resp(
            StatusCode::BAD_REQUEST,
            format!(
                "unknown avatar_id '{}'; expected one of: {}",
                raw.trim(),
                BUILTIN_AGENT_AVATAR_IDS.join(", ")
            ),
        ))
    }
}

fn validate_avatar_bg(raw: &str) -> Result<String, ApiErr> {
    let trimmed = raw.trim();
    let bytes = trimmed.as_bytes();
    if bytes.len() == 7 && bytes[0] == b'#' && bytes[1..].iter().all(|b| b.is_ascii_hexdigit()) {
        Ok(trimmed.to_ascii_uppercase())
    } else {
        Err(err_resp(
            StatusCode::BAD_REQUEST,
            "avatar_bg must be a #RRGGBB hex color (e.g. #6EE7B7)",
        ))
    }
}

fn validate_avatar_image(raw: &str) -> Result<String, ApiErr> {
    let trimmed = raw.trim();
    if trimmed.len() > MAX_BOT_AVATAR_IMAGE_DATA_URL_BYTES {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            "avatar_image is too large (max ~512 KB image)",
        ));
    }
    let valid_prefix = [
        "data:image/png;base64,",
        "data:image/jpeg;base64,",
        "data:image/webp;base64,",
        "data:image/gif;base64,",
        "data:image/svg+xml;base64,",
    ]
    .iter()
    .any(|p| trimmed.starts_with(p));
    if !valid_prefix {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            "avatar_image must be a base64 data:image/(png|jpeg|webp|gif|svg+xml) URL",
        ));
    }
    Ok(trimmed.to_string())
}

fn apply_bot_avatar_patch(
    conn: &rusqlite::Connection,
    user_id: &str,
    bot_id: &str,
    avatar_id: Option<Option<&str>>,
    avatar_bg: Option<Option<&str>>,
    avatar_image: Option<Option<&str>>,
) -> Result<(), ApiErr> {
    if avatar_id.is_none() && avatar_bg.is_none() && avatar_image.is_none() {
        return Ok(());
    }
    let validated_id = match avatar_id {
        Some(Some(s)) if !s.trim().is_empty() => Some(Some(validate_avatar_id(s)?)),
        Some(_) => Some(None),
        None => None,
    };
    let validated_bg = match avatar_bg {
        Some(Some(s)) if !s.trim().is_empty() => Some(Some(validate_avatar_bg(s)?)),
        Some(_) => Some(None),
        None => None,
    };
    let validated_image = match avatar_image {
        Some(Some(s)) if !s.trim().is_empty() => Some(Some(validate_avatar_image(s)?)),
        Some(_) => Some(None),
        None => None,
    };

    let existing_raw = crate::db::settings::get_effective_setting(
        conn,
        user_id,
        AGENT_AVATARS_SETTING_KEY,
    )
    .map_err(db_err)?;
    let mut map: serde_json::Map<String, serde_json::Value> = existing_raw
        .as_deref()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(s).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();

    let (mut cur_id, mut cur_bg, mut cur_img): (Option<String>, Option<String>, Option<String>) =
        match map.get(bot_id) {
            Some(serde_json::Value::String(s)) => (Some(s.clone()), None, None),
            Some(serde_json::Value::Object(obj)) => (
                obj.get("avatarId").and_then(|v| v.as_str()).map(ToOwned::to_owned),
                obj.get("bg").and_then(|v| v.as_str()).map(ToOwned::to_owned),
                obj.get("imageUrl").and_then(|v| v.as_str()).map(ToOwned::to_owned),
            ),
            _ => (None, None, None),
        };

    if let Some(next_id) = validated_id {
        cur_id = next_id;
    }
    if let Some(next_bg) = validated_bg {
        cur_bg = next_bg;
    }
    if let Some(next_img) = validated_image {
        cur_img = next_img;
    }

    if cur_id.is_none() && cur_bg.is_none() && cur_img.is_none() {
        map.remove(bot_id);
    } else if cur_bg.is_none() && cur_img.is_none() {
        map.insert(bot_id.to_string(), serde_json::Value::String(cur_id.unwrap()));
    } else {
        let mut entry = serde_json::Map::new();
        if let Some(id_val) = cur_id {
            entry.insert("avatarId".into(), serde_json::Value::String(id_val));
        }
        if let Some(bg_val) = cur_bg {
            entry.insert("bg".into(), serde_json::Value::String(bg_val));
        }
        if let Some(img_val) = cur_img {
            entry.insert("imageUrl".into(), serde_json::Value::String(img_val));
        }
        map.insert(bot_id.to_string(), serde_json::Value::Object(entry));
    }

    let serialized = serde_json::Value::Object(map).to_string();
    crate::db::settings::set_user_setting(conn, user_id, AGENT_AVATARS_SETTING_KEY, &serialized)
        .map_err(db_err)?;
    Ok(())
}

#[derive(Deserialize)]
struct PatchBotBody {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    handle: Option<String>,
    #[serde(default)]
    role: Option<String>,
    /// Optional 1-level sidebar group within the Bot's Space; `null` or `""` clears it.
    #[serde(default, deserialize_with = "double_option")]
    group: Option<Option<String>>,
    #[serde(default, deserialize_with = "double_option")]
    space_id: Option<Option<String>>,
    /// Owner only: a Bot actor may not set or clear manager flags, even its own.
    #[serde(default)]
    is_manager: Option<bool>,
    /// Owner only: whether the hub types a dossier notice into the Bot's terminal.
    #[serde(default)]
    dossier_notices: Option<bool>,
    /// Owner only: pin Bot to stay resident (never auto-hibernate).
    #[serde(default)]
    keep_awake: Option<bool>,
    /// Owner only: list pinned and related notes in the Bot's dossier.
    #[serde(default)]
    inject_notes: Option<bool>,
    /// Owner only: mute all system notifications for this Bot (unread dot still shows).
    #[serde(default)]
    notify_muted: Option<bool>,
    /// Owner only: notify when this Bot requests permission / confirmation.
    #[serde(default)]
    notify_on_permission: Option<bool>,
    /// Owner only: notify when this Bot completes a task / turn.
    #[serde(default)]
    notify_on_done: Option<bool>,
    /// Owner only: notify when this Bot encounters an error or cannot finish.
    #[serde(default)]
    notify_on_error: Option<bool>,
    /// Owner only: optional per-Bot idle TTL override in minutes (`null` clears to default).
    #[serde(default, deserialize_with = "double_option_i64")]
    idle_ttl_minutes: Option<Option<i64>>,
    /// Self or owner: built-in portrait id (e.g. `dev`, `design`), or `null` for automatic.
    #[serde(default, deserialize_with = "double_option")]
    avatar_id: Option<Option<String>>,
    /// Self or owner: `#RRGGBB` portrait background color, or `null` for automatic.
    #[serde(default, deserialize_with = "double_option")]
    avatar_bg: Option<Option<String>>,
    /// Self or owner: custom base64 `data:image/...` avatar, or `null` to clear.
    #[serde(default, deserialize_with = "double_option")]
    avatar_image: Option<Option<String>>,
    /// Owner, self, or same-Space manager: calendar deadline `YYYY-MM-DD`, or `""`/`null` to clear.
    #[serde(default, deserialize_with = "double_option")]
    due_at: Option<Option<String>>,
    /// Owner, self, or same-Space manager: short countdown label (<=12 chars), or `""`/`null` to clear.
    #[serde(default, deserialize_with = "double_option")]
    due_label: Option<Option<String>>,
    /// Owner, self, or same-Space manager: one-line status note (<=40 chars), or `""`/`null` to clear.
    #[serde(default, deserialize_with = "double_option")]
    status_text: Option<Option<String>>,
}

/// A Bot may manage only itself; the owner may manage any of their Bots.
fn require_self_or_owner(actor: &Actor, bot_id: &str) -> Result<(), ApiErr> {
    match actor {
        Actor::Bot(id) if id != bot_id => Err(err_resp(
            StatusCode::FORBIDDEN,
            "a bot can only change itself",
        )),
        _ => Ok(()),
    }
}

/// Authorize a `PATCH /api/terminal-bots/{id}` request:
/// - Owner: any field on any of their Bots.
/// - Self: own profile fields (owner-only flags are still rejected below).
/// - Space Manager (`★`): may update `group`, `handle`, `due_at`, `due_label`, and/or `status_text`
///   of non-archived Bots in its own Space.
fn authorize_bot_patch(
    conn: &rusqlite::Connection,
    user_id: &str,
    actor: &Actor,
    target_id: &str,
    body: &PatchBotBody,
) -> Result<(), ApiErr> {
    let Actor::Bot(actor_id) = actor else {
        return Ok(());
    };
    if actor_id == target_id {
        return Ok(());
    }
    let actor_bot = terminal_bots::get_bot(conn, user_id, actor_id)
        .map_err(db_err)?
        .filter(|b| b.archived_at.is_none());
    let target_bot = terminal_bots::get_bot(conn, user_id, target_id)
        .map_err(db_err)?
        .filter(|b| b.archived_at.is_none());
    let is_same_space_manager = match (actor_bot, target_bot) {
        (Some(mgr), Some(target)) => mgr.is_manager && mgr.space_id == target.space_id,
        _ => false,
    };
    if !is_same_space_manager {
        return Err(err_resp(
            StatusCode::FORBIDDEN,
            "a bot can only change itself",
        ));
    }
    let only_manager_allowed_fields = body.name.is_none()
        && body.role.is_none()
        && body.space_id.is_none()
        && body.is_manager.is_none()
        && body.dossier_notices.is_none()
        && body.keep_awake.is_none()
        && body.inject_notes.is_none()
        && body.notify_muted.is_none()
        && body.notify_on_permission.is_none()
        && body.notify_on_done.is_none()
        && body.notify_on_error.is_none()
        && body.idle_ttl_minutes.is_none()
        && body.avatar_id.is_none()
        && body.avatar_bg.is_none()
        && body.avatar_image.is_none()
        && (body.group.is_some()
            || body.handle.is_some()
            || body.due_at.is_some()
            || body.due_label.is_some()
            || body.status_text.is_some());
    if !only_manager_allowed_fields {
        return Err(err_resp(
            StatusCode::FORBIDDEN,
            "a space manager can only change group, handle, due_at, due_label or status_text for other bots in its own Space",
        ));
    }
    Ok(())
}

async fn patch_bot(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<PatchBotBody>,
) -> Result<Json<TerminalBotView>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let bot = db_blocking(&state, move |conn| {
        let actor = actor_from_headers(conn, &user_id, &headers)?;
        authorize_bot_patch(conn, &user_id, &actor, &id, &body)?;
        if body.is_manager.is_some() {
            terminal_bots::check_manager_actor(&actor).map_err(bot_err)?;
        }
        if body.dossier_notices.is_some() && matches!(actor, Actor::Bot(_)) {
            return Err(err_resp(
                StatusCode::FORBIDDEN,
                "a bot cannot change its dossier notice setting",
            ));
        }
        if body.inject_notes.is_some() && matches!(actor, Actor::Bot(_)) {
            return Err(err_resp(
                StatusCode::FORBIDDEN,
                "only the owner can change whether notes are injected",
            ));
        }
        if (body.keep_awake.is_some() || body.idle_ttl_minutes.is_some())
            && matches!(actor, Actor::Bot(_))
        {
            return Err(err_resp(
                StatusCode::FORBIDDEN,
                "only the owner can change bot hibernation settings",
            ));
        }
        if (body.notify_muted.is_some()
            || body.notify_on_permission.is_some()
            || body.notify_on_done.is_some()
            || body.notify_on_error.is_some())
            && matches!(actor, Actor::Bot(_))
        {
            return Err(err_resp(
                StatusCode::FORBIDDEN,
                "only the owner can change bot notification settings",
            ));
        }
        let bot = terminal_bots::update_bot(
            conn,
            &user_id,
            &id,
            &BotPatch {
                name: body.name.as_deref(),
                handle: body.handle.as_deref(),
                role: body.role.as_deref(),
                group: body.group.as_ref().map(|g| g.as_deref()),
                space_id: body.space_id.as_ref().map(|s| s.as_deref()),
                is_manager: body.is_manager,
                dossier_notices: body.dossier_notices,
                keep_awake: body.keep_awake,
                inject_notes: body.inject_notes,
                notify_muted: body.notify_muted,
                notify_on_permission: body.notify_on_permission,
                notify_on_done: body.notify_on_done,
                notify_on_error: body.notify_on_error,
                idle_ttl_minutes: body.idle_ttl_minutes,
                due_at: body.due_at.as_ref().map(|d| d.as_deref()),
                due_label: body.due_label.as_ref().map(|l| l.as_deref()),
                status_text: body.status_text.as_ref().map(|s| s.as_deref()),
            },
        )
        .map_err(bot_err)?;
        apply_bot_avatar_patch(
            conn,
            &user_id,
            &bot.id,
            body.avatar_id.as_ref().map(|s| s.as_deref()),
            body.avatar_bg.as_ref().map(|s| s.as_deref()),
            body.avatar_image.as_ref().map(|s| s.as_deref()),
        )?;
        Ok(bot)
    })
    .await?;
    hot_cache::invalidate_terminal_bots(&state, &auth_user.user_id);
    state.manager.send_event(
        Some(auth_user.user_id.clone()),
        offdesk_protocol::BrowserEvent::TerminalBotsChanged {
            bot_id: bot.id.clone(),
            action: "updated".to_string(),
        },
    );
    Ok(Json(view_one(&state, &auth_user.user_id, bot).await?))
}

#[derive(Deserialize)]
struct ArchiveBotQuery {
    #[serde(default)]
    force: bool,
}

fn extract_audit_context(headers: &HeaderMap) -> (Option<String>, Option<String>) {
    let client_ip = header_str(headers, "x-forwarded-for")
        .and_then(|v| v.split(',').next())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            header_str(headers, "x-real-ip")
                .map(str::trim)
                .filter(|s| !s.is_empty())
        })
        .map(str::to_string);
    let user_agent = header_str(headers, "user-agent")
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    (client_ip, user_agent)
}

/// Archive: sets `archived_at`. Never touches the terminal.
/// Refuses with `409 Conflict` (`code: "bot_has_embed_bindings"`) when external embed
/// sessions are bound and `force` is false. Emits a structured audit log on every archive.
async fn archive_bot(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(query): Query<ArchiveBotQuery>,
) -> Result<Json<TerminalBotRow>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let (client_ip, user_agent) = extract_audit_context(&headers);
    let force = query.force;
    let (bot, actor, embed_count, routine_count) = db_blocking(&state, move |conn| {
        let actor = actor_from_headers(conn, &user_id, &headers)?;
        require_self_or_owner(&actor, &id)?;
        let existing = terminal_bots::get_bot(conn, &user_id, &id)
            .map_err(db_err)?
            .filter(|b| b.archived_at.is_none())
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "bot not found"))?;
        let (embed_count, routine_count) =
            terminal_bots::bot_binding_counts(conn, &existing.id).map_err(db_err)?;
        if embed_count > 0 && !force {
            return Err((
                StatusCode::CONFLICT,
                Json(serde_json::json!({
                    "error": format!(
                        "此智能体绑定了 {embed_count} 个外部嵌入助手会话，归档会导致外部助手连接失败 (404)。请确认后强制归档。"
                    ),
                    "code": "bot_has_embed_bindings",
                    "embed_session_count": embed_count,
                    "active_routine_count": routine_count,
                })),
            ));
        }
        let archived = terminal_bots::archive_bot(conn, &user_id, &id).map_err(bot_err)?;
        Ok((archived, actor, embed_count, routine_count))
    })
    .await?;
    tracing::info!(
        event = "bot_archived",
        user_id = %auth_user.user_id,
        bot_id = %bot.id,
        handle = %bot.handle,
        actor = ?actor,
        client_ip = ?client_ip,
        user_agent = ?user_agent,
        force = force,
        embed_sessions = embed_count,
        active_routines = routine_count,
        "Terminal bot archived"
    );
    hot_cache::invalidate_terminal_bots(&state, &auth_user.user_id);
    state.manager.send_event(
        Some(auth_user.user_id.clone()),
        offdesk_protocol::BrowserEvent::TerminalBotsChanged {
            bot_id: bot.id.clone(),
            action: "archived".to_string(),
        },
    );
    Ok(Json(bot))
}

/// Owner-only recycle bin: list archived Bots ordered by `archived_at DESC`.
async fn list_archived_bots(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Query(query): Query<SpaceQuery>,
) -> Result<Json<Vec<TerminalBotView>>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let q_space = query.space_id.clone();
    let q_unscoped = query.unscoped;
    let bots = db_blocking(&state, move |conn| {
        check_owner(conn, &user_id, &headers, "仅限用户本人查看已归档智能体")?;
        let scope = SpaceScope::from_query(q_space.as_deref(), q_unscoped).map_err(bot_err)?;
        terminal_bots::list_archived_bots(conn, &user_id, scope).map_err(bot_err)
    })
    .await?;
    if bots.is_empty() {
        return Ok(Json(Vec::new()));
    }
    let live = live_terminals(&state, &auth_user.user_id).await;
    let online = online_machines(&state, &auth_user.user_id).await;
    let user_id = auth_user.user_id.clone();
    let mut views = db_blocking(&state, move |conn| {
        terminal_bots::bot_views(conn, &user_id, bots, &live, &online).map_err(db_err)
    })
    .await?;
    overlay_session_sleep_states(&state, &mut views);
    Ok(Json(views))
}

/// Owner-only one-click restore from recycle bin (`POST /api/terminal-bots/{id}/restore`).
async fn restore_bot(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<TerminalBotView>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let (client_ip, user_agent) = extract_audit_context(&headers);
    let bot = db_blocking(&state, move |conn| {
        check_owner(conn, &user_id, &headers, "仅限用户本人恢复已归档智能体")?;
        terminal_bots::restore_bot(conn, &user_id, &id).map_err(bot_err)
    })
    .await?;
    tracing::info!(
        event = "bot_restored",
        user_id = %auth_user.user_id,
        bot_id = %bot.id,
        handle = %bot.handle,
        client_ip = ?client_ip,
        user_agent = ?user_agent,
        "Terminal bot restored"
    );
    hot_cache::invalidate_terminal_bots(&state, &auth_user.user_id);
    state.manager.send_event(
        Some(auth_user.user_id.clone()),
        offdesk_protocol::BrowserEvent::TerminalBotsChanged {
            bot_id: bot.id.clone(),
            action: "restored".to_string(),
        },
    );
    let view = view_one(&state, &auth_user.user_id, bot).await?;
    Ok(Json(view))
}

#[derive(Deserialize)]
struct ForkFromSessionBody {
    terminal_id: String,
    name: String,
    #[serde(default)]
    handle: Option<String>,
    #[serde(default)]
    role: Option<String>,
    #[serde(default)]
    group: Option<String>,
    #[serde(default)]
    space_id: Option<String>,
    #[serde(default = "default_true")]
    inherit_soul: bool,
    #[serde(default = "default_true")]
    inherit_rules: bool,
}

#[derive(Serialize)]
struct ForkBotResponse {
    bot: TerminalBotView,
    source_bot: Option<TerminalBotView>,
    copied_soul: bool,
    copied_rules: usize,
}

/// Owner-only unified fork: detach an existing terminal session (from a Bot or standalone)
/// and promote it into a new independent Bot, optionally inheriting SOUL & active rules.
async fn fork_from_session(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Json(body): Json<ForkFromSessionBody>,
) -> Result<(StatusCode, Json<ForkBotResponse>), ApiErr> {
    let live_machine_id = state
        .manager
        .find_user_terminal(&auth_user.user_id, body.terminal_id.trim())
        .await
        .map(|t| t.machine_id);
    let user_id = auth_user.user_id.clone();
    let (client_ip, user_agent) = extract_audit_context(&headers);
    let outcome = db_blocking(&state, move |conn| {
        check_owner(conn, &user_id, &headers, "仅限用户本人从会话独立创建智能体")?;
        terminal_bots::fork_bot_from_session(
            conn,
            &user_id,
            &terminal_bots::ForkFromSessionRequest {
                terminal_id: &body.terminal_id,
                name: &body.name,
                handle: body.handle.as_deref(),
                role: body.role.as_deref(),
                group: body.group.as_deref(),
                space_id: body.space_id.as_deref(),
                inherit_soul: body.inherit_soul,
                inherit_rules: body.inherit_rules,
                live_machine_id: live_machine_id.as_deref(),
            },
        )
        .map_err(bot_err)
    })
    .await?;
    tracing::info!(
        event = "bot_forked_from_session",
        user_id = %auth_user.user_id,
        bot_id = %outcome.bot.id,
        handle = %outcome.bot.handle,
        terminal_id = %outcome.bot.terminal_id,
        source_bot_id = ?outcome.source_bot.as_ref().map(|b| b.id.as_str()),
        copied_soul = outcome.copied_soul,
        copied_rules = outcome.copied_rules,
        client_ip = ?client_ip,
        user_agent = ?user_agent,
        "Terminal bot forked from session"
    );
    hot_cache::invalidate_terminal_bots(&state, &auth_user.user_id);
    if let Some(ref src) = outcome.source_bot {
        state.manager.send_event(
            Some(auth_user.user_id.clone()),
            offdesk_protocol::BrowserEvent::TerminalBotsChanged {
                bot_id: src.id.clone(),
                action: "updated".to_string(),
            },
        );
    }
    state.manager.send_event(
        Some(auth_user.user_id.clone()),
        offdesk_protocol::BrowserEvent::TerminalBotsChanged {
            bot_id: outcome.bot.id.clone(),
            action: "created".to_string(),
        },
    );
    let bot_view = view_one(&state, &auth_user.user_id, outcome.bot).await?;
    let source_bot_view = match outcome.source_bot {
        Some(src) => Some(view_one(&state, &auth_user.user_id, src).await?),
        None => None,
    };
    Ok((
        StatusCode::CREATED,
        Json(ForkBotResponse {
            bot: bot_view,
            source_bot: source_bot_view,
            copied_soul: outcome.copied_soul,
            copied_rules: outcome.copied_rules,
        }),
    ))
}

#[derive(Serialize)]
struct BotActionResponse {
    bot: TerminalBotView,
}

/// Owner-triggered graceful hibernation (`POST /api/terminal-bots/{id}/hibernate`).
async fn hibernate_bot(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<BotActionResponse>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    db_blocking(&state, move |conn| {
        check_owner(conn, &user_id, &headers, "仅限用户本人让 Bot 休眠")
    })
    .await?;
    state
        .manager
        .hibernate_bot(&auth_user.user_id, &id)
        .await
        .map_err(|e| match e {
            crate::machine_manager::HibernateError::NotFound(m) => err_resp(StatusCode::NOT_FOUND, m),
            crate::machine_manager::HibernateError::Conflict(m) => err_resp(StatusCode::CONFLICT, m),
            crate::machine_manager::HibernateError::Internal(m) => {
                err_resp(StatusCode::INTERNAL_SERVER_ERROR, m)
            }
        })?;
    hot_cache::invalidate_terminal_bots(&state, &auth_user.user_id);
    let user_id = auth_user.user_id.clone();
    let bot = db_blocking(&state, move |conn| {
        terminal_bots::get_bot(conn, &user_id, &id)
            .map_err(db_err)?
            .filter(|b| b.archived_at.is_none())
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Bot not found"))
    })
    .await?;
    let view = view_one(&state, &auth_user.user_id, bot).await?;
    Ok(Json(BotActionResponse { bot: view }))
}

/// Owner-triggered on-demand wake (`POST /api/terminal-bots/{id}/wake`).
/// Idempotent single-flight: returns immediately once `waking` or `active`.
async fn wake_bot(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<BotActionResponse>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let bot_id = id.clone();
    db_blocking(&state, move |conn| {
        check_owner(conn, &user_id, &headers, "仅限用户本人唤醒 Bot")?;
        terminal_bots::get_bot(conn, &user_id, &bot_id)
            .map_err(db_err)?
            .filter(|b| b.archived_at.is_none())
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Bot not found"))?;
        Ok(())
    })
    .await?;
    state
        .manager
        .ensure_bot_awake(&id)
        .await
        .map_err(|e| match e {
            crate::machine_manager::WakeError::NotFound => {
                err_resp(StatusCode::NOT_FOUND, "Bot not found")
            }
            crate::machine_manager::WakeError::MachineOffline(m)
            | crate::machine_manager::WakeError::Unsupported(m)
            | crate::machine_manager::WakeError::Conflict(m) => err_resp(StatusCode::CONFLICT, m),
            crate::machine_manager::WakeError::Internal(m) => {
                err_resp(StatusCode::INTERNAL_SERVER_ERROR, m)
            }
        })?;
    hot_cache::invalidate_terminal_bots(&state, &auth_user.user_id);
    let user_id = auth_user.user_id.clone();
    let bot = db_blocking(&state, move |conn| {
        terminal_bots::get_bot(conn, &user_id, &id)
            .map_err(db_err)?
            .filter(|b| b.archived_at.is_none())
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Bot not found"))
    })
    .await?;
    let view = view_one(&state, &auth_user.user_id, bot).await?;
    Ok(Json(BotActionResponse { bot: view }))
}

#[derive(Deserialize, Default)]
struct RestartBotBody {
    #[serde(default)]
    force: bool,
    #[serde(default)]
    fresh: bool,
}

/// Owner-triggered in-place Bot restart (`POST /api/terminal-bots/{id}/restart`).
/// Gracefully hibernates an active Bot (or wakes a hibernated/wake_failed one directly) and
/// boots it right back up under the exact same `terminal_id`. When `fresh: true`, clears the
/// saved resume/conversation session ID so the restarted agent begins a clean conversation
/// while preserving `cwd`, `engine`, model/effort flags, dossier, memory, and group memberships.
async fn restart_bot(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    body: axum::body::Bytes,
) -> Result<Json<BotActionResponse>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    db_blocking(&state, move |conn| {
        check_owner(conn, &user_id, &headers, "仅限用户本人原地重启 Bot")
    })
    .await?;
    let opts = if body.iter().all(|b| b.is_ascii_whitespace()) {
        RestartBotBody::default()
    } else {
        serde_json::from_slice::<RestartBotBody>(&body)
            .map_err(|e| err_resp(StatusCode::BAD_REQUEST, format!("Invalid JSON body: {e}")))?
    };
    state
        .manager
        .restart_bot(
            &auth_user.user_id,
            &id,
            crate::machine_manager::RestartBotRequest {
                force: opts.force,
                fresh: opts.fresh,
            },
        )
        .await
        .map_err(|e| match e {
            crate::machine_manager::HibernateError::NotFound(m) => {
                err_resp(StatusCode::NOT_FOUND, m)
            }
            crate::machine_manager::HibernateError::Conflict(m) => {
                err_resp(StatusCode::CONFLICT, m)
            }
            crate::machine_manager::HibernateError::Internal(m) => {
                err_resp(StatusCode::INTERNAL_SERVER_ERROR, m)
            }
        })?;
    hot_cache::invalidate_terminal_bots(&state, &auth_user.user_id);
    let user_id = auth_user.user_id.clone();
    let bot = db_blocking(&state, move |conn| {
        terminal_bots::get_bot(conn, &user_id, &id)
            .map_err(db_err)?
            .filter(|b| b.archived_at.is_none())
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Bot not found"))
    })
    .await?;
    let view = view_one(&state, &auth_user.user_id, bot).await?;
    Ok(Json(BotActionResponse { bot: view }))
}

/// Owner-triggered graceful hook hot-upgrade (`POST /api/terminal-bots/{id}/upgrade-hooks`).
/// Hibernates only when idle (`require_idle: true`) and immediately wakes the terminal under
/// the same `terminal_id` so managed Claude settings/hooks, Codex notify hooks, and Bot
/// permission flags take effect without losing the conversation.
async fn upgrade_bot_hooks(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<BotActionResponse>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    db_blocking(&state, move |conn| {
        check_owner(conn, &user_id, &headers, "仅限用户本人热升级 Bot 钩子")
    })
    .await?;
    state
        .manager
        .upgrade_bot_hooks(&auth_user.user_id, &id)
        .await
        .map_err(|e| match e {
            crate::machine_manager::HibernateError::NotFound(m) => err_resp(StatusCode::NOT_FOUND, m),
            crate::machine_manager::HibernateError::Conflict(m) => err_resp(StatusCode::CONFLICT, m),
            crate::machine_manager::HibernateError::Internal(m) => {
                err_resp(StatusCode::INTERNAL_SERVER_ERROR, m)
            }
        })?;
    hot_cache::invalidate_terminal_bots(&state, &auth_user.user_id);
    let user_id = auth_user.user_id.clone();
    let bot = db_blocking(&state, move |conn| {
        terminal_bots::get_bot(conn, &user_id, &id)
            .map_err(db_err)?
            .filter(|b| b.archived_at.is_none())
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Bot not found"))
    })
    .await?;
    let view = view_one(&state, &auth_user.user_id, bot).await?;
    Ok(Json(BotActionResponse { bot: view }))
}

#[derive(Deserialize)]
struct SwitchRuntimeBody {
    agent: offdesk_protocol::RunAgent,
    #[serde(default = "default_true")]
    carry_context: bool,
    #[serde(default)]
    wake: Option<bool>,
    #[serde(default)]
    force: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Serialize)]
struct SwitchRuntimeResponse {
    bot: TerminalBotView,
    carried_messages: usize,
}

/// Owner-triggered Bot runtime switch (`POST /api/terminal-bots/{id}/switch-runtime`).
/// Switches a Bot between `claude`, `codex`, and `antigravity` under its original
/// `terminal_id`, optionally carrying recent conversation context into the new runtime.
async fn switch_bot_runtime(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<SwitchRuntimeBody>,
) -> Result<Json<SwitchRuntimeResponse>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    db_blocking(&state, move |conn| {
        check_owner(conn, &user_id, &headers, "仅限用户本人切换 Bot 引擎")
    })
    .await?;
    let outcome = state
        .manager
        .switch_bot_runtime(
            &auth_user.user_id,
            &id,
            crate::machine_manager::SwitchRuntimeRequest {
                agent: body.agent,
                carry_context: body.carry_context,
                wake: body.wake,
                force: body.force,
            },
        )
        .await
        .map_err(|e| match e {
            crate::machine_manager::SwitchRuntimeError::NotFound(m) => {
                err_resp(StatusCode::NOT_FOUND, m)
            }
            crate::machine_manager::SwitchRuntimeError::BadRequest(m) => {
                err_resp(StatusCode::BAD_REQUEST, m)
            }
            crate::machine_manager::SwitchRuntimeError::Conflict(m) => {
                err_resp(StatusCode::CONFLICT, m)
            }
            crate::machine_manager::SwitchRuntimeError::Internal(m) => {
                err_resp(StatusCode::INTERNAL_SERVER_ERROR, m)
            }
        })?;
    hot_cache::invalidate_terminal_bots(&state, &auth_user.user_id);
    let user_id = auth_user.user_id.clone();
    let bot = db_blocking(&state, move |conn| {
        terminal_bots::get_bot(conn, &user_id, &id)
            .map_err(db_err)?
            .filter(|b| b.archived_at.is_none())
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Bot not found"))
    })
    .await?;
    let view = view_one(&state, &auth_user.user_id, bot).await?;
    Ok(Json(SwitchRuntimeResponse {
        bot: view,
        carried_messages: outcome.carried_messages,
    }))
}

#[derive(Deserialize)]
struct SwitchBotModelBody {
    #[serde(default)]
    engine: Option<offdesk_protocol::RunAgent>,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    effort: Option<String>,
    #[serde(default = "default_true")]
    carry_context: bool,
}

#[derive(Serialize)]
struct SwitchBotModelResponse {
    bot_id: String,
    terminal_id: String,
    status: &'static str,
    previous_engine: Option<String>,
    target_engine: String,
    model: Option<String>,
    effort: Option<String>,
    cross_engine: bool,
    carried_messages: usize,
    message: String,
}

/// Inspect a Bot's current engine, live model, and available machine engines/models
/// (`GET /api/terminal-bots/{id}/model`). Accessible to the owner or the Bot itself.
async fn get_bot_model(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<crate::machine_manager::BotRuntimeInfo>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let bot_id = id.clone();
    db_blocking(&state, move |conn| {
        let actor = actor_from_headers(conn, &user_id, &headers)?;
        require_self_or_owner(&actor, &bot_id)
    })
    .await?;
    let info = state
        .manager
        .bot_runtime_info(&auth_user.user_id, &id)
        .await
        .map_err(|e| match e {
            crate::machine_manager::SwitchRuntimeError::NotFound(m) => {
                err_resp(StatusCode::NOT_FOUND, m)
            }
            crate::machine_manager::SwitchRuntimeError::BadRequest(m) => {
                err_resp(StatusCode::BAD_REQUEST, m)
            }
            crate::machine_manager::SwitchRuntimeError::Conflict(m) => {
                err_resp(StatusCode::CONFLICT, m)
            }
            crate::machine_manager::SwitchRuntimeError::Internal(m) => {
                err_resp(StatusCode::INTERNAL_SERVER_ERROR, m)
            }
        })?;
    Ok(Json(info))
}

/// Switch a Bot's model, reasoning effort, or underlying engine
/// (`POST /api/terminal-bots/{id}/model`).
/// Accessible to the owner (for any Bot) or the Bot itself (never another Bot).
async fn switch_bot_model(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<SwitchBotModelBody>,
) -> Result<Json<SwitchBotModelResponse>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let bot_id = id.clone();
    let caller_is_self_bot = db_blocking(&state, move |conn| {
        let actor = actor_from_headers(conn, &user_id, &headers)?;
        require_self_or_owner(&actor, &bot_id)?;
        Ok(matches!(actor, Actor::Bot(_)))
    })
    .await?;
    let outcome = state
        .manager
        .switch_bot_model(
            &auth_user.user_id,
            &id,
            crate::machine_manager::SwitchBotModelRequest {
                engine: body.engine,
                model: body.model,
                effort: body.effort,
                carry_context: body.carry_context,
            },
            caller_is_self_bot,
        )
        .await
        .map_err(|e| match e {
            crate::machine_manager::SwitchRuntimeError::NotFound(m) => {
                err_resp(StatusCode::NOT_FOUND, m)
            }
            crate::machine_manager::SwitchRuntimeError::BadRequest(m) => {
                err_resp(StatusCode::BAD_REQUEST, m)
            }
            crate::machine_manager::SwitchRuntimeError::Conflict(m) => {
                err_resp(StatusCode::CONFLICT, m)
            }
            crate::machine_manager::SwitchRuntimeError::Internal(m) => {
                err_resp(StatusCode::INTERNAL_SERVER_ERROR, m)
            }
        })?;
    if outcome.status == "applied" {
        hot_cache::invalidate_terminal_bots(&state, &auth_user.user_id);
    }
    Ok(Json(SwitchBotModelResponse {
        bot_id: outcome.bot_id,
        terminal_id: outcome.terminal_id,
        status: outcome.status,
        previous_engine: outcome.previous_engine.map(|a| a.as_str().to_string()),
        target_engine: outcome.target_engine.as_str().to_string(),
        model: outcome.model,
        effort: outcome.effort,
        cross_engine: outcome.cross_engine,
        carried_messages: outcome.carried_messages,
        message: outcome.message,
    }))
}

#[derive(Deserialize)]
struct SetRuntimeModeBody {
    mode: String,
    #[serde(default = "default_true")]
    carry_context: bool,
    #[serde(default)]
    force: bool,
    /// Whether to start/resume the live structured driver immediately.
    /// Defaults to `true` for active Bots and `false` (lazy bind) for hibernated Bots.
    #[serde(default)]
    wake: Option<bool>,
}

#[derive(Serialize)]
struct SetRuntimeModeResponse {
    bot: TerminalBotView,
    structured_session_id: Option<String>,
    resumed_session_ref: Option<String>,
}

/// Bidirectional runtime mode switch (`POST /api/terminal-bots/{id}/runtime-mode`):
/// switches a Terminal Bot between legacy `"pty"` and native Wave 2 `"structured"` drivers
/// while preserving `terminal_id`, identity, dossier, and conversation context.
/// Allowed for both the owner and authenticated Agents belonging to the same user.
async fn set_bot_runtime_mode(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<SetRuntimeModeBody>,
) -> Result<Json<SetRuntimeModeResponse>, ApiErr> {
    let vault_key = crate::db::vault::derive_vault_key(&state.jwt_secret);
    let outcome = state
        .manager
        .switch_bot_runtime_mode(
            &auth_user.user_id,
            &id,
            crate::machine_manager::SwitchRuntimeModeRequest {
                mode: body.mode,
                carry_context: body.carry_context,
                force: body.force,
                wake: body.wake,
            },
            Some(vault_key),
        )
        .await
        .map_err(|e| match e {
            crate::machine_manager::StructuredModeError::BadRequest(m) => {
                err_resp(StatusCode::BAD_REQUEST, m)
            }
            crate::machine_manager::StructuredModeError::NotFound(m) => {
                err_resp(StatusCode::NOT_FOUND, m)
            }
            crate::machine_manager::StructuredModeError::Conflict(m) => {
                err_resp(StatusCode::CONFLICT, m)
            }
            crate::machine_manager::StructuredModeError::Internal(m) => {
                err_resp(StatusCode::INTERNAL_SERVER_ERROR, m)
            }
        })?;
    hot_cache::invalidate_terminal_bots(&state, &auth_user.user_id);
    let user_id = auth_user.user_id.clone();
    let bot = db_blocking(&state, move |conn| {
        terminal_bots::get_bot(conn, &user_id, &id)
            .map_err(db_err)?
            .filter(|b| b.archived_at.is_none())
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Bot not found"))
    })
    .await?;
    let view = view_one(&state, &auth_user.user_id, bot).await?;
    Ok(Json(SetRuntimeModeResponse {
        bot: view,
        structured_session_id: outcome.structured_session_id,
        resumed_session_ref: outcome.resumed_session_ref,
    }))
}

#[derive(Serialize)]
struct ByTerminalResponse {
    bot: Option<TerminalBotView>,
}

/// "Am I a bot?" for the CLI: the non-archived Bot on this terminal, or `{"bot": null}`.
async fn bot_by_terminal(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(terminal_id): Path<String>,
) -> Result<Json<ByTerminalResponse>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let bot = db_blocking(&state, move |conn| {
        terminal_bots::find_bot_for_terminal(conn, &user_id, &terminal_id).map_err(db_err)
    })
    .await?;
    let bot = match bot {
        Some(bot) => Some(view_one(&state, &auth_user.user_id, bot).await?),
        None => None,
    };
    Ok(Json(ByTerminalResponse { bot }))
}

// --- work items ----------------------------------------------------------------------------

#[derive(Deserialize)]
struct CreateItemBody {
    /// Not needed with `todo_id`: the to-do has one.
    #[serde(default)]
    title: String,
    /// Take this to-do of the person's on, instead of making something new.
    #[serde(default)]
    todo_id: Option<String>,
    /// The Bot wrote that to-do down itself just now, so it may close it itself.
    #[serde(default)]
    own: bool,
    #[serde(default)]
    body: String,
    #[serde(default)]
    done_means: String,
    #[serde(default)]
    status: Option<String>,
    /// Required when the owner creates an item; a Bot always creates for itself.
    #[serde(default)]
    bot_id: Option<String>,
    /// `general` (default) or `code`.
    #[serde(default)]
    kind: Option<String>,
}

#[derive(Deserialize)]
struct ListItemsQuery {
    space_id: Option<String>,
    #[serde(default)]
    unscoped: bool,
    bot_id: Option<String>,
    status: Option<String>,
    #[serde(default)]
    include_closed: bool,
    stale_days: Option<i64>,
    /// A Bot id, or `me` (a Bot terminal): the items that Bot handed over to others.
    requested_by: Option<String>,
}

#[derive(Deserialize)]
struct GetItemQuery {
    stale_days: Option<i64>,
}

#[derive(Serialize)]
struct ItemDetail {
    #[serde(flatten)]
    item: WorkItemView,
    events: Vec<WorkItemEvent>,
}

#[derive(Deserialize)]
struct PatchItemBody {
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    done_means: Option<String>,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    waiting_on: Option<String>,
    #[serde(default)]
    note: Option<String>,
}

#[derive(Deserialize)]
struct CommentBody {
    text: String,
}

fn stale_days(q: Option<i64>) -> i64 {
    q.filter(|d| *d > 0).unwrap_or(DEFAULT_STALE_DAYS)
}

async fn create_item(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Json(body): Json<CreateItemBody>,
) -> Result<(StatusCode, Json<WorkItemView>), ApiErr> {
    let user_id = auth_user.user_id.clone();
    let view = db_blocking(&state, move |conn| {
        let actor = actor_from_headers(conn, &user_id, &headers)?;
        // One piece of work is one task: the first thing a Bot takes on in a conversation
        // started on a task is that task (OFF-216)
        let terminal = header_str(&headers, TERMINAL_ID_HEADER).filter(|_| matches!(actor, Actor::Bot(_)));
        let todo_id = match (&body.todo_id, terminal) {
            (Some(id), _) => Some(id.clone()),
            (None, Some(terminal)) => todo_items::first_in(conn, &user_id, terminal).map_err(db_err)?,
            _ => None,
        };
        if let Some(todo_id) = todo_id {
            let how = todo_items::Take {
                bot_id: body.bot_id.as_deref(),
                status: body.status.as_deref(),
                done_means: &body.done_means,
                own: body.own,
                terminal,
            };
            let item = todo_items::take(conn, &user_id, &actor, &todo_id, &how).map_err(bot_err)?;
            link_terminal_to_item(conn, &actor, &headers, &item);
            return bot_work_items::view_item(conn, item, now_ms(), DEFAULT_STALE_DAYS).map_err(db_err);
        }
        let first = match (&actor, terminal) {
            (Actor::Bot(bot), Some(terminal)) => {
                bot_item_cloud::first_on_task(conn, &user_id, bot, terminal).map_err(db_err)?
            }
            _ => FirstOn::Another,
        };
        if let FirstOn::Has(item) = first {
            link_terminal_to_item(conn, &actor, &headers, &item);
            return bot_work_items::view_item(conn, *item, now_ms(), DEFAULT_STALE_DAYS).map_err(db_err);
        }
        let mut item = bot_work_items::create_item_with(
            conn,
            &user_id,
            &actor,
            body.bot_id.as_deref(),
            &NewItem {
                title: &body.title,
                body: &body.body,
                done_means: &body.done_means,
                status: body.status.as_deref(),
            },
            &ItemExtra {
                kind: body.kind.as_deref(),
                ..Default::default()
            },
        )
        .map_err(bot_err)?;
        if let (FirstOn::Is(on), Some(terminal)) = (first, terminal) {
            bot_item_cloud::bind(conn, &item.id, &on, Some(terminal)).map_err(db_err)?;
            item = bot_work_items::find_item(conn, &user_id, &item.id).map_err(db_err)?.unwrap_or(item);
        }
        link_terminal_to_item(conn, &actor, &headers, &item);
        bot_work_items::view_item(conn, item, now_ms(), DEFAULT_STALE_DAYS).map_err(db_err)
    })
    .await?;
    show_todo(&state, &auth_user.user_id, &view.item).await;
    Ok((StatusCode::CREATED, Json(view)))
}

/// Tells the person's apps about the to-do an item is on, which just changed with it.
pub(crate) async fn show_todo(state: &AppState, user_id: &str, item: &bot_work_items::WorkItemRow) {
    let Some(todo_id) = item.todo_id.clone() else { return };
    let owner = user_id.to_string();
    let todo = db_blocking(state, move |conn| crate::db::todos::get_todo(conn, &owner, &todo_id).map_err(db_err)).await;
    if let Ok(Some(todo)) = todo {
        state.manager.publish_todo_updated(user_id, todo);
    }
}

async fn list_items(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Query(query): Query<ListItemsQuery>,
) -> Result<Json<Vec<WorkItemView>>, ApiErr> {
    let user_id = auth_user.user_id;
    let items = db_blocking(&state, move |conn| {
        let requested_by = match query
            .requested_by
            .as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty())
        {
            Some("me") => match actor_from_headers(conn, &user_id, &headers)? {
                Actor::Bot(id) => Some(id),
                _ => {
                    return Err(err_resp(
                        StatusCode::BAD_REQUEST,
                        "`me` is only available from a bot terminal",
                    ))
                }
            },
            Some(id) => Some(id.to_string()),
            None => None,
        };
        let non_empty = |s: &Option<String>| {
            s.as_deref()
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .map(str::to_string)
        };
        let (bot_id, status) = (non_empty(&query.bot_id), non_empty(&query.status));
        let scope =
            SpaceScope::from_query(query.space_id.as_deref(), query.unscoped).map_err(bot_err)?;
        bot_work_items::list_items(
            conn,
            &user_id,
            &ItemFilter {
                scope,
                bot_id: bot_id.as_deref(),
                status: status.as_deref(),
                include_closed: query.include_closed,
                requested_by: requested_by.as_deref(),
            },
            now_ms(),
            stale_days(query.stale_days),
        )
        .map_err(bot_err)
    })
    .await?;
    Ok(Json(items))
}

async fn get_item(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(key): Path<String>,
    Query(query): Query<GetItemQuery>,
) -> Result<Json<ItemDetail>, ApiErr> {
    let user_id = auth_user.user_id;
    let detail = db_blocking(&state, move |conn| {
        let item = bot_work_items::find_item(conn, &user_id, &key)
            .map_err(db_err)?
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "item not found"))?;
        let events = bot_work_items::list_events_for_view(conn, &item).map_err(db_err)?;
        let view =
            bot_work_items::view_item(conn, item, now_ms(), stale_days(query.stale_days))
                .map_err(db_err)?;
        Ok(ItemDetail { item: view, events })
    })
    .await?;
    Ok(Json(detail))
}

/// Waking a Bot takes a while; the answer doesn't wait for it.
fn wake(state: &AppState, user_id: &str, bot: Option<String>) {
    if let Some(bot_id) = bot {
        let (state, user_id) = (state.clone(), user_id.to_string());
        tokio::spawn(async move { super::bot_messages::kick_delivery(&state, &user_id, &bot_id).await });
    }
}

async fn patch_item(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(key): Path<String>,
    Json(body): Json<PatchItemBody>,
) -> Result<Json<WorkItemView>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let (view, told) = db_blocking(&state, move |conn| {
        let actor = actor_from_headers(conn, &user_id, &headers)?;
        let before = bot_work_items::find_item(conn, &user_id, &key).map_err(db_err)?;
        let item = bot_work_items::update_item(
            conn,
            &user_id,
            &actor,
            &key,
            &ItemPatch {
                title: body.title.as_deref(),
                body: body.body.as_deref(),
                done_means: body.done_means.as_deref(),
                status: body.status.as_deref(),
                waiting_on: body.waiting_on.as_deref(),
                note: body.note.as_deref(),
            },
        )
        .map_err(bot_err)?;
        link_terminal_to_item(conn, &actor, &headers, &item);
        let told = match before {
            Some(before) => todo_items::tell_moved(conn, &user_id, &actor, &before.status, &item).map_err(bot_err)?,
            None => None,
        };
        let view = bot_work_items::view_item(conn, item, now_ms(), DEFAULT_STALE_DAYS).map_err(db_err)?;
        Ok((view, told))
    })
    .await?;
    wake(&state, &auth_user.user_id, told);
    show_todo(&state, &auth_user.user_id, &view.item).await;
    Ok(Json(view))
}

async fn comment_item(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(key): Path<String>,
    Json(body): Json<CommentBody>,
) -> Result<(StatusCode, Json<WorkItemEvent>), ApiErr> {
    let user_id = auth_user.user_id.clone();
    let (event, told) = db_blocking(&state, move |conn| {
        let actor = actor_from_headers(conn, &user_id, &headers)?;
        let event = bot_work_items::add_comment(conn, &user_id, &actor, &key, &body.text)
            .map_err(bot_err)?;
        let mut told = None;
        if let Ok(Some(item)) = bot_work_items::find_item(conn, &user_id, &event.item_id) {
            link_terminal_to_item(conn, &actor, &headers, &item);
            told = todo_items::tell_said(conn, &user_id, &actor, &item, &body.text).map_err(bot_err)?;
        }
        Ok((event, told))
    })
    .await?;
    wake(&state, &auth_user.user_id, told);
    Ok((StatusCode::CREATED, Json(event)))
}

#[derive(Deserialize)]
struct ReviewBody {
    #[serde(default)]
    pr: Option<String>,
    #[serde(default)]
    diff: Option<String>,
    #[serde(default)]
    note: Option<String>,
}

#[derive(Deserialize)]
struct NoteBody {
    #[serde(default)]
    note: String,
}

async fn review_item(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(key): Path<String>,
    Json(body): Json<ReviewBody>,
) -> Result<Json<WorkItemView>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let item = db_blocking(&state, move |conn| {
        let actor = actor_from_headers(conn, &user_id, &headers)?;
        bot_work_items::review_item(
            conn,
            &user_id,
            &actor,
            &key,
            &ReviewInput {
                pr: body.pr.as_deref(),
                diff: body.diff.as_deref(),
                note: body.note.as_deref(),
            },
        )
        .map_err(bot_err)
        .inspect(|item| link_terminal_to_item(conn, &actor, &headers, item))
    })
    .await?;
    if let Some(requester) = item.requested_by_bot_id.as_deref() {
        super::bot_messages::kick_delivery(&state, &auth_user.user_id, requester).await;
    }
    show_todo(&state, &auth_user.user_id, &item).await;
    let view = db_blocking(&state, move |conn| {
        bot_work_items::view_item(conn, item, now_ms(), DEFAULT_STALE_DAYS).map_err(db_err)
    })
    .await?;
    Ok(Json(view))
}

async fn accept_item(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(key): Path<String>,
    Json(body): Json<NoteBody>,
) -> Result<Json<WorkItemView>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let item = db_blocking(&state, move |conn| {
        let actor = actor_from_headers(conn, &user_id, &headers)?;
        bot_work_items::accept_item(conn, &user_id, &actor, &key, &body.note).map_err(bot_err)
    })
    .await?;
    super::bot_messages::kick_delivery(&state, &auth_user.user_id, &item.bot_id).await;
    show_todo(&state, &auth_user.user_id, &item).await;
    let view = db_blocking(&state, move |conn| {
        bot_work_items::view_item(conn, item, now_ms(), DEFAULT_STALE_DAYS).map_err(db_err)
    })
    .await?;
    Ok(Json(view))
}

async fn reject_item(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(key): Path<String>,
    Json(body): Json<NoteBody>,
) -> Result<Json<WorkItemView>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let item = db_blocking(&state, move |conn| {
        let actor = actor_from_headers(conn, &user_id, &headers)?;
        bot_work_items::reject_item(conn, &user_id, &actor, &key, &body.note).map_err(bot_err)
    })
    .await?;
    super::bot_messages::kick_delivery(&state, &auth_user.user_id, &item.bot_id).await;
    show_todo(&state, &auth_user.user_id, &item).await;
    let view = db_blocking(&state, move |conn| {
        bot_work_items::view_item(conn, item, now_ms(), DEFAULT_STALE_DAYS).map_err(db_err)
    })
    .await?;
    Ok(Json(view))
}

#[derive(Deserialize)]
struct AttachSessionBody {
    terminal_id: String,
    #[serde(default)]
    task_ref: Option<String>,
    /// The id of the task `task_ref` names, when the app knows it.
    #[serde(default)]
    task_id: Option<String>,
}

async fn attach_bot_session(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<AttachSessionBody>,
) -> Result<Json<TerminalBotView>, ApiErr> {
    let caller_id = auth_user.user_id.clone();
    let (bot, owner_user_id, is_owner) = db_blocking(&state, move |conn| {
        let (owner_uid, is_owner) =
            crate::db::space_members::resolve_bot_space_owner(conn, &caller_id, &id)
                .map_err(db_err)?
                .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "bot not found"))?;
        if let (Some(number), Some(task_id)) = (&body.task_ref, &body.task_id) {
            crate::db::task_ids::learn(conn, &owner_uid, number, task_id, now_ms())
                .map_err(db_err)?;
        }
        terminal_bots::attach_session(
            conn,
            &owner_uid,
            &id,
            &body.terminal_id,
            body.task_ref.as_deref(),
        )
        .map_err(bot_err)?;
        let bot = terminal_bots::get_bot(conn, &owner_uid, &id)
            .map_err(db_err)?
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "bot not found"))?;
        Ok((bot, owner_uid, is_owner))
    })
    .await?;
    hot_cache::invalidate_terminal_bots(&state, &owner_user_id);
    if !is_owner {
        hot_cache::invalidate_terminal_bots(&state, &auth_user.user_id);
    }
    state.manager.send_event(
        Some(owner_user_id.clone()),
        offdesk_protocol::BrowserEvent::TerminalBotsChanged {
            bot_id: bot.id.clone(),
            action: "session_attached".to_string(),
        },
    );
    let mut view = view_one(&state, &owner_user_id, bot).await?;
    if !is_owner {
        view.shared_role = Some(crate::db::space_members::ROLE_MEMBER.to_string());
    }
    Ok(Json(view))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/terminal-bots", post(adopt_bot).get(list_bots))
        .route("/api/terminal-bots/archived", get(list_archived_bots))
        .route("/api/terminal-bots/fork-from-session", post(fork_from_session))
        .route("/api/terminal-bots/by-terminal/{terminal_id}", get(bot_by_terminal))
        .route("/api/terminal-bots/{id}", patch(patch_bot).delete(archive_bot))
        .route("/api/terminal-bots/{id}/restore", post(restore_bot))
        .route("/api/terminal-bots/{id}/sessions", post(attach_bot_session))
        .route("/api/terminal-bots/{id}/messages", post(say_to_bot))
        .route("/api/terminal-bots/{id}/seen", put(mark_bot_seen))
        .route("/api/terminal-bots/{id}/hibernate", post(hibernate_bot))
        .route("/api/terminal-bots/{id}/wake", post(wake_bot))
        .route("/api/terminal-bots/{id}/restart", post(restart_bot))
        .route("/api/terminal-bots/{id}/upgrade-hooks", post(upgrade_bot_hooks))
        .route("/api/terminal-bots/{id}/switch-runtime", post(switch_bot_runtime))
        .route("/api/terminal-bots/{id}/runtime-mode", post(set_bot_runtime_mode))
        .route("/api/terminal-bots/{id}/model", get(get_bot_model).post(switch_bot_model))
        .route("/api/work-items", post(create_item).get(list_items))
        .route("/api/work-items/{id}", get(get_item).patch(patch_item))
        .route("/api/work-items/{id}/comments", post(comment_item))
        .route("/api/work-items/{id}/review", post(review_item))
        .route("/api/work-items/{id}/accept", post(accept_item))
        .route("/api/work-items/{id}/reject", post(reject_item))
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::{
        body::{to_bytes, Body},
        http::{header, Method, Request, StatusCode},
    };
    use r2d2::Pool;
    use r2d2_sqlite::SqliteConnectionManager;
    use serde_json::{json, Value};
    use tower::ServiceExt;

    use super::TERMINAL_ID_HEADER;
    use crate::{
        attach_router::HubRouter, auth::sign_jwt, machine_manager::MachineManager, AppState,
    };

    fn test_state() -> AppState {
        let pool = Pool::builder()
            .max_size(1)
            .build(SqliteConnectionManager::memory())
            .unwrap();
        let conn = pool.get().unwrap();
        crate::db::init_db(&conn).unwrap();
        for (user, machine) in [("user-a", "m-a"), ("user-b", "m-b")] {
            crate::db::users::create_user(&conn, user, "test", user, user, None, "admin").unwrap();
            crate::db::machines::ensure_machine_for_user(&conn, machine, user, machine, Some("linux"), Some("/tmp"))
                .unwrap();
        }
        for (term, machine) in [("t1", "m-a"), ("t2", "m-a"), ("t-plain", "m-a"), ("t-b", "m-b")] {
            crate::db::terminal_sessions::insert(&conn, term, machine, "t", "/tmp", 80, 24).unwrap();
        }
        crate::db::spaces::create_space(&conn, "s-b", "user-b", "Theirs", None, None, None, 0).unwrap();
        drop(conn);
        AppState {
            manager: Arc::new(MachineManager::new(pool.clone())),
            router: Arc::new(HubRouter::new()),
            db: pool,
            jwt_secret: "test-secret".to_string(),
            base_url: "http://localhost:4317".to_string(),
            dev_mode: false,
            github_client_id: None,
            github_client_secret: None,
            google_client_id: None,
            google_client_secret: None,
        }
    }

    async fn call(
        state: &AppState,
        method: Method,
        uri: &str,
        terminal: Option<&str>,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        call_with(state, method, uri, terminal, &[], body).await
    }

    async fn call_with(
        state: &AppState,
        method: Method,
        uri: &str,
        terminal: Option<&str>,
        extra_headers: &[(&str, &str)],
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let token = sign_jwt("user-a", &state.jwt_secret);
        let mut req = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header(header::CONTENT_TYPE, "application/json");
        if let Some(t) = terminal {
            req = req.header(TERMINAL_ID_HEADER, t);
        }
        for (k, v) in extra_headers {
            req = req.header(*k, *v);
        }
        let response = super::router()
            .with_state(state.clone())
            .oneshot(req.body(Body::from(body.map(|b| b.to_string()).unwrap_or_default())).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    #[tokio::test]
    async fn adopt_list_patch_archive_round_trip() {
        let state = test_state();
        let (status, bot) = call(
            &state, Method::POST, "/api/terminal-bots", None,
            Some(json!({"terminal_id": "t1", "name": "Probe", "role": "tests things"})),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{bot}");
        assert_eq!(bot["handle"], "probe");
        let id = bot["id"].as_str().unwrap().to_string();

        // Adopting again, or someone else's terminal, fails.
        let (status, _) = call(&state, Method::POST, "/api/terminal-bots", None, Some(json!({"terminal_id": "t1", "name": "X"}))).await;
        assert_eq!(status, StatusCode::CONFLICT);
        let (status, _) = call(&state, Method::POST, "/api/terminal-bots", None, Some(json!({"terminal_id": "t-b", "name": "X"}))).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        // An explicit Space of another user is refused.
        let (status, _) = call(
            &state, Method::POST, "/api/terminal-bots", None,
            Some(json!({"terminal_id": "t2", "name": "Y", "space_id": "s-b"})),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        let (status, list) = call(&state, Method::GET, "/api/terminal-bots", None, None).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(list.as_array().unwrap().len(), 1);
        let (status, _) = call(&state, Method::GET, "/api/terminal-bots?space_id=s-b", None, None).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "foreign space is refused on list routes");

        let (status, by) = call(&state, Method::GET, "/api/terminal-bots/by-terminal/t1", None, None).await;
        assert_eq!((status, by["bot"]["id"].as_str()), (StatusCode::OK, Some(id.as_str())));
        let (_, by) = call(&state, Method::GET, "/api/terminal-bots/by-terminal/t-plain", None, None).await;
        assert!(by["bot"].is_null());

        let (status, patched) = call(&state, Method::PATCH, &format!("/api/terminal-bots/{id}"), None, Some(json!({"name": "Probe 2"}))).await;
        assert_eq!((status, patched["name"].as_str()), (StatusCode::OK, Some("Probe 2")));

        let (status, archived) = call(&state, Method::DELETE, &format!("/api/terminal-bots/{id}"), None, None).await;
        assert_eq!(status, StatusCode::OK);
        assert!(archived["archived_at"].is_number());
        let (_, list) = call(&state, Method::GET, "/api/terminal-bots", None, None).await;
        assert!(list.as_array().unwrap().is_empty());
        let (_, by) = call(&state, Method::GET, "/api/terminal-bots/by-terminal/t1", None, None).await;
        assert!(by["bot"].is_null());
    }

    #[tokio::test]
    async fn default_space_is_null_and_lists_filter_all_space_or_unscoped() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::spaces::create_space(&conn, "s-a", "user-a", "A", None, None, None, 0).unwrap();
        }
        // No group Space and no explicit one: Default, which is null. No Space row is created.
        let (status, dflt) = call(&state, Method::POST, "/api/terminal-bots", None, Some(json!({"terminal_id": "t1", "name": "Dflt"}))).await;
        assert_eq!(status, StatusCode::CREATED, "{dflt}");
        assert!(dflt["space_id"].is_null());
        let (_, in_a) = call(&state, Method::POST, "/api/terminal-bots", None, Some(json!({"terminal_id": "t2", "name": "InA", "space_id": "s-a"}))).await;
        assert_eq!(in_a["space_id"], "s-a");
        {
            let conn = state.db.get().unwrap();
            assert_eq!(crate::db::spaces::list_spaces(&conn, "user-a").unwrap().len(), 1);
        }

        let count = |v: &Value| v.as_array().unwrap().len();
        let (_, all) = call(&state, Method::GET, "/api/terminal-bots", None, None).await;
        let (_, only_a) = call(&state, Method::GET, "/api/terminal-bots?space_id=s-a", None, None).await;
        let (_, unscoped) = call(&state, Method::GET, "/api/terminal-bots?unscoped=true", None, None).await;
        assert_eq!((count(&all), count(&only_a), count(&unscoped)), (2, 1, 1));
        assert_eq!(unscoped[0]["name"], "Dflt");
        let (status, _) = call(&state, Method::GET, "/api/terminal-bots?space_id=s-a&unscoped=true", None, None).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);

        // Items inherit the Bot's Space (null for Default) and filter the same way.
        call(&state, Method::POST, "/api/work-items", Some("t1"), Some(json!({"title": "default item"}))).await;
        let (_, item_a) = call(&state, Method::POST, "/api/work-items", Some("t2"), Some(json!({"title": "a item"}))).await;
        assert_eq!(item_a["space_id"], "s-a");
        let (_, all) = call(&state, Method::GET, "/api/work-items", None, None).await;
        let (_, only_a) = call(&state, Method::GET, "/api/work-items?space_id=s-a", None, None).await;
        let (_, unscoped) = call(&state, Method::GET, "/api/work-items?unscoped=true", None, None).await;
        assert_eq!((count(&all), count(&only_a), count(&unscoped)), (2, 1, 1));
        assert!(unscoped[0]["space_id"].is_null());
        let (status, _) = call(&state, Method::GET, "/api/work-items?space_id=s-b", None, None).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "foreign Space rejected");

        // Patch: explicit null moves to Default (and re-stamps items); omitted keeps; "" is Default too.
        let id = in_a["id"].as_str().unwrap();
        let uri = format!("/api/terminal-bots/{id}");
        let (_, kept) = call(&state, Method::PATCH, &uri, None, Some(json!({"name": "InA2"}))).await;
        assert_eq!(kept["space_id"], "s-a");
        let (status, moved) = call(&state, Method::PATCH, &uri, None, Some(json!({"space_id": null}))).await;
        assert_eq!(status, StatusCode::OK);
        assert!(moved["space_id"].is_null());
        let (_, unscoped) = call(&state, Method::GET, "/api/work-items?unscoped=true", None, None).await;
        assert_eq!(count(&unscoped), 2);
        call(&state, Method::PATCH, &uri, None, Some(json!({"space_id": "s-a"}))).await;
        let (_, blank) = call(&state, Method::PATCH, &uri, None, Some(json!({"space_id": ""}))).await;
        assert!(blank["space_id"].is_null());
        let (status, _) = call(&state, Method::PATCH, &uri, None, Some(json!({"space_id": "s-b"}))).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "foreign Space rejected on patch");
    }

    #[tokio::test]
    async fn an_actor_header_cannot_turn_a_bot_terminal_into_the_owner() {
        let state = test_state();
        call(&state, Method::POST, "/api/terminal-bots", None, Some(json!({"terminal_id": "t1", "name": "A"}))).await;
        call(&state, Method::POST, "/api/terminal-bots", None, Some(json!({"terminal_id": "t2", "name": "B"}))).await;
        call(&state, Method::POST, "/api/work-items", Some("t1"), Some(json!({"title": "mine"}))).await;
        // Bot B claims to be the owner: still Bot B, so still forbidden on A's item.
        for claim in ["owner", "Owner"] {
            let (status, _) = call_with(
                &state, Method::PATCH, "/api/work-items/1", Some("t2"),
                &[("x-offdesk-actor", claim)], Some(json!({"status": "canceled", "note": "x"})),
            )
            .await;
            assert_eq!(status, StatusCode::FORBIDDEN);
        }
        // And a Bot's own cancel is recorded as the bot's, never the owner's.
        let (status, item) = call_with(
            &state, Method::PATCH, "/api/work-items/1", Some("t1"),
            &[("x-offdesk-actor", "owner")], Some(json!({"status": "canceled", "note": "dropping"})),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(item["canceled_by_owner"], false);
        // A non-bot terminal with the header is still `not a bot terminal`.
        let (status, body) = call_with(
            &state, Method::POST, "/api/work-items", Some("t-plain"),
            &[("x-offdesk-actor", "owner")], Some(json!({"title": "x"})),
        )
        .await;
        assert_eq!((status, body["error"].as_str()), (StatusCode::BAD_REQUEST, Some("not a bot terminal")));
    }

    /// OFF-216: in a conversation started on a Cloud task, the first item is that task.
    #[tokio::test]
    async fn work_in_a_conversation_on_a_task_is_that_task() {
        let state = test_state();
        call(&state, Method::POST, "/api/terminal-bots", None, Some(json!({"terminal_id": "t1", "name": "A"}))).await;
        state
            .db
            .get()
            .unwrap()
            .execute(
                "INSERT INTO agent_runs (id, machine_id, terminal_id, agent, status, started_at, updated_at, external_ref)
                 SELECT 'r1', machine_id, id, 'claude', 'working', 1, 1, 'OFF-216' FROM terminal_sessions WHERE id = 't1'",
                [],
            )
            .unwrap();
        let add = |title: &str| call(&state, Method::POST, "/api/work-items", Some("t1"), Some(json!({ "title": title })));
        let (status, first) = add("Merge the tasks").await;
        assert_eq!((status, first["ref"].as_str(), first["assigned"].as_bool()), (StatusCode::CREATED, Some("OFF-216"), Some(true)), "{first}");
        // The person gave it out: only they close it
        let done = Some(json!({"status": "done", "note": "ok"}));
        let (status, _) = call(&state, Method::PATCH, "/api/work-items/OFF-216", Some("t1"), done.clone()).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        // A part split off is a task of its own, and the Bot's to close
        let (_, part) = add("Rename the statuses").await;
        assert_eq!((part["ref"].as_str(), part["assigned"].as_bool()), (Some("ODK-2"), Some(false)), "{part}");
        let (status, _) = call(&state, Method::PATCH, "/api/work-items/odk-2", Some("t1"), done).await;
        assert_eq!(status, StatusCode::OK);
        // Its old number still opens it
        let (_, old) = call(&state, Method::GET, "/api/work-items/2", None, None).await;
        assert_eq!(old["id"], part["id"]);
    }

    #[tokio::test]
    async fn item_flow_with_bot_and_owner_actors() {
        let state = test_state();
        let (_, a) = call(&state, Method::POST, "/api/terminal-bots", None, Some(json!({"terminal_id": "t1", "name": "A"}))).await;
        let (_, b) = call(&state, Method::POST, "/api/terminal-bots", None, Some(json!({"terminal_id": "t2", "name": "B"}))).await;
        let a_id = a["id"].as_str().unwrap().to_string();

        // The bot adds an item from its own terminal.
        let (status, item) = call(&state, Method::POST, "/api/work-items", Some("t1"), Some(json!({"title": "Ship it", "done_means": "merged"}))).await;
        assert_eq!(status, StatusCode::CREATED, "{item}");
        assert_eq!((item["number"].as_i64(), item["bot_id"].as_str()), (Some(1), Some(a_id.as_str())));
        assert_eq!(item["stale"], false);

        // A terminal that is not a bot is refused; so is the UI without a bot id.
        let (status, body) = call(&state, Method::POST, "/api/work-items", Some("t-plain"), Some(json!({"title": "x"}))).await;
        assert_eq!((status, body["error"].as_str()), (StatusCode::BAD_REQUEST, Some("not a bot terminal")));
        let (status, _) = call(&state, Method::POST, "/api/work-items", None, Some(json!({"title": "x"}))).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);

        // The other bot cannot change or comment on it.
        let (status, _) = call(&state, Method::PATCH, "/api/work-items/1", Some("t2"), Some(json!({"status": "review"}))).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        let (status, _) = call(&state, Method::POST, "/api/work-items/1/comments", Some("t2"), Some(json!({"text": "hi"}))).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        let _ = b;

        // Waiting needs a reason.
        let (status, _) = call(&state, Method::PATCH, "/api/work-items/1", Some("t1"), Some(json!({"status": "waiting"}))).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let (status, waiting) = call(&state, Method::PATCH, "/api/work-items/1", Some("t1"), Some(json!({"status": "waiting", "waiting_on": "CI"}))).await;
        assert_eq!((status, waiting["waiting_on"].as_str()), (StatusCode::OK, Some("CI")));

        // The owner (UI, no header) cancels; the bot cannot reopen.
        let (status, canceled) = call(&state, Method::PATCH, "/api/work-items/1", None, Some(json!({"status": "canceled", "note": "dropped"}))).await;
        assert_eq!((status, canceled["canceled_by_owner"].as_bool()), (StatusCode::OK, Some(true)));
        let (status, _) = call(&state, Method::PATCH, "/api/work-items/1", Some("t1"), Some(json!({"status": "working"}))).await;
        assert_eq!(status, StatusCode::FORBIDDEN);

        // Detail by number and by id, with events in order.
        let (status, detail) = call(&state, Method::GET, "/api/work-items/1", None, None).await;
        assert_eq!(status, StatusCode::OK);
        let kinds: Vec<_> = detail["events"].as_array().unwrap().iter().map(|e| e["kind"].as_str().unwrap()).collect();
        assert_eq!(kinds, ["made", "status", "status"]);
        let id = detail["id"].as_str().unwrap();
        let (status, by_id) = call(&state, Method::GET, &format!("/api/work-items/{id}"), None, None).await;
        assert_eq!((status, by_id["number"].as_i64()), (StatusCode::OK, Some(1)));

        // Closed items are hidden by default, and foreign Spaces are refused.
        let (_, open) = call(&state, Method::GET, "/api/work-items", None, None).await;
        assert!(open.as_array().unwrap().is_empty());
        let (_, all) = call(&state, Method::GET, "/api/work-items?include_closed=true", None, None).await;
        assert_eq!(all.as_array().unwrap().len(), 1);
        let (status, _) = call(&state, Method::GET, "/api/work-items?space_id=s-b", None, None).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let (status, _) = call(&state, Method::GET, "/api/work-items/999", None, None).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn manager_flag_is_owner_only_and_list_carries_state_fields() {
        let state = test_state();
        let (status, mgr) = call(
            &state, Method::POST, "/api/terminal-bots", None,
            Some(json!({"terminal_id": "t1", "name": "Boss", "is_manager": true})),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{mgr}");
        assert_eq!(mgr["is_manager"], true);
        let (_, worker) = call(&state, Method::POST, "/api/terminal-bots", None, Some(json!({"terminal_id": "t2", "name": "Worker"}))).await;
        assert_eq!(worker["is_manager"], false);
        let worker_id = worker["id"].as_str().unwrap().to_string();
        let mgr_id = mgr["id"].as_str().unwrap().to_string();

        // A Bot actor cannot set or clear manager flags: not on itself, not on others, not on adopt.
        let (status, body) = call(&state, Method::PATCH, &format!("/api/terminal-bots/{worker_id}"), Some("t2"), Some(json!({"is_manager": true}))).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
        let (status, _) = call(&state, Method::PATCH, &format!("/api/terminal-bots/{mgr_id}"), Some("t1"), Some(json!({"is_manager": false}))).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        let (status, _) = call(&state, Method::POST, "/api/terminal-bots", Some("t1"), Some(json!({"terminal_id": "t-plain", "name": "X", "is_manager": true}))).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        // A Bot may still rename itself without touching the flag.
        let (status, _) = call(&state, Method::PATCH, &format!("/api/terminal-bots/{worker_id}"), Some("t2"), Some(json!({"name": "Worker 2"}))).await;
        assert_eq!(status, StatusCode::OK);
        // The owner switches the manager; the old one loses the flag.
        let (status, switched) = call(&state, Method::PATCH, &format!("/api/terminal-bots/{worker_id}"), None, Some(json!({"is_manager": true}))).await;
        assert_eq!((status, switched["is_manager"].as_bool()), (StatusCode::OK, Some(true)));
        let (_, list) = call(&state, Method::GET, "/api/terminal-bots", None, None).await;
        let flags: Vec<_> = list.as_array().unwrap().iter().map(|b| (b["name"].as_str().unwrap(), b["is_manager"].as_bool().unwrap())).collect();
        assert_eq!(flags, [("Boss", false), ("Worker 2", true)]);
        // Moving a manager into a Space that has one is a 409 with a clear message.
        {
            let conn = state.db.get().unwrap();
            crate::db::spaces::create_space(&conn, "s-a", "user-a", "A", None, None, None, 0).unwrap();
        }
        call(&state, Method::PATCH, &format!("/api/terminal-bots/{mgr_id}"), None, Some(json!({"space_id": "s-a", "is_manager": true}))).await;
        let (status, body) = call(&state, Method::PATCH, &format!("/api/terminal-bots/{mgr_id}"), None, Some(json!({"space_id": null}))).await;
        assert_eq!(status, StatusCode::CONFLICT, "{body}");
        assert!(body["error"].as_str().unwrap().contains("already has a manager"));

        // List and by-terminal rows carry the state fields; an offline machine is unreachable.
        let (_, list) = call(&state, Method::GET, "/api/terminal-bots", None, None).await;
        let row = &list.as_array().unwrap()[0];
        for key in ["open_items", "open_asks", "open_reviews", "reachable", "agent_present", "run_reporting", "terminal_title", "cwd", "run_status"] {
            assert!(row.get(key).is_some(), "missing {key} in {row}");
        }
        assert_eq!((row["open_items"].as_i64(), row["reachable"].as_bool(), row["agent_present"].as_bool()), (Some(0), Some(false), Some(false)));
        assert!(row["run_status"].is_null());
        let (_, by) = call(&state, Method::GET, "/api/terminal-bots/by-terminal/t2", None, None).await;
        assert_eq!(by["bot"]["open_asks"], 0);
        assert_eq!(by["bot"]["terminal_title"], "t");
        assert_eq!(by["bot"]["cwd"], "/tmp");
    }

    #[tokio::test]
    async fn only_a_space_manager_bot_may_adopt_into_its_own_space() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            for id in ["s-a", "s-c"] {
                crate::db::spaces::create_space(&conn, id, "user-a", id, None, None, None, 0).unwrap();
            }
        }
        let (status, _) = call(&state, Method::POST, "/api/terminal-bots", None, Some(json!({"terminal_id": "t1", "name": "Boss", "space_id": "s-a", "is_manager": true}))).await;
        assert_eq!(status, StatusCode::CREATED);
        let (status, _) = call(&state, Method::POST, "/api/terminal-bots", None, Some(json!({"terminal_id": "t2", "name": "Worker", "space_id": "s-a"}))).await;
        assert_eq!(status, StatusCode::CREATED);

        // A plain worker may not start Bots
        let adopt = |space: Option<&str>, manager: bool| {
            let mut body = json!({"terminal_id": "t-plain", "name": "New", "is_manager": manager});
            if let Some(space) = space {
                body["space_id"] = json!(space);
            }
            body
        };
        let (status, body) = call(&state, Method::POST, "/api/terminal-bots", Some("t2"), Some(adopt(None, false))).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
        // The manager: never a manager, never into another Space
        let (status, _) = call(&state, Method::POST, "/api/terminal-bots", Some("t1"), Some(adopt(None, true))).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        let (status, body) = call(&state, Method::POST, "/api/terminal-bots", Some("t1"), Some(adopt(Some("s-c"), false))).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
        // A non-Bot terminal cannot adopt a different terminal
        let (status, _) = call(&state, Method::POST, "/api/terminal-bots", Some("t-other"), Some(adopt(None, false))).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        // Into its own Space (named or implied) it works
        let (status, bot) = call(&state, Method::POST, "/api/terminal-bots", Some("t1"), Some(adopt(None, false))).await;
        assert_eq!(status, StatusCode::CREATED, "{bot}");
        assert_eq!((bot["space_id"].as_str(), bot["is_manager"].as_bool()), (Some("s-a"), Some(false)));
    }

    #[tokio::test]
    async fn a_plain_terminal_may_self_adopt_but_not_as_manager_or_another_terminal() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::spaces::create_space(&conn, "s-blog", "user-a", "Blog", None, None, None, 0).unwrap();
        }
        // Cannot adopt a different terminal
        let (status, _) = call(
            &state,
            Method::POST,
            "/api/terminal-bots",
            Some("t-plain"),
            Some(json!({"terminal_id": "t-other", "name": "Other"})),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        // Cannot self-adopt as Space manager
        let (status, _) = call(
            &state,
            Method::POST,
            "/api/terminal-bots",
            Some("t-plain"),
            Some(json!({"terminal_id": "t-plain", "name": "WeChat", "is_manager": true})),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        // Can self-adopt as a regular Agent into a Space
        let (status, bot) = call(
            &state,
            Method::POST,
            "/api/terminal-bots",
            Some("t-plain"),
            Some(json!({
                "terminal_id": "t-plain",
                "name": "WeChat Writer",
                "handle": "wechat",
                "role": "Write WeChat articles",
                "space_id": "s-blog"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{bot}");
        assert_eq!(bot["handle"].as_str(), Some("wechat"));
        assert_eq!(bot["space_id"].as_str(), Some("s-blog"));
        assert_eq!(bot["is_manager"].as_bool(), Some(false));
    }

    /// Like `call`, but through the merged router so the message routes are reachable.
    async fn call_all(
        state: &AppState,
        method: Method,
        uri: &str,
        terminal: Option<&str>,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let token = sign_jwt("user-a", &state.jwt_secret);
        let mut req = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header(header::CONTENT_TYPE, "application/json");
        if let Some(t) = terminal {
            req = req.header(TERMINAL_ID_HEADER, t);
        }
        let response = super::router()
            .merge(crate::routes::bot_messages::router())
            .with_state(state.clone())
            .oneshot(req.body(Body::from(body.map(|b| b.to_string()).unwrap_or_default())).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    #[tokio::test]
    async fn delegation_flow_over_http_handoff_review_accept_and_reject() {
        let state = test_state();
        call(&state, Method::POST, "/api/terminal-bots", None, Some(json!({"terminal_id": "t1", "name": "Boss"}))).await;
        call(&state, Method::POST, "/api/terminal-bots", None, Some(json!({"terminal_id": "t2", "name": "Worker"}))).await;

        // Not a Bot terminal, no kind, no target: refused. No machine is connected, so the
        // message stays pending.
        let (status, _) = call_all(&state, Method::POST, "/api/bot-messages", Some("t-plain"), Some(json!({"kind": "question", "to": "@worker", "text": "x"}))).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let (status, _) = call_all(&state, Method::POST, "/api/bot-messages", Some("t1"), Some(json!({"kind": "shout", "to": "@worker", "text": "x"}))).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let (status, body) = call_all(&state, Method::POST, "/api/bot-messages", Some("t1"), Some(json!({"kind": "handoff", "to": "@worker", "text": "Fix it"}))).await;
        assert_eq!((status, body["error"].as_str().map(|e| e.contains("done_means"))), (StatusCode::BAD_REQUEST, Some(true)), "{body}");
        let (status, body) = call_all(&state, Method::POST, "/api/bot-messages", Some("t1"), Some(json!({"kind": "question", "to": "@boss", "text": "me?"}))).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");

        let (status, msg) = call_all(
            &state, Method::POST, "/api/bot-messages", Some("t1"),
            Some(json!({"kind": "handoff", "to": "@worker", "text": "Fix the redirect", "done_means": "test green", "work_kind": "code"})),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{msg}");
        assert_eq!((msg["kind"].as_str(), msg["delivery_status"].as_str(), msg["item_number"].as_i64()), (Some("handoff"), Some("pending"), Some(1)));
        assert_eq!((msg["from_handle"].as_str(), msg["to_handle"].as_str()), (Some("boss"), Some("worker")));

        // The requester reads what it handed over; the worker has no such items.
        let (_, mine) = call_all(&state, Method::GET, "/api/work-items?requested_by=me", Some("t1"), None).await;
        assert_eq!(mine.as_array().unwrap().len(), 1);
        assert_eq!((mine[0]["requested_by_handle"].as_str(), mine[0]["kind"].as_str()), (Some("boss"), Some("code")));
        let (_, theirs) = call_all(&state, Method::GET, "/api/work-items?requested_by=me", Some("t2"), None).await;
        assert!(theirs.as_array().unwrap().is_empty());
        let (status, _) = call_all(&state, Method::GET, "/api/work-items?requested_by=me", None, None).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "`me` needs a bot terminal");

        // The worker cannot close it or fake the hand-back; a code item needs a PR or diff.
        let (status, _) = call_all(&state, Method::PATCH, "/api/work-items/1", Some("t2"), Some(json!({"status": "done", "note": "x"}))).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        let (status, body) = call_all(&state, Method::POST, "/api/work-items/1/review", Some("t2"), Some(json!({"note": "done"}))).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        let (status, item) = call_all(&state, Method::POST, "/api/work-items/1/review", Some("t2"), Some(json!({"pr": "https://example.com/pr/9", "note": "ready"}))).await;
        assert_eq!((status, item["status"].as_str()), (StatusCode::OK, Some("review")), "{item}");
        // Only the requester or the owner judge it: the worker and the owner-less bystander cannot.
        let (status, _) = call_all(&state, Method::POST, "/api/work-items/1/accept", Some("t2"), Some(json!({"note": "mine is fine"}))).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        let (status, _) = call_all(&state, Method::POST, "/api/work-items/1/accept", Some("t1"), Some(json!({}))).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "a note is required");
        let (status, back) = call_all(&state, Method::POST, "/api/work-items/1/reject", Some("t1"), Some(json!({"note": "needs a test"}))).await;
        assert_eq!((status, back["status"].as_str()), (StatusCode::OK, Some("working")), "{back}");
        call_all(&state, Method::POST, "/api/work-items/1/review", Some("t2"), Some(json!({"diff": "+x", "note": "added"}))).await;
        let (status, done) = call_all(&state, Method::POST, "/api/work-items/1/accept", Some("t1"), Some(json!({"note": "verified"}))).await;
        assert_eq!((status, done["status"].as_str(), done["close_note"].as_str()), (StatusCode::OK, Some("done"), Some("verified")), "{done}");

        // The owner sees the undelivered traffic (nothing is connected), narrowed by status.
        let (_, held) = call_all(&state, Method::GET, "/api/bot-messages?status=undelivered", None, None).await;
        let kinds: Vec<_> = held.as_array().unwrap().iter().map(|m| m["kind"].as_str().unwrap()).collect();
        assert!(kinds.contains(&"handoff") && kinds.contains(&"notice"), "{kinds:?}");
        let (status, _) = call_all(&state, Method::GET, "/api/bot-messages?status=bogus", None, None).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        // A Bot sees only its own traffic.
        let (_, boss_view) = call_all(&state, Method::GET, "/api/bot-messages", Some("t1"), None).await;
        let (_, worker_view) = call_all(&state, Method::GET, "/api/bot-messages?kind=notice", Some("t2"), None).await;
        assert!(boss_view.as_array().unwrap().len() >= 2);
        assert!(worker_view.as_array().unwrap().iter().all(|m| m["to_handle"] == "worker" || m["from_handle"] == "worker"));
        // The owner can hand off and accept without a header.
        let (status, owner_msg) = call_all(&state, Method::POST, "/api/bot-messages", None, Some(json!({"kind": "handoff", "to": "@worker", "text": "Owner task", "done_means": "ok"}))).await;
        assert_eq!(status, StatusCode::CREATED, "{owner_msg}");
        let n = owner_msg["item_number"].as_i64().unwrap();
        call_all(&state, Method::POST, &format!("/api/work-items/{n}/review"), Some("t2"), Some(json!({"note": "done"}))).await;
        let (status, _) = call_all(&state, Method::POST, &format!("/api/work-items/{n}/accept"), None, Some(json!({"note": "thanks"}))).await;
        assert_eq!(status, StatusCode::OK);
    }
    fn queued_lines(state: &AppState) -> Vec<String> {
        let conn = state.db.get().unwrap();
        let mut stmt = conn.prepare("SELECT text FROM bot_messages WHERE delivery_status = 'pending' ORDER BY created_at").unwrap();
        stmt.query_map([], |r| r.get::<_, String>(0)).unwrap().map(Result::unwrap).collect()
    }

    async fn adopt(state: &AppState, terminal: &str, name: &str) -> String {
        let (status, bot) = call(state, Method::POST, "/api/terminal-bots", None, Some(json!({"terminal_id": terminal, "name": name}))).await;
        assert_eq!(status, StatusCode::CREATED, "{bot}");
        bot["id"].as_str().unwrap().to_string()
    }

    #[tokio::test]
    async fn the_owner_can_message_any_bot_through_the_guarded_queue() {
        let state = test_state();
        let a = adopt(&state, "t1", "A").await;
        let b = adopt(&state, "t2", "B").await;
        let (status, sent) = call(&state, Method::POST, &format!("/api/terminal-bots/{a}/messages"), None, Some(json!({"text": "  查一下\n日志 "}))).await;
        assert_eq!(status, StatusCode::OK, "{sent}");
        assert_eq!(sent["queued"], true);
        let message_id = sent["message_id"].as_str().unwrap().to_string();
        assert!(!message_id.is_empty());
        assert_eq!(queued_lines(&state), vec!["[Offdesk] 用户：查一下 日志".to_string()]);
        let to_bot: String = state.db.get().unwrap()
            .query_row("SELECT to_bot_id FROM bot_messages WHERE id = ?1", [&message_id], |r| r.get(0)).unwrap();
        assert_eq!(to_bot, a);

        // A Bot's terminal can never speak as the owner
        for (terminal, target) in [("t1", &b), ("t2", &b), ("t1", &a)] {
            let (status, _) = call(&state, Method::POST, &format!("/api/terminal-bots/{target}/messages"), Some(terminal), Some(json!({"text": "hi"}))).await;
            assert_eq!(status, StatusCode::FORBIDDEN, "{terminal}->{target}");
        }
        // Bad text, unknown and foreign Bots
        let uri = format!("/api/terminal-bots/{a}/messages");
        assert_eq!(call(&state, Method::POST, &uri, None, Some(json!({"text": "   "}))).await.0, StatusCode::BAD_REQUEST);
        assert_eq!(call(&state, Method::POST, "/api/terminal-bots/nope/messages", None, Some(json!({"text": "hi"}))).await.0, StatusCode::NOT_FOUND);
        {
            let conn = state.db.get().unwrap();
            let other = crate::db::terminal_bots::adopt_terminal(
                &conn, "user-b",
                &crate::db::terminal_bots::AdoptRequest { terminal_id: "t-b", name: "Z", role: None, handle: None, space_id: None, is_manager: false },
            ).unwrap();
            drop(conn);
            let (status, _) = call(&state, Method::POST, &format!("/api/terminal-bots/{}/messages", other.id), None, Some(json!({"text": "hi"}))).await;
            assert_eq!(status, StatusCode::NOT_FOUND, "another user's Bot");
        }
        // Archived Bots get nothing
        let (status, _) = call(&state, Method::DELETE, &format!("/api/terminal-bots/{b}"), None, None).await;
        assert_eq!(status, StatusCode::OK);
        let (status, _) = call(&state, Method::POST, &format!("/api/terminal-bots/{b}/messages"), None, Some(json!({"text": "hi"}))).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(queued_lines(&state).len(), 1, "only the first line was queued");
    }

    #[tokio::test]
    async fn unread_follows_who_spoke_last_and_seen_syncs_by_user() {
        let state = test_state();
        let a = adopt(&state, "t1", "A").await;
        let _b = adopt(&state, "t2", "B").await;
        let view = |list: &Value, id: &str| list.as_array().unwrap().iter().find(|b| b["id"] == id).unwrap().clone();
        let (_, list) = call(&state, Method::GET, "/api/terminal-bots", None, None).await;
        let v = view(&list, &a);
        assert_eq!((v["last_text"].clone(), v["last_role"].clone(), v["unread"].clone()), (Value::Null, Value::Null, json!(false)));

        let say = |role: &'static str, text: &str, at: i64| {
            let conn = state.db.get().unwrap();
            let p = crate::db::bot_previews::Preview { text: text.into(), role, at_ms: Some(at) };
            crate::db::bot_previews::save_preview(&conn, &a, &p, at).unwrap();
        };
        let now = crate::db::now_ms();
        say("assistant", "做完了", now - 1_000);
        let (_, list) = call(&state, Method::GET, "/api/terminal-bots", None, None).await;
        let v = view(&list, &a);
        assert_eq!((v["last_text"].as_str(), v["last_role"].as_str(), v["unread"].clone()), (Some("做完了"), Some("assistant"), json!(true)));
        assert_eq!(v["last_at"], json!(now - 1_000));

        // A Bot's terminal can't mark it seen; an archived or unknown Bot is 404
        assert_eq!(call(&state, Method::PUT, &format!("/api/terminal-bots/{a}/seen"), Some("t2"), None).await.0, StatusCode::FORBIDDEN);
        assert_eq!(call(&state, Method::PUT, "/api/terminal-bots/nope/seen", None, None).await.0, StatusCode::NOT_FOUND);
        let (status, seen) = call(&state, Method::PUT, &format!("/api/terminal-bots/{a}/seen"), None, None).await;
        assert_eq!(status, StatusCode::OK, "{seen}");
        let (_, list) = call(&state, Method::GET, "/api/terminal-bots", None, None).await;
        assert_eq!(view(&list, &a)["unread"], json!(false));

        // The owner speaking is not unread; a later Bot message is
        say("user", "好的", now + 5_000_000);
        let (_, list) = call(&state, Method::GET, "/api/terminal-bots", None, None).await;
        assert_eq!(view(&list, &a)["unread"], json!(false));
        say("assistant", "还有一件事", now + 6_000_000);
        let (_, list) = call(&state, Method::GET, "/api/terminal-bots", None, None).await;
        assert_eq!(view(&list, &a)["unread"], json!(true));
        // Marking seen again never moves it back
        let first = seen["seen_at"].as_i64().unwrap();
        let (_, again) = call(&state, Method::PUT, &format!("/api/terminal-bots/{a}/seen"), None, None).await;
        assert!(again["seen_at"].as_i64().unwrap() >= first);
    }

    #[tokio::test]
    async fn hibernate_wake_and_patch_endpoints_enforce_owner_and_state_machine() {
        use offdesk_protocol::{
            HubToMachine, MachineInfo, MachineToHub, RunAgent, TerminalInfo,
            TERMINAL_HIBERNATE_CAPABILITY,
        };

        let state = test_state();
        let bot_id = adopt(&state, "t1", "Worker").await;

        // Machine offline -> hibernate & wake return 409 Conflict.
        let (st, _) = call(&state, Method::POST, &format!("/api/terminal-bots/{bot_id}/hibernate"), None, None).await;
        assert_eq!(st, StatusCode::CONFLICT);

        // PATCH keep_awake & idle_ttl_minutes: owner succeeds, Bot actor gets 403.
        let (st, _) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{bot_id}"),
            Some("t1"),
            Some(json!({"keep_awake": true})),
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);
        let (st, patched) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{bot_id}"),
            None,
            Some(json!({"keep_awake": true, "idle_ttl_minutes": 15})),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{patched}");
        assert_eq!(patched["keep_awake"], true);
        assert_eq!(patched["idle_ttl_minutes"], 15);
        let (st, cleared) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{bot_id}"),
            None,
            Some(json!({"keep_awake": false, "idle_ttl_minutes": null})),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(cleared["keep_awake"], false);
        assert!(cleared["idle_ttl_minutes"].is_null());

        // Bot actor cannot call hibernate or wake.
        assert_eq!(
            call(&state, Method::POST, &format!("/api/terminal-bots/{bot_id}/hibernate"), Some("t1"), None).await.0,
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            call(&state, Method::POST, &format!("/api/terminal-bots/{bot_id}/wake"), Some("t1"), None).await.0,
            StatusCode::FORBIDDEN
        );

        // Register online node supporting hibernation.
        let (_conn_id, mut rx) = state
            .manager
            .register_machine_with_capabilities(
                MachineInfo {
                    id: "m-a".into(),
                    name: "m-a".into(),
                    os: "linux".into(),
                    home_dir: "/tmp".into(),
                    production: false,
                },
                Some("user-a".into()),
                vec![TERMINAL_HIBERNATE_CAPABILITY.into()],
            )
            .await;
        state
            .manager
            .handle_machine_message(
                "m-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![TerminalInfo {
                        id: "t1".into(),
                        machine_id: "m-a".into(),
                        title: "t".into(),
                        cwd: "/tmp".into(),
                        title_source: Default::default(),
                        workspace_group_id: None,
                        cols: 80,
                        rows: 24,
                        reachable: true,
                        attention: None,
                        opened_by: None,
                        last_activity_ms: None,
                        last_message_ms: None,
                        last_said: None,
                        custom_title: None,
                    }],
                },
            )
            .await;

        // Responder answers HibernateTerminal with TerminalHibernated and records WakeTerminal.
        let mgr = state.manager.clone();
        let wake_count = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let wake_count_bg = wake_count.clone();
        let responder = tokio::spawn(async move {
            while let Some(cmd) = rx.recv().await {
                match cmd {
                    HubToMachine::HibernateTerminal { request_id, terminal_id, require_idle } => {
                        assert!(!require_idle, "manual hibernate sets require_idle=false");
                        mgr.handle_machine_message(
                            "m-a",
                            MachineToHub::TerminalHibernated {
                                request_id,
                                terminal_id,
                                resume_argv: vec!["claude".into(), "--resume".into(), "s-1".into()],
                                agent: Some(RunAgent::Claude),
                                session_id: Some("s-1".into()),
                                cwd: "/tmp".into(),
                                cols: 80,
                                rows: 24,
                                freed_bytes: 100_000,
                            },
                        )
                        .await;
                    }
                    HubToMachine::WakeTerminal { .. } => {
                        wake_count_bg.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    }
                    _ => {}
                }
            }
        });

        let (st, hib) = call(&state, Method::POST, &format!("/api/terminal-bots/{bot_id}/hibernate"), None, None).await;
        assert_eq!(st, StatusCode::OK, "{hib}");
        assert_eq!(hib["bot"]["sleep_state"], "hibernated");
        assert!(hib["bot"]["hibernated_at"].is_number());

        // Sending a message to a hibernated Bot queues it and triggers WakeTerminal!
        let (st, sent) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/messages"),
            None,
            Some(json!({"text": "wake up"})),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{sent}");
        assert_eq!(sent["queued"], true);

        // Calling POST /wake while already waking is idempotent (no duplicate WakeTerminal).
        let (st, woke) = call(&state, Method::POST, &format!("/api/terminal-bots/{bot_id}/wake"), None, None).await;
        assert_eq!(st, StatusCode::OK, "{woke}");
        assert_eq!(woke["bot"]["sleep_state"], "waking");

        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        assert_eq!(wake_count.load(std::sync::atomic::Ordering::SeqCst), 1);
        responder.abort();
    }

    #[tokio::test]
    async fn adopt_hibernated_terminal_returns_409_and_upgrade_hooks_route_works() {
        use offdesk_protocol::{
            HubToMachine, MachineInfo, MachineToHub, RunAgent, TerminalInfo,
            TERMINAL_HIBERNATE_CAPABILITY,
        };

        let state = test_state();
        let (_, mut rx) = state
            .manager
            .register_machine_with_capabilities(
                MachineInfo {
                    id: "m-a".into(),
                    name: "m-a".into(),
                    os: "linux".into(),
                    home_dir: "/tmp".into(),
                    production: false,
                },
                Some("user-a".into()),
                vec![TERMINAL_HIBERNATE_CAPABILITY.into()],
            )
            .await;
        {
            let conn = state.db.get().unwrap();
            crate::db::terminal_sessions::insert(&conn, "t-hib", "m-a", "claude", "/tmp", 80, 24)
                .unwrap();
            crate::db::terminal_sessions::mark_hibernated(
                &conn,
                "t-hib",
                1_700_000_000_000,
                "/tmp",
                80,
                24,
            )
            .unwrap();
            crate::db::terminal_sessions::insert(&conn, "t-up", "m-a", "claude", "/tmp", 80, 24)
                .unwrap();
        }
        // Adopting a hibernated terminal returns 409 Conflict.
        let (st, err) = call(
            &state,
            Method::POST,
            "/api/terminal-bots",
            None,
            Some(json!({"terminal_id": "t-hib", "name": "Ghost"})),
        )
        .await;
        assert_eq!(st, StatusCode::CONFLICT, "{err}");

        // Live terminal adopted -> upgrade-hooks requires owner, sends require_idle=true then wakes.
        let (st, created) = call(
            &state,
            Method::POST,
            "/api/terminal-bots",
            None,
            Some(json!({"terminal_id": "t-up", "name": "Adopted"})),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED, "{created}");
        let bot_id = created["id"].as_str().unwrap().to_string();

        // Bot actor cannot call upgrade-hooks (403).
        let (st, _) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/upgrade-hooks"),
            Some("t-up"),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);

        state
            .manager
            .handle_machine_message(
                "m-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![TerminalInfo {
                        id: "t-up".into(),
                        machine_id: "m-a".into(),
                        title: "claude".into(),
                        title_source: Default::default(),
                        cwd: "/tmp".into(),
                        workspace_group_id: None,
                        cols: 80,
                        rows: 24,
                        reachable: true,
                        attention: None,
                        opened_by: None,
                        last_activity_ms: None,
                        last_message_ms: None,
                        last_said: None,
                        custom_title: None,
                    }],
                },
            )
            .await;

        let mgr = state.manager.clone();
        let responder = tokio::spawn(async move {
            let Some(HubToMachine::HibernateTerminal {
                request_id,
                terminal_id,
                require_idle,
            }) = rx.recv().await
            else {
                panic!("expected HibernateTerminal");
            };
            assert!(require_idle);
            mgr.handle_machine_message(
                "m-a",
                MachineToHub::TerminalHibernated {
                    request_id,
                    terminal_id,
                    resume_argv: vec!["claude".into(), "--resume".into(), "s-u".into()],
                    agent: Some(RunAgent::Claude),
                    session_id: Some("s-u".into()),
                    cwd: "/tmp".into(),
                    cols: 80,
                    rows: 24,
                    freed_bytes: 50_000,
                },
            )
            .await;
            assert!(matches!(rx.recv().await, Some(HubToMachine::WakeTerminal { .. })));
        });

        let (st, resp) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/upgrade-hooks"),
            None,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{resp}");
        assert_eq!(resp["bot"]["sleep_state"], "waking");
        responder.await.unwrap();
    }

    #[tokio::test]
    async fn switch_runtime_route_enforces_owner_installed_busy_and_returns_updated_engine() {
        use offdesk_protocol::{
            AgentRunStatus, HubToMachine, InstalledAgent, MachineInfo, MachineToHub, RunAgent,
            TerminalInfo, TERMINAL_HIBERNATE_CAPABILITY,
        };

        let state = test_state();
        let (_conn_id, mut rx) = state
            .manager
            .register_machine_with_capabilities(
                MachineInfo {
                    id: "m-a".into(),
                    name: "m-a".into(),
                    os: "linux".into(),
                    home_dir: "/tmp".into(),
                    production: false,
                },
                Some("user-a".into()),
                vec![TERMINAL_HIBERNATE_CAPABILITY.into()],
            )
            .await;
        state
            .manager
            .handle_machine_message(
                "m-a",
                MachineToHub::InstalledAgents {
                    agents: vec![
                        InstalledAgent { agent: RunAgent::Antigravity, version: None, models: vec![] },
                        InstalledAgent { agent: RunAgent::Codex, version: None, models: vec![] },
                    ],
                },
            )
            .await;
        state
            .manager
            .handle_machine_message(
                "m-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![TerminalInfo {
                        id: "t1".into(),
                        machine_id: "m-a".into(),
                        title: "agy".into(),
                        title_source: Default::default(),
                        cwd: "/tmp".into(),
                        workspace_group_id: None,
                        cols: 80,
                        rows: 24,
                        reachable: true,
                        attention: None,
                        opened_by: None,
                        last_activity_ms: None,
                        last_message_ms: None,
                        last_said: None,
                        custom_title: None,
                    }],
                },
            )
            .await;

        let bot_id = adopt(&state, "t1", "AgyBot").await;
        {
            let conn = state.db.get().unwrap();
            crate::db::agent_runs::insert(
                &conn,
                "m-a",
                "t1",
                RunAgent::Antigravity,
                "/tmp",
                AgentRunStatus::Working,
            )
            .unwrap();
        }

        // Bot actor gets 403 Forbidden.
        let (st, _) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/switch-runtime"),
            Some("t1"),
            Some(json!({"agent": "codex"})),
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);

        // Uninstalled agent (claude) gets 400 Bad Request.
        let (st, _) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/switch-runtime"),
            None,
            Some(json!({"agent": "claude"})),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST);

        // Busy Working Bot without force gets 409 Conflict.
        let (st, _) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/switch-runtime"),
            None,
            Some(json!({"agent": "codex"})),
        )
        .await;
        assert_eq!(st, StatusCode::CONFLICT);

        // Force switch succeeds, returning updated `engine = "codex"` immediately while waking!
        let mgr = state.manager.clone();
        let responder = tokio::spawn(async move {
            let Some(HubToMachine::HibernateTerminal { request_id, terminal_id, require_idle }) = rx.recv().await else {
                panic!("expected HibernateTerminal");
            };
            assert!(!require_idle);
            mgr.handle_machine_message(
                "m-a",
                MachineToHub::TerminalHibernated {
                    request_id,
                    terminal_id,
                    resume_argv: vec!["agy".into(), "--conversation".into(), "old-c".into()],
                    agent: Some(RunAgent::Antigravity),
                    session_id: Some("old-c".into()),
                    cwd: "/tmp".into(),
                    cols: 80,
                    rows: 24,
                    freed_bytes: 1000,
                },
            )
            .await;
            let Some(HubToMachine::WakeTerminal { agent, resume_argv, .. }) = rx.recv().await else {
                panic!("expected WakeTerminal");
            };
            assert_eq!(agent, Some(RunAgent::Codex));
            assert!(resume_argv.is_empty());
        });

        let (st, resp) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/switch-runtime"),
            None,
            Some(json!({"agent": "codex", "carry_context": false, "force": true})),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{resp}");
        assert_eq!(resp["bot"]["engine"], "codex");
        assert_eq!(resp["bot"]["sleep_state"], "waking");
        assert_eq!(resp["carried_messages"], 0);
        responder.await.unwrap();

        // GET /api/terminal-bots also immediately reports engine="codex" while waking!
        let (st, list) = call(&state, Method::GET, "/api/terminal-bots", None, None).await;
        assert_eq!(st, StatusCode::OK);
        let found = list.as_array().unwrap().iter().find(|b| b["id"] == bot_id).unwrap();
        assert_eq!(found["engine"], "codex");
        assert_eq!(found["sleep_state"], "waking");
    }

    #[tokio::test]
    async fn bot_model_route_enforces_self_or_owner_and_queues_self_same_engine_switch() {
        use offdesk_protocol::{
            AgentKey, AgentModelOption, AgentRunStatus, AgentSignal, HubToMachine, InstalledAgent,
            MachineInfo, MachineToHub, RunAgent, TerminalInfo, TERMINAL_HIBERNATE_CAPABILITY,
        };

        let state = test_state();
        let (_conn_id, mut rx) = state
            .manager
            .register_machine_with_capabilities(
                MachineInfo {
                    id: "m-a".into(),
                    name: "m-a".into(),
                    os: "linux".into(),
                    home_dir: "/tmp".into(),
                    production: false,
                },
                Some("user-a".into()),
                vec![TERMINAL_HIBERNATE_CAPABILITY.into()],
            )
            .await;
        state
            .manager
            .handle_machine_message(
                "m-a",
                MachineToHub::InstalledAgents {
                    agents: vec![
                        InstalledAgent {
                            agent: RunAgent::Antigravity,
                            version: Some("1.0".into()),
                            models: vec![
                                AgentModelOption {
                                    id: "gemini-4-neon".into(),
                                    label: "Gemini Neon".into(),
                                    short_label: Some("Neon".into()),
                                    efforts: vec!["low".into(), "medium".into(), "high".into()],
                                    default_effort: Some("medium".into()),
                                },
                                AgentModelOption {
                                    id: "gemini-4-carbon".into(),
                                    label: "Gemini Carbon".into(),
                                    short_label: Some("Carbon".into()),
                                    efforts: vec!["low".into(), "medium".into(), "high".into()],
                                    default_effort: Some("medium".into()),
                                },
                                AgentModelOption {
                                    id: "claude-opus-5-5".into(),
                                    label: "Claude Opus 5.5".into(),
                                    short_label: Some("Opus 5.5".into()),
                                    efforts: vec!["low".into(), "medium".into(), "high".into()],
                                    default_effort: Some("medium".into()),
                                },
                            ],
                        },
                        InstalledAgent {
                            agent: RunAgent::Codex,
                            version: Some("1.0".into()),
                            models: vec![AgentModelOption {
                                id: "gpt-6.3-astra".into(),
                                label: "GPT-6.3-Astra".into(),
                                short_label: None,
                                efforts: vec!["medium".into(), "high".into(), "xhigh".into()],
                                default_effort: Some("high".into()),
                            }],
                        },
                    ],
                },
            )
            .await;
        state
            .manager
            .handle_machine_message(
                "m-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![
                        TerminalInfo {
                            id: "t1".into(),
                            machine_id: "m-a".into(),
                            title: "agy-1".into(),
                            title_source: Default::default(),
                            cwd: "/tmp".into(),
                            workspace_group_id: None,
                            cols: 80,
                            rows: 24,
                            reachable: true,
                            attention: None,
                            opened_by: None,
                            last_activity_ms: None,
                            last_message_ms: None,
                            last_said: None,
                            custom_title: None,
                        },
                        TerminalInfo {
                            id: "t2".into(),
                            machine_id: "m-a".into(),
                            title: "agy-2".into(),
                            title_source: Default::default(),
                            cwd: "/tmp".into(),
                            workspace_group_id: None,
                            cols: 80,
                            rows: 24,
                            reachable: true,
                            attention: None,
                            opened_by: None,
                            last_activity_ms: None,
                            last_message_ms: None,
                            last_said: None,
                            custom_title: None,
                        },
                    ],
                },
            )
            .await;

        let bot1 = adopt(&state, "t1", "BotOne").await;
        let _bot2 = adopt(&state, "t2", "BotTwo").await;
        {
            let conn = state.db.get().unwrap();
            crate::db::agent_runs::insert(
                &conn,
                "m-a",
                "t1",
                RunAgent::Antigravity,
                "/tmp",
                AgentRunStatus::Working,
            )
            .unwrap();
        }

        // Another Bot (`t2`) cannot inspect or switch `bot1`.
        let (st, _) = call(&state, Method::GET, &format!("/api/terminal-bots/{bot1}/model"), Some("t2"), None).await;
        assert_eq!(st, StatusCode::FORBIDDEN);
        let (st, _) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot1}/model"),
            Some("t2"),
            Some(json!({"model": "gemini-4-carbon"})),
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);

        // Self (`t1`) can inspect its own runtime & available models.
        let (st, info) = call(&state, Method::GET, &format!("/api/terminal-bots/{bot1}/model"), Some("t1"), None).await;
        assert_eq!(st, StatusCode::OK, "{info}");
        assert_eq!(info["engine"], "antigravity");
        assert_eq!(info["installed_agents"].as_array().unwrap().len(), 2);

        // Requesting `claude-opus-5-5` while on Antigravity (whose catalog includes it)
        // stays on Antigravity (same-engine) instead of restarting into Claude Code.
        let (st, resp) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot1}/model"),
            Some("t1"),
            Some(json!({"model": "claude-opus-5-5", "effort": "high"})),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{resp}");
        assert_eq!(resp["status"], "queued");
        assert_eq!(resp["cross_engine"], false);
        assert_eq!(resp["target_engine"], "antigravity");
        assert!(rx.try_recv().is_err());

        // Overwrite with `gemini-4-carbon` + `high` while still mid-turn; latest request wins.
        let (st, resp) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot1}/model"),
            Some("t1"),
            Some(json!({"model": "gemini-4-carbon", "effort": "high"})),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{resp}");
        assert_eq!(resp["status"], "queued");
        assert!(rx.try_recv().is_err());

        // When `t1` finishes its turn (`AgentSignal::Idle`), Hub immediately sends `/model gemini-4-carbon-high`.
        state
            .manager
            .handle_machine_message(
                "m-a",
                MachineToHub::AgentSignal {
                    terminal_id: "t1".into(),
                    agent: Some(RunAgent::Antigravity),
                    signal: AgentSignal::Idle,
                    source: "hooks".into(),
                },
            )
            .await;
        let msg = rx.try_recv().expect("expected SendAgentKeys on Idle");
        match msg {
            HubToMachine::SendAgentKeys { terminal_id, keys } => {
                assert_eq!(terminal_id, "t1");
                assert_eq!(
                    keys,
                    vec![
                        AgentKey::Text("/model gemini-4-carbon-high".into()),
                        AgentKey::Enter,
                    ]
                );
            }
            other => panic!("expected SendAgentKeys, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn bot_model_route_supports_self_deferred_cross_engine_switch_with_post_wake_model() {
        use offdesk_protocol::{
            AgentModelOption, AgentRunStatus, AgentSignal, HubToMachine, InstalledAgent,
            MachineInfo, MachineToHub, RunAgent, TerminalInfo, TERMINAL_HIBERNATE_CAPABILITY,
        };

        let state = test_state();
        let (_conn_id, mut rx) = state
            .manager
            .register_machine_with_capabilities(
                MachineInfo {
                    id: "m-a".into(),
                    name: "m-a".into(),
                    os: "linux".into(),
                    home_dir: "/tmp".into(),
                    production: false,
                },
                Some("user-a".into()),
                vec![TERMINAL_HIBERNATE_CAPABILITY.into()],
            )
            .await;
        state
            .manager
            .handle_machine_message(
                "m-a",
                MachineToHub::InstalledAgents {
                    agents: vec![
                        InstalledAgent {
                            agent: RunAgent::Antigravity,
                            version: None,
                            models: vec![],
                        },
                        InstalledAgent {
                            agent: RunAgent::Codex,
                            version: None,
                            models: vec![AgentModelOption {
                                id: "gpt-6.3-astra".into(),
                                label: "GPT-6.3-Astra".into(),
                                short_label: None,
                                efforts: vec!["medium".into(), "high".into(), "xhigh".into()],
                                default_effort: Some("high".into()),
                            }],
                        },
                    ],
                },
            )
            .await;
        state
            .manager
            .handle_machine_message(
                "m-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![TerminalInfo {
                        id: "t1".into(),
                        machine_id: "m-a".into(),
                        title: "agy".into(),
                        title_source: Default::default(),
                        cwd: "/tmp".into(),
                        workspace_group_id: None,
                        cols: 80,
                        rows: 24,
                        reachable: true,
                        attention: None,
                        opened_by: None,
                        last_activity_ms: None,
                        last_message_ms: None,
                        last_said: None,
                        custom_title: None,
                    }],
                },
            )
            .await;

        let bot_id = adopt(&state, "t1", "AgyBot").await;
        {
            let conn = state.db.get().unwrap();
            crate::db::agent_runs::insert(
                &conn,
                "m-a",
                "t1",
                RunAgent::Antigravity,
                "/tmp",
                AgentRunStatus::Working,
            )
            .unwrap();
        }

        // Bot asks to switch to `gpt-6.3-astra` + `high` without even specifying `--engine`:
        // Hub infers `codex`, queues the switch cleanly, and does NOT kill its PTY yet.
        let (st, resp) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/model"),
            Some("t1"),
            Some(json!({"model": "gpt-6.3-astra", "effort": "high", "carry_context": false})),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{resp}");
        assert_eq!(resp["status"], "queued");
        assert_eq!(resp["cross_engine"], true);
        assert_eq!(resp["target_engine"], "codex");
        assert_eq!(resp["model"], "gpt-6.3-astra");
        assert_eq!(resp["effort"], "high");
        assert!(rx.try_recv().is_err(), "must not hibernate while Bot is still mid-turn");

        // Now Bot finishes replying (`AgentSignal::Idle`).
        // Deferred worker runs HibernateTerminal -> WakeTerminal(Codex) passing
        // `--model gpt-6.3-astra -c model_reasoning_effort=high` directly in `resume_argv`
        // (never sending `/model` or `/effort` slash commands into Codex's PTY)!
        let mgr = state.manager.clone();
        let responder = tokio::spawn(async move {
            let Some(HubToMachine::HibernateTerminal { request_id, terminal_id, .. }) = rx.recv().await else {
                panic!("expected HibernateTerminal after Idle");
            };
            mgr.handle_machine_message(
                "m-a",
                MachineToHub::TerminalHibernated {
                    request_id,
                    terminal_id: terminal_id.clone(),
                    resume_argv: vec!["agy".into(), "--conversation".into(), "old-c".into()],
                    agent: Some(RunAgent::Antigravity),
                    session_id: Some("old-c".into()),
                    cwd: "/tmp".into(),
                    cols: 80,
                    rows: 24,
                    freed_bytes: 512,
                },
            )
            .await;
            let Some(HubToMachine::WakeTerminal { request_id: wake_req, agent, resume_argv, .. }) = rx.recv().await else {
                panic!("expected WakeTerminal(Codex)");
            };
            assert_eq!(agent, Some(RunAgent::Codex));
            assert_eq!(
                resume_argv,
                vec![
                    "codex",
                    "--model",
                    "gpt-6.3-astra",
                    "-c",
                    "model_reasoning_effort=high",
                ]
            );

            mgr.handle_machine_message(
                "m-a",
                MachineToHub::TerminalWoke {
                    request_id: wake_req,
                    terminal_id: terminal_id.clone(),
                },
            )
            .await;
            mgr.handle_machine_message(
                "m-a",
                MachineToHub::TerminalPromptReady {
                    terminal_id: terminal_id.clone(),
                },
            )
            .await;

            assert!(
                rx.try_recv().is_err(),
                "must NOT send /model or /effort slash commands to Codex PTY"
            );
        });

        state
            .manager
            .handle_machine_message(
                "m-a",
                MachineToHub::AgentSignal {
                    terminal_id: "t1".into(),
                    agent: Some(RunAgent::Antigravity),
                    signal: AgentSignal::Idle,
                    source: "hooks".into(),
                },
            )
            .await;

        tokio::time::timeout(std::time::Duration::from_secs(5), responder)
            .await
            .expect("deferred cross-engine switch timed out")
            .unwrap();
    }

    #[tokio::test]
    async fn list_bots_hot_cache_keeps_live_overlay_fresh_and_isolates_db_states() {
        use offdesk_protocol::{MachineInfo, MachineToHub, TerminalInfo};

        let state_a = test_state();
        let state_b = test_state();

        let bot_id = adopt(&state_a, "t1", "CachedBot").await;

        // First read warms the hot cache; machine is offline so reachable=false, machine_online=false.
        let (st, list) = call(&state_a, Method::GET, "/api/terminal-bots", None, None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(list.as_array().unwrap().len(), 1);
        assert_eq!(list[0]["reachable"], false);
        assert_eq!(list[0]["machine_online"], false);

        // Separate DB state_b with the same user-a sees its own empty bot list (no cross-contamination).
        let (st, list_b) = call(&state_b, Method::GET, "/api/terminal-bots", None, None).await;
        assert_eq!(st, StatusCode::OK);
        assert!(list_b.as_array().unwrap().is_empty());

        // Bring machine & terminal online in memory WITHOUT invalidating the DB bot cache.
        // Live reachability/machine overlays must still be fresh on the next GET.
        let _rx = state_a
            .manager
            .register_machine_with_capabilities(
                MachineInfo {
                    id: "m-a".into(),
                    name: "m-a".into(),
                    os: "linux".into(),
                    home_dir: "/tmp".into(),
                    production: false,
                },
                Some("user-a".into()),
                vec![],
            )
            .await;
        state_a
            .manager
            .handle_machine_message(
                "m-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![TerminalInfo {
                        id: "t1".into(),
                        machine_id: "m-a".into(),
                        title: "live-title".into(),
                        cwd: "/live/cwd".into(),
                        title_source: Default::default(),
                        workspace_group_id: None,
                        cols: 80,
                        rows: 24,
                        reachable: true,
                        attention: None,
                        opened_by: None,
                        last_activity_ms: None,
                        last_message_ms: None,
                        last_said: None,
                        custom_title: None,
                    }],
                },
            )
            .await;

        let (st, list) = call(&state_a, Method::GET, "/api/terminal-bots", None, None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(list[0]["id"], bot_id);
        assert_eq!(list[0]["reachable"], true);
        assert_eq!(list[0]["machine_online"], true);
        assert_eq!(list[0]["cwd"], "/live/cwd");

        // Attaching a live session and renaming the bot both invalidate the hot cache immediately.
        let (st, attached) = call(
            &state_a,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/sessions"),
            None,
            Some(json!({"terminal_id": "t-extra", "task_ref": "TASK-1"})),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{attached}");
        let (st, list) = call(&state_a, Method::GET, "/api/terminal-bots", None, None).await;
        assert_eq!(st, StatusCode::OK);
        let sessions = list[0]["sessions"].as_array().unwrap();
        assert!(sessions.iter().any(|s| s["terminal_id"] == "t-extra"));

        let (st, _) = call(
            &state_a,
            Method::PATCH,
            &format!("/api/terminal-bots/{bot_id}"),
            None,
            Some(json!({"name": "RenamedBot"})),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let (st, list) = call(&state_a, Method::GET, "/api/terminal-bots", None, None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(list[0]["name"], "RenamedBot");
    }

    #[tokio::test]
    async fn bot_can_update_own_avatar_color_and_custom_image_but_not_siblings() {
        let state = test_state();
        let (_, a) = call(
            &state,
            Method::POST,
            "/api/terminal-bots",
            None,
            Some(json!({"terminal_id": "t1", "name": "Alpha"})),
        )
        .await;
        let (_, b) = call(
            &state,
            Method::POST,
            "/api/terminal-bots",
            None,
            Some(json!({"terminal_id": "t2", "name": "Beta"})),
        )
        .await;
        let a_id = a["id"].as_str().unwrap();
        let b_id = b["id"].as_str().unwrap();

        // Alpha updates its own name, avatar_id, avatar_bg, and custom PNG data URL
        let png_url = "data:image/png;base64,iVBORw0KGgo=";
        let (st, updated) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{a_id}"),
            Some("t1"),
            Some(json!({
                "name": "Alpha Prime",
                "avatar_id": "research",
                "avatar_bg": "#7dd3fc",
                "avatar_image": png_url
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{updated}");
        assert_eq!(updated["name"], "Alpha Prime");

        let conn = state.db.get().unwrap();
        let saved_raw = crate::db::settings::get_effective_setting(&conn, "user-a", "agent.avatars")
            .unwrap()
            .expect("agent.avatars setting saved");
        let saved: Value = serde_json::from_str(&saved_raw).unwrap();
        assert_eq!(saved[a_id]["avatarId"], "research");
        assert_eq!(saved[a_id]["bg"], "#7DD3FC");
        assert_eq!(saved[a_id]["imageUrl"], png_url);
        drop(conn);

        // Alpha cannot edit Beta's avatar (403)
        let (st, _) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{b_id}"),
            Some("t1"),
            Some(json!({"avatar_id": "dev"})),
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);

        // Invalid avatar_id or non-image data URL is rejected (400)
        let (st, _) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{a_id}"),
            Some("t1"),
            Some(json!({"avatar_id": "nonexistent"})),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST);

        let (st, _) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{a_id}"),
            Some("t1"),
            Some(json!({"avatar_image": "javascript:alert(1)"})),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST);

        // Clearing avatar_image preserves avatar_id & avatar_bg
        let (st, _) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{a_id}"),
            Some("t1"),
            Some(json!({"avatar_image": null})),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let conn = state.db.get().unwrap();
        let saved_raw = crate::db::settings::get_effective_setting(&conn, "user-a", "agent.avatars")
            .unwrap()
            .unwrap();
        let saved: Value = serde_json::from_str(&saved_raw).unwrap();
        assert_eq!(saved[a_id]["avatarId"], "research");
        assert_eq!(saved[a_id]["bg"], "#7DD3FC");
        assert!(saved[a_id].get("imageUrl").is_none());
    }

    #[tokio::test]
    async fn bot_group_and_handle_updates_with_space_manager_permissions() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::spaces::create_space(&conn, "sp-ops", "user-a", "建站运营", None, None, None, 0)
                .unwrap();
            crate::db::spaces::create_space(&conn, "sp-other", "user-a", "其他空间", None, None, None, 1)
                .unwrap();
            for tid in ["t-mgr", "t-w1", "t-w2", "t-other"] {
                conn.execute(
                    "INSERT INTO terminal_sessions (id, machine_id, title, title_source, cwd, cols, rows, created_at)
                     VALUES (?1, 'm-a', ?1, 'none', '/w', 80, 24, 1)",
                    rusqlite::params![tid],
                )
                .unwrap();
            }
        }

        // Adopt manager in sp-ops with initial group, two workers in sp-ops, and one worker in sp-other.
        let (st, mgr) = call(
            &state,
            Method::POST,
            "/api/terminal-bots",
            None,
            Some(json!({
                "terminal_id": "t-mgr",
                "name": "建站总控",
                "handle": "agy",
                "space_id": "sp-ops",
                "group": "核心中台",
                "is_manager": true
            })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED, "{mgr}");
        assert_eq!(mgr["group"], "核心中台");
        assert_eq!(mgr["handle"], "agy");

        let (_, w1) = call(
            &state,
            Method::POST,
            "/api/terminal-bots",
            None,
            Some(json!({
                "terminal_id": "t-w1",
                "name": "博奥纺织运营",
                "space_id": "sp-ops"
            })),
        )
        .await;
        let (_, w2) = call(
            &state,
            Method::POST,
            "/api/terminal-bots",
            None,
            Some(json!({
                "terminal_id": "t-w2",
                "name": "营纯运营",
                "space_id": "sp-ops"
            })),
        )
        .await;
        let (_, other) = call(
            &state,
            Method::POST,
            "/api/terminal-bots",
            None,
            Some(json!({
                "terminal_id": "t-other",
                "name": "外部助手",
                "space_id": "sp-other"
            })),
        )
        .await;
        let w1_id = w1["id"].as_str().unwrap();
        let w2_id = w2["id"].as_str().unwrap();
        let other_id = other["id"].as_str().unwrap();

        // Space manager can assign group and semantic handle to a worker in the SAME Space.
        let (st, patched) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{w1_id}"),
            Some("t-mgr"),
            Some(json!({ "group": "准上线 / 开发中", "handle": "@BoAo-Ops" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{patched}");
        assert_eq!(patched["group"], "准上线 / 开发中");
        assert_eq!(patched["handle"], "boao-ops");

        // Duplicate handle is rejected with 409 Conflict.
        let (st, _) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{w2_id}"),
            Some("t-mgr"),
            Some(json!({ "handle": "boao-ops" })),
        )
        .await;
        assert_eq!(st, StatusCode::CONFLICT);

        // Space manager can clear group with empty string or null.
        let (st, cleared) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{w1_id}"),
            Some("t-mgr"),
            Some(json!({ "group": "" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{cleared}");
        assert!(cleared["group"].is_null());

        // Space manager CANNOT change another bot's name/role/is_manager in its own Space.
        let (st, _) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{w1_id}"),
            Some("t-mgr"),
            Some(json!({ "group": "已上线运营", "name": "劫持名字" })),
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);

        // Space manager CANNOT change group of a bot in a DIFFERENT Space.
        let (st, _) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{other_id}"),
            Some("t-mgr"),
            Some(json!({ "group": "跨空间分组" })),
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);

        // Regular worker CANNOT change another worker's group in the same Space.
        let (st, _) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{w2_id}"),
            Some("t-w1"),
            Some(json!({ "group": "私自挪组" })),
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);

        // Overlong group name (>40 chars) is rejected with 400.
        let (st, _) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{w1_id}"),
            None,
            Some(json!({ "group": "组".repeat(41) })),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn patch_bot_notification_preferences_owner_only_and_persists() {
        let state = test_state();
        let (st, created) = call(
            &state,
            Method::POST,
            "/api/terminal-bots",
            None,
            Some(json!({ "terminal_id": "t1", "name": "Notifier" })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED, "{created}");
        assert_eq!(created["notify_muted"], false);
        assert_eq!(created["notify_on_permission"], true);
        assert_eq!(created["notify_on_done"], true);
        assert_eq!(created["notify_on_error"], true);

        let bot_id = created["id"].as_str().unwrap();

        // Owner updates a subset of notification preferences.
        let (st, patched) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{bot_id}"),
            None,
            Some(json!({
                "notify_muted": true,
                "notify_on_done": false
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{patched}");
        assert_eq!(patched["notify_muted"], true);
        assert_eq!(patched["notify_on_permission"], true);
        assert_eq!(patched["notify_on_done"], false);
        assert_eq!(patched["notify_on_error"], true);

        // Subsequent GET reflects persisted values.
        let (st, list) = call(&state, Method::GET, "/api/terminal-bots", None, None).await;
        assert_eq!(st, StatusCode::OK);
        let item = list
            .as_array()
            .unwrap()
            .iter()
            .find(|b| b["id"] == bot_id)
            .unwrap();
        assert_eq!(item["notify_muted"], true);
        assert_eq!(item["notify_on_permission"], true);
        assert_eq!(item["notify_on_done"], false);
        assert_eq!(item["notify_on_error"], true);

        // Bot actor cannot modify its own notification preferences.
        let (st, _) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{bot_id}"),
            Some("t1"),
            Some(json!({ "notify_muted": false })),
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);
    }

    #[tokio::test]
    async fn patch_bot_due_and_status_text_permissions_validation_and_clear() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::spaces::create_space(&conn, "sp-due-a", "user-a", "DueSpaceA", None, None, None, 0)
                .unwrap();
            crate::db::spaces::create_space(&conn, "sp-due-b", "user-a", "DueSpaceB", None, None, None, 1)
                .unwrap();
            for tid in ["t-mgr", "t-w1", "t-w2", "t-other"] {
                conn.execute(
                    "INSERT INTO terminal_sessions (id, machine_id, title, title_source, cwd, cols, rows, created_at)
                     VALUES (?1, 'm-a', ?1, 'none', '/w', 80, 24, 1)",
                    rusqlite::params![tid],
                )
                .unwrap();
            }
        }
        let (_, mgr) = call(
            &state,
            Method::POST,
            "/api/terminal-bots",
            None,
            Some(json!({ "terminal_id": "t-mgr", "name": "MgrA", "space_id": "sp-due-a", "is_manager": true })),
        )
        .await;
        let (_, w1) = call(
            &state,
            Method::POST,
            "/api/terminal-bots",
            None,
            Some(json!({ "terminal_id": "t-w1", "name": "Worker1", "space_id": "sp-due-a" })),
        )
        .await;
        let (_, w2) = call(
            &state,
            Method::POST,
            "/api/terminal-bots",
            None,
            Some(json!({ "terminal_id": "t-w2", "name": "Worker2", "space_id": "sp-due-a" })),
        )
        .await;
        let (_, other) = call(
            &state,
            Method::POST,
            "/api/terminal-bots",
            None,
            Some(json!({ "terminal_id": "t-other", "name": "OtherB", "space_id": "sp-due-b" })),
        )
        .await;
        let _mgr_id = mgr["id"].as_str().unwrap();
        let w1_id = w1["id"].as_str().unwrap();
        let w2_id = w2["id"].as_str().unwrap();
        let other_id = other["id"].as_str().unwrap();

        // Default null
        assert!(w1["due_at"].is_null());
        assert!(w1["due_label"].is_null());
        assert!(w1["status_text"].is_null());

        // 1. Owner can set all 3 fields.
        let (st, patched) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{w1_id}"),
            None,
            Some(json!({
                "due_at": "2026-12-30",
                "due_label": "交期",
                "status_text": "等客户补素材"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{patched}");
        assert_eq!(patched["due_at"], "2026-12-30");
        assert_eq!(patched["due_label"], "交期");
        assert_eq!(patched["status_text"], "等客户补素材");

        // 2. Self Bot can update its own due_at / due_label / status_text.
        let (st, self_patched) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{w1_id}"),
            Some("t-w1"),
            Some(json!({
                "due_at": "2026-12-31",
                "due_label": "上线",
                "status_text": "等待确认方案"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{self_patched}");
        assert_eq!(self_patched["due_at"], "2026-12-31");
        assert_eq!(self_patched["due_label"], "上线");
        assert_eq!(self_patched["status_text"], "等待确认方案");

        // 3. Same-Space Manager (★) can update another Bot in its Space.
        let (st, mgr_patched) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{w2_id}"),
            Some("t-mgr"),
            Some(json!({
                "due_at": "2027-01-05",
                "due_label": "发版",
                "status_text": "联调收尾中"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{mgr_patched}");
        assert_eq!(mgr_patched["due_at"], "2027-01-05");
        assert_eq!(mgr_patched["due_label"], "发版");
        assert_eq!(mgr_patched["status_text"], "联调收尾中");

        // 4. Cross-Space Manager gets 403.
        let (st, _) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{other_id}"),
            Some("t-mgr"),
            Some(json!({ "status_text": "跨空间越权" })),
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);

        // 5. Regular Bot cannot update another Bot in the same Space.
        let (st, _) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{w2_id}"),
            Some("t-w1"),
            Some(json!({ "status_text": "普通Bot越权" })),
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);

        // 6. Validation: invalid calendar date / wrong shape / over-length return 400.
        for bad_date in ["2026-02-30", "2026-1-5", "not-a-date", "2026/12/30"] {
            let (st, _) = call(
                &state,
                Method::PATCH,
                &format!("/api/terminal-bots/{w1_id}"),
                None,
                Some(json!({ "due_at": bad_date })),
            )
            .await;
            assert_eq!(st, StatusCode::BAD_REQUEST, "expected 400 for {bad_date}");
        }
        let (st, _) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{w1_id}"),
            None,
            Some(json!({ "due_label": "超过十二个字符的超长标签名称" })),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST);
        let (st, _) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{w1_id}"),
            None,
            Some(json!({ "status_text": "一".repeat(41) })),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST);

        // 7. Clearing via "" and null both persist as null and show up in GET list.
        let (st, cleared) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{w1_id}"),
            Some("t-mgr"),
            Some(json!({ "due_at": "", "due_label": null, "status_text": "" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{cleared}");
        assert!(cleared["due_at"].is_null());
        assert!(cleared["due_label"].is_null());
        assert!(cleared["status_text"].is_null());

        let (st, list) = call(&state, Method::GET, "/api/terminal-bots", None, None).await;
        assert_eq!(st, StatusCode::OK);
        let got_w2 = list.as_array().unwrap().iter().find(|b| b["id"] == w2_id).unwrap();
        assert_eq!(got_w2["due_at"], "2027-01-05");
        assert_eq!(got_w2["due_label"], "发版");
        assert_eq!(got_w2["status_text"], "联调收尾中");
    }

    #[tokio::test]
    async fn list_bots_exposes_sub_session_waking_sleep_state_after_terminal_woke() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::terminal_sessions::insert(&conn, "t-main", "m-a", "自动回复", "/work", 120, 36)
                .unwrap();
            crate::db::terminal_sessions::insert(&conn, "t-sub", "m-a", "JJ", "/work", 120, 36)
                .unwrap();
            crate::db::terminal_sessions::mark_hibernated(
                &conn,
                "t-sub",
                crate::db::now_ms(),
                "/work",
                120,
                36,
            )
            .unwrap();
        }
        let (st, created) = call(
            &state,
            Method::POST,
            "/api/terminal-bots",
            None,
            Some(json!({
                "terminal_id": "t-main",
                "name": "自动回复",
                "handle": "auto-reply",
                "role": "客服"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED, "{created}");
        let bot_id = created["id"].as_str().unwrap().to_string();

        let (st, attached) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/sessions"),
            None,
            Some(json!({ "terminal_id": "t-sub" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{attached}");

        // While hibernated, GET /api/terminal-bots reports sleep_state = "hibernated".
        let (st, list) = call(&state, Method::GET, "/api/terminal-bots", None, None).await;
        assert_eq!(st, StatusCode::OK);
        let sub = list[0]["sessions"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["terminal_id"] == "t-sub")
            .unwrap();
        assert_eq!(sub["sleep_state"], "hibernated");

        // Trigger wake-on-send -> Waking, then TerminalWoke clears hibernated_at in SQLite
        // while sub_session_states remains Waking until TerminalPromptReady.
        let (_conn_id, _rx) = state
            .manager
            .register_machine_with_capabilities(
                offdesk_protocol::MachineInfo {
                    id: "m-a".into(),
                    name: "9950".into(),
                    os: "linux".into(),
                    home_dir: "/work".into(),
                    production: false,
                },
                Some("user-a".into()),
                vec![
                    offdesk_protocol::TERMINAL_HIBERNATE_CAPABILITY.into(),
                    offdesk_protocol::AGENT_KEYS_CAPABILITY.into(),
                ],
            )
            .await;
        state.manager.request_control("user-a", "m-a", "dev1");
        let _ = state
            .manager
            .steer_terminal_prompt("user-a", "t-sub", "什么是硫化染", Some("dev1"))
            .await
            .unwrap();
        state
            .manager
            .handle_machine_message(
                "m-a",
                offdesk_protocol::MachineToHub::TerminalWoke {
                    request_id: "req-1".into(),
                    terminal_id: "t-sub".into(),
                },
            )
            .await;

        let (st, list) = call(&state, Method::GET, "/api/terminal-bots", None, None).await;
        assert_eq!(st, StatusCode::OK);
        let sub = list[0]["sessions"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["terminal_id"] == "t-sub")
            .unwrap();
        assert!(sub["hibernated_at"].is_null());
        assert_eq!(sub["sleep_state"], "waking");

        // Once TerminalPromptReady arrives, sleep_state transitions to "active".
        state
            .manager
            .handle_machine_message(
                "m-a",
                offdesk_protocol::MachineToHub::TerminalPromptReady {
                    terminal_id: "t-sub".into(),
                },
            )
            .await;
        let (st, list) = call(&state, Method::GET, "/api/terminal-bots", None, None).await;
        assert_eq!(st, StatusCode::OK);
        let sub = list[0]["sessions"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["terminal_id"] == "t-sub")
            .unwrap();
        assert_eq!(sub["sleep_state"], "active");
    }

    fn insert_embed_session_for_bot(conn: &rusqlite::Connection, session_id: &str, bot_id: &str) {
        let now = crate::db::now_ms();
        conn.execute(
            "INSERT INTO agent_sessions (id, user_id, machine_id, agent_kind, cwd, title, status, auto_run, created_at, updated_at)
             VALUES (?1, 'user-a', 'm-a', 'claude', '/tmp', 'Embed', 'idle', 0, ?2, ?2)",
            rusqlite::params![session_id, now],
        )
        .unwrap();
        crate::db::embed_sessions::insert_embed_session(
            conn,
            &crate::db::embed_sessions::NewEmbedSession {
                id: session_id,
                owner_user_id: "user-a",
                embed_user_id: "user-a",
                tenant_id: "tenant-1",
                external_user_id: "ext-1",
                customer_id: "cust-1",
                customer_name: "Customer 1",
                thread_id: None,
                channel: None,
                bot_id,
                machine_id: "m-a",
                member_root: "/tmp",
            },
        )
        .unwrap();
    }

    #[tokio::test]
    async fn safe_archive_blocks_embed_bindings_unless_forced_and_exposes_counts() {
        let state = test_state();
        let bot_id = adopt(&state, "t1", "Support").await;
        {
            let conn = state.db.get().unwrap();
            insert_embed_session_for_bot(&conn, "es-1", &bot_id);
            insert_embed_session_for_bot(&conn, "es-2", &bot_id);
            crate::db::bot_routines::create_routine(
                &conn,
                "user-a",
                &crate::db::terminal_bots::Actor::Owner,
                &bot_id,
                &crate::db::bot_routines::RoutineInput {
                    name: "Morning check".to_string(),
                    schedule_kind: "daily".to_string(),
                    at: Some("09:00".to_string()),
                    weekdays: None,
                    every_hours: None,
                    every_minutes: None,
                    utc_offset_minutes: 0,
                    kind: "remind".to_string(),
                    prompt: "check queue".to_string(),
                    grace_minutes: None,
                },
            )
            .unwrap();
        }

        // TerminalBotView exposes embed_session_count and active_routine_count.
        let (st, list) = call(&state, Method::GET, "/api/terminal-bots", None, None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(list[0]["embed_session_count"], 2);
        assert_eq!(list[0]["active_routine_count"], 1);

        // DELETE without force returns 409 Conflict with code = bot_has_embed_bindings.
        let (st, err) = call_with(
            &state,
            Method::DELETE,
            &format!("/api/terminal-bots/{bot_id}"),
            None,
            &[("x-forwarded-for", "10.0.0.1"), ("user-agent", "test-agent")],
            None,
        )
        .await;
        assert_eq!(st, StatusCode::CONFLICT, "{err}");
        assert_eq!(err["code"], "bot_has_embed_bindings");
        assert_eq!(err["embed_session_count"], 2);
        assert_eq!(err["active_routine_count"], 1);
        assert!(err["error"].as_str().unwrap().contains("2 个外部嵌入助手会话"));

        // DELETE with ?force=true succeeds.
        let (st, archived) = call_with(
            &state,
            Method::DELETE,
            &format!("/api/terminal-bots/{bot_id}?force=true"),
            None,
            &[("x-real-ip", "10.0.0.2"), ("user-agent", "test-agent")],
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{archived}");
        assert!(archived["archived_at"].is_number());
    }

    #[tokio::test]
    async fn archived_recycle_bin_and_restore_handle_conflicts_and_taken_terminals() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::spaces::create_space(&conn, "s-1", "user-a", "S1", None, None, None, 0)
                .unwrap();
        }
        let (st, b1) = call(
            &state,
            Method::POST,
            "/api/terminal-bots",
            None,
            Some(json!({"terminal_id": "t1", "name": "Alpha", "handle": "alpha", "space_id": "s-1"})),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED);
        let b1_id = b1["id"].as_str().unwrap().to_string();
        let b2_id = adopt(&state, "t2", "Beta").await;

        // Bot terminal cannot list archived bots or restore.
        assert_eq!(
            call(&state, Method::GET, "/api/terminal-bots/archived", Some("t2"), None).await.0,
            StatusCode::FORBIDDEN
        );

        // Archive b1 (after adding an embed session + force).
        {
            let conn = state.db.get().unwrap();
            insert_embed_session_for_bot(&conn, "es-rec-1", &b1_id);
        }
        let (st, _) = call(
            &state,
            Method::DELETE,
            &format!("/api/terminal-bots/{b1_id}?force=true"),
            None,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);

        // GET /api/terminal-bots/archived returns b1 with counts & archived_at; respects space scope.
        let (st, archived_all) =
            call(&state, Method::GET, "/api/terminal-bots/archived", None, None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(archived_all.as_array().unwrap().len(), 1);
        assert_eq!(archived_all[0]["id"], b1_id);
        assert_eq!(archived_all[0]["embed_session_count"], 1);
        assert!(archived_all[0]["archived_at"].is_number());

        let (st, archived_unscoped) = call(
            &state,
            Method::GET,
            "/api/terminal-bots/archived?unscoped=true",
            None,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert!(archived_unscoped.as_array().unwrap().is_empty());

        // Adopt t1 as a new Bot using handle "alpha" -> blocks restore with 409 Conflict!
        let (st, b3) = call(
            &state,
            Method::POST,
            "/api/terminal-bots",
            None,
            Some(json!({"terminal_id": "t1", "name": "New Alpha", "handle": "alpha"})),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED);
        let b3_id = b3["id"].as_str().unwrap().to_string();

        let (st, conflict) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{b1_id}/restore"),
            None,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::CONFLICT, "{conflict}");
        assert!(conflict["error"].as_str().unwrap().contains("@alpha"));

        // Bot actor cannot restore.
        assert_eq!(
            call(
                &state,
                Method::POST,
                &format!("/api/terminal-bots/{b1_id}/restore"),
                Some("t2"),
                None,
            )
            .await
            .0,
            StatusCode::FORBIDDEN
        );
        let _ = b2_id;

        // Rename b3's handle so handle is free, while b3 STILL owns t1!
        let (st, _) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/{b3_id}"),
            None,
            Some(json!({"handle": "new-alpha"})),
        )
        .await;
        assert_eq!(st, StatusCode::OK);

        // Now restore succeeds cleanly and clears b1's taken terminal_id to "".
        let (st, restored) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{b1_id}/restore"),
            None,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{restored}");
        assert!(restored["archived_at"].is_null());
        assert_eq!(restored["terminal_id"], "");
        assert_eq!(restored["handle"], "alpha");

        // Idempotent second restore returns 200 OK.
        let (st, again) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{b1_id}/restore"),
            None,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{again}");
        assert_eq!(again["id"], b1_id);
    }

    #[tokio::test]
    async fn fork_from_session_covers_primary_sub_session_and_standalone_with_selective_inheritance() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::spaces::create_space(&conn, "s-eng", "user-a", "Eng", None, None, None, 0)
                .unwrap();
            crate::db::terminal_sessions::insert(&conn, "t-sub1", "m-a", "sub1", "/tmp", 80, 24)
                .unwrap();
            crate::db::terminal_sessions::insert(&conn, "t-sub2", "m-a", "sub2", "/tmp", 80, 24)
                .unwrap();
        }
        // Create source Bot on t1 in Space s-eng with SOUL, rules, memory, work item, routine, and embed session.
        let (st, src) = call(
            &state,
            Method::POST,
            "/api/terminal-bots",
            None,
            Some(json!({"terminal_id": "t1", "name": "Source", "handle": "source", "space_id": "s-eng"})),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED);
        let src_id = src["id"].as_str().unwrap().to_string();

        // Attach sub-session t-sub1 to source Bot.
        let (st, _) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{src_id}/sessions"),
            None,
            Some(json!({"terminal_id": "t-sub1"})),
        )
        .await;
        assert_eq!(st, StatusCode::OK);

        {
            let conn = state.db.get().unwrap();
            let owner = crate::db::terminal_bots::Actor::Owner;
            crate::db::bot_dossier::set_soul(&conn, "user-a", &owner, &src_id, "Be crisp and accurate.")
                .unwrap();
            crate::db::bot_dossier::create_rule(&conn, "user-a", &owner, &src_id, "Always run tests")
                .unwrap();
            crate::db::bot_dossier::create_rule(&conn, "user-a", &owner, &src_id, "No force push")
                .unwrap();
            crate::db::bot_dossier::add_memory(&conn, "user-a", &owner, &src_id, "ops", "Private memory")
                .unwrap();
            crate::db::bot_work_items::create_item(
                &conn,
                "user-a",
                &owner,
                Some(&src_id),
                &crate::db::bot_work_items::NewItem {
                    title: "Source task",
                    body: "",
                    done_means: "",
                    status: None,
                },
            )
            .unwrap();
            crate::db::bot_routines::create_routine(
                &conn,
                "user-a",
                &owner,
                &src_id,
                &crate::db::bot_routines::RoutineInput {
                    name: "Daily".to_string(),
                    schedule_kind: "daily".to_string(),
                    at: Some("09:00".to_string()),
                    weekdays: None,
                    every_hours: None,
                    every_minutes: None,
                    utc_offset_minutes: 0,
                    kind: "remind".to_string(),
                    prompt: "hi".to_string(),
                    grace_minutes: None,
                },
            )
            .unwrap();
            insert_embed_session_for_bot(&conn, "es-src-1", &src_id);
        }

        // Bot actor cannot call fork-from-session (403).
        assert_eq!(
            call(
                &state,
                Method::POST,
                "/api/terminal-bots/fork-from-session",
                Some("t1"),
                Some(json!({"terminal_id": "t1", "name": "Nope"})),
            )
            .await
            .0,
            StatusCode::FORBIDDEN
        );

        // (a) Fork source Bot's PRIMARY session t1 -> source survives and promotes t-sub1!
        let (st, res_a) = call(
            &state,
            Method::POST,
            "/api/terminal-bots/fork-from-session",
            None,
            Some(json!({
                "terminal_id": "t1",
                "name": "Forked Primary",
                "handle": "forked-primary",
                "role": "Specialist",
                "group": "Core"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED, "{res_a}");
        assert_eq!(res_a["copied_soul"], true);
        assert_eq!(res_a["copied_rules"], 2);
        assert_eq!(res_a["bot"]["terminal_id"], "t1");
        assert_eq!(res_a["bot"]["space_id"], "s-eng");
        assert_eq!(res_a["bot"]["group"], "Core");
        assert_eq!(res_a["bot"]["embed_session_count"], 0);
        assert_eq!(res_a["bot"]["active_routine_count"], 0);
        assert_eq!(res_a["bot"]["open_items"], 0);
        assert!(res_a["source_bot"]["archived_at"].is_null());
        assert_eq!(res_a["source_bot"]["id"], src_id);
        assert_eq!(res_a["source_bot"]["terminal_id"], "t-sub1");
        assert_eq!(res_a["source_bot"]["embed_session_count"], 1);
        assert_eq!(res_a["source_bot"]["active_routine_count"], 1);

        // Verify SOUL & rules were copied, while memories were NOT copied!
        let forked_a_id = res_a["bot"]["id"].as_str().unwrap().to_string();
        {
            let conn = state.db.get().unwrap();
            let owner = crate::db::terminal_bots::Actor::Owner;
            let soul = crate::db::bot_dossier::get_soul(&conn, "user-a", &owner, &forked_a_id).unwrap();
            assert_eq!(soul.text, "Be crisp and accurate.");
            let rules = crate::db::bot_dossier::list_rules(&conn, "user-a", &owner, &forked_a_id, Some("active")).unwrap();
            assert_eq!(rules.len(), 2);
            let mems = crate::db::bot_dossier::list_memories(&conn, "user-a", &owner, &forked_a_id, false, None).unwrap();
            assert!(mems.is_empty(), "memories must NEVER be copied on fork");
        }

        // Now attach t-sub2 to source Bot and fork the SUB-SESSION t-sub2 with inherit_soul=false, inherit_rules=false.
        let (st, _) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{src_id}/sessions"),
            None,
            Some(json!({"terminal_id": "t-sub2"})),
        )
        .await;
        assert_eq!(st, StatusCode::OK);

        // (b) Fork sub-session t-sub2 -> source keeps t-sub1 untouched!
        let (st, res_b) = call(
            &state,
            Method::POST,
            "/api/terminal-bots/fork-from-session",
            None,
            Some(json!({
                "terminal_id": "t-sub2",
                "name": "Forked Sub",
                "inherit_soul": false,
                "inherit_rules": false
            })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED, "{res_b}");
        assert_eq!(res_b["copied_soul"], false);
        assert_eq!(res_b["copied_rules"], 0);
        assert_eq!(res_b["bot"]["terminal_id"], "t-sub2");
        assert_eq!(res_b["source_bot"]["terminal_id"], "t-sub1");
        assert!(res_b["source_bot"]["archived_at"].is_null());

        // Fork source Bot's last remaining session t-sub1 -> source survives with terminal_id = ""!
        let (st, res_last) = call(
            &state,
            Method::POST,
            "/api/terminal-bots/fork-from-session",
            None,
            Some(json!({
                "terminal_id": "t-sub1",
                "name": "Forked Last"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED, "{res_last}");
        assert!(res_last["source_bot"]["archived_at"].is_null());
        assert_eq!(res_last["source_bot"]["terminal_id"], "");

        // (c) Fork standalone unattached terminal t-plain -> source_bot is null!
        let (st, res_c) = call(
            &state,
            Method::POST,
            "/api/terminal-bots/fork-from-session",
            None,
            Some(json!({
                "terminal_id": "t-plain",
                "name": "Standalone Bot",
                "handle": "standalone"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED, "{res_c}");
        assert!(res_c["source_bot"].is_null());
        assert_eq!(res_c["copied_soul"], false);
        assert_eq!(res_c["copied_rules"], 0);
        assert_eq!(res_c["bot"]["terminal_id"], "t-plain");
        assert_eq!(res_c["bot"]["handle"], "standalone");

        // Handle conflict returns 409.
        let (st, _) = call(
            &state,
            Method::POST,
            "/api/terminal-bots/fork-from-session",
            None,
            Some(json!({
                "terminal_id": "t2",
                "name": "Dup",
                "handle": "standalone"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::CONFLICT);
    }

    #[tokio::test]
    async fn restart_bot_route_preserves_context_fresh_clears_session_force_recovers_and_enforces_owner() {
        use offdesk_protocol::{
            BotSleepState, HubToMachine, MachineInfo, MachineToHub, RunAgent, TerminalInfo,
            TERMINAL_HIBERNATE_CAPABILITY,
        };

        let state = test_state();
        let bot_id = adopt(&state, "t1", "RestartBot").await;

        // 1. Bot actor gets 403 Forbidden.
        let (st, _) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/restart"),
            Some("t1"),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);

        // 2. Machine offline gets 409 Conflict.
        let (st, err) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/restart"),
            None,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::CONFLICT, "{err}");

        // Connect machine with hibernation capability + live terminal t1.
        let (_conn_id, mut rx) = state
            .manager
            .register_machine_with_capabilities(
                MachineInfo {
                    id: "m-a".into(),
                    name: "m-a".into(),
                    os: "linux".into(),
                    home_dir: "/tmp".into(),
                    production: false,
                },
                Some("user-a".into()),
                vec![TERMINAL_HIBERNATE_CAPABILITY.into()],
            )
            .await;
        let term_info = |id: &str| TerminalInfo {
            id: id.into(),
            machine_id: "m-a".into(),
            title: "claude".into(),
            title_source: Default::default(),
            cwd: "/workspace/app".into(),
            workspace_group_id: None,
            cols: 120,
            rows: 36,
            reachable: true,
            attention: None,
            opened_by: None,
            last_activity_ms: None,
            last_message_ms: None,
            last_said: None,
            custom_title: None,
        };
        state
            .manager
            .handle_machine_message(
                "m-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![term_info("t1")],
                },
            )
            .await;

        // 3. Default restart with EMPTY body (None): hibernates (require_idle=false) then wakes
        //    with full resume_argv intact under the exact same terminal_id.
        let mgr = state.manager.clone();
        let responder = tokio::spawn(async move {
            let Some(HubToMachine::HibernateTerminal {
                request_id,
                terminal_id,
                require_idle,
            }) = rx.recv().await
            else {
                panic!("expected HibernateTerminal");
            };
            assert!(!require_idle);
            assert_eq!(terminal_id, "t1");
            mgr.handle_machine_message(
                "m-a",
                MachineToHub::TerminalHibernated {
                    request_id,
                    terminal_id,
                    resume_argv: vec![
                        "claude".into(),
                        "--resume".into(),
                        "sess-preserve-1".into(),
                        "--model".into(),
                        "claude-opus-4-6".into(),
                        "--effort".into(),
                        "high".into(),
                    ],
                    agent: Some(RunAgent::Claude),
                    session_id: Some("sess-preserve-1".into()),
                    cwd: "/workspace/app".into(),
                    cols: 120,
                    rows: 36,
                    freed_bytes: 256_000,
                },
            )
            .await;
            let Some(HubToMachine::WakeTerminal {
                terminal_id,
                cwd,
                resume_argv,
                agent,
                ..
            }) = rx.recv().await
            else {
                panic!("expected WakeTerminal");
            };
            assert_eq!(terminal_id, "t1");
            assert_eq!(cwd, "/workspace/app");
            assert_eq!(agent, Some(RunAgent::Claude));
            assert_eq!(
                resume_argv,
                vec![
                    "claude",
                    "--resume",
                    "sess-preserve-1",
                    "--model",
                    "claude-opus-4-6",
                    "--effort",
                    "high"
                ]
            );
            rx
        });

        let (st, resp) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/restart"),
            None,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{resp}");
        assert_eq!(resp["bot"]["terminal_id"], "t1");
        assert_eq!(resp["bot"]["sleep_state"], "waking");
        let mut rx = responder.await.unwrap();

        // 4. Stuck in `waking` without force -> 409 Conflict.
        let (st, _) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/restart"),
            None,
            Some(json!({})),
        )
        .await;
        assert_eq!(st, StatusCode::CONFLICT);

        // 5. `force: true` while stuck in `waking` (terminal not reachable) clears stale state and wakes!
        let (st, resp) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/restart"),
            None,
            Some(json!({ "force": true })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{resp}");
        assert_eq!(resp["bot"]["sleep_state"], "waking");
        let Some(HubToMachine::WakeTerminal {
            terminal_id,
            resume_argv,
            ..
        }) = rx.recv().await
        else {
            panic!("expected WakeTerminal after force restart");
        };
        assert_eq!(terminal_id, "t1");
        assert!(resume_argv.contains(&"--resume".to_string()));

        // 6. `fresh: true` on an already hibernated Bot clears `--resume <id>` and `agent_session_ref`
        //    while preserving cwd, engine, `--model`, `--effort`, and `terminal_id`.
        {
            let conn = state.db.get().unwrap();
            crate::db::terminal_bots::compare_and_set_sleep_state(
                &conn,
                &bot_id,
                &[BotSleepState::Waking],
                BotSleepState::Hibernated,
                None,
            )
            .unwrap();
        }
        let (st, resp) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/restart"),
            None,
            Some(json!({ "fresh": true })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{resp}");
        assert_eq!(resp["bot"]["terminal_id"], "t1");
        assert_eq!(resp["bot"]["engine"], "claude");
        assert_eq!(resp["bot"]["sleep_state"], "waking");

        let Some(HubToMachine::WakeTerminal {
            terminal_id,
            cwd,
            resume_argv,
            agent,
            ..
        }) = rx.recv().await
        else {
            panic!("expected WakeTerminal for fresh restart");
        };
        assert_eq!(terminal_id, "t1");
        assert_eq!(cwd, "/workspace/app");
        assert_eq!(agent, Some(RunAgent::Claude));
        assert_eq!(
            resume_argv,
            vec!["claude", "--model", "claude-opus-4-6", "--effort", "high"]
        );
        {
            let conn = state.db.get().unwrap();
            let row = crate::db::terminal_bots::get_bot(&conn, "user-a", &bot_id)
                .unwrap()
                .unwrap();
            assert_eq!(row.agent_session_ref, None);
            assert_eq!(row.engine.as_deref(), Some("claude"));
        }

        // 7. `fresh: true` on an ACTIVE Bot (Antigravity with --conversation) hibernates first,
        //    strips `--conversation <id>`, preserves `--model` and `cwd`, and wakes in-place.
        {
            let conn = state.db.get().unwrap();
            crate::db::terminal_bots::compare_and_set_sleep_state(
                &conn,
                &bot_id,
                &[BotSleepState::Waking],
                BotSleepState::Active,
                Some(None),
            )
            .unwrap();
        }
        state
            .manager
            .handle_machine_message(
                "m-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![term_info("t1")],
                },
            )
            .await;

        let mgr = state.manager.clone();
        let responder = tokio::spawn(async move {
            let Some(HubToMachine::HibernateTerminal {
                request_id,
                terminal_id,
                require_idle,
            }) = rx.recv().await
            else {
                panic!("expected HibernateTerminal for active fresh restart");
            };
            assert!(!require_idle);
            mgr.handle_machine_message(
                "m-a",
                MachineToHub::TerminalHibernated {
                    request_id,
                    terminal_id,
                    resume_argv: vec![
                        "agy".into(),
                        "--conversation".into(),
                        "conv-old-99".into(),
                        "--model".into(),
                        "gemini-4-neon-high".into(),
                    ],
                    agent: Some(RunAgent::Antigravity),
                    session_id: Some("conv-old-99".into()),
                    cwd: "/workspace/app".into(),
                    cols: 120,
                    rows: 36,
                    freed_bytes: 128_000,
                },
            )
            .await;
            let Some(HubToMachine::WakeTerminal {
                terminal_id,
                cwd,
                resume_argv,
                agent,
                ..
            }) = rx.recv().await
            else {
                panic!("expected WakeTerminal after active fresh restart");
            };
            assert_eq!(terminal_id, "t1");
            assert_eq!(cwd, "/workspace/app");
            assert_eq!(agent, Some(RunAgent::Antigravity));
            assert_eq!(resume_argv, vec!["agy", "--model", "gemini-4-neon-high"]);
        });

        let (st, resp) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/restart"),
            None,
            Some(json!({ "fresh": true })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{resp}");
        assert_eq!(resp["bot"]["terminal_id"], "t1");
        assert_eq!(resp["bot"]["sleep_state"], "waking");
        responder.await.unwrap();
    }

    #[test]
    fn restart_strip_resume_flags_preserves_model_effort_across_engines() {
        use offdesk_protocol::RunAgent;
        let strip = |argv: &[&str], agent: Option<RunAgent>| {
            let v: Vec<String> = argv.iter().map(|s| (*s).to_string()).collect();
            MachineManager::strip_resume_flags_from_argv(&v, agent)
        };

        assert_eq!(
            strip(
                &["claude", "--resume", "s1", "--model", "opus", "--effort", "high", "--continue"],
                Some(RunAgent::Claude),
            ),
            vec!["claude", "--model", "opus", "--effort", "high"]
        );
        assert_eq!(
            strip(
                &["claude", "-c", "-r=s2", "--permission-mode", "bypassPermissions"],
                Some(RunAgent::Claude),
            ),
            vec!["claude", "--permission-mode", "bypassPermissions"]
        );
        assert_eq!(
            strip(
                &["agy", "--conversation=conv-1", "--model", "gemini-4-neon-high"],
                Some(RunAgent::Antigravity),
            ),
            vec!["agy", "--model", "gemini-4-neon-high"]
        );
        // Codex `-c` is `--config` and MUST be preserved while `resume <id>` is stripped!
        assert_eq!(
            strip(
                &["codex", "resume", "019a-uuid", "-m", "gpt-5.3-codex", "-c", "model_reasoning_effort=\"high\""],
                Some(RunAgent::Codex),
            ),
            vec!["codex", "-m", "gpt-5.3-codex", "-c", "model_reasoning_effort=\"high\""]
        );
        assert_eq!(
            strip(&["codex", "resume", "--last", "--yolo"], Some(RunAgent::Codex)),
            vec!["codex", "--yolo"]
        );
        assert_eq!(strip(&[], Some(RunAgent::Claude)), vec!["claude"]);
        assert_eq!(strip(&[], Some(RunAgent::Codex)), vec!["codex"]);
        assert_eq!(strip(&[], Some(RunAgent::Antigravity)), vec!["agy"]);
    }

    #[tokio::test]
    async fn runtime_mode_endpoint_auth_validation_and_bidirectional_pty_structured_switch() {
        use offdesk_protocol::{
            AgentKind, AgentSessionStatus, HubToMachine, MachineInfo, MachineToHub, RunAgent,
            TerminalInfo, TERMINAL_HIBERNATE_CAPABILITY,
        };

        let state = test_state();
        let (_conn_id, mut rx) = state
            .manager
            .register_machine_with_capabilities(
                MachineInfo {
                    id: "m-a".into(),
                    name: "Machine A".into(),
                    os: "linux".into(),
                    home_dir: "/home/dev".into(),
                    production: false,
                },
                Some("user-a".into()),
                vec![TERMINAL_HIBERNATE_CAPABILITY.into()],
            )
            .await;
        state
            .manager
            .handle_machine_message(
                "m-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![TerminalInfo {
                        id: "t1".into(),
                        machine_id: "m-a".into(),
                        title: "claude".into(),
                        cwd: "/workspace/app".into(),
                        title_source: Default::default(),
                        workspace_group_id: None,
                        cols: 120,
                        rows: 36,
                        attention: None,
                        reachable: true,
                        opened_by: None,
                        last_activity_ms: None,
                        last_message_ms: None,
                        last_said: None,
                        custom_title: None,
                    }],
                },
            )
            .await;

        let (st, created) = call(
            &state,
            Method::POST,
            "/api/terminal-bots",
            None,
            Some(json!({ "terminal_id": "t1", "name": "Geo" })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED);
        let bot_id = created["id"].as_str().unwrap().to_string();
        assert_eq!(created["runtime_mode"], "pty");
        assert!(created["structured_session_id"].is_null());

        // 1. Bot terminal header is permitted (authenticated under the same user);
        //    invalid mode still returns 400 rather than 403.
        let (st, _) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/runtime-mode"),
            Some("t1"),
            Some(json!({ "mode": "invalid" })),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST);

        // 2. Invalid mode from owner is also 400.
        let (st, _) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/runtime-mode"),
            None,
            Some(json!({ "mode": "invalid" })),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST);

        // 3. Unknown engine is 400.
        let (st, _) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/runtime-mode"),
            None,
            Some(json!({ "mode": "structured" })),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST);

        // Set engine = claude on the Bot.
        {
            let conn = state.db.get().unwrap();
            conn.execute(
                "UPDATE terminal_bots SET engine = 'claude' WHERE id = ?1",
                rusqlite::params![&bot_id],
            )
            .unwrap();
        }

        // 4. PTY -> Structured (carry_context: true):
        //    Expects HibernateTerminal -> responds TerminalHibernated -> expects AgentSessionStart
        //    with resume_acp_session_id = Some("claude-conv-42") AND env_vars["OFFDESK_TERMINAL_ID"] = "t1".
        let mgr = state.manager.clone();
        let responder = tokio::spawn(async move {
            let Some(HubToMachine::HibernateTerminal {
                request_id,
                terminal_id,
                ..
            }) = rx.recv().await
            else {
                panic!("expected HibernateTerminal");
            };
            assert_eq!(terminal_id, "t1");
            mgr.handle_machine_message(
                "m-a",
                MachineToHub::TerminalHibernated {
                    request_id,
                    terminal_id: "t1".into(),
                    resume_argv: vec!["claude".into(), "--resume".into(), "claude-conv-42".into()],
                    agent: Some(RunAgent::Claude),
                    session_id: Some("claude-conv-42".into()),
                    cwd: "/workspace/app".into(),
                    cols: 120,
                    rows: 36,
                    freed_bytes: 64_000,
                },
            )
            .await;
            let start_cmd = rx.recv().await.expect("expected AgentSessionStart");
            (start_cmd, rx)
        });

        let (st, resp) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/runtime-mode"),
            None,
            Some(json!({ "mode": "structured", "carry_context": true })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{resp}");
        let (start_cmd, mut rx) = responder.await.unwrap();

        let structured_sid = resp["structured_session_id"]
            .as_str()
            .expect("structured_session_id")
            .to_string();
        assert_eq!(resp["resumed_session_ref"], "claude-conv-42");
        assert_eq!(resp["bot"]["runtime_mode"], "structured");
        assert_eq!(resp["bot"]["structured_session_id"], structured_sid);
        assert_eq!(resp["bot"]["sleep_state"], "active");
        assert_eq!(resp["bot"]["terminal_id"], "t1");

        match start_cmd {
            HubToMachine::AgentSessionStart {
                session_id,
                agent_kind,
                cwd,
                auto_run,
                resume_acp_session_id,
                env_vars,
                ..
            } => {
                assert_eq!(session_id, structured_sid);
                assert_eq!(agent_kind, AgentKind::Claude);
                assert_eq!(cwd, "/workspace/app");
                assert!(auto_run);
                assert_eq!(resume_acp_session_id.as_deref(), Some("claude-conv-42"));
                assert_eq!(
                    env_vars.get("OFFDESK_TERMINAL_ID").map(String::as_str),
                    Some("t1")
                );
            }
            other => panic!("expected AgentSessionStart, got {other:?}"),
        }

        // 5. Idempotent Structured -> Structured when session went dormant (`disconnected`):
        //    auto-resumes with OFFDESK_TERMINAL_ID and returns same structured_session_id.
        {
            let conn = state.db.get().unwrap();
            crate::db::agent_sessions::set_status(
                &conn,
                &structured_sid,
                AgentSessionStatus::Disconnected,
            )
            .unwrap();
        }
        let (st, idem) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/runtime-mode"),
            None,
            Some(json!({ "mode": "structured" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{idem}");
        assert_eq!(idem["structured_session_id"], structured_sid);
        match rx.recv().await.unwrap() {
            HubToMachine::AgentSessionStart {
                session_id,
                env_vars,
                resume_acp_session_id,
                ..
            } => {
                assert_eq!(session_id, structured_sid);
                assert_eq!(resume_acp_session_id.as_deref(), Some("claude-conv-42"));
                assert_eq!(
                    env_vars.get("OFFDESK_TERMINAL_ID").map(String::as_str),
                    Some("t1")
                );
            }
            other => panic!("expected AgentSessionStart on idempotent resume, got {other:?}"),
        }

        // 6. Structured -> PTY (carry_context: true):
        //    Updates bound session's acp_session_id = "claude-conv-99", marks Idle, switches to pty.
        //    Expects AgentSessionKill followed by WakeTerminal with `--resume claude-conv-99`.
        {
            let conn = state.db.get().unwrap();
            crate::db::agent_sessions::apply_update(
                &conn,
                &structured_sid,
                Some(AgentSessionStatus::Idle),
                None,
                Some("claude-conv-99"),
                None,
                Some("claude-opus-4-6"),
            )
            .unwrap();
        }
        let (st, pty_resp) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/runtime-mode"),
            None,
            Some(json!({ "mode": "pty", "carry_context": true })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{pty_resp}");
        assert!(pty_resp["structured_session_id"].is_null());
        assert_eq!(pty_resp["resumed_session_ref"], "claude-conv-99");
        assert_eq!(pty_resp["bot"]["runtime_mode"], "pty");
        assert!(pty_resp["bot"]["structured_session_id"].is_null());
        assert_eq!(pty_resp["bot"]["agent_session_ref"], "claude-conv-99");

        match rx.recv().await.unwrap() {
            HubToMachine::AgentSessionKill { session_id } => {
                assert_eq!(session_id, structured_sid);
            }
            other => panic!("expected AgentSessionKill, got {other:?}"),
        }
        match rx.recv().await.unwrap() {
            HubToMachine::WakeTerminal {
                terminal_id,
                resume_argv,
                agent,
                ..
            } => {
                assert_eq!(terminal_id, "t1");
                assert_eq!(agent, Some(RunAgent::Claude));
                assert_eq!(
                    resume_argv,
                    vec!["claude", "--resume", "claude-conv-99"]
                );
            }
            other => panic!("expected WakeTerminal, got {other:?}"),
        }

        // 7. Idempotent PTY -> PTY returns 200 no-op without sending machine messages.
        let (st, noop) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/runtime-mode"),
            None,
            Some(json!({ "mode": "pty" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{noop}");
        assert!(rx.try_recv().is_err());

        // 8. Authenticated Bot terminal (`t1`) and plain terminal (`t-plain`) are both allowed,
        //    and a hibernated Bot migrates lazily by default (`wake: None` -> Disconnected, no start).
        {
            let conn = state.db.get().unwrap();
            crate::db::terminal_bots::mark_hibernated(
                &conn,
                &bot_id,
                1_700_000_000_000,
                "{\"cwd\":\"/tmp/proj\",\"argv\":[\"claude\",\"--resume\",\"sess-hib-99\"]}",
                Some("sess-hib-99"),
                Some("claude"),
            )
            .unwrap();
        }
        let (st, lazy_resp) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/runtime-mode"),
            Some("t1"),
            Some(json!({ "mode": "structured" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{lazy_resp}");
        assert_eq!(lazy_resp["bot"]["runtime_mode"], "structured");
        assert_eq!(lazy_resp["resumed_session_ref"], "sess-hib-99");
        let lazy_sid = lazy_resp["structured_session_id"]
            .as_str()
            .expect("structured_session_id")
            .to_string();
        assert!(
            rx.try_recv().is_err(),
            "hibernated Bot should migrate lazily without spawning a live structured process"
        );
        {
            let conn = state.db.get().unwrap();
            let sess = crate::db::agent_sessions::find_session(&conn, &lazy_sid)
                .unwrap()
                .expect("bound session");
            assert_eq!(sess.status, "disconnected");
            assert_eq!(sess.acp_session_id.as_deref(), Some("sess-hib-99"));
        }
    }

    #[tokio::test]
    async fn structured_bot_model_switch_cross_engine_and_restart() {
        use offdesk_protocol::{
            AgentEvent, AgentKind, AgentSessionStatus, HubToMachine, MachineInfo,
            TERMINAL_HIBERNATE_CAPABILITY,
        };

        let state = test_state();
        let (_conn_id, mut rx) = state
            .manager
            .register_machine_with_capabilities(
                MachineInfo {
                    id: "m-a".into(),
                    name: "Machine A".into(),
                    os: "linux".into(),
                    home_dir: "/home/dev".into(),
                    production: false,
                },
                Some("user-a".into()),
                vec![TERMINAL_HIBERNATE_CAPABILITY.into()],
            )
            .await;

        let (st, created) = call(
            &state,
            Method::POST,
            "/api/terminal-bots",
            None,
            Some(json!({ "terminal_id": "t1", "name": "Alpha" })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED);
        let bot_id = created["id"].as_str().unwrap().to_string();

        // Put Bot directly into structured Claude mode with an Idle agent_session.
        let old_sid = "sess-struct-alpha";
        {
            let conn = state.db.get().unwrap();
            crate::db::agent_sessions::insert_session(
                &conn,
                old_sid,
                "user-a",
                "m-a",
                AgentKind::Claude,
                "/work/alpha",
                "Alpha",
                AgentSessionStatus::Idle,
                true,
                None,
                Some("claude-sonnet-4-6"),
            )
            .unwrap();
            crate::db::agent_sessions::apply_update(
                &conn,
                old_sid,
                None,
                None,
                Some("claude-conv-old"),
                None,
                Some("claude-sonnet-4-6"),
            )
            .unwrap();
            crate::db::terminal_bots::set_structured_runtime(&conn, &bot_id, "claude", old_sid, false)
                .unwrap();
            // Record conversation turns for later cross-engine handoff.
            let u = serde_json::to_string(&AgentEvent::UserMessage {
                text: "Ship Wave 3 hub migration".into(),
            })
            .unwrap();
            let a = serde_json::to_string(&AgentEvent::AgentMessageChunk {
                text: "Done with DB migration, testing endpoints now.".into(),
            })
            .unwrap();
            let e = serde_json::to_string(&AgentEvent::TurnEnded {
                stop_reason: "end_turn".into(),
            })
            .unwrap();
            crate::db::agent_sessions::insert_event(&conn, old_sid, 1, &u).unwrap();
            crate::db::agent_sessions::insert_event(&conn, old_sid, 2, &a).unwrap();
            crate::db::agent_sessions::insert_event(&conn, old_sid, 3, &e).unwrap();
            crate::db::agent_sessions::bump_last_event_seq(&conn, old_sid, 3).unwrap();
        }

        // 1. Same-engine model + effort switch on structured Bot -> zero-restart AgentSessionSetModel.
        let (st, model_resp) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/model"),
            None,
            Some(json!({ "model": "claude-opus-4-6", "effort": "high" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{model_resp}");
        assert_eq!(model_resp["status"], "applied");
        assert_eq!(model_resp["cross_engine"], false);
        assert_eq!(model_resp["model"], "claude-opus-4-6::high");

        match rx.recv().await.unwrap() {
            HubToMachine::AgentSessionSetModel {
                session_id,
                model_id,
            } => {
                assert_eq!(session_id, old_sid);
                assert_eq!(model_id, "claude-opus-4-6::high");
            }
            other => panic!("expected AgentSessionSetModel, got {other:?}"),
        }

        // GET /model reflects updated persisted model.
        let (st, info) = call(
            &state,
            Method::GET,
            &format!("/api/terminal-bots/{bot_id}/model"),
            None,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{info}");
        assert_eq!(info["engine"], "claude");
        assert_eq!(info["model"], "claude-opus-4-6::high");

        // 2. Restart (fresh: false) -> AgentSessionKill then AgentSessionStart with resume_acp_session_id + OFFDESK_TERMINAL_ID.
        let (st, _) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/restart"),
            None,
            Some(json!({ "fresh": false })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert!(matches!(
            rx.recv().await.unwrap(),
            HubToMachine::AgentSessionKill { session_id } if session_id == old_sid
        ));
        match rx.recv().await.unwrap() {
            HubToMachine::AgentSessionStart {
                session_id,
                resume_acp_session_id,
                model_id,
                env_vars,
                ..
            } => {
                assert_eq!(session_id, old_sid);
                assert_eq!(resume_acp_session_id.as_deref(), Some("claude-conv-old"));
                assert_eq!(model_id.as_deref(), Some("claude-opus-4-6::high"));
                assert_eq!(
                    env_vars.get("OFFDESK_TERMINAL_ID").map(String::as_str),
                    Some("t1")
                );
            }
            other => panic!("expected AgentSessionStart on restart, got {other:?}"),
        }

        // 3. Restart (fresh: true) -> clears acp_session_id and respawns cleanly with OFFDESK_TERMINAL_ID.
        let (st, _) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/restart"),
            None,
            Some(json!({ "fresh": true })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert!(matches!(
            rx.recv().await.unwrap(),
            HubToMachine::AgentSessionKill { session_id } if session_id == old_sid
        ));
        match rx.recv().await.unwrap() {
            HubToMachine::AgentSessionStart {
                session_id,
                resume_acp_session_id,
                env_vars,
                ..
            } => {
                assert_eq!(session_id, old_sid);
                assert_eq!(resume_acp_session_id, None);
                assert_eq!(
                    env_vars.get("OFFDESK_TERMINAL_ID").map(String::as_str),
                    Some("t1")
                );
            }
            other => panic!("expected AgentSessionStart on fresh restart, got {other:?}"),
        }

        // 4. Cross-engine switch (Claude -> Codex) on structured Bot:
        //    kills old session, starts new Codex session with OFFDESK_TERMINAL_ID, sends handoff prompt.
        let (st, sw) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/switch-runtime"),
            None,
            Some(json!({ "agent": "codex", "carry_context": true })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{sw}");
        assert_eq!(sw["carried_messages"], 2);
        assert_eq!(sw["bot"]["engine"], "codex");
        assert_eq!(sw["bot"]["runtime_mode"], "structured");
        let new_sid = sw["bot"]["structured_session_id"]
            .as_str()
            .unwrap()
            .to_string();
        assert_ne!(new_sid, old_sid);

        assert!(matches!(
            rx.recv().await.unwrap(),
            HubToMachine::AgentSessionKill { session_id } if session_id == old_sid
        ));
        match rx.recv().await.unwrap() {
            HubToMachine::AgentSessionStart {
                session_id,
                agent_kind,
                env_vars,
                resume_acp_session_id,
                ..
            } => {
                assert_eq!(session_id, new_sid);
                assert_eq!(agent_kind, AgentKind::Codex);
                assert_eq!(resume_acp_session_id, None);
                assert_eq!(
                    env_vars.get("OFFDESK_TERMINAL_ID").map(String::as_str),
                    Some("t1")
                );
            }
            other => panic!("expected AgentSessionStart for codex, got {other:?}"),
        }
        match rx.recv().await.unwrap() {
            HubToMachine::AgentSessionPrompt {
                session_id, text, ..
            } => {
                assert_eq!(session_id, new_sid);
                assert!(text.contains("Ship Wave 3 hub migration"), "{text}");
            }
            other => panic!("expected AgentSessionPrompt with handoff, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn structured_switch_terminal_runtime_preserves_bot_engine_and_carries_context_via_local_transcript() {
        use offdesk_protocol::{
            AgentKind, AgentMessage, AgentMessageRole, AgentSessionStatus, HubToMachine,
            MachineInfo, MachineToHub, RunAgent, LOCAL_SESSIONS_CAPABILITY,
        };

        let state = test_state();
        let (_, mut rx) = state
            .manager
            .register_machine_with_capabilities(
                MachineInfo {
                    id: "m-a".into(),
                    name: "Machine A".into(),
                    os: "linux".into(),
                    home_dir: "/home/dev".into(),
                    production: false,
                },
                Some("user-a".into()),
                vec![LOCAL_SESSIONS_CAPABILITY.into()],
            )
            .await;

        let (st, created) = call(
            &state,
            Method::POST,
            "/api/terminal-bots",
            None,
            Some(json!({ "terminal_id": "t1", "name": "GeoLab", "handle": "geolab" })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED);
        let bot_id = created["id"].as_str().unwrap().to_string();

        let old_sid = "sess-codex-struct-1";
        let native_codex_ref = "019d0000-1111-7222-8333-444444444444";
        {
            let conn = state.db.get().unwrap();
            crate::db::agent_sessions::insert_session(
                &conn,
                old_sid,
                "user-a",
                "m-a",
                AgentKind::Codex,
                "/work/demo",
                "GeoLab",
                AgentSessionStatus::Idle,
                true,
                None,
                None,
            )
            .unwrap();
            crate::db::agent_sessions::apply_update(
                &conn,
                old_sid,
                None,
                None,
                Some(native_codex_ref),
                None,
                None,
            )
            .unwrap();
            crate::db::terminal_bots::set_structured_runtime(&conn, &bot_id, "codex", old_sid, false)
                .unwrap();
        }

        // Spawn a responder that answers `LocalSessionTranscript` with recent native messages
        // and records all subsequent `HubToMachine` commands.
        let mgr = state.manager.clone();
        let machine_task = tokio::spawn(async move {
            let mut captured = Vec::new();
            while let Ok(Some(cmd)) =
                tokio::time::timeout(std::time::Duration::from_secs(2), rx.recv()).await
            {
                match cmd {
                    HubToMachine::LocalSessionTranscript {
                        request_id,
                        agent,
                        session_id,
                        ..
                    } => {
                        assert_eq!(agent, RunAgent::Codex);
                        assert_eq!(session_id, native_codex_ref);
                        mgr.handle_machine_message(
                            "m-a",
                            MachineToHub::AgentTranscriptResult {
                                request_id,
                                found: true,
                                usage: None,
                                reset: false,
                                has_earlier: Some(false),
                                swarm_members: vec![],
                                swarm_overview: None,
                                messages: vec![
                                    AgentMessage {
                                        id: "1".into(),
                                        role: AgentMessageRole::User,
                                        text: "Analyze search ranking drops".into(),
                                        at_ms: Some(1_700_000_000_000),
                                        tool_name: None,
                                        questions: None,
                                        plan: None,
                                    },
                                    AgentMessage {
                                        id: "2".into(),
                                        role: AgentMessageRole::Agent,
                                        text: "Found 3 regressions in landing page metadata.".into(),
                                        at_ms: Some(1_700_000_001_000),
                                        tool_name: None,
                                        questions: None,
                                        plan: None,
                                    },
                                ],
                            },
                        )
                        .await;
                    }
                    other => {
                        let done = matches!(other, HubToMachine::AgentSessionPrompt { .. });
                        captured.push(other);
                        if done {
                            break;
                        }
                    }
                }
            }
            captured
        });

        // 1. Temporary switch via `switch_terminal_runtime` on `structured_session_id`:
        //    Codex -> Antigravity. Must NOT return 404, must stay structured, must preserve
        //    `bot.engine == "codex"`, and must bind `bot.structured_session_id = new_sid`.
        let outcome = state
            .manager
            .switch_terminal_runtime(
                "user-a",
                "m-a",
                old_sid,
                crate::machine_manager::SwitchTerminalRuntimeRequest {
                    agent: RunAgent::Antigravity,
                    carry_context: true,
                    force: false,
                },
            )
            .await
            .expect("structured switch_terminal_runtime must succeed");

        assert_ne!(outcome.terminal_id, old_sid);
        assert_eq!(outcome.agent, RunAgent::Antigravity);
        assert_eq!(outcome.carried_messages, 2);
        assert!(!outcome.in_place);

        let cmds = machine_task.await.unwrap();
        assert!(matches!(
            &cmds[0],
            HubToMachine::AgentSessionKill { session_id } if session_id == old_sid
        ));
        match &cmds[1] {
            HubToMachine::AgentSessionStart {
                session_id,
                agent_kind,
                cwd,
                auto_run,
                env_vars,
                ..
            } => {
                assert_eq!(session_id, &outcome.terminal_id);
                assert_eq!(*agent_kind, AgentKind::Antigravity);
                assert_eq!(cwd, "/work/demo");
                assert!(*auto_run);
                assert_eq!(
                    env_vars.get("OFFDESK_TERMINAL_ID").map(String::as_str),
                    Some("t1")
                );
            }
            other => panic!("expected AgentSessionStart for Antigravity, got {other:?}"),
        }
        match &cmds[2] {
            HubToMachine::AgentSessionPrompt {
                session_id, text, ..
            } => {
                assert_eq!(session_id, &outcome.terminal_id);
                assert!(text.contains("Analyze search ranking drops"), "{text}");
                assert!(
                    text.contains("Found 3 regressions in landing page metadata."),
                    "{text}"
                );
            }
            other => panic!("expected AgentSessionPrompt handoff, got {other:?}"),
        }

        // Verify Bot's default engine is STILL "codex" (temporary switch), while
        // `runtime_mode` remains "structured" and `structured_session_id` points to the new session!
        let (bot_after, new_sess, old_sess) = {
            let conn = state.db.get().unwrap();
            let bot = crate::db::terminal_bots::get_bot(&conn, "user-a", &bot_id)
                .unwrap()
                .unwrap();
            let new_s = crate::db::agent_sessions::find_session(&conn, &outcome.terminal_id)
                .unwrap()
                .unwrap();
            let old_s = crate::db::agent_sessions::find_session(&conn, old_sid)
                .unwrap()
                .unwrap();
            (bot, new_s, old_s)
        };
        assert_eq!(bot_after.runtime_mode, "structured");
        assert_eq!(
            bot_after.engine.as_deref(),
            Some("codex"),
            "temporary switch must NOT mutate terminal_bots.engine"
        );
        assert_eq!(
            bot_after.structured_session_id.as_deref(),
            Some(outcome.terminal_id.as_str())
        );
        assert_eq!(new_sess.agent_kind, "antigravity");
        assert_eq!(old_sess.status, "disconnected");

        // 2. Now test `switch_bot_runtime` on a `runtime_mode == "structured"` Bot whose
        //    `structured_session_id` was cleared/missing: MUST still switch natively on
        //    structured mode and update `bot.engine` (NEVER fall back to legacy PTY!).
        let (_, mut rx2) = state
            .manager
            .register_machine_with_capabilities(
                MachineInfo {
                    id: "m-a".into(),
                    name: "Machine A".into(),
                    os: "linux".into(),
                    home_dir: "/home/dev".into(),
                    production: false,
                },
                Some("user-a".into()),
                vec![LOCAL_SESSIONS_CAPABILITY.into()],
            )
            .await;
        {
            let conn = state.db.get().unwrap();
            crate::db::terminal_bots::update_bot_runtime_mode(&conn, &bot_id, "structured", None)
                .unwrap();
        }
        let (st, sw) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_id}/switch-runtime"),
            None,
            Some(json!({ "agent": "antigravity", "carry_context": false })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{sw}");
        assert_eq!(sw["bot"]["runtime_mode"], "structured");
        assert_eq!(sw["bot"]["engine"], "antigravity");
        let fresh_sid = sw["bot"]["structured_session_id"]
            .as_str()
            .expect("must bind a new structured_session_id")
            .to_string();
        match rx2.recv().await.unwrap() {
            HubToMachine::AgentSessionStart {
                session_id,
                agent_kind,
                env_vars,
                ..
            } => {
                assert_eq!(session_id, fresh_sid);
                assert_eq!(agent_kind, AgentKind::Antigravity);
                assert_eq!(
                    env_vars.get("OFFDESK_TERMINAL_ID").map(String::as_str),
                    Some("t1")
                );
            }
            other => panic!("must start native structured session, never WakeTerminal: {other:?}"),
        }
    }
}
