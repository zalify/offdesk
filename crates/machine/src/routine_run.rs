//! Headless runs of a Bot's routines (`patrol`, `tidy`, and `study`).
//!
//! The node starts `claude -p` in the Bot's directory with the prompt on stdin, waits for
//! its final answer and returns it (`MachineToHub::RoutineResult`). Nothing here touches the
//! Bot's terminal. `OFFDESK_TERMINAL_ID` / `OFFDESK_SESSION` are set to the Bot's terminal,
//! so an `offdesk` command the patrol runs acts as that Bot.
//!
//! - patrol: `--tools Read,Grep,Glob,Bash` and `--allowedTools Read Grep Glob "Bash(offdesk:*)"`
//!   with `--permission-mode dontAsk`, so anything else is denied without asking. Model
//!   `PATROL_MODEL`.
//! - tidy: `--tools ""`, no tools at all. Model `TIDY_MODEL`.
//! - study: `--tools WebSearch,WebFetch,Read,Grep,Glob` and
//!   `--allowedTools WebSearch WebFetch Read Grep Glob` (strictly read-only research, zero
//!   `Bash`, zero file writes). Model `STUDY_MODEL`.
//!
//! Both run with `--strict-mcp-config` and `--disable-slash-commands`: with `--tools` set,
//! the person's MCP tools are no longer deferred, so every schema of every server they
//! connected (claude.ai connectors included) went inline into the prompt: about 500k input
//! tokens for a tidy that answers in one line. A routine works through `offdesk` only.
//!
//! The run is killed after `RUN_TIMEOUT`; stdout is cut to `MAX_OUTPUT` bytes and a failure
//! carries the tail of stderr.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use offdesk_protocol::RoutineMode;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

pub const RUN_TIMEOUT: Duration = Duration::from_secs(10 * 60);
pub const MAX_OUTPUT: usize = 16 * 1024;
const MAX_STDERR_TAIL: usize = 2_000;
/// Patrol reads the dossier, looks around with read tools and `offdesk`, and decides what
/// needs doing: the mid-tier model, not the person's default (often Opus at high effort).
pub const PATROL_MODEL: &str = "sonnet";
/// Tidy only merges a list of notes into structured output: the fast model.
pub const TIDY_MODEL: &str = "haiku";
/// Study researches topics read-only and distills structured lessons: the mid-tier model.
pub const STUDY_MODEL: &str = "sonnet";

/// What a run needs; `binary` is the resolved `claude` (None when it isn't installed).
pub struct Run<'a> {
    pub binary: Option<&'a str>,
    pub terminal_id: &'a str,
    pub cwd: &'a str,
    pub prompt: &'a str,
    pub mode: RoutineMode,
    pub home: Option<&'a Path>,
    pub timeout: Duration,
}

/// `claude` as the routine runs it, with its own `--settings` file.
pub fn build_args(mode: RoutineMode, settings_file: &Path) -> Vec<String> {
    let mut args: Vec<String> = [
        "-p",
        "--output-format",
        "text",
        "--no-session-persistence",
        "--permission-mode",
        "dontAsk",
        "--settings",
    ]
    .into_iter()
    .map(String::from)
    .collect();
    args.push(settings_file.to_string_lossy().into_owned());
    args.extend(["--strict-mcp-config", "--disable-slash-commands", "--model"].map(String::from));
    match mode {
        RoutineMode::Patrol => {
            args.push(PATROL_MODEL.into());
            args.extend(["--tools", "Read,Grep,Glob,Bash", "--allowedTools", "Read", "Grep", "Glob", "Bash(offdesk:*)"].map(String::from));
        }
        RoutineMode::Tidy => {
            args.push(TIDY_MODEL.into());
            args.extend(["--tools", ""].map(String::from));
        }
        RoutineMode::Study => {
            args.push(STUDY_MODEL.into());
            args.extend(
                [
                    "--tools",
                    "WebSearch,WebFetch,Read,Grep,Glob",
                    "--allowedTools",
                    "WebSearch",
                    "WebFetch",
                    "Read",
                    "Grep",
                    "Glob",
                ]
                .map(String::from),
            );
        }
    }
    args
}

