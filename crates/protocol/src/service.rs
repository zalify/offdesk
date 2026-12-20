//! Running an offdesk binary as a user service — a systemd user unit on Linux,
//! a launchd agent on macOS.
//!
//! The agent has always had this; the hub needed it too, and there is nothing
//! node-specific in "write a unit, enable it, start it". Each binary says who
//! it is through a [`ServiceSpec`] and gets the same four verbs.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

/// What a binary needs to say about itself to be run as a service.
/// The locale a service runs with. launchd and systemd start a service with
/// no LANG at all, and everything under it — tmux above all — then treats
/// the terminal as unable to show non-ASCII. The installing shell's LANG,
/// when it has one that is UTF-8; otherwise a UTF-8 default.
pub fn lang_env() -> String {
    std::env::var("LANG")
        .ok()
        .filter(|lang| lang.to_ascii_lowercase().contains("utf-8") || lang.to_ascii_lowercase().contains("utf8"))
        .unwrap_or_else(|| "en_US.UTF-8".to_string())
}

#[derive(Debug, Clone)]
pub struct ServiceSpec {
    /// The systemd unit name, e.g. `offdesk-node`.
    pub name: &'static str,
    /// The launchd label, e.g. `dev.offdesk.node`.
    pub label: &'static str,
    /// Shown in `systemctl status`.
    pub description: String,
    /// Arguments after the executable, e.g. `["start"]`. The executable is
    /// whatever is running `install`, so a service always points at the binary
    /// that installed it.
    pub args: Vec<String>,
}

// ── Shared helpers ─────────────────────────────────────────────────

