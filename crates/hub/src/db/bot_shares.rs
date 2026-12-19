//! Shared Bots (共享 Bot): a person lets a member of their Space use one of their Bots
//! from that member's own Offdesk, without Claude installed. The member's conversations
//! run on the person's machine, on their subscription, locked down to what the share
//! grants (`AgentSandbox`): file tools in the member's own folder, the tools and MCP
//! servers named here, the hosts named here. The person can read every conversation
//! (to help when something goes wrong; the member is told) and sees what each member
//! used. A member decides on the agent's requests themselves.
//!
//! A share's MCP servers may name the person's vault secrets as `{{vault:<name>}}` in any
//! string; they're filled in when a session starts and never leave this hub otherwise.

use offdesk_protocol::AgentSandbox;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::now_ms;

/// A member's own folder under the machine's home: `~/Offdesk/shared/<bot>/<member>`.
pub const SHARED_ROOT: &str = "~/Offdesk/shared";

pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS bot_shares (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            bot_id TEXT NOT NULL,
            member_id TEXT NOT NULL,
            member_name TEXT NOT NULL DEFAULT '',
            tools TEXT NOT NULL DEFAULT '[]',
            mcp_servers TEXT NOT NULL DEFAULT '{}',
            network_domains TEXT NOT NULL DEFAULT '[]',
            instructions TEXT,
            monthly_usd REAL,
            state TEXT NOT NULL DEFAULT 'active',
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            UNIQUE (bot_id, member_id)
        );
        CREATE INDEX IF NOT EXISTS idx_bot_shares_user ON bot_shares(user_id);

        -- What each shared conversation used, as the agent's session file last said
        -- (totals for the run, so reading it again just overwrites)
        CREATE TABLE IF NOT EXISTS bot_share_usage (
            run_id TEXT PRIMARY KEY,
            share_id TEXT NOT NULL,
            member_id TEXT NOT NULL,
            model TEXT,
            input_tokens INTEGER NOT NULL DEFAULT 0,
            output_tokens INTEGER NOT NULL DEFAULT 0,
            cache_read_tokens INTEGER NOT NULL DEFAULT 0,
            est_usd REAL NOT NULL DEFAULT 0,
            started_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_bot_share_usage_share ON bot_share_usage(share_id, started_at);
        ",
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ShareState {
    Active,
    /// The person stopped it for now: the member sees the Bot but can't talk to it.
    Paused,
}

impl ShareState {
    fn as_str(self) -> &'static str {
        match self {
            ShareState::Active => "active",
            ShareState::Paused => "paused",
        }
    }
    fn parse(s: &str) -> Self {
        if s == "paused" {
            ShareState::Paused
        } else {
            ShareState::Active
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct BotShare {
    pub id: String,
    pub bot_id: String,
    /// The member's Offdesk Cloud user id.
    pub member_id: String,
    pub member_name: String,
    pub tools: Vec<String>,
    /// As saved: `{{vault:<name>}}` placeholders, never their values.
    pub mcp_servers: serde_json::Map<String, serde_json::Value>,
    pub network_domains: Vec<String>,
    pub instructions: Option<String>,
    /// A soft monthly limit, in US dollars at API prices; None: no limit.
    pub monthly_usd: Option<f64>,
    pub state: ShareState,
    pub created_at: i64,
    pub updated_at: i64,
}

/// What the person sets when sharing or changing a share.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct ShareInput {
    #[serde(default)]
    pub member_id: Option<String>,
    #[serde(default)]
    pub member_name: Option<String>,
    #[serde(default)]
    pub tools: Option<Vec<String>>,
    #[serde(default)]
    pub mcp_servers: Option<serde_json::Map<String, serde_json::Value>>,
    #[serde(default)]
    pub network_domains: Option<Vec<String>>,
    /// `Some(None)` clears it.
    #[serde(default, deserialize_with = "double_option")]
    pub instructions: Option<Option<String>>,
    #[serde(default, deserialize_with = "double_option")]
    pub monthly_usd: Option<Option<f64>>,
    #[serde(default)]
    pub state: Option<ShareState>,
}

fn double_option<'de, D, T>(de: D) -> Result<Option<Option<T>>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(de).map(Some)
}

#[derive(Debug, PartialEq)]
pub enum ShareError {
    NotFound,
    Invalid(String),
    Exists,
    Db(String),
}

impl From<rusqlite::Error> for ShareError {
    fn from(e: rusqlite::Error) -> Self {
        ShareError::Db(e.to_string())
    }
}

const COLUMNS: &str = "id, bot_id, member_id, member_name, tools, mcp_servers, network_domains, \
                       instructions, monthly_usd, state, created_at, updated_at";

fn map_share(r: &rusqlite::Row<'_>) -> rusqlite::Result<BotShare> {
    let json_or = |i: usize| -> rusqlite::Result<String> { r.get(i) };
    Ok(BotShare {
        id: r.get(0)?,
        bot_id: r.get(1)?,
        member_id: r.get(2)?,
        member_name: r.get(3)?,
        tools: serde_json::from_str(&json_or(4)?).unwrap_or_default(),
        mcp_servers: serde_json::from_str(&json_or(5)?).unwrap_or_default(),
        network_domains: serde_json::from_str(&json_or(6)?).unwrap_or_default(),
        instructions: r.get(7)?,
        monthly_usd: r.get(8)?,
        state: ShareState::parse(&r.get::<_, String>(9)?),
        created_at: r.get(10)?,
        updated_at: r.get(11)?,
    })
}

/// The share as it will be checked: tools, MCP server names, hosts and brief.
fn check(share: &BotShare) -> Result<(), ShareError> {
    if share.member_id.trim().is_empty() || share.member_id.len() > 128 {
        return Err(ShareError::Invalid("Choose who to share it with".into()));
    }
    if share.member_name.chars().count() > 80 {
        return Err(ShareError::Invalid("The member's name is too long".into()));
    }
    if share.monthly_usd.is_some_and(|usd| !usd.is_finite() || usd < 0.0) {
        return Err(ShareError::Invalid("The monthly limit is a positive amount".into()));
    }
    if serde_json::to_string(&share.mcp_servers).map_or(0, |s| s.len()) > 32 * 1024 {
        return Err(ShareError::Invalid("The MCP servers' settings are too long".into()));
    }
    AgentSandbox {
        tools: share.tools.clone(),
        mcp_servers: share.mcp_servers.clone(),
        network_domains: share.network_domains.clone(),
        instructions: share.instructions.clone(),
    }
    .validate()
    .map_err(|e| ShareError::Invalid(e.to_string()))
}

fn apply(share: &mut BotShare, input: ShareInput) {
    if let Some(name) = input.member_name {
        share.member_name = name.trim().to_string();
    }
    if let Some(mut tools) = input.tools {
        tools.sort();
        tools.dedup();
        share.tools = tools;
    }
    if let Some(servers) = input.mcp_servers {
        share.mcp_servers = servers;
    }
    if let Some(hosts) = input.network_domains {
        share.network_domains = hosts.into_iter().map(|h| h.trim().to_lowercase()).filter(|h| !h.is_empty()).collect();
    }
    if let Some(brief) = input.instructions {
        share.instructions = brief.map(|b| b.trim().to_string()).filter(|b| !b.is_empty());
    }
    if let Some(usd) = input.monthly_usd {
        share.monthly_usd = usd;
    }
    if let Some(state) = input.state {
        share.state = state;
    }
}

/// Shares a Bot of `user_id`'s with a member.
pub fn create(conn: &Connection, user_id: &str, bot_id: &str, input: ShareInput) -> Result<BotShare, ShareError> {
    let bot = super::terminal_bots::get_bot(conn, user_id, bot_id)?.ok_or(ShareError::NotFound)?;
    if bot.archived_at.is_some() {
        return Err(ShareError::NotFound);
    }
    if bot.engine.as_deref().is_some_and(|engine| engine != "claude") {
        return Err(ShareError::Invalid("Only a Claude Bot can be shared for now".into()));
    }
    let now = now_ms();
    let mut share = BotShare {
        id: uuid::Uuid::new_v4().to_string(),
        bot_id: bot.id,
        member_id: input.member_id.clone().unwrap_or_default().trim().to_string(),
        member_name: String::new(),
        tools: Vec::new(),
        mcp_servers: Default::default(),
        network_domains: Vec::new(),
        instructions: None,
        monthly_usd: None,
        state: ShareState::Active,
        created_at: now,
        updated_at: now,
    };
    apply(&mut share, input);
    check(&share)?;
    let inserted = conn.execute(
        &format!("INSERT OR IGNORE INTO bot_shares ({COLUMNS}, user_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)"),
        params![
            share.id,
            share.bot_id,
            share.member_id,
            share.member_name,
            serde_json::to_string(&share.tools).unwrap_or_default(),
            serde_json::to_string(&share.mcp_servers).unwrap_or_default(),
            serde_json::to_string(&share.network_domains).unwrap_or_default(),
            share.instructions,
            share.monthly_usd,
            share.state.as_str(),
            share.created_at,
            share.updated_at,
            user_id,
        ],
    )?;
    if inserted == 0 {
        return Err(ShareError::Exists);
    }
    Ok(share)
}

pub fn update(conn: &Connection, user_id: &str, id: &str, input: ShareInput) -> Result<BotShare, ShareError> {
    let mut share = get(conn, user_id, id)?.ok_or(ShareError::NotFound)?;
    if input.member_id.as_deref().is_some_and(|m| m.trim() != share.member_id) {
        return Err(ShareError::Invalid("A share stays with its member; share again instead".into()));
    }
    apply(&mut share, input);
    check(&share)?;
    share.updated_at = now_ms();
    conn.execute(
        "UPDATE bot_shares SET member_name = ?1, tools = ?2, mcp_servers = ?3, network_domains = ?4,
                instructions = ?5, monthly_usd = ?6, state = ?7, updated_at = ?8
         WHERE id = ?9 AND user_id = ?10",
        params![
            share.member_name,
            serde_json::to_string(&share.tools).unwrap_or_default(),
            serde_json::to_string(&share.mcp_servers).unwrap_or_default(),
            serde_json::to_string(&share.network_domains).unwrap_or_default(),
            share.instructions,
            share.monthly_usd,
            share.state.as_str(),
            share.updated_at,
            id,
            user_id,
        ],
    )?;
    Ok(share)
}

/// Stops sharing: the member loses the Bot at once. Their conversations and folder stay
/// on the machine, and their usage stays in the record.
pub fn delete(conn: &Connection, user_id: &str, id: &str) -> rusqlite::Result<bool> {
    Ok(conn.execute("DELETE FROM bot_shares WHERE id = ?1 AND user_id = ?2", params![id, user_id])? > 0)
}

pub fn get(conn: &Connection, user_id: &str, id: &str) -> rusqlite::Result<Option<BotShare>> {
    conn.query_row(
        &format!("SELECT {COLUMNS} FROM bot_shares WHERE id = ?1 AND user_id = ?2"),
        params![id, user_id],
        map_share,
    )
    .optional()
}

/// The person's shares, of one Bot or all.
pub fn list(conn: &Connection, user_id: &str, bot_id: Option<&str>) -> rusqlite::Result<Vec<BotShare>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {COLUMNS} FROM bot_shares WHERE user_id = ?1 AND (?2 IS NULL OR bot_id = ?2) ORDER BY created_at"
    ))?;
    let rows = stmt.query_map(params![user_id, bot_id], map_share)?;
    rows.collect()
}

