use std::collections::BTreeMap;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use super::cas::CasStore;
use super::now_ms;

pub const VALID_TYPES: [&str; 9] = [
    "slides",
    "design",
    "design-system",
    "whiteboard",
    "sheets",
    "data",
    "docs",
    "motion",
    "page",
];

pub fn is_valid_type(t: &str) -> bool {
    VALID_TYPES.contains(&t)
}

pub fn init(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS open_artifacts (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id),
            space_id TEXT,
            terminal_id TEXT,
            bot_id TEXT,
            artifact_type TEXT NOT NULL,
            title TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            archived_at INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_open_artifacts_user ON open_artifacts(user_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_open_artifacts_space ON open_artifacts(user_id, space_id);
        CREATE INDEX IF NOT EXISTS idx_open_artifacts_terminal ON open_artifacts(user_id, terminal_id);

        CREATE TABLE IF NOT EXISTS open_artifact_files (
            artifact_id TEXT NOT NULL REFERENCES open_artifacts(id) ON DELETE CASCADE,
            path TEXT NOT NULL,
            content BLOB NOT NULL,
            sha256 TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (artifact_id, path)
        );

        CREATE TABLE IF NOT EXISTS open_artifact_blobs (
            artifact_id TEXT NOT NULL REFERENCES open_artifacts(id) ON DELETE CASCADE,
            id TEXT NOT NULL,
            mime_type TEXT NOT NULL,
            data BLOB NOT NULL,
            cas_sha256 TEXT,
            created_at INTEGER NOT NULL,
            PRIMARY KEY (artifact_id, id)
        );

        CREATE TABLE IF NOT EXISTS open_artifact_comments (
            id TEXT PRIMARY KEY,
            artifact_id TEXT NOT NULL REFERENCES open_artifacts(id) ON DELETE CASCADE,
            anchor_json TEXT NOT NULL,
            resolved INTEGER NOT NULL DEFAULT 0,
            messages_json TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_oa_comments_artifact ON open_artifact_comments(artifact_id, created_at ASC);

        CREATE TABLE IF NOT EXISTS open_artifact_history (
            id TEXT PRIMARY KEY,
            artifact_id TEXT NOT NULL REFERENCES open_artifacts(id) ON DELETE CASCADE,
            rev INTEGER NOT NULL,
            actor_name TEXT NOT NULL,
            note TEXT,
            files_json TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_oa_history_artifact ON open_artifact_history(artifact_id, rev DESC);
        ",
    )?;

    if !column_exists(conn, "open_artifact_blobs", "cas_sha256")? {
        conn.execute(
            "ALTER TABLE open_artifact_blobs ADD COLUMN cas_sha256 TEXT",
            [],
        )?;
    }
    if !column_exists(conn, "open_artifacts", "tags_json")? {
        conn.execute(
            "ALTER TABLE open_artifacts ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]'",
            [],
        )?;
    }
    if !column_exists(conn, "open_artifacts", "project_group")? {
        conn.execute(
            "ALTER TABLE open_artifacts ADD COLUMN project_group TEXT NOT NULL DEFAULT ''",
            [],
        )?;
    }
    if !column_exists(conn, "open_artifacts", "pinned")? {
        conn.execute(
            "ALTER TABLE open_artifacts ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }
    if !column_exists(conn, "open_artifacts", "excerpt")? {
        conn.execute(
            "ALTER TABLE open_artifacts ADD COLUMN excerpt TEXT NOT NULL DEFAULT ''",
            [],
        )?;
    }
    if !column_exists(conn, "open_artifacts", "search_text")? {
        conn.execute(
            "ALTER TABLE open_artifacts ADD COLUMN search_text TEXT NOT NULL DEFAULT ''",
            [],
        )?;
    }

    Ok(())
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

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpenArtifactRow {
    pub id: String,
    pub user_id: String,
    pub space_id: Option<String>,
    pub terminal_id: Option<String>,
    pub bot_id: Option<String>,
    pub artifact_type: String,
    pub title: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub project_group: String,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub excerpt: String,
    #[serde(default)]
    pub search_text: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub archived_at: Option<i64>,
}

pub fn normalize_tags(raw: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    for tag in raw {
        let clean = tag.trim().trim_start_matches('#').trim();
        if clean.is_empty() {
            continue;
        }
        let lowered = clean.to_lowercase();
        if !out.iter().any(|existing: &String| existing.to_lowercase() == lowered) {
            out.push(clean.chars().take(64).collect());
        }
        if out.len() >= 20 {
            break;
        }
    }
    out
}

fn parse_tags_json(raw: Option<String>) -> Vec<String> {
    raw.and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
        .unwrap_or_default()
}

fn strip_html_tags(html: &str) -> String {
    let mut out = String::with_capacity(html.len().min(8192));
    let mut in_tag = false;
    let mut in_script_or_style = false;
    let lower = html.to_ascii_lowercase();
    let bytes = html.as_bytes();
    let mut i = 0;
    while i < bytes.len() && out.len() < 8192 {
        if !in_tag && bytes[i] == b'<' {
            let rest = &lower[i..];
            if rest.starts_with("<script") || rest.starts_with("<style") {
                in_script_or_style = true;
            } else if rest.starts_with("</script") || rest.starts_with("</style") {
                in_script_or_style = false;
            }
            in_tag = true;
            out.push(' ');
            i += 1;
            continue;
        }
        if in_tag {
            if bytes[i] == b'>' {
                in_tag = false;
            }
            i += 1;
            continue;
        }
        if in_script_or_style {
            i += 1;
            continue;
        }
        if let Some(ch) = html[i..].chars().next() {
            out.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    out.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn extract_html_meta_description(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let mut pos = 0;
    while let Some(idx) = lower[pos..].find("<meta") {
        let start = pos + idx;
        let end = lower[start..].find('>')? + start + 1;
        let tag = &html[start..end];
        let tag_lower = &lower[start..end];
        if tag_lower.contains("name=\"description\"") || tag_lower.contains("name='description'") {
            if let Some(c_idx) = tag_lower.find("content=") {
                let after = tag[c_idx + 8..].trim_start();
                let quote = after.chars().next()?;
                if quote == '"' || quote == '\'' {
                    let inner = &after[1..];
                    if let Some(close) = inner.find(quote) {
                        let val = inner[..close].trim();
                        if !val.is_empty() {
                            return Some(val.to_string());
                        }
                    }
                }
            }
        }
        pos = end;
    }
    None
}

fn collect_json_text(val: &Value, out: &mut Vec<String>, budget: usize) {
    if out.iter().map(|s| s.len()).sum::<usize>() >= budget {
        return;
    }
    match val {
        Value::String(s) => {
            let t = s.trim();
            if t.len() >= 2
                && !t.starts_with('#')
                && !t.starts_with("http://")
                && !t.starts_with("https://")
                && !t.starts_with("oa_")
                && !t.contains("://")
                && t.chars().any(|c| c.is_alphabetic() || ('\u{4e00}'..='\u{9fff}').contains(&c))
            {
                out.push(t.chars().take(160).collect());
            }
        }
        Value::Array(arr) => {
            for item in arr.iter().take(64) {
                collect_json_text(item, out, budget);
            }
        }
        Value::Object(map) => {
            for (k, v) in map {
                if matches!(
                    k.as_str(),
                    "id" | "rev" | "order" | "created" | "updated" | "at" | "engine" | "kind" | "color" | "sha256" | "hash"
                ) {
                    continue;
                }
                collect_json_text(v, out, budget);
            }
        }
        _ => {}
    }
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    let trimmed = s.trim();
    if trimmed.chars().count() <= max_chars {
        trimmed.to_string()
    } else {
        let mut out: String = trimmed.chars().take(max_chars.saturating_sub(1)).collect();
        out.push('…');
        out
    }
}

/// Derive a concise cover excerpt (<= 240 chars) and searchable plain-text index (<= 4000 chars)
/// from an artifact's files so Open Artifacts have cover previews and full-text search parity
/// with Markdown Notes.
pub fn extract_excerpt_and_search(
    artifact_type: &str,
    title: &str,
    files: &[(String, Vec<u8>)],
) -> (String, String) {
    let mut parts: Vec<String> = Vec::new();
    let mut explicit_excerpt: Option<String> = None;

    match artifact_type {
        "page" => {
            if let Some((_, bytes)) = files.iter().find(|(p, _)| p == "project/index.html") {
                if let Ok(html) = std::str::from_utf8(bytes) {
                    explicit_excerpt = extract_html_meta_description(html);
                    let plain = strip_html_tags(html);
                    if !plain.is_empty() {
                        parts.push(plain);
                    }
                }
            }
        }
        "slides" => {
            for (path, bytes) in files {
                if path.starts_with("project/slides/") && path.ends_with(".html") {
                    if let Ok(html) = std::str::from_utf8(bytes) {
                        let plain = strip_html_tags(html);
                        if !plain.is_empty() {
                            parts.push(plain);
                        }
                    }
                }
            }
        }
        _ => {
            for (path, bytes) in files {
                if path.ends_with(".json") || path.ends_with(".md") || path.ends_with(".html") {
                    if let Ok(text) = std::str::from_utf8(bytes) {
                        if path.ends_with(".html") {
                            let plain = strip_html_tags(text);
                            if !plain.is_empty() {
                                parts.push(plain);
                            }
                        } else if path.ends_with(".json") {
                            if let Ok(val) = serde_json::from_str::<Value>(text) {
                                collect_json_text(&val, &mut parts, 4096);
                            }
                        } else {
                            let plain = text.split_whitespace().collect::<Vec<_>>().join(" ");
                            if !plain.is_empty() {
                                parts.push(plain);
                            }
                        }
                    }
                }
            }
        }
    }

    let combined = parts.join(" · ");
    let clean_excerpt = explicit_excerpt
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| truncate_chars(s, 240))
        .unwrap_or_else(|| {
            // Avoid repeating the title verbatim at the start of the cover excerpt.
            let body = combined
                .strip_prefix(title.trim())
                .map(|rest| rest.trim_start_matches([' ', '·', '-', ':', '：']))
                .unwrap_or(combined.as_str());
            truncate_chars(body, 240)
        });
    let search_text = truncate_chars(
        &format!("{} {}", title.trim(), combined),
        4000,
    );
    (clean_excerpt, search_text)
}

pub fn refresh_indexed_text(conn: &Connection, artifact_id: &str) -> rusqlite::Result<()> {
    let meta: Option<(String, String)> = conn
        .query_row(
            "SELECT artifact_type, title FROM open_artifacts WHERE id = ?1",
            params![artifact_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((artifact_type, title)) = meta else {
        return Ok(());
    };
    let files: Vec<(String, Vec<u8>)> = {
        let mut stmt = conn.prepare(
            "SELECT path, content FROM open_artifact_files WHERE artifact_id = ?1 ORDER BY path ASC",
        )?;
        let rows = stmt.query_map(params![artifact_id], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    let (excerpt, search_text) = extract_excerpt_and_search(&artifact_type, &title, &files);
    conn.execute(
        "UPDATE open_artifacts SET excerpt = ?1, search_text = ?2 WHERE id = ?3",
        params![excerpt, search_text, artifact_id],
    )?;
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpenArtifactFileEntry {
    pub path: String,
    pub size: usize,
    pub hash: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpenArtifactCommentThread {
    pub id: String,
    pub anchor: Value,
    pub resolved: bool,
    pub messages: Vec<Value>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpenArtifactHistoryEntry {
    pub id: String,
    pub rev: i64,
    pub actor_name: String,
    pub note: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Default)]
pub struct ListFilter<'a> {
    pub space_id: Option<&'a str>,
    pub artifact_type: Option<&'a str>,
    pub terminal_id: Option<&'a str>,
    pub bot_id: Option<&'a str>,
    pub include_archived: bool,
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

/// Strictly normalize an artifact-relative path, rejecting traversal (`..`),
/// leading slashes, backslashes, NUL bytes, or empty segments.
pub fn normalize_rel_path(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_start_matches("./");
    if trimmed.is_empty()
        || trimmed.starts_with('/')
        || trimmed.contains('\\')
        || trimmed.bytes().any(|b| b == 0 || b < 0x20)
    {
        return None;
    }
    let mut parts = Vec::new();
    for seg in trimmed.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." {
            return None;
        }
        parts.push(seg);
    }
    if parts.is_empty() {
        return None;
    }
    Some(parts.join("/"))
}

fn iso_now() -> String {
    chrono::Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string()
}

/// Starter files for a brand-new Open Artifact of any of the 9 supported types.
pub fn scaffold_files(artifact_type: &str, id: &str, title: &str) -> BTreeMap<String, Vec<u8>> {
    let now = iso_now();
    let mut files = BTreeMap::new();
    match artifact_type {
        "slides" => {
            let deck = json!({
                "v": 5,
                "createdOnFiles": { "v": 1, "at": now },
                "lists": "css",
                "format": { "v": 1, "shared": ["project/deck.css"] },
                "title": title,
                "order": ["s1"],
                "cover": "s1",
                "sections": {},
                "faces": {},
                "designSystems": [],
                "attachments": {}
            });
            // Shared rules style slides by class: `body` belongs to the editor.
            let css = r#":root {
  --slide-bg: #fafaf9;
  --slide-ink: #18181b;
  --slide-muted: #52525b;
  --slide-accent: #2563eb;
}
.title-slide {
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 120px 144px;
  background: var(--slide-bg);
  color: var(--slide-ink);
  font-family: system-ui, sans-serif;
}
.title-slide h1 {
  margin: 0 0 30px;
  font-size: 96px;
  line-height: 1.1;
  letter-spacing: -0.03em;
}
.title-slide p {
  margin: 0;
  font-size: 36px;
  color: var(--slide-muted);
}
"#;
            let esc_title = title
                .replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;");
            // A slide is exactly one `<section>` named like its file. The editor
            // opens anything else, a whole HTML page included, read-only.
            let slide1 = format!(
                "<section id=\"s1\" class=\"title-slide\">\n<h1>{esc_title}</h1>\n<p>Edit this slide directly or ask your Offdesk agent to build out the deck.</p>\n</section>\n"
            );
            files.insert(
                "project/deck.json".into(),
                format!("{}\n", serde_json::to_string_pretty(&deck).unwrap()).into_bytes(),
            );
            files.insert("project/deck.css".into(), css.as_bytes().to_vec());
            files.insert("project/slides/s1.html".into(), slide1.into_bytes());
        }
        "design" => {
            let canvas = json!({
                "v": 2,
                "createdOnFiles": { "v": 1, "at": now },
                "title": title,
                "launch": { "view": "canvas" },
                "pages": [],
                "boards": {},
                "order": [],
                "notes": {},
                "designSystems": []
            });
            files.insert(
                "project/canvas.json".into(),
                format!("{}\n", serde_json::to_string_pretty(&canvas).unwrap()).into_bytes(),
            );
        }
        "design-system" => {
            let ds = json!({
                "v": 1,
                "layout": "files",
                "createdOnFiles": { "v": 1, "at": now },
                "title": title,
                "tokens": { "colors": {}, "spacing": {}, "radii": {} },
                "textStyles": {},
                "components": {},
                "assets": {}
            });
            files.insert(
                "project/design-system.json".into(),
                format!("{}\n", serde_json::to_string_pretty(&ds).unwrap()).into_bytes(),
            );
        }
        "whiteboard" => {
            let meta = json!({ "v": 1, "title": title, "order": [] });
            let inks = json!({ "colors": {} });
            files.insert(
                "db/board/meta.json".into(),
                format!("{}\n", serde_json::to_string_pretty(&meta).unwrap()).into_bytes(),
            );
            files.insert(
                "db/board/inks.json".into(),
                format!("{}\n", serde_json::to_string_pretty(&inks).unwrap()).into_bytes(),
            );
        }
        "data" => {
            let meta = json!({ "v": 1, "title": title, "createdAt": now });
            files.insert(
                "db/meta.json".into(),
                format!("{}\n", serde_json::to_string_pretty(&meta).unwrap()).into_bytes(),
            );
        }
        "motion" => {
            let meta = json!({
                "v": 1,
                "title": title,
                "createdAt": now,
                "fps": 30,
                "width": 1920,
                "height": 1080,
                "order": []
            });
            files.insert(
                "db/film/meta.json".into(),
                format!("{}\n", serde_json::to_string_pretty(&meta).unwrap()).into_bytes(),
            );
        }
        "docs" => {
            let doc_manifest = json!({
                "id": id,
                "name": title,
                "created": now,
                "head": 1,
                "updated": now,
                "files": [{
                    "id": "t1",
                    "name": "Tab 1",
                    "order": "a0",
                    "rev": 1,
                    "content": { "kind": "node", "id": "n_t1", "engine": "prose" }
                }],
                "enums": []
            });
            let tab = json!({
                "rev": 1,
                "blocks": [{
                    "id": "init.1",
                    "type": "paragraph",
                    "attrs": {},
                    "inline": []
                }]
            });
            files.insert(
                "doc/doc.json".into(),
                format!("{}\n", serde_json::to_string_pretty(&doc_manifest).unwrap()).into_bytes(),
            );
            files.insert(
                "doc/tabs/t1.json".into(),
                format!("{}\n", serde_json::to_string_pretty(&tab).unwrap()).into_bytes(),
            );
        }
        "sheets" => {
            let meta = json!({
                "id": id,
                "createdAt": now,
                "title": title
            });
            files.insert(
                "sheet/sheet.json".into(),
                format!("{}\n", serde_json::to_string_pretty(&meta).unwrap()).into_bytes(),
            );
            files.insert("sheet/edits.jsonl".into(), Vec::new());
        }
        _ => {
            // Interactive standalone HTML page (`page`)
            let esc_title = title
                .replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;");
            let html = format!(
                "<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\" />\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />\n<title>{esc_title}</title>\n<style>body {{ font-family: system-ui, sans-serif; max-width: 760px; margin: 48px auto; padding: 0 24px; color: #18181b; }}</style>\n</head>\n<body>\n  <h1>{esc_title}</h1>\n  <p>Interactive Open Artifact page ready for your Offdesk agent.</p>\n</body>\n</html>\n"
            );
            files.insert("project/index.html".into(), html.into_bytes());
        }
    }
    files
}

const OA_SELECT_COLS: &str =
    "id, user_id, space_id, terminal_id, bot_id, artifact_type, title, tags_json, project_group, pinned, excerpt, search_text, created_at, updated_at, archived_at";

fn map_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<OpenArtifactRow> {
    Ok(OpenArtifactRow {
        id: row.get(0)?,
        user_id: row.get(1)?,
        space_id: row.get(2)?,
        terminal_id: row.get(3)?,
        bot_id: row.get(4)?,
        artifact_type: row.get(5)?,
        title: row.get(6)?,
        tags: parse_tags_json(row.get(7)?),
        project_group: row.get::<_, Option<String>>(8)?.unwrap_or_default(),
        pinned: row.get::<_, i64>(9).unwrap_or(0) != 0,
        excerpt: row.get::<_, Option<String>>(10)?.unwrap_or_default(),
        search_text: row.get::<_, Option<String>>(11)?.unwrap_or_default(),
        created_at: row.get(12)?,
        updated_at: row.get(13)?,
        archived_at: row.get(14)?,
    })
}

pub fn create(
    conn: &Connection,
    user_id: &str,
    artifact_type: &str,
    title: &str,
    space_id: Option<&str>,
    terminal_id: Option<&str>,
    bot_id: Option<&str>,
    initial_files: Option<&BTreeMap<String, Vec<u8>>>,
) -> rusqlite::Result<OpenArtifactRow> {
    create_with_meta(
        conn,
        user_id,
        artifact_type,
        title,
        space_id,
        terminal_id,
        bot_id,
        &[],
        "",
        false,
        initial_files,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn create_with_meta(
    conn: &Connection,
    user_id: &str,
    artifact_type: &str,
    title: &str,
    space_id: Option<&str>,
    terminal_id: Option<&str>,
    bot_id: Option<&str>,
    tags: &[String],
    project_group: &str,
    pinned: bool,
    initial_files: Option<&BTreeMap<String, Vec<u8>>>,
) -> rusqlite::Result<OpenArtifactRow> {
    let id = format!("oa_{}", uuid::Uuid::new_v4().simple());
    let now = now_ms();
    let clean_title = if title.trim().is_empty() {
        "Untitled Artifact"
    } else {
        title.trim()
    };
    let clean_tags = normalize_tags(tags);
    let tags_json = serde_json::to_string(&clean_tags).unwrap_or_else(|_| "[]".to_string());
    let clean_pg = project_group.trim().to_string();

    let mut files = scaffold_files(artifact_type, &id, clean_title);
    if let Some(extra) = initial_files {
        for (raw_path, bytes) in extra {
            if let Some(norm) = normalize_rel_path(raw_path) {
                files.insert(norm, bytes.clone());
            }
        }
    }
    let file_pairs: Vec<(String, Vec<u8>)> = files
        .iter()
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    let (excerpt, search_text) = extract_excerpt_and_search(artifact_type, clean_title, &file_pairs);

    conn.execute(
        "INSERT INTO open_artifacts (id, user_id, space_id, terminal_id, bot_id, artifact_type, title, tags_json, project_group, pinned, excerpt, search_text, created_at, updated_at, archived_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13, NULL)",
        params![
            id,
            user_id,
            space_id,
            terminal_id,
            bot_id,
            artifact_type,
            clean_title,
            tags_json,
            clean_pg,
            pinned as i64,
            excerpt,
            search_text,
            now
        ],
    )?;

    for (path, bytes) in &files {
        let hash = sha256_hex(bytes);
        conn.execute(
            "INSERT INTO open_artifact_files (artifact_id, path, content, sha256, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id, path, bytes, hash, now],
        )?;
    }

    Ok(OpenArtifactRow {
        id,
        user_id: user_id.to_string(),
        space_id: space_id.map(ToOwned::to_owned),
        terminal_id: terminal_id.map(ToOwned::to_owned),
        bot_id: bot_id.map(ToOwned::to_owned),
        artifact_type: artifact_type.to_string(),
        title: clean_title.to_string(),
        tags: clean_tags,
        project_group: clean_pg,
        pinned,
        excerpt,
        search_text,
        created_at: now,
        updated_at: now,
        archived_at: None,
    })
}

pub fn get_for_user(
    conn: &Connection,
    user_id: &str,
    id: &str,
) -> rusqlite::Result<Option<OpenArtifactRow>> {
    conn.query_row(
        &format!("SELECT {OA_SELECT_COLS} FROM open_artifacts WHERE id = ?1 AND user_id = ?2"),
        params![id, user_id],
        map_row,
    )
    .optional()
}

pub fn get_by_id(conn: &Connection, id: &str) -> rusqlite::Result<Option<OpenArtifactRow>> {
    conn.query_row(
        &format!("SELECT {OA_SELECT_COLS} FROM open_artifacts WHERE id = ?1"),
        params![id],
        map_row,
    )
    .optional()
}

pub fn list(
    conn: &Connection,
    user_id: &str,
    filter: &ListFilter<'_>,
) -> rusqlite::Result<Vec<OpenArtifactRow>> {
    let mut sql = format!("SELECT {OA_SELECT_COLS} FROM open_artifacts WHERE user_id = ?1");
    let mut bind_vals: Vec<rusqlite::types::Value> = vec![user_id.to_string().into()];
    if !filter.include_archived {
        sql.push_str(" AND archived_at IS NULL");
    }
    if let Some(space) = filter.space_id {
        bind_vals.push(space.to_string().into());
        sql.push_str(&format!(" AND space_id = ?{}", bind_vals.len()));
    }
    if let Some(atype) = filter.artifact_type {
        bind_vals.push(atype.to_string().into());
        sql.push_str(&format!(" AND artifact_type = ?{}", bind_vals.len()));
    }
    if let Some(tid) = filter.terminal_id {
        bind_vals.push(tid.to_string().into());
        sql.push_str(&format!(" AND terminal_id = ?{}", bind_vals.len()));
    }
    if let Some(bid) = filter.bot_id {
        bind_vals.push(bid.to_string().into());
        sql.push_str(&format!(" AND bot_id = ?{}", bind_vals.len()));
    }
    sql.push_str(" ORDER BY pinned DESC, updated_at DESC LIMIT 200");

    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(rusqlite::params_from_iter(bind_vals), map_row)?;
    rows.collect()
}

#[allow(clippy::too_many_arguments)]
pub fn update_meta(
    conn: &Connection,
    user_id: &str,
    id: &str,
    title: Option<&str>,
    space_id: Option<Option<&str>>,
    terminal_id: Option<Option<&str>>,
    bot_id: Option<Option<&str>>,
    archived: Option<bool>,
) -> rusqlite::Result<Option<OpenArtifactRow>> {
    update_meta_full(
        conn,
        user_id,
        id,
        title,
        space_id,
        terminal_id,
        bot_id,
        archived,
        None,
        None,
        None,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn update_meta_full(
    conn: &Connection,
    user_id: &str,
    id: &str,
    title: Option<&str>,
    space_id: Option<Option<&str>>,
    terminal_id: Option<Option<&str>>,
    bot_id: Option<Option<&str>>,
    archived: Option<bool>,
    tags: Option<&[String]>,
    project_group: Option<&str>,
    pinned: Option<bool>,
) -> rusqlite::Result<Option<OpenArtifactRow>> {
    let Some(mut row) = get_for_user(conn, user_id, id)? else {
        return Ok(None);
    };
    let now = now_ms();
    let mut title_changed = false;
    if let Some(t) = title.map(str::trim).filter(|t| !t.is_empty()) {
        if row.title != t {
            title_changed = true;
        }
        row.title = t.to_string();
    }
    if let Some(s) = space_id {
        row.space_id = s.map(ToOwned::to_owned);
    }
    if let Some(t) = terminal_id {
        row.terminal_id = t.map(ToOwned::to_owned);
    }
    if let Some(b) = bot_id {
        row.bot_id = b.map(ToOwned::to_owned);
    }
    if let Some(arch) = archived {
        row.archived_at = if arch { Some(now) } else { None };
    }
    if let Some(raw_tags) = tags {
        row.tags = normalize_tags(raw_tags);
    }
    if let Some(pg) = project_group {
        row.project_group = pg.trim().to_string();
    }
    if let Some(p) = pinned {
        row.pinned = p;
    }
    let tags_json = serde_json::to_string(&row.tags).unwrap_or_else(|_| "[]".to_string());
    row.updated_at = now;
    conn.execute(
        "UPDATE open_artifacts
         SET title = ?1, space_id = ?2, terminal_id = ?3, bot_id = ?4, archived_at = ?5,
             tags_json = ?6, project_group = ?7, pinned = ?8, updated_at = ?9
         WHERE id = ?10 AND user_id = ?11",
        params![
            row.title,
            row.space_id,
            row.terminal_id,
            row.bot_id,
            row.archived_at,
            tags_json,
            row.project_group,
            row.pinned as i64,
            row.updated_at,
            id,
            user_id
        ],
    )?;
    if title_changed {
        let _ = refresh_indexed_text(conn, id);
        if let Some(reloaded) = get_for_user(conn, user_id, id)? {
            return Ok(Some(reloaded));
        }
    }
    Ok(Some(row))
}

pub fn delete(conn: &Connection, user_id: &str, id: &str) -> rusqlite::Result<bool> {
    let n = conn.execute(
        "DELETE FROM open_artifacts WHERE id = ?1 AND user_id = ?2",
        params![id, user_id],
    )?;
    Ok(n > 0)
}

pub fn list_files(conn: &Connection, artifact_id: &str) -> rusqlite::Result<Vec<OpenArtifactFileEntry>> {
    let mut stmt = conn.prepare(
        "SELECT path, length(content), sha256, updated_at
         FROM open_artifact_files WHERE artifact_id = ?1 ORDER BY path ASC",
    )?;
    let rows = stmt.query_map(params![artifact_id], |r| {
        Ok(OpenArtifactFileEntry {
            path: r.get(0)?,
            size: r.get::<_, i64>(1)?.max(0) as usize,
            hash: r.get(2)?,
            updated_at: r.get(3)?,
        })
    })?;
    rows.collect()
}

pub fn read_file(
    conn: &Connection,
    artifact_id: &str,
    path: &str,
) -> rusqlite::Result<Option<(Vec<u8>, String)>> {
    let Some(norm) = normalize_rel_path(path) else {
        return Ok(None);
    };
    conn.query_row(
        "SELECT content, sha256 FROM open_artifact_files WHERE artifact_id = ?1 AND path = ?2",
        params![artifact_id, norm],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
}

pub fn write_file(
    conn: &Connection,
    artifact_id: &str,
    path: &str,
    bytes: &[u8],
) -> rusqlite::Result<Option<String>> {
    let Some(norm) = normalize_rel_path(path) else {
        return Ok(None);
    };
    let now = now_ms();
    let hash = sha256_hex(bytes);
    conn.execute(
        "INSERT INTO open_artifact_files (artifact_id, path, content, sha256, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(artifact_id, path) DO UPDATE SET
           content = excluded.content,
           sha256 = excluded.sha256,
           updated_at = excluded.updated_at",
        params![artifact_id, norm, bytes, hash, now],
    )?;
    conn.execute(
        "UPDATE open_artifacts SET updated_at = ?1 WHERE id = ?2",
        params![now, artifact_id],
    )?;
    let _ = refresh_indexed_text(conn, artifact_id);
    Ok(Some(hash))
}

pub fn delete_file(conn: &Connection, artifact_id: &str, path: &str) -> rusqlite::Result<bool> {
    let Some(norm) = normalize_rel_path(path) else {
        return Ok(false);
    };
    let n = conn.execute(
        "DELETE FROM open_artifact_files WHERE artifact_id = ?1 AND path = ?2",
        params![artifact_id, norm],
    )?;
    if n > 0 {
        let _ = conn.execute(
            "UPDATE open_artifacts SET updated_at = ?1 WHERE id = ?2",
            params![now_ms(), artifact_id],
        );
        let _ = refresh_indexed_text(conn, artifact_id);
    }
    Ok(n > 0)
}

pub fn publish_batch(
    conn: &Connection,
    artifact_id: &str,
    writes: &BTreeMap<String, Vec<u8>>,
    deletes: &[String],
    actor_name: &str,
    note: Option<&str>,
    record_history: bool,
) -> rusqlite::Result<BTreeMap<String, Option<String>>> {
    let now = now_ms();
    let mut hashes = BTreeMap::new();
    for (raw_path, bytes) in writes {
        if let Some(norm) = normalize_rel_path(raw_path) {
            let hash = sha256_hex(bytes);
            conn.execute(
                "INSERT INTO open_artifact_files (artifact_id, path, content, sha256, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(artifact_id, path) DO UPDATE SET
                   content = excluded.content,
                   sha256 = excluded.sha256,
                   updated_at = excluded.updated_at",
                params![artifact_id, norm, bytes, hash, now],
            )?;
            hashes.insert(norm, Some(hash));
        }
    }
    for raw_path in deletes {
        if let Some(norm) = normalize_rel_path(raw_path) {
            conn.execute(
                "DELETE FROM open_artifact_files WHERE artifact_id = ?1 AND path = ?2",
                params![artifact_id, norm],
            )?;
            hashes.insert(norm, None);
        }
    }
    conn.execute(
        "UPDATE open_artifacts SET updated_at = ?1 WHERE id = ?2",
        params![now, artifact_id],
    )?;
    let _ = refresh_indexed_text(conn, artifact_id);

    if record_history && (!writes.is_empty() || !deletes.is_empty()) {
        let _ = save_history_snapshot(conn, artifact_id, actor_name, note);
    }
    Ok(hashes)
}

pub fn put_blob(
    conn: &Connection,
    artifact_id: &str,
    mime_type: &str,
    data: &[u8],
) -> rusqlite::Result<String> {
    let now = now_ms();
    if let Some(cas) = CasStore::for_connection(conn) {
        let full_hash = cas
            .put(data)
            .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
        let blob_id = full_hash[..32].to_string();
        conn.execute(
            "INSERT INTO open_artifact_blobs (artifact_id, id, mime_type, data, cas_sha256, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(artifact_id, id) DO NOTHING",
            params![artifact_id, blob_id, mime_type, &[][..], full_hash, now],
        )?;
        Ok(blob_id)
    } else {
        let full_hash = sha256_hex(data);
        let blob_id = full_hash[..32].to_string();
        conn.execute(
            "INSERT INTO open_artifact_blobs (artifact_id, id, mime_type, data, cas_sha256, created_at)
             VALUES (?1, ?2, ?3, ?4, NULL, ?5)
             ON CONFLICT(artifact_id, id) DO NOTHING",
            params![artifact_id, blob_id, mime_type, data, now],
        )?;
        Ok(blob_id)
    }
}

pub fn get_blob(
    conn: &Connection,
    artifact_id: &str,
    blob_id: &str,
) -> rusqlite::Result<Option<(String, Vec<u8>)>> {
    let row: Option<(String, Vec<u8>, Option<String>)> = conn
        .query_row(
            "SELECT mime_type, data, cas_sha256 FROM open_artifact_blobs WHERE artifact_id = ?1 AND id = ?2",
            params![artifact_id, blob_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((mime_type, inline_data, cas_sha256)) = row else {
        return Ok(None);
    };
    if let Some(sha) = cas_sha256.as_deref().filter(|s| !s.is_empty()) {
        if let Some(cas) = CasStore::for_connection(conn) {
            match cas.get(sha) {
                Ok(Some(bytes)) => return Ok(Some((mime_type, bytes))),
                Ok(None) => {
                    tracing::warn!(
                        artifact_id,
                        blob_id,
                        cas_sha256 = sha,
                        "CAS object missing for open artifact blob; falling back to inline SQLite data"
                    );
                }
                Err(err) => {
                    tracing::warn!(
                        artifact_id,
                        blob_id,
                        cas_sha256 = sha,
                        error = %err,
                        "CAS read failed for open artifact blob; falling back to inline SQLite data"
                    );
                }
            }
        }
    }
    Ok(Some((mime_type, inline_data)))
}

// ---------------------------------------------------------------------------
// Document store (`db/` capability for whiteboard, data, motion)
// ---------------------------------------------------------------------------

fn db_file_path(doc_path: &str) -> Option<String> {
    let norm = normalize_rel_path(doc_path)?;
    let stripped = norm.strip_prefix("db/").unwrap_or(&norm);
    let stripped = stripped.strip_suffix(".json").unwrap_or(stripped);
    Some(format!("db/{stripped}.json"))
}

pub fn db_get(conn: &Connection, artifact_id: &str, doc_path: &str) -> rusqlite::Result<Option<Value>> {
    let Some(file_path) = db_file_path(doc_path) else {
        return Ok(None);
    };
    let Some((bytes, _)) = read_file(conn, artifact_id, &file_path)? else {
        return Ok(None);
    };
    Ok(serde_json::from_slice::<Value>(&bytes).ok())
}

pub fn db_list(
    conn: &Connection,
    artifact_id: &str,
    prefix: Option<&str>,
) -> rusqlite::Result<Vec<(String, Value)>> {
    let norm_prefix = prefix
        .and_then(normalize_rel_path)
        .map(|p| {
            let s = p.strip_prefix("db/").unwrap_or(&p);
            format!("db/{s}")
        })
        .unwrap_or_else(|| "db/".to_string());

    let mut stmt = conn.prepare(
        "SELECT path, content FROM open_artifact_files
         WHERE artifact_id = ?1 AND path LIKE ?2 ORDER BY path ASC",
    )?;
    let pattern = format!("{norm_prefix}%");
    let rows = stmt.query_map(params![artifact_id, pattern], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (path, bytes) = row?;
        let Some(rel) = path.strip_prefix("db/").and_then(|s| s.strip_suffix(".json")) else {
            continue;
        };
        if let Ok(val) = serde_json::from_slice::<Value>(&bytes) {
            out.push((rel.to_string(), val));
        }
    }
    Ok(out)
}

fn json_merge_patch(target: &mut Value, patch: &Value) {
    if let Value::Object(patch_map) = patch {
        if !target.is_object() {
            *target = Value::Object(serde_json::Map::new());
        }
        let target_map = target.as_object_mut().unwrap();
        for (k, v) in patch_map {
            if v.is_null() {
                target_map.remove(k);
            } else {
                json_merge_patch(target_map.entry(k.clone()).or_insert(Value::Null), v);
            }
        }
    } else {
        *target = patch.clone();
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct DbWriteOp {
    pub op: String,
    pub path: String,
    #[serde(default)]
    pub data: Value,
}

pub fn db_write(
    conn: &Connection,
    artifact_id: &str,
    ops: &[DbWriteOp],
) -> rusqlite::Result<Vec<String>> {
    let mut changed = Vec::new();
    for op in ops {
        let Some(file_path) = db_file_path(&op.path) else {
            continue;
        };
        let doc_key = file_path
            .strip_prefix("db/")
            .and_then(|s| s.strip_suffix(".json"))
            .unwrap_or(&op.path)
            .to_string();
        match op.op.as_str() {
            "set" => {
                let bytes = format!("{}\n", serde_json::to_string_pretty(&op.data).unwrap_or_else(|_| "{}".into())).into_bytes();
                write_file(conn, artifact_id, &file_path, &bytes)?;
                changed.push(doc_key);
            }
            "update" | "merge" => {
                let mut current = db_get(conn, artifact_id, &op.path)?
                    .unwrap_or_else(|| Value::Object(serde_json::Map::new()));
                json_merge_patch(&mut current, &op.data);
                let bytes = format!("{}\n", serde_json::to_string_pretty(&current).unwrap_or_else(|_| "{}".into())).into_bytes();
                write_file(conn, artifact_id, &file_path, &bytes)?;
                changed.push(doc_key);
            }
            "delete" | "remove" => {
                delete_file(conn, artifact_id, &file_path)?;
                changed.push(doc_key);
            }
            _ => {}
        }
    }
    Ok(changed)
}

// ---------------------------------------------------------------------------
// Comments (`comments` capability)
// ---------------------------------------------------------------------------

pub fn list_comments(
    conn: &Connection,
    artifact_id: &str,
) -> rusqlite::Result<Vec<OpenArtifactCommentThread>> {
    let mut stmt = conn.prepare(
        "SELECT id, anchor_json, resolved, messages_json, created_at, updated_at
         FROM open_artifact_comments WHERE artifact_id = ?1 ORDER BY created_at ASC",
    )?;
    let rows = stmt.query_map(params![artifact_id], |r| {
        let anchor_raw: String = r.get(1)?;
        let msgs_raw: String = r.get(3)?;
        Ok(OpenArtifactCommentThread {
            id: r.get(0)?,
            anchor: serde_json::from_str(&anchor_raw).unwrap_or(Value::Null),
            resolved: r.get::<_, i64>(2)? != 0,
            messages: serde_json::from_str(&msgs_raw).unwrap_or_default(),
            created_at: r.get(4)?,
            updated_at: r.get(5)?,
        })
    })?;
    rows.collect()
}

pub fn create_comment(
    conn: &Connection,
    artifact_id: &str,
    anchor: &Value,
    author_id: &str,
    author_name: &str,
    text: &str,
) -> rusqlite::Result<OpenArtifactCommentThread> {
    let id = format!("c_{}", uuid::Uuid::new_v4().simple());
    let msg_id = format!("m_{}", uuid::Uuid::new_v4().simple());
    let now = now_ms();
    let msg = json!({
        "id": msg_id,
        "by": author_id,
        "name": author_name,
        "text": text,
        "at": iso_now(),
        "reactions": {}
    });
    let messages = vec![msg];
    conn.execute(
        "INSERT INTO open_artifact_comments (id, artifact_id, anchor_json, resolved, messages_json, created_at, updated_at)
         VALUES (?1, ?2, ?3, 0, ?4, ?5, ?5)",
        params![
            id,
            artifact_id,
            serde_json::to_string(anchor).unwrap_or_else(|_| "{}".into()),
            serde_json::to_string(&messages).unwrap_or_else(|_| "[]".into()),
            now
        ],
    )?;
    Ok(OpenArtifactCommentThread {
        id,
        anchor: anchor.clone(),
        resolved: false,
        messages,
        created_at: now,
        updated_at: now,
    })
}

pub fn reply_comment(
    conn: &Connection,
    artifact_id: &str,
    thread_id: &str,
    author_id: &str,
    author_name: &str,
    text: &str,
) -> rusqlite::Result<Option<OpenArtifactCommentThread>> {
    let existing = list_comments(conn, artifact_id)?
        .into_iter()
        .find(|c| c.id == thread_id);
    let Some(mut thread) = existing else {
        return Ok(None);
    };
    let now = now_ms();
    thread.messages.push(json!({
        "id": format!("m_{}", uuid::Uuid::new_v4().simple()),
        "by": author_id,
        "name": author_name,
        "text": text,
        "at": iso_now(),
        "reactions": {}
    }));
    thread.updated_at = now;
    conn.execute(
        "UPDATE open_artifact_comments SET messages_json = ?1, updated_at = ?2 WHERE id = ?3 AND artifact_id = ?4",
        params![
            serde_json::to_string(&thread.messages).unwrap_or_else(|_| "[]".into()),
            now,
            thread_id,
            artifact_id
        ],
    )?;
    Ok(Some(thread))
}

pub fn update_comment(
    conn: &Connection,
    artifact_id: &str,
    thread_id: &str,
    resolved: Option<bool>,
    anchor: Option<&Value>,
    edit_message: Option<(&str, &str)>,
) -> rusqlite::Result<Option<OpenArtifactCommentThread>> {
    let existing = list_comments(conn, artifact_id)?
        .into_iter()
        .find(|c| c.id == thread_id);
    let Some(mut thread) = existing else {
        return Ok(None);
    };
    let now = now_ms();
    if let Some(r) = resolved {
        thread.resolved = r;
    }
    if let Some(a) = anchor {
        thread.anchor = a.clone();
    }
    if let Some((mid, new_text)) = edit_message {
        for m in &mut thread.messages {
            if m.get("id").and_then(Value::as_str) == Some(mid) {
                if let Some(obj) = m.as_object_mut() {
                    obj.insert("text".into(), Value::String(new_text.to_string()));
                    obj.insert("editedAt".into(), Value::String(iso_now()));
                }
            }
        }
    }
    thread.updated_at = now;
    conn.execute(
        "UPDATE open_artifact_comments SET anchor_json = ?1, resolved = ?2, messages_json = ?3, updated_at = ?4
         WHERE id = ?5 AND artifact_id = ?6",
        params![
            serde_json::to_string(&thread.anchor).unwrap_or_else(|_| "{}".into()),
            if thread.resolved { 1 } else { 0 },
            serde_json::to_string(&thread.messages).unwrap_or_else(|_| "[]".into()),
            now,
            thread_id,
            artifact_id
        ],
    )?;
    Ok(Some(thread))
}

pub fn delete_comment(conn: &Connection, artifact_id: &str, thread_id: &str) -> rusqlite::Result<bool> {
    let n = conn.execute(
        "DELETE FROM open_artifact_comments WHERE id = ?1 AND artifact_id = ?2",
        params![thread_id, artifact_id],
    )?;
    Ok(n > 0)
}

// ---------------------------------------------------------------------------
// History snapshots (`history` capability)
// ---------------------------------------------------------------------------

pub fn save_history_snapshot(
    conn: &Connection,
    artifact_id: &str,
    actor_name: &str,
    note: Option<&str>,
) -> rusqlite::Result<OpenArtifactHistoryEntry> {
    let next_rev: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(rev), 0) + 1 FROM open_artifact_history WHERE artifact_id = ?1",
            params![artifact_id],
            |r| r.get(0),
        )
        .unwrap_or(1);

    let mut stmt = conn.prepare(
        "SELECT path, content FROM open_artifact_files WHERE artifact_id = ?1 ORDER BY path ASC",
    )?;
    let rows = stmt.query_map(params![artifact_id], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?))
    })?;
    let mut map = BTreeMap::new();
    for row in rows {
        let (path, bytes) = row?;
        if let Ok(text) = String::from_utf8(bytes) {
            map.insert(path, text);
        }
    }

    let id = format!("h_{}", uuid::Uuid::new_v4().simple());
    let now = now_ms();
    conn.execute(
        "INSERT INTO open_artifact_history (id, artifact_id, rev, actor_name, note, files_json, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            id,
            artifact_id,
            next_rev,
            actor_name,
            note,
            serde_json::to_string(&map).unwrap_or_else(|_| "{}".into()),
            now
        ],
    )?;

    // Keep at most 50 recent snapshots per artifact.
    let _ = conn.execute(
        "DELETE FROM open_artifact_history WHERE artifact_id = ?1 AND rev NOT IN (
            SELECT rev FROM open_artifact_history WHERE artifact_id = ?1 ORDER BY rev DESC LIMIT 50
        )",
        params![artifact_id],
    );

    Ok(OpenArtifactHistoryEntry {
        id,
        rev: next_rev,
        actor_name: actor_name.to_string(),
        note: note.map(ToOwned::to_owned),
        created_at: now,
    })
}

pub fn list_history(
    conn: &Connection,
    artifact_id: &str,
) -> rusqlite::Result<Vec<OpenArtifactHistoryEntry>> {
    let mut stmt = conn.prepare(
        "SELECT id, rev, actor_name, note, created_at
         FROM open_artifact_history WHERE artifact_id = ?1 ORDER BY rev DESC LIMIT 50",
    )?;
    let rows = stmt.query_map(params![artifact_id], |r| {
        Ok(OpenArtifactHistoryEntry {
            id: r.get(0)?,
            rev: r.get(1)?,
            actor_name: r.get(2)?,
            note: r.get(3)?,
            created_at: r.get(4)?,
        })
    })?;
    rows.collect()
}

pub fn get_history_files(
    conn: &Connection,
    artifact_id: &str,
    rev: i64,
) -> rusqlite::Result<Option<BTreeMap<String, String>>> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT files_json FROM open_artifact_history WHERE artifact_id = ?1 AND rev = ?2",
            params![artifact_id, rev],
            |r| r.get(0),
        )
        .optional()?;
    Ok(raw.and_then(|s| serde_json::from_str(&s).ok()))
}

pub fn restore_history_rev(
    conn: &Connection,
    artifact_id: &str,
    rev: i64,
    actor_name: &str,
) -> rusqlite::Result<bool> {
    let Some(snapshot) = get_history_files(conn, artifact_id, rev)? else {
        return Ok(false);
    };
    let current = list_files(conn, artifact_id)?;
    let deletes: Vec<String> = current
        .into_iter()
        .map(|f| f.path)
        .filter(|p| !snapshot.contains_key(p))
        .collect();
    let writes: BTreeMap<String, Vec<u8>> = snapshot
        .into_iter()
        .map(|(k, v)| (k, v.into_bytes()))
        .collect();
    publish_batch(
        conn,
        artifact_id,
        &writes,
        &deletes,
        actor_name,
        Some(&format!("Restored revision {rev}")),
        true,
    )?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem_db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE users (id TEXT PRIMARY KEY); INSERT INTO users (id) VALUES ('u1');",
        )
        .unwrap();
        init(&conn).unwrap();
        conn
    }

    #[test]
    fn normalize_rel_path_rejects_traversal() {
        assert_eq!(normalize_rel_path("project/deck.json").as_deref(), Some("project/deck.json"));
        assert_eq!(normalize_rel_path("./db/board/meta.json").as_deref(), Some("db/board/meta.json"));
        assert!(normalize_rel_path("../etc/passwd").is_none());
        assert!(normalize_rel_path("/abs/path").is_none());
        assert!(normalize_rel_path("a\\b").is_none());
        assert!(normalize_rel_path("a/../b").is_none());
    }

    #[test]
    fn scaffolds_and_crud_work_for_all_nine_types() {
        let conn = mem_db();
        for t in VALID_TYPES {
            let row = create(&conn, "u1", t, &format!("Test {t}"), None, None, None, None).unwrap();
            assert_eq!(row.artifact_type, t);
            let files = list_files(&conn, &row.id).unwrap();
            assert!(!files.is_empty(), "type {t} should scaffold at least one file");
        }
        let all = list(&conn, "u1", &ListFilter::default()).unwrap();
        assert_eq!(all.len(), 9);
    }

    #[test]
    fn a_new_deck_opens_editable() {
        // The slides editor opens a slide file read-only unless it is exactly one
        // `<section>` named like the file.
        let files = scaffold_files("slides", "oa_1", "Q3 <Plan> & more");
        let text = |path: &str| String::from_utf8(files[path].clone()).unwrap();
        let slide = text("project/slides/s1.html");
        assert!(slide.starts_with("<section id=\"s1\""), "{slide}");
        assert!(slide.trim_end().ends_with("</section>"), "{slide}");
        assert_eq!(slide.matches("<section").count(), 1);
        for page_tag in ["<!doctype", "<html", "<head", "<body", "<link", "<style"] {
            assert!(!slide.contains(page_tag), "{page_tag} in {slide}");
        }
        assert!(slide.contains("<h1>Q3 &lt;Plan&gt; &amp; more</h1>"), "{slide}");
        assert!(!text("project/deck.css").contains("body"));
    }

    #[test]
    fn db_merge_publish_history_and_comments_roundtrip() {
        let conn = mem_db();
        let row = create(&conn, "u1", "whiteboard", "Board", None, None, None, None).unwrap();
        db_write(
            &conn,
            &row.id,
            &[
                DbWriteOp {
                    op: "set".into(),
                    path: "elements/n1".into(),
                    data: json!({"type": "sticky", "text": "Hello"}),
                },
                DbWriteOp {
                    op: "update".into(),
                    path: "elements/n1".into(),
                    data: json!({"color": "yellow"}),
                },
            ],
        )
        .unwrap();
        let doc = db_get(&conn, &row.id, "elements/n1").unwrap().unwrap();
        assert_eq!(doc["text"], "Hello");
        assert_eq!(doc["color"], "yellow");

        let c = create_comment(&conn, &row.id, &json!({"id": "n1"}), "u1", "Alice", "Fix title").unwrap();
        let c2 = reply_comment(&conn, &row.id, &c.id, "u1", "Alice", "Looks good").unwrap().unwrap();
        assert_eq!(c2.messages.len(), 2);

        let mut writes = BTreeMap::new();
        writes.insert("db/board/meta.json".into(), b"{\"v\":1,\"title\":\"V2\"}\n".to_vec());
        publish_batch(&conn, &row.id, &writes, &[], "Alice", Some("v2"), true).unwrap();
        let hist = list_history(&conn, &row.id).unwrap();
        assert_eq!(hist.len(), 1);
        assert!(restore_history_rev(&conn, &row.id, hist[0].rev, "Alice").unwrap());
    }

    #[test]
    fn in_memory_blobs_store_inline_and_roundtrip() {
        let conn = mem_db();
        let row = create(&conn, "u1", "slides", "Deck", None, None, None, None).unwrap();
        let payload = b"\x89PNG\r\n\x1a\nfake-png-bytes";
        let blob_id = put_blob(&conn, &row.id, "image/png", payload).unwrap();

        let (inline_data, cas_sha): (Vec<u8>, Option<String>) = conn
            .query_row(
                "SELECT data, cas_sha256 FROM open_artifact_blobs WHERE artifact_id = ?1 AND id = ?2",
                params![row.id, blob_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(inline_data, payload);
        assert!(cas_sha.is_none());

        let (mime, loaded) = get_blob(&conn, &row.id, &blob_id).unwrap().unwrap();
        assert_eq!(mime, "image/png");
        assert_eq!(loaded, payload);
    }

    #[test]
    fn file_backed_blobs_use_cas_and_keep_sqlite_data_empty() {
        let dir = std::env::temp_dir().join(format!(
            "offdesk-hub-oa-cas-test-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("hub.db");
        let conn = Connection::open(&db_path).unwrap();
        conn.execute_batch(
            "CREATE TABLE users (id TEXT PRIMARY KEY); INSERT INTO users (id) VALUES ('u1');",
        )
        .unwrap();
        init(&conn).unwrap();

        let row = create(&conn, "u1", "slides", "Deck", None, None, None, None).unwrap();
        let payload = b"binary-blob-stored-in-cas-not-sqlite";
        let expected_sha = sha256_hex(payload);

        let blob_id = put_blob(&conn, &row.id, "image/png", payload).unwrap();
        assert_eq!(blob_id, &expected_sha[..32]);

        // SQLite row must hold an empty `data` blob and the full SHA-256 CAS key.
        let (inline_data, cas_sha): (Vec<u8>, Option<String>) = conn
            .query_row(
                "SELECT data, cas_sha256 FROM open_artifact_blobs WHERE artifact_id = ?1 AND id = ?2",
                params![row.id, blob_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert!(inline_data.is_empty(), "SQLite data column must be empty when CAS is active");
        assert_eq!(cas_sha.as_deref(), Some(expected_sha.as_str()));

        // CAS file must exist on disk at <db_dir>/cas/<first-2>/<sha256>.
        let cas_file = dir.join("cas").join(&expected_sha[..2]).join(&expected_sha);
        assert_eq!(std::fs::read(&cas_file).unwrap(), payload);

        // get_blob must transparently read back from CAS.
        let (mime, loaded) = get_blob(&conn, &row.id, &blob_id).unwrap().unwrap();
        assert_eq!(mime, "image/png");
        assert_eq!(loaded, payload);

        // Re-uploading identical payload deduplicates cleanly.
        let blob_id2 = put_blob(&conn, &row.id, "image/png", payload).unwrap();
        assert_eq!(blob_id2, blob_id);

        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn legacy_inline_blob_row_reads_seamlessly_after_migration() {
        let dir = std::env::temp_dir().join(format!(
            "offdesk-hub-oa-legacy-blob-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("hub.db");
        let conn = Connection::open(&db_path).unwrap();

        // Simulate a pre-CAS database schema without `cas_sha256`.
        conn.execute_batch(
            "CREATE TABLE users (id TEXT PRIMARY KEY);
             INSERT INTO users (id) VALUES ('u1');
             CREATE TABLE open_artifacts (
                 id TEXT PRIMARY KEY,
                 user_id TEXT NOT NULL REFERENCES users(id),
                 space_id TEXT,
                 terminal_id TEXT,
                 bot_id TEXT,
                 artifact_type TEXT NOT NULL,
                 title TEXT NOT NULL,
                 created_at INTEGER NOT NULL,
                 updated_at INTEGER NOT NULL,
                 archived_at INTEGER
             );
             CREATE TABLE open_artifact_blobs (
                 artifact_id TEXT NOT NULL REFERENCES open_artifacts(id) ON DELETE CASCADE,
                 id TEXT NOT NULL,
                 mime_type TEXT NOT NULL,
                 data BLOB NOT NULL,
                 created_at INTEGER NOT NULL,
                 PRIMARY KEY (artifact_id, id)
             );
             INSERT INTO open_artifacts (id, user_id, artifact_type, title, created_at, updated_at)
             VALUES ('oa_legacy', 'u1', 'slides', 'Legacy Deck', 1, 1);",
        )
        .unwrap();

        let legacy_bytes = b"legacy-inline-sqlite-blob-payload";
        conn.execute(
            "INSERT INTO open_artifact_blobs (artifact_id, id, mime_type, data, created_at)
             VALUES ('oa_legacy', 'legacy_blob_1', 'image/webp', ?1, 1)",
            params![&legacy_bytes[..]],
        )
        .unwrap();

        // Idempotent migration adds `cas_sha256` without touching legacy rows.
        init(&conn).unwrap();
        init(&conn).unwrap();

        let cas_sha: Option<String> = conn
            .query_row(
                "SELECT cas_sha256 FROM open_artifact_blobs WHERE artifact_id = 'oa_legacy' AND id = 'legacy_blob_1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(cas_sha.is_none());

        let (mime, loaded) = get_blob(&conn, "oa_legacy", "legacy_blob_1")
            .unwrap()
            .expect("legacy inline blob must remain readable");
        assert_eq!(mime, "image/webp");
        assert_eq!(loaded, legacy_bytes);

        // New blobs on the same migrated DB seamlessly use CAS.
        let new_bytes = b"fresh-cas-blob-on-migrated-db";
        let new_id = put_blob(&conn, "oa_legacy", "application/octet-stream", new_bytes).unwrap();
        let (new_mime, new_loaded) = get_blob(&conn, "oa_legacy", &new_id).unwrap().unwrap();
        assert_eq!(new_mime, "application/octet-stream");
        assert_eq!(new_loaded, new_bytes);

        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn metadata_tags_pinned_excerpt_and_search_text_update_on_writes() {
        let conn = Connection::open_in_memory().unwrap();
        crate::db::init_db(&conn).unwrap();
        crate::db::users::create_user(&conn, "u1", "test", "u1", "Alice", None, "admin").unwrap();

        let mut initial = BTreeMap::new();
        initial.insert(
            "project/index.html".to_string(),
            br#"<!doctype html><html><head><title>Pricing</title><meta name="description" content="Interactive Q3 tier comparison board"></head><body><h1>Pricing</h1><p>Compare Pro vs Enterprise.</p></body></html>"#.to_vec(),
        );
        let created = create_with_meta(
            &conn,
            "u1",
            "page",
            "Pricing Board",
            None,
            None,
            None,
            &["#sales/q3".into(), "Pricing".into(), "pricing".into()],
            "app-core",
            true,
            Some(&initial),
        )
        .unwrap();
        assert_eq!(created.tags, vec!["sales/q3", "Pricing"]);
        assert_eq!(created.project_group, "app-core");
        assert!(created.pinned);
        assert_eq!(created.excerpt, "Interactive Q3 tier comparison board");
        assert!(created.search_text.contains("Compare Pro vs Enterprise"));

        // Updating the file refreshes excerpt and search_text automatically.
        write_file(
            &conn,
            &created.id,
            "project/index.html",
            br#"<!doctype html><html><head><title>Pricing</title></head><body><h1>Updated Matrix</h1><p>New annual discount calculator.</p></body></html>"#,
        )
        .unwrap();
        let reloaded = get_for_user(&conn, "u1", &created.id).unwrap().unwrap();
        assert!(reloaded.excerpt.contains("New annual discount calculator"), "{}", reloaded.excerpt);
        assert!(reloaded.search_text.contains("Updated Matrix"), "{}", reloaded.search_text);

        // Patching tags & pinned persists cleanly.
        let patched = update_meta_full(
            &conn,
            "u1",
            &created.id,
            None,
            None,
            None,
            None,
            None,
            Some(&["#revops".into()]),
            Some("billing"),
            Some(false),
        )
        .unwrap()
        .unwrap();
        assert_eq!(patched.tags, vec!["revops"]);
        assert_eq!(patched.project_group, "billing");
        assert!(!patched.pinned);
    }
}
