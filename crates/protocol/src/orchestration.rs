use serde::{Deserialize, Serialize};

use crate::{AgentPermissionMode, AgentQuestionOption, AgentRunInfo, RunAgent};

/// Lifecycle state of an Orca-style multi-agent orchestration.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum OrchestrationStatus {
    Active,
    Completed,
    Cancelled,
    Failed,
}

/// Goal Room alignment & execution phase of an orchestration.
/// Defaults to `Running` for backwards compatibility with pre-Goal-Room rows/payloads.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum OrchestrationPhase {
    Aligning,
    Review,
    #[default]
    Running,
    Done,
    Cancelled,
}

impl OrchestrationPhase {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Aligning => "aligning",
            Self::Review => "review",
            Self::Running => "running",
            Self::Done => "done",
            Self::Cancelled => "cancelled",
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        match name.trim().to_ascii_lowercase().as_str() {
            "aligning" => Some(Self::Aligning),
            "review" => Some(Self::Review),
            "running" => Some(Self::Running),
            "done" => Some(Self::Done),
            "cancelled" => Some(Self::Cancelled),
            _ => None,
        }
    }

    pub fn from_name_or_default(name: &str) -> Self {
        Self::from_name(name).unwrap_or_default()
    }

    /// Confirmation gate: only `aligning` or `review` may transition to `running`.
    pub fn can_confirm(self) -> bool {
        matches!(self, Self::Aligning | Self::Review)
    }
}

/// Structured Goal Room specification attached to an orchestration.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct GoalSpec {
    #[serde(default)]
    pub outcome: String,
    #[serde(default)]
    pub acceptance_criteria: Vec<String>,
    #[serde(default)]
    pub scope: Vec<String>,
    #[serde(default)]
    pub boundaries: Vec<String>,
    #[serde(default)]
    pub non_goals: Vec<String>,
    #[serde(default)]
    pub decisions: Vec<String>,
    #[serde(default)]
    pub open_questions: Vec<String>,
}

impl OrchestrationStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::Completed => "completed",
            Self::Cancelled => "cancelled",
            Self::Failed => "failed",
        }
    }

    pub fn from_name(name: &str) -> Self {
        match name {
            "completed" => Self::Completed,
            "cancelled" => Self::Cancelled,
            "failed" => Self::Failed,
            _ => Self::Active,
        }
    }
}

/// Event-driven mail kinds for orchestration coordination.
///
/// `Status` updates are informational and NEVER wake an idle recipient.
/// All other kinds (`Question`, `Handoff`, `Reply`, `WorkerDone`, `Escalation`)
/// wake an idle recipient unless suppressed (e.g. human typing or active waiter).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum OrchestrationMailKind {
    Status,
    Question,
    Handoff,
    Reply,
    WorkerDone,
    Escalation,
}

impl OrchestrationMailKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Status => "status",
            Self::Question => "question",
            Self::Handoff => "handoff",
            Self::Reply => "reply",
            Self::WorkerDone => "worker_done",
            Self::Escalation => "escalation",
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        match name.trim().to_ascii_lowercase().as_str() {
            "status" => Some(Self::Status),
            "question" => Some(Self::Question),
            "handoff" => Some(Self::Handoff),
            "reply" => Some(Self::Reply),
            "worker_done" | "worker-done" => Some(Self::WorkerDone),
            "escalation" => Some(Self::Escalation),
            _ => None,
        }
    }

    /// Whether this mail kind should wake an idle recipient.
    /// `Status` never wakes; every actionable kind wakes unless suppressed.
    pub fn should_wake(self) -> bool {
        !matches!(self, Self::Status)
    }

    /// Whether an unresolved message of this kind addressed to a human surfaces
    /// in the unified `Needs you` queue.
    pub fn needs_human_attention(self) -> bool {
        matches!(self, Self::Question | Self::Escalation)
    }
}

/// Worktree mode when spawning a child worker run.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum WorktreeMode {
    #[default]
    Current,
    NewChild,
}

impl WorktreeMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Current => "current",
            Self::NewChild => "new-child",
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        match name.trim().to_ascii_lowercase().as_str() {
            "current" => Some(Self::Current),
            "new-child" | "new_child" => Some(Self::NewChild),
            _ => None,
        }
    }
}

/// Summary of an orchestration (`GET /api/orchestrations`, `POST /api/orchestrations`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct OrchestrationInfo {
    pub id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub root_run_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub space_id: Option<String>,
    pub status: OrchestrationStatus,
    #[serde(default)]
    pub phase: OrchestrationPhase,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spec: Option<GoalSpec>,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

/// One event-driven mail message inside an orchestration.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct OrchestrationMailInfo {
    pub id: String,
    pub orchestration_id: String,
    pub thread_id: String,
    pub kind: OrchestrationMailKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from_run_id: Option<String>,
    pub from_label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to_run_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to_label: Option<String>,
    pub body: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolved_at_ms: Option<i64>,
    pub created_at_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wake_suppressed_reason: Option<String>,
}

