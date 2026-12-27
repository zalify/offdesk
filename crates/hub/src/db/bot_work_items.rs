//! The Bot ledger: work items a terminal Bot keeps, with an append-only event log.
//!
//! Rules live in small pure functions (`check_actor`, `check_transition`, `stale_info`)
//! so they can be unit-tested without a database.

use offdesk_protocol::{LocalTaskRef, DEFAULT_LOCAL_TASK_PREFIX};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::json;

use super::write_tx::WriteTx;
use super::bot_text::{
    check_len, clean_text, MAX_BODY, MAX_CLOSE_NOTE, MAX_COMMENT, MAX_DONE_MEANS, MAX_TITLE,
    MAX_WAITING_ON,
};
use super::now_ms;
use super::terminal_bots::{get_bot, Actor, BotError, SpaceScope};

pub const OPEN_STATUSES: &[&str] = &["planned", "working", "waiting", "needs_you", "review"];
pub const CLOSED_STATUSES: &[&str] = &["done", "canceled"];
pub const DAY_MS: i64 = 86_400_000;
pub const DEFAULT_STALE_DAYS: i64 = 3;
/// Planned items are expected to sit longer before they count as stale.
pub const PLANNED_STALE_FACTOR: i64 = 3;

pub fn is_valid_status(status: &str) -> bool {
    OPEN_STATUSES.contains(&status) || CLOSED_STATUSES.contains(&status)
}

pub fn is_open_status(status: &str) -> bool {
    OPEN_STATUSES.contains(&status)
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct WorkItemRow {
    pub id: String,
    /// The ref people and Bots call it by: its Cloud task's (`OFF-187`), or `ODK-<n>`.
    #[serde(rename = "ref")]
    pub task_ref: String,
    /// The old `#<number>`; still accepted, no longer shown.
    pub number: i64,
    pub user_id: String,
    /// `None` is the Default Space.
    pub space_id: Option<String>,
    pub bot_id: String,
    pub title: String,
    pub body: String,
    pub done_means: String,
    pub status: String,
    pub waiting_on: String,
    pub close_note: String,
    pub canceled_by_owner: bool,
    pub created_at: i64,
    pub updated_at: i64,
    pub closed_at: Option<i64>,
    /// `general` or `code` (code items need a PR or diff to enter review).
    pub kind: String,
    /// The Bot that handed this item over; `None` is the owner or the Bot itself.
    pub requested_by_bot_id: Option<String>,
    pub requested_by_name: Option<String>,
    pub requested_by_handle: Option<String>,
    /// The person gave it out (made it, or it's the Cloud task they started the conversation
    /// on): it's theirs to accept, so its Bot hands it back rather than closing it.
    pub assigned: bool,
    /// The person's to-do this is (`todo_items`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub todo_id: Option<String>,
}

/// An item as the API shows it: the row plus derived staleness.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct WorkItemView {
    #[serde(flatten)]
    pub item: WorkItemRow,
    pub stale: bool,
    pub waited_days: i64,
    /// Its task on Offdesk Cloud (`OFF-187`), once it has one (`bot_item_cloud`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cloud_ref: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cloud_task_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct WorkItemEvent {
    pub id: String,
    pub item_id: String,
    pub seq: i64,
    pub kind: String,
    pub actor_kind: String,
    pub actor_ref: Option<String>,
    /// Who it was, for display: the Bot's name (archived Bots included) or the owner's
    /// display name. `None` when the actor can't be resolved (a deleted Bot) or is the
    /// system; the apps show a neutral label, never the raw id.
    pub actor_name: Option<String>,
    /// The Bot's handle (a stable seed for its avatar color); `None` for people.
    pub actor_handle: Option<String>,
    /// The owner's avatar picture, when their account has one.
    pub actor_avatar_url: Option<String>,
    pub payload: serde_json::Value,
    pub at: i64,
    /// For an `asked` event: the ask itself (question, options, status, answer), so the
    /// app can show it and answer it in place. Only filled by `list_events_for_view`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ask: Option<super::bot_asks::BotAskRow>,
}

/// SQL for the ref (`WorkItemRow::task_ref`) of the item a query calls `$item`.
macro_rules! item_ref_sql {
    ($item:literal) => {
        concat!(
            "COALESCE((SELECT COALESCE(rc.task_ref, rc.on_ref) FROM bot_item_cloud rc WHERE rc.item_id = ", $item,
            ".id AND rc.gone = 0), 'ODK-' || ", $item, ".ref_seq)"
        )
    };
}
pub(crate) use item_ref_sql;

const ITEM_COLUMNS: &str = concat!("id, number, user_id, space_id, bot_id, title, body, done_means, status, \
     waiting_on, close_note, canceled_by_owner, created_at, updated_at, closed_at, kind, requested_by_bot_id, \
     (SELECT name FROM terminal_bots rb WHERE rb.id = bot_work_items.requested_by_bot_id), \
     (SELECT handle FROM terminal_bots rb WHERE rb.id = bot_work_items.requested_by_bot_id), \
     ", item_ref_sql!("bot_work_items"), ", \
     ((bot_work_items.todo_id IS NULL AND EXISTS (SELECT 1 FROM bot_item_cloud c WHERE c.item_id = bot_work_items.id AND c.on_ref IS NOT NULL)) \
      OR EXISTS (SELECT 1 FROM bot_work_item_events e WHERE e.item_id = bot_work_items.id AND e.kind = 'made' \
                 AND (e.actor_kind = 'owner' OR json_extract(e.payload_json, '$.given') = 1))), todo_id");

fn item_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<WorkItemRow> {
    Ok(WorkItemRow {
        id: row.get(0)?,
        number: row.get(1)?,
        user_id: row.get(2)?,
        space_id: row.get(3)?,
        bot_id: row.get(4)?,
        title: row.get(5)?,
        body: row.get(6)?,
        done_means: row.get(7)?,
        status: row.get(8)?,
        waiting_on: row.get(9)?,
        close_note: row.get(10)?,
        canceled_by_owner: row.get(11)?,
        created_at: row.get(12)?,
        updated_at: row.get(13)?,
        closed_at: row.get(14)?,
        kind: row.get(15)?,
        requested_by_bot_id: row.get(16)?,
        requested_by_name: row.get(17)?,
        requested_by_handle: row.get(18)?,
        task_ref: row.get(19)?,
        assigned: row.get(20)?,
        todo_id: row.get(21)?,
    })
}

// --- pure rules -------------------------------------------------------------------------

/// Only the owning Bot or the owner (or the system) may change an item.
pub fn check_actor(actor: &Actor, item_bot_id: &str) -> Result<(), BotError> {
    match actor {
        Actor::Bot(id) if id != item_bot_id => Err(BotError::Forbidden(
            "only the bot that owns this item or the owner can change it".into(),
        )),
        _ => Ok(()),
    }
}

pub const ITEM_KINDS: &[&str] = &["general", "code"];

pub fn check_kind(kind: &str) -> Result<(), BotError> {
    if ITEM_KINDS.contains(&kind) {
        Ok(())
    } else {
        Err(BotError::Invalid(format!("invalid kind '{kind}' (use general or code)")))
    }
}

/// A Bot working an item somebody handed to it cannot close it or push it into review on
/// its own: it hands the work back with `review`, and the requester accepts. The owner is
/// never restricted, and items without a requester keep the plain rules.
pub fn check_requested_item_rules(
    actor: &Actor,
    requested_by_bot_id: Option<&str>,
    from: &str,
    to: &str,
) -> Result<(), BotError> {
    if !matches!(actor, Actor::Bot(_)) || requested_by_bot_id.is_none() || from == to {
        return Ok(());
    }
    match to {
        "done" => Err(BotError::Forbidden(
            "this item was handed to you: hand it back with `offdesk task review`; the requester accepts it".into(),
        )),
        "review" => Err(BotError::Forbidden(
            "this item was handed to you: use `offdesk task review` (with a PR/diff or a note) so the requester is told"
                .into(),
        )),
        _ => Ok(()),
    }
}

/// Work the person gave out is theirs to accept: a Bot hands it back for review. What a Bot
/// took on by itself it may close by itself.
pub fn check_assigned_item_rules(actor: &Actor, assigned: bool, from: &str, to: &str) -> Result<(), BotError> {
    if matches!(actor, Actor::Bot(_)) && assigned && from != to && to == "done" {
        return Err(BotError::Forbidden(
            "the person gave you this task, so they accept it: hand it over with `offdesk task set <ref> --status review --note \"...\"` (or `offdesk task review <ref> --pr <url>`)".into(),
        ));
    }
    Ok(())
}

