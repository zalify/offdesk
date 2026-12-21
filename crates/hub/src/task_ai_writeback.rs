//! Saving a local PM AI draft to its Offdesk Cloud task from the Hub (OFF-191).
//!
//! The phone used to write the draft to Cloud itself once the Hub job finished. When the
//! phone could reach the Hub but not Cloud (or went to the background, or was closed), the
//! draft never landed. Now the phone hands the Hub what the write needs when it starts the
//! job, and the Hub sends the draft to Cloud as soon as the model is done; the phone only
//! polls the job for the outcome.
//!
//! Identity: the write must be made as the person who asked for the draft. The Hub has no
//! Cloud task credential of its own that says who that is: its relay control token is not a
//! user credential, and the CLI's `[cloud]` API key in config.toml belongs to whoever ran
//! `offdesk cloud login` on that machine (on a shared Hub, often someone else, or no one).
//! So neither is used. The phone sends its own Cloud access token for this one job (the
//! same token its direct write would have used, valid for about an hour); the Hub keeps it
//! in memory only, sends it to nothing but its own configured Cloud, never logs it or
//! returns it, and drops it when the write is over. The job itself is only visible to the
//! Hub user who started it.
//!
//! Idempotence: the write sets the task's fields to the draft's values. Cloud only bumps a
//! task's `version` when its description text changes, so sending the same draft again
//! (after a lost answer) is a no-op that succeeds, while `baseVersion` still refuses (409)
//! a draft written over text someone changed meanwhile.

use std::time::Duration;

use offdesk_protocol::TaskDraftOutput;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use zeroize::Zeroizing;

/// In `GET /api/version`'s `capabilities`: this Hub saves AI drafts to Cloud itself when
/// the job is started with `cloud_write_back`.
pub const CAPABILITY: &str = "task-ai-cloud-write-back";

/// A Cloud access token handed over for one write. Its Debug output never shows it.
#[derive(Clone)]
pub struct CloudToken(Zeroizing<String>);

impl CloudToken {
    #[cfg(test)]
    pub fn new(raw: &str) -> Self {
        Self(Zeroizing::new(raw.to_string()))
    }
    fn expose(&self) -> &str {
        self.0.trim()
    }
    fn is_empty(&self) -> bool {
        self.expose().is_empty()
    }
}

impl std::fmt::Debug for CloudToken {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("CloudToken(<redacted>)")
    }
}

impl<'de> Deserialize<'de> for CloudToken {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        String::deserialize(d).map(|s| Self(Zeroizing::new(s)))
    }
}

/// What the phone sends with `POST /api/tasks/ai-draft/jobs` for the Hub to save the draft.
#[derive(Debug, Clone, Deserialize)]
pub struct CloudWriteBackRequest {
    /// The Cloud task the draft is for.
    pub task_id: String,
    /// The task's description version the draft replaces; a newer one is left alone (409).
    #[serde(default)]
    pub base_version: Option<i64>,
    /// The phone's Cloud address; must be the Hub's own (`OFFDESK_CLOUD_URL`).
    pub base_url: String,
    /// The phone's Cloud access token, for this write only.
    pub token: CloudToken,
    /// Tags, start and due dates the person set themselves; the draft only adds to them.
    #[serde(default)]
    pub base_tags: Vec<String>,
    #[serde(default)]
    pub base_start_date: Option<String>,
    #[serde(default)]
    pub base_due_date: Option<String>,
    /// The person's own words (title and notes), kept under the draft if it left them out.
    #[serde(default)]
    pub original_note: String,
    #[serde(default)]
    pub locale: Option<String>,
}

impl CloudWriteBackRequest {
    /// Why the Hub can't take this write on, or None when it can. `hub_cloud` is the Cloud
    /// the Hub is configured for: the token is never sent anywhere else.
    pub fn refusal(&self, hub_cloud: &str) -> Option<&'static str> {
        if self.task_id.trim().is_empty() {
            return Some("missing-task");
        }
        if self.token.is_empty() {
            return Some("missing-token");
        }
        if !same_cloud(&self.base_url, hub_cloud) {
            return Some("other-cloud");
        }
        None
    }
}

/// Whether two Cloud addresses name the same server (scheme, host and port).
pub fn same_cloud(a: &str, b: &str) -> bool {
    let parse = |raw: &str| url::Url::parse(raw.trim()).ok();
    match (parse(a), parse(b)) {
        (Some(a), Some(b)) => {
            a.scheme() == b.scheme()
                && a.host_str().map(str::to_ascii_lowercase)
                    == b.host_str().map(str::to_ascii_lowercase)
                && a.port_or_known_default() == b.port_or_known_default()
        }
        _ => false,
    }
}

