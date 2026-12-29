//! Node-side 1Password CLI (`op`) executor for `AgentBrowserCommand::OnePassword*`.
//!
//! Security boundaries:
//! - Resolves `op` from trusted system directories before `PATH` to resist PATH hijacking.
//! - Runs `op` with a sanitized environment: clears `OP_CONNECT_*`, `OP_ACCOUNT`,
//!   `OP_SESSION_*`, and injects `OP_SERVICE_ACCOUNT_TOKEN` ONLY into the `op` child
//!   process when provided by the Hub (never touching Bot terminal environments).
//! - Always passes `--vault <vault_id>` on `op item get` (required by 1Password Service
//!   Accounts) and enforces Hub-supplied `allowed_vaults` before revealing any item.
//! - Scrubs raw stdout buffers with `write_volatile` and stores secrets in `Secret`
//!   (redacted in `Debug`, zeroed on drop). Errors never quote `op` stdout.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use offdesk_protocol::domain::{host_of_url, registrable_domain_of_url, scheme_of_url, url_match_rank};
use offdesk_protocol::Secret;
use serde::Serialize;
use serde_json::Value;

const OP_TIMEOUT: Duration = Duration::from_secs(120);

const SETUP_HINT: &str = "Could not read from 1Password on this machine. Connect a 1Password \
Service Account token in Offdesk Settings > 1Password (recommended), or install the 1Password CLI \
(`op`) and enable \"Integrate with 1Password CLI\" in the 1Password desktop app.";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct VaultInfo {
    pub id: String,
    pub name: String,
}