/// The `--settings` JSON: the person's global instruction files are left out (the prompt
/// carries the dossier, which has the owner's rules) and hooks are off, so a routine never
/// reports state for the Bot's terminal.
pub fn build_settings(home: Option<&Path>) -> serde_json::Value {
    let mut settings = serde_json::Map::new();
    if let Some(home) = home {
        settings.insert(
            "claudeMdExcludes".into(),
            serde_json::json!([
                home.join(".claude").join("CLAUDE.md").to_string_lossy(),
                home.join("AGENTS.md").to_string_lossy()
            ]),
        );
    }
    settings.insert("disableAllHooks".into(), serde_json::json!(true));
    settings.into()
}

/// At most `max` bytes of `text`, cut at a character boundary, with a note when it was cut.
fn truncate_head(text: &str, max: usize) -> String {
    if text.len() <= max {
        return text.to_string();
    }
    let mut end = max;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}\n…(output cut at {} KB)", &text[..end], max / 1024)
}

fn tail(text: &str, max: usize) -> String {
    let text = text.trim();
    if text.len() <= max {
        return text.to_string();
    }
    let mut start = text.len() - max;
    while !text.is_char_boundary(start) {
        start += 1;
    }
    format!("…{}", &text[start..])
}

/// Read a pipe to its end, keeping at most the first `keep` bytes (the rest is drained so the
/// child never blocks on a full pipe).
async fn read_capped<R: tokio::io::AsyncRead + Unpin>(mut pipe: R, keep: usize) -> Vec<u8> {
    let mut kept = Vec::new();
    let mut buf = [0u8; 8192];
    loop {
        match pipe.read(&mut buf).await {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                let room = keep.saturating_sub(kept.len());
                kept.extend_from_slice(&buf[..n.min(room)]);
            }
        }
    }
    kept
}

/// Like `read_capped`, but keeps the *last* `keep` bytes.
async fn read_tail<R: tokio::io::AsyncRead + Unpin>(mut pipe: R, keep: usize) -> Vec<u8> {
    let mut kept: Vec<u8> = Vec::new();
    let mut buf = [0u8; 8192];
    loop {
        match pipe.read(&mut buf).await {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                kept.extend_from_slice(&buf[..n]);
                if kept.len() > keep * 2 {
                    kept.drain(..kept.len() - keep);
                }
            }
        }
    }
    kept
}

/// Run one routine. Returns `(ok, output)`: the final answer, or why the run failed.
pub async fn run(run: Run<'_>) -> (bool, String) {
    let Some(binary) = run.binary else {
        return (false, "claude is not installed on this machine (routines need the Claude Code CLI)".into());
    };
    let cwd = crate::pty::resolve_cwd(run.cwd);
    let dir = std::env::temp_dir().join(format!("offdesk-routine-{}", uuid::Uuid::new_v4()));
    let outcome = run_in(&run, binary, &cwd, &dir).await;
    let _ = std::fs::remove_dir_all(&dir);
    outcome
}

async fn run_in(run: &Run<'_>, binary: &str, cwd: &str, dir: &PathBuf) -> (bool, String) {
    if let Err(error) = std::fs::create_dir_all(dir) {
        return (false, format!("could not create a temporary directory: {error}"));
    }
    let settings_file = dir.join("settings.json");
    if let Err(error) = std::fs::write(&settings_file, build_settings(run.home).to_string()) {
        return (false, format!("could not write the Claude settings: {error}"));
    }
    let mut command = crate::agent_launch::agent_command(binary);
    if let Some(path) = crate::agent_launch::augmented_user_path() {
        command.env("PATH", path);
    }
    command
        .args(build_args(run.mode, &settings_file))
        .current_dir(cwd)
        .env_remove("CLAUDECODE")
        .env_remove("CLAUDE_CODE_ENTRYPOINT")
        .env("OFFDESK_TERMINAL_ID", run.terminal_id)
        .env("OFFDESK_SESSION", run.terminal_id)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(unix)]
    command.process_group(0);
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => return (false, crate::headless_agent::spawn_error_message(binary, cwd, &error)),
    };
    let pid = child.id();
    if let Some(mut stdin) = child.stdin.take() {
        let prompt = run.prompt.to_string();
        // A child that exits early closes the pipe: that is reported by its exit status.
        tokio::spawn(async move {
            let _ = stdin.write_all(prompt.as_bytes()).await;
            let _ = stdin.shutdown().await;
        });
    }
    let stdout = tokio::spawn(read_capped(child.stdout.take().expect("piped"), MAX_OUTPUT + 4));
    let stderr = tokio::spawn(read_tail(child.stderr.take().expect("piped"), MAX_STDERR_TAIL));

    let status = match tokio::time::timeout(run.timeout, child.wait()).await {
        Ok(Ok(status)) => status,
        Ok(Err(error)) => return (false, format!("waiting for claude failed: {error}")),
        Err(_) => {
            kill_group(pid);
            let _ = child.kill().await;
            return (false, format!("timed out after {} seconds and was stopped", run.timeout.as_secs()));
        }
    };
    let out = String::from_utf8_lossy(&stdout.await.unwrap_or_default()).into_owned();
    let err = String::from_utf8_lossy(&stderr.await.unwrap_or_default()).into_owned();
    if status.success() {
        (true, truncate_head(out.trim(), MAX_OUTPUT))
    } else {
        let mut message = format!("claude exited with {status}");
        let err = tail(&err, MAX_STDERR_TAIL);
        if !err.is_empty() {
            message.push_str(&format!("\n{err}"));
        } else if !out.trim().is_empty() {
            message.push_str(&format!("\n{}", tail(&out, MAX_STDERR_TAIL)));
        }
        (false, message)
    }
}

