//! Autonomous background study routine: builds the read-only research prompt for a
//! headless Claude run (`RoutineMode::Study`) and persists distilled lessons returned
//! as structured JSON into `bot_lessons` as `pending` owner review proposals via
//! `bot_learning::create_lesson` with explicit provenance (`source_kind = "study"` + URL).

use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;

use super::bot_dossier::build_dossier_about;
use super::bot_learning::{self, NewLesson};
use super::bot_routines::RoutineRow;
use super::bot_text::clean_text;
use super::terminal_bots::{Actor, TerminalBotRow};

/// Marker embedded in study prompts so fake/e2e runners can distinguish study from patrol/tidy.
pub const STUDY_MARKER: &str = "OFFDESK-STUDY-OPS";
/// Maximum lessons accepted from a single study routine run.
pub const MAX_LESSONS_PER_RUN: usize = 5;
/// Maximum study runs (running, done, or failed) allowed per Bot in any rolling 24h window.
pub const MAX_STUDY_RUNS_PER_DAY: i64 = 5;

const MAX_ACTIVE_LESSONS_IN_PROMPT: i64 = 30;
const MAX_DISMISSED_LESSONS_IN_PROMPT: i64 = 15;

struct ActiveLessonBrief {
    id: String,
    topic: String,
    title: String,
    score: f64,
}

struct DismissedLessonBrief {
    topic: String,
    title: String,
    dismiss_reason: Option<String>,
}

fn short_id(id: &str) -> &str {
    let end = id.char_indices().nth(8).map(|(i, _)| i).unwrap_or(id.len());
    &id[..end]
}

