//! A hub the desktop app manages follows Hub releases by itself: the binary
//! OTA, next to the Web UI's.
//!
//! The app's services run the copy in `offdesk_protocol::managed::bin_dir`
//! (not the signed app bundle, which only an app update replaces). When this
//! hub runs from there, it looks for a new `v*` release about every 50
//! minutes (and right away when the refresh button finds one), and installs
//! it on its own:
//!
//! 1. the expected SHA-256 of `offdesk-hub-<target>` and
//!    `offdesk-node-<target>`: from the release's signed manifest
//!    (`offdesk-binaries.json`, Ed25519, the Web UI's release key) when it has
//!    one, otherwise from GitHub's own record of the assets (the API's
//!    `digest`, computed by GitHub at upload). Never from the mirror alone;
//! 2. both binaries, from offdesk.dev first and GitHub second, each checked
//!    against its hash; each must also run and print the release's version;
//! 3. they replace the copy (the old ones kept as `.bak`), and a watcher —
//!    the old hub binary, in its own session so restarting the hub doesn't
//!    take it down — restarts the hub, the Cloud connector and the node,
//!    waits for the hub to answer with the new version and the node to stay
//!    up, and otherwise puts the `.bak` binaries back and restarts again.
//!
//! The outcome goes to `update.json` beside the binaries, which
//! `/api/version` reports for Settings › versions. A release whose binaries
//! didn't come up is not tried again on its own; the update button can.
//! `OFFDESK_NO_AUTO_UPDATE` (or `OFFDESK_NO_UPDATE_CHECK`) turns it off.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use std::time::Duration;

use base64::Engine;
use offdesk_protocol::managed::{
    self, Outcome, Pending, Source, UpdateResult, UpdateState, BINARIES, HUB,
};
use offdesk_protocol::service;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::sync::Notify;

use crate::versions::{is_newer, HUB_VERSION};

/// The public half of the key that signs `offdesk-binaries.json`: the Web UI
/// release key (`OFFDESK_UI_PUBLIC_KEY`) unless the build names another.
const RELEASE_PUBLIC_KEY: &str = match option_env!("OFFDESK_RELEASE_PUBLIC_KEY") {
    Some(key) => key,
    None => "XMh18oZpdbfiVVy6d6ljBpSO2ClY3gbXee0fiM9QLWw=",
};
pub const MANIFEST_ASSET: &str = "offdesk-binaries.json";
const MIRROR: &str = "https://offdesk.dev/download";
const GITHUB_DOWNLOAD: &str = "https://github.com/zalify/offdesk/releases/download";
const GITHUB_API: &str = "https://api.github.com/repos/zalify/offdesk/releases/tags";

/// A release binary is well over this; anything smaller is an error page.
const MIN_BINARY: usize = 1024 * 1024;
const MAX_BINARY: usize = 256 * 1024 * 1024;
const MAX_MANIFEST: usize = 64 * 1024;

const FIRST_CHECK: Duration = Duration::from_secs(3 * 60);
/// With the jitter, under the hour the release check promises.
const CHECK_EVERY: Duration = Duration::from_secs(50 * 60);
const JITTER: u64 = 8 * 60;

/// How long the watcher waits for the new hub to answer.
const HUB_WAIT: Duration = Duration::from_secs(90);
const POLL: Duration = Duration::from_secs(2);
/// The node has to stay up this long after the hub is back.
const NODE_SETTLE: Duration = Duration::from_secs(10);

static UPDATING: AtomicBool = AtomicBool::new(false);
static NUDGE: OnceLock<Notify> = OnceLock::new();
static LISTEN: OnceLock<String> = OnceLock::new();

/// The address this hub listens on, which the watcher asks for its version.
pub fn listen() -> String {
    LISTEN
        .get()
        .cloned()
        .unwrap_or_else(|| "0.0.0.0:4317".to_string())
}

fn nudge_signal() -> &'static Notify {
    NUDGE.get_or_init(Notify::new)
}

/// A release check found something newer: don't wait for the next round.
pub fn nudge() {
    nudge_signal().notify_one();
}

fn disabled() -> bool {
    std::env::var_os("OFFDESK_NO_AUTO_UPDATE").is_some()
        || std::env::var_os("OFFDESK_NO_UPDATE_CHECK").is_some()
}

// ── What /api/version says about it ───────────────────────────────

#[derive(Debug, Serialize, PartialEq)]
pub struct ManagedStatus {
    /// The hub follows releases by itself.
    pub auto_follow: bool,
    /// An update is being installed or checked right now.
    pub updating: bool,
    pub last: Option<Outcome>,
}

/// None when this hub isn't one the app manages.
pub fn status() -> Option<ManagedStatus> {
    let dir = managed::current_dir()?;
    let state = managed::read_state(&dir);
    Some(ManagedStatus {
        auto_follow: !disabled(),
        updating: UPDATING.load(Ordering::SeqCst) || state.pending.is_some(),
        last: state.last,
    })
}

// ── Deciding ──────────────────────────────────────────────────────

