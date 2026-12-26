//! Built-in Second Brain (`offdesk consult`) REST API:
//! - `POST /api/consult`                 run one-shot heterogeneous consultation
//! - `GET  /api/consult/config?bot_id=`  get user or per-Bot effective config + today's usage
//! - `PUT  /api/consult/config?bot_id=`  update user config or per-Bot override (owner-only)
//! - `GET  /api/consult/logs?limit=30`   list recent consult audit logs + today's usage

use axum::{
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::Json,
    routing::{get, post},
    Router,
};
use offdesk_protocol::{
    BrowserEvent, ConsultEffort, ConsultMode, ConsultOutput, ConsultPreferredEntry,
    ConsultRequestPayload, ConsultStatus, RunAgent, SecondBrainConfig,
};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::terminal_bots::{actor_from_headers, db_blocking, db_err, err_resp, ApiErr};
use crate::auth::AuthUser;
use crate::db::bot_consult::{self, ConsultLogRow, NewConsultLog};
use crate::db::terminal_bots::{self, Actor, TERMINAL_ID_HEADER};
use crate::db::{agent_runs, agent_sessions, bot_item_progress, now_ms, terminal_sessions};
use crate::AppState;

pub const IN_CONSULT_HEADER: &str = "x-offdesk-in-consult";
pub const BOT_SESSION_ID_HEADER: &str = "x-offdesk-bot-session-id";

fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get(name)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn parse_engine_str(raw: Option<&str>) -> Option<RunAgent> {
    match raw?.trim().to_ascii_lowercase().as_str() {
        "claude" | "claude-code" => Some(RunAgent::Claude),
        "codex" => Some(RunAgent::Codex),
        "antigravity" | "agy" => Some(RunAgent::Antigravity),
        _ => None,
    }
}

fn infer_engine_from_model(model: &str) -> Option<RunAgent> {
    let lower = model.trim().to_ascii_lowercase();
    if lower.contains("claude")
        || lower.contains("opus")
        || lower.contains("sonnet")
        || lower.contains("haiku")
    {
        Some(RunAgent::Claude)
    } else if lower.contains("gpt")
        || lower.contains("codex")
        || lower.starts_with("o1")
        || lower.starts_with("o3")
        || lower.starts_with("o4")
    {
        Some(RunAgent::Codex)
    } else if lower.contains("gemini")
        || lower.contains("neon")
        || lower.contains("helium")
        || lower.contains("carbon")
        || lower.contains("hydrogen")
    {
        Some(RunAgent::Antigravity)
    } else {
        None
    }
}

fn status_as_str(status: ConsultStatus) -> &'static str {
    match status {
        ConsultStatus::Completed => "completed",
        ConsultStatus::Skipped => "skipped",
        ConsultStatus::Failed => "failed",
    }
}

fn predicted_engine_hint(
    preferred: &[ConsultPreferredEntry],
    caller_engine: Option<RunAgent>,
) -> Option<String> {
    if let Some(first) = preferred.first() {
        return Some(first.engine.as_str().to_string());
    }
    match caller_engine {
        Some(RunAgent::Claude) => Some(RunAgent::Codex.as_str().to_string()),
        Some(RunAgent::Codex) => Some(RunAgent::Claude.as_str().to_string()),
        _ => None,
    }
}

#[derive(Debug, Deserialize)]
struct ConsultRequestBody {
    question: String,
    #[serde(default)]
    reason: Option<String>,
    #[serde(default)]
    constraints: Vec<String>,
    #[serde(default)]
    facts: Vec<String>,
    #[serde(default)]
    options: Vec<String>,
    #[serde(default)]
    uncertainty: Option<String>,
    #[serde(default)]
    evidence: Option<String>,
    #[serde(default)]
    cwd: Option<String>,
    #[serde(default)]
    machine_id: Option<String>,
    #[serde(default)]
    task_ref: Option<String>,
    #[serde(default)]
    explicit: bool,
    #[serde(default)]
    effort: Option<ConsultEffort>,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    engine: Option<RunAgent>,
    #[serde(default)]
    caller_engine: Option<RunAgent>,
    #[serde(default)]
    caller_model: Option<String>,
}

#[derive(Debug, Serialize)]
struct ConsultResponse {
    request_id: String,
    status: ConsultStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    result: Option<ConsultOutput>,
    #[serde(skip_serializing_if = "Option::is_none")]
    skip_reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    engine: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    effort: Option<String>,
    duration_ms: u64,
}

