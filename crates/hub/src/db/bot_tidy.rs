//! Nightly memory tidy: the prompt a headless, tool-less Claude gets, and how the hub applies
//! its answer.
//!
//! The model replies with one JSON object, `{"ops": [...]}`, of `merge`, `rewrite` and
//! `forget` operations on memory ids. The hub never trusts it: the first parsable object with
//! an `ops` array is taken, every id is checked against this Bot's non-forgotten memories,
//! and an op that names an unknown id, reuses an id an earlier op already changed, or fails
//! the usual memory validation (length, redaction) is rejected and recorded, the rest is
//! applied in one transaction. Nothing is deleted: merge creates a new memory and forgets its
//! sources, forget is the same soft forget the owner can undo, rewrite replaces the text.
//! The dossier version is bumped once when anything changed.

use std::collections::{HashMap, HashSet};

use rusqlite::{params, Connection};
use serde_json::Value;

use super::bot_dossier::{bump_bot, clean_field, memories_of, MemoryRow, MAX_MEMORY_TEXT, MAX_MEMORY_TOPIC};
use super::now_ms;
use super::terminal_bots::TerminalBotRow;

/// The prompt carries this word, so a stand-in model (the e2e fake) can tell a tidy from a patrol.
pub const TIDY_MARKER: &str = "OFFDESK-TIDY-OPS";
/// Memories offered to one tidy run (newest updates first).
pub const MAX_TIDY_MEMORIES: usize = 200;

/// The prompt for a tidy run, or `None` when the Bot has no memory to tidy.
pub fn tidy_prompt(conn: &Connection, bot: &TerminalBotRow) -> rusqlite::Result<Option<String>> {
    let memories = memories_of(conn, &bot.id, false, None)?;
    if memories.is_empty() {
        return Ok(None);
    }
    let list: Vec<String> = memories
        .iter()
        .take(MAX_TIDY_MEMORIES)
        .map(|m| serde_json::json!({ "id": m.id, "topic": m.topic, "text": m.text }).to_string())
        .collect();
    Ok(Some(format!(
        "你在整理 Bot「{name}」的长期记忆（{TIDY_MARKER}）。下面是它现有的全部记忆，每行一个 JSON 对象。\n\
         \n\
         目标：合并重复或高度相似的条目，改写含糊、过期或冗长的措辞，遗忘已经没有价值的条目。\
         进度流水（合并或上线了什么、草稿存在哪、在等谁）属于任务，不属于记忆：把里面长期有用的事实并入按内容命名的主题，其余遗忘。\
         拿不准就不动，宁少勿多；不要编造记忆里没有的信息。\n\
         \n\
         只回复一个 JSON 对象，不要任何解释，不要 Markdown 代码块。格式：\n\
         {{\"ops\":[\n\
         {{\"op\":\"merge\",\"ids\":[\"<id1>\",\"<id2>\"],\"topic\":\"合并后的主题\",\"text\":\"合并后的内容\"}},\n\
         {{\"op\":\"rewrite\",\"id\":\"<id>\",\"text\":\"改写后的内容\"}},\n\
         {{\"op\":\"forget\",\"id\":\"<id>\"}}\n\
         ]}}\n\
         没有要改动的就回复 {{\"ops\":[]}}。id 必须来自下面的列表，merge 至少两个不同的 id。\n\
         \n\
         记忆：\n{list}",
        name = bot.name,
        list = list.join("\n"),
    )))
}

/// The first JSON object in `output` that has an `ops` array.
fn parse_ops(output: &str) -> Result<Vec<Value>, String> {
    for (start, _) in output.match_indices('{') {
        let mut stream = serde_json::Deserializer::from_str(&output[start..]).into_iter::<Value>();
        if let Some(Ok(Value::Object(mut object))) = stream.next() {
            if let Some(Value::Array(ops)) = object.remove("ops") {
                return Ok(ops);
            }
        }
    }
    Err("the answer has no JSON object with an `ops` list, so nothing was changed".into())
}

