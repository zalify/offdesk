//! Self-upgrade for `offdesk-node` triggered remotely from the Hub/App.
//!
//! Detects whether this node runs from a signed macOS `ODK.app` bundle or as a
//! standalone binary, downloads the official release asset, swaps it atomically,
//! and triggers a service restart (tmux / pty-daemon sessions stay alive).

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use offdesk_protocol::{MachineToHub, UpgradeStage};
use tokio::sync::mpsc;

use crate::hub_conn::OutboundHubMessage;

static UPGRADING: AtomicBool = AtomicBool::new(false);

const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum InstallMode {
    MacAppBundle(PathBuf),
    StandaloneBinary(PathBuf),
}

/// Strictly validates a semantic version string (`X.Y.Z`, optional leading `v`).
pub fn validate_version(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().strip_prefix('v').unwrap_or(raw.trim());
    let parts: Vec<&str> = trimmed.split('.').collect();
    if parts.len() != 3
        || parts
            .iter()
            .any(|p| p.is_empty() || p.len() > 6 || !p.bytes().all(|b| b.is_ascii_digit()))
    {
        return Err(format!("invalid target version: {raw}"));
    }
    Ok(trimmed.to_string())
}

/// Detects whether `exe` lives inside a macOS `.app` bundle or is a standalone binary.
pub fn detect_install_mode(exe: &Path) -> InstallMode {
    for ancestor in exe.ancestors() {
        if ancestor.extension().and_then(|e| e.to_str()) == Some("app") {
            return InstallMode::MacAppBundle(ancestor.to_path_buf());
        }
    }
    InstallMode::StandaloneBinary(exe.to_path_buf())
}

pub fn platform_target() -> Result<&'static str, String> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => Ok("darwin-arm64"),
        ("macos", "x86_64") => Ok("darwin-x64"),
        ("linux", "aarch64") => Ok("linux-arm64"),
        ("linux", "x86_64") => Ok("linux-x64"),
        (os, arch) => Err(format!("unsupported platform for remote upgrade: {os}/{arch}")),
    }
}

pub fn spawn_upgrade(
    request_id: String,
    target_version: String,
    send_tx: mpsc::Sender<OutboundHubMessage>,
) {
    if UPGRADING.swap(true, Ordering::SeqCst) {
        tokio::spawn(async move {
            emit_progress(
                &send_tx,
                &request_id,
                &target_version,
                UpgradeStage::Failed,
                Some("An upgrade is already in progress on this machine".to_string()),
            )
            .await;
        });
        return;
    }

    tokio::spawn(async move {
        let res = run_upgrade(&request_id, &target_version, &send_tx).await;
        if let Err(err) = res {
            tracing::warn!(error = %err, target = %target_version, "remote node self-upgrade failed");
            emit_progress(
                &send_tx,
                &request_id,
                &target_version,
                UpgradeStage::Failed,
                Some(err),
            )
            .await;
        }
        UPGRADING.store(false, Ordering::SeqCst);
    });
}

async fn emit_progress(
    send_tx: &mpsc::Sender<OutboundHubMessage>,
    request_id: &str,
    target_version: &str,
    stage: UpgradeStage,
    message: Option<String>,
) {
    let _ = send_tx
        .send(OutboundHubMessage::Json(MachineToHub::UpgradeProgress {
            request_id: request_id.to_string(),
            target_version: target_version.to_string(),
            stage,
            message,
        }))
        .await;
}

