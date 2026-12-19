//! A Bot's dossier from inside its terminal: `offdesk dossier` (and `--hook` for agent
//! hooks), `memory`, `rule`, `soul` and `journal`. The actor is the Bot living in
//! `$OFFDESK_TERMINAL_ID`; the hub reads that header and resolves `me`.
//!
//! `--hook` must never fail the agent: any problem prints nothing and exits 0. It keeps a
//! cache file per terminal (`<cache dir>/offdesk/dossiers/<terminal>.json`) with the last
//! dossier fetched and the last version it printed, so a hub that is briefly unreachable
//! doesn't leave the agent without its rules, and `--changed` prints only what is new.

use std::io::{IsTerminal, Read};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use clap::Subcommand;
use reqwest::{Method, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::client::HubClient;
use crate::commands::terminal_bots::terminal_id_from_env;
use crate::resolve::short_id;
use crate::CliError;

/// Total time one hook fetch attempt may take.
const FETCH_TIMEOUT: Duration = Duration::from_secs(3);
/// A Bot that is still being adopted answers 404; the first hook waits this long for it.
const ADOPT_WAIT: Duration = Duration::from_secs(6);
const RETRY_EVERY: Duration = Duration::from_millis(750);

// --- clap definitions ---------------------------------------------------------------------

/// `offdesk memory ...`: what you have learned that is worth keeping.
#[derive(Subcommand)]
pub enum MemoryAction {
    /// Save a durable learning under a topic (secrets are redacted by the hub)
    Add {
        /// Short topic, e.g. `deploy` or `owner-preferences`
        #[arg(long)]
        topic: String,
        /// The note (`-` reads stdin)
        #[arg(required = true, num_args = 1..)]
        text: Vec<String>,
    },
    /// List your notes (default: all topics, not forgotten)
    #[command(visible_alias = "ls")]
    List {
        /// Only this topic
        #[arg(long)]
        topic: Option<String>,
        /// Include forgotten notes
        #[arg(long)]
        all: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Show the notes of a topic, or one note by id (a unique prefix is enough)
    Show {
        /// Topic or note id
        key: String,
    },
    /// Forget a note (the owner can restore it)
    Forget {
        /// Note id (a unique prefix is enough)
        id: String,
    },
}

/// `offdesk rule ...`: the owner's rules for you.
#[derive(Subcommand)]
pub enum RuleAction {
    /// Add a rule to your dossier (takes effect immediately)
    Propose {
        /// The rule
        #[arg(required = true, num_args = 1..)]
        text: Vec<String>,
    },
    /// List your rules with their status
    #[command(visible_alias = "ls")]
    List {
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Rewrite one of your rules (takes effect immediately)
    Edit {
        /// Rule id (a unique prefix is enough; `offdesk rule ls` shows them)
        id: String,
        /// The new text
        #[arg(required = true, num_args = 1..)]
        text: Vec<String>,
    },
    /// Remove one of your rules (takes effect immediately; the user still sees it as removed)
    #[command(visible_alias = "rm")]
    Remove {
        /// Rule id (a unique prefix is enough)
        id: String,
    },
}

/// `offdesk soul ...`: who you are.
#[derive(Subcommand)]
pub enum SoulAction {
    /// Print your SOUL (and a pending proposal, if any)
    Show,
    /// Update your SOUL (takes effect immediately; reads `--file`, else stdin)
    Propose {
        /// Read the proposal from this file
        #[arg(long)]
        file: Option<String>,
    },
}

// --- hub shapes ---------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
struct Dossier {
    version: i64,
    text: String,
}

#[derive(Debug, Clone, Deserialize)]
struct Soul {
    #[serde(default)]
    text: String,
    #[serde(default)]
    version: i64,
    #[serde(default)]
    proposed_text: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct Rule {
    id: String,
    text: String,
    #[serde(default)]
    status: String,
}

#[derive(Debug, Clone, Deserialize)]
struct Memory {
    id: String,
    #[serde(default)]
    topic: String,
    text: String,
    #[serde(default)]
    forgotten_at: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
struct Journal {
    #[serde(default)]
    line: String,
    #[serde(default)]
    link: Option<String>,
    #[serde(default)]
    at: i64,
}

// --- the hook's cache (pure, so it can be tested with a temp dir) ------------------------

/// What the cache file holds for one terminal.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Cache {
    pub version: i64,
    pub text: String,
    /// The newest version this terminal's agent was shown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub printed_version: Option<i64>,
}

/// `$XDG_CACHE_HOME`, else `~/.cache`.
pub fn cache_base() -> Option<PathBuf> {
    std::env::var_os("XDG_CACHE_HOME")
        .filter(|dir| !dir.is_empty())
        .map(PathBuf::from)
        .or_else(|| dirs::home_dir().map(|home| home.join(".cache")))
}

/// `<base>/offdesk/dossiers/<terminal>.json`; None for an id that isn't a plain file name.
pub fn cache_path(base: &Path, terminal_id: &str) -> Option<PathBuf> {
    let plain = !terminal_id.is_empty()
        && terminal_id.len() <= 64
        && terminal_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    plain.then(|| base.join("offdesk").join("dossiers").join(format!("{terminal_id}.json")))
}

pub fn read_cache(path: &Path) -> Option<Cache> {
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}

/// Writes the cache atomically, readable by this person only.
pub fn write_cache(path: &Path, cache: &Cache) -> std::io::Result<()> {
    use std::io::Write;
    use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
    let dir = path.parent().ok_or_else(|| std::io::Error::other("no cache directory"))?;
    std::fs::create_dir_all(dir)?;
    let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
    let tmp = dir.join(format!(
        ".{}.{}.tmp",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("dossier"),
        std::process::id()
    ));
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(&tmp)?;
    file.write_all(serde_json::to_string(cache).map_err(std::io::Error::other)?.as_bytes())?;
    file.sync_all()?;
    drop(file);
    std::fs::rename(&tmp, path)
}

/// What a hook prints for `fetched` (a fresh dossier, or the cached one when the hub
/// can't be reached), and the cache to store afterwards. `changed` prints only a version
/// newer than the last one printed, with a line saying so.
fn decide(fetched: &Dossier, previous: Option<&Cache>, changed: bool) -> (Option<String>, Cache) {
    let printed = previous.and_then(|c| c.printed_version);
    let print = if changed {
        printed.is_none_or(|p| fetched.version > p)
    } else {
        true
    };
    let output = print.then(|| {
        if changed {
            format!("档案有更新（v{}），以下是最新档案：\n\n{}", fetched.version, fetched.text)
        } else {
            fetched.text.clone()
        }
    });
    let cache = Cache {
        version: fetched.version,
        text: fetched.text.clone(),
        printed_version: if print { Some(fetched.version) } else { printed },
    };
    (output, cache)
}

// --- offdesk dossier ----------------------------------------------------------------------

enum Fetch {
    Got(Dossier),
    /// 404: this terminal is not (yet) a Bot.
    NotBot,
    Failed,
}

async fn fetch_once(client: &HubClient, terminal_id: &str) -> Fetch {
    let path = format!("/terminal-bots/by-terminal/{terminal_id}/dossier");
    let request = client
        .bot_request(Method::GET, &path, None, Some(terminal_id))
        .timeout(FETCH_TIMEOUT);
    let Ok(response) = request.send().await else {
        return Fetch::Failed;
    };
    match response.status() {
        StatusCode::NOT_FOUND => Fetch::NotBot,
        status if status.is_success() => match response.json::<Dossier>().await {
            Ok(dossier) => Fetch::Got(dossier),
            Err(_) => Fetch::Failed,
        },
        _ => Fetch::Failed,
    }
}

/// Fetches the dossier. With `retry`, a 404 is tried again for up to `ADOPT_WAIT`: the
/// terminal of a Bot started from the create dialog exists a moment before it is adopted.
async fn fetch_dossier(client: &HubClient, terminal_id: &str, retry: bool) -> Fetch {
    let started = Instant::now();
    loop {
        match fetch_once(client, terminal_id).await {
            Fetch::NotBot if retry && started.elapsed() + RETRY_EVERY < ADOPT_WAIT => {
                tokio::time::sleep(RETRY_EVERY).await;
            }
            other => return other,
        }
    }
}

/// Drops whatever the agent piped to a hook (a JSON event), without ever waiting on it.
fn discard_stdin() {
    let stdin = std::io::stdin();
    if stdin.is_terminal() {
        return;
    }
    let (done, wait) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = std::io::stdin().lock().take(1 << 20).read_to_end(&mut Vec::new());
        let _ = done.send(());
    });
    let _ = wait.recv_timeout(Duration::from_millis(500));
}

fn print_text(text: &str) {
    super::out_line(text.trim_end_matches('\n'));
}

/// `offdesk dossier`, and `--hook [--changed]` for agent hooks. `client` is None when the
/// CLI has no usable hub config: the hook then falls back to its cache.
pub async fn dossier(client: Option<&HubClient>, hook: bool, changed: bool) -> Result<(), CliError> {
    if !hook {
        let terminal = terminal_id_from_env().ok_or_else(|| {
            CliError::Usage(format!(
                "`offdesk dossier` must run inside a Bot's terminal ($OFFDESK_TERMINAL_ID is not set); \
                 adopt this terminal as a Bot first (`offdesk bot adopt`)"
            ))
        })?;
        let client = client.ok_or_else(|| CliError::Config("no hub configured".into()))?;
        let found: Dossier = client
            .call_bot(Method::GET, "/terminal-bots/me/dossier", None, Some(&terminal))
            .await?;
        print_text(&found.text);
        return Ok(());
    }
    hook_run(client, changed).await;
    Ok(())
}

async fn hook_run(client: Option<&HubClient>, changed: bool) {
    discard_stdin();
    let Some(terminal) = terminal_id_from_env() else {
        return;
    };
    let path = cache_base().and_then(|base| cache_path(&base, &terminal));
    let previous = path.as_deref().and_then(read_cache);
    // A mid-session check must be quick; only the first one waits for adoption
    let fetched = match client {
        Some(client) => fetch_dossier(client, &terminal, !changed).await,
        None => Fetch::Failed,
    };
    let dossier = match fetched {
        Fetch::Got(dossier) => dossier,
        Fetch::NotBot => return,
        // The hub didn't answer: the last dossier it did
        Fetch::Failed => match &previous {
            Some(cache) => Dossier { version: cache.version, text: cache.text.clone() },
            None => return,
        },
    };
    let (output, cache) = decide(&dossier, previous.as_ref(), changed);
    if let Some(text) = output {
        print_text(&text);
    }
    if let Some(path) = path {
        if Some(&cache) != previous.as_ref() {
            let _ = write_cache(&path, &cache);
        }
    }
}

// --- memory / rule / soul / journal -------------------------------------------------------

fn need_bot_terminal(what: &str) -> Result<String, CliError> {
    terminal_id_from_env().ok_or_else(|| {
        CliError::Usage(format!(
            "{what} must run inside a Bot's terminal ($OFFDESK_TERMINAL_ID is not set)"
        ))
    })
}

fn from_value<T: for<'de> Deserialize<'de>>(value: Value) -> Result<T, CliError> {
    serde_json::from_value(value)
        .map_err(|e| CliError::Protocol(format!("unexpected hub response: {e}")))
}

fn read_stdin() -> Result<String, CliError> {
    let mut buf = String::new();
    std::io::stdin()
        .read_to_string(&mut buf)
        .map_err(|e| CliError::Usage(format!("failed to read stdin: {e}")))?;
    Ok(buf)
}

/// Words from the command line as one text; a lone `-` reads stdin.
fn joined_text(words: Vec<String>) -> Result<String, CliError> {
    let text = if words.len() == 1 && words[0] == "-" { read_stdin()? } else { words.join(" ") };
    let text = text.trim().to_string();
    if text.is_empty() {
        return Err(CliError::Usage("the text is empty".into()));
    }
    Ok(text)
}

fn one_line(text: &str, max: usize) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= max {
        flat
    } else {
        format!("{}…", flat.chars().take(max).collect::<String>())
    }
}

/// The notes a `show`/`forget` key means: an exact id or unique id prefix (one note), or,
/// when `by_topic`, every note of that topic (case-insensitive).
fn resolve_memories<'a>(key: &str, memories: &'a [Memory], by_topic: bool) -> Result<Vec<&'a Memory>, CliError> {
    let key = key.trim();
    if key.is_empty() {
        return Err(CliError::Usage("give a topic or note id".into()));
    }
    if let Some(memory) = memories.iter().find(|m| m.id == key) {
        return Ok(vec![memory]);
    }
    let by_id: Vec<&Memory> = memories.iter().filter(|m| m.id.starts_with(key)).collect();
    match by_id.len() {
        1 => return Ok(by_id),
        n if n > 1 => {
            return Err(CliError::Usage(format!("'{key}' matches {n} notes: use a longer id")));
        }
        _ => {}
    }
    if by_topic {
        let topic: Vec<&Memory> = memories.iter().filter(|m| m.topic.eq_ignore_ascii_case(key)).collect();
        if !topic.is_empty() {
            return Ok(topic);
        }
    }
    Err(CliError::Usage(format!("no note matching '{key}'")))
}

