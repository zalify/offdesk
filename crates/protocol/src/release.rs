//! Release binaries by platform: which build of `offdesk`, `offdesk-node` and
//! `offdesk-hub` this machine takes, what the release calls it, and how a new
//! one replaces a binary that may be running.
//!
//! Every release carries `<name>-<os>-<arch>` for macOS and Linux and
//! `<name>-windows-<arch>.exe` for Windows (`.github/workflows/build.yml`).

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// `darwin-arm64`, `linux-x64`, `windows-x64` …: this machine's part of a
/// release asset's name.
pub fn target() -> Result<&'static str, String> {
    target_for(std::env::consts::OS, std::env::consts::ARCH)
}

pub fn target_for(os: &str, arch: &str) -> Result<&'static str, String> {
    match (os, arch) {
        ("macos", "aarch64") => Ok("darwin-arm64"),
        ("macos", "x86_64") => Ok("darwin-x64"),
        ("linux", "aarch64") => Ok("linux-arm64"),
        ("linux", "x86_64") => Ok("linux-x64"),
        ("windows", "x86_64") => Ok("windows-x64"),
        // No Arm build is published: Windows 11 on Arm runs the x64 one
        ("windows", "aarch64") => Ok("windows-x64"),
        (os, arch) => Err(format!("no release binaries for {os}/{arch}")),
    }
}

/// The release asset of `name` for `target`: `offdesk-node-linux-x64`,
/// `offdesk-node-windows-x64.exe`.
pub fn asset_for(name: &str, target: &str) -> String {
    if target.starts_with("windows-") {
        format!("{name}-{target}.exe")
    } else {
        format!("{name}-{target}")
    }
}

/// [`asset_for`] this machine.
pub fn asset(name: &str) -> Result<String, String> {
    Ok(asset_for(name, target()?))
}

/// The file name of an executable here: `offdesk-node`, `offdesk-node.exe`.
pub fn exe_name(name: &str) -> String {
    format!("{name}{}", std::env::consts::EXE_SUFFIX)
}

/// `<live>.old`: where Windows moves a binary that is still running when a
/// new one takes its place.
pub fn retired(live: &Path) -> PathBuf {
    let mut name = live.file_name().unwrap_or_default().to_os_string();
    name.push(".old");
    live.with_file_name(name)
}

/// Puts `staged` where `live` is. A rename over it on Unix, where a running
/// binary keeps its old inode. Windows refuses to overwrite or delete an
/// `.exe` that is running but lets it be renamed: the live one moves aside to
/// `<live>.old` first (and back if the new one can't go in), and
/// [`remove_retired`] deletes it once nothing runs it.
pub fn replace_binary(staged: &Path, live: &Path) -> io::Result<()> {
    if cfg!(windows) && live.exists() {
        remove_retired(live);
        // A copy still running (the pty-daemon outlives node updates) keeps
        // its .old locked: retire this one under a name of its own
        let mut old = retired(live);
        if old.exists() {
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or_default();
            let mut name = old.file_name().unwrap_or_default().to_os_string();
            name.push(format!("-{stamp}"));
            old = old.with_file_name(name);
        }
        fs::rename(live, &old)?;
        if let Err(error) = fs::rename(staged, live) {
            let _ = fs::rename(&old, live);
            return Err(error);
        }
        return Ok(());
    }
    fs::rename(staged, live)
}

/// Deletes the `.old` binary a Windows update left beside `live`, when
/// nothing runs it any more. Nothing on other platforms.
pub fn remove_retired(live: &Path) {
    let (Some(dir), Some(name)) = (live.parent(), live.file_name()) else {
        return;
    };
    let prefix = format!("{}.old", name.to_string_lossy());
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let entry_name = entry.file_name();
        let entry_name = entry_name.to_string_lossy();
        if entry_name == prefix || entry_name.starts_with(&format!("{prefix}-")) {
            // Still running: it goes next time
            let _ = fs::remove_file(entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_assets_by_platform() {
        assert_eq!(target_for("windows", "x86_64"), Ok("windows-x64"));
        assert_eq!(target_for("macos", "aarch64"), Ok("darwin-arm64"));
        assert!(target_for("freebsd", "x86_64").is_err());
        assert_eq!(
            asset_for("offdesk-node", "linux-x64"),
            "offdesk-node-linux-x64"
        );
        assert_eq!(
            asset_for("offdesk-node", "windows-x64"),
            "offdesk-node-windows-x64.exe"
        );
        assert_eq!(target_for("windows", "aarch64").unwrap(), "windows-x64");
    }

    #[test]
    fn replaces_a_binary() {
        let dir = std::env::temp_dir().join(format!("offdesk-release-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let live = dir.join(exe_name("offdesk-node"));
        let staged = dir.join("offdesk-node.new");
        fs::write(&live, b"old").unwrap();
        fs::write(&staged, b"new").unwrap();
        replace_binary(&staged, &live).unwrap();
        assert_eq!(fs::read(&live).unwrap(), b"new");
        assert!(!staged.exists());
        remove_retired(&live);
        assert!(!retired(&live).exists());
        let _ = fs::remove_dir_all(&dir);
    }

    /// Two updates while the first old copy still runs (held open without
    /// delete sharing, as a running .exe is)
    #[cfg(windows)]
    #[test]
    fn replaces_twice_while_the_first_copy_runs() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir =
            std::env::temp_dir().join(format!("offdesk-release-twice-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let live = dir.join(exe_name("offdesk-node"));
        let staged = dir.join("offdesk-node.new");
        fs::write(&live, b"a").unwrap();
        fs::write(&staged, b"b").unwrap();
        replace_binary(&staged, &live).unwrap();
        const FILE_SHARE_READ: u32 = 1;
        let running = fs::OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .open(retired(&live))
            .unwrap();
        fs::write(&staged, b"c").unwrap();
        replace_binary(&staged, &live).unwrap();
        assert_eq!(fs::read(&live).unwrap(), b"c");
        drop(running);
        remove_retired(&live);
        let left = fs::read_dir(&dir).unwrap().count();
        assert_eq!(left, 1, "only the live binary is left");
        let _ = fs::remove_dir_all(&dir);
    }
}
