//! Versions for update prompts and remote one-click Hub/Node upgrades.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use axum::{
    extract::{Path as AxumPath, Query, State},
    http::StatusCode,
    response::{IntoResponse, Json, Response},
    routing::{get, post},
    Router,
};
use offdesk_protocol::{BrowserEvent, HubToMachine, UpgradeStage};
use serde::{Deserialize, Serialize};

use crate::versions::{is_newer, latest_release, HUB_VERSION};
use crate::{auth::AuthUser, AppState};

/// Minimum node version that understands native `HubToMachine::UpgradeNode`.
const NATIVE_UPGRADE_MIN_VERSION: &str = "0.49.6";

static HUB_UPGRADING: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Serialize, PartialEq)]
pub struct HubVersion {
    /// This hub's version. Its web interface is built into the same binary,
    /// so this is also the version of the interface it serves.
    pub hub: &'static str,
    /// The newest hub/node/CLI release, once the hub has looked it up.
    pub latest: Option<String>,
    pub update_available: bool,
    /// Present when the desktop app manages this hub's binaries: they follow
    /// releases on their own, and this is how the last update went.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub managed: Option<crate::managed_update::ManagedStatus>,
    /// What this hub can do that older hubs can't, for the app to pick a path by
    /// (`task-ai-cloud-write-back`: it saves local AI task drafts to Cloud itself).
    pub capabilities: &'static [&'static str],
}

/// See `HubVersion::capabilities`.
pub const CAPABILITIES: &[&str] = &[crate::task_ai_writeback::CAPABILITY];

#[derive(Debug, Serialize, PartialEq)]
pub struct MachineVersion {
    pub id: String,
    pub name: String,
    /// None: a node from before 0.23, which doesn't report its version.
    pub version: Option<String>,
    pub update_available: bool,
}

