//! Antigravity (`agy`) has no lifecycle hooks, and a Claude Code or Codex that a person
//! started by typing its name may run without Offdesk's: the hub then never learns that a
//! turn ended. This derives Working/Idle from the screen read (its status line) and
//! decides, per terminal, when to tell the hub.

use offdesk_protocol::AgentSignal;

/// Consecutive not-working polls before Idle is sent. The metadata poll runs
/// every 5 s, so 2 polls means the screen showed no turn for 5-10 s; agy's
/// status line flickers for a moment between tool calls, which is shorter.
pub const IDLE_POLLS: u32 = 2;

#[derive(Debug, Default)]
pub struct ScreenStatus {
    /// What the hub was last told: `Some(true)` Working, `Some(false)` Idle.
    sent: Option<bool>,
    idle_polls: u32,
}

impl ScreenStatus {
    /// One poll. `working` is the screen read; `needs_person` is any attention
    /// (a permission prompt) on screen. Returns the signal to send, if any.
    pub fn poll(&mut self, working: bool, needs_person: bool) -> Option<AgentSignal> {
        if needs_person {
            // The hub makes the run wait through the attention path, and a
            // Working/Idle signal would resolve that request as answered, so
            // stay silent. When the prompt goes away the hub sets the run
            // back to Working itself; remember that.
            self.idle_polls = 0;
            self.sent = Some(true);
            return None;
        }
        if working {
            self.idle_polls = 0;
            if self.sent != Some(true) {
                self.sent = Some(true);
                return Some(AgentSignal::Working);
            }
            return None;
        }
        // Unknown (`None`) counts as working: the hub opens such a run as Working when
        // it shows up, and after a node restart a run may still say Working, so an idle
        // screen must reach the hub once even if this node never saw a turn.
        if self.sent == Some(false) {
            return None;
        }
        self.idle_polls += 1;
        if self.idle_polls >= IDLE_POLLS {
            self.sent = Some(false);
            self.idle_polls = 0;
            return Some(AgentSignal::Idle);
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn working_is_sent_once() {
        let mut s = ScreenStatus::default();
        assert_eq!(s.poll(true, false), Some(AgentSignal::Working));
        assert_eq!(s.poll(true, false), None);
    }

    #[test]
    fn idle_needs_sustained_not_working() {
        let mut s = ScreenStatus::default();
        s.poll(true, false);
        assert_eq!(s.poll(false, false), None);
        assert_eq!(s.poll(false, false), Some(AgentSignal::Idle));
        assert_eq!(s.poll(false, false), None);
        assert_eq!(s.poll(false, false), None);
    }

    #[test]
    fn flicker_does_not_produce_idle() {
        let mut s = ScreenStatus::default();
        s.poll(true, false);
        for _ in 0..5 {
            assert_eq!(s.poll(false, false), None);
            assert_eq!(s.poll(true, false), None);
        }
    }

    #[test]
    fn idle_from_the_start_is_sent_once() {
        // A run the hub opened as Working (or one left Working before a node restart)
        let mut s = ScreenStatus::default();
        assert_eq!(s.poll(false, false), None);
        assert_eq!(s.poll(false, false), Some(AgentSignal::Idle));
        for _ in 0..5 {
            assert_eq!(s.poll(false, false), None);
        }
    }

    #[test]
    fn confirmation_sends_nothing_and_blocks_idle() {
        let mut s = ScreenStatus::default();
        s.poll(true, false);
        for _ in 0..5 {
            assert_eq!(s.poll(false, true), None);
        }
        // Prompt gone: the hub is back to Working, so idle needs the full debounce
        assert_eq!(s.poll(false, false), None);
        assert_eq!(s.poll(false, false), Some(AgentSignal::Idle));
    }

    #[test]
    fn confirmation_then_working_is_not_resent() {
        let mut s = ScreenStatus::default();
        s.poll(true, false);
        s.poll(false, true);
        assert_eq!(s.poll(true, false), None);
    }

    #[test]
    fn confirmation_from_the_start_then_idle_after_debounce() {
        let mut s = ScreenStatus::default();
        assert_eq!(s.poll(false, true), None);
        assert_eq!(s.poll(false, false), None);
        assert_eq!(s.poll(false, false), Some(AgentSignal::Idle));
    }

    #[test]
    fn working_again_after_idle_is_sent() {
        let mut s = ScreenStatus::default();
        s.poll(true, false);
        s.poll(false, false);
        s.poll(false, false);
        assert_eq!(s.poll(true, false), Some(AgentSignal::Working));
    }

    #[test]
    fn fresh_state_resets_after_agent_change() {
        // The caller drops the entry on agent change; a new one starts clean
        let mut s = ScreenStatus::default();
        s.poll(true, false);
        let mut fresh = ScreenStatus::default();
        assert_eq!(fresh.poll(true, false), Some(AgentSignal::Working));
    }
}