/// The release to install on its own, if any.
pub fn decide(current: &str, latest: Option<&str>, state: &UpdateState) -> Option<String> {
    let latest = latest?;
    if !is_newer(latest, current)
        || state.skip.iter().any(|v| v == latest)
        || state.pending.is_some()
    {
        return None;
    }
    Some(latest.to_string())
}

/// Started with the server. Does nothing unless this hub runs from the
/// managed copy.
pub fn spawn_auto_follow(listen: String) {
    let _ = LISTEN.set(listen.clone());
    let Some(dir) = managed::current_dir() else {
        return;
    };
    if disabled() {
        tracing::info!("automatic hub updates are off (OFFDESK_NO_AUTO_UPDATE)");
        return;
    }
    {
        let mut state = managed::read_state(&dir);
        if managed::settle_stale_pending(&mut state, HUB_VERSION, managed::now()) {
            let _ = managed::write_state(&dir, &state);
        }
    }
    tokio::spawn(async move {
        let mut wait = FIRST_CHECK;
        loop {
            tokio::select! {
                _ = tokio::time::sleep(wait) => {}
                _ = nudge_signal().notified() => {}
            }
            wait = CHECK_EVERY + Duration::from_secs(jitter());
            let latest = crate::versions::check_latest_release_now().await;
            let state = managed::read_state(&dir);
            let Some(version) = decide(HUB_VERSION, latest.as_deref(), &state) else {
                continue;
            };
            tracing::info!(from = HUB_VERSION, to = %version, "updating the managed hub and node");
            if let Err(error) = run_update(&dir, &version, Source::Auto, &listen, |_, _| {}).await {
                tracing::warn!(to = %version, %error, "automatic hub update failed");
            }
        }
    });
}

fn jitter() -> u64 {
    let mut bytes = [0u8; 8];
    bytes.copy_from_slice(&uuid::Uuid::new_v4().as_bytes()[..8]);
    u64::from_le_bytes(bytes) % JITTER
}

// ── What a release's binaries should be ───────────────────────────

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct Expected {
    pub sha256: String,
    #[serde(default)]
    pub size: Option<u64>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    payload: String,
    signature: String,
}

#[derive(Deserialize)]
struct BinaryManifest {
    format: u32,
    version: String,
    assets: HashMap<String, Expected>,
}

pub fn platform_target() -> Result<&'static str, String> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => Ok("darwin-arm64"),
        ("macos", "x86_64") => Ok("darwin-x64"),
        ("linux", "aarch64") => Ok("linux-arm64"),
        ("linux", "x86_64") => Ok("linux-x64"),
        (os, arch) => Err(format!("no release binaries for {os}/{arch}")),
    }
}

/// `offdesk-binaries.json`: `{payload, signature}`, the payload
/// `{"format":1,"version":"0.57.0","assets":{"offdesk-hub-darwin-arm64":{"sha256":"…","size":…},…}}`
/// signed with Ed25519. The version inside must be the one asked for, so an
/// older release's manifest can't stand in for a newer one.
pub fn verify_manifest(
    text: &str,
    key: &str,
    version: &str,
) -> Result<HashMap<String, Expected>, String> {
    if text.len() > MAX_MANIFEST {
        return Err("the release manifest is too large".into());
    }
    let envelope: Envelope =
        serde_json::from_str(text).map_err(|e| format!("the release manifest is not one: {e}"))?;
    let b64 = base64::engine::general_purpose::STANDARD;
    let key: [u8; 32] = b64
        .decode(key)
        .ok()
        .and_then(|k| k.try_into().ok())
        .ok_or("the release key is not an Ed25519 key")?;
    let signature = b64
        .decode(&envelope.signature)
        .map_err(|_| "the release manifest's signature is not base64")?;
    let signature = ed25519_dalek::Signature::from_slice(&signature)
        .map_err(|_| "the release manifest's signature is malformed")?;
    ed25519_dalek::VerifyingKey::from_bytes(&key)
        .map_err(|_| "the release key is not an Ed25519 key")?
        .verify_strict(envelope.payload.as_bytes(), &signature)
        .map_err(|_| "the release manifest's signature does not verify")?;
    let manifest: BinaryManifest = serde_json::from_str(&envelope.payload)
        .map_err(|e| format!("the release manifest says something else: {e}"))?;
    if manifest.format != 1 {
        return Err(format!(
            "the release manifest is format {}, not 1",
            manifest.format
        ));
    }
    if manifest.version.trim_start_matches('v') != version {
        return Err(format!(
            "the release manifest is for v{}, not v{version}",
            manifest.version
        ));
    }
    Ok(manifest.assets)
}