/// Status transition rules. `waiting_on` is the value the item will have after the change.
pub fn check_transition(
    from: &str,
    to: &str,
    actor: &Actor,
    canceled_by_owner: bool,
    waiting_on: &str,
    note: &str,
) -> Result<(), BotError> {
    if !is_valid_status(to) {
        return Err(BotError::Invalid(format!(
            "invalid status '{to}' (use planned, working, waiting, needs_you, review, done or canceled)"
        )));
    }
    if to == "waiting" && waiting_on.trim().is_empty() {
        return Err(BotError::Invalid("waiting requires waiting_on (what are you waiting for?)".into()));
    }
    if to == "canceled" && note.trim().is_empty() {
        return Err(BotError::Invalid("canceling requires a reason".into()));
    }
    if to == "done" && (from == "working" || from == "review") && note.trim().is_empty() {
        return Err(BotError::Invalid("marking a task done requires a close note".into()));
    }
    // A Bot may not undo the owner's cancel by moving the item out of `canceled`.
    if from == "canceled" && to != "canceled" && canceled_by_owner && matches!(actor, Actor::Bot(_)) {
        return Err(BotError::Forbidden("the owner canceled this task; a bot cannot reopen it".into()));
    }
    Ok(())
}

/// Derived staleness for an item: `(stale, waited_days)`. Closed items are never stale.
/// An open item is stale when its last activity is older than `stale_days` days
/// (`planned` items use `PLANNED_STALE_FACTOR` times that).
pub fn stale_info(status: &str, last_activity_at: i64, now: i64, stale_days: i64) -> (bool, i64) {
    if !is_open_status(status) {
        return (false, 0);
    }
    let stale_days = stale_days.max(1);
    let threshold_days = if status == "planned" { stale_days * PLANNED_STALE_FACTOR } else { stale_days };
    let elapsed = (now - last_activity_at).max(0);
    (elapsed > threshold_days * DAY_MS, elapsed / DAY_MS)
}

// --- cleaning helpers ---------------------------------------------------------------------

fn clean_field(field: &str, value: &str, multiline: bool, max: usize) -> Result<String, BotError> {
    let cleaned = clean_text(value, multiline);
    check_len(field, &cleaned, max).map_err(BotError::Invalid)?;
    Ok(cleaned)
}

fn clean_title(value: &str) -> Result<String, BotError> {
    let title = clean_field("title", value, false, MAX_TITLE)?;
    if title.is_empty() {
        return Err(BotError::Invalid("title must not be empty".into()));
    }
    Ok(title)
}

// --- events ------------------------------------------------------------------------------

pub(crate) fn append_event(
    conn: &Connection,
    item_id: &str,
    kind: &str,
    actor: &Actor,
    payload: serde_json::Value,
    at: i64,
) -> rusqlite::Result<()> {
    let seq: i64 = conn.query_row(
        "SELECT COALESCE(MAX(seq), 0) + 1 FROM bot_work_item_events WHERE item_id = ?1",
        params![item_id],
        |r| r.get(0),
    )?;
    conn.execute(
        "INSERT INTO bot_work_item_events (id, item_id, seq, kind, actor_kind, actor_ref, payload_json, at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            uuid::Uuid::new_v4().to_string(),
            item_id,
            seq,
            kind,
            actor.kind(),
            actor.actor_ref(),
            payload.to_string(),
            at
        ],
    )?;
    Ok(())
}

pub fn list_events(conn: &Connection, item_id: &str) -> rusqlite::Result<Vec<WorkItemEvent>> {
    let mut stmt = conn.prepare(
        "SELECT e.id, e.item_id, e.seq, e.kind, e.actor_kind, e.actor_ref, e.payload_json, e.at,
                CASE e.actor_kind WHEN 'bot' THEN b.name WHEN 'owner' THEN u.display_name END,
                CASE e.actor_kind WHEN 'bot' THEN b.handle END,
                CASE e.actor_kind WHEN 'owner' THEN u.avatar_url END
         FROM bot_work_item_events e
         JOIN bot_work_items i ON i.id = e.item_id
         LEFT JOIN terminal_bots b ON e.actor_kind = 'bot' AND b.id = e.actor_ref
         LEFT JOIN users u ON e.actor_kind = 'owner' AND u.id = i.user_id
         WHERE e.item_id = ?1 ORDER BY e.seq ASC",
    )?;
    let rows = stmt.query_map(params![item_id], |r| {
        let payload: String = r.get(6)?;
        let non_empty = |v: Option<String>| v.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        Ok(WorkItemEvent {
            id: r.get(0)?,
            item_id: r.get(1)?,
            seq: r.get(2)?,
            kind: r.get(3)?,
            actor_kind: r.get(4)?,
            actor_ref: r.get(5)?,
            actor_name: non_empty(r.get(8)?),
            actor_handle: non_empty(r.get(9)?),
            actor_avatar_url: non_empty(r.get(10)?),
            payload: serde_json::from_str(&payload).unwrap_or(serde_json::Value::Null),
            at: r.get(7)?,
            ask: None,
        })
    })?;
    rows.collect()
}

/// The events as the item's detail shows them: `list_events` plus, on every `asked`
/// event, the ask it raised (its options and whether it is still open).
pub fn list_events_for_view(conn: &Connection, item: &WorkItemRow) -> rusqlite::Result<Vec<WorkItemEvent>> {
    let mut events = list_events(conn, &item.id)?;
    for event in events.iter_mut().filter(|e| e.kind == "asked") {
        if let Some(ask_id) = event.payload.get("ask_id").and_then(|v| v.as_str()) {
            event.ask = super::bot_asks::find_ask(conn, &item.user_id, ask_id)?;
        }
    }
    Ok(events)
}

// --- queries -----------------------------------------------------------------------------

/// Look an item up by uuid or by its per-user number (all digits).
/// An item by its ref (`OFF-187`, `ODK-12`), its id or its task's, or the number it had (`12`, `#12`).
/// Of several on one Cloud task, an open one, then the latest.
pub fn find_item(conn: &Connection, user_id: &str, id_or_number: &str) -> rusqlite::Result<Option<WorkItemRow>> {
    let key = id_or_number.trim().trim_start_matches('#');
    if let Some((prefix, seq)) = LocalTaskRef::parse_ref(&key.to_ascii_uppercase()) {
        let own = (prefix == DEFAULT_LOCAL_TASK_PREFIX).then_some(seq as i64);
        return conn
            .query_row(
                &format!(
                    "SELECT {ITEM_COLUMNS} FROM bot_work_items
                     LEFT JOIN bot_item_cloud cl ON cl.item_id = bot_work_items.id AND cl.gone = 0
                     WHERE user_id = ?1 AND (COALESCE(cl.task_ref, cl.on_ref) = ?2 OR ref_seq = ?3)
                     ORDER BY COALESCE(cl.task_ref, cl.on_ref) = ?2 DESC, status IN ('done', 'canceled'), created_at DESC
                     LIMIT 1"
                ),
                params![user_id, LocalTaskRef::format_ref(&prefix, seq), own],
                item_row,
            )
            .optional();
    }
    if !key.is_empty() && key.bytes().all(|b| b.is_ascii_digit()) {
        if let Ok(number) = key.parse::<i64>() {
            return conn
                .query_row(
                    &format!("SELECT {ITEM_COLUMNS} FROM bot_work_items WHERE user_id = ?1 AND number = ?2"),
                    params![user_id, number],
                    item_row,
                )
                .optional();
        }
    }
    find_item_by_id(conn, user_id, key)
}

/// An item by its id or its task's: never read as a number, whatever the id looks like.
pub fn find_item_by_id(conn: &Connection, user_id: &str, id: &str) -> rusqlite::Result<Option<WorkItemRow>> {
    conn.query_row(
        &format!(
            "SELECT {ITEM_COLUMNS} FROM bot_work_items
             WHERE user_id = ?1 AND (id = ?2 OR todo_id = ?2 OR id IN (SELECT item_id FROM bot_item_cloud WHERE COALESCE(task_id, on_id) = ?2 AND gone = 0))
             ORDER BY id = ?2 DESC, status IN ('done', 'canceled'), created_at DESC LIMIT 1"
        ),
        params![user_id, id],
        item_row,
    )
    .optional()
}

fn last_activity(conn: &Connection, item: &WorkItemRow) -> rusqlite::Result<i64> {
    let last: Option<i64> = conn.query_row(
        "SELECT MAX(at) FROM bot_work_item_events WHERE item_id = ?1",
        params![item.id],
        |r| r.get(0),
    )?;
    Ok(last.unwrap_or(item.updated_at))
}

