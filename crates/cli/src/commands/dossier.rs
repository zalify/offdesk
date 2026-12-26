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
        /// Save as cross-customer global Bot memory instead of the current session's scope
        #[arg(long)]
        global: bool,
        /// Optional memory kind (e.g. `note`, `profile`, `decision`, `preference`)
        #[arg(long)]
        kind: Option<String>,
        /// List this memory in every conversation's dossier (default: only related ones)
        #[arg(long)]
        pinned: bool,
        /// The note (`-` reads stdin)
        #[arg(required = true, num_args = 1..)]
        text: Vec<String>,
    },
    /// Search your memories by Chinese/English keywords or exact SKU/order identifiers
    Search {
        /// Search query (one or more keywords / identifiers)
        #[arg(required = true, num_args = 1..)]
        query: Vec<String>,
        /// Maximum number of memories to return
        #[arg(long, default_value_t = 10)]
        limit: usize,
        /// Optional scope filter (e.g. `c:alex` or `global`)
        #[arg(long)]
        scope: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// List customer/entity memory scopes for this Bot
    Scopes {
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Bind the current terminal session to a customer/entity scope (or `--clear` to unbind)
    Bind {
        /// Customer/entity label (e.g. `Alex`) or scope key (e.g. `c:alex`)
        #[arg(required_unless_present = "clear", conflicts_with = "clear")]
        label: Vec<String>,
        /// Unbind the current session from any customer scope
        #[arg(long)]
        clear: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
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
    /// The newest version changed by someone other than this Bot (a hub from before this
    /// field sends none: every change then counts as someone else's).
    #[serde(default)]
    others_version: Option<i64>,
    /// Built-in Hub dossier template revision; bumps when Offdesk adds new built-in
    /// Bot capabilities so running sessions receive a minimal diff automatically.
    #[serde(default)]
    template_version: i64,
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
#[allow(dead_code)]
struct Memory {
    id: String,
    #[serde(default)]
    topic: String,
    text: String,
    #[serde(default)]
    forgotten_at: Option<i64>,
    #[serde(default)]
    scope_key: Option<String>,
    #[serde(default)]
    kind: Option<String>,
    #[serde(default)]
    source: Option<String>,
    #[serde(default)]
    evidence: Option<String>,
    #[serde(default)]
    valid_until: Option<i64>,
    #[serde(default)]
    superseded_by: Option<String>,
    #[serde(default)]
    pinned: Option<bool>,
    #[serde(default)]
    use_count: Option<i64>,
    #[serde(default)]
    last_used_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[allow(dead_code)]
struct MemoryScope {
    scope_key: String,
    label: String,
    #[serde(default)]
    aliases: Vec<String>,
    #[serde(default)]
    memory_count: i64,
    #[serde(default)]
    created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
struct SessionScopeBinding {
    terminal_id: String,
    #[serde(default)]
    scope_key: Option<String>,
    #[serde(default)]
    binding_version: i64,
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
    /// The newest built-in Hub template version this terminal's agent was shown.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub template_version: i64,
}

fn is_zero(v: &i64) -> bool {
    *v == 0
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
    let dir = path.parent().ok_or_else(|| std::io::Error::other("no cache directory"))?;
    std::fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
    }
    let tmp = dir.join(format!(
        ".{}.{}.tmp",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("dossier"),
        std::process::id()
    ));
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&tmp)?;
    file.write_all(serde_json::to_string(cache).map_err(std::io::Error::other)?.as_bytes())?;
    file.sync_all()?;
    drop(file);
    std::fs::rename(&tmp, path)
}

/// What a hook prints for `fetched` (a fresh dossier, or the cached one when the hub
/// can't be reached), and the cache to store afterwards.
///
/// Without `changed` (session start, resume, compact) the whole dossier is printed. With
/// `changed` (every prompt) only a newer version can print anything, and then only:
/// - nothing, when every change since the version this agent was shown was the Bot's own
///   (`memory add`, `rule`, `soul`): it knows what it just wrote;
/// - the changed parts (`dossier_diff`), when someone else changed it;
/// - the whole dossier when there is no baseline to diff against (nothing printed in this
///   terminal yet) or the changes are most of it.
fn decide(fetched: &Dossier, previous: Option<&Cache>, changed: bool) -> (Option<String>, Cache) {
    let full = Cache {
        version: fetched.version,
        text: fetched.text.clone(),
        printed_version: Some(fetched.version),
        template_version: fetched.template_version,
    };
    if !changed {
        return (Some(fetched.text.clone()), full);
    }
    let printed = previous.and_then(|c| c.printed_version);
    let prev_template = previous.map_or(0, |c| c.template_version);
    let template_bumped = fetched.template_version > prev_template;
    if let (Some(p), Some(prev)) = (printed, previous) {
        if fetched.version == p && prev.version == p && !template_bumped {
            // Nothing new; keep the text current (open items change without a new version,
            // mostly by the Bot itself)
            return (None, full);
        }
        if fetched.version < p || (fetched.version == p && fetched.template_version < prev_template) {
            // A stale hub: never print, never lower the record
            return (None, prev.clone());
        }
    }
    // The cache holds the text this agent was shown only when it was printed (or absorbed)
    // at the version it records; a cache from an older CLI may not.
    let baseline = previous.filter(|c| c.printed_version == Some(c.version));
    let Some(baseline) = baseline else {
        let text = format!("档案有更新（v{}），以下是最新档案：\n\n{}", fetched.version, fetched.text);
        return (Some(text), full);
    };
    let others = fetched.others_version.unwrap_or(fetched.version);
    if others <= baseline.version && !template_bumped {
        // Only the Bot's own writes since: absorb them silently
        return (None, full);
    }
    let output = match dossier_diff(&baseline.text, &fetched.text) {
        None => None,
        Some(diff) if diff.chars().count() * 10 >= fetched.text.chars().count() * 7 => Some(format!(
            "档案有更新（v{}），以下是最新档案：\n\n{}",
            fetched.version, fetched.text
        )),
        Some(diff) if fetched.version == baseline.version => Some(format!(
            "档案内置能力有更新，以下只列出有变化的段落（+ 新增，- 删除），其余和之前一样：\n\n{diff}"
        )),
        Some(diff) => Some(format!(
            "档案有更新（v{} → v{}），以下只列出有变化的段落（+ 新增，- 删除），其余和之前一样：\n\n{diff}",
            baseline.version, fetched.version
        )),
    };
    (output, full)
}

/// One `##` / `###` part of a rendered dossier: its heading line (empty for the title part)
/// and its entries. A line indented by two spaces continues the entry above it (a
/// multi-line note), so an entry is compared whole.
struct Part<'a> {
    h2: &'a str,
    h3: &'a str,
    entries: Vec<String>,
}

fn dossier_parts(text: &str) -> Vec<Part<'_>> {
    let mut parts = vec![Part { h2: "", h3: "", entries: Vec::new() }];
    for line in text.lines() {
        if line.starts_with("## ") {
            parts.push(Part { h2: line, h3: "", entries: Vec::new() });
        } else if line.starts_with("### ") {
            let h2 = parts.last().map_or("", |p| p.h2);
            parts.push(Part { h2, h3: line, entries: Vec::new() });
        } else if line.trim().is_empty() {
            continue;
        } else {
            let part = parts.last_mut().expect("there is always a part");
            match part.entries.last_mut() {
                Some(entry) if line.starts_with("  ") => {
                    entry.push('\n');
                    entry.push_str(line);
                }
                _ => part.entries.push(line.to_string()),
            }
        }
    }
    parts.retain(|p| !(p.h2.is_empty() && p.entries.is_empty()));
    parts
}

/// An entry compared without its list number, so removing rule 1 doesn't show every
/// later rule as changed.
fn entry_key(entry: &str) -> &str {
    let digits = entry.bytes().take_while(u8::is_ascii_digit).count();
    match entry[digits..].strip_prefix(". ") {
        Some(rest) if digits > 0 => rest,
        _ => entry,
    }
}

/// What changed between two rendered dossiers, part by part: entries added (`+`) and
/// removed (`-`), and parts that appeared or went away. None when nothing differs.
fn dossier_diff(old: &str, new: &str) -> Option<String> {
    use std::collections::HashMap;
    let old_parts = dossier_parts(old);
    let new_parts = dossier_parts(new);
    let key = |p: &Part<'_>| (p.h2.to_string(), p.h3.to_string());
    let mut out = String::new();
    let mut last_h2: Option<String> = None;
    let mut heading = |out: &mut String, h2: &str, h3: &str| {
        if last_h2.as_deref() != Some(h2) {
            if !out.is_empty() {
                out.push('\n');
            }
            if !h2.is_empty() {
                out.push_str(h2);
                out.push('\n');
            }
            last_h2 = Some(h2.to_string());
        }
        if !h3.is_empty() {
            out.push_str(h3);
            out.push('\n');
        }
    };
    let push_entry = |out: &mut String, sign: char, entry: &str| {
        out.push(sign);
        out.push(' ');
        out.push_str(entry);
        out.push('\n');
    };
    for part in &new_parts {
        let before = old_parts.iter().find(|o| key(o) == key(part));
        let mut gone: HashMap<&str, usize> = HashMap::new();
        if let Some(before) = before {
            for e in &before.entries {
                *gone.entry(entry_key(e)).or_default() += 1;
            }
        }
        let mut added = Vec::new();
        for e in &part.entries {
            match gone.get_mut(entry_key(e)) {
                Some(n) if *n > 0 => *n -= 1,
                _ => added.push(e.as_str()),
            }
        }
        let removed: Vec<&str> = match before {
            Some(before) => {
                let mut left = gone;
                before
                    .entries
                    .iter()
                    .filter(|e| match left.get_mut(entry_key(e)) {
                        Some(n) if *n > 0 => {
                            *n -= 1;
                            true
                        }
                        _ => false,
                    })
                    .map(String::as_str)
                    .collect()
            }
            None => Vec::new(),
        };
        if before.is_none() && part.entries.is_empty() {
            heading(&mut out, part.h2, part.h3);
            continue;
        }
        if added.is_empty() && removed.is_empty() {
            continue;
        }
        heading(&mut out, part.h2, part.h3);
        for e in removed {
            push_entry(&mut out, '-', e);
        }
        for e in added {
            push_entry(&mut out, '+', e);
        }
    }
    for part in &old_parts {
        if !new_parts.iter().any(|n| key(n) == key(part)) {
            heading(&mut out, part.h2, part.h3);
            out.push_str("（这一段已删除）\n");
        }
    }
    let out = out.trim_end().to_string();
    (!out.is_empty()).then_some(out)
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
            Some(cache) => Dossier {
                version: cache.version,
                others_version: None,
                template_version: cache.template_version,
                text: cache.text.clone(),
            },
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

fn build_memory_add_payload(
    topic: &str,
    text: &str,
    global: bool,
    kind: Option<&str>,
    pinned: bool,
) -> Value {
    let mut map = serde_json::Map::new();
    map.insert("topic".into(), json!(topic));
    map.insert("text".into(), json!(text));
    if global {
        map.insert("global".into(), json!(true));
    }
    if let Some(kind) = kind.map(str::trim).filter(|k| !k.is_empty()) {
        map.insert("kind".into(), json!(kind));
    }
    if pinned {
        map.insert("pinned".into(), json!(true));
    }
    Value::Object(map)
}

fn build_memory_search_path(query: &str, limit: usize, scope: Option<&str>) -> String {
    let mut params = vec![
        format!("q={}", crate::commands::terminal_bots::urlencode(query)),
        format!("limit={}", limit.clamp(1, 100)),
    ];
    if let Some(scope) = scope.map(str::trim).filter(|s| !s.is_empty()) {
        params.push(format!("scope={}", crate::commands::terminal_bots::urlencode(scope)));
    }
    format!("/terminal-bots/me/memories/search?{}", params.join("&"))
}

fn build_scope_bind_payload(label: Option<&str>, clear: bool) -> Result<Value, CliError> {
    if clear {
        return Ok(json!({ "scope_key": Value::Null }));
    }
    let raw = label.map(str::trim).unwrap_or("");
    if raw.is_empty() {
        return Err(CliError::Usage("give a customer label (or scope key), or pass --clear".into()));
    }
    if raw.starts_with("c:") && raw.len() > 2 {
        Ok(json!({ "scope_key": raw }))
    } else {
        Ok(json!({ "scope_key": Value::Null, "label": raw }))
    }
}

fn parse_search_response(raw: Value) -> Result<Vec<Memory>, CliError> {
    if raw.is_array() {
        return from_value(raw);
    }
    #[derive(Deserialize)]
    struct SearchEnvelope {
        memories: Vec<Memory>,
    }
    let env: SearchEnvelope = from_value(raw)?;
    Ok(env.memories)
}

fn parse_scopes_response(raw: Value) -> Result<Vec<MemoryScope>, CliError> {
    if raw.is_array() {
        return from_value(raw);
    }
    #[derive(Deserialize)]
    struct ScopesEnvelope {
        scopes: Vec<MemoryScope>,
    }
    let env: ScopesEnvelope = from_value(raw)?;
    Ok(env.scopes)
}

fn format_memory_tags(memory: &Memory) -> String {
    let mut tags = Vec::new();
    if let Some(scope) = memory.scope_key.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        tags.push(format!("({scope})"));
    }
    if let Some(kind) = memory
        .kind
        .as_deref()
        .map(str::trim)
        .filter(|k| !k.is_empty() && !k.eq_ignore_ascii_case("note"))
    {
        tags.push(format!("({kind})"));
    }
    if memory.pinned == Some(true) {
        tags.push("(pinned)".to_string());
    }
    if memory.source.as_deref() == Some("extract") {
        tags.push("(auto)".to_string());
    }
    if memory.forgotten_at.is_some() {
        tags.push("(forgotten)".to_string());
    }
    if tags.is_empty() {
        String::new()
    } else {
        format!(" {}", tags.join(" "))
    }
}

fn format_memory_line(memory: &Memory, max_chars: usize) -> String {
    format!(
        "{}  [{}]{} {}",
        short_id(&memory.id),
        memory.topic,
        format_memory_tags(memory),
        one_line(&memory.text, max_chars)
    )
}

pub async fn run_memory(client: &HubClient, action: MemoryAction) -> Result<(), CliError> {
    let terminal_id = need_bot_terminal("`offdesk memory`")?;
    let terminal = Some(terminal_id.as_str());
    match action {
        MemoryAction::Add { topic, global, kind, pinned, text } => {
            let text = joined_text(text)?;
            let body = build_memory_add_payload(&topic, &text, global, kind.as_deref(), pinned);
            let raw: Value = client
                .call_bot(Method::POST, "/terminal-bots/me/memories", Some(&body), terminal)
                .await?;
            let memory: Memory = from_value(raw)?;
            let scope_note = match memory.scope_key.as_deref().filter(|s| !s.is_empty()) {
                Some(scope) => format!(" ({scope})"),
                None if global => " (global)".to_string(),
                None => String::new(),
            };
            super::out_line(&format!("saved {} [{}]{scope_note}", short_id(&memory.id), memory.topic));
        }
        MemoryAction::Search { query, limit, scope, json } => {
            let query = joined_text(query)?;
            let path = build_memory_search_path(&query, limit, scope.as_deref());
            let raw: Value = client.call_bot(Method::GET, &path, None, terminal).await?;
            if json {
                super::out_line(&super::json_pretty(&raw)?);
            } else {
                let memories = parse_search_response(raw)?;
                if memories.is_empty() {
                    super::out_line("(no matching notes)");
                }
                for memory in memories {
                    super::out_line(&format_memory_line(&memory, 120));
                }
            }
        }
        MemoryAction::Scopes { json } => {
            let raw: Value = client.call_bot(Method::GET, "/terminal-bots/me/scopes", None, terminal).await?;
            if json {
                super::out_line(&super::json_pretty(&raw)?);
            } else {
                let scopes = parse_scopes_response(raw)?;
                if scopes.is_empty() {
                    super::out_line("(no scopes)");
                }
                for scope in scopes {
                    let aliases = if scope.aliases.is_empty() {
                        String::new()
                    } else {
                        format!("  [aliases: {}]", scope.aliases.join(", "))
                    };
                    super::out_line(&format!(
                        "{}  {}  ({} notes){aliases}",
                        scope.scope_key, scope.label, scope.memory_count
                    ));
                }
            }
        }
        MemoryAction::Bind { label, clear, json } => {
            let joined = (!clear).then(|| label.join(" "));
            let body = build_scope_bind_payload(joined.as_deref(), clear)?;
            let path = format!(
                "/terminal-bots/me/sessions/{}/scope",
                crate::commands::terminal_bots::urlencode(&terminal_id)
            );
            let raw: Value = client.call_bot(Method::PUT, &path, Some(&body), terminal).await?;
            if json {
                super::out_line(&super::json_pretty(&raw)?);
            } else {
                let bound: SessionScopeBinding = from_value(raw)?;
                match bound.scope_key.as_deref().filter(|s| !s.is_empty()) {
                    Some(scope_key) => super::out_line(&format!(
                        "bound session {} to {scope_key} (v{})",
                        short_id(&bound.terminal_id),
                        bound.binding_version
                    )),
                    None => super::out_line(&format!(
                        "cleared scope binding for session {} (v{})",
                        short_id(&bound.terminal_id),
                        bound.binding_version
                    )),
                }
            }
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
                    super::out_line(&format_memory_line(&memory, 100));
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
                super::out_line(&format!(
                    "[{}] {}{}",
                    memory.topic,
                    short_id(&memory.id),
                    format_memory_tags(memory)
                ));
                super::out_line(&memory.text);
                if let Some(evidence) = memory.evidence.as_deref().map(str::trim).filter(|e| !e.is_empty()) {
                    super::out_line(&format!("  evidence: {evidence}"));
                }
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
        Dossier { version, others_version: None, template_version: 0, text: text.into() }
    }

    fn dossier_by(version: i64, others_version: i64, text: &str) -> Dossier {
        Dossier { version, others_version: Some(others_version), template_version: 0, text: text.into() }
    }

    const V3: &str = "# 你是 Bot「a」（@a）\n\n## 用户的规矩\n1. 先跑测试\n2. 不直推 main\n\n## 你的笔记\n这是你自己的笔记。\n### deploy\n- 用 render\n\n## 用法\n- 很长的用法说明\n";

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
        assert_eq!(cache, Cache { version: 3, text: "text v3".into(), printed_version: Some(3), template_version: 0 });
        // Again (resume, compact): printed again, even with nothing new
        let (out, _) = decide(&dossier(3, "text v3"), Some(&cache), false);
        assert_eq!(out.as_deref(), Some("text v3"));
    }

    #[test]
    fn the_changed_hook_prints_only_a_newer_version_once() {
        let seen = Cache { version: 3, text: "old".into(), printed_version: Some(3), template_version: 0 };
        let (out, cache) = decide(&dossier(3, "old"), Some(&seen), true);
        assert_eq!(out, None);
        assert_eq!(cache.printed_version, Some(3));
        let (out, cache) = decide(&dossier(4, "new"), Some(&seen), true);
        assert!(out.is_some());
        assert_eq!(cache, Cache { version: 4, text: "new".into(), printed_version: Some(4), template_version: 0 });
        let (out, _) = decide(&dossier(4, "new"), Some(&cache), true);
        assert_eq!(out, None);
        // An older answer (a stale hub) never prints and never lowers the record
        let (out, kept) = decide(&dossier(2, "stale"), Some(&cache), true);
        assert_eq!(out, None);
        assert_eq!(kept.printed_version, Some(4));
    }

    #[test]
    fn template_version_bump_prints_minimal_diff_even_when_bot_version_is_unchanged() {
        let seen = Cache { version: 3, text: V3.into(), printed_version: Some(3), template_version: 0 };
        let upgraded_text = V3.replace(
            "- 很长的用法说明\n",
            "- 很长的用法说明\n- 用 `offdesk improve` 记一句\n- 用 `offdesk consult` 邀请异构强模型\n",
        );
        let fetched = Dossier {
            version: 3,
            others_version: Some(3),
            template_version: 1,
            text: upgraded_text.clone(),
        };
        let (out, cache) = decide(&fetched, Some(&seen), true);
        let msg = out.expect("template bump should emit minimal diff");
        assert!(msg.contains("档案内置能力有更新"), "{msg}");
        assert!(msg.contains("+ - 用 `offdesk improve`"), "{msg}");
        assert!(msg.contains("+ - 用 `offdesk consult`"), "{msg}");
        assert!(!msg.contains("先跑测试"), "unchanged sections omitted: {msg}");
        assert_eq!(cache.template_version, 1);

        // Next prompt at same version + template_version prints nothing
        let (again, _) = decide(&fetched, Some(&cache), true);
        assert_eq!(again, None);
    }

    #[test]
    fn the_first_change_check_without_a_baseline_prints_the_whole_dossier() {
        // Nothing printed yet in this terminal
        let (out, cache) = decide(&dossier_by(1, 1, V3), None, true);
        assert_eq!(out.unwrap(), format!("档案有更新（v1），以下是最新档案：\n\n{V3}"));
        assert_eq!(cache.printed_version, Some(1));
        // A cache from an older CLI whose text is newer than what was printed
        let old = Cache { version: 5, text: "x".into(), printed_version: Some(4), template_version: 0 };
        let (out, _) = decide(&dossier_by(6, 6, V3), Some(&old), true);
        assert!(out.unwrap().contains("以下是最新档案"));
    }

    #[test]
    fn the_bots_own_writes_are_not_printed_again() {
        let seen = Cache { version: 3, text: V3.into(), printed_version: Some(3), template_version: 0 };
        // v4 and v5 are the Bot's own `memory add` / `rule propose`: others_version stays 3
        let own = V3.replace("- 用 render\n", "- 用 render\n- 先 build 再 deploy\n");
        let (out, cache) = decide(&dossier_by(5, 3, &own), Some(&seen), true);
        assert_eq!(out, None);
        // ...but absorbed, so a later change by someone else is diffed against it
        assert_eq!(cache, Cache { version: 5, text: own.clone(), printed_version: Some(5), template_version: 0 });
        let theirs = own.replace("2. 不直推 main\n", "2. 不直推 main\n3. 回复先给结论\n");
        let (out, _) = decide(&dossier_by(6, 6, &theirs), Some(&cache), true);
        assert_eq!(
            out.unwrap(),
            "档案有更新（v5 → v6），以下只列出有变化的段落（+ 新增，- 删除），其余和之前一样：\n\n\
             ## 用户的规矩\n+ 3. 回复先给结论"
        );
    }

    #[test]
    fn someone_elses_change_prints_only_the_changed_parts() {
        let seen = Cache { version: 3, text: V3.into(), printed_version: Some(3), template_version: 0 };
        // The owner removed rule 1 (rule 2 is renumbered, not changed) and edited a note
        let next = V3.replace("1. 先跑测试\n2. 不直推 main\n", "1. 不直推 main\n").replace("- 用 render", "- 用 fly.io");
        let (out, _) = decide(&dossier_by(4, 4, &next), Some(&seen), true);
        let out = out.unwrap();
        assert!(out.starts_with("档案有更新（v3 → v4），以下只列出有变化的段落"), "{out}");
        assert!(out.ends_with("## 用户的规矩\n- 1. 先跑测试\n\n## 你的笔记\n### deploy\n- - 用 render\n+ - 用 fly.io"), "{out}");
        assert!(!out.contains("很长的用法说明"), "unchanged parts are left out");
        // A hub without others_version: every change counts as someone else's, still a diff
        let (out, _) = decide(&dossier(4, &next), Some(&seen), true);
        assert!(out.unwrap().contains("以下只列出有变化的段落"));
        // A new version with the same text prints nothing
        let (out, cache) = decide(&dossier_by(4, 4, V3), Some(&seen), true);
        assert_eq!((out, cache.printed_version), (None, Some(4)));
    }

    #[test]
    fn a_change_to_most_of_the_dossier_prints_it_whole() {
        let seen = Cache { version: 3, text: "## a\n- 1\n".into(), printed_version: Some(3), template_version: 0 };
        let (out, _) = decide(&dossier_by(4, 4, "## b\n- 2\n- 3\n"), Some(&seen), true);
        assert_eq!(out.unwrap(), "档案有更新（v4），以下是最新档案：\n\n## b\n- 2\n- 3\n");
    }

    #[test]
    fn the_diff_covers_new_and_removed_parts_and_multi_line_notes() {
        let old = "# t\n## 你的笔记\n### a\n- one\n  more\n## 别人交给你的活\n- #3 x\n";
        let new = "# t\n## 你的笔记\n### a\n- one\n  changed\n### b\n- two\n";
        assert_eq!(
            dossier_diff(old, new).unwrap(),
            "## 你的笔记\n### a\n- - one\n  more\n+ - one\n  changed\n### b\n+ - two\n\n\
             ## 别人交给你的活\n（这一段已删除）"
        );
        assert_eq!(dossier_diff(old, old), None);
    }

    #[cfg(unix)]
    #[test]
    fn the_cache_file_round_trips_and_is_private() {
        use std::os::unix::fs::PermissionsExt;
        let base = temp_dir("cache");
        let path = cache_path(&base, "11111111-1111-4111-8111-111111111111").unwrap();
        assert_eq!(read_cache(&path), None);
        let cache = Cache { version: 7, text: "档案".into(), printed_version: Some(6), template_version: 0 };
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
        let note = |id: &str, topic: &str| Memory {
            id: id.into(),
            topic: topic.into(),
            text: "t".into(),
            forgotten_at: None,
            scope_key: None,
            kind: None,
            source: None,
            evidence: None,
            valid_until: None,
            superseded_by: None,
            pinned: None,
            use_count: None,
            last_used_at: None,
        };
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
    fn memory_v2_payloads_urls_and_envelopes_round_trip() {
        // Default add payload stays backwards-compatible (only topic + text).
        assert_eq!(
            build_memory_add_payload("quote", "SKU AB-123 USD 4.2", false, None, false),
            json!({ "topic": "quote", "text": "SKU AB-123 USD 4.2" })
        );
        // Optional v2 fields are included only when specified.
        assert_eq!(
            build_memory_add_payload("pricing", "MOQ 500", true, Some("decision"), true),
            json!({ "topic": "pricing", "text": "MOQ 500", "global": true, "kind": "decision", "pinned": true })
        );

        // Search path encodes CJK query + limit + optional scope.
        let path = build_memory_search_path("报价 AB-123", 15, Some("c:alex"));
        assert!(path.starts_with("/terminal-bots/me/memories/search?q="));
        assert!(path.contains("limit=15"));
        assert!(path.contains("scope=c%3Aalex"));
        assert!(!build_memory_search_path("报价", 0, None).contains("limit=0"));

        // Bind payload handles labels, explicit c: scope keys, and --clear.
        assert_eq!(
            build_scope_bind_payload(Some("Alex"), false).unwrap(),
            json!({ "scope_key": null, "label": "Alex" })
        );
        assert_eq!(
            build_scope_bind_payload(Some("c:alex"), false).unwrap(),
            json!({ "scope_key": "c:alex" })
        );
        assert_eq!(
            build_scope_bind_payload(None, true).unwrap(),
            json!({ "scope_key": null })
        );
        assert!(build_scope_bind_payload(Some("   "), false).is_err());

        // Search response envelope deserializes v2 optional fields cleanly.
        let search_json = json!({
            "memories": [{
                "id": "mem-12345678",
                "topic": "quote",
                "text": "SKU AB-123 quoted $4.20 FOB",
                "scope_key": "c:alex",
                "kind": "note",
                "source": "extract",
                "evidence": "we agreed on $4.20 FOB for AB-123",
                "pinned": true,
                "use_count": 3,
                "last_used_at": 1700000000000_i64
            }]
        });
        let found = parse_search_response(search_json).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].scope_key.as_deref(), Some("c:alex"));
        assert_eq!(found[0].source.as_deref(), Some("extract"));
        assert_eq!(found[0].pinned, Some(true));
        let line = format_memory_line(&found[0], 100);
        assert!(line.contains("(c:alex)") && line.contains("(pinned)") && line.contains("(auto)"), "{line}");

        // Scopes response envelope deserializes cleanly.
        let scopes_json = json!({
            "scopes": [{
                "scope_key": "c:alex",
                "label": "Alex",
                "aliases": ["亚历克斯"],
                "memory_count": 4,
                "created_at": 1700000000000_i64
            }]
        });
        let scopes = parse_scopes_response(scopes_json).unwrap();
        assert_eq!(scopes.len(), 1);
        assert_eq!(scopes[0].scope_key, "c:alex");
        assert_eq!(scopes[0].aliases, vec!["亚历克斯"]);
        assert_eq!(scopes[0].memory_count, 4);

        // SessionScopeBinding deserializes cleanly.
        let binding: SessionScopeBinding = from_value(json!({
            "terminal_id": "term-1",
            "scope_key": "c:alex",
            "binding_version": 2
        }))
        .unwrap();
        assert_eq!(binding.scope_key.as_deref(), Some("c:alex"));
        assert_eq!(binding.binding_version, 2);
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