#[derive(Debug, Deserialize)]
struct ConsultConfigQuery {
    #[serde(default)]
    bot_id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct UpdateConsultConfigBody {
    config: Option<SecondBrainConfig>,
}

#[derive(Debug, Serialize)]
struct ConsultConfigResponse {
    config: SecondBrainConfig,
    is_override: bool,
    today_used: u32,
    daily_limit: u32,
}

#[derive(Debug, Deserialize)]
struct ConsultLogsQuery {
    #[serde(default)]
    limit: Option<usize>,
}

#[derive(Debug, Serialize)]
struct ConsultLogsResponse {
    logs: Vec<ConsultLogRow>,
    today_used: u32,
}

struct ResolvedCaller {
    bot_id: Option<String>,
    terminal_id: Option<String>,
    machine_id: Option<String>,
    cwd: Option<String>,
    caller_engine: Option<RunAgent>,
    caller_model: Option<String>,
    task_ref: Option<String>,
    effective_config: SecondBrainConfig,
    skip_reason: Option<String>,
}

async fn run_consult_route(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Json(body): Json<ConsultRequestBody>,
) -> Result<Json<ConsultResponse>, ApiErr> {
    let request_id = format!("consult-{}", uuid::Uuid::new_v4());

    // 1. Anti-recursion guard: never allow a nested consult inside a consult worker.
    if header_str(&headers, IN_CONSULT_HEADER) == Some("1") {
        return Ok(Json(ConsultResponse {
            request_id,
            status: ConsultStatus::Skipped,
            result: None,
            skip_reason: Some("Nested consult is disabled".into()),
            error: None,
            engine: None,
            model: None,
            effort: None,
            duration_ms: 0,
        }));
    }

    let question = body.question.trim().to_string();
    if question.is_empty() {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            "question must not be empty",
        ));
    }

    let reason = body
        .reason
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_else(|| {
            if body.explicit {
                "user_request".to_string()
            } else {
                "tradeoff".to_string()
            }
        });

    let header_terminal_id = header_str(&headers, TERMINAL_ID_HEADER).map(ToOwned::to_owned);
    let header_bot_session_id = header_str(&headers, BOT_SESSION_ID_HEADER).map(ToOwned::to_owned);
    let question_hash = bot_consult::hash_question(&reason, &question, &body.options);
    let question_preview = bot_consult::preview_question(&question);

    let uid = auth_user.user_id.clone();
    let req_task_ref = body
        .task_ref
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);
    let req_machine_id = body
        .machine_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);
    let req_cwd = body
        .cwd
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);
    let req_caller_engine = body.caller_engine;
    let req_caller_model = body
        .caller_model
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);
    let explicit = body.explicit;
    let req_effort = body.effort;
    let req_engine = body.engine;
    let req_model = body
        .model
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);
    let qhash_for_db = question_hash.clone();
    let qprev_for_db = question_preview.clone();
    let reason_for_db = reason.clone();
    let req_id_for_db = request_id.clone();
    let now = now_ms();

    // 2. Resolve caller context, config, mode, dedupe & budgets in one DB pass.
    let resolved = db_blocking(&state, move |conn| {
        let mut bot_id: Option<String> = None;
        let mut terminal_id = header_terminal_id.clone();
        let mut machine_id: Option<String> = None;
        let mut cwd: Option<String> = None;
        let mut caller_engine: Option<RunAgent> = req_caller_engine;
        let mut caller_model: Option<String> = req_caller_model;
        let mut task_ref: Option<String> = req_task_ref;

        if let Some(ref tid) = terminal_id {
            if let Some(bot) =
                terminal_bots::find_bot_for_terminal(conn, &uid, tid).map_err(db_err)?
            {
                bot_id = Some(bot.id.clone());
                machine_id = Some(bot.machine_id.clone());
                if caller_engine.is_none() {
                    caller_engine = parse_engine_str(bot.engine.as_deref());
                }
            }
            if let Some(term) = terminal_sessions::find_by_id(conn, tid).map_err(db_err)? {
                let owns_machine = crate::db::machines::find_machine_by_id(conn, &term.machine_id)
                    .map_err(db_err)?
                    .map(|m| m.user_id == uid)
                    .unwrap_or(false);
                if owns_machine {
                    if machine_id.is_none() {
                        machine_id = Some(term.machine_id);
                    }
                    if !term.cwd.trim().is_empty() {
                        cwd = Some(term.cwd);
                    }
                }
            }
            if task_ref.is_none() {
                if let Some(item) =
                    bot_item_progress::item_for_terminal(conn, &uid, tid).map_err(db_err)?
                {
                    task_ref = Some(item.task_ref);
                } else {
                    task_ref = conn
                        .query_row(
                            "SELECT task_ref FROM terminal_bot_sessions WHERE terminal_id = ?1",
                            params![tid],
                            |r| r.get::<_, Option<String>>(0),
                        )
                        .optional()
                        .map_err(db_err)?
                        .flatten()
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty());
                }
            }
            if let Some(run) = agent_runs::latest_for_terminal(conn, tid).map_err(db_err)? {
                if caller_engine.is_none() {
                    caller_engine = parse_engine_str(Some(run.agent.as_str()));
                }
                if task_ref.is_none() {
                    task_ref = run
                        .external_ref
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty());
                }
            }
        } else if let Some(ref bsid) = header_bot_session_id {
            if let Some(session) = agent_sessions::find_session(conn, bsid).map_err(db_err)? {
                if session.user_id == uid {
                    bot_id = Some(session.id);
                    machine_id = Some(session.machine_id);
                    if !session.cwd.trim().is_empty() {
                        cwd = Some(session.cwd);
                    }
                    if caller_engine.is_none() {
                        caller_engine = parse_engine_str(Some(session.agent_kind.as_str()));
                    }
                    if caller_model.is_none() {
                        caller_model = session.current_model_id;
                    }
                }
            } else if let Some(bot) =
                terminal_bots::find_bot_for_terminal(conn, &uid, bsid).map_err(db_err)?
            {
                bot_id = Some(bot.id);
                terminal_id = Some(bsid.clone());
                machine_id = Some(bot.machine_id);
                if caller_engine.is_none() {
                    caller_engine = parse_engine_str(bot.engine.as_deref());
                }
            } else if let Some(bot) = terminal_bots::get_bot(conn, &uid, bsid).map_err(db_err)? {
                bot_id = Some(bot.id);
                machine_id = Some(bot.machine_id);
                if caller_engine.is_none() {
                    caller_engine = parse_engine_str(bot.engine.as_deref());
                }
            }
        }

        if let Some(m) = req_machine_id {
            machine_id = Some(m);
        }
        if let Some(c) = req_cwd {
            cwd = Some(c);
        }

        let mut effective_config =
            bot_consult::resolve_effective_config(conn, &uid, bot_id.as_deref())
                .map_err(db_err)?;

        // Apply optional request overrides ONLY when explicitly invoked by the user.
        if explicit {
            if let Some(eff) = req_effort {
                effective_config.effort = eff;
            }
            if let Some(engine) = req_engine {
                effective_config.preferred.insert(
                    0,
                    ConsultPreferredEntry {
                        engine,
                        model: req_model.clone(),
                    },
                );
            } else if let Some(model) = req_model {
                if let Some(engine) = infer_engine_from_model(&model) {
                    effective_config.preferred.insert(
                        0,
                        ConsultPreferredEntry {
                            engine,
                            model: Some(model),
                        },
                    );
                } else if let Some(first) = effective_config.preferred.first_mut() {
                    first.model = Some(model);
                }
            }
        }

        let skip_reason: Option<String> = match effective_config.mode {
            ConsultMode::Off => Some("Second Brain is turned off".into()),
            ConsultMode::Manual if !explicit => {
                Some("Second Brain is set to manual mode".into())
            }
            _ if !explicit => {
                if bot_consult::has_recent_duplicate(
                    conn,
                    &uid,
                    bot_id.as_deref(),
                    &qhash_for_db,
                    now,
                )
                .map_err(db_err)?
                {
                    Some("Recent identical consultation already completed".into())
                } else if effective_config.max_per_task > 0
                    && bot_consult::count_task_completed(
                        conn,
                        &uid,
                        bot_id.as_deref(),
                        task_ref.as_deref(),
                        terminal_id.as_deref(),
                    )
                    .map_err(db_err)?
                        >= effective_config.max_per_task
                {
                    Some("Task auto-consult limit reached".into())
                } else if effective_config.daily_limit > 0
                    && bot_consult::count_today_completed(conn, &uid, now).map_err(db_err)?
                        >= effective_config.daily_limit
                {
                    Some("Daily auto-consult limit reached".into())
                } else {
                    None
                }
            }
            _ => None,
        };

        // Record budget/dedupe skips for auditability; keep Off mode completely zero-write.
        if let Some(ref why) = skip_reason {
            if effective_config.mode != ConsultMode::Off {
                let _ = bot_consult::insert_log(
                    conn,
                    &NewConsultLog {
                        id: &req_id_for_db,
                        user_id: &uid,
                        bot_id: bot_id.as_deref(),
                        terminal_id: terminal_id.as_deref(),
                        task_ref: task_ref.as_deref(),
                        reason: &reason_for_db,
                        question_hash: &qhash_for_db,
                        question_preview: &qprev_for_db,
                        caller_engine: caller_engine.map(|e| e.as_str()),
                        consult_engine: None,
                        consult_model: None,
                        effort: effective_config.effort.as_str(),
                        status: "skipped",
                        duration_ms: 0,
                        recommendation: None,
                        blind_spots_count: 0,
                        skip_reason: Some(why.as_str()),
                        error: None,
                        created_at: now,
                    },
                );
            }
        }

        Ok(ResolvedCaller {
            bot_id,
            terminal_id,
            machine_id,
            cwd,
            caller_engine,
            caller_model,
            task_ref,
            effective_config,
            skip_reason,
        })
    })
    .await?;

    if let Some(skip_reason) = resolved.skip_reason {
        return Ok(Json(ConsultResponse {
            request_id,
            status: ConsultStatus::Skipped,
            result: None,
            skip_reason: Some(skip_reason),
            error: None,
            engine: None,
            model: None,
            effort: Some(resolved.effective_config.effort.as_str().to_string()),
            duration_ms: 0,
        }));
    }

    // 3. Pick a suitable online machine advertising `consult-v1`.
    let (machine_id, machine_home) = match state
        .manager
        .find_consult_machine(&auth_user.user_id, resolved.machine_id.as_deref())
        .await
    {
        Ok(found) => found,
        Err(msg) => {
            let status = if body.explicit {
                ConsultStatus::Failed
            } else {
                ConsultStatus::Skipped
            };
            let skip_reason = (status == ConsultStatus::Skipped).then(|| msg.clone());
            let error = (status == ConsultStatus::Failed).then(|| msg.clone());
            record_consult_outcome(
                &state,
                &request_id,
                &auth_user.user_id,
                &resolved,
                &reason,
                &question_hash,
                &question_preview,
                status,
                None,
                None,
                resolved.effective_config.effort,
                0,
                None,
                0,
                skip_reason.clone(),
                error.clone(),
            )
            .await;
            return Ok(Json(ConsultResponse {
                request_id,
                status,
                result: None,
                skip_reason,
                error,
                engine: None,
                model: None,
                effort: Some(resolved.effective_config.effort.as_str().to_string()),
                duration_ms: 0,
            }));
        }
    };

    let effective_cwd = resolved
        .cwd
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            if !machine_home.trim().is_empty() {
                machine_home
            } else {
                "~".to_string()
            }
        });

    let payload = ConsultRequestPayload {
        cwd: effective_cwd,
        reason: reason.clone(),
        question,
        constraints: body.constraints,
        facts: body.facts,
        options: body.options,
        uncertainty: body.uncertainty,
        evidence: body.evidence,
        caller_engine: resolved.caller_engine,
        caller_model: resolved.caller_model.clone(),
        preferred: resolved.effective_config.preferred.clone(),
        effort: resolved.effective_config.effort,
        allow_fallback: resolved.effective_config.allow_fallback,
    };

    // 4. Broadcast `started` progress event before awaiting node execution.
    let started_at = std::time::Instant::now();
    state.manager.broadcast_to_user(
        auth_user.user_id.clone(),
        BrowserEvent::ConsultProgress {
            request_id: request_id.clone(),
            terminal_id: resolved.terminal_id.clone(),
            bot_id: resolved.bot_id.clone(),
            phase: "started".into(),
            reason: Some(reason.clone()),
            engine: predicted_engine_hint(&payload.preferred, payload.caller_engine),
            model: payload.preferred.first().and_then(|e| e.model.clone()),
            effort: Some(payload.effort.as_str().to_string()),
            duration_ms: 0,
            recommendation: None,
            blind_spots_count: 0,
            skip_reason: None,
            error: None,
        },
    );

    // 5. Execute on node and record + broadcast final outcome.
    let (status, result, skip_reason, error, engine, model, effort, duration_ms) = match state
        .manager
        .run_consult(&auth_user.user_id, &machine_id, request_id.clone(), payload)
        .await
    {
        Ok(reply) => {
            let dur = if reply.duration_ms > 0 {
                reply.duration_ms
            } else {
                started_at.elapsed().as_millis() as u64
            };
            (
                reply.status,
                reply.result,
                reply.skip_reason,
                reply.error,
                reply.engine.map(|e| e.as_str().to_string()),
                reply.model,
                reply.effort.unwrap_or(resolved.effective_config.effort),
                dur,
            )
        }
        Err(err_msg) => {
            tracing::warn!(machine_id = %machine_id, error = %err_msg, "run_consult failed");
            (
                ConsultStatus::Failed,
                None,
                None,
                Some(err_msg),
                None,
                None,
                resolved.effective_config.effort,
                started_at.elapsed().as_millis() as u64,
            )
        }
    };

    let recommendation = result.as_ref().map(|r| r.recommendation.clone());
    let blind_spots_count = result
        .as_ref()
        .map(|r| r.blind_spots.len() as u32)
        .unwrap_or(0);

    record_consult_outcome(
        &state,
        &request_id,
        &auth_user.user_id,
        &resolved,
        &reason,
        &question_hash,
        &question_preview,
        status,
        engine.clone(),
        model.clone(),
        effort,
        duration_ms,
        recommendation.clone(),
        blind_spots_count,
        skip_reason.clone(),
        error.clone(),
    )
    .await;

    state.manager.broadcast_to_user(
        auth_user.user_id.clone(),
        BrowserEvent::ConsultProgress {
            request_id: request_id.clone(),
            terminal_id: resolved.terminal_id.clone(),
            bot_id: resolved.bot_id.clone(),
            phase: status_as_str(status).to_string(),
            reason: Some(reason),
            engine: engine.clone(),
            model: model.clone(),
            effort: Some(effort.as_str().to_string()),
            duration_ms,
            recommendation,
            blind_spots_count,
            skip_reason: skip_reason.clone(),
            error: error.clone(),
        },
    );

    Ok(Json(ConsultResponse {
        request_id,
        status,
        result,
        skip_reason,
        error,
        engine,
        model,
        effort: Some(effort.as_str().to_string()),
        duration_ms,
    }))
}

