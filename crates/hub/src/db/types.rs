pub struct UserRow {
    pub id: String,
    pub provider: String,
    pub provider_id: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
    pub role: String,
    pub created_at: i64,
}

pub struct MachineRow {
    pub id: String,
    pub user_id: String,
    pub name: String,
    pub machine_secret_hash: String,
    pub status: String,
    pub os: Option<String>,
    pub home_dir: Option<String>,
    pub last_seen_at: Option<i64>,
    pub created_at: i64,
    pub production: bool,
}

#[derive(Clone)]
pub struct AgentSessionRow {
    pub id: String,
    pub user_id: String,
    pub machine_id: String,
    pub agent_kind: String,
    pub cwd: String,
    pub title: String,
    pub status: String,
    pub auto_run: bool,
    pub acp_session_id: Option<String>,
    pub workspace_group_id: Option<String>,
    /// JSON array of offdesk_protocol::AgentModelInfo; "[]" = no model support.
    pub available_models: String,
    pub current_model_id: Option<String>,
    /// Model requested at create time, applied by the machine after ready.
    pub requested_model_id: Option<String>,
    pub last_event_seq: i64,
    pub last_machine_seq: i64,
    pub provider_session_cursor_seq: i64,
    pub created_at: i64,
    pub updated_at: i64,
    pub space_id: Option<String>,
    pub handle: Option<String>,
    pub soul_md: Option<String>,
    pub memory_md: Option<String>,
    pub persistent: bool,
    pub is_coordinator: bool,
}

pub struct BookmarkRow {
    pub id: String,
    pub user_id: String,
    pub machine_id: String,
    pub path: String,
    pub label: String,
    pub sort_order: i64,
    pub created_at: i64,
}

pub struct SpaceRow {
    pub id: String,
    pub user_id: String,
    pub name: String,
    pub icon: Option<String>,
    pub color: Option<String>,
    pub default_cwd: Option<String>,
    pub cloud_list_id: Option<String>,
    pub cloud_key: Option<String>,
    pub cloud_org_id: Option<String>,
    pub cloud_org_name: Option<String>,
    pub bot_group_order: Vec<String>,
    pub sort_order: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

pub struct WorkspaceGroupRow {
    pub id: String,
    pub user_id: String,
    pub machine_id: String,
    pub name: String,
    pub sort_order: i64,
    pub created_at: i64,
    pub space_id: Option<String>,
}

pub struct WorkspaceLayoutRow {
    pub user_id: String,
    pub machine_id: String,
    pub group_key: String,
    pub root_json: String,
    pub updated_at: i64,
}

pub struct ApiTokenRow {
    pub id: String,
    pub user_id: String,
    pub name: String,
    pub token_hash: String,
    pub created_at: i64,
    pub last_used_at: Option<i64>,
    pub expires_at: Option<i64>,
    /// What the token may do; None is full access (every token made before scopes).
    pub access: Option<offdesk_protocol::TokenAccess>,
}

/// A short, single-use way in: ten characters in a QR code instead of a
/// session token's three hundred. Redeemed once for a session, within
/// minutes of being minted.
pub struct LoginCodeRow {
    pub id: String,
    pub user_id: String,
    pub expires_at: i64,
    pub used: bool,
}

pub struct RegistrationTokenRow {
    pub id: String,
    pub user_id: String,
    pub machine_name: String,
    pub token_hash: String,
    pub expires_at: i64,
    pub used: bool,
}

pub struct TerminalSessionRow {
    pub id: String,
    pub machine_id: String,
    pub title: String,
    pub title_source: String,
    pub cwd: String,
    pub workspace_group_id: Option<String>,
    pub cols: i64,
    pub rows: i64,
    pub created_at: i64,
    pub destroyed_at: Option<i64>,
    pub hibernated_at: Option<i64>,
    /// `TerminalOpenerKind` name ("cli"); NULL for terminals a person opened.
    pub opened_by_kind: Option<String>,
    pub opened_by_label: Option<String>,
    pub custom_title: Option<String>,
    /// When the agent conversation's last message was written (ms); see
    /// `terminal_sessions::record_last_message`.
    pub last_message_at: Option<i64>,
    /// `user` or `agent`, with what they said last (one line).
    pub last_said_role: Option<String>,
    pub last_said_text: Option<String>,
    /// Serialized `BotResumeSnapshot` persisted when this session hibernates.
    pub resume_json: Option<String>,
    /// Coding agent session ID (e.g. Claude/Codex/Antigravity conversation ID)
    /// persisted on hibernation so offline transcript reads work without waking.
    pub agent_session_ref: Option<String>,
}
