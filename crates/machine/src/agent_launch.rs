//! How an agent starts in a Windows terminal.
//!
//! On macOS and Linux the node types one POSIX line into the terminal's shell
//! (`env OFFDESK_RUN_ID=… claude "$(cat '<prompt file>')"`, see
//! `agent_start::startup_command`). A Windows terminal runs PowerShell, and the
//! agents npm installs there are `.cmd` wrappers that cmd.exe re-parses: a
//! prompt with a newline or a `"` would not arrive whole. So on Windows the
//! line is
//!
//! ```text
//! & 'C:\…\offdesk-node.exe' launch 'C:\…\agent-start\<terminal>.launch.json'
//! ```
//!
//! and `offdesk-node launch` reads that file (environment, then argv, with
//! the private files' text read in), runs the program and waits for it in the
//! terminal, passing on its exit code.
//!
//! The node finds the program when it writes the file, where it found the
//! agent: a ConPTY terminal starts with the PATH in the registry (portable-pty
//! rebuilds it), which may not have the agent's folder. An npm wrapper
//! (`claude.cmd`) is written as `node.exe <its script>`, so the arguments
//! never pass through cmd.exe. The node's PATH, the CLI's folder and the
//! agent's are added to the end of the agent's PATH, so its hooks find
//! `offdesk`.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};

/// Marks a word as "the text of this file" until the launch file is written.
/// No argument the node builds starts with a NUL.
const FILE_MARK: &str = "\u{0}file:";

