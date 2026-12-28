//! Invisible git workspace checkpoints for structured agent rewind.
//!
//! Captures and restores full working-tree snapshots under private refs
//! (`refs/offdesk/checkpoints/<session_id>/<checkpoint_key>`) using a temporary
//! `GIT_INDEX_FILE` so the user's `.git/index`, `HEAD`, branch, `git status`,
//! `git branch`, and `git log` are never modified or polluted.

use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};
use std::process::Command;

/// Maximum number of checkpoint refs kept per session before oldest ones are pruned.
const MAX_CHECKPOINTS_PER_SESSION: usize = 40;

const REF_PREFIX: &str = "refs/offdesk/checkpoints";

/// Read-only availability result for a pre-turn git workspace checkpoint.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CheckpointAvailability {
    pub available: bool,
    pub reason: Option<String>,
}

struct GitRepoPaths {
    toplevel: PathBuf,
    git_dir: PathBuf,
    #[allow(dead_code)]
    git_common_dir: PathBuf,
}

/// RAII guard for a temporary `GIT_INDEX_FILE` inside a unique temp directory.
/// The index path itself does not exist yet so git initializes a fresh valid index;
/// the entire temp directory (including any transient `.lock`) is removed on Drop.
struct TempIndexGuard {
    dir: PathBuf,
    index_path: PathBuf,
}

