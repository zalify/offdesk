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
//! the private files' text read in), finds the program on PATH (with
//! PATHEXT), runs an npm wrapper's script with `node` directly, and waits for
//! it in the terminal, passing on its exit code.

use std::path::{Path, PathBuf};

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
}

/// One word of a startup line back to its argument: a file marker, a
/// PowerShell single-quoted token (`'it''s'`), or a bare one.
fn word_arg(word: &str) -> Arg {
    if let Some(path) = word.strip_prefix(FILE_MARK) {
        return Arg::File(PathBuf::from(path));
    }
    if word.len() >= 2 && word.starts_with('\'') && word.ends_with('\'') {
        return Arg::Text(word[1..word.len() - 1].replace("''", "'"));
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
    Ok(LaunchSpec { env, argv })
}

/// Writes `<terminal>.launch.json` and returns the line that runs it.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn launch_line(dir: &Path, terminal_id: &str, words: &[String]) -> Result<String, String> {
    let spec = spec_from_words(words)?;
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
    if given.components().count() > 1 {
        return candidates(given.parent()?)
            .map(|_| given.to_path_buf())
            .or_else(|| {
                extensions
                    .iter()
                    .map(|ext| PathBuf::from(format!("{program}{ext}")))
                    .find(|p| p.is_file())
            });
    }
    std::env::split_paths(path?).find_map(|dir| candidates(&dir))
}

/// The script an npm `.cmd` wrapper runs with node: its last
/// `"%dp0%\…\x.js"` (or `%~dp0`) path, made absolute.
pub fn npm_shim_script(cmd: &Path, text: &str) -> Option<PathBuf> {
    let dir = cmd.parent()?;
    text.lines().rev().find_map(|line| {
        let start = line
            .find("\"%dp0%\\")
            .map(|i| i + "\"%dp0%\\".len())
            .or_else(|| line.find("\"%~dp0\\").map(|i| i + "\"%~dp0\\".len()))?;
        let end = start + line[start..].find('"')?;
        let rel = &line[start..end];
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
    let program = argv.remove(0);
    let path = std::env::var_os("PATH");
    let pathext = std::env::var("PATHEXT").ok();
    let found = find_program(&program, path.as_deref(), pathext.as_deref())
        .ok_or_else(|| format!("{program} is not installed (not found on PATH)"))?;
    let is_batch = found
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("cmd") || e.eq_ignore_ascii_case("bat"));
    let mut command = if is_batch {
        // An npm wrapper: run its script with node, so the arguments never pass through cmd.exe
        let shim = std::fs::read_to_string(&found).ok();
        match shim
            .as_deref()
            .and_then(|text| npm_shim_script(&found, text))
        {
            Some(script) => {
                let beside = found.with_file_name("node.exe");
                let node = if beside.is_file() {
                    beside
                } else {
                    find_program("node", path.as_deref(), pathext.as_deref())
                        .unwrap_or_else(|| "node".into())
                };
                let mut command = std::process::Command::new(node);
                command.arg(script);
                command
            }
            None => std::process::Command::new(&found),
        }
    } else {
        std::process::Command::new(&found)
    };
    command.args(&argv);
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
    }

    #[test]
    fn finds_programs_with_pathext() {
        let dir = std::env::temp_dir().join(format!("offdesk-launch-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("codex.cmd"), b"").unwrap();
        let path = std::env::join_paths([&dir]).unwrap();
        assert_eq!(
            find_program("codex", Some(&path), Some(".EXE;.CMD")),
            Some(dir.join("codex.cmd"))
        );
        assert_eq!(find_program("claude", Some(&path), Some(".EXE;.CMD")), None);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
