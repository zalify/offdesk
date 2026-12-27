use std::collections::HashMap;
use std::time::{Duration, Instant};

use crate::db::types::{AgentSessionRow, SpaceRow};

const CYCLE_TTL: Duration = Duration::from_secs(300);
const MAX_CYCLE_ENTRIES: usize = 1024;

/// Normalize a bot title or handle into a lowercase `@handle` slug.
pub fn bot_handle_slug(title: &str) -> String {
    title
        .trim()
        .trim_start_matches('@')
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect::<String>()
        .trim_matches('-')
        .to_string()
}

/// Prefer explicit `session.handle` when set, falling back to slugified `title`.
pub fn effective_bot_handle(session: &AgentSessionRow) -> String {
    if let Some(ref handle) = session.handle {
        let slug = bot_handle_slug(handle);
        if !slug.is_empty() {
            return slug;
        }
    }
    bot_handle_slug(&session.title)
}

/// Extract unique lowercase `@mentions` from a message body.
pub fn extract_mentions(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'@' {
            let prev_ok = i == 0
                || !(bytes[i - 1].is_ascii_alphanumeric()
                    || bytes[i - 1] == b'_'
                    || bytes[i - 1] == b'-');
            if prev_ok {
                let start = i + 1;
                let mut end = start;
                while end < bytes.len()
                    && (bytes[end].is_ascii_alphanumeric()
                        || bytes[end] == b'-'
                        || bytes[end] == b'_')
                {
                    end += 1;
                }
                if end > start {
                    let handle = text[start..end].to_ascii_lowercase();
                    if !out.contains(&handle) {
                        out.push(handle);
                    }
                }
                i = end;
                continue;
            }
        }
        i += 1;
    }
    out
}

/// Orca status-never-wakes rule: pure status updates (`[status]`, `[done]`,
/// `[fyi]`, `status:`, `fyi:`) from another bot do NOT wake `@mentioned` bots
/// unless they explicitly ask a question or request a handoff.
pub fn is_status_only_message(body: &str) -> bool {
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return true;
    }
    let lower = trimmed.to_ascii_lowercase();

    // Explicit question or handoff markers always wake.
    let wakes = lower.contains('?')
        || lower.contains("[question]")
        || lower.contains("[handoff]")
        || lower.contains("[needs_you]")
        || lower.contains("[action]")
        || lower.contains("please ")
        || lower.contains("can you ")
        || lower.contains("could you ")
        || lower.contains("take over")
        || lower.contains("over to you");
    if wakes {
        return false;
    }

    // Status-only prefixes suppress bot->bot wakes.
    let status_prefixes = [
        "[status]",
        "status:",
        "[done]",
        "[fyi]",
        "fyi:",
        "[update]",
        "update:",
    ];
    status_prefixes.iter().any(|p| lower.starts_with(p))
}

/// Guards against `(thread_id, bot_session_id)` routing cycles within a hop chain.
#[derive(Default)]
pub struct RoutingCycleGuard {
    visited: HashMap<(String, String), Instant>,
}

impl RoutingCycleGuard {
    pub fn reset_thread(&mut self, thread_id: &str) {
        self.visited.retain(|(tid, _), _| tid != thread_id);
    }

    pub fn try_enter(&mut self, thread_id: &str, bot_session_id: &str) -> bool {
        let now = Instant::now();
        self.visited
            .retain(|_, ts| now.saturating_duration_since(*ts) < CYCLE_TTL);
        if self.visited.len() >= MAX_CYCLE_ENTRIES {
            self.visited.clear();
        }
        let key = (thread_id.to_string(), bot_session_id.to_string());
        if self.visited.contains_key(&key) {
            return false;
        }
        self.visited.insert(key, now);
        true
    }
}

#[derive(Clone)]
pub struct RoutedTarget {
    pub session: AgentSessionRow,
    pub needs_resume: bool,
}

pub struct ChannelRoutingPlan {
    pub targets: Vec<RoutedTarget>,
    pub peer_handles: Vec<String>,
    pub matched_space_id: Option<String>,
    pub matched_space_name: Option<String>,
}