pub fn file_marker(path: &Path) -> String {
    format!("{FILE_MARK}{}", path.to_string_lossy())
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Arg {
    /// The argument as it is.
    Text(String),
    /// The text of a private file, read when the agent starts.
    File(PathBuf),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LaunchSpec {
    pub env: Vec<(String, Arg)>,
    pub argv: Vec<Arg>,
    /// Folders added to the end of the agent's PATH.
    #[serde(default)]
    pub path: Vec<PathBuf>,
}

/// One word of a startup line back to its argument: a file marker, a
/// PowerShell single-quoted token (`'it''s'`), or a bare one.
fn word_arg(word: &str) -> Arg {
    if let Some(path) = word.strip_prefix(FILE_MARK) {
        return Arg::File(PathBuf::from(path));
    }
    if word.len() >= 2 && word.starts_with('\'') && word.ends_with('\'') {
        // Undo powershell_quote: every doubled quote character is one
        let mut text = String::new();
        let mut chars = word[1..word.len() - 1].chars().peekable();
        while let Some(c) = chars.next() {
            text.push(c);
            if crate::revive::is_powershell_single_quote(c) && chars.peek() == Some(&c) {
                chars.next();
            }
        }
        return Arg::Text(text);
    }
    Arg::Text(word.to_string())
}

/// The words of a startup line (`env`, `NAME=value`…, program, arguments)
/// as a launch spec.
pub fn spec_from_words(words: &[String]) -> Result<LaunchSpec, String> {
    let mut rest = words.iter().peekable();
    let mut env = Vec::new();
    if rest.peek().is_some_and(|word| *word == "env") {
        rest.next();
        while let Some(word) = rest.peek() {
            let Some((name, value)) = word.split_once('=') else {
                break;
            };
            if name.is_empty()
                || !name
                    .chars()
                    .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
            {
                break;
            }
            env.push((name.to_string(), word_arg(value)));
            rest.next();
        }
    }
    let argv: Vec<Arg> = rest.map(|word| word_arg(word)).collect();
    if argv.is_empty() {
        return Err("The agent's command is empty".into());
    }
    Ok(LaunchSpec {
        env,
        argv,
        path: Vec::new(),
    })
}

fn is_batch(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("cmd") || e.eq_ignore_ascii_case("bat"))
}

/// What runs `program` (an absolute path): itself, or for an npm wrapper,
/// node and the wrapper's script. `node` finds node.exe when it isn't beside
/// the wrapper.
fn program_argv(program: &Path, node: impl FnOnce() -> Option<PathBuf>) -> Vec<PathBuf> {
    if is_batch(program) {
        let script = std::fs::read_to_string(program)
            .ok()
            .and_then(|text| npm_shim_script(program, &text));
        if let Some(script) = script {
            let beside = program.with_file_name("node.exe");
            let node = if beside.is_file() {
                Some(beside)
            } else {
                node()
            };
            if let Some(node) = node {
                return vec![node, script];
            }
        }
    }
    vec![program.to_path_buf()]
}

/// A command that runs an agent's binary headless: on Windows an npm
/// wrapper (`claude.cmd`) becomes `node <its script>`, as Rust can't pass a
/// multi-line argument through a batch file. The binary itself elsewhere.
pub fn agent_command(binary: impl AsRef<std::ffi::OsStr>) -> tokio::process::Command {
    let binary = Path::new(binary.as_ref());
    if cfg!(windows) && binary.is_absolute() {
        let runs = program_argv(binary, || crate::agent_start::locate("node"));
        let mut command = tokio::process::Command::new(&runs[0]);
        command.args(&runs[1..]);
        return command;
    }
    tokio::process::Command::new(binary)
}

/// Merge process `PATH`, an optional login-shell `PATH` probe, and existing
/// well-known per-user bin directories without duplicates, preserving order.
pub(crate) fn merge_path_entries(
    base: Option<&OsStr>,
    login_shell_path: Option<&str>,
    extra_dirs: &[PathBuf],
) -> Option<OsString> {
    let mut merged: Vec<PathBuf> = Vec::new();
    let mut push_unique = |dir: PathBuf| {
        if !dir.as_os_str().is_empty() && !merged.contains(&dir) {
            merged.push(dir);
        }
    };
    // Login-shell PATH comes first so per-user version managers (nvm/bun/cargo/npm-global)
    // match what an interactive PTY shell sees, followed by the service's own PATH and
    // well-known fallback dirs.
    if let Some(raw) = login_shell_path {
        for dir in std::env::split_paths(raw) {
            if dir.is_absolute() {
                push_unique(dir);
            }
        }
    }
    if let Some(raw) = base {
        for dir in std::env::split_paths(raw) {
            if dir.is_absolute() {
                push_unique(dir);
            }
        }
    }
    for dir in extra_dirs {
        if dir.is_absolute() && dir.is_dir() {
            push_unique(dir.clone());
        }
    }
    if merged.is_empty() {
        return None;
    }
    std::env::join_paths(merged).ok()
}

#[cfg(unix)]
fn probe_login_shell_path() -> Option<String> {
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    let shell = std::env::var("SHELL")
        .ok()
        .filter(|s| !s.trim().is_empty() && Path::new(s).is_file())
        .unwrap_or_else(|| "/bin/sh".to_string());
    let mut child = Command::new(&shell)
        .args(["-lc", "printf '%s' \"$PATH\""])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let deadline = Instant::now() + Duration::from_secs(2);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return None;
                }
                let output = child.wait_with_output().ok()?;
                let raw = String::from_utf8_lossy(&output.stdout).trim().to_string();
                return (!raw.is_empty()).then_some(raw);
            }
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

#[cfg(not(unix))]
fn probe_login_shell_path() -> Option<String> {
    None
}

fn well_known_user_bin_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(home) = std::env::var_os("HOME")
        .filter(|h| !h.is_empty())
        .map(PathBuf::from)
        .or_else(dirs::home_dir)
    {
        for rel in [
            ".local/bin",
            ".bun/bin",
            ".npm-global/bin",
            ".cargo/bin",
            "bin",
            "go/bin",
        ] {
            dirs.push(home.join(rel));
        }
    }
    #[cfg(unix)]
    {
        dirs.push(PathBuf::from("/opt/homebrew/bin"));
        dirs.push(PathBuf::from("/usr/local/bin"));
    }
    dirs
}

/// Resolve an enriched `PATH` for structured agent child processes (`agy acp`,
/// `claude`, `codex`) so they find the same per-user CLIs (`bun`, `npm-global`,
/// `cargo`, `nvm`, etc.) that an interactive PTY login shell sees even when
/// `offdesk-node` runs under systemd/launchd with a minimal service `PATH`.
/// Cached once per node process.
pub fn augmented_user_path() -> Option<&'static OsStr> {
    static CACHED: OnceLock<Option<OsString>> = OnceLock::new();
    CACHED
        .get_or_init(|| {
            let base = std::env::var_os("PATH");
            let login = probe_login_shell_path();
            let extra = well_known_user_bin_dirs();
            merge_path_entries(base.as_deref(), login.as_deref(), &extra)
        })
        .as_deref()
}