pub fn view_item(conn: &Connection, item: WorkItemRow, now: i64, stale_days: i64) -> rusqlite::Result<WorkItemView> {
    let (stale, waited_days) = stale_info(&item.status, last_activity(conn, &item)?, now, stale_days);
    let (cloud_task_id, cloud_ref) = super::bot_item_cloud::task_of(conn, &item.id)?.unzip();
    Ok(WorkItemView { item, stale, waited_days, cloud_ref: cloud_ref.flatten(), cloud_task_id })
}

#[derive(Default)]
pub struct ItemFilter<'a> {
    pub scope: SpaceScope<'a>,
    pub bot_id: Option<&'a str>,
    pub status: Option<&'a str>,
    pub include_closed: bool,
    /// Only items this Bot handed over (the requester's view of what it delegated).
    pub requested_by: Option<&'a str>,
}

/// List items, newest activity first. Closed items are hidden unless `include_closed`
/// or an explicit closed `status` filter asks for them. Items of archived Bots are hidden
/// unless `bot_id` names the Bot. A named Space must be the user's.
pub fn list_items(
    conn: &Connection,
    user_id: &str,
    filter: &ItemFilter<'_>,
    now: i64,
    stale_days: i64,
) -> Result<Vec<WorkItemView>, BotError> {
    filter.scope.verify(conn, user_id)?;
    let (space_id, unscoped) = filter.scope.sql_params();
    if let Some(status) = filter.status {
        if !is_valid_status(status) {
            return Err(BotError::Invalid(format!("invalid status '{status}'")));
        }
    }
    let include_closed = filter.include_closed || filter.status.is_some_and(|s| !is_open_status(s));
    let mut stmt = conn.prepare(&format!(
        "SELECT {ITEM_COLUMNS} FROM bot_work_items
         WHERE user_id = ?1
           AND (?2 IS NULL OR space_id = ?2)
           AND (?6 = 0 OR space_id IS NULL)
           AND (?3 IS NULL OR bot_id = ?3)
           AND (?4 IS NULL OR status = ?4)
           AND (?5 = 1 OR status NOT IN ('done', 'canceled'))
           AND (?7 IS NULL OR requested_by_bot_id = ?7)
           AND (?3 IS NOT NULL OR NOT EXISTS (
                SELECT 1 FROM terminal_bots b WHERE b.id = bot_work_items.bot_id AND b.archived_at IS NOT NULL))
         ORDER BY updated_at DESC, number DESC"
    ))?;
    let rows = stmt
        .query_map(
            params![
                user_id,
                space_id,
                filter.bot_id,
                filter.status,
                include_closed as i64,
                unscoped,
                filter.requested_by
            ],
            item_row,
        )?
        .collect::<Result<Vec<_>, _>>()?;
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        out.push(view_item(conn, row, now, stale_days)?);
    }
    Ok(out)
}

// --- mutations ---------------------------------------------------------------------------

pub struct NewItem<'a> {
    pub title: &'a str,
    pub body: &'a str,
    pub done_means: &'a str,
    /// `planned` or `working` (default `working`).
    pub status: Option<&'a str>,
}

/// Delegation fields of a new item.
#[derive(Default, Clone, Copy)]
pub struct ItemExtra<'a> {
    /// `general` (default) or `code`.
    pub kind: Option<&'a str>,
    /// The Bot that handed the item over.
    pub requested_by: Option<&'a str>,
    /// The person's to-do it is: it goes by the same number (`todo_items::take`).
    pub todo: Option<&'a offdesk_protocol::TodoInfo>,
    /// The person gave it out, though its Bot wrote it down.
    pub given: bool,
}

/// Create an item. A Bot actor always creates for itself; the owner must name the Bot.
/// The item inherits the Bot's Space.
pub fn create_item(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    bot_id: Option<&str>,
    new: &NewItem<'_>,
) -> Result<WorkItemRow, BotError> {
    create_item_with(conn, user_id, actor, bot_id, new, &ItemExtra::default())
}

pub fn create_item_with(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    bot_id: Option<&str>,
    new: &NewItem<'_>,
    extra: &ItemExtra<'_>,
) -> Result<WorkItemRow, BotError> {
    let bot_id = match (actor, bot_id.map(str::trim).filter(|b| !b.is_empty())) {
        (Actor::Bot(own), None) => own.as_str(),
        (Actor::Bot(own), Some(given)) if given == own => own.as_str(),
        (Actor::Bot(_), Some(_)) => {
            return Err(BotError::Forbidden("a bot can only add items to itself".into()));
        }
        (_, Some(given)) => given,
        (_, None) => return Err(BotError::Invalid("bot_id is required".into())),
    };
    let bot = get_bot(conn, user_id, bot_id)?
        .filter(|b| b.archived_at.is_none())
        .ok_or_else(|| BotError::NotFound("bot not found".into()))?;
    let tx = WriteTx::begin(conn)?;
    let id = insert_item(&tx, user_id, actor, &bot, new, extra)?;
    tx.commit()?;
    find_item(conn, user_id, &id)?.ok_or_else(|| BotError::NotFound("task not found".into()))
}

/// Validate and insert an item owned by `bot` (no transaction of its own, so a caller can
/// make it part of a bigger one). `actor` is who the `made` event is credited to.
pub(crate) fn insert_item(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    bot: &super::terminal_bots::TerminalBotRow,
    new: &NewItem<'_>,
    extra: &ItemExtra<'_>,
) -> Result<String, BotError> {
    let title = clean_title(new.title)?;
    let body = clean_field("body", new.body, true, MAX_BODY)?;
    let done_means = clean_field("done_means", new.done_means, true, MAX_DONE_MEANS)?;
    let status = new.status.unwrap_or("working");
    if !matches!(status, "planned" | "working") {
        return Err(BotError::Invalid("a new task starts as planned or working".into()));
    }
    let kind = extra.kind.map(str::trim).filter(|k| !k.is_empty()).unwrap_or("general");
    check_kind(kind)?;
    let number: i64 = conn.query_row(
        "SELECT COALESCE(MAX(number), 0) + 1 FROM bot_work_items WHERE user_id = ?1",
        params![user_id],
        |r| r.get(0),
    )?;
    let todo_id = extra.todo.map(|t| t.id.as_str());
    let shared: Option<i64> = match todo_id {
        Some(id) => conn.query_row("SELECT ref_seq FROM todos WHERE id = ?1", params![id], |r| r.get(0))?,
        None => None,
    };
    let ref_seq = match shared {
        Some(seq) => seq,
        None => super::local_task_refs::take_seq(conn)?,
    };
    let id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    conn.execute(
        "INSERT INTO bot_work_items
            (id, number, user_id, space_id, bot_id, title, body, done_means, status, created_at, updated_at,
             kind, requested_by_bot_id, ref_seq, todo_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10, ?11, ?12, ?13, ?14)",
        params![id, number, user_id, bot.space_id, bot.id, title, body, done_means, status, now, kind, extra.requested_by, ref_seq, todo_id],
    )?;
    let mut payload = json!({ "status": status, "title": title });
    if !body.is_empty() {
        payload["summary"] = json!(clip(&body, MADE_SUMMARY_CLIP));
    }
    if let Some(requester) = extra.requested_by {
        payload["requested_by"] = json!(requester);
    }
    if extra.given {
        payload["given"] = json!(true);
    }
    append_event(conn, &id, "made", actor, payload, now)?;
    Ok(id)
}

#[derive(Default)]
pub struct ItemPatch<'a> {
    pub title: Option<&'a str>,
    pub body: Option<&'a str>,
    pub done_means: Option<&'a str>,
    pub status: Option<&'a str>,
    pub waiting_on: Option<&'a str>,
    /// Close note / cancel reason / status comment; needs a status change.
    pub note: Option<&'a str>,
}

/// Apply a patch. Appends an `edited` event for field changes and a `status` event for
/// status / waiting_on changes; bumps `updated_at` when anything changed.
pub fn update_item(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    id_or_number: &str,
    patch: &ItemPatch<'_>,
) -> Result<WorkItemRow, BotError> {
    let item = find_item(conn, user_id, id_or_number)?
        .ok_or_else(|| BotError::NotFound("task not found".into()))?;
    check_actor(actor, &item.bot_id)?;
    if let Some(to) = patch.status.map(str::trim) {
        check_requested_item_rules(actor, item.requested_by_bot_id.as_deref(), &item.status, to)?;
        check_assigned_item_rules(actor, item.assigned, &item.status, to)?;
    }
    apply_patch(conn, user_id, actor, item, patch)
}