fn xml_text(value: &str) -> String {
    value.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

fn unit_value(value: &str) -> String {
    format!("\"{}\"", value.replace('\\', "\\\\").replace('"', "\\\"").replace('%', "%%")
        .replace('\n', "\\n").replace('\r', "\\r").replace('\t', "\\t"))
}

fn unit_argument(value: &str) -> String {
    unit_value(value).replace('$', "$$")
}

fn run_command(cmd: &str, args: &[&str]) -> Result<(), String> {
    let status = Command::new(cmd)
        .args(args)
        .status()
        .map_err(|e| format!("failed to execute {cmd}: {e}"))?;

    if !status.success() {
        return Err(format!("{cmd} exited with status {status}"));
    }
    Ok(())
}

fn home() -> Result<String, String> {
    dirs::home_dir()
        .map(|p| p.to_string_lossy().to_string())
        .ok_or_else(|| "cannot determine home directory".to_string())
}

fn current_exe() -> Result<String, String> {
    std::env::current_exe()
        .map(|p| p.to_string_lossy().to_string())
        .map_err(|e| format!("failed to determine current executable path: {e}"))
}

fn not_installed(spec: &ServiceSpec) -> String {
    format!(
        "service is not installed. Run \"{} service install\" first.",
        spec.name
    )
}

// ── Which program a service runs ──────────────────────────────────

/// A launchd plist's ProgramArguments.0, as `render_plist` writes it.
pub fn plist_program(plist: &str) -> Option<PathBuf> {
    let (start, end) = plist_program_span(plist)?;
    let text = &plist[start..end];
    Some(PathBuf::from(
        text.replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&amp;", "&"),
    ))
}

fn plist_program_span(plist: &str) -> Option<(usize, usize)> {
    let key = plist.find("<key>ProgramArguments</key>")?;
    let start = key + plist[key..].find("<string>")? + "<string>".len();
    let end = start + plist[start..].find("</string>")?;
    Some((start, end))
}

/// A systemd unit's ExecStart program, quoted as `render_unit` writes it.
pub fn unit_program(unit: &str) -> Option<PathBuf> {
    let (_, _, program) = unit_program_span(unit)?;
    Some(PathBuf::from(program))
}

/// Where the ExecStart program is in `unit` (byte range) and what it says.
fn unit_program_span(unit: &str) -> Option<(usize, usize, String)> {
    let mut offset = 0;
    for line in unit.split_inclusive('\n') {
        let trimmed = line.trim_start();
        if let Some(exec) = trimmed.strip_prefix("ExecStart=") {
            let start = offset + (line.len() - trimmed.len()) + "ExecStart=".len();
            return match exec.strip_prefix('"') {
                Some(quoted) => {
                    let mut out = String::new();
                    let mut chars = quoted.char_indices();
                    while let Some((i, c)) = chars.next() {
                        match c {
                            '"' => return Some((start, start + 1 + i + 1, out)),
                            '\\' => out.extend(chars.next().map(|(_, c)| c)),
                            '$' if quoted[i + 1..].starts_with('$') => {
                                chars.next();
                                out.push('$');
                            }
                            '%' if quoted[i + 1..].starts_with('%') => {
                                chars.next();
                                out.push('%');
                            }
                            c => out.push(c),
                        }
                    }
                    None
                }
                None => {
                    let program = exec.split_whitespace().next()?;
                    let lead = exec.len() - exec.trim_start().len();
                    Some((
                        start + lead,
                        start + lead + program.len(),
                        program.to_string(),
                    ))
                }
            };
        }
        offset += line.len();
    }
    None
}

/// The service file with its program changed from `from` to `to`, the rest
/// (arguments, environment, logs) as it was. None when it doesn't run `from`.
pub fn replace_program(text: &str, from: &Path, to: &Path, macos: bool) -> Option<String> {
    let to = to.to_string_lossy();
    if macos {
        if plist_program(text)? != from {
            return None;
        }
        let (start, end) = plist_program_span(text)?;
        Some(format!(
            "{}{}{}",
            &text[..start],
            xml_text(&to),
            &text[end..]
        ))
    } else {
        let (start, end, program) = unit_program_span(text)?;
        if Path::new(&program) != from {
            return None;
        }
        Some(format!(
            "{}{}{}",
            &text[..start],
            unit_argument(&to),
            &text[end..]
        ))
    }
}

/// The program an installed service runs, read from its service file.
pub fn installed_program(spec: &ServiceSpec, home_dir: &Path) -> Option<PathBuf> {
    let text = fs::read_to_string(service_file_path(spec, &home_dir.to_string_lossy())).ok()?;
    if cfg!(target_os = "macos") {
        plist_program(&text)
    } else {
        unit_program(&text)
    }
}

/// Just enough of a spec to name an installed service: restart it, read its
/// file, check it runs.
pub fn named(name: &'static str, label: &'static str) -> ServiceSpec {
    ServiceSpec {
        name,
        label,
        description: String::new(),
        args: Vec::new(),
    }
}

pub const HUB: (&str, &str) = ("offdesk-hub", "dev.offdesk.hub");
pub const NODE: (&str, &str) = ("offdesk-node", "dev.offdesk.node");
pub const CLOUD: (&str, &str) = ("offdesk-cloud", "dev.offdesk.cloud");

// ── Linux (systemd) ───────────────────────────────────────────────

#[cfg(target_os = "linux")]
mod platform {
    use super::*;

    fn whoami() -> Option<String> {
        let output = Command::new("whoami").output().ok()?;
        output
            .status
            .success()
            .then(|| String::from_utf8_lossy(&output.stdout).trim().to_string())
    }

    fn render_unit(spec: &ServiceSpec, home_dir: &str, exe_path: &str, path_env: &str) -> String {
        let exec = std::iter::once(exe_path.to_string())
            .chain(spec.args.iter().cloned())
            .map(|value| unit_argument(&value))
            .collect::<Vec<_>>()
            .join(" ");
        format!(
            r#"[Unit]
Description={description}
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart={exec}
Restart=always
RestartSec=10
KillMode=process
Environment={home_env}
Environment={path_env}
Environment={lang_env}
WorkingDirectory={working_directory}

[Install]
WantedBy=default.target
"#,
            description = spec.description,
            home_env = unit_value(&format!("HOME={home_dir}")),
            path_env = unit_value(&format!("PATH={path_env}")),
            lang_env = unit_value(&format!("LANG={}", lang_env())),
            working_directory = unit_value(home_dir),
        )
    }

    fn systemctl(args: &[&str]) -> Result<(), String> {
        run_command("systemctl", args)
    }

    pub fn service_file_path(spec: &ServiceSpec, home_dir: &str) -> String {
        PathBuf::from(home_dir)
            .join(".config")
            .join("systemd")
            .join("user")
            .join(format!("{}.service", spec.name))
            .to_string_lossy()
            .to_string()
    }

    pub fn install(spec: &ServiceSpec) -> Result<(), String> {
        let home_dir = home()?;
        let exe_path = current_exe()?;
        let path_env = std::env::var("PATH").unwrap_or_default();
        let unit = render_unit(spec, &home_dir, &exe_path, &path_env);

        let unit_path = service_file_path(spec, &home_dir);
        let unit_dir = PathBuf::from(&unit_path)
            .parent()
            .map(|p| p.to_path_buf())
            .ok_or_else(|| "cannot determine service directory".to_string())?;
        fs::create_dir_all(&unit_dir)
            .map_err(|e| format!("failed to create service directory: {e}"))?;
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&unit_dir, fs::Permissions::from_mode(0o700))
                .map_err(|e| format!("failed to set directory permissions: {e}"))?;
        }
        fs::write(&unit_path, &unit).map_err(|e| format!("failed to write service unit: {e}"))?;

        systemctl(&["--user", "daemon-reload"])?;
        systemctl(&["--user", "enable", spec.name])?;
        systemctl(&["--user", "restart", spec.name])?;

        // Without lingering, a user's services stop when the user logs out —
        // which on a headless box means "when the SSH session ends".
        if let Some(username) = whoami() {
            let _ = run_command("loginctl", &["enable-linger", &username]);
        }
        Ok(())
    }

    pub fn uninstall(spec: &ServiceSpec) -> Result<(), String> {
        let unit_path = service_file_path(spec, &home()?);
        let _ = systemctl(&["--user", "stop", spec.name]);
        let _ = systemctl(&["--user", "disable", spec.name]);
        if PathBuf::from(&unit_path).exists() {
            fs::remove_file(&unit_path)
                .map_err(|e| format!("failed to remove service file: {e}"))?;
        }
        let _ = systemctl(&["--user", "daemon-reload"]);
        Ok(())
    }

    pub fn restart(spec: &ServiceSpec) -> Result<(), String> {
        let unit_path = service_file_path(spec, &home()?);
        if !PathBuf::from(&unit_path).exists() {
            return Err(not_installed(spec));
        }
        systemctl(&["--user", "restart", spec.name])
    }

    pub fn status(spec: &ServiceSpec) {
        let _ = Command::new("systemctl")
            .args(["--user", "status", spec.name])
            .status();
    }

    /// Rewrites the unit and has systemd run what it now says.
    pub fn reload(spec: &ServiceSpec, file: &Path, _old: &str, new: &str) -> Result<(), String> {
        super::write_atomically(file, new)?;
        systemctl(&["--user", "daemon-reload"])?;
        systemctl(&["--user", "restart", spec.name])
    }

    pub fn running(spec: &ServiceSpec) -> Option<bool> {
        is_active(spec).map(|state| state == "active")
    }

    pub fn is_active(spec: &ServiceSpec) -> Option<String> {
        let output = Command::new("systemctl")
            .args(["--user", "is-active", spec.name])
            .output()
            .ok()?;
        let status = String::from_utf8_lossy(&output.stdout).trim().to_string();
        (output.status.success() || !status.is_empty()).then_some(status)
    }
}