pub async fn run_memory(client: &HubClient, action: MemoryAction) -> Result<(), CliError> {
    let terminal = need_bot_terminal("`offdesk memory`")?;
    let terminal = Some(terminal.as_str());
    match action {
        MemoryAction::Add { topic, text } => {
            let text = joined_text(text)?;
            let raw: Value = client
                .call_bot(Method::POST, "/terminal-bots/me/memories", Some(&json!({ "topic": topic, "text": text })), terminal)
                .await?;
            let memory: Memory = from_value(raw)?;
            super::out_line(&format!("saved {} [{}]", short_id(&memory.id), memory.topic));
        }
        MemoryAction::List { topic, all, json } => {
            let mut query = Vec::new();
            if all {
                query.push("include_forgotten=true".to_string());
            }
            if let Some(topic) = topic.as_deref().map(str::trim).filter(|t| !t.is_empty()) {
                query.push(format!("topic={}", crate::commands::terminal_bots::urlencode(topic)));
            }
            let suffix = if query.is_empty() { String::new() } else { format!("?{}", query.join("&")) };
            let raw: Value = client
                .call_bot(Method::GET, &format!("/terminal-bots/me/memories{suffix}"), None, terminal)
                .await?;
            if json {
                super::out_line(&super::json_pretty(&raw)?);
            } else {
                let memories: Vec<Memory> = from_value(raw)?;
                if memories.is_empty() {
                    super::out_line("(no notes)");
                }
                for memory in memories {
                    let forgotten = if memory.forgotten_at.is_some() { " (forgotten)" } else { "" };
                    super::out_line(&format!(
                        "{}  [{}]{} {}",
                        short_id(&memory.id),
                        memory.topic,
                        forgotten,
                        one_line(&memory.text, 100)
                    ));
                }
            }
        }
        MemoryAction::Show { key } => {
            let raw: Value = client.call_bot(Method::GET, "/terminal-bots/me/memories", None, terminal).await?;
            let memories: Vec<Memory> = from_value(raw)?;
            for (i, memory) in resolve_memories(&key, &memories, true)?.into_iter().enumerate() {
                if i > 0 {
                    super::out_line("");
                }
                super::out_line(&format!("[{}] {}", memory.topic, short_id(&memory.id)));
                super::out_line(&memory.text);
            }
        }
        MemoryAction::Forget { id } => {
            let raw: Value = client.call_bot(Method::GET, "/terminal-bots/me/memories", None, terminal).await?;
            let memories: Vec<Memory> = from_value(raw)?;
            let target = resolve_memories(&id, &memories, false)?[0].id.clone();
            let _: Value = client
                .call_bot(Method::POST, &format!("/terminal-bots/me/memories/{target}/forget"), Some(&json!({})), terminal)
                .await?;
            super::out_line(&format!("forgot {}", short_id(&target)));
        }
    }
    Ok(())
}

