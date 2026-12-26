//! `offdesk task`: one command for every task on the Hub, the person's to-dos and what Bots
//! took on (ODK-288). They're one list with one numbering; a Bot that takes a to-do on works
//! on that to-do. All of it works on a Hub without Offdesk Cloud. `offdesk item` is the old
//! name of the Bot's part and runs the same code.

use offdesk_protocol::LocalTaskRef;
use reqwest::Method;
use serde_json::{json, Value};

use crate::client::HubClient;
use crate::commands::draft::read_file_or_stdin;
use crate::commands::terminal_bots::{
    bot_for_terminal, bot_names, item_line, now_ms, parse_item_key, query_string, terminal_id_from_env, WorkItem,
};
use crate::commands::todo::{self, ListTodosQuery, PatchTodoPayload, TodoInfo, TodoView};
use crate::commands::{json_pretty, out_line};
use crate::CliError;

/// What a name on the command line stands for: a Bot's task, or a to-do nobody took on.
pub enum Found {
    Item(Box<WorkItem>),
    Todo(Box<TodoInfo>),
}

/// The item to ask about or hand over (`--item`). A to-do nobody took on is taken for it.
pub async fn item_id(client: &HubClient, raw: &str) -> Result<String, CliError> {
    match find(client, raw).await? {
        Found::Item(item) => Ok(item.id),
        Found::Todo(todo) => match taken(client, &todo).await? {
            Some(item) => Ok(item.id),
            None => Err(CliError::Usage(format!("no Bot has {} yet; `offdesk task take` it first", todo.name()))),
        },
    }
}

/// What a command did, to print.
pub struct Changed {
    pub line: String,
    pub raw: Value,
}

pub fn from_value<T: serde::de::DeserializeOwned>(value: Value) -> Result<T, CliError> {
    serde_json::from_value(value).map_err(|error| CliError::Protocol(format!("unexpected hub response: {error}")))
}

fn is_missing(error: &CliError) -> bool {
    error.to_string().contains("not found")
}

/// Eight digits or more are the start of an id (`task ls` showed those), not a number.
fn item_key(raw: &str) -> Option<String> {
    let key = parse_item_key(raw).ok()?;
    (!(key.len() >= 8 && key.bytes().all(|b| b.is_ascii_digit()))).then_some(key)
}

pub async fn find(client: &HubClient, raw: &str) -> Result<Found, CliError> {
    if let Some(key) = item_key(raw) {
        match client.call_bot::<WorkItem>(Method::GET, &format!("/work-items/{key}"), None, None).await {
            Ok(item) => return Ok(Found::Item(Box::new(item))),
            Err(error) if is_missing(&error) => {}
            Err(error) => return Err(error),
        }
    }
    Ok(Found::Todo(Box::new(todo::resolve_todo(client, raw).await?)))
}

fn item_changed(raw: Value) -> Result<Changed, CliError> {
    let item: WorkItem = from_value(raw.clone())?;
    let mut line = format!("{} {} -> {}", item.name(), item.title, item.status);
    if !item.waiting_on.is_empty() {
        line.push_str(&format!(" (waiting on: {})", item.waiting_on));
    }
    Ok(Changed { line: format!("{line}\nLink: {}", item.link()), raw })
}

fn todo_changed(todo: &TodoInfo) -> Result<Changed, CliError> {
    let line = format!("{} {} -> {}\nLink: {}", todo.name(), todo.title, todo.status, todo.link());
    let raw = serde_json::to_value(todo).map_err(|e| CliError::Protocol(e.to_string()))?;
    Ok(Changed { line, raw })
}

pub fn print(changed: &[Changed], json: bool) -> Result<(), CliError> {
    if changed.is_empty() {
        return Ok(());
    }
    if json {
        let raw: Vec<&Value> = changed.iter().map(|c| &c.raw).collect();
        out_line(&if raw.len() == 1 { json_pretty(raw[0])? } else { json_pretty(&raw)? });
    } else {
        for c in changed {
            out_line(&c.line);
        }
    }
    Ok(())
}

