use std::collections::{BTreeMap, HashSet};

use chrono::{DateTime, Duration, Utc};
use offdesk_protocol::DraftInfo;
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};

use super::draft_tags;
use super::now_ms;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DraftRow {
    pub id: String,
    pub user_id: String,
    pub title: String,
    pub content: String,
    pub project_group: String,
    pub source_terminal_id: Option<String>,
    #[serde(default)]
    pub source_machine_id: Option<String>,
    #[serde(default)]
    pub pinned: bool,
    pub archived: bool,
    pub created_at: i64,
    pub updated_at: i64,
    /// Union of explicit and inline tags (explicit first). Always empty for
    /// draft-database rows.
    #[serde(default)]
    pub tags: Vec<String>,
    /// The subset of `tags` that only comes from the body.
    #[serde(default)]
    pub inline_tags: Vec<String>,
    #[serde(default)]
    pub space_id: Option<String>,
    #[serde(default)]
    pub cloud_id: Option<String>,
    #[serde(default)]
    pub cloud_ref: Option<String>,
    #[serde(default)]
    pub cloud_synced_at: Option<i64>,
    /// Present and `true` when returned by a `summary_only` list query (`content` is omitted).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary_only: Option<bool>,
    /// Exact UTF-8 byte length of the stored `content` when `summary_only` is `true`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content_bytes: Option<usize>,
    /// Short prefix preview (up to 240 chars) of `content` when `summary_only` is `true`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content_preview: Option<String>,
}

