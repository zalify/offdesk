use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc;
use tokio::task::JoinHandle;

use crate::pty::{tmux_session_name, try_tmux_list_sessions, PtyManager};

/// Number of consecutive successful polls where a terminal must be absent from
/// the live session list before it is reported as dead. Guards against races
/// with session creation and any momentary snapshot inconsistency while adding
/// at most one poll interval (5 s) when a shell truly exits with no viewer.
const CONSECUTIVE_MISSING_THRESHOLD: u32 = 2;

/// Outbound message: a terminal id whose tmux / pty-daemon session vanished.
#[derive(Debug, Clone)]
pub struct TerminalDeath {
    pub terminal_id: String,
}

/// Polls the live PTY backend every `interval` and reports terminals that
/// disappeared from the live list.
///
/// The new architecture spawns attach streams on-demand (per browser WS); when
/// zero browsers are attached, no one is reading the PTY and so PTY-EOF death
/// detection is unavailable. This watcher fills that gap with a low-frequency
/// poll.
pub struct SessionWatcher {
    handle: Option<JoinHandle<()>>,
}

impl SessionWatcher {
    pub fn start(
        pty: Arc<PtyManager>,
        deaths_tx: mpsc::UnboundedSender<TerminalDeath>,
        interval: Duration,
    ) -> Self {
        Self::start_with_lister(
            move || pty.list_terminal_ids(),
            try_tmux_list_sessions,
            deaths_tx,
            interval,
            CONSECUTIVE_MISSING_THRESHOLD,
        )
    }

    fn start_with_lister<K, L>(
        list_known: K,
        list_live: L,
        deaths_tx: mpsc::UnboundedSender<TerminalDeath>,
        interval: Duration,
        missing_threshold: u32,
    ) -> Self
    where
        K: Fn() -> Vec<String> + Send + Sync + 'static,
        L: Fn() -> Result<Vec<String>, String> + Send + Sync + 'static,
    {
        let list_live = Arc::new(list_live);
        let threshold = missing_threshold.max(1);
        let handle = tokio::spawn(async move {
            // Don't re-emit a death if PtyManager hasn't pruned the entry yet
            // (guard prevents dupe flooding the hub).
            let mut reported: HashSet<String> = HashSet::new();
            let mut missing_streaks: HashMap<String, u32> = HashMap::new();

            loop {
                tokio::time::sleep(interval).await;
                let known: Vec<String> = list_known();
                if known.is_empty() {
                    missing_streaks.clear();
                    continue;
                }

                // Run the blocking Unix socket RPC / tmux subprocess off the
                // async executor so stalls never starve the hub WS loop.
                let lister = Arc::clone(&list_live);
                let live_result = match tokio::task::spawn_blocking(move || lister()).await {
                    Ok(res) => res,
                    Err(join_err) => {
                        tracing::warn!(
                            "SessionWatcher: session listing task failed, skipping poll: {}",
                            join_err
                        );
                        continue;
                    }
                };

                let alive_names: HashSet<String> = match live_result {
                    Ok(list) => list.into_iter().collect(),
                    Err(err) => {
                        // Never treat a failed/timed-out RPC or subprocess as
                        // "all terminals died". Skip this poll and keep state.
                        tracing::warn!(
                            "SessionWatcher: failed to list live sessions, skipping poll: {}",
                            err
                        );
                        continue;
                    }
                };

                let known_set: HashSet<&str> = known.iter().map(String::as_str).collect();
                missing_streaks.retain(|id, _| known_set.contains(id.as_str()));
                reported.retain(|id| known_set.contains(id.as_str()));

                for id in known {
                    let expected_name = tmux_session_name(&id);
                    if alive_names.contains(&expected_name) {
                        missing_streaks.remove(&id);
                        reported.remove(&id);
                    } else {
                        let streak = missing_streaks.entry(id.clone()).or_insert(0);
                        *streak = streak.saturating_add(1);
                        if *streak >= threshold && reported.insert(id.clone()) {
                            let _ = deaths_tx.send(TerminalDeath { terminal_id: id });
                        }
                    }
                }
            }
        });
        Self {
            handle: Some(handle),
        }
    }
}

impl Drop for SessionWatcher {
    fn drop(&mut self) {
        if let Some(handle) = self.handle.take() {
            handle.abort();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;
    use std::sync::Mutex;

    #[tokio::test]
    async fn rpc_errors_never_emit_terminal_deaths() {
        let (tx, mut rx) = mpsc::unbounded_channel();
        let responses: Arc<Mutex<VecDeque<Result<Vec<String>, String>>>> =
            Arc::new(Mutex::new(VecDeque::from([
                Err("rpc read failed: Resource temporarily unavailable (os error 11)".into()),
                Err("rpc read failed: timed out".into()),
                Err("connect pty-daemon failed".into()),
                Ok(vec![
                    tmux_session_name("term-1"),
                    tmux_session_name("term-2"),
                ]),
            ])));

        let responses_for_lister = Arc::clone(&responses);
        let _watcher = SessionWatcher::start_with_lister(
            || vec!["term-1".into(), "term-2".into()],
            move || {
                responses_for_lister
                    .lock()
                    .unwrap()
                    .pop_front()
                    .unwrap_or_else(|| {
                        Ok(vec![
                            tmux_session_name("term-1"),
                            tmux_session_name("term-2"),
                        ])
                    })
            },
            tx,
            Duration::from_millis(10),
            CONSECUTIVE_MISSING_THRESHOLD,
        );

        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(
            rx.try_recv().is_err(),
            "transient list errors must never emit TerminalDeath"
        );
    }

    #[tokio::test]
    async fn requires_consecutive_missing_polls_and_resets_when_seen_again() {
        let (tx, mut rx) = mpsc::unbounded_channel();
        let responses: Arc<Mutex<VecDeque<Result<Vec<String>, String>>>> =
            Arc::new(Mutex::new(VecDeque::from([
                // Poll 1: term-1 missing once, term-2 alive
                Ok(vec![tmux_session_name("term-2")]),
                // Poll 2: RPC error — must not advance missing streak
                Err("rpc read failed: timed out".into()),
                // Poll 3: term-1 is back — streak resets
                Ok(vec![
                    tmux_session_name("term-1"),
                    tmux_session_name("term-2"),
                ]),
                // Poll 4: term-2 missing once
                Ok(vec![tmux_session_name("term-1")]),
                // Poll 5: term-2 missing twice -> should emit death for term-2 only
                Ok(vec![tmux_session_name("term-1")]),
                // Poll 6: term-2 still missing -> must not duplicate death
                Ok(vec![tmux_session_name("term-1")]),
            ])));

        let responses_for_lister = Arc::clone(&responses);
        let _watcher = SessionWatcher::start_with_lister(
            || vec!["term-1".into(), "term-2".into()],
            move || {
                responses_for_lister
                    .lock()
                    .unwrap()
                    .pop_front()
                    .unwrap_or_else(|| Ok(vec![tmux_session_name("term-1")]))
            },
            tx,
            Duration::from_millis(10),
            2,
        );

        let death = tokio::time::timeout(Duration::from_secs(1), rx.recv())
            .await
            .expect("expected death notification for term-2")
            .expect("channel unexpectedly closed");
        assert_eq!(death.terminal_id, "term-2");

        tokio::time::sleep(Duration::from_millis(60)).await;
        assert!(
            rx.try_recv().is_err(),
            "must not emit duplicate death for term-2 or false death for term-1"
        );
    }
}
