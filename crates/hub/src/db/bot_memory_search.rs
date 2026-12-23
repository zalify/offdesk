//! Chinese + English FTS5 full-text search, exact SKU/order identifier indexing,
//! Frecency ranking, and scope-leak detection for Bot memories.

use std::collections::BTreeSet;

use rusqlite::{params, Connection};

use super::bot_dossier::{memory_row, MemoryRow, MEMORY_COLUMNS};

/// Create the FTS5 virtual table and exact-identifier lookup table.
pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE VIRTUAL TABLE IF NOT EXISTS bot_memories_fts USING fts5(
            memory_id UNINDEXED,
            topic_tokens,
            body_tokens,
            tokenize='unicode61'
        );

        CREATE TABLE IF NOT EXISTS bot_memory_identifiers (
            memory_id TEXT NOT NULL REFERENCES bot_memories(id) ON DELETE CASCADE,
            identifier TEXT NOT NULL,
            PRIMARY KEY (identifier, memory_id)
        );
        CREATE INDEX IF NOT EXISTS idx_bot_memory_identifiers_memory
            ON bot_memory_identifiers(memory_id);
        ",
    )
}

/// Normalize a single character in NFKC-compatible form (fullwidth ASCII, Unicode dashes,
/// NBSP/ideographic space, superscript/subscript digits, stripping zero-width chars).
fn normalize_compat_char(c: char) -> Option<char> {
    match c {
        '\u{200B}'..='\u{200D}' | '\u{FEFF}' => None,
        '\u{3000}' | '\u{00A0}' => Some(' '),
        '\u{FF01}'..='\u{FF5E}' => char::from_u32((c as u32) - 0xFEE0),
        '\u{2010}'..='\u{2015}' | '\u{2212}' | '\u{FE63}' => Some('-'),
        '\u{2044}' | '\u{2215}' => Some('/'),
        '⁰' | '₀' => Some('0'),
        '¹' | '₁' => Some('1'),
        '²' | '₂' => Some('2'),
        '³' | '₃' => Some('3'),
        '⁴' | '₄' => Some('4'),
        '⁵' | '₅' => Some('5'),
        '⁶' | '₆' => Some('6'),
        '⁷' | '₇' => Some('7'),
        '⁸' | '₈' => Some('8'),
        '⁹' | '₉' => Some('9'),
        other => Some(other),
    }
}

/// Deterministic NFKC-compatible + lowercase normalization.
pub fn nfkc_lowercase(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for raw in input.chars() {
        if let Some(c) = normalize_compat_char(raw) {
            for lc in c.to_lowercase() {
                out.push(lc);
            }
        }
    }
    out
}

/// Whether `c` is a CJK / East Asian script character that should be indexed per-character
/// (with spaces inserted between adjacent characters) so 1-char and 2-char words like
/// `报价`, `交期`, `面料` always hit FTS5 phrase queries.
pub fn is_cjk(c: char) -> bool {
    matches!(
        c as u32,
        0x3400..=0x4DBF   // CJK Unified Ideographs Extension A
        | 0x4E00..=0x9FFF // CJK Unified Ideographs
        | 0xF900..=0xFAFF // CJK Compatibility Ideographs
        | 0x3040..=0x309F // Hiragana
        | 0x30A0..=0x30FF // Katakana
        | 0xAC00..=0xD7AF // Hangul Syllables
        | 0x20000..=0x3FFFF // CJK Extensions B-G
    )
}

