//! The hub machine's services, moved out of this app and kept current.
//!
//! On the hub machine `offdesk-hub service install` (role.rs) and
//! `offdesk-hub cloud install` leave launchd (or systemd) running the hub,
//! the node and the Cloud connector. They used to run the binaries inside
//! this app, which only an app update replaced; now they run a writable copy
//! (`offdesk_protocol::managed::bin_dir`), which the hub keeps up with Hub
//! releases on its own (`managed_update` in the hub crate). At every launch,
//! off the main thread, this:
//!
//! 1. seeds the copy from the bundle when the bundle's binaries are newer
//!    (never older: a copy the hub moved past this app stays);
//! 2. moves services that still run binaries inside this app to the copy —
//!    and a Cloud connector left running some app bundle's hub to the hub
//!    the hub service runs;
//! 3. restarts what runs something older than the copy.
//!
//! Only services whose program is in this bundle (or the copy) are touched;
//! services the install script set up run ~/.local/bin's and stay as they
//! are. Restarts are `launchctl kickstart -k` (never unload/load: an unload
//! followed by a failed load would leave the machine offline) and
//! `systemctl --user restart`. Moving a service is the exception: launchd
//! keeps a loaded job's program in memory, so the rewritten plist needs a
//! bootout and a bootstrap; `service::repoint` checks the new plist first
//! and loads the old one again if the new one won't load.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;

use offdesk_protocol::managed;
use offdesk_protocol::service;
use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime};

use crate::role;

/// What the window shows about it (Settings › versions, the update card).
#[derive(Default, Clone, Serialize, Debug)]
pub struct Status {
    /// The check has run.
    pub done: bool,
    /// The hub service runs the copy this app manages (it used to mean "the
    /// hub inside this app"): it updates on its own.
    pub bundled: bool,
    /// The app (the native shell) itself.
    pub app_version: Option<String>,
    /// The versions in the managed copy: what the services run, or will once
    /// restarted.
    pub hub_version: Option<String>,
    pub node_version: Option<String>,
    /// The versions this app ships, which seed the copy.
    pub bundled_hub_version: Option<String>,
    pub bundled_node_version: Option<String>,
    /// The hub follows Hub releases on its own.
    pub auto_follow: bool,
    /// The last update of the copy, by the hub or by this app.
    pub last_update: Option<managed::Outcome>,
    /// This machine's node, as the hub knows it (machine.json).
    pub machine_id: Option<String>,
    /// "offdesk-hub", "offdesk-node": copied from this app at this launch.
    pub seeded: Vec<String>,
    /// "hub", "node", "cloud": moved off this app onto the copy.
    pub moved: Vec<String>,
    /// "hub", "node", "cloud": restarted onto the copy's binaries.
    pub restarted: Vec<String>,
    /// "couldn't restart the hub: …"
    pub error: Option<String>,
}

#[derive(Default)]
pub struct BundledServices(Mutex<Status>);

#[tauri::command]
pub fn bundled_services<R: Runtime>(app: AppHandle<R>) -> Status {
    app.try_state::<BundledServices>()
        .and_then(|state| state.0.lock().ok().map(|status| status.clone()))
        .unwrap_or_default()
}

// ── The decision ──────────────────────────────────────────────────

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Part {
    Hub,
    Node,
    Cloud,
}

impl Part {
    fn name(self) -> &'static str {
        match self {
            Part::Hub => "hub",
            Part::Node => "node",
            Part::Cloud => "cloud",
        }
    }
    fn label(self) -> &'static str {
        match self {
            Part::Hub => "dev.offdesk.hub",
            Part::Node => "dev.offdesk.node",
            Part::Cloud => "dev.offdesk.cloud",
        }
    }
    fn unit(self) -> &'static str {
        match self {
            Part::Hub => "offdesk-hub.service",
            Part::Node => "offdesk-node.service",
            Part::Cloud => "offdesk-cloud.service",
        }
    }
    fn spec(self) -> service::ServiceSpec {
        let (name, label) = match self {
            Part::Hub => service::HUB,
            Part::Node => service::NODE,
            Part::Cloud => service::CLOUD,
        };
        service::named(name, label)
    }
}

