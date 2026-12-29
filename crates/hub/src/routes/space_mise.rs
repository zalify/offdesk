//! Permission-scoped deterministic Space Decision Snapshot (`GET /api/spaces/{space}/mise`).
//!
//! Access rules:
//! - `space == "default"`: owner's own Default Space (`space_id = None`).
//!   If called from a Bot terminal, that Bot MUST live in the Default Space (`bot.space_id.is_none()`).
//! - Named `space`: caller MUST be either the Space Owner OR a verified Space Member
//!   via `space_members::resolve_space_access`. Any other user receives `404 Not Found`.
//!   If called from a Bot terminal, that Bot MUST belong to `{space}`, else `403 Forbidden`.

use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::Json,
    routing::get,
    Router,
};

use super::terminal_bots::{actor_from_headers, bot_err, db_blocking, db_err, err_resp, ApiErr};
use crate::auth::AuthUser;
use crate::db::now_ms;
use crate::db::space_mise::{self, SpaceMiseSnapshot};
use crate::db::space_members;
use crate::db::spaces;
use crate::db::terminal_bots::{self, Actor};
use crate::AppState;

async fn get_space_mise(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(space): Path<String>,
) -> Result<Json<SpaceMiseSnapshot>, ApiErr> {
    let caller_user_id = auth_user.user_id.clone();
    let space_param = space.trim().to_string();

    let snapshot = db_blocking(&state, move |conn| {
        let actor = actor_from_headers(conn, &caller_user_id, &headers)?;

        let (owner_user_id, resolved_space_id, space_name) = if space_param == "default" {
            (caller_user_id.clone(), None, "Default".to_string())
        } else {
            let access = space_members::resolve_space_access(conn, &caller_user_id, &space_param)
                .map_err(db_err)?
                .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Space not found"))?;
            let space_row = spaces::get_space(conn, &access.owner_user_id, &access.space_id)
                .map_err(db_err)?
                .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Space not found"))?;
            (access.owner_user_id, Some(space_row.id), space_row.name)
        };

        // If the caller is a Bot terminal, strictly pin it to its own Space so a Bot can
        // never read another Space's decision snapshot.
        if let Actor::Bot(ref bot_id) = actor {
            let bot = terminal_bots::get_bot(conn, &caller_user_id, bot_id)
                .map_err(db_err)?
                .ok_or_else(|| err_resp(StatusCode::FORBIDDEN, "bot not found"))?;
            if bot.space_id != resolved_space_id {
                return Err(err_resp(
                    StatusCode::FORBIDDEN,
                    "a Bot can only read the mise snapshot of its own Space",
                ));
            }
        }

        space_mise::build_space_mise_snapshot(
            conn,
            &owner_user_id,
            resolved_space_id.as_deref(),
            &space_name,
            now_ms(),
        )
        .map_err(bot_err)
    })
    .await?;

    Ok(Json(snapshot))
}

