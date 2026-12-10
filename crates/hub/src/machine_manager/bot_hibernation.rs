//! Bot Hibernation & On-Demand Wake (Phase 1).
//!
//! Idle Bot terminals are gracefully torn down on the node (keeping their `terminal_id`,
//! `terminal_sessions` row, `workspace_group_id`, and `terminal_bots` row intact) and
//! woken lazily on demand when a message, ask answer, reminder, or UI open arrives.
//!
//! State machine on `terminal_bots.sleep_state`:
//!   `active` -> `hibernating` -> `hibernated`
//!   `hibernating` -> `active` (rejected / timeout)
//!   `hibernated` | `wake_failed` -> `waking` -> `active` (on `TerminalPromptReady`)
//!   `waking` -> `wake_failed` (on `TerminalWakeError`, machine disconnect, or 30s timeout)

use std::sync::Arc;
use std::time::{Duration, Instant};

use offdesk_protocol::{
    AgentPermissionMode, AgentRunStatus, BotSleepState, BrowserEvent, HubToMachine, ResourceStats,
    RunAgent, TerminalInfo, TERMINAL_HIBERNATE_CAPABILITY,
};
use tokio::sync::oneshot;

use super::MachineManager;
use crate::db::agent_runs;
use crate::db::now_ms;
use crate::db::terminal_bots::{self, BotResumeSnapshot, TerminalBotRow};
use crate::db::terminal_sessions;

/// How often the background idle Bot reaper ticks.
pub const HIBERNATION_TICK: Duration = Duration::from_secs(60);
/// Minimum time a freshly-woken Bot stays awake before auto-hibernation (anti-thrash).
pub const MIN_AWAKE_AFTER_WAKE: Duration = Duration::from_secs(5 * 60);
/// Human keyboard/paste input exclusion window before auto-hibernation.
pub const HUMAN_INPUT_HIBERNATION_GUARD: Duration = Duration::from_secs(5 * 60);
/// Active `offdesk msg wait` exclusion window before auto-hibernation.
pub const MSG_WAIT_HIBERNATION_GUARD: Duration = Duration::from_secs(60);
/// Default timeout waiting for `TerminalPromptReady` after sending `WakeTerminal`.
pub const DEFAULT_WAKE_TIMEOUT: Duration = Duration::from_secs(30);
/// Default timeout waiting for `TerminalHibernated` / `TerminalHibernateRejected` on manual hibernate.
pub const DEFAULT_HIBERNATE_TIMEOUT: Duration = Duration::from_secs(15);
/// Best-effort budget for refreshing a Bot's preview before sending `HibernateTerminal`.
const PREVIEW_REFRESH_BUDGET: Duration = Duration::from_secs(2);
/// Fallback timeout for reaper-initiated `hibernating` if the node never answers.
const REAPER_HIBERNATE_WATCHDOG: Duration = Duration::from_secs(30);

/// Machine memory/swap pressure tier used by the idle Bot reaper.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MemoryPressure {
    Normal,
    Elevated,
    Critical,
}

/// Classify a machine's memory & swap pressure from `ResourceStats`.
pub fn classify_memory_pressure(stats: Option<&ResourceStats>) -> MemoryPressure {
    let Some(stats) = stats else {
        return MemoryPressure::Normal;
    };
    let ram_pct = if stats.memory_total > 0 {
        (stats.memory_used as f64) * 100.0 / (stats.memory_total as f64)
    } else {
        0.0
    };
    let swap_pct = if stats.swap_total > 0 {
        (stats.swap_used as f64) * 100.0 / (stats.swap_total as f64)
    } else {
        0.0
    };
    if ram_pct >= 88.0 || swap_pct >= 85.0 {
        MemoryPressure::Critical
    } else if ram_pct >= 75.0 || swap_pct >= 60.0 {
        MemoryPressure::Elevated
    } else {
        MemoryPressure::Normal
    }
}

