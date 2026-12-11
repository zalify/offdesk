//! Relay QoS, Replay Journal, and Route Health primitives (OFF-160).
//!
//! Provides weak-network resilience for Hub <-> mobile relay sessions:
//! - [`ReplayJournal`]: bounded, strictly monotonic frame journal for gapless
//!   reconnect replay or explicit full-resync signaling.
//! - [`QosScheduler`]: 4-tier priority scheduler (`Control`, `Chat`, `Terminal`,
//!   `Files`) with weighted fair queuing, anti-starvation for `Files`, and
//!   per-tier congestion handling.
//! - [`RouteHealthTracker`]: EWMA RTT + jitter estimator with dwell-time and
//!   margin hysteresis plus immediate failover between `LanDirect` and
//!   `CloudRelay`.

#![allow(dead_code)]

use serde::{Deserialize, Serialize};
use std::collections::VecDeque;

// ---------------------------------------------------------------------------
// 1. Bounded Replay Journal
// ---------------------------------------------------------------------------

/// Result of querying a [`ReplayJournal`] for frames after `last_seq`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReplayResult<T> {
    /// The peer is already at or ahead of the latest sequence number.
    CaughtUp,
    /// All frames strictly after `last_seq` are still buffered and returned in order.
    Frames(Vec<(u64, T)>),
    /// One or more frames after `last_seq` were already evicted from the journal.
    NeedsFullResync {
        /// Smallest sequence number still present in the journal (0 if capacity is 0).
        oldest_available: u64,
        /// Most recent sequence number assigned by the journal.
        latest: u64,
    },
}

/// Bounded in-memory replay journal assigning strictly monotonic `seq` starting at 1.
#[derive(Debug, Clone)]
pub struct ReplayJournal<T> {
    capacity: usize,
    latest_seq: u64,
    evicted_count: u64,
    entries: VecDeque<(u64, T)>,
}

impl<T> ReplayJournal<T> {
    /// Creates a new replay journal retaining at most `capacity` recent frames.
    pub fn new(capacity: usize) -> Self {
        Self {
            capacity,
            latest_seq: 0,
            evicted_count: 0,
            entries: VecDeque::with_capacity(capacity.min(1024)),
        }
    }

    /// Appends `payload`, assigns the next monotonic sequence number (starting at 1),
    /// and evicts the oldest frame if over capacity.
    pub fn push(&mut self, payload: T) -> u64 {
        self.latest_seq = self.latest_seq.saturating_add(1);
        let seq = self.latest_seq;

        if self.capacity == 0 {
            self.evicted_count = self.evicted_count.saturating_add(1);
            return seq;
        }

        if self.entries.len() >= self.capacity {
            self.entries.pop_front();
            self.evicted_count = self.evicted_count.saturating_add(1);
        }
        self.entries.push_back((seq, payload));
        seq
    }

    /// Returns frames strictly after `last_seq`, `CaughtUp` if `last_seq >= latest_seq`,
    /// or `NeedsFullResync` if `last_seq` fell behind the evicted window.
    pub fn replay_since(&self, last_seq: u64) -> ReplayResult<T>
    where
        T: Clone,
    {
        if last_seq >= self.latest_seq {
            return ReplayResult::CaughtUp;
        }

        let Some(&(oldest_seq, _)) = self.entries.front() else {
            return ReplayResult::NeedsFullResync {
                oldest_available: 0,
                latest: self.latest_seq,
            };
        };

        let next_needed = last_seq.saturating_add(1);
        if next_needed < oldest_seq {
            return ReplayResult::NeedsFullResync {
                oldest_available: oldest_seq,
                latest: self.latest_seq,
            };
        }

        let start_idx = (next_needed - oldest_seq) as usize;
        let frames = self
            .entries
            .iter()
            .skip(start_idx)
            .cloned()
            .collect::<Vec<_>>();
        ReplayResult::Frames(frames)
    }

    /// Latest assigned sequence number (0 if no frames have been pushed yet).
    pub fn latest_seq(&self) -> u64 {
        self.latest_seq
    }

    /// Oldest sequence number currently buffered, if any.
    pub fn oldest_seq(&self) -> Option<u64> {
        self.entries.front().map(|(seq, _)| *seq)
    }