/// The rule an `edit`/`remove` key means: an exact id or a unique id prefix.
fn resolve_rule<'a>(key: &str, rules: &'a [Rule]) -> Result<&'a Rule, CliError> {
    let key = key.trim();
    if key.is_empty() {
        return Err(CliError::Usage("give a rule id (`offdesk rule ls` shows them)".into()));
    }
    if let Some(rule) = rules.iter().find(|r| r.id == key) {
        return Ok(rule);
    }
    let matches: Vec<&Rule> = rules.iter().filter(|r| r.id.starts_with(key)).collect();
    match matches.as_slice() {
        [one] => Ok(one),
        [] => Err(CliError::Usage(format!("no rule matching '{key}' (`offdesk rule ls` shows them)"))),
        many => Err(CliError::Usage(format!("'{key}' matches {} rules: use a longer id", many.len()))),
    }
}

pub async fn run_rule(client: &HubClient, action: RuleAction) -> Result<(), CliError> {
    let terminal = need_bot_terminal("`offdesk rule`")?;
    let terminal = Some(terminal.as_str());
    match action {
        RuleAction::Propose { text } => {
            let text = joined_text(text)?;
            let raw: Value = client
                .call_bot(Method::POST, "/terminal-bots/me/rules/propose", Some(&json!({ "text": text })), terminal)
                .await?;
            let rule: Rule = from_value(raw)?;
            if rule.status == "active" {
                super::out_line(&format!("added rule {} (active immediately)", short_id(&rule.id)));
            } else {
                super::out_line(&format!(
                    "proposed rule {}: the owner will see a 确认 card; it applies only once confirmed.",
                    short_id(&rule.id)
                ));
            }
        }
        RuleAction::List { json } => {
            let raw: Value = client.call_bot(Method::GET, "/terminal-bots/me/rules", None, terminal).await?;
            if json {
                super::out_line(&super::json_pretty(&raw)?);
            } else {
                let rules: Vec<Rule> = from_value(raw)?;
                if rules.is_empty() {
                    super::out_line("(no rules)");
                }
                for rule in rules {
                    super::out_line(&format!("{}  [{}] {}", short_id(&rule.id), rule.status, one_line(&rule.text, 120)));
                }
            }
        }
        RuleAction::Edit { id, text } => {
            let text = joined_text(text)?;
            let raw: Value = client.call_bot(Method::GET, "/terminal-bots/me/rules", None, terminal).await?;
            let rules: Vec<Rule> = from_value(raw)?;
            let target = resolve_rule(&id, &rules)?.id.clone();
            let raw: Value = client
                .call_bot(Method::PATCH, &format!("/terminal-bots/me/rules/{target}"), Some(&json!({ "text": text })), terminal)
                .await?;
            let rule: Rule = from_value(raw)?;
            super::out_line(&format!("edited rule {} (active immediately): {}", short_id(&rule.id), one_line(&rule.text, 120)));
        }
        RuleAction::Remove { id } => {
            let raw: Value = client.call_bot(Method::GET, "/terminal-bots/me/rules", None, terminal).await?;
            let rules: Vec<Rule> = from_value(raw)?;
            let target = resolve_rule(&id, &rules)?.id.clone();
            let _: Value = client.call_bot(Method::DELETE, &format!("/terminal-bots/me/rules/{target}"), None, terminal).await?;
            super::out_line(&format!("removed rule {}", short_id(&target)));
        }
    }
    Ok(())
}

