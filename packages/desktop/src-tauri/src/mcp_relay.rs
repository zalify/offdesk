//! Catches an MCP sign-in coming back to this device for another machine.
//!
//! Claude Code, signing in on a computer, sends the browser back to
//! `http://localhost:<port>/callback`. When the browser runs here (a phone, another
//! computer), that is this device: for a few minutes the app listens on the same port,
//! answers the browser, and hands the address to the page (`mcp-login-callback`), which
//! sends it on to the computer through the hub. Nothing else is served, and the
//! listener closes after the first callback.
//!
//! The browser is left on a page that says how it went and has a button back to the
//! app ([`RETURN_URL`], which the app answers by just coming to the front).
//!
//! On Android the app is in the background while the browser is in front, and Android
//! freezes background apps: the connection is accepted but never answered, and the
//! browser times out. A short foreground service keeps it running while it listens
//! (`stay_awake`).
//!
//! Plain tokio: the only request is one GET line, and mobile builds don't carry axum.

use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Runtime};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

/// As long as Claude Code waits, and a little more.
const LISTEN_FOR: Duration = Duration::from_secs(330);

#[derive(Clone, Serialize)]
struct CallbackEvent {
    port: u16,
    url: String,
}

/// Listens on `localhost:<port>` until the browser comes back. `done_url`, when given,
/// is where the browser is sent afterwards (the scheme an in-app authentication
/// session waits for, so the sheet closes); otherwise it gets a page with a way back.
#[tauri::command]
pub async fn mcp_login_relay<R: Runtime>(
    app: AppHandle<R>,
    port: u16,
    done_url: Option<String>,
) -> Result<(), String> {
    if port < 1024 {
        return Err("Not a sign-in port".into());
    }
    if let Some(url) = &done_url {
        let scheme = url.split(':').next().unwrap_or_default();
        if scheme.is_empty() || matches!(scheme, "http" | "https" | "javascript" | "data") {
            return Err("Not an app address".into());
        }
    }
    let v4 = TcpListener::bind(("127.0.0.1", port))
        .await
        .map_err(|e| format!("Port {port} is in use on this device: {e}"))?;
    // Browsers try ::1 for localhost too; not every device has it
    let v6 = TcpListener::bind(("::1", port)).await.ok();
    let shell = Shell::current(&app.config().identifier);
    stay_awake(&app).await;
    tauri::async_runtime::spawn(async move {
        let deadline = tokio::time::sleep(LISTEN_FOR);
        tokio::pin!(deadline);
        loop {
            let accepted = tokio::select! {
                _ = &mut deadline => break,
                a = v4.accept() => a,
                a = async {
                    match &v6 {
                        Some(l) => l.accept().await,
                        None => std::future::pending().await,
                    }
                } => a,
            };
            let Ok((stream, _)) = accepted else { continue };
            if let Some(url) = serve(stream, port, done_url.as_deref(), &shell).await {
                let _ = app.emit("mcp-login-callback", CallbackEvent { port, url });
                break;
            }
        }
        may_sleep(&app).await;
    });
    Ok(())
}

/// Relays listening now; the foreground service runs while any is.
#[cfg(target_os = "android")]
static LISTENING: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// Keeps Android from freezing the app while a relay listens. Called while the app is
/// still on screen (before the browser opens), as Android requires. Best effort: a
/// failure leaves the relay working as long as the app isn't frozen.
async fn stay_awake<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(target_os = "android")]
    {
        use std::sync::atomic::Ordering;
        use tauri::Manager;
        use tauri_plugin_offdesk_android_keepalive::KeepAlive;
        if LISTENING.fetch_add(1, Ordering::SeqCst) == 0 {
            let app = app.clone();
            let started =
                tauri::async_runtime::spawn_blocking(move || app.state::<KeepAlive<R>>().start())
                    .await;
            if let Ok(Err(e)) = started {
                eprintln!("[mcp-relay] could not keep the app awake: {e}");
            }
        }
    }
    #[cfg(not(target_os = "android"))]
    let _ = app;
}