/// The Bot this runs in takes the person's to-do on.
pub async fn take(client: &HubClient, todo_id: &str, own: bool, done_means: Option<&str>, status: &str) -> Result<Value, CliError> {
    need_bot(client).await?;
    let terminal = terminal_id_from_env();
    let body = json!({ "todo_id": todo_id, "own": own, "done_means": done_means.unwrap_or(""), "status": status });
    let raw: Value = client
        .call_bot(Method::POST, "/work-items", Some(&body), terminal.as_deref())
        .await
        .map_err(|error| match error {
            CliError::Protocol(m) if m.contains("missing field `title`") => {
                CliError::Protocol("this hub can't do that yet — update the hub".into())
            }
            other => other,
        })?;
    Ok(raw)
}

/// `offdesk task take`: an own item stays as it is, so saying it twice does no harm.
pub async fn take_on(client: &HubClient, id: &str, done_means: Option<String>, json: bool) -> Result<(), CliError> {
    let id = match find(client, id).await? {
        Found::Todo(todo) => todo.id,
        Found::Item(item) => match item.todo_id.clone() {
            Some(todo_id) => todo_id,
            None => {
                return Err(CliError::Usage(format!(
                    "{} is a Bot's own task; hand it over with `offdesk handoff`",
                    item.name()
                )))
            }
        },
    };
    print(&[item_changed(take(client, &id, false, done_means.as_deref(), "working").await?)?], json)
}

/// The Bot's item for a task it starts to work on by saying how it's going. `None`: this isn't
/// a Bot, so the to-do itself is changed.
async fn taken(client: &HubClient, todo: &TodoInfo) -> Result<Option<WorkItem>, CliError> {
    let Some(terminal) = terminal_id_from_env() else { return Ok(None) };
    if bot_for_terminal(client, &terminal).await?.is_none() {
        return Ok(None);
    }
    from_value(take(client, &todo.id, false, None, "working").await?).map(Some)
}

/// A to-do's status that says what a Bot's (`working`, `review`, …) does, or itself.
pub fn todo_status(status: &str) -> &str {
    match status {
        "planned" => "open",
        "working" | "waiting" | "needs_you" => "in-progress",
        "review" => "in-review",
        other => other,
    }
}

/// And the other way: what a Bot's task takes.
pub fn item_status(status: &str) -> &str {
    match status {
        "open" | "not-started" => "planned",
        "in-progress" => "working",
        "in-review" => "review",
        other => other,
    }
}

async fn say(client: &HubClient, todo_id: &str, text: &str) -> Result<(), CliError> {
    let body = json!({ "body": text });
    client.call_bot::<Value>(Method::POST, &format!("/todos/{todo_id}/comments"), Some(&body), None).await.map(|_| ())
}

async fn patch_item(client: &HubClient, item: &WorkItem, status: &str, waiting_on: Option<&str>, note: Option<&str>) -> Result<Changed, CliError> {
    let terminal = terminal_id_from_env();
    let path = format!("/work-items/{}", item.id);
    // A note goes with a change of status; with none, it's a comment
    let same = item.status == status;
    let mut body = json!({ "status": status });
    if let Some(waiting_on) = waiting_on {
        body["waiting_on"] = json!(waiting_on);
    }
    if let Some(note) = note.filter(|_| !same) {
        body["note"] = json!(note);
    }
    let raw: Value = client.call_bot(Method::PATCH, &path, Some(&body), terminal.as_deref()).await?;
    if let Some(note) = note.filter(|_| same) {
        let body = json!({ "text": note });
        client.call_bot::<Value>(Method::POST, &format!("{path}/comments"), Some(&body), terminal.as_deref()).await?;
    }
    item_changed(raw)
}

/// Any change of status, of either kind of task.
pub async fn set(client: &HubClient, id: &str, status: &str, waiting_on: Option<&str>, note: Option<&str>) -> Result<Changed, CliError> {
    let to = item_status(status);
    let todo = match find(client, id).await? {
        Found::Item(item) => return patch_item(client, &item, to, waiting_on, note).await,
        Found::Todo(todo) => todo,
    };
    if matches!(to, "working" | "waiting" | "needs_you" | "review") {
        if let Some(item) = taken(client, &todo).await? {
            return patch_item(client, &item, to, waiting_on, note).await;
        }
    }
    let changed = match todo_status(status) {
        "done" => client.complete_todo(&todo.id).await?,
        "open" => client.reopen_todo(&todo.id).await?,
        other => {
            let patch = PatchTodoPayload { status: Some(other), ..Default::default() };
            client.patch_todo(&todo.id, &patch).await.map_err(todo::explain_cancel_error)?
        }
    };
    if let Some(text) = note.or(waiting_on).filter(|t| !t.trim().is_empty()) {
        say(client, &todo.id, text).await?;
    }
    todo_changed(&changed)
}

