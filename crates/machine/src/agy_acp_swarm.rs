//! Swarm observer for native persistent `agy acp` sessions.
//!
//! When an Antigravity ACP session spawns Swarm workers, `agy` writes their
//! roster and live states to:
//! `<app_data_dir>/brain/<acp_session_id>/.system_generated/swarm/members.json`.
//!
//! This observer polls that file on an adaptive cadence (1s while any worker is
//! `working`, 3s while idle/empty) with `(mtime, size)` stat skipping so idle
//! overhead is near-zero. It reuses `crate::agent_transcript::read_agy_swarm_members`
//! to classify worker states, exposes `has_active_workers()` to protect active
//! Swarms from idle auto-release, and emits structured `AgentEvent::Plan` updates
//! whenever the Swarm roster or worker states change.

use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use offdesk_protocol::{
    AgentEvent, BackgroundWorkItem, SwarmMemberInfo, SwarmMemberState, SwarmOverview,
};
use serde_json::json;
use tokio::sync::mpsc;
use tokio::task::JoinHandle;

/// Poll cadence while at least one Swarm worker is `Working`.
pub const ACTIVE_POLL_INTERVAL: Duration = Duration::from_secs(1);
/// Poll cadence when no Swarm worker is `Working` (all idle/stopped or no Swarm yet).
pub const IDLE_POLL_INTERVAL: Duration = Duration::from_secs(3);
/// Default Antigravity app data directory name beneath `~/.gemini`.
const DEFAULT_APP_DATA_DIR_NAME: &str = "antigravity-cli";
/// Guard window around a file's mtime so writes happening within the same
/// filesystem timestamp tick are never skipped by stat caching.
const RACY_STAT_WINDOW: Duration = Duration::from_millis(50);

/// Configuration for [`AgySwarmObserver`].
#[derive(Debug, Clone)]
pub struct SwarmObserverConfig {
    /// Explicit override for `<app_data_dir>/brain` (used by tests to avoid
    /// mutating process-global environment variables).
    pub brain_dir: Option<PathBuf>,
    /// Poll interval when any worker is `Working`.
    pub active_poll_interval: Duration,
    /// Poll interval when idle or before a Swarm is created.
    pub idle_poll_interval: Duration,
}

impl Default for SwarmObserverConfig {
    fn default() -> Self {
        Self {
            brain_dir: None,
            active_poll_interval: ACTIVE_POLL_INTERVAL,
            idle_poll_interval: IDLE_POLL_INTERVAL,
        }
    }
}

/// Snapshot emitted whenever the observed Swarm roster/states/overview change.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SwarmSnapshot {
    pub members: Vec<SwarmMemberInfo>,
    pub overview: Option<SwarmOverview>,
    pub has_active_workers: bool,
}

/// Validate that an Antigravity conversation / ACP session ID is safe to join
/// as a single path component beneath `brain/`.
pub fn is_safe_acp_session_id(session_id: &str) -> bool {
    let bytes = session_id.as_bytes();
    if bytes.is_empty() || bytes.len() > 128 {
        return false;
    }
    let first = bytes[0];
    if !first.is_ascii_alphanumeric() {
        return false;
    }
    bytes
        .iter()
        .all(|b| b.is_ascii_alphanumeric() || *b == b'-' || *b == b'_')
}

/// Resolve the Antigravity `brain/` directory from optional overrides and
/// environment variables:
/// 1. `override_brain_dir` if provided
/// 2. `AGY_APP_DATA_DIR`:
///    - if absolute, `<AGY_APP_DATA_DIR>/brain`
///    - if relative, `<home>/.gemini/<AGY_APP_DATA_DIR>/brain`
/// 3. `<home>/.gemini/antigravity-cli/brain`
pub fn resolve_agy_brain_dir(override_brain_dir: Option<&Path>) -> Option<PathBuf> {
    if let Some(dir) = override_brain_dir {
        return Some(dir.to_path_buf());
    }
    let env_app_data = std::env::var("AGY_APP_DATA_DIR").ok();
    let home = std::env::var_os("HOME")
        .filter(|h| !h.is_empty())
        .map(PathBuf::from)
        .or_else(dirs::home_dir);
    resolve_agy_brain_dir_from(env_app_data.as_deref(), home.as_deref())
}

fn resolve_agy_brain_dir_from(
    agy_app_data_dir: Option<&str>,
    home_dir: Option<&Path>,
) -> Option<PathBuf> {
    if let Some(raw) = agy_app_data_dir.map(str::trim).filter(|s| !s.is_empty()) {
        let path = PathBuf::from(raw);
        if path.is_absolute() {
            return Some(path.join("brain"));
        }
        return home_dir.map(|home| home.join(".gemini").join(path).join("brain"));
    }
    home_dir.map(|home| {
        home.join(".gemini")
            .join(DEFAULT_APP_DATA_DIR_NAME)
            .join("brain")
    })
}

/// Resolve `<brain_dir>/<acp_session_id>/.system_generated/swarm/members.json`.
pub fn resolve_swarm_members_path(
    acp_session_id: &str,
    override_brain_dir: Option<&Path>,
) -> Option<PathBuf> {
    if !is_safe_acp_session_id(acp_session_id) {
        return None;
    }
    let brain_dir = resolve_agy_brain_dir(override_brain_dir)?;
    Some(
        brain_dir
            .join(acp_session_id)
            .join(".system_generated")
            .join("swarm")
            .join("members.json"),
    )
}

/// Companion transcript path passed to `crate::agent_transcript::read_agy_swarm_members`,
/// which resolves sibling `../swarm/members.json`.
fn companion_transcript_path(brain_dir: &Path, acp_session_id: &str) -> PathBuf {
    brain_dir
        .join(acp_session_id)
        .join(".system_generated")
        .join("logs")
        .join("transcript.jsonl")
}

