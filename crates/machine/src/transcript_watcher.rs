//! Event-driven incremental byte-offset `TranscriptWatcher` for active agent terminals.
//!
//! Instead of walking `/proc` + `open_files` and re-parsing up to 4 MiB on every HTTP poll:
//! - Caches `{ terminal_id, pane_pid, format, path, inode, byte_offset, last_resolved_at }`
//!   for up to `MAX_WATCHED_TERMINALS` (24) active agent terminals.
//! - Re-resolves `(format, path)` via `agent_transcript::locate_with_hint` ONLY when
//!   uncached, the file disappears, invalidated (e.g. rewind), or lazily every 15s.
//! - Every 250ms, checks ONLY `std::fs::metadata(&path)` (inode + len). When unchanged:
//!   **0 bytes read, 0 JSON parsed, 0 `/proc` walks**.
//! - When `len > byte_offset`: seeks directly to `byte_offset`, reads ONLY newly appended
//!   bytes (capped per tick), parses ONLY new complete lines, advances `byte_offset`, and
//!   emits `MachineToHub::AgentTranscriptDelta { terminal_id, messages, found: true, reset: false, usage }`.
//! - When `len < byte_offset` or `inode` changed: resets offset, re-reads tail cleanly,
//!   and emits with `reset: true`.
//! - Exposes `TranscriptPathCache` so on-demand `HubToMachine::AgentTranscript` requests
//!   reuse the cached `(format, path)` with zero `/proc` walks when still valid.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};

use offdesk_protocol::{
    AgentMessage, MachineToHub, SessionUsageSummary, SwarmMemberInfo, SwarmOverview,
};

use crate::agent_transcript::{self, Format, MAX_MESSAGES};
use crate::pty::PtyManager;

/// Metadata poll cadence for active agent transcript files (non-Linux platforms).
pub const POLL_INTERVAL: Duration = Duration::from_millis(250);
/// Safety fallback poll cadence on Linux where `inotify` delivers `< 2ms` instant
/// kernel wakeups on transcript writes (8x fewer idle `stat()` syscalls).
#[cfg(target_os = "linux")]
pub const LINUX_FALLBACK_POLL_INTERVAL: Duration = Duration::from_secs(2);
/// Minimum interval between lazy `locate_with_hint` (`/proc` / `open_files`) re-resolutions.
pub const RESOLVE_INTERVAL: Duration = Duration::from_secs(45);
/// Hard cap on concurrently watched active terminals.
pub const MAX_WATCHED_TERMINALS: usize = 64;
/// Maximum newly-appended bytes read per terminal per 250ms tick.
pub const MAX_DELTA_READ_BYTES: u64 = 512 * 1024;
/// When a running watcher (`seeded == true`) discovers a transcript file larger
/// than this threshold (e.g. a woken Bot resuming with `--conversation`/`--resume`
/// or an agent relaunching inside an existing terminal), snap directly to the
/// live tail (`reset: true`) instead of replaying from byte 0 in 512 KiB chunks.
const INITIAL_DISCOVER_TAIL_THRESHOLD_BYTES: u64 = 64 * 1024;

#[derive(Debug, Clone)]
pub struct CachedTranscriptLocation {
    pub format: Format,
    pub path: PathBuf,
    pub resolved_at: Instant,
}

/// Lock-light shared cache of `(Format, PathBuf)` per `terminal_id` so on-demand
/// `HubToMachine::AgentTranscript` requests avoid `/proc` walks and `tmux list-panes`.
#[derive(Debug, Default)]
pub struct TranscriptPathCache {
    entries: RwLock<HashMap<String, CachedTranscriptLocation>>,
}

impl TranscriptPathCache {
    pub fn new() -> Self {
        Self::default()
    }

    /// Return a cached `(Format, PathBuf)` if it was resolved within `RESOLVE_INTERVAL`.
    pub fn get_fresh(&self, terminal_id: &str) -> Option<(Format, PathBuf)> {
        let guard = self.entries.read().ok()?;
        let entry = guard.get(terminal_id)?;
        if entry.resolved_at.elapsed() < RESOLVE_INTERVAL {
            Some((entry.format, entry.path.clone()))
        } else {
            None
        }
    }

    pub fn insert(&self, terminal_id: String, format: Format, path: PathBuf) {
        if let Ok(mut guard) = self.entries.write() {
            guard.insert(
                terminal_id,
                CachedTranscriptLocation {
                    format,
                    path,
                    resolved_at: Instant::now(),
                },
            );
        }
    }

    pub fn invalidate(&self, terminal_id: &str) {
        if let Ok(mut guard) = self.entries.write() {
            guard.remove(terminal_id);
        }
    }

    pub fn retain<F>(&self, mut keep: F)
    where
        F: FnMut(&str) -> bool,
    {
        if let Ok(mut guard) = self.entries.write() {
            guard.retain(|k, _| keep(k));
        }
    }
}

/// Control messages sent from `hub_conn` to the background `TranscriptWatcher` task.
pub enum WatcherCommand {
    /// Client explicitly subscribed to `terminal_id` (with optional `after` cursor).
    Subscribe {
        terminal_id: String,
        after: Option<String>,
    },
    /// Client unsubscribed from `terminal_id`.
    Unsubscribe { terminal_id: String },
    /// Invalidate cached path & offset (e.g. after `RewindAgent` switches session files).
    Invalidate { terminal_id: String },
}

/// Minimum interval between `swarm/members.json` polls when a transcript file is quiet.
const SWARM_MEMBERS_POLL_INTERVAL: Duration = Duration::from_secs(1);

/// Per-terminal tailing state cached by `TranscriptWatcher`.
#[derive(Debug, Clone)]
pub struct WatchedTerminal {
    pub terminal_id: String,
    pub pane_pid: Option<u32>,
    pub format: Option<Format>,
    pub path: Option<PathBuf>,
    pub inode: u64,
    pub byte_offset: u64,
    /// Last `metadata.len()` observed so a stagnant partial trailing line (no `\n`)
    /// does not trigger repeated disk reads on every 250ms tick.
    pub last_seen_len: u64,
    pub last_resolved_at: Option<Instant>,
    /// Cumulative bytes read from disk for this entry (diagnostics & unit tests).
    pub total_bytes_read: u64,
    /// When `true` (set on `Invalidate`, e.g. after `RewindAgent`), the next resolve
    /// emits a `reset: true` full tail snapshot even if the file path did not change
    /// (such as Antigravity's append-only `transcript.jsonl`).
    pub pending_reset: bool,
    /// Highest Antigravity `step_index` observed so far, to detect manual `/rewind`.
    pub last_agy_step: Option<u64>,
    /// Last observed Swarm worker snapshot for Antigravity sessions.
    pub last_swarm_members: Vec<SwarmMemberInfo>,
    /// Last observed Swarm overview (title, goal, recent board posts) for Antigravity sessions.
    pub last_swarm_overview: Option<SwarmOverview>,
    /// Last time `swarm/members.json` was polled for this entry.
    pub last_swarm_checked_at: Option<Instant>,
}