/// `done`, `cancel` and `undone` take several.
pub async fn set_all(client: &HubClient, ids: &[String], status: &str, note: Option<&str>, json: bool) -> Result<(), CliError> {
    let mut changed = Vec::with_capacity(ids.len());
    for id in ids {
        match set(client, id, status, None, note).await {
            Ok(one) => changed.push(one),
            Err(error) => {
                // Those before it are done all the same: say so before failing
                print(&changed, json)?;
                return Err(error);
            }
        }
    }
    print(&changed, json)
}

pub async fn need_bot(client: &HubClient) -> Result<(), CliError> {
    let is_bot = match terminal_id_from_env() {
        Some(id) => bot_for_terminal(client, &id).await?.is_some(),
        None => false,
    };
    is_bot.then_some(()).ok_or_else(|| CliError::Usage("only a Bot has tasks of its own: run this in a Bot's conversation".into()))
}

pub async fn comment(client: &HubClient, id: &str, text: &str) -> Result<(), CliError> {
    let name = match find(client, id).await? {
        Found::Item(item) => {
            let path = format!("/work-items/{}/comments", item.id);
            let terminal = terminal_id_from_env();
            client.call_bot::<Value>(Method::POST, &path, Some(&json!({ "text": text })), terminal.as_deref()).await?;
            item.name()
        }
        Found::Todo(todo) => {
            say(client, &todo.id, text).await?;
            todo.name()
        }
    };
    out_line(&format!("Commented on {name}"));
    Ok(())
}

/// `review`, `accept` or `reject`, with what `terminal_bots` made of the arguments.
pub async fn hand(client: &HubClient, id: &str, action: &str, payload: Value) -> Result<Changed, CliError> {
    let item = match find(client, id).await? {
        Found::Item(item) => item,
        Found::Todo(todo) => match (action, taken_for(client, action, &todo).await?) {
            (_, Some(item)) => Box::new(item),
            // Nobody took it on, so there's no Bot to tell: the to-do moves, the words stay with it
            (action, None) => {
                let status = match action {
                    "review" => "in-review",
                    "accept" => "done",
                    _ => "in-progress",
                };
                let text = [&payload["pr"], &payload["note"]].iter().filter_map(|v| v.as_str()).collect::<Vec<_>>().join("\n");
                return set(client, &todo.id, status, None, Some(&text)).await;
            }
        },
    };
    let path = format!("/work-items/{}/{action}", item.id);
    item_changed(client.call_bot(Method::POST, &path, Some(&payload), terminal_id_from_env().as_deref()).await?)
}

async fn taken_for(client: &HubClient, action: &str, todo: &TodoInfo) -> Result<Option<WorkItem>, CliError> {
    if action == "review" {
        taken(client, todo).await
    } else {
        Ok(None)
    }
}

/// The title and details of a Bot's own task; the rest is the person's list's.
pub async fn edit(client: &HubClient, item: &WorkItem, opts: todo::EditOptions) -> Result<(), CliError> {
    let body = match &opts.file {
        Some(path) => Some(read_file_or_stdin(path)?),
        None => opts.note.clone(),
    };
    let other = opts.due.is_some() || opts.clear_due || opts.priority.is_some() || opts.space.is_some() || opts.no_space
        || opts.draft.is_some() || !opts.add_tags.is_empty() || !opts.rm_tags.is_empty();
    if other || (opts.title.is_none() && body.is_none()) {
        return Err(CliError::Usage(format!("{} is a Bot's own task: only --title and --note can be changed", item.name())));
    }
    let mut patch = json!({});
    if let Some(title) = opts.title {
        patch["title"] = json!(title);
    }
    if let Some(body) = body {
        patch["body"] = json!(body);
    }
    let path = format!("/work-items/{}", item.id);
    let raw = client.call_bot(Method::PATCH, &path, Some(&patch), terminal_id_from_env().as_deref()).await?;
    print(&[item_changed(raw)?], opts.json)
}

