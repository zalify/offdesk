//! Asks the hub's Offdesk Cloud which tasks the numbers stored here name (ODK-285;
//! docs/agent-bridge-protocol.md, "Task ids"), so that their rows can keep the ids.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::items::{is_cloud, own_cloud};
use super::Integration;
use crate::db::task_ids::{self, Meaning};
use crate::db::now_ms;
use crate::AppState;

/// A server from before `resolve_refs` never answers; it's asked again this often.
const UNANSWERED: Duration = Duration::from_secs(60 * 60);

/// The `resolve_refs` in flight on a connection, if any.
#[derive(Default)]
pub(super) struct Asking(Mutex<Option<Instant>>);

impl Asking {
    /// The next question, when there is one and the last was answered.
    pub(super) async fn next(&self, state: &AppState, bridge: &Integration) -> Option<Value> {
        if !is_cloud(&bridge.url, own_cloud()) || self.0.lock().unwrap().is_some_and(|asked| asked.elapsed() < UNANSWERED) {
            return None;
        }
        let (db, user_id) = (state.db.clone(), bridge.user_id.clone());
        let found = tokio::task::spawn_blocking(move || {
            let conn = db.get().map_err(|e| e.to_string())?;
            task_ids::unresolved(&conn, &user_id, now_ms()).map_err(|e| e.to_string())
        })
        .await;
        let refs = match found {
            Ok(Ok(refs)) => refs,
            Ok(Err(error)) => {
                tracing::warn!("bridge refs: {error}");
                return None;
            }
            Err(_) => return None,
        };
        if refs.is_empty() {
            return None;
        }
        *self.0.lock().unwrap() = Some(Instant::now());
        Some(json!({ "type": "resolve_refs", "refs": refs }))
    }

    pub(super) async fn answered(&self, state: &AppState, bridge: &Integration, said: Vec<Meaning>) {
        // Nobody asked, or it isn't the hub's Cloud: what a number means isn't theirs to say
        if !is_cloud(&bridge.url, own_cloud()) || self.0.lock().unwrap().is_none() {
            return;
        }
        let (db, user_id) = (state.db.clone(), bridge.user_id.clone());
        let placed = said.iter().filter(|m| m.task_id.is_some()).count();
        let unplaced: Vec<String> = said.iter().filter(|m| m.task_id.is_none()).map(|m| m.number.clone()).collect();
        let kept = tokio::task::spawn_blocking(move || {
            let conn = db.get().map_err(|e| e.to_string())?;
            task_ids::answered(&conn, &user_id, &said, now_ms()).map_err(|e| e.to_string())
        })
        .await;
        match kept {
            Ok(Ok(rows)) => {
                tracing::info!("task ids: {placed} numbers placed, {rows} rows filled");
                if !unplaced.is_empty() {
                    tracing::info!("task ids: kept as they are, no single task has these numbers: {}", unplaced.join(", "));
                }
                // An empty answer is a server that couldn't look just now: later, not at once
                if placed + unplaced.len() > 0 {
                    *self.0.lock().unwrap() = None;
                }
            }
            Ok(Err(error)) => tracing::warn!("bridge refs: {error}"),
            Err(_) => {}
        }
    }
}