/// The SHA-256 GitHub computed for each asset of the release when it was
/// uploaded (`digest: "sha256:…"`).
pub fn github_digests(
    release: &serde_json::Value,
    version: &str,
) -> Result<HashMap<String, Expected>, String> {
    let tag = release
        .get("tag_name")
        .and_then(|t| t.as_str())
        .unwrap_or_default();
    if tag != format!("v{version}") {
        return Err(format!("GitHub answered for {tag:?}, not v{version}"));
    }
    if release
        .get("draft")
        .and_then(|d| d.as_bool())
        .unwrap_or(false)
    {
        return Err(format!("v{version} is not published yet"));
    }
    let assets = release
        .get("assets")
        .and_then(|a| a.as_array())
        .ok_or("GitHub listed no assets")?;
    Ok(assets
        .iter()
        .filter_map(|asset| {
            let name = asset.get("name")?.as_str()?;
            let sha256 = asset.get("digest")?.as_str()?.strip_prefix("sha256:")?;
            Some((
                name.to_string(),
                Expected {
                    sha256: sha256.to_ascii_lowercase(),
                    size: asset.get("size").and_then(|s| s.as_u64()),
                },
            ))
        })
        .collect())
}

pub fn check(bytes: &[u8], expected: &Expected) -> Result<(), String> {
    if bytes.len() < MIN_BINARY {
        return Err(format!("only {} bytes came", bytes.len()));
    }
    if expected.size.is_some_and(|size| size != bytes.len() as u64) {
        return Err(format!(
            "{} bytes came, the release has {}",
            bytes.len(),
            expected.size.unwrap_or_default()
        ));
    }
    let actual = hex::encode(Sha256::digest(bytes));
    if !actual.eq_ignore_ascii_case(&expected.sha256) {
        return Err("its SHA-256 does not match the release's".into());
    }
    Ok(())
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(180))
        .user_agent(concat!("offdesk-hub/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("no HTTP client: {e}"))
}

async fn get(client: &reqwest::Client, url: &str, limit: usize) -> Result<bytes::Bytes, String> {
    let response = client
        .get(url)
        .header(
            "Accept",
            "application/vnd.github+json, application/octet-stream",
        )
        .send()
        .await
        .map_err(|e| format!("{url}: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("{url} answered {}", response.status()));
    }
    if response
        .content_length()
        .is_some_and(|len| len as usize > limit)
    {
        return Err(format!("{url} is larger than expected"));
    }
    let bytes = response.bytes().await.map_err(|e| format!("{url}: {e}"))?;
    if bytes.len() > limit {
        return Err(format!("{url} is larger than expected"));
    }
    Ok(bytes)
}

/// The hashes to check the binaries against, and where they came from.
pub async fn expected_digests(
    client: &reqwest::Client,
    version: &str,
) -> Result<(HashMap<String, Expected>, &'static str), String> {
    let mut errors = Vec::new();
    for base in [MIRROR, GITHUB_DOWNLOAD] {
        match get(
            client,
            &format!("{base}/v{version}/{MANIFEST_ASSET}"),
            MAX_MANIFEST,
        )
        .await
        {
            Ok(bytes) => match verify_manifest(
                &String::from_utf8_lossy(&bytes),
                RELEASE_PUBLIC_KEY,
                version,
            ) {
                Ok(assets) => return Ok((assets, "signed manifest")),
                // A manifest that is there but doesn't verify is not passed over.
                Err(error) => return Err(error),
            },
            Err(error) => errors.push(error),
        }
    }
    match get(client, &format!("{GITHUB_API}/v{version}"), 4 * 1024 * 1024).await {
        Ok(bytes) => {
            let release: serde_json::Value = serde_json::from_slice(&bytes)
                .map_err(|e| format!("GitHub's release listing: {e}"))?;
            Ok((github_digests(&release, version)?, "GitHub's asset digests"))
        }
        Err(error) => {
            errors.push(error);
            Err(format!(
                "couldn't find what v{version}'s binaries should be (no signed manifest, GitHub unreachable): {}",
                errors.join("; ")
            ))
        }
    }
}

/// One binary, from the mirror or else GitHub, that matches its hash.
pub async fn download_verified(
    client: &reqwest::Client,
    version: &str,
    asset: &str,
    expected: &Expected,
) -> Result<bytes::Bytes, String> {
    let mut errors = Vec::new();
    for base in [MIRROR, GITHUB_DOWNLOAD] {
        let url = format!("{base}/v{version}/{asset}");
        match get(client, &url, MAX_BINARY).await {
            Ok(bytes) => match check(&bytes, expected) {
                Ok(()) => return Ok(bytes),
                Err(error) => errors.push(format!("{url}: {error}")),
            },
            Err(error) => errors.push(error),
        }
    }
    Err(format!("couldn't download {asset}: {}", errors.join("; ")))
}

// ── Installing ────────────────────────────────────────────────────

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stage {
    Downloading,
    Installing,
    Restarting,
}

struct Running;
impl Drop for Running {
    fn drop(&mut self) {
        UPDATING.store(false, Ordering::SeqCst);
    }
}

/// Downloads, checks and swaps in release `version`, then hands over to the
/// watcher, which restarts the services and keeps or rolls back the result.
/// Returns once the watcher is running; the outcome lands in `update.json`.
pub async fn run_update(
    dir: &Path,
    version: &str,
    source: Source,
    listen: &str,
    progress: impl Fn(Stage, String),
) -> Result<(), String> {
    if UPDATING.swap(true, Ordering::SeqCst) {
        return Err("an update is already under way".into());
    }
    let _running = Running;
    if !managed::try_lock(dir) {
        return Err("the app or another update is changing the Hub's binaries right now".into());
    }
    let result = stage_and_swap(dir, version, source, &progress).await;
    let result = match result {
        Ok(()) => {
            progress(Stage::Restarting, format!("Restarting Hub v{version}"));
            start_watcher(dir, HUB_VERSION, version, source, listen).map_err(|error| {
                let _ = managed::roll_back(dir, &BINARIES);
                format!("couldn't start the restart: {error}")
            })
        }
        Err(error) => Err(error),
    };
    if let Err(error) = &result {
        for name in BINARIES {
            let _ = std::fs::remove_file(dir.join(format!("{name}.new")));
        }
        let mut state = managed::read_state(dir);
        managed::finish(
            &mut state,
            Outcome {
                from: HUB_VERSION.into(),
                to: version.into(),
                source,
                result: UpdateResult::Failed,
                error: Some(error.clone()),
                at: managed::now(),
            },
        );
        let _ = managed::write_state(dir, &state);
        managed::unlock(dir);
    }
    result
}

async fn stage_and_swap(
    dir: &Path,
    version: &str,
    source: Source,
    progress: &impl Fn(Stage, String),
) -> Result<(), String> {
    let target = platform_target()?;
    progress(Stage::Downloading, format!("Downloading Hub v{version}"));
    let client = client()?;
    let (expected, from) = expected_digests(&client, version).await?;
    tracing::info!(
        version,
        source = from,
        "checking the release binaries against their hashes"
    );
    for name in BINARIES {
        let asset = format!("{name}-{target}");
        let want = expected
            .get(&asset)
            .ok_or_else(|| format!("v{version} has no {asset}"))?;
        let bytes = download_verified(&client, version, &asset, want).await?;
        let staged = dir.join(format!("{name}.new"));
        tokio::fs::write(&staged, &bytes)
            .await
            .map_err(|e| format!("couldn't write {name}: {e}"))?;
        managed::make_executable(&staged)
            .map_err(|e| format!("couldn't make {name} executable: {e}"))?;
        managed::strip_quarantine(&staged);
        let says = binary_version(&staged).await;
        if says.as_deref() != Some(version) {
            return Err(format!(
                "the downloaded {name} doesn't run here (it says {})",
                says.unwrap_or_else(|| "nothing".into())
            ));
        }
    }
    progress(Stage::Installing, format!("Installing Hub v{version}"));
    let mut state = managed::read_state(dir);
    state.pending = Some(Pending {
        from: HUB_VERSION.into(),
        to: version.into(),
        source,
        started_at: managed::now(),
    });
    managed::write_state(dir, &state).map_err(|e| format!("couldn't record the update: {e}"))?;
    managed::swap_in(dir, &BINARIES).inspect_err(|_| {
        let mut state = managed::read_state(dir);
        state.pending = None;
        let _ = managed::write_state(dir, &state);
    })
}

/// "offdesk-hub 0.57.0" → "0.57.0".
pub fn parse_version(output: &str) -> Option<String> {
    let version = output.split_whitespace().last()?;
    version
        .chars()
        .next()?
        .is_ascii_digit()
        .then(|| version.to_string())
}

async fn binary_version(binary: &Path) -> Option<String> {
    let output = tokio::time::timeout(
        Duration::from_secs(20),
        tokio::process::Command::new(binary)
            .arg("--version")
            .stdin(std::process::Stdio::null())
            .output(),
    )
    .await
    .ok()?
    .ok()?;
    output
        .status
        .success()
        .then(|| parse_version(&String::from_utf8_lossy(&output.stdout)))
        .flatten()
}

/// The watcher is the hub binary that was running (now `offdesk-hub.bak`):
/// the one known to work. Its own session, so launchd's restart of the hub
/// job — which takes the job's process group — leaves it running.
fn start_watcher(
    dir: &Path,
    from: &str,
    to: &str,
    source: Source,
    listen: &str,
) -> Result<(), String> {
    let watcher = [managed::backup(dir, HUB), dir.join(HUB)]
        .into_iter()
        .find(|path| path.is_file())
        .ok_or("no hub binary to watch with")?;
    let log = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("update.log"))
        .map_err(|e| e.to_string())?;
    let mut command = std::process::Command::new(watcher);
    command
        .args([
            "managed-update",
            "watch",
            "--from",
            from,
            "--to",
            to,
            "--listen",
            listen,
        ])
        .arg("--source")
        .arg(match source {
            Source::Auto => "auto",
            Source::Manual => "manual",
            Source::App => "app",
        })
        .stdin(std::process::Stdio::null())
        .stdout(log.try_clone().map_err(|e| e.to_string())?)
        .stderr(log);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // SAFETY: setsid is async-signal-safe and touches nothing else.
        unsafe {
            command.pre_exec(|| {
                libc::setsid();
                Ok(())
            });
        }
    }
    command.spawn().map(|_| ()).map_err(|e| e.to_string())
}

