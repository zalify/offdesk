use axum::{
    extract::{DefaultBodyLimit, Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Json, Response},
    routing::{get, patch, post, put},
    Router,
};
use offdesk_protocol::{
    AgentBrowserInfo, DirEntry, MachineInfo, TerminalInfo, WorkspaceGroupInfo, WorkspaceLayoutInfo,
    WorkspaceLayoutNode,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

use crate::auth::AuthUser;
use crate::AppState;

/// A saved file's base64 JSON: `FS_READ_MAX_BYTES` (20 MiB) is ~26.7 MiB
/// encoded, under the 32 MiB node frame and paired-app message caps.
const FS_WRITE_MAX_BODY: usize = 32 * 1024 * 1024;

#[derive(Deserialize)]
pub struct CreateTerminalRequest {
    pub cwd: String,
    #[serde(default)]
    pub workspace_group_id: Option<String>,
    #[serde(default)]
    pub device_id: Option<String>,
    #[serde(default = "default_cols")]
    pub cols: u16,
    #[serde(default = "default_rows")]
    pub rows: u16,
    #[serde(default)]
    pub startup_command: Option<String>,
    /// Who the terminal is for, shown beside it ("claude", "ci-bot"). Only
    /// API-token callers are recorded as openers; app sessions ignore it.
    #[serde(default)]
    pub opened_by_label: Option<String>,
}

/// The opener to record for a terminal this caller creates: API-token callers
/// (the CLI an agent drives, scripts) are marked, labelled with the label they
/// passed or else their token's name. People in an app are not marked.
pub(crate) fn opener_for(
    auth_user: &AuthUser,
    requested_label: Option<&str>,
) -> Option<offdesk_protocol::TerminalOpener> {
    let token_name = auth_user.api_token_name.as_deref()?;
    let label = requested_label
        .and_then(offdesk_protocol::clean_opener_label)
        .or_else(|| offdesk_protocol::clean_opener_label(token_name));
    Some(offdesk_protocol::TerminalOpener {
        kind: offdesk_protocol::TerminalOpenerKind::Cli,
        label,
    })
}

fn deserialize_double_option<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    Deserialize::deserialize(deserializer).map(Some)
}

#[derive(Deserialize)]
struct CreateWorkspaceGroupRequest {
    name: String,
    #[serde(default)]
    space_id: Option<String>,
}

#[derive(Deserialize)]
struct ReorderWorkspaceGroupsRequest {
    group_ids: Vec<String>,
}

#[derive(Deserialize, Default)]
struct RenameWorkspaceGroupRequest {
    #[serde(default)]
    name: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    space_id: Option<Option<String>>,
}

#[derive(Deserialize)]
struct AssignWorkspaceGroupRequest {
    workspace_group_id: Option<String>,
}

#[derive(Deserialize)]
struct SaveWorkspaceLayoutRequest {
    group_key: String,
    root: Option<WorkspaceLayoutNode>,
    #[serde(default)]
    base_updated_at: Option<i64>,
}

fn default_cols() -> u16 {
    80
}
fn default_rows() -> u16 {
    24
}

/// A tab renders every one of its terminals as a split pane in the desktop
/// grid; past this many the panes are unusable slivers. Mirrors
/// MAX_PANES_PER_TAB in packages/shared/src/contracts.ts. Only workspace
/// groups are capped here — the cwd fallback tabs the clients derive from
/// ungrouped terminals are not a hub concept, and capping them would break
/// `offdesk open` on a busy directory.
const MAX_PANES_PER_TAB: usize = 4;

/// Terminals already assigned to `group_id`, ignoring `exclude_terminal_id`
/// (the terminal being moved, so a no-op move never trips the cap).
async fn workspace_group_pane_count(
    state: &AppState,
    user_id: &str,
    machine_id: &str,
    group_id: &str,
    exclude_terminal_id: Option<&str>,
) -> usize {
    state
        .manager
        .list_terminals_for_user(user_id, Some(machine_id))
        .await
        .iter()
        .filter(|terminal| {
            terminal.workspace_group_id.as_deref() == Some(group_id)
                && Some(terminal.id.as_str()) != exclude_terminal_id
        })
        .count()
}

fn tab_full_error() -> (StatusCode, String) {
    (
        StatusCode::CONFLICT,
        format!("Tab already holds {MAX_PANES_PER_TAB} panes"),
    )
}

fn workspace_group_info(row: crate::db::types::WorkspaceGroupRow) -> WorkspaceGroupInfo {
    WorkspaceGroupInfo {
        id: row.id,
        machine_id: row.machine_id,
        name: row.name,
        sort_order: row.sort_order,
        space_id: row.space_id,
    }
}

pub(crate) fn control_action_allowed(controller_device_id: Option<&str>, device_id: Option<&str>) -> bool {
    crate::machine_manager::control_action_allowed(controller_device_id, device_id)
}

async fn db_blocking<T, F>(state: &AppState, f: F) -> Result<T, (StatusCode, String)>
where
    T: Send + 'static,
    F: FnOnce(&mut rusqlite::Connection) -> Result<T, (StatusCode, String)> + Send + 'static,
{
    let pool = state.db.clone();
    tokio::task::spawn_blocking(move || {
        let mut conn = pool
            .get()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {}", e)))?;
        f(&mut conn)
    })
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("DB error: blocking task failed: {}", e),
        )
    })?
}

pub(crate) async fn ensure_machine_row(
    state: &AppState,
    user_id: &str,
    machine_id: &str,
) -> Result<MachineInfo, (StatusCode, String)> {
    let live_machine = state
        .manager
        .machine_info_for_user(user_id, machine_id)
        .await;
    let uid = user_id.to_string();
    let mid = machine_id.to_string();
    db_blocking(state, move |conn| {
        if let Some(machine) = live_machine {
            crate::db::machines::ensure_machine_for_user(
                conn,
                &machine.id,
                &uid,
                &machine.name,
                Some(&machine.os),
                Some(&machine.home_dir),
            )
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {}", e)))?;
            return Ok(machine);
        }

        let machine = crate::db::machines::find_machine_by_id(conn, &mid)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {}", e)))?
            .filter(|machine| machine.user_id == uid)
            .ok_or_else(|| (StatusCode::NOT_FOUND, "Machine not found".to_string()))?;
        Ok(MachineInfo {
            id: machine.id,
            name: machine.name,
            os: machine.os.unwrap_or_default(),
            home_dir: machine.home_dir.unwrap_or_default(),
            production: false,
        })
    })
    .await
}

#[derive(Deserialize)]
struct ListMachinesQuery {
    #[serde(default)]
    include_offline: bool,
}

async fn list_machines(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Query(query): Query<ListMachinesQuery>,
) -> Json<Vec<MachineInfo>> {
    let machines = if query.include_offline {
        state
            .manager
            .list_known_machines_for_user(&auth_user.user_id)
            .await
    } else {
        state
            .manager
            .list_machines_for_user(&auth_user.user_id)
            .await
    };
    // A scoped token sees only its machines
    Json(match &auth_user.access {
        Some(access) => machines
            .into_iter()
            .filter(|machine| access.allows_machine(&machine.id, machine.production))
            .collect(),
        None => machines,
    })
}

async fn list_all_terminals(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> Json<Vec<TerminalInfo>> {
    Json(
        state
            .manager
            .list_terminals_for_user(&auth_user.user_id, None)
            .await,
    )
}

async fn list_machine_terminals(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
) -> Result<Json<Vec<TerminalInfo>>, (StatusCode, String)> {
    ensure_machine_row(&state, &auth_user.user_id, &machine_id).await?;

    Ok(Json(
        state
            .manager
            .list_terminals_for_user(&auth_user.user_id, Some(&machine_id))
            .await,
    ))
}

async fn create_terminal(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
    Json(req): Json<CreateTerminalRequest>,
) -> Result<Json<TerminalInfo>, (StatusCode, String)> {
    if !state
        .manager
        .user_can_access_machine(&auth_user.user_id, &machine_id)
        .await
    {
        return Err((StatusCode::NOT_FOUND, "Machine not found".to_string()));
    }
    ensure_machine_row(&state, &auth_user.user_id, &machine_id).await?;

    let controller_device_id = state
        .manager
        .get_controller(&auth_user.user_id, &machine_id);
    if !control_action_allowed(controller_device_id.as_deref(), req.device_id.as_deref()) {
        return Err((StatusCode::FORBIDDEN, "Control required".to_string()));
    }

    if let Some(group_id) = req.workspace_group_id.as_deref() {
        let uid = auth_user.user_id.clone();
        let mid = machine_id.clone();
        let gid = group_id.to_string();
        let valid_group = db_blocking(&state, move |conn| {
            crate::db::workspace_groups::workspace_group_belongs_to_machine(conn, &uid, &mid, &gid)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {}", e)))
        })
        .await?;
        if !valid_group {
            return Err((
                StatusCode::BAD_REQUEST,
                "Workspace tab not found".to_string(),
            ));
        }
        if workspace_group_pane_count(&state, &auth_user.user_id, &machine_id, group_id, None).await
            >= MAX_PANES_PER_TAB
        {
            return Err(tab_full_error());
        }
    }

    let startup_command = req.startup_command.clone();
    let opened_by = opener_for(&auth_user, req.opened_by_label.as_deref());

    let terminal = state
        .manager
        .create_terminal(
            &machine_id,
            &req.cwd,
            req.cols,
            req.rows,
            startup_command,
            opened_by,
        )
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;

    // Every terminal lands in a real tab: one the caller named, or a fresh one
    // named after its cwd. Clients used to derive a throwaway "cwd:<path>" tab
    // for terminals created without a tab; those had no sort_order and always
    // sorted after the real tabs, so a newly created tab appeared to their
    // left. A real row keeps the strip a single ordered list.
    let group_id = match req.workspace_group_id {
        Some(group_id) => group_id,
        None => {
            auto_create_workspace_group(&state, &auth_user.user_id, &machine_id, &terminal.cwd)
                .await?
        }
    };

    state
        .manager
        .set_terminal_workspace_group(
            &auth_user.user_id,
            &machine_id,
            &terminal.id,
            Some(group_id),
        )
        .await
        .map(Json)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))
}

/// Create the tab a terminal born without one goes into, named after its cwd
/// and appended to the end of the machine's strip.
pub(crate) async fn auto_create_workspace_group(
    state: &AppState,
    user_id: &str,
    machine_id: &str,
    cwd: &str,
) -> Result<String, (StatusCode, String)> {
    auto_create_workspace_group_in_space(state, user_id, machine_id, cwd, None).await
}

/// Same, with the group's tab in a Space (the caller has checked it is the user's).
pub(crate) async fn auto_create_workspace_group_in_space(
    state: &AppState,
    user_id: &str,
    machine_id: &str,
    cwd: &str,
    space_id: Option<&str>,
) -> Result<String, (StatusCode, String)> {
    let uid = user_id.to_string();
    let mid = machine_id.to_string();
    let cwd = cwd.to_string();
    let sid = space_id.map(str::to_string);
    let group = db_blocking(state, move |conn| {
        let sort_order = crate::db::workspace_groups::next_sort_order(conn, &uid, &mid)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {}", e)))?;
        let row = crate::db::workspace_groups::create_auto_workspace_group_in_space(
            conn,
            &uuid::Uuid::new_v4().to_string(),
            &uid,
            &mid,
            &crate::db::workspace_groups::workspace_group_name_from_cwd(&cwd),
            sort_order,
            sid.as_deref(),
        )
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {}", e)))?;
        Ok(workspace_group_info(row))
    })
    .await?;

    let group_id = group.id.clone();
    state
        .manager
        .publish_workspace_group_created(user_id, group);
    Ok(group_id)
}

async fn list_workspace_groups(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
) -> Result<Json<Vec<WorkspaceGroupInfo>>, (StatusCode, String)> {
    ensure_machine_row(&state, &auth_user.user_id, &machine_id).await?;

    let uid = auth_user.user_id;
    let groups = db_blocking(&state, move |conn| {
        crate::db::workspace_groups::find_workspace_groups_by_machine(conn, &uid, &machine_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {}", e)))
            .map(|rows| rows.into_iter().map(workspace_group_info).collect())
    })
    .await?;

    Ok(Json(groups))
}

async fn list_workspace_layouts(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
) -> Result<Json<Vec<WorkspaceLayoutInfo>>, (StatusCode, String)> {
    ensure_machine_row(&state, &auth_user.user_id, &machine_id).await?;

    let uid = auth_user.user_id;
    let layouts = db_blocking(&state, move |conn| {
        crate::db::workspace_layouts::find_workspace_layouts_by_machine(conn, &uid, &machine_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {}", e)))
            .map(|rows| {
                rows.into_iter()
                    .map(workspace_layout_info_from_row)
                    .collect()
            })
    })
    .await?;

    Ok(Json(layouts))
}

async fn save_workspace_layout(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
    Json(req): Json<SaveWorkspaceLayoutRequest>,
) -> Result<Json<WorkspaceLayoutInfo>, (StatusCode, String)> {
    ensure_machine_row(&state, &auth_user.user_id, &machine_id).await?;

    let group_key = req.group_key.trim().to_string();
    if group_key.is_empty() || group_key.len() > 1024 {
        return Err((
            StatusCode::BAD_REQUEST,
            "Workspace layout group key is invalid".to_string(),
        ));
    }

    let terminals = state
        .manager
        .list_terminals_for_user(&auth_user.user_id, Some(&machine_id))
        .await;
    let agent_browsers = state
        .manager
        .list_agent_browsers_for_user(&auth_user.user_id, &machine_id)
        .await;
    let uid = auth_user.user_id.clone();
    let layout = db_blocking(&state, move |conn| {
        let allowed_terminal_ids = workspace_layout_terminal_ids_for_group_key(
            conn,
            &uid,
            &machine_id,
            &group_key,
            &terminals,
            req.root.is_some(),
        )
        .map_err(|message| (StatusCode::BAD_REQUEST, message))?;
        let allowed_terminal_ids =
            with_agent_browser_pane_ids(allowed_terminal_ids, &agent_browsers);

        if let Some(root) = req.root.as_ref() {
            let mut seen = HashSet::new();
            validate_workspace_layout_node(root, &allowed_terminal_ids, &mut seen, 0)
                .map_err(|message| (StatusCode::BAD_REQUEST, message))?;
        }
        let base_updated_at = req.base_updated_at.ok_or_else(|| {
            (
                StatusCode::BAD_REQUEST,
                "Workspace layout base revision is required".to_string(),
            )
        })?;

        if req.root.is_none() {
            let row = crate::db::workspace_layouts::delete_workspace_layout_checked(
                conn,
                &uid,
                &machine_id,
                &group_key,
                base_updated_at,
            )
            .map_err(workspace_layout_save_error)?;
            return Ok(workspace_layout_info_from_row(row));
        }

        let root_json = serde_json::to_string(&req.root).map_err(|e| {
            (
                StatusCode::BAD_REQUEST,
                format!("Workspace layout is invalid: {}", e),
            )
        })?;
        let row = crate::db::workspace_layouts::upsert_workspace_layout_checked(
            conn,
            &uid,
            &machine_id,
            &group_key,
            &root_json,
            base_updated_at,
        )
        .map_err(workspace_layout_save_error)?;

        Ok(workspace_layout_info_from_row(row))
    })
    .await?;

    state
        .manager
        .publish_workspace_layout_updated(&auth_user.user_id, layout.clone());
    Ok(Json(layout))
}

fn workspace_layout_info_from_row(
    row: crate::db::types::WorkspaceLayoutRow,
) -> WorkspaceLayoutInfo {
    let root = serde_json::from_str(&row.root_json).unwrap_or(None);
    WorkspaceLayoutInfo {
        machine_id: row.machine_id,
        group_key: row.group_key,
        root,
        updated_at: row.updated_at,
    }
}

fn workspace_layout_save_error(
    error: crate::db::workspace_layouts::WorkspaceLayoutSaveError,
) -> (StatusCode, String) {
    match error {
        crate::db::workspace_layouts::WorkspaceLayoutSaveError::Conflict => (
            StatusCode::CONFLICT,
            "Workspace layout has changed; reload before saving".to_string(),
        ),
        crate::db::workspace_layouts::WorkspaceLayoutSaveError::Db(error) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("DB error: {}", error),
        ),
    }
}

fn workspace_layout_terminal_ids_for_group_key(
    conn: &rusqlite::Connection,
    user_id: &str,
    machine_id: &str,
    group_key: &str,
    terminals: &[TerminalInfo],
    requires_existing_group: bool,
) -> Result<HashSet<String>, String> {
    if crate::db::workspace_groups::workspace_group_belongs_to_machine(
        conn, user_id, machine_id, group_key,
    )
    .map_err(|e| format!("DB error: {}", e))?
    {
        return Ok(terminals
            .iter()
            .filter(|terminal| terminal.workspace_group_id.as_deref() == Some(group_key))
            .map(|terminal| terminal.id.clone())
            .collect());
    }

    let cwd_terminal_ids: Option<HashSet<String>> = group_key.strip_prefix("cwd:").map(|cwd| {
        terminals
            .iter()
            .filter(|terminal| terminal.workspace_group_id.is_none() && terminal.cwd == cwd)
            .map(|terminal| terminal.id.clone())
            .collect()
    });
    if let Some(terminal_ids) = cwd_terminal_ids {
        if !terminal_ids.is_empty() || !requires_existing_group {
            return Ok(terminal_ids);
        }
    }

    Err("Workspace layout group key does not match this machine".to_string())
}

/// A live agent browser rides in a tab as a pane of its opener terminal, so
/// a layout for that tab may reference its id. Browsers whose opener is not
/// one of the tab's terminals (or that have none) stay in their own,
/// never-saved tab.
fn with_agent_browser_pane_ids(
    mut allowed: HashSet<String>,
    browsers: &[AgentBrowserInfo],
) -> HashSet<String> {
    let extra: Vec<String> = browsers
        .iter()
        .filter(|browser| {
            browser
                .opener_terminal_id
                .as_ref()
                .is_some_and(|opener| allowed.contains(opener))
        })
        .map(|browser| browser.id.clone())
        .collect();
    allowed.extend(extra);
    allowed
}

fn validate_workspace_layout_node(
    node: &WorkspaceLayoutNode,
    terminal_ids: &HashSet<String>,
    seen: &mut HashSet<String>,
    depth: usize,
) -> Result<(), String> {
    if depth > 64 {
        return Err("Workspace layout is too deep".to_string());
    }

    match node {
        WorkspaceLayoutNode::Leaf { terminal_id } => {
            if !terminal_ids.contains(terminal_id) {
                return Err("Workspace layout references a missing terminal".to_string());
            }
            if !seen.insert(terminal_id.clone()) {
                return Err("Workspace layout references a terminal more than once".to_string());
            }
            Ok(())
        }
        WorkspaceLayoutNode::Split {
            ratio,
            first,
            second,
            ..
        } => {
            if !ratio.is_finite() || *ratio < 0.05 || *ratio > 0.95 {
                return Err("Workspace layout split ratio is invalid".to_string());
            }
            validate_workspace_layout_node(first, terminal_ids, seen, depth + 1)?;
            validate_workspace_layout_node(second, terminal_ids, seen, depth + 1)
        }
    }
}

async fn create_workspace_group(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
    Json(req): Json<CreateWorkspaceGroupRequest>,
) -> Result<Json<WorkspaceGroupInfo>, (StatusCode, String)> {
    ensure_machine_row(&state, &auth_user.user_id, &machine_id).await?;

    if req.name.trim().is_empty() {
        return Err((StatusCode::BAD_REQUEST, "Name is required".to_string()));
    }

    let uid = auth_user.user_id.clone();
    let group = db_blocking(&state, move |conn| {
        let name = req.name.trim();
        let space_id = req
            .space_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        if let Some(sid) = space_id {
            let valid_space = crate::db::spaces::space_belongs_to_user(conn, &uid, sid)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {}", e)))?;
            if !valid_space {
                return Err((StatusCode::BAD_REQUEST, "Invalid space_id".to_string()));
            }
        }
        let sort_order = crate::db::workspace_groups::next_sort_order(conn, &uid, &machine_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {}", e)))?;
        let id = uuid::Uuid::new_v4().to_string();
        let row = crate::db::workspace_groups::create_workspace_group_in_space(
            conn,
            &id,
            &uid,
            &machine_id,
            name,
            sort_order,
            space_id,
        )
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {}", e)))?;
        Ok(workspace_group_info(row))
    })
    .await?;

    state
        .manager
        .publish_workspace_group_created(&auth_user.user_id, group.clone());
    Ok(Json(group))
}

async fn reorder_workspace_groups(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
    Json(req): Json<ReorderWorkspaceGroupsRequest>,
) -> Result<Json<Vec<WorkspaceGroupInfo>>, (StatusCode, String)> {
    ensure_machine_row(&state, &auth_user.user_id, &machine_id).await?;

    let uid = auth_user.user_id.clone();
    let groups = db_blocking(&state, move |conn| {
        let existing =
            crate::db::workspace_groups::find_workspace_groups_by_machine(conn, &uid, &machine_id)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {}", e)))?;
        let existing_ids: HashSet<&str> = existing.iter().map(|group| group.id.as_str()).collect();
        let requested_ids: HashSet<&str> = req.group_ids.iter().map(String::as_str).collect();
        if existing_ids != requested_ids || existing.len() != req.group_ids.len() {
            return Err((
                StatusCode::BAD_REQUEST,
                "Workspace tab order must include each tab exactly once".to_string(),
            ));
        }

        for (sort_order, group_id) in req.group_ids.iter().enumerate() {
            crate::db::workspace_groups::update_workspace_group_sort_order(
                conn,
                &uid,
                &machine_id,
                group_id,
                sort_order as i64,
            )
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {}", e)))?;
        }

        let groups: Vec<WorkspaceGroupInfo> =
            crate::db::workspace_groups::find_workspace_groups_by_machine(conn, &uid, &machine_id)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {}", e)))?
                .into_iter()
                .map(workspace_group_info)
                .collect();
        Ok(groups)
    })
    .await?;

    for group in &groups {
        state
            .manager
            .publish_workspace_group_updated(&auth_user.user_id, group.clone());
    }

    Ok(Json(groups))
}

#[derive(Deserialize)]
struct RenameTerminalRequest {
    title: String,
}

async fn rename_terminal(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((machine_id, terminal_id)): Path<(String, String)>,
    Json(req): Json<RenameTerminalRequest>,
) -> Result<Json<TerminalInfo>, (StatusCode, String)> {
    ensure_machine_row(&state, &auth_user.user_id, &machine_id).await?;
    let trimmed = req.title.trim();
    let custom_title = if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.chars().take(120).collect::<String>())
    };
    let updated = state
        .manager
        .set_terminal_custom_title(&auth_user.user_id, &machine_id, &terminal_id, custom_title)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
    match updated {
        Some(terminal) => Ok(Json(terminal)),
        None => Err((StatusCode::NOT_FOUND, "Terminal not found".to_string())),
    }
}