fn str_field<'a>(op: &'a Value, key: &str) -> Option<&'a str> {
    op.get(key).and_then(Value::as_str)
}

/// Apply the model's answer to a Bot's memory. `Err` is a failed run (nothing changed);
/// `Ok` is the human-readable summary of what was applied and what was rejected.
pub fn apply_answer(conn: &Connection, bot: &TerminalBotRow, output: &str) -> Result<String, String> {
    let ops = parse_ops(output)?;
    let known: HashMap<String, MemoryRow> = memories_of(conn, &bot.id, false, None)
        .map_err(|e| e.to_string())?
        .into_iter()
        .map(|m| (m.id.clone(), m))
        .collect();
    let now = now_ms();
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let mut touched: HashSet<String> = HashSet::new();
    let mut lines: Vec<String> = Vec::new();
    let (mut merged, mut rewritten, mut forgotten, mut rejected) = (0, 0, 0, 0);

    for op in &ops {
        let kind = str_field(op, "op").unwrap_or("?");
        let outcome = apply_op(&tx, bot, &known, &mut touched, op, now).map_err(|e| e.to_string());
        match outcome {
            Ok(Applied::Merge(n, topic)) => {
                merged += 1;
                lines.push(format!("✓ 合并 {n} 条 → 「{topic}」"));
            }
            Ok(Applied::Rewrite(topic)) => {
                rewritten += 1;
                lines.push(format!("✓ 改写「{topic}」"));
            }
            Ok(Applied::Forget(topic)) => {
                forgotten += 1;
                lines.push(format!("✓ 遗忘「{topic}」"));
            }
            Err(reason) => {
                rejected += 1;
                lines.push(format!("✗ 拒绝 {kind}：{reason}"));
            }
        }
    }
    if merged + rewritten + forgotten > 0 {
        bump_bot(&tx, &bot.id).map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())?;

    let head = if ops.is_empty() {
        "整理完成：没有需要改动的记忆".to_string()
    } else {
        format!("整理完成：合并 {merged} · 改写 {rewritten} · 遗忘 {forgotten} · 拒绝 {rejected}")
    };
    Ok(std::iter::once(head).chain(lines).collect::<Vec<_>>().join("\n"))
}

enum Applied {
    Merge(usize, String),
    Rewrite(String),
    Forget(String),
}