    /// Number of frames currently buffered.
    pub fn len(&self) -> usize {
        self.entries.len()
    }

    /// Returns `true` if no frames are currently buffered.
    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    /// Maximum number of frames retained in the journal.
    pub fn capacity(&self) -> usize {
        self.capacity
    }

    /// Total number of frames evicted due to capacity limits.
    pub fn evicted_count(&self) -> u64 {
        self.evicted_count
    }

    /// Clears buffered frames while preserving the monotonic sequence counter.
    pub fn clear(&mut self) {
        self.evicted_count = self
            .evicted_count
            .saturating_add(self.entries.len() as u64);
        self.entries.clear();
    }
}

// ---------------------------------------------------------------------------
// 2. 4-Tier Priority QoS Scheduler
// ---------------------------------------------------------------------------

/// Traffic class for relay frame scheduling.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QosTier {
    /// Confirmations, auth handshakes, heartbeats. Always drains first.
    Control,
    /// Agent tokens and chat messages. Highest weight among data tiers.
    Chat,
    /// PTY / terminal output streams.
    Terminal,
    /// File transfers and canvas chunks. Protected by anti-starvation.
    Files,
}

/// Congestion policy when a tier queue reaches its capacity limit.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OverflowPolicy {
    /// Drop the oldest queued frame in the tier to make room for the newest frame.
    DropOldest,
    /// Reject the incoming frame and signal backpressure to the caller.
    Reject,
}

/// Outcome returned by [`QosScheduler::enqueue`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EnqueueOutcome {
    /// Frame was queued without dropping anything.
    Queued,
    /// Frame was queued after evicting the oldest frame in that tier.
    DroppedOldest,
    /// Tier queue is full and rejected the frame (caller should apply backpressure).
    Backpressure,
}

/// Configuration for [`QosScheduler`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct QosConfig {
    pub control_capacity: usize,
    pub chat_capacity: usize,
    pub terminal_capacity: usize,
    pub files_capacity: usize,
    /// Congestion policy for `Terminal` frames (defaults to `DropOldest`).
    pub terminal_overflow: OverflowPolicy,
    /// Relative WRR weight for `Chat` (must be >= 1).
    pub chat_weight: u32,
    /// Relative WRR weight for `Terminal` (must be >= 1).
    pub terminal_weight: u32,
    /// Relative WRR weight for `Files` (must be >= 1).
    pub files_weight: u32,
    /// Max consecutive higher-tier grants while `Files` has pending frames
    /// before `Files` is guaranteed the next non-Control slot.
    pub files_starvation_threshold: u32,
}

impl Default for QosConfig {
    fn default() -> Self {
        Self {
            control_capacity: 256,
            chat_capacity: 512,
            terminal_capacity: 256,
            files_capacity: 128,
            terminal_overflow: OverflowPolicy::DropOldest,
            chat_weight: 4,
            terminal_weight: 2,
            files_weight: 1,
            files_starvation_threshold: 8,
        }
    }
}

/// Point-in-time counters and queue depths for [`QosScheduler`].
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct QosMetrics {
    pub queued_control: usize,
    pub queued_chat: usize,
    pub queued_terminal: usize,
    pub queued_files: usize,
    pub dropped_terminal: u64,
    pub backpressure_events: u64,
    pub starvation_grants: u64,
}

/// 4-tier priority + weighted fair queue scheduler with anti-starvation.
#[derive(Debug, Clone)]
pub struct QosScheduler<T> {
    config: QosConfig,
    control: VecDeque<T>,
    chat: VecDeque<T>,
    terminal: VecDeque<T>,
    files: VecDeque<T>,
    chat_remaining: u32,
    terminal_remaining: u32,
    files_remaining: u32,
    consecutive_high_tier: u32,
    dropped_terminal: u64,
    backpressure_events: u64,
    starvation_grants: u64,
}

impl<T> QosScheduler<T> {
    /// Creates a new scheduler with the provided configuration.
    pub fn new(mut config: QosConfig) -> Self {
        config.chat_weight = config.chat_weight.max(1);
        config.terminal_weight = config.terminal_weight.max(1);
        config.files_weight = config.files_weight.max(1);
        config.files_starvation_threshold = config.files_starvation_threshold.max(1);

        Self {
            chat_remaining: config.chat_weight,
            terminal_remaining: config.terminal_weight,
            files_remaining: config.files_weight,
            config,
            control: VecDeque::new(),
            chat: VecDeque::new(),
            terminal: VecDeque::new(),
            files: VecDeque::new(),
            consecutive_high_tier: 0,
            dropped_terminal: 0,
            backpressure_events: 0,
            starvation_grants: 0,
        }
    }

