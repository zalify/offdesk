//! The hub and node binaries the desktop app manages: a writable copy outside
//! the signed app bundle, so they can follow Hub releases on their own.
//!
//! On the hub machine the app used to leave launchd (or systemd) running the
//! binaries inside its bundle, which only an app update could replace. Now the
//! services run the copy in [`bin_dir`] instead:
//!
//! - the app seeds it at launch from its bundle, but only when the bundle's
//!   version is newer than the copy's — a copy the Hub already moved past the
//!   bundle is never downgraded;
//! - the Hub updates it when a new `v*` release is out (`managed_update` in the
//!   hub crate), keeping the replaced binaries as `<name>.bak` until the new
//!   ones are up, and putting them back if they don't come up.
//!
//! It is deliberately not `~/.local/bin`: that is where the install script puts
//! its binaries, and a service running from there is the script's to update.
//! Keeping the two apart is how the app tells its own services from the
//! script's, and how it never overwrites a binary it didn't put there.
//!
//! The `offdesk` CLI is not kept here: the app doesn't ship it, and the node
//! already brings the CLI on PATH up to its own version when it starts
//! (`cli_sync` in the machine crate).
//!
//! `update.json` beside the binaries records the last update and its outcome,
//! for Settings › versions.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::semver::is_newer;

pub const HUB: &str = "offdesk-hub";
pub const NODE: &str = "offdesk-node";
/// What the directory holds, in the order they are replaced.
pub const BINARIES: [&str; 2] = [HUB, NODE];

const STATE_FILE: &str = "update.json";
const LOCK_FILE: &str = ".updating";
/// A lock older than this was left by an update that died.
pub const LOCK_STALE_AFTER: Duration = Duration::from_secs(15 * 60);

/// `~/Library/Application Support/offdesk/bin` on macOS (beside machine.json
/// and the hub's database); `$XDG_DATA_HOME/offdesk/bin`, by default
/// `~/.local/share/offdesk/bin`, elsewhere.
pub fn bin_dir(home: &Path) -> PathBuf {
    bin_dir_for(
        home,
        cfg!(target_os = "macos"),
        std::env::var_os("XDG_DATA_HOME")
            .filter(|dir| !dir.is_empty())
            .map(PathBuf::from),
    )
}

pub fn bin_dir_for(home: &Path, macos: bool, xdg_data_home: Option<PathBuf>) -> PathBuf {
    if macos {
        return home
            .join("Library")
            .join("Application Support")
            .join("offdesk")
            .join("bin");
    }
    xdg_data_home
        .filter(|dir| dir.is_absolute())
        .unwrap_or_else(|| home.join(".local").join("share"))
        .join("offdesk")
        .join("bin")
}

/// Whether `exe` is one of the managed binaries.
pub fn is_managed(exe: &Path, home: &Path) -> bool {
    let dir = bin_dir(home);
    let parent = exe.parent();
    parent == Some(dir.as_path())
        || match (
            parent.and_then(|p| p.canonicalize().ok()),
            dir.canonicalize().ok(),
        ) {
            (Some(a), Some(b)) => a == b,
            _ => false,
        }
}

/// The managed directory this process runs from, when it does.
pub fn current_dir() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let home = dirs::home_dir()?;
    is_managed(&exe, &home)
        .then(|| exe.parent().map(Path::to_path_buf))
        .flatten()
}

/// A program inside an app bundle or AppImage: what the app shipped, which
/// only an app update replaces (and an AppImage's mount goes away on quit).
pub fn is_bundled_program(program: &Path) -> bool {
    let text = program.to_string_lossy();
    text.contains(".app/Contents/MacOS/") || text.contains("/.mount_")
}

