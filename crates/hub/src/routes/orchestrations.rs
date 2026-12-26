//! Orca-style multi-agent orchestrations & unified `Needs you` queue.
//!
//! Routes:
//! - `GET  /api/needs-you`
//! - `POST /api/needs-you/reply`
//! - `GET  /api/orchestrations`
//! - `POST /api/orchestrations`
//! - `GET  /api/orchestrations/{id}`
//! - `POST /api/orchestrations/{id}/spawn`
//! - `POST /api/orchestrations/{id}/cancel`
//! - `GET  /api/orchestrations/{id}/mail`
//! - `POST /api/orchestrations/{id}/mail`

use std::collections::HashSet;

use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::Json,
    routing::{get, patch, post},
    Router,
};
use offdesk_protocol::{
    AgentAnswer, AgentKey, GoalSpec, HubToMachine, NeedsYouItem,
    NeedsYouKind, OrchestrationDetail, OrchestrationInfo, OrchestrationMailInfo,
    OrchestrationMailKind, OrchestrationPhase, OrchestrationStatus, SpawnChildRunRequest,
    StartAgentRun, StartedAgentRun, TerminalAttention, WorktreeMode,
};
use serde::Deserialize;

use crate::auth::AuthUser;
use crate::db;
use crate::db::bot_asks::{self, AnswerInput};
use crate::db::bot_work_items::{self, ItemFilter, DEFAULT_STALE_DAYS};
use crate::db::orchestrations::{ConfirmError, NewOrchestrationMail};
use crate::db::terminal_bots::{self, SpaceScope};
use crate::AppState;

type ApiErr = (StatusCode, Json<serde_json::Value>);

fn err(status: StatusCode, msg: impl Into<String>) -> ApiErr {
    (status, Json(serde_json::json!({ "error": msg.into() })))
}

fn db_err(e: impl std::fmt::Display) -> ApiErr {
    err(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}"))
}

async fn db_blocking<T, F>(state: &AppState, f: F) -> Result<T, ApiErr>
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

enum OwnedSpaceScope {
    All,
    Unscoped,
    Space(String),
}

impl OwnedSpaceScope {
    fn from_scope(scope: SpaceScope<'_>) -> Self {
        match scope {
            SpaceScope::All => Self::All,
            SpaceScope::Unscoped => Self::Unscoped,
            SpaceScope::Space(id) => Self::Space(id.to_string()),
        }
    }

    fn as_scope(&self) -> SpaceScope<'_> {
        match self {
            Self::All => SpaceScope::All,
            Self::Unscoped => SpaceScope::Unscoped,
            Self::Space(id) => SpaceScope::Space(id.as_str()),
        }
    }
}

#[derive(Deserialize)]
struct ListOrchestrationsQuery {
    status: Option<String>,
    #[serde(default = "default_limit")]
    limit: usize,
}

fn default_limit() -> usize {
    50
}

#[derive(Deserialize)]
struct CreateOrchestrationRequest {
    title: String,
    #[serde(default)]
    root_run_id: Option<String>,
    #[serde(default)]
    space_id: Option<String>,
    #[serde(default)]
    phase: Option<OrchestrationPhase>,
    #[serde(default)]
    spec: Option<GoalSpec>,
}

#[derive(Deserialize)]
struct UpdateSpecRequest {
    spec: GoalSpec,
    #[serde(default)]
    phase: Option<OrchestrationPhase>,
}

#[derive(Deserialize)]
struct ListMailQuery {
    to_run_id: Option<String>,
    thread_id: Option<String>,
    #[serde(default)]
    unresolved: bool,
    #[serde(default = "default_limit")]
    limit: usize,
}

#[derive(Deserialize)]
struct PostMailRequest {
    kind: OrchestrationMailKind,
    body: String,
    #[serde(default)]
    thread_id: Option<String>,
    #[serde(default)]
    from_run_id: Option<String>,
    #[serde(default)]
    from_label: Option<String>,
    #[serde(default)]
    to_run_id: Option<String>,
    #[serde(default)]
    to_label: Option<String>,
}

#[derive(Deserialize)]
struct ReplyNeedsYouRequest {
    kind: NeedsYouKind,
    #[serde(default)]
    run_id: Option<String>,
    #[serde(default)]
    request_id: Option<String>,
    #[serde(default)]
    machine_id: Option<String>,
    #[serde(default)]
    terminal_id: Option<String>,
    #[serde(default)]
    bot_session_id: Option<String>,
    #[serde(default)]
    mail_id: Option<String>,
    #[serde(default)]
    approve: Option<bool>,
    #[serde(default)]
    option_id: Option<String>,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    device_id: Option<String>,
    /// `kind: bot_ask`: which ask, and whether to skip it instead of answering.
    #[serde(default)]
    ask_id: Option<String>,
    #[serde(default)]
    skip: bool,
    /// `kind: bot_rule`: the proposed rule (its Bot is `bot_id`); `option_id` is
    /// `confirm` or `reject`. `kind: bot_soul`: `bot_id` and `option_id` `accept` or `reject`.
    #[serde(default)]
    rule_id: Option<String>,
    #[serde(default)]
    bot_id: Option<String>,
}

#[derive(Deserialize)]
struct NeedsYouQuery {
    space_id: Option<String>,
    #[serde(default)]
    unscoped: bool,
    stale_days: Option<i64>,
}

fn in_scope(scope: SpaceScope<'_>, space_id: Option<&str>) -> bool {
    match scope {
        SpaceScope::All => true,
        SpaceScope::Space(id) => space_id == Some(id),
        SpaceScope::Unscoped => space_id.is_none(),
    }
}

/// Collect unified `Needs you` items for `user_id` across all Spaces, oldest waiting first.
#[cfg(test)]
pub(crate) async fn collect_needs_you(
    state: &AppState,
    user_id: &str,
) -> Result<Vec<NeedsYouItem>, ApiErr> {
    collect_needs_you_scoped(state, user_id, SpaceScope::All, DEFAULT_STALE_DAYS).await
}