    /// Creates a new scheduler with [`QosConfig::default`].
    pub fn with_defaults() -> Self {
        Self::new(QosConfig::default())
    }

    /// Enqueues a frame into `tier`, respecting per-tier capacity limits.
    pub fn enqueue(&mut self, tier: QosTier, item: T) -> EnqueueOutcome {
        let (queue, capacity, overflow) = match tier {
            QosTier::Control => (
                &mut self.control,
                self.config.control_capacity,
                OverflowPolicy::Reject,
            ),
            QosTier::Chat => (
                &mut self.chat,
                self.config.chat_capacity,
                OverflowPolicy::Reject,
            ),
            QosTier::Terminal => (
                &mut self.terminal,
                self.config.terminal_capacity,
                self.config.terminal_overflow,
            ),
            QosTier::Files => (
                &mut self.files,
                self.config.files_capacity,
                OverflowPolicy::Reject,
            ),
        };

        if capacity == 0 {
            self.backpressure_events = self.backpressure_events.saturating_add(1);
            return EnqueueOutcome::Backpressure;
        }

        if queue.len() >= capacity {
            match overflow {
                OverflowPolicy::DropOldest => {
                    queue.pop_front();
                    queue.push_back(item);
                    if tier == QosTier::Terminal {
                        self.dropped_terminal = self.dropped_terminal.saturating_add(1);
                    }
                    return EnqueueOutcome::DroppedOldest;
                }
                OverflowPolicy::Reject => {
                    self.backpressure_events = self.backpressure_events.saturating_add(1);
                    return EnqueueOutcome::Backpressure;
                }
            }
        }

        queue.push_back(item);
        EnqueueOutcome::Queued
    }

    /// Dequeues the next frame according to priority, WRR weights, and anti-starvation.
    pub fn dequeue(&mut self) -> Option<(QosTier, T)> {
        // 1. Control always drains first.
        if let Some(item) = self.control.pop_front() {
            if !self.files.is_empty() {
                self.consecutive_high_tier = self.consecutive_high_tier.saturating_add(1);
            } else {
                self.consecutive_high_tier = 0;
            }
            return Some((QosTier::Control, item));
        }

        // 2. Anti-starvation: guarantee Files progress after a high-tier burst.
        if !self.files.is_empty()
            && self.consecutive_high_tier >= self.config.files_starvation_threshold
        {
            let item = self.files.pop_front()?;
            self.consecutive_high_tier = 0;
            self.starvation_grants = self.starvation_grants.saturating_add(1);
            if self.files_remaining > 0 {
                self.files_remaining -= 1;
            }
            return Some((QosTier::Files, item));
        }

        // 3. Weighted fair queuing across Chat, Terminal, and Files.
        if let Some(res) = self.try_dequeue_weighted() {
            return Some(res);
        }

        // Replenish WRR cycle quotas if any data queue still has frames.
        if !self.chat.is_empty() || !self.terminal.is_empty() || !self.files.is_empty() {
            self.chat_remaining = self.config.chat_weight;
            self.terminal_remaining = self.config.terminal_weight;
            self.files_remaining = self.config.files_weight;
            return self.try_dequeue_weighted();
        }

        self.consecutive_high_tier = 0;
        None
    }

    fn try_dequeue_weighted(&mut self) -> Option<(QosTier, T)> {
        if self.chat_remaining > 0 {
            if let Some(item) = self.chat.pop_front() {
                self.chat_remaining -= 1;
                self.record_high_tier_grant();
                return Some((QosTier::Chat, item));
            }
        }

        if self.terminal_remaining > 0 {
            if let Some(item) = self.terminal.pop_front() {
                self.terminal_remaining -= 1;
                self.record_high_tier_grant();
                return Some((QosTier::Terminal, item));
            }
        }

        if self.files_remaining > 0 {
            if let Some(item) = self.files.pop_front() {
                self.files_remaining -= 1;
                self.consecutive_high_tier = 0;
                return Some((QosTier::Files, item));
            }
        }

        None
    }

