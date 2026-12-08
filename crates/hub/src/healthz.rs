//! `GET /healthz`: ready once the database answers. Used to tell when a newly
//! deployed hub is up, so it takes no sign-in and says nothing else.

use axum::{extract::State, http::StatusCode, response::IntoResponse, routing::get, Json, Router};

use crate::db::DbPool;
use crate::versions::HUB_VERSION;

pub fn router(db: DbPool) -> Router {
    Router::new().route("/healthz", get(healthz)).with_state(db)
}

async fn healthz(State(db): State<DbPool>) -> impl IntoResponse {
    let ok = tokio::task::spawn_blocking(move || {
        let conn = db.get_timeout(std::time::Duration::from_secs(1)).ok()?;
        // Reads the schema, so it fails on an unreadable database file.
        conn.query_row("SELECT count(*) FROM sqlite_master", [], |row| row.get::<_, i64>(0))
            .ok()
    })
    .await
    .is_ok_and(|count| count.is_some());
    if ok {
        (StatusCode::OK, Json(serde_json::json!({ "ok": true, "version": HUB_VERSION })))
    } else {
        (StatusCode::SERVICE_UNAVAILABLE, Json(serde_json::json!({ "ok": false })))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{body::Body, http::Request};
    use tower::ServiceExt;

    async fn status(db: DbPool) -> StatusCode {
        let request = Request::builder().uri("/healthz").body(Body::empty()).unwrap();
        router(db).oneshot(request).await.unwrap().status()
    }

    #[tokio::test]
    async fn is_ready_only_when_the_database_answers() {
        let good = r2d2::Pool::new(r2d2_sqlite::SqliteConnectionManager::memory()).unwrap();
        assert_eq!(status(good).await, StatusCode::OK);

        let path = std::env::temp_dir().join(format!("offdesk-hub-healthz-{}", uuid::Uuid::new_v4()));
        std::fs::write(&path, "not a database ".repeat(100)).unwrap();
        let broken = r2d2::Pool::new(r2d2_sqlite::SqliteConnectionManager::file(&path)).unwrap();
        assert_eq!(status(broken).await, StatusCode::SERVICE_UNAVAILABLE);
        std::fs::remove_file(path).unwrap();
    }
}