/// Full detail for an orchestration (`GET /api/orchestrations/{id}`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct OrchestrationDetail {
    pub orchestration: OrchestrationInfo,
    #[serde(default)]
    pub runs: Vec<AgentRunInfo>,
    #[serde(default)]
    pub mail: Vec<OrchestrationMailInfo>,
}

/// Request to spawn a child worker run inside an orchestration
/// (`POST /api/orchestrations/{id}/spawn`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SpawnChildRunRequest {
    pub machine_id: String,
    pub agent: RunAgent,
    pub cwd: String,
    #[serde(default)]
    pub worktree_mode: WorktreeMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_run_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub external_ref: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permission_mode: Option<AgentPermissionMode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_id: Option<String>,
}

/// Source category for a unified `Needs you` item.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum NeedsYouKind {
    RunRequest,
    TerminalConfirmation,
    BotQuestion,
    OrchestrationQuestion,
    /// A terminal Bot's structured question (`offdesk ask`): options, recommended,
    /// answered by the owner and typed into the Bot's terminal. Renders like a
    /// `RunRequest` question card.
    BotAsk,
    /// A terminal Bot's ledger item that needs the owner (no open question), or that
    /// has been open too long (`stale`).
    BotItem,
    /// A rule a terminal Bot proposed (`offdesk rule propose`); confirm or reject it.
    BotRule,
    /// A SOUL a terminal Bot proposed (`offdesk soul propose`); accept or reject it.
    BotSoul,
    /// A kind from a newer or older peer that this build doesn't know; keeps
    /// deserialization from failing across versions. Never produced by the hub.
    #[default]
    #[serde(other)]
    Unknown,
}

impl NeedsYouKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::RunRequest => "run_request",
            Self::TerminalConfirmation => "terminal_confirmation",
            Self::BotQuestion => "bot_question",
            Self::OrchestrationQuestion => "orchestration_question",
            Self::BotAsk => "bot_ask",
            Self::BotItem => "bot_item",
            Self::BotRule => "bot_rule",
            Self::BotSoul => "bot_soul",
            Self::Unknown => "unknown",
        }
    }
}