    fn record_high_tier_grant(&mut self) {
        if !self.files.is_empty() {
            self.consecutive_high_tier = self.consecutive_high_tier.saturating_add(1);
        } else {
            self.consecutive_high_tier = 0;
        }
    }

    /// Total frames currently queued across all tiers.
    pub fn len(&self) -> usize {
        self.control.len() + self.chat.len() + self.terminal.len() + self.files.len()
    }

    /// Returns `true` if all tier queues are empty.
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Number of frames currently queued in `tier`.
    pub fn tier_len(&self, tier: QosTier) -> usize {
        match tier {
            QosTier::Control => self.control.len(),
            QosTier::Chat => self.chat.len(),
            QosTier::Terminal => self.terminal.len(),
            QosTier::Files => self.files.len(),
        }
    }

    /// Returns a snapshot of queue depths and congestion/anti-starvation counters.
    pub fn metrics(&self) -> QosMetrics {
        QosMetrics {
            queued_control: self.control.len(),
            queued_chat: self.chat.len(),
            queued_terminal: self.terminal.len(),
            queued_files: self.files.len(),
            dropped_terminal: self.dropped_terminal,
            backpressure_events: self.backpressure_events,
            starvation_grants: self.starvation_grants,
        }
    }
}

// ---------------------------------------------------------------------------
// 3. Route Quality & Hysteresis Tracker
// ---------------------------------------------------------------------------

/// Transport path between a mobile client and the Hub.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RouteKind {
    LanDirect,
    CloudRelay,
}

impl RouteKind {
    /// Returns the alternate route.
    pub fn other(self) -> Self {
        match self {
            RouteKind::LanDirect => RouteKind::CloudRelay,
            RouteKind::CloudRelay => RouteKind::LanDirect,
        }
    }
}

/// Hysteresis and smoothing parameters for [`RouteHealthTracker`].
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct RouteConfig {
    /// EWMA smoothing factor for RTT and jitter (default `0.25`).
    pub ewma_alpha: f64,
    /// Minimum score improvement (ms) required to switch routes under normal conditions.
    pub switch_margin_ms: f64,
    /// Minimum dwell time (ms) after a route switch before switching again for latency.
    pub min_dwell_ms: u64,
    /// Consecutive failures on the active route that trigger immediate failover.
    pub max_consecutive_failures: u32,
    /// Weight applied to jitter when computing effective route score (`ewma + jitter * weight`).
    pub jitter_weight: f64,
}

impl Default for RouteConfig {
    fn default() -> Self {
        Self {
            ewma_alpha: 0.25,
            switch_margin_ms: 25.0,
            min_dwell_ms: 10_000,
            max_consecutive_failures: 3,
            jitter_weight: 0.5,
        }
    }
}

/// Per-route latency, jitter, and failure telemetry.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct RouteMetrics {
    pub ewma_rtt_ms: Option<f64>,
    pub jitter_ms: f64,
    pub consecutive_failures: u32,
    pub total_samples: u64,
    pub total_failures: u64,
    pub last_updated_ms: Option<u64>,
}

impl RouteMetrics {
    /// Effective latency score incorporating jitter penalty.
    pub fn effective_score_ms(&self, jitter_weight: f64) -> Option<f64> {
        self.ewma_rtt_ms
            .map(|rtt| rtt + self.jitter_ms * jitter_weight.max(0.0))
    }

    /// Returns `true` if consecutive failures are below `max_consecutive_failures`.
    pub fn is_healthy(&self, max_consecutive_failures: u32) -> bool {
        self.consecutive_failures < max_consecutive_failures
    }
}

/// Serializable snapshot of [`RouteHealthTracker`] state.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct RouteHealthSnapshot {
    pub active_route: RouteKind,
    pub last_switch_at_ms: Option<u64>,
    pub switch_count: u64,
    pub lan: RouteMetrics,
    pub cloud: RouteMetrics,
}

