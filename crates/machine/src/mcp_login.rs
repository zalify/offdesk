//! Signing Claude Code in to an OAuth MCP server from another device
//! (`McpServersOp::LoginStart` / `LoginFinish`).
//!
//! `claude mcp login <name> --no-browser` prints the authorization page and waits, about
//! five minutes, for the browser to come back to `http://localhost:<port>/callback` on
//! this machine. The browser is on a phone or another computer, so it comes back to
//! that device's localhost instead: the app there catches the address (it listens on
//! the same port) or the person pastes it, and `LoginFinish` brings it here, where the
//! node requests it from Claude Code's own listener. The CLI needs a terminal, so it
//! runs in a pseudo-terminal.

use std::collections::HashMap;
use std::io::Read;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use offdesk_protocol::{is_mcp_server_name, McpLoginStarted, RunAgent};
use portable_pty::{native_pty_system, Child, CommandBuilder, PtySize};

/// How long `claude mcp login` waits for the browser.
const LOGIN_WAIT: Duration = Duration::from_secs(300);
/// Until the authorization page is printed.
const START_TIMEOUT: Duration = Duration::from_secs(25);
/// From handing the callback over until Claude Code has the tokens.
const FINISH_TIMEOUT: Duration = Duration::from_secs(40);
/// What is kept of the CLI's output.
const OUTPUT_CAP: usize = 64 * 1024;

struct Session {
    name: String,
    port: u16,
    state: Option<String>,
    child: Box<dyn Child + Send + Sync>,
    output: Arc<Mutex<String>>,
    started: Instant,
}

fn sessions() -> &'static Mutex<HashMap<String, Session>> {
    static SESSIONS: OnceLock<Mutex<HashMap<String, Session>>> = OnceLock::new();
    SESSIONS.get_or_init(Default::default)
}

/// Ends sign-ins the browser never came back from.
fn reap_expired() {
    let mut map = sessions().lock().unwrap();
    map.retain(|_, s| {
        let keep = s.started.elapsed() < LOGIN_WAIT + Duration::from_secs(30);
        if !keep {
            let _ = s.child.kill();
        }
        keep
    });
}

/// `fresh` forgets the stored sign-in first (`claude mcp logout`), so an expired or
/// refused token, or one for the server's old address, is replaced.
pub async fn start(agent: RunAgent, name: &str, fresh: bool) -> Result<McpLoginStarted, String> {
    if !is_mcp_server_name(name) {
        return Err("No such server".into());
    }
    match agent {
        RunAgent::Claude => {}
        RunAgent::Codex => {
            return Err(format!(
                "Sign Codex in on the computer itself: codex mcp login {name}"
            ))
        }
        _ => return Err("Only Claude Code servers can be signed in to here".into()),
    }
    reap_expired();
    // One sign-in per server: a new one replaces the last
    {
        let mut map = sessions().lock().unwrap();
        map.retain(|_, s| {
            let same = s.name == name;
            if same {
                let _ = s.child.kill();
            }
            !same
        });
    }
    let binary = crate::headless_agent::find_binary("claude")
        .ok_or("Claude Code isn't installed on this machine")?;
    if fresh {
        // Nothing stored is fine too
        let _ = crate::mcp_servers::claude_logout(name).await;
    }
    let name_owned = name.to_string();
    let (child, output) = tokio::task::spawn_blocking(move || spawn_login(&binary, &name_owned))
        .await
        .map_err(|e| e.to_string())??;
    let mut child = child;

    let deadline = Instant::now() + START_TIMEOUT;
    let auth_url = loop {
        if let Some(url) = authorization_url(&output.lock().unwrap()) {
            break url;
        }
        if let Ok(Some(_)) = child.try_wait() {
            // Ended without a page: give its reason (already signed in, not OAuth…)
            let said = last_words(&output.lock().unwrap());
            return Err(if said.is_empty() {
                "Claude Code couldn't start signing in".into()
            } else {
                said
            });
        }
        if Instant::now() > deadline {
            let _ = child.kill();
            return Err("Claude Code didn't show an authorization page in time".into());
        }
        tokio::time::sleep(Duration::from_millis(150)).await;
    };
    let (port, state) = callback_of(&auth_url).ok_or_else(|| {
        let _ = child.kill();
        "Claude Code's authorization page has no localhost callback".to_string()
    })?;
    let login_id = uuid::Uuid::new_v4().to_string();
    sessions().lock().unwrap().insert(
        login_id.clone(),
        Session {
            name: name.to_string(),
            port,
            state,
            child,
            output,
            started: Instant::now(),
        },
    );
    Ok(McpLoginStarted {
        login_id,
        auth_url,
        port,
        expires_in: LOGIN_WAIT.as_secs(),
    })
}