async fn rename_workspace_group(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((machine_id, group_id)): Path<(String, String)>,
    Json(req): Json<RenameWorkspaceGroupRequest>,
) -> Result<Json<WorkspaceGroupInfo>, (StatusCode, String)> {
    ensure_machine_row(&state, &auth_user.user_id, &machine_id).await?;

    if req.name.is_none() && req.space_id.is_none() {
        return Err((
            StatusCode::BAD_REQUEST,
            "At least one of name or space_id is required".to_string(),
        ));
    }

    let trimmed_name = match req.name.as_deref() {
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                return Err((StatusCode::BAD_REQUEST, "Name is required".to_string()));
            }
            Some(trimmed.to_string())
        }
        None => None,
    };

    let uid = auth_user.user_id.clone();
    let group = db_blocking(&state, move |conn| {
        if let Some(ref space_patch) = req.space_id {
            if let Some(sid) = space_patch
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                let valid_space = crate::db::spaces::space_belongs_to_user(conn, &uid, sid)
                    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {}", e)))?;
                if !valid_space {
                    return Err((StatusCode::BAD_REQUEST, "Invalid space_id".to_string()));
                }
            }
        }

        let mut total_updated = 0usize;
        if let Some(ref name) = trimmed_name {
            total_updated += crate::db::workspace_groups::update_workspace_group_name(
                conn,
                &uid,
                &machine_id,
                &group_id,
                name,
            )
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {}", e)))?;
        }
        if let Some(ref space_patch) = req.space_id {
            total_updated += crate::db::workspace_groups::update_workspace_group_space(
                conn,
                &uid,
                &machine_id,
                &group_id,
                space_patch.as_deref(),
            )
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {}", e)))?;
        }
        if total_updated == 0 {
            return Err((StatusCode::NOT_FOUND, "Workspace tab not found".to_string()));
        }

        crate::db::workspace_groups::find_workspace_groups_by_machine(conn, &uid, &machine_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {}", e)))?
            .into_iter()
            .find(|row| row.id == group_id)
            .map(workspace_group_info)
            .ok_or_else(|| (StatusCode::NOT_FOUND, "Workspace tab not found".to_string()))
    })
    .await?;

    state
        .manager
        .publish_workspace_group_updated(&auth_user.user_id, group.clone());
    Ok(Json(group))
}

async fn delete_workspace_group(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((machine_id, group_id)): Path<(String, String)>,
) -> Result<StatusCode, (StatusCode, String)> {
    ensure_machine_row(&state, &auth_user.user_id, &machine_id).await?;

    let uid = auth_user.user_id.clone();
    let mid = machine_id.clone();
    let gid = group_id.clone();
    db_blocking(&state, move |conn| {
        let valid_group = crate::db::workspace_groups::workspace_group_belongs_to_machine(
            conn, &uid, &mid, &gid,
        )
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {}", e)))?;
        if !valid_group {
            return Err((StatusCode::NOT_FOUND, "Workspace tab not found".to_string()));
        }

        crate::db::terminal_sessions::clear_workspace_group(conn, &gid)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {}", e)))?;
        crate::db::workspace_layouts::delete_workspace_layout(conn, &uid, &mid, &gid)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {}", e)))?;
        crate::db::workspace_groups::delete_workspace_group(conn, &uid, &mid, &gid)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {}", e)))?;
        Ok(())
    })
    .await?;

    state
        .manager
        .clear_workspace_group_assignments(&auth_user.user_id, &machine_id, &group_id)
        .await;
    state
        .manager
        .publish_workspace_group_deleted(&auth_user.user_id, &machine_id, &group_id);

    Ok(StatusCode::NO_CONTENT)
}

async fn assign_terminal_workspace_group(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((machine_id, terminal_id)): Path<(String, String)>,
    Json(req): Json<AssignWorkspaceGroupRequest>,
) -> Result<Json<TerminalInfo>, (StatusCode, String)> {
    if !state
        .manager
        .user_can_access_terminal(&auth_user.user_id, &machine_id, &terminal_id)
        .await
    {
        return Err((StatusCode::NOT_FOUND, "Terminal not found".to_string()));
    }
    ensure_machine_row(&state, &auth_user.user_id, &machine_id).await?;

    if let Some(group_id) = req.workspace_group_id.as_deref() {
        let uid = auth_user.user_id.clone();
        let mid = machine_id.clone();
        let gid = group_id.to_string();
        let valid_group = db_blocking(&state, move |conn| {
            crate::db::workspace_groups::workspace_group_belongs_to_machine(conn, &uid, &mid, &gid)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {}", e)))
        })
        .await?;
        if !valid_group {
            return Err((
                StatusCode::BAD_REQUEST,
                "Workspace tab not found".to_string(),
            ));
        }
        if workspace_group_pane_count(
            &state,
            &auth_user.user_id,
            &machine_id,
            group_id,
            Some(&terminal_id),
        )
        .await
            >= MAX_PANES_PER_TAB
        {
            return Err(tab_full_error());
        }
    }

    state
        .manager
        .set_terminal_workspace_group(
            &auth_user.user_id,
            &machine_id,
            &terminal_id,
            req.workspace_group_id,
        )
        .await
        .map(Json)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))
}

async fn destroy_terminal(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((machine_id, terminal_id)): Path<(String, String)>,
    Query(params): Query<HashMap<String, String>>,
) -> Result<StatusCode, (StatusCode, String)> {
    let live_accessible = state
        .manager
        .user_can_access_terminal(&auth_user.user_id, &machine_id, &terminal_id)
        .await;

    if !live_accessible {
        // Also allow deleting hibernated / offline persisted sessions or Bot
        // sub-sessions owned by this user on this machine so deleting a sleeping
        // session permanently removes it instead of returning 404 and resurrecting.
        let can_delete_persisted = {
            let machine_ok = state
                .manager
                .user_can_access_machine(&auth_user.user_id, &machine_id)
                .await
                || state
                    .manager
                    .db_machine_belongs_to_user(&auth_user.user_id, &machine_id);
            if !machine_ok {
                false
            } else if let Ok(conn) = state.db.get() {
                let in_sessions = crate::db::terminal_sessions::find_by_id(&conn, &terminal_id)
                    .ok()
                    .flatten()
                    .is_some_and(|s| s.machine_id == machine_id);
                let in_bots = crate::db::terminal_bots::find_bot_for_terminal(
                    &conn,
                    &auth_user.user_id,
                    &terminal_id,
                )
                .ok()
                .flatten()
                .is_some_and(|b| b.machine_id == machine_id);
                in_sessions || in_bots
            } else {
                false
            }
        };

        if !can_delete_persisted {
            return Err((StatusCode::NOT_FOUND, "Terminal not found".to_string()));
        }

        let mut detached_bot_id = None;
        if let Ok(conn) = state.db.get() {
            if let Ok(Some(bot)) = crate::db::terminal_bots::find_bot_for_terminal(
                &conn,
                &auth_user.user_id,
                &terminal_id,
            ) {
                let _ = crate::db::bot_messages::cancel_active_chains_for_bot(
                    &conn,
                    &auth_user.user_id,
                    &bot.id,
                );
            }
            let _ = crate::db::terminal_sessions::mark_destroyed(&conn, &terminal_id);
            if let Ok(Some(bot_id)) = crate::db::terminal_bots::detach_session(&conn, &terminal_id) {
                detached_bot_id = Some(bot_id);
            }
        }
        if let Some(bot_id) = detached_bot_id {
            crate::db::hot_cache::invalidate_terminal_bots(&state, &auth_user.user_id);
            state.manager.send_event(
                Some(auth_user.user_id.clone()),
                offdesk_protocol::BrowserEvent::TerminalBotsChanged {
                    bot_id,
                    action: "updated".to_string(),
                },
            );
        }
        state
            .manager
            .end_terminal_runs(Some(auth_user.user_id.clone()), &terminal_id);
        return Ok(StatusCode::NO_CONTENT);
    }

    let controller_device_id = state
        .manager
        .get_controller(&auth_user.user_id, &machine_id);
    if !control_action_allowed(
        controller_device_id.as_deref(),
        params.get("device_id").map(|value| value.as_str()),
    ) {
        return Err((StatusCode::FORBIDDEN, "Control required".to_string()));
    }

    let res = state
        .manager
        .destroy_terminal(&machine_id, &terminal_id)
        .await;
    let mut detached_bot_id = None;
    if let Ok(conn) = state.db.get() {
        if let Ok(Some(bot)) = crate::db::terminal_bots::find_bot_for_terminal(
            &conn,
            &auth_user.user_id,
            &terminal_id,
        ) {
            let _ = crate::db::bot_messages::cancel_active_chains_for_bot(
                &conn,
                &auth_user.user_id,
                &bot.id,
            );
        }
        let _ = crate::db::terminal_sessions::mark_destroyed(&conn, &terminal_id);
        if let Ok(Some(bot_id)) = crate::db::terminal_bots::detach_session(&conn, &terminal_id) {
            detached_bot_id = Some(bot_id);
        }
    }
    if let Some(bot_id) = detached_bot_id {
        crate::db::hot_cache::invalidate_terminal_bots(&state, &auth_user.user_id);
        state.manager.send_event(
            Some(auth_user.user_id.clone()),
            offdesk_protocol::BrowserEvent::TerminalBotsChanged {
                bot_id,
                action: "updated".to_string(),
            },
        );
    }
    res.map(|_| StatusCode::NO_CONTENT)
        .map_err(|e| (StatusCode::NOT_FOUND, e))
}

#[derive(Serialize)]
struct ForegroundProcessResponse {
    has_foreground_process: bool,
    process_name: Option<String>,
}

async fn check_foreground_process(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((machine_id, terminal_id)): Path<(String, String)>,
) -> Result<Json<ForegroundProcessResponse>, (StatusCode, String)> {
    if !state
        .manager
        .user_can_access_terminal(&auth_user.user_id, &machine_id, &terminal_id)
        .await
    {
        return Err((StatusCode::NOT_FOUND, "Terminal not found".to_string()));
    }

    let (has_fg, process_name) = state
        .manager
        .check_foreground_process(&machine_id, &terminal_id)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(ForegroundProcessResponse {
        has_foreground_process: has_fg,
        process_name,
    }))
}

/// Where a Space Member's chat attachments go (the app's `ASSISTANT_UPLOAD_DIR`).
const MEMBER_UPLOAD_DIR: &str = "/tmp";

/// How many uploads and one-off paths are remembered for Space Members.
const MEMBER_GRANTS_MAX: usize = 4096;

/// Uploads a Space Member started and the files they may fetch outside the
/// project folders (their own attachment, a zip they asked for), newest last.
static MEMBER_GRANTS: std::sync::Mutex<std::collections::VecDeque<String>> =
    std::sync::Mutex::new(std::collections::VecDeque::new());

/// An absolute path with `~`, `.` and doubled slashes resolved, a relative one
/// joined to `cwd`. `None` for anything with `..` or that cannot be made absolute.
fn clean_absolute(path: &str, cwd: Option<&str>, home: &str) -> Option<String> {
    let path = path.trim();
    if path.is_empty() || path.contains('\0') {
        return None;
    }
    let full = if path == "~" || path.starts_with("~/") {
        if !home.starts_with('/') {
            return None;
        }
        format!("{home}{}", &path[1..])
    } else if path.starts_with('/') {
        path.to_string()
    } else {
        format!("{}/{path}", clean_absolute(cwd?, None, home)?)
    };
    if !full.starts_with('/') {
        return None;
    }
    let mut parts = Vec::new();
    for part in full.split('/') {
        match part {
            "" | "." => {}
            ".." => return None,
            part => parts.push(part),
        }
    }
    Some(format!("/{}", parts.join("/")))
}

fn path_within(path: &str, root: &str) -> bool {
    path == root
        || path
            .strip_prefix(root)
            .is_some_and(|rest| rest.starts_with('/'))
}

/// The folders a Space Member may read, from the folders of the Bots they share.
/// The home folder and anything above it never count, and nothing does when the
/// machine's home folder is unknown.
fn member_roots(dirs: &[String], home: &str) -> Vec<String> {
    let Some(home) = clean_absolute(home, None, "").filter(|home| home != "/") else {
        return Vec::new();
    };
    let mut roots: Vec<String> = Vec::new();
    for dir in dirs {
        let Some(root) = clean_absolute(dir, None, &home) else {
            continue;
        };
        if root == "/" || path_within(&home, &root) || roots.contains(&root) {
            continue;
        }
        roots.push(root);
    }
    roots
}

/// A Space Member's reach on one machine.
#[derive(Debug, Clone)]
struct MemberFiles {
    user_id: String,
    machine_id: String,
    home: String,
    roots: Vec<String>,
}

impl MemberFiles {
    fn grant_key(&self, kind: &str, value: &str) -> String {
        format!("{}\n{}\n{kind}:{value}", self.user_id, self.machine_id)
    }

    fn grant(&self, kind: &str, value: &str) {
        let key = self.grant_key(kind, value);
        let mut grants = MEMBER_GRANTS.lock().unwrap_or_else(|e| e.into_inner());
        if grants.contains(&key) {
            return;
        }
        if grants.len() >= MEMBER_GRANTS_MAX {
            grants.pop_front();
        }
        grants.push_back(key);
    }

    fn granted(&self, kind: &str, value: &str) -> bool {
        let key = self.grant_key(kind, value);
        MEMBER_GRANTS
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .contains(&key)
    }

    /// The cleaned path when it is inside one of the project folders.
    fn in_project(&self, path: &str, cwd: Option<&str>) -> Option<String> {
        let path = clean_absolute(path, cwd, &self.home)?;
        self.roots
            .iter()
            .any(|root| path_within(&path, root))
            .then_some(path)
    }