/// What a running hub or node said about its version.
#[derive(Clone, PartialEq, Eq, Debug)]
pub enum Running {
    Version(String),
    /// From before 0.23: no version endpoint, or a node that doesn't say.
    Older,
    /// Not answering, or not asked.
    Unknown,
}

pub struct Inputs<'a> {
    /// Where the binaries the services should run are: the managed copy.
    pub dir: &'a Path,
    pub bundled_hub: Option<&'a str>,
    pub bundled_node: Option<&'a str>,
    /// Each service's program (ProgramArguments.0 / ExecStart), when installed.
    pub hub_program: Option<&'a Path>,
    pub node_program: Option<&'a Path>,
    pub cloud_program: Option<&'a Path>,
    pub hub: Running,
    pub node: Running,
}

fn behind(running: &Running, bundled: Option<&str>) -> bool {
    match (running, bundled) {
        (Running::Version(running), Some(bundled)) => running != bundled,
        (Running::Older, Some(_)) => true,
        _ => false,
    }
}

/// Which services to restart, in order. The hub and the Cloud connector run
/// the same binary, which has no version endpoint of its own: it restarts
/// whenever the hub does. A node that couldn't be asked restarts with the
/// hub, since one update replaced both.
pub fn plan(inputs: &Inputs) -> Vec<Part> {
    let hub_binary = inputs.dir.join("offdesk-hub");
    let node_binary = inputs.dir.join("offdesk-node");
    let runs = |program: Option<&Path>, binary: &Path| program == Some(binary);
    let hub = runs(inputs.hub_program, &hub_binary) && behind(&inputs.hub, inputs.bundled_hub);
    let node = runs(inputs.node_program, &node_binary)
        && (behind(&inputs.node, inputs.bundled_node) || (hub && inputs.node == Running::Unknown));
    let cloud = hub && runs(inputs.cloud_program, &hub_binary);
    [(hub, Part::Hub), (node, Part::Node), (cloud, Part::Cloud)]
        .into_iter()
        .filter_map(|(restart, part)| restart.then_some(part))
        .collect()
}

/// "offdesk-hub 0.23.0" → "0.23.0".
pub fn parse_version(output: &str) -> Option<String> {
    let version = output.split_whitespace().last()?;
    version.chars().next()?.is_ascii_digit().then(|| version.to_string())
}

pub use offdesk_protocol::service::{plist_program, unit_program};

// ── Moving services onto the copy ─────────────────────────────────

/// Where each service's program is, as far as moving them goes.
pub struct Layout<'a> {
    /// This app's sidecars.
    pub bundle: &'a Path,
    /// The managed copy.
    pub managed: &'a Path,
    pub hub_program: Option<&'a Path>,
    pub node_program: Option<&'a Path>,
    pub cloud_program: Option<&'a Path>,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Moves {
    /// Bring the copy up to this app's binaries first.
    pub seed: bool,
    /// The program each service should run instead, when it moves.
    pub hub: Option<PathBuf>,
    pub node: Option<PathBuf>,
    pub cloud: Option<PathBuf>,
}

/// A program this app shipped: in this bundle, or in an AppImage's mount
/// (a new path every launch, gone when the app quits).
fn ours(program: &Path, bundle: &Path) -> bool {
    program.parent() == Some(bundle) || program.to_string_lossy().contains("/.mount_")
}