/// Deterministic Rust tokenizer for FTS5 indexing:
/// NFKC + lowercase + insert spaces between CJK characters while keeping ASCII/Latin
/// alphanumeric tokens intact.
///
/// Example: `"本单报价含税 SKU AB-123"` -> `"本 单 报 价 含 税 sku ab 123"`
pub fn tokenize_for_fts(input: &str) -> String {
    let normalized = nfkc_lowercase(input);
    let mut tokens: Vec<String> = Vec::new();
    let mut current = String::new();

    for c in normalized.chars() {
        if is_cjk(c) {
            if !current.is_empty() {
                tokens.push(std::mem::take(&mut current));
            }
            tokens.push(c.to_string());
        } else if c.is_alphanumeric() {
            current.push(c);
        } else if !current.is_empty() {
            tokens.push(std::mem::take(&mut current));
        }
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    tokens.join(" ")
}

/// Whether a normalized ASCII token is a structured identifier (SKU, order number, model
/// number, etc.): alphanumeric with `-`/`/`/`_`, containing at least one digit, and either
/// having an internal separator or mixing letters and digits (length >= 3).
fn is_identifier_token(token: &str) -> bool {
    let len = token.len();
    if !(3..=64).contains(&len) {
        return false;
    }
    if !token
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'/' | b'_'))
    {
        return false;
    }
    let has_digit = token.bytes().any(|b| b.is_ascii_digit());
    if !has_digit {
        return false;
    }
    let has_alpha = token.bytes().any(|b| b.is_ascii_alphabetic());
    let has_sep = token.bytes().any(|b| matches!(b, b'-' | b'/' | b'_'));
    // Must contain a separator (e.g. `ab-123`, `2026/05/01`, `12-34`) OR both letters & digits
    // (e.g. `sku102`, `a102`). Pure numbers like `500` or pure words like `fob-shenzhen` are
    // handled by FTS5 instead.
    has_sep || has_alpha
}

/// Extract normalized exact identifiers (SKU / order / model numbers) from text.
pub fn extract_identifiers(input: &str) -> Vec<String> {
    let normalized = nfkc_lowercase(input);
    let mut found = BTreeSet::new();
    let mut cur = String::new();

    let flush = |cur: &mut String, found: &mut BTreeSet<String>| {
        if cur.is_empty() {
            return;
        }
        let trimmed = cur.trim_matches(|c| matches!(c, '-' | '/' | '_'));
        if is_identifier_token(trimmed) {
            found.insert(trimmed.to_string());
        }
        cur.clear();
    };

    for c in normalized.chars() {
        if c.is_ascii_alphanumeric() || matches!(c, '-' | '/' | '_') {
            cur.push(c);
        } else {
            flush(&mut cur, &mut found);
        }
    }
    flush(&mut cur, &mut found);
    found.into_iter().collect()
}

/// Parsed search plan combining exact identifier constraints and FTS5 phrase clauses.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SearchPlan {
    pub identifiers: Vec<String>,
    pub fts_query: Option<String>,
}

/// Build an FTS5 phrase query + exact identifier filter from raw user search input.
///
/// Example:
/// - `"报价 交期"` -> `identifiers: []`, `fts_query: Some("\"报 价\" AND \"交 期\"")`
/// - `"AB-123"` -> `identifiers: ["ab-123"]`, `fts_query: None`
/// - `"AB-123 报价"` -> `identifiers: ["ab-123"]`, `fts_query: Some("\"报 价\"")`
pub fn build_search_plan(raw_query: &str) -> SearchPlan {
    let normalized = nfkc_lowercase(raw_query);
    let mut identifiers = BTreeSet::new();
    let mut phrases: Vec<String> = Vec::new();

    for raw_chunk in normalized.split_whitespace() {
        // Check if this chunk (stripped of surrounding punctuation) is an exact identifier.
        let trimmed_ident = raw_chunk.trim_matches(|c: char| !c.is_alphanumeric());
        let chunk_idents = extract_identifiers(raw_chunk);
        if chunk_idents.len() == 1 && chunk_idents[0] == trimmed_ident {
            identifiers.insert(chunk_idents[0].clone());
            continue;
        }
        // Mixed chunk (e.g., `SKU:AB-123` or `报价AB-123`): record embedded identifiers and
        // build FTS phrase clauses for the remaining non-identifier runs.
        for ident in &chunk_idents {
            identifiers.insert(ident.clone());
        }

        // Split the chunk into contiguous CJK runs and non-CJK alphanumeric runs.
        // Skip alphanumeric runs that were already captured as exact identifiers.
        let mut idx = 0;
        let chars: Vec<(usize, char)> = raw_chunk.char_indices().collect();
        while idx < chars.len() {
            let (_, ch) = chars[idx];
            if is_cjk(ch) {
                let mut parts = Vec::new();
                while idx < chars.len() && is_cjk(chars[idx].1) {
                    parts.push(chars[idx].1.to_string());
                    idx += 1;
                }
                if !parts.is_empty() {
                    phrases.push(format!("\"{}\"", parts.join(" ")));
                }
            } else if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '/' | '_') {
                let start = idx;
                while idx < chars.len()
                    && (chars[idx].1.is_ascii_alphanumeric()
                        || matches!(chars[idx].1, '-' | '/' | '_'))
                {
                    idx += 1;
                }
                let run: String = chars[start..idx].iter().map(|(_, c)| *c).collect();
                let trimmed = run.trim_matches(|c| matches!(c, '-' | '/' | '_'));
                if is_identifier_token(trimmed) {
                    identifiers.insert(trimmed.to_string());
                } else {
                    let tokenized = tokenize_for_fts(&run);
                    if !tokenized.is_empty() {
                        phrases.push(format!("\"{tokenized}\""));
                    }
                }
            } else if ch.is_alphanumeric() {
                let mut word = String::new();
                while idx < chars.len() && chars[idx].1.is_alphanumeric() && !is_cjk(chars[idx].1) {
                    word.push(chars[idx].1);
                    idx += 1;
                }
                if !word.is_empty() {
                    phrases.push(format!("\"{word}\""));
                }
            } else {
                idx += 1;
            }
        }
    }

    // Deduplicate phrases while preserving order.
    let mut deduped = Vec::new();
    for p in phrases {
        if !deduped.contains(&p) {
            deduped.push(p);
        }
    }
    let fts_query = (!deduped.is_empty()).then(|| deduped.join(" AND "));
    SearchPlan {
        identifiers: identifiers.into_iter().collect(),
        fts_query,
    }
}