fn collapse_newlines(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut in_break = false;
    for ch in text.chars() {
        if ch == '\n' {
            if !in_break {
                out.push(' ');
                in_break = true;
            }
        } else {
            out.push(ch);
            in_break = false;
        }
    }
    out
}

/// The task's description as the app writes it: the draft's text, its related files when
/// it doesn't mention any, and the person's own words when the draft left them out. Kept
/// in step with `buildTaskAiDraftPatch` in packages/app/lib/taskAiEnrich.ts.
pub fn draft_description(
    draft: &TaskDraftOutput,
    original_note: &str,
    locale: Option<&str>,
) -> String {
    let is_zh = locale.is_some_and(|l| l.to_ascii_lowercase().starts_with("zh"));
    let mut text = draft.description.trim().to_string();
    if !draft.related_files.is_empty()
        && !draft
            .related_files
            .iter()
            .any(|f| text.contains(f.as_str()))
    {
        text.push_str(if is_zh {
            "\n\n### 涉及文件\n"
        } else {
            "\n\n### Related Files\n"
        });
        let list: Vec<String> = draft
            .related_files
            .iter()
            .map(|f| format!("- `{f}`"))
            .collect();
        text.push_str(&list.join("\n"));
    }
    let note = original_note.trim();
    if !note.is_empty() && !text.contains(note) {
        let label = if is_zh {
            "原始输入"
        } else {
            "Original note"
        };
        text.push_str(&format!(
            "\n\n---\n> **{label}**：{}",
            collapse_newlines(note)
        ));
    }
    text
}

/// The `PUT /api/tasks` body for the draft: title and description, the person's tags plus
/// the draft's (at most 6), their own dates over the draft's, and the draft's repeat rule.
pub fn build_patch(draft: &TaskDraftOutput, req: &CloudWriteBackRequest) -> Value {
    let mut body = Map::new();
    body.insert("id".into(), Value::String(req.task_id.clone()));
    body.insert("name".into(), Value::String(draft.title.clone()));
    body.insert(
        "description".into(),
        Value::String(draft_description(
            draft,
            &req.original_note,
            req.locale.as_deref(),
        )),
    );
    let mut tags: Vec<String> = Vec::new();
    for tag in req.base_tags.iter().chain(draft.tags.iter()) {
        if !tags.contains(tag) {
            tags.push(tag.clone());
        }
    }
    tags.truncate(6);
    if !tags.is_empty() {
        body.insert("tags".into(), Value::from(tags));
    }
    let pick = |own: &Option<String>, drafted: &Option<String>| {
        own.clone()
            .filter(|s| !s.is_empty())
            .or_else(|| drafted.clone().filter(|s| !s.is_empty()))
    };
    if let Some(start) = pick(&req.base_start_date, &draft.start_date) {
        body.insert("startDate".into(), Value::String(start));
    }
    if let Some(due) = pick(&req.base_due_date, &draft.due_date) {
        body.insert("dueDate".into(), Value::String(due));
    }
    if let Some(rule) = draft
        .recurrence
        .as_deref()
        .map(str::trim)
        .filter(|r| !r.is_empty())
    {
        body.insert("recurrence".into(), Value::String(rule.to_string()));
    }
    if let Some(version) = req.base_version {
        body.insert("baseVersion".into(), Value::from(version));
    }
    Value::Object(body)
}

/// How long one attempt may take, and the waits between attempts.
#[derive(Debug, Clone)]
pub struct RetryPolicy {
    pub timeout: Duration,
    pub delays: Vec<Duration>,
}

impl Default for RetryPolicy {
    /// About 4 minutes in all: the Hub is not in a hurry, and Cloud deploys can make it
    /// answer 503 for a couple of minutes.
    fn default() -> Self {
        Self {
            timeout: Duration::from_secs(20),
            delays: [2, 5, 10, 20, 40, 60].map(Duration::from_secs).to_vec(),
        }
    }
}

/// Where a write stands, as `GET /api/tasks/ai-draft/jobs/{id}` reports it.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct WriteBackState {
    /// pending (the model is still drafting), saving, saved, conflict (the description was
    /// changed meanwhile; not overwritten), failed, skipped (no draft to save)
    pub status: &'static str,
    pub attempts: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// Cloud's HTTP status for the last refusal, so the app can tell an expired token (401).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub http_status: Option<u16>,
    /// The task's description version after the write.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<i64>,
}