impl TempIndexGuard {
    fn new() -> Result<Self, String> {
        let dir = std::env::temp_dir()
            .join(format!("offdesk-git-idx-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir)
            .map_err(|e| format!("failed to create temp git index dir: {e}"))?;
        let index_path = dir.join("index");
        Ok(Self { dir, index_path })
    }

    fn path(&self) -> &Path {
        &self.index_path
    }
}

impl Drop for TempIndexGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

/// Sanitize a session id or checkpoint key into a safe git ref path component
/// (`[A-Za-z0-9_-]`, no dots/slashes/`..`/`.lock`, never empty or leading `-`).
pub(crate) fn sanitize_ref_component(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len().min(128));
    for ch in raw.chars() {
        if out.len() >= 128 {
            break;
        }
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    let trimmed = out.trim_start_matches('-');
    if trimmed.is_empty() {
        "default".to_string()
    } else {
        trimmed.to_string()
    }
}

fn session_ref_prefix(session_id: &str) -> String {
    format!("{REF_PREFIX}/{}/", sanitize_ref_component(session_id))
}

fn checkpoint_ref_name(session_id: &str, checkpoint_key: &str) -> String {
    format!(
        "{REF_PREFIX}/{}/{}",
        sanitize_ref_component(session_id),
        sanitize_ref_component(checkpoint_key)
    )
}

fn git_cmd(cwd: &Path) -> Command {
    let mut cmd = Command::new("git");
    cmd.current_dir(cwd)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0");
    cmd
}

fn resolve_git_path(base: &Path, raw: &str) -> PathBuf {
    let p = Path::new(raw);
    if p.is_absolute() {
        p.to_path_buf()
    } else {
        base.join(p)
    }
}

/// Fast non-git check returning `(toplevel, git_dir, git_common_dir)` when `cwd`
/// is inside a git working tree.
fn discover_repo(cwd: &str) -> Option<GitRepoPaths> {
    let expanded = crate::hub_conn::expand_tilde(cwd);
    let cwd_path = PathBuf::from(&expanded);
    if !cwd_path.is_dir() {
        return None;
    }
    let output = git_cmd(&cwd_path)
        .args([
            "rev-parse",
            "--show-toplevel",
            "--git-dir",
            "--git-common-dir",
        ])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut lines = stdout.lines().map(str::trim).filter(|l| !l.is_empty());
    let toplevel = PathBuf::from(lines.next()?);
    let git_dir = resolve_git_path(&cwd_path, lines.next()?);
    let git_common_dir = resolve_git_path(&cwd_path, lines.next()?);
    Some(GitRepoPaths {
        toplevel,
        git_dir,
        git_common_dir,
    })
}

fn is_index_locked(repo: &GitRepoPaths) -> bool {
    repo.git_dir.join("index.lock").exists()
}

fn rev_parse_verify(repo: &GitRepoPaths, rev: &str) -> Option<String> {
    let output = git_cmd(&repo.toplevel)
        .args(["rev-parse", "--verify", "--quiet", rev])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let oid = String::from_utf8_lossy(&output.stdout).trim().to_string();
    (!oid.is_empty()).then_some(oid)
}

fn capture_ref_inner(
    repo: &GitRepoPaths,
    ref_name: &str,
    message: &str,
) -> Result<String, String> {
    let temp_index = TempIndexGuard::new()?;
    let head_oid = rev_parse_verify(repo, "HEAD");

    if let Some(ref head) = head_oid {
        let out = git_cmd(&repo.toplevel)
            .env("GIT_INDEX_FILE", temp_index.path())
            .args(["read-tree", head])
            .output()
            .map_err(|e| format!("git read-tree spawn failed: {e}"))?;
        if !out.status.success() {
            return Err(format!(
                "git read-tree HEAD failed: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            ));
        }
    }

    let add_out = git_cmd(&repo.toplevel)
        .env("GIT_INDEX_FILE", temp_index.path())
        .args(["add", "-A"])
        .output()
        .map_err(|e| format!("git add -A spawn failed: {e}"))?;
    if !add_out.status.success() {
        return Err(format!(
            "git add -A failed: {}",
            String::from_utf8_lossy(&add_out.stderr).trim()
        ));
    }

    let tree_out = git_cmd(&repo.toplevel)
        .env("GIT_INDEX_FILE", temp_index.path())
        .args(["write-tree"])
        .output()
        .map_err(|e| format!("git write-tree spawn failed: {e}"))?;
    if !tree_out.status.success() {
        return Err(format!(
            "git write-tree failed: {}",
            String::from_utf8_lossy(&tree_out.stderr).trim()
        ));
    }
    let tree_oid = String::from_utf8_lossy(&tree_out.stdout).trim().to_string();
    if tree_oid.is_empty() {
        return Err("git write-tree returned empty tree oid".to_string());
    }

    let mut commit_cmd = git_cmd(&repo.toplevel);
    commit_cmd
        .env("GIT_AUTHOR_NAME", "Offdesk Checkpoint")
        .env("GIT_AUTHOR_EMAIL", "checkpoint@offdesk.local")
        .env("GIT_COMMITTER_NAME", "Offdesk Checkpoint")
        .env("GIT_COMMITTER_EMAIL", "checkpoint@offdesk.local")
        .args(["-c", "commit.gpgsign=false", "commit-tree", &tree_oid]);
    if let Some(ref head) = head_oid {
        commit_cmd.args(["-p", head]);
    }
    commit_cmd.args(["-m", message]);
    let commit_out = commit_cmd
        .output()
        .map_err(|e| format!("git commit-tree spawn failed: {e}"))?;
    if !commit_out.status.success() {
        return Err(format!(
            "git commit-tree failed: {}",
            String::from_utf8_lossy(&commit_out.stderr).trim()
        ));
    }
    let commit_oid = String::from_utf8_lossy(&commit_out.stdout)
        .trim()
        .to_string();
    if commit_oid.is_empty() {
        return Err("git commit-tree returned empty commit oid".to_string());
    }

    let update_out = git_cmd(&repo.toplevel)
        .args(["update-ref", ref_name, &commit_oid])
        .output()
        .map_err(|e| format!("git update-ref spawn failed: {e}"))?;
    if !update_out.status.success() {
        return Err(format!(
            "git update-ref failed: {}",
            String::from_utf8_lossy(&update_out.stderr).trim()
        ));
    }

    Ok(commit_oid)
}

fn parse_turn_number(key: &str) -> Option<u64> {
    key.strip_prefix("turn-")?.parse::<u64>().ok()
}

fn parse_pre_restore_ms(key: &str) -> Option<u128> {
    key.strip_prefix("pre-restore-")?.parse::<u128>().ok()
}

fn list_session_refs_with_time(repo: &GitRepoPaths, prefix: &str) -> Vec<(i64, String)> {
    let Ok(output) = git_cmd(&repo.toplevel)
        .args([
            "for-each-ref",
            "--format=%(committerdate:unix) %(refname)",
            prefix,
        ])
        .output()
    else {
        return Vec::new();
    };
    if !output.status.success() {
        return Vec::new();
    }
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(|line| {
            let (ts_str, refname) = line.split_once(' ')?;
            let ts = ts_str.trim().parse::<i64>().unwrap_or(0);
            let refname = refname.trim();
            (!refname.is_empty()).then(|| (ts, refname.to_string()))
        })
        .collect()
}

fn prune_excess_refs(repo: &GitRepoPaths, session_id: &str, keep_ref: &str) {
    let prefix = session_ref_prefix(session_id);
    let mut refs = list_session_refs_with_time(repo, &prefix);
    if refs.len() <= MAX_CHECKPOINTS_PER_SESSION {
        return;
    }

    // Sort oldest first; within the same second, break ties by numeric turn / pre-restore order.
    refs.sort_by(|(ts_a, ref_a), (ts_b, ref_b)| {
        let key_a = ref_a.rsplit('/').next().unwrap_or("");
        let key_b = ref_b.rsplit('/').next().unwrap_or("");
        let ord_a = (
            *ts_a,
            parse_turn_number(key_a).map(|n| (1u8, n as u128)).unwrap_or_else(|| {
                parse_pre_restore_ms(key_a)
                    .map(|ms| (2u8, ms))
                    .unwrap_or((0u8, 0))
            }),
            ref_a.as_str(),
        );
        let ord_b = (
            *ts_b,
            parse_turn_number(key_b).map(|n| (1u8, n as u128)).unwrap_or_else(|| {
                parse_pre_restore_ms(key_b)
                    .map(|ms| (2u8, ms))
                    .unwrap_or((0u8, 0))
            }),
            ref_b.as_str(),
        );
        ord_a.cmp(&ord_b)
    });

    let mut excess = refs.len().saturating_sub(MAX_CHECKPOINTS_PER_SESSION);
    for (_, refname) in refs {
        if excess == 0 {
            break;
        }
        if refname == keep_ref {
            continue;
        }
        let _ = git_cmd(&repo.toplevel)
            .args(["update-ref", "-d", &refname])
            .output();
        excess -= 1;
    }
}

fn prune_future_turn_refs(repo: &GitRepoPaths, session_id: &str, target_turn: u64) {
    let prefix = session_ref_prefix(session_id);
    for (_, refname) in list_session_refs_with_time(repo, &prefix) {
        let Some(key) = refname.rsplit('/').next() else {
            continue;
        };
        if let Some(turn_num) = parse_turn_number(key) {
            if turn_num > target_turn {
                let _ = git_cmd(&repo.toplevel)
                    .args(["update-ref", "-d", &refname])
                    .output();
            }
        }
    }
}

fn parse_nul_paths(bytes: &[u8]) -> HashSet<Vec<u8>> {
    bytes
        .split(|&b| b == 0)
        .filter(|slice| !slice.is_empty())
        .map(|slice| slice.to_vec())
        .collect()
}

fn bytes_to_rel_path(raw: &[u8]) -> Option<PathBuf> {
    #[cfg(unix)]
    let path = {
        use std::ffi::OsStr;
        use std::os::unix::ffi::OsStrExt;
        PathBuf::from(OsStr::from_bytes(raw))
    };
    #[cfg(not(unix))]
    let path = PathBuf::from(String::from_utf8_lossy(raw).into_owned());

    if path.as_os_str().is_empty() || path.is_absolute() {
        return None;
    }
    for comp in path.components() {
        match comp {
            Component::Normal(name) => {
                if name == ".git" {
                    return None;
                }
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    Some(path)
}

fn remove_empty_parent_dirs(toplevel: &Path, removed_file: &Path) {
    let mut cur = removed_file.parent();
    while let Some(dir) = cur {
        if dir == toplevel || !dir.starts_with(toplevel) {
            break;
        }
        if std::fs::remove_dir(dir).is_err() {
            break;
        }
        cur = dir.parent();
    }
}

/// Capture an invisible pre-turn workspace snapshot under
/// `refs/offdesk/checkpoints/<safe_session_id>/<safe_key>`.
///
/// Returns `Ok(None)` cleanly if `cwd` is not a git repository, `Ok(Some(commit_oid))`
/// on success, or `Err(reason)` on failure (including `"git_locked"`).
pub fn capture_turn_checkpoint(
    cwd: &str,
    session_id: &str,
    checkpoint_key: &str,
) -> Result<Option<String>, String> {
    let Some(repo) = discover_repo(cwd) else {
        return Ok(None);
    };
    if is_index_locked(&repo) {
        return Err("git_locked".to_string());
    }
    let ref_name = checkpoint_ref_name(session_id, checkpoint_key);
    let safe_key = sanitize_ref_component(checkpoint_key);
    let commit_oid = capture_ref_inner(
        &repo,
        &ref_name,
        &format!("offdesk checkpoint {safe_key}"),
    )?;
    prune_excess_refs(&repo, session_id, &ref_name);
    Ok(Some(commit_oid))
}

/// Read-only preflight check for whether a checkpoint ref exists and can be restored.
pub fn check_turn_checkpoint(
    cwd: &str,
    session_id: &str,
    checkpoint_key: &str,
) -> CheckpointAvailability {
    let Some(repo) = discover_repo(cwd) else {
        return CheckpointAvailability {
            available: false,
            reason: Some("not_git_repo".to_string()),
        };
    };
    if is_index_locked(&repo) {
        return CheckpointAvailability {
            available: false,
            reason: Some("git_locked".to_string()),
        };
    }
    let ref_name = checkpoint_ref_name(session_id, checkpoint_key);
    if rev_parse_verify(&repo, &ref_name).is_none() {
        return CheckpointAvailability {
            available: false,
            reason: Some("no_checkpoint".to_string()),
        };
    }
    CheckpointAvailability {
        available: true,
        reason: None,
    }
}

/// Restore the workspace working tree to the exact snapshot stored at
/// `refs/offdesk/checkpoints/<safe_session_id>/<safe_key>`.
///
/// - Verifies `.git/index.lock` is absent and the target ref exists.
/// - Saves a safety backup ref `refs/offdesk/checkpoints/<safe_sid>/pre-restore-<ms>`.
/// - Restores all checkpoint files via a temporary `GIT_INDEX_FILE` (`read-tree` +
///   `checkout-index -a -f`), leaving user's `.git/index`, `HEAD`, and branch intact.
/// - Removes tracked files absent from the checkpoint and untracked non-ignored files
///   created after the checkpoint, while preserving `.git/` and gitignored files.
/// - Prunes future `turn-<M>` refs with `M > target_turn`.
pub fn restore_turn_checkpoint(
    cwd: &str,
    session_id: &str,
    checkpoint_key: &str,
) -> Result<(), String> {
    let Some(repo) = discover_repo(cwd) else {
        return Err("not_git_repo".to_string());
    };
    if is_index_locked(&repo) {
        return Err("git_locked".to_string());
    }
    let target_ref = checkpoint_ref_name(session_id, checkpoint_key);
    let Some(target_oid) = rev_parse_verify(&repo, &target_ref) else {
        return Err("no_checkpoint".to_string());
    };

    // Save a safety backup of the current working tree before mutating anything.
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let backup_key = format!("pre-restore-{now_ms}");
    let backup_ref = checkpoint_ref_name(session_id, &backup_key);
    let backup_oid = capture_ref_inner(
        &repo,
        &backup_ref,
        &format!("offdesk safety backup before restoring {}", sanitize_ref_component(checkpoint_key)),
    )?;

    // List all file paths that belong in the target checkpoint tree.
    let target_ls = git_cmd(&repo.toplevel)
        .args(["ls-tree", "-r", "-z", "--name-only", &target_oid])
        .output()
        .map_err(|e| format!("git ls-tree target failed: {e}"))?;
    if !target_ls.status.success() {
        return Err(format!(
            "git ls-tree target failed: {}",
            String::from_utf8_lossy(&target_ls.stderr).trim()
        ));
    }
    let target_files = parse_nul_paths(&target_ls.stdout);

    // Collect all current non-ignored files (both from our backup tree and from the
    // read-only user index + non-ignored untracked files). Gitignored files are excluded.
    let backup_ls = git_cmd(&repo.toplevel)
        .args(["ls-tree", "-r", "-z", "--name-only", &backup_oid])
        .output()
        .map_err(|e| format!("git ls-tree backup failed: {e}"))?;
    if !backup_ls.status.success() {
        return Err(format!(
            "git ls-tree backup failed: {}",
            String::from_utf8_lossy(&backup_ls.stderr).trim()
        ));
    }
    let mut current_files = parse_nul_paths(&backup_ls.stdout);

    let ls_files = git_cmd(&repo.toplevel)
        .args(["ls-files", "-z", "--cached", "--others", "--exclude-standard"])
        .output()
        .map_err(|e| format!("git ls-files failed: {e}"))?;
    if ls_files.status.success() {
        current_files.extend(parse_nul_paths(&ls_files.stdout));
    }

    // Remove files present now that did not exist in the checkpoint (preserving `.git/`
    // and gitignored files). Doing this before checkout-index also handles file<->dir swaps.
    for raw_path in &current_files {
        if target_files.contains(raw_path) {
            continue;
        }
        let Some(rel) = bytes_to_rel_path(raw_path) else {
            continue;
        };
        let full = repo.toplevel.join(&rel);
        match std::fs::symlink_metadata(&full) {
            Ok(meta) if meta.file_type().is_file() || meta.file_type().is_symlink() => {
                std::fs::remove_file(&full).map_err(|e| {
                    format!("failed to remove file {}: {e}", rel.to_string_lossy())
                })?;
                remove_empty_parent_dirs(&repo.toplevel, &full);
            }
            _ => {}
        }
    }

    // Materialize the exact checkpoint tree using a temporary GIT_INDEX_FILE.
    let temp_index = TempIndexGuard::new()?;
    let read_tree = git_cmd(&repo.toplevel)
        .env("GIT_INDEX_FILE", temp_index.path())
        .args(["read-tree", &target_oid])
        .output()
        .map_err(|e| format!("git read-tree restore failed: {e}"))?;
    if !read_tree.status.success() {
        return Err(format!(
            "git read-tree restore failed: {}",
            String::from_utf8_lossy(&read_tree.stderr).trim()
        ));
    }

    let checkout = git_cmd(&repo.toplevel)
        .env("GIT_INDEX_FILE", temp_index.path())
        .args(["checkout-index", "-a", "-f"])
        .output()
        .map_err(|e| format!("git checkout-index restore failed: {e}"))?;
    if !checkout.status.success() {
        return Err(format!(
            "git checkout-index restore failed: {}",
            String::from_utf8_lossy(&checkout.stderr).trim()
        ));
    }

    // Prune future turn-<M> refs with M > target_turn.
    let safe_key = sanitize_ref_component(checkpoint_key);
    if let Some(target_turn) = parse_turn_number(&safe_key) {
        prune_future_turn_refs(&repo, session_id, target_turn);
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempDir {
        path: PathBuf,
    }

    impl TempDir {
        fn new(prefix: &str) -> Self {
            let path = std::env::temp_dir().join(format!("{prefix}-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&path).unwrap();
            Self { path }
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }

    fn run_git(dir: &Path, args: &[&str]) -> String {
        let out = Command::new("git")
            .current_dir(dir)
            .env("GIT_AUTHOR_NAME", "Test User")
            .env("GIT_AUTHOR_EMAIL", "test@example.com")
            .env("GIT_COMMITTER_NAME", "Test User")
            .env("GIT_COMMITTER_EMAIL", "test@example.com")
            .args(args)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "git {:?} failed: {}",
            args,
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    fn init_test_repo() -> TempDir {
        let dir = TempDir::new("offdesk-git-ckpt-test");
        run_git(&dir.path, &["init", "-b", "main"]);
        std::fs::write(dir.path.join(".gitignore"), "*.log\nignored_dir/\n").unwrap();
        std::fs::write(dir.path.join("keep.txt"), "initial keep\n").unwrap();
        std::fs::write(dir.path.join("will_delete.txt"), "will be deleted\n").unwrap();
        std::fs::create_dir_all(dir.path.join("sub")).unwrap();
        std::fs::write(dir.path.join("sub/nested.txt"), "nested v1\n").unwrap();
        run_git(&dir.path, &["add", "."]);
        run_git(&dir.path, &["commit", "-m", "initial commit"]);
        dir
    }

    #[test]
    fn non_git_dir_returns_not_git_repo_and_capture_is_noop() {
        let dir = TempDir::new("offdesk-non-git");
        let cwd = dir.path.to_string_lossy().into_owned();

        assert_eq!(capture_turn_checkpoint(&cwd, "sess-1", "turn-0"), Ok(None));
        assert_eq!(
            check_turn_checkpoint(&cwd, "sess-1", "turn-0"),
            CheckpointAvailability {
                available: false,
                reason: Some("not_git_repo".to_string()),
            }
        );
        assert_eq!(
            restore_turn_checkpoint(&cwd, "sess-1", "turn-0"),
            Err("not_git_repo".to_string())
        );
    }

    #[test]
    fn capture_and_restore_preserves_ignored_files_and_user_index_and_head() {
        let repo = init_test_repo();
        let cwd = repo.path.to_string_lossy().into_owned();

        // Create a gitignored file and an unstaged edit BEFORE checkpoint.
        std::fs::write(repo.path.join("debug.log"), "secret log before\n").unwrap();
        std::fs::create_dir_all(repo.path.join("ignored_dir")).unwrap();
        std::fs::write(repo.path.join("ignored_dir/cache.bin"), "cache-v1").unwrap();
        std::fs::write(repo.path.join("keep.txt"), "modified before turn 1\n").unwrap();
        // Stage something unrelated in user's .git/index to verify .git/index stays untouched!
        std::fs::write(repo.path.join("staged_by_user.txt"), "user staged\n").unwrap();
        run_git(&repo.path, &["add", "staged_by_user.txt"]);

        let head_before = run_git(&repo.path, &["rev-parse", "HEAD"]);
        let branch_before = run_git(&repo.path, &["rev-parse", "--abbrev-ref", "HEAD"]);
        let index_bytes_before = std::fs::read(repo.path.join(".git/index")).unwrap();
        let status_before = run_git(&repo.path, &["status", "--porcelain"]);
        let branches_before = run_git(&repo.path, &["branch", "--list"]);
        let log_before = run_git(&repo.path, &["log", "--oneline"]);

        // Capture checkpoint for turn-1.
        let oid = capture_turn_checkpoint(&cwd, "sess-abc", "turn-1")
            .unwrap()
            .expect("git repo should produce checkpoint oid");
        assert!(!oid.is_empty());

        // User's .git/index, status, branch, and log must be completely untouched.
        assert_eq!(
            std::fs::read(repo.path.join(".git/index")).unwrap(),
            index_bytes_before,
            ".git/index must never be modified by capture"
        );
        assert_eq!(run_git(&repo.path, &["status", "--porcelain"]), status_before);
        assert_eq!(run_git(&repo.path, &["branch", "--list"]), branches_before);
        assert_eq!(run_git(&repo.path, &["log", "--oneline"]), log_before);

        // Preflight check reports available.
        assert_eq!(
            check_turn_checkpoint(&cwd, "sess-abc", "turn-1"),
            CheckpointAvailability {
                available: true,
                reason: None,
            }
        );
        assert_eq!(
            check_turn_checkpoint(&cwd, "sess-abc", "turn-99"),
            CheckpointAvailability {
                available: false,
                reason: Some("no_checkpoint".to_string()),
            }
        );

        // Simulate agent turn 1 mutations:
        // 1. Modify existing file
        std::fs::write(repo.path.join("keep.txt"), "agent broke this\n").unwrap();
        std::fs::write(repo.path.join("sub/nested.txt"), "agent edited nested\n").unwrap();
        // 2. Delete existing file
        std::fs::remove_file(repo.path.join("will_delete.txt")).unwrap();
        // 3. Create new untracked non-ignored files (including in new subdirectory)
        std::fs::write(repo.path.join("agent_created.txt"), "new file\n").unwrap();
        std::fs::create_dir_all(repo.path.join("brand_new_dir/deep")).unwrap();
        std::fs::write(repo.path.join("brand_new_dir/deep/x.rs"), "fn main() {}\n").unwrap();
        // 4. Create new gitignored file after checkpoint
        std::fs::write(repo.path.join("after.log"), "keep this ignored log\n").unwrap();
        // Also capture a future turn-2 checkpoint to verify it gets pruned on restore to turn-1.
        capture_turn_checkpoint(&cwd, "sess-abc", "turn-2").unwrap();
        capture_turn_checkpoint(&cwd, "sess-abc", "turn-3").unwrap();

        // Snapshot index before restore (still identical to before).
        let index_before_restore = std::fs::read(repo.path.join(".git/index")).unwrap();

        // Restore turn-1!
        restore_turn_checkpoint(&cwd, "sess-abc", "turn-1").unwrap();

        // Verify working tree restored accurately.
        assert_eq!(
            std::fs::read_to_string(repo.path.join("keep.txt")).unwrap(),
            "modified before turn 1\n"
        );
        assert_eq!(
            std::fs::read_to_string(repo.path.join("sub/nested.txt")).unwrap(),
            "nested v1\n"
        );
        assert_eq!(
            std::fs::read_to_string(repo.path.join("will_delete.txt")).unwrap(),
            "will be deleted\n"
        );
        assert_eq!(
            std::fs::read_to_string(repo.path.join("staged_by_user.txt")).unwrap(),
            "user staged\n"
        );
        assert!(!repo.path.join("agent_created.txt").exists());
        assert!(!repo.path.join("brand_new_dir/deep/x.rs").exists());
        assert!(!repo.path.join("brand_new_dir").exists());

        // Gitignored files (both before and after checkpoint) MUST be preserved.
        assert_eq!(
            std::fs::read_to_string(repo.path.join("debug.log")).unwrap(),
            "secret log before\n"
        );
        assert_eq!(
            std::fs::read_to_string(repo.path.join("ignored_dir/cache.bin")).unwrap(),
            "cache-v1"
        );
        assert_eq!(
            std::fs::read_to_string(repo.path.join("after.log")).unwrap(),
            "keep this ignored log\n"
        );

        // User's .git/index, HEAD, and branch MUST be completely untouched.
        assert_eq!(
            std::fs::read(repo.path.join(".git/index")).unwrap(),
            index_before_restore,
            ".git/index must never be modified by restore"
        );
        assert_eq!(run_git(&repo.path, &["rev-parse", "HEAD"]), head_before);
        assert_eq!(
            run_git(&repo.path, &["rev-parse", "--abbrev-ref", "HEAD"]),
            branch_before
        );

        // Future turns (> 1) were pruned, turn-1 still exists, and a pre-restore safety backup exists.
        assert!(check_turn_checkpoint(&cwd, "sess-abc", "turn-1").available);
        assert!(!check_turn_checkpoint(&cwd, "sess-abc", "turn-2").available);
        assert!(!check_turn_checkpoint(&cwd, "sess-abc", "turn-3").available);
        let all_refs = run_git(
            &repo.path,
            &["for-each-ref", "--format=%(refname)", "refs/offdesk/checkpoints/sess-abc/"],
        );
        assert!(
            all_refs.lines().any(|r| r.contains("/pre-restore-")),
            "expected pre-restore safety ref, got: {all_refs}"
        );
    }

    #[test]
    fn restore_removes_tracked_files_added_after_checkpoint() {
        let repo = init_test_repo();
        let cwd = repo.path.to_string_lossy().into_owned();

        capture_turn_checkpoint(&cwd, "sess-tracked", "turn-0").unwrap();

        // Agent creates a new file and commits it (so it's tracked in HEAD/index).
        std::fs::write(repo.path.join("committed_later.txt"), "new tracked\n").unwrap();
        run_git(&repo.path, &["add", "committed_later.txt"]);
        run_git(&repo.path, &["commit", "-m", "agent commit"]);
        let head_after_commit = run_git(&repo.path, &["rev-parse", "HEAD"]);
        let index_after_commit = std::fs::read(repo.path.join(".git/index")).unwrap();

        restore_turn_checkpoint(&cwd, "sess-tracked", "turn-0").unwrap();

        // The newly tracked file is removed from the working tree, while HEAD & .git/index stay intact.
        assert!(!repo.path.join("committed_later.txt").exists());
        assert_eq!(run_git(&repo.path, &["rev-parse", "HEAD"]), head_after_commit);
        assert_eq!(
            std::fs::read(repo.path.join(".git/index")).unwrap(),
            index_after_commit
        );
    }

    #[test]
    fn git_index_lock_blocks_check_capture_and_restore() {
        let repo = init_test_repo();
        let cwd = repo.path.to_string_lossy().into_owned();
        capture_turn_checkpoint(&cwd, "sess-lock", "turn-0").unwrap();

        let lock_path = repo.path.join(".git/index.lock");
        std::fs::write(&lock_path, "").unwrap();

        assert_eq!(
            check_turn_checkpoint(&cwd, "sess-lock", "turn-0"),
            CheckpointAvailability {
                available: false,
                reason: Some("git_locked".to_string()),
            }
        );
        assert_eq!(
            capture_turn_checkpoint(&cwd, "sess-lock", "turn-1"),
            Err("git_locked".to_string())
        );
        assert_eq!(
            restore_turn_checkpoint(&cwd, "sess-lock", "turn-0"),
            Err("git_locked".to_string())
        );

        std::fs::remove_file(&lock_path).unwrap();
        assert!(check_turn_checkpoint(&cwd, "sess-lock", "turn-0").available);
    }

    #[test]
    fn prunes_old_checkpoints_beyond_forty_per_session() {
        let repo = init_test_repo();
        let cwd = repo.path.to_string_lossy().into_owned();

        for i in 0..45u64 {
            capture_turn_checkpoint(&cwd, "sess-prune", &format!("turn-{i}")).unwrap();
        }

        let refs_out = run_git(
            &repo.path,
            &[
                "for-each-ref",
                "--format=%(refname)",
                "refs/offdesk/checkpoints/sess-prune/",
            ],
        );
        let refs: Vec<&str> = refs_out.lines().filter(|l| !l.is_empty()).collect();
        assert_eq!(refs.len(), MAX_CHECKPOINTS_PER_SESSION);
        // Oldest turns 0..5 should be pruned; newest turns 5..45 should remain.
        assert!(!check_turn_checkpoint(&cwd, "sess-prune", "turn-0").available);
        assert!(!check_turn_checkpoint(&cwd, "sess-prune", "turn-4").available);
        assert!(check_turn_checkpoint(&cwd, "sess-prune", "turn-5").available);
        assert!(check_turn_checkpoint(&cwd, "sess-prune", "turn-44").available);
    }

    #[test]
    fn captures_and_restores_from_subdirectory_of_repo() {
        let repo = init_test_repo();
        let sub_cwd = repo.path.join("sub").to_string_lossy().into_owned();

        capture_turn_checkpoint(&sub_cwd, "sess-sub", "turn-0").unwrap();
        std::fs::write(repo.path.join("keep.txt"), "root changed\n").unwrap();
        std::fs::write(repo.path.join("sub/nested.txt"), "sub changed\n").unwrap();

        restore_turn_checkpoint(&sub_cwd, "sess-sub", "turn-0").unwrap();
        assert_eq!(
            std::fs::read_to_string(repo.path.join("keep.txt")).unwrap(),
            "initial keep\n"
        );
        assert_eq!(
            std::fs::read_to_string(repo.path.join("sub/nested.txt")).unwrap(),
            "nested v1\n"
        );
    }
}
