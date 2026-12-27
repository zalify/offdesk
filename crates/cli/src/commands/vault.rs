use std::io::{IsTerminal, Read, Write};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::client::HubClient;
use crate::commands::terminal_bots::parse_item_key;
use crate::commands::{json_pretty, out_line};
use crate::resolve::{resolve_prefix, short_id};
use crate::CliError;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultSecretSummary {
    pub id: String,
    pub name: String,
    pub category: String,
    pub project_group: String,
    pub env_var: Option<String>,
    pub username: Option<String>,
    pub masked_preview: String,
    pub notes: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Serialize)]
pub struct CreateVaultPayload<'a> {
    pub name: &'a str,
    pub category: &'a str,
    pub project_group: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub env_var: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub username: Option<&'a str>,
    pub secret_value: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<&'a str>,
}

pub async fn list(
    client: &HubClient,
    project: Option<&str>,
    json: bool,
) -> Result<(), CliError> {
    let rows = client.list_vault(project).await?;
    if json {
        out_line(&json_pretty(&rows)?);
        return Ok(());
    }
    if rows.is_empty() {
        out_line("no vault secrets");
        return Ok(());
    }
    out_line(&format!(
        "{:<10} {:<10} {:<14} {:<18} {:<16} {}",
        "ID", "CATEGORY", "SCOPE", "ENV_VAR", "PREVIEW", "NAME"
    ));
    for r in rows {
        out_line(&format!(
            "{:<10} {:<10} {:<14} {:<18} {:<16} {}",
            short_id(&r.id),
            r.category,
            r.project_group,
            r.env_var.as_deref().unwrap_or("-"),
            r.masked_preview,
            r.name
        ));
    }
    Ok(())
}

/// Obtain the secret when `--value` was not given. On a terminal the hidden
/// reader is used (it returns one line, line ending already stripped); otherwise
/// all of stdin is read. Both readers are injected so this is testable without a TTY.
fn read_secret(
    is_terminal: bool,
    name: &str,
    hidden: impl FnOnce() -> std::io::Result<String>,
    piped: impl FnOnce() -> std::io::Result<String>,
) -> Result<String, CliError> {
    let value = if is_terminal {
        let v = hidden()
            .map_err(|e| CliError::Usage(format!("failed to read secret for {name}: {e}")))?;
        v.trim_end_matches(&['\r', '\n'][..]).to_string()
    } else {
        let v = piped()
            .map_err(|e| CliError::Usage(format!("failed to read secret from stdin: {e}")))?;
        v.trim_end_matches(&['\r', '\n'][..]).to_string()
    };
    if value.is_empty() {
        return Err(CliError::Usage("secret value must not be empty".to_string()));
    }
    Ok(value)
}

#[allow(clippy::too_many_arguments)]
pub async fn set(
    client: &HubClient,
    name: &str,
    value_arg: Option<String>,
    category: &str,
    project: &str,
    env_var: Option<&str>,
    username: Option<&str>,
    notes: Option<&str>,
    json: bool,
) -> Result<(), CliError> {
    let secret_value = match value_arg {
        Some(v) => v,
        None => read_secret(
            std::io::stdin().is_terminal(),
            name,
            || {
                // Prompt on stderr so stdout stays clean for --json consumers.
                let mut err = std::io::stderr();
                let _ = write!(err, "Secret value for {name} (input hidden): ");
                let _ = err.flush();
                // rpassword ends the line itself once the value is read.
                rpassword::read_password()
            },
            || {
                let mut buf = String::new();
                std::io::stdin().read_to_string(&mut buf)?;
                Ok(buf)
            },
        )?,
    };
    if secret_value.is_empty() {
        return Err(CliError::Usage("secret value must not be empty".to_string()));
    }
    let created = client
        .create_vault(&CreateVaultPayload {
            name,
            category,
            project_group: project,
            env_var,
            username,
            secret_value: &secret_value,
            notes,
        })
        .await?;
    if json {
        out_line(&json_pretty(&created)?);
    } else {
        out_line(&format!(
            "saved vault secret {} [{}] \"{}\" ({})",
            short_id(&created.id),
            created.project_group,
            created.name,
            created.masked_preview
        ));
    }
    Ok(())
}