/// Sync FTS5 and exact-identifier rows for one live memory inside an existing transaction.
pub fn index_memory(
    conn: &Connection,
    memory_id: &str,
    topic: &str,
    text: &str,
) -> rusqlite::Result<()> {
    remove_memory_index(conn, memory_id)?;
    let topic_tokens = tokenize_for_fts(topic);
    let body_tokens = tokenize_for_fts(text);
    conn.execute(
        "INSERT INTO bot_memories_fts (memory_id, topic_tokens, body_tokens) VALUES (?1, ?2, ?3)",
        params![memory_id, topic_tokens, body_tokens],
    )?;
    let mut idents = BTreeSet::new();
    for id in extract_identifiers(topic) {
        idents.insert(id);
    }
    for id in extract_identifiers(text) {
        idents.insert(id);
    }
    for ident in idents {
        conn.execute(
            "INSERT OR IGNORE INTO bot_memory_identifiers (memory_id, identifier) VALUES (?1, ?2)",
            params![memory_id, ident],
        )?;
    }
    Ok(())
}

/// Remove a memory's FTS5 and exact-identifier entries inside an existing transaction.
pub fn remove_memory_index(conn: &Connection, memory_id: &str) -> rusqlite::Result<()> {
    conn.execute(
        "DELETE FROM bot_memories_fts WHERE memory_id = ?1",
        params![memory_id],
    )?;
    conn.execute(
        "DELETE FROM bot_memory_identifiers WHERE memory_id = ?1",
        params![memory_id],
    )?;
    Ok(())
}

/// Idempotent startup backfill: rebuilds `bot_memories_fts` and `bot_memory_identifiers`
/// whenever the FTS table is empty or mismatched with live (`forgotten_at IS NULL`) rows.
pub fn backfill_index_if_needed(conn: &Connection) -> rusqlite::Result<usize> {
    let live_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM bot_memories WHERE forgotten_at IS NULL",
        [],
        |r| r.get(0),
    )?;
    let fts_count: i64 = conn.query_row("SELECT COUNT(*) FROM bot_memories_fts", [], |r| r.get(0))?;
    let missing: i64 = conn.query_row(
        "SELECT COUNT(*) FROM bot_memories m
         WHERE m.forgotten_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM bot_memories_fts f WHERE f.memory_id = m.id)",
        [],
        |r| r.get(0),
    )?;
    let stale: i64 = conn.query_row(
        "SELECT COUNT(*) FROM bot_memories_fts f
         WHERE NOT EXISTS (
             SELECT 1 FROM bot_memories m WHERE m.id = f.memory_id AND m.forgotten_at IS NULL
         )",
        [],
        |r| r.get(0),
    )?;
    if live_count == fts_count && missing == 0 && stale == 0 {
        return Ok(0);
    }

    let rows: Vec<(String, String, String)> = {
        let mut stmt = conn.prepare(
            "SELECT id, topic, text FROM bot_memories WHERE forgotten_at IS NULL",
        )?;
        let iter = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
        iter.collect::<rusqlite::Result<Vec<_>>>()?
    };

    let tx = conn.unchecked_transaction()?;
    tx.execute("DELETE FROM bot_memories_fts", [])?;
    tx.execute("DELETE FROM bot_memory_identifiers", [])?;
    for (id, topic, text) in &rows {
        index_memory(&tx, id, topic, text)?;
    }
    tx.commit()?;
    Ok(rows.len())
}