/// The patch itself, after the caller checked who may make it.
fn apply_patch(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    item: WorkItemRow,
    patch: &ItemPatch<'_>,
) -> Result<WorkItemRow, BotError> {
    let title = match patch.title {
        Some(t) => clean_title(t)?,
        None => item.title.clone(),
    };
    let body = match patch.body {
        Some(b) => clean_field("body", b, true, MAX_BODY)?,
        None => item.body.clone(),
    };
    let done_means = match patch.done_means {
        Some(d) => clean_field("done_means", d, true, MAX_DONE_MEANS)?,
        None => item.done_means.clone(),
    };
    let note = match patch.note {
        Some(n) => clean_field("note", n, true, MAX_CLOSE_NOTE)?,
        None => String::new(),
    };
    let new_waiting = match patch.waiting_on {
        Some(w) => Some(clean_field("waiting_on", w, false, MAX_WAITING_ON)?),
        None => None,
    };

    let to = patch.status.map(str::trim).unwrap_or(&item.status);
    let status_changes = to != item.status;
    if !note.is_empty() && !status_changes {
        return Err(BotError::Invalid("note needs a status change (use a comment instead)".into()));
    }
    // Waiting keeps its reason; every other status clears it.
    let waiting_on = if to == "waiting" {
        new_waiting.clone().unwrap_or_else(|| item.waiting_on.clone())
    } else {
        String::new()
    };
    if status_changes {
        check_transition(&item.status, to, actor, item.canceled_by_owner, &waiting_on, &note)?;
        // A Bot cannot park an item as `waiting` to bury the question it just asked.
        if to == "waiting"
            && item.status == "needs_you"
            && matches!(actor, Actor::Bot(_))
            && super::bot_asks::item_has_open_ask(conn, &item.id)?
        {
            return Err(BotError::Forbidden(
                "the owner has an open question on this item; it stays needs_you until they answer".into(),
            ));
        }
    } else if !is_valid_status(to) {
        return Err(BotError::Invalid(format!("invalid status '{to}'")));
    } else if to == "waiting" && waiting_on.is_empty() {
        return Err(BotError::Invalid("waiting requires waiting_on (what are you waiting for?)".into()));
    }

    let mut changed_fields = Vec::new();
    if title != item.title {
        changed_fields.push("title");
    }
    if body != item.body {
        changed_fields.push("body");
    }
    if done_means != item.done_means {
        changed_fields.push("done_means");
    }
    let status_event = status_changes || waiting_on != item.waiting_on;
    if changed_fields.is_empty() && !status_event {
        return Ok(item);
    }

    let now = now_ms();
    let (mut close_note, mut canceled_by_owner, mut closed_at) =
        (item.close_note.clone(), item.canceled_by_owner, item.closed_at);
    if status_changes {
        if is_open_status(to) {
            // Reopened (or still open): a close note and cancel flag no longer apply.
            close_note.clear();
            canceled_by_owner = false;
            closed_at = None;
        } else {
            close_note = note.clone();
            canceled_by_owner = to == "canceled" && matches!(actor, Actor::Owner);
            if is_open_status(&item.status) {
                closed_at = Some(now);
            }
        }
    }

    let tx = WriteTx::begin(conn)?;
    tx.execute(
        "UPDATE bot_work_items
         SET title = ?1, body = ?2, done_means = ?3, status = ?4, waiting_on = ?5, close_note = ?6,
             canceled_by_owner = ?7, closed_at = ?8, updated_at = ?9
         WHERE id = ?10",
        params![title, body, done_means, to, waiting_on, close_note, canceled_by_owner, closed_at, now, item.id],
    )?;
    if !changed_fields.is_empty() {
        append_event(&tx, &item.id, "edited", actor, json!({ "fields": changed_fields }), now)?;
    }
    if status_event {
        let mut payload = json!({ "from": item.status, "to": to });
        if !waiting_on.is_empty() {
            payload["waiting_on"] = json!(waiting_on);
        }
        if !note.is_empty() {
            payload["note"] = json!(note);
        }
        append_event(&tx, &item.id, "status", actor, payload, now)?;
    }
    if status_changes && !is_open_status(to) {
        // Closing (done / canceled) supersedes any open asks tied to this item
        // so stale decision cards never linger after work finishes.
        tx.execute(
            "UPDATE bot_asks SET status = 'superseded' WHERE item_id = ?1 AND status = 'open'",
            params![item.id],
        )?;
        // Closing (done / canceled) writes its journal line in the same transaction.
        super::bot_dossier::append_journal(
            &tx,
            user_id,
            item.space_id.as_deref(),
            &item.bot_id,
            &item.id,
            &item.task_ref,
            &title,
            to,
            &note,
            now,
        )?;
    }
    tx.commit()?;
    find_item(conn, user_id, &item.id)?.ok_or_else(|| BotError::NotFound("task not found".into()))
}

/// Append a comment event and bump the item's `updated_at`.
pub fn add_comment(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    id_or_number: &str,
    text: &str,
) -> Result<WorkItemEvent, BotError> {
    let item = find_item(conn, user_id, id_or_number)?
        .ok_or_else(|| BotError::NotFound("task not found".into()))?;
    check_actor(actor, &item.bot_id)?;
    let text = clean_field("comment", text, true, MAX_COMMENT)?;
    if text.is_empty() {
        return Err(BotError::Invalid("comment must not be empty".into()));
    }
    let now = now_ms();
    let tx = WriteTx::begin(conn)?;
    append_event(&tx, &item.id, "commented", actor, json!({ "text": text }), now)?;
    tx.execute("UPDATE bot_work_items SET updated_at = ?1 WHERE id = ?2", params![now, item.id])?;
    tx.commit()?;
    let events = list_events(conn, &item.id)?;
    events.into_iter().last().ok_or_else(|| BotError::NotFound("event not found".into()))
}

// --- review flow ---------------------------------------------------------------------------

pub const MAX_PR_URL: usize = 500;
/// How much of the body a `made` event carries as its summary.
const MADE_SUMMARY_CLIP: usize = 280;
pub const MAX_DIFF: usize = 20_000;
/// How much of a note goes into the line typed to the other Bot (the full text stays in
/// the item's event log).
const NOTICE_CLIP: usize = 800;

pub fn clip(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        text.to_string()
    } else {
        let mut out: String = text.chars().take(max).collect();
        out.push('…');
        out
    }
}

#[derive(Default)]
pub struct ReviewInput<'a> {
    pub pr: Option<&'a str>,
    pub diff: Option<&'a str>,
    pub note: Option<&'a str>,
}

/// What a review hand-back must carry: code items a PR or diff, other items a note.
pub fn check_review_evidence(kind: &str, pr: &str, diff: &str, note: &str) -> Result<(), BotError> {
    if kind == "code" {
        if pr.is_empty() && diff.is_empty() {
            return Err(BotError::Invalid("a code task needs a PR link (`pr`) or a `diff` to go to review".into()));
        }
    } else if note.is_empty() {
        return Err(BotError::Invalid("handing a task back for review needs a note saying what was done".into()));
    }
    Ok(())
}

/// Only the Bot that handed an item over, or the owner, may accept or reject it.
pub fn check_reviewer(actor: &Actor, requested_by_bot_id: Option<&str>) -> Result<(), BotError> {
    match actor {
        Actor::Bot(id) if requested_by_bot_id != Some(id.as_str()) => Err(BotError::Forbidden(
            "only the Bot that handed this item over (or the owner) can accept or reject it".into(),
        )),
        _ => Ok(()),
    }
}

fn live_bot(conn: &Connection, user_id: &str, bot_id: &str) -> rusqlite::Result<Option<super::terminal_bots::TerminalBotRow>> {
    Ok(get_bot(conn, user_id, bot_id)?.filter(|b| b.archived_at.is_none()))
}