fn check_bot_reveal_guard(bot_session_id: Option<&str>) -> Result<(), CliError> {
    if bot_session_id.map(str::trim).is_some_and(|s| !s.is_empty()) {
        return Err(CliError::Usage(
            "Security error: `offdesk vault reveal` is blocked inside Bot/Agent sessions \
             ($OFFDESK_BOT_SESSION_ID is set). Bots may not dump raw Vault plaintext to stdout; \
             use a credentialed action or ask the owner via `offdesk vault request`."
                .to_string(),
        ));
    }
    Ok(())
}

pub async fn reveal(client: &HubClient, id_or_prefix: &str, json: bool) -> Result<(), CliError> {
    let bot_session_id = std::env::var("OFFDESK_BOT_SESSION_ID").ok();
    check_bot_reveal_guard(bot_session_id.as_deref())?;
    let all = client.list_vault(None).await?;
    let target = resolve_prefix(id_or_prefix, &all, |s| s.id.as_str())?;
    let value = client.reveal_vault(&target.id).await?;
    if json {
        out_line(&json_pretty(&serde_json::json!({
            "id": target.id,
            "name": target.name,
            "value": value,
        }))?);
    } else {
        out_line(&value);
    }
    Ok(())
}

pub async fn rm(client: &HubClient, id_or_prefix: &str) -> Result<(), CliError> {
    let all = client.list_vault(None).await?;
    let target = resolve_prefix(id_or_prefix, &all, |s| s.id.as_str())?;
    client.delete_vault(&target.id).await?;
    out_line(&format!("deleted vault secret {} \"{}\"", short_id(&target.id), target.name));
    Ok(())
}

#[derive(Debug, Clone)]
pub struct VaultRequestArgs {
    pub name: String,
    pub category: String,
    pub env_var: Option<String>,
    pub project_group: Option<String>,
    pub username: Option<String>,
    pub require_username: bool,
    pub url: Option<String>,
    pub hint: Option<String>,
    pub question: Option<String>,
    pub item: Option<String>,
    pub wait: bool,
    pub timeout_secs: u64,
    pub json: bool,
}

fn request_terminal_id() -> Result<String, CliError> {
    std::env::var("OFFDESK_TERMINAL_ID")
        .or_else(|_| std::env::var("OFFDESK_SESSION"))
        .ok()
        .map(|id| id.trim().to_string())
        .filter(|id| !id.is_empty())
        .ok_or_else(|| {
            CliError::Usage(
                "`offdesk vault request` must run inside an Offdesk terminal ($OFFDESK_TERMINAL_ID is not set)"
                    .to_string(),
            )
        })
}

/// Build the `POST /api/bot-asks` JSON payload for `offdesk vault request`.
pub fn build_vault_request_payload(args: &VaultRequestArgs) -> Result<Value, CliError> {
    let name = args.name.trim();
    if name.is_empty() {
        return Err(CliError::Usage("name must not be empty".to_string()));
    }
    let category = {
        let c = args.category.trim();
        if c.is_empty() { "api_key" } else { c }
    };

    let mut spec = serde_json::Map::new();
    spec.insert("name".to_string(), json!(name));
    spec.insert("category".to_string(), json!(category));
    spec.insert("require_username".to_string(), json!(args.require_username));

    if let Some(env) = args.env_var.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        spec.insert("env_var".to_string(), json!(env));
    }
    if let Some(pg) = args.project_group.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        spec.insert("project_group".to_string(), json!(pg));
    }
    if let Some(user) = args.username.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        spec.insert("username".to_string(), json!(user));
    }
    if let Some(url) = args.url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let lower = url.to_ascii_lowercase();
        let ok = (lower.starts_with("http://") && url.len() > "http://".len())
            || (lower.starts_with("https://") && url.len() > "https://".len());
        if !ok || url.chars().any(char::is_whitespace) {
            return Err(CliError::Usage(
                "url must be a valid http:// or https:// URL".to_string(),
            ));
        }
        spec.insert("url".to_string(), json!(url));
    }
    if let Some(hint) = args.hint.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        spec.insert("hint".to_string(), json!(hint));
    }

    let question = args
        .question
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| format!("请加密存入密钥「{name}」"));

    let mut payload = json!({
        "question": question,
        "options": [],
        "allow_free_text": false,
        "secret_spec": Value::Object(spec),
    });
    if let Some(item) = args.item.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        payload["item"] = json!(parse_item_key(item)?);
    }
    Ok(payload)
}