/// Same, narrowed to a Space. Space of each source: Bot asks and ledger items carry their
/// Bot's Space; terminal-derived kinds (run requests, terminal confirmations, mail from a
/// run) use their terminal's workspace-group Space; orchestration mail without a terminal
/// uses its own Space; whatever has none is in the Default Space (`unscoped=true`). `All`
/// (no filter) shows everything. Questions from legacy headless Bot sessions are not listed.
pub(crate) async fn collect_needs_you_scoped(
    state: &AppState,
    user_id: &str,
    scope: SpaceScope<'_>,
    stale_days: i64,
) -> Result<Vec<NeedsYouItem>, ApiErr> {
    let owned_scope = OwnedSpaceScope::from_scope(scope);
    let uid = user_id.to_string();

    // 1. Open agent_run_requests + 4. Unresolved human orchestration mail
    //    + 5. Bot asks and ledger items
    let (mut items, covered_terminal_ids) = db_blocking(state, move |conn| {
        let scope = owned_scope.as_scope();
        let mut items: Vec<NeedsYouItem> = Vec::new();
        let mut covered_terminal_ids: HashSet<String> = HashSet::new();
        scope.verify(conn, &uid).map_err(crate::routes::terminal_bots::bot_err)?;
        let terminal_space = |terminal_id: Option<&str>| -> Option<String> {
            terminal_id.and_then(|t| {
                db::spaces::resolve_space_id_for_terminal(conn, &uid, t).ok().flatten()
            })
        };
        let orchestration_space = |orchestration_id: Option<&str>| -> Option<String> {
            orchestration_id.and_then(|o| {
                db::orchestrations::get_orchestration(conn, &uid, o)
                    .ok()
                    .flatten()
                    .and_then(|o| o.space_id)
            })
        };

        let active_runs =
            db::agent_runs::list_for_user(conn, &uid, i64::MAX, None, 200).map_err(db_err)?;
        for row in active_runs {
            if let Some(req) = db::agent_runs::open_request(conn, &row.id).map_err(db_err)? {
                if req.answer_sent_at_ms.is_some() {
                    continue;
                }
                if let Some(tid) = row.terminal_id.as_ref() {
                    covered_terminal_ids.insert(tid.clone());
                }
                let info = db::agent_runs::to_info(conn, &row).map_err(db_err)?;
                let space_id = terminal_space(info.terminal_id.as_deref())
                    .or_else(|| orchestration_space(info.orchestration_id.as_deref()));
                if !in_scope(scope, space_id.as_deref()) {
                    continue;
                }
                let title = info
                    .label
                    .clone()
                    .or(info.title.clone())
                    .or(info.role.clone())
                    .unwrap_or_else(|| format!("{} run", info.agent.as_str()));
                items.push(NeedsYouItem {
                    id: format!("run_request:{}", req.id),
                    kind: NeedsYouKind::RunRequest,
                    title,
                    prompt: req.prompt,
                    options: req.options,
                    machine_id: Some(info.machine_id),
                    terminal_id: info.terminal_id,
                    run_id: Some(info.id),
                    request_id: Some(req.id),
                    bot_session_id: None,
                    orchestration_id: info.orchestration_id,
                    mail_id: None,
                    agent: Some(info.agent.as_str().to_string()),
                    cwd: Some(info.cwd),
                    waiting_since_ms: req.created_at_ms,
                    space_id,
                    ..Default::default()
                });
            }
        }

        // Legacy headless ACP Bots (agent_sessions) that asked a question are not listed:
        // the Bots panel runs on terminal Bots now and has no entry point for them, so a
        // card here would lead nowhere. Their data is kept; the reply handler for
        // `bot_question:` ids stays for older clients.

        let open_mail =
            db::orchestrations::list_unresolved_human_mail(conn, &uid).map_err(db_err)?;
        for m in open_mail {
            let (machine_id, terminal_id, agent, cwd) = match m.from_run_id.as_deref() {
                Some(rid) => db::agent_runs::find_for_user(conn, rid, &uid)
                    .ok()
                    .flatten()
                    .map(|r| {
                        (
                            Some(r.machine_id),
                            r.terminal_id,
                            Some(r.agent.as_str().to_string()),
                            Some(r.cwd),
                        )
                    })
                    .unwrap_or((None, None, None, None)),
                None => (None, None, None, None),
            };
            let space_id = terminal_space(terminal_id.as_deref())
                .or_else(|| orchestration_space(Some(&m.orchestration_id)));
            if !in_scope(scope, space_id.as_deref()) {
                continue;
            }
            items.push(NeedsYouItem {
                id: format!("orchestration_question:{}", m.id),
                kind: NeedsYouKind::OrchestrationQuestion,
                title: format!(
                    "{} ({})",
                    m.from_label,
                    m.kind.as_str()
                ),
                prompt: Some(m.body),
                options: Vec::new(),
                machine_id,
                terminal_id,
                run_id: m.from_run_id,
                request_id: None,
                bot_session_id: None,
                orchestration_id: Some(m.orchestration_id),
                mail_id: Some(m.id),
                agent,
                cwd,
                waiting_since_ms: m.created_at_ms,
                space_id,
                ..Default::default()
            });
        }

        // 5. Bot asks, answers still waiting to reach the Bot, and ledger items that need
        //    the owner or have waited too long
        let now = db::now_ms();
        let mut bot_cache: std::collections::HashMap<String, Option<terminal_bots::TerminalBotRow>> =
            std::collections::HashMap::new();
        let mut bot_of = |bot_id: &str| {
            bot_cache
                .entry(bot_id.to_string())
                .or_insert_with(|| terminal_bots::get_bot(conn, &uid, bot_id).ok().flatten())
                .clone()
        };
        let open_asks = bot_asks::list_asks(conn, &uid, scope, Some("open"), 500)
            .map_err(crate::routes::terminal_bots::bot_err)?;
        for ask in open_asks {
            let machine_id = bot_of(&ask.bot_id).map(|b| b.machine_id);
            items.push(NeedsYouItem {
                id: format!("bot_ask:{}", ask.id),
                kind: NeedsYouKind::BotAsk,
                title: ask.bot_name.clone(),
                prompt: Some(ask.question.clone()),
                options: ask.options.clone(),
                machine_id,
                terminal_id: Some(ask.terminal_id.clone()),
                waiting_since_ms: ask.created_at,
                recommended: ask.recommended.clone(),
                space_id: ask.space_id.clone(),
                bot_id: Some(ask.bot_id.clone()),
                bot_name: Some(ask.bot_name.clone()),
                item_id: ask.item_id.clone(),
                item_number: ask.item_number,
                item_ref: ask.item_ref.clone(),
                ask_id: Some(ask.id.clone()),
                allow_free_text: Some(ask.allow_free_text),
                ..Default::default()
            });
        }
        let stuck = bot_asks::list_stuck_deliveries(conn, &uid, scope)
            .map_err(crate::routes::terminal_bots::bot_err)?;
        for ask in stuck {
            let machine_id = bot_of(&ask.bot_id).map(|b| b.machine_id);
            items.push(NeedsYouItem {
                id: format!("bot_ask:{}", ask.id),
                kind: NeedsYouKind::BotAsk,
                title: ask.bot_name.clone(),
                prompt: Some(ask.question.clone()),
                machine_id,
                terminal_id: Some(ask.terminal_id.clone()),
                waiting_since_ms: ask.answered_at.unwrap_or(ask.created_at),
                space_id: ask.space_id.clone(),
                bot_id: Some(ask.bot_id.clone()),
                bot_name: Some(ask.bot_name.clone()),
                item_id: ask.item_id.clone(),
                item_number: ask.item_number,
                item_ref: ask.item_ref.clone(),
                ask_id: Some(ask.id.clone()),
                allow_free_text: Some(ask.allow_free_text),
                delivery_status: ask.delivery_status.clone(),
                answer_text: ask.answer_text.clone(),
                ..Default::default()
            });
        }
        let decide = vec![
            offdesk_protocol::AgentQuestionOption { id: "confirm".into(), label: "确认".into(), detail: None },
            offdesk_protocol::AgentQuestionOption { id: "reject".into(), label: "不要".into(), detail: None },
        ];
        for rule in db::bot_dossier::list_proposed_rules(conn, &uid, scope).map_err(db_err)? {
            let Some(bot) = bot_of(&rule.bot_id) else { continue };
            items.push(NeedsYouItem {
                id: format!("bot_rule:{}", rule.id),
                kind: NeedsYouKind::BotRule,
                title: bot.name.clone(),
                prompt: Some(rule.text.clone()),
                options: decide.clone(),
                machine_id: Some(bot.machine_id.clone()),
                terminal_id: Some(bot.terminal_id.clone()),
                waiting_since_ms: rule.created_at,
                space_id: bot.space_id.clone(),
                bot_id: Some(bot.id.clone()),
                bot_name: Some(bot.name.clone()),
                rule_id: Some(rule.id.clone()),
                allow_free_text: Some(false),
                ..Default::default()
            });
        }
        for soul in db::bot_dossier::list_soul_proposals(conn, &uid, scope).map_err(db_err)? {
            let Some(bot) = bot_of(&soul.bot_id) else { continue };
            let mut options = decide.clone();
            options[0].id = "accept".into();
            items.push(NeedsYouItem {
                id: format!("bot_soul:{}", soul.bot_id),
                kind: NeedsYouKind::BotSoul,
                title: bot.name.clone(),
                prompt: soul.proposed_text.clone(),
                options,
                machine_id: Some(bot.machine_id.clone()),
                terminal_id: Some(bot.terminal_id.clone()),
                waiting_since_ms: soul.proposed_at.unwrap_or(soul.updated_at),
                space_id: bot.space_id.clone(),
                bot_id: Some(bot.id.clone()),
                bot_name: Some(bot.name.clone()),
                allow_free_text: Some(false),
                ..Default::default()
            });
        }
        let asked_items = bot_asks::open_ask_item_ids(conn, &uid).map_err(db_err)?;
        let ledger = bot_work_items::list_items(
            conn,
            &uid,
            &ItemFilter { scope, ..Default::default() },
            now,
            stale_days,
        )
        .map_err(crate::routes::terminal_bots::bot_err)?;
        for view in ledger {
            let item = &view.item;
            if asked_items.contains(&item.id) || !(item.status == "needs_you" || view.stale) {
                continue;
            }
            // An archived Bot's leftovers are no longer anyone's to chase
            let Some(bot) = bot_of(&item.bot_id).filter(|b| b.archived_at.is_none()) else {
                continue;
            };
            let bot = Some(bot);
            items.push(NeedsYouItem {
                id: format!("bot_item:{}", item.id),
                kind: NeedsYouKind::BotItem,
                title: item.title.clone(),
                prompt: Some(item.waiting_on.clone()).filter(|w| !w.is_empty()),
                machine_id: bot.as_ref().map(|b| b.machine_id.clone()),
                terminal_id: bot.as_ref().map(|b| b.terminal_id.clone()),
                waiting_since_ms: item.updated_at,
                space_id: item.space_id.clone(),
                bot_id: Some(item.bot_id.clone()),
                bot_name: bot.map(|b| b.name),
                item_id: Some(item.id.clone()),
                item_number: Some(item.number),
                item_ref: Some(item.task_ref.clone()),
                stale: view.stale,
                waited_days: Some(view.waited_days),
                ..Default::default()
            });
        }
        Ok((items, covered_terminal_ids))
    })
    .await?;

    // 2. Live terminals requesting confirmation (skip those already covered by an open run request)
    let terminals = state.manager.list_terminals_for_user(user_id, None).await;
    let owned_scope = OwnedSpaceScope::from_scope(scope);
    let uid = user_id.to_string();
    let confirmation_items = db_blocking(state, move |conn| {
        let scope = owned_scope.as_scope();
        let mut out = Vec::new();
        for t in terminals {
            if !t.reachable
                || t.attention != Some(TerminalAttention::Confirmation)
                || covered_terminal_ids.contains(&t.id)
            {
                continue;
            }
            let space_id = db::spaces::resolve_space_id_for_terminal(conn, &uid, &t.id)
                .ok()
                .flatten();
            if !in_scope(scope, space_id.as_deref()) {
                continue;
            }
            let title = t
                .custom_title
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(&t.title)
                .to_string();
            out.push(NeedsYouItem {
                id: format!("terminal_confirmation:{}", t.id),
                kind: NeedsYouKind::TerminalConfirmation,
                title,
                prompt: Some("Confirmation requested in terminal".to_string()),
                options: Vec::new(),
                machine_id: Some(t.machine_id),
                terminal_id: Some(t.id),
                run_id: None,
                request_id: None,
                bot_session_id: None,
                orchestration_id: None,
                mail_id: None,
                agent: None,
                cwd: Some(t.cwd),
                waiting_since_ms: t.last_activity_ms.unwrap_or_else(db::now_ms),
                space_id,
                ..Default::default()
            });
        }
        Ok(out)
    })
    .await?;
    items.extend(confirmation_items);

    // Oldest waiting first so nothing starves.
    items.sort_by_key(|item| item.waiting_since_ms);
    Ok(items)
}