// ── What happened ─────────────────────────────────────────────────

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Source {
    /// The hub found a new release by itself.
    Auto,
    /// Someone pressed "update".
    Manual,
    /// The app seeded the copy from its bundle.
    App,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UpdateResult {
    /// The new binaries run.
    Ok,
    /// Nothing was replaced: the download or its check failed.
    Failed,
    /// The new binaries didn't come up; the old ones are back.
    RolledBack,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Outcome {
    pub from: String,
    pub to: String,
    pub source: Source,
    pub result: UpdateResult,
    /// Why it failed or was rolled back, in a sentence.
    #[serde(default)]
    pub error: Option<String>,
    /// Unix seconds.
    pub at: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Pending {
    pub from: String,
    pub to: String,
    pub source: Source,
    pub started_at: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct UpdateState {
    pub last: Option<Outcome>,
    /// Swapped in, services restarting: the watcher hasn't decided yet.
    pub pending: Option<Pending>,
    /// Releases whose binaries didn't come up here: not tried again on their
    /// own (a press still can).
    pub skip: Vec<String>,
}

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn read_state(dir: &Path) -> UpdateState {
    fs::read_to_string(dir.join(STATE_FILE))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

pub fn write_state(dir: &Path, state: &UpdateState) -> io::Result<()> {
    let json = serde_json::to_vec_pretty(state).map_err(io::Error::other)?;
    let tmp = dir.join(format!("{STATE_FILE}.tmp"));
    fs::write(&tmp, json)?;
    fs::rename(tmp, dir.join(STATE_FILE))
}

/// Records how an update ended; a rolled-back release is not tried again on
/// its own.
pub fn finish(state: &mut UpdateState, outcome: Outcome) {
    if outcome.result == UpdateResult::RolledBack && !state.skip.contains(&outcome.to) {
        state.skip.push(outcome.to.clone());
    }
    if outcome.result == UpdateResult::Ok {
        state.skip.retain(|version| version != &outcome.to);
    }
    state.pending = None;
    state.last = Some(outcome);
}

/// An update whose watcher never reported (the machine slept or rebooted
/// mid-way): once it is old, the binaries that run decide how it went.
pub fn settle_stale_pending(state: &mut UpdateState, running: &str, now: u64) -> bool {
    let Some(pending) = state.pending.clone() else {
        return false;
    };
    if now.saturating_sub(pending.started_at) < LOCK_STALE_AFTER.as_secs() {
        return false;
    }
    let ok = running == pending.to;
    finish(
        state,
        Outcome {
            from: pending.from,
            to: pending.to.clone(),
            source: pending.source,
            result: if ok {
                UpdateResult::Ok
            } else {
                UpdateResult::RolledBack
            },
            error: (!ok).then(|| {
                format!(
                    "the update to v{} was interrupted; v{running} runs",
                    pending.to
                )
            }),
            at: now,
        },
    );
    true
}

// ── Seeding from the app ──────────────────────────────────────────

/// Whether the copy should take the bundle's binary: when it has none, or the
/// bundle's is newer. Never downgrades: a copy the hub moved past the bundle
/// stays. Without a bundled version there is nothing to compare, so nothing
/// is copied over an existing binary.
pub fn should_seed(bundled: Option<&str>, copy: Option<&str>, copy_exists: bool) -> bool {
    match (bundled, copy) {
        (None, _) => !copy_exists,
        (Some(_), None) => true,
        (Some(bundled), Some(copy)) => is_newer(bundled, copy),
    }
}

/// Copies `from` to `dir/name` through `name.new` and a rename, so a binary
/// that is running is never written in place (macOS kills a process whose
/// signed pages change under it). The previous binary is kept as `name.bak`.
pub fn install_file(from: &Path, dir: &Path, name: &str) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    let staged = dir.join(format!("{name}.new"));
    let _ = fs::remove_file(&staged);
    fs::copy(from, &staged)?;
    make_executable(&staged)?;
    strip_quarantine(&staged);
    swap_in(dir, &[name]).map_err(io::Error::other)
}

#[cfg(unix)]
pub fn make_executable(path: &Path) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(0o755))
}

#[cfg(not(unix))]
pub fn make_executable(_path: &Path) -> io::Result<()> {
    Ok(())
}

/// A downloaded (or copied) binary must not carry macOS's quarantine flag, or
/// Gatekeeper asks about it on first launch — and a service has no one to ask.
pub fn strip_quarantine(path: &Path) {
    if cfg!(target_os = "macos") {
        let _ = std::process::Command::new("/usr/bin/xattr")
            .args(["-d", "com.apple.quarantine"])
            .arg(path)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
    }
}

// ── Replacing and putting back ────────────────────────────────────

fn staged(dir: &Path, name: &str) -> PathBuf {
    dir.join(format!("{name}.new"))
}

pub fn backup(dir: &Path, name: &str) -> PathBuf {
    dir.join(format!("{name}.bak"))
}

/// Moves each staged `name.new` into place, the current binary to
/// `name.bak`. All or nothing: a failure part-way puts back what moved.
pub fn swap_in(dir: &Path, names: &[&str]) -> Result<(), String> {
    for name in names {
        if !staged(dir, name).is_file() {
            return Err(format!("{name}.new is missing"));
        }
    }
    let mut done: Vec<&str> = Vec::new();
    for name in names {
        let live = dir.join(name);
        let result = (|| -> io::Result<()> {
            if live.exists() {
                let _ = fs::remove_file(backup(dir, name));
                fs::rename(&live, backup(dir, name))?;
            }
            fs::rename(staged(dir, name), &live)
        })();
        if let Err(error) = result {
            // The one that failed may have lost its live file to .bak.
            done.push(name);
            let _ = roll_back(dir, &done);
            return Err(format!("could not put the new {name} in place: {error}"));
        }
        done.push(name);
    }
    Ok(())
}

/// Puts each `name.bak` back. Returns the names restored.
pub fn roll_back(dir: &Path, names: &[&str]) -> Result<Vec<String>, String> {
    let mut restored = Vec::new();
    for name in names {
        let bak = backup(dir, name);
        if !bak.is_file() {
            continue;
        }
        fs::rename(&bak, dir.join(name)).map_err(|e| format!("could not put {name} back: {e}"))?;
        restored.push(name.to_string());
    }
    Ok(restored)
}

pub fn discard_backups(dir: &Path, names: &[&str]) {
    for name in names {
        let _ = fs::remove_file(backup(dir, name));
    }
}

// ── One update at a time ──────────────────────────────────────────

/// Taken by whoever is changing the directory (the app seeding it, the hub
/// updating it) and released when the change has settled — by the watcher,
/// for an update, since the hub that started it restarts. A lock older than
/// [`LOCK_STALE_AFTER`] is taken over.
pub fn try_lock(dir: &Path) -> bool {
    let path = dir.join(LOCK_FILE);
    if fs::create_dir_all(dir).is_err() {
        return false;
    }
    let stale = fs::metadata(&path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|at| at.elapsed().ok())
        .is_some_and(|age| age >= LOCK_STALE_AFTER);
    if stale {
        let _ = fs::remove_file(&path);
    }
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map(|_| true)
        .unwrap_or(false)
}

/// Someone is changing the directory right now (and not for longer than a
/// stale lock lasts).
pub fn is_locked(dir: &Path) -> bool {
    fs::metadata(dir.join(LOCK_FILE))
        .and_then(|m| m.modified())
        .ok()
        .and_then(|at| at.elapsed().ok())
        .is_some_and(|age| age < LOCK_STALE_AFTER)
}

pub fn unlock(dir: &Path) {
    let _ = fs::remove_file(dir.join(LOCK_FILE));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(tag: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("offdesk-managed-{tag}-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn the_copy_lives_beside_the_config_on_macos_and_in_xdg_data_elsewhere() {
        let home = Path::new("/Users/me");
        assert_eq!(
            bin_dir_for(home, true, None),
            Path::new("/Users/me/Library/Application Support/offdesk/bin")
        );
        assert_eq!(
            bin_dir_for(Path::new("/home/me"), false, None),
            Path::new("/home/me/.local/share/offdesk/bin")
        );
        assert_eq!(
            bin_dir_for(Path::new("/home/me"), false, Some("/data".into())),
            Path::new("/data/offdesk/bin")
        );
        // A relative XDG_DATA_HOME is invalid by the spec and ignored.
        assert_eq!(
            bin_dir_for(Path::new("/home/me"), false, Some("data".into())),
            Path::new("/home/me/.local/share/offdesk/bin")
        );
        // Never the install script's directory.
        assert_ne!(
            bin_dir_for(Path::new("/home/me"), false, None),
            Path::new("/home/me/.local/bin")
        );
    }

    #[test]
    fn bundled_programs_are_app_bundles_and_appimage_mounts() {
        assert!(is_bundled_program(Path::new(
            "/Applications/ODK.app/Contents/MacOS/offdesk-hub"
        )));
        assert!(is_bundled_program(Path::new(
            "/Applications/Offdesk DEV.app/Contents/MacOS/offdesk-node"
        )));
        assert!(is_bundled_program(Path::new(
            "/tmp/.mount_OffdeskAbc/usr/bin/offdesk-hub"
        )));
        assert!(!is_bundled_program(Path::new(
            "/Users/me/.local/bin/offdesk-hub"
        )));
        assert!(!is_bundled_program(Path::new(
            "/Users/me/Library/Application Support/offdesk/bin/offdesk-hub"
        )));
    }

    #[test]
    fn seeding_takes_a_newer_bundle_and_never_downgrades() {
        // Nothing there yet.
        assert!(should_seed(Some("0.56.1"), None, false));
        // The app was updated past the copy.
        assert!(should_seed(Some("0.58.0"), Some("0.57.2"), true));
        // The hub already moved the copy past what the app ships.
        assert!(!should_seed(Some("0.56.1"), Some("0.57.0"), true));
        assert!(!should_seed(Some("0.57.0"), Some("0.57.0"), true));
        // Date versions (docs/releasing.md): an app bundling a 2026.x Hub
        // seeds over a 0.x copy, and a copy the Hub already moved to a later
        // date stays.
        assert!(should_seed(Some("2026.1221.0"), Some("0.56.7"), true));
        assert!(!should_seed(Some("0.56.7"), Some("2026.1221.0"), true));
        assert!(!should_seed(Some("2026.1221.0"), Some("2027.105.0"), true));
        // A copy that won't say its version is replaced by one that does.
        assert!(should_seed(Some("0.57.0"), None, true));
        // A bundled binary that won't say: only into an empty slot.
        assert!(should_seed(None, None, false));
        assert!(!should_seed(None, Some("0.57.0"), true));
    }

    #[test]
    fn seeding_copies_through_a_rename_and_keeps_the_old_binary() {
        let bundle = scratch("bundle");
        let dir = scratch("copy");
        fs::write(bundle.join(HUB), b"new hub").unwrap();
        fs::write(dir.join(HUB), b"old hub").unwrap();
        install_file(&bundle.join(HUB), &dir, HUB).unwrap();
        assert_eq!(fs::read(dir.join(HUB)).unwrap(), b"new hub");
        assert_eq!(fs::read(backup(&dir, HUB)).unwrap(), b"old hub");
        assert!(!dir.join("offdesk-hub.new").exists());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(dir.join(HUB)).unwrap().permissions().mode() & 0o777,
                0o755
            );
        }
    }

    #[test]
    fn a_swap_is_all_or_nothing_and_rolls_back() {
        let dir = scratch("swap");
        for name in BINARIES {
            fs::write(dir.join(name), format!("old {name}")).unwrap();
            fs::write(staged(&dir, name), format!("new {name}")).unwrap();
        }
        swap_in(&dir, &BINARIES).unwrap();
        assert_eq!(
            fs::read_to_string(dir.join(HUB)).unwrap(),
            "new offdesk-hub"
        );
        assert_eq!(
            fs::read_to_string(backup(&dir, NODE)).unwrap(),
            "old offdesk-node"
        );
        // The new ones didn't come up: the old ones go back.
        assert_eq!(
            roll_back(&dir, &BINARIES).unwrap(),
            vec![HUB.to_string(), NODE.to_string()]
        );
        assert_eq!(
            fs::read_to_string(dir.join(HUB)).unwrap(),
            "old offdesk-hub"
        );
        assert_eq!(
            fs::read_to_string(dir.join(NODE)).unwrap(),
            "old offdesk-node"
        );
        assert!(!backup(&dir, HUB).exists());

        // A missing staged binary: nothing moves at all.
        fs::write(staged(&dir, HUB), "new hub").unwrap();
        assert!(swap_in(&dir, &BINARIES).is_err());
        assert_eq!(
            fs::read_to_string(dir.join(HUB)).unwrap(),
            "old offdesk-hub"
        );
        assert_eq!(
            fs::read_to_string(dir.join(NODE)).unwrap(),
            "old offdesk-node"
        );
    }

    #[test]
    fn a_rolled_back_release_is_skipped_until_one_works() {
        let mut state = UpdateState::default();
        let outcome = |result| Outcome {
            from: "0.56.1".into(),
            to: "0.57.0".into(),
            source: Source::Auto,
            result,
            error: None,
            at: 1,
        };
        state.pending = Some(Pending {
            from: "0.56.1".into(),
            to: "0.57.0".into(),
            source: Source::Auto,
            started_at: 0,
        });
        finish(&mut state, outcome(UpdateResult::RolledBack));
        assert_eq!(state.skip, vec!["0.57.0".to_string()]);
        assert!(state.pending.is_none());
        // A failed download is no reason to skip the release.
        finish(&mut state, outcome(UpdateResult::Failed));
        assert_eq!(state.skip, vec!["0.57.0".to_string()]);
        // Pressed, and it worked this time.
        finish(&mut state, outcome(UpdateResult::Ok));
        assert!(state.skip.is_empty());
    }

    #[test]
    fn an_update_nobody_finished_is_settled_by_what_runs() {
        let pending = Pending {
            from: "0.56.1".into(),
            to: "0.57.0".into(),
            source: Source::Auto,
            started_at: 1000,
        };
        let mut state = UpdateState {
            pending: Some(pending.clone()),
            ..Default::default()
        };
        // Still within the watcher's time.
        assert!(!settle_stale_pending(&mut state, "0.57.0", 1060));
        assert!(settle_stale_pending(&mut state, "0.57.0", 1000 + 16 * 60));
        assert_eq!(state.last.as_ref().unwrap().result, UpdateResult::Ok);
        let mut state = UpdateState {
            pending: Some(pending),
            ..Default::default()
        };
        assert!(settle_stale_pending(&mut state, "0.56.1", 1000 + 16 * 60));
        assert_eq!(
            state.last.as_ref().unwrap().result,
            UpdateResult::RolledBack
        );
        assert_eq!(state.skip, vec!["0.57.0".to_string()]);
    }

    #[test]
    fn the_state_survives_a_round_trip_and_garbage_reads_as_empty() {
        let dir = scratch("state");
        assert_eq!(read_state(&dir), UpdateState::default());
        let state = UpdateState {
            skip: vec!["0.57.0".into()],
            ..Default::default()
        };
        write_state(&dir, &state).unwrap();
        assert_eq!(read_state(&dir), state);
        fs::write(dir.join(STATE_FILE), "{not json").unwrap();
        assert_eq!(read_state(&dir), UpdateState::default());
    }

    #[test]
    fn one_update_at_a_time() {
        let dir = scratch("lock");
        assert!(!is_locked(&dir));
        assert!(try_lock(&dir));
        assert!(is_locked(&dir));
        assert!(!try_lock(&dir));
        unlock(&dir);
        assert!(!is_locked(&dir));
        assert!(try_lock(&dir));
    }
}