/// The spec with its program found where the node finds it (`locate`).
pub fn resolve_program(
    mut spec: LaunchSpec,
    locate: impl Fn(&str) -> Option<PathBuf>,
    node_path: Option<&std::ffi::OsStr>,
) -> Result<LaunchSpec, String> {
    let Some(Arg::Text(program)) = spec.argv.first().cloned() else {
        return Ok(spec);
    };
    let found = if Path::new(&program).is_absolute() {
        PathBuf::from(&program)
    } else {
        locate(&program).ok_or_else(|| format!("{program} is not installed on this machine"))?
    };
    let runs = program_argv(&found, || locate("node"));
    // node's folder (for an npm wrapper), the agent's and the CLI's
    let mut path: Vec<PathBuf> = [
        Some(runs[0].clone()),
        Some(found.clone()),
        locate("offdesk"),
    ]
    .into_iter()
    .flatten()
    .filter_map(|p| p.parent().map(Path::to_path_buf))
    .collect();
    path.extend(
        node_path
            .map(|p| std::env::split_paths(p).collect::<Vec<_>>())
            .unwrap_or_default(),
    );
    let mut seen = Vec::new();
    path.retain(|dir| {
        let keep = dir.is_absolute() && !seen.contains(dir);
        seen.push(dir.clone());
        keep
    });
    spec.argv.splice(
        0..1,
        runs.into_iter()
            .map(|p| Arg::Text(p.to_string_lossy().into_owned())),
    );
    spec.path = path;
    Ok(spec)
}

/// Writes `<terminal>.launch.json` and returns the line that runs it.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn launch_line(dir: &Path, terminal_id: &str, words: &[String]) -> Result<String, String> {
    let spec = resolve_program(
        spec_from_words(words)?,
        crate::agent_start::locate,
        std::env::var_os("PATH").as_deref(),
    )?;
    let path = dir.join(format!("{terminal_id}.launch.json"));
    let json = serde_json::to_vec(&spec).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| format!("Could not save the agent's files: {e}"))?;
    let node = std::env::current_exe().map_err(|e| format!("Could not find offdesk-node: {e}"))?;
    Ok(crate::revive::join_shell_command(&[
        node.to_string_lossy().into_owned(),
        "launch".into(),
        path.to_string_lossy().into_owned(),
    ])
    .unwrap_or_default())
}

fn resolve(arg: &Arg) -> Result<String, String> {
    match arg {
        Arg::Text(text) => Ok(text.clone()),
        Arg::File(path) => std::fs::read_to_string(path)
            .map_err(|e| format!("could not read {}: {e}", path.display())),
    }
}

/// `program` on PATH, trying each PATHEXT extension when it has none.
pub fn find_program(
    program: &str,
    path: Option<&std::ffi::OsStr>,
    pathext: Option<&str>,
) -> Option<PathBuf> {
    let given = Path::new(program);
    let extensions: Vec<String> = if given.extension().is_some() {
        vec![String::new()]
    } else {
        pathext
            .unwrap_or(".COM;.EXE;.BAT;.CMD")
            .split(';')
            .filter(|ext| !ext.is_empty())
            .map(|ext| ext.to_ascii_lowercase())
            .collect()
    };
    let candidates = |dir: &Path| -> Option<PathBuf> {
        extensions
            .iter()
            .map(|ext| dir.join(format!("{program}{ext}")))
            .find(|p| p.is_file())
    };
    // A path: that file, with the first extension that exists
    if given.components().count() > 1 {
        return extensions
            .iter()
            .map(|ext| PathBuf::from(format!("{program}{ext}")))
            .find(|p| p.is_file());
    }
    // Only absolute folders: an empty or relative entry would be the project folder
    std::env::split_paths(path?)
        .filter(|dir| dir.is_absolute())
        .find_map(|dir| candidates(&dir))
}