/// Select which Bots should receive a `#channel` message, applying:
/// - Space-scoped participant discovery (matching `#<space>` when present)
/// - `@handle` matching (fallback to slugified `title`)
/// - Status-never-wakes vs question/handoff-wakes for bot->bot hops (`hop > 0`)
/// - Natural-language fallback to Space Coordinator Bot (`is_coordinator`) when
///   `hop == 0`, no explicit `@mention`, and not a status-only message
/// - Auto-resume for `persistent` disconnected/error Bots
/// - `(thread_id, bot_id)` cycle guard
pub fn plan_channel_routing(
    sessions: &[AgentSessionRow],
    spaces: &[SpaceRow],
    channel: &str,
    thread_id: &str,
    from_label: &str,
    body: &str,
    hop: u8,
    cycle_guard: &mut RoutingCycleGuard,
) -> ChannelRoutingPlan {
    if hop == 0 {
        cycle_guard.reset_thread(thread_id);
    }

    let channel_slug = bot_handle_slug(channel.trim_start_matches('#'));
    let matched_space = spaces
        .iter()
        .find(|sp| bot_handle_slug(&sp.name) == channel_slug);
    let matched_space_id = matched_space.map(|sp| sp.id.as_str());
    let matched_space_name = matched_space.map(|sp| sp.name.clone());

    // Space-scoped discovery: if the channel matches a Space and at least one
    // bot is bound to that Space, scope participants to that Space.
    let scoped_sessions: Vec<&AgentSessionRow> = if let Some(sid) = matched_space_id {
        let in_space: Vec<&AgentSessionRow> = sessions
            .iter()
            .filter(|s| s.space_id.as_deref() == Some(sid))
            .collect();
        if in_space.is_empty() {
            sessions.iter().collect()
        } else {
            in_space
        }
    } else {
        sessions.iter().collect()
    };

    let is_live = |s: &AgentSessionRow| matches!(s.status.as_str(), "idle" | "working" | "starting");
    let can_auto_resume =
        |s: &AgentSessionRow| s.persistent && matches!(s.status.as_str(), "disconnected" | "error");

    let peer_handles: Vec<String> = scoped_sessions
        .iter()
        .filter(|s| is_live(s) || can_auto_resume(s))
        .map(|s| format!("@{}", effective_bot_handle(s)))
        .collect();

    if hop > 0 && is_status_only_message(body) {
        return ChannelRoutingPlan {
            targets: Vec::new(),
            peer_handles,
            matched_space_id: matched_space_id.map(str::to_string),
            matched_space_name,
        };
    }

    let from_slug = bot_handle_slug(from_label);
    let mentions = extract_mentions(body);
    let mut targets: Vec<RoutedTarget> = Vec::new();

    if !mentions.is_empty() {
        for bot in &scoped_sessions {
            let slug = effective_bot_handle(bot);
            if slug.is_empty() || slug == from_slug || !mentions.iter().any(|m| m == &slug) {
                continue;
            }
            let needs_resume = if is_live(bot) {
                false
            } else if can_auto_resume(bot) {
                true
            } else {
                continue;
            };
            if !cycle_guard.try_enter(thread_id, &bot.id) {
                continue;
            }
            targets.push(RoutedTarget {
                session: (*bot).clone(),
                needs_resume,
            });
        }
    }

    // Only human-originated messages (hop == 0) with no explicit @mention fall
    // back to a default bot. Prefer the Space's designated Coordinator Bot
    // (auto-resuming if persistent) when not a status-only message.
    if targets.is_empty() && hop == 0 && mentions.is_empty() && !is_status_only_message(body) {
        let coordinator = scoped_sessions.iter().copied().find(|b| {
            b.is_coordinator
                && matched_space_id.map_or(true, |sid| b.space_id.as_deref() == Some(sid))
                && (is_live(b) || can_auto_resume(b))
        });

        if let Some(coord) = coordinator {
            if cycle_guard.try_enter(thread_id, &coord.id) {
                targets.push(RoutedTarget {
                    session: coord.clone(),
                    needs_resume: !is_live(coord),
                });
            }
        } else {
            let live_bots: Vec<&AgentSessionRow> =
                scoped_sessions.into_iter().filter(|s| is_live(s)).collect();
            let preferred = live_bots.iter().find(|b| {
                b.cwd
                    .trim_end_matches('/')
                    .rsplit('/')
                    .next()
                    .map(|seg| bot_handle_slug(seg) == channel_slug)
                    .unwrap_or(false)
            });
            if let Some(bot) = preferred.or_else(|| live_bots.first()) {
                if cycle_guard.try_enter(thread_id, &bot.id) {
                    targets.push(RoutedTarget {
                        session: (*bot).clone(),
                        needs_resume: false,
                    });
                }
            }
        }
    }

    ChannelRoutingPlan {
        targets,
        peer_handles,
        matched_space_id: matched_space_id.map(str::to_string),
        matched_space_name,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_bot(
        id: &str,
        title: &str,
        handle: Option<&str>,
        status: &str,
        persistent: bool,
        space_id: Option<&str>,
    ) -> AgentSessionRow {
        AgentSessionRow {
            id: id.to_string(),
            user_id: "u1".to_string(),
            machine_id: "m1".to_string(),
            agent_kind: "claude".to_string(),
            cwd: "/work/webmux".to_string(),
            title: title.to_string(),
            status: status.to_string(),
            auto_run: true,
            acp_session_id: None,
            workspace_group_id: None,
            available_models: "[]".to_string(),
            current_model_id: None,
            requested_model_id: None,
            last_event_seq: 0,
            last_machine_seq: 0,
            provider_session_cursor_seq: 0,
            created_at: 0,
            updated_at: 0,
            space_id: space_id.map(str::to_string),
            handle: handle.map(str::to_string),
            soul_md: None,
            memory_md: None,
            persistent,
            is_coordinator: false,
        }
    }

    fn make_space(id: &str, name: &str) -> SpaceRow {
        SpaceRow {
            id: id.to_string(),
            user_id: "u1".to_string(),
            name: name.to_string(),
            icon: None,
            color: None,
            default_cwd: None,
            cloud_list_id: None,
            cloud_key: None,
            cloud_org_id: None,
            cloud_org_name: None,
            bot_group_order: Vec::new(),
            sort_order: 0,
            created_at: 0,
            updated_at: 0,
        }
    }

    #[test]
    fn status_never_wakes_but_question_and_handoff_wake() {
        assert!(is_status_only_message("[status] @reviewer finished compiling"));
        assert!(is_status_only_message("[done] @lead merged commit abc"));
        assert!(is_status_only_message("FYI: @backend build is green"));
        assert!(!is_status_only_message("[status] @reviewer can you check this?"));
        assert!(!is_status_only_message("[handoff] @reviewer over to you"));
        assert!(!is_status_only_message("@reviewer please review PR #12"));
    }

    #[test]
    fn matches_explicit_handle_and_auto_resumes_persistent_bot() {
        let bots = vec![
            make_bot("b1", "Backend Worker", Some("be"), "disconnected", true, None),
            make_bot("b2", "Temp Bot", Some("tmp"), "disconnected", false, None),
        ];
        let mut guard = RoutingCycleGuard::default();
        let plan = plan_channel_routing(
            &bots,
            &[],
            "#general",
            "t1",
            "you",
            "@be @tmp please check logs",
            0,
            &mut guard,
        );
        assert_eq!(plan.targets.len(), 1);
        assert_eq!(plan.targets[0].session.id, "b1");
        assert!(plan.targets[0].needs_resume);
    }

    #[test]
    fn cycle_guard_prevents_duplicate_wake_in_same_thread_hop_chain() {
        let bots = vec![
            make_bot("b1", "Alpha", None, "idle", true, None),
            make_bot("b2", "Beta", None, "idle", true, None),
        ];
        let mut guard = RoutingCycleGuard::default();
        // Hop 0: human wakes @alpha
        let p0 = plan_channel_routing(&bots, &[], "#general", "t1", "you", "@alpha start", 0, &mut guard);
        assert_eq!(p0.targets.len(), 1);
        assert_eq!(p0.targets[0].session.id, "b1");

        // Hop 1: alpha hands off to @beta
        let p1 = plan_channel_routing(&bots, &[], "#general", "t1", "Alpha", "[handoff] @beta please review", 1, &mut guard);
        assert_eq!(p1.targets.len(), 1);
        assert_eq!(p1.targets[0].session.id, "b2");

        // Hop 2: beta mentions @alpha -> blocked by cycle guard!
        let p2 = plan_channel_routing(&bots, &[], "#general", "t1", "Beta", "@alpha what do you think?", 2, &mut guard);
        assert!(p2.targets.is_empty());

        // New human message (hop 0) resets thread guard -> can wake @alpha again
        let p3 = plan_channel_routing(&bots, &[], "#general", "t1", "you", "@alpha follow up", 0, &mut guard);
        assert_eq!(p3.targets.len(), 1);
        assert_eq!(p3.targets[0].session.id, "b1");
    }

    #[test]
    fn space_scoped_participant_discovery() {
        let spaces = vec![make_space("sp-orca", "Orca")];
        let bots = vec![
            make_bot("b1", "Architect", None, "idle", true, Some("sp-orca")),
            make_bot("b2", "Architect", None, "idle", true, Some("sp-other")),
        ];
        let mut guard = RoutingCycleGuard::default();
        let plan = plan_channel_routing(
            &bots,
            &spaces,
            "#orca",
            "t1",
            "you",
            "@architect check design",
            0,
            &mut guard,
        );
        assert_eq!(plan.targets.len(), 1);
        assert_eq!(plan.targets[0].session.id, "b1");
        assert_eq!(plan.peer_handles, vec!["@architect"]);
    }

    #[test]
    fn bot_to_bot_status_message_does_not_wake() {
        let bots = vec![
            make_bot("b1", "Alpha", None, "idle", true, None),
            make_bot("b2", "Beta", None, "idle", true, None),
        ];
        let mut guard = RoutingCycleGuard::default();
        let plan = plan_channel_routing(
            &bots,
            &[],
            "#general",
            "t1",
            "Alpha",
            "[status] @beta finished my slice",
            1,
            &mut guard,
        );
        assert!(plan.targets.is_empty());
    }

    #[test]
    fn natural_language_space_message_routes_to_coordinator_and_auto_resumes() {
        let spaces = vec![make_space("sp-orca", "Orca")];
        let mut coord = make_bot(
            "b-coord",
            "Offdesk Bot",
            Some("offdesk-bot"),
            "disconnected",
            true,
            Some("sp-orca"),
        );
        coord.is_coordinator = true;
        let specialist = make_bot(
            "b-spec",
            "Reviewer",
            Some("reviewer"),
            "idle",
            true,
            Some("sp-orca"),
        );
        let bots = vec![specialist, coord];

        let mut guard = RoutingCycleGuard::default();
        // No @mention -> routes to coordinator even though specialist is listed first & live
        let plan = plan_channel_routing(
            &bots,
            &spaces,
            "#orca",
            "t1",
            "you",
            "Can someone check why CI failed on PR #42?",
            0,
            &mut guard,
        );
        assert_eq!(plan.targets.len(), 1);
        assert_eq!(plan.targets[0].session.id, "b-coord");
        assert!(plan.targets[0].needs_resume);

        // Explicit @reviewer still goes directly to specialist
        let plan_explicit = plan_channel_routing(
            &bots,
            &spaces,
            "#orca",
            "t2",
            "you",
            "@reviewer please inspect the diff",
            0,
            &mut guard,
        );
        assert_eq!(plan_explicit.targets.len(), 1);
        assert_eq!(plan_explicit.targets[0].session.id, "b-spec");
        assert!(!plan_explicit.targets[0].needs_resume);

        // Status-only message with no @mention does not wake coordinator
        let plan_status = plan_channel_routing(
            &bots,
            &spaces,
            "#orca",
            "t3",
            "you",
            "[status] deployed v1.2 to staging",
            0,
            &mut guard,
        );
        assert!(plan_status.targets.is_empty());
    }
}