/// Which services move to the copy. The hub and node move off this bundle;
/// services elsewhere (the install script's ~/.local/bin, another app's
/// bundle) are not this app's. The Cloud connector runs the hub's binary
/// with the hub's database, so one left on any app bundle's hub — an
/// old ODK.app's, say, that nothing updates — moves to whatever the hub
/// service runs.
pub fn moves(layout: &Layout) -> Moves {
    let hub_copy = layout.managed.join(managed::HUB);
    let node_copy = layout.managed.join(managed::NODE);
    let hub = layout
        .hub_program
        .filter(|p| ours(p, layout.bundle))
        .map(|_| hub_copy.clone());
    let node = layout
        .node_program
        .filter(|p| ours(p, layout.bundle))
        .map(|_| node_copy.clone());
    let hub_runs = hub
        .clone()
        .or_else(|| layout.hub_program.map(Path::to_path_buf));
    let cloud = layout
        .cloud_program
        .filter(|p| ours(p, layout.bundle) || managed::is_bundled_program(p))
        .map(|_| match &hub_runs {
            Some(program) if !managed::is_bundled_program(program) => program.clone(),
            _ => hub_copy.clone(),
        })
        .filter(|to| Some(to.as_path()) != layout.cloud_program);
    let in_copy = |p: Option<&Path>| p.is_some_and(|p| p.parent() == Some(layout.managed));
    let seed = hub.is_some()
        || node.is_some()
        || cloud
            .as_deref()
            .is_some_and(|p| p.parent() == Some(layout.managed))
        || in_copy(layout.hub_program)
        || in_copy(layout.node_program);
    Moves {
        seed,
        hub,
        node,
        cloud,
    }
}

/// Copies this app's binaries into the managed copy where they are newer
/// (or missing there). Returns the names copied. Skipped while an update
/// holds the copy.
pub fn seed_copy(bundle: &Path, copy: &Path) -> Result<Vec<String>, String> {
    if !managed::try_lock(copy) {
        return Ok(Vec::new());
    }
    let result = (|| {
        let mut seeded = Vec::new();
        for name in managed::BINARIES {
            let from = bundle.join(name);
            if !from.is_file() {
                continue;
            }
            let target = copy.join(name);
            let copy_version = binary_version(&target);
            if managed::should_seed(
                binary_version(&from).as_deref(),
                copy_version.as_deref(),
                target.is_file(),
            ) {
                managed::install_file(&from, copy, name)
                    .map_err(|e| format!("couldn't copy {name} out of the app: {e}"))?;
                managed::discard_backups(copy, &[name]);
                seeded.push(name.to_string());
            }
        }
        Ok(seeded)
    })();
    managed::unlock(copy);
    result
}

/// The id the node registered under, from machine.json.
pub fn machine_id(machine_json: &str) -> Option<String> {
    serde_json::from_str::<serde_json::Value>(machine_json)
        .ok()?
        .get("machine_id")?
        .as_str()
        .map(str::to_string)
}

// ── Reading what runs ─────────────────────────────────────────────

fn home() -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from)
}

/// Where the node keeps machine.json (offdesk_protocol::config_dir).
fn machine_json(home: &Path) -> PathBuf {
    if let Some(dir) = std::env::var_os("OFFDESK_CONFIG_DIR").filter(|dir| !dir.is_empty()) {
        return PathBuf::from(dir).join("machine.json");
    }
    let base = if cfg!(target_os = "macos") {
        home.join("Library/Application Support")
    } else {
        std::env::var_os("XDG_CONFIG_HOME")
            .filter(|dir| !dir.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".config"))
    };
    base.join("offdesk").join("machine.json")
}

fn binary_version(binary: &Path) -> Option<String> {
    let output = Command::new(binary).arg("--version").stdin(Stdio::null()).output().ok()?;
    output.status.success().then(|| parse_version(&String::from_utf8_lossy(&output.stdout))).flatten()
}

fn hub_url(path: &str) -> String {
    format!("http://127.0.0.1:{}{path}", role::hub_port())
}

async fn running_hub(client: &reqwest::Client) -> Running {
    let Ok(response) = client.get(hub_url("/api/version")).send().await else {
        return Running::Unknown;
    };
    if matches!(response.status().as_u16(), 404 | 405) {
        return Running::Older;
    }
    let Ok(text) = response.text().await else {
        return Running::Unknown;
    };
    serde_json::from_str::<serde_json::Value>(&text)
        .ok()
        .and_then(|body| body.get("hub")?.as_str().map(|v| Running::Version(v.to_string())))
        .unwrap_or(Running::Unknown)
}

