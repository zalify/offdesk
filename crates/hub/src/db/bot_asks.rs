//! Asks: a structured question a terminal Bot puts to the owner (`offdesk ask`).
//!
//! Decision: a new `bot_asks` table, NOT an extension of `agent_run_requests`.
//! Run requests belong to one agent process's life and are built around that:
//! (1) they are resolved when the run ends (`agent_runs::set_status`) and by every
//! Working/Idle hook signal (`on_agent_signal`), but an ask must outlive the agent
//! restarting and stay open while the Bot keeps working (`offdesk ask` returns at
//! once); (2) a run has one open request, and a new one supersedes it, while a Bot may
//! have several open asks (one per item); (3) the run has no row at all while no agent
//! runs in the terminal, and inventing runs for asks would pollute Blocked/Idle
//! handling and prompt-queue pausing on open requests; (4) answering a request types
//! keys through the controller lease, while a Bot ask's answer is delivered by a hub
//! loop that must not need the lease. What is shared with run requests is the *card*:
//! Needs-you shows both as the same question card (`prompt` + `options` +
//! `recommended`; `NeedsYouKind::BotAsk` vs `RunRequest`), and answers go through the
//! one `POST /api/needs-you/reply`.
//!
//! Lifecycle: `open` -> `answered` | `skipped` | `superseded`. Answering or skipping
//! starts a delivery (`pending`), which `bot_ask_delivery` types into the Bot's terminal
//! at most once: `pending | held_typing | held_no_agent | held_confirmation | sending ->
//! delivered | failed`.

use std::collections::HashSet;

use offdesk_protocol::AgentQuestionOption;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::json;

use super::bot_text::{check_len, clean_plain, clean_text};
use super::bot_work_items::{append_event, find_item};
use super::now_ms;
use super::terminal_bots::{get_bot, Actor, BotError, SpaceScope};

pub const MAX_QUESTION: usize = 300;
pub const MAX_OPTION: usize = 80;
pub const MAX_OPTIONS: usize = 6;
pub const MAX_SECRET_NAME: usize = 120;
pub const MAX_SECRET_HINT: usize = 300;
pub const MAX_SECRET_URL: usize = 500;
pub const MAX_SECRET_ENV_VAR: usize = 120;
pub const MAX_SECRET_PROJECT_GROUP: usize = 80;
pub const MAX_SECRET_USERNAME: usize = 120;
/// A free-text answer. With the question (300) and the sentence around them the typed
/// line stays under the 2000 characters the node accepts.
pub const MAX_ANSWER: usize = 1000;
/// One Bot may have this many asks open at once; more is a runaway.
pub const MAX_OPEN_ASKS_PER_BOT: i64 = 20;
/// An answer that still hasn't been typed in after this long is given up (`failed`,
/// still visible in Needs-you).
pub const DELIVERY_GIVE_UP_MS: i64 = 24 * 3_600_000;
/// A claimed delivery that never finished (hub crashed mid-send) is `failed` rather
/// than re-sent, to keep the at-most-once promise.
pub const SENDING_STALE_MS: i64 = 60_000;

/// Delivery states that may still be retried.
pub const RETRYABLE: &[&str] = &["pending", "held_typing", "held_no_agent", "held_confirmation", "held_waking"];

fn retryable_list() -> String {
    RETRYABLE.iter().map(|s| format!("'{s}'")).collect::<Vec<_>>().join(", ")
}

pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS bot_asks (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            space_id TEXT, -- NULL = Default Space
            bot_id TEXT NOT NULL REFERENCES terminal_bots(id) ON DELETE CASCADE,
            terminal_id TEXT NOT NULL,
            item_id TEXT REFERENCES bot_work_items(id) ON DELETE SET NULL,
            question TEXT NOT NULL,
            options_json TEXT NOT NULL DEFAULT '[]',
            recommended TEXT, -- an option id
            allow_free_text INTEGER NOT NULL DEFAULT 1,
            status TEXT NOT NULL DEFAULT 'open', -- open|answered|skipped|superseded
            answer_option_id TEXT,
            answer_text TEXT,
            answered_by_device TEXT,
            answered_at INTEGER,
            delivery_status TEXT, -- NULL until answered/skipped
            delivery_updated_at INTEGER,
            delivered_at INTEGER,
            created_at INTEGER NOT NULL,
            secret_spec_json TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_bot_asks_open
            ON bot_asks(user_id, space_id, created_at) WHERE status = 'open';
        CREATE INDEX IF NOT EXISTS idx_bot_asks_delivery
            ON bot_asks(delivery_status, answered_at)
            WHERE delivery_status IS NOT NULL AND delivery_status != 'delivered';
        CREATE INDEX IF NOT EXISTS idx_bot_asks_item ON bot_asks(item_id, status);
        ",
    )?;
    if !super::column_exists(conn, "bot_asks", "secret_spec_json")? {
        conn.execute("ALTER TABLE bot_asks ADD COLUMN secret_spec_json TEXT", [])?;
    }
    Ok(())
}

fn default_secret_category() -> String {
    "api_key".to_string()
}

/// Specification for an encrypted secret request attached to a `bot_ask`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct BotAskSecretSpec {
    pub name: String,
    #[serde(default = "default_secret_category")]
    pub category: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub env_var: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_group: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    #[serde(default)]
    pub require_username: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
}