/// Format Swarm worker states into a backwards-compatible ACP `AgentEvent::Plan`
/// JSON array: `[{ "content": "Swarm: <name> (<model>)", "status": "in_progress"|"pending"|"completed" }]`.
pub fn format_swarm_plan_entries(members: &[SwarmMemberInfo]) -> String {
    let entries: Vec<serde_json::Value> = members
        .iter()
        .map(|member| {
            let content = match member.model.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                Some(model) => format!("Swarm: {} ({model})", member.name),
                None => format!("Swarm: {}", member.name),
            };
            let status = match member.state {
                SwarmMemberState::Working => "in_progress",
                SwarmMemberState::Idle => "pending",
                SwarmMemberState::Stopped => "completed",
            };
            json!({
                "content": content,
                "status": status,
            })
        })
        .collect();
    serde_json::to_string(&entries).unwrap_or_else(|_| "[]".to_string())
}

/// Build an `AgentEvent::Plan` representing the current Swarm workers.
pub fn swarm_plan_event(members: &[SwarmMemberInfo]) -> AgentEvent {
    AgentEvent::Plan {
        entries_json: format_swarm_plan_entries(members),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct FileStatKey {
    modified: Option<SystemTime>,
    len: u64,
}

impl FileStatKey {
    fn from_metadata(meta: &std::fs::Metadata) -> Self {
        Self {
            modified: meta.modified().ok(),
            len: meta.len(),
        }
    }

    /// True if `self` matches `prev` and `modified` is safely outside the
    /// filesystem timestamp racy window.
    fn is_clean_unchanged(&self, prev: &FileStatKey, now: SystemTime) -> bool {
        if self != prev {
            return false;
        }
        let Some(mtime) = self.modified else {
            return false;
        };
        match now.duration_since(mtime) {
            Ok(age) => age >= RACY_STAT_WINDOW,
            Err(_) => false,
        }
    }
}

/// Outcome of one stat-guarded poll tick.
#[derive(Debug, PartialEq, Eq)]
enum PollTick {
    /// File stats matched cache (or files remained absent); no disk read done.
    Unchanged,
    /// Swarm state read from disk (may still equal the previously emitted state).
    Read(crate::agent_transcript::AgySwarmState),
}

struct SwarmPollState {
    members_path: PathBuf,
    plan_path: PathBuf,
    board_path: PathBuf,
    transcript_path: PathBuf,
    cached_members_stat: Option<FileStatKey>,
    cached_plan_stat: Option<FileStatKey>,
    cached_board_stat: Option<FileStatKey>,
    last_emitted: Option<(Vec<SwarmMemberInfo>, Option<SwarmOverview>)>,
    has_active: bool,
}

impl SwarmPollState {
    fn new(members_path: PathBuf, transcript_path: PathBuf) -> Self {
        let swarm_dir = members_path.parent().map(Path::to_path_buf).unwrap_or_default();
        let plan_path = swarm_dir.join("plan.json");
        let board_path = swarm_dir.join("board.jsonl");
        Self {
            members_path,
            plan_path,
            board_path,
            transcript_path,
            cached_members_stat: None,
            cached_plan_stat: None,
            cached_board_stat: None,
            last_emitted: None,
            has_active: false,
        }
    }

    fn poll_once(&mut self) -> Option<SwarmSnapshot> {
        let state = match self.read_if_changed() {
            PollTick::Unchanged => return None,
            PollTick::Read(state) => state,
        };
        let has_active_workers = state
            .members
            .iter()
            .any(|m| m.state == SwarmMemberState::Working);
        self.has_active = has_active_workers;

        // Avoid emitting an empty Plan for non-Swarm sessions that never had workers.
        if self.last_emitted.is_none() && state.members.is_empty() && state.overview.is_none() {
            return None;
        }
        let next_key = (state.members.clone(), state.overview.clone());
        if self.last_emitted.as_ref() == Some(&next_key) {
            return None;
        }
        self.last_emitted = Some(next_key);
        Some(SwarmSnapshot {
            members: state.members,
            overview: state.overview,
            has_active_workers,
        })
    }

    fn optional_file_changed(
        path: &Path,
        cached: &mut Option<FileStatKey>,
        now: SystemTime,
    ) -> bool {
        match std::fs::metadata(path) {
            Ok(meta) if meta.is_file() => {
                let key = FileStatKey::from_metadata(&meta);
                let unchanged = cached
                    .as_ref()
                    .is_some_and(|prev| key.is_clean_unchanged(prev, now));
                *cached = Some(key);
                !unchanged
            }
            _ => {
                let had = cached.is_some();
                *cached = None;
                had
            }
        }
    }

    fn read_if_changed(&mut self) -> PollTick {
        let now = SystemTime::now();
        let members_meta = match std::fs::metadata(&self.members_path) {
            Ok(meta) if meta.is_file() => meta,
            _ => {
                if self.cached_members_stat.is_none() && self.last_emitted.is_none() {
                    return PollTick::Unchanged;
                }
                self.cached_members_stat = None;
                self.cached_plan_stat = None;
                self.cached_board_stat = None;
                return PollTick::Read(crate::agent_transcript::AgySwarmState::default());
            }
        };

        let members_key = FileStatKey::from_metadata(&members_meta);
        let members_unchanged = self
            .cached_members_stat
            .as_ref()
            .is_some_and(|prev| members_key.is_clean_unchanged(prev, now));
        self.cached_members_stat = Some(members_key);

        let plan_changed =
            Self::optional_file_changed(&self.plan_path, &mut self.cached_plan_stat, now);
        let board_changed =
            Self::optional_file_changed(&self.board_path, &mut self.cached_board_stat, now);

        // When no worker is actively running and none of members/plan/board changed,
        // skip reading from disk completely.
        if members_unchanged && !plan_changed && !board_changed && !self.has_active {
            return PollTick::Unchanged;
        }

        let state = crate::agent_transcript::read_agy_swarm_state(&self.transcript_path)
            .unwrap_or_default();
        PollTick::Read(state)
    }
}

/// Live background Swarm observer attached to one Antigravity ACP session.
pub struct AgySwarmObserver {
    has_active: Arc<AtomicBool>,
    transcript_path: PathBuf,
    task: JoinHandle<()>,
}

impl AgySwarmObserver {
    /// Start observing Swarm workers for `acp_session_id`.
    /// Returns `None` if `acp_session_id` is unsafe or the brain directory cannot
    /// be resolved.
    pub fn spawn(
        acp_session_id: &str,
        config: SwarmObserverConfig,
        updates_tx: mpsc::Sender<SwarmSnapshot>,
    ) -> Option<Self> {
        let members_path = resolve_swarm_members_path(acp_session_id, config.brain_dir.as_deref())?;
        let brain_dir = resolve_agy_brain_dir(config.brain_dir.as_deref())?;
        let transcript_path = companion_transcript_path(&brain_dir, acp_session_id);
        let initial_active =
            crate::agent_transcript::has_active_agy_swarm_workers(&transcript_path);
        let has_active = Arc::new(AtomicBool::new(initial_active));
        let has_active_task = has_active.clone();
        let transcript_path_task = transcript_path.clone();

        let task = tokio::spawn(async move {
            let mut state = SwarmPollState::new(members_path, transcript_path_task);
            loop {
                let maybe_snapshot = state.poll_once();
                has_active_task.store(state.has_active, Ordering::Release);
                if let Some(snapshot) = maybe_snapshot {
                    if updates_tx.send(snapshot).await.is_err() {
                        break;
                    }
                }
                let delay = if state.has_active {
                    config.active_poll_interval
                } else {
                    config.idle_poll_interval
                };
                tokio::time::sleep(delay).await;
            }
        });

        Some(Self {
            has_active,
            transcript_path,
            task,
        })
    }

    /// Fast lock-free check of whether any Swarm worker was observed in
    /// `Working` state on the most recent poll tick.
    pub fn has_active_workers(&self) -> bool {
        self.has_active.load(Ordering::Acquire)
    }

    /// Authoritative check right before an idle auto-release decision: checks
    /// the cached flag and also refreshes directly from `members.json` so a
    /// worker spawned during an idle poll gap is never missed.
    pub fn has_active_workers_fresh(&self) -> bool {
        let fresh = crate::agent_transcript::has_active_agy_swarm_workers(&self.transcript_path);
        self.has_active.store(fresh, Ordering::Release);
        fresh
    }

    /// Stop background polling immediately.
    pub fn stop(&self) {
        self.task.abort();
    }
}

impl Drop for AgySwarmObserver {
    fn drop(&mut self) {
        self.task.abort();
    }
}

/// Incremental tracker for in-process Antigravity background tasks and
/// `schedule` crons/timers recorded in `<brain>/<acp_session_id>/.system_generated/logs/transcript.jsonl`.
///
/// Initialized at EOF when an `agy acp` child process becomes ready, so ONLY
/// tasks/crons created inside the current OS process are tracked (never stale
/// `RUNNING` lines from earlier processes). Reading only newly appended bytes
/// keeps idle checks O(delta) even on multi-megabyte transcripts and ensures
/// long-running crons (like `*/5 * * * *` or daily schedules) never scroll out
/// of a fixed tail window.
/// Bounded TTL (60 minutes) for one-shot background tasks, timers, and
/// subagents so a missed completion line cannot pin idle-release forever.
/// Recurring `Cron:` jobs remain tracked until explicitly cancelled or finished.
const BACKGROUND_ITEM_TTL: Duration = Duration::from_secs(60 * 60);
const BG_LABEL_MAX_CHARS: usize = 96;
const BG_DETAIL_MAX_CHARS: usize = 160;

fn now_epoch_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn clean_single_line(raw: &str, max_chars: usize) -> Option<String> {
    let collapsed = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        return None;
    }
    let count = collapsed.chars().count();
    if count <= max_chars {
        Some(collapsed)
    } else {
        let mut s: String = collapsed.chars().take(max_chars.saturating_sub(1)).collect();
        s.push('…');
        Some(s)
    }
}

fn short_bg_id(id: &str) -> &str {
    let tail = id.rsplit('/').next().unwrap_or(id);
    if tail.len() > 12 {
        &tail[..8]
    } else {
        tail
    }
}

#[derive(Debug, Clone)]
struct TrackedAgyBackgroundItem {
    started_monotonic: Instant,
    started_at_ms: i64,
    label: String,
    detail: Option<String>,
}

#[derive(Debug, Default)]
pub struct AgyBackgroundTaskTracker {
    transcript_path: Option<PathBuf>,
    offset: u64,
    active_tasks: HashMap<String, TrackedAgyBackgroundItem>,
    active_crons: HashMap<String, TrackedAgyBackgroundItem>,
    active_timers: HashMap<String, TrackedAgyBackgroundItem>,
    active_subagents: HashMap<String, TrackedAgyBackgroundItem>,
}

impl AgyBackgroundTaskTracker {
    pub fn new_at_eof(acp_session_id: &str, override_brain_dir: Option<&Path>) -> Self {
        if !is_safe_acp_session_id(acp_session_id) {
            return Self::default();
        }
        let Some(brain_dir) = resolve_agy_brain_dir(override_brain_dir) else {
            return Self::default();
        };
        let transcript_path = companion_transcript_path(&brain_dir, acp_session_id);
        let offset = std::fs::metadata(&transcript_path)
            .ok()
            .filter(|m| m.is_file())
            .map(|m| m.len())
            .unwrap_or(0);
        Self {
            transcript_path: Some(transcript_path),
            offset,
            active_tasks: HashMap::new(),
            active_crons: HashMap::new(),
            active_timers: HashMap::new(),
            active_subagents: HashMap::new(),
        }
    }

    fn prune_expired(&mut self) {
        let now = Instant::now();
        self.active_tasks.retain(|_, item| {
            now.saturating_duration_since(item.started_monotonic) < BACKGROUND_ITEM_TTL
        });
        self.active_timers.retain(|_, item| {
            now.saturating_duration_since(item.started_monotonic) < BACKGROUND_ITEM_TTL
        });
        self.active_subagents.retain(|_, item| {
            now.saturating_duration_since(item.started_monotonic) < BACKGROUND_ITEM_TTL
        });
    }

    fn has_active_items(&mut self) -> bool {
        self.prune_expired();
        !self.active_tasks.is_empty()
            || !self.active_crons.is_empty()
            || !self.active_timers.is_empty()
            || !self.active_subagents.is_empty()
    }

    /// Refresh from any newly appended transcript lines and return a sorted
    /// snapshot of all active Antigravity background items (subagents, tasks,
    /// crons, and one-shot timers).
    pub fn snapshot_items(&mut self) -> Vec<BackgroundWorkItem> {
        self.refresh_and_has_active_work();
        let mut items = Vec::with_capacity(
            self.active_subagents.len()
                + self.active_tasks.len()
                + self.active_crons.len()
                + self.active_timers.len(),
        );
        for (id, entry) in &self.active_subagents {
            items.push(BackgroundWorkItem {
                id: id.clone(),
                kind: "subagent".to_string(),
                label: entry.label.clone(),
                status: "running".to_string(),
                started_at_ms: Some(entry.started_at_ms),
                detail: entry.detail.clone(),
            });
        }
        for (id, entry) in &self.active_tasks {
            items.push(BackgroundWorkItem {
                id: id.clone(),
                kind: "task".to_string(),
                label: entry.label.clone(),
                status: "running".to_string(),
                started_at_ms: Some(entry.started_at_ms),
                detail: entry.detail.clone(),
            });
        }
        for (id, entry) in &self.active_crons {
            items.push(BackgroundWorkItem {
                id: id.clone(),
                kind: "cron".to_string(),
                label: entry.label.clone(),
                status: "running".to_string(),
                started_at_ms: Some(entry.started_at_ms),
                detail: entry.detail.clone(),
            });
        }
        for (id, entry) in &self.active_timers {
            items.push(BackgroundWorkItem {
                id: id.clone(),
                kind: "timer".to_string(),
                label: entry.label.clone(),
                status: "running".to_string(),
                started_at_ms: Some(entry.started_at_ms),
                detail: entry.detail.clone(),
            });
        }
        items.sort_by(|a, b| a.id.cmp(&b.id).then_with(|| a.kind.cmp(&b.kind)));
        items
    }

    /// Consume any new complete JSONL lines appended since the last check and
    /// return true if this `agy acp` process still owns at least one active
    /// background task, subagent, one-shot timer, or recurring `schedule` cron.
    pub fn refresh_and_has_active_work(&mut self) -> bool {
        let Some(path) = self.transcript_path.as_ref() else {
            return false;
        };
        let Ok(meta) = std::fs::metadata(path) else {
            return self.has_active_items();
        };
        if !meta.is_file() {
            return self.has_active_items();
        }
        let len = meta.len();
        if len < self.offset {
            // File rotated or truncated; restart tracking from byte 0.
            self.offset = 0;
            self.active_tasks.clear();
            self.active_crons.clear();
            self.active_timers.clear();
            self.active_subagents.clear();
        }
        if len > self.offset {
            if let Ok(mut file) = std::fs::File::open(path) {
                if file.seek(SeekFrom::Start(self.offset)).is_ok() {
                    let mut buf = Vec::with_capacity((len - self.offset).min(1024 * 1024) as usize);
                    if file.read_to_end(&mut buf).is_ok() {
                        if let Some(last_nl) = buf.iter().rposition(|&b| b == b'\n') {
                            let consumed = last_nl + 1;
                            self.offset += consumed as u64;
                            let text = String::from_utf8_lossy(&buf[..consumed]);
                            for line in text.lines() {
                                self.process_line(line);
                            }
                        }
                    }
                }
            }
        }
        self.has_active_items()
    }

    fn process_line(&mut self, line: &str) {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            return;
        }
        let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) else {
            return;
        };
        let Some(content) = val.get("content").and_then(serde_json::Value::as_str) else {
            return;
        };

        // 0. Server-restart reset notice from `agy` clears everything tracked so far.
        if content.contains("All your subagents and background tasks have been stopped") {
            self.active_tasks.clear();
            self.active_crons.clear();
            self.active_timers.clear();
            self.active_subagents.clear();
            return;
        }

        // 1. Background task / schedule started by this process.
        if let Some(task_id) = extract_started_task_id(content) {
            let desc = extract_task_description(content);
            let now_mono = Instant::now();
            let started_at_ms = now_epoch_ms();
            if content.contains("Task Description: Cron:") {
                let (label, detail) = parse_schedule_desc(desc, "Cron:", "Scheduled cron");
                self.active_crons
                    .entry(task_id.to_string())
                    .or_insert_with(|| TrackedAgyBackgroundItem {
                        started_monotonic: now_mono,
                        started_at_ms,
                        label,
                        detail,
                    });
            } else if content.contains("Task Description: Timer:") {
                let (label, detail) = parse_schedule_desc(desc, "Timer:", "Scheduled timer");
                self.active_timers
                    .entry(task_id.to_string())
                    .or_insert_with(|| TrackedAgyBackgroundItem {
                        started_monotonic: now_mono,
                        started_at_ms,
                        label,
                        detail,
                    });
            } else {
                let label = desc
                    .and_then(|d| clean_single_line(d, BG_LABEL_MAX_CHARS))
                    .unwrap_or_else(|| format!("Task {}", short_bg_id(task_id)));
                self.active_tasks
                    .entry(task_id.to_string())
                    .or_insert_with(|| TrackedAgyBackgroundItem {
                        started_monotonic: now_mono,
                        started_at_ms,
                        label,
                        detail: None,
                    });
            }
        }

        // 2. Background subagent launched via `invoke_subagent`.
        if let Some(conv_id) = extract_started_subagent_id(content) {
            let (label, detail) = extract_subagent_meta(content, conv_id);
            self.active_subagents
                .entry(conv_id.to_string())
                .or_insert_with(|| TrackedAgyBackgroundItem {
                    started_monotonic: Instant::now(),
                    started_at_ms: now_epoch_ms(),
                    label,
                    detail,
                });
        }

        // 3. Task or schedule explicitly cancelled/killed (`manage_task(kill)`).
        if let Some(task_id) = extract_cancelled_task_id(content) {
            self.active_tasks.remove(task_id);
            self.active_crons.remove(task_id);
            self.active_timers.remove(task_id);
        }

        // 4. Background task finished (one-shot command or max-iterations cron).
        if let Some(task_id) = extract_finished_task_id(content) {
            self.active_tasks.remove(task_id);
            self.active_crons.remove(task_id);
            self.active_timers.remove(task_id);
        }

        // 5. System wakeup message (`sender=<id>`):
        //    - One-shot `Timer:` fires once and is done -> remove from `active_timers`.
        //    - Background subagent sends its completion/reply message -> remove from `active_subagents`.
        //    - Recurring `Cron:` stays in `active_crons` across ticks until cancelled/finished!
        if let Some(sender_id) = extract_system_message_sender(content) {
            self.active_timers.remove(sender_id);
            self.active_subagents.remove(sender_id);
        }
    }
}