/// The share a member acts under, if it is theirs and its Bot is still there.
pub fn for_member(conn: &Connection, user_id: &str, id: &str, member_id: &str) -> rusqlite::Result<Option<BotShare>> {
    Ok(get(conn, user_id, id)?.filter(|share| share.member_id == member_id))
}

/// The member's folder name: their name's letters and digits, else their id's, plus a
/// short piece of the id so two members with one name never share a folder.
pub fn member_folder(share: &BotShare, bot_handle: &str) -> String {
    let slug = |s: &str| -> String {
        s.chars()
            .filter_map(|c| match c {
                c if c.is_ascii_alphanumeric() => Some(c.to_ascii_lowercase()),
                '-' | '_' | ' ' => Some('-'),
                _ => None,
            })
            .collect::<String>()
            .trim_matches('-')
            .chars()
            .take(32)
            .collect()
    };
    let id = slug(&share.member_id);
    let name = slug(&share.member_name);
    let short: String = id.chars().take(8).collect();
    let member = if name.is_empty() { short } else { format!("{name}-{short}") };
    let bot = Some(slug(bot_handle)).filter(|b| !b.is_empty()).unwrap_or_else(|| "bot".into());
    format!("{SHARED_ROOT}/{bot}/{member}")
}

/// Fills `{{vault:<name>}}` in every string of the MCP servers' settings from the
/// person's vault. A name that isn't there is an error, so a server never starts with a
/// placeholder for a key.
pub fn fill_secrets(
    servers: &serde_json::Map<String, serde_json::Value>,
    mut lookup: impl FnMut(&str) -> Option<String>,
) -> Result<serde_json::Map<String, serde_json::Value>, String> {
    fn walk(value: &mut serde_json::Value, lookup: &mut dyn FnMut(&str) -> Option<String>) -> Result<(), String> {
        match value {
            serde_json::Value::String(text) => {
                while let Some(start) = text.find("{{vault:") {
                    let Some(len) = text[start..].find("}}") else { break };
                    let name = text[start + 8..start + len].trim().to_string();
                    let secret = lookup(&name).ok_or_else(|| format!("The vault has no secret named {name}"))?;
                    text.replace_range(start..start + len + 2, &secret);
                }
                Ok(())
            }
            serde_json::Value::Array(items) => items.iter_mut().try_for_each(|v| walk(v, lookup)),
            serde_json::Value::Object(map) => map.values_mut().try_for_each(|v| walk(v, lookup)),
            _ => Ok(()),
        }
    }
    let mut filled = serde_json::Value::Object(servers.clone());
    walk(&mut filled, &mut lookup)?;
    match filled {
        serde_json::Value::Object(map) => Ok(map),
        _ => unreachable!(),
    }
}