    /// The cleaned path when the member may read it: inside a project folder,
    /// or a file handed to them (their own attachment, a zip they asked for,
    /// or a shared deliverable inside `<home>/Offdesk/outputs/...`).
    fn readable(&self, path: &str, cwd: Option<&str>) -> Option<String> {
        self.in_project(path, cwd).or_else(|| {
            let clean = clean_absolute(path, cwd, &self.home)?;
            if self.granted("path", &clean) {
                return Some(clean);
            }
            if is_offdesk_output_path(&clean, &self.home) {
                let outputs_prefix = format!("{}/Offdesk/outputs/", self.home.trim_end_matches('/'));
                if let Some(rel) = clean.strip_prefix(&outputs_prefix) {
                    let segments: Vec<&str> = rel.split('/').collect();
                    for depth in 1..=segments.len() {
                        let ancestor = format!("{outputs_prefix}{}", segments[..depth].join("/"));
                        if self.granted("dir", &ancestor) {
                            return Some(clean);
                        }
                    }
                }
            }
            None
        })
    }
}

fn is_offdesk_output_path(clean: &str, home: &str) -> bool {
    let Some(clean_home) = clean_absolute(home, None, "").filter(|h| h != "/") else {
        return false;
    };
    let prefix = format!("{clean_home}/Offdesk/outputs/");
    clean
        .strip_prefix(&prefix)
        .is_some_and(|rel| !rel.is_empty())
}

fn percent_decode_path(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            ) {
                out.push(((hi << 4) | lo) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| raw.to_string())
}

/// Grant a Space Member read access to `/tmp/<plain_name>` attachments and
/// `.../Offdesk/outputs/<...>` deliverables referenced inside chat messages
/// served to them (covers PTY Bot transcripts whose messages live on disk
/// rather than `agent_session_events`).
pub(crate) fn grant_member_attachment_paths<'a>(
    user_id: &str,
    machine_id: &str,
    texts: impl IntoIterator<Item = &'a str>,
) {
    let mut path_grants: Vec<(&'static str, String)> = Vec::new();
    for text in texts {
        for prefix in ["[Attached image: ", "[Attached file: "] {
            let mut rest = text;
            while let Some(idx) = rest.find(prefix) {
                let after = &rest[idx + prefix.len()..];
                let Some(end) = after.find(']') else {
                    break;
                };
                let candidate = after[..end].trim();
                if let Some(clean) = clean_absolute(candidate, None, "") {
                    if clean
                        .strip_prefix("/tmp/")
                        .is_some_and(|name| !name.is_empty() && !name.contains('/'))
                    {
                        path_grants.push(("path", clean));
                    }
                }
                rest = &after[end + 1..];
            }
        }
        // Also extract explicit `<home>/Offdesk/outputs/<...>` deliverables/folders
        // mentioned in PTY transcripts (plain paths, markdown links, or `file://` URLs).
        let marker = "/Offdesk/outputs/";
        let mut search_from = 0usize;
        while let Some(rel_idx) = text[search_from..].find(marker) {
            let marker_start = search_from + rel_idx;
            let before = &text[..marker_start];
            // Walk backwards to the start of the absolute path (first `/` after delimiter).
            let path_start = before
                .rfind(|c: char| {
                    c.is_whitespace()
                        || matches!(
                            c,
                            '(' | '[' | '<' | '"' | '\'' | '`' | ',' | ';' | ':' | '=' | '{' | '}'
                        )
                })
                .map(|i| i + 1)
                .unwrap_or(0);
            let mut prefix_slice = &text[path_start..marker_start];
            // Handle `file://<host>/Users/me/Offdesk/outputs/...`, `file:///Users/me/...`,
            // and plain `/Users/me/Offdesk/outputs/...`.
            if let Some(after_slashes) = prefix_slice.strip_prefix("//") {
                if let Some(path_idx) = after_slashes.find('/') {
                    prefix_slice = &after_slashes[path_idx..];
                } else {
                    prefix_slice = "";
                }
            } else if let Some(first_slash) = prefix_slice.find('/') {
                prefix_slice = &prefix_slice[first_slash..];
            }
            if prefix_slice.starts_with('/') {
                let after_marker = &text[marker_start + marker.len()..];
                let end_rel = after_marker
                    .find(|c: char| {
                        c.is_whitespace()
                            || matches!(
                                c,
                                ')' | ']' | '>' | '"' | '\'' | '`' | ',' | ';' | '{' | '}' | '?' | '#'
                            )
                    })
                    .unwrap_or(after_marker.len());
                let raw_tail = &after_marker[..end_rel];
                if !raw_tail.is_empty() {
                    let is_dir = raw_tail.ends_with('/');
                    let decoded = percent_decode_path(&format!("{prefix_slice}{marker}{raw_tail}"));
                    if let Some(clean) = clean_absolute(&decoded, None, "") {
                        if clean.contains(marker) && !clean.ends_with("/Offdesk/outputs") {
                            path_grants.push((if is_dir { "dir" } else { "path" }, clean));
                        }
                    }
                }
            }
            search_from = marker_start + marker.len();
        }
    }
    if path_grants.is_empty() {
        return;
    }
    let mut grants = MEMBER_GRANTS.lock().unwrap_or_else(|e| e.into_inner());
    for (kind, path) in path_grants {
        let key = format!("{user_id}\n{machine_id}\n{kind}:{path}");
        if grants.contains(&key) {
            continue;
        }
        if grants.len() >= MEMBER_GRANTS_MAX {
            grants.pop_front();
        }
        grants.push_back(key);
    }
}

/// Resolve a Space Member's readable path: first checks project folders & in-memory
/// grants, then falls back to verifying whether a `/tmp/<plain_name>` attachment or
/// `<home>/Offdesk/outputs/<...>` deliverable was referenced in a shared Space
/// chat/session/group/note visible to this member.
async fn member_readable_path(
    state: &AppState,
    member: &MemberFiles,
    path: &str,
    cwd: Option<&str>,
) -> Option<String> {
    if let Some(allowed) = member.readable(path, cwd) {
        return Some(allowed);
    }
    let clean = clean_absolute(path, cwd, &member.home)?;
    let is_tmp_child = clean
        .strip_prefix("/tmp/")
        .is_some_and(|name| !name.is_empty() && !name.contains('/'));
    let is_output = is_offdesk_output_path(&clean, &member.home);
    if !is_tmp_child && !is_output {
        return None;
    }
    let db = state.db.clone();
    let uid = member.user_id.clone();
    let mid = member.machine_id.clone();
    let home = member.home.clone();
    let candidate = clean.clone();
    let visible = tokio::task::spawn_blocking(move || {
        let conn = db.get().ok()?;
        if is_tmp_child {
            crate::db::space_members::member_shared_attachment_visible(&conn, &uid, &mid, &candidate)
                .ok()
        } else {
            crate::db::space_members::member_shared_output_visible(
                &conn, &uid, &mid, &home, &candidate,
            )
            .ok()
        }
    })
    .await
    .ok()
    .flatten()
    .unwrap_or(false);
    if visible {
        member.grant("path", &clean);
        Some(clean)
    } else {
        None
    }
}

enum FileAccess {
    /// The machine's owner: any path.
    Owner,
    /// A Space Member whose Space has Bots on this machine.
    Member(MemberFiles),
}

/// Who is asking for files on `machine_id`: its owner, or a Space Member of a
/// shared Space whose active Bots run there (so colleagues can preview and
/// download deliverables and attach files in shared Space chats). A member only
/// reaches the folders of those Bots; `fs_op` and `write_file` stay owner-only.
async fn file_access(state: &AppState, user_id: &str, machine_id: &str) -> Option<FileAccess> {
    if state.manager.user_can_access_machine(user_id, machine_id).await {
        return Some(FileAccess::Owner);
    }
    let db = state.db.clone();
    let uid = user_id.to_string();
    let mid = machine_id.to_string();
    let scope = tokio::task::spawn_blocking(move || {
        let conn = db.get().ok()?;
        if !crate::db::space_members::user_shares_machine(&conn, &uid, &mid).ok()? {
            return None;
        }
        crate::db::space_members::member_file_scope(&conn, &uid, &mid).ok()
    })
    .await
    .ok()??;
    let (home, live_dirs) = state
        .manager
        .machine_home_and_terminal_dirs(machine_id, &scope.terminal_ids)
        .await?;
    let mut dirs = scope.dirs;
    dirs.extend(live_dirs);
    Some(FileAccess::Member(MemberFiles {
        user_id: user_id.to_string(),
        machine_id: machine_id.to_string(),
        roots: member_roots(&dirs, &home),
        home,
    }))
}

fn outside_project() -> Response {
    fs_read_error(
        StatusCode::FORBIDDEN,
        "permission_denied",
        "Members can only open files in this project's folders".into(),
    )
}

/// `Ok(None)` for the machine's owner, `Ok(Some(_))` for a Space Member, and the
/// "not found" answer for anyone else.
async fn member_files(
    state: &AppState,
    auth_user: &AuthUser,
    machine_id: &str,
) -> Result<Option<MemberFiles>, Response> {
    match file_access(state, &auth_user.user_id, machine_id).await {
        Some(FileAccess::Owner) => Ok(None),
        Some(FileAccess::Member(member)) => Ok(Some(member)),
        None => Err(fs_read_error(
            StatusCode::NOT_FOUND,
            "machine_not_found",
            "Machine not found".into(),
        )),
    }
}

async fn list_directory(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
    Query(params): Query<HashMap<String, String>>,
) -> Result<Json<Vec<DirEntry>>, (StatusCode, String)> {
    let path = params.get("path").map(|s| s.as_str()).unwrap_or("~");
    let path = match file_access(&state, &auth_user.user_id, &machine_id).await {
        None => return Err((StatusCode::NOT_FOUND, "Machine not found".to_string())),
        Some(FileAccess::Owner) => path.to_string(),
        Some(FileAccess::Member(member)) => {
            if let Some(allowed) = member.in_project(path, None) {
                allowed
            } else if clean_absolute(path, None, &member.home)
                .is_some_and(|c| is_offdesk_output_path(&c, &member.home))
            {
                member_readable_path(&state, &member, path, None)
                    .await
                    .ok_or((
                        StatusCode::FORBIDDEN,
                        "Members can only open files in this project's folders".to_string(),
                    ))?
            } else {
                return Err((
                    StatusCode::FORBIDDEN,
                    "Members can only open files in this project's folders".to_string(),
                ));
            }
        }
    };
    let path = path.as_str();
    let show_hidden = matches!(
        params.get("show_hidden").map(String::as_str),
        Some("1" | "true")
    );
    state
        .manager
        .list_directory(&machine_id, path, show_hidden)
        .await
        .map(Json)
        .map_err(|e| (StatusCode::BAD_REQUEST, e))
}

fn fs_read_error(status: StatusCode, code: &str, message: String) -> Response {
    (
        status,
        Json(serde_json::json!({ "error": code, "message": message })),
    )
        .into_response()
}

/// Read one file from a machine as base64 JSON. The machine caps files at
/// `FS_READ_MAX_BYTES` so the response fits the paired-app transport.
async fn read_file(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    use crate::machine_manager::FsReadFailure;
    use offdesk_protocol::FsReadErrorCode as Code;

    let member = match member_files(&state, &auth_user, &machine_id).await {
        Ok(member) => member,
        Err(response) => return response,
    };
    let Some(path) = params.get("path").filter(|p| !p.is_empty()) else {
        return fs_read_error(
            StatusCode::BAD_REQUEST,
            "bad_request",
            "path is required".into(),
        );
    };
    let cwd = params
        .get("cwd")
        .map(String::as_str)
        .filter(|c| !c.is_empty());
    // A member's path is checked here and sent already resolved.
    let member_path = match &member {
        Some(member) => match member_readable_path(&state, member, path, cwd).await {
            Some(path) => Some(path),
            None => return outside_project(),
        },
        None => None,
    };
    let (path, cwd) = match &member_path {
        Some(path) => (path, None),
        None => (path, cwd),
    };

    match state.manager.read_file(&machine_id, path, cwd).await {
        Ok(file) => {
            let mut body = serde_json::json!({
                "name": file.name,
                "path": file.path,
                "mime": file.mime,
                "size": file.size,
                "data_base64": file.data_base64,
            });
            // Only a machine that can write files sends the hash; the app
            // offers editing when it is there.
            if let Some(sha256) = file.sha256 {
                body["sha256"] = sha256.into();
            }
            Json(body).into_response()
        }
        Err(FsReadFailure::Machine {
            code,
            message,
            size,
            path,
        }) => {
            let (status, name) = match code {
                Code::NotFound => (StatusCode::NOT_FOUND, "not_found"),
                Code::IsDirectory => (StatusCode::BAD_REQUEST, "is_directory"),
                Code::TooLarge => (StatusCode::PAYLOAD_TOO_LARGE, "too_large"),
                Code::PermissionDenied => (StatusCode::FORBIDDEN, "permission_denied"),
                Code::Io => (StatusCode::BAD_GATEWAY, "io"),
            };
            let mut body = serde_json::json!({ "error": name, "message": message });
            if let Some(size) = size {
                body["size"] = size.into();
            }
            if let Some(path) = path {
                body["path"] = path.into();
            }
            (status, Json(body)).into_response()
        }
        Err(FsReadFailure::Outdated) => fs_read_error(
            StatusCode::CONFLICT,
            "machine_outdated",
            "This machine needs to be updated before it can send files".into(),
        ),
        Err(FsReadFailure::NoMachine) => fs_read_error(
            StatusCode::NOT_FOUND,
            "machine_not_found",
            "Machine is not connected".into(),
        ),
        Err(FsReadFailure::Disconnected) => fs_read_error(
            StatusCode::BAD_GATEWAY,
            "machine_disconnected",
            "Machine disconnected".into(),
        ),
        Err(FsReadFailure::Timeout) => fs_read_error(
            StatusCode::GATEWAY_TIMEOUT,
            "timeout",
            "The machine took too long to read the file".into(),
        ),
    }
}

#[derive(Deserialize)]
struct WriteFileBody {
    path: String,
    data_base64: String,
    base_sha256: String,
}

/// Replace a text file on a machine with what the app's editor saved. The
/// machine refuses when the file changed since `base_sha256` (409
/// `conflict`, with the hash now), and when it isn't UTF-8 text.
async fn write_file(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
    Json(body): Json<WriteFileBody>,
) -> Response {
    use crate::machine_manager::FsWriteFailure;
    use offdesk_protocol::FsWriteErrorCode as Code;

    if !state
        .manager
        .user_can_access_machine(&auth_user.user_id, &machine_id)
        .await
    {
        return fs_read_error(
            StatusCode::NOT_FOUND,
            "machine_not_found",
            "Machine not found".into(),
        );
    }
    if body.path.is_empty() || body.base_sha256.is_empty() {
        return fs_read_error(
            StatusCode::BAD_REQUEST,
            "bad_request",
            "path and base_sha256 are required".into(),
        );
    }

    match state
        .manager
        .write_file(&machine_id, &body.path, body.data_base64, &body.base_sha256)
        .await
    {
        Ok(file) => Json(serde_json::json!({
            "path": file.path,
            "size": file.size,
            "sha256": file.sha256,
        }))
        .into_response(),
        Err(FsWriteFailure::Machine {
            code,
            message,
            sha256,
        }) => {
            let (status, name) = match code {
                Code::NotFound => (StatusCode::NOT_FOUND, "not_found"),
                Code::IsDirectory => (StatusCode::BAD_REQUEST, "is_directory"),
                Code::TooLarge => (StatusCode::PAYLOAD_TOO_LARGE, "too_large"),
                Code::PermissionDenied => (StatusCode::FORBIDDEN, "permission_denied"),
                Code::NotText => (StatusCode::UNPROCESSABLE_ENTITY, "not_text"),
                Code::Conflict => (StatusCode::CONFLICT, "conflict"),
                Code::Io => (StatusCode::BAD_GATEWAY, "io"),
            };
            let mut body = serde_json::json!({ "error": name, "message": message });
            if let Some(sha256) = sha256 {
                body["sha256"] = sha256.into();
            }
            (status, Json(body)).into_response()
        }
        Err(FsWriteFailure::Outdated) => fs_read_error(
            StatusCode::CONFLICT,
            "machine_outdated",
            "This machine needs to be updated before it can save files".into(),
        ),
        Err(FsWriteFailure::NoMachine) => fs_read_error(
            StatusCode::NOT_FOUND,
            "machine_not_found",
            "Machine is not connected".into(),
        ),
        Err(FsWriteFailure::Disconnected) => fs_read_error(
            StatusCode::BAD_GATEWAY,
            "machine_disconnected",
            "Machine disconnected".into(),
        ),
        Err(FsWriteFailure::Timeout) => fs_read_error(
            StatusCode::GATEWAY_TIMEOUT,
            "timeout",
            "The machine took too long to save the file".into(),
        ),
    }
}

/// Run one file operation (mkdir, create, rename, trash, copy, move) on a
/// machine. The body is an `FsOp` tagged by `op`.
async fn fs_op(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
    Json(op): Json<offdesk_protocol::FsOp>,
) -> Response {
    if !state
        .manager
        .user_can_access_machine(&auth_user.user_id, &machine_id)
        .await
    {
        return fs_read_error(
            StatusCode::NOT_FOUND,
            "machine_not_found",
            "Machine not found".into(),
        );
    }

    match state.manager.fs_op(&machine_id, op).await {
        Ok(paths) => Json(serde_json::json!({ "paths": paths })).into_response(),
        Err(failure) => fs_op_failure_response(failure),
    }
}

/// The `{error, message, path?}` response for a failed file operation.
fn fs_op_failure_response(failure: crate::machine_manager::FsOpFailure) -> Response {
    use crate::machine_manager::FsOpFailure;
    use offdesk_protocol::FsOpErrorCode as Code;

    match failure {
        FsOpFailure::Machine {
            code,
            message,
            path,
        } => {
            let (status, name) = match code {
                Code::NotFound => (StatusCode::NOT_FOUND, "not_found"),
                Code::Exists => (StatusCode::CONFLICT, "exists"),
                Code::PermissionDenied => (StatusCode::FORBIDDEN, "permission_denied"),
                Code::Invalid => (StatusCode::BAD_REQUEST, "invalid"),
                Code::TooLarge => (StatusCode::PAYLOAD_TOO_LARGE, "too_large"),
                Code::NoSpace => (StatusCode::INSUFFICIENT_STORAGE, "no_space"),
                Code::Io => (StatusCode::BAD_GATEWAY, "io"),
            };
            let mut body = serde_json::json!({ "error": name, "message": message });
            if let Some(path) = path {
                body["path"] = path.into();
            }
            (status, Json(body)).into_response()
        }
        FsOpFailure::Outdated => fs_read_error(
            StatusCode::CONFLICT,
            "machine_outdated",
            "This machine needs to be updated before it can manage files".into(),
        ),
        FsOpFailure::NoMachine => fs_read_error(
            StatusCode::NOT_FOUND,
            "machine_not_found",
            "Machine is not connected".into(),
        ),
        FsOpFailure::Disconnected => fs_read_error(
            StatusCode::BAD_GATEWAY,
            "machine_disconnected",
            "Machine disconnected".into(),
        ),
        FsOpFailure::Timeout => fs_read_error(
            StatusCode::GATEWAY_TIMEOUT,
            "timeout",
            "The machine took too long to finish the operation".into(),
        ),
    }
}

const FS_STEP_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(60);
const FS_ZIP_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(10 * 60);

/// One upload chunk is base64 JSON of up to `UPLOAD_CHUNK_MAX_BYTES`
/// (~2.8 MB); axum's 2 MB default would refuse it.
const FS_CHUNK_MAX_BODY: usize = 4 * 1024 * 1024;

/// Longest `read_range` the node answers (it enforces the same cap).
const FS_READ_RANGE_MAX: u64 = 4 * 1024 * 1024;

/// Send a transfer request to a machine. The caller has already checked who is
/// asking with `member_files`, and a member's paths against their folders.
async fn fs_send(
    state: &AppState,
    machine_id: &str,
    msg: impl FnOnce(String) -> offdesk_protocol::HubToMachine,
    timeout: std::time::Duration,
) -> Result<crate::machine_manager::FsTransferReply, Response> {
    let request_id = uuid::Uuid::new_v4().to_string();
    let msg = msg(request_id.clone());
    state
        .manager
        .fs_transfer(machine_id, request_id, msg, timeout)
        .await
        .map_err(fs_op_failure_response)
}

fn unexpected_reply() -> Response {
    fs_read_error(
        StatusCode::BAD_GATEWAY,
        "io",
        "Unexpected reply from the machine".into(),
    )
}

#[derive(Deserialize)]
struct UploadBeginBody {
    dest_dir: String,
    filename: String,
    size: u64,
    #[serde(default)]
    on_conflict: offdesk_protocol::OnConflict,
    /// Offer positional (parallel-safe) chunks of exactly this size.
    #[serde(default)]
    chunk_bytes: Option<u32>,
}

#[derive(Deserialize)]
struct UploadChunkBody {
    upload_id: String,
    index: u32,
    data: String,
}

#[derive(Deserialize)]
struct UploadIdBody {
    upload_id: String,
}

/// Start an upload into a directory; the hub picks the upload id.
async fn fs_upload_begin(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
    Json(mut body): Json<UploadBeginBody>,
) -> Response {
    use crate::machine_manager::FsTransferReply;
    let member = match member_files(&state, &auth_user, &machine_id).await {
        Ok(member) => member,
        Err(response) => return response,
    };
    let upload_id = uuid::Uuid::new_v4().to_string();
    if let Some(member) = &member {
        // A member only adds attachments: one folder, a plain name, nothing replaced.
        let dest = clean_absolute(&body.dest_dir, None, &member.home);
        let name = body.filename.trim();
        let plain_name =
            !name.is_empty() && name != "." && name != ".." && !name.contains(['/', '\\', '\0']);
        if dest.as_deref() != Some(MEMBER_UPLOAD_DIR) || !plain_name {
            return outside_project();
        }
        body.dest_dir = MEMBER_UPLOAD_DIR.to_string();
        if matches!(body.on_conflict, offdesk_protocol::OnConflict::Replace) {
            body.on_conflict = offdesk_protocol::OnConflict::KeepBoth;
        }
        member.grant("upload", &upload_id);
    }
    let id = upload_id.clone();
    let msg = move |request_id| offdesk_protocol::HubToMachine::FsUploadBegin {
        request_id,
        upload_id: id,
        dest_dir: body.dest_dir,
        filename: body.filename,
        size: body.size,
        on_conflict: body.on_conflict,
        chunk_bytes: body.chunk_bytes,
    };
    match fs_send(&state, &machine_id, msg, FS_STEP_TIMEOUT).await {
        Ok(FsTransferReply::Ack { parallel, .. }) => {
            Json(serde_json::json!({ "upload_id": upload_id, "parallel": parallel }))
                .into_response()
        }
        Ok(_) => unexpected_reply(),
        Err(response) => response,
    }
}

async fn fs_upload_chunk(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
    Json(body): Json<UploadChunkBody>,
) -> Response {
    use crate::machine_manager::FsTransferReply;
    match member_files(&state, &auth_user, &machine_id).await {
        Ok(Some(member)) if !member.granted("upload", &body.upload_id) => return outside_project(),
        Ok(_) => {}
        Err(response) => return response,
    }
    let msg = move |request_id| offdesk_protocol::HubToMachine::FsUploadChunk {
        request_id,
        upload_id: body.upload_id,
        index: body.index,
        data: body.data,
    };
    match fs_send(&state, &machine_id, msg, FS_STEP_TIMEOUT).await {
        Ok(FsTransferReply::Ack { received, .. }) => {
            Json(serde_json::json!({ "received": received })).into_response()
        }
        Ok(_) => unexpected_reply(),
        Err(response) => response,
    }
}

async fn fs_upload_end(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
    Json(body): Json<UploadIdBody>,
) -> Response {
    use crate::machine_manager::FsTransferReply;
    let member = match member_files(&state, &auth_user, &machine_id).await {
        Ok(Some(member)) if !member.granted("upload", &body.upload_id) => return outside_project(),
        Ok(member) => member,
        Err(response) => return response,
    };
    let msg = move |request_id| offdesk_protocol::HubToMachine::FsUploadEnd {
        request_id,
        upload_id: body.upload_id,
    };
    match fs_send(&state, &machine_id, msg, FS_STEP_TIMEOUT).await {
        Ok(FsTransferReply::Done { path, size }) => {
            // The member may open what they just attached.
            if let Some(member) = &member {
                if let Some(clean) = clean_absolute(&path, None, &member.home) {
                    member.grant("path", &clean);
                }
            }
            Json(serde_json::json!({ "path": path, "size": size })).into_response()
        }
        Ok(_) => unexpected_reply(),
        Err(response) => response,
    }
}

async fn fs_upload_abort(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
    Json(body): Json<UploadIdBody>,
) -> Response {
    match member_files(&state, &auth_user, &machine_id).await {
        Ok(Some(member)) if !member.granted("upload", &body.upload_id) => return outside_project(),
        Ok(_) => {}
        Err(response) => return response,
    }
    state
        .manager
        .fs_upload_abort(&machine_id, body.upload_id)
        .await;
    StatusCode::NO_CONTENT.into_response()
}

#[derive(Deserialize)]
struct ReadRangeQuery {
    path: String,
    #[serde(default)]
    offset: u64,
    #[serde(default = "default_read_range_length")]
    length: u64,
}

fn default_read_range_length() -> u64 {
    FS_READ_RANGE_MAX
}

/// Read a byte range of a regular file as base64 JSON.
async fn fs_read_range(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
    Query(mut query): Query<ReadRangeQuery>,
) -> Response {
    use crate::machine_manager::FsTransferReply;
    match member_files(&state, &auth_user, &machine_id).await {
        Ok(Some(member)) if !query.path.is_empty() => {
            match member_readable_path(&state, &member, &query.path, None).await {
                Some(path) => query.path = path,
                None => return outside_project(),
            }
        }
        Ok(_) => {}
        Err(response) => return response,
    }
    if query.path.is_empty() {
        return fs_read_error(
            StatusCode::BAD_REQUEST,
            "invalid",
            "path is required".into(),
        );
    }
    if query.length > FS_READ_RANGE_MAX {
        return fs_read_error(
            StatusCode::BAD_REQUEST,
            "invalid",
            format!("length is capped at {FS_READ_RANGE_MAX} bytes"),
        );
    }
    let msg = move |request_id| offdesk_protocol::HubToMachine::FsReadRange {
        request_id,
        path: query.path,
        offset: query.offset,
        length: query.length,
    };
    match fs_send(&state, &machine_id, msg, FS_STEP_TIMEOUT).await {
        Ok(FsTransferReply::Range {
            size,
            data_base64,
            eof,
        }) => Json(serde_json::json!({
            "size": size,
            "data_base64": data_base64,
            "eof": eof,
        }))
        .into_response(),
        Ok(_) => unexpected_reply(),
        Err(response) => response,
    }
}

#[derive(Deserialize)]
struct ZipBody {
    paths: Vec<String>,
}

/// Zip files/folders on the machine; the app then pulls the zip with
/// `read_range`.
async fn fs_zip(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
    Json(mut body): Json<ZipBody>,
) -> Response {
    use crate::machine_manager::FsTransferReply;
    let member = match member_files(&state, &auth_user, &machine_id).await {
        Ok(member) => member,
        Err(response) => return response,
    };
    if let Some(member) = &member {
        let mut paths = Vec::with_capacity(body.paths.len());
        for path in &body.paths {
            match member_readable_path(&state, member, path, None).await {
                Some(path) => paths.push(path),
                None => return outside_project(),
            }
        }
        body.paths = paths;
    }
    let msg = move |request_id| offdesk_protocol::HubToMachine::FsZip {
        request_id,
        paths: body.paths,
    };
    match fs_send(&state, &machine_id, msg, FS_ZIP_TIMEOUT).await {
        Ok(FsTransferReply::Zip { path, size, name }) => {
            // The member fetches the zip they asked for with `read_range`.
            if let Some(member) = &member {
                if let Some(clean) = clean_absolute(&path, None, &member.home) {
                    member.grant("path", &clean);
                }
            }
            Json(serde_json::json!({ "path": path, "size": size, "name": name })).into_response()
        }
        Ok(_) => unexpected_reply(),
        Err(response) => response,
    }
}

async fn get_machine_stats(
    Path(machine_id): Path<String>,
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> impl IntoResponse {
    if !state
        .manager
        .user_can_access_machine(&auth_user.user_id, &machine_id)
        .await
    {
        return StatusCode::NOT_FOUND.into_response();
    }

    match state.manager.get_machine_stats(&machine_id).await {
        Some(stats) => Json(stats).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

#[derive(Deserialize)]
struct SwitchTerminalRuntimeBody {
    agent: offdesk_protocol::RunAgent,
    #[serde(default = "default_true")]
    carry_context: bool,
    #[serde(default)]
    force: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Serialize)]
struct SwitchTerminalRuntimeResponse {
    terminal_id: String,
    agent: String,
    carried_messages: usize,
    in_place: bool,
}

async fn switch_terminal_runtime(
    Path((machine_id, terminal_id)): Path<(String, String)>,
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: axum::http::HeaderMap,
    Json(body): Json<SwitchTerminalRuntimeBody>,
) -> impl IntoResponse {
    if let Err((status, msg)) = super::dispatcher::require_owner(
        &state,
        &auth_user,
        &headers,
        "仅限用户本人切换对话引擎",
    ) {
        return (status, msg).into_response();
    }
    match state
        .manager
        .switch_terminal_runtime(
            &auth_user.user_id,
            &machine_id,
            &terminal_id,
            crate::machine_manager::SwitchTerminalRuntimeRequest {
                agent: body.agent,
                carry_context: body.carry_context,
                force: body.force,
            },
        )
        .await
    {
        Ok(outcome) => {
            crate::db::hot_cache::invalidate_terminal_bots(&state, &auth_user.user_id);
            Json(SwitchTerminalRuntimeResponse {
                terminal_id: outcome.terminal_id,
                agent: outcome.agent.as_str().to_string(),
                carried_messages: outcome.carried_messages,
                in_place: outcome.in_place,
            })
            .into_response()
        }
        Err(crate::machine_manager::SwitchRuntimeError::NotFound(m)) => {
            (StatusCode::NOT_FOUND, Json(serde_json::json!({ "error": m }))).into_response()
        }
        Err(crate::machine_manager::SwitchRuntimeError::BadRequest(m)) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": m })),
        )
            .into_response(),
        Err(crate::machine_manager::SwitchRuntimeError::Conflict(m)) => {
            (StatusCode::CONFLICT, Json(serde_json::json!({ "error": m }))).into_response()
        }
        Err(crate::machine_manager::SwitchRuntimeError::Internal(m)) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": m })),
        )
            .into_response(),
    }
}

#[derive(Deserialize)]
struct UpgradeTerminalToStructuredBody {
    #[serde(default = "default_true")]
    carry_context: bool,
    #[serde(default)]
    force: bool,
}

#[derive(Serialize)]
struct UpgradeTerminalToStructuredResponse {
    session: offdesk_protocol::AgentSessionInfo,
    old_terminal_id: String,
    carried_messages: usize,
    resumed_session_ref: Option<String>,
}

/// Owner-triggered one-click upgrade of ANY legacy PTY AI conversation (Bot clone,
/// side chat, standalone PTY chat, or Bot primary terminal) to Native Structured mode.
async fn upgrade_terminal_to_structured(
    Path((machine_id, terminal_id)): Path<(String, String)>,
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: axum::http::HeaderMap,
    Json(body): Json<UpgradeTerminalToStructuredBody>,
) -> impl IntoResponse {
    if let Err((status, msg)) = super::dispatcher::require_owner(
        &state,
        &auth_user,
        &headers,
        "仅限用户本人升级对话运行模式",
    ) {
        return (status, msg).into_response();
    }
    match state
        .manager
        .upgrade_terminal_to_structured(
            &auth_user.user_id,
            &machine_id,
            &terminal_id,
            crate::machine_manager::UpgradeTerminalToStructuredRequest {
                carry_context: body.carry_context,
                force: body.force,
            },
            None,
        )
        .await
    {
        Ok(outcome) => {
            crate::db::hot_cache::invalidate_terminal_bots(&state, &auth_user.user_id);
            Json(UpgradeTerminalToStructuredResponse {
                session: outcome.session,
                old_terminal_id: outcome.old_terminal_id,
                carried_messages: outcome.carried_messages,
                resumed_session_ref: outcome.resumed_session_ref,
            })
            .into_response()
        }
        Err(crate::machine_manager::StructuredModeError::NotFound(m)) => {
            (StatusCode::NOT_FOUND, Json(serde_json::json!({ "error": m }))).into_response()
        }
        Err(crate::machine_manager::StructuredModeError::BadRequest(m)) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": m })),
        )
            .into_response(),
        Err(crate::machine_manager::StructuredModeError::Conflict(m)) => {
            (StatusCode::CONFLICT, Json(serde_json::json!({ "error": m }))).into_response()
        }
        Err(crate::machine_manager::StructuredModeError::Internal(m)) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": m })),
        )
            .into_response(),
    }
}