fn extract_started_task_id(content: &str) -> Option<&str> {
    let marker = "Tool is running as a background task with task id:";
    let rest = content.split_once(marker)?.1.trim_start();
    let id = rest.split_whitespace().next()?;
    (!id.is_empty()).then_some(id)
}

fn extract_task_description(content: &str) -> Option<&str> {
    let marker = "Task Description:";
    let rest = content.split_once(marker)?.1;
    let first_line = rest.lines().next()?.trim();
    (!first_line.is_empty()).then_some(first_line)
}

fn parse_schedule_desc(
    desc: Option<&str>,
    prefix: &str,
    fallback_label: &str,
) -> (String, Option<String>) {
    let Some(raw) = desc else {
        return (fallback_label.to_string(), None);
    };
    let body = raw.strip_prefix(prefix).unwrap_or(raw).trim();
    if let Some((head, prompt)) = body.split_once(", Prompt:") {
        let label = clean_single_line(&format!("{prefix} {}", head.trim()), BG_LABEL_MAX_CHARS)
            .unwrap_or_else(|| fallback_label.to_string());
        let detail = clean_single_line(prompt, BG_DETAIL_MAX_CHARS);
        (label, detail)
    } else {
        let label = clean_single_line(raw, BG_LABEL_MAX_CHARS)
            .unwrap_or_else(|| fallback_label.to_string());
        (label, None)
    }
}

