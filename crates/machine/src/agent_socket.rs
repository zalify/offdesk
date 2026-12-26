//! The node's agent socket (docs/plans/2026-10-14-agent-runs.md, A2): coding agents'
//! hooks and reports (`offdesk hook …`, `offdesk run …`) write one JSON line
//! (`LocalAgentReport`) to a Unix socket in the config directory, readable only by this
//! user. The node finds the terminal from `$OFFDESK_TERMINAL_ID` or the tmux pane the agent runs in and passes the
//! signal to the hub. It only carries reports: nothing that comes in can control a
//! terminal, and agents never need a token.
use std::sync::Arc;
use std::time::Duration;

use offdesk_protocol::{LocalAgentReport, MachineToHub};
use tokio::sync::broadcast;

use crate::acp::AcpManager;
use crate::pty::{tmux_socket, PtyManager};

/// Longest line accepted (a question with its options fits easily).
const MAX_REPORT_BYTES: u64 = 64 * 1024;
/// A writer gets this long to send its line.
const READ_TIMEOUT: Duration = Duration::from_secs(2);

/// Sources a report may name.
const SOURCES: [&str; 2] = ["hooks", "report"];

/// Checks a report that came in: a known source, from a pane of this node's tmux
/// server (its socket is named like ours), not another tmux the person runs.
pub fn accept(report: &LocalAgentReport, our_socket: &str) -> Result<(), &'static str> {
    if !SOURCES.contains(&report.source.as_str()) {
        return Err("unknown source");
    }
    // A native-backend terminal has no tmux: its agent names the terminal it runs in
    // (`$OFFDESK_TERMINAL_ID`), and the node only takes ids of its own terminals
    if let Some(id) = &report.terminal_id {
        return if id.len() <= 64 { Ok(()) } else { Err("bad terminal id") };
    }
    if !report.tmux_pane.starts_with('%') || report.tmux_pane.len() > 16 {
        return Err("not a tmux pane");
    }
    let socket = report.tmux_socket.as_deref().ok_or("no tmux socket")?;
    let name = std::path::Path::new(socket)
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or("no tmux socket")?;
    if name != our_socket {
        return Err("another tmux server");
    }
    Ok(())
}

/// Listens on the agent socket until the node exits; each accepted report goes to
/// `signals` for whichever hub connection is up (none: it's dropped).
#[cfg(unix)]
pub fn spawn(
    pty: Arc<PtyManager>,
    acp: Option<Arc<AcpManager>>,
    signals: broadcast::Sender<MachineToHub>,
) {
    use tokio::io::AsyncReadExt;
    let path = offdesk_protocol::agent_socket_path();
    tokio::spawn(async move {
        let listener = match bind(&path) {
            Ok(listener) => listener,
            Err(error) => {
                tracing::warn!("agent socket {} unavailable: {error}", path.display());
                return;
            }
        };
        loop {
            let Ok((mut stream, _)) = listener.accept().await else {
                continue;
            };
            let pty = pty.clone();
            let acp = acp.clone();
            let signals = signals.clone();
            tokio::spawn(async move {
                let mut line = Vec::new();
                let mut limited = (&mut stream).take(MAX_REPORT_BYTES);
                let read = limited.read_to_end(&mut line);
                if tokio::time::timeout(READ_TIMEOUT, read).await.is_err() {
                    return;
                }
                handle(line, pty, acp, signals).await;
            });
        }
    });
}

/// Windows: tokio has no AF_UNIX listener there, so a thread accepts on a
/// `uds_windows` socket (Windows 10 1803+) and hands each line to the runtime.
#[cfg(windows)]
pub fn spawn(
    pty: Arc<PtyManager>,
    acp: Option<Arc<AcpManager>>,
    signals: broadcast::Sender<MachineToHub>,
) {
    use std::io::Read;
    let path = offdesk_protocol::agent_socket_path();
    let runtime = tokio::runtime::Handle::current();
    std::thread::spawn(move || {
        let listener = match bind(&path) {
            Ok(listener) => listener,
            Err(error) => {
                tracing::warn!("agent socket {} unavailable: {error}", path.display());
                return;
            }
        };
        for stream in listener.incoming() {
            let Ok(stream) = stream else {
                continue;
            };
            let pty = pty.clone();
            let acp = acp.clone();
            let signals = signals.clone();
            let runtime = runtime.clone();
            std::thread::spawn(move || {
                let _ = stream.set_read_timeout(Some(READ_TIMEOUT));
                let mut line = Vec::new();
                if (&stream).take(MAX_REPORT_BYTES).read_to_end(&mut line).is_err() {
                    return;
                }
                runtime.spawn(handle(line, pty, acp, signals));
            });
        }
    });
}