/// The local node's version as the hub has it, signed in the way the hub's
/// own `link` command signs its owner in. Unknown when any of it is missing
/// (an OAuth hub has no such link; an offline node isn't listed).
async fn running_node(client: &reqwest::Client, machine_id: Option<&str>) -> Running {
    let Some(machine_id) = machine_id else { return Running::Unknown };
    let token = tauri::async_runtime::spawn_blocking(|| role::read_link(None).ok().and_then(|link| link.link))
        .await
        .ok()
        .flatten()
        .and_then(|link| token_of(&link));
    let Some(token) = token else { return Running::Unknown };
    let Ok(response) = client.get(hub_url("/api/machines/versions")).bearer_auth(token).send().await else {
        return Running::Unknown;
    };
    if !response.status().is_success() {
        return Running::Unknown;
    }
    let Ok(text) = response.text().await else { return Running::Unknown };
    let Ok(serde_json::Value::Array(machines)) = serde_json::from_str(&text) else {
        return Running::Unknown;
    };
    machines
        .iter()
        .find(|machine| machine.get("id").and_then(|id| id.as_str()) == Some(machine_id))
        .map(|machine| match machine.get("version").and_then(|v| v.as_str()) {
            Some(version) => Running::Version(version.to_string()),
            None => Running::Older,
        })
        .unwrap_or(Running::Unknown)
}

fn token_of(link: &str) -> Option<String> {
    let url = reqwest::Url::parse(link).ok()?;
    let token = url.query_pairs().find(|(key, _)| key == "token")?.1;
    Some(token.into_owned())
}

// ── Restarting ────────────────────────────────────────────────────

fn restart(part: Part) -> Result<(), String> {
    if cfg!(target_os = "macos") {
        let uid = Command::new("id").arg("-u").output().map_err(|e| e.to_string())?;
        let uid = String::from_utf8_lossy(&uid.stdout).trim().to_string();
        let target = format!("gui/{uid}/{}", part.label());
        let output = Command::new("launchctl")
            .args(["kickstart", "-k", &target])
            .output()
            .map_err(|e| e.to_string())?;
        if output.status.success() {
            return Ok(());
        }
        let said = String::from_utf8_lossy(&output.stderr).trim().to_string();
        Err(if said.is_empty() { format!("launchctl kickstart exited with {}", output.status) } else { said })
    } else {
        // Not waited on: systemd takes it from here.
        Command::new("systemctl")
            .args(["--user", "restart", part.unit()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
}

/// The launch-time check; see the module comment. Spawned from setup, so
/// nothing about it holds up the window.
pub fn reconcile<R: Runtime>(app: &AppHandle<R>) {
    let app_version = Some(app.package_info().version.to_string());
    if !cfg!(any(target_os = "macos", target_os = "linux")) {
        // The hub role isn't offered on Windows: nothing runs as a service.
        if let Some(state) = app.try_state::<BundledServices>() {
            if let Ok(mut current) = state.0.lock() {
                *current = Status {
                    done: true,
                    app_version,
                    ..Status::default()
                };
            }
        }
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let status = if role::desktop_role(app.clone()).as_deref() == Some("hub") {
            check().await
        } else {
            Status::default()
        };
        if !status.seeded.is_empty()
            || !status.moved.is_empty()
            || !status.restarted.is_empty()
            || status.error.is_some()
        {
            eprintln!(
                "[offdesk] hub services: seeded {:?}, moved {:?}, restarted {:?}, error {:?}",
                status.seeded, status.moved, status.restarted, status.error
            );
        }
        if let Some(state) = app.try_state::<BundledServices>() {
            if let Ok(mut current) = state.0.lock() {
                *current = Status {
                    done: true,
                    app_version,
                    ..status
                };
            }
        }
    });
}

/// This app's sidecars, when it has them.
pub fn bundle_dir() -> Option<PathBuf> {
    std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf))
        .filter(|dir| dir.join(managed::HUB).is_file())
}

struct Local {
    bundled_hub: Option<String>,
    bundled_node: Option<String>,
    hub_program: Option<PathBuf>,
    node_program: Option<PathBuf>,
    cloud_program: Option<PathBuf>,
    machine: Option<String>,
}