fn extract_subagent_meta(content: &str, conv_id: &str) -> (String, Option<String>) {
    if let Some(start) = content.find('{') {
        if let Some(end) = content.rfind('}') {
            if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&content[start..=end]) {
                let name = parsed
                    .get("name")
                    .or_else(|| parsed.get("agentName"))
                    .or_else(|| parsed.get("taskName"))
                    .and_then(serde_json::Value::as_str)
                    .and_then(|s| clean_single_line(s, BG_LABEL_MAX_CHARS));
                let detail = parsed
                    .get("description")
                    .or_else(|| parsed.get("task"))
                    .and_then(serde_json::Value::as_str)
                    .and_then(|s| clean_single_line(s, BG_DETAIL_MAX_CHARS));
                if let Some(label) = name {
                    return (label, detail);
                }
                if let Some(desc) = detail {
                    return (desc, None);
                }
            }
        }
    }
    (format!("Subagent {}", short_bg_id(conv_id)), None)
}

fn extract_started_subagent_id(content: &str) -> Option<&str> {
    if !content.contains("Created the following subagent:") {
        return None;
    }
    let marker = "\"conversationId\"";
    let rest = content.split_once(marker)?.1;
    let after_colon = rest.split_once(':')?.1.trim_start();
    let after_quote = after_colon.strip_prefix('"')?;
    let id = after_quote.split_once('"')?.0.trim();
    (!id.is_empty()).then_some(id)
}