#[derive(Debug, Deserialize, Default)]
pub struct UpgradeRequest {
    #[serde(default)]
    pub target_version: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct UpgradeAccepted {
    pub ok: bool,
    pub target_version: String,
    pub mode: &'static str,
    pub request_id: String,
}

fn hub_version(latest: Option<String>) -> HubVersion {
    let update_available = latest
        .as_deref()
        .is_some_and(|latest| is_newer(latest, HUB_VERSION));
    HubVersion {
        hub: HUB_VERSION,
        latest,
        update_available,
        managed: crate::managed_update::status(),
        capabilities: CAPABILITIES,
    }
}

fn machine_version(
    id: String,
    name: String,
    version: Option<String>,
    latest: Option<&str>,
) -> MachineVersion {
    let update_available = match (latest, version.as_deref()) {
        (Some(latest), Some(version)) => is_newer(latest, version),
        // A node that doesn't report a version is older than any release
        // that does.
        (Some(_), None) => true,
        (None, _) => false,
    };
    MachineVersion {
        id,
        name,
        version,
        update_available,
    }
}

/// Strictly validates `X.Y.Z` (optional leading `v`) so version strings can never
/// inject shell metacharacters or path traversal.
pub fn validate_semver(raw: &str) -> Result<String, String> {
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

fn supports_native_upgrade(node_version: Option<&str>) -> bool {
    let Some(ver) = node_version else {
        return false;
    };
    !is_newer(NATIVE_UPGRADE_MIN_VERSION, ver)
}

/// Builds a self-contained one-shot upgrade script for legacy nodes (`< 0.49.6`)
/// that do not yet understand `HubToMachine::UpgradeNode`.
pub fn build_legacy_upgrade_command(version: &str, os: &str) -> String {
    let os_lower = os.to_lowercase();
    if os_lower.contains("mac") || os_lower.contains("darwin") {
        format!(
            concat!(
                "set -e; ",
                "VER={ver}; ",
                "ARCH=$(uname -m); ",
                "if [ \"$ARCH\" = \"arm64\" ]; then TARGET=darwin-arm64; else TARGET=darwin-x64; fi; ",
                "TMP=$(mktemp -d /tmp/odk-upgrade-XXXXXX); ",
                "PLIST=\"$HOME/Library/LaunchAgents/dev.offdesk.node.plist\"; ",
                "if [ -f \"$PLIST\" ] && grep -qE '/Applications/(Offdesk|ODK)\\.app' \"$PLIST\"; then ",
                "  APP_DEST=$(grep -q '/Applications/Offdesk.app' \"$PLIST\" && echo '/Applications/Offdesk.app' || echo '/Applications/ODK.app'); ",
                "  (curl -fSL \"https://offdesk.dev/download/v$VER/Offdesk_universal.app.tar.gz\" -o \"$TMP/app.tar.gz\" || curl -fSL \"https://github.com/zalify/ODK/releases/download/v$VER/Offdesk_universal.app.tar.gz\" -o \"$TMP/app.tar.gz\" || curl -fSL \"https://offdesk.dev/download/v$VER/ODK_universal.app.tar.gz\" -o \"$TMP/app.tar.gz\" || curl -fSL \"https://github.com/zalify/ODK/releases/download/v$VER/ODK_universal.app.tar.gz\" -o \"$TMP/app.tar.gz\"); ",
                "  tar -xzf \"$TMP/app.tar.gz\" -C \"$TMP\"; ",
                "  SRC_APP=$(test -d \"$TMP/Offdesk.app\" && echo \"$TMP/Offdesk.app\" || echo \"$TMP/ODK.app\"); ",
                "  test -x \"$SRC_APP/Contents/MacOS/offdesk-node\"; ",
                "  rm -rf \"$APP_DEST.bak\"; ",
                "  mv \"$APP_DEST\" \"$APP_DEST.bak\"; ",
                "  mv \"$SRC_APP\" \"$APP_DEST\"; ",
                "  rm -rf \"$APP_DEST.bak\"; ",
                "else ",
                "  DEST=$(command -v offdesk-node || echo \"$HOME/.local/bin/offdesk-node\"); ",
                "  mkdir -p \"$(dirname \"$DEST\")\"; ",
                "  (curl -fSL \"https://offdesk.dev/download/v$VER/offdesk-node-$TARGET\" -o \"$DEST.new\" || curl -fSL \"https://github.com/zalify/ODK/releases/download/v$VER/offdesk-node-$TARGET\" -o \"$DEST.new\"); ",
                "  chmod +x \"$DEST.new\"; ",
                "  mv \"$DEST.new\" \"$DEST\"; ",
                "fi; ",
                "rm -rf \"$TMP\"; ",
                "launchctl kickstart -k \"gui/$(id -u)/dev.offdesk.node\" >/dev/null 2>&1 || true; ",
                "exit 0"
            ),
            ver = version
        )
    } else {
        format!(
            concat!(
                "set -e; ",
                "VER={ver}; ",
                "ARCH=$(uname -m); ",
                "if [ \"$ARCH\" = \"aarch64\" ] || [ \"$ARCH\" = \"arm64\" ]; then TARGET=linux-arm64; else TARGET=linux-x64; fi; ",
                "DEST=$(command -v offdesk-node || echo \"$HOME/.local/bin/offdesk-node\"); ",
                "mkdir -p \"$(dirname \"$DEST\")\"; ",
                "  (curl -fSL \"https://offdesk.dev/download/v$VER/offdesk-node-$TARGET\" -o \"$DEST.new\" || curl -fSL \"https://github.com/zalify/ODK/releases/download/v$VER/offdesk-node-$TARGET\" -o \"$DEST.new\"); ",
                "chmod +x \"$DEST.new\"; ",
                "mv \"$DEST.new\" \"$DEST\"; ",
                "systemctl --user restart offdesk-node >/dev/null 2>&1 || true; ",
                "exit 0"
            ),
            ver = version
        )
    }
}

/// No sign-in needed: a phone checks the hub's version before it pairs, to
/// warn when the hub would show an older interface than the app.
///
/// `?refresh=1` (the app's refresh button) looks for a new release first instead of
/// answering from the hourly check.
async fn get_version(Query(query): Query<VersionQuery>) -> Json<HubVersion> {
    let latest = if query.refresh.as_deref().is_some_and(|v| v == "1" || v == "true") {
        crate::versions::check_latest_release_now().await
    } else {
        latest_release()
    };
    let version = hub_version(latest);
    if version.update_available && version.managed.as_ref().is_some_and(|m| m.auto_follow) {
        crate::managed_update::nudge();
    }
    Json(version)
}

#[derive(Debug, Deserialize, Default)]
struct VersionQuery {
    #[serde(default)]
    refresh: Option<String>,
}

async fn get_machine_versions(
    auth_user: AuthUser,
    State(state): State<AppState>,
) -> Json<Vec<MachineVersion>> {
    let latest = latest_release();
    let machines = state
        .manager
        .machine_versions_for_user(&auth_user.user_id)
        .await;
    Json(
        machines
            .into_iter()
            .map(|(info, version)| machine_version(info.id, info.name, version, latest.as_deref()))
            .collect(),
    )
}

/// Remotely upgrades an online machine's `offdesk-node` (or `ODK.app`).
/// Uses native `HubToMachine::UpgradeNode` on nodes `>= 0.49.6` and automatically
/// falls back to a one-shot upgrade command on older nodes (e.g. `0.47.0`).
async fn upgrade_machine(
    State(state): State<AppState>,
    auth_user: AuthUser,
    AxumPath(machine_id): AxumPath<String>,
    body: Option<Json<UpgradeRequest>>,
) -> Response {
    if !state
        .manager
        .user_can_access_machine(&auth_user.user_id, &machine_id)
        .await
        || !auth_user.may_reach_machine(&state.db, &machine_id)
    {
        return (StatusCode::NOT_FOUND, "Machine not found").into_response();
    }

    let Some((node_ver, os, home_dir)) = state
        .manager
        .online_machine_upgrade_info(&machine_id)
        .await
    else {
        return (StatusCode::CONFLICT, "Machine is offline").into_response();
    };

    let requested = body
        .and_then(|Json(b)| b.target_version)
        .or_else(latest_release)
        .unwrap_or_else(|| HUB_VERSION.to_string());
    let target_version = match validate_semver(&requested) {
        Ok(v) => v,
        Err(e) => return (StatusCode::BAD_REQUEST, e).into_response(),
    };

    let request_id = uuid::Uuid::new_v4().to_string();
    let use_native = supports_native_upgrade(node_ver.as_deref());

    if use_native {
        if let Err(err) = state
            .manager
            .send_to_machine(
                &machine_id,
                HubToMachine::UpgradeNode {
                    request_id: request_id.clone(),
                    target_version: target_version.clone(),
                },
            )
            .await
        {
            return (StatusCode::BAD_GATEWAY, format!("Failed to reach machine: {err}"))
                .into_response();
        }
        return (
            StatusCode::ACCEPTED,
            Json(UpgradeAccepted {
                ok: true,
                target_version,
                mode: "native",
                request_id,
            }),
        )
            .into_response();
    }

    // Legacy node fallback (< 0.49.6): run one-shot upgrade script in a transient terminal.
    let cmd = build_legacy_upgrade_command(&target_version, &os);
    let cwd = if home_dir.is_empty() {
        ".".to_string()
    } else {
        home_dir
    };

    state.manager.broadcast_to_user(
        auth_user.user_id.clone(),
        BrowserEvent::MachineUpgradeProgress {
            machine_id: machine_id.clone(),
            target_version: target_version.clone(),
            stage: UpgradeStage::Downloading,
            message: Some(format!("Upgrading legacy node to v{target_version}")),
        },
    );

    if let Err(err) = state
        .manager
        .send_to_machine(
            &machine_id,
            HubToMachine::CreateTerminal {
                request_id: request_id.clone(),
                cwd,
                cols: 80,
                rows: 24,
                startup_command: Some(cmd),
                agent_start: None,
            },
        )
        .await
    {
        return (StatusCode::BAD_GATEWAY, format!("Failed to reach machine: {err}"))
            .into_response();
    }

    (
        StatusCode::ACCEPTED,
        Json(UpgradeAccepted {
            ok: true,
            target_version,
            mode: "legacy_terminal",
            request_id,
        }),
    )
        .into_response()
}

/// Upgrades this `offdesk-hub` process (either the signed macOS `ODK.app` bundle
/// or standalone `offdesk-hub` binary) and restarts it.
async fn upgrade_hub(
    State(state): State<AppState>,
    auth_user: AuthUser,
    body: Option<Json<UpgradeRequest>>,
) -> Response {
    if auth_user.access.is_some() {
        return (StatusCode::FORBIDDEN, "Full access required to upgrade hub").into_response();
    }
    let requested = body
        .and_then(|Json(b)| b.target_version)
        .or_else(latest_release);
    let Some(raw_ver) = requested else {
        return (StatusCode::BAD_REQUEST, "No target version available").into_response();
    };
    let target_version = match validate_semver(&raw_ver) {
        Ok(v) => v,
        Err(e) => return (StatusCode::BAD_REQUEST, e).into_response(),
    };

    if HUB_UPGRADING.swap(true, Ordering::SeqCst) {
        return (StatusCode::CONFLICT, "Hub upgrade already in progress").into_response();
    }

    let request_id = uuid::Uuid::new_v4().to_string();
    let user_id = auth_user.user_id.clone();
    let manager = state.manager.clone();
    let ver_bg = target_version.clone();

    tokio::spawn(async move {
        let res = perform_hub_self_upgrade(&ver_bg, &user_id, &manager).await;
        if let Err(err) = res {
            tracing::warn!(error = %err, target = %ver_bg, "hub self-upgrade failed");
            manager.broadcast_to_user(
                user_id,
                BrowserEvent::HubUpgradeProgress {
                    target_version: ver_bg,
                    stage: UpgradeStage::Failed,
                    message: Some(err),
                },
            );
        }
        HUB_UPGRADING.store(false, Ordering::SeqCst);
    });

    (
        StatusCode::ACCEPTED,
        Json(UpgradeAccepted {
            ok: true,
            target_version,
            mode: "hub_self_upgrade",
            request_id,
        }),
    )
        .into_response()
}

async fn perform_hub_self_upgrade(
    version: &str,
    user_id: &str,
    manager: &crate::machine_manager::MachineManager,
) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| format!("failed to locate hub exe: {e}"))?;
    let broadcast = |stage: UpgradeStage, message: String| {
        manager.broadcast_to_user(
            user_id.to_string(),
            BrowserEvent::HubUpgradeProgress {
                target_version: version.to_string(),
                stage,
                message: Some(message),
            },
        );
    };