/// A saved login item metadata returned to callers (NEVER contains secrets).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LoginItem {
    pub id: String,
    pub title: String,
    pub username: String,
    pub vault: String,
    pub vault_id: String,
    /// Saved website URLs for origin & scheme verification.
    #[serde(skip_serializing)]
    pub urls: Vec<String>,
    /// Registrable domains of the item's websites.
    pub domains: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SkippedLogin {
    pub title: String,
    pub vault: String,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LoginMatchReport {
    pub url: String,
    pub items: Vec<LoginItem>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub skipped: Vec<SkippedLogin>,
}

/// Decrypted credentials of one 1Password item, held strictly in memory on the Node.
pub struct Credentials {
    pub username: Option<Secret>,
    pub password: Option<Secret>,
    pub totp: Option<Secret>,
    pub urls: Vec<String>,
    pub domains: Vec<String>,
}

fn trusted_op_path() -> PathBuf {
    #[cfg(unix)]
    let candidates: &[&str] = &[
        "/usr/bin/op",
        "/usr/local/bin/op",
        "/opt/homebrew/bin/op",
        "/snap/bin/op",
    ];
    #[cfg(windows)]
    let candidates: &[&str] = &[
        r"C:\Program Files\1Password CLI\op.exe",
        r"C:\Program Files (x86)\1Password CLI\op.exe",
    ];
    #[cfg(not(any(unix, windows)))]
    let candidates: &[&str] = &[];

    for path in candidates {
        let p = Path::new(path);
        if p.is_file() {
            return p.to_path_buf();
        }
    }
    PathBuf::from("op")
}

fn scrub(mut bytes: Vec<u8>) {
    for byte in bytes.iter_mut() {
        // SAFETY: valid, exclusive mutable reference.
        unsafe { std::ptr::write_volatile(byte, 0) };
    }
}

fn urls_of(item: &Value) -> Vec<String> {
    let mut urls: Vec<String> = item["urls"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|u| u["href"].as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect();
    urls.sort();
    urls.dedup();
    urls
}

fn domains_of(urls: &[String]) -> Vec<String> {
    let mut domains: Vec<String> = urls
        .iter()
        .filter_map(|u| registrable_domain_of_url(u))
        .collect();
    domains.sort();
    domains.dedup();
    domains
}

fn vault_allowed(allowed_vaults: &[String], vault_id: &str, vault_name: &str) -> bool {
    if allowed_vaults.is_empty() {
        return true;
    }
    allowed_vaults.iter().any(|allowed| {
        let a = allowed.trim();
        !a.is_empty() && (a.eq_ignore_ascii_case(vault_id) || a.eq_ignore_ascii_case(vault_name))
    })
}

pub fn parse_vault_list(json: &str) -> Result<Vec<VaultInfo>, String> {
    let value: Value =
        serde_json::from_str(json).map_err(|_| "unexpected output from `op vault list`".to_string())?;
    let rows = value
        .as_array()
        .ok_or_else(|| "unexpected output from `op vault list`".to_string())?;
    Ok(rows
        .iter()
        .filter_map(|v| {
            Some(VaultInfo {
                id: v["id"].as_str()?.to_string(),
                name: v["name"].as_str().unwrap_or("").to_string(),
            })
        })
        .collect())
}

pub fn parse_item_list(json: &str, allowed_vaults: &[String]) -> Result<Vec<LoginItem>, String> {
    let value: Value =
        serde_json::from_str(json).map_err(|_| "unexpected output from `op item list`".to_string())?;
    let rows = value
        .as_array()
        .ok_or_else(|| "unexpected output from `op item list`".to_string())?;
    Ok(rows
        .iter()
        .filter_map(|item| {
            let id = item["id"].as_str()?.to_string();
            let vault_id = item["vault"]["id"].as_str().unwrap_or("").to_string();
            let vault_name = item["vault"]["name"].as_str().unwrap_or("").to_string();
            if !vault_allowed(allowed_vaults, &vault_id, &vault_name) {
                return None;
            }
            let urls = urls_of(item);
            let domains = domains_of(&urls);
            Some(LoginItem {
                id,
                title: item["title"].as_str().unwrap_or("").to_string(),
                username: item["additional_information"]
                    .as_str()
                    .unwrap_or("")
                    .to_string(),
                vault: vault_name,
                vault_id,
                urls,
                domains,
            })
        })
        .collect())
}

/// Match login items against `page_url`, sorted by exact host (3) > hostname (2) > eTLD+1 (1).
/// Rejects insecure `https://` -> `http://` downgrades and reports them in `skipped`.
pub fn match_logins_for_url(items: Vec<LoginItem>, page_url: &str) -> LoginMatchReport {
    let page_scheme = scheme_of_url(page_url);
    let page_host = host_of_url(page_url);

    let mut matched: Vec<(u8, LoginItem)> = Vec::new();
    let mut skipped: Vec<SkippedLogin> = Vec::new();

    for item in items {
        let best_rank = item
            .urls
            .iter()
            .map(|u| url_match_rank(u, page_url))
            .max()
            .unwrap_or(0);
        if best_rank > 0 {
            matched.push((best_rank, item));
            continue;
        }
        // Only surface a skip explanation if the item clearly targets this exact host
        // over HTTPS while the browser is currently on plaintext HTTP (prevents leaking
        // unrelated vault entries).
        if page_scheme.as_deref() == Some("http") {
            if let Some(ref ph) = page_host {
                let https_same_host = item.urls.iter().any(|u| {
                    scheme_of_url(u).as_deref() == Some("https")
                        && host_of_url(u).as_deref() == Some(ph.as_str())
                });
                if https_same_host {
                    skipped.push(SkippedLogin {
                        title: item.title,
                        vault: item.vault,
                        reason: "saved URL uses https://; refusing to fill on plaintext http://"
                            .to_string(),
                    });
                }
            }
        }
    }

    matched.sort_by(|(ra, a), (rb, b)| rb.cmp(ra).then_with(|| a.title.cmp(&b.title)));
    LoginMatchReport {
        url: page_url.to_string(),
        items: matched.into_iter().map(|(_, item)| item).collect(),
        skipped,
    }
}

pub fn parse_item_get(json: &str) -> Result<Credentials, String> {
    let item: Value =
        serde_json::from_str(json).map_err(|_| "unexpected output from `op item get`".to_string())?;
    let fields = item["fields"].as_array().cloned().unwrap_or_default();
    let find = |purpose: &str, name: &str| -> Option<Secret> {
        let by_purpose = fields
            .iter()
            .find(|f| f["purpose"].as_str() == Some(purpose));
        let field = by_purpose.or_else(|| {
            fields.iter().find(|f| {
                ["label", "id"].iter().any(|key| {
                    f[key]
                        .as_str()
                        .is_some_and(|v| v.eq_ignore_ascii_case(name))
                })
            })
        })?;
        field["value"]
            .as_str()
            .filter(|v| !v.is_empty())
            .map(Secret::new)
    };

    // `op item get --format json --reveal` includes a live `"totp"` property on OTP fields.
    let totp = fields
        .iter()
        .find(|f| {
            f["type"]
                .as_str()
                .is_some_and(|t| t.eq_ignore_ascii_case("OTP"))
        })
        .and_then(|f| f["totp"].as_str())
        .map(str::trim)
        .filter(|code| !code.is_empty() && code.chars().all(|c| c.is_ascii_alphanumeric()))
        .map(Secret::new);

    let urls = urls_of(&item);
    let domains = domains_of(&urls);
    Ok(Credentials {
        username: find("USERNAME", "username"),
        password: find("PASSWORD", "password"),
        totp,
        urls,
        domains,
    })
}

async fn run_op(args: &[&str], token: Option<&Secret>) -> Result<Vec<u8>, String> {
    let op_bin = trusted_op_path();
    let mut cmd = tokio::process::Command::new(&op_bin);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    // Strip ambient 1Password identity variables so an explicit Hub token never
    // collides with stale session or Connect variables.
    cmd.env_remove("OP_SERVICE_ACCOUNT_TOKEN")
        .env_remove("OP_CONNECT_TOKEN")
        .env_remove("OP_CONNECT_HOST")
        .env_remove("OP_ACCOUNT");
    for (k, _) in std::env::vars() {
        if k.starts_with("OP_SESSION_") {
            cmd.env_remove(k);
        }
    }
    if let Some(secret) = token {
        cmd.env("OP_SERVICE_ACCOUNT_TOKEN", secret.expose());
    }

    let child = cmd.spawn().map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            format!("1Password CLI (`op`) was not found on this machine. {SETUP_HINT}")
        } else {
            format!("could not run `op`: {error}")
        }
    })?;

    let output = tokio::time::timeout(OP_TIMEOUT, child.wait_with_output())
        .await
        .map_err(|_| {
            format!(
                "`op` did not answer within {} seconds. {SETUP_HINT}",
                OP_TIMEOUT.as_secs()
            )
        })?
        .map_err(|error| format!("could not run `op`: {error}"))?;

    if !output.status.success() {
        scrub(output.stdout);
        let stderr_line = String::from_utf8_lossy(&output.stderr)
            .lines()
            .rev()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("")
            .trim()
            .to_string();
        let detail = if stderr_line.is_empty() {
            format!("exit {}", output.status)
        } else {
            stderr_line
        };
        return Err(format!("1Password CLI failed ({detail}). {SETUP_HINT}"));
    }
    Ok(output.stdout)
}