// ── The watcher ───────────────────────────────────────────────────

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Part {
    Hub,
    Cloud,
    Node,
}

impl Part {
    fn spec(self) -> service::ServiceSpec {
        let (name, label) = match self {
            Part::Hub => service::HUB,
            Part::Cloud => service::CLOUD,
            Part::Node => service::NODE,
        };
        service::named(name, label)
    }
}

/// What the watcher does to the world, so it can be tested without launchd.
pub trait Ops {
    /// The part's service runs a binary from the managed directory.
    fn manages(&self, part: Part) -> bool;
    fn restart(&self, part: Part) -> Result<(), String>;
    /// The version the hub on this machine answers with.
    fn hub_answers(&self) -> Option<String>;
    /// None: the service manager can't say.
    fn running(&self, part: Part) -> Option<bool>;
    fn sleep(&self, duration: Duration);
}

fn restart_all(ops: &impl Ops, parts: &[Part]) -> Result<(), String> {
    for part in parts {
        ops.restart(*part)
            .map_err(|e| format!("couldn't restart the {part:?}: {e}").to_lowercase())?;
    }
    Ok(())
}

fn wait_for_hub(ops: &impl Ops, version: &str) -> bool {
    let polls = (HUB_WAIT.as_secs() / POLL.as_secs()).max(1);
    for _ in 0..polls {
        if ops.hub_answers().as_deref() == Some(version) {
            return true;
        }
        ops.sleep(POLL);
    }
    false
}