/// Sanitize an optional environment variable name to trimmed ASCII `[A-Z0-9_]`.
pub fn sanitize_env_var(raw: &str) -> Option<String> {
    let cleaned = clean_plain(raw);
    let trimmed = cleaned.trim().trim_start_matches('$');
    let out: String = trimmed
        .to_ascii_uppercase()
        .chars()
        .filter(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || *c == '_')
        .collect();
    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

/// Validate and normalize a `BotAskSecretSpec`.
pub fn validate_secret_spec(spec: &BotAskSecretSpec) -> Result<BotAskSecretSpec, BotError> {
    let name = clean_plain(&spec.name);
    if name.is_empty() {
        return Err(BotError::Invalid("secret_spec.name must not be empty".into()));
    }
    check_len("secret_spec.name", &name, MAX_SECRET_NAME).map_err(BotError::Invalid)?;

    let category = {
        let raw = clean_plain(&spec.category).to_ascii_lowercase();
        if raw.is_empty() {
            default_secret_category()
        } else {
            check_len("secret_spec.category", &raw, 40).map_err(BotError::Invalid)?;
            if !raw
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
            {
                return Err(BotError::Invalid("secret_spec.category contains invalid characters".into()));
            }
            raw
        }
    };

    let env_var = match spec.env_var.as_deref() {
        None => None,
        Some(raw) => match sanitize_env_var(raw) {
            None => None,
            Some(ev) => {
                check_len("secret_spec.env_var", &ev, MAX_SECRET_ENV_VAR).map_err(BotError::Invalid)?;
                Some(ev)
            }
        },
    };

    let project_group = match spec.project_group.as_deref().map(clean_plain).filter(|s| !s.is_empty()) {
        None => None,
        Some(pg) => {
            check_len("secret_spec.project_group", &pg, MAX_SECRET_PROJECT_GROUP)
                .map_err(BotError::Invalid)?;
            Some(pg)
        }
    };

    let username = match spec.username.as_deref().map(clean_plain).filter(|s| !s.is_empty()) {
        None => None,
        Some(u) => {
            check_len("secret_spec.username", &u, MAX_SECRET_USERNAME).map_err(BotError::Invalid)?;
            Some(u)
        }
    };

    let url = match spec.url.as_deref().map(clean_plain).filter(|s| !s.is_empty()) {
        None => None,
        Some(u) => {
            check_len("secret_spec.url", &u, MAX_SECRET_URL).map_err(BotError::Invalid)?;
            let lower = u.to_ascii_lowercase();
            let valid_scheme = (lower.starts_with("http://") && u.len() > "http://".len())
                || (lower.starts_with("https://") && u.len() > "https://".len());
            if !valid_scheme || u.chars().any(char::is_whitespace) {
                return Err(BotError::Invalid(
                    "secret_spec.url must be a valid http:// or https:// URL".into(),
                ));
            }
            Some(u)
        }
    };

    let hint = match spec.hint.as_deref().map(|h| clean_text(h, false)).filter(|s| !s.is_empty()) {
        None => None,
        Some(h) => {
            check_len("secret_spec.hint", &h, MAX_SECRET_HINT).map_err(BotError::Invalid)?;
            Some(h)
        }
    };

    Ok(BotAskSecretSpec {
        name,
        category,
        env_var,
        project_group,
        username,
        require_username: spec.require_username,
        url,
        hint,
    })
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct BotAskRow {
    pub id: String,
    pub user_id: String,
    /// `None` is the Default Space.
    pub space_id: Option<String>,
    pub bot_id: String,
    pub bot_name: String,
    pub terminal_id: String,
    pub item_id: Option<String>,
    pub item_number: Option<i64>,
    /// What the item is called (`WorkItemRow::task_ref`).
    pub item_ref: Option<String>,
    pub question: String,
    pub options: Vec<AgentQuestionOption>,
    /// An option id.
    pub recommended: Option<String>,
    pub allow_free_text: bool,
    pub status: String,
    pub answer_option_id: Option<String>,
    pub answer_text: Option<String>,
    pub answered_by_device: Option<String>,
    pub answered_at: Option<i64>,
    pub delivery_status: Option<String>,
    pub delivered_at: Option<i64>,
    pub created_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub secret_spec: Option<BotAskSecretSpec>,
}

const COLUMNS: &str = concat!("a.id, a.user_id, a.space_id, a.bot_id, \
     (SELECT name FROM terminal_bots b WHERE b.id = a.bot_id), a.terminal_id, a.item_id, \
     (SELECT number FROM bot_work_items i WHERE i.id = a.item_id), a.question, a.options_json, \
     a.recommended, a.allow_free_text, a.status, a.answer_option_id, a.answer_text, \
     a.answered_by_device, a.answered_at, a.delivery_status, a.delivered_at, a.created_at, \
     (SELECT ", super::bot_work_items::item_ref_sql!("i"), " FROM bot_work_items i WHERE i.id = a.item_id), \
     a.secret_spec_json");

fn ask_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<BotAskRow> {
    let options: String = row.get(9)?;
    let secret_spec_json: Option<String> = row.get(21)?;
    let secret_spec = secret_spec_json
        .as_deref()
        .and_then(|raw| serde_json::from_str::<BotAskSecretSpec>(raw).ok());
    Ok(BotAskRow {
        id: row.get(0)?,
        user_id: row.get(1)?,
        space_id: row.get(2)?,
        bot_id: row.get(3)?,
        bot_name: row.get::<_, Option<String>>(4)?.unwrap_or_default(),
        terminal_id: row.get(5)?,
        item_id: row.get(6)?,
        item_number: row.get(7)?,
        question: row.get(8)?,
        options: serde_json::from_str(&options).unwrap_or_default(),
        recommended: row.get(10)?,
        allow_free_text: row.get(11)?,
        status: row.get(12)?,
        answer_option_id: row.get(13)?,
        answer_text: row.get(14)?,
        answered_by_device: row.get(15)?,
        answered_at: row.get(16)?,
        delivery_status: row.get(17)?,
        delivered_at: row.get(18)?,
        created_at: row.get(19)?,
        item_ref: row.get(20)?,
        secret_spec,
    })
}

pub fn find_ask(conn: &Connection, user_id: &str, id: &str) -> rusqlite::Result<Option<BotAskRow>> {
    conn.query_row(
        &format!("SELECT {COLUMNS} FROM bot_asks a WHERE a.id = ?1 AND a.user_id = ?2"),
        params![id, user_id],
        ask_row,
    )
    .optional()
}

/// Asks of a user, newest first. `status` filters (`open`, `answered`, `skipped`,
/// `superseded`); a named Space must be the user's.
pub fn list_asks(
    conn: &Connection,
    user_id: &str,
    scope: SpaceScope<'_>,
    status: Option<&str>,
    limit: i64,
) -> Result<Vec<BotAskRow>, BotError> {
    scope.verify(conn, user_id)?;
    if let Some(s) = status {
        if !matches!(s, "open" | "answered" | "skipped" | "superseded") {
            return Err(BotError::Invalid(format!("invalid status '{s}'")));
        }
    }
    let (space_id, unscoped) = scope.sql_params();
    let mut stmt = conn.prepare(&format!(
        "SELECT {COLUMNS} FROM bot_asks a
         WHERE a.user_id = ?1 AND (?2 IS NULL OR a.space_id = ?2) AND (?3 = 0 OR a.space_id IS NULL)
           AND (?4 IS NULL OR a.status = ?4)
         ORDER BY a.created_at DESC, a.rowid DESC LIMIT ?5"
    ))?;
    let rows = stmt.query_map(params![user_id, space_id, unscoped, status, limit], ask_row)?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// Answered or skipped asks the Bot has not been told about for a reason the owner can
/// act on (no agent in its terminal, or given up). They stay in Needs-you.
pub fn list_stuck_deliveries(
    conn: &Connection,
    user_id: &str,
    scope: SpaceScope<'_>,
) -> Result<Vec<BotAskRow>, BotError> {
    scope.verify(conn, user_id)?;
    let (space_id, unscoped) = scope.sql_params();
    let mut stmt = conn.prepare(&format!(
        "SELECT {COLUMNS} FROM bot_asks a
         WHERE a.user_id = ?1 AND (?2 IS NULL OR a.space_id = ?2) AND (?3 = 0 OR a.space_id IS NULL)
           AND a.delivery_status IN ('held_no_agent', 'failed')
           AND NOT EXISTS (SELECT 1 FROM terminal_bots b WHERE b.id = a.bot_id AND b.archived_at IS NOT NULL)
         ORDER BY a.answered_at ASC"
    ))?;
    let rows = stmt.query_map(params![user_id, space_id, unscoped], ask_row)?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// Ledger item ids with an open ask (their Needs-you card is the ask itself).
pub fn open_ask_item_ids(conn: &Connection, user_id: &str) -> rusqlite::Result<HashSet<String>> {
    let mut stmt = conn.prepare(
        "SELECT item_id FROM bot_asks WHERE user_id = ?1 AND status = 'open' AND item_id IS NOT NULL",
    )?;
    let ids = stmt.query_map(params![user_id], |r| r.get::<_, String>(0))?;
    ids.collect()
}

/// Whether an item has an open ask (a Bot may not move it out of `needs_you` meanwhile).
pub fn item_has_open_ask(conn: &Connection, item_id: &str) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM bot_asks WHERE item_id = ?1 AND status = 'open')",
        params![item_id],
        |r| r.get(0),
    )
}

// --- create ------------------------------------------------------------------------------

pub struct NewAsk<'a> {
    pub question: &'a str,
    pub options: &'a [String],
    /// Must be one of `options` (by text), or an option id.
    pub recommended: Option<&'a str>,
    pub allow_free_text: bool,
    /// Ledger item number or id; must be this Bot's.
    pub item: Option<&'a str>,
    /// The conversation the Bot asks from (its `X-Offdesk-Terminal-Id`): the card shows
    /// there and the answer is typed there. One of the Bot's own conversations; otherwise,
    /// or when absent, the Bot's first terminal.
    pub terminal: Option<&'a str>,
    /// Optional encrypted secret request spec (`offdesk vault request`). When present,
    /// `options` may be empty.
    pub secret_spec: Option<&'a BotAskSecretSpec>,
}

