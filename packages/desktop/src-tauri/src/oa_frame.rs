//! Serves Open Artifacts editors (slides, sheets, whiteboard…) to the paired
//! iOS app.
//!
//! The app's page frames an editor. On iOS the navigation guard
//! (`mobile_shell`) sees frames too, so an editor can't be framed from the
//! Hub's address, and that would leave the encrypted connection anyway. Here it
//! gets an address of its own, `offdesk-oa://<artifact>/oa/<type>/<id>/…`, and
//! each file is read from the Hub over the encrypted connection.
//!
//! Every artifact is its own origin, apart from the app's (`tauri://localhost`):
//! an editor and what it draws can use storage and reach their own frames, but
//! not the app's page, where the key every command needs is. Tauri takes a
//! custom scheme for a local page, so that key is the only thing in the way:
//! the page framing an editor must never let it navigate the top window
//! (`allow-top-navigation`), where Tauri would hand it the key.

use std::{collections::HashMap, path::PathBuf, sync::Mutex};

use offdesk_secure::messages::Response;
use tauri::{
    http::{self, header, Method, StatusCode, Uri},
    AppHandle, Manager, Runtime, UriSchemeContext, UriSchemeResponder,
};
use tokio::sync::Semaphore;

pub const SCHEME: &str = "offdesk-oa";
/// The Hub answers 16 requests of a device at a time, the app's own included.
const PARALLEL: usize = 6;

pub struct OaFrames {
    /// By host: the artifacts the app has opened.
    open: Mutex<HashMap<String, Artifact>>,
    slots: Semaphore,
}

impl Default for OaFrames {
    fn default() -> Self {
        Self {
            open: Mutex::default(),
            slots: Semaphore::new(PARALLEL),
        }
    }
}

#[derive(Clone)]
struct Artifact {
    /// `/oa/<type>/<id>/`
    base: String,
    /// The Hub's token for this artifact's files. A browser gets it as a
    /// cookie, which a custom scheme has none of.
    token: String,
}

fn plain(value: &str, extra: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || extra.contains(c))
}

/// `oa_12ab` → (`oa-12ab`, its artifact)
fn artifact(kind: &str, id: &str, token: &str) -> Result<(String, Artifact), String> {
    let token_ok = !token.is_empty()
        && token
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c));
    if !plain(kind, "-") || !plain(id, "_") || !token_ok {
        return Err("Invalid artifact".into());
    }
    Ok((
        id.replace('_', "-"),
        Artifact {
            base: format!("/oa/{kind}/{id}/"),
            token: token.to_string(),
        },
    ))
}

/// The Hub path of a framed page's request, or why there is none.
fn hub_path(
    open: &HashMap<String, Artifact>,
    method: &Method,
    uri: &Uri,
) -> Result<String, StatusCode> {
    if method != Method::GET {
        return Err(StatusCode::METHOD_NOT_ALLOWED);
    }
    let artifact = uri
        .host()
        .and_then(|host| open.get(host))
        .ok_or(StatusCode::FORBIDDEN)?;
    let path = uri.path();
    let decoded = percent_encoding::percent_decode_str(path)
        .decode_utf8()
        .map_err(|_| StatusCode::BAD_REQUEST)?;
    if decoded.contains('\\') || decoded.split('/').any(|part| part == "..") {
        return Err(StatusCode::BAD_REQUEST);
    }
    if path.starts_with(&artifact.base) {
        // The page's own query is for its script; the Hub only needs the token.
        Ok(format!("{path}?oa_t={}", artifact.token))
    } else if path.starts_with("/_blob/") {
        // How the artifact formats write an upload: from the root of its origin.
        Ok(format!("{}{}?oa_t={}", artifact.base, &path[1..], artifact.token))
    } else if path.starts_with("/oa-assets/") {
        Ok(path.to_string())
    } else {
        Err(StatusCode::NOT_FOUND)
    }
}

/// Where an editor's built file is kept on the phone: `assets/` names carry a
/// hash of the content. By Hub, so none can hand its files to another's pages.
fn kept_name(path: &str) -> Option<String> {
    let mut parts = path.split('?').next()?.strip_prefix("/oa/")?.splitn(3, '/');
    let (kind, _id, file) = (parts.next()?, parts.next()?, parts.next()?);
    let file = file.strip_prefix("assets/")?;
    let safe = !file.is_empty()
        && !file.starts_with('.')
        && file
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c));
    safe.then(|| format!("{kind}/{file}"))
}