/// Effective idle TTL (in milliseconds) for a Bot given machine pressure, role, and
/// optional per-Bot override (`idle_ttl_minutes`).
pub fn effective_idle_ttl_ms(
    pressure: MemoryPressure,
    is_manager: bool,
    override_minutes: Option<i64>,
) -> i64 {
    let tier_minutes: i64 = match (pressure, is_manager) {
        (MemoryPressure::Normal, false) => 30,
        (MemoryPressure::Normal, true) => 60,
        (MemoryPressure::Elevated, false) => 10,
        (MemoryPressure::Elevated, true) => 20,
        (MemoryPressure::Critical, false) => 3,
        (MemoryPressure::Critical, true) => 5,
    };
    let minutes = match (pressure, override_minutes) {
        (MemoryPressure::Normal, Some(custom)) => custom,
        (_, Some(custom)) => custom.min(tier_minutes),
        (_, None) => tier_minutes,
    };
    minutes.max(1) * 60 * 1000
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HibernateError {
    NotFound(String),
    Conflict(String),
    Internal(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WakeError {
    NotFound,
    MachineOffline(String),
    Unsupported(String),
    Conflict(String),
    Internal(String),
}

impl MachineManager {
    /// Start the periodic idle Bot hibernation reaper task (ticks every 60s).
    pub fn start_bot_hibernation_task(self: &Arc<Self>) {
        let manager = Arc::clone(self);
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(HIBERNATION_TICK);
            interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            // Skip immediate first tick at startup so machines have a moment to connect.
            interval.tick().await;
            loop {
                interval.tick().await;
                manager.reap_idle_bots_once(now_ms()).await;
            }
        });
    }

    /// Broadcast a `BrowserEvent::BotSleepStateChanged` event for a Bot.
    pub(crate) fn emit_bot_sleep_state(
        &self,
        user_id: String,
        bot_id: String,
        machine_id: String,
        terminal_id: String,
        sleep_state: BotSleepState,
        hibernated_at: Option<i64>,
    ) {
        self.send_event(
            Some(user_id),
            BrowserEvent::BotSleepStateChanged {
                bot_id,
                machine_id,
                terminal_id,
                sleep_state,
                hibernated_at,
            },
        );
    }

    fn wake_lock_for(&self, terminal_id: &str) -> Arc<tokio::sync::Mutex<()>> {
        let mut locks = self.bot_wake_locks.lock().unwrap();
        locks
            .entry(terminal_id.to_string())
            .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
            .clone()
    }

    fn cancel_wake_watchdog(&self, terminal_id: &str) {
        if let Some(handle) = self.bot_wake_watchdogs.lock().unwrap().remove(terminal_id) {
            handle.abort();
        }
    }

    fn cancel_hibernate_watchdog(&self, terminal_id: &str) {
        if let Some(handle) = self.bot_hibernate_watchdogs.lock().unwrap().remove(terminal_id) {
            handle.abort();
        }
    }

    fn in_wake_cooldown(&self, terminal_id: &str) -> bool {
        self.bot_woke_at
            .lock()
            .unwrap()
            .get(terminal_id)
            .is_some_and(|at| at.elapsed() < MIN_AWAKE_AFTER_WAKE)
    }

    fn has_active_viewers(&self, machine_id: &str, terminal_id: &str) -> bool {
        self.attach_router
            .get()
            .is_some_and(|router| router.has_viewers(machine_id, terminal_id))
    }

    fn arm_wake_watchdog(
        &self,
        bot_id: String,
        user_id: String,
        machine_id: String,
        terminal_id: String,
        hibernated_at: Option<i64>,
    ) {
        self.cancel_wake_watchdog(&terminal_id);
        let timeout = self.wake_timeout;
        let db = self.db.clone();
        let event_tx = self.event_tx.clone();
        let event_history = self.event_history.clone();
        let next_event_seq = self.next_event_seq.clone();
        let watchdogs = self.bot_wake_watchdogs.clone();
        let insert_key = terminal_id.clone();

        let task = tokio::spawn(async move {
            tokio::time::sleep(timeout).await;
            watchdogs.lock().unwrap().remove(&terminal_id);
            let transitioned = db
                .get()
                .ok()
                .and_then(|conn| {
                    terminal_bots::compare_and_set_sleep_state(
                        &conn,
                        &bot_id,
                        &[BotSleepState::Waking],
                        BotSleepState::WakeFailed,
                        None,
                    )
                    .ok()
                })
                .unwrap_or(false);
            if transitioned {
                tracing::warn!(
                    bot_id = %bot_id,
                    machine_id = %machine_id,
                    terminal_id = %terminal_id,
                    "Bot wake timed out waiting for TerminalPromptReady; transitioning to wake_failed"
                );
                super::publish_browser_event(
                    &event_tx,
                    &event_history,
                    &next_event_seq,
                    Some(user_id),
                    BrowserEvent::BotSleepStateChanged {
                        bot_id,
                        machine_id,
                        terminal_id,
                        sleep_state: BotSleepState::WakeFailed,
                        hibernated_at,
                    },
                );
            }
        });
        self.bot_wake_watchdogs
            .lock()
            .unwrap()
            .insert(insert_key, task.abort_handle());
    }

    fn arm_reaper_hibernate_watchdog(
        &self,
        bot_id: String,
        user_id: String,
        machine_id: String,
        terminal_id: String,
    ) {
        self.cancel_hibernate_watchdog(&terminal_id);
        let db = self.db.clone();
        let event_tx = self.event_tx.clone();
        let event_history = self.event_history.clone();
        let next_event_seq = self.next_event_seq.clone();
        let watchdogs = self.bot_hibernate_watchdogs.clone();
        let insert_key = terminal_id.clone();

        let task = tokio::spawn(async move {
            tokio::time::sleep(REAPER_HIBERNATE_WATCHDOG).await;
            watchdogs.lock().unwrap().remove(&terminal_id);
            let reverted = db
                .get()
                .ok()
                .and_then(|conn| {
                    terminal_bots::compare_and_set_sleep_state(
                        &conn,
                        &bot_id,
                        &[BotSleepState::Hibernating],
                        BotSleepState::Active,
                        Some(None),
                    )
                    .ok()
                })
                .unwrap_or(false);
            if reverted {
                tracing::warn!(
                    bot_id = %bot_id,
                    machine_id = %machine_id,
                    terminal_id = %terminal_id,
                    "Hibernate RPC timed out; reverting Bot to active"
                );
                super::publish_browser_event(
                    &event_tx,
                    &event_history,
                    &next_event_seq,
                    Some(user_id),
                    BrowserEvent::BotSleepStateChanged {
                        bot_id,
                        machine_id,
                        terminal_id,
                        sleep_state: BotSleepState::Active,
                        hibernated_at: None,
                    },
                );
            }
        });
        self.bot_hibernate_watchdogs
            .lock()
            .unwrap()
            .insert(insert_key, task.abort_handle());
    }

    /// Run one idle-reaper pass across all connected machines that advertise
    /// `TERMINAL_HIBERNATE_CAPABILITY`. Returns the number of `HibernateTerminal` RPCs sent.
    pub async fn reap_idle_bots_once(&self, now: i64) -> usize {
        let snapshots: Vec<(String, Option<ResourceStats>, std::collections::HashMap<String, TerminalInfo>)> = {
            let machines = self.machines.lock().await;
            machines
                .iter()
                .filter(|(_, conn)| {
                    conn.capabilities
                        .iter()
                        .any(|c| c == TERMINAL_HIBERNATE_CAPABILITY)
                })
                .map(|(mid, conn)| {
                    (mid.clone(), conn.latest_stats.clone(), conn.terminals.clone())
                })
                .collect()
        };

        let mut sent = 0;
        for (machine_id, stats, terminals) in snapshots {
            let pressure = classify_memory_pressure(stats.as_ref());
            let bots = {
                let Ok(db) = self.db.get() else { continue };
                match terminal_bots::list_active_bots_on_machine(&db, &machine_id) {
                    Ok(bots) => bots,
                    Err(e) => {
                        tracing::warn!(machine_id = %machine_id, "hibernate reaper list bots: {e}");
                        continue;
                    }
                }
            };

            struct Candidate {
                bot: TerminalBotRow,
                last_active_ms: i64,
                estimated_bytes: u64,
            }

            let mut candidates = Vec::new();
            for bot in bots {
                if bot.sleep_state != BotSleepState::Active || bot.keep_awake {
                    continue;
                }
                let Some(term) = terminals.get(&bot.terminal_id).filter(|t| t.reachable) else {
                    continue;
                };
                if self.in_wake_cooldown(&bot.terminal_id) {
                    continue;
                }
                if self.has_active_viewers(&machine_id, &bot.terminal_id) {
                    continue;
                }
                if self.human_input_within(&bot.terminal_id, HUMAN_INPUT_HIBERNATION_GUARD) {
                    continue;
                }
                if self.msg_wait_within(&bot.terminal_id, MSG_WAIT_HIBERNATION_GUARD) {
                    continue;
                }
                if term.attention.is_some() {
                    continue;
                }

                let (has_pending, latest_run, has_hooks) = {
                    let Ok(db) = self.db.get() else { continue };
                    let pending = terminal_bots::has_pending_deliveries_or_running_routines(&db, &bot.id)
                        .unwrap_or(true);
                    if pending {
                        (true, None, false)
                    } else {
                        let run = agent_runs::latest_for_terminal(&db, &bot.terminal_id)
                            .ok()
                            .flatten();
                        let hooks = run
                            .as_ref()
                            .and_then(|r| agent_runs::has_hook_signal(&db, &r.id).ok())
                            .unwrap_or(false);
                        (false, run, hooks)
                    }
                };
                if has_pending {
                    continue;
                }

                if let Some(run) = &latest_run {
                    if matches!(run.status, AgentRunStatus::Starting | AgentRunStatus::Waiting) {
                        continue;
                    }
                }

                let mut last_active_ms = term.last_activity_ms.unwrap_or(0);
                if let Some(run) = &latest_run {
                    last_active_ms = last_active_ms.max(run.updated_at);
                }
                if last_active_ms == 0 {
                    last_active_ms = bot.updated_at;
                }

                let ttl_ms = effective_idle_ttl_ms(pressure, bot.is_manager, bot.idle_ttl_minutes);
                let idle_ms = now.saturating_sub(last_active_ms);
                let working = latest_run
                    .as_ref()
                    .is_some_and(|r| r.status == AgentRunStatus::Working);
                let required_idle_ms = if working && has_hooks {
                    ttl_ms.saturating_mul(2)
                } else {
                    ttl_ms
                };
                if idle_ms < required_idle_ms {
                    continue;
                }

                let estimated_bytes = self
                    .bot_last_freed_bytes
                    .lock()
                    .unwrap()
                    .get(&bot.terminal_id)
                    .copied()
                    .unwrap_or(0);
                candidates.push(Candidate {
                    bot,
                    last_active_ms,
                    estimated_bytes,
                });
            }

            match pressure {
                MemoryPressure::Normal => {
                    // Oldest idle first.
                    candidates.sort_by_key(|c| c.last_active_ms);
                }
                MemoryPressure::Elevated | MemoryPressure::Critical => {
                    // Largest previously observed footprint first, tie-broken by oldest idle.
                    candidates.sort_by(|a, b| {
                        b.estimated_bytes
                            .cmp(&a.estimated_bytes)
                            .then_with(|| a.last_active_ms.cmp(&b.last_active_ms))
                    });
                }
            }

            for candidate in candidates {
                let bot = candidate.bot;
                let claimed = self
                    .db
                    .get()
                    .ok()
                    .and_then(|conn| {
                        terminal_bots::compare_and_set_sleep_state(
                            &conn,
                            &bot.id,
                            &[BotSleepState::Active],
                            BotSleepState::Hibernating,
                            Some(None),
                        )
                        .ok()
                    })
                    .unwrap_or(false);
                if !claimed {
                    continue;
                }

                self.emit_bot_sleep_state(
                    bot.user_id.clone(),
                    bot.id.clone(),
                    bot.machine_id.clone(),
                    bot.terminal_id.clone(),
                    BotSleepState::Hibernating,
                    None,
                );

                // Best-effort preview refresh so the Bot list stays up-to-date while asleep.
                let target = (
                    bot.id.clone(),
                    bot.user_id.clone(),
                    bot.machine_id.clone(),
                    bot.terminal_id.clone(),
                );
                let _ = tokio::time::timeout(
                    PREVIEW_REFRESH_BUDGET,
                    crate::bot_previews::refresh_bot(self, &target),
                )
                .await;

                let request_id = uuid::Uuid::new_v4().to_string();
                let msg = HubToMachine::HibernateTerminal {
                    request_id,
                    terminal_id: bot.terminal_id.clone(),
                    require_idle: true,
                };
                if self.send_to_machine(&bot.machine_id, msg).await.is_err() {
                    if let Ok(conn) = self.db.get() {
                        let _ = terminal_bots::compare_and_set_sleep_state(
                            &conn,
                            &bot.id,
                            &[BotSleepState::Hibernating],
                            BotSleepState::Active,
                            Some(None),
                        );
                    }
                    self.emit_bot_sleep_state(
                        bot.user_id.clone(),
                        bot.id.clone(),
                        bot.machine_id.clone(),
                        bot.terminal_id.clone(),
                        BotSleepState::Active,
                        None,
                    );
                    continue;
                }

                self.arm_reaper_hibernate_watchdog(
                    bot.id,
                    bot.user_id,
                    bot.machine_id,
                    bot.terminal_id,
                );
                sent += 1;
            }
        }
        sent
    }

    /// Manually hibernate a Bot (owner-triggered via `POST /api/terminal-bots/{id}/hibernate`).
    /// Waits for the node's `TerminalHibernated` or `TerminalHibernateRejected` response.
    pub async fn hibernate_bot(&self, user_id: &str, bot_id: &str) -> Result<(), HibernateError> {
        self.hibernate_bot_inner(user_id, bot_id, false).await
    }

    /// Gracefully hot-upgrade an adopted Bot's agent hooks and permissions in place:
    /// hibernates the terminal only when idle (`require_idle: true`) so active work is never
    /// interrupted, then immediately wakes it under the same `terminal_id` so the node injects
    /// managed Claude settings/hooks, Codex notify hooks, and Bot permission flags.
    /// If the Bot is already `hibernated` or `wake_failed`, wakes it directly.
    pub async fn upgrade_bot_hooks(
        &self,
        user_id: &str,
        bot_id: &str,
    ) -> Result<BotSleepState, HibernateError> {
        let bot = {
            let conn = self
                .db
                .get()
                .map_err(|e| HibernateError::Internal(e.to_string()))?;
            terminal_bots::get_bot(&conn, user_id, bot_id)
                .map_err(|e| HibernateError::Internal(e.to_string()))?
                .filter(|b| b.archived_at.is_none())
                .ok_or_else(|| HibernateError::NotFound("Bot not found".into()))?
        };

        match bot.sleep_state {
            BotSleepState::Active => {
                // Refuse immediately if Hub already knows the agent is mid-turn or waiting on a prompt.
                let busy_run = {
                    let conn = self
                        .db
                        .get()
                        .map_err(|e| HibernateError::Internal(e.to_string()))?;
                    agent_runs::latest_for_terminal(&conn, &bot.terminal_id)
                        .ok()
                        .flatten()
                        .is_some_and(|r| {
                            r.ended_at.is_none()
                                && matches!(r.status, AgentRunStatus::Working | AgentRunStatus::Waiting)
                        })
                };
                if busy_run {
                    return Err(HibernateError::Conflict(
                        "Bot is currently busy; wait until it is idle before upgrading hooks".into(),
                    ));
                }
                self.hibernate_bot_inner(user_id, bot_id, true).await?;
            }
            BotSleepState::Hibernated | BotSleepState::WakeFailed => {}
            BotSleepState::Hibernating => {
                return Err(HibernateError::Conflict(
                    "Bot is currently hibernating; retry shortly".into(),
                ));
            }
            BotSleepState::Waking => {
                return Ok(BotSleepState::Waking);
            }
        }

        self.ensure_bot_awake(&bot.id).await.map_err(|e| match e {
            WakeError::NotFound => HibernateError::NotFound("Bot not found".into()),
            WakeError::MachineOffline(m)
            | WakeError::Unsupported(m)
            | WakeError::Conflict(m) => HibernateError::Conflict(m),
            WakeError::Internal(m) => HibernateError::Internal(m),
        })
    }

    async fn hibernate_bot_inner(
        &self,
        user_id: &str,
        bot_id: &str,
        require_idle: bool,
    ) -> Result<(), HibernateError> {
        let bot = {
            let conn = self
                .db
                .get()
                .map_err(|e| HibernateError::Internal(e.to_string()))?;
            terminal_bots::get_bot(&conn, user_id, bot_id)
                .map_err(|e| HibernateError::Internal(e.to_string()))?
                .filter(|b| b.archived_at.is_none())
                .ok_or_else(|| HibernateError::NotFound("Bot not found".into()))?
        };

        match bot.sleep_state {
            BotSleepState::Hibernated => return Ok(()),
            BotSleepState::Hibernating => {
                return Err(HibernateError::Conflict("Bot is already hibernating".into()));
            }
            BotSleepState::Waking => {
                return Err(HibernateError::Conflict("Bot is currently waking up".into()));
            }
            BotSleepState::WakeFailed => {
                return Err(HibernateError::Conflict("Bot is not active".into()));
            }
            BotSleepState::Active => {}
        }

        // Check machine online, capability, and terminal reachability.
        let (online, supported, reachable) = {
            let machines = self.machines.lock().await;
            match machines.get(&bot.machine_id) {
                None => (false, false, false),
                Some(conn) => {
                    let supported = conn
                        .capabilities
                        .iter()
                        .any(|c| c == TERMINAL_HIBERNATE_CAPABILITY);
                    let reachable = conn
                        .terminals
                        .get(&bot.terminal_id)
                        .is_some_and(|t| t.reachable);
                    (true, supported, reachable)
                }
            }
        };
        if !online {
            return Err(HibernateError::Conflict("Bot's machine is offline".into()));
        }
        if !supported {
            return Err(HibernateError::Conflict(
                "Machine does not support terminal hibernation".into(),
            ));
        }
        if !reachable {
            return Err(HibernateError::Conflict(
                "Bot's terminal is not reachable".into(),
            ));
        }

        let claimed = {
            let conn = self
                .db
                .get()
                .map_err(|e| HibernateError::Internal(e.to_string()))?;
            terminal_bots::compare_and_set_sleep_state(
                &conn,
                &bot.id,
                &[BotSleepState::Active],
                BotSleepState::Hibernating,
                Some(None),
            )
            .map_err(|e| HibernateError::Internal(e.to_string()))?
        };
        if !claimed {
            return Err(HibernateError::Conflict(
                "Bot sleep state changed concurrently".into(),
            ));
        }

        self.emit_bot_sleep_state(
            bot.user_id.clone(),
            bot.id.clone(),
            bot.machine_id.clone(),
            bot.terminal_id.clone(),
            BotSleepState::Hibernating,
            None,
        );

        let target = (
            bot.id.clone(),
            bot.user_id.clone(),
            bot.machine_id.clone(),
            bot.terminal_id.clone(),
        );
        let _ = tokio::time::timeout(
            PREVIEW_REFRESH_BUDGET,
            crate::bot_previews::refresh_bot(self, &target),
        )
        .await;

        let request_id = uuid::Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel();
        self.hibernate_waiters
            .lock()
            .unwrap()
            .insert(request_id.clone(), (bot.machine_id.clone(), tx));

        let send_res = self
            .send_to_machine(
                &bot.machine_id,
                HubToMachine::HibernateTerminal {
                    request_id: request_id.clone(),
                    terminal_id: bot.terminal_id.clone(),
                    require_idle,
                },
            )
            .await;

        if send_res.is_err() {
            self.hibernate_waiters.lock().unwrap().remove(&request_id);
            self.revert_hibernating_to_active(&bot);
            return Err(HibernateError::Conflict("Bot's machine is offline".into()));
        }

        match tokio::time::timeout(self.hibernate_timeout, rx).await {
            Ok(Ok(Ok(()))) => Ok(()),
            Ok(Ok(Err(reason))) => Err(HibernateError::Conflict(reason)),
            Ok(Err(_)) | Err(_) => {
                self.hibernate_waiters.lock().unwrap().remove(&request_id);
                self.revert_hibernating_to_active(&bot);
                Err(HibernateError::Conflict(
                    "Hibernate request timed out".into(),
                ))
            }
        }
    }

    fn revert_hibernating_to_active(&self, bot: &TerminalBotRow) {
        let reverted = self
            .db
            .get()
            .ok()
            .and_then(|conn| {
                terminal_bots::compare_and_set_sleep_state(
                    &conn,
                    &bot.id,
                    &[BotSleepState::Hibernating],
                    BotSleepState::Active,
                    Some(None),
                )
                .ok()
            })
            .unwrap_or(false);
        if reverted {
            self.emit_bot_sleep_state(
                bot.user_id.clone(),
                bot.id.clone(),
                bot.machine_id.clone(),
                bot.terminal_id.clone(),
                BotSleepState::Active,
                None,
            );
        }
    }

    /// Single-flight on-demand wake for a Bot. Idempotent when already `active` or `waking`.
    /// Transitions `hibernated | wake_failed -> waking`, sends `HubToMachine::WakeTerminal`,
    /// and starts the 30s timeout watchdog (`waking -> wake_failed`).
    pub async fn ensure_bot_awake(&self, bot_id: &str) -> Result<BotSleepState, WakeError> {
        let initial = {
            let conn = self
                .db
                .get()
                .map_err(|e| WakeError::Internal(e.to_string()))?;
            terminal_bots::find_bot_by_id(&conn, bot_id)
                .map_err(|e| WakeError::Internal(e.to_string()))?
                .filter(|b| b.archived_at.is_none())
                .ok_or(WakeError::NotFound)?
        };

        let lock = self.wake_lock_for(&initial.terminal_id);
        let _guard = lock.lock().await;

        let bot = {
            let conn = self
                .db
                .get()
                .map_err(|e| WakeError::Internal(e.to_string()))?;
            terminal_bots::find_bot_by_id(&conn, bot_id)
                .map_err(|e| WakeError::Internal(e.to_string()))?
                .filter(|b| b.archived_at.is_none())
                .ok_or(WakeError::NotFound)?
        };

        match bot.sleep_state {
            BotSleepState::Active => return Ok(BotSleepState::Active),
            BotSleepState::Waking => return Ok(BotSleepState::Waking),
            BotSleepState::Hibernating => {
                return Err(WakeError::Conflict(
                    "Bot is currently hibernating; retry shortly".into(),
                ));
            }
            BotSleepState::Hibernated | BotSleepState::WakeFailed => {}
        }

        let (online, supported) = {
            let machines = self.machines.lock().await;
            match machines.get(&bot.machine_id) {
                None => (false, false),
                Some(conn) => (
                    true,
                    conn.capabilities
                        .iter()
                        .any(|c| c == TERMINAL_HIBERNATE_CAPABILITY),
                ),
            }
        };
        if !online {
            return Err(WakeError::MachineOffline(
                "Bot's machine is offline".into(),
            ));
        }
        if !supported {
            return Err(WakeError::Unsupported(
                "Machine does not support terminal hibernation/wake".into(),
            ));
        }

        let (claimed, session_fallback) = {
            let conn = self
                .db
                .get()
                .map_err(|e| WakeError::Internal(e.to_string()))?;
            let claimed = terminal_bots::compare_and_set_sleep_state(
                &conn,
                &bot.id,
                &[BotSleepState::Hibernated, BotSleepState::WakeFailed],
                BotSleepState::Waking,
                None,
            )
            .map_err(|e| WakeError::Internal(e.to_string()))?;
            let session = terminal_sessions::find_by_id(&conn, &bot.terminal_id)
                .ok()
                .flatten();
            (claimed, session)
        };
        if !claimed {
            // Another path transitioned it concurrently; return its current state.
            let latest = self
                .db
                .get()
                .ok()
                .and_then(|c| terminal_bots::find_bot_by_id(&c, bot_id).ok().flatten())
                .map(|b| b.sleep_state)
                .unwrap_or(BotSleepState::Waking);
            return Ok(latest);
        }

        self.emit_bot_sleep_state(
            bot.user_id.clone(),
            bot.id.clone(),
            bot.machine_id.clone(),
            bot.terminal_id.clone(),
            BotSleepState::Waking,
            bot.hibernated_at,
        );

        let snapshot = bot.parsed_resume();
        let cwd = snapshot
            .as_ref()
            .map(|s| s.cwd.clone())
            .filter(|c| !c.is_empty())
            .or_else(|| session_fallback.as_ref().map(|s| s.cwd.clone()))
            .unwrap_or_else(|| "~".to_string());
        let cols = snapshot
            .as_ref()
            .map(|s| s.cols)
            .filter(|&c| c > 0)
            .or_else(|| {
                session_fallback
                    .as_ref()
                    .and_then(|s| u16::try_from(s.cols).ok())
                    .filter(|&c| c > 0)
            })
            .unwrap_or(120);
        let rows = snapshot
            .as_ref()
            .map(|s| s.rows)
            .filter(|&r| r > 0)
            .or_else(|| {
                session_fallback
                    .as_ref()
                    .and_then(|s| u16::try_from(s.rows).ok())
                    .filter(|&r| r > 0)
            })
            .unwrap_or(36);
        let resume_argv = snapshot
            .as_ref()
            .map(|s| s.argv.clone())
            .unwrap_or_default();
        let agent = snapshot
            .as_ref()
            .and_then(|s| s.agent)
            .or_else(|| bot.engine.as_deref().map(RunAgent::from_name));
        let is_bot = snapshot.as_ref().map(|s| s.bot).unwrap_or(true);
        let permission_mode = snapshot
            .as_ref()
            .and_then(|s| s.permission_mode)
            .or(Some(AgentPermissionMode::Auto));

        let wake_msg = HubToMachine::WakeTerminal {
            request_id: uuid::Uuid::new_v4().to_string(),
            terminal_id: bot.terminal_id.clone(),
            cwd,
            cols,
            rows,
            resume_argv,
            agent,
            bot: is_bot,
            manager: bot.is_manager,
            permission_mode,
            bot_name: Some(bot.name.clone()),
            bot_handle: Some(bot.handle.clone()),
        };

        if self.send_to_machine(&bot.machine_id, wake_msg).await.is_err() {
            if let Ok(conn) = self.db.get() {
                let _ = terminal_bots::compare_and_set_sleep_state(
                    &conn,
                    &bot.id,
                    &[BotSleepState::Waking],
                    BotSleepState::WakeFailed,
                    None,
                );
            }
            self.emit_bot_sleep_state(
                bot.user_id.clone(),
                bot.id.clone(),
                bot.machine_id.clone(),
                bot.terminal_id.clone(),
                BotSleepState::WakeFailed,
                bot.hibernated_at,
            );
            return Err(WakeError::MachineOffline(
                "Failed to send wake command to machine".into(),
            ));
        }

        self.arm_wake_watchdog(
            bot.id,
            bot.user_id,
            bot.machine_id,
            bot.terminal_id,
            bot.hibernated_at,
        );
        Ok(BotSleepState::Waking)
    }

    /// Handle `MachineToHub::TerminalHibernated`.
    #[allow(clippy::too_many_arguments)]
    pub(super) async fn on_terminal_hibernated(
        &self,
        machine_id: &str,
        request_id: String,
        terminal_id: String,
        resume_argv: Vec<String>,
        agent: Option<RunAgent>,
        session_id: Option<String>,
        cwd: String,
        cols: u16,
        rows: u16,
        freed_bytes: u64,
    ) {
        self.cancel_hibernate_watchdog(&terminal_id);
        if freed_bytes > 0 {
            self.bot_last_freed_bytes
                .lock()
                .unwrap()
                .insert(terminal_id.clone(), freed_bytes);
        }

        // Remove from live `conn.terminals` ONLY — do NOT prune workspace_group_id,
        // do NOT mark_destroyed, do NOT cancel asks/messages!
        let target_user_id = {
            let mut machines = self.machines.lock().await;
            if let Some(conn) = machines.get_mut(machine_id) {
                conn.terminals.remove(&terminal_id);
                conn.user_id.clone()
            } else {
                None
            }
        };

        let now = now_ms();
        let bot_updated = {
            let Ok(db) = self.db.get() else {
                self.resolve_hibernate_waiter(&request_id, Err("DB unavailable".into()));
                return;
            };
            if let Err(e) =
                terminal_sessions::mark_hibernated(&db, &terminal_id, now, &cwd, cols, rows)
            {
                tracing::warn!(terminal_id = %terminal_id, "mark_hibernated failed: {e}");
            }
            match terminal_bots::find_active_bot_by_terminal(&db, &terminal_id) {
                Ok(Some(bot)) => {
                    let effective_agent = agent.or_else(|| {
                        bot.engine.as_deref().map(RunAgent::from_name).or_else(|| {
                            agent_runs::latest_for_terminal(&db, &terminal_id)
                                .ok()
                                .flatten()
                                .map(|r| r.agent)
                        })
                    });
                    let snapshot = BotResumeSnapshot {
                        agent: effective_agent,
                        argv: resume_argv,
                        cwd,
                        cols,
                        rows,
                        bot: true,
                        manager: bot.is_manager,
                        permission_mode: Some(AgentPermissionMode::Auto),
                    };
                    let resume_json =
                        serde_json::to_string(&snapshot).unwrap_or_else(|_| "{}".to_string());
                    let engine_name = effective_agent.map(|a| a.as_str());
                    let clean_session = session_id
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty());
                    if let Err(e) = terminal_bots::mark_hibernated(
                        &db,
                        &bot.id,
                        now,
                        &resume_json,
                        clean_session,
                        engine_name,
                    ) {
                        tracing::warn!(bot_id = %bot.id, "terminal_bots::mark_hibernated failed: {e}");
                    }
                    Some(bot)
                }
                Ok(None) => None,
                Err(e) => {
                    tracing::warn!(terminal_id = %terminal_id, "find_active_bot_by_terminal: {e}");
                    None
                }
            }
        };

        // End any open agent_runs cleanly (`Done`, not `Gone`/`Error`).
        self.end_terminal_runs_cleanly(target_user_id.clone(), &terminal_id);

        if let Some(bot) = bot_updated {
            self.emit_bot_sleep_state(
                bot.user_id,
                bot.id,
                machine_id.to_string(),
                terminal_id,
                BotSleepState::Hibernated,
                Some(now),
            );
        }

        self.resolve_hibernate_waiter(&request_id, Ok(()));
    }

    /// Handle `MachineToHub::TerminalHibernateRejected`.
    pub(super) async fn on_terminal_hibernate_rejected(
        &self,
        machine_id: &str,
        request_id: String,
        terminal_id: String,
        reason: String,
    ) {
        self.cancel_hibernate_watchdog(&terminal_id);
        let bot = self
            .db
            .get()
            .ok()
            .and_then(|db| {
                let bot = terminal_bots::find_active_bot_by_terminal(&db, &terminal_id)
                    .ok()
                    .flatten()?;
                let _ = terminal_bots::compare_and_set_sleep_state(
                    &db,
                    &bot.id,
                    &[BotSleepState::Hibernating],
                    BotSleepState::Active,
                    Some(None),
                );
                Some(bot)
            });

        if let Some(bot) = bot {
            self.emit_bot_sleep_state(
                bot.user_id,
                bot.id,
                machine_id.to_string(),
                terminal_id,
                BotSleepState::Active,
                None,
            );
        }

        self.resolve_hibernate_waiter(&request_id, Err(reason));
    }

    /// Handle `MachineToHub::TerminalWoke`: re-insert the live terminal entry and clear
    /// `terminal_sessions.hibernated_at`. Bot stays `waking` until `TerminalPromptReady`.
    pub(super) async fn on_terminal_woke(&self, machine_id: &str, terminal_id: String) {
        let terminal_info = {
            let Ok(db) = self.db.get() else { return };
            let _ = terminal_sessions::clear_hibernated(&db, &terminal_id);
            match terminal_sessions::find_by_id(&db, &terminal_id) {
                Ok(Some(row)) => TerminalInfo {
                    id: row.id.clone(),
                    machine_id: machine_id.to_string(),
                    title: row.title.clone(),
                    cwd: row.cwd.clone(),
                    title_source: terminal_sessions::title_source_from_name(&row.title_source),
                    workspace_group_id: row.workspace_group_id.clone(),
                    cols: u16::try_from(row.cols).unwrap_or(120),
                    rows: u16::try_from(row.rows).unwrap_or(36),
                    attention: None,
                    reachable: true,
                    opened_by: terminal_sessions::opener_from_row(&row),
                    last_activity_ms: Some(now_ms()),
                    custom_title: row.custom_title.clone(),
                },
                Ok(None) => TerminalInfo {
                    id: terminal_id.clone(),
                    machine_id: machine_id.to_string(),
                    title: String::new(),
                    cwd: "~".to_string(),
                    title_source: Default::default(),
                    workspace_group_id: None,
                    cols: 120,
                    rows: 36,
                    attention: None,
                    reachable: true,
                    opened_by: None,
                    last_activity_ms: Some(now_ms()),
                    custom_title: None,
                },
                Err(e) => {
                    tracing::warn!(terminal_id = %terminal_id, "on_terminal_woke lookup: {e}");
                    return;
                }
            }
        };

        let target_user_id = {
            let mut machines = self.machines.lock().await;
            if let Some(conn) = machines.get_mut(machine_id) {
                conn.terminals
                    .insert(terminal_id.clone(), terminal_info.clone());
                conn.user_id.clone()
            } else {
                None
            }
        };

        self.send_event(
            target_user_id,
            BrowserEvent::TerminalCreated {
                terminal: terminal_info,
            },
        );
    }

    /// Handle `MachineToHub::TerminalWakeError`: transition `waking -> wake_failed`.
    pub(super) async fn on_terminal_wake_error(
        &self,
        machine_id: &str,
        terminal_id: String,
        error: String,
    ) {
        self.cancel_wake_watchdog(&terminal_id);
        tracing::warn!(
            machine_id = %machine_id,
            terminal_id = %terminal_id,
            error = %error,
            "Terminal wake failed"
        );
        let bot = self.db.get().ok().and_then(|db| {
            let bot = terminal_bots::find_active_bot_by_terminal(&db, &terminal_id)
                .ok()
                .flatten()?;
            let changed = terminal_bots::compare_and_set_sleep_state(
                &db,
                &bot.id,
                &[BotSleepState::Waking],
                BotSleepState::WakeFailed,
                None,
            )
            .ok()
            .unwrap_or(false);
            changed.then_some(bot)
        });
        if let Some(bot) = bot {
            self.emit_bot_sleep_state(
                bot.user_id,
                bot.id,
                machine_id.to_string(),
                terminal_id,
                BotSleepState::WakeFailed,
                bot.hibernated_at,
            );
        }
    }

    /// Handle `MachineToHub::TerminalPromptReady`: transition `waking -> active`, broadcast
    /// `BotSleepStateChanged`, and immediately flush queued messages, ask answers, and dossier notices.
    pub(super) async fn on_terminal_prompt_ready(&self, machine_id: &str, terminal_id: String) {
        self.cancel_wake_watchdog(&terminal_id);
        self.bot_woke_at
            .lock()
            .unwrap()
            .insert(terminal_id.clone(), Instant::now());

        let (bot, ensured_run) = {
            let Ok(db) = self.db.get() else { return };
            let _ = terminal_sessions::clear_hibernated(&db, &terminal_id);
            let bot = match terminal_bots::find_active_bot_by_terminal(&db, &terminal_id) {
                Ok(Some(bot)) => bot,
                _ => return,
            };
            let transitioned = terminal_bots::compare_and_set_sleep_state(
                &db,
                &bot.id,
                &[
                    BotSleepState::Waking,
                    BotSleepState::Hibernated,
                    BotSleepState::WakeFailed,
                    BotSleepState::Hibernating,
                ],
                BotSleepState::Active,
                Some(None),
            )
            .unwrap_or(false);

            // If TerminalPromptReady arrived before TerminalAgent opened an agent_run,
            // open an Idle run so queued deliveries pass `agent_running` immediately.
            let latest_open = agent_runs::latest_for_terminal(&db, &terminal_id)
                .ok()
                .flatten()
                .filter(|r| r.ended_at.is_none());
            let snap = bot.parsed_resume();
            let effective_agent = snap
                .as_ref()
                .and_then(|s| s.agent)
                .or_else(|| bot.engine.as_deref().map(RunAgent::from_name))
                .or_else(|| latest_open.as_ref().map(|r| r.agent));
            let mut created_run = None;
            if let Some(open_run) = &latest_open {
                if transitioned {
                    let _ = agent_runs::mark_bot(&db, &open_run.id);
                    if bot.is_manager {
                        let _ = agent_runs::mark_manager(&db, &open_run.id);
                    }
                }
            } else if let Some(agent) = effective_agent {
                let cwd = snap
                    .as_ref()
                    .map(|s| s.cwd.clone())
                    .or_else(|| {
                        terminal_sessions::find_by_id(&db, &terminal_id)
                            .ok()
                            .flatten()
                            .map(|s| s.cwd)
                    })
                    .unwrap_or_default();
                if let Ok(run) = agent_runs::insert(
                    &db,
                    machine_id,
                    &terminal_id,
                    agent,
                    &cwd,
                    AgentRunStatus::Idle,
                ) {
                    let _ = agent_runs::mark_bot(&db, &run.id);
                    if bot.is_manager {
                        let _ = agent_runs::mark_manager(&db, &run.id);
                    }
                    created_run = agent_runs::to_info(&db, &run).ok();
                }
            }
            // Waking a Claude Bot injects `--settings <tid>.settings.json` with SessionStart
            // and UserPromptSubmit dossier hooks: disable typed dossier notices so adopted
            // Claude Bots upgraded on wake do not receive duplicate dossier delivery.
            if transitioned && effective_agent == Some(RunAgent::Claude) && bot.dossier_notices {
                if let Err(e) =
                    terminal_bots::disable_dossier_notices_for_hooked_bot(&db, &bot.id)
                {
                    tracing::warn!(
                        bot_id = %bot.id,
                        "disable_dossier_notices_for_hooked_bot failed: {e}"
                    );
                }
            }
            (transitioned.then_some(bot), created_run)
        };

        if let Some(run) = ensured_run {
            let user_id = bot.as_ref().map(|b| b.user_id.clone());
            self.send_event(user_id, BrowserEvent::AgentRunUpdated { run });
        }

        if let Some(bot) = bot {
            self.emit_bot_sleep_state(
                bot.user_id,
                bot.id,
                machine_id.to_string(),
                terminal_id.clone(),
                BotSleepState::Active,
                None,
            );
        }

        // Flush pending deliveries immediately now that the agent prompt is ready.
        self.deliver_bot_messages_for_terminal(&terminal_id).await;
        self.deliver_bot_asks_for_terminal(&terminal_id).await;
        self.deliver_dossier_notices_for_terminal(&terminal_id).await;
    }

    /// Clean up in-flight `hibernating`/`waking` transitions when a machine disconnects.
    /// Bots that are already `hibernated` remain `hibernated` across disconnects/reconnects.
    pub(super) fn on_machine_disconnected_hibernation(&self, machine_id: &str) {
        // Fail any pending manual hibernate waiters for this machine immediately.
        {
            let mut waiters = self.hibernate_waiters.lock().unwrap();
            let keys: Vec<String> = waiters
                .iter()
                .filter(|(_, (mid, _))| mid == machine_id)
                .map(|(k, _)| k.clone())
                .collect();
            for key in keys {
                if let Some((_, tx)) = waiters.remove(&key) {
                    let _ = tx.send(Err("Bot's machine disconnected".into()));
                }
            }
        }

        let bots = {
            let Ok(db) = self.db.get() else { return };
            terminal_bots::list_active_bots_on_machine(&db, machine_id).unwrap_or_default()
        };
        for bot in bots {
            match bot.sleep_state {
                BotSleepState::Hibernating => {
                    self.cancel_hibernate_watchdog(&bot.terminal_id);
                    self.revert_hibernating_to_active(&bot);
                }
                BotSleepState::Waking => {
                    self.cancel_wake_watchdog(&bot.terminal_id);
                    let changed = self
                        .db
                        .get()
                        .ok()
                        .and_then(|db| {
                            terminal_bots::compare_and_set_sleep_state(
                                &db,
                                &bot.id,
                                &[BotSleepState::Waking],
                                BotSleepState::WakeFailed,
                                None,
                            )
                            .ok()
                        })
                        .unwrap_or(false);
                    if changed {
                        self.emit_bot_sleep_state(
                            bot.user_id,
                            bot.id,
                            bot.machine_id,
                            bot.terminal_id,
                            BotSleepState::WakeFailed,
                            bot.hibernated_at,
                        );
                    }
                }
                _ => {}
            }
        }
    }

    fn resolve_hibernate_waiter(&self, request_id: &str, result: Result<(), String>) {
        if let Some((_, tx)) = self.hibernate_waiters.lock().unwrap().remove(request_id) {
            let _ = tx.send(result);
        }
    }

    /// Test helper: override wake timeout so tests can verify `waking -> wake_failed` quickly.
    #[cfg(test)]
    pub(crate) fn set_wake_timeout_for_test(&mut self, timeout: Duration) {
        self.wake_timeout = timeout;
    }

    /// Test helper: record a wake timestamp in the past or present.
    #[cfg(test)]
    pub(crate) fn set_woke_at_for_test(&self, terminal_id: &str, at: Instant) {
        self.bot_woke_at
            .lock()
            .unwrap()
            .insert(terminal_id.to_string(), at);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::attach_router::{HubRouter, WsSender};
    use crate::db::bot_asks::{answer_ask, create_ask, AnswerInput, NewAsk};
    use crate::db::bot_messages::{self, SendInput};
    use crate::db::bot_routines::{self, RoutineInput};
    use crate::db::terminal_bots::{adopt_terminal, update_bot, Actor, AdoptRequest, BotPatch};
    use offdesk_protocol::{
        AgentKey, MachineInfo, MachineToHub, TerminalAttention, AGENT_KEYS_CAPABILITY,
        ROUTINE_RUN_CAPABILITY,
    };

    fn test_pool() -> crate::db::DbPool {
        let path = std::env::temp_dir().join(format!(
            "offdesk-bot-hibernation-{}.db",
            uuid::Uuid::new_v4()
        ));
        let pool = crate::db::create_pool(path.to_str().unwrap()).unwrap();
        {
            let conn = pool.get().unwrap();
            crate::db::init_db(&conn).unwrap();
            crate::db::users::create_user(&conn, "u1", "test", "u1", "U1", None, "admin").unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "m1",
                "u1",
                "M1",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
        }
        pool
    }

    fn machine_info(id: &str) -> MachineInfo {
        MachineInfo {
            id: id.into(),
            name: id.into(),
            os: "linux".into(),
            home_dir: "/tmp".into(),
            production: false,
        }
    }

    fn live_term(id: &str, last_activity_ms: Option<i64>) -> TerminalInfo {
        TerminalInfo {
            id: id.into(),
            machine_id: "m1".into(),
            title: format!("Term {id}"),
            cwd: "/work/repo".into(),
            title_source: Default::default(),
            workspace_group_id: None,
            cols: 120,
            rows: 36,
            attention: None,
            opened_by: None,
            last_activity_ms,
            custom_title: None,
            reachable: true,
        }
    }

    fn stats_with(ram_pct: u64, swap_pct: u64) -> ResourceStats {
        ResourceStats {
            cpu_percent: 5.0,
            memory_total: 1000,
            memory_used: ram_pct * 10,
            swap_total: 1000,
            swap_used: swap_pct * 10,
            disks: vec![],
        }
    }

    #[test]
    fn pressure_tiers_and_effective_ttl_match_spec() {
        assert_eq!(classify_memory_pressure(None), MemoryPressure::Normal);
        assert_eq!(
            classify_memory_pressure(Some(&stats_with(50, 20))),
            MemoryPressure::Normal
        );
        assert_eq!(
            classify_memory_pressure(Some(&stats_with(75, 10))),
            MemoryPressure::Elevated
        );
        assert_eq!(
            classify_memory_pressure(Some(&stats_with(40, 60))),
            MemoryPressure::Elevated
        );
        assert_eq!(
            classify_memory_pressure(Some(&stats_with(88, 10))),
            MemoryPressure::Critical
        );
        assert_eq!(
            classify_memory_pressure(Some(&stats_with(50, 85))),
            MemoryPressure::Critical
        );

        // Normal: 30m worker, 60m manager; custom override honored.
        assert_eq!(effective_idle_ttl_ms(MemoryPressure::Normal, false, None), 30 * 60_000);
        assert_eq!(effective_idle_ttl_ms(MemoryPressure::Normal, true, None), 60 * 60_000);
        assert_eq!(effective_idle_ttl_ms(MemoryPressure::Normal, false, Some(15)), 15 * 60_000);
        // Elevated: 10m worker, 20m manager; pressure caps larger overrides.
        assert_eq!(effective_idle_ttl_ms(MemoryPressure::Elevated, false, None), 10 * 60_000);
        assert_eq!(effective_idle_ttl_ms(MemoryPressure::Elevated, true, None), 20 * 60_000);
        assert_eq!(effective_idle_ttl_ms(MemoryPressure::Elevated, false, Some(45)), 10 * 60_000);
        assert_eq!(effective_idle_ttl_ms(MemoryPressure::Elevated, false, Some(5)), 5 * 60_000);
        // Critical: 3m worker, 5m manager.
        assert_eq!(effective_idle_ttl_ms(MemoryPressure::Critical, false, None), 3 * 60_000);
        assert_eq!(effective_idle_ttl_ms(MemoryPressure::Critical, true, None), 5 * 60_000);
    }

    #[tokio::test]
    async fn hibernate_reject_and_full_wake_prompt_ready_flush_flow() {
        let pool = test_pool();
        let manager = Arc::new(MachineManager::new(pool.clone()));
        let mut events = manager.subscribe_events();

        let (_conn_id, mut rx) = manager
            .register_machine_with_capabilities(
                machine_info("m1"),
                Some("u1".into()),
                vec![
                    TERMINAL_HIBERNATE_CAPABILITY.into(),
                    AGENT_KEYS_CAPABILITY.into(),
                ],
            )
            .await;

        let now = now_ms();
        let mut term = live_term("t1", Some(now - 45 * 60_000));
        // Create an auto workspace group tab so we verify hibernation never prunes it.
        {
            let conn = pool.get().unwrap();
            conn.execute(
                "INSERT INTO workspace_groups (id, user_id, machine_id, name, sort_order, created_at, auto_created)
                 VALUES ('wg-1', 'u1', 'm1', 'Auto', 0, 1, 1)",
                [],
            )
            .unwrap();
        }
        term.workspace_group_id = Some("wg-1".into());
        manager
            .handle_machine_message("m1", MachineToHub::ExistingTerminals { terminals: vec![term] })
            .await;
        {
            let conn = pool.get().unwrap();
            terminal_sessions::assign_workspace_group(&conn, "t1", Some("wg-1")).unwrap();
        }
        manager
            .handle_machine_message(
                "m1",
                MachineToHub::TerminalAgent {
                    terminal_id: "t1".into(),
                    agent: Some(RunAgent::Claude),
                },
            )
            .await;

        let bot = {
            let conn = pool.get().unwrap();
            let b = adopt_terminal(
                &conn,
                "u1",
                &AdoptRequest {
                    terminal_id: "t1",
                    name: "Worker",
                    role: None,
                    handle: None,
                    space_id: None,
                    is_manager: false,
                },
            )
            .unwrap();
            // Clear dossier notice so reaper isn't blocked by initial adoption notice.
            conn.execute(
                "UPDATE bot_dossier_notices SET status = 'delivered' WHERE bot_id = ?1",
                [&b.id],
            )
            .unwrap();
            // Mark agent run idle and aged past 30m.
            conn.execute(
                "UPDATE agent_runs SET status = 'idle', updated_at = ?1 WHERE terminal_id = 't1'",
                [now - 45 * 60_000],
            )
            .unwrap();
            b
        };

        // 1. Reaper sends HibernateTerminal { require_idle: true }.
        assert_eq!(manager.reap_idle_bots_once(now).await, 1);
        let req_id = match rx.try_recv().expect("HibernateTerminal") {
            HubToMachine::HibernateTerminal {
                request_id,
                terminal_id,
                require_idle,
            } => {
                assert_eq!(terminal_id, "t1");
                assert!(require_idle);
                request_id
            }
            other => panic!("unexpected command: {other:?}"),
        };

        // 2. Node rejects -> reverts to active.
        manager
            .handle_machine_message(
                "m1",
                MachineToHub::TerminalHibernateRejected {
                    request_id: req_id,
                    terminal_id: "t1".into(),
                    reason: "active_output".into(),
                },
            )
            .await;
        {
            let conn = pool.get().unwrap();
            let row = terminal_bots::find_bot_by_id(&conn, &bot.id).unwrap().unwrap();
            assert_eq!(row.sleep_state, BotSleepState::Active);
        }

        // 3. Reap again and node confirms TerminalHibernated.
        assert_eq!(manager.reap_idle_bots_once(now).await, 1);
        let req_id2 = match rx.try_recv().expect("HibernateTerminal 2") {
            HubToMachine::HibernateTerminal { request_id, .. } => request_id,
            other => panic!("unexpected command: {other:?}"),
        };
        manager
            .handle_machine_message(
                "m1",
                MachineToHub::TerminalHibernated {
                    request_id: req_id2,
                    terminal_id: "t1".into(),
                    resume_argv: vec![
                        "claude".into(),
                        "--resume".into(),
                        "sess-abc-123".into(),
                    ],
                    agent: Some(RunAgent::Claude),
                    session_id: Some("sess-abc-123".into()),
                    cwd: "/work/repo".into(),
                    cols: 120,
                    rows: 36,
                    freed_bytes: 512 * 1024 * 1024,
                },
            )
            .await;

        // Verify DB + live map state after hibernation.
        assert!(manager.list_terminals(Some("m1")).await.is_empty());
        {
            let conn = pool.get().unwrap();
            let row = terminal_bots::find_bot_by_id(&conn, &bot.id).unwrap().unwrap();
            assert_eq!(row.sleep_state, BotSleepState::Hibernated);
            assert!(row.hibernated_at.is_some());
            assert_eq!(row.agent_session_ref.as_deref(), Some("sess-abc-123"));
            let snap = row.parsed_resume().expect("resume_json");
            assert_eq!(snap.agent, Some(RunAgent::Claude));
            assert_eq!(snap.argv, vec!["claude", "--resume", "sess-abc-123"]);

            let ts = terminal_sessions::find_by_id(&conn, "t1").unwrap().unwrap();
            assert!(ts.destroyed_at.is_none(), "hibernated != destroyed");
            assert!(ts.hibernated_at.is_some());
            assert_eq!(ts.workspace_group_id.as_deref(), Some("wg-1"));

            // Auto workspace group must NOT have been pruned!
            let wg_count: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM workspace_groups WHERE id = 'wg-1'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(wg_count, 1);

            // Agent run ended cleanly as Done (not Gone/Error).
            let run = agent_runs::latest_for_terminal(&conn, "t1").unwrap().unwrap();
            assert_eq!(run.status, AgentRunStatus::Done);
        }

        // 4. Queue a message while hibernated -> delivery loop wakes Bot and holds as held_waking.
        let msg_id = {
            let conn = pool.get().unwrap();
            bot_messages::queue_line_notice_id(&conn, "u1", &bot.id, "[Offdesk] 主人：继续")
                .unwrap()
                .unwrap()
        };
        assert_eq!(manager.deliver_due_bot_messages().await, 0);
        {
            let conn = pool.get().unwrap();
            let m = bot_messages::find_message(&conn, "u1", &msg_id).unwrap().unwrap();
            assert_eq!(m.delivery_status, "held_waking");
            let row = terminal_bots::find_bot_by_id(&conn, &bot.id).unwrap().unwrap();
            assert_eq!(row.sleep_state, BotSleepState::Waking);
        }

        // Verify WakeTerminal payload.
        match rx.try_recv().expect("WakeTerminal") {
            HubToMachine::WakeTerminal {
                terminal_id,
                cwd,
                cols,
                rows,
                resume_argv,
                agent,
                bot: is_bot,
                manager: is_mgr,
                bot_name,
                bot_handle,
                ..
            } => {
                assert_eq!(terminal_id, "t1");
                assert_eq!(cwd, "/work/repo");
                assert_eq!((cols, rows), (120, 36));
                assert_eq!(resume_argv, vec!["claude", "--resume", "sess-abc-123"]);
                assert_eq!(agent, Some(RunAgent::Claude));
                assert!(is_bot && !is_mgr);
                assert_eq!(bot_name.as_deref(), Some("Worker"));
                assert_eq!(bot_handle.as_deref(), Some("worker"));
            }
            other => panic!("unexpected command: {other:?}"),
        }

        // 5. TerminalWoke re-inserts terminal and clears session hibernated_at, but holds delivery until PromptReady.
        manager
            .handle_machine_message(
                "m1",
                MachineToHub::TerminalWoke {
                    request_id: "w1".into(),
                    terminal_id: "t1".into(),
                },
            )
            .await;
        assert_eq!(manager.list_terminals(Some("m1")).await.len(), 1);
        assert_eq!(manager.deliver_due_bot_messages().await, 0, "still waking");
        assert!(rx.try_recv().is_err());

        // 6. TerminalPromptReady flips to active and immediately flushes held_waking message!
        manager
            .handle_machine_message(
                "m1",
                MachineToHub::TerminalPromptReady {
                    terminal_id: "t1".into(),
                },
            )
            .await;
        {
            let conn = pool.get().unwrap();
            let row = terminal_bots::find_bot_by_id(&conn, &bot.id).unwrap().unwrap();
            assert_eq!(row.sleep_state, BotSleepState::Active);
            assert!(row.hibernated_at.is_none());
            let ts = terminal_sessions::find_by_id(&conn, "t1").unwrap().unwrap();
            assert!(ts.hibernated_at.is_none());
            let m = bot_messages::find_message(&conn, "u1", &msg_id).unwrap().unwrap();
            assert_eq!(m.delivery_status, "delivered");
        }
        match rx.try_recv().expect("SendAgentKeys flushed") {
            HubToMachine::SendAgentKeys { terminal_id, keys } => {
                assert_eq!(terminal_id, "t1");
                assert_eq!(
                    keys,
                    vec![AgentKey::Text("[Offdesk] 主人：继续".into()), AgentKey::Enter]
                );
            }
            other => panic!("unexpected command: {other:?}"),
        }

        // Verify BotSleepStateChanged events were broadcast across the lifecycle.
        let mut seen_states = Vec::new();
        while let Ok(env) = events.try_recv() {
            if let BrowserEvent::BotSleepStateChanged { sleep_state, .. } = env.event {
                seen_states.push(sleep_state);
            }
        }
        assert!(seen_states.contains(&BotSleepState::Hibernating));
        assert!(seen_states.contains(&BotSleepState::Hibernated));
        assert!(seen_states.contains(&BotSleepState::Waking));
        assert!(seen_states.contains(&BotSleepState::Active));

        // 7. Post-wake 5m anti-thrash cooldown blocks immediate re-hibernation even under Critical pressure!
        manager
            .handle_machine_message(
                "m1",
                MachineToHub::ResourceStats {
                    stats: stats_with(95, 95),
                },
            )
            .await;
        assert_eq!(
            manager.reap_idle_bots_once(now + 60 * 60_000).await,
            0,
            "anti-thrash cooldown must prevent immediate re-hibernation"
        );
        // Once cooldown expires, reaper selects it again.
        manager.set_woke_at_for_test("t1", Instant::now() - MIN_AWAKE_AFTER_WAKE - Duration::from_secs(1));
        assert_eq!(manager.reap_idle_bots_once(now + 60 * 60_000).await, 1);
    }

    #[tokio::test]
    async fn single_flight_wake_and_timeout_watchdog_and_retry() {
        let pool = test_pool();
        let mut mgr = MachineManager::new(pool.clone());
        mgr.set_wake_timeout_for_test(Duration::from_millis(60));
        let manager = Arc::new(mgr);

        let (_conn_id, mut rx) = manager
            .register_machine_with_capabilities(
                machine_info("m1"),
                Some("u1".into()),
                vec![TERMINAL_HIBERNATE_CAPABILITY.into()],
            )
            .await;
        manager
            .handle_machine_message(
                "m1",
                MachineToHub::ExistingTerminals {
                    terminals: vec![live_term("t1", None)],
                },
            )
            .await;
        let bot = {
            let conn = pool.get().unwrap();
            let b = adopt_terminal(
                &conn,
                "u1",
                &AdoptRequest {
                    terminal_id: "t1",
                    name: "W",
                    role: None,
                    handle: None,
                    space_id: None,
                    is_manager: false,
                },
            )
            .unwrap();
            terminal_sessions::mark_hibernated(&conn, "t1", now_ms(), "/tmp", 120, 36).unwrap();
            terminal_bots::mark_hibernated(&conn, &b.id, now_ms(), "{}", Some("s1"), Some("claude"))
                .unwrap();
            b
        };

        // Concurrent ensure_bot_awake calls must send exactly ONE WakeTerminal.
        let (r1, r2, r3) = tokio::join!(
            manager.ensure_bot_awake(&bot.id),
            manager.ensure_bot_awake(&bot.id),
            manager.ensure_bot_awake(&bot.id),
        );
        assert_eq!(r1, Ok(BotSleepState::Waking));
        assert_eq!(r2, Ok(BotSleepState::Waking));
        assert_eq!(r3, Ok(BotSleepState::Waking));
        assert!(matches!(rx.try_recv(), Ok(HubToMachine::WakeTerminal { .. })));
        assert!(rx.try_recv().is_err(), "single-flight must send only one WakeTerminal");

        // Wait for wake timeout watchdog -> wake_failed.
        tokio::time::sleep(Duration::from_millis(120)).await;
        {
            let conn = pool.get().unwrap();
            let row = terminal_bots::find_bot_by_id(&conn, &bot.id).unwrap().unwrap();
            assert_eq!(row.sleep_state, BotSleepState::WakeFailed);
        }

        // Retrying from wake_failed transitions back to waking and sends WakeTerminal.
        assert_eq!(manager.ensure_bot_awake(&bot.id).await, Ok(BotSleepState::Waking));
        assert!(matches!(rx.try_recv(), Ok(HubToMachine::WakeTerminal { .. })));

        // Explicit TerminalWakeError transitions immediately to wake_failed.
        manager
            .handle_machine_message(
                "m1",
                MachineToHub::TerminalWakeError {
                    request_id: "r".into(),
                    terminal_id: "t1".into(),
                    error: "cwd gone".into(),
                },
            )
            .await;
        {
            let conn = pool.get().unwrap();
            let row = terminal_bots::find_bot_by_id(&conn, &bot.id).unwrap().unwrap();
            assert_eq!(row.sleep_state, BotSleepState::WakeFailed);
        }
    }

    #[tokio::test]
    async fn existing_terminals_reconnect_and_hub_restart_preserve_hibernated_bots() {
        let pool = test_pool();
        let manager = Arc::new(MachineManager::new(pool.clone()));
        let (conn_id, _rx) = manager
            .register_machine_with_capabilities(
                machine_info("m1"),
                Some("u1".into()),
                vec![TERMINAL_HIBERNATE_CAPABILITY.into()],
            )
            .await;
        manager
            .handle_machine_message(
                "m1",
                MachineToHub::ExistingTerminals {
                    terminals: vec![live_term("t-hib", None), live_term("t-live", None)],
                },
            )
            .await;
        let bot = {
            let conn = pool.get().unwrap();
            adopt_terminal(
                &conn,
                "u1",
                &AdoptRequest {
                    terminal_id: "t-hib",
                    name: "Sleeper",
                    role: None,
                    handle: None,
                    space_id: None,
                    is_manager: false,
                },
            )
            .unwrap()
        };
        // Hibernate t-hib.
        manager
            .handle_machine_message(
                "m1",
                MachineToHub::TerminalHibernated {
                    request_id: "req".into(),
                    terminal_id: "t-hib".into(),
                    resume_argv: vec!["agy".into(), "--conversation".into(), "conv-1".into()],
                    agent: Some(RunAgent::Antigravity),
                    session_id: Some("conv-1".into()),
                    cwd: "/work/repo".into(),
                    cols: 120,
                    rows: 36,
                    freed_bytes: 200_000_000,
                },
            )
            .await;

        // Disconnect and reconnect (and also simulate a fresh MachineManager after Hub restart!).
        manager.unregister_machine("m1", &conn_id).await;
        let restarted = Arc::new(MachineManager::new(pool.clone()));
        let (_conn_id2, _rx2) = restarted
            .register_machine_with_capabilities(
                machine_info("m1"),
                Some("u1".into()),
                vec![TERMINAL_HIBERNATE_CAPABILITY.into()],
            )
            .await;
        // Machine reports ONLY t-live in ExistingTerminals (t-hib is sleeping on node).
        restarted
            .handle_machine_message(
                "m1",
                MachineToHub::ExistingTerminals {
                    terminals: vec![live_term("t-live", None)],
                },
            )
            .await;

        let conn = pool.get().unwrap();
        let ts = terminal_sessions::find_by_id(&conn, "t-hib").unwrap().unwrap();
        assert!(ts.destroyed_at.is_none(), "hibernated terminal must NEVER be marked destroyed on reconnect");
        assert!(ts.hibernated_at.is_some());
        let b = terminal_bots::find_bot_by_id(&conn, &bot.id).unwrap().unwrap();
        assert_eq!(b.sleep_state, BotSleepState::Hibernated);
    }

    #[tokio::test]
    async fn reaper_respects_all_hard_exclusions() {
        let pool = test_pool();
        let manager = Arc::new(MachineManager::new(pool.clone()));
        let router = Arc::new(HubRouter::new());
        manager.set_attach_router(router.clone());

        let (_conn_id, mut rx) = manager
            .register_machine_with_capabilities(
                machine_info("m1"),
                Some("u1".into()),
                vec![TERMINAL_HIBERNATE_CAPABILITY.into()],
            )
            .await;

        let now = now_ms();
        let old = now - 90 * 60_000;
        let mut t_attn = live_term("t-attn", Some(old));
        t_attn.attention = Some(TerminalAttention::Confirmation);
        manager
            .handle_machine_message(
                "m1",
                MachineToHub::ExistingTerminals {
                    terminals: vec![
                        live_term("t-keep", Some(old)),
                        live_term("t-viewer", Some(old)),
                        live_term("t-input", Some(old)),
                        t_attn,
                        live_term("t-msg", Some(old)),
                        live_term("t-ask", Some(old)),
                        live_term("t-routine", Some(old)),
                        live_term("t-ok", Some(old)),
                    ],
                },
            )
            .await;

        let mut bot_ids = std::collections::HashMap::new();
        {
            let conn = pool.get().unwrap();
            for tid in [
                "t-keep", "t-viewer", "t-input", "t-attn", "t-msg", "t-ask", "t-routine", "t-ok",
            ] {
                let b = adopt_terminal(
                    &conn,
                    "u1",
                    &AdoptRequest {
                        terminal_id: tid,
                        name: tid,
                        role: None,
                        handle: None,
                        space_id: None,
                        is_manager: false,
                    },
                )
                .unwrap();
                // Clear adoption dossier notice so only the intended exclusion applies.
                conn.execute(
                    "UPDATE bot_dossier_notices SET status = 'delivered' WHERE bot_id = ?1",
                    [&b.id],
                )
                .unwrap();
                conn.execute(
                    "UPDATE terminal_bots SET updated_at = ?1 WHERE id = ?2",
                    rusqlite::params![old, &b.id],
                )
                .unwrap();
                bot_ids.insert(tid.to_string(), b.id);
            }
            // keep_awake
            update_bot(
                &conn,
                "u1",
                &bot_ids["t-keep"],
                &BotPatch { keep_awake: Some(true), ..Default::default() },
            )
            .unwrap();
            // pending message
            bot_messages::send_message(
                &conn,
                "u1",
                &Actor::Bot(bot_ids["t-ok"].clone()),
                &SendInput { kind: "question", to: Some(&bot_ids["t-msg"]), text: "ping", ..Default::default() },
            )
            .unwrap();
            // pending ask answer
            let ask = create_ask(
                &conn,
                "u1",
                &Actor::Bot(bot_ids["t-ask"].clone()),
                &NewAsk {
                    question: "ok?",
                    options: &["yes".into()],
                    recommended: None,
                    allow_free_text: true,
                    item: None,
                },
            )
            .unwrap();
            answer_ask(
                &conn,
                "u1",
                &Actor::Owner,
                &ask.id,
                &AnswerInput { option_id: Some("1"), text: None },
                None,
            )
            .unwrap();
            // running routine
            let routine = bot_routines::create_routine(
                &conn,
                "u1",
                &Actor::Owner,
                &bot_ids["t-routine"],
                &RoutineInput {
                    name: "patrol".into(),
                    kind: "patrol".into(),
                    schedule_kind: "every_hours".into(),
                    every_hours: Some(1),
                    prompt: "check".into(),
                    ..Default::default()
                },
            )
            .unwrap();
            conn.execute(
                "INSERT INTO bot_routine_runs (id, routine_id, slot, status, started_at)
                 VALUES ('rr-1', ?1, 1, 'running', ?2)",
                rusqlite::params![routine.id, now],
            )
            .unwrap();
        }

        // Active viewer on t-viewer
        let (tx, _r) = tokio::sync::mpsc::channel(1);
        router.register("att-1".into(), "m1".into(), "t-viewer".into(), WsSender(tx));
        // Recent human input on t-input
        manager.record_human_input("t-input");

        // Only t-ok should be hibernated!
        assert_eq!(manager.reap_idle_bots_once(now).await, 1);
        match rx.try_recv().expect("only t-ok hibernated") {
            HubToMachine::HibernateTerminal { terminal_id, .. } => assert_eq!(terminal_id, "t-ok"),
            other => panic!("unexpected command: {other:?}"),
        }
        assert!(rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn headless_patrol_runs_while_hibernated_without_waking_bot() {
        let pool = test_pool();
        let manager = Arc::new(MachineManager::new(pool.clone()));
        let (_conn_id, mut rx) = manager
            .register_machine_with_capabilities(
                machine_info("m1"),
                Some("u1".into()),
                vec![
                    TERMINAL_HIBERNATE_CAPABILITY.into(),
                    ROUTINE_RUN_CAPABILITY.into(),
                ],
            )
            .await;

        let bot = {
            let conn = pool.get().unwrap();
            terminal_sessions::insert(&conn, "t1", "m1", "t", "/work/patrol-dir", 120, 36).unwrap();
            let b = adopt_terminal(
                &conn,
                "u1",
                &AdoptRequest {
                    terminal_id: "t1",
                    name: "Patroller",
                    role: None,
                    handle: None,
                    space_id: None,
                    is_manager: false,
                },
            )
            .unwrap();
            terminal_sessions::mark_hibernated(&conn, "t1", now_ms(), "/work/patrol-dir", 120, 36)
                .unwrap();
            terminal_bots::mark_hibernated(&conn, &b.id, now_ms(), "{}", Some("s1"), Some("claude"))
                .unwrap();
            b
        };

        let routine = {
            let conn = pool.get().unwrap();
            let r = bot_routines::create_routine(
                &conn,
                "u1",
                &Actor::Owner,
                &bot.id,
                &RoutineInput {
                    name: "hourly check".into(),
                    kind: "patrol".into(),
                    schedule_kind: "daily".into(),
                    at: Some("09:00".into()),
                    prompt: "check disk".into(),
                    ..Default::default()
                },
            )
            .unwrap();
            conn.execute("UPDATE bot_routines SET armed_at = 0 WHERE id = ?1", [&r.id])
                .unwrap();
            r
        };

        // Run routine at 09:00 UTC (2026-12-07 09:00:00Z).
        let _ = routine;
        let due_ms = 1_796_634_000_000i64;
        let report = manager.tick_bot_routines(due_ms).await;
        assert_eq!(report.jobs.len(), 1);
        assert_eq!(report.jobs[0].cwd, "/work/patrol-dir");

        // Node receives RunRoutine and ZERO WakeTerminal!
        match rx.try_recv().expect("RunRoutine") {
            HubToMachine::RunRoutine {
                terminal_id, cwd, ..
            } => {
                assert_eq!(terminal_id, "t1");
                assert_eq!(cwd, "/work/patrol-dir");
            }
            other => panic!("expected RunRoutine, got {other:?}"),
        }
        assert!(rx.try_recv().is_err(), "patrol must NOT send WakeTerminal");

        let conn = pool.get().unwrap();
        let b = terminal_bots::find_bot_by_id(&conn, &bot.id).unwrap().unwrap();
        assert_eq!(b.sleep_state, BotSleepState::Hibernated);
    }

    #[tokio::test]
    async fn waking_adopted_claude_bot_disables_dossier_notices_while_agy_keeps_them() {
        let pool = test_pool();
        let manager = Arc::new(MachineManager::new(pool.clone()));
        let (_conn_id, mut rx) = manager
            .register_machine_with_capabilities(
                machine_info("m1"),
                Some("u1".into()),
                vec![TERMINAL_HIBERNATE_CAPABILITY.into()],
            )
            .await;

        let (claude_bot, agy_bot) = {
            let conn = pool.get().unwrap();
            terminal_sessions::insert(&conn, "t-claude", "m1", "claude", "/work", 120, 36).unwrap();
            terminal_sessions::insert(&conn, "t-agy", "m1", "agy", "/work", 120, 36).unwrap();
            // Adopted plain Claude (no hooked bot run -> dossier_notices starts true)
            let cb = adopt_terminal(
                &conn,
                "u1",
                &AdoptRequest {
                    terminal_id: "t-claude",
                    name: "Adopted Claude",
                    role: None,
                    handle: None,
                    space_id: None,
                    is_manager: false,
                },
            )
            .unwrap();
            let ab = adopt_terminal(
                &conn,
                "u1",
                &AdoptRequest {
                    terminal_id: "t-agy",
                    name: "Adopted Agy",
                    role: None,
                    handle: None,
                    space_id: None,
                    is_manager: false,
                },
            )
            .unwrap();
            assert!(cb.dossier_notices);
            assert!(ab.dossier_notices);
            let claude_snap = serde_json::to_string(&BotResumeSnapshot {
                agent: Some(RunAgent::Claude),
                argv: vec!["claude".into(), "--resume".into(), "sess-c".into()],
                cwd: "/work".into(),
                cols: 120,
                rows: 36,
                bot: true,
                manager: false,
                permission_mode: Some(AgentPermissionMode::Auto),
            })
            .unwrap();
            let agy_snap = serde_json::to_string(&BotResumeSnapshot {
                agent: Some(RunAgent::Antigravity),
                argv: vec!["agy".into(), "--conversation".into(), "conv-a".into()],
                cwd: "/work".into(),
                cols: 120,
                rows: 36,
                bot: true,
                manager: false,
                permission_mode: Some(AgentPermissionMode::Auto),
            })
            .unwrap();
            terminal_bots::mark_hibernated(
                &conn,
                &cb.id,
                now_ms(),
                &claude_snap,
                Some("sess-c"),
                Some("claude"),
            )
            .unwrap();
            terminal_bots::mark_hibernated(
                &conn,
                &ab.id,
                now_ms(),
                &agy_snap,
                Some("conv-a"),
                Some("antigravity"),
            )
            .unwrap();
            (cb, ab)
        };

        // Wake both and simulate TerminalPromptReady.
        manager.ensure_bot_awake(&claude_bot.id).await.unwrap();
        manager.ensure_bot_awake(&agy_bot.id).await.unwrap();
        let _ = rx.try_recv();
        let _ = rx.try_recv();

        manager.on_terminal_prompt_ready("m1", "t-claude".into()).await;
        manager.on_terminal_prompt_ready("m1", "t-agy".into()).await;

        let conn = pool.get().unwrap();
        let cb_after = terminal_bots::find_bot_by_id(&conn, &claude_bot.id)
            .unwrap()
            .unwrap();
        assert!(
            !cb_after.dossier_notices,
            "hooked Claude wake must disable typed dossier notices"
        );
        assert!(agent_runs::latest_is_hooked_claude_bot(&conn, "t-claude").unwrap());
        let pending_claude: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM bot_dossier_notices WHERE bot_id = ?1 AND status NOT IN ('canceled', 'delivered')",
                [&claude_bot.id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(pending_claude, 0, "pending Claude dossier notices should be canceled");

        let ab_after = terminal_bots::find_bot_by_id(&conn, &agy_bot.id)
            .unwrap()
            .unwrap();
        assert!(
            ab_after.dossier_notices,
            "agy Bot has no Claude hooks so dossier_notices stays enabled"
        );
    }

    #[tokio::test]
    async fn upgrade_bot_hooks_hibernates_with_require_idle_then_wakes() {
        let pool = test_pool();
        let manager = Arc::new(MachineManager::new(pool.clone()));
        let (_conn_id, mut rx) = manager
            .register_machine_with_capabilities(
                machine_info("m1"),
                Some("u1".into()),
                vec![TERMINAL_HIBERNATE_CAPABILITY.into()],
            )
            .await;

        manager
            .handle_machine_message(
                "m1",
                MachineToHub::ExistingTerminals {
                    terminals: vec![live_term("t-up", Some(now_ms()))],
                },
            )
            .await;
        let bot = {
            let conn = pool.get().unwrap();
            adopt_terminal(
                &conn,
                "u1",
                &AdoptRequest {
                    terminal_id: "t-up",
                    name: "Adopted Claude",
                    role: None,
                    handle: None,
                    space_id: None,
                    is_manager: false,
                },
            )
            .unwrap()
        };

        let mgr = manager.clone();
        let responder = tokio::spawn(async move {
            let Some(HubToMachine::HibernateTerminal {
                request_id,
                terminal_id,
                require_idle,
            }) = rx.recv().await
            else {
                panic!("expected HibernateTerminal");
            };
            assert!(require_idle, "upgrade_bot_hooks must require_idle=true");
            assert_eq!(terminal_id, "t-up");
            mgr.on_terminal_hibernated(
                "m1",
                request_id,
                terminal_id,
                vec!["claude".into(), "--resume".into(), "sess-up".into()],
                Some(RunAgent::Claude),
                Some("sess-up".into()),
                "/work".into(),
                120,
                36,
                1024,
            )
            .await;

            match rx.recv().await {
                Some(HubToMachine::WakeTerminal {
                    terminal_id,
                    bot: is_bot,
                    agent,
                    permission_mode,
                    ..
                }) => {
                    assert_eq!(terminal_id, "t-up");
                    assert!(is_bot);
                    assert_eq!(agent, Some(RunAgent::Claude));
                    assert_eq!(permission_mode, Some(AgentPermissionMode::Auto));
                }
                other => panic!("expected WakeTerminal, got {other:?}"),
            }
        });

        let state = manager.upgrade_bot_hooks("u1", &bot.id).await.unwrap();
        assert_eq!(state, BotSleepState::Waking);
        responder.await.unwrap();
    }
}