impl WatchedTerminal {
    fn new(terminal_id: String) -> Self {
        Self {
            terminal_id,
            pane_pid: None,
            format: None,
            path: None,
            inode: 0,
            byte_offset: 0,
            last_seen_len: 0,
            last_resolved_at: None,
            total_bytes_read: 0,
            pending_reset: false,
            last_agy_step: None,
            last_swarm_members: Vec::new(),
            last_swarm_overview: None,
            last_swarm_checked_at: None,
        }
    }

    fn clear_location(&mut self) {
        self.format = None;
        self.path = None;
        self.inode = 0;
        self.byte_offset = 0;
        self.last_seen_len = 0;
        self.last_resolved_at = None;
        self.last_agy_step = None;
        self.last_swarm_members.clear();
        self.last_swarm_overview = None;
        self.last_swarm_checked_at = None;
    }
}

/// One incremental (or reset) transcript update ready to send to the Hub.
#[derive(Debug, Clone)]
pub struct TranscriptDelta {
    pub terminal_id: String,
    pub messages: Vec<AgentMessage>,
    pub reset: bool,
    pub usage: Option<SessionUsageSummary>,
    pub swarm_members: Vec<SwarmMemberInfo>,
    pub swarm_overview: Option<SwarmOverview>,
}

impl TranscriptDelta {
    pub fn into_machine_msg(self) -> MachineToHub {
        MachineToHub::AgentTranscriptDelta {
            terminal_id: self.terminal_id,
            messages: self.messages,
            found: true,
            reset: self.reset,
            usage: self.usage,
            swarm_members: self.swarm_members,
            swarm_overview: self.swarm_overview,
        }
    }
}

/// Bounded, cached incremental transcript tailer.
pub struct TranscriptWatcher {
    entries: HashMap<String, WatchedTerminal>,
    subscribed: HashSet<String>,
    path_cache: Arc<TranscriptPathCache>,
    max_watched: usize,
    resolve_interval: Duration,
    max_delta_read_bytes: u64,
    /// False on the very first sync tick so already-running terminals attach at EOF
    /// instead of flooding the Hub with historical messages on daemon connect.
    seeded: bool,
}

impl TranscriptWatcher {
    pub fn new(path_cache: Arc<TranscriptPathCache>) -> Self {
        Self {
            entries: HashMap::new(),
            subscribed: HashSet::new(),
            path_cache,
            max_watched: MAX_WATCHED_TERMINALS,
            resolve_interval: RESOLVE_INTERVAL,
            max_delta_read_bytes: MAX_DELTA_READ_BYTES,
            seeded: false,
        }
    }

    /// Directly register a file for tailing (used in unit tests and synthetic setups).
    /// When `start_at_eof` is true, attaches at the current file length (0 bytes read).
    #[cfg(test)]
    pub fn watch_file(
        &mut self,
        terminal_id: impl Into<String>,
        format: Format,
        path: PathBuf,
        start_at_eof: bool,
    ) -> std::io::Result<()> {
        let terminal_id = terminal_id.into();
        let meta = std::fs::metadata(&path)?;
        let inode = file_inode(&meta);
        let len = meta.len();
        let (byte_offset, last_seen_len) = if start_at_eof { (len, len) } else { (0, 0) };
        self.path_cache
            .insert(terminal_id.clone(), format, path.clone());
        self.entries.insert(
            terminal_id.clone(),
            WatchedTerminal {
                terminal_id,
                pane_pid: None,
                format: Some(format),
                path: Some(path),
                inode,
                byte_offset,
                last_seen_len,
                last_resolved_at: Some(Instant::now()),
                total_bytes_read: 0,
                pending_reset: false,
                last_agy_step: None,
                last_swarm_members: Vec::new(),
                last_swarm_overview: None,
                last_swarm_checked_at: None,
            },
        );
        Ok(())
    }

    #[cfg(test)]
    pub fn entry(&self, terminal_id: &str) -> Option<&WatchedTerminal> {
        self.entries.get(terminal_id)
    }

    #[cfg(test)]
    pub fn watched_count(&self) -> usize {
        self.entries.len()
    }

    pub fn set_subscribed(&mut self, terminal_id: String, is_subscribed: bool) {
        if is_subscribed {
            self.subscribed.insert(terminal_id);
        } else {
            self.subscribed.remove(&terminal_id);
        }
    }

    /// Return all currently resolved transcript file paths being watched.
    pub fn watched_paths(&self) -> Vec<PathBuf> {
        self.entries
            .values()
            .filter_map(|e| e.path.clone())
            .collect()
    }

    pub fn invalidate(&mut self, terminal_id: &str) {
        self.path_cache.invalidate(terminal_id);
        let entry = self
            .entries
            .entry(terminal_id.to_string())
            .or_insert_with(|| WatchedTerminal::new(terminal_id.to_string()));
        entry.clear_location();
        entry.pending_reset = true;
    }

    /// Handle an explicit `SubscribeTranscript` request: returns an immediate catch-up
    /// `MachineToHub::AgentTranscriptDelta` and syncs the watcher's byte offset so the
    /// next 250ms tick does not duplicate those messages.
    pub fn subscribe_catchup(
        &mut self,
        pty: &PtyManager,
        terminal_id: &str,
        after: Option<&str>,
    ) -> MachineToHub {
        self.subscribed.insert(terminal_id.to_string());
        self.ensure_capacity_for(terminal_id);

        let loc = self
            .path_cache
            .get_fresh(terminal_id)
            .filter(|(_, p)| p.is_file())
            .or_else(|| {
                let resolved = pty.locate_agent_transcript(terminal_id);
                if let Some((fmt, ref path)) = resolved {
                    self.path_cache
                        .insert(terminal_id.to_string(), fmt, path.clone());
                }
                resolved
            });

        if let Some((format, path)) = loc {
            if let Ok(meta) = std::fs::metadata(&path) {
                let inode = file_inode(&meta);
                let len = meta.len();
                let read =
                    agent_transcript::read_with_usage_checked(format, &path, after, MAX_MESSAGES);
                let entry = self
                    .entries
                    .entry(terminal_id.to_string())
                    .or_insert_with(|| WatchedTerminal::new(terminal_id.to_string()));
                entry.format = Some(format);
                entry.path = Some(path.clone());
                entry.inode = inode;
                // Advance byte_offset to current complete line boundary at EOF so we
                // never re-emit messages already included in this catch-up reply.
                let synced_offset = last_newline_boundary(&path, len).unwrap_or(len);
                entry.byte_offset = synced_offset;
                entry.last_seen_len = len;
                entry.last_resolved_at = Some(Instant::now());

                if let Ok(checked) = read {
                    entry.last_swarm_members = checked.swarm_members.clone();
                    entry.last_swarm_overview = checked.swarm_overview.clone();
                    entry.last_swarm_checked_at = Some(Instant::now());
                    return MachineToHub::AgentTranscriptDelta {
                        terminal_id: terminal_id.to_string(),
                        messages: checked.messages,
                        found: true,
                        reset: checked.reset,
                        usage: checked.usage,
                        swarm_members: checked.swarm_members,
                        swarm_overview: checked.swarm_overview,
                    };
                }
            }
        }

        // Offline fallback (e.g. hibernated terminal) or no agent transcript yet.
        match pty.agent_transcript_page(terminal_id, after, None, MAX_MESSAGES) {
            Ok(Some(checked)) => MachineToHub::AgentTranscriptDelta {
                terminal_id: terminal_id.to_string(),
                messages: checked.messages,
                found: true,
                reset: checked.reset,
                usage: checked.usage,
                swarm_members: checked.swarm_members,
                swarm_overview: checked.swarm_overview,
            },
            _ => MachineToHub::AgentTranscriptDelta {
                terminal_id: terminal_id.to_string(),
                messages: Vec::new(),
                found: false,
                reset: false,
                usage: None,
                swarm_members: Vec::new(),
                swarm_overview: None,
            },
        }
    }