/// Hands the address the browser came back to over to the waiting CLI. Returns the
/// server's name once Claude Code has its tokens.
pub async fn finish(login_id: &str, callback_url: &str) -> Result<String, String> {
    let (port, state) = {
        let map = sessions().lock().unwrap();
        let session = map
            .get(login_id)
            .ok_or("This sign-in has ended. Start it again")?;
        (session.port, session.state.clone())
    };
    let query = check_callback(callback_url, port, state.as_deref())?;
    // Claude Code's listener, on this machine. Never through a proxy.
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let target = format!("http://localhost:{port}/callback?{query}");
    let delivered = client.get(&target).send().await;
    if let Err(error) = &delivered {
        // `localhost` may not resolve to where it listens: try the IPv4 loopback
        if client
            .get(format!("http://127.0.0.1:{port}/callback?{query}"))
            .send()
            .await
            .is_err()
        {
            return Err(format!(
                "Couldn't reach Claude Code's sign-in on this machine: {error}"
            ));
        }
    }

    let deadline = Instant::now() + FINISH_TIMEOUT;
    loop {
        let done = {
            let mut map = sessions().lock().unwrap();
            let session = map.get_mut(login_id).ok_or("This sign-in has ended")?;
            match session.child.try_wait() {
                Ok(Some(status)) => Some((
                    status.success(),
                    session.output.lock().unwrap().clone(),
                    session.name.clone(),
                )),
                _ => None,
            }
        };
        if let Some((success, output, name)) = done {
            sessions().lock().unwrap().remove(login_id);
            let clean = strip_ansi(&output);
            if success && clean.contains("Authenticated") {
                return Ok(name);
            }
            let said = last_words(&output);
            return Err(if said.is_empty() {
                "Claude Code couldn't finish signing in".into()
            } else {
                said
            });
        }
        if Instant::now() > deadline {
            return Err("Claude Code didn't finish signing in in time".into());
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
}

type Spawned = (Box<dyn Child + Send + Sync>, Arc<Mutex<String>>);

fn spawn_login(binary: &str, name: &str) -> Result<Spawned, String> {
    let pty = native_pty_system()
        .openpty(PtySize {
            // Wide, so the long address isn't broken across lines
            rows: 40,
            cols: 4000,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("Couldn't open a terminal for Claude Code: {e}"))?;
    let mut cmd = CommandBuilder::new(binary);
    cmd.args(["mcp", "login", name, "--no-browser"]);
    if let Some(home) = dirs_home() {
        cmd.cwd(home);
    }
    let child = pty
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("Couldn't start Claude Code: {e}"))?;
    drop(pty.slave);
    let mut reader = pty.master.try_clone_reader().map_err(|e| e.to_string())?;
    let output = Arc::new(Mutex::new(String::new()));
    let sink = output.clone();
    let master = pty.master;
    std::thread::spawn(move || {
        // Keep the terminal open while the CLI runs
        let _master = master;
        let mut buf = [0u8; 4096];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let mut out = sink.lock().unwrap();
                    if out.len() < OUTPUT_CAP {
                        out.push_str(&String::from_utf8_lossy(&buf[..n]));
                    }
                }
            }
        }
    });
    Ok((child, output))
}

fn dirs_home() -> Option<std::path::PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(std::path::PathBuf::from)
}

/// Removes terminal escape sequences (colors, cursor moves, OSC titles).
fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '\u{1b}' {
            if c != '\r' {
                out.push(c);
            }
            continue;
        }
        match chars.next() {
            Some('[') => {
                // CSI: parameters, then a final byte in @..~
                for c in chars.by_ref() {
                    if ('@'..='~').contains(&c) {
                        break;
                    }
                }
            }
            Some(']') => {
                // OSC: until BEL or ESC \
                while let Some(c) = chars.next() {
                    if c == '\u{7}' {
                        break;
                    }
                    if c == '\u{1b}' {
                        chars.next();
                        break;
                    }
                }
            }
            _ => {}
        }
    }
    out
}

/// The authorization page in the CLI's output: the address that names a callback.
fn authorization_url(output: &str) -> Option<String> {
    let clean = strip_ansi(output);
    clean
        .split_whitespace()
        .find(|word| word.starts_with("https://") && word.contains("redirect_uri="))
        .map(str::to_string)
}