pub async fn verify_token(token: Option<&Secret>) -> Result<Vec<VaultInfo>, String> {
    let out = run_op(&["vault", "list", "--format", "json"], token).await?;
    let text = String::from_utf8(out)
        .map_err(|_| "unexpected output from `op vault list`".to_string())?;
    parse_vault_list(&text)
}

pub async fn list_login_items(
    token: Option<&Secret>,
    allowed_vaults: &[String],
) -> Result<Vec<LoginItem>, String> {
    let out = run_op(
        &["item", "list", "--categories", "Login", "--format", "json"],
        token,
    )
    .await?;
    let text = String::from_utf8(out)
        .map_err(|_| "unexpected output from `op item list`".to_string())?;
    parse_item_list(&text, allowed_vaults)
}

/// Resolve an item by ID or exact title (enforcing `allowed_vaults`) and fetch its
/// credentials using an explicit `--vault <vault_id>` (required for Service Accounts).
pub async fn get_credentials(
    token: Option<&Secret>,
    item: &str,
    vault_hint: Option<&str>,
    allowed_vaults: &[String],
) -> Result<Credentials, String> {
    let item = item.trim();
    if item.is_empty() || item.starts_with('-') {
        return Err("--item must be a 1Password item id or exact title".to_string());
    }

    // Always resolve via `list_login_items` first so we enforce `allowed_vaults`
    // and obtain the exact `vault_id` required by 1Password Service Accounts.
    let items = list_login_items(token, allowed_vaults).await?;
    let mut matches: Vec<&LoginItem> = items
        .iter()
        .filter(|i| {
            let id_or_title = i.id == item || i.title == item;
            let vault_ok = vault_hint
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .is_none_or(|v| {
                    v.eq_ignore_ascii_case(&i.vault_id) || v.eq_ignore_ascii_case(&i.vault)
                });
            id_or_title && vault_ok
        })
        .collect();

    if matches.is_empty() {
        return Err(format!(
            "1Password login item \"{item}\" was not found in the allowed vaults"
        ));
    }
    if matches.len() > 1 {
        // Prefer exact ID match if one exists.
        if let Some(pos) = matches.iter().position(|i| i.id == item) {
            let exact = matches[pos];
            matches = vec![exact];
        } else {
            return Err(format!(
                "multiple 1Password items match \"{item}\"; pass the exact item id from `logins`"
            ));
        }
    }
    let chosen = matches[0];
    if chosen.vault_id.is_empty() {
        return Err("1Password item is missing a vault id".to_string());
    }

    let out = run_op(
        &[
            "item",
            "get",
            &chosen.id,
            "--vault",
            &chosen.vault_id,
            "--format",
            "json",
            "--reveal",
        ],
        token,
    )
    .await?;

    match String::from_utf8(out) {
        Ok(text) => {
            let parsed = parse_item_get(&text);
            scrub(text.into_bytes());
            parsed
        }
        Err(error) => {
            scrub(error.into_bytes());
            Err("unexpected output from `op item get`".to_string())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_list_filters_allowed_vaults_and_ranks_matches() {
        let raw = json!([
            {
                "id": "i1",
                "title": "GitHub Sub",
                "vault": {"id": "v-shared", "name": "Shared with Offdesk"},
                "additional_information": "bot@example.com",
                "urls": [{"href": "https://gist.github.com/"}]
            },
            {
                "id": "i2",
                "title": "GitHub Exact",
                "vault": {"id": "v-shared", "name": "Shared with Offdesk"},
                "additional_information": "exact@example.com",
                "urls": [{"href": "https://github.com/login"}]
            },
            {
                "id": "i3",
                "title": "Personal Bank",
                "vault": {"id": "v-personal", "name": "Personal"},
                "additional_information": "me",
                "urls": [{"href": "https://github.com/login"}]
            }
        ])
        .to_string();

        let items = parse_item_list(&raw, &["Shared with Offdesk".to_string()]).unwrap();
        assert_eq!(items.len(), 2);

        let report = match_logins_for_url(items.clone(), "https://github.com/session");
        assert_eq!(report.items.len(), 2);
        assert_eq!(report.items[0].id, "i2", "exact host must rank above sibling subdomain");
        assert_eq!(report.items[1].id, "i1");
        assert!(report.skipped.is_empty());

        // Plaintext HTTP must never match HTTPS saved credentials, and reports skip reason.
        let http_report = match_logins_for_url(items, "http://github.com/login");
        assert!(http_report.items.is_empty());
        assert_eq!(http_report.skipped.len(), 1);
        assert_eq!(http_report.skipped[0].title, "GitHub Exact");
    }

    #[test]
    fn parses_username_password_and_live_totp() {
        let raw = json!({
            "urls": [{"href": "https://github.com/login"}],
            "fields": [
                {"id": "username", "purpose": "USERNAME", "value": "alice"},
                {"id": "password", "purpose": "PASSWORD", "value": "s3cret!"},
                {"id": "otp_1", "type": "OTP", "value": "otpauth://totp/...", "totp": "482910"}
            ]
        })
        .to_string();
        let creds = parse_item_get(&raw).unwrap();
        assert_eq!(creds.username.unwrap().expose(), "alice");
        assert_eq!(creds.password.unwrap().expose(), "s3cret!");
        assert_eq!(creds.totp.unwrap().expose(), "482910");
        assert_eq!(creds.urls, vec!["https://github.com/login"]);
        assert_eq!(creds.domains, vec!["github.com"]);
    }

    #[test]
    fn parse_errors_never_quote_secrets() {
        let err = parse_item_get("{\"password\":\"hunter2\" broken").err().unwrap();
        assert!(!err.contains("hunter2"), "{err}");
    }
}