// --- the list -------------------------------------------------------------------------------

pub struct Wanted {
    pub space_id: Option<String>,
    pub query: Option<String>,
    pub limit: Option<usize>,
}

/// The Bots' tasks a view of the list shows, with what the Hub said of each.
pub async fn items(client: &HubClient, view: TodoView, wanted: &Wanted) -> Result<Vec<(WorkItem, Value)>, CliError> {
    let mut query: Vec<(&str, String)> = Vec::new();
    match view {
        TodoView::Done | TodoView::Canceled => query.push(("status", view.as_str().into())),
        TodoView::All => query.push(("include_closed", "true".into())),
        _ => {}
    }
    if let Some(id) = &wanted.space_id {
        query.push(("space_id", id.clone()));
    }
    let path = format!("/work-items{}", query_string(&query));
    let raw: Vec<Value> = match client.call_bot(Method::GET, &path, None, None).await {
        Ok(raw) => raw,
        // A Hub from before Bots had any
        Err(CliError::Protocol(_)) => return Ok(Vec::new()),
        Err(error) => return Err(error),
    };
    let words: Vec<String> = wanted.query.iter().flat_map(|q| q.split_whitespace()).map(str::to_lowercase).collect();
    let mut out = Vec::new();
    for value in raw {
        let item: WorkItem = from_value(value.clone())?;
        let text = format!("{} {} {}", item.name(), item.title, item.body).to_lowercase();
        if words.iter().all(|word| text.contains(word.as_str())) {
            out.push((item, value));
        }
    }
    out.truncate(wanted.limit.unwrap_or(usize::MAX));
    Ok(out)
}

/// In a Bot's conversation its own tasks first; then the person's to-dos, then other Bots'.
/// A to-do a Bot took on is one line, where the Bot's is.
pub async fn print_list(
    client: &HubClient,
    todos: &[TodoInfo],
    items: &[(WorkItem, Value)],
    row: impl Fn(&TodoInfo) -> String,
) -> Result<(), CliError> {
    if items.is_empty() {
        for todo in todos {
            out_line(&row(todo));
        }
        if todos.is_empty() {
            out_line("no tasks");
        }
        return Ok(());
    }
    let me = match terminal_id_from_env() {
        Some(terminal) => bot_for_terminal(client, &terminal).await?.map(|bot| bot.id),
        None => None,
    };
    let (names, now) = (bot_names(client).await, now_ms());
    let shown = |item: &WorkItem| item_line(item, &names, now);
    let (mine, others): (Vec<&WorkItem>, Vec<&WorkItem>) =
        items.iter().map(|(item, _)| item).partition(|item| me.as_deref() == Some(item.bot_id.as_str()));
    let free: Vec<&TodoInfo> =
        todos.iter().filter(|t| !items.iter().any(|(item, _)| t.item_id.as_deref() == Some(item.id.as_str()))).collect();
    let sections = [
        ("Yours", mine.into_iter().map(shown).collect::<Vec<_>>()),
        ("The person's", free.into_iter().map(row).collect()),
        ("Bots'", others.into_iter().map(shown).collect()),
    ];
    for (title, lines) in sections.iter().filter(|(_, lines)| !lines.is_empty()) {
        out_line(&format!("{title}:"));
        for line in lines {
            out_line(&format!("  {line}"));
        }
    }
    Ok(())
}

// --- one piece of work, one task ----------------------------------------------------------

/// The letters and digits of a title, without its `#tags`.
fn letters(title: &str) -> Vec<char> {
    title
        .split_whitespace()
        .filter(|word| !word.starts_with('#') && !["a", "an", "the"].contains(&word.to_lowercase().as_str()))
        .flat_map(|word| word.chars())
        .filter(|c| c.is_alphanumeric() && !['的', '了'].contains(c))
        .flat_map(char::to_lowercase)
        .collect()
}