fn kept_file<R: Runtime>(app: &AppHandle<R>, path: &str) -> Option<PathBuf> {
    let name = kept_name(path)?;
    let hub = crate::secure::hub_key(app)?;
    if hub.is_empty()
        || !hub
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_".contains(c))
    {
        return None;
    }
    let dir = app.path().app_cache_dir().ok()?;
    Some(dir.join("open-artifacts").join(hub).join(name))
}

fn mime_of(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("") {
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "wasm" => "application/wasm",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        _ => "application/octet-stream",
    }
}

struct File {
    status: u16,
    mime: String,
    data: Vec<u8>,
}

async fn read<R: Runtime>(app: &AppHandle<R>, path: &str) -> Result<File, String> {
    let kept = kept_file(app, path);
    if let Some(file) = &kept {
        if let Ok(data) = tokio::fs::read(file).await {
            return Ok(File {
                status: 200,
                mime: mime_of(&file.to_string_lossy()).into(),
                data,
            });
        }
    }
    let frames = app.state::<OaFrames>();
    let _slot = frames.slots.acquire().await.map_err(|e| e.to_string())?;
    let file = match crate::secure::hub_get(app, path.to_string()).await? {
        Response::HttpBinary {
            status,
            content_type,
            data,
            ..
        } => File {
            status,
            mime: content_type,
            data,
        },
        // Without a content type: a Hub that doesn't send editors this way.
        Response::Http { status, body, .. } if status != 200 => File {
            status,
            mime: "text/plain; charset=utf-8".into(),
            data: body.into_bytes(),
        },
        _ => return Err("Unexpected answer from the Hub".into()),
    };
    if let (200, Some(target)) = (file.status, kept) {
        keep(&target, &file.data).await;
    }
    Ok(file)
}

/// Best effort: without it the file is read from the Hub again.
async fn keep(target: &std::path::Path, data: &[u8]) {
    let Some(dir) = target.parent() else { return };
    let partial = dir.join(format!(".{}", uuid_like()));
    if tokio::fs::create_dir_all(dir).await.is_ok()
        && tokio::fs::write(&partial, data).await.is_ok()
        && tokio::fs::rename(&partial, target).await.is_ok()
    {
        return;
    }
    let _ = tokio::fs::remove_file(&partial).await;
}

fn uuid_like() -> String {
    let mut bytes = [0u8; 12];
    let _ = getrandom::fill(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn respond(status: u16, mime: &str, shared: bool, data: Vec<u8>) -> http::Response<Vec<u8>> {
    let mut response = http::Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, mime)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    if shared {
        // The app's page imports the docs and sheets engine from here.
        response = response.header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*");
    }
    response.body(data).unwrap_or_else(|_| {
        let mut failed = http::Response::new(Vec::new());
        *failed.status_mut() = StatusCode::BAD_GATEWAY;
        failed
    })
}

pub fn protocol<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: http::Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let app = ctx.app_handle().clone();
    let target = if ctx.webview_label() == "main" {
        hub_path(
            &app.state::<OaFrames>().open.lock().unwrap(),
            request.method(),
            request.uri(),
        )
    } else {
        Err(StatusCode::FORBIDDEN)
    };
    let path = match target {
        Ok(path) => path,
        Err(status) => {
            return responder.respond(respond(status.as_u16(), "text/plain", false, Vec::new()))
        }
    };
    tauri::async_runtime::spawn(async move {
        let shared = path.starts_with("/oa-assets/");
        responder.respond(match read(&app, &path).await {
            Ok(file) => respond(file.status, &file.mime, shared, file.data),
            Err(message) => respond(502, "text/plain; charset=utf-8", shared, message.into()),
        });
    });
}

