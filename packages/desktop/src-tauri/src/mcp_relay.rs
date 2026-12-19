//! Catches an MCP sign-in coming back to this device for another machine.
//!
//! Claude Code, signing in on a computer, sends the browser back to
//! `http://localhost:<port>/callback`. When the browser runs here (a phone, another
//! computer), that is this device: for a few minutes the app listens on the same port,
//! answers the browser, and hands the address to the page (`mcp-login-callback`), which
//! sends it on to the computer through the hub. Nothing else is served, and the
//! listener closes after the first callback.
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
/// session waits for, so the sheet closes); otherwise it gets a short page.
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
            if let Some(url) = serve(stream, port, done_url.as_deref()).await {
                let _ = app.emit("mcp-login-callback", CallbackEvent { port, url });
                break;
            }
        }
    });
    Ok(())
}

/// Answers one request; returns the callback address if it was one.
async fn serve(mut stream: TcpStream, port: u16, done_url: Option<&str>) -> Option<String> {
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
        (Some(_), None) => page(DONE_PAGE),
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

const DONE_PAGE: &str = r#"<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offdesk</title></head><body style="font-family:system-ui,-apple-system,sans-serif;display:flex;justify-content:center;align-items:center;min-height:90vh;margin:0;color:#262626"><div style="text-align:center;padding:24px"><h2 style="font-weight:600">已授权 · Authorized</h2><p style="color:#737373">回到 Offdesk 完成登录。<br>Return to Offdesk to finish signing in.</p></div></body></html>"#;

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
        let url = serve(stream, port, Some("offdesk-mcp-login://done")).await;
        assert_eq!(
            url,
            Some(format!("http://localhost:{port}/callback?code=abc&state=x"))
        );
        let answer = client.await.unwrap();
        assert!(answer.starts_with("HTTP/1.1 302"), "{answer}");
        assert!(answer.contains("Location: offdesk-mcp-login://done"));
    }
}