// ── macOS (launchd) ───────────────────────────────────────────────

#[cfg(target_os = "macos")]
mod platform {
    use super::*;

    fn render_plist(spec: &ServiceSpec, home_dir: &str, exe_path: &str, path_env: &str) -> String {
        let log_dir = xml_text(&format!("{home_dir}/Library/Logs/offdesk"));
        let lang_env = xml_text(&lang_env());
        let args = std::iter::once(exe_path.to_string())
            .chain(spec.args.iter().cloned())
            .map(|a| format!("        <string>{}</string>", xml_text(&a)))
            .collect::<Vec<_>>()
            .join("\n");
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>{label}</string>
    <key>ProgramArguments</key>
    <array>
{args}
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>WorkingDirectory</key>
    <string>{home_dir}</string>
    <key>EnvironmentVariables</key>
    <dict>
        <key>HOME</key>
        <string>{home_dir}</string>
        <key>PATH</key>
        <string>{path_env}</string>
        <key>LANG</key>
        <string>{lang_env}</string>
    </dict>
    <key>StandardOutPath</key>
    <string>{log_dir}/{name}.stdout.log</string>
    <key>StandardErrorPath</key>
    <string>{log_dir}/{name}.stderr.log</string>
    <key>ThrottleInterval</key>
    <integer>10</integer>
</dict>
</plist>
"#,
            label = spec.label,
            name = spec.name,
            home_dir = xml_text(home_dir),
            path_env = xml_text(path_env),
        )
    }

    fn plist_path(spec: &ServiceSpec, home_dir: &str) -> PathBuf {
        PathBuf::from(home_dir)
            .join("Library")
            .join("LaunchAgents")
            .join(format!("{}.plist", spec.label))
    }

    pub fn service_file_path(spec: &ServiceSpec, home_dir: &str) -> String {
        plist_path(spec, home_dir).to_string_lossy().to_string()
    }

    pub fn install(spec: &ServiceSpec) -> Result<(), String> {
        let home_dir = home()?;
        let exe_path = current_exe()?;
        let path_env = std::env::var("PATH").unwrap_or_default();
        let plist = render_plist(spec, &home_dir, &exe_path, &path_env);

        let log_dir = PathBuf::from(&home_dir)
            .join("Library")
            .join("Logs")
            .join("offdesk");
        fs::create_dir_all(&log_dir).map_err(|e| format!("failed to create log directory: {e}"))?;

        let plist_file = plist_path(spec, &home_dir);
        let plist_dir = plist_file
            .parent()
            .ok_or_else(|| "cannot determine LaunchAgents directory".to_string())?;
        fs::create_dir_all(plist_dir)
            .map_err(|e| format!("failed to create LaunchAgents directory: {e}"))?;

        if plist_file.exists() {
            let _ = run_command("launchctl", &["unload", &plist_file.to_string_lossy()]);
        }
        fs::write(&plist_file, &plist).map_err(|e| format!("failed to write plist: {e}"))?;
        run_command("launchctl", &["load", "-w", &plist_file.to_string_lossy()])
    }

    pub fn uninstall(spec: &ServiceSpec) -> Result<(), String> {
        let plist_file = plist_path(spec, &home()?);
        if plist_file.exists() {
            let _ = run_command("launchctl", &["unload", &plist_file.to_string_lossy()]);
            fs::remove_file(&plist_file).map_err(|e| format!("failed to remove plist: {e}"))?;
        }
        Ok(())
    }

    fn current_uid() -> Result<String, String> {
        let output = Command::new("id")
            .arg("-u")
            .output()
            .map_err(|e| format!("failed to execute id: {e}"))?;
        if !output.status.success() {
            return Err(format!("id exited with status {}", output.status));
        }
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    }

    pub fn restart(spec: &ServiceSpec) -> Result<(), String> {
        let plist_file = plist_path(spec, &home()?);
        if !plist_file.exists() {
            return Err(not_installed(spec));
        }
        let target = format!("gui/{}/{}", current_uid()?, spec.label);
        // kickstart needs macOS 10.10+; older systems get unload/load.
        if run_command("launchctl", &["kickstart", "-k", &target]).is_err() {
            let plist = plist_file.to_string_lossy().to_string();
            run_command("launchctl", &["unload", &plist])?;
            run_command("launchctl", &["load", "-w", &plist])?;
        }
        Ok(())
    }

    /// Rewrites the plist and has launchd load what it now says. launchd
    /// keeps a loaded job's definition in memory — `kickstart -k` would
    /// restart the old program — so this is a bootout and a bootstrap. The
    /// plist is checked before anything is unloaded, and a bootstrap that
    /// fails puts the old plist back and loads that, so the service is never
    /// left unloaded for a bad file.
    pub fn reload(spec: &ServiceSpec, file: &Path, old: &str, new: &str) -> Result<(), String> {
        super::write_atomically(file, new)?;
        let file_arg = file.to_string_lossy().to_string();
        if let Err(error) = run_command("/usr/bin/plutil", &["-lint", "-s", &file_arg]) {
            let _ = super::write_atomically(file, old);
            return Err(format!(
                "the rewritten {} did not check out: {error}",
                spec.label
            ));
        }
        let domain = format!("gui/{}", current_uid()?);
        let target = format!("{domain}/{}", spec.label);
        let _ = Command::new("launchctl")
            .args(["bootout", &target])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
        if bootstrap(&domain, &file_arg).is_ok() {
            return Ok(());
        }
        let _ = super::write_atomically(file, old);
        let restored = bootstrap(&domain, &file_arg);
        Err(match restored {
            Ok(()) => format!(
                "launchd would not load {} from its new place; it runs from where it was",
                spec.label
            ),
            Err(error) => format!("launchd would not load {} again: {error}", spec.label),
        })
    }

    /// A bootout returns before the job is gone; bootstrapping it again
    /// right away can fail with "Input/output error" for a moment.
    fn bootstrap(domain: &str, file: &str) -> Result<(), String> {
        let mut last = String::new();
        for attempt in 0..6 {
            if attempt > 0 {
                std::thread::sleep(std::time::Duration::from_millis(500 * attempt));
            }
            match run_command("launchctl", &["bootstrap", domain, file]) {
                Ok(()) => return Ok(()),
                Err(error) => last = error,
            }
        }
        Err(last)
    }

    /// Whether launchd has the job running; None when it isn't loaded.
    pub fn running(spec: &ServiceSpec) -> Option<bool> {
        let target = format!("gui/{}/{}", current_uid().ok()?, spec.label);
        let output = Command::new("launchctl")
            .args(["print", &target])
            .output()
            .ok()?;
        if !output.status.success() {
            return None;
        }
        Some(
            String::from_utf8_lossy(&output.stdout)
                .lines()
                .any(|line| line.trim() == "state = running"),
        )
    }

    pub fn status(spec: &ServiceSpec) {
        let _ = Command::new("launchctl").args(["list", spec.label]).status();
    }

    pub fn is_active(spec: &ServiceSpec) -> Option<String> {
        let output = Command::new("launchctl")
            .args(["list", spec.label])
            .output()
            .ok()?;
        output.status.success().then(|| "active".to_string())
    }
}