/// Validate and clean the question and options. Returns `(question, options, recommended id)`.
pub fn validate_ask(
    question: &str,
    options: &[String],
    recommended: Option<&str>,
) -> Result<(String, Vec<AgentQuestionOption>, Option<String>), BotError> {
    validate_ask_with_options(question, options, recommended, false)
}

fn validate_ask_with_options(
    question: &str,
    options: &[String],
    recommended: Option<&str>,
    allow_empty_options: bool,
) -> Result<(String, Vec<AgentQuestionOption>, Option<String>), BotError> {
    let question = clean_text(question, false);
    if question.is_empty() {
        return Err(BotError::Invalid("question must not be empty".into()));
    }
    check_len("question", &question, MAX_QUESTION).map_err(BotError::Invalid)?;
    if allow_empty_options && options.is_empty() {
        if recommended.map(clean_plain).is_some_and(|r| !r.is_empty()) {
            return Err(BotError::Invalid("recommended must be one of the options".into()));
        }
        return Ok((question, Vec::new(), None));
    }
    if options.is_empty() || options.len() > MAX_OPTIONS {
        return Err(BotError::Invalid(format!("an ask needs 1 to {MAX_OPTIONS} options")));
    }
    let mut cleaned: Vec<AgentQuestionOption> = Vec::with_capacity(options.len());
    for (i, raw) in options.iter().enumerate() {
        let label = clean_text(raw, false);
        if label.is_empty() {
            return Err(BotError::Invalid("an option must not be empty".into()));
        }
        check_len("option", &label, MAX_OPTION).map_err(BotError::Invalid)?;
        if cleaned.iter().any(|o| o.label == label) {
            return Err(BotError::Invalid(format!("duplicate option '{label}'")));
        }
        cleaned.push(AgentQuestionOption { id: (i + 1).to_string(), label, detail: None });
    }
    let recommended = match recommended.map(clean_plain).filter(|r| !r.is_empty()) {
        None => None,
        Some(r) => {
            let hit = cleaned.iter().find(|o| o.label == r).or_else(|| cleaned.iter().find(|o| o.id == r));
            match hit {
                Some(o) => Some(o.id.clone()),
                None => return Err(BotError::Invalid("recommended must be one of the options".into())),
            }
        }
    };
    Ok((question, cleaned, recommended))
}

/// A Bot asks the owner. Only a Bot may (the owner has the UI). With an item, that item
/// becomes `needs_you` (event `asked`); an open ask with the same question for it is
/// superseded (asked again), while different questions about one item all stay open.
pub fn create_ask(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    new: &NewAsk<'_>,
) -> Result<BotAskRow, BotError> {
    let bot_id = match actor {
        Actor::Bot(id) => id.as_str(),
        _ => return Err(BotError::Forbidden("only a bot can ask; use a Bot terminal".into())),
    };
    let bot = get_bot(conn, user_id, bot_id)?
        .filter(|b| b.archived_at.is_none())
        .ok_or_else(|| BotError::NotFound("bot not found".into()))?;
    let secret_spec = match new.secret_spec {
        Some(spec) => Some(validate_secret_spec(spec)?),
        None => None,
    };
    let (question, options, recommended) =
        validate_ask_with_options(new.question, new.options, new.recommended, secret_spec.is_some())?;
    let item = match new.item.map(str::trim).filter(|i| !i.is_empty()) {
        None => None,
        Some(key) => {
            let item = find_item(conn, user_id, key)?
                .ok_or_else(|| BotError::NotFound("item not found".into()))?;
            if item.bot_id != bot.id {
                return Err(BotError::Forbidden("that item belongs to another bot".into()));
            }
            if matches!(item.status.as_str(), "done" | "canceled") {
                return Err(BotError::Invalid("that item is closed; reopen it before asking".into()));
            }
            Some(item)
        }
    };
    // The conversation it asks from, when that is one of the Bot's own
    let fallback_terminal = if !bot.terminal_id.is_empty() {
        bot.terminal_id.as_str()
    } else {
        bot.structured_session_id.as_deref().unwrap_or("")
    };
    let terminal = new
        .terminal
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .filter(|t| {
            (!bot.terminal_id.is_empty() && *t == bot.terminal_id)
                || bot.structured_session_id.as_deref() == Some(*t)
                || conn
                    .query_row(
                        "SELECT 1 FROM terminal_bot_sessions WHERE bot_id = ?1 AND terminal_id = ?2",
                        params![bot.id, t],
                        |_| Ok(()),
                    )
                    .optional()
                    .ok()
                    .flatten()
                    .is_some()
        })
        .unwrap_or(fallback_terminal)
        .to_string();
    let tx = conn.unchecked_transaction()?;
    let now = now_ms();
    if let Some(item) = &item {
        tx.execute(
            "UPDATE bot_asks SET status = 'superseded'
             WHERE item_id = ?1 AND status = 'open' AND question = ?2",
            params![item.id, question],
        )?;
    } else {
        tx.execute(
            "UPDATE bot_asks SET status = 'superseded'
             WHERE bot_id = ?1 AND item_id IS NULL AND status = 'open' AND question = ?2",
            params![bot.id, question],
        )?;
    }
    let open: i64 = tx.query_row(
        "SELECT COUNT(*) FROM bot_asks WHERE bot_id = ?1 AND status = 'open'",
        params![bot.id],
        |r| r.get(0),
    )?;
    if open >= MAX_OPEN_ASKS_PER_BOT {
        return Err(BotError::Conflict(format!(
            "this bot already has {MAX_OPEN_ASKS_PER_BOT} open asks; wait for the owner"
        )));
    }
    let id = uuid::Uuid::new_v4().to_string();
    let secret_spec_json = secret_spec
        .as_ref()
        .map(|spec| serde_json::to_string(spec).unwrap_or_default());
    tx.execute(
        "INSERT INTO bot_asks
            (id, user_id, space_id, bot_id, terminal_id, item_id, question, options_json,
             recommended, allow_free_text, status, created_at, secret_spec_json)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'open', ?11, ?12)",
        params![
            id,
            user_id,
            bot.space_id,
            bot.id,
            terminal,
            item.as_ref().map(|i| i.id.as_str()),
            question,
            serde_json::to_string(&options).unwrap_or_else(|_| "[]".into()),
            recommended,
            new.allow_free_text,
            now,
            secret_spec_json
        ],
    )?;
    if let Some(item) = &item {
        tx.execute(
            "UPDATE bot_work_items SET status = 'needs_you', waiting_on = '', updated_at = ?1 WHERE id = ?2",
            params![now, item.id],
        )?;
        append_event(
            &tx,
            &item.id,
            "asked",
            actor,
            json!({ "ask_id": id, "question": question, "from": item.status }),
            now,
        )?;
    }
    tx.commit()?;
    find_ask(conn, user_id, &id)?.ok_or_else(|| BotError::NotFound("ask not found".into()))
}

// --- answer / skip -----------------------------------------------------------------------

/// How the owner answers: an option id, or free text (when the ask allows it).
#[derive(Default)]
pub struct AnswerInput<'a> {
    pub option_id: Option<&'a str>,
    pub text: Option<&'a str>,
}