/// One op against the memories the run was given. An `Err` is the reason it was rejected.
fn apply_op(
    tx: &Connection,
    bot: &TerminalBotRow,
    known: &HashMap<String, MemoryRow>,
    touched: &mut HashSet<String>,
    op: &Value,
    now: i64,
) -> Result<Applied, String> {
    // An id must be one of this Bot's live memories that no earlier op already changed.
    let check = |id: &str, touched: &HashSet<String>| -> Result<(), String> {
        if !known.contains_key(id) {
            Err(format!("未知的记忆 id {id}"))
        } else if touched.contains(id) {
            Err(format!("记忆 {id} 已被前面的操作改动"))
        } else {
            Ok(())
        }
    };
    let text_of = |op: &Value| -> Result<String, String> {
        clean_field("memory", str_field(op, "text").unwrap_or(""), true, MAX_MEMORY_TEXT, true).map_err(|e| e.to_string())
    };
    match str_field(op, "op") {
        Some("merge") => {
            let ids: Vec<&str> = op
                .get("ids")
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_str).collect())
                .unwrap_or_default();
            let distinct: HashSet<&str> = ids.iter().copied().collect();
            if ids.len() < 2 || distinct.len() != ids.len() {
                return Err("merge 需要至少两个不同的 id".into());
            }
            for id in &ids {
                check(id, touched)?;
            }
            let topic = clean_field("topic", str_field(op, "topic").unwrap_or(""), false, MAX_MEMORY_TOPIC, true)
                .map_err(|e| e.to_string())?;
            let text = text_of(op)?;
            tx.execute(
                "INSERT INTO bot_memories (id, user_id, bot_id, topic, text, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
                params![uuid::Uuid::new_v4().to_string(), bot.user_id, bot.id, topic, text, now],
            )
            .map_err(|e| e.to_string())?;
            for id in &ids {
                tx.execute("UPDATE bot_memories SET forgotten_at = ?1 WHERE id = ?2", params![now, id])
                    .map_err(|e| e.to_string())?;
                touched.insert((*id).to_string());
            }
            Ok(Applied::Merge(ids.len(), topic))
        }
        Some("rewrite") => {
            let id = str_field(op, "id").ok_or("rewrite 需要 id")?;
            check(id, touched)?;
            let text = text_of(op)?;
            tx.execute("UPDATE bot_memories SET text = ?1, updated_at = ?2 WHERE id = ?3", params![text, now, id])
                .map_err(|e| e.to_string())?;
            touched.insert(id.to_string());
            Ok(Applied::Rewrite(known[id].topic.clone()))
        }
        Some("forget") => {
            let id = str_field(op, "id").ok_or("forget 需要 id")?;
            check(id, touched)?;
            tx.execute("UPDATE bot_memories SET forgotten_at = ?1 WHERE id = ?2", params![now, id])
                .map_err(|e| e.to_string())?;
            touched.insert(id.to_string());
            Ok(Applied::Forget(known[id].topic.clone()))
        }
        Some(other) => Err(format!("未知的操作 {other}")),
        None => Err("缺少 op 字段".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::bot_dossier::{add_memory, forget_memory, list_memories, restore_memory};
    use crate::db::terminal_bots::tests::{add_terminal, test_conn};
    use crate::db::terminal_bots::{adopt_terminal, get_bot, Actor, AdoptRequest};

    fn setup() -> (Connection, TerminalBotRow) {
        let conn = test_conn();
        add_terminal(&conn, "t1", "m1");
        let bot = adopt_terminal(
            &conn,
            "u1",
            &AdoptRequest { terminal_id: "t1", name: "Probe", role: None, handle: None, space_id: None, is_manager: false },
        )
        .unwrap();
        (conn, bot)
    }

    fn mem(conn: &Connection, bot: &TerminalBotRow, topic: &str, text: &str) -> String {
        add_memory(conn, "u1", &Actor::Owner, &bot.id, topic, text).unwrap().id
    }

    fn live(conn: &Connection, bot: &TerminalBotRow) -> Vec<MemoryRow> {
        list_memories(conn, "u1", &Actor::Owner, &bot.id, false, None).unwrap()
    }

    fn version(conn: &Connection, bot: &TerminalBotRow) -> i64 {
        get_bot(conn, "u1", &bot.id).unwrap().unwrap().dossier_version
    }

    #[test]
    fn the_prompt_lists_live_memories_as_json_lines_and_skips_forgotten_ones() {
        let (conn, bot) = setup();
        assert_eq!(tidy_prompt(&conn, &bot).unwrap(), None, "no memory, nothing to tidy");
        let a = mem(&conn, &bot, "deploy", "use\nthe NAS");
        let b = mem(&conn, &bot, "style", "tabs");
        forget_memory(&conn, "u1", &Actor::Owner, &bot.id, &b).unwrap();
        let prompt = tidy_prompt(&conn, &bot).unwrap().unwrap();
        assert!(prompt.contains(TIDY_MARKER) && prompt.contains("{\"ops\":[]}"));
        assert!(prompt.contains(&format!("\"id\":\"{a}\"")) && prompt.contains("use\\nthe NAS"));
        assert!(!prompt.contains(&b));
    }

    #[test]
    fn merge_creates_one_memory_and_forgets_the_sources() {
        let (conn, bot) = setup();
        let a = mem(&conn, &bot, "deploy", "use the NAS");
        let b = mem(&conn, &bot, "deploy", "the NAS is nas.chareice.site");
        let keep = mem(&conn, &bot, "style", "tabs");
        let before = version(&conn, &bot);
        let answer = format!(
            "Here you go:\n```json\n{{\"ops\":[{{\"op\":\"merge\",\"ids\":[\"{a}\",\"{b}\"],\"topic\":\"deploy\",\"text\":\"deploy to the NAS (nas.chareice.site)\"}}]}}\n```"
        );
        let summary = apply_answer(&conn, &bot, &answer).unwrap();
        assert!(summary.contains("合并 1 · 改写 0 · 遗忘 0 · 拒绝 0") && summary.contains("✓ 合并 2 条 → 「deploy」"), "{summary}");
        let now = live(&conn, &bot);
        assert_eq!(now.len(), 2);
        assert!(now.iter().any(|m| m.id == keep));
        assert!(now.iter().any(|m| m.text == "deploy to the NAS (nas.chareice.site)"));
        assert_eq!(version(&conn, &bot), before + 1, "one bump for the whole run");
        // The sources are only soft-forgotten: the owner can bring one back.
        let restored = restore_memory(&conn, "u1", &Actor::Owner, &bot.id, &a).unwrap();
        assert!(restored.forgotten_at.is_none());
    }

    #[test]
    fn rewrite_and_forget_apply_and_stay_undoable() {
        let (conn, bot) = setup();
        let a = mem(&conn, &bot, "deploy", "old wording");
        let b = mem(&conn, &bot, "style", "obsolete");
        let answer = format!(
            "{{\"ops\":[{{\"op\":\"rewrite\",\"id\":\"{a}\",\"text\":\"new wording\"}},{{\"op\":\"forget\",\"id\":\"{b}\"}}]}}"
        );
        let summary = apply_answer(&conn, &bot, &answer).unwrap();
        assert!(summary.contains("合并 0 · 改写 1 · 遗忘 1 · 拒绝 0") && summary.contains("✓ 改写「deploy」") && summary.contains("✓ 遗忘「style」"), "{summary}");
        let now = live(&conn, &bot);
        assert_eq!(now.len(), 1);
        assert_eq!((now[0].id.as_str(), now[0].text.as_str()), (a.as_str(), "new wording"));
        assert!(restore_memory(&conn, "u1", &Actor::Owner, &bot.id, &b).unwrap().forgotten_at.is_none());
    }

    #[test]
    fn unknown_forgotten_and_reused_ids_are_rejected_but_the_rest_applies() {
        let (conn, bot) = setup();
        let a = mem(&conn, &bot, "a", "alpha");
        let gone = mem(&conn, &bot, "gone", "was forgotten");
        let c = mem(&conn, &bot, "c", "gamma");
        forget_memory(&conn, "u1", &Actor::Owner, &bot.id, &gone).unwrap();
        let answer = format!(
            "{{\"ops\":[\
              {{\"op\":\"forget\",\"id\":\"nope\"}},\
              {{\"op\":\"rewrite\",\"id\":\"{gone}\",\"text\":\"x\"}},\
              {{\"op\":\"merge\",\"ids\":[\"{a}\",\"nope\"],\"topic\":\"t\",\"text\":\"x\"}},\
              {{\"op\":\"merge\",\"ids\":[\"{a}\"],\"topic\":\"t\",\"text\":\"x\"}},\
              {{\"op\":\"forget\",\"id\":\"{a}\"}},\
              {{\"op\":\"rewrite\",\"id\":\"{a}\",\"text\":\"after forget\"}},\
              {{\"op\":\"explode\"}},\
              {{\"op\":\"rewrite\",\"id\":\"{c}\",\"text\":\"\"}},\
              {{\"op\":\"rewrite\",\"id\":\"{c}\",\"text\":\"gamma two\"}}\
            ]}}"
        );
        let summary = apply_answer(&conn, &bot, &answer).unwrap();
        assert!(summary.contains("合并 0 · 改写 1 · 遗忘 1 · 拒绝 7"), "{summary}");
        assert!(summary.contains("未知的记忆 id nope") && summary.contains("已被前面的操作改动") && summary.contains("未知的操作 explode"), "{summary}");
        let now = live(&conn, &bot);
        assert_eq!(now.len(), 1);
        assert_eq!((now[0].id.as_str(), now[0].text.as_str()), (c.as_str(), "gamma two"));
    }

    #[test]
    fn another_bots_memory_is_unknown_to_this_run() {
        let (conn, bot) = setup();
        add_terminal(&conn, "t2", "m1");
        let other = adopt_terminal(
            &conn,
            "u1",
            &AdoptRequest { terminal_id: "t2", name: "Other", role: None, handle: None, space_id: None, is_manager: false },
        )
        .unwrap();
        let theirs = mem(&conn, &other, "secret", "not yours");
        mem(&conn, &bot, "mine", "mine");
        let summary = apply_answer(&conn, &bot, &format!("{{\"ops\":[{{\"op\":\"forget\",\"id\":\"{theirs}\"}}]}}")).unwrap();
        assert!(summary.contains("拒绝 1") && summary.contains("未知的记忆 id"), "{summary}");
        assert_eq!(live(&conn, &other).len(), 1);
    }

    #[test]
    fn malformed_answers_fail_without_changes() {
        let (conn, bot) = setup();
        mem(&conn, &bot, "a", "alpha");
        let before = version(&conn, &bot);
        for bad in ["", "no json here", "{\"ops\": [", "{\"not_ops\": []}", "{\"ops\": \"forget everything\"}", "[1,2,3]"] {
            let error = apply_answer(&conn, &bot, bad).unwrap_err();
            assert!(error.contains("ops"), "{bad}: {error}");
        }
        assert_eq!(live(&conn, &bot).len(), 1);
        assert_eq!(version(&conn, &bot), before);
    }

    #[test]
    fn the_first_object_with_ops_wins_over_earlier_braces() {
        let (conn, bot) = setup();
        let a = mem(&conn, &bot, "a", "alpha");
        let answer = format!("Note {{this}} first. {{\"ops\":[{{\"op\":\"forget\",\"id\":\"{a}\"}}]}} {{\"ops\":[]}}");
        let summary = apply_answer(&conn, &bot, &answer).unwrap();
        assert!(summary.contains("遗忘 1"), "{summary}");
        assert!(live(&conn, &bot).is_empty());
    }

    #[test]
    fn an_empty_ops_list_changes_nothing_and_does_not_bump_the_version() {
        let (conn, bot) = setup();
        mem(&conn, &bot, "a", "alpha");
        let before = version(&conn, &bot);
        let summary = apply_answer(&conn, &bot, "{\"ops\":[]}").unwrap();
        assert_eq!(summary, "整理完成：没有需要改动的记忆");
        assert_eq!(version(&conn, &bot), before);
    }

    #[test]
    fn written_text_is_redacted_and_validated_like_any_memory() {
        let (conn, bot) = setup();
        let a = mem(&conn, &bot, "a", "alpha");
        let b = mem(&conn, &bot, "b", "beta");
        let long = "z".repeat(MAX_MEMORY_TEXT + 1);
        let answer = format!(
            "{{\"ops\":[\
              {{\"op\":\"rewrite\",\"id\":\"{a}\",\"text\":\"key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 here\"}},\
              {{\"op\":\"rewrite\",\"id\":\"{b}\",\"text\":\"{long}\"}}\
            ]}}"
        );
        let summary = apply_answer(&conn, &bot, &answer).unwrap();
        assert!(summary.contains("改写 1") && summary.contains("拒绝 1"), "{summary}");
        let rewritten = live(&conn, &bot).into_iter().find(|m| m.id == a).unwrap();
        assert!(!rewritten.text.contains("abcdefghijklmnopqrstuvwxyz0123456789"), "{}", rewritten.text);
        assert_eq!(live(&conn, &bot).into_iter().find(|m| m.id == b).unwrap().text, "beta");
    }
}