impl DraftRow {
    pub fn to_info(&self) -> DraftInfo {
        DraftInfo {
            id: self.id.clone(),
            user_id: self.user_id.clone(),
            title: self.title.clone(),
            content: self.content.clone(),
            project_group: self.project_group.clone(),
            source_terminal_id: self.source_terminal_id.clone(),
            source_machine_id: self.source_machine_id.clone(),
            pinned: self.pinned,
            archived: self.archived,
            created_at: self.created_at,
            updated_at: self.updated_at,
            tags: self.tags.clone(),
            inline_tags: self.inline_tags.clone(),
            space_id: self.space_id.clone(),
            cloud_id: self.cloud_id.clone(),
            cloud_ref: self.cloud_ref.clone(),
            cloud_synced_at: self.cloud_synced_at,
            summary_only: self.summary_only,
            content_bytes: self.content_bytes,
            content_preview: self.content_preview.clone(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ArchivedFilter {
    Active,
    Archived,
    All,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DraftSort {
    Updated,
    Created,
}

#[derive(Default, Debug, Clone)]
pub struct DraftListFilter<'a> {
    pub project_group: Option<&'a str>,
    pub space_id: Option<&'a str>,
    pub include_unscoped: bool,
    pub archived: Option<ArchivedFilter>,
    pub q: Option<&'a str>,
    pub tags: Vec<String>,
    pub untagged: bool,
    pub since: Option<i64>,
    pub until: Option<i64>,
    pub sort: Option<DraftSort>,
    pub limit: Option<usize>,
    pub offset: Option<usize>,
    /// When `true`, omit the full `content` column from the returned rows
    /// (`content` is `""`, `summary_only` is `Some(true)`, `content_bytes`
    /// holds the exact UTF-8 byte length, and `content_preview` holds up to
    /// 240 leading characters).
    pub summary_only: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DraftDailyCount {
    pub date: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DraftStats {
    pub total: usize,
    pub active: usize,
    pub archived: usize,
    #[serde(default)]
    pub pinned: usize,
    pub untagged: usize,
    pub tag_count: usize,
    pub active_days: usize,
    pub daily: Vec<DraftDailyCount>,
}

#[derive(Debug)]
pub enum DraftWriteError {
    EmptyDraft,
    Db(rusqlite::Error),
}

impl From<rusqlite::Error> for DraftWriteError {
    fn from(e: rusqlite::Error) -> Self {
        DraftWriteError::Db(e)
    }
}

const SUMMARY_PREVIEW_CHARS: usize = 240;

fn map_draft_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<DraftRow> {
    let archived_i: i64 = row.get(7)?;
    let updated_at: i64 = row.get(9)?;
    let database_id: Option<String> = row.get(10)?;
    let content: String = row.get(3)?;
    let (tags, inline_tags) = if database_id.is_some() {
        (Vec::new(), Vec::new())
    } else {
        let stored: String = row.get(11)?;
        draft_tags::merge(&draft_tags::parse_stored(&stored), &content)
    };
    let space_id: Option<String> = row.get(12)?;
    let source_machine_id: Option<String> = row.get(13)?;
    let cloud_id: Option<String> = row.get(14)?;
    let cloud_ref: Option<String> = row.get(15)?;
    let cloud_synced_at: Option<i64> = row.get(16)?;
    Ok(DraftRow {
        id: row.get(0)?,
        user_id: row.get(1)?,
        title: row.get(2)?,
        content,
        project_group: row.get(4)?,
        source_terminal_id: row.get(5)?,
        source_machine_id,
        pinned: false,
        archived: archived_i != 0,
        created_at: row.get(8)?,
        updated_at,
        tags,
        inline_tags,
        space_id,
        cloud_id,
        cloud_ref,
        cloud_synced_at,
        summary_only: None,
        content_bytes: None,
        content_preview: None,
    })
}

fn map_draft_summary_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<DraftRow> {
    let archived_i: i64 = row.get(7)?;
    let updated_at: i64 = row.get(9)?;
    let database_id: Option<String> = row.get(10)?;
    let content_bytes: usize = row.get::<_, i64>(17)?.max(0) as usize;
    let content_preview: String = row.get(18)?;
    let (tags, inline_tags) = if database_id.is_some() {
        (Vec::new(), Vec::new())
    } else {
        let stored: String = row.get(11)?;
        let explicit = draft_tags::parse_stored(&stored);
        if content_bytes <= content_preview.len() {
            // Entire content fit in the preview window: inline tags are 100% exact.
            draft_tags::merge(&explicit, &content_preview)
        } else {
            // Avoid emitting a half-truncated `#tag` at the 240-char boundary.
            let safe_prefix = match content_preview.rfind(char::is_whitespace) {
                Some(idx) => &content_preview[..idx],
                None => "",
            };
            draft_tags::merge(&explicit, safe_prefix)
        }
    };
    let space_id: Option<String> = row.get(12)?;
    let source_machine_id: Option<String> = row.get(13)?;
    let cloud_id: Option<String> = row.get(14)?;
    let cloud_ref: Option<String> = row.get(15)?;
    let cloud_synced_at: Option<i64> = row.get(16)?;
    Ok(DraftRow {
        id: row.get(0)?,
        user_id: row.get(1)?,
        title: row.get(2)?,
        content: String::new(),
        project_group: row.get(4)?,
        source_terminal_id: row.get(5)?,
        source_machine_id,
        pinned: false,
        archived: archived_i != 0,
        created_at: row.get(8)?,
        updated_at,
        tags,
        inline_tags,
        space_id,
        cloud_id,
        cloud_ref,
        cloud_synced_at,
        summary_only: Some(true),
        content_bytes: Some(content_bytes),
        content_preview: Some(content_preview),
    })
}

pub fn list_drafts(
    conn: &Connection,
    user_id: &str,
    project_group: Option<&str>,
    include_archived: bool,
) -> rusqlite::Result<Vec<DraftRow>> {
    list_drafts_in_space(conn, user_id, project_group, None, include_archived)
}

pub fn list_drafts_in_space(
    conn: &Connection,
    user_id: &str,
    project_group: Option<&str>,
    space_id: Option<&str>,
    include_archived: bool,
) -> rusqlite::Result<Vec<DraftRow>> {
    list_drafts_filtered(
        conn,
        user_id,
        &DraftListFilter {
            project_group,
            space_id,
            archived: Some(if include_archived {
                ArchivedFilter::All
            } else {
                ArchivedFilter::Active
            }),
            ..Default::default()
        },
    )
}

fn matches_query_token(draft: &DraftRow, token: &str) -> bool {
    if let Some(tag_part) = token.strip_prefix('#') {
        if !tag_part.is_empty() {
            return draft
                .tags
                .iter()
                .any(|t| draft_tags::tag_matches(t, tag_part));
        }
    }
    let needle = token.to_lowercase();
    draft.title.to_lowercase().contains(&needle)
        || draft.content.to_lowercase().contains(&needle)
        || draft.project_group.to_lowercase().contains(&needle)
        || draft
            .tags
            .iter()
            .any(|t| t.to_lowercase().contains(&needle))
        || draft
            .inline_tags
            .iter()
            .any(|t| t.to_lowercase().contains(&needle))
}

pub fn list_drafts_filtered(
    conn: &Connection,
    user_id: &str,
    filter: &DraftListFilter<'_>,
) -> rusqlite::Result<Vec<DraftRow>> {
    let proj = filter.project_group.map(str::trim).filter(|p| !p.is_empty());
    let space = filter.space_id.map(str::trim).filter(|s| !s.is_empty());
    let sort = filter.sort.unwrap_or(DraftSort::Updated);
    let order_clause = match sort {
        DraftSort::Updated => "ORDER BY updated_at DESC, rowid DESC",
        DraftSort::Created => "ORDER BY created_at DESC, rowid DESC",
    };
    let ts_col = match sort {
        DraftSort::Updated => "updated_at",
        DraftSort::Created => "created_at",
    };
    let space_clause = if filter.include_unscoped {
        "(?3 IS NULL OR space_id = ?3 OR space_id IS NULL)"
    } else {
        "(?3 IS NULL OR space_id = ?3)"
    };
    let archived_filter = filter.archived.unwrap_or(ArchivedFilter::Active);
    let archived_clause = match archived_filter {
        ArchivedFilter::Active => "AND archived = 0",
        ArchivedFilter::Archived => "AND archived != 0",
        ArchivedFilter::All => "",
    };
    let required_tags: Vec<String> = filter
        .tags
        .iter()
        .map(|t| t.trim().trim_start_matches('#').trim().to_string())
        .filter(|t| !t.is_empty())
        .collect();
    let q_trimmed = filter.q.map(str::trim).filter(|q| !q.is_empty());

    // Fast metadata-only SQL path: never reads multi-MB `content` overflow pages
    // when `summary_only` is requested and no full-body search/tag filter is active.
    if filter.summary_only
        && q_trimmed.is_none()
        && required_tags.is_empty()
        && !filter.untagged
    {
        let sql = format!(
            "SELECT id, user_id, title, '' AS content, project_group, source_terminal_id,
                    pinned, archived, created_at, updated_at, database_id, tags, space_id,
                    COALESCE(
                        drafts.source_machine_id,
                        (SELECT machine_id FROM terminal_sessions WHERE id = drafts.source_terminal_id LIMIT 1)
                    ),
                    cloud_id, cloud_ref, cloud_synced_at,
                    COALESCE(content_bytes, octet_length(content)) AS content_bytes,
                    COALESCE(content_preview, substr(content, 1, {SUMMARY_PREVIEW_CHARS})) AS content_preview
             FROM drafts
             WHERE user_id = ?1
               AND database_id IS NULL
               AND (?2 IS NULL OR project_group = ?2)
               AND {space_clause}
               {archived_clause}
               AND (?4 IS NULL OR {ts_col} >= ?4)
               AND (?5 IS NULL OR {ts_col} <= ?5)
             {order_clause}
             LIMIT ?6 OFFSET ?7"
        );
        let sql_limit = filter.limit.map(|l| l as i64).unwrap_or(-1);
        let sql_offset = filter.offset.unwrap_or(0) as i64;
        let mut stmt = conn.prepare(&sql)?;
        let iter = stmt.query_map(
            params![
                user_id,
                proj,
                space,
                filter.since,
                filter.until,
                sql_limit,
                sql_offset
            ],
            map_draft_summary_row,
        )?;
        let mut rows = Vec::new();
        for r in iter {
            rows.push(r?);
        }
        return Ok(rows);
    }

    let sql = format!(
        "SELECT id, user_id, title, content, project_group, source_terminal_id,
                pinned, archived, created_at, updated_at, database_id, tags, space_id,
                COALESCE(
                    drafts.source_machine_id,
                    (SELECT machine_id FROM terminal_sessions WHERE id = drafts.source_terminal_id LIMIT 1)
                ),
                cloud_id, cloud_ref, cloud_synced_at
         FROM drafts
         WHERE user_id = ?1
           AND database_id IS NULL
           AND (?2 IS NULL OR project_group = ?2)
           AND {space_clause}
           {archived_clause}
           AND (?4 IS NULL OR {ts_col} >= ?4)
           AND (?5 IS NULL OR {ts_col} <= ?5)
         {order_clause}"
    );
    let mut stmt = conn.prepare(&sql)?;
    let iter = stmt.query_map(
        params![user_id, proj, space, filter.since, filter.until],
        map_draft_row,
    )?;
    let mut rows = Vec::new();
    for r in iter {
        rows.push(r?);
    }

    if filter.untagged {
        rows.retain(|d| d.tags.is_empty() && d.inline_tags.is_empty());
    }

    if !required_tags.is_empty() {
        rows.retain(|d| {
            required_tags
                .iter()
                .all(|req| d.tags.iter().any(|t| draft_tags::tag_matches(t, req)))
        });
    }

    if let Some(q) = q_trimmed {
        let tokens: Vec<&str> = q.split_whitespace().collect();
        rows.retain(|d| tokens.iter().all(|tok| matches_query_token(d, tok)));
    }

    if let Some(offset) = filter.offset {
        if offset >= rows.len() {
            rows.clear();
        } else if offset > 0 {
            rows.drain(..offset);
        }
    }
    if let Some(limit) = filter.limit {
        rows.truncate(limit);
    }

    // When `summary_only` was combined with full-body `q` / tag filtering, strip
    // bodies after server-side matching so the response payload stays tiny.
    if filter.summary_only {
        for row in &mut rows {
            let bytes = row.content.len();
            let preview: String = row.content.chars().take(SUMMARY_PREVIEW_CHARS).collect();
            row.content.clear();
            row.content.shrink_to_fit();
            row.summary_only = Some(true);
            row.content_bytes = Some(bytes);
            row.content_preview = Some(preview);
        }
    }

    Ok(rows)
}

pub fn draft_stats(
    conn: &Connection,
    user_id: &str,
    project_group: Option<&str>,
    space_id: Option<&str>,
    include_unscoped: bool,
    days: i64,
) -> rusqlite::Result<DraftStats> {
    let days = days.clamp(1, 365);
    let rows = list_drafts_filtered(
        conn,
        user_id,
        &DraftListFilter {
            project_group,
            space_id,
            include_unscoped,
            archived: Some(ArchivedFilter::All),
            ..Default::default()
        },
    )?;

    let total = rows.len();
    let mut active = 0usize;
    let mut archived = 0usize;
    let mut untagged = 0usize;
    let mut unique_tags: HashSet<String> = HashSet::new();
    let mut all_days = HashSet::new();
    let mut daily_map: BTreeMap<String, usize> = BTreeMap::new();

    let today = Utc::now().date_naive();
    let start_date = today - Duration::days(days - 1);

    for d in &rows {
        if d.archived {
            archived += 1;
        } else {
            active += 1;
            if d.tags.is_empty() && d.inline_tags.is_empty() {
                untagged += 1;
            }
            for t in &d.tags {
                unique_tags.insert(t.to_lowercase());
            }
        }
        if let Some(dt) = DateTime::from_timestamp_millis(d.created_at) {
            let date = dt.date_naive();
            all_days.insert(date);
            if date >= start_date && date <= today {
                *daily_map
                    .entry(date.format("%Y-%m-%d").to_string())
                    .or_insert(0) += 1;
            }
        }
    }

    let daily = daily_map
        .into_iter()
        .map(|(date, count)| DraftDailyCount { date, count })
        .collect();

    Ok(DraftStats {
        total,
        active,
        archived,
        pinned: 0,
        untagged,
        tag_count: unique_tags.len(),
        active_days: all_days.len(),
        daily,
    })
}

pub fn is_database_row(
    conn: &Connection,
    user_id: &str,
    draft_id: &str,
) -> rusqlite::Result<bool> {
    Ok(conn
        .query_row(
            "SELECT database_id IS NOT NULL FROM drafts WHERE id = ?1 AND user_id = ?2",
            params![draft_id, user_id],
            |r| r.get::<_, bool>(0),
        )
        .optional()?
        .unwrap_or(false))
}

pub fn get_draft(
    conn: &Connection,
    user_id: &str,
    draft_id: &str,
) -> rusqlite::Result<Option<DraftRow>> {
    conn.query_row(
        "SELECT id, user_id, title, content, project_group, source_terminal_id,
                pinned, archived, created_at, updated_at, database_id, tags, space_id,
                COALESCE(
                    drafts.source_machine_id,
                    (SELECT machine_id FROM terminal_sessions WHERE id = drafts.source_terminal_id LIMIT 1)
                ),
                cloud_id, cloud_ref, cloud_synced_at
         FROM drafts
         WHERE id = ?1 AND user_id = ?2",
        params![draft_id, user_id],
        map_draft_row,
    )
    .optional()
}

#[allow(clippy::too_many_arguments)]
pub fn upsert_draft(
    conn: &Connection,
    user_id: &str,
    title: &str,
    content: &str,
    project_group: &str,
    source_terminal_id: Option<&str>,
    pinned: bool,
    force_new: bool,
) -> rusqlite::Result<DraftRow> {
    upsert_draft_with_tags(
        conn,
        user_id,
        title,
        content,
        project_group,
        source_terminal_id,
        pinned,
        force_new,
        None,
    )
}

/// `tags` must already be normalised (see `draft_tags::normalize_tags`).
/// `None` leaves an existing draft's explicit tags untouched.
#[allow(clippy::too_many_arguments)]
pub fn upsert_draft_with_tags(
    conn: &Connection,
    user_id: &str,
    title: &str,
    content: &str,
    project_group: &str,
    source_terminal_id: Option<&str>,
    pinned: bool,
    force_new: bool,
    tags: Option<&[String]>,
) -> rusqlite::Result<DraftRow> {
    upsert_draft_with_tags_and_space(
        conn,
        user_id,
        title,
        content,
        project_group,
        source_terminal_id,
        pinned,
        force_new,
        tags,
        None,
    )
}

/// Upsert a draft with optional explicit `space_id`. When `space_id` is `None`
/// and `source_terminal_id` is provided, automatically resolves the terminal's
/// `workspace_group_id -> space_id` so CLI `offdesk draft write` auto-files into
/// the right Space.
#[allow(clippy::too_many_arguments)]
pub fn upsert_draft_with_tags_and_space(
    conn: &Connection,
    user_id: &str,
    title: &str,
    content: &str,
    project_group: &str,
    source_terminal_id: Option<&str>,
    pinned: bool,
    force_new: bool,
    tags: Option<&[String]>,
    space_id: Option<&str>,
) -> rusqlite::Result<DraftRow> {
    upsert_draft_with_tags_and_space_ex(
        conn,
        user_id,
        title,
        content,
        project_group,
        source_terminal_id,
        pinned,
        force_new,
        tags,
        space_id,
    )
    .map(|(row, _)| row)
}

/// Same as `upsert_draft_with_tags_and_space`, also returning `true` if a new
/// row was inserted or `false` if an existing draft was updated in place.
/// Empty-title drafts (quick memos) never overwrite an existing draft.
#[allow(clippy::too_many_arguments)]
pub fn upsert_draft_with_tags_and_space_ex(
    conn: &Connection,
    user_id: &str,
    title: &str,
    content: &str,
    project_group: &str,
    source_terminal_id: Option<&str>,
    pinned: bool,
    force_new: bool,
    tags: Option<&[String]>,
    space_id: Option<&str>,
) -> rusqlite::Result<(DraftRow, bool)> {
    upsert_draft_with_tags_space_and_machine_ex(
        conn,
        user_id,
        title,
        content,
        project_group,
        source_terminal_id,
        None,
        pinned,
        force_new,
        tags,
        space_id,
    )
}

/// Same as `upsert_draft_with_tags_and_space_ex`, also persisting an optional
/// `source_machine_id` (falling back to the machine of `source_terminal_id` in
/// `terminal_sessions` when `source_machine_id` is omitted).
#[allow(clippy::too_many_arguments)]
pub fn upsert_draft_with_tags_space_and_machine_ex(
    conn: &Connection,
    user_id: &str,
    title: &str,
    content: &str,
    project_group: &str,
    source_terminal_id: Option<&str>,
    source_machine_id: Option<&str>,
    _pinned: bool,
    force_new: bool,
    tags: Option<&[String]>,
    space_id: Option<&str>,
) -> rusqlite::Result<(DraftRow, bool)> {
    // IMMEDIATE: take the write lock up front so busy_timeout applies; the
    // version snapshot and the overwrite must be one atomic step.
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    let conn: &Connection = &tx;
    let now = now_ms();
    let title = title.trim();
    let project_group = if project_group.trim().is_empty() {
        "~"
    } else {
        project_group.trim()
    };
    let resolved_space_id: Option<String> = match space_id.map(str::trim).filter(|s| !s.is_empty()) {
        Some(sid) => Some(sid.to_string()),
        None => match source_terminal_id.map(str::trim).filter(|s| !s.is_empty()) {
            Some(tid) => super::spaces::resolve_space_id_for_terminal(conn, user_id, tid)?,
            None => None,
        },
    };
    let resolved_machine_id: Option<String> =
        match source_machine_id.map(str::trim).filter(|s| !s.is_empty()) {
            Some(mid) => Some(mid.to_string()),
            None => match source_terminal_id.map(str::trim).filter(|s| !s.is_empty()) {
                Some(tid) => conn
                    .query_row(
                        "SELECT machine_id FROM terminal_sessions WHERE id = ?1 LIMIT 1",
                        params![tid],
                        |r| r.get::<_, String>(0),
                    )
                    .optional()?,
                None => None,
            },
        };

    if !force_new && !title.is_empty() {
        let existing: Option<(String, String)> = conn
            .query_row(
                "SELECT id, content FROM drafts
                 WHERE user_id = ?1 AND project_group = ?2 AND title = ?3 AND archived = 0
                   AND database_id IS NULL
                 ORDER BY updated_at DESC LIMIT 1",
                params![user_id, project_group, title],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        if let Some((id, old_content)) = existing {
            // The title matched exactly, so only the content can change.
            if old_content != content {
                super::draft_shares::record_version(conn, user_id, &id, title, &old_content)?;
            }
            conn.execute(
                "UPDATE drafts
                 SET content = ?1,
                     source_terminal_id = COALESCE(?2, source_terminal_id),
                     archived = 0,
                     updated_at = ?3,
                     tags = COALESCE(?6, tags),
                     space_id = COALESCE(?7, space_id),
                     source_machine_id = COALESCE(?8, source_machine_id)
                 WHERE id = ?4 AND user_id = ?5",
                params![
                    content,
                    source_terminal_id,
                    now,
                    id,
                    user_id,
                    tags.map(draft_tags::to_stored),
                    resolved_space_id,
                    resolved_machine_id,
                ],
            )?;
            let out = get_draft(conn, user_id, &id)?
                .ok_or(rusqlite::Error::QueryReturnedNoRows)?;
            tx.commit()?;
            return Ok((out, false));
        }
    }

    let id = uuid::Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO drafts (
            id, user_id, title, content, project_group, source_terminal_id,
            source_machine_id, pinned, archived, created_at, updated_at, tags, space_id
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, 0, ?8, ?9, ?10, ?11)",
        params![
            id,
            user_id,
            title,
            content,
            project_group,
            source_terminal_id,
            resolved_machine_id,
            now,
            now,
            draft_tags::to_stored(tags.unwrap_or(&[])),
            resolved_space_id,
        ],
    )?;
    let out = get_draft(conn, user_id, &id)?.ok_or(rusqlite::Error::QueryReturnedNoRows)?;
    tx.commit()?;
    Ok((out, true))
}

#[derive(Default)]
pub struct DraftPatch<'a> {
    pub title: Option<&'a str>,
    pub content: Option<&'a str>,
    pub project_group: Option<&'a str>,
    pub archived: Option<bool>,
    /// Already-normalised explicit tags. `None` leaves them unchanged; `Some`
    /// replaces the set. Ignored for draft-database rows.
    pub tags: Option<&'a [String]>,
    /// `None` leaves space_id unchanged; `Some(None)` clears it to NULL; `Some(Some(id))` sets it.
    pub space_id: Option<Option<&'a str>>,
    pub cloud_id: Option<Option<&'a str>>,
    pub cloud_ref: Option<Option<&'a str>>,
    pub cloud_synced_at: Option<Option<i64>>,
}

pub fn update_draft(
    conn: &Connection,
    user_id: &str,
    draft_id: &str,
    patch: DraftPatch<'_>,
) -> rusqlite::Result<Option<DraftRow>> {
    match update_draft_checked(conn, user_id, draft_id, patch) {
        Ok(opt) => Ok(opt.map(|(row, _)| row)),
        Err(DraftWriteError::Db(e)) => Err(e),
        Err(DraftWriteError::EmptyDraft) => Err(rusqlite::Error::InvalidParameterName(
            "title and content must not both be empty".into(),
        )),
    }
}

/// Atomically patch a draft, allowing an empty title as long as title and
/// content are not both empty/whitespace. Also returns `is_db_row`.
pub fn update_draft_checked(
    conn: &Connection,
    user_id: &str,
    draft_id: &str,
    patch: DraftPatch<'_>,
) -> Result<Option<(DraftRow, bool)>, DraftWriteError> {
    // IMMEDIATE: the version snapshot and the overwrite are one atomic step.
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    let conn: &Connection = &tx;
    let Some(existing) = get_draft(conn, user_id, draft_id)? else {
        return Ok(None);
    };
    let next_title = match patch.title {
        Some(t) => t.trim(),
        None => &existing.title,
    };
    let next_content = patch.content.unwrap_or(&existing.content);
    if next_title.trim().is_empty() && next_content.trim().is_empty() {
        return Err(DraftWriteError::EmptyDraft);
    }
    let next_group = patch
        .project_group
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&existing.project_group);
    let next_archived = patch.archived.unwrap_or(existing.archived);
    let next_space_id: Option<String> = match patch.space_id {
        Some(v) => v.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string),
        None => existing.space_id.clone(),
    };
    let next_cloud_id: Option<String> = match patch.cloud_id {
        Some(v) => v.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string),
        None => existing.cloud_id.clone(),
    };
    let next_cloud_ref: Option<String> = match patch.cloud_ref {
        Some(v) => v.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string),
        None => existing.cloud_ref.clone(),
    };
    let next_cloud_synced_at: Option<i64> = match patch.cloud_synced_at {
        Some(v) => v,
        None => existing.cloud_synced_at,
    };
    // Recording where the Cloud copy is (`cloud_*` only) is bookkeeping, not an
    // edit: it keeps `updated_at`, so the app can tell local edits made after the
    // last upload (`updated_at > cloud_synced_at`) from the upload itself (OFF-182).
    let only_cloud_anchor = patch.title.is_none()
        && patch.content.is_none()
        && patch.project_group.is_none()
        && patch.archived.is_none()
        && patch.tags.is_none()
        && patch.space_id.is_none();
    let now = if only_cloud_anchor {
        existing.updated_at
    } else {
        now_ms()
    };
    // Tags are not part of versions: a tag-only change records none (below).
    let is_db_row: bool = conn.query_row(
        "SELECT database_id IS NOT NULL FROM drafts WHERE id = ?1 AND user_id = ?2",
        params![draft_id, user_id],
        |r| r.get(0),
    )?;
    let new_tags = if is_db_row {
        None
    } else {
        patch.tags.map(draft_tags::to_stored)
    };

    if next_title != existing.title || next_content != existing.content {
        super::draft_shares::record_version(
            conn,
            user_id,
            draft_id,
            &existing.title,
            &existing.content,
        )?;
    }

    conn.execute(
        "UPDATE drafts
         SET title = ?1, content = ?2, project_group = ?3,
             archived = ?4, updated_at = ?5,
             tags = COALESCE(?8, tags),
             space_id = ?9,
             cloud_id = ?10,
             cloud_ref = ?11,
             cloud_synced_at = ?12
         WHERE id = ?6 AND user_id = ?7",
        params![
            next_title,
            next_content,
            next_group,
            i64::from(next_archived),
            now,
            draft_id,
            user_id,
            new_tags,
            next_space_id,
            next_cloud_id,
            next_cloud_ref,
            next_cloud_synced_at,
        ],
    )?;
    let out = get_draft(conn, user_id, draft_id)?;
    tx.commit()?;
    Ok(out.map(|row| (row, is_db_row)))
}

/// Atomically append `content` to an existing draft (recording a version first).
/// Returns `Ok(None)` if not found, else `Ok(Some((updated_row, is_db_row)))`.
pub fn append_draft(
    conn: &Connection,
    user_id: &str,
    draft_id: &str,
    content: &str,
    separator: &str,
) -> rusqlite::Result<Option<(DraftRow, bool)>> {
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    let conn: &Connection = &tx;
    let Some(existing) = get_draft(conn, user_id, draft_id)? else {
        return Ok(None);
    };
    let is_db_row: bool = conn.query_row(
        "SELECT database_id IS NOT NULL FROM drafts WHERE id = ?1 AND user_id = ?2",
        params![draft_id, user_id],
        |r| r.get(0),
    )?;
    super::draft_shares::record_version(
        conn,
        user_id,
        draft_id,
        &existing.title,
        &existing.content,
    )?;
    let next_content = if existing.content.is_empty() {
        content.to_string()
    } else {
        format!("{}{}{}", existing.content, separator, content)
    };
    let now = now_ms();
    conn.execute(
        "UPDATE drafts SET content = ?1, updated_at = ?2 WHERE id = ?3 AND user_id = ?4",
        params![next_content, now, draft_id, user_id],
    )?;
    let out = get_draft(conn, user_id, draft_id)?;
    tx.commit()?;
    Ok(out.map(|row| (row, is_db_row)))
}

pub fn delete_draft(
    conn: &Connection,
    user_id: &str,
    draft_id: &str,
) -> rusqlite::Result<bool> {
    Ok(delete_draft_ex(conn, user_id, draft_id)?.is_some())
}

/// Delete a draft, its saved versions, and any live shares pointing at it
/// (snapshot shares remain intact). Returns `None` if not found, or
/// `Some(is_db_row)` if deleted.
pub fn delete_draft_ex(
    conn: &Connection,
    user_id: &str,
    draft_id: &str,
) -> rusqlite::Result<Option<bool>> {
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    let is_db_row: Option<bool> = tx
        .query_row(
            "SELECT database_id IS NOT NULL FROM drafts WHERE id = ?1 AND user_id = ?2",
            params![draft_id, user_id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(is_db_row) = is_db_row else {
        return Ok(None);
    };
    let affected = tx.execute(
        "DELETE FROM drafts WHERE id = ?1 AND user_id = ?2",
        params![draft_id, user_id],
    )?;
    if affected > 0 {
        tx.execute(
            "DELETE FROM draft_versions WHERE draft_id = ?1 AND user_id = ?2",
            params![draft_id, user_id],
        )?;
        tx.execute(
            "DELETE FROM draft_share_assets
             WHERE share_id IN (
                 SELECT id FROM draft_shares
                 WHERE user_id = ?1 AND kind = 'draft' AND target_id = ?2 AND mode = 'live'
             )",
            params![user_id, draft_id],
        )?;
        tx.execute(
            "DELETE FROM draft_shares
             WHERE user_id = ?1 AND kind = 'draft' AND target_id = ?2 AND mode = 'live'",
            params![user_id, draft_id],
        )?;
    }
    tx.commit()?;
    Ok((affected > 0).then_some(is_db_row))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_db;

    fn test_conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();
        conn.execute(
            "INSERT INTO users (id, provider, provider_id, display_name, role, created_at)
             VALUES ('u1', 'local', 'u1', 'Test', 'admin', 1)",
            [],
        )
        .unwrap();
        conn
    }

    #[test]
    fn cloud_anchor_patch_keeps_updated_at_but_edits_bump_it() {
        let conn = test_conn();
        let d = upsert_draft(&conn, "u1", "Plan", "v1", "p", None, false, false).unwrap();
        conn.execute(
            "UPDATE drafts SET updated_at = 1000 WHERE id = ?1",
            params![d.id],
        )
        .unwrap();

        let stamped = update_draft(
            &conn,
            "u1",
            &d.id,
            DraftPatch {
                cloud_id: Some(Some("c1")),
                cloud_ref: Some(Some("RYA-1")),
                cloud_synced_at: Some(Some(1000)),
                ..Default::default()
            },
        )
        .unwrap()
        .unwrap();
        assert_eq!(stamped.updated_at, 1000);
        assert_eq!(stamped.cloud_id.as_deref(), Some("c1"));
        assert_eq!(stamped.cloud_synced_at, Some(1000));

        let renamed = update_draft(
            &conn,
            "u1",
            &d.id,
            DraftPatch {
                title: Some("Plan and wireframe"),
                ..Default::default()
            },
        )
        .unwrap()
        .unwrap();
        assert!(renamed.updated_at > 1000);
        assert_eq!(renamed.cloud_id.as_deref(), Some("c1"));
    }

    #[test]
    fn upsert_updates_same_title_and_sorts_by_updated_at_desc() {
        let conn = test_conn();
        let d1 = upsert_draft(&conn, "u1", "客户回复", "v1", "jiashun", Some("t1"), false, false).unwrap();
        let d2 = upsert_draft(&conn, "u1", "客户回复", "v2", "jiashun", Some("t1"), false, false).unwrap();
        assert_eq!(d1.id, d2.id);
        assert_eq!(d2.content, "v2");

        let d3 = upsert_draft(&conn, "u1", "SQL排查", "SELECT 1", "webmux", None, true, false).unwrap();
        assert_ne!(d3.id, d1.id);
        assert!(!d3.pinned);

        // Even if a legacy row has pinned = 1 in SQLite, list_drafts sorts strictly by updated_at DESC.
        conn.execute(
            "UPDATE drafts SET pinned = 1, updated_at = 1000 WHERE id = ?1",
            params![d3.id],
        )
        .unwrap();
        conn.execute(
            "UPDATE drafts SET updated_at = 2000 WHERE id = ?1",
            params![d1.id],
        )
        .unwrap();

        let all = list_drafts(&conn, "u1", None, false).unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!(all[0].id, d1.id);
        assert_eq!(all[1].id, d3.id);

        let only_jiashun = list_drafts(&conn, "u1", Some("jiashun"), false).unwrap();
        assert_eq!(only_jiashun.len(), 1);
        assert_eq!(only_jiashun[0].title, "客户回复");

        // Archive d1 -> hidden from default list, visible with include_archived.
        let archived = update_draft(
            &conn,
            "u1",
            &d1.id,
            DraftPatch {
                archived: Some(true),
                ..Default::default()
            },
        )
        .unwrap()
        .unwrap();
        assert!(archived.archived);
        assert_eq!(list_drafts(&conn, "u1", None, false).unwrap().len(), 1);
        assert_eq!(list_drafts(&conn, "u1", None, true).unwrap().len(), 2);

        assert!(delete_draft(&conn, "u1", &d1.id).unwrap());
        assert_eq!(list_drafts(&conn, "u1", None, true).unwrap().len(), 1);
    }

    fn tv(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    fn patch_of<'a>(content: Option<&'a str>, tags: Option<&'a [String]>) -> DraftPatch<'a> {
        DraftPatch {
            content,
            tags,
            ..Default::default()
        }
    }

    fn version_count(conn: &Connection, id: &str) -> usize {
        crate::db::draft_shares::list_versions(conn, "u1", id).unwrap().unwrap().len()
    }

    #[test]
    fn explicit_tags_survive_upsert_and_patch_without_tags() {
        let conn = test_conn();
        let t = tv(&["research/competitors", "Todo"]);
        let d = upsert_draft_with_tags(&conn, "u1", "T", "body", "p", None, false, false, Some(&t)).unwrap();
        assert_eq!(d.tags, t);
        assert!(d.inline_tags.is_empty());

        // Re-upsert the same title without tags: tags survive.
        let d2 = upsert_draft(&conn, "u1", "T", "body2 #inline", "p", None, false, false).unwrap();
        assert_eq!(d2.id, d.id);
        assert_eq!(d2.tags, tv(&["research/competitors", "Todo", "inline"]));
        assert_eq!(d2.inline_tags, tv(&["inline"]));

        // PATCH content only: tags survive.
        let d3 = update_draft(&conn, "u1", &d.id, patch_of(Some("plain"), None)).unwrap().unwrap();
        assert_eq!(d3.tags, t);

        // PATCH tags: [] clears the explicit set.
        let empty: Vec<String> = vec![];
        let d4 = update_draft(&conn, "u1", &d.id, patch_of(None, Some(&empty))).unwrap().unwrap();
        assert!(d4.tags.is_empty());
    }

    #[test]
    fn inline_tags_follow_content_and_dedupe_against_explicit() {
        let conn = test_conn();
        let t = tv(&["Work"]);
        let d = upsert_draft_with_tags(&conn, "u1", "T", "#work and #todo", "p", None, false, false, Some(&t)).unwrap();
        assert_eq!(d.tags, tv(&["Work", "todo"]));
        assert_eq!(d.inline_tags, tv(&["todo"]));
        let d = update_draft(&conn, "u1", &d.id, patch_of(Some("no tags"), None)).unwrap().unwrap();
        assert_eq!(d.tags, tv(&["Work"]));
        assert!(d.inline_tags.is_empty());
        // list_drafts carries the same fields.
        let listed = list_drafts(&conn, "u1", None, false).unwrap();
        assert_eq!(listed[0].tags, tv(&["Work"]));
    }

    #[test]
    fn tag_only_patch_records_no_version() {
        let conn = test_conn();
        let d = upsert_draft(&conn, "u1", "T", "body", "p", None, false, false).unwrap();
        let t = tv(&["a"]);
        update_draft(&conn, "u1", &d.id, patch_of(None, Some(&t))).unwrap();
        assert_eq!(version_count(&conn, &d.id), 0);
        // A content change still records one.
        update_draft(&conn, "u1", &d.id, patch_of(Some("new"), None)).unwrap();
        assert_eq!(version_count(&conn, &d.id), 1);
        // Upserting identical content with new tags records none either.
        let t2 = tv(&["b"]);
        upsert_draft_with_tags(&conn, "u1", "T", "new", "p", None, false, false, Some(&t2)).unwrap();
        assert_eq!(version_count(&conn, &d.id), 1);
    }

    #[test]
    fn restore_keeps_explicit_tags_and_inline_follow_content() {
        let mut conn = test_conn();
        let t = tv(&["keep"]);
        let d = upsert_draft_with_tags(&conn, "u1", "T", "v1 #old", "p", None, false, false, Some(&t)).unwrap();
        update_draft(&conn, "u1", &d.id, patch_of(Some("v2 #new"), None)).unwrap();
        let versions = crate::db::draft_shares::list_versions(&conn, "u1", &d.id).unwrap().unwrap();
        let restored = crate::db::draft_shares::restore_version(&mut conn, "u1", &d.id, &versions[0].id)
            .unwrap()
            .unwrap();
        assert_eq!(restored.content, "v1 #old");
        assert_eq!(restored.tags, tv(&["keep", "old"]));
        assert_eq!(restored.inline_tags, tv(&["old"]));
    }

    #[test]
    fn database_rows_never_have_tags() {
        let conn = test_conn();
        let d = upsert_draft(&conn, "u1", "Row", "#inline", "p", None, false, false).unwrap();
        conn.execute("UPDATE drafts SET database_id = 'db1', tags = '[\"x\"]' WHERE id = ?1", [&d.id]).unwrap();
        let row = get_draft(&conn, "u1", &d.id).unwrap().unwrap();
        assert!(row.tags.is_empty() && row.inline_tags.is_empty());
        // Tag input on a row is ignored.
        let t = tv(&["y"]);
        let row = update_draft(&conn, "u1", &d.id, patch_of(None, Some(&t))).unwrap().unwrap();
        assert!(row.tags.is_empty());
        let stored: String = conn
            .query_row("SELECT tags FROM drafts WHERE id = ?1", [&d.id], |r| r.get(0))
            .unwrap();
        assert_eq!(stored, "[\"x\"]");
    }

    #[test]
    fn unpinned_drafts_over_7_days_stay_active_and_preserve_archived_on_update() {
        let conn = test_conn();
        let d = upsert_draft(&conn, "u1", "Old memo", "keep me", "p", None, false, false).unwrap();
        let thirty_days_ago = now_ms() - 30 * 24 * 60 * 60 * 1000;
        conn.execute(
            "UPDATE drafts SET created_at = ?1, updated_at = ?1 WHERE id = ?2",
            params![thirty_days_ago, d.id],
        )
        .unwrap();

        let fetched = get_draft(&conn, "u1", &d.id).unwrap().unwrap();
        assert!(!fetched.archived, "old unpinned drafts must not auto-archive");
        assert_eq!(list_drafts(&conn, "u1", None, false).unwrap().len(), 1);

        // Updating without archived field preserves archived = false.
        let t = tv(&["note"]);
        let updated = update_draft(&conn, "u1", &d.id, patch_of(None, Some(&t)))
            .unwrap()
            .unwrap();
        assert!(!updated.archived);
        let stored_archived: i64 = conn
            .query_row("SELECT archived FROM drafts WHERE id = ?1", [&d.id], |r| r.get(0))
            .unwrap();
        assert_eq!(stored_archived, 0);

        // Explicitly archiving persists archived = 1 and survives non-archived patches.
        update_draft(
            &conn,
            "u1",
            &d.id,
            DraftPatch {
                archived: Some(true),
                ..Default::default()
            },
        )
        .unwrap();
        let still_archived = update_draft(&conn, "u1", &d.id, patch_of(Some("edited"), None))
            .unwrap()
            .unwrap();
        assert!(still_archived.archived);
    }

    #[test]
    fn empty_title_never_overwrites_existing_memo() {
        let conn = test_conn();
        let (m1, c1) =
            upsert_draft_with_tags_and_space_ex(&conn, "u1", "", "memo 1", "p", None, false, false, None, None)
                .unwrap();
        let (m2, c2) =
            upsert_draft_with_tags_and_space_ex(&conn, "u1", "   ", "memo 2", "p", None, false, false, None, None)
                .unwrap();
        assert!(c1 && c2);
        assert_ne!(m1.id, m2.id);
        assert_eq!(m1.title, "");
        assert_eq!(m2.title, "");
        assert_eq!(list_drafts(&conn, "u1", None, false).unwrap().len(), 2);
    }

    #[test]
    fn delete_draft_cleans_up_live_shares_but_keeps_snapshots() {
        let mut conn = test_conn();
        let d = upsert_draft(&conn, "u1", "Shared", "hello", "p", None, false, false).unwrap();
        let p_snap = crate::db::draft_shares::prepare_share(&conn, "u1", "draft", &d.id, Some("snapshot"), None).unwrap();
        let snap = crate::db::draft_shares::create_share(&mut conn, "u1", &p_snap, None, &[]).unwrap();
        let p_live = crate::db::draft_shares::prepare_share(&conn, "u1", "draft", &d.id, Some("live"), None).unwrap();
        let live = crate::db::draft_shares::create_share(
            &mut conn,
            "u1",
            &p_live,
            None,
            &[crate::db::draft_shares::StoredAsset {
                source: "file://m/a.png".into(),
                mime: "image/png".into(),
                bytes: vec![1, 2, 3],
            }],
        )
        .unwrap();

        assert_eq!(crate::db::draft_shares::list_shares(&conn, "u1", None).unwrap().len(), 2);
        assert!(delete_draft(&conn, "u1", &d.id).unwrap());

        // Live share and its assets are deleted; snapshot share stays listed & valid.
        let remaining = crate::db::draft_shares::list_shares(&conn, "u1", None).unwrap();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].row.id, snap.row.id);
        assert!(crate::db::draft_shares::resolve_token(&conn, &live.row.token).unwrap().is_none());
        assert!(crate::db::draft_shares::get_asset(&conn, &live.row.id, 0).unwrap().is_none());
        assert!(crate::db::draft_shares::resolve_token(&conn, &snap.row.token).unwrap().is_some());
    }

    #[test]
    fn append_draft_records_version_and_handles_empty_content() {
        let conn = test_conn();
        let d = upsert_draft(&conn, "u1", "Note", "", "p", None, false, false).unwrap();
        let (a1, is_db) = append_draft(&conn, "u1", &d.id, "line 1", "\n\n").unwrap().unwrap();
        assert!(!is_db);
        assert_eq!(a1.content, "line 1");
        assert_eq!(version_count(&conn, &d.id), 1);

        let (a2, _) = append_draft(&conn, "u1", &d.id, "line 2", "\n\n").unwrap().unwrap();
        assert_eq!(a2.content, "line 1\n\nline 2");
        assert_eq!(version_count(&conn, &d.id), 2);
    }

    #[test]
    fn since_until_and_sort_created_vs_updated_and_stats_daily_order() {
        let conn = test_conn();
        let d1 = upsert_draft(&conn, "u1", "First", "a #t1", "p", None, false, false).unwrap();
        let d2 = upsert_draft(&conn, "u1", "Second", "b #t2", "p", None, false, false).unwrap();
        let now = now_ms();
        let day_ms = 24 * 60 * 60 * 1000;
        // d1 created 2 days ago, updated today; d2 created 1 day ago, updated 1 day ago.
        conn.execute(
            "UPDATE drafts SET created_at = ?1, updated_at = ?2 WHERE id = ?3",
            params![now - 2 * day_ms, now, d1.id],
        )
        .unwrap();
        conn.execute(
            "UPDATE drafts SET created_at = ?1, updated_at = ?1 WHERE id = ?2",
            params![now - day_ms, d2.id],
        )
        .unwrap();

        let by_updated = list_drafts_filtered(
            &conn,
            "u1",
            &DraftListFilter {
                sort: Some(DraftSort::Updated),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(by_updated[0].id, d1.id);

        let by_created = list_drafts_filtered(
            &conn,
            "u1",
            &DraftListFilter {
                sort: Some(DraftSort::Created),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(by_created[0].id, d2.id);

        // since against created_at when sort=created.
        let recent_created = list_drafts_filtered(
            &conn,
            "u1",
            &DraftListFilter {
                sort: Some(DraftSort::Created),
                since: Some(now - day_ms - 1000),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(recent_created.len(), 1);
        assert_eq!(recent_created[0].id, d2.id);

        let stats = draft_stats(&conn, "u1", None, None, false, 7).unwrap();
        assert_eq!(stats.total, 2);
        assert_eq!(stats.active_days, 2);
        assert_eq!(stats.daily.len(), 2);
        assert!(stats.daily[0].date < stats.daily[1].date);
    }

    #[test]
    fn source_machine_id_persists_auto_resolves_and_falls_back_from_terminal_sessions() {
        let conn = test_conn();
        conn.execute(
            "INSERT INTO machines (id, user_id, name, machine_secret_hash, status, created_at)
             VALUES ('m1', 'u1', 'MacBook-Pro', 'hash', 'online', 100)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO terminal_sessions (id, machine_id, title, cwd, cols, rows, created_at)
             VALUES ('t1', 'm1', 'zsh', '/tmp', 80, 24, 100)",
            [],
        )
        .unwrap();

        // 1. Explicit source_machine_id persists directly and survives upsert without machine_id.
        let (d_explicit, created) = upsert_draft_with_tags_space_and_machine_ex(
            &conn,
            "u1",
            "Explicit",
            "v1",
            "p",
            None,
            Some("m1"),
            false,
            false,
            None,
            None,
        )
        .unwrap();
        assert!(created);
        assert_eq!(d_explicit.source_machine_id.as_deref(), Some("m1"));
        assert_eq!(d_explicit.to_info().source_machine_id.as_deref(), Some("m1"));

        let (d_updated, created2) = upsert_draft_with_tags_space_and_machine_ex(
            &conn,
            "u1",
            "Explicit",
            "v2",
            "p",
            None,
            None,
            false,
            false,
            None,
            None,
        )
        .unwrap();
        assert!(!created2);
        assert_eq!(d_updated.source_machine_id.as_deref(), Some("m1"));

        // 2. Omitting source_machine_id with source_terminal_id auto-resolves from terminal_sessions.
        let (d_auto, _) = upsert_draft_with_tags_space_and_machine_ex(
            &conn,
            "u1",
            "From Term",
            "body",
            "p",
            Some("t1"),
            None,
            false,
            false,
            None,
            None,
        )
        .unwrap();
        assert_eq!(d_auto.source_machine_id.as_deref(), Some("m1"));
        let stored_mid: Option<String> = conn
            .query_row(
                "SELECT source_machine_id FROM drafts WHERE id = ?1",
                [&d_auto.id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(stored_mid.as_deref(), Some("m1"));

        // 3. Pre-existing draft with NULL source_machine_id falls back via COALESCE even after terminal exits.
        conn.execute(
            "UPDATE drafts SET source_machine_id = NULL WHERE id = ?1",
            [&d_auto.id],
        )
        .unwrap();
        conn.execute(
            "UPDATE terminal_sessions SET destroyed_at = 999 WHERE id = 't1'",
            [],
        )
        .unwrap();
        let fetched = get_draft(&conn, "u1", &d_auto.id).unwrap().unwrap();
        assert_eq!(fetched.source_machine_id.as_deref(), Some("m1"));
        let listed = list_drafts(&conn, "u1", None, false).unwrap();
        let listed_auto = listed.iter().find(|d| d.id == d_auto.id).unwrap();
        assert_eq!(listed_auto.source_machine_id.as_deref(), Some("m1"));
    }

    #[test]
    fn summary_only_omits_multi_kb_body_preserves_metadata_and_supports_full_body_search() {
        let conn = test_conn();
        let explicit = tv(&["perf", "architecture/db"]);
        let large_body = format!(
            "# Architecture Report\n\nIntro line #inline_head.\n\n{}\n\nDEEP_NEEDLE_TOKEN_98765\n",
            "A".repeat(32 * 1024)
        );
        let short_memo = "Quick thought #memo_tag";

        let d_large = upsert_draft_with_tags(
            &conn,
            "u1",
            "Large Spec",
            &large_body,
            "webmux",
            None,
            false,
            false,
            Some(&explicit),
        )
        .unwrap();
        let d_short = upsert_draft_with_tags(
            &conn,
            "u1",
            "",
            short_memo,
            "webmux",
            None,
            false,
            true,
            None,
        )
        .unwrap();

        // 1. summary_only = true omits full body and returns accurate byte counts, previews, and tags.
        let summary_rows = list_drafts_filtered(
            &conn,
            "u1",
            &DraftListFilter {
                summary_only: true,
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(summary_rows.len(), 2);

        let large_s = summary_rows.iter().find(|d| d.id == d_large.id).unwrap();
        assert_eq!(large_s.content, "");
        assert_eq!(large_s.summary_only, Some(true));
        assert_eq!(large_s.content_bytes, Some(large_body.len()));
        assert_eq!(
            large_s.content_preview.as_deref(),
            Some(large_body.chars().take(SUMMARY_PREVIEW_CHARS).collect::<String>().as_str())
        );
        assert_eq!(large_s.title, "Large Spec");
        assert_eq!(large_s.project_group, "webmux");
        assert!(large_s.tags.contains(&"perf".to_string()));
        assert!(large_s.tags.contains(&"architecture/db".to_string()));
        assert!(large_s.tags.contains(&"inline_head".to_string()));

        let short_s = summary_rows.iter().find(|d| d.id == d_short.id).unwrap();
        assert_eq!(short_s.content, "");
        assert_eq!(short_s.summary_only, Some(true));
        assert_eq!(short_s.content_bytes, Some(short_memo.len()));
        assert_eq!(short_s.content_preview.as_deref(), Some(short_memo));
        assert_eq!(short_s.tags, tv(&["memo_tag"]));
        assert_eq!(short_s.inline_tags, tv(&["memo_tag"]));

        // 2. summary_only = false (default) returns full content and omits summary fields from JSON.
        let full_rows = list_drafts_filtered(&conn, "u1", &DraftListFilter::default()).unwrap();
        let large_f = full_rows.iter().find(|d| d.id == d_large.id).unwrap();
        assert_eq!(large_f.content, large_body);
        assert_eq!(large_f.summary_only, None);
        assert_eq!(large_f.content_bytes, None);
        assert_eq!(large_f.content_preview, None);
        let serialized = serde_json::to_value(large_f).unwrap();
        assert!(serialized.get("summary_only").is_none());
        assert!(serialized.get("content_bytes").is_none());
        assert!(serialized.get("content_preview").is_none());

        // 3. Search `q` matching past the 240-char preview still finds the draft while returning summary fields.
        let searched = list_drafts_filtered(
            &conn,
            "u1",
            &DraftListFilter {
                q: Some("DEEP_NEEDLE_TOKEN_98765"),
                summary_only: true,
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(searched.len(), 1);
        assert_eq!(searched[0].id, d_large.id);
        assert_eq!(searched[0].content, "");
        assert_eq!(searched[0].summary_only, Some(true));
        assert_eq!(searched[0].content_bytes, Some(large_body.len()));
        assert!(searched[0].tags.contains(&"perf".to_string()));
    }

    #[test]
    fn materialized_content_bytes_and_preview_stay_in_sync_across_writes() {
        let conn = test_conn();
        let initial = "中文摘要测试：".to_string() + &"a".repeat(300);
        let d = upsert_draft(&conn, "u1", "MetaSync", &initial, "p", None, false, false).unwrap();

        let (bytes, preview): (Option<i64>, Option<String>) = conn
            .query_row(
                "SELECT content_bytes, content_preview FROM drafts WHERE id = ?1",
                params![d.id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(bytes, Some(initial.len() as i64));
        assert_eq!(
            preview.as_deref(),
            Some(initial.chars().take(SUMMARY_PREVIEW_CHARS).collect::<String>().as_str())
        );

        let updated_body = "Updated body after edit";
        update_draft(
            &conn,
            "u1",
            &d.id,
            DraftPatch {
                content: Some(updated_body),
                ..Default::default()
            },
        )
        .unwrap();
        let (bytes2, preview2): (Option<i64>, Option<String>) = conn
            .query_row(
                "SELECT content_bytes, content_preview FROM drafts WHERE id = ?1",
                params![d.id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(bytes2, Some(updated_body.len() as i64));
        assert_eq!(preview2.as_deref(), Some(updated_body));

        append_draft(&conn, "u1", &d.id, " + tail", "").unwrap();
        let expected_appended = format!("{updated_body} + tail");
        let summary = list_drafts_filtered(
            &conn,
            "u1",
            &DraftListFilter {
                summary_only: true,
                ..Default::default()
            },
        )
        .unwrap();
        let row = summary.iter().find(|r| r.id == d.id).unwrap();
        assert_eq!(row.content_bytes, Some(expected_appended.len()));
        assert_eq!(row.content_preview.as_deref(), Some(expected_appended.as_str()));
    }
}