    /// Poll a single watched terminal using ONLY `std::fs::metadata(&path)` first.
    /// Returns `None` with 0 bytes read when inode and length are unchanged (except
    /// throttled 1s `swarm/members.json` updates for Antigravity Swarm sessions).
    pub fn poll_terminal(&mut self, terminal_id: &str) -> Option<TranscriptDelta> {
        let entry = self.entries.get_mut(terminal_id)?;
        let (Some(format), Some(path)) = (entry.format, entry.path.clone()) else {
            return None;
        };

        let meta = match std::fs::metadata(&path) {
            Ok(m) => m,
            Err(_) => {
                // File disappeared: clear cached path so the next resolve pass re-locates it.
                entry.clear_location();
                self.path_cache.invalidate(terminal_id);
                return None;
            }
        };

        let inode = file_inode(&meta);
        let len = meta.len();

        let poll_swarm =
            |entry: &mut WatchedTerminal, force: bool| -> (Vec<SwarmMemberInfo>, Option<SwarmOverview>, bool) {
                if format != Format::Antigravity {
                    return (Vec::new(), None, false);
                }
                let now = Instant::now();
                if !force
                    && entry
                        .last_swarm_checked_at
                        .is_some_and(|at| now.saturating_duration_since(at) < SWARM_MEMBERS_POLL_INTERVAL)
                {
                    return (
                        entry.last_swarm_members.clone(),
                        entry.last_swarm_overview.clone(),
                        false,
                    );
                }
                entry.last_swarm_checked_at = Some(now);
                let latest = agent_transcript::read_agy_swarm_state(&path).unwrap_or_default();
                let changed = latest.members != entry.last_swarm_members
                    || latest.overview != entry.last_swarm_overview;
                if changed {
                    entry.last_swarm_members = latest.members.clone();
                    entry.last_swarm_overview = latest.overview.clone();
                }
                (latest.members, latest.overview, changed)
            };

        // Fast path: completely unchanged -> 0 bytes read, 0 JSON parsed!
        if inode == entry.inode && len == entry.last_seen_len {
            let (swarm_members, swarm_overview, swarm_changed) = poll_swarm(entry, false);
            if swarm_changed && (!swarm_members.is_empty() || swarm_overview.is_some()) {
                return Some(TranscriptDelta {
                    terminal_id: entry.terminal_id.clone(),
                    messages: Vec::new(),
                    reset: false,
                    usage: None,
                    swarm_members,
                    swarm_overview,
                });
            }
            return None;
        }

        // Truncated or replaced (new inode): reset offset and re-read tail cleanly.
        if inode != entry.inode || len < entry.byte_offset {
            entry.inode = inode;
            entry.byte_offset = 0;
            entry.last_seen_len = len;
            match agent_transcript::read_tail_with_offset(format, &path, MAX_MESSAGES) {
                Ok(res) => {
                    entry.byte_offset = res.next_offset;
                    entry.total_bytes_read = entry.total_bytes_read.saturating_add(res.bytes_read);
                    let (swarm_members, swarm_overview, _) = poll_swarm(entry, true);
                    return Some(TranscriptDelta {
                        terminal_id: entry.terminal_id.clone(),
                        messages: res.messages,
                        reset: true,
                        usage: res.usage,
                        swarm_members,
                        swarm_overview,
                    });
                }
                Err(_) => {
                    entry.clear_location();
                    self.path_cache.invalidate(terminal_id);
                    return None;
                }
            }
        }

        // File shrank back to byte_offset (e.g. an uncommitted partial line vanished).
        if len == entry.byte_offset {
            entry.last_seen_len = len;
            return None;
        }

        // Incremental growth: seek directly to `byte_offset`, read ONLY newly appended bytes.
        let prev_offset = entry.byte_offset;
        match agent_transcript::read_incremental(
            format,
            &path,
            prev_offset,
            self.max_delta_read_bytes,
            MAX_MESSAGES,
        ) {
            Ok(res) => {
                // Check if Antigravity rewound manually (`step_index` regressed): if so,
                // re-read the tail and emit `reset: true` so abandoned turns disappear.
                if format == Format::Antigravity
                    && res
                        .min_agy_step
                        .is_some_and(|min_s| entry.last_agy_step.is_some_and(|prev| min_s <= prev))
                {
                    if let Ok(full) =
                        agent_transcript::read_tail_with_offset(format, &path, MAX_MESSAGES)
                    {
                        entry.byte_offset = full.next_offset;
                        entry.last_seen_len = len;
                        entry.last_agy_step = full.max_agy_step;
                        entry.total_bytes_read =
                            entry.total_bytes_read.saturating_add(full.bytes_read);
                        let (swarm_members, swarm_overview, _) = poll_swarm(entry, true);
                        return Some(TranscriptDelta {
                            terminal_id: entry.terminal_id.clone(),
                            messages: full.messages,
                            reset: true,
                            usage: full.usage,
                            swarm_members,
                            swarm_overview,
                        });
                    }
                }
                if let Some(max_s) = res.max_agy_step {
                    entry.last_agy_step = Some(
                        entry
                            .last_agy_step
                            .map_or(max_s, |prev| prev.max(max_s)),
                    );
                }
                entry.byte_offset = res.next_offset;
                // Only mark `len` as fully seen when we reached EOF or stalled on an
                // uncommitted trailing partial line (no `\n` yet). When a burst exceeded
                // `max_delta_read_bytes` (`prev_offset < next_offset < len`), record
                // `next_offset` so the next 250ms tick immediately drains through EOF!
                entry.last_seen_len =
                    if res.next_offset >= len || res.next_offset == prev_offset {
                        len
                    } else {
                        res.next_offset
                    };
                entry.total_bytes_read = entry.total_bytes_read.saturating_add(res.bytes_read);
                let (swarm_members, swarm_overview, swarm_changed) = poll_swarm(entry, false);
                let has_swarm_update =
                    swarm_changed && (!swarm_members.is_empty() || swarm_overview.is_some());
                if res.messages.is_empty() && res.usage.is_none() && !has_swarm_update {
                    None
                } else {
                    Some(TranscriptDelta {
                        terminal_id: entry.terminal_id.clone(),
                        messages: res.messages,
                        reset: false,
                        usage: res.usage,
                        swarm_members,
                        swarm_overview,
                    })
                }
            }
            Err(_) => {
                entry.clear_location();
                self.path_cache.invalidate(terminal_id);
                None
            }
        }
    }