#[allow(clippy::too_many_arguments)]
async fn record_consult_outcome(
    state: &AppState,
    request_id: &str,
    user_id: &str,
    resolved: &ResolvedCaller,
    reason: &str,
    question_hash: &str,
    question_preview: &str,
    status: ConsultStatus,
    consult_engine: Option<String>,
    consult_model: Option<String>,
    effort: ConsultEffort,
    duration_ms: u64,
    recommendation: Option<String>,
    blind_spots_count: u32,
    skip_reason: Option<String>,
    error: Option<String>,
) {
    let request_id = request_id.to_string();
    let user_id = user_id.to_string();
    let bot_id = resolved.bot_id.clone();
    let terminal_id = resolved.terminal_id.clone();
    let task_ref = resolved.task_ref.clone();
    let caller_engine = resolved.caller_engine.map(|e| e.as_str().to_string());
    let reason = reason.to_string();
    let question_hash = question_hash.to_string();
    let question_preview = question_preview.to_string();
    let now = now_ms();

    let res = db_blocking(state, move |conn| {
        bot_consult::insert_log(
            conn,
            &NewConsultLog {
                id: &request_id,
                user_id: &user_id,
                bot_id: bot_id.as_deref(),
                terminal_id: terminal_id.as_deref(),
                task_ref: task_ref.as_deref(),
                reason: &reason,
                question_hash: &question_hash,
                question_preview: &question_preview,
                caller_engine: caller_engine.as_deref(),
                consult_engine: consult_engine.as_deref(),
                consult_model: consult_model.as_deref(),
                effort: effort.as_str(),
                status: status_as_str(status),
                duration_ms: duration_ms as i64,
                recommendation: recommendation.as_deref(),
                blind_spots_count: blind_spots_count as i64,
                skip_reason: skip_reason.as_deref(),
                error: error.as_deref(),
                created_at: now,
            },
        )
        .map_err(db_err)?;
        Ok(())
    })
    .await;

    if let Err((_, err_json)) = res {
        tracing::warn!(error = %err_json.0, "Failed to record bot_consult_logs entry");
    }
}