async fn handle(
    line: Vec<u8>,
    pty: Arc<PtyManager>,
    acp: Option<Arc<AcpManager>>,
    signals: broadcast::Sender<MachineToHub>,
) {
    let Ok(report) = serde_json::from_slice::<LocalAgentReport>(line.trim_ascii()) else {
        return;
    };
    if let Err(reason) = accept(&report, tmux_socket()) {
        tracing::debug!("agent report ignored: {reason}");
        return;
    }
    let pane = report.tmux_pane.clone();
    let named = report.terminal_id.clone();
    let terminal = tokio::task::spawn_blocking(move || match named {
        Some(id) => (pty.list_terminal_ids().contains(&id)
            || acp.as_ref().is_some_and(|m| m.has_terminal_or_session(&id)))
        .then_some(id),
        None => pty.terminal_for_pane(&pane),
    })
    .await;
    let Ok(Some(terminal_id)) = terminal else {
        return;
    };
    let _ = signals.send(MachineToHub::AgentSignal {
        terminal_id,
        agent: report.agent,
        source: report.source,
        signal: report.signal,
    });
}

/// Removes a socket left by a node that exited (another live node would hold it).
fn clear_stale(path: &std::path::Path) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    if std::fs::symlink_metadata(path).is_ok() {
        std::fs::remove_file(path)?;
    }
    Ok(())
}

#[cfg(unix)]
fn bind(path: &std::path::Path) -> std::io::Result<tokio::net::UnixListener> {
    use std::os::unix::fs::PermissionsExt;
    clear_stale(path)?;
    let listener = tokio::net::UnixListener::bind(path)?;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
    Ok(listener)
}

/// The socket file sits in the user's profile, whose ACL already keeps other
/// accounts out.
#[cfg(windows)]
fn bind(path: &std::path::Path) -> std::io::Result<uds_windows::UnixListener> {
    clear_stale(path)?;
    uds_windows::UnixListener::bind(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use offdesk_protocol::AgentSignal;

    fn report(pane: &str, socket: Option<&str>, source: &str) -> LocalAgentReport {
        LocalAgentReport {
            terminal_id: None,
            tmux_pane: pane.into(),
            tmux_socket: socket.map(str::to_string),
            agent: None,
            source: source.into(),
            signal: AgentSignal::Working,
        }
    }

    #[test]
    fn only_reports_from_this_nodes_tmux_are_taken() {
        let ours = "/tmp/tmux-501/offdesk";
        assert_eq!(
            accept(&report("%3", Some(ours), "hooks"), "offdesk"),
            Ok(())
        );
        assert_eq!(
            accept(&report("%3", Some(ours), "report"), "offdesk"),
            Ok(())
        );
        // Another tmux server with the same pane number
        assert_eq!(
            accept(
                &report("%3", Some("/tmp/tmux-501/default"), "hooks"),
                "offdesk"
            ),
            Err("another tmux server")
        );
        assert_eq!(
            accept(&report("%3", None, "hooks"), "offdesk"),
            Err("no tmux socket")
        );
        assert_eq!(
            accept(&report("3", Some(ours), "hooks"), "offdesk"),
            Err("not a tmux pane")
        );
        assert_eq!(
            accept(&report("%3", Some(ours), "admin"), "offdesk"),
            Err("unknown source")
        );
    }

    #[test]
    fn a_native_terminals_report_needs_no_tmux() {
        // Offdesk's native terminals have no tmux pane or socket; the agent names its terminal
        let native = LocalAgentReport { terminal_id: Some("0f3a".into()), ..report("", None, "hooks") };
        assert_eq!(accept(&native, "offdesk"), Ok(()));
        let long = LocalAgentReport { terminal_id: Some("x".repeat(65)), ..native.clone() };
        assert_eq!(accept(&long, "offdesk"), Err("bad terminal id"));
        let admin = LocalAgentReport { source: "admin".into(), ..native };
        assert_eq!(accept(&admin, "offdesk"), Err("unknown source"));
    }
}
