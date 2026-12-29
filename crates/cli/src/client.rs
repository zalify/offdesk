use offdesk_protocol::{
    AgentRunInfo, MachineInfo, SpaceInfo, TerminalInfo, WorkspaceGroupInfo, WorkspaceLayoutInfo,
    WorkspaceLayoutNode,
};
use reqwest::header::{HeaderMap, HeaderValue, AUTHORIZATION};
use reqwest::{Response, StatusCode};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::time::Duration;

use crate::config::ResolvedConfig;
use crate::CliError;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);

/// Tells the hub which terminal (and so which Bot) a request comes from.
pub const TERMINAL_ID_HEADER: &str = "X-Offdesk-Terminal-Id";
/// Tells the hub which Bot session a request comes from.
pub const BOT_SESSION_ID_HEADER: &str = "X-Offdesk-Bot-Session-Id";
/// Anti-recursion marker forwarded when running inside a Second Brain consultation.
pub const IN_CONSULT_HEADER: &str = "X-Offdesk-In-Consult";

/// Request body for POST /api/machines/{id}/terminals.
#[derive(Serialize)]
pub struct CreateTerminalRequest<'a> {
    pub cwd: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub startup_command: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cols: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rows: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub device_id: Option<&'a str>,
    /// Who is opening it; the hub falls back to the API token's name.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub opened_by_label: Option<&'a str>,
}

/// Request body for POST /api/spaces.
#[derive(Serialize)]
pub struct CreateSpaceRequest<'a> {
    pub name: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_cwd: Option<&'a str>,
}

/// Request body for PATCH /api/spaces/{id}.
#[derive(Serialize)]
pub struct UpdateSpaceRequest<'a> {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_cwd: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bot_group_order: Option<&'a [String]>,
}

/// Response of `GET /api/machines/{m}/terminals/{t}/foreground-process`.
#[derive(Debug, Clone, Deserialize)]
pub struct ForegroundProcessInfo {
    pub has_foreground_process: bool,
    pub process_name: Option<String>,
}

/// Thin REST client for the hub API. Auth is `Authorization: Bearer <token>`.
pub struct HubClient {
    http: reqwest::Client,
    base_url: String,
    device_id: String,
}

impl HubClient {
    pub fn new(config: &ResolvedConfig) -> Result<Self, CliError> {
        let mut headers = HeaderMap::new();
        let mut value =
            HeaderValue::from_str(&format!("Bearer {}", config.token)).map_err(|_| {
                CliError::Config("token contains invalid header characters".to_string())
            })?;
        value.set_sensitive(true);
        headers.insert(AUTHORIZATION, value);
        // A hub on this network is reached directly: the WebSocket transport
        // used by `read` and `wait` ignores proxy variables, so letting an
        // HTTP_PROXY intercept the REST half only produces a 502 from the
        // proxy. See `offdesk_protocol::local_host`.
        let mut builder = reqwest::Client::builder()
            .default_headers(headers)
            .connect_timeout(CONNECT_TIMEOUT);
        if offdesk_protocol::local_host::host_of(&config.url)
            .is_some_and(offdesk_protocol::local_host::is_local_host)
        {
            builder = builder.no_proxy();
        }
        let http = builder
            .build()
            .map_err(|error| CliError::Network(format!("failed to build HTTP client: {error}")))?;
        Ok(Self {
            http,
            base_url: config.url.trim_end_matches('/').to_string(),
            device_id: cli_device_id(),
        })
    }

    /// The stable per-host device id used for mutating operations.
    pub fn device_id(&self) -> &str {
        &self.device_id
    }

    fn url(&self, path: &str) -> String {
        format!("{}/api{path}", self.base_url)
    }