async fn run_upgrade(
    request_id: &str,
    raw_version: &str,
    send_tx: &mpsc::Sender<OutboundHubMessage>,
) -> Result<(), String> {
    let version = validate_version(raw_version)?;
    let exe = std::env::current_exe().map_err(|e| format!("failed to locate current exe: {e}"))?;
    let mode = detect_install_mode(&exe);

    emit_progress(
        send_tx,
        request_id,
        &version,
        UpgradeStage::Downloading,
        Some(format!("Downloading v{version}")),
    )
    .await;

    let client = reqwest::Client::builder()
        .timeout(DOWNLOAD_TIMEOUT)
        .user_agent(concat!("offdesk-node/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("http client error: {e}"))?;

    match mode {
        InstallMode::MacAppBundle(app_path) => {
            upgrade_mac_app_bundle(&client, &version, &app_path, request_id, send_tx).await?;
        }
        InstallMode::StandaloneBinary(bin_path) => {
            upgrade_standalone_binary(&client, &version, &bin_path, request_id, send_tx).await?;
        }
    }

    emit_progress(
        send_tx,
        request_id,
        &version,
        UpgradeStage::Restarting,
        Some(format!("Restarting offdesk-node v{version}")),
    )
    .await;

    trigger_service_restart();
    Ok(())
}

async fn upgrade_mac_app_bundle(
    client: &reqwest::Client,
    version: &str,
    app_path: &Path,
    request_id: &str,
    send_tx: &mpsc::Sender<OutboundHubMessage>,
) -> Result<(), String> {
    let (asset_name, bytes) = match download_release_asset(client, version, "Offdesk_universal.app.tar.gz").await {
        Ok(b) => ("Offdesk_universal.app.tar.gz", b),
        Err(_) => (
            "ODK_universal.app.tar.gz",
            download_release_asset(client, version, "ODK_universal.app.tar.gz").await?,
        ),
    };

    emit_progress(
        send_tx,
        request_id,
        version,
        UpgradeStage::Installing,
        Some(format!("Installing Offdesk.app v{version}")),
    )
    .await;

    let tmp_dir = std::env::temp_dir().join(format!("offdesk-upgrade-{version}-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&tmp_dir)
        .await
        .map_err(|e| format!("failed to create temp dir: {e}"))?;
    let tar_path = tmp_dir.join(asset_name);
    tokio::fs::write(&tar_path, &bytes)
        .await
        .map_err(|e| format!("failed to write archive: {e}"))?;

    let status = tokio::process::Command::new("tar")
        .args(["-xzf"])
        .arg(&tar_path)
        .arg("-C")
        .arg(&tmp_dir)
        .status()
        .await
        .map_err(|e| format!("failed to run tar: {e}"))?;
    if !status.success() {
        let _ = tokio::fs::remove_dir_all(&tmp_dir).await;
        return Err(format!("failed to extract {asset_name}"));
    }

    let extracted_app = ["Offdesk.app", "ODK.app"]
        .into_iter()
        .map(|name| tmp_dir.join(name))
        .find(|dir| dir.join("Contents/MacOS/offdesk-node").is_file());
    let Some(extracted_app) = extracted_app else {
        let _ = tokio::fs::remove_dir_all(&tmp_dir).await;
        return Err("extracted archive missing Offdesk.app/Contents/MacOS/offdesk-node".to_string());
    };

    let backup_path = app_path.with_extension("app.bak");
    let _ = tokio::fs::remove_dir_all(&backup_path).await;
    tokio::fs::rename(app_path, &backup_path)
        .await
        .map_err(|e| format!("failed to move existing app bundle: {e}"))?;
    if let Err(err) = tokio::fs::rename(&extracted_app, app_path).await {
        let _ = tokio::fs::rename(&backup_path, app_path).await;
        let _ = tokio::fs::remove_dir_all(&tmp_dir).await;
        return Err(format!("failed to move new app bundle into place: {err}"));
    }
    let _ = tokio::fs::remove_dir_all(&backup_path).await;
    let _ = tokio::fs::remove_dir_all(&tmp_dir).await;
    Ok(())
}

async fn upgrade_standalone_binary(
    client: &reqwest::Client,
    version: &str,
    bin_path: &Path,
    request_id: &str,
    send_tx: &mpsc::Sender<OutboundHubMessage>,
) -> Result<(), String> {
    let target = platform_target()?;
    let asset = format!("offdesk-node-{target}");
    let bytes = download_release_asset(client, version, &asset).await?;

    emit_progress(
        send_tx,
        request_id,
        version,
        UpgradeStage::Installing,
        Some(format!("Installing offdesk-node v{version}")),
    )
    .await;

    let tmp_path = bin_path.with_extension("new");
    tokio::fs::write(&tmp_path, &bytes)
        .await
        .map_err(|e| format!("failed to write new binary: {e}"))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        tokio::fs::set_permissions(&tmp_path, std::fs::Permissions::from_mode(0o755))
            .await
            .map_err(|e| format!("failed to chmod new binary: {e}"))?;
    }

    tokio::fs::rename(&tmp_path, bin_path)
        .await
        .map_err(|e| format!("failed to replace binary: {e}"))?;
    Ok(())
}

pub(crate) async fn download_release_asset(
    client: &reqwest::Client,
    version: &str,
    asset: &str,
) -> Result<bytes::Bytes, String> {
    let mirror = format!("https://offdesk.dev/download/v{version}/{asset}");
    if let Ok(bytes) = download_bytes(client, &mirror).await {
        return Ok(bytes);
    }
    let github = format!("https://github.com/zalify/ODK/releases/download/v{version}/{asset}");
    download_bytes(client, &github).await
}

async fn download_bytes(client: &reqwest::Client, url: &str) -> Result<bytes::Bytes, String> {
    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("download failed ({url}): {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("download failed ({url}): HTTP {}", resp.status()));
    }
    resp.bytes()
        .await
        .map_err(|e| format!("failed reading download body: {e}"))
}

fn trigger_service_restart() {
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("sh")
            .args([
                "-c",
                "sleep 1; launchctl kickstart -k \"gui/$(id -u)/dev.offdesk.node\" >/dev/null 2>&1 || true",
            ])
            .spawn();
    }
    #[cfg(target_os = "linux")]
    {
        let _ = std::process::Command::new("sh")
            .args([
                "-c",
                "sleep 1; systemctl --user restart offdesk-node >/dev/null 2>&1 || true",
            ])
            .spawn();
    }
}

/// Extracts the first `major.minor.patch` semver token from CLI `--version` output
/// (e.g. `"2.1.307 (Claude Code)"` -> `"2.1.307"`, `"codex-cli 0.122.0"` -> `"0.122.0"`).
pub fn extract_cli_semver(raw: &str) -> Option<String> {
    for token in raw.split(|c: char| c.is_whitespace() || matches!(c, '(' | ')' | ',' | ';')) {
        let trimmed = token.trim().trim_start_matches(['v', 'V']);
        if trimmed.is_empty() {
            continue;
        }
        let core = trimmed.split(['-', '+']).next().unwrap_or("");
        let mut parts = core.split('.');
        let (Some(a), Some(b), Some(c), None) =
            (parts.next(), parts.next(), parts.next(), parts.next())
        else {
            continue;
        };
        if [a, b, c]
            .iter()
            .all(|p| !p.is_empty() && p.bytes().all(|byte| byte.is_ascii_digit()))
        {
            return Some(trimmed.to_string());
        }
    }
    None
}

async fn probe_single_cli_version(agent_name: &str) -> Option<String> {
    let cmd = format!(
        "export PATH=\"$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH\"; {agent_name} --version"
    );
    let out = tokio::time::timeout(
        Duration::from_secs(10),
        tokio::process::Command::new("sh")
            .args(["-lc", &cmd])
            .output(),
    )
    .await
    .ok()?
    .ok()?;
    if !out.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    let first_line = stdout.lines().next().unwrap_or("").trim();
    extract_cli_semver(first_line)
}

pub fn format_cli_upgrade_outcome(
    agent_name: &str,
    before: Option<&str>,
    after: Option<&str>,
    combined_output: &str,
) -> String {
    let lower = combined_output.to_lowercase();
    let mentions_up_to_date = lower.contains("already up to date")
        || lower.contains("already up-to-date")
        || lower.contains("up to date")
        || lower.contains("up-to-date")
        || lower.contains("already installed")
        || lower.contains("latest version");

    match (before, after) {
        (Some(b), Some(a)) if b != a => format!("Updated v{b} -> v{a}"),
        (Some(_), Some(a)) => format!("Already up to date (v{a})"),
        (None, Some(a)) if mentions_up_to_date => format!("Already up to date (v{a})"),
        (None, Some(a)) => format!("Updated to v{a}"),
        (Some(b), None) if mentions_up_to_date => format!("Already up to date (v{b})"),
        _ if mentions_up_to_date => format!("{agent_name} CLI is already up to date"),
        _ => format!("{agent_name} CLI updated"),
    }
}

pub fn spawn_agent_cli_upgrade(
    request_id: String,
    agent: offdesk_protocol::RunAgent,
    send_tx: mpsc::Sender<OutboundHubMessage>,
) {
    tokio::spawn(async move {
        let agent_name = match agent {
            offdesk_protocol::RunAgent::Claude => "claude",
            offdesk_protocol::RunAgent::Codex => "codex",
            offdesk_protocol::RunAgent::Antigravity => "agy",
            offdesk_protocol::RunAgent::Other => return,
        };
        let target_label = format!("{agent_name}-cli");
        let before_version = probe_single_cli_version(agent_name).await;
        emit_progress(
            &send_tx,
            &request_id,
            &target_label,
            UpgradeStage::Downloading,
            Some(format!("Updating {agent_name} CLI…")),
        )
        .await;

        let script = match agent {
            offdesk_protocol::RunAgent::Claude => {
                "export PATH=\"$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH\"; claude update"
            }
            offdesk_protocol::RunAgent::Antigravity => {
                "export PATH=\"$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH\"; agy update"
            }
            offdesk_protocol::RunAgent::Codex => {
                "export PATH=\"$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH\"; if command -v brew >/dev/null 2>&1 && brew list --formula codex >/dev/null 2>&1; then brew upgrade codex; elif command -v brew >/dev/null 2>&1 && brew list --cask codex >/dev/null 2>&1; then brew upgrade --cask codex; else codex update; fi"
            }
            offdesk_protocol::RunAgent::Other => return,
        };

        let result = tokio::time::timeout(
            Duration::from_secs(180),
            tokio::process::Command::new("sh")
                .args(["-lc", script])
                .output(),
        )
        .await;

        match result {
            Ok(Ok(output)) if output.status.success() => {
                let combined_output = format!(
                    "{}\n{}",
                    String::from_utf8_lossy(&output.stdout),
                    String::from_utf8_lossy(&output.stderr)
                );
                let mut probed_after: Option<String> = None;
                if let Ok(agents) = tokio::task::spawn_blocking(crate::agent_start::probe).await {
                    probed_after = agents
                        .iter()
                        .find(|a| a.agent == agent)
                        .and_then(|a| a.version.as_deref())
                        .and_then(extract_cli_semver);
                    let _ = send_tx
                        .send(OutboundHubMessage::Json(MachineToHub::InstalledAgents {
                            agents,
                        }))
                        .await;
                }
                let after_version = match probed_after {
                    Some(v) => Some(v),
                    None => probe_single_cli_version(agent_name).await,
                };
                let summary = format_cli_upgrade_outcome(
                    agent_name,
                    before_version.as_deref(),
                    after_version.as_deref(),
                    &combined_output,
                );
                emit_progress(
                    &send_tx,
                    &request_id,
                    &target_label,
                    UpgradeStage::Completed,
                    Some(summary),
                )
                .await;
            }
            Ok(Ok(output)) => {
                let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
                let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
                let msg = if !stderr.is_empty() { stderr } else { stdout };
                emit_progress(
                    &send_tx,
                    &request_id,
                    &target_label,
                    UpgradeStage::Failed,
                    Some(if msg.is_empty() {
                        format!("{agent_name} update exited with {}", output.status)
                    } else {
                        msg.chars().take(240).collect()
                    }),
                )
                .await;
            }
            Ok(Err(err)) => {
                emit_progress(
                    &send_tx,
                    &request_id,
                    &target_label,
                    UpgradeStage::Failed,
                    Some(format!("failed to run {agent_name} update: {err}")),
                )
                .await;
            }
            Err(_) => {
                emit_progress(
                    &send_tx,
                    &request_id,
                    &target_label,
                    UpgradeStage::Failed,
                    Some(format!("{agent_name} update timed out")),
                )
                .await;
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_semver_strictly() {
        assert_eq!(validate_version("0.49.5").unwrap(), "0.49.5");
        assert_eq!(validate_version("v0.49.6").unwrap(), "0.49.6");
        assert!(validate_version("0.49").is_err());
        assert!(validate_version("0.49.5; rm -rf /").is_err());
        assert!(validate_version("../0.49.5").is_err());
    }

    #[test]
    fn extracts_semver_and_formats_cli_upgrade_outcome() {
        assert_eq!(extract_cli_semver("2.1.307 (Claude Code)").as_deref(), Some("2.1.307"));
        assert_eq!(extract_cli_semver("codex-cli 0.122.0").as_deref(), Some("0.122.0"));
        assert_eq!(extract_cli_semver("agy v1.4.2-beta.1").as_deref(), Some("1.4.2-beta.1"));
        assert_eq!(extract_cli_semver("no version here"), None);

        assert_eq!(
            format_cli_upgrade_outcome("claude", Some("2.1.305"), Some("2.1.307"), ""),
            "Updated v2.1.305 -> v2.1.307"
        );
        assert_eq!(
            format_cli_upgrade_outcome("claude", Some("2.1.307"), Some("2.1.307"), ""),
            "Already up to date (v2.1.307)"
        );
        assert_eq!(
            format_cli_upgrade_outcome("codex", None, Some("0.122.0"), "codex 0.122.0 already installed"),
            "Already up to date (v0.122.0)"
        );
        assert_eq!(
            format_cli_upgrade_outcome("agy", None, Some("1.4.2"), "Downloaded and installed"),
            "Updated to v1.4.2"
        );
    }

    #[test]
    fn detects_app_bundle_vs_standalone() {
        assert_eq!(
            detect_install_mode(Path::new("/Applications/ODK.app/Contents/MacOS/offdesk-node")),
            InstallMode::MacAppBundle(PathBuf::from("/Applications/ODK.app"))
        );
        assert_eq!(
            detect_install_mode(Path::new("/Users/me/.local/bin/offdesk-node")),
            InstallMode::StandaloneBinary(PathBuf::from("/Users/me/.local/bin/offdesk-node"))
        );
    }
}