    /// Poll all currently watched entries with a resolved path.
    pub fn poll_all(&mut self) -> Vec<TranscriptDelta> {
        let ids: Vec<String> = self
            .entries
            .iter()
            .filter_map(|(id, e)| e.path.as_ref().map(|_| id.clone()))
            .collect();
        let mut deltas = Vec::new();
        for id in ids {
            if let Some(delta) = self.poll_terminal(&id) {
                deltas.push(delta);
            }
        }
        deltas
    }

    /// One 250ms tick against live `PtyManager` terminals:
    /// - Prunes destroyed terminals.
    /// - Runs `try_pane_infos` + `snapshot_processes` + `locate_with_hint` ONLY for
    ///   terminals that are uncached, whose file disappeared, or whose 15s TTL expired.
    /// - Checks ONLY `std::fs::metadata` on all watched active terminals (capped at 24).
    pub fn sync_and_poll(&mut self, pty: &PtyManager) -> Vec<TranscriptDelta> {
        let live_ids: HashSet<String> = pty.list_terminal_ids().into_iter().collect();

        // Prune dead terminals from watcher, subscription set, and shared path cache.
        self.entries.retain(|id, _| live_ids.contains(id));
        self.subscribed.retain(|id| live_ids.contains(id));
        self.path_cache.retain(|id| live_ids.contains(id));

        let now = Instant::now();
        let any_due = live_ids.iter().any(|id| match self.entries.get(id) {
            None => self.entries.len() < self.max_watched || self.subscribed.contains(id),
            Some(entry) => match entry.last_resolved_at {
                None => true,
                Some(at) => now.saturating_duration_since(at) >= self.resolve_interval,
            },
        });
        // Coalesce re-resolution across terminals: when any terminal triggers a
        // process snapshot, also refresh entries past half their TTL in the same
        // batch so N live terminals lock-step into 1 sweep per RESOLVE_INTERVAL
        // instead of N staggered sweeps.
        let half_interval = self.resolve_interval / 2;
        let needs_resolve: Vec<String> = if any_due {
            live_ids
                .iter()
                .filter(|id| match self.entries.get(*id) {
                    None => {
                        self.entries.len() < self.max_watched || self.subscribed.contains(*id)
                    }
                    Some(entry) => match entry.last_resolved_at {
                        None => true,
                        Some(at) => now.saturating_duration_since(at) >= half_interval,
                    },
                })
                .cloned()
                .collect()
        } else {
            Vec::new()
        };

        let mut deltas = Vec::new();

        if !needs_resolve.is_empty() {
            if let Ok(pane_infos) = pty.try_pane_infos() {
                let processes = crate::codex_title::snapshot_processes();

                // Select up to `max_watched` candidates when live terminals exceed cap.
                let mut candidates = needs_resolve;
                if self.entries.len() + candidates.len() > self.max_watched {
                    candidates.sort_by(|a, b| {
                        let rank = |id: &str| {
                            let sub = u8::from(self.subscribed.contains(id));
                            let has_path =
                                u8::from(self.entries.get(id).is_some_and(|e| e.path.is_some()));
                            let activity = pane_infos
                                .get(id)
                                .and_then(|p| p.activity_ms)
                                .unwrap_or(0);
                            (sub, has_path, activity)
                        };
                        rank(b).cmp(&rank(a))
                    });
                }

                for tid in candidates {
                    if !self.entries.contains_key(&tid) {
                        if self.entries.len() >= self.max_watched {
                            if self.subscribed.contains(&tid) {
                                self.ensure_capacity_for(&tid);
                            } else {
                                continue;
                            }
                        }
                        self.entries
                            .insert(tid.clone(), WatchedTerminal::new(tid.clone()));
                    }

                    let pane = pane_infos.get(&tid);
                    let pane_pid = pane.and_then(|p| p.pid);
                    let title_hint = pane.and_then(|p| p.title.as_deref());
                    let located = pane_pid.and_then(|pid| {
                        agent_transcript::locate_with_hint(pid, title_hint, &processes)
                    });

                    let Some(entry) = self.entries.get_mut(&tid) else {
                        continue;
                    };
                    entry.pane_pid = pane_pid;
                    entry.last_resolved_at = Some(now);

                    match located {
                        Some((fmt, path)) => {
                            if let Some(delta) = self.attach_located_file(&tid, fmt, path, now) {
                                deltas.push(delta);
                            }
                        }
                        None => {
                            entry.format = None;
                            entry.path = None;
                            entry.inode = 0;
                            entry.byte_offset = 0;
                            entry.last_seen_len = 0;
                            self.path_cache.invalidate(&tid);
                        }
                    }
                }
            }
        }

        self.seeded = true;
        deltas.extend(self.poll_all());
        deltas
    }

