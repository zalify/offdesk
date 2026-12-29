use std::collections::HashMap;

use offdesk_protocol::{WorkspaceLayoutNode, WorkspaceSplitDirection};
use r2d2::Pool;
use r2d2_sqlite::SqliteConnectionManager;
use rusqlite::{params, Connection};
use serde::Deserialize;

pub mod action_approvals;
pub mod agent_runs;
pub mod agent_sessions;
pub mod bookmarks;
pub mod bot_asks;
pub mod bot_consult;
pub mod bot_dossier;
pub mod bot_groups;
pub mod bot_improvements;
pub mod bot_item_cloud;
pub mod bot_item_progress;
pub mod bot_items;
pub mod bot_learning;
pub mod bot_memory_extract;
pub mod bot_memory_relevance;
pub mod bot_memory_search;
pub mod bot_messages;
pub mod bot_previews;
pub mod bot_routines;
pub mod bot_shares;
pub mod bot_skills;
pub mod bot_study;
pub mod bot_task_chats;
pub mod bot_text;
pub mod bot_tidy;
pub mod bot_work_items;
pub mod botfather;
pub mod cas;
pub mod cloud_cache;
pub mod draft_databases;
pub mod draft_shares;
pub mod draft_tags;
pub mod drafts;
pub mod embed_sessions;
pub mod failure_taxonomy;
pub mod hot_cache;
pub mod hub_state;
pub mod integrations;
pub mod local_task_refs;
pub mod machines;
pub mod maintenance;
pub mod messages;
pub mod onboarding;
pub mod onepassword;
pub mod open_artifacts;
pub mod orchestrations;
pub mod prompt_queue;
pub mod settings;
pub mod side_chats;
pub mod space_coordinator;
pub mod space_members;
pub mod space_mise;
pub mod spaces;
pub mod task_ids;
pub mod terminal_bots;
pub mod terminal_sessions;
pub mod todo_cloud;
pub mod todo_items;
pub mod write_tx;
pub mod todos;
pub mod tokens;
pub mod types;
pub mod user_focus;
pub mod users;
pub mod vault;
pub mod workspace_groups;
pub mod workspace_layouts;

pub type DbPool = Pool<SqliteConnectionManager>;

fn sqlite_synchronous_pragma(raw: Option<&str>) -> &'static str {
    match raw.map(str::trim) {
        Some(v) if v.eq_ignore_ascii_case("FULL") => "FULL",
        _ => "NORMAL",
    }
}

pub fn create_pool(path: &str) -> Result<DbPool, Box<dyn std::error::Error>> {
    let sync_env = std::env::var("OFFDESK_SQLITE_SYNC").ok();
    create_pool_with_sync(path, sqlite_synchronous_pragma(sync_env.as_deref()))
}

fn create_pool_with_sync(
    path: &str,
    synchronous: &str,
) -> Result<DbPool, Box<dyn std::error::Error>> {
    let sync_pragma = sqlite_synchronous_pragma(Some(synchronous));
    let init_sql = format!(
        "PRAGMA busy_timeout = 5000;
         PRAGMA synchronous = {sync_pragma};
         PRAGMA foreign_keys = ON;
         PRAGMA temp_store = MEMORY;
         PRAGMA cache_size = -64000;
         PRAGMA mmap_size = 268435456;"
    );
    // busy_timeout, synchronous, foreign_keys, temp_store, cache_size, and
    // mmap_size are per-connection, so configure them on every pooled
    // connection via with_init.
    let manager = SqliteConnectionManager::file(path).with_init(move |c| {
        c.execute_batch(&init_sql)
    });
    let pool = Pool::builder().max_size(16).build(manager)?;
    let conn = pool.get()?;
    conn.execute_batch("PRAGMA journal_mode = WAL;")?;
    Ok(pool)
}