    async fn get<T: DeserializeOwned>(&self, path: &str) -> Result<T, CliError> {
        let response = self
            .http
            .get(self.url(path))
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    /// What the person asked agents to call them (`preferred_name` in their hub
    /// settings); empty when they haven't set one.
    pub async fn preferred_name(&self) -> Result<String, CliError> {
        #[derive(Deserialize)]
        struct Settings {
            #[serde(default)]
            settings: std::collections::HashMap<String, String>,
        }
        let found: Settings = self.get("/settings").await?;
        Ok(found.settings.get("preferred_name").map(|v| v.trim().to_string()).unwrap_or_default())
    }

    pub async fn list_drafts_query(
        &self,
        query: &crate::commands::draft::ListDraftsQuery,
    ) -> Result<Vec<crate::commands::draft::DraftInfo>, CliError> {
        let mut req = self.http.get(self.url("/drafts"));
        let params = query.to_query_pairs();
        if !params.is_empty() {
            req = req.query(&params);
        }
        let response = req.send().await.map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn list_drafts(
        &self,
        project: Option<&str>,
        include_archived: bool,
    ) -> Result<Vec<crate::commands::draft::DraftInfo>, CliError> {
        self.list_drafts_query(&crate::commands::draft::ListDraftsQuery {
            project: project.map(str::to_string),
            include_archived,
            ..Default::default()
        })
        .await
    }

    pub async fn get_draft_info(
        &self,
        draft_id: &str,
    ) -> Result<crate::commands::draft::DraftInfo, CliError> {
        let response = self
            .http
            .get(self.url(&format!("/drafts/{draft_id}")))
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn upsert_draft(
        &self,
        payload: &crate::commands::draft::UpsertDraftPayload<'_>,
    ) -> Result<crate::commands::draft::DraftInfo, CliError> {
        let response = self
            .http
            .post(self.url("/drafts"))
            .json(payload)
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn patch_draft(
        &self,
        draft_id: &str,
        payload: &crate::commands::draft::PatchDraftPayload<'_>,
    ) -> Result<crate::commands::draft::DraftInfo, CliError> {
        let response = self
            .http
            .patch(self.url(&format!("/drafts/{draft_id}")))
            .json(payload)
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn append_draft(
        &self,
        draft_id: &str,
        payload: &crate::commands::draft::AppendDraftPayload<'_>,
    ) -> Result<crate::commands::draft::DraftInfo, CliError> {
        let response = self
            .http
            .post(self.url(&format!("/drafts/{draft_id}/append")))
            .json(payload)
            .send()
            .await
            .map_err(network_error)?;
        if response.status() == StatusCode::NOT_FOUND {
            let body = response.text().await.unwrap_or_default();
            if error_message(&body).is_none() {
                return Err(CliError::Protocol(
                    "this hub does not support `draft append` yet — update the hub".to_string(),
                ));
            }
            return Err(CliError::Protocol(
                error_message(&body).unwrap_or(body),
            ));
        }
        parse_json(response).await
    }

    pub async fn draft_stats(
        &self,
        query: &crate::commands::draft::DraftStatsQuery,
    ) -> Result<crate::commands::draft::DraftStats, CliError> {
        let mut req = self.http.get(self.url("/drafts/stats"));
        let params = query.to_query_pairs();
        if !params.is_empty() {
            req = req.query(&params);
        }
        let response = req.send().await.map_err(network_error)?;
        if response.status() == StatusCode::NOT_FOUND {
            let body = response.text().await.unwrap_or_default();
            if error_message(&body).is_none() {
                return Err(CliError::Protocol(
                    "this hub does not support `draft stats` yet — update the hub".to_string(),
                ));
            }
            return Err(CliError::Protocol(
                error_message(&body).unwrap_or(body),
            ));
        }
        parse_json(response).await
    }

    pub async fn delete_draft(&self, draft_id: &str) -> Result<(), CliError> {
        let response = self
            .http
            .delete(self.url(&format!("/drafts/{draft_id}")))
            .send()
            .await
            .map_err(network_error)?;
        if !response.status().is_success() {
            let status = response.status();
            let body = response.text().await.unwrap_or_default();
            return Err(CliError::Protocol(format!(
                "hub returned {status}: {}",
                error_message(&body).unwrap_or(body)
            )));
        }
        Ok(())
    }

    // ---- Todos ----

    async fn todo_json<T: DeserializeOwned>(&self, response: Response) -> Result<T, CliError> {
        if response.status() == StatusCode::NOT_FOUND {
            let body = response.text().await.unwrap_or_default();
            if error_message(&body).is_none() {
                return Err(CliError::Protocol(
                    "this hub does not support `offdesk task` yet — update the hub".to_string(),
                ));
            }
            return Err(CliError::Protocol(error_message(&body).unwrap_or(body)));
        }
        parse_json(response).await
    }

    pub async fn list_todos(
        &self,
        query: &crate::commands::todo::ListTodosQuery,
    ) -> Result<Vec<crate::commands::todo::TodoInfo>, CliError> {
        let mut req = self.http.get(self.url("/todos"));
        let params = query.to_query_pairs();
        if !params.is_empty() {
            req = req.query(&params);
        }
        let response = req.send().await.map_err(network_error)?;
        self.todo_json(response).await
    }

    pub async fn todo_counts(
        &self,
        query: &crate::commands::todo::TodoCountsQuery,
    ) -> Result<crate::commands::todo::TodoCounts, CliError> {
        let mut req = self.http.get(self.url("/todos/counts"));
        let params = query.to_query_pairs();
        if !params.is_empty() {
            req = req.query(&params);
        }
        let response = req.send().await.map_err(network_error)?;
        self.todo_json(response).await
    }

    pub async fn get_todo(&self, id: &str) -> Result<crate::commands::todo::TodoInfo, CliError> {
        let response = self
            .http
            .get(self.url(&format!("/todos/{id}")))
            .send()
            .await
            .map_err(network_error)?;
        self.todo_json(response).await
    }

    pub async fn create_todo(
        &self,
        payload: &crate::commands::todo::CreateTodoPayload<'_>,
    ) -> Result<crate::commands::todo::TodoInfo, CliError> {
        let response = self
            .http
            .post(self.url("/todos"))
            .json(payload)
            .send()
            .await
            .map_err(network_error)?;
        self.todo_json(response).await
    }

    pub async fn patch_todo(
        &self,
        id: &str,
        payload: &crate::commands::todo::PatchTodoPayload<'_>,
    ) -> Result<crate::commands::todo::TodoInfo, CliError> {
        let response = self
            .http
            .patch(self.url(&format!("/todos/{id}")))
            .json(payload)
            .send()
            .await
            .map_err(network_error)?;
        self.todo_json(response).await
    }

    pub async fn complete_todo(
        &self,
        id: &str,
    ) -> Result<crate::commands::todo::TodoInfo, CliError> {
        let response = self
            .http
            .post(self.url(&format!("/todos/{id}/complete")))
            .send()
            .await
            .map_err(network_error)?;
        self.todo_json(response).await
    }

    pub async fn reopen_todo(&self, id: &str) -> Result<crate::commands::todo::TodoInfo, CliError> {
        let response = self
            .http
            .post(self.url(&format!("/todos/{id}/reopen")))
            .send()
            .await
            .map_err(network_error)?;
        self.todo_json(response).await
    }

    pub async fn delete_todo(&self, id: &str) -> Result<(), CliError> {
        let response = self
            .http
            .delete(self.url(&format!("/todos/{id}")))
            .send()
            .await
            .map_err(network_error)?;
        if response.status() == StatusCode::NOT_FOUND {
            let body = response.text().await.unwrap_or_default();
            if error_message(&body).is_none() {
                return Err(CliError::Protocol(
                    "this hub does not support `offdesk task` yet — update the hub".to_string(),
                ));
            }
            return Err(CliError::Protocol(error_message(&body).unwrap_or(body)));
        }
        if !response.status().is_success() {
            let status = response.status();
            let body = response.text().await.unwrap_or_default();
            return Err(CliError::Protocol(format!(
                "hub returned {status}: {}",
                error_message(&body).unwrap_or(body)
            )));
        }
        Ok(())
    }

    // ---- Draft databases (Notion-style tables whose rows are drafts) ----

    /// Send one draft-database request and decode the JSON reply. An empty
    /// body (204) decodes to `Value::Null`.
    async fn db_json(
        &self,
        method: reqwest::Method,
        path: &str,
        query: &[(&str, &str)],
        body: Option<&serde_json::Value>,
    ) -> Result<serde_json::Value, CliError> {
        let mut req = self.http.request(method, self.url(path)).query(query);
        if let Some(body) = body {
            req = req.json(body);
        }
        let response = req.send().await.map_err(network_error)?;
        let status = response.status();
        if !status.is_success() {
            let body = response.text().await.unwrap_or_default();
            // An older hub has no database / sharing / version routes at all.
            if status == StatusCode::NOT_FOUND && error_message(&body).is_none() {
                let feature = if path.starts_with("/draft-shares") {
                    "sharing"
                } else if path.contains("/versions") {
                    "draft history"
                } else {
                    "`offdesk db`"
                };
                return Err(CliError::Protocol(format!(
                    "this hub does not support {feature} yet — update the hub"
                )));
            }
            return Err(match error_message(&body) {
                Some(message) if status.is_client_error() && status != StatusCode::UNAUTHORIZED => {
                    CliError::Protocol(message)
                }
                _ => plain_status_error(status, &body),
            });
        }
        let text = response.text().await.map_err(network_error)?;
        if text.trim().is_empty() {
            return Ok(serde_json::Value::Null);
        }
        serde_json::from_str(&text)
            .map_err(|error| CliError::Protocol(format!("invalid JSON from hub: {error}")))
    }

    // ---- Draft versions and public shares ----

    pub async fn draft_get(&self, id: &str) -> Result<serde_json::Value, CliError> {
        self.db_json(reqwest::Method::GET, &format!("/drafts/{id}"), &[], None).await
    }

    pub async fn draft_versions(&self, id: &str) -> Result<serde_json::Value, CliError> {
        self.db_json(reqwest::Method::GET, &format!("/drafts/{id}/versions"), &[], None).await
    }

    pub async fn draft_version(&self, id: &str, version_id: &str) -> Result<serde_json::Value, CliError> {
        self.db_json(reqwest::Method::GET, &format!("/drafts/{id}/versions/{version_id}"), &[], None)
            .await
    }

    pub async fn draft_version_restore(&self, id: &str, version_id: &str) -> Result<serde_json::Value, CliError> {
        self.db_json(
            reqwest::Method::POST,
            &format!("/drafts/{id}/versions/{version_id}/restore"),
            &[],
            None,
        )
        .await
    }

    pub async fn share_create(&self, body: &serde_json::Value) -> Result<serde_json::Value, CliError> {
        self.db_json(reqwest::Method::POST, "/draft-shares", &[], Some(body)).await
    }

    pub async fn shares_list(&self, target_id: Option<&str>) -> Result<serde_json::Value, CliError> {
        let query: Vec<(&str, &str)> = target_id.map(|t| ("target_id", t)).into_iter().collect();
        self.db_json(reqwest::Method::GET, "/draft-shares", &query, None).await
    }

    pub async fn share_delete(&self, id: &str) -> Result<(), CliError> {
        self.db_json(reqwest::Method::DELETE, &format!("/draft-shares/{id}"), &[], None)
            .await
            .map(|_| ())
    }

    pub async fn oa_list(
        &self,
        artifact_type: Option<&str>,
        space_id: Option<&str>,
    ) -> Result<serde_json::Value, CliError> {
        let mut query: Vec<(&str, &str)> = Vec::new();
        if let Some(t) = artifact_type {
            query.push(("artifact_type", t));
        }
        if let Some(s) = space_id {
            query.push(("space_id", s));
        }
        self.db_json(reqwest::Method::GET, "/open-artifacts", &query, None)
            .await
    }

    pub async fn oa_create(
        &self,
        body: &serde_json::Value,
    ) -> Result<serde_json::Value, CliError> {
        self.db_json(reqwest::Method::POST, "/open-artifacts", &[], Some(body))
            .await
    }

    pub async fn oa_get(&self, id: &str) -> Result<serde_json::Value, CliError> {
        self.db_json(reqwest::Method::GET, &format!("/open-artifacts/{id}"), &[], None)
            .await
    }

    pub async fn oa_publish(
        &self,
        id: &str,
        body: &serde_json::Value,
    ) -> Result<serde_json::Value, CliError> {
        self.db_json(
            reqwest::Method::POST,
            &format!("/open-artifacts/{id}/publish"),
            &[],
            Some(body),
        )
        .await
    }

    pub async fn oa_read_file(&self, id: &str, rel_path: &str) -> Result<Vec<u8>, CliError> {
        let url = self.url(&format!("/open-artifacts/{id}/file"));
        let response = self
            .http
            .get(url)
            .query(&[("path", rel_path)])
            .send()
            .await
            .map_err(network_error)?;
        let status = response.status();
        if !status.is_success() {
            let text = response.text().await.unwrap_or_default();
            return Err(CliError::Network(format!("HTTP {status}: {text}")));
        }
        response
            .bytes()
            .await
            .map(|b| b.to_vec())
            .map_err(network_error)
    }

    /// An upload of the artifact (`/_blob/<id>` in its files) with its type; None when it
    /// isn't there.
    pub async fn oa_read_blob(&self, id: &str, blob_id: &str) -> Result<Option<(Vec<u8>, String)>, CliError> {
        let url = self.url(&format!("/open-artifacts/{id}/blobs/{blob_id}"));
        let response = self.http.get(url).send().await.map_err(network_error)?;
        let status = response.status();
        if status == reqwest::StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !status.is_success() {
            let text = response.text().await.unwrap_or_default();
            return Err(CliError::Network(format!("HTTP {status}: {text}")));
        }
        let mime = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .unwrap_or("application/octet-stream")
            .to_string();
        let bytes = response.bytes().await.map_err(network_error)?;
        Ok(Some((bytes.to_vec(), mime)))
    }

    pub async fn oa_comments(&self, id: &str) -> Result<serde_json::Value, CliError> {
        self.db_json(
            reqwest::Method::GET,
            &format!("/open-artifacts/{id}/comments"),
            &[],
            None,
        )
        .await
    }

    pub async fn oa_patch(
        &self,
        id: &str,
        body: &serde_json::Value,
    ) -> Result<serde_json::Value, CliError> {
        self.db_json(
            reqwest::Method::PATCH,
            &format!("/open-artifacts/{id}"),
            &[],
            Some(body),
        )
        .await
    }

    pub async fn oa_delete(&self, id: &str) -> Result<serde_json::Value, CliError> {
        self.db_json(
            reqwest::Method::DELETE,
            &format!("/open-artifacts/{id}"),
            &[],
            None,
        )
        .await
    }

    pub async fn oa_guides_list(&self) -> Result<serde_json::Value, CliError> {
        self.db_json(reqwest::Method::GET, "/open-artifacts/guides", &[], None)
            .await
    }

    pub async fn oa_guide(
        &self,
        artifact_type: &str,
        reference: Option<&str>,
    ) -> Result<serde_json::Value, CliError> {
        let query: Vec<(&str, &str)> = reference
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|r| ("ref", r))
            .into_iter()
            .collect();
        self.db_json(
            reqwest::Method::GET,
            &format!("/open-artifacts/guides/{artifact_type}"),
            &query,
            None,
        )
        .await
    }

    pub async fn db_list(&self, project: Option<&str>) -> Result<serde_json::Value, CliError> {
        let query: Vec<(&str, &str)> = project.map(|p| ("project", p)).into_iter().collect();
        self.db_json(reqwest::Method::GET, "/draft-databases", &query, None)
            .await
    }

    pub async fn db_create(&self, body: &serde_json::Value) -> Result<serde_json::Value, CliError> {
        self.db_json(reqwest::Method::POST, "/draft-databases", &[], Some(body))
            .await
    }

    pub async fn db_patch(
        &self,
        id: &str,
        body: &serde_json::Value,
    ) -> Result<serde_json::Value, CliError> {
        self.db_json(
            reqwest::Method::PATCH,
            &format!("/draft-databases/{id}"),
            &[],
            Some(body),
        )
        .await
    }

    pub async fn db_delete(&self, id: &str) -> Result<(), CliError> {
        self.db_json(
            reqwest::Method::DELETE,
            &format!("/draft-databases/{id}"),
            &[],
            None,
        )
        .await
        .map(|_| ())
    }

    pub async fn db_rows_query(
        &self,
        id: &str,
        body: &serde_json::Value,
    ) -> Result<serde_json::Value, CliError> {
        self.db_json(
            reqwest::Method::POST,
            &format!("/draft-databases/{id}/rows/query"),
            &[],
            Some(body),
        )
        .await
    }

    pub async fn db_rows_batch(
        &self,
        id: &str,
        body: &serde_json::Value,
    ) -> Result<serde_json::Value, CliError> {
        self.db_json(
            reqwest::Method::POST,
            &format!("/draft-databases/{id}/rows"),
            &[],
            Some(body),
        )
        .await
    }

    pub async fn db_row_get(&self, id: &str, row_id: &str) -> Result<serde_json::Value, CliError> {
        self.db_json(
            reqwest::Method::GET,
            &format!("/draft-databases/{id}/rows/{row_id}"),
            &[],
            None,
        )
        .await
    }

    pub async fn db_row_patch(
        &self,
        id: &str,
        row_id: &str,
        body: &serde_json::Value,
    ) -> Result<serde_json::Value, CliError> {
        self.db_json(
            reqwest::Method::PATCH,
            &format!("/draft-databases/{id}/rows/{row_id}"),
            &[],
            Some(body),
        )
        .await
    }

    pub async fn db_row_delete(&self, id: &str, row_id: &str) -> Result<(), CliError> {
        self.db_json(
            reqwest::Method::DELETE,
            &format!("/draft-databases/{id}/rows/{row_id}"),
            &[],
            None,
        )
        .await
        .map(|_| ())
    }

    pub async fn db_rows_delete(
        &self,
        id: &str,
        row_ids: &[String],
    ) -> Result<serde_json::Value, CliError> {
        self.db_json(
            reqwest::Method::POST,
            &format!("/draft-databases/{id}/rows/delete"),
            &[],
            Some(&serde_json::json!({ "ids": row_ids })),
        )
        .await
    }

    pub async fn post_agent_message(
        &self,
        payload: &crate::commands::msg::PostAgentMessagePayload<'_>,
    ) -> Result<crate::commands::msg::AgentMessageInfo, CliError> {
        let response = self
            .http
            .post(self.url("/messages"))
            .json(payload)
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn list_agent_messages(
        &self,
        to: Option<&str>,
        channel: Option<&str>,
        thread: Option<&str>,
        unread: bool,
        limit: usize,
    ) -> Result<Vec<crate::commands::msg::AgentMessageInfo>, CliError> {
        self.list_agent_messages_with_waiter(to, channel, thread, None, unread, limit)
            .await
    }

    pub async fn list_agent_messages_with_waiter(
        &self,
        to: Option<&str>,
        channel: Option<&str>,
        thread: Option<&str>,
        waiter_terminal_id: Option<&str>,
        unread: bool,
        limit: usize,
    ) -> Result<Vec<crate::commands::msg::AgentMessageInfo>, CliError> {
        let mut req = self.http.get(self.url("/messages"));
        if let Some(v) = to {
            req = req.query(&[("to", v)]);
        }
        if let Some(v) = channel {
            req = req.query(&[("channel", v)]);
        }
        if let Some(v) = thread {
            req = req.query(&[("thread", v)]);
        }
        if let Some(v) = waiter_terminal_id {
            req = req.query(&[("waiter_terminal_id", v)]);
        }
        if unread {
            req = req.query(&[("unread", "true")]);
        }
        req = req.query(&[("limit", limit.to_string())]);
        let response = req.send().await.map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn mark_agent_messages_read(&self, ids: &[String]) -> Result<(), CliError> {
        let response = self
            .http
            .post(self.url("/messages/read"))
            .json(&serde_json::json!({ "ids": ids }))
            .send()
            .await
            .map_err(network_error)?;
        if !response.status().is_success() {
            let status = response.status();
            let body = response.text().await.unwrap_or_default();
            return Err(CliError::Protocol(format!(
                "hub returned {status}: {}",
                error_message(&body).unwrap_or(body)
            )));
        }
        Ok(())
    }

    pub async fn needs_you(&self) -> Result<Vec<offdesk_protocol::NeedsYouItem>, CliError> {
        let response = self
            .http
            .get(self.url("/needs-you"))
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn get_prompt_queue(
        &self,
        terminal_id: &str,
    ) -> Result<offdesk_protocol::TerminalQueueSnapshot, CliError> {
        let response = self
            .http
            .get(self.url(&format!("/terminals/{terminal_id}/queue")))
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn enqueue_prompt(
        &self,
        terminal_id: &str,
        body: &str,
    ) -> Result<offdesk_protocol::TerminalQueueSnapshot, CliError> {
        let response = self
            .http
            .post(self.url(&format!("/terminals/{terminal_id}/queue")))
            .json(&offdesk_protocol::EnqueuePromptRequest {
                body: body.to_string(),
            })
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn remove_queued_prompt(
        &self,
        terminal_id: &str,
        item_id: &str,
    ) -> Result<offdesk_protocol::TerminalQueueSnapshot, CliError> {
        let response = self
            .http
            .delete(self.url(&format!("/terminals/{terminal_id}/queue/{item_id}")))
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn steer_prompt(
        &self,
        terminal_id: &str,
        body: &str,
    ) -> Result<offdesk_protocol::TerminalQueueSnapshot, CliError> {
        let response = self
            .http
            .post(self.url(&format!("/terminals/{terminal_id}/queue/steer")))
            .json(&offdesk_protocol::SteerPromptRequest {
                body: body.to_string(),
                device_id: Some(self.device_id.clone()),
            })
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn jump_queued_prompt(
        &self,
        terminal_id: &str,
        item_id: &str,
    ) -> Result<offdesk_protocol::TerminalQueueSnapshot, CliError> {
        let response = self
            .http
            .post(self.url(&format!("/terminals/{terminal_id}/queue/{item_id}/jump")))
            .json(&offdesk_protocol::QueueActionRequest {
                device_id: Some(self.device_id.clone()),
            })
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn resume_prompt_queue(
        &self,
        terminal_id: &str,
    ) -> Result<offdesk_protocol::TerminalQueueSnapshot, CliError> {
        let response = self
            .http
            .post(self.url(&format!("/terminals/{terminal_id}/queue/resume")))
            .json(&offdesk_protocol::QueueActionRequest {
                device_id: Some(self.device_id.clone()),
            })
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn discard_prompt_queue(
        &self,
        terminal_id: &str,
    ) -> Result<offdesk_protocol::TerminalQueueSnapshot, CliError> {
        let response = self
            .http
            .post(self.url(&format!("/terminals/{terminal_id}/queue/discard")))
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn list_orchestrations(
        &self,
        status: Option<&str>,
        limit: usize,
    ) -> Result<Vec<offdesk_protocol::OrchestrationInfo>, CliError> {
        let mut req = self.http.get(self.url("/orchestrations"));
        if let Some(s) = status {
            req = req.query(&[("status", s)]);
        }
        req = req.query(&[("limit", limit.to_string())]);
        let response = req.send().await.map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn create_orchestration(
        &self,
        title: &str,
        root_run_id: Option<&str>,
        space_id: Option<&str>,
    ) -> Result<offdesk_protocol::OrchestrationInfo, CliError> {
        let response = self
            .http
            .post(self.url("/orchestrations"))
            .json(&serde_json::json!({
                "title": title,
                "root_run_id": root_run_id,
                "space_id": space_id,
            }))
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn get_orchestration(
        &self,
        id: &str,
    ) -> Result<offdesk_protocol::OrchestrationDetail, CliError> {
        let response = self
            .http
            .get(self.url(&format!("/orchestrations/{id}")))
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn spawn_orchestration_child(
        &self,
        orchestration_id: &str,
        req: &offdesk_protocol::SpawnChildRunRequest,
    ) -> Result<offdesk_protocol::StartedAgentRun, CliError> {
        let response = self
            .http
            .post(self.url(&format!("/orchestrations/{orchestration_id}/spawn")))
            .json(req)
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn cancel_orchestration(
        &self,
        id: &str,
    ) -> Result<offdesk_protocol::OrchestrationInfo, CliError> {
        let response = self
            .http
            .post(self.url(&format!("/orchestrations/{id}/cancel")))
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn update_orchestration_spec(
        &self,
        id: &str,
        spec: &offdesk_protocol::GoalSpec,
        phase: Option<offdesk_protocol::OrchestrationPhase>,
    ) -> Result<offdesk_protocol::OrchestrationInfo, CliError> {
        let response = self
            .http
            .patch(self.url(&format!("/orchestrations/{id}/spec")))
            .json(&serde_json::json!({
                "spec": spec,
                "phase": phase,
            }))
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn confirm_orchestration(
        &self,
        id: &str,
    ) -> Result<offdesk_protocol::OrchestrationInfo, CliError> {
        let response = self
            .http
            .post(self.url(&format!("/orchestrations/{id}/confirm")))
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn post_orchestration_mail(
        &self,
        orchestration_id: &str,
        kind: offdesk_protocol::OrchestrationMailKind,
        body: &str,
        thread_id: Option<&str>,
        from_run_id: Option<&str>,
        from_label: Option<&str>,
        to_run_id: Option<&str>,
        to_label: Option<&str>,
    ) -> Result<offdesk_protocol::OrchestrationMailInfo, CliError> {
        let response = self
            .http
            .post(self.url(&format!("/orchestrations/{orchestration_id}/mail")))
            .json(&serde_json::json!({
                "kind": kind,
                "body": body,
                "thread_id": thread_id,
                "from_run_id": from_run_id,
                "from_label": from_label,
                "to_run_id": to_run_id,
                "to_label": to_label,
            }))
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn list_orchestration_mail(
        &self,
        orchestration_id: &str,
        to_run_id: Option<&str>,
        thread_id: Option<&str>,
        unresolved: bool,
        limit: usize,
    ) -> Result<Vec<offdesk_protocol::OrchestrationMailInfo>, CliError> {
        let mut req = self
            .http
            .get(self.url(&format!("/orchestrations/{orchestration_id}/mail")));
        if let Some(v) = to_run_id {
            req = req.query(&[("to_run_id", v)]);
        }
        if let Some(v) = thread_id {
            req = req.query(&[("thread_id", v)]);
        }
        if unresolved {
            req = req.query(&[("unresolved", "true")]);
        }
        req = req.query(&[("limit", limit.to_string())]);
        let response = req.send().await.map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn agent_run_messages(
        &self,
        run_id: &str,
        limit: usize,
    ) -> Result<offdesk_protocol::AgentConversation, CliError> {
        let response = self
            .http
            .get(self.url(&format!("/agent-runs/{run_id}/messages")))
            .query(&[("limit", limit.to_string())])
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn list_vault(
        &self,
        project: Option<&str>,
    ) -> Result<Vec<crate::commands::vault::VaultSecretSummary>, CliError> {
        let mut req = self.http.get(self.url("/vault"));
        if let Some(p) = project {
            req = req.query(&[("project", p)]);
        }
        let response = req.send().await.map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn create_vault(
        &self,
        payload: &crate::commands::vault::CreateVaultPayload<'_>,
    ) -> Result<crate::commands::vault::VaultSecretSummary, CliError> {
        let response = self
            .http
            .post(self.url("/vault"))
            .json(payload)
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn reveal_vault(&self, id: &str) -> Result<String, CliError> {
        let response = self
            .http
            .post(self.url(&format!("/vault/{id}/reveal")))
            .send()
            .await
            .map_err(network_error)?;
        let val: serde_json::Value = parse_json(response).await?;
        val.get("value")
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .ok_or_else(|| CliError::Protocol("missing value in reveal response".to_string()))
    }

    pub async fn delete_vault(&self, id: &str) -> Result<(), CliError> {
        let response = self
            .http
            .delete(self.url(&format!("/vault/{id}")))
            .send()
            .await
            .map_err(network_error)?;
        if !response.status().is_success() {
            let status = response.status();
            let body = response.text().await.unwrap_or_default();
            return Err(CliError::Protocol(format!(
                "hub returned {status}: {}",
                error_message(&body).unwrap_or(body)
            )));
        }
        Ok(())
    }

    pub async fn create_bot_ask(
        &self,
        payload: &serde_json::Value,
        terminal_id: &str,
    ) -> Result<serde_json::Value, CliError> {
        self.call_bot(
            reqwest::Method::POST,
            "/bot-asks",
            Some(payload),
            Some(terminal_id),
        )
        .await
    }

    pub async fn get_bot_ask(&self, ask_id: &str) -> Result<serde_json::Value, CliError> {
        self.call_bot(
            reqwest::Method::GET,
            &format!("/bot-asks/{ask_id}"),
            None,
            None,
        )
        .await
    }

    /// Claim the per-(user, machine) control lease (last-writer-wins) so the
    /// hub allows mutating calls from this device. Never released: the lease
    /// stays with this device until someone else claims it.
    pub async fn claim_control(&self, machine_id: &str) -> Result<(), CliError> {
        let response = self
            .http
            .post(self.url("/mode/control"))
            .json(&serde_json::json!({
                "machine_id": machine_id,
                "device_id": self.device_id,
            }))
            .send()
            .await
            .map_err(network_error)?;
        if response.status().is_success() {
            Ok(())
        } else {
            Err(status_error(response.status(), response).await)
        }
    }

    pub async fn machines(&self) -> Result<Vec<MachineInfo>, CliError> {
        self.get("/machines").await
    }

    pub async fn machines_including_offline(&self) -> Result<Vec<MachineInfo>, CliError> {
        self.get("/machines?include_offline=true").await
    }

    pub async fn machines_usage(
        &self,
    ) -> Result<Vec<offdesk_protocol::MachineModelUsageSnapshot>, CliError> {
        self.get("/machines/usage").await
    }

    pub async fn refresh_machines_usage(&self) -> Result<(), CliError> {
        let response = self
            .http
            .post(self.url("/machines/usage/refresh"))
            .send()
            .await
            .map_err(network_error)?;
        if response.status().is_success() {
            Ok(())
        } else {
            Err(CliError::Usage(format!(
                "hub returned HTTP {} for /machines/usage/refresh",
                response.status()
            )))
        }
    }

    /// GET that treats 404 and 405 as "this hub is too old to have it" (an
    /// older hub routes `/machines/versions` to `/machines/{id}`, which has
    /// no GET).
    async fn get_optional<T: DeserializeOwned>(&self, path: &str, timeout: Option<Duration>) -> Result<Option<T>, CliError> {
        let mut request = self.http.get(self.url(path));
        if let Some(timeout) = timeout {
            request = request.timeout(timeout);
        }
        let response = request.send().await.map_err(network_error)?;
        if matches!(response.status(), StatusCode::NOT_FOUND | StatusCode::METHOD_NOT_ALLOWED) {
            return Ok(None);
        }
        parse_json(response).await.map(Some)
    }

    /// The hub's version and the newest release; None from hubs before 0.23.
    pub async fn hub_version(&self) -> Result<Option<crate::commands::version::HubVersion>, CliError> {
        self.get_optional("/version", None).await
    }

    /// The same, giving up after `timeout`: for the notice that runs after
    /// other commands, which must never hold one up for long.
    pub async fn hub_version_within(
        &self,
        timeout: Duration,
    ) -> Result<Option<crate::commands::version::HubVersion>, CliError> {
        self.get_optional("/version", Some(timeout)).await
    }

    /// Each online node's version; None from hubs before 0.23.
    pub async fn machine_versions(&self) -> Result<Option<Vec<crate::commands::version::MachineVersion>>, CliError> {
        self.get_optional("/machines/versions", None).await
    }

    /// Agent runs; `query` is "" or "?active=true&machine=…". None from hubs that
    /// don't track agent runs yet.
    pub async fn agent_runs(&self, query: &str) -> Result<Option<Vec<AgentRunInfo>>, CliError> {
        self.get_optional(&format!("/agent-runs{query}"), None).await
    }

    /// Answer an agent run's open request; the node types it into the terminal.
    pub async fn answer_agent_run(
        &self,
        run_id: &str,
        answer: &offdesk_protocol::AgentAnswer,
    ) -> Result<AgentRunInfo, CliError> {
        let response = self
            .http
            .post(self.url(&format!("/agent-runs/{run_id}/answer")))
            .json(answer)
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    /// Start an agent in a new terminal; None when the hub is too old to.
    /// `start_agent_run` as the Bot living in `terminal` (None: as the owner).
    pub async fn start_agent_run_as(
        &self,
        start: &offdesk_protocol::StartAgentRun,
        terminal: Option<&str>,
    ) -> Result<Option<offdesk_protocol::StartedAgentRun>, CliError> {
        let body = serde_json::to_value(start)
            .map_err(|error| CliError::Protocol(format!("can't encode the request: {error}")))?;
        let response = self
            .bot_request(reqwest::Method::POST, "/agent-runs", Some(&body), terminal)
            .send()
            .await
            .map_err(network_error)?;
        if response.status() == reqwest::StatusCode::METHOD_NOT_ALLOWED {
            return Ok(None);
        }
        parse_json(response).await.map(Some)
    }

    pub async fn terminals(&self) -> Result<Vec<TerminalInfo>, CliError> {
        self.get("/terminals").await
    }

    pub async fn spaces(&self) -> Result<Vec<SpaceInfo>, CliError> {
        self.get("/spaces").await
    }

    /// Spaces list; returns `Ok(None)` from older hubs that do not have `/api/spaces`.
    pub async fn spaces_optional(&self) -> Result<Option<Vec<SpaceInfo>>, CliError> {
        self.get_optional("/spaces", None).await
    }

    pub async fn create_space(
        &self,
        request: &CreateSpaceRequest<'_>,
    ) -> Result<SpaceInfo, CliError> {
        let response = self
            .http
            .post(self.url("/spaces"))
            .json(request)
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn update_space(
        &self,
        space_id: &str,
        request: &UpdateSpaceRequest<'_>,
    ) -> Result<SpaceInfo, CliError> {
        let response = self
            .http
            .patch(self.url(&format!("/spaces/{space_id}")))
            .json(request)
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn delete_space(&self, space_id: &str) -> Result<(), CliError> {
        let response = self
            .http
            .delete(self.url(&format!("/spaces/{space_id}")))
            .send()
            .await
            .map_err(network_error)?;
        if response.status().is_success() {
            Ok(())
        } else {
            Err(status_error(response.status(), response).await)
        }
    }

    pub async fn workspace_groups(
        &self,
        machine_id: &str,
    ) -> Result<Vec<WorkspaceGroupInfo>, CliError> {
        self.get(&format!("/machines/{machine_id}/workspace-groups"))
            .await
    }

    /// Saved pane layouts of a machine, one per workspace group / cwd key.
    pub async fn workspace_layouts(
        &self,
        machine_id: &str,
    ) -> Result<Vec<WorkspaceLayoutInfo>, CliError> {
        self.get(&format!("/machines/{machine_id}/workspace-layouts"))
            .await
    }

    /// Save a layout against the revision it was read at. `Ok(None)` means
    /// the hub answered 409: someone else changed the layout in between.
    pub async fn save_workspace_layout(
        &self,
        machine_id: &str,
        group_key: &str,
        root: &WorkspaceLayoutNode,
        base_updated_at: i64,
    ) -> Result<Option<WorkspaceLayoutInfo>, CliError> {
        let response = self
            .http
            .put(self.url(&format!("/machines/{machine_id}/workspace-layouts")))
            .json(&serde_json::json!({
                "group_key": group_key,
                "root": root,
                "base_updated_at": base_updated_at,
            }))
            .send()
            .await
            .map_err(network_error)?;
        if response.status() == StatusCode::CONFLICT {
            return Ok(None);
        }
        parse_json(response).await.map(Some)
    }

    /// What process is running in the foreground of a terminal's pane.
    pub async fn foreground_process(
        &self,
        machine_id: &str,
        terminal_id: &str,
    ) -> Result<ForegroundProcessInfo, CliError> {
        self.get(&format!(
            "/machines/{machine_id}/terminals/{terminal_id}/foreground-process"
        ))
        .await
    }

    /// Run an agent browser command on a machine; returns the node's reply
    /// data. The hub answers a node-reported failure with 422 and
    /// `{"error": "<message>"}`, which becomes the error message as is.
    pub async fn agent_browser(
        &self,
        machine_id: &str,
        command: &offdesk_protocol::AgentBrowserCommand,
    ) -> Result<serde_json::Value, CliError> {
        let response = self
            .http
            .post(self.url(&format!("/machines/{machine_id}/agent-browser")))
            .json(command)
            .send()
            .await
            .map_err(network_error)?;
        if response.status().is_success() {
            return response
                .json()
                .await
                .map_err(|error| CliError::Protocol(format!("invalid JSON from hub: {error}")));
        }
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        if let Some(error) = user_in_control_error(status, &body) {
            return Err(error);
        }
        if status != StatusCode::UNAUTHORIZED {
            if let Some(message) = error_message(&body) {
                return Err(CliError::Protocol(message));
            }
        }
        Err(plain_status_error(status, &body))
    }

    /// Ask a person for help with an agent browser (`reason` is shown to them).
    pub async fn agent_browser_handoff(
        &self,
        machine_id: &str,
        browser_id: &str,
        reason: &str,
    ) -> Result<(), CliError> {
        let response = self
            .http
            .post(self.url(&format!(
                "/machines/{machine_id}/agent-browser/{browser_id}/handoff"
            )))
            .json(&serde_json::json!({ "reason": reason }))
            .send()
            .await
            .map_err(network_error)?;
        self.agent_browser_reply(response).await.map(|_| ())
    }

    /// Take control of an agent browser back (`reason` is shown to the
    /// person). A person who operated the page in the last 30 s makes the hub
    /// answer 409 `user_active`, which becomes `CliError::UserActive`.
    pub async fn agent_browser_reclaim(
        &self,
        machine_id: &str,
        browser_id: &str,
        reason: &str,
        force: bool,
    ) -> Result<(), CliError> {
        let response = self
            .http
            .post(self.url(&format!(
                "/machines/{machine_id}/agent-browser/{browser_id}/reclaim"
            )))
            .json(&serde_json::json!({ "reason": reason, "force": force }))
            .send()
            .await
            .map_err(network_error)?;
        self.agent_browser_reply(response).await.map(|_| ())
    }

    /// One long-poll (the hub holds it up to 60 s) for the browser's control
    /// state. `wait_for` is `agent` or `resolved`; returns the hub's `ready`.
    pub async fn agent_browser_wait_control(
        &self,
        machine_id: &str,
        browser_id: &str,
        wait_for: &str,
        timeout_ms: u64,
    ) -> Result<bool, CliError> {
        let response = self
            .http
            .get(self.url(&format!(
                "/machines/{machine_id}/agent-browser/{browser_id}/control"
            )))
            .query(&[
                ("wait_for", wait_for.to_string()),
                ("timeout_ms", timeout_ms.to_string()),
            ])
            .send()
            .await
            .map_err(network_error)?;
        let body = self.agent_browser_reply(response).await?;
        Ok(body
            .get("ready")
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(false))
    }

    async fn agent_browser_reply(&self, response: Response) -> Result<serde_json::Value, CliError> {
        if response.status().is_success() {
            return response
                .json()
                .await
                .map_err(|error| CliError::Protocol(format!("invalid JSON from hub: {error}")));
        }
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        if let Some(error) = user_active_error(status, &body) {
            return Err(error);
        }
        if status != StatusCode::UNAUTHORIZED {
            if let Some(message) = error_message(&body) {
                return Err(CliError::Protocol(message));
            }
        }
        Err(plain_status_error(status, &body))
    }

    pub async fn create_terminal(
        &self,
        machine_id: &str,
        request: &CreateTerminalRequest<'_>,
    ) -> Result<TerminalInfo, CliError> {
        let response = self
            .http
            .post(self.url(&format!("/machines/{machine_id}/terminals")))
            .json(request)
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    pub async fn assign_workspace_group(
        &self,
        machine_id: &str,
        terminal_id: &str,
        group_id: Option<&str>,
    ) -> Result<TerminalInfo, CliError> {
        let response = self
            .http
            .put(self.url(&format!(
                "/machines/{machine_id}/terminals/{terminal_id}/workspace-group"
            )))
            .json(&serde_json::json!({ "workspace_group_id": group_id }))
            .send()
            .await
            .map_err(network_error)?;
        parse_json(response).await
    }

    /// A JSON request to `/api{path}`, with an optional JSON body, read as `T`.
    pub async fn call<T: DeserializeOwned>(
        &self,
        method: reqwest::Method,
        path: &str,
        body: Option<&serde_json::Value>,
    ) -> Result<T, CliError> {
        let mut request = self.http.request(method, self.url(path));
        if let Some(body) = body {
            request = request.json(body);
        }
        parse_json(request.send().await.map_err(network_error)?).await
    }

    /// Build a JSON request to `/api{path}` that acts as the Bot living in `terminal_id`
    /// (the hub reads `X-Offdesk-Terminal-Id` to tell a Bot from the owner).
    pub(crate) fn bot_request(
        &self,
        method: reqwest::Method,
        path: &str,
        body: Option<&serde_json::Value>,
        terminal_id: Option<&str>,
    ) -> reqwest::RequestBuilder {
        let mut request = self.http.request(method, self.url(path));
        if let Some(terminal_id) = terminal_id.map(str::trim).filter(|id| !id.is_empty()) {
            if let Ok(value) = HeaderValue::from_str(terminal_id) {
                request = request.header(TERMINAL_ID_HEADER, value);
            }
        }
        if let Some(body) = body {
            request = request.json(body);
        }
        request
    }

    /// `call` for the terminal-Bot, ledger and ask routes: sends the terminal id header
    /// when given and maps hub errors to one-line, actionable messages.
    pub async fn call_bot<T: DeserializeOwned>(
        &self,
        method: reqwest::Method,
        path: &str,
        body: Option<&serde_json::Value>,
        terminal_id: Option<&str>,
    ) -> Result<T, CliError> {
        let response = self
            .bot_request(method, path, body, terminal_id)
            .send()
            .await
            .map_err(network_error)?;
        let status = response.status();
        let text = response.text().await.map_err(network_error)?;
        if !status.is_success() {
            return Err(bot_status_error(status, &text));
        }
        // A 204 has no body: read it as JSON null, so `()` and `Value` callers both work
        let text = if text.trim().is_empty() { "null" } else { text.as_str() };
        serde_json::from_str(text)
            .map_err(|error| CliError::Protocol(format!("unexpected hub response: {error}")))
    }

    /// `call` for Second Brain (`offdesk consult`) routes: attaches optional Offdesk context
    /// headers and allows a custom per-request timeout (e.g. 320s for `high`/`xhigh` reasoning).
    pub async fn call_consult<T: DeserializeOwned>(
        &self,
        method: reqwest::Method,
        path: &str,
        body: Option<&serde_json::Value>,
        headers: &[(&str, &str)],
        timeout: Option<Duration>,
    ) -> Result<T, CliError> {
        let mut request = self.http.request(method, self.url(path));
        for (name, raw_val) in headers {
            let trimmed = raw_val.trim();
            if !trimmed.is_empty() {
                if let Ok(value) = HeaderValue::from_str(trimmed) {
                    request = request.header(*name, value);
                }
            }
        }
        if let Some(timeout) = timeout {
            request = request.timeout(timeout);
        }
        if let Some(body) = body {
            request = request.json(body);
        }
        let response = request.send().await.map_err(network_error)?;
        let status = response.status();
        let text = response.text().await.map_err(network_error)?;
        if !status.is_success() {
            if status == StatusCode::NOT_FOUND && error_message(&text).is_none() {
                return Err(CliError::Protocol(
                    "this hub does not support `offdesk consult` yet — update the hub".to_string(),
                ));
            }
            return Err(bot_status_error(status, &text));
        }
        let text = if text.trim().is_empty() { "null" } else { text.as_str() };
        serde_json::from_str(text)
            .map_err(|error| CliError::Protocol(format!("unexpected hub response: {error}")))
    }

    /// `call` for routes that answer with no body (204, 202).
    pub async fn call_empty(
        &self,
        method: reqwest::Method,
        path: &str,
        body: Option<&serde_json::Value>,
    ) -> Result<(), CliError> {
        let mut request = self.http.request(method, self.url(path));
        if let Some(body) = body {
            request = request.json(body);
        }
        let response = request.send().await.map_err(network_error)?;
        if response.status().is_success() {
            Ok(())
        } else {
            Err(status_error(response.status(), response).await)
        }
    }

    pub async fn delete_machine(&self, machine_id: &str) -> Result<(), CliError> {
        let response = self
            .http
            .delete(self.url(&format!("/machines/{machine_id}")))
            .send()
            .await
            .map_err(network_error)?;
        if response.status().is_success() {
            Ok(())
        } else {
            Err(status_error(response.status(), response).await)
        }
    }

    pub async fn delete_terminal(
        &self,
        machine_id: &str,
        terminal_id: &str,
    ) -> Result<(), CliError> {
        let response = self
            .http
            .delete(self.url(&format!("/machines/{machine_id}/terminals/{terminal_id}")))
            .query(&[("device_id", &self.device_id)])
            .send()
            .await
            .map_err(network_error)?;
        if response.status().is_success() {
            Ok(())
        } else {
            Err(status_error(response.status(), response).await)
        }
    }
}

fn network_error(error: reqwest::Error) -> CliError {
    CliError::Network(format!("request to hub failed: {error}"))
}

async fn parse_json<T: DeserializeOwned>(response: Response) -> Result<T, CliError> {
    if response.status().is_success() {
        return response
            .json::<T>()
            .await
            .map_err(|error| CliError::Protocol(format!("invalid JSON from hub: {error}")));
    }
    Err(status_error(response.status(), response).await)
}

/// The hub's 409 `{"code":"user_in_control"}` refusal of an agent command.
fn user_in_control_error(status: StatusCode, body: &str) -> Option<CliError> {
    if status != StatusCode::CONFLICT {
        return None;
    }
    let value: serde_json::Value = serde_json::from_str(body).ok()?;
    (value.get("code")?.as_str()? == "user_in_control").then(|| CliError::UserInControl {
        browser: String::new(),
        reason: value
            .get("reason")
            .and_then(serde_json::Value::as_str)
            .map(str::to_string),
    })
}

/// The hub's 409 `{"code":"user_active","retry_after_ms":N}` refusal of a reclaim.
fn user_active_error(status: StatusCode, body: &str) -> Option<CliError> {
    if status != StatusCode::CONFLICT {
        return None;
    }
    let value: serde_json::Value = serde_json::from_str(body).ok()?;
    (value.get("code")?.as_str()? == "user_active").then(|| CliError::UserActive {
        retry_after_ms: value
            .get("retry_after_ms")
            .and_then(serde_json::Value::as_u64)
            .unwrap_or(30_000),
    })
}

/// The `error` field of a `{"error": "..."}` body.
fn error_message(body: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(body).ok()?;
    value.get("error")?.as_str().map(str::to_string)
}

async fn status_error(status: StatusCode, response: Response) -> CliError {
    let body = response.text().await.unwrap_or_default();
    plain_status_error(status, &body)
}

/// Turn a hub error from the Bot/ledger/ask routes into a one-line message that says what
/// to do next (in CLI terms, not API field names).
pub(crate) fn bot_status_error(status: StatusCode, body: &str) -> CliError {
    let message = error_message(body).unwrap_or_else(|| body.trim().to_string());
    let lower = message.to_ascii_lowercase();
    let text = match status.as_u16() {
        401 => return plain_status_error(status, body),
        400 if lower == "not a bot terminal" => {
            "not a bot terminal — run `offdesk bot adopt` first".to_string()
        }
        400 if lower.starts_with("waiting requires") => {
            "waiting needs --waiting-on \"what you are waiting for\"".to_string()
        }
        400 if lower.contains("requires a close note") => {
            "done needs --note \"what was delivered (PR/diff link)\"".to_string()
        }
        400 if lower.starts_with("canceling requires") => {
            "cancel needs --reason \"why\"".to_string()
        }
        403 if lower.starts_with("only a bot can ask") => {
            "only a Bot can ask — run `offdesk bot adopt` first, inside a Bot terminal".to_string()
        }
        403 if lower.starts_with("only the bot that owns this item") => {
            "only the owning Bot or the owner can change this item".to_string()
        }
        400 | 403 | 404 | 409 if !message.is_empty() => message,
        _ => return plain_status_error(status, body),
    };
    CliError::Usage(text)
}

fn plain_status_error(status: StatusCode, body: &str) -> CliError {
    let body = body.trim();
    match status.as_u16() {
        401 => CliError::Config(
            "token invalid/expired — create a new API token in the web UI".to_string(),
        ),
        404 if !body.is_empty() => CliError::Protocol(body.to_string()),
        _ => CliError::Protocol(format!("hub returned {status}: {body}")),
    }
}

/// Stable per-host device id for mutating operations: `cli-<hostname>`.
fn cli_device_id() -> String {
    let hostname = std::env::var("HOSTNAME")
        .ok()
        .filter(|value| !value.is_empty())
        .or_else(read_hostname_file)
        .unwrap_or_default();
    sanitize_device_id(&hostname)
}

fn read_hostname_file() -> Option<String> {
    std::fs::read_to_string("/etc/hostname")
        .ok()
        .map(|contents| contents.trim().to_string())
        .filter(|contents| !contents.is_empty())
}

/// `cli-<hostname>` with every character outside [a-zA-Z0-9-] replaced by
/// '-'; falls back to "cli" when nothing usable remains.
fn sanitize_device_id(hostname: &str) -> String {
    let sanitized: String = hostname
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' {
                c
            } else {
                '-'
            }
        })
        .collect();
    let sanitized = sanitized.trim_matches('-');
    if sanitized.is_empty() {
        "cli".to_string()
    } else {
        format!("cli-{sanitized}")
    }
}

#[cfg(test)]
mod tests {
    use super::{
        error_message, sanitize_device_id, user_active_error, user_in_control_error, CliError,
        StatusCode,
    };

    #[test]
    fn user_active_refusal_is_recognised() {
        let body = r#"{"error":"a person is using this browser right now","code":"user_active","retry_after_ms":12001}"#;
        match user_active_error(StatusCode::CONFLICT, body) {
            Some(error @ CliError::UserActive { retry_after_ms: 12001 }) => {
                assert_eq!(
                    error.to_string(),
                    "A person is using this browser right now. Try again in 13 s, or pass --force to take it anyway."
                );
            }
            _ => panic!("not recognised"),
        }
        assert!(user_active_error(StatusCode::CONFLICT, r#"{"code":"user_in_control"}"#).is_none());
        assert!(user_active_error(StatusCode::BAD_REQUEST, body).is_none());
    }

    #[test]
    fn user_in_control_refusal_is_recognised() {
        let body = r#"{"error":"a person is controlling this browser","code":"user_in_control","reason":"log in"}"#;
        match user_in_control_error(StatusCode::CONFLICT, body) {
            Some(CliError::UserInControl { reason, .. }) => {
                assert_eq!(reason.as_deref(), Some("log in"));
            }
            other => panic!("{other:?}"),
        }
        assert!(user_in_control_error(StatusCode::CONFLICT, r#"{"error":"x"}"#).is_none());
        assert!(user_in_control_error(StatusCode::UNPROCESSABLE_ENTITY, body).is_none());
    }

    #[test]
    fn error_message_reads_the_error_field() {
        assert_eq!(
            error_message(r#"{"error":"no such browser"}"#).as_deref(),
            Some("no such browser")
        );
        assert_eq!(error_message("plain text"), None);
        assert_eq!(error_message(r#"{"other":1}"#), None);
    }

    #[test]
    fn sanitize_device_id_prefixes_plain_hostnames() {
        assert_eq!(sanitize_device_id("devbox"), "cli-devbox");
    }

    #[test]
    fn sanitize_device_id_replaces_invalid_characters() {
        assert_eq!(sanitize_device_id("my host.local_1"), "cli-my-host-local-1");
    }

    #[test]
    fn sanitize_device_id_strips_leading_and_trailing_dashes() {
        assert_eq!(sanitize_device_id("-host-"), "cli-host");
    }

    #[test]
    fn sanitize_device_id_falls_back_to_cli() {
        assert_eq!(sanitize_device_id(""), "cli");
        assert_eq!(sanitize_device_id("..."), "cli");
    }
}