/// Lets the foreground service go once the last relay stops listening.
async fn may_sleep<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(target_os = "android")]
    {
        use std::sync::atomic::Ordering;
        use tauri::Manager;
        use tauri_plugin_offdesk_android_keepalive::KeepAlive;
        if LISTENING.fetch_sub(1, Ordering::SeqCst) == 1 {
            let app = app.clone();
            let _ =
                tauri::async_runtime::spawn_blocking(move || app.state::<KeepAlive<R>>().stop())
                    .await;
        }
    }
    #[cfg(not(target_os = "android"))]
    let _ = app;
}

/// Answers one request; returns the callback address if it was one.
async fn serve(
    mut stream: TcpStream,
    port: u16,
    done_url: Option<&str>,
    shell: &Shell,
) -> Option<String> {
    let mut buf = vec![0u8; 16 * 1024];
    let mut len = 0;
    // The request line is all that matters: read until the first line ends
    let read = tokio::time::timeout(Duration::from_secs(10), async {
        while len < buf.len() {
            let n = stream.read(&mut buf[len..]).await.ok()?;
            if n == 0 {
                break;
            }
            len += n;
            if buf[..len].windows(2).any(|w| w == b"\r\n") {
                break;
            }
        }
        Some(())
    })
    .await;
    if !matches!(read, Ok(Some(()))) {
        return None;
    }
    let head = String::from_utf8_lossy(&buf[..len]);
    let target = callback_target(head.lines().next().unwrap_or_default());
    let response = match (&target, done_url) {
        (Some(_), Some(done)) => format!(
            "HTTP/1.1 302 Found\r\nLocation: {done}\r\nCache-Control: no-store\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        ),
        (Some(path), None) => page(&result_page(Outcome::of(path), shell)),
        (None, _) => "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into(),
    };
    let _ = stream.write_all(response.as_bytes()).await;
    let _ = stream.shutdown().await;
    target.map(|path| format!("http://localhost:{port}{path}"))
}

/// The path and query of `GET /callback?…`, the only request answered.
fn callback_target(request_line: &str) -> Option<String> {
    let mut parts = request_line.split_whitespace();
    if parts.next()? != "GET" {
        return None;
    }
    let target = parts.next()?;
    let (path, query) = target.split_once('?')?;
    (path == "/callback" && !query.is_empty()).then(|| target.to_string())
}

fn page(body: &str) -> String {
    format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
}

/// Where the page's button goes: the app's own scheme. The app only comes to the front
/// for it (see `is_return_link`), it doesn't navigate anywhere.
pub const RETURN_URL: &str = "dev.offdesk.odk://mcp-login-done";

/// Whether a deep link is the page's way back to the app, rather than a sign-in callback.
pub fn is_return_link(url: &str) -> bool {
    url.strip_prefix("dev.offdesk.odk://mcp-login-done")
        .is_some_and(|rest| rest.is_empty() || rest.starts_with(['/', '?', '#']))
}

/// The device the page is shown on, which decides its words and how the button opens
/// the app.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Shell {
    /// Chrome only opens an app reliably through an `intent:` address naming its package.
    Android {
        package: String,
    },
    /// iPhone and iPad: the plain scheme.
    Phone,
    Desktop,
}

impl Shell {
    fn current(identifier: &str) -> Self {
        if cfg!(target_os = "android") {
            // The identifier is the applicationId; keep the address well-formed regardless
            let package: String = identifier
                .chars()
                .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_'))
                .collect();
            Shell::Android { package }
        } else if cfg!(any(target_os = "ios", mobile)) {
            Shell::Phone
        } else {
            Shell::Desktop
        }
    }

    fn return_href(&self) -> String {
        match self {
            Shell::Android { package } if !package.is_empty() => {
                let rest = RETURN_URL.trim_start_matches("dev.offdesk.odk://");
                format!("intent://{rest}#Intent;scheme=dev.offdesk.odk;package={package};end")
            }
            _ => RETURN_URL.to_string(),
        }
    }
}

/// How the sign-in went, from the callback's query: never shown back as given.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Outcome {
    Authorized,
    Denied,
    Failed,
}