// ── Anything else ─────────────────────────────────────────────────

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
mod platform {
    use super::*;

    fn unsupported() -> String {
        "services are supported on Linux (systemd --user) and macOS (launchd) only".to_string()
    }

    pub fn service_file_path(_spec: &ServiceSpec, _home_dir: &str) -> String {
        String::new()
    }
    pub fn install(_spec: &ServiceSpec) -> Result<(), String> {
        Err(unsupported())
    }
    pub fn uninstall(_spec: &ServiceSpec) -> Result<(), String> {
        Err(unsupported())
    }
    pub fn restart(_spec: &ServiceSpec) -> Result<(), String> {
        Err(unsupported())
    }
    pub fn status(_spec: &ServiceSpec) {
        eprintln!("{}", unsupported());
    }
    pub fn reload(_spec: &ServiceSpec, _file: &Path, _old: &str, _new: &str) -> Result<(), String> {
        Err(unsupported())
    }
    pub fn running(_spec: &ServiceSpec) -> Option<bool> {
        None
    }
    pub fn is_active(_spec: &ServiceSpec) -> Option<String> {
        None
    }
}

pub fn install(spec: &ServiceSpec) -> Result<(), String> {
    platform::install(spec)
}
pub fn uninstall(spec: &ServiceSpec) -> Result<(), String> {
    platform::uninstall(spec)
}
pub fn restart(spec: &ServiceSpec) -> Result<(), String> {
    platform::restart(spec)
}
pub fn status(spec: &ServiceSpec) {
    platform::status(spec)
}
pub fn is_active(spec: &ServiceSpec) -> Option<String> {
    platform::is_active(spec)
}
pub fn service_file_path(spec: &ServiceSpec, home_dir: &str) -> String {
    platform::service_file_path(spec, home_dir)
}
/// Whether the service manager has the service running; None when it can't
/// say (not installed, not loaded, no service manager).
pub fn running(spec: &ServiceSpec) -> Option<bool> {
    platform::running(spec)
}