/// The script an npm `.cmd` wrapper runs with node: its last
/// `"%dp0%\…\x.js"` (or `%~dp0`) path, made absolute.
pub fn npm_shim_script(cmd: &Path, text: &str) -> Option<PathBuf> {
    let dir = cmd.parent()?;
    // Every quoted %dp0% path, the last script first (a line may also name node.exe)
    let mut paths = Vec::new();
    for line in text.lines() {
        for marker in ["\"%dp0%\\", "\"%~dp0\\"] {
            let mut rest = line;
            while let Some(i) = rest.find(marker) {
                rest = &rest[i + marker.len()..];
                let Some(end) = rest.find('"') else { break };
                paths.push(rest[..end].to_string());
                rest = &rest[end..];
            }
        }
    }
    paths.into_iter().rev().find_map(|rel| {
        let lower = rel.to_ascii_lowercase();
        (lower.ends_with(".js") || lower.ends_with(".mjs") || lower.ends_with(".cjs"))
            .then(|| dir.join(rel.replace('\\', std::path::MAIN_SEPARATOR_STR)))
    })
}

/// `offdesk-node launch <file>`: runs the agent the file describes in this
/// terminal and exits with its code.
pub fn run(file: &Path) -> i32 {
    match launch(file) {
        Ok(code) => code,
        Err(error) => {
            eprintln!("offdesk: {error}");
            1
        }
    }
}