impl WriteBackState {
    pub fn pending() -> Self {
        Self {
            status: "pending",
            attempts: 0,
            error: None,
            http_status: None,
            version: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Outcome {
    Saved {
        version: Option<i64>,
    },
    Conflict {
        message: String,
    },
    Failed {
        message: String,
        http_status: Option<u16>,
    },
}

impl Outcome {
    pub fn into_state(self, attempts: u32) -> WriteBackState {
        match self {
            Outcome::Saved { version } => WriteBackState {
                status: "saved",
                attempts,
                error: None,
                http_status: None,
                version,
            },
            Outcome::Conflict { message } => WriteBackState {
                status: "conflict",
                attempts,
                error: Some(message),
                http_status: Some(409),
                version: None,
            },
            Outcome::Failed {
                message,
                http_status,
            } => WriteBackState {
                status: "failed",
                attempts,
                error: Some(message),
                http_status,
                version: None,
            },
        }
    }
}

fn client() -> &'static reqwest::Client {
    static CLIENT: std::sync::LazyLock<reqwest::Client> = std::sync::LazyLock::new(|| {
        reqwest::Client::builder()
            // The token goes to this Cloud and nowhere else.
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap_or_default()
    });
    &CLIENT
}

/// Cloud's own words for a refusal (`error` or `message`), cut short; never the body.
fn refusal_message(status: u16, body: &str) -> String {
    let parsed: Option<Value> = serde_json::from_str(body).ok();
    let said = parsed
        .as_ref()
        .and_then(|v| v.get("error").or_else(|| v.get("message")))
        .and_then(Value::as_str)
        .map(|s| s.chars().take(200).collect::<String>());
    match said {
        Some(said) if !said.trim().is_empty() => format!("Cloud answered {status}: {said}"),
        _ => format!("Cloud answered {status}"),
    }
}

enum Attempt {
    Done(Outcome),
    Retry(String),
}

async fn attempt(base_url: &str, token: &CloudToken, body: &Value, timeout: Duration) -> Attempt {
    let url = format!("{}/api/tasks", base_url.trim_end_matches('/'));
    let sent = client()
        .put(&url)
        .bearer_auth(token.expose())
        .header(reqwest::header::ACCEPT, "application/json")
        .json(body)
        .timeout(timeout)
        .send()
        .await;
    let response = match sent {
        Ok(r) => r,
        Err(err) if err.is_timeout() => {
            return Attempt::Retry(format!(
                "Cloud did not answer within {}s",
                timeout.as_secs()
            ))
        }
        // reqwest's message can name the URL, never the headers.
        Err(err) => return Attempt::Retry(format!("Could not reach Cloud: {}", err.without_url())),
    };
    let status = response.status().as_u16();
    let text = response.text().await.unwrap_or_default();
    if (200..300).contains(&status) {
        let version = serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|v| v.get("version").and_then(Value::as_i64));
        return Attempt::Done(Outcome::Saved { version });
    }
    let message = refusal_message(status, &text);
    match status {
        409 => Attempt::Done(Outcome::Conflict { message }),
        408 | 429 | 500..=599 => Attempt::Retry(message),
        _ => Attempt::Done(Outcome::Failed {
            message,
            http_status: Some(status),
        }),
    }
}

/// Sends `body` to `PUT {base_url}/api/tasks` until it lands or Cloud refuses it, retrying
/// timeouts, dropped connections, 408, 429 and 5xx. `on_attempt` hears each attempt's
/// number as it starts.
pub async fn write_back(
    base_url: &str,
    token: &CloudToken,
    body: &Value,
    policy: &RetryPolicy,
    mut on_attempt: impl FnMut(u32),
) -> (Outcome, u32) {
    let mut attempts = 0u32;
    loop {
        attempts += 1;
        on_attempt(attempts);
        match attempt(base_url, token, body, policy.timeout).await {
            Attempt::Done(outcome) => return (outcome, attempts),
            Attempt::Retry(message) => {
                let Some(delay) = policy.delays.get(attempts as usize - 1) else {
                    return (
                        Outcome::Failed {
                            message,
                            http_status: None,
                        },
                        attempts,
                    );
                };
                tokio::time::sleep(*delay).await;
            }
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use axum::{extract::State, http::HeaderMap, routing::put, Json, Router};
    use std::sync::{Arc, Mutex};

    pub fn draft() -> TaskDraftOutput {
        TaskDraftOutput {
            title: "Fix the login timeout".into(),
            description: "Users are logged out after 5 minutes.".into(),
            tags: vec!["bug".into(), "auth".into()],
            start_date: None,
            due_date: Some("2026-12-24".into()),
            recurrence: Some("  ".into()),
            suggested_bot_id: None,
            suggested_bot_reason: None,
            related_files: vec!["src/auth.ts".into()],
        }
    }

    pub fn request(base_url: &str, token: &str) -> CloudWriteBackRequest {
        CloudWriteBackRequest {
            task_id: "task-1".into(),
            base_version: Some(1),
            base_url: base_url.into(),
            token: CloudToken::new(token),
            base_tags: vec!["auth".into(), "p1".into()],
            base_start_date: None,
            base_due_date: None,
            original_note: "login\nkeeps timing out".into(),
            locale: Some("zh-CN".into()),
        }
    }

    /// What the stand-in Cloud saw, and what it answers next (then 200 for the rest).
    #[derive(Default)]
    pub struct FakeCloud {
        pub seen: Vec<(String, Value)>,
        pub script: Vec<(u16, Value, Duration)>,
    }

    pub async fn serve(cloud: Arc<Mutex<FakeCloud>>) -> String {
        async fn handle(
            State(cloud): State<Arc<Mutex<FakeCloud>>>,
            headers: HeaderMap,
            Json(body): Json<Value>,
        ) -> (axum::http::StatusCode, Json<Value>) {
            let auth = headers
                .get("authorization")
                .and_then(|v| v.to_str().ok())
                .unwrap_or_default()
                .to_string();
            let (status, reply, wait) = {
                let mut c = cloud.lock().unwrap();
                c.seen.push((auth, body.clone()));
                if c.script.is_empty() {
                    (
                        200,
                        serde_json::json!({ "id": body["id"], "version": 2 }),
                        Duration::ZERO,
                    )
                } else {
                    c.script.remove(0)
                }
            };
            tokio::time::sleep(wait).await;
            (
                axum::http::StatusCode::from_u16(status).unwrap(),
                Json(reply),
            )
        }
        let app = Router::new()
            .route("/api/tasks", put(handle))
            .with_state(cloud);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        format!("http://{addr}")
    }

    pub fn fast() -> RetryPolicy {
        RetryPolicy {
            timeout: Duration::from_millis(300),
            delays: vec![Duration::ZERO; 3],
        }
    }

    #[test]
    fn the_patch_matches_what_the_app_writes() {
        let body = build_patch(&draft(), &request("https://app.offdesk.so", "t"));
        assert_eq!(body["id"], "task-1");
        assert_eq!(body["name"], "Fix the login timeout");
        assert_eq!(
            body["description"],
            "Users are logged out after 5 minutes.\n\n### 涉及文件\n- `src/auth.ts`\n\n---\n> **原始输入**：login keeps timing out"
        );
        assert_eq!(body["tags"], serde_json::json!(["auth", "p1", "bug"]));
        assert_eq!(body["dueDate"], "2026-12-24");
        assert!(body.get("startDate").is_none());
        assert!(
            body.get("recurrence").is_none(),
            "a blank repeat rule is left out"
        );
        assert_eq!(body["baseVersion"], 1);
    }

    #[test]
    fn own_dates_win_and_files_already_mentioned_are_not_repeated() {
        let mut d = draft();
        d.description = "See src/auth.ts. login\nkeeps timing out".into();
        d.start_date = Some("2026-12-22".into());
        d.recurrence = Some("FREQ=WEEKLY".into());
        let mut req = request("https://app.offdesk.so", "t");
        req.locale = Some("en".into());
        req.base_due_date = Some("2026-12-31".into());
        req.original_note = "nothing in common".into();
        let body = build_patch(&d, &req);
        assert_eq!(
            body["description"],
            "See src/auth.ts. login\nkeeps timing out\n\n---\n> **Original note**：nothing in common"
        );
        assert_eq!(body["dueDate"], "2026-12-31");
        assert_eq!(body["startDate"], "2026-12-22");
        assert_eq!(body["recurrence"], "FREQ=WEEKLY");
    }

    #[test]
    fn the_token_never_shows_in_debug_output() {
        let req = request("https://app.offdesk.so", "odk_secret_value");
        let printed = format!("{req:?}");
        assert!(!printed.contains("odk_secret_value"), "{printed}");
        assert!(printed.contains("<redacted>"));
    }

    #[test]
    fn only_the_hubs_own_cloud_gets_the_token() {
        let hub = "https://app.offdesk.so";
        assert_eq!(request("https://app.offdesk.so/", "t").refusal(hub), None);
        assert_eq!(
            request("https://APP.offdesk.so:443", "t").refusal(hub),
            None
        );
        assert_eq!(
            request("https://evil.example", "t").refusal(hub),
            Some("other-cloud")
        );
        assert_eq!(
            request("http://app.offdesk.so", "t").refusal(hub),
            Some("other-cloud")
        );
        assert_eq!(request("not a url", "t").refusal(hub), Some("other-cloud"));
        assert_eq!(request(hub, "  ").refusal(hub), Some("missing-token"));
        let mut no_task = request(hub, "t");
        no_task.task_id = " ".into();
        assert_eq!(no_task.refusal(hub), Some("missing-task"));
    }

    #[tokio::test]
    async fn saves_with_the_handed_over_token() {
        let cloud = Arc::new(Mutex::new(FakeCloud::default()));
        let url = serve(cloud.clone()).await;
        let req = request(&url, "tok-a");
        let body = build_patch(&draft(), &req);
        let (outcome, attempts) = write_back(&url, &req.token, &body, &fast(), |_| {}).await;
        assert_eq!(outcome, Outcome::Saved { version: Some(2) });
        assert_eq!(attempts, 1);
        let seen = &cloud.lock().unwrap().seen;
        assert_eq!(seen.len(), 1);
        assert_eq!(seen[0].0, "Bearer tok-a");
        assert_eq!(seen[0].1, body);
    }

    #[tokio::test]
    async fn retries_5xx_and_timeouts_then_saves_the_same_body() {
        let cloud = Arc::new(Mutex::new(FakeCloud {
            seen: vec![],
            script: vec![
                (
                    503,
                    serde_json::json!({ "error": "deploying" }),
                    Duration::ZERO,
                ),
                (200, serde_json::json!({}), Duration::from_millis(800)), // times out
            ],
        }));
        let url = serve(cloud.clone()).await;
        let req = request(&url, "tok");
        let body = build_patch(&draft(), &req);
        let mut started = vec![];
        let (outcome, attempts) =
            write_back(&url, &req.token, &body, &fast(), |n| started.push(n)).await;
        assert_eq!(outcome, Outcome::Saved { version: Some(2) });
        assert_eq!(attempts, 3);
        assert_eq!(started, vec![1, 2, 3]);
        let seen = &cloud.lock().unwrap().seen;
        assert!(
            seen.iter().all(|(_, b)| b == &body),
            "every attempt sends the same draft"
        );
    }

    #[tokio::test]
    async fn a_conflict_is_final_and_not_retried() {
        let cloud = Arc::new(Mutex::new(FakeCloud {
            seen: vec![],
            script: vec![(
                409,
                serde_json::json!({ "error": "The text changed since version 1" }),
                Duration::ZERO,
            )],
        }));
        let url = serve(cloud.clone()).await;
        let req = request(&url, "tok");
        let (outcome, attempts) = write_back(
            &url,
            &req.token,
            &build_patch(&draft(), &req),
            &fast(),
            |_| {},
        )
        .await;
        assert_eq!(
            outcome,
            Outcome::Conflict {
                message: "Cloud answered 409: The text changed since version 1".into()
            }
        );
        assert_eq!(attempts, 1);
        assert_eq!(outcome.into_state(attempts).status, "conflict");
    }

    #[tokio::test]
    async fn an_expired_token_fails_at_once_with_its_status() {
        let cloud = Arc::new(Mutex::new(FakeCloud {
            seen: vec![],
            script: vec![(
                401,
                serde_json::json!({ "error": "Unauthorized" }),
                Duration::ZERO,
            )],
        }));
        let url = serve(cloud.clone()).await;
        let req = request(&url, "tok");
        let (outcome, attempts) = write_back(
            &url,
            &req.token,
            &build_patch(&draft(), &req),
            &fast(),
            |_| {},
        )
        .await;
        assert_eq!(attempts, 1);
        let state = outcome.into_state(attempts);
        assert_eq!(state.status, "failed");
        assert_eq!(state.http_status, Some(401));
    }

    #[tokio::test]
    async fn gives_up_after_the_last_retry() {
        let cloud = Arc::new(Mutex::new(FakeCloud {
            seen: vec![],
            script: vec![(502, serde_json::json!({}), Duration::ZERO); 10],
        }));
        let url = serve(cloud.clone()).await;
        let req = request(&url, "tok");
        let (outcome, attempts) = write_back(
            &url,
            &req.token,
            &build_patch(&draft(), &req),
            &fast(),
            |_| {},
        )
        .await;
        assert_eq!(attempts, 4, "one try plus three retries");
        assert_eq!(
            outcome,
            Outcome::Failed {
                message: "Cloud answered 502".into(),
                http_status: None
            }
        );
    }
}