/// Tracks `LanDirect` and `CloudRelay` quality and recommends switches with hysteresis.
#[derive(Debug, Clone)]
pub struct RouteHealthTracker {
    config: RouteConfig,
    active_route: RouteKind,
    last_switch_at: Option<u64>,
    switch_count: u64,
    lan: RouteMetrics,
    cloud: RouteMetrics,
}

impl RouteHealthTracker {
    /// Creates a new tracker starting on `initial_route`.
    pub fn new(initial_route: RouteKind, mut config: RouteConfig) -> Self {
        config.ewma_alpha = config.ewma_alpha.clamp(0.01, 1.0);
        config.switch_margin_ms = config.switch_margin_ms.max(0.0);
        config.max_consecutive_failures = config.max_consecutive_failures.max(1);
        config.jitter_weight = config.jitter_weight.max(0.0);

        Self {
            config,
            active_route: initial_route,
            last_switch_at: None,
            switch_count: 0,
            lan: RouteMetrics::default(),
            cloud: RouteMetrics::default(),
        }
    }

    /// Creates a new tracker defaulting to `LanDirect` with [`RouteConfig::default`].
    pub fn with_defaults() -> Self {
        Self::new(RouteKind::LanDirect, RouteConfig::default())
    }

    /// Records a successful RTT measurement (in milliseconds) for `route`.
    pub fn record_rtt(&mut self, route: RouteKind, rtt_ms: f64, now_ms: u64) {
        if !rtt_ms.is_finite() {
            return;
        }
        let sample = rtt_ms.max(0.0);
        let alpha = self.config.ewma_alpha;
        let metrics = self.metrics_mut(route);

        metrics.consecutive_failures = 0;
        metrics.total_samples = metrics.total_samples.saturating_add(1);
        metrics.last_updated_ms = Some(now_ms);

        match metrics.ewma_rtt_ms {
            None => {
                metrics.ewma_rtt_ms = Some(sample);
                metrics.jitter_ms = 0.0;
            }
            Some(prev_ewma) => {
                let diff = (sample - prev_ewma).abs();
                metrics.jitter_ms = alpha * diff + (1.0 - alpha) * metrics.jitter_ms;
                metrics.ewma_rtt_ms = Some(alpha * sample + (1.0 - alpha) * prev_ewma);
            }
        }
    }

    /// Records a probe/connection failure for `route`.
    pub fn record_failure(&mut self, route: RouteKind, now_ms: u64) {
        let metrics = self.metrics_mut(route);
        metrics.consecutive_failures = metrics.consecutive_failures.saturating_add(1);
        metrics.total_failures = metrics.total_failures.saturating_add(1);
        metrics.last_updated_ms = Some(now_ms);
    }

    /// Evaluates route health at `now_ms`, applying hysteresis (`min_dwell_ms`,
    /// `switch_margin_ms`) and immediate failover on `max_consecutive_failures`.
    /// Updates `active_route` and `last_switch_at` when a switch occurs.
    pub fn recommended_route(&mut self, now_ms: u64) -> RouteKind {
        let current = self.active_route;
        let candidate = current.other();
        let current_m = *self.metrics(current);
        let candidate_m = *self.metrics(candidate);

        let max_fail = self.config.max_consecutive_failures;

        // 1. Immediate failover when the active route hits max consecutive failures
        //    and the alternate route is not also in a failed state.
        if current_m.consecutive_failures >= max_fail {
            if candidate_m.consecutive_failures < max_fail {
                self.switch_to(candidate, now_ms);
                return candidate;
            }
            return current;
        }

        // 2. Do not switch to an unhealthy candidate.
        if candidate_m.consecutive_failures >= max_fail {
            return current;
        }

        // 3. Enforce minimum dwell time after the previous switch.
        if let Some(last_switch) = self.last_switch_at {
            if now_ms.saturating_sub(last_switch) < self.config.min_dwell_ms {
                return current;
            }
        }

        // 4. Switch only if candidate's effective score beats current by at least switch_margin_ms.
        if let (Some(cur_score), Some(cand_score)) = (
            current_m.effective_score_ms(self.config.jitter_weight),
            candidate_m.effective_score_ms(self.config.jitter_weight),
        ) {
            if cur_score - cand_score >= self.config.switch_margin_ms {
                self.switch_to(candidate, now_ms);
                return candidate;
            }
        }

        current
    }