/// Resolve an answer against the ask: `(option id, answer text)`. Pure, so it can be
/// unit tested. The owner's text keeps its content (no secret redaction: they may mean
/// to hand the agent a value) but loses control characters and newlines.
pub fn resolve_answer(
    ask: &BotAskRow,
    input: &AnswerInput<'_>,
) -> Result<(Option<String>, String), BotError> {
    let option_id = input.option_id.map(str::trim).filter(|s| !s.is_empty());
    let text = input.text.map(clean_plain).filter(|s| !s.is_empty());
    match (option_id, text) {
        (Some(_), Some(_)) => Err(BotError::Invalid("send either option_id or text, not both".into())),
        (Some(id), None) => {
            let option = ask
                .options
                .iter()
                .find(|o| o.id == id)
                .ok_or_else(|| BotError::Invalid("no such option".into()))?;
            Ok((Some(option.id.clone()), option.label.clone()))
        }
        (None, Some(text)) => {
            if !ask.allow_free_text {
                return Err(BotError::Invalid("this question takes one of its options, not free text".into()));
            }
            check_len("answer", &text, MAX_ANSWER).map_err(BotError::Invalid)?;
            Ok((None, text))
        }
        (None, None) => Err(BotError::Invalid("pick an option or write an answer".into())),
    }
}

fn require_owner(actor: &Actor) -> Result<(), BotError> {
    match actor {
        Actor::Owner => Ok(()),
        _ => Err(BotError::Forbidden("only the owner can answer or skip an ask".into())),
    }
}

fn load_open(conn: &Connection, user_id: &str, id: &str) -> Result<BotAskRow, BotError> {
    let ask = find_ask(conn, user_id, id)?.ok_or_else(|| BotError::NotFound("ask not found".into()))?;
    if ask.status != "open" {
        return Err(BotError::Conflict(format!("this ask was already closed ({})", ask.status)));
    }
    Ok(ask)
}

fn close_ask_in_tx(
    tx: &Connection,
    ask: &BotAskRow,
    new_status: &str,
    option_id: Option<&str>,
    answer_text: Option<&str>,
    device: Option<&str>,
) -> Result<(), BotError> {
    let now = now_ms();
    let changed = tx.execute(
        "UPDATE bot_asks
         SET status = ?1, answer_option_id = ?2, answer_text = ?3, answered_by_device = ?4,
             answered_at = ?5, delivery_status = 'pending', delivery_updated_at = ?5
         WHERE id = ?6 AND status = 'open'",
        params![new_status, option_id, answer_text, device, now, ask.id],
    )?;
    if changed == 0 {
        return Err(BotError::Conflict("this ask was already closed".into()));
    }
    if let Some(item_id) = &ask.item_id {
        let status: Option<String> = tx
            .query_row("SELECT status FROM bot_work_items WHERE id = ?1", params![item_id], |r| r.get(0))
            .optional()?;
        if let Some(status) = status {
            let kind = if new_status == "answered" { "answered" } else { "skipped" };
            let mut payload = json!({ "ask_id": ask.id, "question": ask.question });
            if new_status == "answered" {
                payload["answer"] = json!(answer_text);
            } else {
                payload["note"] = json!("owner skipped");
            }
            // Back to work once nothing else about it waits for the user
            let still_asking: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM bot_asks WHERE item_id = ?1 AND status = 'open')",
                params![item_id],
                |r| r.get(0),
            )?;
            if status == "needs_you" && !still_asking {
                tx.execute(
                    "UPDATE bot_work_items SET status = 'working', waiting_on = '', updated_at = ?1 WHERE id = ?2",
                    params![now, item_id],
                )?;
            } else {
                tx.execute("UPDATE bot_work_items SET updated_at = ?1 WHERE id = ?2", params![now, item_id])?;
            }
            append_event(tx, item_id, kind, &Actor::Owner, payload, now)?;
        }
    }
    Ok(())
}

/// Close the ask (`answered` or `skipped`), queue its delivery, and move its item (if it
/// is still `needs_you`) back to `working` with an owner event. The status flip is
/// conditional, so a second answer loses the race and gets a 409.
fn close_ask(
    conn: &Connection,
    user_id: &str,
    ask: &BotAskRow,
    new_status: &str,
    option_id: Option<&str>,
    answer_text: Option<&str>,
    device: Option<&str>,
) -> Result<BotAskRow, BotError> {
    let tx = conn.unchecked_transaction()?;
    close_ask_in_tx(&tx, ask, new_status, option_id, answer_text, device)?;
    tx.commit()?;
    find_ask(conn, user_id, &ask.id)?.ok_or_else(|| BotError::NotFound("ask not found".into()))
}

/// Answer an open ask with a plaintext-free Vault receipt inside an existing DB
/// transaction so Vault storage and ask completion commit atomically.
pub fn close_secret_ask_in_tx(
    tx: &Connection,
    ask: &BotAskRow,
    receipt_text: &str,
    device: Option<&str>,
) -> Result<(), BotError> {
    let receipt = clean_plain(receipt_text);
    if receipt.is_empty() {
        return Err(BotError::Invalid("receipt must not be empty".into()));
    }
    check_len("answer", &receipt, MAX_ANSWER).map_err(BotError::Invalid)?;
    let device = device.map(clean_plain).filter(|d| !d.is_empty());
    close_ask_in_tx(tx, ask, "answered", None, Some(&receipt), device.as_deref())
}

/// The owner answers an open ask. A second answer (or one to a superseded ask) is a
/// `Conflict`. The answer is queued for delivery; this does not type anything.
pub fn answer_ask(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    id: &str,
    input: &AnswerInput<'_>,
    device: Option<&str>,
) -> Result<BotAskRow, BotError> {
    require_owner(actor)?;
    let ask = load_open(conn, user_id, id)?;
    let (option_id, text) = resolve_answer(&ask, input)?;
    let device = device.map(clean_plain).filter(|d| !d.is_empty());
    let res = close_ask(conn, user_id, &ask, "answered", option_id.as_deref(), Some(&text), device.as_deref());
    if res.is_ok() {
        crate::bot_ask_delivery::wake_delivery();
    }
    res
}

/// The owner skips an open ask: closed unanswered, the Bot is told to decide itself.
pub fn skip_ask(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    id: &str,
    device: Option<&str>,
) -> Result<BotAskRow, BotError> {
    require_owner(actor)?;
    let ask = load_open(conn, user_id, id)?;
    let device = device.map(clean_plain).filter(|d| !d.is_empty());
    close_ask(conn, user_id, &ask, "skipped", None, None, device.as_deref())
}

/// An archived Bot has nobody to answer to: its open asks are superseded and undelivered
/// answers given up.
pub fn close_for_bot(conn: &Connection, bot_id: &str) -> rusqlite::Result<()> {
    let now = now_ms();
    conn.execute("UPDATE bot_asks SET status = 'superseded' WHERE bot_id = ?1 AND status = 'open'", params![bot_id])?;
    conn.execute(
        &format!(
            "UPDATE bot_asks SET delivery_status = 'failed', delivery_updated_at = ?2
             WHERE bot_id = ?1 AND delivery_status IN ({})",
            retryable_list()
        ),
        params![bot_id, now],
    )?;
    Ok(())
}

// --- delivery bookkeeping ----------------------------------------------------------------

/// The line typed into the Bot's terminal. Not yet sanitized (the delivery loop runs it
/// through `sanitize_prompt_body`).
pub fn delivery_text(ask: &BotAskRow) -> String {
    if ask.status == "skipped" {
        format!("[Offdesk] 用户跳过了你的问题「{}」，请自行判断或换个问法。", ask.question)
    } else {
        format!(
            "[Offdesk] 用户回答了你的问题「{}」：{}",
            ask.question,
            ask.answer_text.as_deref().unwrap_or("")
        )
    }
}