/// One item waiting on a human answer (`GET /api/needs-you`), sorted oldest-first.
///
/// Every field after `waiting_since_ms` is optional on the wire (`#[serde(default)]`), so
/// peers on different versions read each other's payloads. Question cards share one
/// shape: `prompt` + `options` (+ `recommended`, an option id) whether the source is a
/// native agent question (`RunRequest`) or a Bot ask (`BotAsk`).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct NeedsYouItem {
    pub id: String,
    pub kind: NeedsYouKind,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<AgentQuestionOption>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terminal_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bot_session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub orchestration_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mail_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    pub waiting_since_ms: i64,
    /// The option id the asker recommends, when it names one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recommended: Option<String>,
    /// The Space this item belongs to (`None`: Default Space or no Space). Set for
    /// Bot-sourced items.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub space_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bot_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bot_name: Option<String>,
    /// The ledger item this refers to (`bot_work_items.id`) and its per-user number.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item_number: Option<i64>,
    /// What the item is called: `OFF-187`, or `ODK-12` before Cloud has it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item_ref: Option<String>,
    /// A Bot ask's id (answer it with `kind: bot_ask`, `ask_id`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ask_id: Option<String>,
    /// A proposed Bot rule's id (decide it with `kind: bot_rule`, `rule_id`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rule_id: Option<String>,
    /// Whether a free-text answer is accepted (Bot asks).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub allow_free_text: Option<bool>,
    /// Open longer than the stale threshold (Bot items).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub stale: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub waited_days: Option<i64>,
    /// An answered ask whose answer could not be typed in yet or failed:
    /// `held_no_agent` or `failed`. Open asks leave it unset.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub delivery_status: Option<String>,
    /// What the owner answered, on an answered ask that is still not delivered.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub answer_text: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_needs_you_kind_deserializes_instead_of_failing() {
        let kind: NeedsYouKind = serde_json::from_str("\"bot_ledger_v9\"").unwrap();
        assert_eq!(kind, NeedsYouKind::Unknown);
        assert_eq!(kind.as_str(), "unknown");
        let ask: NeedsYouKind = serde_json::from_str("\"bot_ask\"").unwrap();
        assert_eq!(ask, NeedsYouKind::BotAsk);
        let rule: NeedsYouKind = serde_json::from_str("\"bot_rule\"").unwrap();
        assert_eq!(rule, NeedsYouKind::BotRule);
        assert_eq!(serde_json::to_string(&NeedsYouKind::BotSoul).unwrap(), "\"bot_soul\"");
        let known: NeedsYouKind = serde_json::from_str("\"run_request\"").unwrap();
        assert_eq!(known, NeedsYouKind::RunRequest);
    }

    #[test]
    fn needs_you_item_without_the_new_fields_still_deserializes() {
        // What a hub from before Bot asks sends.
        let old = r#"{
            "id": "run_request:r1",
            "kind": "run_request",
            "title": "worker",
            "prompt": "Approve?",
            "options": [{"id": "1", "label": "Yes"}],
            "waiting_since_ms": 5
        }"#;
        let item: NeedsYouItem = serde_json::from_str(old).unwrap();
        assert_eq!(item.recommended, None);
        assert_eq!(item.space_id, None);
        assert_eq!(item.ask_id, None);
        assert!(!item.stale);
        // New fields stay off the wire when unset, so older clients see the old shape.
        let encoded = serde_json::to_value(&item).unwrap();
        assert!(encoded.get("recommended").is_none() && encoded.get("stale").is_none());

        // And a Bot ask round-trips with its extras.
        let ask = NeedsYouItem {
            id: "bot_ask:a1".into(),
            kind: NeedsYouKind::BotAsk,
            recommended: Some("2".into()),
            ask_id: Some("a1".into()),
            allow_free_text: Some(true),
            ..Default::default()
        };
        let round: NeedsYouItem = serde_json::from_str(&serde_json::to_string(&ask).unwrap()).unwrap();
        assert_eq!(round, ask);
    }

    #[test]
    fn status_mail_never_wakes_while_actionable_kinds_wake() {
        assert!(!OrchestrationMailKind::Status.should_wake());
        assert!(OrchestrationMailKind::Question.should_wake());
        assert!(OrchestrationMailKind::Handoff.should_wake());
        assert!(OrchestrationMailKind::Reply.should_wake());
        assert!(OrchestrationMailKind::WorkerDone.should_wake());
        assert!(OrchestrationMailKind::Escalation.should_wake());
    }

    #[test]
    fn needs_human_attention_only_for_question_and_escalation() {
        assert!(OrchestrationMailKind::Question.needs_human_attention());
        assert!(OrchestrationMailKind::Escalation.needs_human_attention());
        assert!(!OrchestrationMailKind::Status.needs_human_attention());
        assert!(!OrchestrationMailKind::Handoff.needs_human_attention());
        assert!(!OrchestrationMailKind::Reply.needs_human_attention());
        assert!(!OrchestrationMailKind::WorkerDone.needs_human_attention());
    }

    #[test]
    fn orchestration_types_round_trip_json() {
        let item = NeedsYouItem {
            id: "req-1".into(),
            kind: NeedsYouKind::RunRequest,
            title: "worker-1".into(),
            prompt: Some("Approve migration?".into()),
            options: vec![AgentQuestionOption {
                id: "yes".into(),
                label: "Yes".into(),
                detail: None,
            }],
            machine_id: Some("m-1".into()),
            terminal_id: Some("t-1".into()),
            run_id: Some("r-1".into()),
            request_id: Some("req-1".into()),
            bot_session_id: None,
            orchestration_id: Some("o-1".into()),
            mail_id: None,
            agent: Some("claude".into()),
            cwd: Some("/repo".into()),
            waiting_since_ms: 1700000000000,
            ..Default::default()
        };
        let encoded = serde_json::to_string(&item).unwrap();
        let decoded: NeedsYouItem = serde_json::from_str(&encoded).unwrap();
        assert_eq!(decoded, item);
        assert_eq!(WorktreeMode::from_name("new-child"), Some(WorktreeMode::NewChild));
        assert_eq!(WorktreeMode::from_name("current"), Some(WorktreeMode::Current));
    }

    #[test]
    fn orchestration_info_defaults_phase_and_spec_for_legacy_json() {
        let legacy = r#"{
            "id": "orch-1",
            "title": "Legacy",
            "status": "active",
            "created_at_ms": 1,
            "updated_at_ms": 2
        }"#;
        let decoded: OrchestrationInfo = serde_json::from_str(legacy).unwrap();
        assert_eq!(decoded.phase, OrchestrationPhase::Running);
        assert_eq!(decoded.spec, None);
        assert!(!decoded.phase.can_confirm());
        assert!(OrchestrationPhase::Aligning.can_confirm());
        assert!(OrchestrationPhase::Review.can_confirm());

        let with_spec = OrchestrationInfo {
            phase: OrchestrationPhase::Review,
            spec: Some(GoalSpec {
                outcome: "Ship Goal Room".into(),
                acceptance_criteria: vec!["Dual pane renders".into()],
                scope: vec!["Hub + CLI + Web".into()],
                boundaries: vec!["No breaking API changes".into()],
                non_goals: vec!["Mobile layout".into()],
                decisions: vec!["Reuse agent_orchestrations".into()],
                open_questions: vec![],
            }),
            ..decoded
        };
        let encoded = serde_json::to_string(&with_spec).unwrap();
        let round_trip: OrchestrationInfo = serde_json::from_str(&encoded).unwrap();
        assert_eq!(round_trip, with_spec);
    }
}