    fn switch_to(&mut self, next: RouteKind, now_ms: u64) {
        self.active_route = next;
        self.last_switch_at = Some(now_ms);
        self.switch_count = self.switch_count.saturating_add(1);
    }

    /// Currently active route.
    pub fn active_route(&self) -> RouteKind {
        self.active_route
    }

    /// Timestamp (ms) of the most recent route switch, if any.
    pub fn last_switch_at(&self) -> Option<u64> {
        self.last_switch_at
    }

    /// Metrics for `route`.
    pub fn metrics(&self, route: RouteKind) -> &RouteMetrics {
        match route {
            RouteKind::LanDirect => &self.lan,
            RouteKind::CloudRelay => &self.cloud,
        }
    }

    fn metrics_mut(&mut self, route: RouteKind) -> &mut RouteMetrics {
        match route {
            RouteKind::LanDirect => &mut self.lan,
            RouteKind::CloudRelay => &mut self.cloud,
        }
    }

    /// Returns a serializable snapshot of current route health and switch state.
    pub fn snapshot(&self) -> RouteHealthSnapshot {
        RouteHealthSnapshot {
            active_route: self.active_route,
            last_switch_at_ms: self.last_switch_at,
            switch_count: self.switch_count,
            lan: self.lan,
            cloud: self.cloud,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // -- ReplayJournal tests --

    #[test]
    fn replay_journal_assigns_monotonic_seqs_and_replays_window() {
        let mut journal = ReplayJournal::new(3);
        assert_eq!(journal.latest_seq(), 0);
        assert_eq!(journal.replay_since(0), ReplayResult::CaughtUp);

        assert_eq!(journal.push("f1"), 1);
        assert_eq!(journal.push("f2"), 2);
        assert_eq!(journal.push("f3"), 3);

        assert_eq!(journal.replay_since(3), ReplayResult::CaughtUp);
        assert_eq!(journal.replay_since(99), ReplayResult::CaughtUp);
        assert_eq!(
            journal.replay_since(0),
            ReplayResult::Frames(vec![(1, "f1"), (2, "f2"), (3, "f3")])
        );
        assert_eq!(
            journal.replay_since(1),
            ReplayResult::Frames(vec![(2, "f2"), (3, "f3")])
        );
        assert_eq!(
            journal.replay_since(2),
            ReplayResult::Frames(vec![(3, "f3")])
        );
    }

    #[test]
    fn replay_journal_evicts_oldest_and_signals_full_resync() {
        let mut journal = ReplayJournal::new(3);
        for i in 1..=5 {
            assert_eq!(journal.push(i * 10), i);
        }
        assert_eq!(journal.len(), 3);
        assert_eq!(journal.oldest_seq(), Some(3));
        assert_eq!(journal.latest_seq(), 5);
        assert_eq!(journal.evicted_count(), 2);

        // Client at seq 2 already has 1 and 2; frames 3, 4, 5 are all available.
        assert_eq!(
            journal.replay_since(2),
            ReplayResult::Frames(vec![(3, 30), (4, 40), (5, 50)])
        );

        // Client at seq 1 missed seq 2 which was evicted -> NeedsFullResync.
        assert_eq!(
            journal.replay_since(1),
            ReplayResult::NeedsFullResync {
                oldest_available: 3,
                latest: 5,
            }
        );
        assert_eq!(
            journal.replay_since(0),
            ReplayResult::NeedsFullResync {
                oldest_available: 3,
                latest: 5,
            }
        );
    }

    // -- QosScheduler tests --

    #[test]
    fn qos_control_drains_first_and_wrr_respects_weights() {
        let mut sched = QosScheduler::new(QosConfig {
            chat_weight: 4,
            terminal_weight: 2,
            files_weight: 1,
            files_starvation_threshold: 10,
            ..QosConfig::default()
        });

        for i in 0..8 {
            assert_eq!(sched.enqueue(QosTier::Chat, i), EnqueueOutcome::Queued);
            assert_eq!(sched.enqueue(QosTier::Terminal, i), EnqueueOutcome::Queued);
            assert_eq!(sched.enqueue(QosTier::Files, i), EnqueueOutcome::Queued);
        }
        assert_eq!(sched.enqueue(QosTier::Control, 99), EnqueueOutcome::Queued);
        assert_eq!(sched.enqueue(QosTier::Control, 100), EnqueueOutcome::Queued);

        // Control must drain first.
        assert_eq!(sched.dequeue(), Some((QosTier::Control, 99)));
        assert_eq!(sched.dequeue(), Some((QosTier::Control, 100)));

        // Next 7 grants follow 4:2:1 (Chat:Terminal:Files).
        let mut tiers = Vec::new();
        for _ in 0..7 {
            tiers.push(sched.dequeue().unwrap().0);
        }
        assert_eq!(
            tiers,
            vec![
                QosTier::Chat,
                QosTier::Chat,
                QosTier::Chat,
                QosTier::Chat,
                QosTier::Terminal,
                QosTier::Terminal,
                QosTier::Files,
            ]
        );
    }

    #[test]
    fn qos_anti_starvation_guarantees_files_progress_under_burst() {
        let mut sched = QosScheduler::new(QosConfig {
            chat_weight: 20,
            terminal_weight: 10,
            files_weight: 1,
            files_starvation_threshold: 4,
            ..QosConfig::default()
        });

        for i in 0..15 {
            sched.enqueue(QosTier::Chat, i);
        }
        sched.enqueue(QosTier::Files, 777);
        sched.enqueue(QosTier::Files, 888);

        let mut drained = Vec::new();
        for _ in 0..10 {
            drained.push(sched.dequeue().unwrap());
        }

        // After 4 consecutive Chat grants, Files gets guaranteed slot #5;
        // after another 4 Chat grants, Files gets guaranteed slot #10.
        assert_eq!(drained[4], (QosTier::Files, 777));
        assert_eq!(drained[9], (QosTier::Files, 888));
        assert_eq!(sched.metrics().starvation_grants, 2);
    }

    #[test]
    fn qos_terminal_congestion_supports_drop_oldest_and_backpressure() {
        // Default: DropOldest for Terminal
        let mut sched = QosScheduler::new(QosConfig {
            terminal_capacity: 2,
            terminal_overflow: OverflowPolicy::DropOldest,
            chat_capacity: 1,
            ..QosConfig::default()
        });

        assert_eq!(sched.enqueue(QosTier::Terminal, "t1"), EnqueueOutcome::Queued);
        assert_eq!(sched.enqueue(QosTier::Terminal, "t2"), EnqueueOutcome::Queued);
        assert_eq!(
            sched.enqueue(QosTier::Terminal, "t3"),
            EnqueueOutcome::DroppedOldest
        );
        assert_eq!(sched.metrics().dropped_terminal, 1);
        assert_eq!(sched.dequeue(), Some((QosTier::Terminal, "t2")));
        assert_eq!(sched.dequeue(), Some((QosTier::Terminal, "t3")));

        // Chat rejects on overflow with Backpressure
        assert_eq!(sched.enqueue(QosTier::Chat, "c1"), EnqueueOutcome::Queued);
        assert_eq!(
            sched.enqueue(QosTier::Chat, "c2"),
            EnqueueOutcome::Backpressure
        );
        assert_eq!(sched.metrics().backpressure_events, 1);

        // Explicit Reject mode for Terminal
        let mut strict = QosScheduler::new(QosConfig {
            terminal_capacity: 1,
            terminal_overflow: OverflowPolicy::Reject,
            ..QosConfig::default()
        });
        assert_eq!(strict.enqueue(QosTier::Terminal, "a"), EnqueueOutcome::Queued);
        assert_eq!(
            strict.enqueue(QosTier::Terminal, "b"),
            EnqueueOutcome::Backpressure
        );
        assert_eq!(strict.metrics().dropped_terminal, 0);
        assert_eq!(strict.metrics().backpressure_events, 1);
    }

    // -- RouteHealthTracker tests --

    #[test]
    fn route_health_ewma_rtt_and_jitter_calculation() {
        let mut tracker = RouteHealthTracker::with_defaults();
        tracker.record_rtt(RouteKind::LanDirect, 20.0, 1_000);
        let m1 = tracker.metrics(RouteKind::LanDirect);
        assert_eq!(m1.ewma_rtt_ms, Some(20.0));
        assert_eq!(m1.jitter_ms, 0.0);

        // alpha = 0.25:
        // diff = |60 - 20| = 40
        // jitter = 0.25 * 40 + 0.75 * 0 = 10.0
        // ewma = 0.25 * 60 + 0.75 * 20 = 30.0
        tracker.record_rtt(RouteKind::LanDirect, 60.0, 2_000);
        let m2 = tracker.metrics(RouteKind::LanDirect);
        assert!((m2.ewma_rtt_ms.unwrap() - 30.0).abs() < 1e-9);
        assert!((m2.jitter_ms - 10.0).abs() < 1e-9);
    }

    #[test]
    fn route_health_hysteresis_prevents_flapping() {
        let mut tracker = RouteHealthTracker::new(
            RouteKind::LanDirect,
            RouteConfig {
                ewma_alpha: 0.25,
                switch_margin_ms: 25.0,
                min_dwell_ms: 10_000,
                max_consecutive_failures: 3,
                jitter_weight: 0.0,
            },
        );

        // LAN is 60ms, Cloud is 45ms -> diff is 15ms < 25ms margin -> stay on LAN.
        tracker.record_rtt(RouteKind::LanDirect, 60.0, 1_000);
        tracker.record_rtt(RouteKind::CloudRelay, 45.0, 1_000);
        assert_eq!(tracker.recommended_route(1_000), RouteKind::LanDirect);

        // LAN degrades to 120ms (first sample on fresh tracker: let's push EWMA up)
        for t in (2_000..=10_000).step_by(1_000) {
            tracker.record_rtt(RouteKind::LanDirect, 120.0, t);
            tracker.record_rtt(RouteKind::CloudRelay, 40.0, t);
        }
        // Now LAN EWMA >> Cloud EWMA + 25ms -> switches to CloudRelay at t = 10_000.
        assert_eq!(tracker.recommended_route(10_000), RouteKind::CloudRelay);
        assert_eq!(tracker.last_switch_at(), Some(10_000));

        // LAN suddenly recovers to 5ms at t = 12_000, but min_dwell_ms (10_000) has not elapsed!
        for t in (11_000..=15_000).step_by(500) {
            tracker.record_rtt(RouteKind::LanDirect, 5.0, t);
        }
        assert_eq!(tracker.recommended_route(15_000), RouteKind::CloudRelay);

        // After dwell time expires (t = 20_000), switches cleanly back to LanDirect.
        assert_eq!(tracker.recommended_route(20_000), RouteKind::LanDirect);
        assert_eq!(tracker.last_switch_at(), Some(20_000));
        assert_eq!(tracker.snapshot().switch_count, 2);
    }

    #[test]
    fn route_health_immediate_failover_bypasses_dwell_time() {
        let mut tracker = RouteHealthTracker::new(
            RouteKind::LanDirect,
            RouteConfig {
                ewma_alpha: 0.25,
                switch_margin_ms: 25.0,
                min_dwell_ms: 30_000,
                max_consecutive_failures: 3,
                jitter_weight: 0.5,
            },
        );

        // Initial switch to CloudRelay at t = 5_000
        tracker.record_rtt(RouteKind::LanDirect, 150.0, 5_000);
        tracker.record_rtt(RouteKind::CloudRelay, 40.0, 5_000);
        assert_eq!(tracker.recommended_route(5_000), RouteKind::CloudRelay);

        // 2 failures on CloudRelay: not yet at threshold (3)
        tracker.record_failure(RouteKind::CloudRelay, 6_000);
        tracker.record_failure(RouteKind::CloudRelay, 7_000);
        assert_eq!(tracker.recommended_route(7_000), RouteKind::CloudRelay);

        // 3rd consecutive failure: immediate failover to LanDirect even though dwell time (30s) hasn't passed.
        tracker.record_failure(RouteKind::CloudRelay, 8_000);
        assert_eq!(tracker.recommended_route(8_000), RouteKind::LanDirect);
        assert_eq!(tracker.last_switch_at(), Some(8_000));

        // If both routes hit max_consecutive_failures, stay put instead of flapping.
        tracker.record_failure(RouteKind::LanDirect, 9_000);
        tracker.record_failure(RouteKind::LanDirect, 10_000);
        tracker.record_failure(RouteKind::LanDirect, 11_000);
        assert_eq!(tracker.recommended_route(11_000), RouteKind::LanDirect);
    }
}