/// Restarts the managed services onto the new binaries and checks they come
/// up; otherwise puts the old ones back. Records the outcome and releases the
/// lock either way.
pub fn watch(dir: &Path, from: &str, to: &str, source: Source, ops: &impl Ops) -> Outcome {
    let parts: Vec<Part> = [Part::Hub, Part::Cloud, Part::Node]
        .into_iter()
        .filter(|p| ops.manages(*p))
        .collect();
    let verdict = (|| -> Result<(), String> {
        restart_all(ops, &parts)?;
        if parts.contains(&Part::Hub) && !wait_for_hub(ops, to) {
            return Err(format!(
                "Hub v{to} didn't answer within {} s",
                HUB_WAIT.as_secs()
            ));
        }
        if parts.contains(&Part::Node) {
            ops.sleep(NODE_SETTLE);
            let first = ops.running(Part::Node);
            ops.sleep(POLL * 2);
            if first == Some(false) || ops.running(Part::Node) == Some(false) {
                return Err(format!("Node v{to} didn't stay up"));
            }
        }
        Ok(())
    })();
    let outcome = match verdict {
        Ok(()) => {
            managed::discard_backups(dir, &BINARIES);
            Outcome {
                from: from.into(),
                to: to.into(),
                source,
                result: UpdateResult::Ok,
                error: None,
                at: managed::now(),
            }
        }
        Err(error) => {
            let error = match managed::roll_back(dir, &BINARIES) {
                Ok(_) => {
                    let _ = restart_all(ops, &parts);
                    if parts.contains(&Part::Hub) && !wait_for_hub(ops, from) {
                        format!("{error}; back on v{from}, which hasn't answered yet")
                    } else {
                        format!("{error}; back on v{from}")
                    }
                }
                Err(rollback) => format!("{error}; and {rollback}"),
            };
            Outcome {
                from: from.into(),
                to: to.into(),
                source,
                result: UpdateResult::RolledBack,
                error: Some(error),
                at: managed::now(),
            }
        }
    };
    let mut state = managed::read_state(dir);
    managed::finish(&mut state, outcome.clone());
    let _ = managed::write_state(dir, &state);
    managed::unlock(dir);
    outcome
}

/// The real thing: launchd / systemd and the hub's port.
pub struct SystemOps {
    pub dir: PathBuf,
    pub home: PathBuf,
    pub port: u16,
}

impl Ops for SystemOps {
    fn manages(&self, part: Part) -> bool {
        service::installed_program(&part.spec(), &self.home)
            .is_some_and(|program| program.parent() == Some(self.dir.as_path()))
    }
    fn restart(&self, part: Part) -> Result<(), String> {
        service::restart(&part.spec())
    }
    fn hub_answers(&self) -> Option<String> {
        local_hub_version(self.port)
    }
    fn running(&self, part: Part) -> Option<bool> {
        service::running(&part.spec())
    }
    fn sleep(&self, duration: Duration) {
        std::thread::sleep(duration);
    }
}

/// `GET /api/version` on this machine, without an async runtime.
fn local_hub_version(port: u16) -> Option<String> {
    let address = SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_secs(2)).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(3))).ok()?;
    stream
        .write_all(b"GET /api/version HTTP/1.0\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
        .ok()?;
    let mut response = Vec::new();
    stream.take(64 * 1024).read_to_end(&mut response).ok()?;
    let text = String::from_utf8_lossy(&response);
    let (head, body) = text.split_once("\r\n\r\n")?;
    if !head.starts_with("HTTP/1.1 200") && !head.starts_with("HTTP/1.0 200") {
        return None;
    }
    serde_json::from_str::<serde_json::Value>(body)
        .ok()?
        .get("hub")?
        .as_str()
        .map(str::to_string)
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .filter(|home| !home.is_empty())
        .map(PathBuf::from)
}

