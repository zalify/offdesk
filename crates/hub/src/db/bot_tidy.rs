//! Nightly memory tidy: the prompt a headless, tool-less Claude gets, and how the hub applies
//! its answer.
//!
//! The model replies with one JSON object, `{"ops": [...]}`, of `merge`, `rewrite` and
//! `forget` operations on memory ids. The hub never trusts it: the first parsable object with
//! an `ops` array is taken, every id is checked against this Bot's non-forgotten memories,
//! owner-authored (`source == "owner"`) and pinned (`pinned == true`) memories are strictly
//! protected (never offered in the prompt and rejected in `apply_op`), and an op that names an
//! unknown id, reuses an id an earlier op already changed, or fails the usual memory validation
//! (length, redaction) is rejected and recorded, the rest is applied in one transaction.
//! Nothing is deleted or overwritten in place: merge and rewrite both insert a new `source =
//! 'tidy'` memory and soft-forget the original(s) with `superseded_by = new_id` so the owner
//! can undo any change verbatim; forget is the same soft forget the owner can undo.
//! The dossier version is bumped once when anything changed.

use std::collections::{BTreeMap, HashMap, HashSet};

use rusqlite::{params, Connection};
use serde_json::Value;

use super::bot_dossier::{
    bump_bot_silent, bump_scope_silent, clean_field, memories_of, MemoryRow, MAX_MEMORY_TEXT,
    MAX_MEMORY_TOPIC,
};
use super::bot_memory_search;
use super::now_ms;
use super::terminal_bots::TerminalBotRow;

/// The prompt carries this word, so a stand-in model (the e2e fake) can tell a tidy from a patrol.
pub const TIDY_MARKER: &str = "OFFDESK-TIDY-OPS";
/// Memories offered to one tidy run (newest updates first).
pub const MAX_TIDY_MEMORIES: usize = 200;