fn launch(file: &Path) -> Result<i32, String> {
    let text = std::fs::read_to_string(file)
        .map_err(|e| format!("could not read {}: {e}", file.display()))?;
    let spec: LaunchSpec =
        serde_json::from_str(&text).map_err(|e| format!("bad launch file: {e}"))?;
    let mut argv = spec
        .argv
        .iter()
        .map(resolve)
        .collect::<Result<Vec<_>, _>>()?;
    if argv.is_empty() {
        return Err("the launch file names no program".into());
    }
    let program = argv.remove(0);
    let mut path: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();
    for dir in &spec.path {
        if !path.contains(dir) {
            path.push(dir.clone());
        }
    }
    let path = std::env::join_paths(&path).map_err(|e| format!("bad PATH: {e}"))?;
    let found = if Path::new(&program).is_absolute() {
        PathBuf::from(&program)
    } else {
        let pathext = std::env::var("PATHEXT").ok();
        find_program(&program, Some(&path), pathext.as_deref())
            .ok_or_else(|| format!("{program} is not installed (not found on PATH)"))?
    };
    let runs = program_argv(&found, || {
        let pathext = std::env::var("PATHEXT").ok();
        find_program("node", Some(&path), pathext.as_deref())
    });
    let mut command = std::process::Command::new(&runs[0]);
    command.args(&runs[1..]).args(&argv).env("PATH", &path);
    for (name, value) in &spec.env {
        command.env(name, resolve(value)?);
    }
    let status = command
        .status()
        .map_err(|e| format!("could not start {}: {e}", found.display()))?;
    Ok(status.code().unwrap_or(1))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn the_program_is_found_where_the_node_found_it() {
        let dir = std::env::temp_dir().join(format!("offdesk-launch-node-{}", std::process::id()));
        let npm = dir.join("npm");
        let bin = dir.join("bin");
        std::fs::create_dir_all(&npm).unwrap();
        std::fs::create_dir_all(&bin).unwrap();
        let wrapper = npm.join("claude.cmd");
        std::fs::write(
            &wrapper,
            "@ECHO off\r\n\"%_prog%\"  \"%dp0%\\node_modules\\c\\cli.js\" %*\r\n",
        )
        .unwrap();
        let node = bin.join("node.exe");
        let cli = bin.join("offdesk.exe");
        let locate = |name: &str| match name {
            "claude" => Some(wrapper.clone()),
            "node" => Some(node.clone()),
            "offdesk" => Some(cli.clone()),
            _ => None,
        };
        let spec = spec_from_words(&words(&["env", "A=1", "claude", "-p", "hi"])).unwrap();
        let elsewhere = dir.join("elsewhere");
        let node_path =
            std::env::join_paths([Path::new(""), Path::new("relative"), &elsewhere]).unwrap();
        let spec = resolve_program(spec, locate, Some(&node_path)).unwrap();
        let script = npm.join("node_modules").join("c").join("cli.js");
        assert_eq!(
            spec.argv,
            vec![
                Arg::Text(node.to_string_lossy().into_owned()),
                Arg::Text(script.to_string_lossy().into_owned()),
                Arg::Text("-p".into()),
                Arg::Text("hi".into()),
            ]
        );
        // The node's, the wrapper's and the CLI's folders; never a relative one
        assert_eq!(spec.path, vec![bin.clone(), npm.clone(), elsewhere.clone()]);
        let missing = spec_from_words(&words(&["codex"])).unwrap();
        assert!(resolve_program(missing, locate, None).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn startup_words_become_a_spec() {
        let prompt = file_marker(Path::new(r"C:\Users\a\agent-start\t.prompt"));
        let reference = format!("OFFDESK_EXTERNAL_REF={}", file_marker(Path::new("ref")));
        let spec = spec_from_words(&words(&[
            "env",
            "OFFDESK_RUN_ID=abc",
            &reference,
            "claude",
            "--settings",
            r"'C:\Program Files\x.json'",
            "'it''s'",
            &prompt,
        ]))
        .unwrap();
        assert_eq!(
            spec.env,
            vec![
                ("OFFDESK_RUN_ID".to_string(), Arg::Text("abc".into())),
                ("OFFDESK_EXTERNAL_REF".to_string(), Arg::File("ref".into())),
            ]
        );
        assert_eq!(
            spec.argv,
            vec![
                Arg::Text("claude".into()),
                Arg::Text("--settings".into()),
                Arg::Text(r"C:\Program Files\x.json".into()),
                Arg::Text("it's".into()),
                Arg::File(r"C:\Users\a\agent-start\t.prompt".into()),
            ]
        );
    }

    #[test]
    fn finds_an_npm_wrappers_script() {
        let cmd = Path::new("/npm/codex.cmd");
        let text = "@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST \"%dp0%\\node.exe\" (\r\n  SET \"_prog=%dp0%\\node.exe\"\r\n) ELSE (\r\n  SET \"_prog=node\"\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & \"%_prog%\"  \"%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js\" %*\r\n";
        let script = npm_shim_script(cmd, text).unwrap();
        assert!(
            script.ends_with(
                Path::new("node_modules")
                    .join("@openai")
                    .join("codex")
                    .join("bin")
                    .join("codex.js")
            ),
            "{script:?}"
        );
        assert_eq!(npm_shim_script(cmd, "@echo off\r\nfoo.exe %*\r\n"), None);
        // node.exe and the script on one line
        let one_line = "\"%dp0%\\node.exe\"  \"%dp0%\\node_modules\\x\\cli.js\" %*\r\n";
        assert!(npm_shim_script(cmd, one_line)
            .unwrap()
            .ends_with(Path::new("node_modules").join("x").join("cli.js")));
    }

    #[test]
    fn finds_programs_with_pathext() {
        let dir =
            std::env::temp_dir().join(format!("offdesk-launch-pathext-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("codex.cmd"), b"").unwrap();
        let path = std::env::join_paths([&dir]).unwrap();
        assert_eq!(
            find_program("codex", Some(&path), Some(".EXE;.CMD")),
            Some(dir.join("codex.cmd"))
        );
        assert_eq!(find_program("claude", Some(&path), Some(".EXE;.CMD")), None);
        // A path without its extension: the file that has one
        let given = dir.join("codex").to_string_lossy().into_owned();
        assert_eq!(
            find_program(&given, None, Some(".EXE;.CMD")),
            Some(dir.join("codex.cmd"))
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn merge_path_entries_deduplicates_and_prefers_login_shell_entries() {
        let root = std::env::temp_dir().join(format!("offdesk-merge-path-{}", std::process::id()));
        let bun = root.join("bun-bin");
        let missing = root.join("missing-bin");
        std::fs::create_dir_all(&bun).unwrap();

        let base = std::env::join_paths([Path::new("/usr/bin"), Path::new("/bin")]).unwrap();
        let login = std::env::join_paths([Path::new("/opt/user/bin"), Path::new("/usr/bin")])
            .unwrap()
            .to_string_lossy()
            .into_owned();
        let merged = merge_path_entries(Some(&base), Some(&login), &[bun.clone(), missing])
            .expect("merged PATH");
        let parts: Vec<PathBuf> = std::env::split_paths(&merged).collect();
        assert_eq!(
            parts,
            vec![
                PathBuf::from("/opt/user/bin"),
                PathBuf::from("/usr/bin"),
                PathBuf::from("/bin"),
                bun,
            ]
        );
        let _ = std::fs::remove_dir_all(&root);
    }
}