fn read_local(bundle: &Path, home: &Path) -> Local {
    Local {
        bundled_hub: binary_version(&bundle.join(managed::HUB)),
        bundled_node: binary_version(&bundle.join(managed::NODE)),
        hub_program: service::installed_program(&Part::Hub.spec(), home),
        node_program: service::installed_program(&Part::Node.spec(), home),
        cloud_program: service::installed_program(&Part::Cloud.spec(), home),
        machine: std::fs::read_to_string(machine_json(home))
            .ok()
            .and_then(|text| machine_id(&text)),
    }
}

/// Seeds the copy and moves services onto it. Blocking.
fn seed_and_move(bundle: &Path, copy: &Path, home: &Path, local: &Local, status: &mut Status) {
    let layout = Layout {
        bundle,
        managed: copy,
        hub_program: local.hub_program.as_deref(),
        node_program: local.node_program.as_deref(),
        cloud_program: local.cloud_program.as_deref(),
    };
    let moves = moves(&layout);
    if moves.seed {
        match seed_copy(bundle, copy) {
            Ok(seeded) => status.seeded = seeded,
            Err(error) => {
                status.error = Some(error);
                return;
            }
        }
    }
    // While an update holds the copy, its watcher restarts the services.
    if managed::is_locked(copy) {
        return;
    }
    // The node first, the hub last: the window talks to the hub.
    let plan = [
        (Part::Node, local.node_program.as_deref(), moves.node),
        (Part::Cloud, local.cloud_program.as_deref(), moves.cloud),
        (Part::Hub, local.hub_program.as_deref(), moves.hub),
    ];
    for (part, from, to) in plan {
        let (Some(from), Some(to)) = (from, to) else {
            continue;
        };
        if !to.is_file() {
            continue;
        }
        match service::repoint(&part.spec(), home, from, &to) {
            Ok(true) => status.moved.push(part.name().to_string()),
            Ok(false) => {}
            Err(error) => {
                // Reported, not retried another way; the rest wait for next launch.
                status.error = Some(format!(
                    "couldn't move the {} out of the app: {error}",
                    part.name()
                ));
                return;
            }
        }
    }
}

async fn check() -> Status {
    let Some(bundle) = bundle_dir() else {
        return Status::default();
    };
    let Some(home) = home() else {
        return Status::default();
    };
    let copy = managed::bin_dir(&home);
    let prepared = {
        let (bundle, copy, home) = (bundle.clone(), copy.clone(), home.clone());
        tauri::async_runtime::spawn_blocking(move || {
            let local = read_local(&bundle, &home);
            let mut status = Status {
                bundled_hub_version: local.bundled_hub.clone(),
                bundled_node_version: local.bundled_node.clone(),
                machine_id: local.machine.clone(),
                ..Status::default()
            };
            seed_and_move(&bundle, &copy, &home, &local, &mut status);
            // After moving: what the services run now, and what the copy holds.
            let hub_program = service::installed_program(&Part::Hub.spec(), &home);
            let node_program = service::installed_program(&Part::Node.spec(), &home);
            let cloud_program = service::installed_program(&Part::Cloud.spec(), &home);
            status.hub_version = binary_version(&copy.join(managed::HUB));
            status.node_version = binary_version(&copy.join(managed::NODE));
            status.bundled = hub_program.as_deref() == Some(copy.join(managed::HUB).as_path());
            status.auto_follow = status.bundled
                && std::env::var_os("OFFDESK_NO_AUTO_UPDATE").is_none()
                && std::env::var_os("OFFDESK_NO_UPDATE_CHECK").is_none();
            status.last_update = managed::read_state(&copy).last;
            (
                status,
                hub_program,
                node_program,
                cloud_program,
                managed::is_locked(&copy),
            )
        })
        .await
    };
    let Ok((mut status, hub_program, node_program, cloud_program, updating)) = prepared else {
        return Status::default();
    };
    if status.error.is_some() || updating {
        return status;
    }
    let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()
    else {
        return status;
    };
    let hub = running_hub(&client).await;
    let mut inputs = Inputs {
        dir: &copy,
        bundled_hub: status.hub_version.as_deref(),
        bundled_node: status.node_version.as_deref(),
        hub_program: hub_program.as_deref(),
        node_program: node_program.as_deref(),
        cloud_program: cloud_program.as_deref(),
        hub,
        node: Running::Unknown,
    };
    // A hub that is behind restarts with its node; only a current hub is
    // asked about the node (asking runs `offdesk-hub link` against the hub's
    // database, which should be the same version's).
    if !plan(&inputs).contains(&Part::Hub) && status.bundled && inputs.hub != Running::Unknown {
        inputs.node = running_node(&client, status.machine_id.as_deref()).await;
    }
    let moved = status.moved.clone();
    for part in plan(&inputs)
        .into_iter()
        .filter(|part| !moved.iter().any(|m| m == part.name()))
    {
        let outcome = tauri::async_runtime::spawn_blocking(move || restart(part))
            .await
            .map_err(|e| e.to_string())
            .and_then(|outcome| outcome);
        if let Err(error) = outcome {
            // Reported, not retried another way; the rest wait for next launch.
            status.error = Some(format!("couldn't restart the {}: {error}", part.name()));
            break;
        }
        status.restarted.push(part.name().to_string());
    }
    status
}