impl Outcome {
    fn of(target: &str) -> Self {
        let query = target.split_once('?').map(|(_, q)| q).unwrap_or_default();
        let mut has_code = false;
        for pair in query.split('&') {
            let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
            match key {
                "error" if value == "access_denied" => return Outcome::Denied,
                "error" => return Outcome::Failed,
                "code" if !value.is_empty() => has_code = true,
                _ => {}
            }
        }
        if has_code {
            Outcome::Authorized
        } else {
            Outcome::Failed
        }
    }
}

/// The page the browser is left on. Inline and self-contained: nothing is loaded from
/// elsewhere, and nothing from the request is written into it.
fn result_page(outcome: Outcome, shell: &Shell) -> String {
    let desktop = *shell == Shell::Desktop;
    let (icon, tone, title_zh, title_en, body_zh, body_en) = match outcome {
        Outcome::Authorized if desktop => (
            ICON_CHECK,
            "ok",
            "已授权",
            "Authorized",
            "Offdesk 正在完成登录。可以关闭此页，回到 Offdesk 桌面应用。",
            "Offdesk is finishing the sign-in. You can close this tab and return to the Offdesk desktop app.",
        ),
        Outcome::Authorized => (
            ICON_CHECK,
            "ok",
            "已授权",
            "Authorized",
            "回到 Offdesk 完成登录。没有自动跳转的话，点下面的按钮。",
            "Return to Offdesk to finish signing in. If it doesn't open on its own, tap the button below.",
        ),
        Outcome::Denied => (
            ICON_ALERT,
            "warn",
            "未授权",
            "Not authorized",
            "你取消了授权，登录没有完成。回到 Offdesk 可以重新登录。",
            "You declined access, so sign-in didn't finish. Return to Offdesk to try again.",
        ),
        Outcome::Failed => (
            ICON_ALERT,
            "warn",
            "登录没有完成",
            "Sign-in didn't finish",
            "授权服务返回了错误。回到 Offdesk 重新登录。",
            "The sign-in service returned an error. Return to Offdesk and try again.",
        ),
    };
    // A phone tries once by itself; a desktop browser would put up an "open app?" prompt
    let auto = if desktop { "" } else { AUTO_RETURN };
    PAGE_TEMPLATE
        .replace("{tone}", tone)
        .replace("{icon}", icon)
        .replace("{title_zh}", title_zh)
        .replace("{title_en}", title_en)
        .replace("{body_zh}", body_zh)
        .replace("{body_en}", body_en)
        .replace("{auto}", auto)
        .replace("{href}", &shell.return_href())
}

const ICON_CHECK: &str = r#"<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>"#;
const ICON_ALERT: &str = r#"<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 7v6"/><path d="M12 17h.01"/></svg>"#;
const AUTO_RETURN: &str = r#"<script>setTimeout(function(){var a=document.getElementById("back");if(a)location.href=a.href},700)</script>"#;