/// `GET /api/needs-you`: `space_id=<id>` (that Space only), `unscoped=true` (Default
/// Space only) or neither (everything); `stale_days` overrides the stale threshold.
async fn get_needs_you(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Query(query): Query<NeedsYouQuery>,
) -> Result<Json<Vec<NeedsYouItem>>, ApiErr> {
    let scope = SpaceScope::from_query(query.space_id.as_deref(), query.unscoped)
        .map_err(crate::routes::terminal_bots::bot_err)?;
    let stale_days = query.stale_days.filter(|d| *d > 0).unwrap_or(DEFAULT_STALE_DAYS);
    let items = collect_needs_you_scoped(&state, &auth_user.user_id, scope, stale_days).await?;
    Ok(Json(items))
}

async fn reply_needs_you(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Json(req): Json<ReplyNeedsYouRequest>,
) -> Result<Json<serde_json::Value>, ApiErr> {
    match req.kind {
        NeedsYouKind::BotAsk => {
            let ask_id = req
                .ask_id
                .as_deref()
                .filter(|s| !s.is_empty())
                .ok_or_else(|| err(StatusCode::BAD_REQUEST, "ask_id is required"))?;
            // Owner only: a request from a terminal is never the owner
            let uid = auth_user.user_id.clone();
            let actor = db_blocking(&state, move |conn| {
                crate::routes::terminal_bots::actor_from_headers(conn, &uid, &headers)
            })
            .await?;
            let input = AnswerInput { option_id: req.option_id.as_deref(), text: req.text.as_deref() };
            let ask = crate::routes::bot_asks::close_as_owner(
                &state,
                &auth_user.user_id,
                &actor,
                ask_id,
                req.skip,
                &input,
                req.device_id.as_deref(),
            )
            .await?;
            Ok(Json(serde_json::json!({ "ok": true, "ask": ask })))
        }
        NeedsYouKind::BotRule | NeedsYouKind::BotSoul => {
            let is_rule = req.kind == NeedsYouKind::BotRule;
            let uid = auth_user.user_id;
            let body = db_blocking(&state, move |conn| {
                let bot_id = req.bot_id.as_deref().filter(|s| !s.is_empty());
                // Owner only: a request from a terminal is never the owner
                let actor =
                    crate::routes::terminal_bots::actor_from_headers(conn, &uid, &headers)?;
                let option = req.option_id.as_deref().unwrap_or("");
                let yes = matches!(option, "confirm" | "accept");
                if !yes && option != "reject" {
                    return Err(err(
                        StatusCode::BAD_REQUEST,
                        "option_id must be confirm/accept or reject",
                    ));
                }
                let bot_err = crate::routes::terminal_bots::bot_err;
                if is_rule {
                    let rule_id = req
                        .rule_id
                        .as_deref()
                        .filter(|s| !s.is_empty())
                        .ok_or_else(|| err(StatusCode::BAD_REQUEST, "rule_id is required"))?;
                    // The rule names its Bot; `bot_id` is optional but must agree when given.
                    let rule_bot: String = conn
                        .query_row(
                            "SELECT bot_id FROM bot_rules WHERE id = ?1 AND user_id = ?2",
                            rusqlite::params![rule_id, &uid],
                            |r| r.get(0),
                        )
                        .map_err(|_| err(StatusCode::NOT_FOUND, "rule not found"))?;
                    if bot_id.is_some_and(|b| b != rule_bot) {
                        return Err(err(
                            StatusCode::BAD_REQUEST,
                            "bot_id does not match the rule",
                        ));
                    }
                    let rule = if yes {
                        db::bot_dossier::confirm_rule(conn, &uid, &actor, &rule_bot, rule_id)
                    } else {
                        db::bot_dossier::reject_rule(conn, &uid, &actor, &rule_bot, rule_id)
                    }
                    .map_err(bot_err)?;
                    Ok(serde_json::json!({ "ok": true, "rule": rule }))
                } else {
                    let bot_id =
                        bot_id.ok_or_else(|| err(StatusCode::BAD_REQUEST, "bot_id is required"))?;
                    let soul = if yes {
                        db::bot_dossier::accept_soul(conn, &uid, &actor, bot_id)
                    } else {
                        db::bot_dossier::reject_soul(conn, &uid, &actor, bot_id)
                    }
                    .map_err(bot_err)?;
                    Ok(serde_json::json!({ "ok": true, "soul": soul }))
                }
            })
            .await?;
            Ok(Json(body))
        }
        NeedsYouKind::BotItem => Err(err(
            StatusCode::BAD_REQUEST,
            "this ledger item has no question to answer; open it in the ledger",
        )),
        NeedsYouKind::RunRequest => {
            let run_id = req
                .run_id
                .as_deref()
                .filter(|s| !s.is_empty())
                .ok_or_else(|| err(StatusCode::BAD_REQUEST, "run_id is required"))?;
            let request_id = req
                .request_id
                .as_deref()
                .filter(|s| !s.is_empty())
                .ok_or_else(|| err(StatusCode::BAD_REQUEST, "request_id is required"))?;
            let answer = AgentAnswer {
                request_id: request_id.to_string(),
                approve: req.approve,
                option_id: req.option_id,
                text: req.text,
                device_id: req.device_id,
            };
            let run = crate::routes::agent_runs::answer_as(&state, &auth_user, run_id, answer)
                .await
                .map_err(|(status, msg)| err(status, msg))?;
            Ok(Json(serde_json::json!({ "ok": true, "run": run })))
        }
        NeedsYouKind::TerminalConfirmation => {
            let machine_id = req
                .machine_id
                .as_deref()
                .filter(|s| !s.is_empty())
                .ok_or_else(|| err(StatusCode::BAD_REQUEST, "machine_id is required"))?;
            let terminal_id = req
                .terminal_id
                .as_deref()
                .filter(|s| !s.is_empty())
                .ok_or_else(|| err(StatusCode::BAD_REQUEST, "terminal_id is required"))?;
            if !state
                .manager
                .user_can_access_machine(&auth_user.user_id, machine_id)
                .await
            {
                return Err(err(StatusCode::NOT_FOUND, "Machine not found"));
            }
            let controller = state.manager.get_controller(&auth_user.user_id, machine_id);
            if !crate::routes::terminals::control_action_allowed(
                controller.as_deref(),
                req.device_id.as_deref(),
            ) {
                return Err(err(StatusCode::FORBIDDEN, "Take control of the machine first"));
            }
            let mut keys = Vec::new();
            if let Some(text) = req.text.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                let key = AgentKey::Text(text.to_string());
                if !key.is_allowed() {
                    return Err(err(StatusCode::BAD_REQUEST, "Invalid reply text"));
                }
                keys.push(key);
            }
            keys.push(AgentKey::Enter);
            state
                .manager
                .send_to_machine(
                    machine_id,
                    HubToMachine::SendAgentKeys {
                        terminal_id: terminal_id.to_string(),
                        keys,
                    },
                )
                .await
                .map_err(|_| err(StatusCode::SERVICE_UNAVAILABLE, "Machine is offline"))?;
            Ok(Json(serde_json::json!({ "ok": true })))
        }
        NeedsYouKind::OrchestrationQuestion => {
            let mail_id = req
                .mail_id
                .as_deref()
                .filter(|s| !s.is_empty())
                .ok_or_else(|| err(StatusCode::BAD_REQUEST, "mail_id is required"))?
                .to_string();
            let reply_text = req
                .text
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| err(StatusCode::BAD_REQUEST, "text is required"))?
                .to_string();

            let uid = auth_user.user_id;
            let reply_row = db_blocking(&state, move |conn| {
                let orig = db::orchestrations::get_mail(conn, &uid, &mail_id)
                    .map_err(db_err)?
                    .ok_or_else(|| err(StatusCode::NOT_FOUND, "Mail not found"))?;
                db::orchestrations::resolve_mail(conn, &uid, &orig.id).map_err(db_err)?;
                db::orchestrations::post_mail(
                    conn,
                    NewOrchestrationMail {
                        user_id: &uid,
                        orchestration_id: &orig.orchestration_id,
                        thread_id: Some(&orig.thread_id),
                        kind: OrchestrationMailKind::Reply,
                        from_run_id: None,
                        from_label: "human",
                        to_run_id: orig.from_run_id.as_deref(),
                        to_label: Some(&orig.from_label),
                        body: &reply_text,
                    },
                )
                .map_err(db_err)
            })
            .await?;

            Ok(Json(serde_json::json!({
                "ok": true,
                "reply": wake_recipient(&state, reply_row).await
            })))
        }
        NeedsYouKind::BotQuestion => {
            let session_id = req
                .bot_session_id
                .as_deref()
                .filter(|s| !s.is_empty())
                .ok_or_else(|| err(StatusCode::BAD_REQUEST, "bot_session_id is required"))?
                .to_string();
            let text = req
                .text
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| err(StatusCode::BAD_REQUEST, "text is required"))?
                .to_string();
            let uid = auth_user.user_id;
            let sid = session_id.clone();
            let machine_id = db_blocking(&state, move |conn| {
                let sessions =
                    db::agent_sessions::find_sessions_by_user(conn, &uid).map_err(db_err)?;
                sessions
                    .into_iter()
                    .find(|s| s.id == sid)
                    .map(|s| s.machine_id)
                    .ok_or_else(|| err(StatusCode::NOT_FOUND, "Bot session not found"))
            })
            .await?;
            state
                .manager
                .send_to_machine(
                    &machine_id,
                    HubToMachine::AgentSessionPrompt {
                        session_id,
                        text,
                        system_prompt_delta: None,
                    },
                )
                .await
                .map_err(|_| err(StatusCode::SERVICE_UNAVAILABLE, "Machine is offline"))?;
            Ok(Json(serde_json::json!({ "ok": true })))
        }
        NeedsYouKind::Unknown => Err(err(StatusCode::BAD_REQUEST, "unknown needs-you kind")),
    }
}