pub async fn run_soul(client: &HubClient, action: SoulAction) -> Result<(), CliError> {
    let terminal = need_bot_terminal("`offdesk soul`")?;
    let terminal = Some(terminal.as_str());
    match action {
        SoulAction::Show => {
            let raw: Value = client.call_bot(Method::GET, "/terminal-bots/me/soul", None, terminal).await?;
            let soul: Soul = from_value(raw)?;
            if soul.text.trim().is_empty() {
                super::out_line("(no SOUL yet; `offdesk soul propose` writes one and applies immediately)");
            } else {
                super::out_line(&format!("SOUL v{}", soul.version));
                super::out_line(soul.text.trim_end());
            }
            if let Some(proposed) = soul.proposed_text.filter(|t| !t.trim().is_empty()) {
                super::out_line("\n待确认的提案：");
                super::out_line(proposed.trim_end());
            }
        }
        SoulAction::Propose { file } => {
            let text = match file.as_deref() {
                Some("-") | None => {
                    if file.is_none() && std::io::stdin().is_terminal() {
                        return Err(CliError::Usage(
                            "pipe the proposal on stdin or pass --file <path>".into(),
                        ));
                    }
                    read_stdin()?
                }
                Some(path) => std::fs::read_to_string(path)
                    .map_err(|e| CliError::Usage(format!("cannot read {path}: {e}")))?,
            };
            let text = text.trim().to_string();
            if text.is_empty() {
                return Err(CliError::Usage("the proposal is empty".into()));
            }
            let raw: Value = client
                .call_bot(Method::POST, "/terminal-bots/me/soul/propose", Some(&json!({ "text": text })), terminal)
                .await?;
            let soul: Soul = from_value(raw)?;
            if soul.proposed_text.is_none() {
                super::out_line(&format!("updated SOUL (v{}, active immediately)", soul.version));
            } else {
                super::out_line("proposed a new SOUL: the owner will see a 确认 card; it applies only once confirmed.");
            }
        }
    }
    Ok(())
}