// ── Usage ───────────────────────────────────────────────────────────

/// US dollars per million input, output and cache-read tokens, by model family: close
/// enough for a soft limit (the person runs it on a subscription anyway).
fn prices(model: Option<&str>) -> (f64, f64, f64) {
    let model = model.unwrap_or("").to_ascii_lowercase();
    if model.contains("haiku") {
        (1.0, 5.0, 0.1)
    } else if model.contains("sonnet") {
        (3.0, 15.0, 0.3)
    } else {
        (5.0, 25.0, 0.5)
    }
}

pub fn estimate_usd(model: Option<&str>, input: u64, output: u64, cache_read: u64) -> f64 {
    let (i, o, c) = prices(model);
    (input as f64 * i + output as f64 * o + cache_read as f64 * c) / 1_000_000.0
}

/// Records a shared run's totals as its session file reports them.
pub fn record_usage(
    conn: &Connection,
    share_id: &str,
    member_id: &str,
    run_id: &str,
    started_at: i64,
    usage: &offdesk_protocol::SessionUsageSummary,
) -> rusqlite::Result<()> {
    let input = usage.total_input_tokens.unwrap_or(0);
    let output = usage.total_output_tokens.unwrap_or(0);
    let cache = usage.cache_read_tokens.unwrap_or(0);
    let usd = estimate_usd(usage.model.as_deref(), input, output, cache);
    conn.execute(
        "INSERT INTO bot_share_usage (run_id, share_id, member_id, model, input_tokens, output_tokens,
                                      cache_read_tokens, est_usd, started_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
         ON CONFLICT(run_id) DO UPDATE SET model = excluded.model, input_tokens = excluded.input_tokens,
             output_tokens = excluded.output_tokens, cache_read_tokens = excluded.cache_read_tokens,
             est_usd = excluded.est_usd, updated_at = excluded.updated_at",
        params![run_id, share_id, member_id, usage.model, input as i64, output as i64, cache as i64, usd, started_at, now_ms()],
    )?;
    Ok(())
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct ShareUsage {
    pub share_id: String,
    /// Conversations started since the month began (UTC).
    pub conversations: i64,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub est_usd: f64,
    pub monthly_usd: Option<f64>,
    /// Since when this month's figures count (unix ms).
    pub since_ms: i64,
}

impl ShareUsage {
    /// At or past the limit: new messages wait until next month or a higher limit.
    pub fn over(&self) -> bool {
        self.monthly_usd.is_some_and(|limit| self.est_usd >= limit)
    }
}

/// The first moment of this month, UTC.
pub fn month_start_ms(now_ms: i64) -> i64 {
    use chrono::{Datelike, TimeZone};
    let now = chrono::Utc.timestamp_millis_opt(now_ms).single().unwrap_or_else(chrono::Utc::now);
    chrono::Utc
        .with_ymd_and_hms(now.year(), now.month(), 1, 0, 0, 0)
        .single()
        .map_or(0, |start| start.timestamp_millis())
}

pub fn month_usage(conn: &Connection, share: &BotShare) -> rusqlite::Result<ShareUsage> {
    let since = month_start_ms(now_ms());
    let (conversations, input, output, usd) = conn.query_row(
        "SELECT COUNT(*), COALESCE(SUM(input_tokens), 0), COALESCE(SUM(output_tokens), 0), COALESCE(SUM(est_usd), 0)
         FROM bot_share_usage WHERE share_id = ?1 AND started_at >= ?2",
        params![share.id, since],
        |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?, r.get::<_, f64>(3)?)),
    )?;
    Ok(ShareUsage {
        share_id: share.id.clone(),
        conversations,
        input_tokens: input,
        output_tokens: output,
        est_usd: usd,
        monthly_usd: share.monthly_usd,
        since_ms: since,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        crate::db::init_db(&conn).unwrap();
        conn.execute_batch(
            "INSERT INTO users VALUES ('u1', 'local', 'u1', 'U1', NULL, 'admin', 1);
             INSERT INTO users VALUES ('u2', 'local', 'u2', 'U2', NULL, 'user', 1);",
        )
        .unwrap();
        conn
    }

    fn bot(conn: &Connection) -> String {
        conn.execute(
            "INSERT INTO terminal_bots (id, user_id, space_id, terminal_id, machine_id, name, handle, role, engine, created_at, updated_at)
             VALUES ('bot-1', 'u1', NULL, 't1', 'm1', '剪辑', 'editor', 'Cuts videos', 'claude', 1, 1)",
            [],
        )
        .unwrap();
        "bot-1".into()
    }

    fn input(member: &str) -> ShareInput {
        ShareInput { member_id: Some(member.into()), member_name: Some("Dad".into()), ..Default::default() }
    }

    #[test]
    fn shares_once_per_member_and_only_the_persons_bots() {
        let conn = db();
        let bot = bot(&conn);
        let share = create(&conn, "u1", &bot, input("cloud-dad")).unwrap();
        assert_eq!(share.state, ShareState::Active);
        assert_eq!(create(&conn, "u1", &bot, input("cloud-dad")), Err(ShareError::Exists));
        assert_eq!(create(&conn, "u2", &bot, input("cloud-x")), Err(ShareError::NotFound));
        assert!(for_member(&conn, "u1", &share.id, "cloud-dad").unwrap().is_some());
        assert!(for_member(&conn, "u1", &share.id, "cloud-mum").unwrap().is_none());
        assert!(get(&conn, "u2", &share.id).unwrap().is_none());
    }

    #[test]
    fn refuses_tools_it_cant_lock_down() {
        let conn = db();
        let bot = bot(&conn);
        let mut bad = input("m");
        bad.tools = Some(vec!["Agent".into()]);
        assert!(matches!(create(&conn, "u1", &bot, bad), Err(ShareError::Invalid(_))));
        let mut ok = input("m");
        ok.tools = Some(vec!["Bash".into(), "Bash".into()]);
        ok.network_domains = Some(vec![" CDN.Shopify.com ".into()]);
        let share = create(&conn, "u1", &bot, ok).unwrap();
        assert_eq!(share.tools, vec!["Bash"]);
        assert_eq!(share.network_domains, vec!["cdn.shopify.com"]);
        let paused = update(&conn, "u1", &share.id, ShareInput { state: Some(ShareState::Paused), ..Default::default() }).unwrap();
        assert_eq!(paused.state, ShareState::Paused);
        assert!(delete(&conn, "u1", &share.id).unwrap());
    }

    #[test]
    fn fills_vault_placeholders_and_refuses_unknown_ones() {
        let servers: serde_json::Map<String, serde_json::Value> = serde_json::from_value(serde_json::json!({
            "shopify": { "type": "http", "url": "https://x/mcp", "headers": { "Authorization": "Bearer {{vault:SHOP_TOKEN}}" } }
        }))
        .unwrap();
        let filled = fill_secrets(&servers, |name| (name == "SHOP_TOKEN").then(|| "shpat_1".to_string())).unwrap();
        assert_eq!(filled["shopify"]["headers"]["Authorization"], "Bearer shpat_1");
        assert!(fill_secrets(&servers, |_| None).is_err());
    }

    #[test]
    fn folders_are_per_bot_and_member() {
        let conn = db();
        let bot = bot(&conn);
        let share = create(&conn, "u1", &bot, input("AbCdEf123456")).unwrap();
        assert_eq!(member_folder(&share, "editor"), "~/Offdesk/shared/editor/dad-abcdef12");
    }

    #[test]
    fn usage_sums_this_months_runs_against_the_limit() {
        let conn = db();
        let bot = bot(&conn);
        let mut with_limit = input("m");
        with_limit.monthly_usd = Some(Some(1.0));
        let share = create(&conn, "u1", &bot, with_limit).unwrap();
        let usage = offdesk_protocol::SessionUsageSummary {
            model: Some("claude-sonnet-5-5".into()),
            total_input_tokens: Some(100_000),
            total_output_tokens: Some(40_000),
            ..Default::default()
        };
        record_usage(&conn, &share.id, "m", "run-1", now_ms(), &usage).unwrap();
        let month = month_usage(&conn, &share).unwrap();
        assert_eq!(month.conversations, 1);
        assert!((month.est_usd - 0.9).abs() < 1e-9, "{}", month.est_usd);
        assert!(!month.over());
        // Read again with more: the run's totals are replaced, not added
        let more = offdesk_protocol::SessionUsageSummary { total_output_tokens: Some(50_000), ..usage };
        record_usage(&conn, &share.id, "m", "run-1", now_ms(), &more).unwrap();
        let month = month_usage(&conn, &share).unwrap();
        assert_eq!(month.conversations, 1);
        assert!(month.over());
    }
}