/// Scope filter enforced in SQL before ranking/LIMIT.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SearchScopeFilter<'a> {
    /// Owner or unbound terminal: all scopes of this Bot.
    All,
    /// Global memories only (`scope_key IS NULL`).
    GlobalOnly,
    /// Exactly one scope (`scope_key = sk`).
    ExactScope(&'a str),
    /// Global + one bound scope (`scope_key IS NULL OR scope_key = sk`).
    GlobalAndScope(&'a str),
}

/// Search memories with SQL-level filtering (bot_id, scope, forgotten_at, valid_until,
/// exact identifiers, FTS5 MATCH) BEFORE `LIMIT`, then Frecency ranking, and increment
/// `use_count` / `last_used_at` on the returned rows.
pub fn search_memories(
    conn: &Connection,
    bot_id: &str,
    scope_filter: SearchScopeFilter<'_>,
    preferred_scope: Option<&str>,
    raw_query: &str,
    limit: usize,
    now: i64,
) -> rusqlite::Result<Vec<MemoryRow>> {
    search_memories_with_space(
        conn,
        bot_id,
        None,
        scope_filter,
        preferred_scope,
        raw_query,
        limit,
        now,
    )
}

/// Same as `search_memories`, but when `same_space_owner_and_space` is `Some((owner_user_id, space_id))`,
/// scoped customer memories (`scope_key = sk`) written by any non-archived Bot in the exact same
/// Space are also readable (while global memories `scope_key IS NULL` stay restricted to `bot_id`).
#[allow(clippy::too_many_arguments)]
pub fn search_memories_with_space(
    conn: &Connection,
    bot_id: &str,
    same_space_owner_and_space: Option<(&str, &str)>,
    scope_filter: SearchScopeFilter<'_>,
    preferred_scope: Option<&str>,
    raw_query: &str,
    limit: usize,
    now: i64,
) -> rusqlite::Result<Vec<MemoryRow>> {
    let plan = build_search_plan(raw_query);
    if plan.identifiers.is_empty() && plan.fts_query.is_none() {
        return Ok(Vec::new());
    }

    let limit = limit.clamp(1, 100);
    let candidate_limit = (limit * 4).clamp(50, 200) as i64;

    let m_cols = MEMORY_COLUMNS
        .split(',')
        .map(|c| format!("m.{}", c.trim()))
        .collect::<Vec<_>>()
        .join(", ");

    let mut sql = String::new();
    let mut param_values: Vec<rusqlite::types::Value> = Vec::new();

    if plan.fts_query.is_some() {
        sql.push_str(&format!(
            "SELECT {m_cols}, bm25(bot_memories_fts, 0.0, 2.0, 1.0) AS rank_score
             FROM bot_memories_fts
             INNER JOIN bot_memories m ON m.id = bot_memories_fts.memory_id
             WHERE bot_memories_fts MATCH ?1"
        ));
        param_values.push(rusqlite::types::Value::Text(
            plan.fts_query.clone().unwrap(),
        ));
    } else {
        sql.push_str(&format!(
            "SELECT {m_cols}, 0.0 AS rank_score
             FROM bot_memories m
             WHERE 1 = 1"
        ));
    }

    let next_idx = |vals: &[rusqlite::types::Value]| vals.len() + 1;

    // Hard SQL filters BEFORE LIMIT:
    sql.push_str(" AND m.forgotten_at IS NULL");

    let now_p = next_idx(&param_values);
    sql.push_str(&format!(
        " AND (m.valid_until IS NULL OR m.valid_until > ?{now_p})"
    ));
    param_values.push(rusqlite::types::Value::Integer(now));

    match (scope_filter, same_space_owner_and_space) {
        (SearchScopeFilter::All, _) => {
            let bot_p = next_idx(&param_values);
            sql.push_str(&format!(" AND m.bot_id = ?{bot_p}"));
            param_values.push(rusqlite::types::Value::Text(bot_id.to_string()));
        }
        (SearchScopeFilter::GlobalOnly, _) => {
            let bot_p = next_idx(&param_values);
            sql.push_str(&format!(" AND m.bot_id = ?{bot_p} AND m.scope_key IS NULL"));
            param_values.push(rusqlite::types::Value::Text(bot_id.to_string()));
        }
        (SearchScopeFilter::ExactScope(sk), None) => {
            let bot_p = next_idx(&param_values);
            param_values.push(rusqlite::types::Value::Text(bot_id.to_string()));
            let p = next_idx(&param_values);
            param_values.push(rusqlite::types::Value::Text(sk.to_string()));
            sql.push_str(&format!(" AND m.bot_id = ?{bot_p} AND m.scope_key = ?{p}"));
        }
        (SearchScopeFilter::ExactScope(sk), Some((owner_uid, space_id))) => {
            let owner_p = next_idx(&param_values);
            param_values.push(rusqlite::types::Value::Text(owner_uid.to_string()));
            let space_p = next_idx(&param_values);
            param_values.push(rusqlite::types::Value::Text(space_id.to_string()));
            let sk_p = next_idx(&param_values);
            param_values.push(rusqlite::types::Value::Text(sk.to_string()));
            sql.push_str(&format!(
                " AND m.scope_key = ?{sk_p} AND m.bot_id IN (SELECT id FROM terminal_bots WHERE user_id = ?{owner_p} AND archived_at IS NULL AND space_id = ?{space_p})"
            ));
        }
        (SearchScopeFilter::GlobalAndScope(sk), None) => {
            let bot_p = next_idx(&param_values);
            param_values.push(rusqlite::types::Value::Text(bot_id.to_string()));
            let p = next_idx(&param_values);
            param_values.push(rusqlite::types::Value::Text(sk.to_string()));
            sql.push_str(&format!(
                " AND m.bot_id = ?{bot_p} AND (m.scope_key IS NULL OR m.scope_key = ?{p})"
            ));
        }
        (SearchScopeFilter::GlobalAndScope(sk), Some((owner_uid, space_id))) => {
            let bot_p = next_idx(&param_values);
            param_values.push(rusqlite::types::Value::Text(bot_id.to_string()));
            let owner_p = next_idx(&param_values);
            param_values.push(rusqlite::types::Value::Text(owner_uid.to_string()));
            let space_p = next_idx(&param_values);
            param_values.push(rusqlite::types::Value::Text(space_id.to_string()));
            let sk_p = next_idx(&param_values);
            param_values.push(rusqlite::types::Value::Text(sk.to_string()));
            sql.push_str(&format!(
                " AND ((m.bot_id = ?{bot_p} AND m.scope_key IS NULL) OR (m.scope_key = ?{sk_p} AND m.bot_id IN (SELECT id FROM terminal_bots WHERE user_id = ?{owner_p} AND archived_at IS NULL AND space_id = ?{space_p})))"
            ));
        }
    }

    for ident in &plan.identifiers {
        let p = next_idx(&param_values);
        sql.push_str(&format!(
            " AND EXISTS (SELECT 1 FROM bot_memory_identifiers bi WHERE bi.memory_id = m.id AND bi.identifier = ?{p})"
        ));
        param_values.push(rusqlite::types::Value::Text(ident.clone()));
    }

    if plan.fts_query.is_some() {
        sql.push_str(" ORDER BY rank_score ASC, m.updated_at DESC");
    } else {
        sql.push_str(" ORDER BY m.pinned DESC, m.updated_at DESC");
    }

    let lim_p = next_idx(&param_values);
    sql.push_str(&format!(" LIMIT ?{lim_p}"));
    param_values.push(rusqlite::types::Value::Integer(candidate_limit));

    let candidates: Vec<(MemoryRow, f64)> = {
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(rusqlite::params_from_iter(param_values.iter()), |r| {
            let row = memory_row(r)?;
            let rank: f64 = r.get(19)?;
            Ok((row, rank))
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };

    if candidates.is_empty() {
        return Ok(Vec::new());
    }

    let has_ident = !plan.identifiers.is_empty();
    let mut scored: Vec<(f64, MemoryRow)> = candidates
        .into_iter()
        .map(|(row, raw_bm25)| {
            let score = frecency_score(&row, raw_bm25, has_ident, preferred_scope, now);
            (score, row)
        })
        .collect();

    scored.sort_by(|(sa, a), (sb, b)| {
        sb.total_cmp(sa)
            .then_with(|| b.updated_at.cmp(&a.updated_at))
            .then_with(|| b.id.cmp(&a.id))
    });
    scored.truncate(limit);

    let mut results: Vec<MemoryRow> = scored.into_iter().map(|(_, row)| row).collect();

    // Increment use_count / last_used_at on explicit search results.
    if !results.is_empty() {
        let tx = conn.unchecked_transaction()?;
        for m in &mut results {
            tx.execute(
                "UPDATE bot_memories SET use_count = use_count + 1, last_used_at = ?1 WHERE id = ?2",
                params![now, m.id],
            )?;
            m.use_count += 1;
            m.last_used_at = Some(now);
        }
        tx.commit()?;
    }

    Ok(results)
}

/// Frecency ranking combining BM25 relevance, exact identifier match, scope match,
/// usage frequency (`log(1 + use_count)`), recency half-life decay (30d), pinned status,
/// and source trust weight (`owner > bot > tidy > extract`).
pub fn frecency_score(
    m: &MemoryRow,
    raw_bm25: f64,
    matched_identifier: bool,
    preferred_scope: Option<&str>,
    now: i64,
) -> f64 {
    // SQLite FTS5 bm25() is negative (more negative = stronger match).
    let bm25_score = (-raw_bm25).max(0.0);
    let ident_bonus = if matched_identifier { 5.0 } else { 0.0 };
    let scope_bonus = match (preferred_scope, m.scope_key.as_deref()) {
        (Some(pref), Some(sk)) if pref == sk => 2.5,
        _ => 0.0,
    };
    let freq_score = (1.0 + (m.use_count.max(0) as f64)).ln() * 0.8;
    let ref_ts = m.last_used_at.unwrap_or(m.updated_at).max(m.updated_at);
    let age_days = ((now - ref_ts).max(0) as f64) / 86_400_000.0;
    let recency_score = (-age_days * std::f64::consts::LN_2 / 30.0).exp() * 1.5;
    let pinned_bonus = if m.pinned { 2.0 } else { 0.0 };
    let source_bonus = match m.source.as_str() {
        "owner" => 1.0,
        "bot" => 0.6,
        "tidy" => 0.5,
        "extract" => 0.2,
        _ => 0.3,
    };
    bm25_score
        + ident_bonus
        + scope_bonus
        + freq_score
        + recency_score
        + pinned_bonus
        + source_bonus
}

/// Check if `haystack` (topic + text) leaks a bound scope's `label`, `aliases`, or scope slug
/// when a scoped terminal tries to save a memory with `global: true`.
/// Returns the matched term if a leak is detected.
pub fn detect_scope_leak(
    topic: &str,
    text: &str,
    scope_key: &str,
    label: &str,
    aliases: &[String],
) -> Option<String> {
    let combined = nfkc_lowercase(&format!("{topic}\n{text}"));
    let mut needles: Vec<String> = Vec::new();
    let slug = if scope_key.len() >= 9 && scope_key[..9].eq_ignore_ascii_case("customer:") {
        &scope_key[9..]
    } else if scope_key.len() >= 2 && scope_key[..2].eq_ignore_ascii_case("c:") {
        &scope_key[2..]
    } else {
        scope_key
    };
    for raw in std::iter::once(label)
        .chain(aliases.iter().map(String::as_str))
        .chain(std::iter::once(slug))
    {
        let norm = nfkc_lowercase(raw.trim());
        if norm.chars().count() >= 2 && !needles.contains(&norm) {
            needles.push(norm);
        }
    }
    for needle in needles {
        if contains_term(&combined, &needle) {
            return Some(needle);
        }
    }
    None
}

/// Boundary-aware substring check: ASCII-only needles check ASCII alphanumeric boundaries so
/// `"alex"` matches `"Alex"`, `"Alex报价"`, `"for alex's order"` without matching `"alexander"`;
/// CJK or mixed needles match as direct substrings.
fn contains_term(haystack: &str, needle: &str) -> bool {
    let ascii_word = needle.chars().all(|c| c.is_ascii_alphanumeric());
    if !ascii_word {
        return haystack.contains(needle);
    }
    let bytes = haystack.as_bytes();
    let mut offset = 0;
    while let Some(pos) = haystack[offset..].find(needle) {
        let abs = offset + pos;
        let end = abs + needle.len();
        let left_ok = abs == 0 || !bytes[abs - 1].is_ascii_alphanumeric();
        let right_ok = end == bytes.len() || !bytes[end].is_ascii_alphanumeric();
        if left_ok && right_ok {
            return true;
        }
        offset = abs + 1;
        while offset < haystack.len() && !haystack.is_char_boundary(offset) {
            offset += 1;
        }
    }
    false
}

/// Helper for tests / diagnostics: map of live memory_id -> stored identifiers.
#[cfg(test)]
pub fn identifiers_by_memory(
    conn: &Connection,
) -> rusqlite::Result<std::collections::HashMap<String, Vec<String>>> {
    let mut stmt = conn.prepare(
        "SELECT memory_id, identifier FROM bot_memory_identifiers ORDER BY identifier ASC",
    )?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
    let mut map: std::collections::HashMap<String, Vec<String>> = std::collections::HashMap::new();
    for row in rows {
        let (mid, ident) = row?;
        map.entry(mid).or_default().push(ident);
    }
    Ok(map)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokenizer_splits_cjk_and_keeps_ascii_tokens() {
        assert_eq!(
            tokenize_for_fts("本单报价含税 SKU AB-123"),
            "本 单 报 价 含 税 sku ab 123"
        );
        assert_eq!(
            tokenize_for_fts("ＡＢ－１２３　交期30天"),
            "ab 123 交 期 30 天"
        );
    }

    #[test]
    fn search_plan_builds_cjk_phrase_and_exact_identifiers() {
        let p1 = build_search_plan("报价 交期");
        assert!(p1.identifiers.is_empty());
        assert_eq!(p1.fts_query.as_deref(), Some("\"报 价\" AND \"交 期\""));

        let p2 = build_search_plan("AB-123");
        assert_eq!(p2.identifiers, vec!["ab-123"]);
        assert_eq!(p2.fts_query, None);

        let p3 = build_search_plan("AB-123 报价");
        assert_eq!(p3.identifiers, vec!["ab-123"]);
        assert_eq!(p3.fts_query.as_deref(), Some("\"报 价\""));

        // Special FTS5 characters never produce syntax errors
        let p4 = build_search_plan("SKU-A102 (报价)* \"OR\" NOT:test");
        assert_eq!(p4.identifiers, vec!["sku-a102"]);
        assert!(p4.fts_query.as_deref().unwrap().contains("\"报 价\""));
    }

    #[test]
    fn identifier_extraction_is_exact() {
        assert_eq!(
            extract_identifiers("本单报价含税 SKU AB-123 对比 AB-1234 订单 ORD_2026_88"),
            vec!["ab-123", "ab-1234", "ord_2026_88"]
        );
        assert!(extract_identifiers("常规报价 500 件 fob-shenzhen").is_empty());
    }

    #[test]
    fn leak_detection_catches_label_and_aliases_cleanly() {
        let aliases = vec!["亚历克斯".to_string(), "Acme Corp".to_string()];
        assert!(detect_scope_leak("报价", "Alex 要求含税", "c:alex", "Alex", &aliases).is_some());
        assert!(detect_scope_leak("报价", "亚历克斯的货期", "c:alex", "Alex", &aliases).is_some());
        assert!(detect_scope_leak("报价", "ACME CORP terms", "c:alex", "Alex", &aliases).is_some());
        assert!(detect_scope_leak("报价", "Alex报价单", "c:alex", "Alex", &aliases).is_some());
        assert!(detect_scope_leak("常规", "FOB 深圳标准流程", "c:alex", "Alex", &aliases).is_none());
        assert!(detect_scope_leak("常规", "Alexander is unrelated", "c:alex", "Alex", &aliases).is_none());
    }
}