#[cfg(test)]
mod tests {
    use super::*;

    const DIR: &str = "/Applications/Offdesk Dev.app/Contents/MacOS";

    fn inputs<'a>(hub: Running, node: Running, programs: [Option<&'a Path>; 3]) -> Inputs<'a> {
        Inputs {
            dir: Path::new(DIR),
            bundled_hub: Some("0.23.1"),
            bundled_node: Some("0.23.1"),
            hub_program: programs[0],
            node_program: programs[1],
            cloud_program: programs[2],
            hub,
            node,
        }
    }

    fn v(version: &str) -> Running {
        Running::Version(version.into())
    }

    #[test]
    fn a_hub_behind_the_bundle_restarts_with_its_node_and_cloud_connector() {
        let hub = PathBuf::from(DIR).join("offdesk-hub");
        let node = PathBuf::from(DIR).join("offdesk-node");
        let ours = [Some(hub.as_path()), Some(node.as_path()), Some(hub.as_path())];
        assert_eq!(plan(&inputs(v("0.23.0"), Running::Unknown, ours)), vec![Part::Hub, Part::Node, Part::Cloud]);
        // From before version reporting.
        assert_eq!(plan(&inputs(Running::Older, Running::Unknown, ours)), vec![Part::Hub, Part::Node, Part::Cloud]);
        // Current: nothing restarts.
        assert_eq!(plan(&inputs(v("0.23.1"), v("0.23.1"), ours)), vec![]);
        // Not answering (still starting at login): left to launchd.
        assert_eq!(plan(&inputs(Running::Unknown, Running::Unknown, ours)), vec![]);
    }

    #[test]
    fn a_node_behind_restarts_alone_and_the_cloud_connector_only_with_the_hub() {
        let hub = PathBuf::from(DIR).join("offdesk-hub");
        let node = PathBuf::from(DIR).join("offdesk-node");
        let ours = [Some(hub.as_path()), Some(node.as_path()), Some(hub.as_path())];
        assert_eq!(plan(&inputs(v("0.23.1"), v("0.23.0"), ours)), vec![Part::Node]);
        assert_eq!(plan(&inputs(v("0.23.1"), Running::Older, ours)), vec![Part::Node]);
    }

    #[test]
    fn services_running_other_binaries_are_left_alone() {
        let script = Path::new("/Users/me/.local/bin/offdesk-hub");
        let script_node = Path::new("/Users/me/.local/bin/offdesk-node");
        let elsewhere = [Some(script), Some(script_node), Some(script)];
        assert_eq!(plan(&inputs(v("0.22.0"), v("0.22.0"), elsewhere)), vec![]);
        // A bundled node under a script-installed hub: only the node.
        let node = PathBuf::from(DIR).join("offdesk-node");
        assert_eq!(plan(&inputs(v("0.22.0"), v("0.22.0"), [Some(script), Some(node.as_path()), None])), vec![Part::Node]);
        // Not installed at all.
        assert_eq!(plan(&inputs(v("0.22.0"), v("0.22.0"), [None, None, None])), vec![]);
        // Another copy of the app (an old bundle name) is not this bundle.
        let other = Path::new("/Applications/Offdesk.app/Contents/MacOS/offdesk-hub");
        assert_eq!(plan(&inputs(v("0.22.0"), Running::Unknown, [Some(other), None, Some(other)])), vec![]);
    }

    #[test]
    fn nothing_restarts_without_a_bundled_version_to_compare() {
        let hub = PathBuf::from(DIR).join("offdesk-hub");
        let mut unknown = inputs(v("0.22.0"), Running::Older, [Some(hub.as_path()), None, None]);
        unknown.bundled_hub = None;
        assert_eq!(plan(&unknown), vec![]);
    }

    const COPY: &str = "/Users/me/Library/Application Support/offdesk/bin";

    fn layout<'a>(programs: [Option<&'a Path>; 3]) -> Layout<'a> {
        Layout {
            bundle: Path::new(DIR),
            managed: Path::new(COPY),
            hub_program: programs[0],
            node_program: programs[1],
            cloud_program: programs[2],
        }
    }

    #[test]
    fn services_on_this_app_move_to_the_copy() {
        let hub = PathBuf::from(DIR).join("offdesk-hub");
        let node = PathBuf::from(DIR).join("offdesk-node");
        let first = moves(&layout([Some(&hub), Some(&node), Some(&hub)]));
        assert!(first.seed);
        assert_eq!(first.hub, Some(PathBuf::from(COPY).join("offdesk-hub")));
        assert_eq!(first.node, Some(PathBuf::from(COPY).join("offdesk-node")));
        assert_eq!(first.cloud, Some(PathBuf::from(COPY).join("offdesk-hub")));
        // Already moved: only seeding (which never downgrades) is left.
        let hub = PathBuf::from(COPY).join("offdesk-hub");
        let node = PathBuf::from(COPY).join("offdesk-node");
        assert_eq!(
            moves(&layout([Some(&hub), Some(&node), Some(&hub)])),
            Moves {
                seed: true,
                ..Moves::default()
            }
        );
        // An AppImage's mount is ours, whatever this launch's mount is called.
        let mount = Path::new("/tmp/.mount_OffdeskQ1/usr/bin/offdesk-hub");
        assert_eq!(
            moves(&layout([Some(mount), None, None])).hub,
            Some(PathBuf::from(COPY).join("offdesk-hub"))
        );
    }

    #[test]
    fn the_install_scripts_services_stay_and_a_stray_cloud_connector_joins_its_hub() {
        // The Mac mini: hub and node from the install script, the Cloud
        // connector still on an old ODK.app's hub.
        let hub = Path::new("/Users/me/.local/bin/offdesk-hub");
        let node = Path::new("/Users/me/.local/bin/offdesk-node");
        let cloud = Path::new("/Applications/ODK.app/Contents/MacOS/offdesk-hub");
        let mini = moves(&layout([Some(hub), Some(node), Some(cloud)]));
        assert_eq!(
            mini,
            Moves {
                seed: false,
                hub: None,
                node: None,
                cloud: Some(hub.to_path_buf())
            }
        );
        // All three from the script: nothing at all.
        assert_eq!(
            moves(&layout([Some(hub), Some(node), Some(hub)])),
            Moves::default()
        );
        // Not installed.
        assert_eq!(moves(&layout([None, None, None])), Moves::default());
        // Another app's hub and node are that app's.
        let other = Path::new("/Applications/Offdesk.app/Contents/MacOS/offdesk-hub");
        let moved = moves(&layout([Some(other), None, Some(other)]));
        assert_eq!(moved.hub, None);
        // …but the Cloud connector can't follow a hub inside a bundle: the copy.
        assert_eq!(moved.cloud, Some(PathBuf::from(COPY).join("offdesk-hub")));
        assert!(moved.seed);
    }

    #[test]
    fn seeding_never_downgrades_the_copy() {
        let root = std::env::temp_dir().join(format!("offdesk-seed-{}", std::process::id()));
        let (bundle, copy) = (root.join("bundle"), root.join("copy"));
        std::fs::create_dir_all(&bundle).unwrap();
        std::fs::create_dir_all(&copy).unwrap();
        // Fake binaries: shell scripts that print a version.
        let fake = |dir: &Path, name: &str, version: &str| {
            let path = dir.join(name);
            std::fs::write(&path, format!("#!/bin/sh\necho {name} {version}\n")).unwrap();
            managed::make_executable(&path).unwrap();
        };
        fake(&bundle, "offdesk-hub", "0.56.1");
        fake(&bundle, "offdesk-node", "0.56.1");
        // Empty copy: both seeded.
        assert_eq!(
            seed_copy(&bundle, &copy).unwrap(),
            vec!["offdesk-hub".to_string(), "offdesk-node".to_string()]
        );
        assert_eq!(
            binary_version(&copy.join("offdesk-hub")).as_deref(),
            Some("0.56.1")
        );
        // The hub moved the copy on to 0.57.0: an app shipping 0.56.1 leaves it.
        fake(&copy, "offdesk-hub", "0.57.0");
        fake(&copy, "offdesk-node", "0.57.0");
        assert!(seed_copy(&bundle, &copy).unwrap().is_empty());
        assert_eq!(
            binary_version(&copy.join("offdesk-hub")).as_deref(),
            Some("0.57.0")
        );
        // An app update past the copy brings it along.
        fake(&bundle, "offdesk-hub", "0.58.0");
        assert_eq!(
            seed_copy(&bundle, &copy).unwrap(),
            vec!["offdesk-hub".to_string()]
        );
        assert_eq!(
            binary_version(&copy.join("offdesk-hub")).as_deref(),
            Some("0.58.0")
        );
        // While an update holds the copy, nothing is touched.
        fake(&bundle, "offdesk-node", "0.59.0");
        assert!(managed::try_lock(&copy));
        assert!(seed_copy(&bundle, &copy).unwrap().is_empty());
        assert_eq!(
            binary_version(&copy.join("offdesk-node")).as_deref(),
            Some("0.57.0")
        );
        managed::unlock(&copy);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn reads_versions_programs_and_the_machine_id() {
        assert_eq!(parse_version("offdesk-hub 0.23.0\n"), Some("0.23.0".into()));
        assert_eq!(parse_version("offdesk-node 0.24.0-rc.1"), Some("0.24.0-rc.1".into()));
        assert_eq!(parse_version("error: unexpected argument"), None);
        let plist = "<key>Label</key>\n<string>dev.offdesk.hub</string>\n<key>ProgramArguments</key>\n<array>\n        <string>/Users/a&amp;b/Offdesk Dev.app/Contents/MacOS/offdesk-hub</string>\n        <string>--listen</string>";
        assert_eq!(plist_program(plist), Some(PathBuf::from("/Users/a&b/Offdesk Dev.app/Contents/MacOS/offdesk-hub")));
        let unit = "[Service]\nType=simple\nExecStart=\"/opt/Offdesk Dev/offdesk-hub\" \"--listen\" \"0.0.0.0:4317\"\nRestart=always";
        assert_eq!(unit_program(unit), Some(PathBuf::from("/opt/Offdesk Dev/offdesk-hub")));
        assert_eq!(unit_program("ExecStart=/usr/bin/offdesk-node start"), Some(PathBuf::from("/usr/bin/offdesk-node")));
        assert_eq!(unit_program("ExecStart=\"/a/$$b%%c\\\"d\" x"), Some(PathBuf::from("/a/$b%c\"d")));
        assert_eq!(machine_id(r#"{"machine_id":"m-1","machine_secret":"s","hub_url":"ws://x"}"#), Some("m-1".into()));
        assert_eq!(machine_id("{}"), None);
    }
}