pub fn router() -> Router<AppState> {
    Router::new().route("/api/spaces/{space}/mise", get(get_space_mise))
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
    use serde_json::Value;
    use tower::ServiceExt;

    use super::*;
    use crate::attach_router::HubRouter;
    use crate::auth::sign_jwt;
    use crate::db::action_approvals::{self, CreateApprovalInput};
    use crate::db::bot_routines::{self, RoutineGuardConfig, RoutineInput};
    use crate::db::bot_work_items::{self, NewItem};
    use crate::db::terminal_bots::{AdoptRequest, TERMINAL_ID_HEADER};
    use crate::machine_manager::MachineManager;

    fn test_state() -> AppState {
        let pool = Pool::builder()
            .max_size(1)
            .build(SqliteConnectionManager::memory())
            .unwrap();
        let conn = pool.get().unwrap();
        crate::db::init_db(&conn).unwrap();
        for (uid, mid) in [
            ("owner-a", "m-a"),
            ("member-b", "m-b"),
            ("outsider-c", "m-c"),
        ] {
            crate::db::users::create_user(&conn, uid, "test", uid, uid, None, "admin").unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                mid,
                uid,
                mid,
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
        }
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

    async fn call_mise(
        state: &AppState,
        user_id: &str,
        space: &str,
        terminal_id: Option<&str>,
    ) -> (StatusCode, Value) {
        let token = sign_jwt(user_id, &state.jwt_secret);
        let mut req = Request::builder()
            .method(Method::GET)
            .uri(format!("/api/spaces/{space}/mise"))
            .header(header::AUTHORIZATION, format!("Bearer {token}"));
        if let Some(tid) = terminal_id {
            req = req.header(TERMINAL_ID_HEADER, tid);
        }
        let resp = router()
            .with_state(state.clone())
            .oneshot(req.body(Body::empty()).unwrap())
            .await
            .unwrap();
        let status = resp.status();
        let bytes = to_bytes(resp.into_body(), usize::MAX).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    #[tokio::test]
    async fn mise_enforces_strict_space_isolation_bounds_and_secret_redaction() {
        let state = test_state();
        let (space_alpha, space_beta, bot_alpha_id) = {
            let conn = state.db.get().unwrap();
            let s_alpha = crate::db::spaces::create_space(
                &conn,
                "space-alpha",
                "owner-a",
                "Alpha Ops",
                None,
                None,
                None,
                0,
            )
            .unwrap();
            let s_beta = crate::db::spaces::create_space(
                &conn,
                "space-beta",
                "owner-a",
                "Beta Secret Lab",
                None,
                None,
                None,
                1,
            )
            .unwrap();

            // Invite member-b into space-alpha ONLY (NOT space-beta!)
            conn.execute(
                "INSERT INTO space_members (space_id, user_id, role, joined_at) VALUES (?1, ?2, 'member', 1000)",
                rusqlite::params![s_alpha.id, "member-b"],
            )
            .unwrap();

            // Seed one Bot in Alpha and one Bot in Beta
            crate::db::terminal_sessions::insert(&conn, "t-alpha", "m-a", "AlphaBot", "/tmp", 80, 24)
                .unwrap();
            crate::db::terminal_sessions::insert(&conn, "t-beta", "m-a", "BetaBot", "/tmp", 80, 24)
                .unwrap();
            let bot_alpha = terminal_bots::adopt_terminal(
                &conn,
                "owner-a",
                &AdoptRequest {
                    terminal_id: "t-alpha",
                    name: "AlphaBot",
                    role: Some("ops"),
                    handle: Some("alpha-bot"),
                    space_id: Some(&s_alpha.id),
                    is_manager: false,
                },
            )
            .unwrap();
            let bot_beta = terminal_bots::adopt_terminal(
                &conn,
                "owner-a",
                &AdoptRequest {
                    terminal_id: "t-beta",
                    name: "BetaBot",
                    role: Some("secret"),
                    handle: Some("beta-bot"),
                    space_id: Some(&s_beta.id),
                    is_manager: false,
                },
            )
            .unwrap();

            // Seed 12 open tasks in Alpha (must cap top_items at 10) + 1 in Beta
            for i in 0..12 {
                let item = bot_work_items::create_item(
                    &conn,
                    "owner-a",
                    &Actor::Owner,
                    Some(&bot_alpha.id),
                    &NewItem {
                        title: &format!("Alpha task #{i}"),
                        body: "",
                        done_means: "",
                        status: Some("planned"),
                    },
                )
                .unwrap();
                if i == 0 {
                    bot_work_items::update_item(
                        &conn,
                        "owner-a",
                        &Actor::Owner,
                        &item.id,
                        &bot_work_items::ItemPatch {
                            status: Some("working"),
                            ..Default::default()
                        },
                    )
                    .unwrap();
                } else if i == 1 {
                    bot_work_items::update_item(
                        &conn,
                        "owner-a",
                        &Actor::Owner,
                        &item.id,
                        &bot_work_items::ItemPatch {
                            status: Some("waiting"),
                            waiting_on: Some("owner"),
                            ..Default::default()
                        },
                    )
                    .unwrap();
                }
            }
            bot_work_items::create_item(
                &conn,
                "owner-a",
                &Actor::Owner,
                Some(&bot_beta.id),
                &NewItem {
                    title: "Beta top-secret task",
                    body: "",
                    done_means: "",
                    status: Some("planned"),
                },
            )
            .unwrap();

            // Seed 25 routine runs in Alpha (must cap at 20, redact sk-... secret, cap preview <= 240 chars)
            // and trigger an open incident (>= 2 consecutive failures)
            let r_alpha = bot_routines::create_routine(
                &conn,
                "owner-a",
                &Actor::Owner,
                &bot_alpha.id,
                &RoutineInput {
                    name: "Alpha Patrol".into(),
                    kind: "patrol".into(),
                    schedule_kind: "every_minutes".into(),
                    every_minutes: Some(5),
                    prompt: "patrol".into(),
                    ..Default::default()
                },
            )
            .unwrap();
            let r_beta = bot_routines::create_routine(
                &conn,
                "owner-a",
                &Actor::Owner,
                &bot_beta.id,
                &RoutineInput {
                    name: "Beta Patrol".into(),
                    kind: "patrol".into(),
                    schedule_kind: "every_minutes".into(),
                    every_minutes: Some(5),
                    prompt: "patrol".into(),
                    ..Default::default()
                },
            )
            .unwrap();
            let cfg = RoutineGuardConfig {
                failure_trip: 50,
                max_unattended_runs_24h: 100,
            };
            let base = now_ms() - 3_600_000;
            let long_secret_output = format!(
                "Failed with token sk-supersecretkey1234567890 and details: {}",
                "X".repeat(300)
            );
            for i in 0..25 {
                let t = base + i * 60_000;
                let (_, _, job) = bot_routines::run_now_with_config(
                    &conn,
                    "owner-a",
                    &Actor::Owner,
                    &r_alpha.id,
                    t,
                    cfg,
                )
                .unwrap();
                let ok = i < 23;
                let out = if ok { "ok" } else { long_secret_output.as_str() };
                bot_routines::complete_run_with_config(
                    &conn,
                    &job.unwrap().run_id,
                    Some("m-a"),
                    ok,
                    out,
                    t + 1_000,
                    cfg,
                )
                .unwrap();
            }
            // Beta also has 2 consecutive failures -> must NEVER leak into Alpha!
            for i in 0..2 {
                let t = base + i * 60_000;
                let (_, _, job) = bot_routines::run_now_with_config(
                    &conn,
                    "owner-a",
                    &Actor::Owner,
                    &r_beta.id,
                    t,
                    cfg,
                )
                .unwrap();
                bot_routines::complete_run_with_config(
                    &conn,
                    &job.unwrap().run_id,
                    Some("m-a"),
                    false,
                    "node offline in beta",
                    t + 1_000,
                    cfg,
                )
                .unwrap();
            }

            // Pending approval in Alpha and Beta
            let now = now_ms();
            action_approvals::create_approval(
                &conn,
                "owner-a",
                &Actor::Owner,
                CreateApprovalInput {
                    bot_id: &bot_alpha.id,
                    action_kind: "deploy_alpha",
                    target_summary: "Alpha deploy",
                    payload_hash: "sha256:alpha",
                    expected_revision: None,
                    ttl_seconds: Some(3600),
                    reason: None,
                },
                now,
            )
            .unwrap();
            action_approvals::create_approval(
                &conn,
                "owner-a",
                &Actor::Owner,
                CreateApprovalInput {
                    bot_id: &bot_beta.id,
                    action_kind: "deploy_beta_secret",
                    target_summary: "Beta nuclear launch",
                    payload_hash: "sha256:beta",
                    expected_revision: None,
                    ttl_seconds: Some(3600),
                    reason: None,
                },
                now,
            )
            .unwrap();

            (s_alpha.id, s_beta.id, bot_alpha.id)
        };

        // 1. Owner reads Alpha -> sees ONLY Alpha data, bounded, redacted, fresh!
        let (status, alpha) = call_mise(&state, "owner-a", &space_alpha, None).await;
        assert_eq!(status, StatusCode::OK, "{alpha}");
        assert_eq!(alpha["space_id"], space_alpha);
        assert_eq!(alpha["space_name"], "Alpha Ops");
        assert!(alpha["generated_at"].as_i64().unwrap() > 0);
        assert_eq!(alpha["stale_after_ms"], 60_000);

        let bots = alpha["active_bots"].as_array().unwrap();
        assert_eq!(bots.len(), 1);
        assert_eq!(bots[0]["bot_id"], bot_alpha_id);
        assert_eq!(bots[0]["open_incidents_count"], 1);

        assert_eq!(alpha["open_tasks_summary"]["open_count"], 12);
        assert_eq!(alpha["open_tasks_summary"]["working_count"], 1);
        assert_eq!(alpha["open_tasks_summary"]["waiting_count"], 1);
        assert_eq!(
            alpha["open_tasks_summary"]["top_items"].as_array().unwrap().len(),
            10,
            "top_items must be capped at 10"
        );

        let runs = alpha["recent_routine_runs"].as_array().unwrap();
        assert_eq!(runs.len(), 20, "recent_routine_runs must be capped at 20");
        let latest_preview = runs[0]["result_preview"].as_str().unwrap();
        assert!(latest_preview.chars().count() <= 240, "preview len={}", latest_preview.chars().count());
        assert!(!latest_preview.contains("sk-supersecretkey1234567890"), "secret leaked!");
        assert!(latest_preview.contains("[redacted]"), "preview={latest_preview}");

        assert_eq!(alpha["active_incidents"].as_array().unwrap().len(), 1);
        assert_eq!(alpha["pending_approvals"].as_array().unwrap().len(), 1);
        assert_eq!(alpha["pending_approvals"][0]["action_kind"], "deploy_alpha");

        // Zero Beta leakage anywhere in serialized JSON
        let alpha_str = alpha.to_string();
        assert!(!alpha_str.contains("BetaBot"));
        assert!(!alpha_str.contains("Beta top-secret"));
        assert!(!alpha_str.contains("deploy_beta_secret"));

        // 2. Space member (member-b) CAN read Alpha, CANNOT read Beta!
        let (s_mem_alpha, mem_alpha) = call_mise(&state, "member-b", &space_alpha, None).await;
        assert_eq!(s_mem_alpha, StatusCode::OK, "{mem_alpha}");
        assert_eq!(mem_alpha["space_id"], space_alpha);
        let (s_mem_beta, _) = call_mise(&state, "member-b", &space_beta, None).await;
        assert_eq!(s_mem_beta, StatusCode::NOT_FOUND);

        // 3. Outsider (outsider-c) gets 404 on BOTH Spaces!
        let (s_out_alpha, _) = call_mise(&state, "outsider-c", &space_alpha, None).await;
        assert_eq!(s_out_alpha, StatusCode::NOT_FOUND);
        let (s_out_beta, _) = call_mise(&state, "outsider-c", &space_beta, None).await;
        assert_eq!(s_out_beta, StatusCode::NOT_FOUND);

        // 4. Bot in Alpha CAN read Alpha mise, CANNOT read Beta or default mise!
        let (s_bot_own, _) = call_mise(&state, "owner-a", &space_alpha, Some("t-alpha")).await;
        assert_eq!(s_bot_own, StatusCode::OK);
        let (s_bot_other, _) = call_mise(&state, "owner-a", &space_beta, Some("t-alpha")).await;
        assert_eq!(s_bot_other, StatusCode::FORBIDDEN);
        let (s_bot_default, _) = call_mise(&state, "owner-a", "default", Some("t-alpha")).await;
        assert_eq!(s_bot_default, StatusCode::FORBIDDEN);

        // 5. Default Space works for owner and returns empty (no Alpha/Beta leakage)
        let (s_def, def_snap) = call_mise(&state, "owner-a", "default", None).await;
        assert_eq!(s_def, StatusCode::OK, "{def_snap}");
        assert!(def_snap["space_id"].is_null());
        assert_eq!(def_snap["active_bots"].as_array().unwrap().len(), 0);
        assert_eq!(def_snap["pending_approvals"].as_array().unwrap().len(), 0);
    }
}