    /// Attach a newly resolved `(Format, PathBuf)` to `tid`'s watcher entry.
    /// Returns an immediate `TranscriptDelta` when a reset/tail snap is required.
    fn attach_located_file(
        &mut self,
        tid: &str,
        fmt: Format,
        path: PathBuf,
        now: Instant,
    ) -> Option<TranscriptDelta> {
        let entry = self
            .entries
            .entry(tid.to_string())
            .or_insert_with(|| WatchedTerminal::new(tid.to_string()));
        entry.last_resolved_at = Some(now);

        let same_file = entry.format == Some(fmt) && entry.path.as_ref() == Some(&path);
        self.path_cache
            .insert(tid.to_string(), fmt, path.clone());
        if same_file {
            return None;
        }

        let had_prev_path = entry.path.is_some();
        let force_reset = std::mem::take(&mut entry.pending_reset);
        let Ok(meta) = std::fs::metadata(&path) else {
            entry.clear_location();
            self.path_cache.invalidate(tid);
            return None;
        };
        let inode = file_inode(&meta);
        let len = meta.len();
        entry.format = Some(fmt);
        entry.path = Some(path.clone());
        entry.inode = inode;

        let tail_threshold = INITIAL_DISCOVER_TAIL_THRESHOLD_BYTES.min(self.max_delta_read_bytes);

        if had_prev_path || force_reset {
            // Session file rotated or explicitly invalidated (e.g. Claude
            // `/clear` / `/resume` or Antigravity rewind): emit tail with
            // `reset: true`.
            entry.last_seen_len = len;
            if let Ok(res) = agent_transcript::read_tail_with_offset(fmt, &path, MAX_MESSAGES) {
                entry.byte_offset = res.next_offset;
                entry.last_agy_step = res.max_agy_step;
                entry.total_bytes_read = entry.total_bytes_read.saturating_add(res.bytes_read);
                let swarm_state = if fmt == Format::Antigravity {
                    agent_transcript::read_agy_swarm_state(&path).unwrap_or_default()
                } else {
                    agent_transcript::AgySwarmState::default()
                };
                entry.last_swarm_members = swarm_state.members.clone();
                entry.last_swarm_overview = swarm_state.overview.clone();
                entry.last_swarm_checked_at = Some(now);
                return Some(TranscriptDelta {
                    terminal_id: tid.to_string(),
                    messages: res.messages,
                    reset: true,
                    usage: res.usage,
                    swarm_members: swarm_state.members,
                    swarm_overview: swarm_state.overview,
                });
            }
            None
        } else if !self.seeded {
            // Initial startup seed: attach at current EOF with 0 bytes read
            // so existing idle conversations do not flood the Hub on reconnect.
            entry.byte_offset = len;
            entry.last_seen_len = len;
            None
        } else if len > tail_threshold {
            // Newly discovered existing/resumed conversation file while running
            // (e.g. hibernated Bot wake with `--conversation`/`--resume`, or agent
            // relaunch inside a live terminal). NEVER replay from byte 0 in 512 KiB
            // chunks — snap straight to the live tail with `reset: true` so clients
            // stay synced with EOF and never get flooded by historical messages.
            entry.last_seen_len = len;
            if let Ok(res) = agent_transcript::read_tail_with_offset(fmt, &path, MAX_MESSAGES) {
                entry.byte_offset = res.next_offset;
                entry.last_agy_step = res.max_agy_step;
                entry.total_bytes_read = entry.total_bytes_read.saturating_add(res.bytes_read);
                let swarm_state = if fmt == Format::Antigravity {
                    agent_transcript::read_agy_swarm_state(&path).unwrap_or_default()
                } else {
                    agent_transcript::AgySwarmState::default()
                };
                entry.last_swarm_members = swarm_state.members.clone();
                entry.last_swarm_overview = swarm_state.overview.clone();
                entry.last_swarm_checked_at = Some(now);
                if !res.messages.is_empty()
                    || res.usage.is_some()
                    || !swarm_state.members.is_empty()
                    || swarm_state.overview.is_some()
                {
                    return Some(TranscriptDelta {
                        terminal_id: tid.to_string(),
                        messages: res.messages,
                        reset: true,
                        usage: res.usage,
                        swarm_members: swarm_state.members,
                        swarm_overview: swarm_state.overview,
                    });
                }
            } else {
                entry.byte_offset = len;
            }
            None
        } else {
            // Brand-new small transcript file while running: read from 0 in one tick.
            entry.byte_offset = 0;
            entry.last_seen_len = 0;
            None
        }
    }

    fn ensure_capacity_for(&mut self, keep_id: &str) {
        if self.entries.contains_key(keep_id) || self.entries.len() < self.max_watched {
            return;
        }
        // Evict one non-subscribed entry (preferring one without a resolved path).
        let victim = self
            .entries
            .iter()
            .filter(|(id, _)| id.as_str() != keep_id && !self.subscribed.contains(id.as_str()))
            .min_by_key(|(_, e)| (e.path.is_some(), e.last_resolved_at))
            .map(|(id, _)| id.clone());
        if let Some(victim) = victim {
            self.entries.remove(&victim);
            self.path_cache.invalidate(&victim);
        }
    }
}

/// Find the byte offset right after the last `\n` at or near the end of `path`.
/// Reads at most 1 byte when the file already ends with `\n` (the common JSONL case).
fn last_newline_boundary(path: &Path, len: u64) -> std::io::Result<u64> {
    use std::io::{Read, Seek, SeekFrom};
    if len == 0 {
        return Ok(0);
    }
    let mut file = std::fs::File::open(path)?;
    file.seek(SeekFrom::Start(len - 1))?;
    let mut last = [0u8; 1];
    file.read_exact(&mut last)?;
    if last[0] == b'\n' {
        return Ok(len);
    }
    // Partial line at EOF: scan backward up to 64 KiB for the previous newline.
    let window = len.min(64 * 1024);
    let start = len - window;
    file.seek(SeekFrom::Start(start))?;
    let mut buf = vec![0u8; window as usize];
    file.read_exact(&mut buf)?;
    match buf.iter().rposition(|b| *b == b'\n') {
        Some(rel) => Ok(start + rel as u64 + 1),
        None => Ok(start),
    }
}

#[cfg(unix)]
fn file_inode(meta: &std::fs::Metadata) -> u64 {
    use std::os::unix::fs::MetadataExt;
    meta.ino()
}