/// The port of the page's `http://localhost:<port>/callback` and its `state`.
fn callback_of(auth_url: &str) -> Option<(u16, Option<String>)> {
    let url = reqwest::Url::parse(auth_url).ok()?;
    let mut redirect = None;
    let mut state = None;
    for (key, value) in url.query_pairs() {
        match key.as_ref() {
            "redirect_uri" => redirect = Some(value.into_owned()),
            "state" => state = Some(value.into_owned()),
            _ => {}
        }
    }
    let redirect = reqwest::Url::parse(&redirect?).ok()?;
    if !is_loopback(&redirect) {
        return None;
    }
    Some((redirect.port()?, state))
}

fn is_loopback(url: &reqwest::Url) -> bool {
    url.scheme() == "http"
        && matches!(
            url.host_str(),
            Some("localhost") | Some("127.0.0.1") | Some("[::1]") | Some("::1")
        )
}

/// The query of a callback this sign-in is waiting for, or why it isn't one.
fn check_callback(callback_url: &str, port: u16, state: Option<&str>) -> Result<String, String> {
    let url = reqwest::Url::parse(callback_url.trim())
        .map_err(|_| "That isn't the address the browser came back to".to_string())?;
    if !is_loopback(&url) || url.port() != Some(port) || url.path() != "/callback" {
        return Err(format!(
            "That isn't the address this sign-in waits for (http://localhost:{port}/callback?…)"
        ));
    }
    let came_back = url
        .query_pairs()
        .find(|(k, _)| k == "state")
        .map(|(_, v)| v.into_owned());
    if let Some(expected) = state {
        if came_back.as_deref() != Some(expected) {
            return Err("That address is from another sign-in. Use the latest one".into());
        }
    }
    let has_answer = url.query_pairs().any(|(k, _)| k == "code" || k == "error");
    if !has_answer {
        return Err("That address has no sign-in code".into());
    }
    Ok(url.query().unwrap_or_default().to_string())
}

/// The CLI's last non-empty line, for an error.
fn last_words(output: &str) -> String {
    let clean = strip_ansi(output);
    let line = clean
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .last()
        .unwrap_or_default();
    // The prompt and the answer share a line: keep the answer
    let line = line
        .rsplit_once("paste the redirect URL here:")
        .map_or(line, |(_, rest)| rest.trim());
    line.chars().take(300).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAGE: &str = "https://app.zalify.com/api/auth/oauth2/authorize?response_type=code&client_id=https%3A%2F%2Fclaude.ai%2Foauth%2Fclaude-code-client-metadata&redirect_uri=http%3A%2F%2Flocalhost%3A60557%2Fcallback&state=JtbC&resource=https%3A%2F%2Fapp.zalify.com%2Fapi%2Fmcp";

    #[test]
    fn finds_the_page_in_terminal_output() {
        let out = format!(
            "\u{1b}[2K\u{1b}]0;claude\u{7}Starting authentication for \"zalify\"…\r\nVisit this URL to authorize:\r\n  \u{1b}[36m{PAGE}\u{1b}[39m\r\nWaiting for authorization… (^C to cancel)\r\n"
        );
        assert_eq!(authorization_url(&out).as_deref(), Some(PAGE));
        assert_eq!(callback_of(PAGE), Some((60557, Some("JtbC".into()))));
        assert_eq!(authorization_url("Starting authentication…"), None);
        assert_eq!(
            last_words("a\r\n\u{1b}[31mCouldn't complete authentication: timeout\u{1b}[0m\r\n\r\n"),
            "Couldn't complete authentication: timeout"
        );
        assert_eq!(
            last_words("Or paste the redirect URL here: Couldn't complete authentication for \"x\": invalid code\r\n"),
            "Couldn't complete authentication for \"x\": invalid code"
        );
    }

    #[test]
    fn takes_only_the_callback_it_waits_for() {
        let ok = "http://localhost:60557/callback?code=abc&state=JtbC&iss=https%3A%2F%2Fapp.zalify.com%2Fapi%2Fauth";
        assert_eq!(
            check_callback(ok, 60557, Some("JtbC")).unwrap(),
            "code=abc&state=JtbC&iss=https%3A%2F%2Fapp.zalify.com%2Fapi%2Fauth"
        );
        assert!(check_callback(
            "http://127.0.0.1:60557/callback?error=access_denied&state=JtbC",
            60557,
            Some("JtbC")
        )
        .is_ok());
        for bad in [
            "http://localhost:60558/callback?code=abc&state=JtbC",
            "http://evil.example:60557/callback?code=abc&state=JtbC",
            "https://localhost:60557/callback?code=abc&state=JtbC",
            "http://localhost:60557/other?code=abc&state=JtbC",
            "http://localhost:60557/callback?code=abc&state=other",
            "http://localhost:60557/callback?state=JtbC",
            "not a url",
        ] {
            assert!(check_callback(bad, 60557, Some("JtbC")).is_err(), "{bad}");
        }
    }
}
