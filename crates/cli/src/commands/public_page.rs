//! A page artifact shared to the web: one HTML page that stands on its own, kept on
//! Offdesk Cloud (`/api/shared-pages/<artifact id>`), the same page the app makes
//! (packages/app/lib/openArtifactPublicPage.ts).
//!
//! The Hub's own share links point at the Hub. One on someone's computer answers at
//! localhost, so nobody elsewhere can open them; Cloud keeps a copy that anyone can.
use std::collections::HashMap;
use std::sync::OnceLock;

use base64::Engine;
use regex::Regex;
use serde_json::{json, Value};

use crate::client::HubClient;
use crate::cloud;
use crate::commands::share::{expiry_text, now_ms};
use crate::commands::{json_pretty, out_line};
use crate::CliError;

/// Cloud refuses a larger page (offdesk-cloud `MAX_PAGE_BYTES`).
const MAX_PAGE_BYTES: usize = 10 * 1024 * 1024;

// Buttons of a page call `window.offdesk.sendPrompt(...)` to answer its agent. Nobody is
// there for a visitor, so the calls do nothing instead of failing.
const VISITOR_STUB: &str =
    "<script>window.offdesk=window.offdesk||{sendPrompt:function(){},notify:function(){}};</script>";

fn blob_ref() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    // As the Hub rewrites them for its own links: after a quote or `url(`
    RE.get_or_init(|| Regex::new(r#"(["'(])/_blob/([A-Za-z0-9_-]+)"#).expect("blob regex"))
}

/// The uploads a page refers to (`/_blob/<id>`), each once, in the order they appear.
pub fn blob_ids(html: &str) -> Vec<String> {
    let mut ids: Vec<String> = Vec::new();
    for found in blob_ref().captures_iter(html) {
        let id = found[2].to_string();
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    ids
}

/// The page with its uploads inside it as `data:` URLs. One that isn't in `blobs` stays as
/// it was.
pub fn inline_blobs(html: &str, blobs: &HashMap<String, String>) -> String {
    blob_ref()
        .replace_all(html, |found: &regex::Captures<'_>| {
            match blobs.get(&found[2]) {
                Some(data_url) => format!("{}{}", &found[1], data_url),
                None => found[0].to_string(),
            }
        })
        .into_owned()
}

/// Puts the stub before any script of the page.
pub fn with_visitor_stub(html: &str) -> String {
    static HEAD: OnceLock<Regex> = OnceLock::new();
    static DOCTYPE: OnceLock<Regex> = OnceLock::new();
    let head = HEAD.get_or_init(|| Regex::new(r"(?i)<head[^>]*>").expect("head regex"));
    if let Some(found) = head.find(html) {
        return format!(
            "{}{VISITOR_STUB}{}",
            &html[..found.end()],
            &html[found.end()..]
        );
    }
    let doctype =
        DOCTYPE.get_or_init(|| Regex::new(r"(?i)^\s*<!doctype[^>]*>").expect("doctype regex"));
    match doctype.find(html) {
        Some(found) => format!("{}{VISITOR_STUB}{}", found.as_str(), &html[found.end()..]),
        None => format!("{VISITOR_STUB}{html}"),
    }
}

/// Whether a link opens only on this computer or its network: localhost, a LAN or tailnet
/// address, a bare host name. The opposite of the app's `isPublicHubUrl`.
pub fn is_local_url(url: &str) -> bool {
    let Ok(parsed) = reqwest::Url::parse(url) else {
        return true;
    };
    if !matches!(parsed.scheme(), "http" | "https") {
        return true;
    }
    let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
    if !host.contains('.') || host.starts_with('[') {
        return true;
    }
    static NAMES: OnceLock<Regex> = OnceLock::new();
    static ADDRESSES: OnceLock<Regex> = OnceLock::new();
    let names = NAMES.get_or_init(|| {
        Regex::new(r"(^|\.)(localhost|local|lan|internal|home\.arpa|ts\.net)$")
            .expect("names regex")
    });
    let addresses = ADDRESSES.get_or_init(|| {
        Regex::new(r"^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.")
            .expect("addresses regex")
    });
    names.is_match(&host) || addresses.is_match(&host)
}

/// The signed-in Cloud, or None when there is no key: sharing then falls back to the Hub.
pub fn cloud_client() -> Option<cloud::Client> {
    let file = crate::config::load_config_file().ok().flatten();
    let env_url = std::env::var("OFFDESK_CLOUD_URL").ok();
    let env_token = std::env::var("OFFDESK_CLOUD_TOKEN").ok();
    let config = cloud::resolve(env_url.as_deref(), env_token.as_deref(), file.as_ref()).ok()?;
    cloud::Client::new(&config).ok()
}

fn expires_at_ms(page: &Value) -> Option<i64> {
    page.get("expiresAt")
        .and_then(Value::as_str)
        .and_then(|at| chrono::DateTime::parse_from_rfc3339(at).ok())
        .map(|at| at.timestamp_millis())
}

/// What the commands print for a page on Cloud, in the shape of a Hub share.
fn as_share(page: &Value, artifact_id: &str, missing: &[String]) -> Value {
    json!({
        "id": artifact_id,
        "url": page.get("url").cloned().unwrap_or(Value::Null),
        "kind": "open_artifact",
        "target_id": artifact_id,
        "target_title": page.get("title").cloned().unwrap_or(Value::Null),
        "mode": "snapshot",
        "on": "cloud",
        "expires_at": expires_at_ms(page),
        "updated_at": page.get("updatedAt").cloned().unwrap_or(Value::Null),
        "missing": missing,
    })
}

/// Builds the page from the Hub's files and puts it on Cloud. Sharing again replaces the
/// copy and keeps the link.
pub async fn share(
    hub: &HubClient,
    cloud: &cloud::Client,
    artifact_id: &str,
    title: &str,
    expires_days: Option<u32>,
    json_out: bool,
) -> Result<(), CliError> {
    let bytes = hub.oa_read_file(artifact_id, "project/index.html").await?;
    let html = String::from_utf8_lossy(&bytes).into_owned();
    if html.trim().is_empty() {
        return Err(CliError::Usage(
            "the page is still empty; there is nothing to share yet".to_string(),
        ));
    }
    let mut blobs = HashMap::new();
    let mut missing = Vec::new();
    for id in blob_ids(&html) {
        match hub.oa_read_blob(artifact_id, &id).await {
            Ok(Some((data, mime))) => {
                let encoded = base64::engine::general_purpose::STANDARD.encode(data);
                let mime = mime
                    .split(';')
                    .next()
                    .unwrap_or("application/octet-stream")
                    .trim()
                    .to_string();
                blobs.insert(id, format!("data:{mime};base64,{encoded}"));
            }
            _ => missing.push(id),
        }
    }
    let content = with_visitor_stub(&inline_blobs(&html, &blobs));
    if content.len() > MAX_PAGE_BYTES {
        return Err(CliError::Usage(format!(
            "the page with its pictures is {:.1} MB; Offdesk Cloud takes up to 10 MB",
            content.len() as f64 / (1024.0 * 1024.0)
        )));
    }
    let title = if title.trim().is_empty() {
        "Untitled"
    } else {
        title.trim()
    };
    // Sharing again without --expires keeps the end the link has
    let mut body = json!({ "title": title, "content": content });
    let existing = cloud.shared_page(artifact_id).await?;
    if let Some(days) = expires_days {
        body["expiresInDays"] = json!(days);
    } else if existing.is_none() {
        body["expiresInDays"] = Value::Null;
    }
    let page = cloud.share_page(artifact_id, &body).await?;
    let share = as_share(&page, artifact_id, &missing);
    if json_out {
        out_line(&json_pretty(&share)?);
        return Ok(());
    }
    for line in format_cloud_share(&share, existing.is_some(), now_ms()) {
        out_line(&line);
    }
    Ok(())
}

/// The URL alone on the first line (so agents can capture it), then what it is.
pub fn format_cloud_share(share: &Value, replaced: bool, now: i64) -> Vec<String> {
    let text = |key: &str| share.get(key).and_then(Value::as_str).unwrap_or("");
    let mut lines = vec![text("url").to_string()];
    lines.push(format!(
        "page on Offdesk Cloud · {} · {}",
        if replaced {
            "replaced with a copy as it is now"
        } else {
            "a copy as it is now"
        },
        expiry_text(share.get("expires_at").and_then(Value::as_i64), now)
    ));
    for id in share
        .get("missing")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        lines.push(format!(
            "skipped upload {}: couldn't be read",
            id.as_str().unwrap_or("?")
        ));
    }
    lines.push(format!(
        "Anyone with this link can view it. Later edits show after sharing again; turn it off with `offdesk oa unshare {}`.",
        text("target_id")
    ));
    lines
}