/// "0.0.0.0:4317" → 4317.
pub fn port_of(listen: &str) -> u16 {
    listen
        .rsplit(':')
        .next()
        .and_then(|port| port.parse().ok())
        .unwrap_or(4317)
}

/// `offdesk-hub managed-update watch …`, run by [`start_watcher`].
pub fn run_watch(from: &str, to: &str, source: &str, listen: &str) -> Result<(), String> {
    let dir = managed::current_dir()
        .or_else(|| {
            // The watcher runs as offdesk-hub.bak, in the same directory.
            let exe = std::env::current_exe().ok()?;
            let home = home_dir()?;
            managed::is_managed(&exe, &home)
                .then(|| exe.parent().map(Path::to_path_buf))
                .flatten()
        })
        .ok_or("the watcher only runs from the managed directory")?;
    let home = home_dir().ok_or("no home directory")?;
    let source = match source {
        "manual" => Source::Manual,
        "app" => Source::App,
        _ => Source::Auto,
    };
    let ops = SystemOps {
        dir: dir.clone(),
        home,
        port: port_of(listen),
    };
    let outcome = watch(&dir, from, to, source, &ops);
    eprintln!(
        "[offdesk] update v{} → v{}: {:?}{}",
        outcome.from,
        outcome.to,
        outcome.result,
        outcome
            .error
            .as_deref()
            .map(|e| format!(" ({e})"))
            .unwrap_or_default()
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use offdesk_protocol::managed::NODE;
    use std::cell::RefCell;
    use std::fs;

    fn scratch() -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("offdesk-managed-update-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_newer_release_is_installed_unless_it_failed_here_before() {
        let state = UpdateState::default();
        assert_eq!(
            decide("0.56.1", Some("0.57.0"), &state).as_deref(),
            Some("0.57.0")
        );
        assert_eq!(decide("0.57.0", Some("0.57.0"), &state), None);
        assert_eq!(decide("0.57.0", Some("0.56.1"), &state), None);
        assert_eq!(decide("0.57.0", None, &state), None);
        let skipped = UpdateState {
            skip: vec!["0.57.0".into()],
            ..Default::default()
        };
        assert_eq!(decide("0.56.1", Some("0.57.0"), &skipped), None);
        // A later release is tried again.
        assert_eq!(
            decide("0.56.1", Some("0.57.1"), &skipped).as_deref(),
            Some("0.57.1")
        );
        // One is being installed already.
        let pending = UpdateState {
            pending: Some(Pending {
                from: "0.56.1".into(),
                to: "0.57.0".into(),
                source: Source::Auto,
                started_at: 0,
            }),
            ..Default::default()
        };
        assert_eq!(decide("0.56.1", Some("0.57.1"), &pending), None);
    }

    fn signed(payload: &str) -> (String, String) {
        use ed25519_dalek::Signer;
        let key = ed25519_dalek::SigningKey::from_bytes(&[7; 32]);
        let b64 = base64::engine::general_purpose::STANDARD;
        let envelope = serde_json::json!({
            "payload": payload,
            "signature": b64.encode(key.sign(payload.as_bytes()).to_bytes()),
        });
        (
            envelope.to_string(),
            b64.encode(key.verifying_key().to_bytes()),
        )
    }

    /// Signed by scripts/release-binaries/manifest.mjs with the seed [7; 32]:
    /// what the release script writes, the hub reads.
    const NODE_SIGNED: &str = r#"{"payload":"{\"format\":1,\"version\":\"0.57.0\",\"assets\":{\"offdesk-hub-darwin-arm64\":{\"sha256\":\"86ab8ff0fa99b017de00ebdb9f2d6fc0b8ee1a8779297db9f5b988a4c5ec3b18\",\"size\":24},\"offdesk-hub-darwin-x64\":{\"sha256\":\"bd2b7fbee92c9640b0373f82d22ccd33a593b42732e46bb6fe37b36537be7dc1\",\"size\":22},\"offdesk-hub-linux-arm64\":{\"sha256\":\"283a1f53e9947d5f688823bea9ec33ace91e391edfe389d67e02aa1bb45b87dc\",\"size\":23},\"offdesk-hub-linux-x64\":{\"sha256\":\"4cbe3cdbc2f3f1951397357d946bfa9ea800feddd61fea05ba5a604c9b0945b1\",\"size\":21},\"offdesk-node-darwin-arm64\":{\"sha256\":\"2399de827ee89835866307957a149c36ba2c22e911172ff2600391d1ce4b733c\",\"size\":25},\"offdesk-node-darwin-x64\":{\"sha256\":\"7419df6a2f15f318f152ec4a5ed6ae4ca0f00618ee8e6c23ad0add620881da2d\",\"size\":23},\"offdesk-node-linux-arm64\":{\"sha256\":\"e0d59cec93616a9f8e54bba486eeeba1b13593c4ef278bf120bdb70bfc1b2274\",\"size\":24},\"offdesk-node-linux-x64\":{\"sha256\":\"c6cd19acf9c927bf6fb042c3718427eba71e4db0e3dc49011da32f42c506cab3\",\"size\":22}}}","signature":"oZNgnG+uXbJ4FgnOUP++DU4XdLGzz0jqh333ZvfrJJnaNGlMxL+dDctCziT5vuprCH/fWLw9GSW/JoEWU8DQBw=="}"#;

    #[test]
    fn a_manifest_signed_by_the_release_script_verifies() {
        let key = base64::engine::general_purpose::STANDARD.encode(
            ed25519_dalek::SigningKey::from_bytes(&[7; 32])
                .verifying_key()
                .to_bytes(),
        );
        assert_eq!(key, "6kpsY+KcUgq+9VB7Ey7F+ZVHdq6+vnuSQh7qaRRG0iw=");
        let assets = verify_manifest(NODE_SIGNED, &key, "0.57.0").unwrap();
        assert_eq!(assets.len(), 8);
        let hub = &assets["offdesk-hub-darwin-arm64"];
        assert_eq!(hub.size, Some("offdesk-hub darwin-arm64".len() as u64));
        assert_eq!(
            hub.sha256,
            hex::encode(Sha256::digest(b"offdesk-hub darwin-arm64"))
        );
    }

    #[test]
    fn a_signed_manifest_is_trusted_only_for_its_own_release() {
        let payload = r#"{"format":1,"version":"0.57.0","assets":{"offdesk-hub-darwin-arm64":{"sha256":"ab","size":3}}}"#;
        let (text, key) = signed(payload);
        let assets = verify_manifest(&text, &key, "0.57.0").unwrap();
        assert_eq!(
            assets["offdesk-hub-darwin-arm64"],
            Expected {
                sha256: "ab".into(),
                size: Some(3)
            }
        );
        // Replayed for another release.
        assert!(verify_manifest(&text, &key, "0.58.0")
            .unwrap_err()
            .contains("not v0.58.0"));
        // Someone else's key.
        let (_, other) = signed("{}");
        let wrong = base64::engine::general_purpose::STANDARD.encode(
            ed25519_dalek::SigningKey::from_bytes(&[9; 32])
                .verifying_key()
                .to_bytes(),
        );
        assert_ne!(other, wrong);
        assert!(verify_manifest(&text, &wrong, "0.57.0")
            .unwrap_err()
            .contains("does not verify"));
        // Tampered payload.
        let tampered = text.replace("\\\"ab\\\"", "\\\"cd\\\"");
        assert_ne!(tampered, text);
        assert!(verify_manifest(&tampered, &key, "0.57.0").is_err());
    }

    #[test]
    fn the_built_in_release_key_is_an_ed25519_key() {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(RELEASE_PUBLIC_KEY)
            .unwrap();
        let bytes: [u8; 32] = bytes.try_into().unwrap();
        assert!(ed25519_dalek::VerifyingKey::from_bytes(&bytes).is_ok());
    }

    #[test]
    fn github_digests_come_from_the_published_release_asked_for() {
        let release = serde_json::json!({
            "tag_name": "v0.57.0", "draft": false,
            "assets": [
                {"name": "offdesk-hub-darwin-arm64", "digest": "sha256:ABCD", "size": 10},
                {"name": "offdesk-node-darwin-arm64", "digest": null, "size": 10},
                {"name": "latest.json", "size": 1}
            ]
        });
        let digests = github_digests(&release, "0.57.0").unwrap();
        assert_eq!(
            digests["offdesk-hub-darwin-arm64"],
            Expected {
                sha256: "abcd".into(),
                size: Some(10)
            }
        );
        assert!(!digests.contains_key("offdesk-node-darwin-arm64"));
        assert!(github_digests(&release, "0.57.1").is_err());
        let draft = serde_json::json!({"tag_name": "v0.57.0", "draft": true, "assets": []});
        assert!(github_digests(&draft, "0.57.0").is_err());
    }

    #[test]
    fn a_binary_must_match_its_hash_and_size() {
        let bytes = vec![1u8; MIN_BINARY + 5];
        let sha256 = hex::encode(Sha256::digest(&bytes));
        assert!(check(
            &bytes,
            &Expected {
                sha256: sha256.clone(),
                size: Some(bytes.len() as u64)
            }
        )
        .is_ok());
        assert!(check(
            &bytes,
            &Expected {
                sha256: sha256.to_uppercase(),
                size: None
            }
        )
        .is_ok());
        assert!(check(
            &bytes,
            &Expected {
                sha256: "00".repeat(32),
                size: None
            }
        )
        .is_err());
        assert!(check(
            &bytes,
            &Expected {
                sha256,
                size: Some(1)
            }
        )
        .is_err());
        // An error page is not a binary.
        let page = b"<html>Not Found</html>";
        assert!(check(
            page,
            &Expected {
                sha256: hex::encode(Sha256::digest(page)),
                size: None
            }
        )
        .is_err());
    }

    #[test]
    fn reads_versions_and_ports() {
        assert_eq!(
            parse_version("offdesk-hub 0.57.0\n").as_deref(),
            Some("0.57.0")
        );
        assert_eq!(parse_version("error: unexpected argument"), None);
        assert_eq!(port_of("0.0.0.0:4318"), 4318);
        assert_eq!(port_of("[::]:4317"), 4317);
        assert_eq!(port_of("nonsense"), 4317);
    }

    /// launchd as a script: which services are ours, what the hub answers
    /// after each round of restarts, whether the node stays up.
    struct Fake {
        manages: Vec<Part>,
        /// What the hub answers once restarted onto the new binaries, and
        /// after a roll back.
        new_hub: Option<&'static str>,
        old_hub: Option<&'static str>,
        node_up: bool,
        restarts: RefCell<Vec<Part>>,
        rolled_back: RefCell<bool>,
    }

    impl Fake {
        fn new(new_hub: Option<&'static str>, node_up: bool) -> Self {
            Fake {
                manages: vec![Part::Hub, Part::Cloud, Part::Node],
                new_hub,
                old_hub: Some("0.56.1"),
                node_up,
                restarts: RefCell::new(Vec::new()),
                rolled_back: RefCell::new(false),
            }
        }
    }

    impl Ops for Fake {
        fn manages(&self, part: Part) -> bool {
            self.manages.contains(&part)
        }
        fn restart(&self, part: Part) -> Result<(), String> {
            let mut restarts = self.restarts.borrow_mut();
            if restarts.len() >= 3 {
                *self.rolled_back.borrow_mut() = true;
            }
            restarts.push(part);
            Ok(())
        }
        fn hub_answers(&self) -> Option<String> {
            if *self.rolled_back.borrow() {
                self.old_hub
            } else {
                self.new_hub
            }
            .map(str::to_string)
        }
        fn running(&self, _part: Part) -> Option<bool> {
            Some(self.node_up || *self.rolled_back.borrow())
        }
        fn sleep(&self, _duration: Duration) {}
    }

    fn swapped_dir() -> PathBuf {
        let dir = scratch();
        for name in BINARIES {
            fs::write(dir.join(name), format!("new {name}")).unwrap();
            fs::write(managed::backup(&dir, name), format!("old {name}")).unwrap();
        }
        assert!(managed::try_lock(&dir));
        dir
    }

    #[test]
    fn new_binaries_that_come_up_are_kept() {
        let dir = swapped_dir();
        let fake = Fake::new(Some("0.57.0"), true);
        let outcome = watch(&dir, "0.56.1", "0.57.0", Source::Auto, &fake);
        assert_eq!(outcome.result, UpdateResult::Ok);
        assert_eq!(
            *fake.restarts.borrow(),
            vec![Part::Hub, Part::Cloud, Part::Node]
        );
        assert_eq!(
            fs::read_to_string(dir.join(HUB)).unwrap(),
            "new offdesk-hub"
        );
        assert!(!managed::backup(&dir, HUB).exists());
        assert_eq!(
            managed::read_state(&dir).last.unwrap().result,
            UpdateResult::Ok
        );
        // The lock is released.
        assert!(managed::try_lock(&dir));
    }

    #[test]
    fn a_hub_that_does_not_answer_is_rolled_back_and_the_release_skipped() {
        let dir = swapped_dir();
        let fake = Fake::new(None, true);
        let outcome = watch(&dir, "0.56.1", "0.57.0", Source::Auto, &fake);
        assert_eq!(outcome.result, UpdateResult::RolledBack);
        assert_eq!(
            outcome.error.as_deref(),
            Some("Hub v0.57.0 didn't answer within 90 s; back on v0.56.1")
        );
        assert_eq!(
            fs::read_to_string(dir.join(HUB)).unwrap(),
            "old offdesk-hub"
        );
        assert_eq!(
            fs::read_to_string(dir.join(NODE)).unwrap(),
            "old offdesk-node"
        );
        // Restarted onto the new ones, then back onto the old ones.
        assert_eq!(fake.restarts.borrow().len(), 6);
        let state = managed::read_state(&dir);
        assert_eq!(state.skip, vec!["0.57.0".to_string()]);
        assert_eq!(decide("0.56.1", Some("0.57.0"), &state), None);
        assert!(managed::try_lock(&dir));
    }

    #[test]
    fn a_node_that_does_not_stay_up_rolls_back_both() {
        let dir = swapped_dir();
        let fake = Fake::new(Some("0.57.0"), false);
        let outcome = watch(&dir, "0.56.1", "0.57.0", Source::Manual, &fake);
        assert_eq!(outcome.result, UpdateResult::RolledBack);
        assert!(outcome
            .error
            .unwrap()
            .starts_with("Node v0.57.0 didn't stay up"));
        assert_eq!(
            fs::read_to_string(dir.join(HUB)).unwrap(),
            "old offdesk-hub"
        );
    }

    #[test]
    fn only_the_services_running_the_managed_copy_are_restarted() {
        let dir = swapped_dir();
        let mut fake = Fake::new(Some("0.57.0"), true);
        // The Cloud connector runs some other hub binary.
        fake.manages = vec![Part::Hub, Part::Node];
        watch(&dir, "0.56.1", "0.57.0", Source::Auto, &fake);
        assert_eq!(*fake.restarts.borrow(), vec![Part::Hub, Part::Node]);
    }
}