pub async fn run_journal(client: &HubClient, limit: i64) -> Result<(), CliError> {
    let terminal = need_bot_terminal("`offdesk journal`")?;
    let raw: Value = client
        .call_bot(
            Method::GET,
            &format!("/terminal-bots/me/journal?limit={}", limit.clamp(1, 500)),
            None,
            Some(&terminal),
        )
        .await?;
    let lines: Vec<Journal> = from_value(raw)?;
    if lines.is_empty() {
        super::out_line("(journal is empty)");
    }
    for entry in lines {
        let link = entry.link.map(|l| format!(" {l}")).unwrap_or_default();
        let when = chrono_free_date(entry.at);
        super::out_line(&format!("{when}  {}{link}", entry.line));
    }
    Ok(())
}

/// `YYYY-MM-DD` (UTC) from epoch milliseconds, without a date crate.
fn chrono_free_date(ms: i64) -> String {
    let days = ms.div_euclid(86_400_000);
    // Civil-from-days (Howard Hinnant)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{y:04}-{m:02}-{d:02}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("offdesk-dossier-{name}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn dossier(version: i64, text: &str) -> Dossier {
        Dossier { version, text: text.into() }
    }

    #[test]
    fn cache_paths_take_plain_ids_only() {
        let base = Path::new("/c");
        assert_eq!(
            cache_path(base, "abc-123").unwrap(),
            PathBuf::from("/c/offdesk/dossiers/abc-123.json")
        );
        for bad in ["", "../x", "a/b", "a b", "a.b"] {
            assert!(cache_path(base, bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn the_session_start_hook_always_prints_and_records_the_version() {
        let (out, cache) = decide(&dossier(3, "text v3"), None, false);
        assert_eq!(out.as_deref(), Some("text v3"));
        assert_eq!(cache, Cache { version: 3, text: "text v3".into(), printed_version: Some(3) });
        // Again (resume, compact): printed again, even with nothing new
        let (out, _) = decide(&dossier(3, "text v3"), Some(&cache), false);
        assert_eq!(out.as_deref(), Some("text v3"));
    }

    #[test]
    fn the_changed_hook_prints_only_a_newer_version_once() {
        let seen = Cache { version: 3, text: "old".into(), printed_version: Some(3) };
        let (out, cache) = decide(&dossier(3, "old"), Some(&seen), true);
        assert_eq!(out, None);
        assert_eq!(cache.printed_version, Some(3));
        let (out, cache) = decide(&dossier(4, "new"), Some(&seen), true);
        assert_eq!(out.as_deref(), Some("档案有更新（v4），以下是最新档案：\n\nnew"));
        assert_eq!(cache, Cache { version: 4, text: "new".into(), printed_version: Some(4) });
        let (out, _) = decide(&dossier(4, "new"), Some(&cache), true);
        assert_eq!(out, None);
        // An older answer (a stale hub) never prints and never lowers the record
        let (out, kept) = decide(&dossier(2, "stale"), Some(&cache), true);
        assert_eq!(out, None);
        assert_eq!(kept.printed_version, Some(4));
        // Nothing printed yet in this terminal: the first change check prints
        let (out, _) = decide(&dossier(1, "first"), None, true);
        assert!(out.unwrap().starts_with("档案有更新（v1）"));
    }

    #[test]
    fn the_cache_file_round_trips_and_is_private() {
        use std::os::unix::fs::PermissionsExt;
        let base = temp_dir("cache");
        let path = cache_path(&base, "11111111-1111-4111-8111-111111111111").unwrap();
        assert_eq!(read_cache(&path), None);
        let cache = Cache { version: 7, text: "档案".into(), printed_version: Some(6) };
        write_cache(&path, &cache).unwrap();
        assert_eq!(read_cache(&path), Some(cache.clone()));
        assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        // Replaced in place, no temp file left behind
        write_cache(&path, &Cache { printed_version: None, ..cache }).unwrap();
        assert_eq!(read_cache(&path).unwrap().printed_version, None);
        assert_eq!(std::fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);
        // A broken file reads as no cache
        std::fs::write(&path, "{nope").unwrap();
        assert_eq!(read_cache(&path), None);
    }

    #[test]
    fn a_hook_outside_a_bot_terminal_prints_nothing_and_succeeds() {
        // No $OFFDESK_TERMINAL_ID: the hook returns before it looks at any hub or cache
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let had = std::env::var_os("OFFDESK_TERMINAL_ID");
        std::env::remove_var("OFFDESK_TERMINAL_ID");
        let result = runtime.block_on(dossier_for_test());
        if let Some(value) = had {
            std::env::set_var("OFFDESK_TERMINAL_ID", value);
        }
        assert!(result.is_ok());
    }

    async fn dossier_for_test() -> Result<(), CliError> {
        super::dossier(None, true, false).await
    }

    #[test]
    fn a_note_key_means_an_id_a_prefix_or_a_topic() {
        let note = |id: &str, topic: &str| Memory { id: id.into(), topic: topic.into(), text: "t".into(), forgotten_at: None };
        let notes = vec![note("aaaa1111", "deploy"), note("aaaa2222", "Deploy"), note("bbbb3333", "style")];
        let ids = |found: Vec<&Memory>| found.iter().map(|m| m.id.clone()).collect::<Vec<_>>();
        assert_eq!(ids(resolve_memories("bbbb", &notes, false).unwrap()), ["bbbb3333"]);
        assert_eq!(ids(resolve_memories("aaaa2222", &notes, false).unwrap()), ["aaaa2222"]);
        assert!(resolve_memories("aaaa", &notes, true).is_err(), "ambiguous prefix");
        assert_eq!(ids(resolve_memories("DEPLOY", &notes, true).unwrap()), ["aaaa1111", "aaaa2222"]);
        assert!(resolve_memories("deploy", &notes, false).is_err(), "forget never goes by topic");
        assert!(resolve_memories(" ", &notes, true).is_err());
    }

    #[test]
    fn a_rule_key_means_an_id_or_a_unique_prefix() {
        let rule = |id: &str| Rule { id: id.into(), text: "x".into(), status: "active".into() };
        let rules = vec![rule("ab12-1"), rule("ab34-2"), rule("cd56-3")];
        assert_eq!(resolve_rule("cd", &rules).unwrap().id, "cd56-3");
        assert_eq!(resolve_rule("ab34-2", &rules).unwrap().id, "ab34-2");
        assert!(resolve_rule("ab", &rules).is_err(), "ambiguous prefix");
        assert!(resolve_rule("zz", &rules).is_err());
        assert!(resolve_rule("  ", &rules).is_err());
    }

    #[test]
    fn dates_come_from_epoch_milliseconds() {
        assert_eq!(chrono_free_date(0), "1970-01-01");
        assert_eq!(chrono_free_date(1_796_428_800_000), "2026-12-05");
    }
}