/// Stop the run's whole process group (claude and anything it started).
fn kill_group(pid: Option<u32>) {
    #[cfg(unix)]
    if let Some(pid) = pid {
        // The child leads its own group (`process_group(0)`), so -pid is that group.
        unsafe {
            libc::kill(-(pid as i32), libc::SIGKILL);
        }
    }
    #[cfg(not(unix))]
    let _ = pid;
}

// POSIX shells, modes and fake binaries throughout
#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn scratch() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("offdesk-routine-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// An executable `claude` stand-in that runs `body` with /bin/sh.
    fn fake_claude(dir: &Path, body: &str) -> String {
        let path = dir.join("claude");
        std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path.to_string_lossy().into_owned()
    }

    fn spec<'a>(binary: Option<&'a str>, cwd: &'a str, mode: RoutineMode) -> Run<'a> {
        Run { binary, terminal_id: "term-1", cwd, prompt: "hello prompt", mode, home: None, timeout: Duration::from_secs(20) }
    }

    #[test]
    fn patrol_argv_allows_only_read_tools_and_offdesk() {
        let args = build_args(RoutineMode::Patrol, Path::new("/tmp/s.json"));
        assert_eq!(
            args,
            [
                "-p", "--output-format", "text", "--no-session-persistence", "--permission-mode", "dontAsk",
                "--settings", "/tmp/s.json", "--strict-mcp-config", "--disable-slash-commands", "--model", "sonnet",
                "--tools", "Read,Grep,Glob,Bash", "--allowedTools", "Read", "Grep", "Glob", "Bash(offdesk:*)"
            ]
        );
    }

    #[test]
    fn tidy_argv_has_no_tools_no_mcp_and_the_fast_model() {
        let args = build_args(RoutineMode::Tidy, Path::new("/tmp/s.json"));
        assert_eq!(&args[args.len() - 2..], ["--tools", ""]);
        assert!(args.iter().any(|a| a == "--strict-mcp-config"));
        assert!(args.windows(2).any(|w| w == ["--model", "haiku"]));
        assert!(!args.iter().any(|a| a == "--allowedTools"));
        assert!(args.windows(2).any(|w| w == ["--permission-mode", "dontAsk"]));
    }

    #[test]
    fn study_argv_allows_only_readonly_research_tools_without_bash() {
        let args = build_args(RoutineMode::Study, Path::new("/tmp/s.json"));
        assert_eq!(
            args,
            [
                "-p",
                "--output-format",
                "text",
                "--no-session-persistence",
                "--permission-mode",
                "dontAsk",
                "--settings",
                "/tmp/s.json",
                "--strict-mcp-config",
                "--disable-slash-commands",
                "--model",
                "sonnet",
                "--tools",
                "WebSearch,WebFetch,Read,Grep,Glob",
                "--allowedTools",
                "WebSearch",
                "WebFetch",
                "Read",
                "Grep",
                "Glob",
            ]
        );
        assert!(
            !args.iter().any(|a| a.contains("Bash") || a.contains("Write") || a.contains("Edit") || a.contains("offdesk")),
            "study mode must never allow Bash or write tools: {args:?}"
        );
    }

    #[test]
    fn settings_leave_out_the_global_instruction_files_and_hooks() {
        let s = build_settings(Some(Path::new("/h")));
        assert_eq!(s["claudeMdExcludes"], serde_json::json!(["/h/.claude/CLAUDE.md", "/h/AGENTS.md"]));
        assert_eq!(s["disableAllHooks"], serde_json::json!(true));
        assert!(build_settings(None).get("claudeMdExcludes").is_none());
    }

    #[test]
    fn truncation_cuts_at_a_character_boundary() {
        assert_eq!(truncate_head("short", 10), "short");
        let cut = truncate_head("你好世界", 4);
        assert!(cut.starts_with('你') && !cut.contains('好') && cut.contains("output cut"));
        assert_eq!(tail("abcdef", 3), "…def");
    }

    #[tokio::test]
    async fn runs_claude_with_the_prompt_on_stdin_and_the_bot_environment() {
        let dir = scratch();
        let work = scratch();
        let bin = fake_claude(
            &dir,
            "echo \"ARGS: $*\"; echo \"TERM: $OFFDESK_TERMINAL_ID SESSION: $OFFDESK_SESSION\"; echo \"PWD: $(pwd -P)\"; echo \"SETTINGS: $(cat \"$8\")\"; cat",
        );
        let (ok, out) = run(spec(Some(&bin), work.to_str().unwrap(), RoutineMode::Patrol)).await;
        assert!(ok, "{out}");
        assert!(out.contains("ARGS: -p --output-format text --no-session-persistence --permission-mode dontAsk --settings "), "{out}");
        assert!(out.contains("--tools Read,Grep,Glob,Bash --allowedTools Read Grep Glob Bash(offdesk:*)"), "{out}");
        assert!(out.contains("TERM: term-1 SESSION: term-1"), "{out}");
        assert!(out.contains(&format!("PWD: {}", work.canonicalize().unwrap().display())), "{out}");
        assert!(out.contains("disableAllHooks"), "{out}");
        assert!(out.ends_with("hello prompt"), "the prompt arrives on stdin: {out}");
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&work);
    }

    #[tokio::test]
    async fn a_missing_claude_is_a_clear_failure() {
        let (ok, out) = run(spec(None, "/tmp", RoutineMode::Tidy)).await;
        assert!(!ok);
        assert!(out.contains("claude is not installed"), "{out}");
    }

    #[tokio::test]
    async fn a_missing_working_directory_is_named() {
        let dir = scratch();
        let bin = fake_claude(&dir, "echo hi");
        let (ok, out) = run(spec(Some(&bin), "/definitely/not/here", RoutineMode::Tidy)).await;
        assert!(!ok);
        assert!(out.contains("working directory not found: /definitely/not/here"), "{out}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_failing_run_reports_the_stderr_tail() {
        let dir = scratch();
        let bin = fake_claude(&dir, "echo 'not logged in' >&2; exit 3");
        let (ok, out) = run(spec(Some(&bin), "/tmp", RoutineMode::Tidy)).await;
        assert!(!ok);
        assert!(out.contains("exit status: 3") && out.contains("not logged in"), "{out}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn long_output_is_cut_to_sixteen_kilobytes() {
        let dir = scratch();
        let bin = fake_claude(&dir, "head -c 40000 /dev/zero | tr '\\0' 'x'");
        let (ok, out) = run(spec(Some(&bin), "/tmp", RoutineMode::Patrol)).await;
        assert!(ok);
        assert!(out.len() < MAX_OUTPUT + 64 && out.contains("output cut at 16 KB"), "{}", out.len());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_run_past_the_timeout_is_stopped() {
        let dir = scratch();
        let bin = fake_claude(&dir, "sleep 30");
        let mut s = spec(Some(&bin), "/tmp", RoutineMode::Patrol);
        s.timeout = Duration::from_millis(300);
        let started = std::time::Instant::now();
        let (ok, out) = run(s).await;
        assert!(!ok && out.contains("timed out"), "{out}");
        assert!(started.elapsed() < Duration::from_secs(10));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