#[cfg(not(unix))]
fn file_inode(meta: &std::fs::Metadata) -> u64 {
    meta.created()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn claude_line(text: &str) -> Vec<u8> {
        let mut v = serde_json::to_vec(&serde_json::json!({
            "type": "assistant",
            "message": {
                "id": format!("msg-{text}"),
                "model": "claude-sonnet-4-6",
                "role": "assistant",
                "content": [{"type": "text", "text": text}],
                "usage": {
                    "input_tokens": 100,
                    "cache_read_input_tokens": 500,
                    "cache_creation_input_tokens": 0,
                    "output_tokens": 25
                }
            }
        }))
        .unwrap();
        v.push(b'\n');
        v
    }

    fn temp_path(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "offdesk-watcher-{}-{}.jsonl",
            name,
            uuid::Uuid::new_v4()
        ))
    }

    #[test]
    fn appending_jsonl_emits_only_new_messages_without_rereading_earlier_bytes() {
        let path = temp_path("append");
        let line1 = claude_line("first");
        std::fs::write(&path, &line1).unwrap();

        let cache = Arc::new(TranscriptPathCache::new());
        let mut watcher = TranscriptWatcher::new(cache.clone());
        watcher
            .watch_file("t1", Format::Claude, path.clone(), false)
            .unwrap();

        // First poll reads line1 only
        let delta1 = watcher.poll_terminal("t1").expect("initial delta");
        assert!(!delta1.reset);
        assert_eq!(delta1.messages.len(), 1);
        assert_eq!(delta1.messages[0].text, "first");
        assert_eq!(
            delta1.usage.as_ref().and_then(|u| u.model.as_deref()),
            Some("claude-sonnet-4-6")
        );
        let bytes_after_1 = watcher.entry("t1").unwrap().total_bytes_read;
        assert_eq!(bytes_after_1, line1.len() as u64);
        assert_eq!(watcher.entry("t1").unwrap().byte_offset, line1.len() as u64);

        // Append line2 and line3
        let line2 = claude_line("second");
        let line3 = claude_line("third");
        {
            let mut f = std::fs::OpenOptions::new().append(true).open(&path).unwrap();
            f.write_all(&line2).unwrap();
            f.write_all(&line3).unwrap();
            f.flush().unwrap();
        }

        let delta2 = watcher.poll_terminal("t1").expect("incremental delta");
        assert!(!delta2.reset);
        let texts: Vec<&str> = delta2.messages.iter().map(|m| m.text.as_str()).collect();
        assert_eq!(texts, vec!["second", "third"]);
        // Incremental Claude slice drops cumulative totals while keeping live context/model
        let usage2 = delta2.usage.as_ref().expect("live usage");
        assert_eq!(usage2.model.as_deref(), Some("claude-sonnet-4-6"));
        assert_eq!(usage2.context_tokens, Some(600));
        assert_eq!(usage2.total_input_tokens, None);
        assert_eq!(usage2.total_output_tokens, None);

        // Verify ONLY the newly appended bytes were read (never re-read line1!)
        let bytes_after_2 = watcher.entry("t1").unwrap().total_bytes_read;
        assert_eq!(
            bytes_after_2 - bytes_after_1,
            (line2.len() + line3.len()) as u64
        );
        assert_eq!(
            watcher.entry("t1").unwrap().byte_offset,
            (line1.len() + line2.len() + line3.len()) as u64
        );

        // Shared path cache serves the cached location without /proc walks
        assert_eq!(watcher.watched_count(), 1);
        assert_eq!(cache.get_fresh("t1"), Some((Format::Claude, path.clone())));
        watcher.invalidate("t1");
        assert_eq!(cache.get_fresh("t1"), None);
        assert!(watcher.entry("t1").unwrap().path.is_none());

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn unchanged_file_emits_nothing_and_reads_zero_bytes() {
        let path = temp_path("unchanged");
        let line1 = claude_line("steady");
        std::fs::write(&path, &line1).unwrap();

        let mut watcher = TranscriptWatcher::new(Arc::new(TranscriptPathCache::new()));
        // Start at EOF (as on startup seed) -> 0 bytes read even on attach
        watcher
            .watch_file("t1", Format::Claude, path.clone(), true)
            .unwrap();
        assert_eq!(watcher.entry("t1").unwrap().total_bytes_read, 0);

        for _ in 0..10 {
            assert!(watcher.poll_terminal("t1").is_none());
        }
        assert_eq!(watcher.entry("t1").unwrap().total_bytes_read, 0);

        // Partial line (no trailing `\n`): read once, then subsequent unchanged polls do 0 work
        let line2 = claude_line("split-line");
        let split_at = line2.len() / 2;
        {
            let mut f = std::fs::OpenOptions::new().append(true).open(&path).unwrap();
            f.write_all(&line2[..split_at]).unwrap();
        }
        assert!(watcher.poll_terminal("t1").is_none());
        let bytes_after_partial = watcher.entry("t1").unwrap().total_bytes_read;
        assert_eq!(bytes_after_partial, split_at as u64);

        // Repeated polls while partial line sits unchanged read 0 additional bytes
        for _ in 0..5 {
            assert!(watcher.poll_terminal("t1").is_none());
        }
        assert_eq!(
            watcher.entry("t1").unwrap().total_bytes_read,
            bytes_after_partial
        );

        // Finish writing the partial line -> emitted cleanly with no loss
        {
            let mut f = std::fs::OpenOptions::new().append(true).open(&path).unwrap();
            f.write_all(&line2[split_at..]).unwrap();
        }
        let delta = watcher.poll_terminal("t1").expect("completed split line");
        assert!(!delta.reset);
        assert_eq!(delta.messages.len(), 1);
        assert_eq!(delta.messages[0].text, "split-line");

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn truncation_and_atomic_replacement_emit_reset_and_recover_cleanly() {
        let path = temp_path("truncate");
        let mut initial = claude_line("old-1");
        initial.extend_from_slice(&claude_line("old-2"));
        initial.extend_from_slice(&claude_line("old-3"));
        std::fs::write(&path, &initial).unwrap();

        let mut watcher = TranscriptWatcher::new(Arc::new(TranscriptPathCache::new()));
        watcher
            .watch_file("t1", Format::Claude, path.clone(), false)
            .unwrap();

        let d0 = watcher.poll_terminal("t1").expect("initial");
        assert!(!d0.reset);
        assert_eq!(d0.messages.len(), 3);

        // Case 1: In-place truncation (shorter file, same inode)
        let fresh = claude_line("after-truncate");
        std::fs::write(&path, &fresh).unwrap();
        let d_trunc = watcher.poll_terminal("t1").expect("truncation reset delta");
        assert!(d_trunc.reset);
        assert_eq!(d_trunc.messages.len(), 1);
        assert_eq!(d_trunc.messages[0].text, "after-truncate");
        assert!(watcher.poll_terminal("t1").is_none());

        // Appending after truncation resumes normal incremental tailing (`reset: false`)
        {
            let mut f = std::fs::OpenOptions::new().append(true).open(&path).unwrap();
            f.write_all(&claude_line("after-truncate-2")).unwrap();
        }
        let d_inc = watcher.poll_terminal("t1").expect("post-truncate append");
        assert!(!d_inc.reset);
        assert_eq!(d_inc.messages.len(), 1);
        assert_eq!(d_inc.messages[0].text, "after-truncate-2");

        // Case 2: Atomic replacement via rename (new inode, even with LARGER size)
        #[cfg(unix)]
        {
            let replacement_path = temp_path("replacement");
            let mut replaced = claude_line("replaced-1");
            replaced.extend_from_slice(&claude_line("replaced-2"));
            replaced.extend_from_slice(&claude_line("replaced-3"));
            replaced.extend_from_slice(&claude_line("replaced-4"));
            std::fs::write(&replacement_path, &replaced).unwrap();
            std::fs::rename(&replacement_path, &path).unwrap();

            let d_rep = watcher.poll_terminal("t1").expect("inode change reset delta");
            assert!(d_rep.reset);
            let texts: Vec<&str> = d_rep.messages.iter().map(|m| m.text.as_str()).collect();
            assert_eq!(
                texts,
                vec!["replaced-1", "replaced-2", "replaced-3", "replaced-4"]
            );
            assert!(watcher.poll_terminal("t1").is_none());
        }

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn large_burst_exceeding_max_delta_bytes_drains_all_the_way_to_eof() {
        let path = temp_path("large-burst");
        std::fs::write(&path, &claude_line("seed")).unwrap();

        let cache = Arc::new(TranscriptPathCache::new());
        let mut watcher = TranscriptWatcher::new(cache);
        // Set a small per-tick cap (~2 lines per tick) so an 8-line burst spans 4 ticks.
        watcher.max_delta_read_bytes = 600;
        watcher
            .watch_file("t1", Format::Claude, path.clone(), true)
            .unwrap();

        {
            let mut f = std::fs::OpenOptions::new().append(true).open(&path).unwrap();
            for i in 0..8 {
                f.write_all(&claude_line(&format!("burst-msg-{i:02}-payload-padding")))
                    .unwrap();
            }
        }

        // Poll repeatedly without ANY further file writes — watcher MUST drain all 8
        // messages across ticks instead of marking `last_seen_len = len` and stalling!
        let mut collected = Vec::new();
        for _ in 0..10 {
            let Some(delta) = watcher.poll_terminal("t1") else {
                break;
            };
            collected.extend(delta.messages.into_iter().map(|m| m.text));
        }
        assert_eq!(collected.len(), 8, "collected={collected:?}");
        assert_eq!(collected[0], "burst-msg-00-payload-padding");
        assert_eq!(collected[7], "burst-msg-07-payload-padding");
        assert!(watcher.poll_terminal("t1").is_none());

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn discovering_large_resumed_file_after_seed_snaps_to_tail_instead_of_replaying_from_zero() {
        let path = temp_path("resumed-large");
        {
            let mut f = std::fs::File::create(&path).unwrap();
            for i in 0..320 {
                // ~280 bytes per line -> ~90 KiB (> 64 KiB threshold, > MAX_MESSAGES = 200)
                f.write_all(&claude_line(&format!(
                    "history-msg-{i:04}-{}",
                    "x".repeat(60)
                )))
                .unwrap();
            }
        }
        let file_len = std::fs::metadata(&path).unwrap().len();
        assert!(file_len > INITIAL_DISCOVER_TAIL_THRESHOLD_BYTES);

        let mut watcher = TranscriptWatcher::new(Arc::new(TranscriptPathCache::new()));
        watcher.seeded = true;

        // Simulate agent relaunch / Bot wake discovering an existing multi-turn file.
        let delta = watcher
            .attach_located_file("t-resumed", Format::Claude, path.clone(), Instant::now())
            .expect("must emit immediate reset tail delta");
        assert!(delta.reset);
        assert_eq!(delta.messages.len(), MAX_MESSAGES);
        assert!(
            delta.messages.first().unwrap().text.starts_with("history-msg-0120-"),
            "first={}",
            delta.messages.first().unwrap().text
        );
        assert!(
            delta.messages.last().unwrap().text.starts_with("history-msg-0319-"),
            "last={}",
            delta.messages.last().unwrap().text
        );
        // Byte offset is snapped straight to EOF: subsequent poll emits nothing!
        assert_eq!(watcher.entry("t-resumed").unwrap().byte_offset, file_len);
        assert!(watcher.poll_terminal("t-resumed").is_none());

        // New live messages written after resume still stream incrementally (`reset: false`).
        {
            let mut f = std::fs::OpenOptions::new().append(true).open(&path).unwrap();
            f.write_all(&claude_line("live-after-resume")).unwrap();
        }
        let live = watcher
            .poll_terminal("t-resumed")
            .expect("live incremental delta after resume");
        assert!(!live.reset);
        assert_eq!(live.messages.len(), 1);
        assert_eq!(live.messages[0].text, "live-after-resume");

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn discovering_small_new_file_after_seed_reads_from_zero_incrementally() {
        let path = temp_path("fresh-small");
        std::fs::write(&path, &claude_line("first-turn")).unwrap();

        let mut watcher = TranscriptWatcher::new(Arc::new(TranscriptPathCache::new()));
        watcher.seeded = true;

        assert!(watcher
            .attach_located_file("t-new", Format::Claude, path.clone(), Instant::now())
            .is_none());
        assert_eq!(watcher.entry("t-new").unwrap().byte_offset, 0);

        let d = watcher.poll_terminal("t-new").expect("reads initial turn");
        assert!(!d.reset);
        assert_eq!(d.messages.len(), 1);
        assert_eq!(d.messages[0].text, "first-turn");

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn emits_delta_when_only_swarm_board_or_worker_changes_while_parent_transcript_is_silent() {
        let root = std::env::temp_dir().join(format!(
            "offdesk-watcher-swarm-silent-{}",
            uuid::Uuid::new_v4()
        ));
        let brain = root.join("brain");
        let root_id = "11111111-2222-4333-8444-555555555555";
        let worker_id = "worker-conv-1";
        let logs = brain.join(root_id).join(".system_generated").join("logs");
        let swarm = brain.join(root_id).join(".system_generated").join("swarm");
        let worker_logs = brain.join(worker_id).join(".system_generated").join("logs");
        std::fs::create_dir_all(&logs).unwrap();
        std::fs::create_dir_all(&swarm).unwrap();
        std::fs::create_dir_all(&worker_logs).unwrap();

        let parent_transcript = logs.join("transcript_full.jsonl");
        std::fs::write(
            &parent_transcript,
            format!(
                "{}\n",
                serde_json::json!({
                    "step_index": 1,
                    "source": "USER_EXPLICIT",
                    "type": "USER_INPUT",
                    "content": "Start swarm"
                })
            ),
        )
        .unwrap();

        std::fs::write(
            swarm.join("members.json"),
            serde_json::json!({
                "title": "Silent Parent Swarm",
                "members": {
                    "coordinator": { "conversation_id": root_id, "role": "coordinator" },
                    "builder": {
                        "conversation_id": worker_id,
                        "phase": "RUNNING",
                        "model": "gemini-3.1-pro"
                    }
                }
            })
            .to_string(),
        )
        .unwrap();

        let mut watcher = TranscriptWatcher::new(Arc::new(TranscriptPathCache::new()));
        // Attach at EOF so parent transcript is completely silent from here on.
        watcher
            .watch_file("t-swarm", Format::Antigravity, parent_transcript.clone(), true)
            .unwrap();

        // Initial poll picks up swarm members + title overview even though parent transcript is quiet.
        let d1 = watcher
            .poll_terminal("t-swarm")
            .expect("initial swarm delta while parent silent");
        assert!(d1.messages.is_empty());
        assert_eq!(d1.swarm_members.len(), 1);
        assert_eq!(
            d1.swarm_overview.as_ref().and_then(|o| o.title.as_deref()),
            Some("Silent Parent Swarm")
        );
        assert_eq!(watcher.entry("t-swarm").unwrap().total_bytes_read, 0);

        // Bypass 1s throttle in test without sleeping; unchanged swarm emits nothing.
        watcher.entries.get_mut("t-swarm").unwrap().last_swarm_checked_at = None;
        assert!(watcher.poll_terminal("t-swarm").is_none());

        // 1. Append to board.jsonl ONLY (parent transcript stays completely silent).
        std::fs::write(
            swarm.join("board.jsonl"),
            format!(
                "{}\n",
                serde_json::json!({
                    "seq": 1,
                    "agent": "builder",
                    "text": "Starting backend tests",
                    "time": "2026-12-27T11:51:00Z"
                })
            ),
        )
        .unwrap();
        watcher.entries.get_mut("t-swarm").unwrap().last_swarm_checked_at = None;
        let d_board = watcher
            .poll_terminal("t-swarm")
            .expect("board post must trigger delta while parent silent");
        assert!(d_board.messages.is_empty());
        let ov = d_board.swarm_overview.expect("overview");
        assert_eq!(ov.recent_posts.len(), 1);
        assert_eq!(ov.recent_posts[0].text, "Starting backend tests");

        // 2. Append to worker transcript ONLY (members.json, board.jsonl, and parent transcript all silent).
        std::fs::write(
            worker_logs.join("transcript.jsonl"),
            format!(
                "{}\n",
                serde_json::json!({
                    "source": "MODEL",
                    "type": "PLANNER_RESPONSE",
                    "created_at": "2026-12-27T11:52:00Z",
                    "tool_calls": [
                        { "name": "edit_file", "args": { "Path": "crates/protocol/src/lib.rs" } }
                    ]
                })
            ),
        )
        .unwrap();
        watcher.entries.get_mut("t-swarm").unwrap().last_swarm_checked_at = None;
        let d_worker = watcher
            .poll_terminal("t-swarm")
            .expect("worker transcript change must trigger delta while parent silent");
        assert!(d_worker.messages.is_empty());
        assert_eq!(
            d_worker.swarm_members[0].activity.as_deref(),
            Some("edit_file: crates/protocol/src/lib.rs")
        );
        assert_eq!(watcher.entry("t-swarm").unwrap().total_bytes_read, 0);

        // Unchanged again -> None.
        watcher.entries.get_mut("t-swarm").unwrap().last_swarm_checked_at = None;
        assert!(watcher.poll_terminal("t-swarm").is_none());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn linux_inotify_wakes_immediately_on_transcript_append() {
        let path = temp_path("inotify-wake");
        std::fs::write(&path, &claude_line("init")).unwrap();

        let mut watcher = linux_inotify::LinuxFileWatcher::new().expect("inotify_init1");
        watcher.sync_paths(std::slice::from_ref(&path));

        let path_writer = path.clone();
        let writer = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(15)).await;
            let mut f = std::fs::OpenOptions::new()
                .append(true)
                .open(&path_writer)
                .unwrap();
            f.write_all(&claude_line("instant-delta")).unwrap();
        });

        let started = Instant::now();
        tokio::time::timeout(Duration::from_millis(500), watcher.wait_event())
            .await
            .expect("inotify must wake well under 500ms")
            .expect("wait_event ok");
        writer.await.unwrap();
        assert!(
            started.elapsed() < Duration::from_millis(200),
            "expected instant kernel wakeup, took {:?}",
            started.elapsed()
        );

        let _ = std::fs::remove_file(&path);
    }
}

#[cfg(target_os = "linux")]
pub mod linux_inotify {
    use std::collections::{HashMap, HashSet};
    use std::ffi::CString;
    use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
    use std::os::unix::ffi::OsStrExt;
    use std::path::PathBuf;

    use tokio::io::unix::AsyncFd;

    const WATCH_MASK: u32 = libc::IN_MODIFY
        | libc::IN_CLOSE_WRITE
        | libc::IN_MOVED_TO
        | libc::IN_DELETE_SELF
        | libc::IN_MOVE_SELF;

    /// Zero-dependency Linux `inotify` watcher wrapped in Tokio `AsyncFd` for
    /// `< 2ms` event-driven transcript tailing with zero busy polling.
    pub struct LinuxFileWatcher {
        fd: AsyncFd<OwnedFd>,
        watched: HashMap<PathBuf, i32>,
    }

    impl LinuxFileWatcher {
        pub fn new() -> std::io::Result<Self> {
            let raw = unsafe { libc::inotify_init1(libc::IN_NONBLOCK | libc::IN_CLOEXEC) };
            if raw < 0 {
                return Err(std::io::Error::last_os_error());
            }
            let owned = unsafe { OwnedFd::from_raw_fd(raw) };
            let fd = AsyncFd::new(owned)?;
            Ok(Self {
                fd,
                watched: HashMap::new(),
            })
        }

        /// Synchronize kernel watch descriptors with the active transcript paths.
        pub fn sync_paths(&mut self, paths: &[PathBuf]) {
            let desired: HashSet<&PathBuf> = paths.iter().collect();
            let raw_fd = self.fd.as_raw_fd();

            // Drop stale watch descriptors for closed or rotated files.
            self.watched.retain(|path, wd| {
                if desired.contains(path) {
                    true
                } else {
                    unsafe {
                        libc::inotify_rm_watch(raw_fd, *wd);
                    }
                    false
                }
            });

            // Register newly resolved transcript files.
            for path in paths {
                if self.watched.contains_key(path) {
                    continue;
                }
                let Ok(cpath) = CString::new(path.as_os_str().as_bytes()) else {
                    continue;
                };
                let wd = unsafe { libc::inotify_add_watch(raw_fd, cpath.as_ptr(), WATCH_MASK) };
                if wd >= 0 {
                    self.watched.insert(path.clone(), wd);
                }
            }
        }

        /// Suspend until the kernel reports at least one write/close/rotation event
        /// on any watched transcript file, draining all queued events to coalesce bursts.
        pub async fn wait_event(&self) -> std::io::Result<()> {
            let mut buf = [0u8; 4096];
            loop {
                let mut guard = self.fd.readable().await?;
                let drained = guard.try_io(|inner| {
                    let raw_fd = inner.as_raw_fd();
                    let mut read_any = false;
                    loop {
                        let n = unsafe {
                            libc::read(
                                raw_fd,
                                buf.as_mut_ptr() as *mut libc::c_void,
                                buf.len(),
                            )
                        };
                        if n > 0 {
                            read_any = true;
                        } else if n == 0 {
                            break;
                        } else {
                            let err = std::io::Error::last_os_error();
                            if err.kind() == std::io::ErrorKind::WouldBlock {
                                break;
                            }
                            if err.kind() == std::io::ErrorKind::Interrupted {
                                continue;
                            }
                            return Err(err);
                        }
                    }
                    if read_any {
                        Ok(())
                    } else {
                        Err(std::io::Error::from(std::io::ErrorKind::WouldBlock))
                    }
                });
                match drained {
                    Ok(Ok(())) => return Ok(()),
                    Ok(Err(e)) => return Err(e),
                    Err(_would_block) => continue,
                }
            }
        }
    }
}