/// The artifact's page on Cloud, in the shape of a Hub share; None when it has none or
/// nobody is signed in.
pub async fn shared(artifact_id: &str) -> Option<Value> {
    let cloud = cloud_client()?;
    let page = cloud.shared_page(artifact_id).await.ok()??;
    Some(as_share(&page, artifact_id, &[]))
}

/// Turns the artifact's page on Cloud off. None when it had none.
pub async fn unshare(artifact_id: &str) -> Result<Option<Value>, CliError> {
    let Some(cloud) = cloud_client() else {
        return Ok(None);
    };
    let Some(page) = cloud.shared_page(artifact_id).await? else {
        return Ok(None);
    };
    cloud.unshare_page(artifact_id).await?;
    Ok(Some(as_share(&page, artifact_id, &[])))
}

/// Said on stderr after the Hub made a link that opens nowhere else.
pub fn local_link_note(url: &str, kind: &str, artifact_type: Option<&str>) -> Option<String> {
    if !is_local_url(url) {
        return None;
    }
    let way = match (kind, artifact_type) {
        ("open_artifact", Some("page")) => {
            " To share it with anyone, sign in with `offdesk cloud login` and share it again: the page is then kept on Offdesk Cloud."
        }
        ("open_artifact", _) | ("draft", _) => {
            " To share it with anyone, use the share button in the Offdesk app, which keeps a copy on Offdesk Cloud."
        }
        _ => "",
    };
    Some(format!(
        "note: this link points at this computer. It opens only on devices that can reach it, not for people elsewhere.{way}"
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uploads_are_found_once_and_put_into_the_page() {
        let html = r#"<img src="/_blob/b1"><img src='/_blob/b2'><style>.a{background:url(/_blob/b1)}</style><a href="https://x.test/_blob/no">x</a>"#;
        assert_eq!(blob_ids(html), vec!["b1".to_string(), "b2".to_string()]);
        let mut blobs = HashMap::new();
        blobs.insert("b1".to_string(), "data:image/png;base64,AAAA".to_string());
        let page = inline_blobs(html, &blobs);
        assert!(page.contains(r#"<img src="data:image/png;base64,AAAA">"#));
        assert!(page.contains("url(data:image/png;base64,AAAA)"));
        // One that couldn't be read stays, and another site's address is left alone
        assert!(page.contains("'/_blob/b2'"));
        assert!(page.contains("https://x.test/_blob/no"));
    }

    #[test]
    fn the_stub_comes_before_the_pages_scripts() {
        let page = with_visitor_stub("<!doctype html><html><HEAD lang=x><script>window.offdesk.notify(1)</script></head></html>");
        assert!(
            page.find("window.offdesk=window.offdesk||").unwrap() < page.find("notify(1)").unwrap()
        );
        assert!(page.starts_with("<!doctype html><html><HEAD lang=x><script>window.offdesk="));
        assert!(with_visitor_stub("<!DOCTYPE html><p>x</p>").starts_with("<!DOCTYPE html><script>"));
        assert!(with_visitor_stub("<p>x</p>").starts_with("<script>window.offdesk="));
    }

    #[test]
    fn local_links_are_told_from_public_ones() {
        for url in [
            "http://localhost:4317/s/t",
            "http://127.0.0.1:4317/s/t",
            "http://192.168.1.229:4317/s/t",
            "http://10.0.0.4/s/t",
            "http://172.20.1.1/s/t",
            "http://100.101.102.103:4317/s/t",
            "http://mac.local:4317/s/t",
            "https://box.tailnet.ts.net/s/t",
            "http://nas/s/t",
            "not a url",
        ] {
            assert!(is_local_url(url), "{url}");
        }
        for url in [
            "https://hub.example.com/s/t",
            "http://8.8.8.8:4317/s/t",
            "https://172.32.0.1/s/t",
        ] {
            assert!(!is_local_url(url), "{url}");
        }
    }

    #[test]
    fn the_note_says_how_to_share_with_anyone() {
        assert_eq!(
            local_link_note("https://hub.example.com/s/t", "draft", None),
            None
        );
        let page =
            local_link_note("http://localhost:4317/s/t", "open_artifact", Some("page")).unwrap();
        assert!(page.contains("offdesk cloud login"));
        let deck =
            local_link_note("http://localhost:4317/s/t", "open_artifact", Some("slides")).unwrap();
        assert!(deck.contains("share button in the Offdesk app") && !deck.contains("cloud login"));
        let db = local_link_note("http://localhost:4317/s/t", "database", None).unwrap();
        assert!(db.ends_with("elsewhere."));
    }

    #[test]
    fn a_page_on_cloud_prints_its_link_first() {
        let page = json!({ "url": "https://app.offdesk.so/s/p/tok", "title": "Home", "expiresAt": "2030-01-08T00:00:00.000Z", "updatedAt": "2030-01-01T00:00:00.000Z" });
        let share = as_share(&page, "oa_1234567890abcdef", &["b9".to_string()]);
        let now = chrono::DateTime::parse_from_rfc3339("2030-01-01T00:00:00Z")
            .unwrap()
            .timestamp_millis();
        let lines = format_cloud_share(&share, false, now);
        assert_eq!(lines[0], "https://app.offdesk.so/s/p/tok");
        assert_eq!(
            lines[1],
            "page on Offdesk Cloud · a copy as it is now · expires in 7d 0h"
        );
        assert_eq!(lines[2], "skipped upload b9: couldn't be read");
        assert!(lines[3].contains("offdesk oa unshare oa_1234567890abcdef"));
        assert_eq!(share["on"], "cloud");
        assert_eq!(share["mode"], "snapshot");
    }
}
