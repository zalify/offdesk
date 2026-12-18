use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum QueuedPromptStatus {
    #[default]
    Queued,
    Dispatched,
    Cancelled,
    Failed,
}

impl QueuedPromptStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Queued => "queued",
            Self::Dispatched => "dispatched",
            Self::Cancelled => "cancelled",
            Self::Failed => "failed",
        }
    }

    pub fn from_name(s: &str) -> Self {
        match s {
            "dispatched" => Self::Dispatched,
            "cancelled" => Self::Cancelled,
            "failed" => Self::Failed,
            _ => Self::Queued,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct QueuedPromptInfo {
    pub id: String,
    pub terminal_id: String,
    pub machine_id: String,
    pub body: String,
    pub position: i64,
    #[serde(default)]
    pub status: QueuedPromptStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error_reason: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct TerminalQueueSnapshot {
    pub terminal_id: String,
    #[serde(default)]
    pub paused: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pause_reason: Option<String>,
    #[serde(default)]
    pub items: Vec<QueuedPromptInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct EnqueuePromptRequest {
    pub body: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ReorderQueueRequest {
    pub item_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SteerPromptRequest {
    pub body: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_id: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct QueueActionRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_id: Option<String>,
}

/// Send structured TUI keys (e.g. interactive `ask_question` selection or bare Enter)
/// directly to a terminal via `HubToMachine::SendAgentKeys` (`tmux send-keys`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SendTerminalKeysRequest {
    pub keys: Vec<crate::AgentKey>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_id: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn queue_snapshot_round_trips_and_defaults_optional_fields() {
        let minimal = serde_json::json!({ "terminal_id": "t1" });
        let parsed: TerminalQueueSnapshot = serde_json::from_value(minimal).unwrap();
        assert_eq!(parsed.terminal_id, "t1");
        assert!(!parsed.paused);
        assert!(parsed.pause_reason.is_none());
        assert!(parsed.items.is_empty());

        let item = QueuedPromptInfo {
            id: "q1".into(),
            terminal_id: "t1".into(),
            machine_id: "m1".into(),
            body: "Run tests".into(),
            position: 0,
            status: QueuedPromptStatus::Queued,
            error_reason: None,
            created_at: 100,
            updated_at: 100,
        };
        let snap = TerminalQueueSnapshot {
            terminal_id: "t1".into(),
            paused: true,
            pause_reason: Some("Agent blocked".into()),
            items: vec![item],
        };
        let json = serde_json::to_string(&snap).unwrap();
        let back: TerminalQueueSnapshot = serde_json::from_str(&json).unwrap();
        assert_eq!(back, snap);
    }
}