/// Answered or skipped asks whose delivery is still due (oldest first), after giving up
/// on the ones too old and on claims that never finished.
pub fn due_deliveries(conn: &Connection, now: i64) -> rusqlite::Result<Vec<BotAskRow>> {
    let retryable = retryable_list();
    conn.execute(
        &format!(
            "UPDATE bot_asks SET delivery_status = 'failed', delivery_updated_at = ?1
             WHERE delivery_status IN ({retryable})
               AND answered_at < ?2"
        ),
        params![now, now - DELIVERY_GIVE_UP_MS],
    )?;
    conn.execute(
        "UPDATE bot_asks SET delivery_status = 'failed', delivery_updated_at = ?1
         WHERE delivery_status = 'sending' AND delivery_updated_at < ?2",
        params![now, now - SENDING_STALE_MS],
    )?;
    let mut stmt = conn.prepare(&format!(
        "SELECT {COLUMNS} FROM bot_asks a
         WHERE a.delivery_status IN ({retryable})
         ORDER BY a.answered_at ASC"
    ))?;
    let rows = stmt.query_map([], ask_row)?;
    rows.collect()
}

/// Record why a delivery is waiting. Only touches a delivery that is still retryable.
pub fn set_delivery_status(conn: &Connection, id: &str, status: &str) -> rusqlite::Result<()> {
    conn.execute(
        &format!(
            "UPDATE bot_asks SET delivery_status = ?1, delivery_updated_at = ?2
             WHERE id = ?3 AND delivery_status IN ({})
               AND delivery_status != ?1",
            retryable_list()
        ),
        params![status, now_ms(), id],
    )?;
    Ok(())
}

/// Claim a delivery to send it. Exactly one caller gets `true` for a given ask while it
/// is retryable, so two loop ticks (or a tick and the answer's own attempt) never both
/// type it.
pub fn claim_delivery(conn: &Connection, id: &str) -> rusqlite::Result<bool> {
    let changed = conn.execute(
        &format!(
            "UPDATE bot_asks SET delivery_status = 'sending', delivery_updated_at = ?1
             WHERE id = ?2 AND delivery_status IN ({})",
            retryable_list()
        ),
        params![now_ms(), id],
    )?;
    Ok(changed > 0)
}