/// The worker hands an item back: it moves to `review`, the evidence is kept as a `review`
/// event, and the requester (if any) is queued a notice. The owner may do this too.
pub fn review_item(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    id_or_number: &str,
    input: &ReviewInput<'_>,
) -> Result<WorkItemRow, BotError> {
    let item = find_item(conn, user_id, id_or_number)?
        .ok_or_else(|| BotError::NotFound("task not found".into()))?;
    check_actor(actor, &item.bot_id)?;
    if item.status == "review" {
        return Err(BotError::Conflict("this item is already in review".into()));
    }
    if !is_open_status(&item.status) {
        return Err(BotError::Invalid(format!("this task is {}; it cannot go to review", item.status)));
    }
    if item.status == "needs_you"
        && matches!(actor, Actor::Bot(_))
        && super::bot_asks::item_has_open_ask(conn, &item.id)?
    {
        return Err(BotError::Forbidden(
            "the owner has an open question on this item; it stays needs_you until they answer".into(),
        ));
    }
    let pr = clean_field("pr", input.pr.unwrap_or(""), false, MAX_PR_URL)?;
    if !pr.is_empty() && !(pr.starts_with("https://") || pr.starts_with("http://")) {
        return Err(BotError::Invalid("pr must be an http(s) link".into()));
    }
    let diff = clean_field("diff", input.diff.unwrap_or(""), true, MAX_DIFF)?;
    let note = clean_field("note", input.note.unwrap_or(""), true, MAX_CLOSE_NOTE)?;
    check_review_evidence(&item.kind, &pr, &diff, &note)?;

    let now = now_ms();
    let tx = WriteTx::begin(conn)?;
    tx.execute(
        "UPDATE bot_work_items SET status = 'review', waiting_on = '', close_note = '',
             canceled_by_owner = 0, closed_at = NULL, updated_at = ?1 WHERE id = ?2",
        params![now, item.id],
    )?;
    let mut status_payload = json!({ "from": item.status, "to": "review" });
    if !note.is_empty() {
        status_payload["note"] = json!(note);
    }
    append_event(&tx, &item.id, "status", actor, status_payload, now)?;
    let mut evidence = json!({});
    if !pr.is_empty() {
        evidence["pr"] = json!(pr);
    }
    if !diff.is_empty() {
        evidence["diff"] = json!(diff);
    }
    if !note.is_empty() {
        evidence["note"] = json!(note);
    }
    append_event(&tx, &item.id, "review", actor, evidence, now)?;
    if let Some(requester) = item.requested_by_bot_id.as_deref().filter(|r| *r != item.bot_id) {
        if let (Some(worker), Some(_)) = (live_bot(&tx, user_id, &item.bot_id)?, live_bot(&tx, user_id, requester)?) {
            let evidence_text = if pr.is_empty() { "附了 diff".to_string() } else { pr.clone() };
            let note_text = if note.is_empty() { String::new() } else { format!(" {}", clip(&note, NOTICE_CLIP)) };
            let n = &item.task_ref;
            let text = format!(
                "[Offdesk] @{} 交回 {n} 待审核：{evidence_text}{note_text}。对照验收标准检查后用 offdesk task accept {n} --note \"…\" 或 offdesk task reject {n} --note \"…\"",
                worker.handle
            );
            super::bot_messages::queue_notice(&tx, user_id, Some(&worker.id), requester, &item.id, &text)?;
        }
    }
    tx.commit()?;
    find_item(conn, user_id, &item.id)?.ok_or_else(|| BotError::NotFound("task not found".into()))
}

fn review_target(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    id_or_number: &str,
    note: &str,
    action: &str,
) -> Result<(WorkItemRow, String), BotError> {
    let item = find_item(conn, user_id, id_or_number)?
        .ok_or_else(|| BotError::NotFound("task not found".into()))?;
    check_reviewer(actor, item.requested_by_bot_id.as_deref())?;
    if item.status != "review" {
        return Err(BotError::Conflict(format!("only a task in review can be {action}ed (this one is {})", item.status)));
    }
    let note = clean_field("note", note, true, MAX_CLOSE_NOTE)?;
    if note.is_empty() {
        return Err(BotError::Invalid(format!("a note is required to {action} a task")));
    }
    Ok((item, note))
}

fn notify_worker(conn: &Connection, user_id: &str, actor: &Actor, item: &WorkItemRow, text: &str) {
    let from = actor.actor_ref();
    let queued = live_bot(conn, user_id, &item.bot_id)
        .map_err(BotError::from)
        .and_then(|bot| match bot {
            Some(worker) if Some(worker.id.as_str()) != from => {
                super::bot_messages::queue_notice(conn, user_id, from, &worker.id, &item.id, text)
                    .map(|_| ())
                    .map_err(BotError::from)
            }
            _ => Ok(()),
        });
    if let Err(error) = queued {
        tracing::warn!("review notice for {}: {error}", item.task_ref);
    }
}

/// The requester (or the owner) accepts a hand-back: review -> done, journal written, the
/// worker is told. A note is required.
pub fn accept_item(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    id_or_number: &str,
    note: &str,
) -> Result<WorkItemRow, BotError> {
    let (item, note) = review_target(conn, user_id, actor, id_or_number, note, "accept")?;
    let done = apply_patch(
        conn,
        user_id,
        actor,
        item.clone(),
        &ItemPatch { status: Some("done"), note: Some(&note), ..Default::default() },
    )?;
    if let Err(error) = super::bot_learning::record_work_item_outcome(
        conn,
        &item.bot_id,
        &item.task_ref,
        &item.title,
        &item.body,
        true,
        &note,
    ) {
        tracing::warn!("bot_learning outcome hook (accept) for {}: {error}", item.task_ref);
    }
    notify_worker(conn, user_id, actor, &item, &format!("[Offdesk] {} 已通过审核", item.task_ref));
    Ok(done)
}