/// Points an installed service at `to` when it runs `from`, and has the
/// service manager run it from there now. Ok(false): it doesn't run `from`.
pub fn repoint(
    spec: &ServiceSpec,
    home_dir: &Path,
    from: &Path,
    to: &Path,
) -> Result<bool, String> {
    let file = PathBuf::from(service_file_path(spec, &home_dir.to_string_lossy()));
    let Ok(old) = fs::read_to_string(&file) else {
        return Ok(false);
    };
    let Some(new) = replace_program(&old, from, to, cfg!(target_os = "macos")) else {
        return Ok(false);
    };
    platform::reload(spec, &file, &old, &new).map(|()| true)
}

#[cfg_attr(not(unix), allow(dead_code))]
fn write_atomically(file: &Path, text: &str) -> Result<(), String> {
    let tmp = file.with_extension("offdesk-tmp");
    fs::write(&tmp, text).map_err(|e| format!("could not write {}: {e}", file.display()))?;
    fs::rename(&tmp, file).map_err(|e| format!("could not write {}: {e}", file.display()))
}

#[cfg(test)]
mod program_tests {
    use super::*;

    const PLIST: &str = "<key>Label</key>\n<string>dev.offdesk.hub</string>\n<key>ProgramArguments</key>\n<array>\n        <string>/Applications/A&amp;B.app/Contents/MacOS/offdesk-hub</string>\n        <string>--listen</string>\n        <string>0.0.0.0:4317</string>\n</array>\n<key>EnvironmentVariables</key>\n<dict>\n        <key>PATH</key>\n        <string>/Applications/A&amp;B.app/Contents/MacOS:/usr/bin</string>\n</dict>";