/// Whether two titles are most likely the same work said twice. Strict: other numbers
/// (`#12`/`#13`, `v1`/`v2`) are other work, however alike the rest is.
pub fn same_work(a: &str, b: &str) -> bool {
    let (a, b) = (letters(a), letters(b));
    if a.is_empty() || b.is_empty() {
        return false;
    }
    if a == b {
        return true;
    }
    let digits = |t: &[char]| t.iter().filter(|c| c.is_ascii_digit()).copied().collect::<Vec<_>>();
    if a.len().min(b.len()) < 4 || digits(&a) != digits(&b) {
        return false;
    }
    let pairs = |t: &[char]| t.windows(2).map(|w| (w[0], w[1])).collect::<Vec<_>>();
    let (left, mut right) = (pairs(&a), pairs(&b));
    let total = left.len() + right.len();
    let shared = left
        .iter()
        .filter(|pair| right.iter().position(|p| p == *pair).map(|at| right.swap_remove(at)).is_some())
        .count();
    shared * 2 * 100 >= total * 80
}

/// Stops an agent from writing down what's on the list already, and says which one it is.
/// Only in Offdesk's terminals: a script of the person's may add the same thing every day.
pub async fn check_new(client: &HubClient, title: &str) -> Result<(), CliError> {
    if terminal_id_from_env().is_none() {
        return Ok(());
    }
    // A look before adding, no more: whatever goes wrong with it, the task is still added
    let query = ListTodosQuery { view: Some("open".into()), today: Some(todo::local_today_str()), ..Default::default() };
    let todos = client.list_todos(&query).await.unwrap_or_default();
    let items: Vec<WorkItem> = client.call_bot(Method::GET, "/work-items", None, None).await.unwrap_or_default();
    let known = items
        .iter()
        .map(|i| (i.name(), &i.title, &i.status))
        .chain(todos.iter().filter(|t| t.item_id.is_none()).map(|t| (t.name(), &t.title, &t.status)));
    let alike: Vec<String> =
        known.filter(|(_, other, _)| same_work(title, other)).take(3).map(|(name, title, status)| format!("  {name}  {status}  {title}")).collect();
    let Some(first) = alike.first().and_then(|line| line.split_whitespace().next()) else {
        return Ok(());
    };
    Err(CliError::Usage(format!(
        "not added: this looks like a task that's open already\n{}\nWork on that one (`offdesk task take {first}`) or add to it (`offdesk task comment {first} --text \"…\"`). If yours is something else, add it with --new.",
        alike.join("\n")
    )))
}

/// `ODK-12` as people type it, for matching a to-do's number.
pub fn ref_of(raw: &str) -> Option<String> {
    let (prefix, seq) = LocalTaskRef::parse_ref(&raw.trim().trim_start_matches('#').to_ascii_uppercase())?;
    Some(LocalTaskRef::format_ref(&prefix, seq))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_same_work_said_twice_is_found_and_other_work_is_not() {
        for (a, b) in [
            ("Fix login page", "fix login page #web"),
            ("Fix the login page", "Fix login page"),
            ("修登录页的按钮", "修登录页按钮"),
        ] {
            assert!(same_work(a, b), "{a} / {b}");
        }
        for (a, b) in [
            ("Review PR 12", "Review PR 13"),
            ("Release v1.2", "Release v1.3"),
            ("Fix login page", "Fix logout flow"),
            ("修登录页", "修注册页"),
            ("a", "b"),
            ("", ""),
            ("#web", "#app"),
        ] {
            assert!(!same_work(a, b), "{a} / {b}");
        }
    }

    #[test]
    fn numbers_and_the_start_of_an_id_are_told_apart() {
        assert_eq!(item_key("12").as_deref(), Some("12"));
        assert_eq!(item_key("odk-12").as_deref(), Some("ODK-12"));
        assert_eq!(item_key("12345678"), None);
        assert_eq!(item_key("a1b2c3d4"), None);
        assert_eq!(ref_of("#odk-7").as_deref(), Some("ODK-7"));
    }

    #[test]
    fn statuses_go_by_either_name() {
        for (item, todo) in [("planned", "open"), ("working", "in-progress"), ("review", "in-review"), ("done", "done")] {
            assert_eq!((todo_status(item), item_status(todo)), (todo, item));
        }
        assert_eq!(todo_status("waiting"), "in-progress");
    }
}