const PAGE_TEMPLATE: &str = r#"<!DOCTYPE html>
<html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="referrer" content="no-referrer"><title>Offdesk · {title_en}</title>
<style>
:root{--bg:#f4f4f5;--card:#fff;--fg:#18181b;--muted:#71717a;--line:#e4e4e7;--btn:#18181b;--btn-fg:#fff;--ok:#16a34a;--ok-bg:#dcfce7;--warn:#d97706;--warn-bg:#fef3c7}
@media (prefers-color-scheme:dark){:root{--bg:#09090b;--card:#18181b;--fg:#fafafa;--muted:#a1a1aa;--line:#27272a;--btn:#fafafa;--btn-fg:#18181b;--ok:#4ade80;--ok-bg:#14532d;--warn:#fbbf24;--warn-bg:#451a03}}
*{box-sizing:border-box}
html,body{margin:0;min-height:100%}
body{display:flex;align-items:center;justify-content:center;min-height:100vh;min-height:100dvh;padding:24px;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,"PingFang SC","Noto Sans CJK SC","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased}
main{width:100%;max-width:400px;padding:32px 28px 28px;background:var(--card);border:1px solid var(--line);border-radius:20px;box-shadow:0 1px 2px rgba(0,0,0,.04),0 12px 32px rgba(0,0,0,.06);text-align:center}
.brand{display:inline-flex;align-items:center;gap:8px;font-weight:600;font-size:15px;letter-spacing:-.01em}
.brand svg{width:22px;height:22px}
.badge{display:flex;align-items:center;justify-content:center;width:56px;height:56px;margin:28px auto 16px;border-radius:50%}
.ok .badge{color:var(--ok);background:var(--ok-bg)}
.warn .badge{color:var(--warn);background:var(--warn-bg)}
h1{margin:0;font-size:22px;line-height:1.3;font-weight:650;letter-spacing:-.01em}
h1 span{display:block;margin-top:2px;font-size:15px;font-weight:500;color:var(--muted)}
p{margin:16px 0 0;color:var(--muted);font-size:15px}
p+p{margin-top:6px;font-size:14px}
.btn{display:flex;align-items:center;justify-content:center;gap:6px;min-height:48px;margin-top:28px;padding:12px 20px;border-radius:12px;background:var(--btn);color:var(--btn-fg);font-size:16px;font-weight:600;text-decoration:none;-webkit-tap-highlight-color:transparent}
.btn:active{opacity:.85}
.btn:focus-visible{outline:2px solid var(--fg);outline-offset:3px}
.btn small{font-size:14px;font-weight:500;opacity:.7}
</style></head>
<body><main class="{tone}">
<div class="brand"><svg viewBox="0 0 160 160" fill="none" aria-hidden="true"><path d="M32 119H96A11 11 0 0 1 96 141H32A11 11 0 0 1 32 119Z" fill="currentColor" opacity=".5"/><path d="M96 17A43 43 0 1 1 96 103A43 43 0 1 1 96 17ZM96 41A19 19 0 1 0 96 79A19 19 0 1 0 96 41Z" fill="currentColor" fill-rule="evenodd"/></svg>Offdesk</div>
<div class="badge">{icon}</div>
<h1>{title_zh}<span>{title_en}</span></h1>
<p>{body_zh}</p>
<p lang="en">{body_en}</p>
<a class="btn" id="back" href="{href}">回到 Offdesk<small>· Return to Offdesk</small></a>
</main>{auto}</body></html>"#;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_only_the_callback() {
        assert_eq!(
            callback_target("GET /callback?code=abc&state=x HTTP/1.1").as_deref(),
            Some("/callback?code=abc&state=x")
        );
        for line in [
            "GET /favicon.ico HTTP/1.1",
            "GET /callback HTTP/1.1",
            "POST /callback?code=abc HTTP/1.1",
            "GET /callbackx?code=abc HTTP/1.1",
            "",
        ] {
            assert_eq!(callback_target(line), None, "{line}");
        }
    }

    #[tokio::test]
    async fn hands_over_the_address_and_sends_the_browser_on() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let client = tokio::spawn(async move {
            let mut s = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
            s.write_all(b"GET /callback?code=abc&state=x HTTP/1.1\r\nHost: localhost\r\n\r\n")
                .await
                .unwrap();
            let mut out = String::new();
            s.read_to_string(&mut out).await.unwrap();
            out
        });
        let (stream, _) = listener.accept().await.unwrap();
        let url = serve(
            stream,
            port,
            Some("offdesk-mcp-login://done"),
            &Shell::Phone,
        )
        .await;
        assert_eq!(
            url,
            Some(format!("http://localhost:{port}/callback?code=abc&state=x"))
        );
        let answer = client.await.unwrap();
        assert!(answer.starts_with("HTTP/1.1 302"), "{answer}");
        assert!(answer.contains("Location: offdesk-mcp-login://done"));
    }

    async fn answer_page(request: &'static [u8], shell: Shell) -> (Option<String>, String) {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let client = tokio::spawn(async move {
            let mut s = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
            s.write_all(request).await.unwrap();
            let mut out = String::new();
            s.read_to_string(&mut out).await.unwrap();
            out
        });
        let (stream, _) = listener.accept().await.unwrap();
        let url = serve(stream, port, None, &shell).await;
        (url, client.await.unwrap())
    }

    #[tokio::test]
    async fn leaves_the_browser_a_way_back_without_the_code() {
        let (url, answer) = answer_page(
            b"GET /callback?code=s3cretc0de&state=st4te9 HTTP/1.1\r\nHost: localhost\r\n\r\n",
            Shell::Android {
                package: "dev.offdesk.desktop".into(),
            },
        )
        .await;
        assert!(url.unwrap().contains("code=s3cretc0de"));
        assert!(answer.starts_with("HTTP/1.1 200"), "{answer}");
        assert!(answer.contains("Cache-Control: no-store"));
        assert!(answer.contains(
            r#"href="intent://mcp-login-done#Intent;scheme=dev.offdesk.odk;package=dev.offdesk.desktop;end""#
        ));
        assert!(answer.contains("回到 Offdesk") && answer.contains("Return to Offdesk"));
        assert!(answer.contains("已授权"));
        assert!(
            answer.contains("<script>"),
            "a phone tries the way back itself"
        );
        for leaked in ["s3cretc0de", "st4te9", "code=", "state="] {
            assert!(!answer.contains(leaked), "{leaked} in the page");
        }
        let body = answer.split("\r\n\r\n").nth(1).unwrap();
        let length: usize = answer
            .lines()
            .find_map(|l| l.strip_prefix("Content-Length: "))
            .unwrap()
            .parse()
            .unwrap();
        assert_eq!(length, body.len());
    }

    #[tokio::test]
    async fn says_when_access_was_declined() {
        let (url, answer) = answer_page(
            b"GET /callback?error=access_denied&error_description=nope%3Cb%3E&state=zz HTTP/1.1\r\n\r\n",
            Shell::Phone,
        )
        .await;
        // Still handed over: Claude Code has to hear it was declined
        assert!(url.unwrap().contains("error=access_denied"));
        assert!(answer.contains("未授权") && answer.contains("Not authorized"));
        assert!(answer.contains(&format!(r#"href="{RETURN_URL}""#)));
        assert!(!answer.contains("nope") && !answer.contains("access_denied"));
    }

    #[test]
    fn desktop_page_points_back_to_the_app_without_prompting() {
        let page = result_page(Outcome::Authorized, &Shell::Desktop);
        assert!(page.contains(&format!(r#"href="{RETURN_URL}""#)));
        assert!(page.contains("回到 Offdesk 桌面应用"));
        assert!(page.contains("回到 Offdesk<small>· Return to Offdesk"));
        assert!(!page.contains("<script>"));
        assert!(page.contains("prefers-color-scheme:dark"));
        assert!(!page.contains("http://") && !page.contains("https://"));
        for outcome in [Outcome::Authorized, Outcome::Denied, Outcome::Failed] {
            for shell in [Shell::Desktop, Shell::Phone] {
                let page = result_page(outcome, &shell);
                assert!(
                    !page.contains("{href}") && !page.contains("{title_"),
                    "{page}"
                );
            }
        }
    }

    #[test]
    fn reads_the_outcome() {
        assert_eq!(Outcome::of("/callback?code=a&state=b"), Outcome::Authorized);
        assert_eq!(
            Outcome::of("/callback?state=b&error=access_denied"),
            Outcome::Denied
        );
        assert_eq!(
            Outcome::of("/callback?error=server_error&code=a"),
            Outcome::Failed
        );
        assert_eq!(Outcome::of("/callback?code=&state=b"), Outcome::Failed);
        assert_eq!(Outcome::of("/callback?state=b"), Outcome::Failed);
    }

    #[test]
    fn knows_its_own_way_back() {
        assert!(is_return_link("dev.offdesk.odk://mcp-login-done"));
        assert!(is_return_link("dev.offdesk.odk://mcp-login-done/"));
        assert!(!is_return_link("dev.offdesk.odk:/oauth/callback?code=a"));
        assert!(!is_return_link("dev.offdesk.odk://mcp-login-donex"));
    }
}