fn list_active_briefs(conn: &Connection, bot_id: &str) -> rusqlite::Result<Vec<ActiveLessonBrief>> {
    let mut stmt = conn.prepare(
        "SELECT id, topic, title, score FROM bot_lessons
         WHERE bot_id = ?1 AND status = 'active'
         ORDER BY score DESC, updated_at DESC, rowid DESC
         LIMIT ?2",
    )?;
    let rows = stmt
        .query_map(params![bot_id, MAX_ACTIVE_LESSONS_IN_PROMPT], |r| {
            Ok(ActiveLessonBrief {
                id: r.get(0)?,
                topic: r.get(1)?,
                title: r.get(2)?,
                score: r.get(3)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

fn list_dismissed_briefs(conn: &Connection, bot_id: &str) -> rusqlite::Result<Vec<DismissedLessonBrief>> {
    let mut stmt = conn.prepare(
        "SELECT topic, title, dismiss_reason FROM bot_lessons
         WHERE bot_id = ?1 AND status = 'dismissed'
         ORDER BY COALESCE(dismissed_at, updated_at) DESC, rowid DESC
         LIMIT ?2",
    )?;
    let rows = stmt
        .query_map(params![bot_id, MAX_DISMISSED_LESSONS_IN_PROMPT], |r| {
            Ok(DismissedLessonBrief {
                topic: r.get(0)?,
                title: r.get(1)?,
                dismiss_reason: r.get(2)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

/// Build the headless study prompt for `bot` and `routine`.
/// Includes the Bot's dossier, up to 30 active lessons (for dedup / `supersedes_id`),
/// up to 15 recently dismissed lessons with their reasons (so rejected directions are not
/// repeated), and strict JSON output instructions carrying `STUDY_MARKER`.
pub fn study_prompt(
    conn: &Connection,
    bot: &TerminalBotRow,
    routine: &RoutineRow,
) -> rusqlite::Result<String> {
    let about = format!("{}\n{}", routine.name, routine.prompt);
    let dossier = build_dossier_about(conn, bot, Some(&bot.terminal_id), &about)?;
    let active = list_active_briefs(conn, &bot.id)?;
    let dismissed = list_dismissed_briefs(conn, &bot.id)?;

    let mut sections: Vec<String> = Vec::new();
    sections.push(dossier.text);

    if !active.is_empty() {
        let lines: Vec<String> = active
            .iter()
            .map(|l| {
                format!(
                    "- `{}` [{}] {}（score: {:.2}）",
                    short_id(&l.id),
                    l.topic,
                    l.title,
                    l.score
                )
            })
            .collect();
        sections.push(format!(
            "## 已有生效经验（最多 30 条，避免重复；若旧经验已过期可在 supersedes_id 中填写对应短 ID 更新）\n{}",
            lines.join("\n")
        ));
    }

    if !dismissed.is_empty() {
        let lines: Vec<String> = dismissed
            .iter()
            .map(|l| match l.dismiss_reason.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                Some(reason) => format!("- [{}] {}（驳回原因：{}）", l.topic, l.title, reason),
                None => format!("- [{}] {}（已被主人驳回）", l.topic, l.title),
            })
            .collect();
        sections.push(format!(
            "## 最近被驳回的经验（最多 15 条，严禁重复添加同类方向）\n{}",
            lines.join("\n")
        ));
    }

    sections.push(format!(
        "## 自主学习任务「{routine_name}」（{STUDY_MARKER}）\n\
         {routine_prompt}\n\
         \n\
         要求：\n\
         1. 这是一次无人值守的只读调研与经验沉淀：仅使用只读联网/文件工具（WebSearch、WebFetch、Read、Grep、Glob）查证资料，不得修改任何文件；后台巡查/整理任务中不要调用 offdesk consult。\n\
         2. 审慎评估来源质量：优先官方文档、一手变更日志、权威技术资料或本地代码事实；剔除营销软文、无依据传闻、与已有经验重复的内容，以及上述已被驳回的方向。\n\
         3. 提炼真正对后续工作有长期复利价值的经验，最多输出 {MAX_LESSONS_PER_RUN} 条；如果本次没有值得沉淀的新收获，请返回空数组 `\"lessons\": []`。\n\
         4. 若某条新经验直接修正或替代上方某条已有生效经验，可在 `supersedes_id` 填写其短 ID（如 `a1b2c3d4`），否则填 `null`。\n\
         5. 最终只输出一个 JSON 对象（无需额外解释），格式如下：\n\
         {{\"brief\":\"2-4句简明学习汇报\",\"lessons\":[{{\"topic\":\"主题\",\"title\":\"简明标题\",\"summary\":\"可复用的具体要点与适用边界\",\"source_kind\":\"web\",\"source_url\":\"https://...\",\"source_title\":\"来源标题\",\"confidence\":0.65,\"supersedes_id\":null}}]}}",
        routine_name = routine.name,
        routine_prompt = routine.prompt,
    ));

    Ok(sections.join("\n\n"))
}

struct ParsedStudyAnswer {
    brief: String,
    lessons: Vec<Value>,
}

/// Extract the first JSON object in `output` containing a `"lessons"` array or a `"brief"` string.
fn parse_study_answer(output: &str) -> Result<ParsedStudyAnswer, String> {
    for (start, _) in output.match_indices('{') {
        let mut stream = serde_json::Deserializer::from_str(&output[start..]).into_iter::<Value>();
        if let Some(Ok(Value::Object(mut obj))) = stream.next() {
            let has_lessons_array = matches!(obj.get("lessons"), Some(Value::Array(_)));
            let has_brief_string = matches!(obj.get("brief"), Some(Value::String(_)));
            let lessons_absent_or_null = matches!(obj.get("lessons"), None | Some(Value::Null));

            if has_lessons_array || (has_brief_string && lessons_absent_or_null) {
                let brief = obj
                    .remove("brief")
                    .and_then(|v| v.as_str().map(str::to_string))
                    .unwrap_or_default();
                let lessons = match obj.remove("lessons") {
                    Some(Value::Array(items)) => items,
                    _ => Vec::new(),
                };
                return Ok(ParsedStudyAnswer { brief, lessons });
            }
        }
    }
    Err("学习结果中没有包含 `lessons` 或 `brief` 字段的有效 JSON 对象，未写入任何经验".into())
}

fn str_field<'a>(obj: &'a Value, key: &str) -> Option<&'a str> {
    obj.get(key).and_then(Value::as_str)
}

/// Resolve an exact or unique prefix lesson ID belonging to `bot_id`.
fn resolve_supersedes_id(conn: &Connection, bot_id: &str, raw: &str) -> Result<String, String> {
    let needle = raw.trim();
    if needle.is_empty() {
        return Err("supersedes_id 不能为空".into());
    }
    if let Some(exact) = conn
        .query_row(
            "SELECT id FROM bot_lessons WHERE bot_id = ?1 AND id = ?2",
            params![bot_id, needle],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
    {
        return Ok(exact);
    }
    let mut stmt = conn
        .prepare("SELECT id FROM bot_lessons WHERE bot_id = ?1")
        .map_err(|e| e.to_string())?;
    let all_ids: Vec<String> = stmt
        .query_map(params![bot_id], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;

    let matches: Vec<String> = all_ids
        .into_iter()
        .filter(|id| id.starts_with(needle))
        .collect();
    match matches.len() {
        1 => Ok(matches.into_iter().next().unwrap()),
        0 => Err(format!("找不到要替换的经验 id `{needle}`")),
        n => Err(format!("supersedes_id 前缀 `{needle}` 匹配到 {n} 条经验，不够唯一")),
    }
}

/// Parse the model's study answer and persist up to `MAX_LESSONS_PER_RUN` lessons via
/// `bot_learning::create_lesson`. Invalid individual items are skipped and reported without
/// failing valid items in the same batch.
pub fn apply_answer(
    conn: &Connection,
    bot: &TerminalBotRow,
    output: &str,
) -> Result<String, String> {
    let parsed = parse_study_answer(output)?;
    let actor = Actor::Bot(bot.id.clone());

    let mut added = 0usize;
    let mut updated = 0usize;
    let mut ignored = 0usize;
    let mut detail_lines: Vec<String> = Vec::new();

    for item in parsed.lessons.iter().take(MAX_LESSONS_PER_RUN) {
        if !item.is_object() {
            ignored += 1;
            detail_lines.push("✗ 忽略：条目不是 JSON 对象".to_string());
            continue;
        }
        let topic = str_field(item, "topic").unwrap_or("");
        let title = str_field(item, "title").unwrap_or("");
        let summary = str_field(item, "summary").unwrap_or("");
        let source_url = str_field(item, "source_url")
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let source_title = str_field(item, "source_title")
            .map(str::trim)
            .filter(|s| !s.is_empty());
        // Study runs browse untrusted web/external sources: lock provenance to `"study"`
        // regardless of what the model emits so study proposals ALWAYS land as `pending`
        // owner review items with explicit provenance (`source_kind = "study"` + URL/title).
        let source_kind = Some("study");
        let confidence = item.get("confidence").and_then(Value::as_f64);
        let raw_supersedes = str_field(item, "supersedes_id")
            .map(str::trim)
            .filter(|s| !s.is_empty());

        let label = if !title.trim().is_empty() {
            title.trim()
        } else if !topic.trim().is_empty() {
            topic.trim()
        } else {
            "(无标题)"
        };

        let resolved_supersedes = match raw_supersedes {
            Some(raw) => match resolve_supersedes_id(conn, &bot.id, raw) {
                Ok(id) => Some(id),
                Err(reason) => {
                    ignored += 1;
                    detail_lines.push(format!("✗ 忽略「{label}」：{reason}"));
                    continue;
                }
            },
            None => None,
        };

        let input = NewLesson {
            topic,
            title,
            summary,
            source_kind,
            source_url,
            source_title,
            confidence,
            supersedes_id: resolved_supersedes.as_deref(),
        };

        match bot_learning::create_lesson(conn, &bot.user_id, &actor, &bot.id, &input) {
            Ok(lesson) => {
                if resolved_supersedes.is_some() {
                    updated += 1;
                    detail_lines.push(format!(
                        "✓ [{}] {}（待审核，拟更新旧经验）",
                        lesson.topic, lesson.title
                    ));
                } else {
                    added += 1;
                    detail_lines.push(format!("✓ [{}] {}（待审核）", lesson.topic, lesson.title));
                }
            }
            Err(err) => {
                ignored += 1;
                detail_lines.push(format!("✗ 忽略「{label}」：{err}"));
            }
        }
    }

    if parsed.lessons.len() > MAX_LESSONS_PER_RUN {
        let overflow = parsed.lessons.len() - MAX_LESSONS_PER_RUN;
        ignored += overflow;
        detail_lines.push(format!(
            "✗ 忽略 {overflow} 条：超出单次上限（最多 {MAX_LESSONS_PER_RUN} 条）"
        ));
    }

    let mut out: Vec<String> = Vec::new();
    out.push(format!(
        "自主学习完成：新增 {added} 条待审核经验（拟更新 {updated} 条，忽略 {ignored} 条）"
    ));
    let brief = clean_text(&parsed.brief, true);
    if !brief.is_empty() {
        out.push(brief);
    }
    out.extend(detail_lines);
    Ok(out.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::bot_learning::{
        approve_lesson, create_lesson, dismiss_lesson, get_lesson, list_lessons, LessonFilter,
    };
    use crate::db::bot_routines::{create_routine, RoutineInput};
    use crate::db::terminal_bots::tests::{add_terminal, test_conn};
    use crate::db::terminal_bots::{adopt_terminal, AdoptRequest};

    fn setup() -> (Connection, TerminalBotRow, RoutineRow) {
        let conn = test_conn();
        add_terminal(&conn, "t1", "m1");
        let bot = adopt_terminal(
            &conn,
            "u1",
            &AdoptRequest {
                terminal_id: "t1",
                name: "Scholar",
                role: Some("Backend researcher"),
                handle: None,
                space_id: None,
                is_manager: false,
            },
        )
        .unwrap();
        let routine = create_routine(
            &conn,
            "u1",
            &Actor::Owner,
            &bot.id,
            &RoutineInput {
                name: "SQLite 每日研读".into(),
                kind: "study".into(),
                schedule_kind: "daily".into(),
                at: Some("08:00".into()),
                prompt: "关注 SQLite 与 Rust 并发最佳实践".into(),
                ..Default::default()
            },
        )
        .unwrap();
        (conn, bot, routine)
    }

    #[test]
    fn study_prompt_includes_dossier_active_lessons_and_dismissed_reasons() {
        let (conn, bot, routine) = setup();
        let active = create_lesson(
            &conn,
            "u1",
            &Actor::Owner,
            &bot.id,
            &NewLesson {
                topic: "sqlite",
                title: "Use WAL mode",
                summary: "Improves read/write concurrency",
                source_kind: Some("owner"),
                source_url: Some("https://sqlite.org/wal.html"),
                source_title: Some("SQLite WAL"),
                confidence: Some(0.7),
                supersedes_id: None,
            },
        )
        .unwrap();
        let rejected = create_lesson(
            &conn,
            "u1",
            &Actor::Bot(bot.id.clone()),
            &bot.id,
            &NewLesson {
                topic: "rumor",
                title: "Disable fsync everywhere",
                summary: "Makes writes faster",
                source_kind: Some("web"),
                source_url: None,
                source_title: None,
                confidence: Some(0.5),
                supersedes_id: None,
            },
        )
        .unwrap();
        assert_eq!(rejected.status, "pending");
        dismiss_lesson(
            &conn,
            "u1",
            &Actor::Owner,
            &bot.id,
            &rejected.id,
            Some("会造成断电数据损坏，不适用于生产"),
        )
        .unwrap();

        let prompt = study_prompt(&conn, &bot, &routine).unwrap();
        assert!(prompt.contains(STUDY_MARKER), "{prompt}");
        assert!(prompt.contains("Scholar"), "{prompt}");
        assert!(prompt.contains("SQLite 每日研读"), "{prompt}");
        assert!(prompt.contains("关注 SQLite 与 Rust 并发最佳实践"), "{prompt}");
        assert!(prompt.contains(short_id(&active.id)), "{prompt}");
        assert!(prompt.contains("Use WAL mode"), "{prompt}");
        assert!(prompt.contains("Disable fsync everywhere"), "{prompt}");
        assert!(prompt.contains("会造成断电数据损坏，不适用于生产"), "{prompt}");
    }

    #[test]
    fn apply_answer_extracts_fenced_json_and_lands_pending_review_proposals_with_study_provenance() {
        let (conn, bot, _) = setup();
        let output = r#"调研完成，以下是整理后的结果：
```json
{
  "brief": "调研了 SQLite WAL checkpoint 策略与 Axum 0.8 路由变化。",
  "lessons": [
    {
      "topic": "sqlite",
      "title": "定期执行 WAL checkpoint",
      "summary": "高写入负载下建议监控 wal 文件大小并触发 PASSIVE checkpoint，避免 sk-abcdefghijklmnop1234 泄露",
      "source_kind": "web",
      "source_url": "https://sqlite.org/wal.html",
      "source_title": "SQLite WAL Docs",
      "confidence": 0.75,
      "supersedes_id": null
    }
  ]
}
```"#;
        let summary = apply_answer(&conn, &bot, output).unwrap();
        assert!(
            summary.contains("自主学习完成：新增 1 条待审核经验（拟更新 0 条，忽略 0 条）"),
            "{summary}"
        );
        assert!(summary.contains("调研了 SQLite WAL checkpoint 策略"), "{summary}");
        assert!(summary.contains("✓ [sqlite] 定期执行 WAL checkpoint（待审核）"), "{summary}");

        // Must NOT land straight into active lessons!
        let active = list_lessons(&conn, "u1", &Actor::Owner, &bot.id, &LessonFilter::default()).unwrap();
        assert!(active.lessons.is_empty());
        assert_eq!(active.counts.pending, 1);
        assert_eq!(active.counts.active, 0);

        let pending = list_lessons(
            &conn,
            "u1",
            &Actor::Owner,
            &bot.id,
            &LessonFilter { status: Some("pending"), ..Default::default() },
        )
        .unwrap();
        assert_eq!(pending.lessons.len(), 1);
        assert_eq!(pending.lessons[0].status, "pending");
        assert_eq!(pending.lessons[0].source_kind, "study");
        assert_eq!(pending.lessons[0].source_url.as_deref(), Some("https://sqlite.org/wal.html"));
        assert!(pending.lessons[0].summary.contains("[redacted]"), "{}", pending.lessons[0].summary);

        // Once owner explicitly approves, it becomes active.
        let approved = approve_lesson(&conn, "u1", &Actor::Owner, &bot.id, &pending.lessons[0].id).unwrap();
        assert_eq!(approved.status, "active");
    }

    #[test]
    fn supersedes_id_prefix_resolution_stays_pending_until_owner_approves() {
        let (conn, bot, _) = setup();
        let old = create_lesson(
            &conn,
            "u1",
            &Actor::Owner,
            &bot.id,
            &NewLesson {
                topic: "rust",
                title: "旧版 tokio 写法",
                summary: "old summary",
                source_kind: Some("owner"),
                source_url: None,
                source_title: None,
                confidence: Some(0.5),
                supersedes_id: None,
            },
        )
        .unwrap();
        let prefix = short_id(&old.id);
        let output = format!(
            "{{\"brief\":\"更新了旧经验\",\"lessons\":[{{\"topic\":\"rust\",\"title\":\"新版 tokio 写法\",\"summary\":\"new summary\",\"source_kind\":\"web\",\"source_url\":\"https://tokio.rs\",\"confidence\":0.8,\"supersedes_id\":\"{prefix}\"}}]}}"
        );
        let summary = apply_answer(&conn, &bot, &output).unwrap();
        assert!(summary.contains("新增 0 条待审核经验（拟更新 1 条，忽略 0 条）"), "{summary}");
        assert!(summary.contains("✓ [rust] 新版 tokio 写法（待审核，拟更新旧经验）"), "{summary}");

        // Before owner approval, old lesson stays active and new lesson is pending!
        let old_before_approve = get_lesson(&conn, "u1", &Actor::Owner, &bot.id, &old.id).unwrap();
        assert_eq!(old_before_approve.lesson.status, "active");
        assert!(old_before_approve.lesson.superseded_by.is_none());

        let pending = list_lessons(
            &conn,
            "u1",
            &Actor::Owner,
            &bot.id,
            &LessonFilter { status: Some("pending"), ..Default::default() },
        )
        .unwrap();
        assert_eq!(pending.lessons.len(), 1);
        assert_eq!(pending.lessons[0].source_kind, "study");
        assert_eq!(pending.lessons[0].pending_supersedes_id.as_deref(), Some(old.id.as_str()));

        // Owner approves -> new becomes active and old is superseded atomically.
        let approved = approve_lesson(&conn, "u1", &Actor::Owner, &bot.id, &pending.lessons[0].id).unwrap();
        assert_eq!(approved.status, "active");

        let old_after = get_lesson(&conn, "u1", &Actor::Owner, &bot.id, &old.id).unwrap();
        assert_eq!(old_after.lesson.status, "superseded");
        assert_eq!(old_after.lesson.superseded_by.as_deref(), Some(approved.id.as_str()));

        let active = list_lessons(&conn, "u1", &Actor::Owner, &bot.id, &LessonFilter::default()).unwrap();
        assert_eq!(active.lessons.len(), 1);
        assert_eq!(active.lessons[0].title, "新版 tokio 写法");
    }

    #[test]
    fn enforces_max_five_lessons_per_run() {
        let (conn, bot, _) = setup();
        let items: Vec<Value> = (1..=7)
            .map(|i| {
                serde_json::json!({
                    "topic": "topic",
                    "title": format!("Lesson {i}"),
                    "summary": format!("Summary {i}"),
                    "source_kind": "study",
                    "confidence": 0.6
                })
            })
            .collect();
        let output = serde_json::json!({ "brief": "收获颇丰", "lessons": items }).to_string();
        let summary = apply_answer(&conn, &bot, &output).unwrap();
        assert!(summary.contains("新增 5 条待审核经验（拟更新 0 条，忽略 2 条）"), "{summary}");
        assert!(summary.contains("超出单次上限"), "{summary}");

        let pending = list_lessons(
            &conn,
            "u1",
            &Actor::Owner,
            &bot.id,
            &LessonFilter { status: Some("pending"), ..Default::default() },
        )
        .unwrap();
        assert_eq!(pending.lessons.len(), MAX_LESSONS_PER_RUN);
    }

    #[test]
    fn invalid_url_is_rejected_without_failing_valid_items() {
        let (conn, bot, _) = setup();
        let output = serde_json::json!({
            "brief": "部分有效",
            "lessons": [
                {
                    "topic": "sec",
                    "title": "Bad URL item",
                    "summary": "Should be ignored",
                    "source_kind": "web",
                    "source_url": "javascript:alert(1)",
                    "confidence": 0.6
                },
                {
                    "topic": "sec",
                    "title": "Good URL item",
                    "summary": "Should be saved",
                    "source_kind": "web",
                    "source_url": "https://owasp.org",
                    "confidence": 0.7
                }
            ]
        })
        .to_string();

        let summary = apply_answer(&conn, &bot, &output).unwrap();
        assert!(summary.contains("新增 1 条待审核经验（拟更新 0 条，忽略 1 条）"), "{summary}");
        assert!(summary.contains("✗ 忽略「Bad URL item」"), "{summary}");
        assert!(summary.contains("✓ [sec] Good URL item（待审核）"), "{summary}");

        let pending = list_lessons(
            &conn,
            "u1",
            &Actor::Owner,
            &bot.id,
            &LessonFilter { status: Some("pending"), ..Default::default() },
        )
        .unwrap();
        assert_eq!(pending.lessons.len(), 1);
        assert_eq!(pending.lessons[0].title, "Good URL item");
        assert_eq!(pending.lessons[0].status, "pending");
        assert_eq!(pending.lessons[0].source_kind, "study");
    }

    #[test]
    fn empty_lessons_succeeds_with_brief_and_malformed_output_fails() {
        let (conn, bot, _) = setup();
        let output = r#"{"brief":"今日检查了官方文档，暂无重要新变更。","lessons":[]}"#;
        let summary = apply_answer(&conn, &bot, output).unwrap();
        assert_eq!(
            summary,
            "自主学习完成：新增 0 条待审核经验（拟更新 0 条，忽略 0 条）\n今日检查了官方文档，暂无重要新变更。"
        );

        let brief_only = r#"{"brief":"无新收获"}"#;
        let summary2 = apply_answer(&conn, &bot, brief_only).unwrap();
        assert!(
            summary2.contains("新增 0 条待审核经验") && summary2.contains("无新收获"),
            "{summary2}"
        );

        for bad in ["", "no json here", "{}", "{\"lessons\":\"bad\"}"] {
            assert!(apply_answer(&conn, &bot, bad).is_err(), "{bad}");
        }
    }
}