    // The copy the desktop app manages: the same update it makes on its own,
    // with a restart that is checked and rolled back.
    if let Some(dir) = offdesk_protocol::managed::current_dir() {
        return crate::managed_update::run_update(
            &dir,
            version,
            offdesk_protocol::managed::Source::Manual,
            &crate::managed_update::listen(),
            |stage, message| {
                broadcast(
                    match stage {
                        crate::managed_update::Stage::Downloading => UpgradeStage::Downloading,
                        crate::managed_update::Stage::Installing => UpgradeStage::Installing,
                        crate::managed_update::Stage::Restarting => UpgradeStage::Restarting,
                    },
                    message,
                )
            },
        )
        .await;
    }
    // Inside a signed app bundle: never rewritten in place. The app moves its
    // services to the managed copy when it opens.
    if find_mac_app_bundle(&exe).is_some() {
        return Err(
            "This Hub runs from inside the Offdesk app, which can't be changed in place. \
                    Open the app once: it moves the Hub to a copy that follows releases by itself."
                .to_string(),
        );
    }

    broadcast(
        UpgradeStage::Downloading,
        format!("Downloading Hub v{version}"),
    );
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .user_agent(concat!("offdesk-hub/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("http client error: {e}"))?;
    let asset = offdesk_protocol::release::asset("offdesk-hub")?;
    // Checked against the release's hashes when they can be found; an
    // install-script hub that can't find them updates as it always has.
    let expected = crate::managed_update::expected_digests(&client, version)
        .await
        .ok()
        .and_then(|(assets, _)| assets.get(&asset).cloned());
    let bytes = match expected {
        Some(expected) => {
            crate::managed_update::download_verified(&client, version, &asset, &expected).await?
        }
        None => fetch_release_asset(&client, version, &asset).await?,
    };
    broadcast(
        UpgradeStage::Installing,
        format!("Installing offdesk-hub v{version}"),
    );
    let tmp_bin = exe.with_extension("new");
    tokio::fs::write(&tmp_bin, &bytes)
        .await
        .map_err(|e| format!("failed to write new hub binary: {e}"))?;
    offdesk_protocol::managed::make_executable(&tmp_bin)
        .map_err(|e| format!("failed to chmod hub binary: {e}"))?;
    offdesk_protocol::managed::strip_quarantine(&tmp_bin);
    offdesk_protocol::release::replace_binary(&tmp_bin, &exe)
        .map_err(|e| format!("failed to replace hub binary: {e}"))?;

    broadcast(
        UpgradeStage::Restarting,
        format!("Restarting Hub v{version}"),
    );
    // The Cloud connector runs the same binary: it restarts with the hub, or
    // it keeps running the old one until the machine restarts.
    let home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_default();
    let cloud = offdesk_protocol::service::named(
        offdesk_protocol::service::CLOUD.0,
        offdesk_protocol::service::CLOUD.1,
    );
    let with_cloud = offdesk_protocol::service::installed_program(&cloud, &home).as_deref()
        == Some(exe.as_path());
    #[cfg(target_os = "macos")]
    {
        let cloud = if with_cloud {
            "launchctl kickstart -k \"gui/$(id -u)/dev.offdesk.cloud\" >/dev/null 2>&1; "
        } else {
            ""
        };
        let _ = std::process::Command::new("sh")
            .args([
                "-c",
                &format!("sleep 1; {cloud}launchctl kickstart -k \"gui/$(id -u)/dev.offdesk.hub\" >/dev/null 2>&1 || true"),
            ])
            .spawn();
    }
    #[cfg(target_os = "linux")]
    {
        let cloud = if with_cloud {
            "systemctl --user restart offdesk-cloud >/dev/null 2>&1; "
        } else {
            ""
        };
        let _ = std::process::Command::new("sh")
            .args([
                "-c",
                &format!(
                    "sleep 1; {cloud}systemctl --user restart offdesk-hub >/dev/null 2>&1 || true"
                ),
            ])
            .spawn();
    }
    #[cfg(windows)]
    {
        if with_cloud {
            offdesk_protocol::service::restart_later(&[offdesk_protocol::service::CLOUD.0, "offdesk-hub"]);
        } else {
            offdesk_protocol::service::restart_later(&["offdesk-hub"]);
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
    let _ = with_cloud;

    Ok(())
}

fn find_mac_app_bundle(exe: &Path) -> Option<PathBuf> {
    exe.ancestors()
        .find(|p| p.extension().and_then(|e| e.to_str()) == Some("app"))
        .map(Path::to_path_buf)
}

async fn fetch_release_asset(
    client: &reqwest::Client,
    version: &str,
    asset: &str,
) -> Result<bytes::Bytes, String> {
    let mirror = format!("https://offdesk.dev/download/v{version}/{asset}");
    if let Ok(bytes) = fetch_bytes(client, &mirror).await {
        return Ok(bytes);
    }
    let github = format!("https://github.com/zalify/ODK/releases/download/v{version}/{asset}");
    fetch_bytes(client, &github).await
}

async fn fetch_bytes(client: &reqwest::Client, url: &str) -> Result<bytes::Bytes, String> {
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
        .map_err(|e| format!("failed reading response body: {e}"))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/version", get(get_version))
        .route("/api/machines/versions", get(get_machine_versions))
        .route("/api/machines/{machine_id}/upgrade", post(upgrade_machine))
        .route("/api/hub/upgrade", post(upgrade_hub))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_hub_is_behind_only_when_a_newer_release_is_known() {
        assert!(!hub_version(None).update_available);
        assert!(!hub_version(Some(HUB_VERSION.to_string())).update_available);
        assert!(hub_version(Some("9999.0.0".to_string())).update_available);
    }

    #[test]
    fn a_node_without_a_version_is_behind_once_a_release_is_known() {
        let old = machine_version("m".into(), "macbook".into(), None, Some("0.23.0"));
        assert!(old.update_available);
        let current = machine_version("m".into(), "mini".into(), Some("0.23.0".into()), Some("0.23.0"));
        assert!(!current.update_available);
        let unknown = machine_version("m".into(), "mini".into(), None, None);
        assert!(!unknown.update_available);
    }

    #[test]
    fn validates_semver_and_legacy_threshold() {
        assert_eq!(validate_semver("v0.49.6").unwrap(), "0.49.6");
        assert_eq!(validate_semver("v2026.1221.0").unwrap(), "2026.1221.0");
        assert_eq!(validate_semver("2027.105.12").unwrap(), "2027.105.12");
        assert!(validate_semver("0.49.6;whoami").is_err());
        assert!(!supports_native_upgrade(None));
        assert!(!supports_native_upgrade(Some("0.47.0")));
        assert!(!supports_native_upgrade(Some("0.49.5")));
        assert!(supports_native_upgrade(Some("0.49.6")));
        assert!(supports_native_upgrade(Some("0.50.0")));
    }

    #[test]
    fn legacy_upgrade_script_targets_macos_and_linux() {
        let mac = build_legacy_upgrade_command("0.49.5", "macos");
        assert!(mac.contains("VER=0.49.5"));
        assert!(mac.contains("launchctl kickstart"));
        let linux = build_legacy_upgrade_command("0.49.5", "linux");
        assert!(linux.contains("VER=0.49.5"));
        assert!(linux.contains("systemctl --user restart offdesk-node"));
    }
}