fn extract_system_message_sender(content: &str) -> Option<&str> {
    let marker = "[Message]";
    let rest = content.split_once(marker)?.1;
    let after_sender = rest.split_once("sender=")?.1;
    let sender = after_sender.split_whitespace().next()?;
    (!sender.is_empty()).then_some(sender)
}

fn extract_cancelled_task_id(content: &str) -> Option<&str> {
    for marker in ["Task \"", "Task id \""] {
        if let Some((_, rest)) = content.split_once(marker) {
            if let Some((id, after)) = rest.split_once('"') {
                let after = after.trim_start();
                if after.starts_with("cancelled")
                    || after.starts_with("canceled")
                    || after.starts_with("killed")
                    || after.starts_with("stopped")
                {
                    return (!id.is_empty()).then_some(id);
                }
            }
        }
    }
    None
}

fn extract_finished_task_id(content: &str) -> Option<&str> {
    let marker = "Task id \"";
    let rest = content.split_once(marker)?.1;
    let (id, after) = rest.split_once('"')?;
    let after = after.trim_start();
    if after.starts_with("finished") || after.starts_with("failed") || after.starts_with("exited") {
        (!id.is_empty()).then_some(id)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn write_members(brain_dir: &Path, session_id: &str, body: &serde_json::Value) {
        let path = brain_dir
            .join(session_id)
            .join(".system_generated")
            .join("swarm")
            .join("members.json");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, serde_json::to_vec_pretty(body).unwrap()).unwrap();
    }

    #[test]
    fn resolves_brain_dir_from_agy_app_data_dir_and_home() {
        let home = Path::new("/tmp/fake-home");

        // Default: <HOME>/.gemini/antigravity-cli/brain
        assert_eq!(
            resolve_agy_brain_dir_from(None, Some(home)),
            Some(PathBuf::from("/tmp/fake-home/.gemini/antigravity-cli/brain"))
        );

        // Relative AGY_APP_DATA_DIR: <HOME>/.gemini/<name>/brain
        assert_eq!(
            resolve_agy_brain_dir_from(Some("custom-slot"), Some(home)),
            Some(PathBuf::from("/tmp/fake-home/.gemini/custom-slot/brain"))
        );

        // Absolute AGY_APP_DATA_DIR: <abs>/brain
        assert_eq!(
            resolve_agy_brain_dir_from(Some("/var/tmp/agy-test-data"), Some(home)),
            Some(PathBuf::from("/var/tmp/agy-test-data/brain"))
        );
    }

    #[test]
    fn rejects_unsafe_session_ids() {
        assert!(is_safe_acp_session_id("78d54455-2082-41aa-aba9-6ed0511b2dd7"));
        assert!(is_safe_acp_session_id("session_123"));
        assert!(!is_safe_acp_session_id(""));
        assert!(!is_safe_acp_session_id("../escape"));
        assert!(!is_safe_acp_session_id("a/b"));
        assert!(!is_safe_acp_session_id(".hidden"));
        assert!(resolve_swarm_members_path("../escape", Some(Path::new("/tmp/brain"))).is_none());
    }

    #[test]
    fn formats_swarm_plan_entries_compatibly() {
        let members = vec![
            SwarmMemberInfo {
                name: "coder-1".to_string(),
                conversation_id: "c1".to_string(),
                model: Some("gemini-3.8-flash-high".to_string()),
                state: SwarmMemberState::Working,
                task: None,
                activity: None,
                activity_at_ms: None,
            },
            SwarmMemberInfo {
                name: "reviewer".to_string(),
                conversation_id: "c2".to_string(),
                model: None,
                state: SwarmMemberState::Idle,
                task: None,
                activity: None,
                activity_at_ms: None,
            },
            SwarmMemberInfo {
                name: "verifier".to_string(),
                conversation_id: "c3".to_string(),
                model: Some("gemini-3.1-pro-high".to_string()),
                state: SwarmMemberState::Stopped,
                task: None,
                activity: None,
                activity_at_ms: None,
            },
        ];
        let json_str = format_swarm_plan_entries(&members);
        let parsed: serde_json::Value = serde_json::from_str(&json_str).unwrap();
        assert_eq!(
            parsed,
            json!([
                { "content": "Swarm: coder-1 (gemini-3.8-flash-high)", "status": "in_progress" },
                { "content": "Swarm: reviewer", "status": "pending" },
                { "content": "Swarm: verifier (gemini-3.1-pro-high)", "status": "completed" }
            ])
        );
    }

    #[test]
    fn stat_cache_skips_unchanged_and_re_reads_on_change() {
        let root = std::env::temp_dir().join(format!("offdesk-agy-swarm-stat-{}", uuid::Uuid::new_v4()));
        let brain = root.join("brain");
        let sid = "11111111-2222-3333-4444-555555555555";
        let members_path = resolve_swarm_members_path(sid, Some(&brain)).unwrap();
        let transcript_path = companion_transcript_path(&brain, sid);
        let mut poller = SwarmPollState::new(members_path, transcript_path);

        // Missing file emits nothing.
        assert!(poller.poll_once().is_none());
        assert!(!poller.has_active);

        // Write active worker -> emits snapshot and marks active.
        write_members(
            &brain,
            sid,
            &json!({
                "members": {
                    "coordinator": { "conversation_id": sid, "role": "coordinator" },
                    "worker-a": {
                        "conversation_id": "22222222-2222-3333-4444-555555555555",
                        "applied_model": "gemini-3.8-flash",
                        "phase": "RUNNING"
                    }
                }
            }),
        );
        let snap1 = poller.poll_once().expect("first snapshot");
        assert!(snap1.has_active_workers);
        assert_eq!(snap1.members.len(), 1);
        assert_eq!(snap1.members[0].name, "worker-a");
        assert_eq!(snap1.members[0].state, SwarmMemberState::Working);

        // Identical state produces no duplicate snapshot.
        assert!(poller.poll_once().is_none());

        // Transition worker to idle (`wake_mode: "mentions"`) -> emits update.
        write_members(
            &brain,
            sid,
            &json!({
                "members": {
                    "coordinator": { "conversation_id": sid, "role": "coordinator" },
                    "worker-a": {
                        "conversation_id": "22222222-2222-3333-4444-555555555555",
                        "applied_model": "gemini-3.8-flash",
                        "wake_mode": "mentions"
                    }
                }
            }),
        );
        let snap2 = poller.poll_once().expect("idle transition snapshot");
        assert!(!snap2.has_active_workers);
        assert_eq!(snap2.members[0].state, SwarmMemberState::Idle);

        // Updating plan.json + board.jsonl emits updated overview + task even while members.json is unchanged.
        let swarm_dir = brain
            .join(sid)
            .join(".system_generated")
            .join("swarm");
        std::fs::write(
            swarm_dir.join("plan.json"),
            serde_json::to_vec_pretty(&json!({
                "goal": { "title": "ACP Swarm Goal", "line": "Keep plan synced" },
                "tasks": { "worker-a": "Build telemetry" }
            }))
            .unwrap(),
        )
        .unwrap();
        std::fs::write(
            swarm_dir.join("board.jsonl"),
            format!(
                "{}\n",
                json!({ "seq": 1, "agent": "worker-a", "text": "Plan ready" })
            ),
        )
        .unwrap();
        let snap3 = poller.poll_once().expect("plan+board update snapshot");
        assert_eq!(snap3.members[0].task.as_deref(), Some("Build telemetry"));
        let ov = snap3.overview.expect("overview present");
        assert_eq!(ov.title.as_deref(), Some("ACP Swarm Goal"));
        assert_eq!(ov.recent_posts.len(), 1);
        assert_eq!(ov.recent_posts[0].text, "Plan ready");

        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn observer_emits_transitions_and_tracks_active_workers() {
        let root = std::env::temp_dir().join(format!("offdesk-agy-swarm-obs-{}", uuid::Uuid::new_v4()));
        let brain = root.join("brain");
        let sid = "33333333-2222-3333-4444-555555555555";
        let (tx, mut rx) = mpsc::channel(16);

        let observer = AgySwarmObserver::spawn(
            sid,
            SwarmObserverConfig {
                brain_dir: Some(brain.clone()),
                active_poll_interval: Duration::from_millis(15),
                idle_poll_interval: Duration::from_millis(20),
            },
            tx,
        )
        .expect("observer spawns");

        assert!(!observer.has_active_workers());

        write_members(
            &brain,
            sid,
            &json!({
                "members": {
                    "builder": {
                        "conversation_id": "44444444-2222-3333-4444-555555555555",
                        "model": "gemini-3.1-pro",
                        "phase": "RUNNING"
                    }
                }
            }),
        );

        let snap = tokio::time::timeout(Duration::from_secs(2), rx.recv())
            .await
            .expect("received working snapshot")
            .expect("channel open");
        assert!(snap.has_active_workers);
        assert!(observer.has_active_workers());
        assert!(observer.has_active_workers_fresh());

        // Switch worker to stopped.
        write_members(
            &brain,
            sid,
            &json!({
                "members": {
                    "builder": {
                        "conversation_id": "44444444-2222-3333-4444-555555555555",
                        "model": "gemini-3.1-pro",
                        "killed": true
                    }
                }
            }),
        );

        let snap2 = tokio::time::timeout(Duration::from_secs(2), rx.recv())
            .await
            .expect("received stopped snapshot")
            .expect("channel open");
        assert!(!snap2.has_active_workers);
        assert_eq!(snap2.members[0].state, SwarmMemberState::Stopped);
        assert!(!observer.has_active_workers());
        assert!(!observer.has_active_workers_fresh());

        observer.stop();
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn background_task_tracker_tracks_new_crons_and_tasks_incrementally() {
        use std::io::Write;

        let root = std::env::temp_dir().join(format!(
            "offdesk-agy-bg-{}",
            uuid::Uuid::new_v4()
        ));
        let brain = root.join("brain");
        let sid = "conv-bg-1";
        let transcript = brain
            .join(sid)
            .join(".system_generated")
            .join("logs")
            .join("transcript.jsonl");
        std::fs::create_dir_all(transcript.parent().unwrap()).unwrap();

        // Pre-existing historical task from an older process must be ignored.
        std::fs::write(
            &transcript,
            format!(
                "{}\n",
                json!({
                    "step_index": 1,
                    "type": "GENERIC",
                    "status": "RUNNING",
                    "content": "Tool is running as a background task with task id: conv-bg-1/task-old\nTask Description: Cron: */5 * * * *, Prompt: stale"
                })
            ),
        )
        .unwrap();

        let mut tracker = AgyBackgroundTaskTracker::new_at_eof(sid, Some(&brain));
        assert!(
            !tracker.refresh_and_has_active_work(),
            "historical tasks before process boot must not keep session pinned"
        );

        // Append a new background command + a new recurring cron.
        {
            let mut f = std::fs::OpenOptions::new()
                .append(true)
                .open(&transcript)
                .unwrap();
            writeln!(
                f,
                "{}",
                json!({
                    "step_index": 2,
                    "type": "GENERIC",
                    "status": "RUNNING",
                    "content": "Tool is running as a background task with task id: conv-bg-1/task-cmd\nTask Description: sleep 60"
                })
            )
            .unwrap();
            writeln!(
                f,
                "{}",
                json!({
                    "step_index": 3,
                    "type": "GENERIC",
                    "status": "RUNNING",
                    "content": "Tool is running as a background task with task id: conv-bg-1/task-cron\nTask Description: Cron: */5 * * * *, Prompt: patrol"
                })
            )
            .unwrap();
        }
        assert!(tracker.refresh_and_has_active_work());

        // Background command finishes, but cron is still alive.
        {
            let mut f = std::fs::OpenOptions::new()
                .append(true)
                .open(&transcript)
                .unwrap();
            writeln!(
                f,
                "{}",
                json!({
                    "step_index": 4,
                    "type": "SYSTEM_MESSAGE",
                    "status": "DONE",
                    "content": "Task id \"conv-bg-1/task-cmd\" finished with result: ok"
                })
            )
            .unwrap();
        }
        assert!(
            tracker.refresh_and_has_active_work(),
            "active cron must keep background work flag true after command finishes"
        );

        // Cron fires a trigger notification (not finished) -> must remain active.
        {
            let mut f = std::fs::OpenOptions::new()
                .append(true)
                .open(&transcript)
                .unwrap();
            writeln!(
                f,
                "{}",
                json!({
                    "step_index": 5,
                    "type": "SYSTEM_MESSAGE",
                    "status": "DONE",
                    "content": "[Message] sender=conv-bg-1/task-cron content=patrol tick"
                })
            )
            .unwrap();
        }
        assert!(tracker.refresh_and_has_active_work());

        // Cron is explicitly cancelled -> no active work left.
        {
            let mut f = std::fs::OpenOptions::new()
                .append(true)
                .open(&transcript)
                .unwrap();
            writeln!(
                f,
                "{}",
                json!({
                    "step_index": 6,
                    "type": "GENERIC",
                    "status": "DONE",
                    "content": "Task \"conv-bg-1/task-cron\" cancelled."
                })
            )
            .unwrap();
        }
        assert!(!tracker.refresh_and_has_active_work());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn background_task_tracker_handles_one_shot_timers_and_subagents() {
        let root = std::env::temp_dir().join(format!("offdesk-bg-timer-{}", uuid::Uuid::new_v4()));
        let brain = root.join("brain");
        let transcript = brain
            .join("conv-ts-1")
            .join(".system_generated")
            .join("logs")
            .join("transcript.jsonl");
        std::fs::create_dir_all(transcript.parent().unwrap()).unwrap();
        std::fs::write(&transcript, "").unwrap();

        let mut tracker = AgyBackgroundTaskTracker::new_at_eof("conv-ts-1", Some(&brain));
        assert!(!tracker.refresh_and_has_active_work());

        let append = |line: serde_json::Value| {
            use std::io::Write;
            let mut f = std::fs::OpenOptions::new()
                .append(true)
                .open(&transcript)
                .unwrap();
            writeln!(f, "{line}").unwrap();
        };

        // 1. One-shot Timer: blocks idle-release while pending, then clears on firing.
        append(json!({
            "step_index": 1,
            "type": "GENERIC",
            "status": "RUNNING",
            "content": "Tool is running as a background task with task id: conv-ts-1/task-timer-1\nTask Description: Timer: 30m, Prompt: check deploy"
        }));
        assert!(tracker.refresh_and_has_active_work());

        append(json!({
            "step_index": 2,
            "type": "SYSTEM_MESSAGE",
            "status": "DONE",
            "content": "[Message] timestamp=2026-12-26T17:00:00Z sender=conv-ts-1/task-timer-1 priority=MESSAGE_PRIORITY_HIGH content=check deploy"
        }));
        assert!(
            !tracker.refresh_and_has_active_work(),
            "one-shot Timer must clear once its firing message arrives"
        );

        // 2. Long-running background subagent (`invoke_subagent`): blocks idle-release
        //    until its completion message arrives from sender=<conversationId>.
        append(json!({
            "step_index": 3,
            "type": "GENERIC",
            "status": "DONE",
            "content": "Created the following subagent:\n{\n  \"conversationId\":  \"sub-conv-999\",\n  \"logAbsoluteUri\": \"file:///tmp/sub.log\"\n}"
        }));
        assert!(tracker.refresh_and_has_active_work());

        append(json!({
            "step_index": 4,
            "type": "SYSTEM_MESSAGE",
            "status": "DONE",
            "content": "[Message] timestamp=2026-12-26T17:20:00Z sender=sub-conv-999 priority=MESSAGE_PRIORITY_HIGH content=subagent done"
        }));
        assert!(
            !tracker.refresh_and_has_active_work(),
            "subagent must clear once its completion message arrives"
        );
        assert!(tracker.snapshot_items().is_empty());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn background_task_tracker_snapshot_items_cover_all_kinds_and_clear() {
        use std::io::Write;

        let root = std::env::temp_dir().join(format!("offdesk-bg-snap-{}", uuid::Uuid::new_v4()));
        let brain = root.join("brain");
        let transcript = brain
            .join("conv-snap-1")
            .join(".system_generated")
            .join("logs")
            .join("transcript.jsonl");
        std::fs::create_dir_all(transcript.parent().unwrap()).unwrap();
        std::fs::write(&transcript, "").unwrap();

        let mut tracker = AgyBackgroundTaskTracker::new_at_eof("conv-snap-1", Some(&brain));
        assert!(tracker.snapshot_items().is_empty());

        let append = |line: serde_json::Value| {
            let mut f = std::fs::OpenOptions::new()
                .append(true)
                .open(&transcript)
                .unwrap();
            writeln!(f, "{line}").unwrap();
        };

        append(json!({
            "step_index": 1,
            "type": "GENERIC",
            "status": "RUNNING",
            "content": "Tool is running as a background task with task id: conv-snap-1/task-cmd\nTask Description: cargo test --workspace"
        }));
        append(json!({
            "step_index": 2,
            "type": "GENERIC",
            "status": "RUNNING",
            "content": "Tool is running as a background task with task id: conv-snap-1/task-cron\nTask Description: Cron: */5 * * * *, Prompt: patrol CI"
        }));
        append(json!({
            "step_index": 3,
            "type": "GENERIC",
            "status": "RUNNING",
            "content": "Tool is running as a background task with task id: conv-snap-1/task-timer\nTask Description: Timer: 10m, Prompt: check deploy"
        }));
        append(json!({
            "step_index": 4,
            "type": "GENERIC",
            "status": "DONE",
            "content": "Created the following subagent:\n{\"conversationId\": \"sub-conv-77\", \"name\": \"Auth Auditor\", \"description\": \"Review JWT\"}"
        }));

        let items = tracker.snapshot_items();
        assert_eq!(items.len(), 4);
        assert!(items.iter().all(|i| i.status == "running" && i.started_at_ms.is_some()));

        let cmd = items.iter().find(|i| i.id == "conv-snap-1/task-cmd").unwrap();
        assert_eq!(cmd.kind, "task");
        assert_eq!(cmd.label, "cargo test --workspace");

        let cron = items.iter().find(|i| i.id == "conv-snap-1/task-cron").unwrap();
        assert_eq!(cron.kind, "cron");
        assert_eq!(cron.label, "Cron: */5 * * * *");
        assert_eq!(cron.detail.as_deref(), Some("patrol CI"));

        let timer = items.iter().find(|i| i.id == "conv-snap-1/task-timer").unwrap();
        assert_eq!(timer.kind, "timer");
        assert_eq!(timer.label, "Timer: 10m");
        assert_eq!(timer.detail.as_deref(), Some("check deploy"));

        let sub = items.iter().find(|i| i.id == "sub-conv-77").unwrap();
        assert_eq!(sub.kind, "subagent");
        assert_eq!(sub.label, "Auth Auditor");
        assert_eq!(sub.detail.as_deref(), Some("Review JWT"));

        // Finish/cancel/fire all 4 items -> snapshot clears to [].
        append(json!({
            "step_index": 5,
            "type": "SYSTEM_MESSAGE",
            "status": "DONE",
            "content": "Task id \"conv-snap-1/task-cmd\" finished with result: ok"
        }));
        append(json!({
            "step_index": 6,
            "type": "GENERIC",
            "status": "DONE",
            "content": "Task \"conv-snap-1/task-cron\" cancelled."
        }));
        append(json!({
            "step_index": 7,
            "type": "SYSTEM_MESSAGE",
            "status": "DONE",
            "content": "[Message] sender=conv-snap-1/task-timer content=check deploy"
        }));
        append(json!({
            "step_index": 8,
            "type": "SYSTEM_MESSAGE",
            "status": "DONE",
            "content": "[Message] sender=sub-conv-77 content=done"
        }));
        assert!(tracker.snapshot_items().is_empty());

        let _ = std::fs::remove_dir_all(&root);
    }
}