/// The prompt for a tidy run, partitioned by scope so memories from different customers
/// are never mixed, or `None` when the Bot has no eligible memory to tidy.
/// Pinned and owner-authored memories are strictly protected and never offered.
pub fn tidy_prompt(conn: &Connection, bot: &TerminalBotRow) -> rusqlite::Result<Option<String>> {
    let memories: Vec<MemoryRow> = memories_of(conn, &bot.id, false, None)?
        .into_iter()
        .filter(|m| !m.pinned && m.source != "owner")
        .collect();
    if memories.is_empty() {
        return Ok(None);
    }
    let mut by_scope: BTreeMap<Option<String>, Vec<&MemoryRow>> = BTreeMap::new();
    for m in memories.iter().take(MAX_TIDY_MEMORIES) {
        by_scope.entry(m.scope_key.clone()).or_default().push(m);
    }
    let mut sections: Vec<String> = Vec::new();
    for (scope_key, group) in by_scope {
        let scope_tag = scope_key.as_deref().unwrap_or("global");
        let header = match scope_key.as_deref() {
            Some(sk) => format!("### 作用域：{sk}"),
            None => "### 作用域：global（Bot 通用记忆）".to_string(),
        };
        let lines: Vec<String> = group
            .iter()
            .map(|m| {
                serde_json::json!({
                    "id": m.id,
                    "scope": scope_tag,
                    "topic": m.topic,
                    "text": m.text
                })
                .to_string()
            })
            .collect();
        sections.push(format!("{header}\n{}", lines.join("\n")));
    }
    Ok(Some(format!(
        "你在整理 Bot「{name}」的长期记忆（{TIDY_MARKER}）。下面是它按作用域分区后的全部记忆，每行一个 JSON 对象。\n\
         \n\
         目标：合并重复或高度相似的条目，改写含糊、过期或冗长的措辞，遗忘已经没有价值的条目。\
         进度流水（合并或上线了什么、草稿存在哪、在等谁）属于任务，不属于记忆：把里面长期有用的事实并入按内容命名的主题，其余遗忘。\
         严禁跨作用域合并：merge 的所有 id 必须属于同一个 scope（不同客户或客户与 global 绝对不能合并）。\
         拿不准就不动，宁少勿多；不要编造记忆里没有的信息。\
         后台巡查/整理任务中不要调用 offdesk consult。\n\
         \n\
         只回复一个 JSON 对象，不要任何解释，不要 Markdown 代码块。格式：\n\
         {{\"ops\":[\n\
         {{\"op\":\"merge\",\"ids\":[\"<id1>\",\"<id2>\"],\"topic\":\"合并后的主题\",\"text\":\"合并后的内容\"}},\n\
         {{\"op\":\"rewrite\",\"id\":\"<id>\",\"text\":\"改写后的内容\"}},\n\
         {{\"op\":\"forget\",\"id\":\"<id>\"}}\n\
         ]}}\n\
         没有要改动的就回复 {{\"ops\":[]}}。id 必须来自下面的列表，merge 至少两个不同且同 scope 的 id。\n\
         \n\
         记忆：\n{list}",
        name = bot.name,
        list = sections.join("\n\n"),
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
    let mut touched_global = false;
    let mut touched_scopes: HashSet<String> = HashSet::new();
    let mut lines: Vec<String> = Vec::new();
    let (mut merged, mut rewritten, mut forgotten, mut rejected) = (0, 0, 0, 0);

    for op in &ops {
        let kind = str_field(op, "op").unwrap_or("?");
        let outcome = apply_op(&tx, bot, &known, &mut touched, op, now).map_err(|e| e.to_string());
        match outcome {
            Ok((Applied::Merge(n, topic), scope)) => {
                merged += 1;
                match scope {
                    Some(sk) => { touched_scopes.insert(sk); }
                    None => { touched_global = true; }
                }
                lines.push(format!("✓ 合并 {n} 条 → 「{topic}」"));
            }
            Ok((Applied::Rewrite(topic), scope)) => {
                rewritten += 1;
                match scope {
                    Some(sk) => { touched_scopes.insert(sk); }
                    None => { touched_global = true; }
                }
                lines.push(format!("✓ 改写「{topic}」"));
            }
            Ok((Applied::Forget(topic), scope)) => {
                forgotten += 1;
                match scope {
                    Some(sk) => { touched_scopes.insert(sk); }
                    None => { touched_global = true; }
                }
                lines.push(format!("✓ 遗忘「{topic}」"));
            }
            Err(reason) => {
                rejected += 1;
                lines.push(format!("✗ 拒绝 {kind}：{reason}"));
            }
        }
    }
    if touched_global {
        bump_bot_silent(&tx, &bot.id).map_err(|e| e.to_string())?;
    }
    let mut sorted_scopes: Vec<String> = touched_scopes.into_iter().collect();
    sorted_scopes.sort();
    for sk in sorted_scopes {
        bump_scope_silent(&tx, &bot.id, &sk).map_err(|e| e.to_string())?;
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
/// Returns `(Applied, scope_key)` so the caller bumps only the scopes actually modified.
fn apply_op(
    tx: &Connection,
    bot: &TerminalBotRow,
    known: &HashMap<String, MemoryRow>,
    touched: &mut HashSet<String>,
    op: &Value,
    now: i64,
) -> Result<(Applied, Option<String>), String> {
    // An id must be one of this Bot's live, unprotected memories that no earlier op already changed.
    let check = |id: &str, touched: &HashSet<String>| -> Result<(), String> {
        let Some(m) = known.get(id) else {
            return Err(format!("未知的记忆 id {id}"));
        };
        if m.pinned || m.source == "owner" {
            return Err(format!(
                "记忆 {id} 为主人记忆或已置顶记忆，受保护禁止自动整理"
            ));
        }
        if touched.contains(id) {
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
            // Reject cross-scope merges strictly.
            let target_scope = known[ids[0]].scope_key.clone();
            if ids.iter().any(|id| known[*id].scope_key != target_scope) {
                return Err("禁止跨作用域合并（merge 的所有记忆必须属于同一作用域）".into());
            }
            let topic = clean_field("topic", str_field(op, "topic").unwrap_or(""), false, MAX_MEMORY_TOPIC, true)
                .map_err(|e| e.to_string())?;
            let text = text_of(op)?;
            let new_id = uuid::Uuid::new_v4().to_string();
            tx.execute(
                "INSERT INTO bot_memories (id, user_id, bot_id, topic, text, created_at, updated_at, scope_key, source)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7, 'tidy')",
                params![new_id, bot.user_id, bot.id, topic, text, now, target_scope],
            )
            .map_err(|e| e.to_string())?;
            bot_memory_search::index_memory(tx, &new_id, &topic, &text).map_err(|e| e.to_string())?;
            for id in &ids {
                tx.execute(
                    "UPDATE bot_memories SET forgotten_at = ?1, superseded_by = ?2 WHERE id = ?3",
                    params![now, new_id, id],
                )
                .map_err(|e| e.to_string())?;
                bot_memory_search::remove_memory_index(tx, id).map_err(|e| e.to_string())?;
                touched.insert((*id).to_string());
            }
            Ok((Applied::Merge(ids.len(), topic), target_scope))
        }
        Some("rewrite") => {
            let id = str_field(op, "id").ok_or("rewrite 需要 id")?;
            check(id, touched)?;
            let text = text_of(op)?;
            let orig = &known[id];
            let new_id = uuid::Uuid::new_v4().to_string();
            tx.execute(
                "INSERT INTO bot_memories
                    (id, user_id, bot_id, topic, text, created_at, updated_at,
                     scope_key, kind, valid_until, source, pinned)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7, ?8, ?9, 'tidy', 0)",
                params![
                    new_id,
                    bot.user_id,
                    bot.id,
                    orig.topic,
                    text,
                    now,
                    orig.scope_key,
                    orig.kind,
                    orig.valid_until,
                ],
            )
            .map_err(|e| e.to_string())?;
            bot_memory_search::index_memory(tx, &new_id, &orig.topic, &text).map_err(|e| e.to_string())?;
            tx.execute(
                "UPDATE bot_memories SET forgotten_at = ?1, superseded_by = ?2 WHERE id = ?3",
                params![now, new_id, id],
            )
            .map_err(|e| e.to_string())?;
            bot_memory_search::remove_memory_index(tx, id).map_err(|e| e.to_string())?;
            touched.insert(id.to_string());
            Ok((Applied::Rewrite(orig.topic.clone()), orig.scope_key.clone()))
        }
        Some("forget") => {
            let id = str_field(op, "id").ok_or("forget 需要 id")?;
            check(id, touched)?;
            let orig = &known[id];
            tx.execute("UPDATE bot_memories SET forgotten_at = ?1 WHERE id = ?2", params![now, id])
                .map_err(|e| e.to_string())?;
            bot_memory_search::remove_memory_index(tx, id).map_err(|e| e.to_string())?;
            touched.insert(id.to_string());
            Ok((Applied::Forget(orig.topic.clone()), orig.scope_key.clone()))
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
        add_memory(conn, "u1", &Actor::Bot(bot.id.clone()), &bot.id, topic, text).unwrap().id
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
        assert_ne!(now[0].id, a, "rewrite creates a new memory row instead of mutating in place");
        assert_eq!((now[0].topic.as_str(), now[0].text.as_str(), now[0].source.as_str()), ("deploy", "new wording", "tidy"));
        assert!(!now[0].pinned);

        // Original rewritten row is soft-forgotten with superseded_by pointing to the new row,
        // and restoring it recovers the original text verbatim.
        let all = list_memories(&conn, "u1", &Actor::Owner, &bot.id, true, None).unwrap();
        let orig = all.iter().find(|m| m.id == a).unwrap();
        assert!(orig.forgotten_at.is_some());
        assert_eq!(orig.superseded_by.as_deref(), Some(now[0].id.as_str()));
        assert_eq!(orig.text, "old wording");

        let restored_a = restore_memory(&conn, "u1", &Actor::Owner, &bot.id, &a).unwrap();
        assert!(restored_a.forgotten_at.is_none());
        assert_eq!(restored_a.text, "old wording");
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
        assert_ne!(now[0].id, c);
        assert_eq!((now[0].topic.as_str(), now[0].text.as_str(), now[0].source.as_str()), ("c", "gamma two", "tidy"));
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
        let rewritten = live(&conn, &bot).into_iter().find(|m| m.topic == "a").unwrap();
        assert_ne!(rewritten.id, a);
        assert_eq!(rewritten.source, "tidy");
        assert!(!rewritten.text.contains("abcdefghijklmnopqrstuvwxyz0123456789"), "{}", rewritten.text);
        assert_eq!(live(&conn, &bot).into_iter().find(|m| m.id == b).unwrap().text, "beta");
    }

    #[test]
    fn tidy_partitions_by_scope_and_rejects_cross_scope_merges() {
        use crate::db::bot_dossier::{
            add_memory_v2, bind_session_scope, build_dossier_for_terminal, create_scope,
            AddMemoryOptions,
        };
        use crate::db::terminal_bots::attach_session;

        let (conn, bot) = setup();
        add_terminal(&conn, "t-alex", "m1");
        add_terminal(&conn, "t-danny", "m1");
        attach_session(&conn, "u1", &bot.id, "t-alex", None).unwrap();
        attach_session(&conn, "u1", &bot.id, "t-danny", None).unwrap();
        create_scope(&conn, "u1", &Actor::Owner, &bot.id, "Alex", &[]).unwrap();
        create_scope(&conn, "u1", &Actor::Owner, &bot.id, "Danny", &[]).unwrap();
        bind_session_scope(&conn, "u1", &Actor::Owner, &bot.id, None, "t-alex", Some("c:alex"), None).unwrap();
        bind_session_scope(&conn, "u1", &Actor::Owner, &bot.id, None, "t-danny", Some("c:danny"), None).unwrap();

        let bot_actor = Actor::Bot(bot.id.clone());
        let g1 = mem(&conn, &bot, "policy", "standard FOB terms");
        let a1 = add_memory_v2(
            &conn,
            "u1",
            &bot_actor,
            &bot.id,
            None,
            "quote",
            "Alex quote 10 USD",
            &AddMemoryOptions { scope_key: Some("c:alex"), ..Default::default() },
        )
        .unwrap()
        .id;
        let a2 = add_memory_v2(
            &conn,
            "u1",
            &bot_actor,
            &bot.id,
            None,
            "quote",
            "Alex quote includes 13% VAT",
            &AddMemoryOptions { scope_key: Some("c:alex"), ..Default::default() },
        )
        .unwrap()
        .id;
        let d1 = add_memory_v2(
            &conn,
            "u1",
            &bot_actor,
            &bot.id,
            None,
            "quote",
            "Danny prefers sea freight",
            &AddMemoryOptions { scope_key: Some("c:danny"), ..Default::default() },
        )
        .unwrap()
        .id;

        // Prompt partitions clearly by scope and warns against cross-scope merge.
        let prompt = tidy_prompt(&conn, &bot).unwrap().unwrap();
        assert!(prompt.contains("### 作用域：global"), "{prompt}");
        assert!(prompt.contains("### 作用域：c:alex"), "{prompt}");
        assert!(prompt.contains("### 作用域：c:danny"), "{prompt}");
        assert!(prompt.contains("严禁跨作用域合并"), "{prompt}");

        let alex_ver_before = build_dossier_for_terminal(&conn, &bot, Some("t-alex")).unwrap().version;
        let danny_ver_before = build_dossier_for_terminal(&conn, &bot, Some("t-danny")).unwrap().version;
        let global_ver_before = version(&conn, &bot);

        // Attempt 2 cross-scope merges (alex+danny, alex+global) and 1 valid same-scope merge (alex+alex).
        let answer = format!(
            "{{\"ops\":[\
              {{\"op\":\"merge\",\"ids\":[\"{a1}\",\"{d1}\"],\"topic\":\"bad\",\"text\":\"leaked\"}},\
              {{\"op\":\"merge\",\"ids\":[\"{a1}\",\"{g1}\"],\"topic\":\"bad2\",\"text\":\"leaked2\"}},\
              {{\"op\":\"merge\",\"ids\":[\"{a1}\",\"{a2}\"],\"topic\":\"quote\",\"text\":\"Alex quote 10 USD incl 13% VAT\"}}\
            ]}}"
        );
        let summary = apply_answer(&conn, &bot, &answer).unwrap();
        assert!(summary.contains("合并 1 · 改写 0 · 遗忘 0 · 拒绝 2"), "{summary}");
        assert!(summary.contains("禁止跨作用域合并"), "{summary}");

        let now = live(&conn, &bot);
        assert_eq!(now.len(), 3, "global g1 + danny d1 + merged alex");
        let merged = now.iter().find(|m| m.text == "Alex quote 10 USD incl 13% VAT").unwrap();
        assert_eq!(merged.scope_key.as_deref(), Some("c:alex"));
        assert_eq!(merged.source, "tidy");

        // Only Alex's effective version bumped; Danny and global stayed untouched!
        assert!(build_dossier_for_terminal(&conn, &bot, Some("t-alex")).unwrap().version > alex_ver_before);
        assert_eq!(build_dossier_for_terminal(&conn, &bot, Some("t-danny")).unwrap().version, danny_ver_before);
        assert_eq!(version(&conn, &bot), global_ver_before);
    }

    #[test]
    fn tidy_bumps_versions_silently_without_queuing_dossier_notices() {
        use crate::db::bot_dossier::{
            add_memory_v2, bind_session_scope, create_scope, notice_status, AddMemoryOptions,
        };
        use crate::db::terminal_bots::attach_session;

        let (conn, bot) = setup();
        add_terminal(&conn, "t-alex", "m1");
        attach_session(&conn, "u1", &bot.id, "t-alex", None).unwrap();
        create_scope(&conn, "u1", &Actor::Owner, &bot.id, "Alex", &[]).unwrap();
        bind_session_scope(&conn, "u1", &Actor::Owner, &bot.id, None, "t-alex", Some("c:alex"), None)
            .unwrap();

        let g1 = mem(&conn, &bot, "policy", "old global policy");
        let a1 = add_memory_v2(
            &conn,
            "u1",
            &Actor::Bot(bot.id.clone()),
            &bot.id,
            None,
            "quote",
            "old alex quote",
            &AddMemoryOptions { scope_key: Some("c:alex"), ..Default::default() },
        )
        .unwrap()
        .id;

        // Clear any notices queued by adoption / manual owner edits above.
        conn.execute("DELETE FROM bot_dossier_notices WHERE bot_id = ?1", params![bot.id]).unwrap();
        assert!(notice_status(&conn, &bot.id).unwrap().is_empty());

        let global_before = version(&conn, &bot);
        let answer = format!(
            "{{\"ops\":[\
              {{\"op\":\"rewrite\",\"id\":\"{g1}\",\"text\":\"new global policy\"}},\
              {{\"op\":\"rewrite\",\"id\":\"{a1}\",\"text\":\"new alex quote\"}}\
            ]}}"
        );
        apply_answer(&conn, &bot, &answer).unwrap();

        assert!(version(&conn, &bot) > global_before, "global version bumped");
        assert!(
            notice_status(&conn, &bot.id).unwrap().is_empty(),
            "background tidy must NEVER queue terminal dossier notices"
        );
    }

    #[test]
    fn owner_and_pinned_memories_are_skipped_by_prompt_and_rejected_by_apply_op() {
        use crate::db::bot_dossier::{add_memory_v2, AddMemoryOptions};

        let (conn, bot) = setup();
        let owner_id = add_memory(&conn, "u1", &Actor::Owner, &bot.id, "rule", "never delete prod").unwrap().id;
        let pinned_bot_id = add_memory_v2(
            &conn,
            "u1",
            &Actor::Bot(bot.id.clone()),
            &bot.id,
            None,
            "pinned",
            "important SLA",
            &AddMemoryOptions { pinned: true, ..Default::default() },
        )
        .unwrap()
        .id;

        // When only owner/pinned memories exist, tidy_prompt returns None.
        assert_eq!(tidy_prompt(&conn, &bot).unwrap(), None);

        // Once an unprotected bot memory is added, ONLY that memory appears in tidy_prompt.
        let normal_id = mem(&conn, &bot, "notes", "can be tidied");
        let prompt = tidy_prompt(&conn, &bot).unwrap().unwrap();
        assert!(prompt.contains(&normal_id), "{prompt}");
        assert!(!prompt.contains(&owner_id), "owner memory must not be offered: {prompt}");
        assert!(!prompt.contains(&pinned_bot_id), "pinned memory must not be offered: {prompt}");

        // Even if the model hallucinates or guesses protected ids, merge/rewrite/forget are all rejected.
        let answer = format!(
            "{{\"ops\":[\
              {{\"op\":\"rewrite\",\"id\":\"{owner_id}\",\"text\":\"tampered\"}},\
              {{\"op\":\"forget\",\"id\":\"{owner_id}\"}},\
              {{\"op\":\"merge\",\"ids\":[\"{owner_id}\",\"{normal_id}\"],\"topic\":\"x\",\"text\":\"merged\"}},\
              {{\"op\":\"rewrite\",\"id\":\"{pinned_bot_id}\",\"text\":\"tampered pinned\"}},\
              {{\"op\":\"forget\",\"id\":\"{pinned_bot_id}\"}},\
              {{\"op\":\"merge\",\"ids\":[\"{pinned_bot_id}\",\"{normal_id}\"],\"topic\":\"x\",\"text\":\"merged2\"}}\
            ]}}"
        );
        let summary = apply_answer(&conn, &bot, &answer).unwrap();
        assert!(summary.contains("合并 0 · 改写 0 · 遗忘 0 · 拒绝 6"), "{summary}");
        assert!(summary.contains("受保护禁止自动整理"), "{summary}");

        // All three memories remain untouched and live.
        let now = live(&conn, &bot);
        assert_eq!(now.len(), 3);
        assert_eq!(now.iter().find(|m| m.id == owner_id).unwrap().text, "never delete prod");
        assert_eq!(now.iter().find(|m| m.id == owner_id).unwrap().source, "owner");
        assert_eq!(now.iter().find(|m| m.id == pinned_bot_id).unwrap().text, "important SLA");
        assert!(now.iter().find(|m| m.id == pinned_bot_id).unwrap().pinned);
        assert_eq!(now.iter().find(|m| m.id == normal_id).unwrap().text, "can be tidied");
    }

    #[test]
    fn rewrite_preserves_metadata_creates_tidy_source_and_allows_verbatim_restore() {
        use crate::db::bot_dossier::{add_memory_v2, create_scope, AddMemoryOptions};

        let (conn, bot) = setup();
        create_scope(&conn, "u1", &Actor::Owner, &bot.id, "Acme", &[]).unwrap();
        let orig_id = add_memory_v2(
            &conn,
            "u1",
            &Actor::Bot(bot.id.clone()),
            &bot.id,
            None,
            "pricing",
            "original verbatim wording",
            &AddMemoryOptions {
                scope_key: Some("c:acme"),
                kind: Some("decision"),
                valid_until: Some(1_900_000_000_000),
                pinned: false,
                ..Default::default()
            },
        )
        .unwrap()
        .id;

        let answer = format!(
            "{{\"ops\":[{{\"op\":\"rewrite\",\"id\":\"{orig_id}\",\"text\":\"concise wording\"}}]}}"
        );
        let summary = apply_answer(&conn, &bot, &answer).unwrap();
        assert!(summary.contains("改写 1 · 遗忘 0 · 拒绝 0"), "{summary}");

        let live_rows = live(&conn, &bot);
        assert_eq!(live_rows.len(), 1);
        let new_row = &live_rows[0];
        assert_ne!(new_row.id, orig_id);
        assert_eq!(new_row.source, "tidy");
        assert_eq!(new_row.scope_key.as_deref(), Some("c:acme"));
        assert_eq!(new_row.topic, "pricing");
        assert_eq!(new_row.kind, "decision");
        assert_eq!(new_row.valid_until, Some(1_900_000_000_000));
        assert!(!new_row.pinned);
        assert_eq!(new_row.text, "concise wording");

        let all = list_memories(&conn, "u1", &Actor::Owner, &bot.id, true, None).unwrap();
        let old_row = all.iter().find(|m| m.id == orig_id).unwrap();
        assert!(old_row.forgotten_at.is_some());
        assert_eq!(old_row.superseded_by.as_deref(), Some(new_row.id.as_str()));
        assert_eq!(old_row.text, "original verbatim wording");

        let restored = restore_memory(&conn, "u1", &Actor::Owner, &bot.id, &orig_id).unwrap();
        assert!(restored.forgotten_at.is_none());
        assert_eq!(restored.text, "original verbatim wording");
    }
}