/// Lets the app's page frame an artifact; answers with its address. Fails with
/// `hub_outdated` when the Hub can't send editors over the encrypted connection.
#[tauri::command]
pub async fn oa_frame_open<R: Runtime>(
    app: AppHandle<R>,
    artifact_type: String,
    id: String,
    token: String,
) -> Result<String, String> {
    if !cfg!(target_os = "ios") {
        return Err("Not used on this platform".into());
    }
    let (host, artifact) = artifact(&artifact_type, &id, &token)?;
    let index = format!("{}?oa_t={}", artifact.base, artifact.token);
    match read(&app, &index).await {
        Ok(file) if file.status == 200 => {}
        Ok(file) => return Err(format!("The editor answered {}", file.status)),
        Err(message) if message == "Invalid API request" => return Err("hub_outdated".into()),
        Err(message) => return Err(message),
    }
    app.state::<OaFrames>()
        .open
        .lock()
        .unwrap()
        .insert(host.clone(), artifact);
    Ok(format!("{SCHEME}://{host}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn opened() -> HashMap<String, Artifact> {
        HashMap::from([artifact("slides", "oa_12ab", "a.b-c_d").unwrap()])
    }

    fn get(uri: &str) -> Result<String, StatusCode> {
        hub_path(&opened(), &Method::GET, &uri.parse().unwrap())
    }

    #[test]
    fn an_open_artifact_reads_its_own_files_and_the_shared_ones() {
        assert_eq!(
            get("offdesk-oa://oa-12ab/oa/slides/oa_12ab/?open_artifacts_id=x&oa_t=other").unwrap(),
            "/oa/slides/oa_12ab/?oa_t=a.b-c_d"
        );
        assert_eq!(
            get("offdesk-oa://oa-12ab/oa/slides/oa_12ab/project/a%20b.png").unwrap(),
            "/oa/slides/oa_12ab/project/a%20b.png?oa_t=a.b-c_d"
        );
        assert_eq!(
            get("offdesk-oa://oa-12ab/_blob/9f").unwrap(),
            "/oa/slides/oa_12ab/_blob/9f?oa_t=a.b-c_d"
        );
        assert_eq!(
            get("offdesk-oa://oa-12ab/oa-assets/sheets.wasm").unwrap(),
            "/oa-assets/sheets.wasm"
        );
    }

    #[test]
    fn nothing_else_of_the_hub_is_reachable() {
        for uri in [
            "offdesk-oa://oa-12ab/api/settings",
            "offdesk-oa://oa-12ab/oa/slides/oa_other/",
            "offdesk-oa://oa-12ab/oa/slides/oa_12ab/../oa_other/",
            "offdesk-oa://oa-12ab/oa/slides/oa_12ab/%2e%2e/oa_other/",
            "offdesk-oa://oa-12ab/oa/slides/oa_12ab/..%5Cx",
            "offdesk-oa://oa-other/oa/slides/oa_other/",
        ] {
            assert!(get(uri).is_err(), "{uri}");
        }
        let post = hub_path(
            &opened(),
            &Method::POST,
            &"offdesk-oa://oa-12ab/oa/slides/oa_12ab/".parse().unwrap(),
        );
        assert_eq!(post, Err(StatusCode::METHOD_NOT_ALLOWED));
    }

    #[test]
    fn artifacts_with_odd_names_are_refused() {
        assert!(artifact("slides", "oa_1", "tok").is_ok());
        assert!(artifact("design-system", "oa_1", "tok").is_ok());
        for (kind, id, token) in [
            ("slides/..", "oa_1", "tok"),
            ("slides", "oa-1", "tok"),
            ("slides", "../x", "tok"),
            ("slides", "OA_1", "tok"),
            ("slides", "", "tok"),
            ("slides", "oa_1", "tok&x=1"),
            ("slides", "oa_1", ""),
        ] {
            assert!(artifact(kind, id, token).is_err(), "{kind} {id} {token}");
        }
    }

    #[test]
    fn only_built_editor_files_are_kept() {
        assert_eq!(
            kept_name("/oa/slides/oa_1/assets/index-AB_c.js?oa_t=t").as_deref(),
            Some("slides/index-AB_c.js")
        );
        for path in [
            "/oa/slides/oa_1/?oa_t=t",
            "/oa/slides/oa_1/project/assets/a.png?oa_t=t",
            "/oa/slides/oa_1/_blob/12?oa_t=t",
            "/oa/slides/oa_1/assets/x/y.js?oa_t=t",
            "/oa/slides/oa_1/assets/.hidden?oa_t=t",
            "/oa/slides/oa_1/assets/%2e%2e?oa_t=t",
            "/oa-assets/sheets.wasm",
        ] {
            assert_eq!(kept_name(path), None, "{path}");
        }
    }
}