pub async fn request(client: &HubClient, args: VaultRequestArgs) -> Result<(), CliError> {
    let terminal = request_terminal_id()?;
    let payload = build_vault_request_payload(&args)?;
    let created = client.create_bot_ask(&payload, &terminal).await?;
    let ask_id = created
        .get("id")
        .and_then(Value::as_str)
        .ok_or_else(|| CliError::Protocol("missing id in bot ask response".to_string()))?
        .to_string();

    if !args.wait {
        if args.json {
            out_line(&json_pretty(&created)?);
        } else {
            let status = created.get("status").and_then(Value::as_str).unwrap_or("open");
            out_line(&format!(
                "Requested encrypted secret \"{}\" (ask {}, status: {}). The owner can submit it directly into Vault; the receipt will be delivered to this terminal.",
                args.name.trim(),
                short_id(&ask_id),
                status
            ));
        }
        return Ok(());
    }

    let poll_interval = Duration::from_secs(2);
    let deadline = Instant::now() + Duration::from_secs(args.timeout_secs);
    let mut current = created;
    loop {
        let status = current.get("status").and_then(Value::as_str).unwrap_or("open");
        match status {
            "open" => {
                let now = Instant::now();
                if now >= deadline {
                    return Err(CliError::WaitTimeout);
                }
                let wait_for = (deadline - now).min(poll_interval);
                tokio::time::sleep(wait_for).await;
                current = client.get_bot_ask(&ask_id).await?;
            }
            "answered" => {
                if args.json {
                    out_line(&json_pretty(&current)?);
                } else {
                    let receipt = current
                        .get("answer_text")
                        .and_then(Value::as_str)
                        .unwrap_or("Secret saved to Vault.");
                    out_line(receipt);
                }
                return Ok(());
            }
            "skipped" => {
                if args.json {
                    out_line(&json_pretty(&current)?);
                }
                return Err(CliError::Protocol(format!(
                    "secret request {} was skipped by the owner",
                    short_id(&ask_id)
                )));
            }
            other => {
                if args.json {
                    out_line(&json_pretty(&current)?);
                }
                return Err(CliError::Protocol(format!(
                    "secret request {} closed with status '{other}'",
                    short_id(&ask_id)
                )));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn never() -> std::io::Result<String> {
        panic!("reader must not be called")
    }

    #[test]
    fn piped_input_keeps_trailing_newline_trim() {
        let v = read_secret(false, "N", never, || Ok("s3cret\r\n\n".to_string())).unwrap();
        assert_eq!(v, "s3cret");
    }

    #[test]
    fn piped_input_preserves_inner_and_leading_whitespace() {
        let v = read_secret(false, "N", never, || Ok(" a b \n".to_string())).unwrap();
        assert_eq!(v, " a b ");
    }

    #[test]
    fn terminal_uses_hidden_reader_and_strips_newline() {
        let v = read_secret(true, "N", || Ok("tty-secret\n".to_string()), never).unwrap();
        assert_eq!(v, "tty-secret");
    }

    #[test]
    fn empty_input_is_rejected_on_both_paths() {
        assert!(matches!(
            read_secret(true, "N", || Ok(String::new()), never),
            Err(CliError::Usage(m)) if m.contains("empty")
        ));
        assert!(matches!(
            read_secret(false, "N", never, || Ok("\n".to_string())),
            Err(CliError::Usage(m)) if m.contains("empty")
        ));
    }

    #[test]
    fn reader_error_is_a_usage_error() {
        let err = std::io::Error::new(std::io::ErrorKind::Other, "boom");
        assert!(matches!(
            read_secret(true, "N", || Err(err), never),
            Err(CliError::Usage(m)) if m.contains("boom")
        ));
    }

    #[test]
    fn vault_request_payload_builds_spec_and_defaults_question() {
        let args = VaultRequestArgs {
            name: "OpenAI Prod Key".to_string(),
            category: "api_key".to_string(),
            env_var: Some("OPENAI_API_KEY".to_string()),
            project_group: Some("webmux".to_string()),
            username: Some("ops@example.com".to_string()),
            require_username: true,
            url: Some("https://platform.openai.com/api-keys".to_string()),
            hint: Some("Use a scoped project key".to_string()),
            question: None,
            item: Some("ODK-623".to_string()),
            wait: false,
            timeout_secs: 600,
            json: false,
        };
        let payload = build_vault_request_payload(&args).unwrap();
        assert_eq!(payload["question"], "请加密存入密钥「OpenAI Prod Key」");
        assert_eq!(payload["options"], json!([]));
        assert_eq!(payload["allow_free_text"], false);
        assert_eq!(payload["item"], "ODK-623");
        assert_eq!(payload["secret_spec"]["name"], "OpenAI Prod Key");
        assert_eq!(payload["secret_spec"]["category"], "api_key");
        assert_eq!(payload["secret_spec"]["env_var"], "OPENAI_API_KEY");
        assert_eq!(payload["secret_spec"]["project_group"], "webmux");
        assert_eq!(payload["secret_spec"]["username"], "ops@example.com");
        assert_eq!(payload["secret_spec"]["require_username"], true);
        assert_eq!(payload["secret_spec"]["url"], "https://platform.openai.com/api-keys");
        assert_eq!(payload["secret_spec"]["hint"], "Use a scoped project key");
    }

    #[test]
    fn vault_request_payload_uses_custom_question_and_rejects_bad_url_or_name() {
        let base = VaultRequestArgs {
            name: "DB Password".to_string(),
            category: "password".to_string(),
            env_var: None,
            project_group: None,
            username: None,
            require_username: false,
            url: None,
            hint: None,
            question: Some("Please save staging DB password".to_string()),
            item: None,
            wait: true,
            timeout_secs: 120,
            json: true,
        };
        let payload = build_vault_request_payload(&base).unwrap();
        assert_eq!(payload["question"], "Please save staging DB password");
        assert!(payload.get("item").is_none());
        assert!(payload["secret_spec"].get("env_var").is_none());
        assert!(payload["secret_spec"].get("url").is_none());

        let mut bad_url = base.clone();
        bad_url.url = Some("javascript:alert(1)".to_string());
        assert!(matches!(
            build_vault_request_payload(&bad_url),
            Err(CliError::Usage(m)) if m.contains("http://")
        ));

        let mut empty_name = base;
        empty_name.name = "   ".to_string();
        assert!(matches!(
            build_vault_request_payload(&empty_name),
            Err(CliError::Usage(m)) if m.contains("empty")
        ));
    }

    #[test]
    fn reveal_is_blocked_inside_bot_sessions_and_allowed_for_humans() {
        // Normal human terminal (no OFFDESK_BOT_SESSION_ID or whitespace-only) is allowed.
        assert!(check_bot_reveal_guard(None).is_ok());
        assert!(check_bot_reveal_guard(Some("")).is_ok());
        assert!(check_bot_reveal_guard(Some("   ")).is_ok());

        // Inside a Bot/Agent session, raw plaintext reveal must be blocked with a clear security error.
        let err = check_bot_reveal_guard(Some("sess-bot-123")).unwrap_err();
        match err {
            CliError::Usage(msg) => {
                assert!(msg.contains("Security error"), "unexpected error: {msg}");
                assert!(msg.contains("OFFDESK_BOT_SESSION_ID"), "unexpected error: {msg}");
                assert!(msg.contains("plaintext"), "unexpected error: {msg}");
            }
            other => panic!("expected CliError::Usage, got {other:?}"),
        }
    }
}