/// The requester (or the owner) sends it back: review -> working, the note goes to the worker.
pub fn reject_item(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    id_or_number: &str,
    note: &str,
) -> Result<WorkItemRow, BotError> {
    let (item, note) = review_target(conn, user_id, actor, id_or_number, note, "reject")?;
    let back = apply_patch(
        conn,
        user_id,
        actor,
        item.clone(),
        &ItemPatch { status: Some("working"), note: Some(&note), ..Default::default() },
    )?;
    if let Err(error) = super::bot_learning::record_work_item_outcome(
        conn,
        &item.bot_id,
        &item.task_ref,
        &item.title,
        &item.body,
        false,
        &note,
    ) {
        tracing::warn!("bot_learning outcome hook (reject) for {}: {error}", item.task_ref);
    }
    if let Err(error) = super::bot_improvements::record_improvement(
        conn,
        user_id,
        &super::bot_improvements::NewImprovement {
            observation: &format!("工作项 {} 被退回：{}", item.task_ref, note),
            area: Some("unknown"),
            explicit_dedupe_key: Some(&format!("auto:reject:{}", item.bot_id)),
            key_label: Some(&format!("reject:{}", item.bot_id)),
            source: Some("hub_reject"),
            bot_id: Some(&item.bot_id),
            space_id: item.space_id.as_deref(),
            work_item_ref: Some(&item.task_ref),
            evidence_ref: Some(&format!("work-item:{}", item.task_ref)),
            ..Default::default()
        },
    ) {
        tracing::warn!("bot_improvements hook (reject) for {}: {error}", item.task_ref);
    }
    let text = format!(
        "[Offdesk] {n} 被退回，需要修改：{}。改完用 offdesk task review {n} 再次交回。",
        clip(&note, NOTICE_CLIP),
        n = item.task_ref
    );
    notify_worker(conn, user_id, actor, &item, &text);
    Ok(back)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::terminal_bots::tests::{add_terminal, test_conn};
    use crate::db::terminal_bots::{adopt_terminal, archive_bot, update_bot, AdoptRequest, BotPatch};
    use crate::db::spaces;

    fn bot(conn: &Connection, term: &str, name: &str) -> String {
        add_terminal(conn, term, "m1");
        adopt_terminal(
            conn,
            "u1",
            &AdoptRequest { terminal_id: term, name, role: None, handle: None, space_id: None, is_manager: false },
        )
        .unwrap()
        .id
    }

    fn new_item<'a>(title: &'a str) -> NewItem<'a> {
        NewItem { title, body: "", done_means: "", status: None }
    }

    fn make(conn: &Connection, bot_id: &str, title: &str) -> WorkItemRow {
        create_item(conn, "u1", &Actor::Bot(bot_id.to_string()), None, &new_item(title)).unwrap()
    }

    fn set_status(conn: &Connection, actor: &Actor, n: i64, status: &str, note: Option<&str>) -> Result<WorkItemRow, BotError> {
        update_item(
            conn,
            "u1",
            actor,
            &n.to_string(),
            &ItemPatch { status: Some(status), note, ..Default::default() },
        )
    }

    #[test]
    fn pure_transition_rules() {
        let bot = Actor::Bot("b1".into());
        let owner = Actor::Owner;
        // waiting needs waiting_on
        assert!(check_transition("working", "waiting", &bot, false, "", "").is_err());
        assert!(check_transition("working", "waiting", &bot, false, "  ", "").is_err());
        assert!(check_transition("working", "waiting", &bot, false, "CI", "").is_ok());
        // canceled needs a reason
        assert!(check_transition("working", "canceled", &owner, false, "", "").is_err());
        assert!(check_transition("working", "canceled", &owner, false, "", "no longer needed").is_ok());
        // done needs a note from working and review, but not from planned
        assert!(check_transition("review", "done", &bot, false, "", "").is_err());
        assert!(check_transition("working", "done", &bot, false, "", "").is_err());
        assert!(check_transition("review", "done", &bot, false, "", "shipped").is_ok());
        assert!(check_transition("planned", "done", &bot, false, "", "").is_ok());
        // bad status
        assert!(matches!(check_transition("working", "bogus", &bot, false, "", ""), Err(BotError::Invalid(_))));
        // owner-cancel reopen guard: bots forbidden, owner fine, bot cancel is reopenable
        assert!(matches!(
            check_transition("canceled", "working", &bot, true, "", ""),
            Err(BotError::Forbidden(_))
        ));
        assert!(matches!(
            check_transition("canceled", "done", &bot, true, "", "x"),
            Err(BotError::Forbidden(_))
        ));
        assert!(check_transition("canceled", "working", &owner, true, "", "").is_ok());
        assert!(check_transition("canceled", "working", &bot, false, "", "").is_ok());
        assert!(check_transition("done", "working", &bot, false, "", "").is_ok());
    }

    #[test]
    fn pure_actor_rule() {
        assert!(check_actor(&Actor::Owner, "b1").is_ok());
        assert!(check_actor(&Actor::System, "b1").is_ok());
        assert!(check_actor(&Actor::Bot("b1".into()), "b1").is_ok());
        assert!(matches!(check_actor(&Actor::Bot("b2".into()), "b1"), Err(BotError::Forbidden(_))));
    }

    #[test]
    fn pure_stale_derivation_with_planned_three_times() {
        let now = 100 * DAY_MS;
        // Fresh and just past the threshold for working.
        assert_eq!(stale_info("working", now - 2 * DAY_MS, now, 3), (false, 2));
        assert_eq!(stale_info("working", now - 3 * DAY_MS, now, 3), (false, 3));
        assert_eq!(stale_info("working", now - 3 * DAY_MS - 1, now, 3), (true, 3));
        assert_eq!(stale_info("waiting", now - 4 * DAY_MS, now, 3), (true, 4));
        assert_eq!(stale_info("needs_you", now - 4 * DAY_MS, now, 3), (true, 4));
        assert_eq!(stale_info("review", now - 4 * DAY_MS, now, 3), (true, 4));
        // Planned uses 3x.
        assert_eq!(stale_info("planned", now - 8 * DAY_MS, now, 3), (false, 8));
        assert_eq!(stale_info("planned", now - 9 * DAY_MS - 1, now, 3), (true, 9));
        // Closed items are never stale.
        assert_eq!(stale_info("done", now - 50 * DAY_MS, now, 3), (false, 0));
        assert_eq!(stale_info("canceled", now - 50 * DAY_MS, now, 3), (false, 0));
        // Custom threshold, clock skew.
        assert_eq!(stale_info("working", now - 2 * DAY_MS - 1, now, 1), (true, 2));
        assert_eq!(stale_info("working", now + DAY_MS, now, 3), (false, 0));
    }

    #[test]
    fn numbers_are_sequential_per_user_and_items_inherit_the_bot_space() {
        let conn = test_conn();
        spaces::create_space(&conn, "s-a", "u1", "A", None, None, None, 0).unwrap();
        let b = bot(&conn, "t1", "Probe");
        let one = make(&conn, &b, "first");
        let two = make(&conn, &b, "second");
        assert_eq!((one.number, two.number), (1, 2));
        assert_eq!(one.space_id, None, "no group Space: the Default Space is NULL");
        assert_eq!(one.status, "working");
        // Another user's numbering is independent.
        add_terminal(&conn, "t-u2", "m2");
        let b2 = adopt_terminal(
            &conn,
            "u2",
            &AdoptRequest { terminal_id: "t-u2", name: "Other", role: None, handle: None, space_id: None, is_manager: false },
        )
        .unwrap();
        let theirs = create_item(&conn, "u2", &Actor::Bot(b2.id), None, &new_item("x")).unwrap();
        assert_eq!(theirs.number, 1);
        // Lookup by number or id, scoped to the user.
        assert_eq!(find_item(&conn, "u1", "2").unwrap().unwrap().id, two.id);
        assert_eq!(find_item(&conn, "u1", "#2").unwrap().unwrap().id, two.id);
        assert_eq!(find_item(&conn, "u1", &two.id).unwrap().unwrap().number, 2);
        assert!(find_item(&conn, "u2", &two.id).unwrap().is_none());
        // Moving the Bot re-stamps its items.
        spaces::create_space(&conn, "s-b", "u1", "B", None, None, None, 1).unwrap();
        update_bot(&conn, "u1", &b, &BotPatch { space_id: Some(Some("s-b")), ..Default::default() }).unwrap();
        assert_eq!(find_item(&conn, "u1", "1").unwrap().unwrap().space_id.as_deref(), Some("s-b"));
        // Moving to Default re-stamps NULL.
        update_bot(&conn, "u1", &b, &BotPatch { space_id: Some(None), ..Default::default() }).unwrap();
        assert_eq!(find_item(&conn, "u1", "1").unwrap().unwrap().space_id, None);
        // New items follow the Bot's current Space.
        update_bot(&conn, "u1", &b, &BotPatch { space_id: Some(Some("s-a")), ..Default::default() }).unwrap();
        assert_eq!(make(&conn, &b, "later").space_id.as_deref(), Some("s-a"));
    }

    #[test]
    fn create_permissions_and_initial_status() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "A");
        let b = bot(&conn, "t2", "B");
        // A bot cannot add to another bot.
        assert!(matches!(
            create_item(&conn, "u1", &Actor::Bot(a.clone()), Some(&b), &new_item("x")),
            Err(BotError::Forbidden(_))
        ));
        // The owner must name a bot, and it must be live.
        assert!(matches!(create_item(&conn, "u1", &Actor::Owner, None, &new_item("x")), Err(BotError::Invalid(_))));
        assert!(create_item(&conn, "u1", &Actor::Owner, Some(&b), &new_item("x")).is_ok());
        assert!(matches!(
            create_item(&conn, "u2", &Actor::Owner, Some(&b), &new_item("x")),
            Err(BotError::NotFound(_))
        ));
        archive_bot(&conn, "u1", &b).unwrap();
        assert!(matches!(
            create_item(&conn, "u1", &Actor::Owner, Some(&b), &new_item("x")),
            Err(BotError::NotFound(_))
        ));
        // Initial status: planned or working only.
        let planned = create_item(
            &conn,
            "u1",
            &Actor::Bot(a.clone()),
            None,
            &NewItem { title: "p", body: "", done_means: "", status: Some("planned") },
        )
        .unwrap();
        assert_eq!(planned.status, "planned");
        assert!(create_item(
            &conn,
            "u1",
            &Actor::Bot(a),
            None,
            &NewItem { title: "p", body: "", done_means: "", status: Some("done") },
        )
        .is_err());
    }

    #[test]
    fn other_bot_is_forbidden_but_owner_and_owning_bot_can_change() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "A");
        let b = bot(&conn, "t2", "B");
        let item = make(&conn, &a, "mine");
        let other = Actor::Bot(b);
        assert!(matches!(set_status(&conn, &other, item.number, "review", None), Err(BotError::Forbidden(_))));
        assert!(matches!(
            update_item(&conn, "u1", &other, "1", &ItemPatch { title: Some("hijack"), ..Default::default() }),
            Err(BotError::Forbidden(_))
        ));
        assert!(matches!(add_comment(&conn, "u1", &other, "1", "hi"), Err(BotError::Forbidden(_))));
        assert!(set_status(&conn, &Actor::Bot(a), item.number, "review", None).is_ok());
        assert!(set_status(&conn, &Actor::Owner, item.number, "working", None).is_ok());
        // Nothing the forbidden bot tried left a trace.
        assert!(list_events(&conn, &item.id).unwrap().iter().all(|e| e.actor_ref.as_deref() != Some("b")));
        // Another user cannot see the item at all.
        assert!(matches!(
            update_item(&conn, "u2", &Actor::Owner, "1", &ItemPatch::default()),
            Err(BotError::NotFound(_))
        ));
    }

    #[test]
    fn waiting_needs_waiting_on_and_other_statuses_clear_it() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "A");
        let actor = Actor::Bot(a.clone());
        let item = make(&conn, &a, "t");
        assert!(matches!(set_status(&conn, &actor, item.number, "waiting", None), Err(BotError::Invalid(_))));
        let waiting = update_item(
            &conn,
            "u1",
            &actor,
            "1",
            &ItemPatch { status: Some("waiting"), waiting_on: Some("CI to finish"), ..Default::default() },
        )
        .unwrap();
        assert_eq!((waiting.status.as_str(), waiting.waiting_on.as_str()), ("waiting", "CI to finish"));
        // Clearing the reason while staying in waiting is refused.
        assert!(update_item(
            &conn,
            "u1",
            &actor,
            "1",
            &ItemPatch { waiting_on: Some("  "), ..Default::default() }
        )
        .is_err());
        // Changing the reason logs a status event.
        let changed = update_item(
            &conn,
            "u1",
            &actor,
            "1",
            &ItemPatch { waiting_on: Some("review from Sam"), ..Default::default() },
        )
        .unwrap();
        assert_eq!(changed.waiting_on, "review from Sam");
        let back = set_status(&conn, &actor, 1, "working", None).unwrap();
        assert_eq!(back.waiting_on, "");
    }

    #[test]
    fn done_and_cancel_need_notes_and_record_who_canceled() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "A");
        let actor = Actor::Bot(a.clone());
        make(&conn, &a, "one");
        make(&conn, &a, "two");
        assert!(set_status(&conn, &actor, 1, "done", None).is_err());
        let done = set_status(&conn, &actor, 1, "done", Some("merged in #12")).unwrap();
        assert_eq!((done.status.as_str(), done.close_note.as_str()), ("done", "merged in #12"));
        assert!(done.closed_at.is_some());
        assert!(!done.canceled_by_owner);
        // Cancel needs a reason; the owner's cancel is flagged.
        assert!(set_status(&conn, &Actor::Owner, 2, "canceled", None).is_err());
        let canceled = set_status(&conn, &Actor::Owner, 2, "canceled", Some("not needed")).unwrap();
        assert!(canceled.canceled_by_owner);
        assert_eq!(canceled.close_note, "not needed");
    }

    #[test]
    fn bot_cannot_reopen_owner_canceled_item_but_can_reopen_its_own_closures() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "A");
        let actor = Actor::Bot(a.clone());
        make(&conn, &a, "one");
        make(&conn, &a, "two");
        set_status(&conn, &Actor::Owner, 1, "canceled", Some("stop")).unwrap();
        assert!(matches!(set_status(&conn, &actor, 1, "working", None), Err(BotError::Forbidden(_))));
        assert!(matches!(set_status(&conn, &actor, 1, "done", Some("x")), Err(BotError::Forbidden(_))));
        // Still canceled.
        assert_eq!(find_item(&conn, "u1", "1").unwrap().unwrap().status, "canceled");
        // The owner can reopen; the flag and close note clear.
        let reopened = set_status(&conn, &Actor::Owner, 1, "working", None).unwrap();
        assert!(!reopened.canceled_by_owner);
        assert_eq!(reopened.close_note, "");
        assert!(reopened.closed_at.is_none());
        // A bot's own cancel is reopenable by the bot.
        set_status(&conn, &actor, 2, "canceled", Some("dup")).unwrap();
        assert!(!find_item(&conn, "u1", "2").unwrap().unwrap().canceled_by_owner);
        assert!(set_status(&conn, &actor, 2, "working", None).is_ok());
    }

    #[test]
    fn every_mutation_appends_an_event_with_the_actor_and_bumps_updated_at() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "A");
        let actor = Actor::Bot(a.clone());
        let item = make(&conn, &a, "t");
        // Back-date so the bump is observable.
        conn.execute("UPDATE bot_work_items SET updated_at = 1", []).unwrap();
        update_item(
            &conn,
            "u1",
            &actor,
            "1",
            &ItemPatch { title: Some("t2"), body: Some("details"), ..Default::default() },
        )
        .unwrap();
        assert!(find_item(&conn, "u1", "1").unwrap().unwrap().updated_at > 1);
        conn.execute("UPDATE bot_work_items SET updated_at = 1", []).unwrap();
        add_comment(&conn, "u1", &Actor::Owner, "1", "looks good").unwrap();
        assert!(find_item(&conn, "u1", "1").unwrap().unwrap().updated_at > 1);
        set_status(&conn, &actor, 1, "review", None).unwrap();

        let events = list_events(&conn, &item.id).unwrap();
        let kinds: Vec<_> = events.iter().map(|e| e.kind.as_str()).collect();
        assert_eq!(kinds, ["made", "edited", "commented", "status"]);
        assert_eq!(events.iter().map(|e| e.seq).collect::<Vec<_>>(), [1, 2, 3, 4]);
        assert_eq!((events[0].actor_kind.as_str(), events[0].actor_ref.as_deref()), ("bot", Some(a.as_str())));
        assert_eq!((events[2].actor_kind.as_str(), events[2].actor_ref.as_deref()), ("owner", None));
        assert_eq!(events[3].payload["from"], "working");
        assert_eq!(events[3].payload["to"], "review");
        // A no-op patch is not a mutation: no event.
        update_item(&conn, "u1", &actor, "1", &ItemPatch { title: Some("t2"), ..Default::default() }).unwrap();
        assert_eq!(list_events(&conn, &item.id).unwrap().len(), 4);
    }

    #[test]
    fn events_carry_the_actor_name_and_made_carries_a_summary() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "Alpha");
        let item = create_item(
            &conn,
            "u1",
            &Actor::Bot(a.clone()),
            None,
            &NewItem { title: "圣诞充值包买一送一", body: "活动页 + 充值包配置", done_means: "", status: None },
        )
        .unwrap();
        add_comment(&conn, "u1", &Actor::Owner, "1", "ok").unwrap();
        let events = list_events(&conn, &item.id).unwrap();
        assert_eq!(events[0].actor_name.as_deref(), Some("Alpha"));
        assert_eq!(events[0].actor_handle.as_deref(), Some("alpha"));
        assert_eq!(events[0].payload["title"], "圣诞充值包买一送一");
        assert_eq!(events[0].payload["summary"], "活动页 + 充值包配置");
        // The owner shows as their display name.
        assert_eq!((events[1].actor_kind.as_str(), events[1].actor_name.as_deref()), ("owner", Some("U1")));
        assert_eq!(events[1].actor_handle, None);

        // An archived Bot keeps its name; a Bot that is gone entirely resolves to nothing
        // (the app then shows a neutral label, never the raw id).
        archive_bot(&conn, "u1", &a).unwrap();
        assert_eq!(list_events(&conn, &item.id).unwrap()[0].actor_name.as_deref(), Some("Alpha"));
        conn.execute("UPDATE bot_work_item_events SET actor_ref = 'ad45ab29-gone' WHERE seq = 1", []).unwrap();
        let events = list_events(&conn, &item.id).unwrap();
        assert_eq!((events[0].actor_ref.as_deref(), events[0].actor_name.as_deref()), (Some("ad45ab29-gone"), None));
    }

    #[test]
    fn note_without_status_change_is_refused() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "A");
        make(&conn, &a, "t");
        let r = update_item(
            &conn,
            "u1",
            &Actor::Bot(a),
            "1",
            &ItemPatch { note: Some("hello"), ..Default::default() },
        );
        assert!(matches!(r, Err(BotError::Invalid(_))));
    }

    #[test]
    fn length_limits_refuse_and_never_truncate() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "A");
        let actor = Actor::Bot(a.clone());
        let cases: [(&str, usize); 3] = [("title", MAX_TITLE), ("body", MAX_BODY), ("done_means", MAX_DONE_MEANS)];
        for (field, max) in cases {
            let long = "x".repeat(max + 1);
            let ok = "x".repeat(max);
            let mk = |v: &str| {
                let mut n = NewItem { title: "t", body: "", done_means: "", status: None };
                match field {
                    "title" => n.title = v,
                    "body" => n.body = v,
                    _ => n.done_means = v,
                }
                create_item(&conn, "u1", &actor, None, &n)
            };
            assert!(matches!(mk(&long), Err(BotError::Invalid(m)) if m.contains(&format!("{field} is too long"))));
            let made = mk(&ok).unwrap();
            let stored = match field {
                "title" => made.title,
                "body" => made.body,
                _ => made.done_means,
            };
            assert_eq!(stored.chars().count(), max);
        }
        make(&conn, &a, "item");
        // Three valid items came from the loop above; this is the fourth.
        let number = "4".to_string();
        let r = update_item(
            &conn,
            "u1",
            &actor,
            &number,
            &ItemPatch { status: Some("waiting"), waiting_on: Some(&"w".repeat(MAX_WAITING_ON + 1)), ..Default::default() },
        );
        assert!(matches!(r, Err(BotError::Invalid(m)) if m.contains("waiting_on is too long")));
        let r = add_comment(&conn, "u1", &actor, &number, &"c".repeat(MAX_COMMENT + 1));
        assert!(matches!(r, Err(BotError::Invalid(m)) if m.contains("comment is too long")));
        let r = set_status(&conn, &actor, number.parse().unwrap(), "canceled", Some(&"n".repeat(MAX_CLOSE_NOTE + 1)));
        assert!(matches!(r, Err(BotError::Invalid(m)) if m.contains("note is too long")));
        // Nothing changed.
        assert_eq!(find_item(&conn, "u1", &number).unwrap().unwrap().status, "working");
        // Empty title refused.
        assert!(create_item(&conn, "u1", &actor, None, &new_item("  \u{1b}[0m ")).is_err());
    }

    #[test]
    fn text_is_sanitized_and_redacted_before_storage() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "A");
        let actor = Actor::Bot(a.clone());
        let item = create_item(
            &conn,
            "u1",
            &actor,
            None,
            &NewItem {
                title: "\u{1b}[1mDeploy\u{1b}[0m with sk-abcdefghijklmnop1234\nnow",
                body: "line1\u{0}\n\tline2 \u{1b}[31mred\u{1b}[0m ghp_A1b2C3d4E5f6G7h8I9j0",
                done_means: "AKIAIOSFODNN7EXAMPLE gone",
                status: None,
            },
        )
        .unwrap();
        assert_eq!(item.title, "Deploy with [redacted] now");
        assert_eq!(item.body, "line1\n\tline2 red [redacted]");
        assert_eq!(item.done_means, "[redacted] gone");
        let ev = add_comment(&conn, "u1", &actor, "1", "key xoxb-1234567890-abcdef \u{7}ok").unwrap();
        assert_eq!(ev.payload["text"], "key [redacted] ok");
        let done = set_status(&conn, &actor, 1, "done", Some("password in sk-abcdefghijklmnop1234")).unwrap();
        assert_eq!(done.close_note, "password in [redacted]");
    }

    #[test]
    fn list_filters_space_bot_status_and_closed_and_checks_space_ownership() {
        let conn = test_conn();
        spaces::create_space(&conn, "s-a", "u1", "A", None, None, None, 0).unwrap();
        spaces::create_space(&conn, "s-b", "u1", "B", None, None, None, 1).unwrap();
        spaces::create_space(&conn, "s-u2", "u2", "Theirs", None, None, None, 0).unwrap();
        let a = bot(&conn, "t1", "A");
        add_terminal(&conn, "t2", "m1");
        let b = adopt_terminal(
            &conn,
            "u1",
            &AdoptRequest { terminal_id: "t2", name: "B", role: None, handle: None, space_id: Some("s-b"), is_manager: false },
        )
        .unwrap()
        .id;
        make(&conn, &a, "in a");
        make(&conn, &b, "in b");
        make(&conn, &b, "closed b");
        update_item(&conn, "u1", &Actor::Owner, "3", &ItemPatch { status: Some("canceled"), note: Some("n"), ..Default::default() }).unwrap();

        let list = |f: ItemFilter<'_>| list_items(&conn, "u1", &f, now_ms(), 3).map(|v| v.len());
        assert_eq!(list(ItemFilter::default()).unwrap(), 2);
        assert_eq!(list(ItemFilter { include_closed: true, ..Default::default() }).unwrap(), 3);
        // Bot A has no Space (Default, NULL); bot B is in s-b; s-a is empty.
        assert_eq!(list(ItemFilter { scope: SpaceScope::Space("s-a"), ..Default::default() }).unwrap(), 0);
        assert_eq!(list(ItemFilter { scope: SpaceScope::Space("s-b"), ..Default::default() }).unwrap(), 1);
        assert_eq!(list(ItemFilter { scope: SpaceScope::Unscoped, ..Default::default() }).unwrap(), 1);
        assert_eq!(list(ItemFilter { bot_id: Some(&b), include_closed: true, ..Default::default() }).unwrap(), 2);
        assert_eq!(list(ItemFilter { status: Some("canceled"), ..Default::default() }).unwrap(), 1);
        assert_eq!(list(ItemFilter { status: Some("working"), ..Default::default() }).unwrap(), 2);
        assert!(matches!(list(ItemFilter { scope: SpaceScope::Space("s-u2"), ..Default::default() }), Err(BotError::NotFound(_))));
        assert!(matches!(list(ItemFilter { scope: SpaceScope::Space("nope"), ..Default::default() }), Err(BotError::NotFound(_))));
        assert!(matches!(list(ItemFilter { status: Some("bogus"), ..Default::default() }), Err(BotError::Invalid(_))));
    }

    #[test]
    fn stale_flag_comes_from_the_last_event() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "A");
        let actor = Actor::Bot(a.clone());
        make(&conn, &a, "working item");
        create_item(
            &conn,
            "u1",
            &actor,
            None,
            &NewItem { title: "planned item", body: "", done_means: "", status: Some("planned") },
        )
        .unwrap();
        let now = now_ms();
        let old = now - 4 * DAY_MS;
        // Both items have only a 4-day-old event.
        conn.execute("UPDATE bot_work_item_events SET at = ?1", params![old]).unwrap();
        let items = list_items(&conn, "u1", &ItemFilter::default(), now, DEFAULT_STALE_DAYS).unwrap();
        let by_number = |n: i64| items.iter().find(|i| i.item.number == n).unwrap();
        assert!(by_number(1).stale, "working item 4 days old is stale");
        assert_eq!(by_number(1).waited_days, 4);
        assert!(!by_number(2).stale, "planned items use 3x the threshold");
        // A comment resets the clock.
        add_comment(&conn, "u1", &Actor::Owner, "1", "still on it").unwrap();
        let items = list_items(&conn, "u1", &ItemFilter::default(), now_ms(), DEFAULT_STALE_DAYS).unwrap();
        assert!(!items.iter().find(|i| i.item.number == 1).unwrap().stale);
        // The view serializes the derived fields next to the row.
        let json = serde_json::to_value(&items[0]).unwrap();
        assert!(json.get("stale").is_some() && json.get("waited_days").is_some() && json.get("title").is_some());
    }

    #[test]
    fn accept_and_reject_work_items_update_matching_bot_lessons() {
        let conn = test_conn();
        let worker = bot(&conn, "t1", "Worker");
        let pending = crate::db::bot_learning::create_lesson(
            &conn,
            "u1",
            &Actor::Bot(worker.clone()),
            &worker,
            &crate::db::bot_learning::NewLesson {
                topic: "sqlite",
                title: "Check migration columns idempotently",
                summary: "Use column_exists before ALTER TABLE",
                source_kind: Some("study"),
                source_url: None,
                source_title: None,
                confidence: Some(0.5),
                supersedes_id: None,
            },
        )
        .unwrap();
        assert_eq!(pending.status, "pending");
        let lesson = crate::db::bot_learning::approve_lesson(
            &conn,
            "u1",
            &Actor::Owner,
            &worker,
            &pending.id,
        )
        .unwrap();
        assert_eq!(lesson.status, "active");
        let initial_score = lesson.score;

        // Item 1: review -> accept triggers helpful feedback on the matching lesson.
        let i1 = create_item(
            &conn,
            "u1",
            &Actor::Owner,
            Some(&worker),
            &NewItem {
                title: "Add SQLite migration for bot lessons",
                body: "Ensure column_exists guard",
                done_means: "tests pass",
                status: None,
            },
        )
        .unwrap();
        review_item(
            &conn,
            "u1",
            &Actor::Bot(worker.clone()),
            &i1.id,
            &ReviewInput { note: Some("ready"), ..Default::default() },
        )
        .unwrap();
        accept_item(&conn, "u1", &Actor::Owner, &i1.id, "looks solid").unwrap();

        let after_accept =
            crate::db::bot_learning::get_lesson(&conn, "u1", &Actor::Owner, &worker, &lesson.id).unwrap();
        assert_eq!(after_accept.lesson.helpful_count, 1);
        assert!(after_accept.lesson.score > initial_score);
        assert!(after_accept
            .events
            .iter()
            .any(|e| e.kind == "work_item_accepted" && e.ref_id.as_deref() == Some(i1.task_ref.as_str())));

        // Item 2: review -> reject triggers unhelpful feedback on the matching lesson.
        let i2 = create_item(
            &conn,
            "u1",
            &Actor::Owner,
            Some(&worker),
            &NewItem {
                title: "Fix SQLite migration index",
                body: "",
                done_means: "tests pass",
                status: None,
            },
        )
        .unwrap();
        review_item(
            &conn,
            "u1",
            &Actor::Bot(worker.clone()),
            &i2.id,
            &ReviewInput { note: Some("ready"), ..Default::default() },
        )
        .unwrap();
        reject_item(&conn, "u1", &Actor::Owner, &i2.id, "missing composite index").unwrap();

        let after_reject =
            crate::db::bot_learning::get_lesson(&conn, "u1", &Actor::Owner, &worker, &lesson.id).unwrap();
        assert_eq!(after_reject.lesson.unhelpful_count, 1);
        assert!(after_reject
            .events
            .iter()
            .any(|e| e.kind == "work_item_rejected" && e.ref_id.as_deref() == Some(i2.task_ref.as_str())));
    }
}