async fn get_config_route(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Query(query): Query<ConsultConfigQuery>,
) -> Result<Json<ConsultConfigResponse>, ApiErr> {
    let uid = auth_user.user_id.clone();
    let bot_id = query
        .bot_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);
    let now = now_ms();

    let resp = db_blocking(&state, move |conn| {
        if let Some(ref bid) = bot_id {
            if terminal_bots::get_bot(conn, &uid, bid)
                .map_err(db_err)?
                .is_none()
            {
                return Err(err_resp(StatusCode::NOT_FOUND, "bot not found"));
            }
        }
        let (config, is_override) =
            bot_consult::resolve_config_with_override_flag(conn, &uid, bot_id.as_deref())
                .map_err(db_err)?;
        let today_used = bot_consult::count_today_completed(conn, &uid, now).map_err(db_err)?;
        let daily_limit = config.daily_limit;
        Ok(ConsultConfigResponse {
            config,
            is_override,
            today_used,
            daily_limit,
        })
    })
    .await?;

    Ok(Json(resp))
}

async fn put_config_route(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Query(query): Query<ConsultConfigQuery>,
    Json(body): Json<UpdateConsultConfigBody>,
) -> Result<Json<ConsultConfigResponse>, ApiErr> {
    let uid = auth_user.user_id.clone();
    let bot_id = query
        .bot_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);
    let now = now_ms();

    let resp = db_blocking(&state, move |conn| {
        if matches!(actor_from_headers(conn, &uid, &headers)?, Actor::Bot(_)) {
            return Err(err_resp(
                StatusCode::FORBIDDEN,
                "only the owner can update Second Brain configuration",
            ));
        }
        if let Some(ref bid) = bot_id {
            if terminal_bots::get_bot(conn, &uid, bid)
                .map_err(db_err)?
                .is_none()
            {
                return Err(err_resp(StatusCode::NOT_FOUND, "bot not found"));
            }
            bot_consult::set_bot_override(conn, &uid, bid, body.config.as_ref()).map_err(db_err)?;
        } else {
            let next = body.config.unwrap_or_default();
            bot_consult::set_user_config(conn, &uid, &next).map_err(db_err)?;
        }
        let (config, is_override) =
            bot_consult::resolve_config_with_override_flag(conn, &uid, bot_id.as_deref())
                .map_err(db_err)?;
        let today_used = bot_consult::count_today_completed(conn, &uid, now).map_err(db_err)?;
        let daily_limit = config.daily_limit;
        Ok(ConsultConfigResponse {
            config,
            is_override,
            today_used,
            daily_limit,
        })
    })
    .await?;

    Ok(Json(resp))
}

