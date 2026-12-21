//! Keeps the `offdesk` CLI on this machine at least as new as `offdesk-node`.
//!
//! A remote upgrade or an app update replaces `offdesk-hub` and `offdesk-node` (the app
//! bundles only those two), but agents and their hooks run the separately installed
//! `offdesk` CLI. Left behind, it lacks newer commands (`offdesk chat` …) while the
//! settings page shows the machine as current. So once per node process, after the
//! tools are probed, an older CLI is replaced with the release matching this node.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use crate::self_upgrade::{download_release_asset, extract_cli_semver};

static STARTED: AtomicBool = AtomicBool::new(false);

const VERSION_TIMEOUT: Duration = Duration::from_secs(10);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(120);
/// A release CLI is well over this; anything smaller is an error page, not a binary.
const MIN_BINARY_BYTES: usize = 1024 * 1024;

pub fn spawn(cli: PathBuf) {
    if STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    tokio::spawn(async move {
        let node_version = env!("CARGO_PKG_VERSION");
        match sync(&cli, node_version).await {
            Ok(Some(from)) => tracing::info!(
                cli = %cli.display(),
                from = %from,
                to = node_version,
                "updated the offdesk CLI to match offdesk-node"
            ),
            Ok(None) => {}
            Err(err) => tracing::warn!(
                cli = %cli.display(),
                error = %err,
                "could not update the offdesk CLI to match offdesk-node"
            ),
        }
    });
}

/// Replaces `cli` with release `node_version` when it is older; returns the old version.
async fn sync(cli: &Path, node_version: &str) -> Result<Option<String>, String> {
    if !replaceable(cli).await {
        return Ok(None);
    }
    let Some(current) = cli_version(cli).await else {
        return Ok(None);
    };
    if !is_older(&current, node_version) {
        return Ok(None);
    }

    let asset = offdesk_protocol::release::asset("offdesk")?;
    let client = reqwest::Client::builder()
        .timeout(DOWNLOAD_TIMEOUT)
        .user_agent(concat!("offdesk-node/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("http client error: {e}"))?;
    let bytes = download_release_asset(&client, node_version, &asset).await?;
    if bytes.len() < MIN_BINARY_BYTES {
        return Err(format!(
            "{asset} v{node_version} is only {} bytes",
            bytes.len()
        ));
    }

    // Write beside it and rename over it: a running `offdesk` keeps its old file.
    let tmp = cli.with_file_name(".offdesk.new");
    tokio::fs::write(&tmp, &bytes)
        .await
        .map_err(|e| format!("failed to write {}: {e}", tmp.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Err(e) =
            tokio::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755)).await
        {
            let _ = tokio::fs::remove_file(&tmp).await;
            return Err(format!("failed to make {} executable: {e}", tmp.display()));
        }
    }
    if cli_version(&tmp).await.as_deref() != Some(node_version) {
        let _ = tokio::fs::remove_file(&tmp).await;
        return Err(format!(
            "downloaded {asset} does not report v{node_version}"
        ));
    }
    if let Err(e) = offdesk_protocol::release::replace_binary(&tmp, cli) {
        let _ = tokio::fs::remove_file(&tmp).await;
        return Err(format!("failed to replace {}: {e}", cli.display()));
    }

    let cli = cli.to_path_buf();
    let _ = tokio::task::spawn_blocking(move || crate::agent_start::ensure_skill(&cli)).await;
    Ok(Some(current))
}

/// Only a plain file we installed: a symlink belongs to a package manager (Homebrew …)
/// and a cargo build is someone's working copy.
async fn replaceable(cli: &Path) -> bool {
    let Ok(meta) = tokio::fs::symlink_metadata(cli).await else {
        return false;
    };
    meta.file_type().is_file() && !is_cargo_build(cli)
}

fn is_cargo_build(path: &Path) -> bool {
    let parts: Vec<_> = path.components().map(|c| c.as_os_str()).collect();
    parts
        .windows(2)
        .any(|w| w[0] == "target" && (w[1] == "debug" || w[1] == "release"))
}

async fn cli_version(cli: &Path) -> Option<String> {
    let output = tokio::time::timeout(
        VERSION_TIMEOUT,
        tokio::process::Command::new(cli)
            .arg("--version")
            .stdin(std::process::Stdio::null())
            .output(),
    )
    .await
    .ok()?
    .ok()?;
    if !output.status.success() {
        return None;
    }
    extract_cli_semver(&String::from_utf8_lossy(&output.stdout))
}

/// `a` < `b` for `X.Y.Z` versions; anything unparseable is never older.
fn is_older(a: &str, b: &str) -> bool {
    fn parse(v: &str) -> Option<(u64, u64, u64)> {
        let mut parts = v.trim().trim_start_matches('v').split('.');
        let version = (
            parts.next()?.parse().ok()?,
            parts.next()?.parse().ok()?,
            parts.next()?.split(['-', '+']).next()?.parse().ok()?,
        );
        parts.next().is_none().then_some(version)
    }
    matches!((parse(a), parse(b)), (Some(a), Some(b)) if a < b)
}

// POSIX shells, modes and fake binaries throughout
#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn scratch_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("offdesk-cli-sync-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn older_compares_numerically() {
        assert!(is_older("0.50.4", "0.55.0"));
        assert!(is_older("0.9.9", "0.10.0"));
        assert!(!is_older("0.55.0", "0.55.0"));
        assert!(!is_older("0.56.0", "0.55.0"));
        assert!(!is_older("garbage", "0.55.0"));
        assert!(!is_older("0.50.4", "dev"));
    }

    #[test]
    fn cargo_builds_are_left_alone() {
        assert!(is_cargo_build(Path::new(
            "/Users/a/src/offdesk/target/release/offdesk"
        )));
        assert!(is_cargo_build(Path::new(
            "/Users/a/src/offdesk/target/debug/offdesk"
        )));
        assert!(!is_cargo_build(Path::new("/Users/a/.local/bin/offdesk")));
        assert!(!is_cargo_build(Path::new("/usr/local/bin/offdesk")));
    }

    #[tokio::test]
    async fn symlinks_and_missing_files_are_not_replaced() {
        let dir = scratch_dir();
        let real = dir.join("offdesk-real");
        std::fs::write(&real, b"#!/bin/sh\necho offdesk 0.1.0\n").unwrap();
        let link = dir.join("offdesk");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        assert!(replaceable(&real).await);
        assert!(!replaceable(&link).await);
        assert!(!replaceable(&dir.join("missing")).await);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_current_cli_is_left_as_is() {
        use std::os::unix::fs::PermissionsExt;
        let dir = scratch_dir();
        let cli = dir.join("offdesk");
        std::fs::write(&cli, b"#!/bin/sh\necho offdesk 0.55.0\n").unwrap();
        std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(cli_version(&cli).await.as_deref(), Some("0.55.0"));
        assert_eq!(sync(&cli, "0.55.0").await, Ok(None));
        assert_eq!(sync(&cli, "0.54.0").await, Ok(None));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