pub fn init_db(conn: &Connection) -> rusqlite::Result<()> {
    task_ids::drop_triggers(conn)?;
    todo_items::drop_triggers(conn)?;
    crate::composer::init(conn)?;
    crate::secure::store::init(conn)?;
    crate::db::open_artifacts::init(conn)?;
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            provider TEXT NOT NULL,
            provider_id TEXT NOT NULL,
            display_name TEXT NOT NULL,
            avatar_url TEXT,
            role TEXT NOT NULL DEFAULT 'user',
            created_at INTEGER NOT NULL,
            UNIQUE(provider, provider_id)
        );

        CREATE TABLE IF NOT EXISTS machines (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id),
            name TEXT NOT NULL,
            machine_secret_hash TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'offline',
            os TEXT,
            home_dir TEXT,
            last_seen_at INTEGER,
            created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS registration_tokens (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id),
            machine_name TEXT NOT NULL,
            token_hash TEXT NOT NULL,
            expires_at INTEGER NOT NULL,
            used INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS login_codes (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id),
            code_hash TEXT NOT NULL,
            expires_at INTEGER NOT NULL,
            used INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS bookmarks (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id),
            machine_id TEXT NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
            path TEXT NOT NULL,
            label TEXT NOT NULL,
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS drafts (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            content TEXT NOT NULL,
            project_group TEXT NOT NULL DEFAULT '~',
            source_terminal_id TEXT,
            pinned INTEGER NOT NULL DEFAULT 0,
            archived INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_drafts_user_updated
            ON drafts(user_id, archived, pinned DESC, updated_at DESC);

        CREATE TABLE IF NOT EXISTS agent_messages (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            thread_id TEXT NOT NULL,
            channel TEXT,
            from_terminal_id TEXT,
            from_label TEXT NOT NULL,
            to_terminal_id TEXT,
            to_label TEXT,
            body TEXT NOT NULL,
            draft_id TEXT,
            read_at INTEGER,
            created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS vault_secrets (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'api_key',
            project_group TEXT NOT NULL DEFAULT '*',
            env_var TEXT,
            username TEXT,
            secret_enc TEXT NOT NULL,
            masked_preview TEXT NOT NULL,
            notes TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_vault_secrets_user_proj
            ON vault_secrets(user_id, project_group, name);

        CREATE TABLE IF NOT EXISTS user_onepassword_config (
            user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
            token_enc TEXT NOT NULL,
            masked_preview TEXT NOT NULL,
            allowed_vaults_json TEXT NOT NULL DEFAULT '[]',
            allowed_machine_ids_json TEXT NOT NULL DEFAULT '[]',
            cached_vaults_json TEXT NOT NULL DEFAULT '[]',
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_agent_messages_user_created
            ON agent_messages(user_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS workspace_groups (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            machine_id TEXT NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            auto_created INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS workspace_layouts (
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            machine_id TEXT NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
            group_key TEXT NOT NULL,
            root_json TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (user_id, machine_id, group_key)
        );

        CREATE TABLE IF NOT EXISTS api_tokens (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            token_hash TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            last_used_at INTEGER,
            expires_at INTEGER
        );

        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS user_settings (
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            key TEXT NOT NULL,
            value TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (user_id, key)
        );

        CREATE TABLE IF NOT EXISTS user_focus (
            user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
            terminal_id TEXT NOT NULL,
            machine_id TEXT NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS onboarding_marks (
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            mark TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            PRIMARY KEY (user_id, mark)
        );

        CREATE INDEX IF NOT EXISTS idx_api_tokens_hash ON api_tokens(token_hash);
        CREATE INDEX IF NOT EXISTS idx_bookmarks_machine ON bookmarks(machine_id);
        CREATE INDEX IF NOT EXISTS idx_user_settings_user ON user_settings(user_id);
        CREATE INDEX IF NOT EXISTS idx_workspace_groups_machine
            ON workspace_groups(user_id, machine_id, sort_order);
        CREATE INDEX IF NOT EXISTS idx_workspace_layouts_machine
            ON workspace_layouts(user_id, machine_id);

        CREATE TABLE IF NOT EXISTS terminal_sessions (
            id TEXT PRIMARY KEY,
            machine_id TEXT NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            title_source TEXT NOT NULL DEFAULT 'none',
            cwd TEXT NOT NULL,
            workspace_group_id TEXT REFERENCES workspace_groups(id) ON DELETE SET NULL,
            cols INTEGER NOT NULL,
            rows INTEGER NOT NULL,
            created_at INTEGER NOT NULL,
            destroyed_at INTEGER,
            hibernated_at INTEGER,
            opened_by_kind TEXT,
            opened_by_label TEXT,
            custom_title TEXT,
            last_message_at INTEGER
        );

        CREATE INDEX IF NOT EXISTS idx_terminal_sessions_machine
            ON terminal_sessions(machine_id);

        CREATE INDEX IF NOT EXISTS idx_terminal_sessions_active
            ON terminal_sessions(machine_id) WHERE destroyed_at IS NULL;

        CREATE TABLE IF NOT EXISTS hub_state (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS agent_sessions (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            machine_id TEXT NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
            agent_kind TEXT NOT NULL,
            cwd TEXT NOT NULL,
            title TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'starting',
            auto_run INTEGER NOT NULL DEFAULT 1,
            acp_session_id TEXT,
            workspace_group_id TEXT REFERENCES workspace_groups(id) ON DELETE SET NULL,
            last_event_seq INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_agent_sessions_user
            ON agent_sessions(user_id);

        CREATE INDEX IF NOT EXISTS idx_agent_sessions_machine
            ON agent_sessions(machine_id);

        CREATE TABLE IF NOT EXISTS agent_session_events (
            session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
            seq INTEGER NOT NULL,
            event_json TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            PRIMARY KEY (session_id, seq)
        );

        CREATE TABLE IF NOT EXISTS agent_session_seen (
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
            last_seen_seq INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (user_id, session_id)
        );

        CREATE TABLE IF NOT EXISTS session_decisions (
            id TEXT PRIMARY KEY,
            session_id TEXT NOT NULL,
            decided TEXT NOT NULL,
            why TEXT NOT NULL,
            tried TEXT NOT NULL DEFAULT '',
            source_seq INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_session_decisions_session_created
            ON session_decisions(session_id, created_at);

        -- Agent runs: one coding agent process's life in one terminal
        -- (docs/plans/2026-10-14-agent-runs.md). terminal_id has no foreign key:
        -- a run outlives its terminal's row being marked destroyed.
        CREATE TABLE IF NOT EXISTS agent_runs (
            id TEXT PRIMARY KEY,
            machine_id TEXT NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
            terminal_id TEXT,
            agent TEXT NOT NULL,
            cwd TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL,
            started_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            ended_at INTEGER
        );

        CREATE INDEX IF NOT EXISTS idx_agent_runs_machine
            ON agent_runs(machine_id, started_at);

        CREATE INDEX IF NOT EXISTS idx_agent_runs_terminal
            ON agent_runs(terminal_id, started_at);

        -- What a run waits on a person for; one open (resolved_at IS NULL) at a time.
        CREATE TABLE IF NOT EXISTS agent_run_requests (
            id TEXT PRIMARY KEY,
            run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
            kind TEXT NOT NULL,
            prompt TEXT,
            options TEXT NOT NULL DEFAULT '[]',
            source TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            resolved_at INTEGER,
            resolution TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_agent_run_requests_open
            ON agent_run_requests(run_id) WHERE resolved_at IS NULL;

        -- A run's history: requests, reports and status changes (not terminal output).
        CREATE TABLE IF NOT EXISTS agent_run_events (
            run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
            seq INTEGER NOT NULL,
            kind TEXT NOT NULL,
            event_json TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            PRIMARY KEY (run_id, seq)
        );
    ",
    )?;

    // Agent run requests: when a person's answer was typed in, and what it was (A3)
    for (column, definition) in [("answered_at", "INTEGER"), ("answer", "TEXT")] {
        if !column_exists(conn, "agent_run_requests", column)? {
            conn.execute(
                &format!("ALTER TABLE agent_run_requests ADD COLUMN {column} {definition}"),
                [],
            )?;
        }
    }

    // Agent runs: progress from the agent's task list and its latest own report (A2)
    for (column, definition) in [
        ("progress_done", "INTEGER"),
        ("progress_total", "INTEGER"),
        ("progress_current", "TEXT"),
        ("report_kind", "TEXT"),
        ("report_text", "TEXT"),
        ("report_link", "TEXT"),
        ("report_at", "INTEGER"),
    ] {
        if !column_exists(conn, "agent_runs", column)? {
            conn.execute(
                &format!("ALTER TABLE agent_runs ADD COLUMN {column} {definition}"),
                [],
            )?;
        }
    }

    // Agent runs started for a Bot's terminal (dossier hooks injected by the node)
    if !column_exists(conn, "agent_runs", "bot")? {
        conn.execute(
            "ALTER TABLE agent_runs ADD COLUMN bot INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }
    // ... and for a member of the Space, through a shared Bot (db/bot_shares.rs)
    for column in ["share_id", "member_id"] {
        if !column_exists(conn, "agent_runs", column)? {
            conn.execute(
                &format!("ALTER TABLE agent_runs ADD COLUMN {column} TEXT"),
                [],
            )?;
        }
    }
    // ... and as a manager: the node held it back from editing and running commands
    if !column_exists(conn, "agent_runs", "manager")? {
        conn.execute(
            "ALTER TABLE agent_runs ADD COLUMN manager INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }

    // API tokens: what each may do (B1); NULL is full access, as every older token
    if !column_exists(conn, "api_tokens", "access")? {
        conn.execute("ALTER TABLE api_tokens ADD COLUMN access TEXT", [])?;
    }
    conn.execute_batch(
        "
        -- What API tokens did (answers, approvals, starts) or were refused
        CREATE TABLE IF NOT EXISTS api_token_audit (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            token_id TEXT NOT NULL,
            token_name TEXT NOT NULL,
            action TEXT NOT NULL,
            target TEXT NOT NULL,
            result TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_api_token_audit_token
            ON api_token_audit(token_id, action, created_at);
        CREATE INDEX IF NOT EXISTS idx_api_token_audit_user ON api_token_audit(user_id, id);
    ",
    )?;

    // Integrations: outside systems that get agent run events, and what waits for them (B2)
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS integrations (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            kind TEXT NOT NULL,
            name TEXT NOT NULL,
            url TEXT NOT NULL,
            secret TEXT NOT NULL,
            events TEXT NOT NULL DEFAULT '[]',
            access TEXT NOT NULL DEFAULT '{}',
            enabled INTEGER NOT NULL DEFAULT 1,
            created_at INTEGER NOT NULL,
            last_delivery_at INTEGER,
            last_error TEXT
        );
        CREATE TABLE IF NOT EXISTS webhook_outbox (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
            event_id TEXT NOT NULL,
            event_type TEXT NOT NULL,
            body TEXT NOT NULL,
            attempts INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            next_attempt_at INTEGER NOT NULL,
            delivered_at INTEGER,
            failed_at INTEGER,
            last_error TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_webhook_outbox_due
            ON webhook_outbox(next_attempt_at) WHERE delivered_at IS NULL AND failed_at IS NULL;
        CREATE INDEX IF NOT EXISTS idx_webhook_outbox_integration ON webhook_outbox(integration_id, id);
        CREATE INDEX IF NOT EXISTS idx_webhook_outbox_pending
            ON webhook_outbox(integration_id, id) WHERE delivered_at IS NULL;
        CREATE TABLE IF NOT EXISTS webhook_run_state (
            run_id TEXT PRIMARY KEY,
            seq INTEGER NOT NULL,
            status TEXT NOT NULL,
            request_id TEXT,
            report_at INTEGER,
            progress_done INTEGER,
            progress_total INTEGER,
            ended INTEGER NOT NULL DEFAULT 0,
            updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_webhook_run_state_ended_updated
            ON webhook_run_state(ended, updated_at);
    ",
    )?;

    // Bridges (B3): the one-time pairing code until the server takes it, and the
    // commands already carried out, so a repeated command gets the same result
    if !column_exists(conn, "integrations", "pairing_code")? {
        conn.execute("ALTER TABLE integrations ADD COLUMN pairing_code TEXT", [])?;
    }
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS bridge_commands (
            integration_id TEXT NOT NULL,
            command_id TEXT NOT NULL,
            result TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            PRIMARY KEY (integration_id, command_id)
        );
    ",
    )?;

    // Webhooks: the session title last described, so a new one is an event of its own
    if !column_exists(conn, "webhook_run_state", "title")? {
        conn.execute("ALTER TABLE webhook_run_state ADD COLUMN title TEXT", [])?;
    }

    // Agent runs: the name and reference a run was started with (A4)
    for column in ["label", "external_ref"] {
        if !column_exists(conn, "agent_runs", column)? {
            conn.execute(
                &format!("ALTER TABLE agent_runs ADD COLUMN {column} TEXT"),
                [],
            )?;
        }
    }

    if !column_exists(conn, "terminal_sessions", "workspace_group_id")? {
        conn.execute(
            "ALTER TABLE terminal_sessions ADD COLUMN workspace_group_id TEXT REFERENCES workspace_groups(id) ON DELETE SET NULL",
            [],
        )?;
    }

    if !column_exists(conn, "terminal_sessions", "title_source")? {
        conn.execute(
            "ALTER TABLE terminal_sessions ADD COLUMN title_source TEXT NOT NULL DEFAULT 'none'",
            [],
        )?;
    }

    // Who opened a terminal when it wasn't a person in an app (an API-token
    // client such as the `offdesk` CLI). NULL for everything created before.
    if !column_exists(conn, "terminal_sessions", "opened_by_kind")? {
        conn.execute(
            "ALTER TABLE terminal_sessions ADD COLUMN opened_by_kind TEXT",
            [],
        )?;
    }

    if !column_exists(conn, "terminal_sessions", "opened_by_label")? {
        conn.execute(
            "ALTER TABLE terminal_sessions ADD COLUMN opened_by_label TEXT",
            [],
        )?;
    }

    if !column_exists(conn, "terminal_sessions", "custom_title")? {
        conn.execute(
            "ALTER TABLE terminal_sessions ADD COLUMN custom_title TEXT",
            [],
        )?;
    }

    if !column_exists(conn, "terminal_sessions", "last_message_at")? {
        conn.execute(
            "ALTER TABLE terminal_sessions ADD COLUMN last_message_at INTEGER",
            [],
        )?;
    }

    for column in ["last_said_role", "last_said_text"] {
        if !column_exists(conn, "terminal_sessions", column)? {
            conn.execute(
                &format!("ALTER TABLE terminal_sessions ADD COLUMN {column} TEXT"),
                [],
            )?;
        }
    }

    if !column_exists(conn, "terminal_sessions", "hibernated_at")? {
        conn.execute(
            "ALTER TABLE terminal_sessions ADD COLUMN hibernated_at INTEGER",
            [],
        )?;
    }

    if !column_exists(conn, "terminal_sessions", "resume_json")? {
        conn.execute(
            "ALTER TABLE terminal_sessions ADD COLUMN resume_json TEXT",
            [],
        )?;
    }

    if !column_exists(conn, "terminal_sessions", "agent_session_ref")? {
        conn.execute(
            "ALTER TABLE terminal_sessions ADD COLUMN agent_session_ref TEXT",
            [],
        )?;
    }

    if !column_exists(conn, "workspace_groups", "auto_created")? {
        conn.execute(
            "ALTER TABLE workspace_groups ADD COLUMN auto_created INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }

    // Draft databases: purely additive. Rows are drafts with database_id set.
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS draft_databases (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            project_group TEXT NOT NULL DEFAULT '~',
            columns TEXT NOT NULL DEFAULT '[]',
            views TEXT NOT NULL DEFAULT '[]',
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_draft_databases_name
            ON draft_databases(user_id, project_group, name);
        ",
    )?;
    if !column_exists(conn, "drafts", "database_id")? {
        conn.execute("ALTER TABLE drafts ADD COLUMN database_id TEXT", [])?;
    }
    if !column_exists(conn, "drafts", "properties")? {
        conn.execute(
            "ALTER TABLE drafts ADD COLUMN properties TEXT NOT NULL DEFAULT '{}'",
            [],
        )?;
    }
    // Draft tags: explicit tags as a JSON array; inline tags are derived from content.
    if !column_exists(conn, "drafts", "tags")? {
        conn.execute(
            "ALTER TABLE drafts ADD COLUMN tags TEXT NOT NULL DEFAULT '[]'",
            [],
        )?;
    }
    conn.execute_batch(
        "
        CREATE INDEX IF NOT EXISTS idx_drafts_database_title ON drafts(database_id, title);
        CREATE INDEX IF NOT EXISTS idx_drafts_database_created ON drafts(database_id, created_at);
        ",
    )?;

    // Draft versions and public share links: purely additive.
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS draft_versions (
            id TEXT PRIMARY KEY,
            draft_id TEXT NOT NULL,
            user_id TEXT NOT NULL,
            title TEXT NOT NULL,
            content TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_draft_versions_draft
            ON draft_versions(draft_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS draft_shares (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            token TEXT NOT NULL UNIQUE,
            kind TEXT NOT NULL,
            target_id TEXT NOT NULL,
            mode TEXT NOT NULL,
            view_id TEXT,
            snapshot_title TEXT,
            snapshot_content TEXT,
            expires_at INTEGER,
            revoked_at INTEGER,
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_draft_shares_target
            ON draft_shares(user_id, target_id);

        CREATE TABLE IF NOT EXISTS draft_share_assets (
            share_id TEXT NOT NULL,
            idx INTEGER NOT NULL,
            source TEXT NOT NULL,
            mime TEXT NOT NULL,
            bytes BLOB NOT NULL,
            PRIMARY KEY (share_id, idx)
        );
        ",
    )?;

    if !column_exists(conn, "machines", "production")? {
        conn.execute(
            "ALTER TABLE machines ADD COLUMN production INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }

    if !column_exists(conn, "agent_sessions", "available_models")? {
        conn.execute(
            "ALTER TABLE agent_sessions ADD COLUMN available_models TEXT NOT NULL DEFAULT '[]'",
            [],
        )?;
    }

    if !column_exists(conn, "agent_sessions", "current_model_id")? {
        conn.execute(
            "ALTER TABLE agent_sessions ADD COLUMN current_model_id TEXT",
            [],
        )?;
    }

    if !column_exists(conn, "agent_sessions", "requested_model_id")? {
        conn.execute(
            "ALTER TABLE agent_sessions ADD COLUMN requested_model_id TEXT",
            [],
        )?;
    }

    if !column_exists(conn, "agent_sessions", "last_machine_seq")? {
        conn.execute(
            "ALTER TABLE agent_sessions ADD COLUMN last_machine_seq INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }

    if !column_exists(conn, "agent_sessions", "provider_session_cursor_seq")? {
        conn.execute(
            "ALTER TABLE agent_sessions ADD COLUMN provider_session_cursor_seq INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }

    // Spaces: top-level organizational containers for workspace groups, drafts, and draft databases.
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS spaces (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            icon TEXT,
            color TEXT,
            default_cwd TEXT,
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_spaces_user_sort
            ON spaces(user_id, sort_order, name);
        ",
    )?;
    crate::db::space_members::init(conn)?;
    if !column_exists(conn, "spaces", "cloud_list_id")? {
        conn.execute("ALTER TABLE spaces ADD COLUMN cloud_list_id TEXT", [])?;
    }
    if !column_exists(conn, "spaces", "cloud_key")? {
        conn.execute("ALTER TABLE spaces ADD COLUMN cloud_key TEXT", [])?;
    }
    if !column_exists(conn, "spaces", "cloud_org_id")? {
        conn.execute("ALTER TABLE spaces ADD COLUMN cloud_org_id TEXT", [])?;
    }
    if !column_exists(conn, "spaces", "cloud_org_name")? {
        conn.execute("ALTER TABLE spaces ADD COLUMN cloud_org_name TEXT", [])?;
    }
    if !column_exists(conn, "spaces", "bot_group_order_json")? {
        conn.execute(
            "ALTER TABLE spaces ADD COLUMN bot_group_order_json TEXT",
            [],
        )?;
    }
    if !column_exists(conn, "workspace_groups", "space_id")? {
        conn.execute("ALTER TABLE workspace_groups ADD COLUMN space_id TEXT", [])?;
    }
    if !column_exists(conn, "drafts", "space_id")? {
        conn.execute("ALTER TABLE drafts ADD COLUMN space_id TEXT", [])?;
    }
    if !column_exists(conn, "drafts", "source_machine_id")? {
        conn.execute("ALTER TABLE drafts ADD COLUMN source_machine_id TEXT", [])?;
    }
    if !column_exists(conn, "draft_databases", "space_id")? {
        conn.execute("ALTER TABLE draft_databases ADD COLUMN space_id TEXT", [])?;
    }
    conn.execute_batch(
        "
        CREATE INDEX IF NOT EXISTS idx_workspace_groups_space
            ON workspace_groups(user_id, space_id);
        CREATE INDEX IF NOT EXISTS idx_drafts_space
            ON drafts(user_id, space_id);
        CREATE INDEX IF NOT EXISTS idx_draft_databases_space
            ON draft_databases(user_id, space_id);
        ",
    )?;

    // Todos: purely additive personal + agent-linked task list.
    // Older hubs may already have a legacy `todos` table (with `position REAL NOT NULL`
    // and without `due_date`, `priority`, `tags`, `project_group`, `space_id`, `draft_id`,
    // `source_terminal_id`). Rebuild it cleanly before creating the new indexes.
    migrate_legacy_todos_table(conn)?;
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS todos (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            notes TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'open',
            priority INTEGER NOT NULL DEFAULT 0,
            due_date TEXT,
            tags TEXT NOT NULL DEFAULT '[]',
            project_group TEXT NOT NULL DEFAULT '~',
            space_id TEXT,
            draft_id TEXT,
            source_terminal_id TEXT,
            completed_at INTEGER,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_todos_user_status_due
            ON todos(user_id, status, due_date);
        CREATE INDEX IF NOT EXISTS idx_todos_user_space
            ON todos(user_id, space_id, status);
        CREATE INDEX IF NOT EXISTS idx_todos_user_completed
            ON todos(user_id, completed_at DESC) WHERE status = 'done';
        CREATE INDEX IF NOT EXISTS idx_todos_draft
            ON todos(user_id, draft_id) WHERE draft_id IS NOT NULL;
        CREATE TABLE IF NOT EXISTS todo_attachments (
            id TEXT PRIMARY KEY,
            todo_id TEXT NOT NULL REFERENCES todos(id) ON DELETE CASCADE,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            filename TEXT NOT NULL,
            mime TEXT NOT NULL,
            size_bytes INTEGER NOT NULL,
            bytes BLOB NOT NULL,
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_todo_attachments_todo
            ON todo_attachments(todo_id, created_at ASC);
        ",
    )?;

    // Cloud-alignment & one-way migration anchors for todos, todo_attachments, and drafts.
    // Purely additive: local-only hubs keep working identically; when a user signs into
    // Offdesk Cloud, un-migrated local rows (cloud_id IS NULL) can be pushed idempotently.
    if !column_exists(conn, "todos", "start_date")? {
        conn.execute("ALTER TABLE todos ADD COLUMN start_date TEXT", [])?;
    }
    if !column_exists(conn, "todos", "archived_at")? {
        conn.execute("ALTER TABLE todos ADD COLUMN archived_at INTEGER", [])?;
    }
    if !column_exists(conn, "todos", "canceled_at")? {
        conn.execute("ALTER TABLE todos ADD COLUMN canceled_at INTEGER", [])?;
    }
    if !column_exists(conn, "todos", "cloud_id")? {
        conn.execute("ALTER TABLE todos ADD COLUMN cloud_id TEXT", [])?;
    }
    // The list there it belongs to (`todo_cloud`); NULL is the person's own
    if !column_exists(conn, "todos", "cloud_list_id")? {
        conn.execute("ALTER TABLE todos ADD COLUMN cloud_list_id TEXT", [])?;
    }
    if !column_exists(conn, "todos", "cloud_ref")? {
        conn.execute("ALTER TABLE todos ADD COLUMN cloud_ref TEXT", [])?;
    }
    if !column_exists(conn, "todos", "cloud_synced_at")? {
        conn.execute("ALTER TABLE todos ADD COLUMN cloud_synced_at INTEGER", [])?;
    }
    if !column_exists(conn, "todos", "version")? {
        conn.execute(
            "ALTER TABLE todos ADD COLUMN version INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }
    if !column_exists(conn, "todos", "due_has_time")? {
        conn.execute(
            "ALTER TABLE todos ADD COLUMN due_has_time INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }
    if !column_exists(conn, "todos", "reminder_minutes")? {
        conn.execute("ALTER TABLE todos ADD COLUMN reminder_minutes INTEGER", [])?;
    }
    if !column_exists(conn, "todos", "recurrence")? {
        conn.execute("ALTER TABLE todos ADD COLUMN recurrence TEXT", [])?;
    }
    if !column_exists(conn, "todos", "agent_id")? {
        conn.execute("ALTER TABLE todos ADD COLUMN agent_id TEXT", [])?;
    }
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS item_comments (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            target_kind TEXT NOT NULL CHECK (target_kind IN ('todo', 'draft')),
            target_id TEXT NOT NULL,
            body TEXT NOT NULL,
            author_name TEXT NOT NULL DEFAULT '',
            via TEXT NOT NULL DEFAULT 'app',
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_item_comments_target
            ON item_comments(user_id, target_kind, target_id, created_at ASC);
        ",
    )?;
    if !column_exists(conn, "todo_attachments", "cloud_attachment_id")? {
        conn.execute(
            "ALTER TABLE todo_attachments ADD COLUMN cloud_attachment_id TEXT",
            [],
        )?;
    }
    if !column_exists(conn, "drafts", "cloud_id")? {
        conn.execute("ALTER TABLE drafts ADD COLUMN cloud_id TEXT", [])?;
    }
    if !column_exists(conn, "drafts", "cloud_ref")? {
        conn.execute("ALTER TABLE drafts ADD COLUMN cloud_ref TEXT", [])?;
    }
    if !column_exists(conn, "drafts", "cloud_synced_at")? {
        conn.execute("ALTER TABLE drafts ADD COLUMN cloud_synced_at INTEGER", [])?;
    }
    // Materialized inline summary metadata so `list_drafts(summary_only=true)` never
    // reads multi-MB `content` overflow pages (measured 47.5x faster on production DB).
    if !column_exists(conn, "drafts", "content_bytes")? {
        conn.execute("ALTER TABLE drafts ADD COLUMN content_bytes INTEGER", [])?;
    }
    if !column_exists(conn, "drafts", "content_preview")? {
        conn.execute("ALTER TABLE drafts ADD COLUMN content_preview TEXT", [])?;
    }
    conn.execute_batch(
        "
        UPDATE drafts
        SET content_bytes = octet_length(content),
            content_preview = substr(content, 1, 240)
        WHERE content_bytes IS NULL OR content_preview IS NULL;

        CREATE TRIGGER IF NOT EXISTS trg_drafts_content_meta_ai
        AFTER INSERT ON drafts
        BEGIN
            UPDATE drafts
            SET content_bytes = octet_length(NEW.content),
                content_preview = substr(NEW.content, 1, 240)
            WHERE id = NEW.id;
        END;

        CREATE TRIGGER IF NOT EXISTS trg_drafts_content_meta_au
        AFTER UPDATE OF content ON drafts
        BEGIN
            UPDATE drafts
            SET content_bytes = octet_length(NEW.content),
                content_preview = substr(NEW.content, 1, 240)
            WHERE id = NEW.id;
        END;
        ",
    )?;
    conn.execute_batch(
        "
        CREATE INDEX IF NOT EXISTS idx_todos_cloud_id
            ON todos(user_id, cloud_id) WHERE cloud_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_drafts_cloud_id
            ON drafts(user_id, cloud_id) WHERE cloud_id IS NOT NULL;
        ",
    )?;

    migrate_scrollable_workspace_layouts(conn)?;
    migrate_ungrouped_terminals_into_tabs(conn)?;
    delete_empty_auto_tabs(conn)?;
    orchestrations::init_schema(conn)?;
    bot_items::init_schema(conn)?;
    local_task_refs::init_schema(conn)?;
    terminal_bots::init_schema(conn)?;
    bot_skills::init_schema(conn)?;
    bot_asks::init_schema(conn)?;
    bot_consult::init_schema(conn)?;
    bot_item_progress::init_schema(conn)?;
    bot_item_cloud::init_schema(conn)?;
    cloud_cache::init_schema(conn)?;
    bot_dossier::init_schema(conn)?;
    botfather::init_schema(conn)?;
    bot_learning::init_schema(conn)?;
    bot_improvements::init_schema(conn)?;
    bot_messages::init_schema(conn)?;
    bot_groups::init_schema(conn)?;
    bot_previews::init_schema(conn)?;
    bot_routines::init_schema(conn)?;
    failure_taxonomy::init_schema(conn)?;
    action_approvals::init_schema(conn)?;
    side_chats::init_schema(conn)?;
    bot_shares::init_schema(conn)?;
    prompt_queue::init_schema(conn)?;
    space_coordinator::init_schema(conn)?;
    embed_sessions::init_schema(conn)?;
    todo_items::init_schema(conn)?;
    todo_cloud::init_schema(conn)?;
    // After the tables whose numbers it gives ids
    task_ids::init_schema(conn)?;

    // Startup recovery: mark all machines offline
    conn.execute("UPDATE machines SET status = 'offline'", [])?;

    Ok(())
}

/// Rebuild a pre-0.37.0 `todos` table (which had `position REAL NOT NULL` and
/// lacked `due_date`, `priority`, `tags`, `project_group`, `space_id`, `draft_id`,
/// `source_terminal_id`) into the 0.37.0 schema while preserving existing rows.
fn migrate_legacy_todos_table(conn: &Connection) -> Result<(), rusqlite::Error> {
    let mut stmt = conn.prepare("PRAGMA table_info(todos)")?;
    let cols: Vec<String> = stmt
        .query_map([], |row| row.get::<_, String>(1))?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt);

    // Table doesn't exist yet, or already has the 0.37.0 schema.
    if cols.is_empty()
        || (cols.iter().any(|c| c == "due_date") && !cols.iter().any(|c| c == "position"))
    {
        return Ok(());
    }

    let has_cwd = cols.iter().any(|c| c == "cwd");
    let has_terminal_id = cols.iter().any(|c| c == "terminal_id");
    let has_completed_at = cols.iter().any(|c| c == "completed_at");

    let project_group_expr = if has_cwd {
        "COALESCE(NULLIF(cwd, ''), '~')"
    } else {
        "'~'"
    };
    let source_terminal_expr = if has_terminal_id {
        "terminal_id"
    } else {
        "NULL"
    };
    let completed_at_expr = if has_completed_at {
        "completed_at"
    } else {
        "NULL"
    };

    let copy_sql = format!(
        "INSERT OR IGNORE INTO todos (
            id, user_id, title, notes, status, priority, due_date, tags,
            project_group, space_id, draft_id, source_terminal_id,
            completed_at, created_at, updated_at
        )
        SELECT
            id,
            user_id,
            title,
            COALESCE(notes, ''),
            CASE WHEN status IN ('open', 'done') THEN status ELSE 'open' END,
            0,
            NULL,
            '[]',
            {project_group_expr},
            NULL,
            NULL,
            {source_terminal_expr},
            {completed_at_expr},
            created_at,
            updated_at
        FROM todos_legacy_v1;"
    );

    let batch = format!(
        "BEGIN IMMEDIATE;
        ALTER TABLE todos RENAME TO todos_legacy_v1;
        CREATE TABLE todos (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            notes TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'open',
            priority INTEGER NOT NULL DEFAULT 0,
            due_date TEXT,
            tags TEXT NOT NULL DEFAULT '[]',
            project_group TEXT NOT NULL DEFAULT '~',
            space_id TEXT,
            draft_id TEXT,
            source_terminal_id TEXT,
            completed_at INTEGER,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        {copy_sql}
        DROP TABLE todos_legacy_v1;
        COMMIT;"
    );
    if let Err(err) = conn.execute_batch(&batch) {
        let _ = conn.execute_batch("ROLLBACK;");
        return Err(err);
    }
    tracing::info!("Migrated legacy todos table to 0.37.0 schema");
    Ok(())
}

/// Terminals created before the hub gave every terminal a tab carry no
/// workspace_group_id, and clients rendered them in a derived "cwd:<path>"
/// tab. Those derived tabs have no sort_order and always sort after the real
/// ones, so a newly created tab shows up to their left. Give each pre-existing
/// cwd bucket a real workspace_groups row — carrying its saved pane layout
/// over — so the strip is one ordered list. Idempotent: once every active
/// terminal has a tab the query returns nothing.
fn migrate_ungrouped_terminals_into_tabs(conn: &Connection) -> rusqlite::Result<()> {
    let ungrouped: Vec<(String, String, String, String)> = {
        let mut statement = conn.prepare(
            "SELECT t.id, t.cwd, t.machine_id, m.user_id
             FROM terminal_sessions t
             JOIN machines m ON m.id = t.machine_id
             WHERE t.destroyed_at IS NULL AND t.workspace_group_id IS NULL
             ORDER BY t.created_at ASC, t.rowid ASC",
        )?;
        let rows = statement.query_map([], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };

    // One tab per (owner, machine, cwd) bucket — exactly the tabs the clients
    // used to derive, so the strip looks unchanged apart from being ordered.
    let mut group_ids: HashMap<(String, String, String), String> = HashMap::new();
    for (terminal_id, cwd, machine_id, user_id) in ungrouped {
        let bucket = (user_id.clone(), machine_id.clone(), cwd.clone());
        let group_id = match group_ids.get(&bucket) {
            Some(group_id) => group_id.clone(),
            None => {
                let sort_order = workspace_groups::next_sort_order(conn, &user_id, &machine_id)?;
                let group_id = uuid::Uuid::new_v4().to_string();
                workspace_groups::create_auto_workspace_group(
                    conn,
                    &group_id,
                    &user_id,
                    &machine_id,
                    &workspace_groups::workspace_group_name_from_cwd(&cwd),
                    sort_order,
                )?;
                conn.execute(
                    "UPDATE workspace_layouts SET group_key = ?1
                     WHERE user_id = ?2 AND machine_id = ?3 AND group_key = ?4",
                    params![group_id, user_id, machine_id, format!("cwd:{cwd}")],
                )?;
                group_ids.insert(bucket, group_id.clone());
                group_id
            }
        };
        conn.execute(
            "UPDATE terminal_sessions SET workspace_group_id = ?1 WHERE id = ?2",
            params![group_id, terminal_id],
        )?;
    }

    Ok(())
}

/// Tabs the hub opened for a terminal disappear with their last pane. A hub
/// that went down between the two loses that chance, so the leftovers go at
/// startup — a tab the user created or renamed is never touched.
fn delete_empty_auto_tabs(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute(
        "DELETE FROM workspace_groups
         WHERE auto_created = 1
           AND NOT EXISTS (
               SELECT 1 FROM terminal_sessions
               WHERE workspace_group_id = workspace_groups.id
                 AND destroyed_at IS NULL
           )",
        [],
    )?;
    Ok(())
}

#[derive(Deserialize)]
struct LegacyScrollableLayout {
    columns: Vec<LegacyScrollableColumn>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LegacyScrollableColumn {
    terminal_id: String,
}

fn migrate_scrollable_workspace_layouts(conn: &Connection) -> rusqlite::Result<()> {
    if !column_exists(conn, "workspace_layouts", "layout_mode")?
        || !column_exists(conn, "workspace_layouts", "aux_json")?
    {
        return Ok(());
    }

    let legacy_rows = {
        let mut statement = conn.prepare(
            "SELECT rowid, aux_json FROM workspace_layouts WHERE layout_mode = 'scrollable'",
        )?;
        let rows = statement.query_map([], |row| {
            Ok((row.get::<_, i64>(0)?, row.get::<_, Option<String>>(1)?))
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };

    for (row_id, aux_json) in legacy_rows {
        let Some(layout) = aux_json
            .as_deref()
            .and_then(|json| serde_json::from_str::<LegacyScrollableLayout>(json).ok())
        else {
            continue;
        };
        let terminal_ids = layout
            .columns
            .into_iter()
            .map(|column| column.terminal_id)
            .collect::<Vec<_>>();
        let root_json = serde_json::to_string(&split_tree_from_terminal_ids(&terminal_ids))
            .expect("workspace split trees are serializable");
        conn.execute(
            "UPDATE workspace_layouts SET root_json = ?1 WHERE rowid = ?2",
            rusqlite::params![root_json, row_id],
        )?;
    }

    conn.execute(
        "UPDATE workspace_layouts SET layout_mode = NULL, aux_json = NULL",
        [],
    )?;
    Ok(())
}

fn split_tree_from_terminal_ids(terminal_ids: &[String]) -> Option<WorkspaceLayoutNode> {
    match terminal_ids {
        [] => None,
        [terminal_id] => Some(WorkspaceLayoutNode::Leaf {
            terminal_id: terminal_id.clone(),
        }),
        [terminal_id, remaining @ ..] => Some(WorkspaceLayoutNode::Split {
            direction: WorkspaceSplitDirection::Horizontal,
            ratio: 0.5,
            first: Box::new(WorkspaceLayoutNode::Leaf {
                terminal_id: terminal_id.clone(),
            }),
            second: Box::new(
                split_tree_from_terminal_ids(remaining)
                    .expect("a non-empty remainder produces a split tree"),
            ),
        }),
    }
}

fn column_exists(conn: &Connection, table: &str, column: &str) -> rusqlite::Result<bool> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let rows = stmt.query_map([], |row| row.get::<_, String>(1))?;
    for name in rows {
        if name? == column {
            return Ok(true);
        }
    }
    Ok(false)
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64
}

#[cfg(test)]
mod tests {
    use super::*;

    fn migrated_db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();
        users::create_user(&conn, "user-a", "test", "user-a", "User A", None, "admin").unwrap();
        machines::ensure_machine_for_user(
            &conn,
            "machine-a",
            "user-a",
            "Machine A",
            Some("linux"),
            Some("/tmp"),
        )
        .unwrap();
        conn
    }

    #[test]
    fn terminal_opener_columns_are_added_to_an_existing_table() {
        let conn = Connection::open_in_memory().unwrap();
        // terminal_sessions as hubs created it before openers were recorded.
        conn.execute_batch(
            "CREATE TABLE terminal_sessions (
                id TEXT PRIMARY KEY,
                machine_id TEXT NOT NULL,
                title TEXT NOT NULL,
                title_source TEXT NOT NULL DEFAULT 'none',
                cwd TEXT NOT NULL,
                workspace_group_id TEXT,
                cols INTEGER NOT NULL,
                rows INTEGER NOT NULL,
                created_at INTEGER NOT NULL,
                destroyed_at INTEGER
            );",
        )
        .unwrap();

        init_db(&conn).unwrap();

        assert!(column_exists(&conn, "terminal_sessions", "opened_by_kind").unwrap());
        assert!(column_exists(&conn, "terminal_sessions", "opened_by_label").unwrap());
        // Running it again is a no-op.
        init_db(&conn).unwrap();
    }

    #[test]
    fn terminal_opener_round_trips_and_defaults_to_none() {
        use offdesk_protocol::{TerminalOpener, TerminalOpenerKind};

        let conn = migrated_db();
        terminal_sessions::insert(&conn, "by-cli", "machine-a", "claude", "/repo", 80, 24).unwrap();
        terminal_sessions::insert(&conn, "by-app", "machine-a", "bash", "/repo", 80, 24).unwrap();
        let opener = TerminalOpener {
            kind: TerminalOpenerKind::Cli,
            label: Some("ci-bot".to_string()),
        };
        terminal_sessions::set_opened_by(&conn, "by-cli", &opener).unwrap();

        let rows = terminal_sessions::find_all_active(&conn).unwrap();
        let opener_of = |id: &str| {
            terminal_sessions::opener_from_row(rows.iter().find(|row| row.id == id).unwrap())
        };
        assert_eq!(opener_of("by-cli"), Some(opener));
        assert_eq!(opener_of("by-app"), None);

        // A later machine report (insert's upsert) keeps the opener.
        terminal_sessions::insert(&conn, "by-cli", "machine-a", "claude", "/repo2", 100, 30)
            .unwrap();
        let rows = terminal_sessions::find_active_by_machine(&conn, "machine-a").unwrap();
        let row = rows.iter().find(|row| row.id == "by-cli").unwrap();
        assert_eq!(row.opened_by_kind.as_deref(), Some("cli"));
        assert_eq!(row.opened_by_label.as_deref(), Some("ci-bot"));
    }

    #[test]
    fn migration_gives_every_live_terminal_a_tab_of_its_cwd() {
        let conn = migrated_db();
        terminal_sessions::insert(&conn, "t1", "machine-a", "T1", "/work/repo", 80, 24).unwrap();
        terminal_sessions::insert(&conn, "t2", "machine-a", "T2", "/work/repo", 80, 24).unwrap();
        terminal_sessions::insert(&conn, "t3", "machine-a", "T3", "/work/other", 80, 24).unwrap();
        terminal_sessions::insert(&conn, "t4", "machine-a", "T4", "/work/gone", 80, 24).unwrap();
        terminal_sessions::mark_destroyed(&conn, "t4").unwrap();
        conn.execute(
            "INSERT INTO workspace_layouts (user_id, machine_id, group_key, root_json, updated_at)
             VALUES ('user-a', 'machine-a', 'cwd:/work/repo', '{}', 1)",
            [],
        )
        .unwrap();

        migrate_ungrouped_terminals_into_tabs(&conn).unwrap();

        let groups =
            workspace_groups::find_workspace_groups_by_machine(&conn, "user-a", "machine-a")
                .unwrap();
        assert_eq!(
            groups.iter().map(|g| g.name.as_str()).collect::<Vec<_>>(),
            vec!["repo", "other"],
            "one tab per cwd bucket, destroyed terminals ignored"
        );
        let repo_group = &groups[0];

        let sessions = terminal_sessions::find_active_by_machine(&conn, "machine-a").unwrap();
        let tab_of = |id: &str| {
            sessions
                .iter()
                .find(|row| row.id == id)
                .unwrap()
                .workspace_group_id
                .clone()
        };
        assert_eq!(tab_of("t1"), Some(repo_group.id.clone()));
        assert_eq!(tab_of("t2"), Some(repo_group.id.clone()));
        assert_eq!(tab_of("t3"), Some(groups[1].id.clone()));

        let layout_key: String = conn
            .query_row(
                "SELECT group_key FROM workspace_layouts WHERE machine_id = 'machine-a'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(
            layout_key, repo_group.id,
            "the derived tab's saved pane layout follows it into the real tab"
        );

        migrate_ungrouped_terminals_into_tabs(&conn).unwrap();
        assert_eq!(
            workspace_groups::find_workspace_groups_by_machine(&conn, "user-a", "machine-a")
                .unwrap()
                .len(),
            2,
            "rerunning the migration creates nothing"
        );
    }

    #[test]
    fn migrated_tabs_append_after_existing_ones() {
        let conn = migrated_db();
        workspace_groups::create_workspace_group(
            &conn,
            "group-a",
            "user-a",
            "machine-a",
            "tab 1",
            3,
        )
        .unwrap();
        terminal_sessions::insert(&conn, "t1", "machine-a", "T1", "/work/repo", 80, 24).unwrap();

        migrate_ungrouped_terminals_into_tabs(&conn).unwrap();

        let groups =
            workspace_groups::find_workspace_groups_by_machine(&conn, "user-a", "machine-a")
                .unwrap();
        assert_eq!(groups.len(), 2);
        assert_eq!(groups[1].name, "repo");
        assert_eq!(groups[1].sort_order, 4);
    }

    #[test]
    fn migrates_legacy_todos_table_without_losing_rows_or_breaking_inserts() {
        let conn = migrated_db();
        // Replace `todos` with the exact pre-0.37.0 production schema (including
        // `position REAL NOT NULL` and no `due_date`/`priority`/`tags`/`space_id`).
        conn.execute_batch(
            "DROP TABLE todos;
             CREATE TABLE todos (
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                id TEXT NOT NULL,
                title TEXT NOT NULL,
                notes TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'open',
                position REAL NOT NULL,
                machine_id TEXT REFERENCES machines(id) ON DELETE SET NULL,
                cwd TEXT,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                completed_at INTEGER,
                agent TEXT,
                terminal_id TEXT,
                progress_json TEXT,
                PRIMARY KEY (user_id, id)
             );
             CREATE INDEX idx_todos_user_position ON todos(user_id, position);
             INSERT INTO todos (user_id, id, title, notes, status, position, cwd, created_at, updated_at, terminal_id)
             VALUES ('user-a', 'legacy-1', 'Legacy task', 'old notes', 'open', 1.0, '/projects/webmux', 1000, 2000, 'term-9');",
        )
        .unwrap();

        // Re-running init_db must migrate cleanly and create the new indexes.
        init_db(&conn).unwrap();
        // Idempotent on second run.
        init_db(&conn).unwrap();

        let migrated = todos::get_todo(&conn, "user-a", "legacy-1")
            .unwrap()
            .expect("legacy row preserved");
        assert_eq!(migrated.title, "Legacy task");
        assert_eq!(migrated.notes, "old notes");
        assert_eq!(migrated.project_group, "/projects/webmux");
        assert_eq!(migrated.source_terminal_id.as_deref(), Some("term-9"));

        // Creating a new 0.37.0 todo must succeed without NOT NULL constraint on `position`.
        let tags = vec!["ops".to_string()];
        let created = todos::create_todo(
            &conn,
            "user-a",
            todos::NewTodo {
                title: "New 0.37 todo",
                notes: "",
                priority: 1,
                due_date: Some("2026-12-05"),
                tags: &tags,
                project_group: "",
                space_id: None,
                draft_id: None,
                source_terminal_id: None,
            },
        )
        .unwrap();
        assert_eq!(created.title, "New 0.37 todo");
    }

    #[test]
    fn create_pool_applies_high_throughput_pragmas_and_pool_size() {
        let dir =
            std::env::temp_dir().join(format!("offdesk-hub-pool-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("hub.db");
        let pool = create_pool(db_path.to_str().unwrap()).unwrap();
        assert_eq!(pool.max_size(), 16);

        let conn = pool.get().unwrap();
        let cache_size: i64 = conn
            .query_row("PRAGMA cache_size;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(cache_size, -64000);
        let mmap_size: i64 = conn
            .query_row("PRAGMA mmap_size;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(mmap_size, 268_435_456);
        let journal_mode: String = conn
            .query_row("PRAGMA journal_mode;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(journal_mode.to_ascii_lowercase(), "wal");

        drop(conn);
        drop(pool);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn sqlite_sync_pragma_defaults_to_normal_and_supports_full() {
        assert_eq!(sqlite_synchronous_pragma(None), "NORMAL");
        assert_eq!(sqlite_synchronous_pragma(Some("")), "NORMAL");
        assert_eq!(sqlite_synchronous_pragma(Some("NORMAL")), "NORMAL");
        assert_eq!(sqlite_synchronous_pragma(Some("OFF")), "NORMAL");
        assert_eq!(sqlite_synchronous_pragma(Some("FULL")), "FULL");
        assert_eq!(sqlite_synchronous_pragma(Some(" full ")), "FULL");

        let dir =
            std::env::temp_dir().join(format!("offdesk-hub-sync-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("hub.db");

        // SQLite PRAGMA synchronous integer values: 1 = NORMAL, 2 = FULL.
        let pool_normal = create_pool_with_sync(db_path.to_str().unwrap(), "NORMAL").unwrap();
        let sync_normal: i64 = pool_normal
            .get()
            .unwrap()
            .query_row("PRAGMA synchronous;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(sync_normal, 1);
        drop(pool_normal);

        let pool_full = create_pool_with_sync(db_path.to_str().unwrap(), "FULL").unwrap();
        let sync_full: i64 = pool_full
            .get()
            .unwrap()
            .query_row("PRAGMA synchronous;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(sync_full, 2);
        drop(pool_full);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