async fn list_logs_route(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Query(query): Query<ConsultLogsQuery>,
) -> Result<Json<ConsultLogsResponse>, ApiErr> {
    let uid = auth_user.user_id.clone();
    let limit = query.limit.unwrap_or(30);
    let now = now_ms();

    let resp = db_blocking(&state, move |conn| {
        let logs = bot_consult::list_logs(conn, &uid, limit).map_err(db_err)?;
        let today_used = bot_consult::count_today_completed(conn, &uid, now).map_err(db_err)?;
        Ok(ConsultLogsResponse { logs, today_used })
    })
    .await?;

    Ok(Json(resp))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/consult", post(run_consult_route))
        .route(
            "/api/consult/config",
            get(get_config_route).put(put_config_route),
        )
        .route("/api/consult/logs", get(list_logs_route))
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::{
        body::{to_bytes, Body},
        http::{header, Method, Request, StatusCode},
    };
    use offdesk_protocol::{
        BrowserEvent, ConsultEffort, ConsultOutput, ConsultStatus, HubToMachine, MachineInfo,
        MachineToHub, RunAgent, CONSULT_CAPABILITY,
    };
    use r2d2::Pool;
    use r2d2_sqlite::SqliteConnectionManager;
    use serde_json::{json, Value};
    use tower::ServiceExt;

    use super::*;
    use crate::{attach_router::HubRouter, auth::sign_jwt, machine_manager::MachineManager};

    fn test_state() -> AppState {
        let pool = Pool::builder()
            .max_size(1)
            .build(SqliteConnectionManager::memory())
            .unwrap();
        let conn = pool.get().unwrap();
        crate::db::init_db(&conn).unwrap();
        crate::db::users::create_user(&conn, "user-a", "test", "user-a", "User A", None, "admin")
            .unwrap();
        crate::db::machines::ensure_machine_for_user(
            &conn,
            "m-a",
            "user-a",
            "Machine A",
            Some("linux"),
            Some("/work"),
        )
        .unwrap();
        crate::db::terminal_sessions::insert(&conn, "t1", "m-a", "claude", "/work/repo", 80, 24)
            .unwrap();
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

    async fn call_with_headers(
        state: &AppState,
        method: Method,
        uri: &str,
        extra_headers: &[(&str, &str)],
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let token = sign_jwt("user-a", &state.jwt_secret);
        let mut req = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header(header::CONTENT_TYPE, "application/json");
        for (k, v) in extra_headers {
            req = req.header(*k, *v);
        }
        let app = super::super::terminal_bots::router()
            .merge(super::router())
            .with_state(state.clone());
        let response = app
            .oneshot(
                req.body(Body::from(body.map(|b| b.to_string()).unwrap_or_default()))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    async fn adopt_bot(state: &AppState, terminal_id: &str, name: &str) -> String {
        let (status, body) = call_with_headers(
            state,
            Method::POST,
            "/api/terminal-bots",
            &[],
            Some(json!({ "terminal_id": terminal_id, "name": name })),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        body["id"].as_str().unwrap().to_string()
    }

    #[tokio::test]
    async fn anti_recursion_header_skips_immediately() {
        let state = test_state();
        let (status, body) = call_with_headers(
            &state,
            Method::POST,
            "/api/consult",
            &[(IN_CONSULT_HEADER, "1")],
            Some(json!({ "question": "Should we split this crate?" })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["status"], "skipped");
        assert_eq!(body["skip_reason"], "Nested consult is disabled");
    }

    #[tokio::test]
    async fn config_defaults_per_bot_override_clear_and_owner_only() {
        let state = test_state();
        let bot_id = adopt_bot(&state, "t1", "Architect").await;

        // Default config: auto + high + allow_fallback + unlimited (0) caps
        let (s, cfg) = call_with_headers(&state, Method::GET, "/api/consult/config", &[], None).await;
        assert_eq!(s, StatusCode::OK, "{cfg}");
        assert_eq!(cfg["config"]["mode"], "auto");
        assert_eq!(cfg["config"]["effort"], "high");
        assert_eq!(cfg["config"]["allow_fallback"], true);
        assert_eq!(cfg["config"]["max_per_task"], 0);
        assert_eq!(cfg["config"]["daily_limit"], 0);
        assert_eq!(cfg["is_override"], false);
        assert_eq!(cfg["today_used"], 0);

        // Bot terminal cannot mutate config (owner-only).
        let (s, _) = call_with_headers(
            &state,
            Method::PUT,
            "/api/consult/config",
            &[(TERMINAL_ID_HEADER, "t1")],
            Some(json!({ "config": { "mode": "off" } })),
        )
        .await;
        assert_eq!(s, StatusCode::FORBIDDEN);

        // Owner sets per-bot override.
        let (s, updated) = call_with_headers(
            &state,
            Method::PUT,
            &format!("/api/consult/config?bot_id={bot_id}"),
            &[],
            Some(json!({
                "config": {
                    "mode": "manual",
                    "effort": "xhigh",
                    "allow_fallback": false,
                    "max_per_task": 2,
                    "daily_limit": 10
                }
            })),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{updated}");
        assert_eq!(updated["is_override"], true);
        assert_eq!(updated["config"]["mode"], "manual");
        assert_eq!(updated["config"]["effort"], "xhigh");

        // Owner clears per-bot override with null -> reverts to user default.
        let (s, cleared) = call_with_headers(
            &state,
            Method::PUT,
            &format!("/api/consult/config?bot_id={bot_id}"),
            &[],
            Some(json!({ "config": null })),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{cleared}");
        assert_eq!(cleared["is_override"], false);
        assert_eq!(cleared["config"]["mode"], "auto");
        assert_eq!(cleared["config"]["effort"], "high");
    }

    #[tokio::test]
    async fn manual_and_off_modes_skip_auto_consults() {
        let state = test_state();

        // Off mode skips even explicit consults.
        let (s, _) = call_with_headers(
            &state,
            Method::PUT,
            "/api/consult/config",
            &[],
            Some(json!({ "config": { "mode": "off" } })),
        )
        .await;
        assert_eq!(s, StatusCode::OK);

        let (s, resp) = call_with_headers(
            &state,
            Method::POST,
            "/api/consult",
            &[],
            Some(json!({ "question": "Any question", "explicit": true })),
        )
        .await;
        assert_eq!(s, StatusCode::OK);
        assert_eq!(resp["status"], "skipped");
        assert_eq!(resp["skip_reason"], "Second Brain is turned off");

        // Manual mode skips auto consults.
        let (s, _) = call_with_headers(
            &state,
            Method::PUT,
            "/api/consult/config",
            &[],
            Some(json!({ "config": { "mode": "manual" } })),
        )
        .await;
        assert_eq!(s, StatusCode::OK);

        let (s, resp) = call_with_headers(
            &state,
            Method::POST,
            "/api/consult",
            &[],
            Some(json!({ "question": "Auto question", "explicit": false })),
        )
        .await;
        assert_eq!(s, StatusCode::OK);
        assert_eq!(resp["status"], "skipped");
        assert_eq!(resp["skip_reason"], "Second Brain is set to manual mode");
    }

    #[tokio::test]
    async fn end_to_end_machine_dispatch_broadcast_logs_and_budget_gates() {
        let state = test_state();
        let _bot_id = adopt_bot(&state, "t1", "Architect").await;

        // Register an online machine advertising `consult-v1`.
        let (_conn_id, mut cmd_rx) = state
            .manager
            .register_machine_with_capabilities(
                MachineInfo {
                    id: "m-a".into(),
                    name: "Machine A".into(),
                    os: "linux".into(),
                    home_dir: "/work".into(),
                    production: false,
                },
                Some("user-a".into()),
                vec![CONSULT_CAPABILITY.to_string()],
            )
            .await;

        let mut events_rx = state.manager.subscribe_events();

        // Spawn a mock node responder for the first RunConsult command.
        let mgr = state.manager.clone();
        let responder = tokio::spawn(async move {
            while let Some(cmd) = cmd_rx.recv().await {
                if let HubToMachine::RunConsult { request_id, payload } = cmd {
                    assert_eq!(payload.effort, ConsultEffort::High);
                    assert_eq!(payload.cwd, "/work/repo");
                    mgr.handle_machine_message(
                        "m-a",
                        MachineToHub::ConsultResult {
                            request_id,
                            status: ConsultStatus::Completed,
                            result: Some(ConsultOutput {
                                recommendation: "Use WAL SQLite with per-task index".into(),
                                reason: "Zero ops overhead and sub-ms queries".into(),
                                blind_spots: vec![
                                    "Watch busy_timeout under bursts".into(),
                                    "Plan retention pruning".into(),
                                ],
                                counterargument: "Multi-hub cluster would need Postgres".into(),
                                verification: "Run concurrent load test".into(),
                            }),
                            skip_reason: None,
                            error: None,
                            engine: Some(RunAgent::Codex),
                            model: Some("gpt-6.3-astra".into()),
                            effort: Some(ConsultEffort::High),
                            duration_ms: 4200,
                        },
                    )
                    .await;
                    break;
                }
            }
        });

        let (s, resp) = call_with_headers(
            &state,
            Method::POST,
            "/api/consult",
            &[(TERMINAL_ID_HEADER, "t1")],
            Some(json!({
                "reason": "architecture",
                "question": "Should consult logs live in SQLite?",
                "task_ref": "ODK-42",
                "facts": ["Hub already uses SQLite WAL"]
            })),
        )
        .await;
        responder.await.unwrap();

        assert_eq!(s, StatusCode::OK, "{resp}");
        assert_eq!(resp["status"], "completed");
        assert_eq!(resp["engine"], "codex");
        assert_eq!(resp["model"], "gpt-6.3-astra");
        assert_eq!(resp["effort"], "high");
        assert_eq!(resp["duration_ms"], 4200);
        assert_eq!(
            resp["result"]["recommendation"],
            "Use WAL SQLite with per-task index"
        );

        // Verify started + completed BrowserEvent::ConsultProgress events were broadcast.
        let mut phases = Vec::new();
        while let Ok(env) = events_rx.try_recv() {
            if let BrowserEvent::ConsultProgress { phase, blind_spots_count, .. } = env.event {
                phases.push((phase, blind_spots_count));
            }
        }
        assert_eq!(phases, vec![("started".into(), 0), ("completed".into(), 2)]);

        // Identical auto-consult within 5 minutes is deduped.
        let (s, dup) = call_with_headers(
            &state,
            Method::POST,
            "/api/consult",
            &[(TERMINAL_ID_HEADER, "t1")],
            Some(json!({
                "reason": "architecture",
                "question": "Should consult logs live in SQLite?",
                "task_ref": "ODK-99"
            })),
        )
        .await;
        assert_eq!(s, StatusCode::OK);
        assert_eq!(dup["status"], "skipped");
        assert_eq!(
            dup["skip_reason"],
            "Recent identical consultation already completed"
        );

        // Enable optional max_per_task=1 -> different question on SAME task hits limit.
        let (s, _) = call_with_headers(
            &state,
            Method::PUT,
            "/api/consult/config",
            &[],
            Some(json!({
                "config": {
                    "mode": "auto",
                    "effort": "high",
                    "allow_fallback": true,
                    "max_per_task": 1,
                    "daily_limit": 0
                }
            })),
        )
        .await;
        assert_eq!(s, StatusCode::OK);

        // Different question on the SAME task hits max_per_task (1).
        let (s, task_cap) = call_with_headers(
            &state,
            Method::POST,
            "/api/consult",
            &[(TERMINAL_ID_HEADER, "t1")],
            Some(json!({
                "reason": "tradeoff",
                "question": "Different question on same task?",
                "task_ref": "ODK-42"
            })),
        )
        .await;
        assert_eq!(s, StatusCode::OK);
        assert_eq!(task_cap["status"], "skipped");
        assert_eq!(task_cap["skip_reason"], "Task auto-consult limit reached");

        // Lower daily_limit to 1 -> different question on different task hits daily limit.
        let (s, _) = call_with_headers(
            &state,
            Method::PUT,
            "/api/consult/config",
            &[],
            Some(json!({
                "config": {
                    "mode": "auto",
                    "effort": "high",
                    "allow_fallback": true,
                    "max_per_task": 5,
                    "daily_limit": 1
                }
            })),
        )
        .await;
        assert_eq!(s, StatusCode::OK);

        let (s, day_cap) = call_with_headers(
            &state,
            Method::POST,
            "/api/consult",
            &[(TERMINAL_ID_HEADER, "t1")],
            Some(json!({
                "reason": "high_risk",
                "question": "Another task question?",
                "task_ref": "ODK-99"
            })),
        )
        .await;
        assert_eq!(s, StatusCode::OK);
        assert_eq!(day_cap["status"], "skipped");
        assert_eq!(day_cap["skip_reason"], "Daily auto-consult limit reached");

        // Logs endpoint reports today_used == 1 and includes the completed + skipped logs.
        let (s, logs_resp) =
            call_with_headers(&state, Method::GET, "/api/consult/logs?limit=10", &[], None).await;
        assert_eq!(s, StatusCode::OK, "{logs_resp}");
        assert_eq!(logs_resp["today_used"], 1);
        assert!(logs_resp["logs"].as_array().unwrap().len() >= 1);
    }
}