    #[test]
    fn reads_the_program_of_either_kind_of_service_file() {
        assert_eq!(
            plist_program(PLIST),
            Some(PathBuf::from(
                "/Applications/A&B.app/Contents/MacOS/offdesk-hub"
            ))
        );
        let unit = "[Service]\nType=simple\nExecStart=\"/opt/Offdesk Dev/offdesk-hub\" \"--listen\" \"0.0.0.0:4317\"\nRestart=always";
        assert_eq!(
            unit_program(unit),
            Some(PathBuf::from("/opt/Offdesk Dev/offdesk-hub"))
        );
        assert_eq!(
            unit_program("ExecStart=/usr/bin/offdesk-node start"),
            Some(PathBuf::from("/usr/bin/offdesk-node"))
        );
        assert_eq!(
            unit_program("ExecStart=\"/a/$$b%%c\\\"d\" x"),
            Some(PathBuf::from("/a/$b%c\"d"))
        );
        assert_eq!(unit_program("[Service]\nRestart=always"), None);
    }

    #[test]
    fn a_plist_is_repointed_and_nothing_else_changes() {
        let from = Path::new("/Applications/A&B.app/Contents/MacOS/offdesk-hub");
        let to = Path::new("/Users/me/Library/Application Support/offdesk/bin/offdesk-hub");
        let new = replace_program(PLIST, from, to, true).unwrap();
        assert_eq!(plist_program(&new).as_deref(), Some(to));
        // Arguments and the PATH (tmux comes from the bundle) stay.
        assert!(new.contains("<string>--listen</string>"));
        assert!(new.contains("<string>/Applications/A&amp;B.app/Contents/MacOS:/usr/bin</string>"));
        assert_eq!(
            new.len(),
            PLIST.len() - from.to_string_lossy().len() - 4 + to.to_string_lossy().len()
        );
        // Not running `from`: left alone.
        assert_eq!(
            replace_program(
                PLIST,
                Path::new("/Users/me/.local/bin/offdesk-hub"),
                to,
                true
            ),
            None
        );
        assert_eq!(replace_program(&new, from, to, true), None);
    }

    #[test]
    fn a_unit_is_repointed_quoted_or_not() {
        let from = Path::new("/tmp/.mount_Off/usr/bin/offdesk-hub");
        let to = Path::new("/home/me/.local/share/offdesk/bin/offdesk-hub");
        let unit = format!("[Service]\nExecStart={} \"--listen\" \"0.0.0.0:4317\"\nEnvironment=\"PATH=/usr/bin\"\n", unit_argument(&from.to_string_lossy()));
        let new = replace_program(&unit, from, to, false).unwrap();
        assert_eq!(new, "[Service]\nExecStart=\"/home/me/.local/share/offdesk/bin/offdesk-hub\" \"--listen\" \"0.0.0.0:4317\"\nEnvironment=\"PATH=/usr/bin\"\n");
        let bare = "ExecStart=/usr/bin/offdesk-node start\n";
        assert_eq!(
            replace_program(
                bare,
                Path::new("/usr/bin/offdesk-node"),
                Path::new("/x y/offdesk-node"),
                false
            )
            .unwrap(),
            "ExecStart=\"/x y/offdesk-node\" start\n"
        );
        assert_eq!(replace_program(bare, Path::new("/other"), to, false), None);
    }
}

#[cfg(test)]
mod quoting_tests {
    use super::*;
    #[test]
    fn managed_connector_database_paths_remain_single_literal_arguments() {
        assert_eq!(unit_argument("/home/A B/$user%/hub.db"), "\"/home/A B/$$user%%/hub.db\"");
        assert_eq!(unit_argument("a\"b\\c\n"), "\"a\\\"b\\\\c\\n\"");
        assert_eq!(xml_text("/Users/A & B/<hub>.db"), "/Users/A &amp; B/&lt;hub&gt;.db");
    }
}