#[derive(Serialize)]
struct ReloadTerminalResponse {
    terminal_id: String,
    agent: String,
}

/// `POST /api/machines/{machine_id}/terminals/{terminal_id}/reload` (OFF-197): restart the
/// agent on the same session so it loads its MCP servers again.
async fn reload_terminal(
    Path((machine_id, terminal_id)): Path<(String, String)>,
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: axum::http::HeaderMap,
) -> impl IntoResponse {
    if let Err((status, msg)) =
        super::dispatcher::require_owner(&state, &auth_user, &headers, "仅限用户本人重载对话")
    {
        return (status, msg).into_response();
    }
    use crate::machine_manager::ReloadError;
    match state
        .manager
        .reload_terminal_agent(&auth_user.user_id, &machine_id, &terminal_id)
        .await
    {
        Ok(outcome) => Json(ReloadTerminalResponse {
            terminal_id: outcome.terminal_id,
            agent: outcome.agent.as_str().to_string(),
        })
        .into_response(),
        Err(e) => {
            let (status, m) = match e {
                ReloadError::NotFound(m) => (StatusCode::NOT_FOUND, m),
                ReloadError::BadRequest(m) => (StatusCode::BAD_REQUEST, m),
                ReloadError::Conflict(m) => (StatusCode::CONFLICT, m),
                ReloadError::Internal(m) => (StatusCode::INTERNAL_SERVER_ERROR, m),
            };
            (status, Json(serde_json::json!({ "error": m }))).into_response()
        }
    }
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/machines", get(list_machines))
        .route("/api/terminals", get(list_all_terminals))
        .route(
            "/api/machines/{machine_id}/terminals",
            get(list_machine_terminals),
        )
        .route(
            "/api/machines/{machine_id}/terminals",
            post(create_terminal),
        )
        .route(
            "/api/machines/{machine_id}/workspace-groups",
            get(list_workspace_groups).post(create_workspace_group),
        )
        .route(
            "/api/machines/{machine_id}/workspace-groups/order",
            put(reorder_workspace_groups),
        )
        .route(
            "/api/machines/{machine_id}/workspace-layouts",
            get(list_workspace_layouts).put(save_workspace_layout),
        )
        .route(
            "/api/machines/{machine_id}/workspace-groups/{group_id}",
            patch(rename_workspace_group).delete(delete_workspace_group),
        )
        .route(
            "/api/machines/{machine_id}/terminals/{terminal_id}/workspace-group",
            put(assign_terminal_workspace_group),
        )
        .route(
            "/api/machines/{machine_id}/terminals/{terminal_id}",
            patch(rename_terminal).delete(destroy_terminal),
        )
        .route(
            "/api/machines/{machine_id}/terminals/{terminal_id}/foreground-process",
            get(check_foreground_process),
        )
        .route(
            "/api/machines/{machine_id}/terminals/{terminal_id}/switch-runtime",
            post(switch_terminal_runtime),
        )
        .route(
            "/api/machines/{machine_id}/terminals/{terminal_id}/upgrade-structured",
            post(upgrade_terminal_to_structured),
        )
        .route(
            "/api/machines/{machine_id}/terminals/{terminal_id}/reload",
            post(reload_terminal),
        )
        .route("/api/machines/{machine_id}/fs/list", get(list_directory))
        .route("/api/machines/{machine_id}/fs/read", get(read_file))
        .route(
            "/api/machines/{machine_id}/fs/write",
            // The content is base64 JSON up to FS_READ_MAX_BYTES; axum's
            // 2 MB default would refuse it.
            put(write_file).layer(DefaultBodyLimit::max(FS_WRITE_MAX_BODY)),
        )
        .route("/api/machines/{machine_id}/fs/op", post(fs_op))
        .route(
            "/api/machines/{machine_id}/fs/upload/begin",
            post(fs_upload_begin),
        )
        .route(
            "/api/machines/{machine_id}/fs/upload/chunk",
            post(fs_upload_chunk).layer(DefaultBodyLimit::max(FS_CHUNK_MAX_BODY)),
        )
        .route(
            "/api/machines/{machine_id}/fs/upload/end",
            post(fs_upload_end),
        )
        .route(
            "/api/machines/{machine_id}/fs/upload/abort",
            post(fs_upload_abort),
        )
        .route("/api/machines/{machine_id}/fs/read_range", get(fs_read_range))
        .route("/api/machines/{machine_id}/fs/zip", post(fs_zip))
        .route("/api/machines/{machine_id}/stats", get(get_machine_stats))
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::{
        body::{to_bytes, Body},
        extract::{Path, State},
        http::{header, Method, Request, StatusCode},
        Json,
    };
    use offdesk_protocol::{
        AgentBrowserInfo, HubToMachine, MachineInfo, MachineToHub, TerminalInfo, TerminalOpener,
        TerminalOpenerKind, WorkspaceLayoutNode,
    };
    use r2d2::Pool;
    use r2d2_sqlite::SqliteConnectionManager;
    use serde_json::{json, Value};
    use tower::ServiceExt;

    use super::{
        assign_terminal_workspace_group, control_action_allowed, create_terminal,
        create_workspace_group, list_all_terminals, rename_workspace_group,
        validate_workspace_layout_node,
        with_agent_browser_pane_ids, workspace_layout_terminal_ids_for_group_key,
        AssignWorkspaceGroupRequest,
        CreateTerminalRequest, CreateWorkspaceGroupRequest, RenameWorkspaceGroupRequest,
        MAX_PANES_PER_TAB,
    };
    use crate::{
        attach_router::HubRouter,
        auth::{sign_jwt, AuthUser},
        machine_manager::MachineManager,
        AppState,
    };

    fn test_state() -> AppState {
        let pool = Pool::builder()
            .max_size(1)
            .build(SqliteConnectionManager::memory())
            .unwrap();
        let conn = pool.get().unwrap();
        crate::db::init_db(&conn).unwrap();
        crate::db::users::create_user(&conn, "user-a", "test", "user-a", "User A", None, "admin")
            .unwrap();
        drop(conn);

        AppState {
            manager: Arc::new(MachineManager::new(pool.clone())),
            router: Arc::new(HubRouter::new()),
            db: pool,
            jwt_secret: "test-secret".to_string(),
            base_url: "http://localhost:4317".to_string(),
            dev_mode: false,
            github_client_id: None,
            github_client_secret: None,
            google_client_id: None,
            google_client_secret: None,
        }
    }

    fn machine(id: &str) -> MachineInfo {
        MachineInfo {
            id: id.to_string(),
            name: format!("machine-{id}"),
            os: "linux".to_string(),
            home_dir: "/tmp".to_string(),
            production: false,
        }
    }

    fn terminal(id: &str, cwd: &str, workspace_group_id: Option<&str>) -> TerminalInfo {
        TerminalInfo {
            id: id.to_string(),
            machine_id: "machine-a".to_string(),
            title: format!("Terminal {id}"),
            cwd: cwd.to_string(),
            title_source: Default::default(),
            workspace_group_id: workspace_group_id.map(str::to_string),
            cols: 80,
            rows: 24,
            attention: None,
            opened_by: None,
            last_activity_ms: None,
            last_message_ms: None,
            last_said: None,
            custom_title: None,
            reachable: true,
        }
    }

    async fn state_with_terminals(terminals: Vec<TerminalInfo>) -> AppState {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "machine-a",
                "user-a",
                "Machine A",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
        }
        state
            .manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        state
            .manager
            .handle_machine_message("machine-a", MachineToHub::ExistingTerminals { terminals })
            .await;
        state
    }

    async fn get_json(state: &AppState, uri: &str) -> (StatusCode, Value) {
        let token = sign_jwt("user-a", &state.jwt_secret);
        let response = super::router()
            .with_state(state.clone())
            .oneshot(
                Request::builder()
                    .uri(uri)
                    .header(header::AUTHORIZATION, format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    #[tokio::test]
    async fn fs_read_maps_machine_errors_to_http_statuses() {
        let state = state_with_terminals(Vec::new()).await;
        // machine-a registered without capabilities: it predates fs-read-v1.
        let (status, body) =
            get_json(&state, "/api/machines/machine-a/fs/read?path=/etc/hosts").await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["error"], "machine_outdated");

        let (status, body) = get_json(&state, "/api/machines/machine-a/fs/read").await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["error"], "bad_request");

        let (status, _) = get_json(&state, "/api/machines/other/fs/read?path=/x").await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn fs_read_returns_file_json_and_typed_failures() {
        use offdesk_protocol::FsReadErrorCode;
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "machine-a",
                "user-a",
                "Machine A",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
        }
        let (_, mut commands) = state
            .manager
            .register_machine_with_capabilities(
                machine("machine-a"),
                Some("user-a".to_string()),
                vec![offdesk_protocol::FS_READ_CAPABILITY.to_string()],
            )
            .await;
        let machine_side = {
            let manager = state.manager.clone();
            tokio::spawn(async move {
                // First request: success. Second: too_large.
                for round in 0..2 {
                    let Some(HubToMachine::FsReadFile { request_id, .. }) = commands.recv().await
                    else {
                        panic!("expected FsReadFile");
                    };
                    let reply = if round == 0 {
                        MachineToHub::FsReadResult {
                            request_id,
                            name: "a.txt".into(),
                            path: "/w/a.txt".into(),
                            mime: "text/plain".into(),
                            size: 2,
                            data_base64: "aGk=".into(),
                            sha256: Some("ab".into()),
                        }
                    } else {
                        MachineToHub::FsReadError {
                            request_id,
                            code: FsReadErrorCode::TooLarge,
                            message: "big".into(),
                            size: Some(99),
                            path: Some("/w/big".into()),
                        }
                    };
                    manager.handle_machine_message("machine-a", reply).await;
                }
            })
        };
        let (status, body) =
            get_json(&state, "/api/machines/machine-a/fs/read?path=a.txt&cwd=/w").await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["data_base64"], "aGk=");
        assert_eq!(body["mime"], "text/plain");
        assert_eq!(body["sha256"], "ab");

        let (status, body) = get_json(&state, "/api/machines/machine-a/fs/read?path=big").await;
        assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
        assert_eq!(body["error"], "too_large");
        assert_eq!(body["size"], 99);
        assert_eq!(body["path"], "/w/big");
        machine_side.await.unwrap();
    }

    async fn put_fs_write(state: &AppState, machine_id: &str, body: Value) -> (StatusCode, Value) {
        let token = sign_jwt("user-a", &state.jwt_secret);
        let response = super::router()
            .with_state(state.clone())
            .oneshot(
                Request::builder()
                    .method(Method::PUT)
                    .uri(format!("/api/machines/{machine_id}/fs/write"))
                    .header(header::AUTHORIZATION, format!("Bearer {token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(body.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    #[tokio::test]
    async fn fs_write_saves_and_maps_a_conflict() {
        use offdesk_protocol::FsWriteErrorCode;
        let state = state_with_terminals(Vec::new()).await;
        let save = serde_json::json!({
            "path": "/w/.env",
            "data_base64": "QT0yCg==",
            "base_sha256": "ab",
        });
        // machine-a registered without capabilities: it predates fs-write-v1.
        let (status, body) = put_fs_write(&state, "machine-a", save.clone()).await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["error"], "machine_outdated");

        let (status, _) = put_fs_write(&state, "other", save.clone()).await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        let (_, mut commands) = state
            .manager
            .register_machine_with_capabilities(
                machine("machine-a"),
                Some("user-a".to_string()),
                vec![offdesk_protocol::FS_WRITE_CAPABILITY.to_string()],
            )
            .await;
        let machine_side = {
            let manager = state.manager.clone();
            tokio::spawn(async move {
                // First request: saved. Second: the file changed meanwhile.
                for round in 0..2 {
                    let Some(HubToMachine::FsWriteFile { request_id, .. }) = commands.recv().await
                    else {
                        panic!("expected FsWriteFile");
                    };
                    let reply = if round == 0 {
                        MachineToHub::FsWriteResult {
                            request_id,
                            path: "/w/.env".into(),
                            size: 4,
                            sha256: "cd".into(),
                        }
                    } else {
                        MachineToHub::FsWriteError {
                            request_id,
                            code: FsWriteErrorCode::Conflict,
                            message: "changed".into(),
                            sha256: Some("ef".into()),
                        }
                    };
                    manager.handle_machine_message("machine-a", reply).await;
                }
            })
        };
        let (status, body) = put_fs_write(&state, "machine-a", save.clone()).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["sha256"], "cd");

        let (status, body) = put_fs_write(&state, "machine-a", save).await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["error"], "conflict");
        assert_eq!(body["sha256"], "ef");
        machine_side.await.unwrap();
    }

    async fn post_fs_op(state: &AppState, machine_id: &str, body: Value) -> (StatusCode, Value) {
        let token = sign_jwt("user-a", &state.jwt_secret);
        let response = super::router()
            .with_state(state.clone())
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri(format!("/api/machines/{machine_id}/fs/op"))
                    .header(header::AUTHORIZATION, format!("Bearer {token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(body.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    #[tokio::test]
    async fn fs_op_runs_and_maps_errors() {
        use offdesk_protocol::{FsOp, FsOpErrorCode};
        let state = state_with_terminals(Vec::new()).await;
        let mkdir = serde_json::json!({ "op": "mkdir", "path": "/w/new" });
        // machine-a registered without capabilities: it predates fs-ops-v1.
        let (status, body) = post_fs_op(&state, "machine-a", mkdir.clone()).await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["error"], "machine_outdated");

        let (status, _) = post_fs_op(&state, "other", mkdir.clone()).await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        let (_, mut commands) = state
            .manager
            .register_machine_with_capabilities(
                machine("machine-a"),
                Some("user-a".to_string()),
                vec![
                    offdesk_protocol::FS_OPS_CAPABILITY.to_string(),
                    offdesk_protocol::FS_READ_CAPABILITY.to_string(),
                ],
            )
            .await;
        let machine_side = {
            let manager = state.manager.clone();
            tokio::spawn(async move {
                // First request succeeds, the second finds the target taken.
                for round in 0..2 {
                    let Some(HubToMachine::FsOp { request_id, op }) = commands.recv().await else {
                        panic!("expected FsOp");
                    };
                    let reply = if round == 0 {
                        assert_eq!(
                            op,
                            FsOp::Copy {
                                sources: vec!["/w/a".into()],
                                dest_dir: "/w".into(),
                                on_conflict: offdesk_protocol::OnConflict::Error,
                            }
                        );
                        MachineToHub::FsOpResult {
                            request_id,
                            paths: vec!["/w/a copy".into()],
                        }
                    } else {
                        MachineToHub::FsOpError {
                            request_id,
                            code: FsOpErrorCode::Exists,
                            message: "taken".into(),
                            path: Some("/w/new".into()),
                        }
                    };
                    manager.handle_machine_message("machine-a", reply).await;
                }
            })
        };
        // on_conflict is optional in the body.
        let copy = serde_json::json!({ "op": "copy", "sources": ["/w/a"], "dest_dir": "/w" });
        let (status, body) = post_fs_op(&state, "machine-a", copy).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["paths"], serde_json::json!(["/w/a copy"]));

        let (status, body) = post_fs_op(&state, "machine-a", mkdir).await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["error"], "exists");
        assert_eq!(body["path"], "/w/new");
        machine_side.await.unwrap();
    }

    async fn fs_request(
        state: &AppState,
        method: Method,
        uri: &str,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        fs_request_as(state, "user-a", method, uri, body).await
    }

    async fn fs_request_as(
        state: &AppState,
        user_id: &str,
        method: Method,
        uri: &str,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let token = sign_jwt(user_id, &state.jwt_secret);
        let mut request = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {token}"));
        let body = match body {
            Some(body) => {
                request = request.header(header::CONTENT_TYPE, "application/json");
                Body::from(body.to_string())
            }
            None => Body::empty(),
        };
        let response = super::router()
            .with_state(state.clone())
            .oneshot(request.body(body).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    #[tokio::test]
    async fn fs_upload_runs_begin_chunk_end_and_abort() {
        let state = state_with_terminals(Vec::new()).await;
        let begin_uri = "/api/machines/machine-a/fs/upload/begin";
        let begin_body = serde_json::json!({
            "dest_dir": "/w", "filename": "a.bin", "size": 3_000_000, "on_conflict": "keep_both"
        });
        // machine-a registered without capabilities: it predates fs-ops-v1.
        let (status, body) =
            fs_request(&state, Method::POST, begin_uri, Some(begin_body.clone())).await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["error"], "machine_outdated");

        let (_, mut commands) = state
            .manager
            .register_machine_with_capabilities(
                machine("machine-a"),
                Some("user-a".to_string()),
                vec![
                    offdesk_protocol::FS_OPS_CAPABILITY.to_string(),
                    offdesk_protocol::FS_READ_CAPABILITY.to_string(),
                ],
            )
            .await;
        let machine_side = {
            let manager = state.manager.clone();
            tokio::spawn(async move {
                let Some(HubToMachine::FsUploadBegin {
                    request_id,
                    upload_id,
                    dest_dir,
                    filename,
                    size,
                    on_conflict,
                    chunk_bytes,
                }) = commands.recv().await
                else {
                    panic!("expected FsUploadBegin");
                };
                assert_eq!(chunk_bytes, None);
                assert_eq!(
                    (dest_dir.as_str(), filename.as_str(), size),
                    ("/w", "a.bin", 3_000_000)
                );
                assert_eq!(on_conflict, offdesk_protocol::OnConflict::KeepBoth);
                let reply = MachineToHub::FsUploadAck {
                    request_id,
                    received: 0,
                    parallel: false,
                };
                manager.handle_machine_message("machine-a", reply).await;

                let Some(HubToMachine::FsUploadChunk {
                    request_id,
                    upload_id: chunk_upload,
                    index,
                    data,
                }) = commands.recv().await
                else {
                    panic!("expected FsUploadChunk");
                };
                assert_eq!((chunk_upload.as_str(), index), (upload_id.as_str(), 0));
                // A max-size chunk is bigger than axum's default body limit.
                assert!(data.len() > 2 * 1024 * 1024);
                let reply = MachineToHub::FsUploadAck {
                    request_id,
                    received: 1_000_000,
                    parallel: false,
                };
                manager.handle_machine_message("machine-a", reply).await;

                let Some(HubToMachine::FsUploadEnd { request_id, .. }) = commands.recv().await
                else {
                    panic!("expected FsUploadEnd");
                };
                let reply = MachineToHub::FsUploadDone {
                    request_id,
                    path: "/w/a copy.bin".into(),
                    size: 3_000_000,
                };
                manager.handle_machine_message("machine-a", reply).await;

                let Some(HubToMachine::FsUploadAbort { upload_id: aborted }) =
                    commands.recv().await
                else {
                    panic!("expected FsUploadAbort");
                };
                assert_eq!(aborted, upload_id);
            })
        };

        let (status, body) = fs_request(&state, Method::POST, begin_uri, Some(begin_body)).await;
        assert_eq!(status, StatusCode::OK);
        let upload_id = body["upload_id"].as_str().unwrap().to_string();
        assert!(!upload_id.is_empty());
        assert_eq!(body["parallel"], false);

        let chunk = serde_json::json!({
            "upload_id": upload_id, "index": 0, "data": "A".repeat(2_800_000)
        });
        let (status, body) = fs_request(
            &state,
            Method::POST,
            "/api/machines/machine-a/fs/upload/chunk",
            Some(chunk),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["received"], 1_000_000);

        let end = serde_json::json!({ "upload_id": upload_id });
        let (status, body) = fs_request(
            &state,
            Method::POST,
            "/api/machines/machine-a/fs/upload/end",
            Some(end.clone()),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["path"], "/w/a copy.bin");
        assert_eq!(body["size"], 3_000_000);

        let (status, _) = fs_request(
            &state,
            Method::POST,
            "/api/machines/machine-a/fs/upload/abort",
            Some(end),
        )
        .await;
        assert_eq!(status, StatusCode::NO_CONTENT);
        machine_side.await.unwrap();
    }

    #[tokio::test]
    async fn fs_upload_begin_forwards_chunk_bytes_and_returns_parallel() {
        let state = state_with_terminals(Vec::new()).await;
        let (_, mut commands) = state
            .manager
            .register_machine_with_capabilities(
                machine("machine-a"),
                Some("user-a".to_string()),
                vec![
                    offdesk_protocol::FS_OPS_CAPABILITY.to_string(),
                    offdesk_protocol::FS_READ_CAPABILITY.to_string(),
                ],
            )
            .await;
        let manager = state.manager.clone();
        let machine_side = tokio::spawn(async move {
            // First begin: the node accepts the offer.
            let Some(HubToMachine::FsUploadBegin {
                request_id,
                chunk_bytes,
                ..
            }) = commands.recv().await
            else {
                panic!("expected FsUploadBegin");
            };
            assert_eq!(chunk_bytes, Some(1_048_576));
            let reply = MachineToHub::FsUploadAck {
                request_id,
                received: 0,
                parallel: true,
            };
            manager.handle_machine_message("machine-a", reply).await;
            // Second begin: nothing offered, serial ack.
            let Some(HubToMachine::FsUploadBegin {
                request_id,
                chunk_bytes,
                ..
            }) = commands.recv().await
            else {
                panic!("expected FsUploadBegin");
            };
            assert_eq!(chunk_bytes, None);
            let reply = MachineToHub::FsUploadAck {
                request_id,
                received: 0,
                parallel: false,
            };
            manager.handle_machine_message("machine-a", reply).await;
        });
        let uri = "/api/machines/machine-a/fs/upload/begin";
        let (status, body) = fs_request(
            &state,
            Method::POST,
            uri,
            Some(serde_json::json!({
                "dest_dir": "/w", "filename": "a", "size": 5, "chunk_bytes": 1_048_576
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["parallel"], true);
        assert!(body["upload_id"].as_str().is_some_and(|s| !s.is_empty()));
        let (status, body) = fs_request(
            &state,
            Method::POST,
            uri,
            Some(serde_json::json!({ "dest_dir": "/w", "filename": "a", "size": 5 })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["parallel"], false);
        machine_side.await.unwrap();
    }

    #[tokio::test]
    async fn fs_read_range_and_zip_relay_replies_and_errors() {
        use offdesk_protocol::FsOpErrorCode;
        let state = state_with_terminals(Vec::new()).await;
        let range_uri = "/api/machines/machine-a/fs/read_range?path=%2Fw%2Fa.zip&offset=4&length=8";
        let (status, body) = fs_request(&state, Method::GET, range_uri, None).await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["error"], "machine_outdated");

        let (_, mut commands) = state
            .manager
            .register_machine_with_capabilities(
                machine("machine-a"),
                Some("user-a".to_string()),
                vec![
                    offdesk_protocol::FS_OPS_CAPABILITY.to_string(),
                    offdesk_protocol::FS_READ_CAPABILITY.to_string(),
                ],
            )
            .await;
        let machine_side = {
            let manager = state.manager.clone();
            tokio::spawn(async move {
                let Some(HubToMachine::FsReadRange {
                    request_id,
                    path,
                    offset,
                    length,
                }) = commands.recv().await
                else {
                    panic!("expected FsReadRange");
                };
                assert_eq!((path.as_str(), offset, length), ("/w/a.zip", 4, 8));
                let reply = MachineToHub::FsReadRangeResult {
                    request_id,
                    size: 12,
                    data_base64: "AAAAAAAAAAA=".into(),
                    eof: true,
                };
                manager.handle_machine_message("machine-a", reply).await;

                let Some(HubToMachine::FsReadRange { request_id, .. }) = commands.recv().await
                else {
                    panic!("expected FsReadRange");
                };
                let reply = MachineToHub::FsOpError {
                    request_id,
                    code: FsOpErrorCode::Invalid,
                    message: "not a regular file".into(),
                    path: Some("/w".into()),
                };
                manager.handle_machine_message("machine-a", reply).await;

                let Some(HubToMachine::FsZip { request_id, paths }) = commands.recv().await else {
                    panic!("expected FsZip");
                };
                assert_eq!(paths, ["/w/a", "/w/b"]);
                let reply = MachineToHub::FsZipResult {
                    request_id,
                    path: "/tmp/offdesk-zips-1/x.zip".into(),
                    size: 99,
                    name: "w".into(),
                };
                manager.handle_machine_message("machine-a", reply).await;
            })
        };

        let (status, body) = fs_request(&state, Method::GET, range_uri, None).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            body,
            serde_json::json!({ "size": 12, "data_base64": "AAAAAAAAAAA=", "eof": true })
        );

        let (status, body) = fs_request(
            &state,
            Method::GET,
            "/api/machines/machine-a/fs/read_range?path=%2Fw",
            None,
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["error"], "invalid");
        assert_eq!(body["path"], "/w");

        // Over the cap is refused here, without asking the machine.
        let (status, body) = fs_request(
            &state,
            Method::GET,
            "/api/machines/machine-a/fs/read_range?path=%2Fw%2Fa&length=4194305",
            None,
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["error"], "invalid");

        let (status, body) = fs_request(
            &state,
            Method::POST,
            "/api/machines/machine-a/fs/zip",
            Some(serde_json::json!({ "paths": ["/w/a", "/w/b"] })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            body,
            serde_json::json!({ "path": "/tmp/offdesk-zips-1/x.zip", "size": 99, "name": "w" })
        );
        machine_side.await.unwrap();
    }

    async fn put_workspace_layout(state: &AppState, body: Value) -> (StatusCode, Value) {
        let token = sign_jwt("user-a", &state.jwt_secret);
        let response = super::router()
            .with_state(state.clone())
            .oneshot(
                Request::builder()
                    .method(Method::PUT)
                    .uri("/api/machines/machine-a/workspace-layouts")
                    .header(header::AUTHORIZATION, format!("Bearer {token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(body.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        let body = if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes)
                .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).to_string()))
        };
        (status, body)
    }

    async fn get_workspace_layouts(state: &AppState) -> (StatusCode, Value) {
        let token = sign_jwt("user-a", &state.jwt_secret);
        let response = super::router()
            .with_state(state.clone())
            .oneshot(
                Request::builder()
                    .method(Method::GET)
                    .uri("/api/machines/machine-a/workspace-layouts")
                    .header(header::AUTHORIZATION, format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        let body = serde_json::from_slice(&bytes)
            .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).to_string()));
        (status, body)
    }

    async fn receive_create_terminal_command(
        state: &AppState,
        cmd_rx: &mut tokio::sync::mpsc::Receiver<HubToMachine>,
    ) -> Option<String> {
        let command = cmd_rx.recv().await.unwrap();
        let (request_id, startup_command) = match command {
            HubToMachine::CreateTerminal {
                request_id,
                startup_command,
                ..
            } => (request_id, startup_command),
            other => panic!("unexpected machine command: {other:?}"),
        };

        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::TerminalCreated {
                    request_id: request_id.clone(),
                    terminal_id: "terminal-a".to_string(),
                    title: "Terminal terminal-a".to_string(),
                    cwd: "/tmp".to_string(),
                    cols: 80,
                    rows: 24,
                },
            )
            .await;

        startup_command
    }

    async fn startup_command_sent_to_machine(
        request_startup_command: Option<&str>,
    ) -> Option<String> {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::settings::set_user_setting(
                &conn,
                "user-a",
                "default_startup_command",
                "echo should-not-run",
            )
            .unwrap();
        }
        let (_conn_id, mut cmd_rx) = state
            .manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        state
            .manager
            .request_control("user-a", "machine-a", "device-a");

        let state_for_request = state.clone();
        let startup_command = request_startup_command.map(str::to_string);
        let request = tokio::spawn(async move {
            create_terminal(
                State(state_for_request),
                AuthUser {
                    user_id: "user-a".to_string(),
                    api_token_name: None,
                    ..Default::default()
                },
                Path("machine-a".to_string()),
                Json(CreateTerminalRequest {
                    cwd: "/tmp".to_string(),
                    workspace_group_id: None,
                    device_id: Some("device-a".to_string()),
                    cols: 80,
                    rows: 24,
                    startup_command,
                    opened_by_label: None,
                }),
            )
            .await
        });

        let startup_command = receive_create_terminal_command(&state, &mut cmd_rx).await;
        let _ = request.await.unwrap().unwrap();

        startup_command
    }

    async fn terminal_created_by(
        state: &AppState,
        api_token_name: Option<&str>,
        opened_by_label: Option<&str>,
    ) -> TerminalInfo {
        let (_conn_id, mut cmd_rx) = state
            .manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        state
            .manager
            .request_control("user-a", "machine-a", "device-a");

        let state_for_request = state.clone();
        let api_token_name = api_token_name.map(str::to_string);
        let opened_by_label = opened_by_label.map(str::to_string);
        let request = tokio::spawn(async move {
            create_terminal(
                State(state_for_request),
                AuthUser {
                    user_id: "user-a".to_string(),
                    api_token_name,
                    ..Default::default()
                },
                Path("machine-a".to_string()),
                Json(CreateTerminalRequest {
                    cwd: "/tmp".to_string(),
                    workspace_group_id: None,
                    device_id: Some("device-a".to_string()),
                    cols: 80,
                    rows: 24,
                    startup_command: None,
                    opened_by_label,
                }),
            )
            .await
        });
        receive_create_terminal_command(state, &mut cmd_rx).await;
        request.await.unwrap().unwrap().0
    }

    #[tokio::test]
    async fn terminals_opened_with_an_api_token_say_so_and_keep_it() {
        let state = test_state();
        let terminal = terminal_created_by(&state, Some("ci-bot"), None).await;
        let expected = Some(TerminalOpener {
            kind: TerminalOpenerKind::Cli,
            label: Some("ci-bot".to_string()),
        });
        assert_eq!(terminal.opened_by, expected, "labelled with the token's name");

        let listed = list_all_terminals(
            State(state.clone()),
            AuthUser {
                user_id: "user-a".to_string(),
                api_token_name: None,
                ..Default::default()
            },
        )
        .await
        .0;
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].opened_by, expected, "listed with its opener");

        let conn = state.db.get().unwrap();
        let rows = crate::db::terminal_sessions::find_all_active(&conn).unwrap();
        assert_eq!(
            crate::db::terminal_sessions::opener_from_row(&rows[0]),
            expected,
            "persisted, so it survives a hub restart"
        );
    }

    #[tokio::test]
    async fn a_label_passed_by_the_cli_names_the_opener() {
        let state = test_state();
        let terminal = terminal_created_by(&state, Some("ci-bot"), Some(" claude ")).await;
        assert_eq!(
            terminal.opened_by.and_then(|opener| opener.label).as_deref(),
            Some("claude")
        );
    }

    #[tokio::test]
    async fn terminals_opened_in_an_app_are_not_marked() {
        let state = test_state();
        let terminal = terminal_created_by(&state, None, Some("claude")).await;
        assert_eq!(terminal.opened_by, None, "an app can't claim to be an agent");
    }

    #[tokio::test]
    async fn create_terminal_without_a_tab_opens_one_at_the_end_of_the_strip() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "machine-a",
                "user-a",
                "Machine A",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
            crate::db::workspace_groups::create_workspace_group(
                &conn,
                "group-a",
                "user-a",
                "machine-a",
                "tab 1",
                0,
            )
            .unwrap();
        }
        let (_conn_id, mut cmd_rx) = state
            .manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        state
            .manager
            .request_control("user-a", "machine-a", "device-a");

        let state_for_request = state.clone();
        let request = tokio::spawn(async move {
            create_terminal(
                State(state_for_request),
                AuthUser {
                    user_id: "user-a".to_string(),
                    api_token_name: None,
                    ..Default::default()
                },
                Path("machine-a".to_string()),
                Json(CreateTerminalRequest {
                    cwd: "/tmp".to_string(),
                    workspace_group_id: None,
                    device_id: Some("device-a".to_string()),
                    cols: 80,
                    rows: 24,
                    startup_command: None,
                    opened_by_label: None,
                }),
            )
            .await
        });
        receive_create_terminal_command(&state, &mut cmd_rx).await;
        let terminal = request.await.unwrap().unwrap().0;

        let conn = state.db.get().unwrap();
        let groups = crate::db::workspace_groups::find_workspace_groups_by_machine(
            &conn,
            "user-a",
            "machine-a",
        )
        .unwrap();
        assert_eq!(groups.len(), 2);
        assert_eq!(
            terminal.workspace_group_id.as_deref(),
            Some(groups[1].id.as_str()),
            "the terminal lands in the tab the hub opened for it"
        );
        assert_eq!(groups[1].name, "tmp", "named after the terminal's cwd");
        assert!(
            groups[1].sort_order > groups[0].sort_order,
            "appended after the tabs that already exist"
        );
    }

    #[test]
    fn control_action_requires_matching_device_id() {
        assert!(control_action_allowed(Some("device-a"), Some("device-a")));
        assert!(!control_action_allowed(Some("device-a"), Some("device-b")));
        assert!(!control_action_allowed(Some("device-a"), None));
        assert!(!control_action_allowed(Some("device-a"), Some("")));
        assert!(!control_action_allowed(None, Some("device-a")));
    }

    #[test]
    fn workspace_layout_cwd_key_only_allows_matching_ungrouped_terminals() {
        let state = test_state();
        let conn = state.db.get().unwrap();
        crate::db::machines::ensure_machine_for_user(
            &conn,
            "machine-a",
            "user-a",
            "Machine A",
            Some("linux"),
            Some("/tmp"),
        )
        .unwrap();
        let terminals = vec![
            terminal("repo-a", "/repo", None),
            terminal("repo-grouped", "/repo", Some("group-a")),
            terminal("other-a", "/other", None),
        ];

        let allowed = workspace_layout_terminal_ids_for_group_key(
            &conn,
            "user-a",
            "machine-a",
            "cwd:/repo",
            &terminals,
            true,
        )
        .unwrap();

        assert!(allowed.contains("repo-a"));
        assert!(!allowed.contains("repo-grouped"));
        assert!(!allowed.contains("other-a"));
        let mut seen = Default::default();
        assert!(validate_workspace_layout_node(
            &WorkspaceLayoutNode::Leaf {
                terminal_id: "repo-grouped".to_string(),
            },
            &allowed,
            &mut seen,
            0,
        )
        .is_err());
    }

    #[test]
    fn workspace_layout_tab_key_only_allows_terminals_in_that_tab() {
        let state = test_state();
        let conn = state.db.get().unwrap();
        crate::db::machines::ensure_machine_for_user(
            &conn,
            "machine-a",
            "user-a",
            "Machine A",
            Some("linux"),
            Some("/tmp"),
        )
        .unwrap();
        crate::db::workspace_groups::create_workspace_group(
            &conn,
            "group-a",
            "user-a",
            "machine-a",
            "Group A",
            0,
        )
        .unwrap();
        let terminals = vec![
            terminal("tab-a", "/repo", Some("group-a")),
            terminal("cwd-a", "/repo", None),
            terminal("other-tab-a", "/repo", Some("group-b")),
        ];

        let allowed = workspace_layout_terminal_ids_for_group_key(
            &conn,
            "user-a",
            "machine-a",
            "group-a",
            &terminals,
            true,
        )
        .unwrap();

        assert!(allowed.contains("tab-a"));
        assert!(!allowed.contains("cwd-a"));
        assert!(!allowed.contains("other-tab-a"));
        let mut seen = Default::default();
        assert!(validate_workspace_layout_node(
            &WorkspaceLayoutNode::Leaf {
                terminal_id: "cwd-a".to_string(),
            },
            &allowed,
            &mut seen,
            0,
        )
        .is_err());
    }

    #[test]
    fn workspace_layout_allows_live_browsers_opened_from_the_tabs_terminals() {
        let state = test_state();
        let conn = state.db.get().unwrap();
        crate::db::machines::ensure_machine_for_user(
            &conn,
            "machine-a",
            "user-a",
            "Machine A",
            Some("linux"),
            Some("/tmp"),
        )
        .unwrap();
        crate::db::workspace_groups::create_workspace_group(
            &conn,
            "group-a",
            "user-a",
            "machine-a",
            "Group A",
            0,
        )
        .unwrap();
        let terminals = vec![
            terminal("tab-a", "/repo", Some("group-a")),
            terminal("other", "/repo", Some("group-b")),
        ];
        let browser = |id: &str, opener: Option<&str>| AgentBrowserInfo {
            id: id.to_string(),
            machine_id: Some("machine-a".to_string()),
            url: "https://example.com".to_string(),
            title: String::new(),
            opener_terminal_id: opener.map(str::to_string),
            ..Default::default()
        };
        let browsers = vec![
            browser("from-tab", Some("tab-a")),
            browser("from-other", Some("other")),
            browser("no-opener", None),
        ];

        let allowed = workspace_layout_terminal_ids_for_group_key(
            &conn,
            "user-a",
            "machine-a",
            "group-a",
            &terminals,
            true,
        )
        .unwrap();
        let allowed = with_agent_browser_pane_ids(allowed, &browsers);

        assert!(allowed.contains("tab-a"));
        assert!(allowed.contains("from-tab"));
        assert!(!allowed.contains("from-other"));
        assert!(!allowed.contains("no-opener"));
        let mut seen = Default::default();
        assert!(validate_workspace_layout_node(
            &WorkspaceLayoutNode::Leaf {
                terminal_id: "from-tab".to_string(),
            },
            &allowed,
            &mut seen,
            0,
        )
        .is_ok());
    }

    #[test]
    fn workspace_layout_rejects_unknown_non_empty_cwd_key() {
        let state = test_state();
        let conn = state.db.get().unwrap();
        crate::db::machines::ensure_machine_for_user(
            &conn,
            "machine-a",
            "user-a",
            "Machine A",
            Some("linux"),
            Some("/tmp"),
        )
        .unwrap();
        let terminals = vec![terminal("repo-a", "/repo", None)];

        assert!(workspace_layout_terminal_ids_for_group_key(
            &conn,
            "user-a",
            "machine-a",
            "cwd:/missing",
            &terminals,
            true,
        )
        .is_err());
        assert!(workspace_layout_terminal_ids_for_group_key(
            &conn,
            "user-a",
            "machine-a",
            "cwd:/missing",
            &terminals,
            false,
        )
        .is_ok());
    }

    #[tokio::test]
    async fn workspace_layout_route_lists_saved_layouts() {
        let state = state_with_terminals(vec![
            terminal("repo-a", "/repo", None),
            terminal("repo-b", "/repo", None),
        ])
        .await;

        let (status, body) = get_workspace_layouts(&state).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body, json!([]));

        let (status, saved) = put_workspace_layout(
            &state,
            json!({
                "group_key": "cwd:/repo",
                "root": {
                    "type": "split",
                    "direction": "horizontal",
                    "ratio": 0.5,
                    "first": { "type": "leaf", "terminalId": "repo-a" },
                    "second": { "type": "leaf", "terminalId": "repo-b" }
                },
                "base_updated_at": -1
            }),
        )
        .await;
        assert_eq!(status, StatusCode::OK);

        let (status, body) = get_workspace_layouts(&state).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body, json!([saved]));
    }

    #[tokio::test]
    async fn workspace_layout_route_saves_and_deletes_cwd_layout() {
        let state = state_with_terminals(vec![
            terminal("repo-a", "/repo", None),
            terminal("repo-b", "/repo", None),
        ])
        .await;

        let (status, body) = put_workspace_layout(
            &state,
            json!({
                "group_key": "cwd:/repo",
                "root": {
                    "type": "split",
                    "direction": "horizontal",
                    "ratio": 0.5,
                    "first": { "type": "leaf", "terminalId": "repo-a" },
                    "second": { "type": "leaf", "terminalId": "repo-b" }
                },
                "base_updated_at": -1
            }),
        )
        .await;

        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["group_key"], "cwd:/repo");
        let updated_at = body["updated_at"].as_i64().unwrap();
        let conn = state.db.get().unwrap();
        assert!(crate::db::workspace_layouts::find_workspace_layout(
            &conn,
            "user-a",
            "machine-a",
            "cwd:/repo"
        )
        .unwrap()
        .is_some());
        drop(conn);

        let (status, body) = put_workspace_layout(
            &state,
            json!({
                "group_key": "cwd:/repo",
                "root": null,
                "base_updated_at": updated_at
            }),
        )
        .await;

        assert_eq!(status, StatusCode::OK);
        assert!(body["root"].is_null());
        let conn = state.db.get().unwrap();
        let row = crate::db::workspace_layouts::find_workspace_layout(
            &conn,
            "user-a",
            "machine-a",
            "cwd:/repo",
        )
        .unwrap()
        .unwrap();
        let decoded: Option<WorkspaceLayoutNode> = serde_json::from_str(&row.root_json).unwrap();
        assert!(decoded.is_none());
        drop(conn);

        let (status, _) = put_workspace_layout(
            &state,
            json!({
                "group_key": "cwd:/repo",
                "root": { "type": "leaf", "terminalId": "repo-a" },
                "base_updated_at": updated_at
            }),
        )
        .await;
        assert_eq!(status, StatusCode::CONFLICT);

        let (status, _) = put_workspace_layout(
            &state,
            json!({
                "group_key": "cwd:/repo",
                "root": { "type": "leaf", "terminalId": "repo-a" }
            }),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn workspace_layout_route_rejects_terminals_outside_group_key() {
        let state = state_with_terminals(vec![
            terminal("tab-a", "/repo", Some("group-a")),
            terminal("tab-b", "/repo", Some("group-b")),
            terminal("cwd-a", "/repo", None),
        ])
        .await;
        {
            let conn = state.db.get().unwrap();
            crate::db::workspace_groups::create_workspace_group(
                &conn,
                "group-a",
                "user-a",
                "machine-a",
                "Group A",
                0,
            )
            .unwrap();
            crate::db::workspace_groups::create_workspace_group(
                &conn,
                "group-b",
                "user-a",
                "machine-a",
                "Group B",
                1,
            )
            .unwrap();
        }

        let (status, _) = put_workspace_layout(
            &state,
            json!({
                "group_key": "group-a",
                "root": { "type": "leaf", "terminalId": "tab-b" },
                "base_updated_at": -1
            }),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);

        let (status, _) = put_workspace_layout(
            &state,
            json!({
                "group_key": "cwd:/repo",
                "root": { "type": "leaf", "terminalId": "tab-a" },
                "base_updated_at": -1
            }),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn workspace_layout_route_rejects_stale_save_revision() {
        let state = state_with_terminals(vec![
            terminal("repo-a", "/repo", None),
            terminal("repo-b", "/repo", None),
        ])
        .await;

        let (status, first) = put_workspace_layout(
            &state,
            json!({
                "group_key": "cwd:/repo",
                "root": { "type": "leaf", "terminalId": "repo-a" },
                "base_updated_at": -1
            }),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let first_updated_at = first["updated_at"].as_i64().unwrap();

        let (status, _) = put_workspace_layout(
            &state,
            json!({
                "group_key": "cwd:/repo",
                "root": { "type": "leaf", "terminalId": "repo-b" },
                "base_updated_at": -1
            }),
        )
        .await;
        assert_eq!(status, StatusCode::CONFLICT);

        let (status, second) = put_workspace_layout(
            &state,
            json!({
                "group_key": "cwd:/repo",
                "root": { "type": "leaf", "terminalId": "repo-b" },
                "base_updated_at": first_updated_at
            }),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert!(second["updated_at"].as_i64().unwrap() > first_updated_at);

        let (status, _) = put_workspace_layout(
            &state,
            json!({
                "group_key": "cwd:/repo",
                "root": { "type": "leaf", "terminalId": "repo-a" },
                "base_updated_at": first_updated_at
            }),
        )
        .await;
        assert_eq!(status, StatusCode::CONFLICT);
    }

    #[tokio::test]
    async fn create_terminal_ignores_default_startup_command_when_request_has_none() {
        let startup_command = startup_command_sent_to_machine(None).await;
        assert_eq!(startup_command, None);
    }

    #[tokio::test]
    async fn create_terminal_keeps_explicit_startup_command() {
        let startup_command = startup_command_sent_to_machine(Some("echo explicit")).await;
        assert_eq!(startup_command, Some("echo explicit".to_string()));
    }

    #[tokio::test]
    async fn create_workspace_group_appends_after_deleted_order_gaps() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "machine-a",
                "user-a",
                "Machine A",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
            crate::db::workspace_groups::create_workspace_group(
                &conn,
                "group-a",
                "user-a",
                "machine-a",
                "First",
                0,
            )
            .unwrap();
            crate::db::workspace_groups::create_workspace_group(
                &conn,
                "group-c",
                "user-a",
                "machine-a",
                "Third",
                2,
            )
            .unwrap();
        }

        let Json(group) = create_workspace_group(
            State(state),
            AuthUser {
                user_id: "user-a".to_string(),
                api_token_name: None,
                ..Default::default()
            },
            Path("machine-a".to_string()),
            Json(CreateWorkspaceGroupRequest {
                name: "New".to_string(),
                space_id: None,
            }),
        )
        .await
        .unwrap();

        assert_eq!(group.sort_order, 3);
    }

    /// "group-a" holding MAX_PANES_PER_TAB terminals, plus one ungrouped
    /// terminal that a move could try to add to it.
    async fn state_with_a_full_tab() -> AppState {
        let mut terminals: Vec<TerminalInfo> = (0..MAX_PANES_PER_TAB)
            .map(|i| terminal(&format!("terminal-{i}"), "/tmp", Some("group-a")))
            .collect();
        terminals.push(terminal("terminal-loose", "/tmp", None));
        let state = state_with_terminals(terminals).await;
        {
            let conn = state.db.get().unwrap();
            crate::db::workspace_groups::create_workspace_group(
                &conn,
                "group-a",
                "user-a",
                "machine-a",
                "Tab",
                0,
            )
            .unwrap();
        }
        state
    }

    #[tokio::test]
    async fn create_terminal_rejects_a_tab_at_the_pane_cap() {
        let state = state_with_a_full_tab().await;
        state
            .manager
            .request_control("user-a", "machine-a", "device-a");

        let error = create_terminal(
            State(state.clone()),
            AuthUser {
                user_id: "user-a".to_string(),
                api_token_name: None,
                ..Default::default()
            },
            Path("machine-a".to_string()),
            Json(CreateTerminalRequest {
                cwd: "/tmp".to_string(),
                workspace_group_id: Some("group-a".to_string()),
                device_id: Some("device-a".to_string()),
                cols: 80,
                rows: 24,
                startup_command: None,
                opened_by_label: None,
            }),
        )
        .await
        .unwrap_err();

        assert_eq!(error.0, StatusCode::CONFLICT);
    }

    #[tokio::test]
    async fn assign_workspace_group_rejects_a_tab_at_the_pane_cap() {
        let state = state_with_a_full_tab().await;

        let error = assign_terminal_workspace_group(
            State(state.clone()),
            AuthUser {
                user_id: "user-a".to_string(),
                api_token_name: None,
                ..Default::default()
            },
            Path(("machine-a".to_string(), "terminal-loose".to_string())),
            Json(AssignWorkspaceGroupRequest {
                workspace_group_id: Some("group-a".to_string()),
            }),
        )
        .await
        .unwrap_err();

        assert_eq!(error.0, StatusCode::CONFLICT);
    }

    #[tokio::test]
    async fn assign_workspace_group_allows_a_no_op_move_inside_a_full_tab() {
        let state = state_with_a_full_tab().await;

        let Json(updated) = assign_terminal_workspace_group(
            State(state.clone()),
            AuthUser {
                user_id: "user-a".to_string(),
                api_token_name: None,
                ..Default::default()
            },
            Path(("machine-a".to_string(), "terminal-0".to_string())),
            Json(AssignWorkspaceGroupRequest {
                workspace_group_id: Some("group-a".to_string()),
            }),
        )
        .await
        .unwrap();

        assert_eq!(updated.workspace_group_id.as_deref(), Some("group-a"));
    }

    #[tokio::test]
    async fn rename_workspace_group_trims_and_persists_name() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "machine-a",
                "user-a",
                "Machine A",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
            crate::db::workspace_groups::create_workspace_group(
                &conn,
                "group-a",
                "user-a",
                "machine-a",
                "Old",
                0,
            )
            .unwrap();
        }

        let Json(group) = rename_workspace_group(
            State(state.clone()),
            AuthUser {
                user_id: "user-a".to_string(),
                api_token_name: None,
                ..Default::default()
            },
            Path(("machine-a".to_string(), "group-a".to_string())),
            Json(RenameWorkspaceGroupRequest {
                name: Some("  Renamed  ".to_string()),
                ..Default::default()
            }),
        )
        .await
        .unwrap();

        assert_eq!(group.name, "Renamed");
        assert_eq!(group.sort_order, 0);
        let conn = state.db.get().unwrap();
        let stored = crate::db::workspace_groups::find_workspace_groups_by_machine(
            &conn,
            "user-a",
            "machine-a",
        )
        .unwrap();
        assert_eq!(stored[0].name, "Renamed");
    }

    #[tokio::test]
    async fn rename_workspace_group_rejects_empty_name_and_unknown_group() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "machine-a",
                "user-a",
                "Machine A",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
            crate::db::workspace_groups::create_workspace_group(
                &conn,
                "group-a",
                "user-a",
                "machine-a",
                "Old",
                0,
            )
            .unwrap();
        }

        let (status, _) = rename_workspace_group(
            State(state.clone()),
            AuthUser {
                user_id: "user-a".to_string(),
                api_token_name: None,
                ..Default::default()
            },
            Path(("machine-a".to_string(), "group-a".to_string())),
            Json(RenameWorkspaceGroupRequest {
                name: Some("   ".to_string()),
                ..Default::default()
            }),
        )
        .await
        .unwrap_err();
        assert_eq!(status, StatusCode::BAD_REQUEST);

        let (status, _) = rename_workspace_group(
            State(state),
            AuthUser {
                user_id: "user-a".to_string(),
                api_token_name: None,
                ..Default::default()
            },
            Path(("machine-a".to_string(), "group-missing".to_string())),
            Json(RenameWorkspaceGroupRequest {
                name: Some("Renamed".to_string()),
                ..Default::default()
            }),
        )
        .await
        .unwrap_err();
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn workspace_group_space_assignment_and_clearing() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "machine-a",
                "user-a",
                "Machine A",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
            crate::db::spaces::create_space(
                &conn,
                "space-1",
                "user-a",
                "Work",
                None,
                Some("#3b82f6"),
                Some("/work"),
                0,
            )
            .unwrap();
        }

        let auth = || AuthUser {
            user_id: "user-a".to_string(),
            api_token_name: None,
            ..Default::default()
        };

        // Create group directly inside space-1
        let Json(group) = create_workspace_group(
            State(state.clone()),
            auth(),
            Path("machine-a".to_string()),
            Json(CreateWorkspaceGroupRequest {
                name: "Backend".to_string(),
                space_id: Some("space-1".to_string()),
            }),
        )
        .await
        .unwrap();
        assert_eq!(group.space_id.as_deref(), Some("space-1"));

        // Clear space_id back to null via PATCH
        let Json(cleared) = rename_workspace_group(
            State(state.clone()),
            auth(),
            Path(("machine-a".to_string(), group.id.clone())),
            Json(RenameWorkspaceGroupRequest {
                name: None,
                space_id: Some(None),
            }),
        )
        .await
        .unwrap();
        assert_eq!(cleared.space_id, None);
        assert_eq!(cleared.name, "Backend");

        // Snapshot includes spaces
        let snap = state.manager.snapshot_for_user("user-a").await;
        assert_eq!(snap.spaces.len(), 1);
        assert_eq!(snap.spaces[0].id, "space-1");
    }

    #[tokio::test]
    async fn destroy_terminal_permanently_deletes_hibernated_bot_sub_session() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "machine-a",
                "user-a",
                "Machine A",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
            crate::db::terminal_sessions::insert(
                &conn,
                "term-main",
                "machine-a",
                "Main",
                "/work",
                80,
                24,
            )
            .unwrap();
            crate::db::terminal_sessions::insert(
                &conn,
                "term-sub",
                "machine-a",
                "Sub",
                "/work",
                80,
                24,
            )
            .unwrap();
            crate::db::terminal_sessions::mark_hibernated(
                &conn,
                "term-sub",
                1500,
                "/work",
                80,
                24,
            )
            .unwrap();
            conn.execute(
                "INSERT INTO terminal_bots (id, user_id, terminal_id, machine_id, name, handle, role, created_at, updated_at)
                 VALUES ('bot-1', 'user-a', 'term-main', 'machine-a', 'Sales', 'sales', 'Sales bot', 1000, 1000)",
                [],
            )
            .unwrap();
            crate::db::terminal_bots::attach_session(&conn, "user-a", "bot-1", "term-sub", None)
                .unwrap();
        }

        let auth = AuthUser {
            user_id: "user-a".to_string(),
            api_token_name: None,
            ..Default::default()
        };

        // `term-sub` is hibernated (not in live `machines` map): DELETE must succeed and detach it.
        let status = super::destroy_terminal(
            State(state.clone()),
            auth,
            Path(("machine-a".to_string(), "term-sub".to_string())),
            axum::extract::Query(std::collections::HashMap::new()),
        )
        .await
        .expect("hibernated sub-session delete should return 204");
        assert_eq!(status, StatusCode::NO_CONTENT);

        let conn = state.db.get().unwrap();
        let destroyed_at: Option<i64> = conn
            .query_row(
                "SELECT destroyed_at FROM terminal_sessions WHERE id = 'term-sub'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(destroyed_at.is_some(), "hibernated session should be marked destroyed");
        let attached_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM terminal_bot_sessions WHERE terminal_id = 'term-sub'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(attached_count, 0, "deleted sub-session must be detached from terminal_bot_sessions");
    }

    #[test]
    fn member_paths_are_cleaned_and_kept_inside_the_project() {
        use super::{clean_absolute, member_roots, path_within};
        let home = "/home/u";
        assert_eq!(clean_absolute("/a//b/./c/", None, home).as_deref(), Some("/a/b/c"));
        assert_eq!(clean_absolute("~/p", None, home).as_deref(), Some("/home/u/p"));
        assert_eq!(clean_absolute("~", None, home).as_deref(), Some("/home/u"));
        assert_eq!(clean_absolute("x/y", Some("~/p"), home).as_deref(), Some("/home/u/p/x/y"));
        assert_eq!(clean_absolute("/a/../b", None, home), None);
        assert_eq!(clean_absolute("x/../../y", Some("/a"), home), None);
        assert_eq!(clean_absolute("x", None, home), None);
        assert_eq!(clean_absolute("~/p", None, ""), None);
        assert_eq!(clean_absolute("", None, home), None);

        assert!(path_within("/a/b", "/a/b"));
        assert!(path_within("/a/b/c", "/a/b"));
        assert!(!path_within("/a/bc", "/a/b"));

        let dirs: Vec<String> = ["/home/u/p", "~/q/", "/home/u", "/home", "/", "rel", "/home/u/p", "/srv/x/.."]
            .iter()
            .map(|d| d.to_string())
            .collect();
        assert_eq!(member_roots(&dirs, home), ["/home/u/p", "/home/u/q"]);
        // Without the machine's home folder nothing can be judged, so nothing is open.
        assert!(member_roots(&dirs, "").is_empty());
        assert!(member_roots(&dirs, "/").is_empty());
    }

    /// user-a's machine with home `/home/u`; user-b is a member of user-a's Space, whose
    /// Bots sit in `/home/u/proj` and in the home folder itself; user-c is nobody.
    async fn state_with_space_member() -> (AppState, tokio::sync::mpsc::Receiver<HubToMachine>) {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn, "machine-a", "user-a", "Machine A", Some("linux"), Some("/home/u"),
            )
            .unwrap();
            for id in ["user-b", "user-c"] {
                crate::db::users::create_user(&conn, id, "test", id, id, None, "user").unwrap();
            }
            crate::db::spaces::create_space(
                &conn, "space-1", "user-a", "Shared", None, None, Some("/home/u/shared"), 0,
            )
            .unwrap();
            crate::db::space_members::add_member(&conn, "space-1", "user-b").unwrap();
            for (bot, terminal) in [("bot-1", "t-proj"), ("bot-2", "t-home")] {
                conn.execute(
                    "INSERT INTO terminal_bots
                        (id, user_id, space_id, terminal_id, machine_id, name, handle, created_at, updated_at)
                     VALUES (?1, 'user-a', 'space-1', ?2, 'machine-a', ?1, ?1, 1, 1)",
                    rusqlite::params![bot, terminal],
                )
                .unwrap();
            }
        }
        let mut info = machine("machine-a");
        info.home_dir = "/home/u".to_string();
        let (_, commands) = state
            .manager
            .register_machine_with_capabilities(
                info,
                Some("user-a".to_string()),
                vec![
                    offdesk_protocol::FS_OPS_CAPABILITY.to_string(),
                    offdesk_protocol::FS_READ_CAPABILITY.to_string(),
                ],
            )
            .await;
        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![
                        terminal("t-proj", "/home/u/proj", None),
                        terminal("t-home", "/home/u", None),
                    ],
                },
            )
            .await;
        (state, commands)
    }

    #[tokio::test]
    async fn space_member_is_refused_outside_the_project_folders() {
        let (state, mut commands) = state_with_space_member().await;
        let base = "/api/machines/machine-a/fs";
        let get = |uri: String| {
            let state = state.clone();
            async move { fs_request_as(&state, "user-b", Method::GET, &uri, None).await.0 }
        };
        for uri in [
            format!("{base}/list"),
            format!("{base}/list?path=~"),
            format!("{base}/list?path=/home/u/proj/../.ssh"),
            format!("{base}/read?path=/etc/passwd"),
            format!("{base}/read?path=~/.ssh/id_ed25519"),
            format!("{base}/read?path=../.ssh/id_ed25519&cwd=/home/u/proj"),
            format!("{base}/read?path=.zshrc&cwd=/home/u"),
            format!("{base}/read_range?path=/home/u/projx/a"),
            format!("{base}/read_range?path=/tmp/someone-elses-upload"),
        ] {
            assert_eq!(get(uri.clone()).await, StatusCode::FORBIDDEN, "{uri}");
        }
        let post = |path: &'static str, body: Value| {
            let state = state.clone();
            async move {
                let uri = format!("{base}/{path}");
                fs_request_as(&state, "user-b", Method::POST, &uri, Some(body)).await.0
            }
        };
        for (path, body) in [
            ("zip", json!({ "paths": ["/home/u/proj/out", "/etc"] })),
            ("upload/begin", json!({ "dest_dir": "/home/u/proj", "filename": "a", "size": 1 })),
            ("upload/begin", json!({ "dest_dir": "~", "filename": ".zshrc", "size": 1, "on_conflict": "replace" })),
            ("upload/begin", json!({ "dest_dir": "/tmp", "filename": "../home/u/.zshrc", "size": 1 })),
            ("upload/chunk", json!({ "upload_id": "not-mine", "index": 0, "data": "AA==" })),
            ("upload/end", json!({ "upload_id": "not-mine" })),
            ("upload/abort", json!({ "upload_id": "not-mine" })),
        ] {
            assert_eq!(post(path, body.clone()).await, StatusCode::FORBIDDEN, "{path} {body}");
        }
        // Someone who is in no Space of this machine doesn't learn it exists.
        let (status, _) = fs_request_as(
            &state, "user-c", Method::GET, &format!("{base}/read?path=/home/u/proj/a"), None,
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        // Nothing above reached the machine.
        assert!(commands.try_recv().is_err());
    }

    #[tokio::test]
    async fn space_member_reads_the_project_and_fetches_what_was_handed_to_them() {
        let (state, mut commands) = state_with_space_member().await;
        let base = "/api/machines/machine-a/fs";
        let machine_side = {
            let manager = state.manager.clone();
            tokio::spawn(async move {
                // A read inside the project arrives resolved.
                let Some(HubToMachine::FsReadRange { request_id, path, .. }) = commands.recv().await
                else {
                    panic!("expected FsReadRange");
                };
                assert_eq!(path, "/home/u/proj/out/a.txt");
                let range = |request_id| MachineToHub::FsReadRangeResult {
                    request_id,
                    size: 1,
                    data_base64: "AA==".into(),
                    eof: true,
                };
                manager.handle_machine_message("machine-a", range(request_id)).await;

                // The Space's own folder counts too.
                let Some(HubToMachine::FsZip { request_id, paths }) = commands.recv().await else {
                    panic!("expected FsZip");
                };
                assert_eq!(paths, ["/home/u/shared/docs"]);
                let reply = MachineToHub::FsZipResult {
                    request_id,
                    path: "/tmp/offdesk-zips-1/docs.zip".into(),
                    size: 9,
                    name: "docs".into(),
                };
                manager.handle_machine_message("machine-a", reply).await;
                let Some(HubToMachine::FsReadRange { request_id, path, .. }) = commands.recv().await
                else {
                    panic!("expected FsReadRange");
                };
                assert_eq!(path, "/tmp/offdesk-zips-1/docs.zip");
                manager.handle_machine_message("machine-a", range(request_id)).await;

                // An attachment goes to the attachment folder and never replaces a file.
                let Some(HubToMachine::FsUploadBegin {
                    request_id, dest_dir, filename, on_conflict, ..
                }) = commands.recv().await
                else {
                    panic!("expected FsUploadBegin");
                };
                assert_eq!((dest_dir.as_str(), filename.as_str()), ("/tmp", "a.png"));
                assert_eq!(on_conflict, offdesk_protocol::OnConflict::KeepBoth);
                let reply = MachineToHub::FsUploadAck { request_id, received: 0, parallel: false };
                manager.handle_machine_message("machine-a", reply).await;
                let Some(HubToMachine::FsUploadEnd { request_id, .. }) = commands.recv().await
                else {
                    panic!("expected FsUploadEnd");
                };
                let reply = MachineToHub::FsUploadDone {
                    request_id,
                    path: "/tmp/a copy.png".into(),
                    size: 1,
                };
                manager.handle_machine_message("machine-a", reply).await;
                let Some(HubToMachine::FsReadRange { request_id, path, .. }) = commands.recv().await
                else {
                    panic!("expected FsReadRange");
                };
                assert_eq!(path, "/tmp/a copy.png");
                manager.handle_machine_message("machine-a", range(request_id)).await;
            })
        };

        let as_member = |method: Method, uri: String, body: Option<Value>| {
            let state = state.clone();
            async move { fs_request_as(&state, "user-b", method, &uri, body).await }
        };
        let (status, _) = as_member(
            Method::GET,
            format!("{base}/read_range?path=/home/u/proj/./out//a.txt"),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);

        let (status, body) = as_member(
            Method::POST,
            format!("{base}/zip"),
            Some(json!({ "paths": ["~/shared/docs"] })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let zip = body["path"].as_str().unwrap().to_string();
        let (status, _) =
            as_member(Method::GET, format!("{base}/read_range?path={zip}"), None).await;
        assert_eq!(status, StatusCode::OK);

        let (status, body) = as_member(
            Method::POST,
            format!("{base}/upload/begin"),
            Some(json!({ "dest_dir": "/tmp", "filename": "a.png", "size": 1, "on_conflict": "replace" })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let upload = json!({ "upload_id": body["upload_id"] });
        let (status, body) =
            as_member(Method::POST, format!("{base}/upload/end"), Some(upload)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["path"], "/tmp/a copy.png");
        let (status, _) = as_member(
            Method::GET,
            format!("{base}/read_range?path=/tmp/a%20copy.png"),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        // Another member doesn't get the same file by knowing its path.
        {
            let conn = state.db.get().unwrap();
            crate::db::space_members::add_member(&conn, "space-1", "user-c").unwrap();
        }
        let (status, _) = fs_request_as(
            &state, "user-c", Method::GET, &format!("{base}/read_range?path=/tmp/a%20copy.png"), None,
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        machine_side.await.unwrap();
    }

    #[tokio::test]
    async fn space_member_can_read_shared_chat_attachments_but_not_private_or_unposted_tmp_files() {
        let (state, mut commands) = state_with_space_member().await;
        let base = "/api/machines/machine-a/fs";

        // Seed:
        // 1) Owner posts an image attachment in a structured session belonging to shared `space-1`.
        // 2) Owner posts an image attachment in a Bot Group belonging to shared `space-1`.
        // 3) Owner posts an image attachment in a PRIVATE Space (`space-private`) user-b cannot access.
        {
            let conn = state.db.get().unwrap();
            conn.execute(
                "INSERT INTO agent_sessions (id, user_id, machine_id, space_id, agent_kind, cwd, title, status, created_at, updated_at)
                 VALUES ('sess-shared', 'user-a', 'machine-a', 'space-1', 'antigravity', '/home/u/proj', 'Shared Chat', 'idle', 1, 1)",
                [],
            )
            .unwrap();
            conn.execute(
                "UPDATE terminal_bots SET structured_session_id = 'sess-shared' WHERE id = 'bot-1'",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO agent_session_events (session_id, seq, event_json, created_at)
                 VALUES ('sess-shared', 1, ?1, 1)",
                rusqlite::params![
                    serde_json::json!({
                        "type": "user_message",
                        "text": "check this [Attached image: /tmp/odk-owner-shot.png]"
                    })
                    .to_string()
                ],
            )
            .unwrap();

            conn.execute(
                "INSERT INTO bot_groups (id, user_id, space_id, name, created_at, updated_at)
                 VALUES ('grp-1', 'user-a', 'space-1', 'Shared Group', 1, 1)",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO bot_group_messages
                    (id, group_id, seq, author_kind, author_name, text, created_at)
                 VALUES ('gm-1', 'grp-1', 1, 'human', 'Owner', 'see [Attached file: /tmp/odk-group-doc.pdf]', 1)",
                [],
            )
            .unwrap();

            crate::db::spaces::create_space(
                &conn, "space-private", "user-a", "Private", None, None, Some("/home/u/priv"), 1,
            )
            .unwrap();
            conn.execute(
                "INSERT INTO agent_sessions (id, user_id, machine_id, space_id, agent_kind, cwd, title, status, created_at, updated_at)
                 VALUES ('sess-priv', 'user-a', 'machine-a', 'space-private', 'antigravity', '/home/u/priv', 'Private Chat', 'idle', 1, 1)",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO agent_session_events (session_id, seq, event_json, created_at)
                 VALUES ('sess-priv', 1, ?1, 1)",
                rusqlite::params![
                    serde_json::json!({
                        "type": "user_message",
                        "text": "secret [Attached image: /tmp/odk-private-shot.png]"
                    })
                    .to_string()
                ],
            )
            .unwrap();
        }

        // Expect exactly 2 allowed reads to reach the machine: the shared session image & shared group file.
        let machine_side = {
            let manager = state.manager.clone();
            tokio::spawn(async move {
                for expected in ["/tmp/odk-owner-shot.png", "/tmp/odk-group-doc.pdf"] {
                    let Some(HubToMachine::FsReadFile { request_id, path, .. }) =
                        commands.recv().await
                    else {
                        panic!("expected FsReadFile for {expected}");
                    };
                    assert_eq!(path, expected);
                    manager
                        .handle_machine_message(
                            "machine-a",
                            MachineToHub::FsReadResult {
                                request_id,
                                name: expected.rsplit('/').next().unwrap().to_string(),
                                path,
                                mime: "image/png".into(),
                                size: 3,
                                data_base64: "YWJj".into(),
                                sha256: None,
                            },
                        )
                        .await;
                }
            })
        };

        // Shared Space owner-posted image -> ALLOWED for colleague user-b.
        let (status, _) = fs_request_as(
            &state,
            "user-b",
            Method::GET,
            &format!("{base}/read?path=/tmp/odk-owner-shot.png"),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);

        // Shared Space Bot Group attachment -> ALLOWED for colleague user-b.
        let (status, _) = fs_request_as(
            &state,
            "user-b",
            Method::GET,
            &format!("{base}/read?path=/tmp/odk-group-doc.pdf"),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);

        // Private Space attachment -> FORBIDDEN for user-b.
        let (status, _) = fs_request_as(
            &state,
            "user-b",
            Method::GET,
            &format!("{base}/read?path=/tmp/odk-private-shot.png"),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);

        // Unposted /tmp file & nested /tmp subdir -> FORBIDDEN for user-b.
        for bad in ["/tmp/unposted.png", "/tmp/sub/odk-owner-shot.png"] {
            let (status, _) = fs_request_as(
                &state,
                "user-b",
                Method::GET,
                &format!("{base}/read?path={bad}"),
                None,
            )
            .await;
            assert_eq!(status, StatusCode::FORBIDDEN, "must reject {bad}");
        }

        // Transcript helper grants PTY Bot `/tmp/` attachments to viewing member only.
        super::grant_member_attachment_paths(
            "user-b",
            "machine-a",
            ["look [Attached image: /tmp/odk-pty-shot.png] and [Attached file: /etc/passwd]"],
        );
        let member_b = super::MemberFiles {
            user_id: "user-b".into(),
            machine_id: "machine-a".into(),
            home: "/home/u".into(),
            roots: vec![],
        };
        assert_eq!(
            member_b.readable("/tmp/odk-pty-shot.png", None).as_deref(),
            Some("/tmp/odk-pty-shot.png")
        );
        assert_eq!(member_b.readable("/etc/passwd", None), None);

        machine_side.await.unwrap();
    }

    #[tokio::test]
    async fn space_member_can_read_shared_offdesk_outputs_but_not_private_or_other_folders() {
        let (state, mut commands) = state_with_space_member().await;
        let base = "/api/machines/machine-a/fs";
        {
            let conn = state.db.get().unwrap();
            conn.execute(
                "INSERT INTO agent_sessions (id, user_id, machine_id, space_id, agent_kind, cwd, title, status, created_at, updated_at)
                 VALUES ('sess-shared', 'user-a', 'machine-a', 'space-1', 'antigravity', '/home/u/proj', 'Logo Chat', 'idle', 1, 1)",
                [],
            )
            .unwrap();
            conn.execute(
                "UPDATE terminal_bots SET structured_session_id = 'sess-shared' WHERE id = 'bot-1'",
                [],
            )
            .unwrap();
            // Shared session references a deliverable PDF in ~/Offdesk/outputs/<topic>/ AND a private ~/.ssh file (must stay blocked!).
            conn.execute(
                "INSERT INTO agent_session_events (session_id, seq, event_json, created_at)
                 VALUES ('sess-shared', 1, ?1, 1)",
                rusqlite::params![
                    serde_json::json!({
                        "type": "assistant_message",
                        "text": "Done: /home/u/Offdesk/outputs/dglanli-logo/lanli-clothing-logo-proposal-A4.pdf and /home/u/.ssh/id_rsa"
                    })
                    .to_string()
                ],
            )
            .unwrap();
            // Shared Bot Group references a topic folder with trailing slash.
            conn.execute(
                "INSERT INTO bot_groups (id, user_id, space_id, name, created_at, updated_at)
                 VALUES ('grp-1', 'user-a', 'space-1', 'Design Group', 1, 1)",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO bot_group_messages
                    (id, group_id, seq, author_kind, author_name, text, created_at)
                 VALUES ('gm-1', 'grp-1', 1, 'bot', 'Design Bot', 'all assets in /home/u/Offdesk/outputs/batch-pack/', 1)",
                [],
            )
            .unwrap();
            // Shared Space Note (`drafts`) references another deliverable in ~/Offdesk/outputs/.
            conn.execute(
                "INSERT INTO drafts (id, user_id, title, content, project_group, space_id, archived, created_at, updated_at)
                 VALUES ('draft-1', 'user-a', 'Delivery', 'PDF: ~/Offdesk/outputs/note-deck/proposal.pdf', '~', 'space-1', 0, 1, 1)",
                [],
            )
            .unwrap();
            // Private Space references a different deliverable in ~/Offdesk/outputs/ (must stay blocked for user-b!).
            crate::db::spaces::create_space(
                &conn,
                "space-priv",
                "user-a",
                "Private",
                None,
                None,
                Some("/home/u/priv"),
                1,
            )
            .unwrap();
            conn.execute(
                "INSERT INTO drafts (id, user_id, title, content, project_group, space_id, archived, created_at, updated_at)
                 VALUES ('draft-priv', 'user-a', 'Secret', '/home/u/Offdesk/outputs/private-client/secret.pdf', '~', 'space-priv', 0, 1, 1)",
                [],
            )
            .unwrap();
        }

        let machine_side = {
            let manager = state.manager.clone();
            tokio::spawn(async move {
                // 1) FsReadRange for shared PDF
                let Some(HubToMachine::FsReadRange { request_id, path, .. }) =
                    commands.recv().await
                else {
                    panic!("expected FsReadRange");
                };
                assert_eq!(
                    path,
                    "/home/u/Offdesk/outputs/dglanli-logo/lanli-clothing-logo-proposal-A4.pdf"
                );
                manager
                    .handle_machine_message(
                        "machine-a",
                        MachineToHub::FsReadRangeResult {
                            request_id,
                            size: 4,
                            data_base64: "JVBERg==".into(),
                            eof: true,
                        },
                    )
                    .await;

                // 2) FsReadFile for nested file inside shared topic folder
                let Some(HubToMachine::FsReadFile { request_id, path, .. }) =
                    commands.recv().await
                else {
                    panic!("expected FsReadFile for batch-pack");
                };
                assert_eq!(path, "/home/u/Offdesk/outputs/batch-pack/png/logo.png");
                manager
                    .handle_machine_message(
                        "machine-a",
                        MachineToHub::FsReadResult {
                            request_id,
                            name: "logo.png".into(),
                            path,
                            mime: "image/png".into(),
                            size: 3,
                            data_base64: "YWJj".into(),
                            sha256: None,
                        },
                    )
                    .await;

                // 3) FsReadFile for deliverable referenced in shared Space Note
                let Some(HubToMachine::FsReadFile { request_id, path, .. }) =
                    commands.recv().await
                else {
                    panic!("expected FsReadFile for note-deck");
                };
                assert_eq!(path, "/home/u/Offdesk/outputs/note-deck/proposal.pdf");
                manager
                    .handle_machine_message(
                        "machine-a",
                        MachineToHub::FsReadResult {
                            request_id,
                            name: "proposal.pdf".into(),
                            path,
                            mime: "application/pdf".into(),
                            size: 4,
                            data_base64: "JVBERg==".into(),
                            sha256: None,
                        },
                    )
                    .await;
            })
        };

        // Shared chat deliverable via read_range -> ALLOWED.
        let (status, _) = fs_request_as(
            &state,
            "user-b",
            Method::GET,
            &format!("{base}/read_range?path=/home/u/Offdesk/outputs/dglanli-logo/lanli-clothing-logo-proposal-A4.pdf&offset=0&length=1024"),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);

        // File inside shared topic folder -> ALLOWED.
        let (status, _) = fs_request_as(
            &state,
            "user-b",
            Method::GET,
            &format!("{base}/read?path=/home/u/Offdesk/outputs/batch-pack/png/logo.png"),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);

        // Deliverable referenced via ~/Offdesk/outputs/... in shared Space Note -> ALLOWED.
        let (status, _) = fs_request_as(
            &state,
            "user-b",
            Method::GET,
            &format!("{base}/read?path=/home/u/Offdesk/outputs/note-deck/proposal.pdf"),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);

        // Unshared outputs folder, private Space output, non-outputs secret, and outputs root -> FORBIDDEN.
        for bad in [
            "/home/u/Offdesk/outputs/other-client/leak.pdf",
            "/home/u/Offdesk/outputs/private-client/secret.pdf",
            "/home/u/.ssh/id_rsa",
            "/home/u/Offdesk/outputs",
        ] {
            let (status, _) = fs_request_as(
                &state,
                "user-b",
                Method::GET,
                &format!("{base}/read?path={bad}"),
                None,
            )
            .await;
            assert_eq!(status, StatusCode::FORBIDDEN, "must reject {bad}");
        }

        // PTY transcript extractor grants explicit Offdesk/outputs files & dirs only.
        super::grant_member_attachment_paths(
            "user-b",
            "machine-a",
            [
                "see [pdf](file://mac/home/u/Offdesk/outputs/pty-topic/a%20b.pdf) and /home/u/Offdesk/outputs/pty-dir/ and /home/u/.ssh/id_rsa",
            ],
        );
        let member_b = super::MemberFiles {
            user_id: "user-b".into(),
            machine_id: "machine-a".into(),
            home: "/home/u".into(),
            roots: vec![],
        };
        assert_eq!(
            member_b
                .readable("/home/u/Offdesk/outputs/pty-topic/a b.pdf", None)
                .as_deref(),
            Some("/home/u/Offdesk/outputs/pty-topic/a b.pdf")
        );
        assert_eq!(
            member_b
                .readable("/home/u/Offdesk/outputs/pty-dir/nested/c.png", None)
                .as_deref(),
            Some("/home/u/Offdesk/outputs/pty-dir/nested/c.png")
        );
        assert_eq!(member_b.readable("/home/u/.ssh/id_rsa", None), None);

        machine_side.await.unwrap();
    }
}