/// After the send: `delivered` on success; on failure back to `pending` to retry.
pub fn finish_delivery(conn: &Connection, id: &str, sent: bool) -> rusqlite::Result<()> {
    let now = now_ms();
    if sent {
        conn.execute(
            "UPDATE bot_asks SET delivery_status = 'delivered', delivered_at = ?1, delivery_updated_at = ?1
             WHERE id = ?2 AND delivery_status = 'sending'",
            params![now, id],
        )?;
    } else {
        conn.execute(
            "UPDATE bot_asks SET delivery_status = 'pending', delivery_updated_at = ?1
             WHERE id = ?2 AND delivery_status = 'sending'",
            params![now, id],
        )?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::bot_work_items::{create_item, list_events, NewItem};
    use crate::db::terminal_bots::tests::{add_terminal, test_conn};
    use crate::db::terminal_bots::{adopt_terminal, archive_bot, AdoptRequest};

    fn bot(conn: &Connection, term: &str, name: &str) -> String {
        add_terminal(conn, term, "m1");
        adopt_terminal(conn, "u1", &AdoptRequest { terminal_id: term, name, role: None, handle: None, space_id: None, is_manager: false })
            .unwrap()
            .id
    }

    fn item(conn: &Connection, bot_id: &str, title: &str) -> crate::db::bot_work_items::WorkItemRow {
        create_item(
            conn,
            "u1",
            &Actor::Bot(bot_id.into()),
            None,
            &NewItem { title, body: "", done_means: "", status: None },
        )
        .unwrap()
    }

    fn opts(v: &[&str]) -> Vec<String> {
        v.iter().map(|s| s.to_string()).collect()
    }

    fn ask(conn: &Connection, bot_id: &str, item: Option<&str>) -> Result<BotAskRow, BotError> {
        create_ask(
            conn,
            "u1",
            &Actor::Bot(bot_id.into()),
            &NewAsk { question: "Ship it?", options: &opts(&["Yes", "No"]), recommended: Some("Yes"), allow_free_text: true, item, terminal: None, secret_spec: None },
        )
    }

    fn kinds(conn: &Connection, item_id: &str) -> Vec<String> {
        list_events(conn, item_id).unwrap().into_iter().map(|e| e.kind).collect()
    }

    #[test]
    fn validation_limits_and_recommended() {
        assert!(validate_ask("", &opts(&["a"]), None).is_err());
        assert!(validate_ask(&"q".repeat(301), &opts(&["a"]), None).is_err());
        assert!(validate_ask(&"q".repeat(300), &opts(&["a"]), None).is_ok());
        assert!(validate_ask("q", &[], None).is_err());
        assert!(validate_ask("q", &opts(&["1", "2", "3", "4", "5", "6", "7"]), None).is_err());
        assert!(validate_ask("q", &opts(&["1", "2", "3", "4", "5", "6"]), None).is_ok());
        assert!(validate_ask("q", &opts(&[&"o".repeat(81)]), None).is_err());
        assert!(validate_ask("q", &opts(&[&"o".repeat(80)]), None).is_ok());
        assert!(validate_ask("q", &opts(&["a", " "]), None).is_err());
        assert!(validate_ask("q", &opts(&["a", "a"]), None).is_err());
        let (_, options, rec) = validate_ask("q", &opts(&["Red", "Blue"]), Some("Blue")).unwrap();
        assert_eq!((options[1].id.as_str(), rec.as_deref()), ("2", Some("2")));
        assert!(validate_ask("q", &opts(&["Red", "Blue"]), Some("Green")).is_err());
        // Control characters and secrets never reach storage.
        let (q, o, _) = validate_ask("a\u{1b}[31m\nb sk-abcdefghijklmnopqrstuv", &opts(&["x\u{7}y"]), None).unwrap();
        assert_eq!(q, "a b [redacted]");
        assert_eq!(o[0].label, "xy");
    }

    #[test]
    fn only_a_bot_asks_and_only_about_its_own_open_item() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "A");
        let b = bot(&conn, "t2", "B");
        let it = item(&conn, &a, "mine");
        let xs = opts(&["x"]);
        let new = |item: Option<&'static str>| NewAsk { question: "q", options: &xs, recommended: None, allow_free_text: true, item, terminal: None, secret_spec: None };
        assert!(matches!(create_ask(&conn, "u1", &Actor::Owner, &new(None)), Err(BotError::Forbidden(_))));
        assert!(matches!(create_ask(&conn, "u1", &Actor::System, &new(None)), Err(BotError::Forbidden(_))));
        // B cannot ask about A's item.
        assert!(matches!(
            create_ask(&conn, "u1", &Actor::Bot(b.clone()), &new(Some("1"))),
            Err(BotError::Forbidden(_))
        ));
        assert!(matches!(ask(&conn, &a, Some("99")), Err(BotError::NotFound(_))));
        // An archived Bot is gone.
        archive_bot(&conn, "u1", &b).unwrap();
        assert!(matches!(ask(&conn, &b, None), Err(BotError::NotFound(_))));
        // A closed item cannot be asked about.
        crate::db::bot_work_items::update_item(
            &conn, "u1", &Actor::Bot(a.clone()), "1",
            &crate::db::bot_work_items::ItemPatch { status: Some("canceled"), note: Some("x"), ..Default::default() },
        )
        .unwrap();
        assert!(matches!(ask(&conn, &a, Some("1")), Err(BotError::Invalid(_))));
        let _ = it;
    }

    #[test]
    fn questions_show_in_the_conversation_they_were_asked_from_and_all_stay_open() {
        let conn = test_conn();
        let a = bot(&conn, "home", "A");
        let other = bot(&conn, "t-other", "B");
        add_terminal(&conn, "chat-2", "m1");
        crate::db::terminal_bots::attach_session(&conn, "u1", &a, "chat-2", Some("OFF-179")).unwrap();
        let it = item(&conn, &a, "Shared bots");
        let ask_from = |question: &str, terminal: Option<&str>| {
            create_ask(
                &conn,
                "u1",
                &Actor::Bot(a.clone()),
                &NewAsk { question, options: &opts(&["x", "y"]), recommended: None, allow_free_text: true, item: Some("1"), terminal, secret_spec: None },
            )
            .unwrap()
        };
        // Four different questions from its second conversation: all open, all there
        let asks: Vec<_> = ["Who sees chats?", "Cap unit?", "Whose plan?", "Who approves?"]
            .iter()
            .map(|q| ask_from(q, Some("chat-2")))
            .collect();
        for q in &asks {
            let q = find_ask(&conn, "u1", &q.id).unwrap().unwrap();
            assert_eq!((q.status.as_str(), q.terminal_id.as_str()), ("open", "chat-2"));
        }
        // Asking the same thing again replaces it
        let again = ask_from("Cap unit?", Some("chat-2"));
        assert_eq!(find_ask(&conn, "u1", &asks[1].id).unwrap().unwrap().status, "superseded");
        // Someone else's conversation, or none: its first terminal
        assert_eq!(ask_from("Elsewhere?", Some("t-other")).terminal_id, "home");
        assert_eq!(ask_from("Nowhere?", None).terminal_id, "home");
        let _ = other;
        // The item waits for the user until the last of them is answered
        let open: Vec<String> = list_asks(&conn, "u1", SpaceScope::All, Some("open"), 50).unwrap().into_iter().map(|q| q.id).collect();
        for (n, id) in open.iter().enumerate() {
            answer_ask(&conn, "u1", &Actor::Owner, id, &AnswerInput { option_id: Some("1"), text: None }, None).unwrap();
            let status = find_item(&conn, "u1", "1").unwrap().unwrap().status;
            assert_eq!(status, if n + 1 == open.len() { "working" } else { "needs_you" });
        }
        let _ = (it, again);
    }

    #[test]
    fn asking_about_an_item_sets_needs_you_and_supersedes_earlier_asks() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "A");
        let it = item(&conn, &a, "mine");
        let first = ask(&conn, &a, Some("1")).unwrap();
        assert_eq!((first.item_number, first.status.as_str(), first.bot_name.as_str()), (Some(1), "open", "A"));
        assert_eq!(first.recommended.as_deref(), Some("1"));
        assert_eq!(find_item(&conn, "u1", "1").unwrap().unwrap().status, "needs_you");
        let second = ask(&conn, &a, Some("1")).unwrap();
        assert_eq!(find_ask(&conn, "u1", &first.id).unwrap().unwrap().status, "superseded");
        assert_eq!(second.status, "open");
        assert_eq!(kinds(&conn, &it.id), ["made", "asked", "asked"]);
        assert!(item_has_open_ask(&conn, &it.id).unwrap());
        assert_eq!(open_ask_item_ids(&conn, "u1").unwrap().len(), 1);
        // A standalone ask touches no item and does not supersede an item-scoped ask,
        // but asking the exact same standalone question twice supersedes the earlier one.
        let alone = ask(&conn, &a, None).unwrap();
        assert!(alone.item_id.is_none());
        assert_eq!(find_ask(&conn, "u1", &second.id).unwrap().unwrap().status, "open");
        let alone_dup = ask(&conn, &a, None).unwrap();
        assert_eq!(find_ask(&conn, "u1", &alone.id).unwrap().unwrap().status, "superseded");
        assert_eq!(alone_dup.status, "open");
        // Answering a superseded ask is a conflict.
        assert!(matches!(
            answer_ask(&conn, "u1", &Actor::Owner, &first.id, &AnswerInput { option_id: Some("1"), text: None }, None),
            Err(BotError::Conflict(_))
        ));
    }

    #[test]
    fn open_asks_per_bot_are_capped() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "A");
        let xs = opts(&["Yes", "No"]);
        let ask_q = |q: &str| {
            create_ask(
                &conn,
                "u1",
                &Actor::Bot(a.clone()),
                &NewAsk {
                    question: q,
                    options: &xs,
                    recommended: Some("Yes"),
                    allow_free_text: true,
                    item: None,
                    terminal: None,
                    secret_spec: None,
                },
            )
        };
        for i in 0..MAX_OPEN_ASKS_PER_BOT {
            ask_q(&format!("Question {i}?")).unwrap();
        }
        assert!(matches!(ask_q("One too many?"), Err(BotError::Conflict(_))));
    }

    #[test]
    fn answer_is_owner_only_once_and_moves_the_item_to_working() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "A");
        let it = item(&conn, &a, "mine");
        let q = ask(&conn, &a, Some("1")).unwrap();
        let pick = AnswerInput { option_id: Some("2"), text: None };
        assert!(matches!(
            answer_ask(&conn, "u1", &Actor::Bot(a.clone()), &q.id, &pick, None),
            Err(BotError::Forbidden(_))
        ));
        assert!(matches!(answer_ask(&conn, "u2", &Actor::Owner, &q.id, &pick, None), Err(BotError::NotFound(_))));
        // Bad answers do not close it.
        for bad in [
            AnswerInput { option_id: Some("9"), text: None },
            AnswerInput { option_id: None, text: None },
            AnswerInput { option_id: Some("1"), text: Some("x") },
        ] {
            assert!(matches!(answer_ask(&conn, "u1", &Actor::Owner, &q.id, &bad, None), Err(BotError::Invalid(_))));
        }
        let done = answer_ask(&conn, "u1", &Actor::Owner, &q.id, &pick, Some("phone-1")).unwrap();
        assert_eq!(
            (done.status.as_str(), done.answer_text.as_deref(), done.answered_by_device.as_deref()),
            ("answered", Some("No"), Some("phone-1"))
        );
        assert_eq!(done.delivery_status.as_deref(), Some("pending"));
        assert_eq!(find_item(&conn, "u1", "1").unwrap().unwrap().status, "working");
        let events = list_events(&conn, &it.id).unwrap();
        let last = events.last().unwrap();
        assert_eq!((last.kind.as_str(), last.actor_kind.as_str()), ("answered", "owner"));
        // Second answer: 409, nothing changes.
        assert!(matches!(answer_ask(&conn, "u1", &Actor::Owner, &q.id, &pick, None), Err(BotError::Conflict(_))));
        assert!(matches!(skip_ask(&conn, "u1", &Actor::Owner, &q.id, None), Err(BotError::Conflict(_))));
        assert_eq!(kinds(&conn, &it.id), ["made", "asked", "answered"]);
    }

    #[test]
    fn free_text_follows_allow_free_text_and_keeps_secrets_the_owner_typed() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "A");
        let closed = create_ask(
            &conn, "u1", &Actor::Bot(a.clone()),
            &NewAsk { question: "q", options: &opts(&["x"]), recommended: None, allow_free_text: false, item: None, terminal: None, secret_spec: None },
        )
        .unwrap();
        let text = AnswerInput { option_id: None, text: Some("something else") };
        assert!(matches!(answer_ask(&conn, "u1", &Actor::Owner, &closed.id, &text, None), Err(BotError::Invalid(_))));
        let open = ask(&conn, &a, None).unwrap();
        let long = "z".repeat(MAX_ANSWER + 1);
        assert!(matches!(
            answer_ask(&conn, "u1", &Actor::Owner, &open.id, &AnswerInput { option_id: None, text: Some(&long) }, None),
            Err(BotError::Invalid(_))
        ));
        let key = "use sk-abcdefghijklmnopqrstuv\nplease";
        let done = answer_ask(&conn, "u1", &Actor::Owner, &open.id, &AnswerInput { option_id: None, text: Some(key) }, None).unwrap();
        assert_eq!(done.answer_text.as_deref(), Some("use sk-abcdefghijklmnopqrstuv please"));
        assert_eq!(done.answer_option_id, None);
    }

    #[test]
    fn skip_closes_unanswered_and_the_item_goes_back_to_working() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "A");
        let it = item(&conn, &a, "mine");
        let q = ask(&conn, &a, Some("1")).unwrap();
        assert!(matches!(skip_ask(&conn, "u1", &Actor::Bot(a.clone()), &q.id, None), Err(BotError::Forbidden(_))));
        let skipped = skip_ask(&conn, "u1", &Actor::Owner, &q.id, None).unwrap();
        assert_eq!((skipped.status.as_str(), skipped.answer_text.clone(), skipped.delivery_status.as_deref()), ("skipped", None, Some("pending")));
        assert_eq!(find_item(&conn, "u1", "1").unwrap().unwrap().status, "working");
        let events = list_events(&conn, &it.id).unwrap();
        let last = events.last().unwrap();
        assert_eq!(last.kind, "skipped");
        assert_eq!(last.payload["note"], "owner skipped");
        assert!(delivery_text(&skipped).contains("跳过了你的问题「Ship it?」"));
    }

    #[test]
    fn delivery_text_names_the_question_and_answer() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "A");
        let q = ask(&conn, &a, None).unwrap();
        let done = answer_ask(&conn, "u1", &Actor::Owner, &q.id, &AnswerInput { option_id: Some("1"), text: None }, None).unwrap();
        assert_eq!(delivery_text(&done), "[Offdesk] 用户回答了你的问题「Ship it?」：Yes");
    }

    #[test]
    fn claim_is_exclusive_and_failure_returns_to_pending() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "A");
        let q = ask(&conn, &a, None).unwrap();
        answer_ask(&conn, "u1", &Actor::Owner, &q.id, &AnswerInput { option_id: Some("1"), text: None }, None).unwrap();
        assert!(claim_delivery(&conn, &q.id).unwrap());
        assert!(!claim_delivery(&conn, &q.id).unwrap(), "a second claim must lose");
        finish_delivery(&conn, &q.id, false).unwrap();
        assert_eq!(find_ask(&conn, "u1", &q.id).unwrap().unwrap().delivery_status.as_deref(), Some("pending"));
        assert!(claim_delivery(&conn, &q.id).unwrap());
        finish_delivery(&conn, &q.id, true).unwrap();
        let sent = find_ask(&conn, "u1", &q.id).unwrap().unwrap();
        assert_eq!(sent.delivery_status.as_deref(), Some("delivered"));
        assert!(sent.delivered_at.is_some());
        assert!(!claim_delivery(&conn, &q.id).unwrap(), "delivered is final");
        assert!(due_deliveries(&conn, now_ms()).unwrap().is_empty());
    }

    #[test]
    fn old_and_interrupted_deliveries_are_given_up_but_stay_visible() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "A");
        let xs = opts(&["Yes", "No"]);
        let old = create_ask(
            &conn,
            "u1",
            &Actor::Bot(a.clone()),
            &NewAsk { question: "Ship old?", options: &xs, recommended: Some("Yes"), allow_free_text: true, item: None, terminal: None, secret_spec: None },
        )
        .unwrap();
        let stuck = create_ask(
            &conn,
            "u1",
            &Actor::Bot(a.clone()),
            &NewAsk { question: "Ship stuck?", options: &xs, recommended: Some("Yes"), allow_free_text: true, item: None, terminal: None, secret_spec: None },
        )
        .unwrap();
        for q in [&old, &stuck] {
            answer_ask(&conn, "u1", &Actor::Owner, &q.id, &AnswerInput { option_id: Some("1"), text: None }, None).unwrap();
        }
        let now = now_ms();
        conn.execute("UPDATE bot_asks SET answered_at = ?1 WHERE id = ?2", params![now - DELIVERY_GIVE_UP_MS - 1, old.id]).unwrap();
        assert!(claim_delivery(&conn, &stuck.id).unwrap());
        conn.execute("UPDATE bot_asks SET delivery_updated_at = ?1 WHERE id = ?2", params![now - SENDING_STALE_MS - 1, stuck.id]).unwrap();
        assert!(due_deliveries(&conn, now).unwrap().is_empty());
        for q in [&old, &stuck] {
            assert_eq!(find_ask(&conn, "u1", &q.id).unwrap().unwrap().delivery_status.as_deref(), Some("failed"));
        }
        assert_eq!(list_stuck_deliveries(&conn, "u1", SpaceScope::All).unwrap().len(), 2);
    }

    #[test]
    fn archiving_a_bot_closes_its_asks() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "A");
        let xs = opts(&["Yes", "No"]);
        let open = create_ask(
            &conn,
            "u1",
            &Actor::Bot(a.clone()),
            &NewAsk { question: "Stay open?", options: &xs, recommended: Some("Yes"), allow_free_text: true, item: None, terminal: None, secret_spec: None },
        )
        .unwrap();
        let answered = create_ask(
            &conn,
            "u1",
            &Actor::Bot(a.clone()),
            &NewAsk { question: "Answered first?", options: &xs, recommended: Some("Yes"), allow_free_text: true, item: None, terminal: None, secret_spec: None },
        )
        .unwrap();
        answer_ask(&conn, "u1", &Actor::Owner, &answered.id, &AnswerInput { option_id: Some("1"), text: None }, None).unwrap();
        assert_eq!(find_ask(&conn, "u1", &open.id).unwrap().unwrap().status, "open");
        archive_bot(&conn, "u1", &a).unwrap();
        assert_eq!(find_ask(&conn, "u1", &open.id).unwrap().unwrap().status, "superseded");
        assert_eq!(find_ask(&conn, "u1", &answered.id).unwrap().unwrap().delivery_status.as_deref(), Some("failed"));
    }

    #[test]
    fn archived_bots_leave_stuck_deliveries_and_default_item_lists() {
        use crate::db::bot_work_items::{list_items, ItemFilter};
        let conn = test_conn();
        let a = bot(&conn, "t1", "A");
        let _it = item(&conn, &a, "mine");
        let q = ask(&conn, &a, None).unwrap();
        answer_ask(&conn, "u1", &Actor::Owner, &q.id, &AnswerInput { option_id: Some("1"), text: None }, None).unwrap();
        conn.execute("UPDATE bot_asks SET delivery_status = 'held_no_agent' WHERE id = ?1", params![q.id]).unwrap();
        let stuck = |c: &Connection| list_stuck_deliveries(c, "u1", SpaceScope::All).unwrap().len();
        let items = |c: &Connection, bot_id: Option<&str>| {
            list_items(c, "u1", &ItemFilter { bot_id, ..Default::default() }, now_ms(), 3).unwrap().len()
        };
        assert_eq!((stuck(&conn), items(&conn, None)), (1, 1));
        archive_bot(&conn, "u1", &a).unwrap();
        assert_eq!(stuck(&conn), 0);
        assert_eq!(items(&conn, None), 0);
        // An explicit bot filter and lookup by number still reach the archived Bot's items.
        assert_eq!(items(&conn, Some(&a)), 1);
        assert!(find_item(&conn, "u1", "1").unwrap().is_some());
    }

    #[test]
    fn spaces_stamp_filter_and_follow_the_bot() {
        let conn = test_conn();
        crate::db::spaces::create_space(&conn, "s-a", "u1", "A", None, None, None, 0).unwrap();
        add_terminal(&conn, "t1", "m1");
        let adopted = adopt_terminal(
            &conn, "u1",
            &AdoptRequest { terminal_id: "t1", name: "InA", role: None, handle: None, space_id: Some("s-a"), is_manager: false },
        )
        .unwrap();
        let dflt = bot(&conn, "t2", "Dflt");
        let in_a = ask(&conn, &adopted.id, None).unwrap();
        ask(&conn, &dflt, None).unwrap();
        assert_eq!(in_a.space_id.as_deref(), Some("s-a"));
        let count = |scope| list_asks(&conn, "u1", scope, Some("open"), 50).unwrap().len();
        assert_eq!((count(SpaceScope::All), count(SpaceScope::Space("s-a")), count(SpaceScope::Unscoped)), (2, 1, 1));
        assert!(list_asks(&conn, "u1", SpaceScope::Space("nope"), None, 50).is_err());
        // Moving the Bot to Default re-stamps its asks.
        crate::db::terminal_bots::update_bot(
            &conn, "u1", &adopted.id,
            &crate::db::terminal_bots::BotPatch { space_id: Some(None), ..Default::default() },
        )
        .unwrap();
        assert_eq!(count(SpaceScope::Unscoped), 2);
    }

    #[test]
    fn closing_work_item_supersedes_its_open_asks() {
        use crate::db::bot_work_items::{update_item, ItemPatch};
        let conn = test_conn();
        let a = bot(&conn, "t1", "A");
        let actor = Actor::Bot(a.clone());
        let it_done = item(&conn, &a, "finish email");
        let it_cancel = item(&conn, &a, "canceled task");

        let xs = opts(&["A", "B"]);
        let q_done = create_ask(
            &conn,
            "u1",
            &actor,
            &NewAsk {
                question: "Send email now?",
                options: &xs,
                recommended: Some("A"),
                allow_free_text: true,
                item: Some(&it_done.number.to_string()),
                terminal: None,
                secret_spec: None,
            },
        )
        .unwrap();
        let q_cancel = create_ask(
            &conn,
            "u1",
            &actor,
            &NewAsk {
                question: "Continue canceled task?",
                options: &xs,
                recommended: Some("A"),
                allow_free_text: true,
                item: Some(&it_cancel.number.to_string()),
                terminal: None,
                secret_spec: None,
            },
        )
        .unwrap();
        let q_standalone = create_ask(
            &conn,
            "u1",
            &actor,
            &NewAsk {
                question: "Unrelated standalone question?",
                options: &xs,
                recommended: Some("A"),
                allow_free_text: true,
                item: None,
                terminal: None,
                secret_spec: None,
            },
        )
        .unwrap();

        update_item(
            &conn,
            "u1",
            &actor,
            &it_done.number.to_string(),
            &ItemPatch { status: Some("done"), note: Some("sent"), ..Default::default() },
        )
        .unwrap();
        update_item(
            &conn,
            "u1",
            &Actor::Owner,
            &it_cancel.number.to_string(),
            &ItemPatch { status: Some("canceled"), note: Some("not needed"), ..Default::default() },
        )
        .unwrap();

        assert_eq!(find_ask(&conn, "u1", &q_done.id).unwrap().unwrap().status, "superseded");
        assert_eq!(find_ask(&conn, "u1", &q_cancel.id).unwrap().unwrap().status, "superseded");
        assert_eq!(find_ask(&conn, "u1", &q_standalone.id).unwrap().unwrap().status, "open");
    }

    #[test]
    fn secret_spec_allows_empty_options_and_validates_fields() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "A");
        let spec = BotAskSecretSpec {
            name: "OpenAI Prod Key".into(),
            category: "api_key".into(),
            env_var: Some(" $openai_api_key ".into()),
            project_group: Some("webmux".into()),
            username: None,
            require_username: false,
            url: Some("https://platform.openai.com/api-keys".into()),
            hint: Some("Create a project key".into()),
        };
        let created = create_ask(
            &conn,
            "u1",
            &Actor::Bot(a.clone()),
            &NewAsk {
                question: "请加密存入密钥「OpenAI Prod Key」",
                options: &[],
                recommended: None,
                allow_free_text: false,
                item: None,
                terminal: None,
                secret_spec: Some(&spec),
            },
        )
        .unwrap();
        assert!(created.options.is_empty());
        let saved_spec = created.secret_spec.as_ref().unwrap();
        assert_eq!(saved_spec.name, "OpenAI Prod Key");
        assert_eq!(saved_spec.env_var.as_deref(), Some("OPENAI_API_KEY"));
        assert_eq!(saved_spec.url.as_deref(), Some("https://platform.openai.com/api-keys"));

        // Invalid schemes (javascript:, data:, file:) and empty name are rejected.
        for bad_url in [
            "javascript:alert(1)",
            "JAVASCRIPT:alert(1)",
            "data:text/html,hi",
            "file:///etc/passwd",
            "https://",
            "https://example.com/has space",
        ] {
            let mut bad = spec.clone();
            bad.url = Some(bad_url.into());
            assert!(
                matches!(validate_secret_spec(&bad), Err(BotError::Invalid(_))),
                "expected {bad_url} to be rejected"
            );
        }
        let mut empty_name = spec.clone();
        empty_name.name = "   ".into();
        assert!(matches!(validate_secret_spec(&empty_name), Err(BotError::Invalid(_))));
        let mut long_name = spec.clone();
        long_name.name = "n".repeat(MAX_SECRET_NAME + 1);
        assert!(matches!(validate_secret_spec(&long_name), Err(BotError::Invalid(_))));
        let mut long_hint = spec.clone();
        long_hint.hint = Some("h".repeat(MAX_SECRET_HINT + 1));
        assert!(matches!(validate_secret_spec(&long_hint), Err(BotError::Invalid(_))));
    }

    #[test]
    fn init_schema_migrates_secret_spec_column_on_existing_table() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE bot_asks (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                space_id TEXT,
                bot_id TEXT NOT NULL,
                terminal_id TEXT NOT NULL,
                item_id TEXT,
                question TEXT NOT NULL,
                options_json TEXT NOT NULL DEFAULT '[]',
                recommended TEXT,
                allow_free_text INTEGER NOT NULL DEFAULT 1,
                status TEXT NOT NULL DEFAULT 'open',
                answer_option_id TEXT,
                answer_text TEXT,
                answered_by_device TEXT,
                answered_at INTEGER,
                delivery_status TEXT,
                delivery_updated_at INTEGER,
                delivered_at INTEGER,
                created_at INTEGER NOT NULL
            );",
        )
        .unwrap();
        assert!(!crate::db::column_exists(&conn, "bot_asks", "secret_spec_json").unwrap());
        init_schema(&conn).unwrap();
        assert!(crate::db::column_exists(&conn, "bot_asks", "secret_spec_json").unwrap());
        // Idempotent re-run succeeds.
        init_schema(&conn).unwrap();
    }
}