async fn list_orchestrations(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Query(query): Query<ListOrchestrationsQuery>,
) -> Result<Json<Vec<OrchestrationInfo>>, ApiErr> {
    let status = query.status.as_deref().map(OrchestrationStatus::from_name);
    let uid = auth_user.user_id;
    let rows = db_blocking(&state, move |conn| {
        db::orchestrations::list_orchestrations(conn, &uid, status, query.limit).map_err(db_err)
    })
    .await?;
    Ok(Json(rows))
}

async fn create_orchestration(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(req): Json<CreateOrchestrationRequest>,
) -> Result<Json<OrchestrationInfo>, ApiErr> {
    if req.title.trim().is_empty() {
        return Err(err(StatusCode::BAD_REQUEST, "title must not be empty"));
    }
    let uid = auth_user.user_id;
    let info = db_blocking(&state, move |conn| {
        db::orchestrations::create_orchestration_with_spec(
            conn,
            &uid,
            &req.title,
            req.root_run_id.as_deref(),
            req.space_id.as_deref(),
            req.phase.unwrap_or_default(),
            req.spec.as_ref(),
        )
        .map_err(db_err)
    })
    .await?;
    Ok(Json(info))
}

async fn update_orchestration_spec(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(id): Path<String>,
    Json(req): Json<UpdateSpecRequest>,
) -> Result<Json<OrchestrationInfo>, ApiErr> {
    let uid = auth_user.user_id;
    let updated = db_blocking(&state, move |conn| {
        db::orchestrations::update_spec(conn, &uid, &id, &req.spec, req.phase)
            .map_err(db_err)?
            .ok_or_else(|| err(StatusCode::NOT_FOUND, "Orchestration not found"))
    })
    .await?;
    Ok(Json(updated))
}

async fn confirm_orchestration(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<OrchestrationInfo>, ApiErr> {
    let uid = auth_user.user_id;
    let (confirmed, mail_row) = db_blocking(&state, move |conn| {
        let confirmed =
            db::orchestrations::confirm_orchestration(conn, &uid, &id).map_err(|e| match e {
                ConfirmError::NotFound => err(StatusCode::NOT_FOUND, "Orchestration not found"),
                ConfirmError::InvalidPhase(phase) => err(
                    StatusCode::CONFLICT,
                    format!(
                        "Orchestration in phase '{}' cannot be confirmed (expected aligning or review)",
                        phase.as_str()
                    ),
                ),
                ConfirmError::Db(db_e) => db_err(db_e),
            })?;

        let mail_row = db::orchestrations::post_mail(
            conn,
            NewOrchestrationMail {
                user_id: &uid,
                orchestration_id: &confirmed.id,
                thread_id: None,
                kind: OrchestrationMailKind::Handoff,
                from_run_id: None,
                from_label: "human",
                to_run_id: confirmed.root_run_id.as_deref(),
                to_label: confirmed.root_run_id.as_deref().map(|_| "root"),
                body: "Goal Spec confirmed — starting execution.",
            },
        )
        .map_err(db_err)?;

        Ok((confirmed, mail_row))
    })
    .await?;

    wake_recipient(&state, mail_row).await;

    Ok(Json(confirmed))
}

async fn get_orchestration(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<OrchestrationDetail>, ApiErr> {
    let uid = auth_user.user_id;
    let detail = db_blocking(&state, move |conn| {
        let orch = db::orchestrations::get_orchestration(conn, &uid, &id)
            .map_err(db_err)?
            .ok_or_else(|| err(StatusCode::NOT_FOUND, "Orchestration not found"))?;
        let runs =
            db::orchestrations::list_runs_for_orchestration(conn, &uid, &orch.id)
                .map_err(db_err)?;
        let mail =
            db::orchestrations::list_mail(conn, &uid, &orch.id, None, None, false, 200)
                .map_err(db_err)?;
        Ok(OrchestrationDetail {
            orchestration: orch,
            runs,
            mail,
        })
    })
    .await?;
    Ok(Json(detail))
}

async fn spawn_child_run(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(id): Path<String>,
    Json(req): Json<SpawnChildRunRequest>,
) -> Result<Json<StartedAgentRun>, ApiErr> {
    let uid = auth_user.user_id.clone();
    let orch = db_blocking(&state, move |conn| {
        db::orchestrations::get_orchestration(conn, &uid, &id)
            .map_err(db_err)?
            .ok_or_else(|| err(StatusCode::NOT_FOUND, "Orchestration not found"))
    })
    .await?;

    let parent_run_id = req.parent_run_id.clone().or_else(|| orch.root_run_id.clone());
    let prompt = match (req.worktree_mode, req.prompt) {
        (WorktreeMode::NewChild, Some(p)) => Some(format!(
            "[orchestration:{} worktree:new-child] {}",
            &orch.id[..orch.id.len().min(8)],
            p
        )),
        (WorktreeMode::NewChild, None) => Some(format!(
            "[orchestration:{} worktree:new-child]",
            &orch.id[..orch.id.len().min(8)]
        )),
        (WorktreeMode::Current, p) => p,
    };

    let start = StartAgentRun {
        fork_of: None,
        machine_id: req.machine_id,
        agent: req.agent,
        cwd: req.cwd,
        prompt,
        label: req.label.or_else(|| req.role.clone()),
        external_ref: req.external_ref.or_else(|| Some(format!("orch:{}", orch.id))),
        task_id: None,
        permission_mode: req.permission_mode,
        resume: None,
        device_id: req.device_id,
        space_id: None,
        bot: false,
        worktree: false,
        manager: false,
        model: None,
        effort: None,
        sandbox: None,
    };

    let mut started = crate::routes::agent_runs::start_as(&state, &auth_user, start)
        .await
        .map_err(|(status, msg)| err(status, msg))?;

    let uid = auth_user.user_id;
    let run_id = started.run.id.clone();
    let orch_id = orch.id;
    let role = req.role;
    if let Some(updated_run) = db_blocking(&state, move |conn| {
        db::orchestrations::link_run_to_orchestration(
            conn,
            &uid,
            &run_id,
            &orch_id,
            parent_run_id.as_deref(),
            role.as_deref(),
        )
        .map_err(db_err)?;
        match db::agent_runs::find(conn, &run_id).map_err(db_err)? {
            Some(row) => Ok(Some(db::agent_runs::to_info(conn, &row).map_err(db_err)?)),
            None => Ok(None),
        }
    })
    .await?
    {
        started.run = updated_run;
    }

    Ok(Json(started))
}

async fn cancel_orchestration(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<OrchestrationInfo>, ApiErr> {
    let uid = auth_user.user_id;
    let (orch, active_terminals) = db_blocking(&state, move |conn| {
        let orch = db::orchestrations::get_orchestration(conn, &uid, &id)
            .map_err(db_err)?
            .ok_or_else(|| err(StatusCode::NOT_FOUND, "Orchestration not found"))?;
        db::orchestrations::update_orchestration_status(
            conn,
            &uid,
            &orch.id,
            OrchestrationStatus::Cancelled,
        )
        .map_err(db_err)?;
        let runs =
            db::orchestrations::list_runs_for_orchestration(conn, &uid, &orch.id)
                .map_err(db_err)?;
        let active: Vec<(String, String)> = runs
            .into_iter()
            .filter(|r| r.ended_at_ms.is_none())
            .filter_map(|r| r.terminal_id.map(|tid| (r.machine_id, tid)))
            .collect();
        let updated = db::orchestrations::get_orchestration(conn, &uid, &orch.id)
            .map_err(db_err)?
            .unwrap_or(orch);
        Ok((updated, active))
    })
    .await?;

    for (machine_id, terminal_id) in active_terminals {
        let _ = state
            .manager
            .send_to_machine(
                &machine_id,
                HubToMachine::SendAgentKeys {
                    terminal_id,
                    keys: vec![AgentKey::Escape],
                },
            )
            .await;
    }

    Ok(Json(orch))
}

async fn list_mail(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(id): Path<String>,
    Query(query): Query<ListMailQuery>,
) -> Result<Json<Vec<OrchestrationMailInfo>>, ApiErr> {
    let uid = auth_user.user_id;
    let rows = db_blocking(&state, move |conn| {
        let orch = db::orchestrations::get_orchestration(conn, &uid, &id)
            .map_err(db_err)?
            .ok_or_else(|| err(StatusCode::NOT_FOUND, "Orchestration not found"))?;
        db::orchestrations::list_mail(
            conn,
            &uid,
            &orch.id,
            query.to_run_id.as_deref(),
            query.thread_id.as_deref(),
            query.unresolved,
            query.limit,
        )
        .map_err(db_err)
    })
    .await?;
    Ok(Json(rows))
}

/// Wake the recipient of `mail`: its delivery is queued in the database
/// (`orchestration_mail_delivery`), tried now, and retried until it lands. The returned
/// mail says why it wasn't typed yet (`wake_suppressed_reason`), if it wasn't.
async fn wake_recipient(
    state: &AppState,
    mut mail: OrchestrationMailInfo,
) -> OrchestrationMailInfo {
    if !mail.kind.should_wake() {
        mail.wake_suppressed_reason = Some("status_never_wakes".to_string());
        return mail;
    }
    let Some(to_run_id) = mail.to_run_id.clone() else {
        return mail;
    };
    let terminal_id = {
        let pool = state.db.clone();
        tokio::task::spawn_blocking(move || {
            let conn = pool.get().ok()?;
            db::agent_runs::find(&conn, &to_run_id)
                .ok()
                .flatten()
                .and_then(|run| run.terminal_id)
        })
        .await
        .ok()
        .flatten()
    };
    if let Some(terminal_id) = terminal_id {
        state
            .manager
            .deliver_orchestration_mail_for_terminal(&terminal_id)
            .await;
    }
    let status = {
        let pool = state.db.clone();
        let mail_id = mail.id.clone();
        tokio::task::spawn_blocking(move || {
            let conn = pool.get().ok()?;
            db::orchestrations::mail_delivery_status(&conn, &mail_id)
                .ok()
                .flatten()
                .and_then(|(status, _)| status)
        })
        .await
        .ok()
        .flatten()
    };
    mail.wake_suppressed_reason = match status.as_deref() {
        None | Some("sent" | "delivered" | "sending") => None,
        // Not typed yet: queued, and typed once it's safe
        Some(held) => Some(format!("queued:{held}")),
    };
    mail
}

/// The run a mail is addressed to: a run id, the short id `orchestrate tree` prints,
/// `root`, or `parent` (the sender's). Mail to a run that can't be found is refused rather
/// than kept for no one.
fn resolve_recipient(
    conn: &rusqlite::Connection,
    user_id: &str,
    orch: &OrchestrationInfo,
    from_run_id: Option<&str>,
    to: &str,
) -> Result<String, ApiErr> {
    let resolved = match to.trim() {
        "root" => orch.root_run_id.clone(),
        "parent" => db::orchestrations::default_worker_done_recipient(conn, user_id, orch, from_run_id)
            .map_err(db_err)?,
        other => db::orchestrations::resolve_run_ref(conn, user_id, &orch.id, other).map_err(db_err)?,
    };
    resolved.ok_or_else(|| {
        err(
            StatusCode::BAD_REQUEST,
            format!(
                "No run '{}' in this orchestration: use a run id from `offdesk orchestrate tree`, root, parent or human",
                to.trim()
            ),
        )
    })
}

async fn post_mail(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(id): Path<String>,
    Json(req): Json<PostMailRequest>,
) -> Result<Json<OrchestrationMailInfo>, ApiErr> {
    if req.body.trim().is_empty() {
        return Err(err(StatusCode::BAD_REQUEST, "body must not be empty"));
    }
    // The sender's own agent is talking: if its run went Gone over a reconnect, it's back
    if let Some(from) = req.from_run_id.as_deref() {
        state
            .manager
            .revive_reporting_run(&auth_user.user_id, from)
            .await;
    }
    let uid = auth_user.user_id;
    let mail = db_blocking(&state, move |conn| {
        let orch = db::orchestrations::get_orchestration(conn, &uid, &id)
            .map_err(db_err)?
            .ok_or_else(|| err(StatusCode::NOT_FOUND, "Orchestration not found"))?;
        let from_run_id = req.from_run_id.as_deref();
        let to_run_id = match req.to_run_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(to) => Some(resolve_recipient(conn, &uid, &orch, from_run_id, to)?),
            // A worker's report goes to whoever spawned it, so it wakes them (unless it's
            // explicitly for the human: `--to human`)
            None if req.kind == OrchestrationMailKind::WorkerDone
                && req.to_label.as_deref().map(str::trim) != Some("human") =>
            {
                db::orchestrations::default_worker_done_recipient(
                    conn,
                    &uid,
                    &orch,
                    from_run_id,
                )
                .map_err(db_err)?
            }
            None => None,
        };
        let short_to = to_run_id.as_deref().map(|id| id.chars().take(8).collect::<String>());
        let to_label = match (&req.to_label, &short_to) {
            // The CLI labels mail with what it was given; the short id reads the same
            (Some(label), Some(short)) if label.trim() == req.to_run_id.as_deref().unwrap_or("").trim() => {
                Some(short.clone())
            }
            (Some(label), _) => Some(label.clone()),
            (None, short) => short.clone(),
        };
        let mail = db::orchestrations::post_mail(
            conn,
            NewOrchestrationMail {
                user_id: &uid,
                orchestration_id: &orch.id,
                thread_id: req.thread_id.as_deref(),
                kind: req.kind,
                from_run_id,
                from_label: req.from_label.as_deref().unwrap_or("agent"),
                to_run_id: to_run_id.as_deref(),
                to_label: to_label.as_deref(),
                body: &req.body,
            },
        )
        .map_err(db_err)?;

        // If a reply arrives on an existing thread, resolve any open questions in that thread.
        if req.kind == OrchestrationMailKind::Reply {
            if let Some(tid) = req.thread_id.as_deref() {
                if let Ok(open_in_thread) = db::orchestrations::list_mail(
                    conn,
                    &uid,
                    &orch.id,
                    None,
                    Some(tid),
                    true,
                    50,
                ) {
                    for item in open_in_thread {
                        if item.id != mail.id && item.kind.needs_human_attention() {
                            let _ = db::orchestrations::resolve_mail(conn, &uid, &item.id);
                        }
                    }
                }
            }
        }
        Ok(mail)
    })
    .await?;

    Ok(Json(wake_recipient(&state, mail).await))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/needs-you", get(get_needs_you))
        .route("/api/needs-you/reply", post(reply_needs_you))
        .route(
            "/api/orchestrations",
            get(list_orchestrations).post(create_orchestration),
        )
        .route("/api/orchestrations/{id}", get(get_orchestration))
        .route(
            "/api/orchestrations/{id}/spec",
            patch(update_orchestration_spec),
        )
        .route(
            "/api/orchestrations/{id}/confirm",
            post(confirm_orchestration),
        )
        .route("/api/orchestrations/{id}/spawn", post(spawn_child_run))
        .route("/api/orchestrations/{id}/cancel", post(cancel_orchestration))
        .route(
            "/api/orchestrations/{id}/mail",
            get(list_mail).post(post_mail),
        )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::attach_router::HubRouter;
    use crate::machine_manager::MachineManager;
    use offdesk_protocol::{AgentRequestKind, AgentRunStatus, RunAgent};
    use std::sync::Arc;

    fn test_state() -> AppState {
        let path = std::env::temp_dir().join(format!(
            "offdesk-orch-test-{}.db",
            uuid::Uuid::new_v4()
        ));
        let pool = db::create_pool(&path.to_string_lossy()).unwrap();
        {
            let conn = pool.get().unwrap();
            db::init_db(&conn).unwrap();
            db::users::create_user(&conn, "u1", "test", "u1", "Test", None, "admin").unwrap();
            db::machines::ensure_machine_for_user(
                &conn,
                "m1",
                "u1",
                "studio",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
        }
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

    #[tokio::test]
    async fn needs_you_merges_run_requests_and_orchestration_questions_oldest_first() {
        let state = test_state();
        let (orch_id, run_id) = {
            let conn = state.db.get().unwrap();
            let run = db::agent_runs::insert(
                &conn,
                "m1",
                "t1",
                RunAgent::Claude,
                "/repo",
                AgentRunStatus::Waiting,
            )
            .unwrap();
            db::agent_runs::insert_request(
                &conn,
                &run.id,
                AgentRequestKind::Question,
                Some("Choose migration strategy"),
                &[],
                "hooks",
            )
            .unwrap();
            let orch =
                db::orchestrations::create_orchestration(&conn, "u1", "Track 2", Some(&run.id), None)
                    .unwrap();
            // Backdate orchestration mail so it sorts BEFORE the run request
            let mail = db::orchestrations::post_mail(
                &conn,
                NewOrchestrationMail {
                    user_id: "u1",
                    orchestration_id: &orch.id,
                    thread_id: None,
                    kind: OrchestrationMailKind::Escalation,
                    from_run_id: Some(&run.id),
                    from_label: "worker-1",
                    to_run_id: None,
                    to_label: Some("human"),
                    body: "Need staging credentials",
                },
            )
            .unwrap();
            conn.execute(
                "UPDATE orchestration_mail SET created_at = 1000 WHERE id = ?1",
                rusqlite::params![mail.id],
            )
            .unwrap();
            (orch.id, run.id)
        };

        let items = collect_needs_you(&state, "u1").await.unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].kind, NeedsYouKind::OrchestrationQuestion);
        assert_eq!(items[0].orchestration_id.as_deref(), Some(orch_id.as_str()));
        assert_eq!(items[1].kind, NeedsYouKind::RunRequest);
        assert_eq!(items[1].run_id.as_deref(), Some(run_id.as_str()));
    }

    #[tokio::test]
    async fn status_mail_never_wakes_and_other_mail_waits_until_it_can_be_typed() {
        let state = test_state();
        let (orch_id, target_run_id) = {
            let conn = state.db.get().unwrap();
            let orch =
                db::orchestrations::create_orchestration(&conn, "u1", "Mail test", None, None)
                    .unwrap();
            let target = db::agent_runs::insert(
                &conn,
                "m1",
                "t-target",
                RunAgent::Claude,
                "/repo",
                AgentRunStatus::Idle,
            )
            .unwrap();
            (orch.id, target.id)
        };

        let auth = AuthUser {
            user_id: "u1".to_string(),
            api_token_id: None,
            api_token_name: None,
            access: None,
            embed: None,
            sandbox: None,
        };

        // 1. Status mail -> always suppressed as status_never_wakes
        let Json(status_mail) = post_mail(
            State(state.clone()),
            auth.clone(),
            Path(orch_id.clone()),
            Json(PostMailRequest {
                kind: OrchestrationMailKind::Status,
                body: "Halfway done".into(),
                thread_id: None,
                from_run_id: None,
                from_label: Some("worker-a".into()),
                to_run_id: Some(target_run_id.clone()),
                to_label: Some("worker-b".into()),
            }),
        )
        .await
        .unwrap();
        assert_eq!(
            status_mail.wake_suppressed_reason.as_deref(),
            Some("status_never_wakes")
        );

        // 2. Question mail its recipient can't be typed into yet (its machine isn't
        //    connected) -> queued, delivered later rather than dropped
        let Json(question_mail) = post_mail(
            State(state.clone()),
            auth,
            Path(orch_id),
            Json(PostMailRequest {
                kind: OrchestrationMailKind::Question,
                body: "Can I refactor db.rs?".into(),
                thread_id: None,
                from_run_id: None,
                from_label: Some("worker-a".into()),
                to_run_id: Some(target_run_id),
                to_label: Some("worker-b".into()),
            }),
        )
        .await
        .unwrap();
        assert_eq!(
            question_mail.wake_suppressed_reason.as_deref(),
            Some("queued:pending")
        );
    }

    #[tokio::test]
    async fn mail_finds_its_recipient_by_short_id_root_parent_or_the_worker_done_default() {
        let state = test_state();
        let (orch_id, root, worker) = {
            let conn = state.db.get().unwrap();
            let root = db::agent_runs::insert(&conn, "m1", "t-root", RunAgent::Claude, "/repo", AgentRunStatus::Idle)
                .unwrap()
                .id;
            let worker = db::agent_runs::insert(&conn, "m1", "t-worker", RunAgent::Claude, "/repo", AgentRunStatus::Idle)
                .unwrap()
                .id;
            let orch = db::orchestrations::create_orchestration(&conn, "u1", "Mail test", Some(&root), None).unwrap();
            db::orchestrations::link_run_to_orchestration(&conn, "u1", &root, &orch.id, None, Some("root")).unwrap();
            db::orchestrations::link_run_to_orchestration(&conn, "u1", &worker, &orch.id, Some(&root), Some("worker"))
                .unwrap();
            (orch.id, root, worker)
        };
        let auth = AuthUser {
            user_id: "u1".to_string(),
            api_token_id: None,
            api_token_name: None,
            access: None,
            embed: None,
            sandbox: None,
        };
        let send = |kind, from: Option<&str>, to: Option<&str>| {
            post_mail(
                State(state.clone()),
                auth.clone(),
                Path(orch_id.clone()),
                Json(PostMailRequest {
                    kind,
                    body: "hello".into(),
                    thread_id: None,
                    from_run_id: from.map(str::to_string),
                    from_label: Some("x".into()),
                    to_run_id: to.map(str::to_string),
                    to_label: to.map(str::to_string),
                }),
            )
        };
        let short = |id: &str| id[..8].to_string();

        // The short id `orchestrate tree` prints reaches the full run, and is queued to wake it
        let Json(handoff) = send(OrchestrationMailKind::Handoff, Some(&root), Some(&short(&worker))).await.unwrap();
        assert_eq!(handoff.to_run_id.as_deref(), Some(worker.as_str()));
        assert_eq!(handoff.to_label.as_deref(), Some(short(&worker).as_str()));
        assert_eq!(handoff.wake_suppressed_reason.as_deref(), Some("queued:pending"));

        // A worker's report with no recipient goes to the run that spawned it
        let Json(done) = send(OrchestrationMailKind::WorkerDone, Some(&worker), None).await.unwrap();
        assert_eq!(done.to_run_id.as_deref(), Some(root.as_str()));
        {
            let conn = state.db.get().unwrap();
            let (status, _) = db::orchestrations::mail_delivery_status(&conn, &done.id).unwrap().unwrap();
            assert_eq!(status.as_deref(), Some("pending"), "kept until the root can be woken");
        }

        // `root` and `parent` name runs too
        let Json(to_root) = send(OrchestrationMailKind::Question, Some(&worker), Some("root")).await.unwrap();
        assert_eq!(to_root.to_run_id.as_deref(), Some(root.as_str()));
        let Json(to_parent) = send(OrchestrationMailKind::Escalation, Some(&worker), Some("parent")).await.unwrap();
        assert_eq!(to_parent.to_run_id.as_deref(), Some(root.as_str()));

        // A question with no recipient is for the human: nobody is woken
        let Json(human) = send(OrchestrationMailKind::Question, Some(&worker), None).await.unwrap();
        assert_eq!(human.to_run_id, None);
        // So is a report the CLI sent `--to human` (no run id, labelled human)
        let Json(for_human) = post_mail(
            State(state.clone()),
            auth.clone(),
            Path(orch_id.clone()),
            Json(PostMailRequest {
                kind: OrchestrationMailKind::WorkerDone,
                body: "done".into(),
                thread_id: None,
                from_run_id: Some(worker.clone()),
                from_label: None,
                to_run_id: None,
                to_label: Some("human".into()),
            }),
        )
        .await
        .unwrap();
        assert_eq!((for_human.to_run_id, for_human.to_label.as_deref()), (None, Some("human")));

        // Mail for a run that isn't there is refused, not silently kept for no one
        let refused = send(OrchestrationMailKind::Handoff, Some(&root), Some("deadbeef")).await;
        assert_eq!(refused.unwrap_err().0, StatusCode::BAD_REQUEST);
    }

    async fn send_json(
        app: &Router,
        method: &str,
        uri: &str,
        token: &str,
        body: Option<serde_json::Value>,
    ) -> (StatusCode, serde_json::Value) {
        use axum::body::Body;
        use http_body_util::BodyExt;
        use tower::ServiceExt;

        let builder = axum::http::Request::builder()
            .method(method)
            .uri(uri)
            .header("authorization", format!("Bearer {token}"));
        let req = match body {
            Some(v) => builder
                .header("content-type", "application/json")
                .body(Body::from(v.to_string()))
                .unwrap(),
            None => builder.body(Body::empty()).unwrap(),
        };
        let resp = app.clone().oneshot(req).await.unwrap();
        let status = resp.status();
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        let json = serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null);
        (status, json)
    }

    #[tokio::test]
    async fn http_routes_cover_happy_paths_errors_and_cross_user_isolation() {
        let state = test_state();
        let u2_run_id = {
            let conn = state.db.get().unwrap();
            db::users::create_user(&conn, "u2", "test", "u2", "Other", None, "user").unwrap();
            db::machines::ensure_machine_for_user(
                &conn,
                "m2",
                "u2",
                "other-box",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
            db::agent_runs::insert(
                &conn,
                "m2",
                "t-u2",
                RunAgent::Claude,
                "/other",
                AgentRunStatus::Working,
            )
            .unwrap()
            .id
        };

        let tok1 = crate::auth::sign_jwt("u1", &state.jwt_secret);
        let tok2 = crate::auth::sign_jwt("u2", &state.jwt_secret);
        let app = router().with_state(state.clone());

        // POST /api/orchestrations: empty title -> 400
        let (st, _) = send_json(
            &app,
            "POST",
            "/api/orchestrations",
            &tok1,
            Some(serde_json::json!({ "title": "   " })),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST);

        // POST /api/orchestrations: happy path (with cross-user root_run_id ignored!)
        let (st, created) = send_json(
            &app,
            "POST",
            "/api/orchestrations",
            &tok1,
            Some(serde_json::json!({ "title": "Release 1.0", "root_run_id": u2_run_id })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let orch_id = created["id"].as_str().unwrap().to_string();

        // Verify u2's run was NOT hijacked into u1's orchestration
        {
            let conn = state.db.get().unwrap();
            let u2_run = db::agent_runs::find(&conn, &u2_run_id).unwrap().unwrap();
            assert_eq!(u2_run.orchestration_id, None);
        }

        // GET /api/orchestrations/{id}: 200 for u1, 404 for unknown, 404 for u2
        let (st, detail) =
            send_json(&app, "GET", &format!("/api/orchestrations/{orch_id}"), &tok1, None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(detail["orchestration"]["title"], "Release 1.0");

        let (st, _) = send_json(&app, "GET", "/api/orchestrations/does-not-exist", &tok1, None).await;
        assert_eq!(st, StatusCode::NOT_FOUND);

        let (st, _) =
            send_json(&app, "GET", &format!("/api/orchestrations/{orch_id}"), &tok2, None).await;
        assert_eq!(st, StatusCode::NOT_FOUND);

        // POST /api/orchestrations/{id}/mail: empty body -> 400, unknown orch -> 404
        let (st, _) = send_json(
            &app,
            "POST",
            &format!("/api/orchestrations/{orch_id}/mail"),
            &tok1,
            Some(serde_json::json!({ "kind": "question", "body": "   " })),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST);

        let (st, _) = send_json(
            &app,
            "POST",
            "/api/orchestrations/unknown-id/mail",
            &tok1,
            Some(serde_json::json!({ "kind": "question", "body": "hello?" })),
        )
        .await;
        assert_eq!(st, StatusCode::NOT_FOUND);

        // Post a human-directed question -> surfaces in GET /api/needs-you
        let (st, mail) = send_json(
            &app,
            "POST",
            &format!("/api/orchestrations/{orch_id}/mail"),
            &tok1,
            Some(serde_json::json!({
                "kind": "question",
                "from_label": "worker-1",
                "to_label": "human",
                "body": "Ship tonight?"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let mail_id = mail["id"].as_str().unwrap().to_string();

        let (st, queue) = send_json(&app, "GET", "/api/needs-you", &tok1, None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(queue.as_array().unwrap().len(), 1);
        assert_eq!(queue[0]["mail_id"], mail_id);

        // POST /api/needs-you/reply: missing fields -> 400, unknown mail -> 404
        let (st, _) = send_json(
            &app,
            "POST",
            "/api/needs-you/reply",
            &tok1,
            Some(serde_json::json!({ "kind": "orchestration_question" })),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST);

        let (st, _) = send_json(
            &app,
            "POST",
            "/api/needs-you/reply",
            &tok1,
            Some(serde_json::json!({
                "kind": "orchestration_question",
                "mail_id": "nonexistent",
                "text": "Yes"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::NOT_FOUND);

        // POST /api/needs-you/reply: happy path resolves orchestration_question & clears queue
        let (st, reply_resp) = send_json(
            &app,
            "POST",
            "/api/needs-you/reply",
            &tok1,
            Some(serde_json::json!({
                "kind": "orchestration_question",
                "mail_id": mail_id,
                "text": "Yes, ship it!"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(reply_resp["ok"], true);

        let (st, queue_after) = send_json(&app, "GET", "/api/needs-you", &tok1, None).await;
        assert_eq!(st, StatusCode::OK);
        assert!(queue_after.as_array().unwrap().is_empty());

        // POST /api/orchestrations/{id}/cancel: 200 + 404
        let (st, cancelled) = send_json(
            &app,
            "POST",
            &format!("/api/orchestrations/{orch_id}/cancel"),
            &tok1,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(cancelled["status"], "cancelled");

        let (st, _) = send_json(
            &app,
            "POST",
            "/api/orchestrations/does-not-exist/cancel",
            &tok1,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn goal_room_spec_and_confirm_routes_enforce_phase_gate_and_isolation() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            db::users::create_user(&conn, "u2", "test", "u2", "Other", None, "user").unwrap();
        }
        let tok1 = crate::auth::sign_jwt("u1", &state.jwt_secret);
        let tok2 = crate::auth::sign_jwt("u2", &state.jwt_secret);
        let app = router().with_state(state.clone());

        // 1. Create an orchestration in `aligning` phase with initial spec
        let (st, created) = send_json(
            &app,
            "POST",
            "/api/orchestrations",
            &tok1,
            Some(serde_json::json!({
                "title": "Goal Room Launch",
                "phase": "aligning",
                "spec": {
                    "outcome": "Launch dual-pane Goal Room",
                    "acceptance_criteria": ["Confirm button works"]
                }
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(created["phase"], "aligning");
        assert_eq!(created["spec"]["outcome"], "Launch dual-pane Goal Room");
        let orch_id = created["id"].as_str().unwrap().to_string();

        // 2. PATCH /spec updates spec and moves phase -> review
        let (st, updated) = send_json(
            &app,
            "PATCH",
            &format!("/api/orchestrations/{orch_id}/spec"),
            &tok1,
            Some(serde_json::json!({
                "phase": "review",
                "spec": {
                    "outcome": "Launch dual-pane Goal Room v1",
                    "acceptance_criteria": ["Confirm button works", "409 on double confirm"],
                    "scope": ["Hub", "CLI", "Web"],
                    "boundaries": ["Keep legacy rows valid"],
                    "non_goals": ["Mobile split view"],
                    "decisions": ["Store spec_json"],
                    "open_questions": []
                }
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(updated["phase"], "review");
        assert_eq!(updated["spec"]["scope"].as_array().unwrap().len(), 3);

        // Cross-user PATCH /spec -> 404, unknown PATCH /spec -> 404
        let (st, _) = send_json(
            &app,
            "PATCH",
            &format!("/api/orchestrations/{orch_id}/spec"),
            &tok2,
            Some(serde_json::json!({ "spec": { "outcome": "hijack" } })),
        )
        .await;
        assert_eq!(st, StatusCode::NOT_FOUND);

        let (st, _) = send_json(
            &app,
            "PATCH",
            "/api/orchestrations/unknown-id/spec",
            &tok1,
            Some(serde_json::json!({ "spec": { "outcome": "x" } })),
        )
        .await;
        assert_eq!(st, StatusCode::NOT_FOUND);

        // Cross-user POST /confirm -> 404, unknown POST /confirm -> 404
        let (st, _) = send_json(
            &app,
            "POST",
            &format!("/api/orchestrations/{orch_id}/confirm"),
            &tok2,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::NOT_FOUND);

        let (st, _) = send_json(
            &app,
            "POST",
            "/api/orchestrations/unknown-id/confirm",
            &tok1,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::NOT_FOUND);

        // 3. POST /confirm transitions review -> running and posts confirmation mail
        let (st, confirmed) = send_json(
            &app,
            "POST",
            &format!("/api/orchestrations/{orch_id}/confirm"),
            &tok1,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(confirmed["phase"], "running");

        let (st, detail) =
            send_json(&app, "GET", &format!("/api/orchestrations/{orch_id}"), &tok1, None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(detail["mail"].as_array().unwrap().len(), 1);
        assert_eq!(detail["mail"][0]["kind"], "handoff");

        // 4. Confirming again while already running -> 409 Conflict
        let (st, _) = send_json(
            &app,
            "POST",
            &format!("/api/orchestrations/{orch_id}/confirm"),
            &tok1,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::CONFLICT);
    }

    #[tokio::test]
    async fn needs_you_no_longer_lists_legacy_headless_bot_questions_but_keeps_their_data() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            db::agent_sessions::insert_session(
                &conn,
                "legacy-bot",
                "u1",
                "m1",
                offdesk_protocol::AgentKind::Claude,
                "/repo",
                "Legacy bot",
                offdesk_protocol::AgentSessionStatus::Asked,
                false,
                None,
                None,
            )
            .unwrap();
            let run = db::agent_runs::insert(&conn, "m1", "t1", RunAgent::Claude, "/repo", AgentRunStatus::Waiting).unwrap();
            db::agent_runs::insert_request(
                &conn,
                &run.id,
                AgentRequestKind::Question,
                Some("Which branch?"),
                &[],
                "hooks",
            )
            .unwrap();
        }
        let items = collect_needs_you(&state, "u1").await.unwrap();
        assert_eq!(items.len(), 1, "{items:?}");
        assert_eq!(items[0].kind, NeedsYouKind::RunRequest);
        assert!(items.iter().all(|i| i.kind != NeedsYouKind::BotQuestion));
        // The legacy session itself is untouched.
        let conn = state.db.get().unwrap();
        let session = db::agent_sessions::find_session(&conn, "legacy-bot").unwrap().unwrap();
        assert_eq!(session.status, "asked");
    }

    #[tokio::test]
    async fn bot_rule_and_soul_propose_apply_immediately_without_cards_while_legacy_replies_still_work() {
        use crate::db::bot_dossier as dossier;
        use crate::db::terminal_bots::{adopt_terminal, archive_bot, Actor, AdoptRequest};
        let state = test_state();
        let (a, gone) = {
            let conn = state.db.get().unwrap();
            let mut ids = Vec::new();
            for (t, name) in [("t1", "Probe"), ("t2", "Gone")] {
                db::terminal_sessions::insert(&conn, t, "m1", "t", "/tmp", 80, 24).unwrap();
                ids.push(
                    adopt_terminal(&conn, "u1", &AdoptRequest { terminal_id: t, name, role: None, handle: None, space_id: None, is_manager: false })
                        .unwrap()
                        .id,
                );
            }
            // Normal Bot rule & SOUL writes apply immediately and generate zero Needs-you cards.
            for id in &ids {
                let r = dossier::propose_rule(&conn, "u1", &Actor::Bot(id.clone()), id, &format!("rule from {id}")).unwrap();
                assert_eq!(r.status, "active");
                let s = dossier::propose_soul(&conn, "u1", &Actor::Bot(id.clone()), id, "my soul").unwrap();
                assert_eq!(s.text, "my soul");
                assert!(s.proposed_text.is_none());
            }
            archive_bot(&conn, "u1", &ids[1]).unwrap();
            (ids[0].clone(), ids[1].clone())
        };
        assert!(collect_needs_you(&state, "u1").await.unwrap().is_empty());
        {
            let conn = state.db.get().unwrap();
            let bot = db::terminal_bots::get_bot(&conn, "u1", &a).unwrap().unwrap();
            let text = dossier::build_dossier(&conn, &bot).unwrap().text;
            assert!(text.contains(&format!("1. rule from {a}")) && text.contains("my soul"), "{text}");
        }

        // Backwards compatibility: if legacy pending proposals exist in SQLite, Needs-you cards
        // and reply actions (`bot_rule` confirm, `bot_soul` accept/reject) still work gracefully.
        {
            let conn = state.db.get().unwrap();
            for (idx, id) in [&a, &gone].into_iter().enumerate() {
                conn.execute(
                    "INSERT INTO bot_rules (id, user_id, bot_id, text, status, source, created_at)
                     VALUES (?1, 'u1', ?2, ?3, 'proposed', 'terminal', 100)",
                    rusqlite::params![format!("legacy-rule-{idx}"), id, format!("legacy rule from {id}")],
                )
                .unwrap();
                conn.execute(
                    "UPDATE bot_souls SET proposed_text = 'legacy soul', proposed_at = 100 WHERE bot_id = ?1",
                    rusqlite::params![id],
                )
                .unwrap();
            }
        }
        let items = collect_needs_you(&state, "u1").await.unwrap();
        assert_eq!(items.len(), 2, "archived Bots are excluded: {items:?}");
        let rule = items.iter().find(|i| i.kind == NeedsYouKind::BotRule).unwrap();
        let soul = items.iter().find(|i| i.kind == NeedsYouKind::BotSoul).unwrap();
        assert_eq!(rule.prompt.as_deref(), Some(format!("legacy rule from {a}").as_str()));
        assert_eq!(rule.options.iter().map(|o| o.label.as_str()).collect::<Vec<_>>(), ["确认", "不要"]);
        assert_eq!(soul.prompt.as_deref(), Some("legacy soul"));
        assert!(items.iter().all(|i| i.bot_id.as_deref() != Some(gone.as_str())));
        let default_only = collect_needs_you_scoped(&state, "u1", SpaceScope::Unscoped, DEFAULT_STALE_DAYS).await.unwrap();
        assert_eq!(default_only.len(), 2);
        db::spaces::create_space(&state.db.get().unwrap(), "s1", "u1", "S", None, None, None, 0).unwrap();
        assert!(collect_needs_you_scoped(&state, "u1", SpaceScope::Space("s1"), DEFAULT_STALE_DAYS).await.unwrap().is_empty());
        assert_eq!(serde_json::from_str::<NeedsYouKind>("\"bot_v99\"").unwrap(), NeedsYouKind::Unknown);

        let app = router().with_state(state.clone());
        let tok = crate::auth::sign_jwt("u1", &state.jwt_secret);
        let rule_id = rule.rule_id.clone().unwrap();
        let (st, _) = send_json(&app, "POST", "/api/needs-you/reply", &tok, Some(serde_json::json!({ "kind": "bot_rule", "rule_id": rule_id, "option_id": "maybe" }))).await;
        assert_eq!(st, StatusCode::BAD_REQUEST);
        let (st, _) = send_json(&app, "POST", "/api/needs-you/reply", &tok, Some(serde_json::json!({ "kind": "bot_rule", "option_id": "confirm" }))).await;
        assert_eq!(st, StatusCode::BAD_REQUEST);
        let (st, body) = send_json(&app, "POST", "/api/needs-you/reply", &tok, Some(serde_json::json!({ "kind": "bot_rule", "rule_id": rule_id, "option_id": "confirm" }))).await;
        assert_eq!(st, StatusCode::OK, "{body}");
        assert_eq!(body["rule"]["status"], "active");
        let (st, body) = send_json(&app, "POST", "/api/needs-you/reply", &tok, Some(serde_json::json!({ "kind": "bot_soul", "bot_id": a, "option_id": "accept" }))).await;
        assert_eq!(st, StatusCode::OK, "{body}");
        assert_eq!(body["soul"]["text"], "legacy soul");
        assert!(collect_needs_you(&state, "u1").await.unwrap().is_empty());
        // Reject path on a legacy pending proposal.
        {
            let conn = state.db.get().unwrap();
            conn.execute(
                "UPDATE bot_souls SET proposed_text = 'other soul', proposed_at = 200 WHERE bot_id = ?1",
                rusqlite::params![a],
            )
            .unwrap();
        }
        let (st, _) = send_json(&app, "POST", "/api/needs-you/reply", &tok, Some(serde_json::json!({ "kind": "bot_soul", "bot_id": a, "option_id": "reject" }))).await;
        assert_eq!(st, StatusCode::OK);
        assert!(collect_needs_you(&state, "u1").await.unwrap().is_empty());
    }
}
