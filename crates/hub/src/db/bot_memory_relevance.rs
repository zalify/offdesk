//! Which of a Bot's notes go into the dossier of one conversation.
//!
//! The dossier is injected into every session, so a note has to earn its place: the owner
//! (or the Bot) pinned it, it belongs to the customer scope the conversation is bound to, or
//! it matches what the conversation is about (its task and title). Everything else is only
//! named by topic, and the Bot looks it up with `offdesk memory search`.
//!
//! Matching is word based and deliberately strict: a missed note costs one search, a wrong
//! one costs every session its tokens and may be taken for the current state of things.

use std::collections::{HashMap, HashSet};

use super::bot_dossier::MemoryRow;
use super::bot_memory_search::{extract_identifiers, is_cjk, nfkc_lowercase};

/// Notes picked by matching (pinned and scoped ones don't count).
pub const MAX_RELATED: usize = 8;
/// This many uncommon words in common make a note related.
const MIN_SHARED_WORDS: usize = 3;
/// A word of a note's topic is enough by itself when at most this many notes contain it.
const RARE_WORD_NOTES: usize = 3;

/// English words that say nothing about a subject. Two-letter words are dropped anyway.
const STOP_WORDS: &[&str] = &[
    "add", "all", "and", "are", "bug", "but", "can", "conversation", "fix", "for", "from", "has", "how", "into",
    "new", "not", "now", "off", "the", "them", "this", "that", "use", "via", "was", "why", "with", "you", "your",
];
/// Chinese function characters: a pair containing one is grammar, not a word.
const STOP_CHARS: &str = "的了是在和与或把被让给到从对中这那有没不要也就都个为以及用后前时上下再又可并等";

#[derive(Default)]
struct Words {
    /// Latin words of three letters or more, and pairs of adjacent Chinese characters.
    words: HashSet<String>,
    /// Ticket, order and model numbers such as `off-217`.
    ids: HashSet<String>,
}

fn words_of(text: &str) -> Words {
    // Dates and plain numbers are not subjects.
    let ids: HashSet<String> =
        extract_identifiers(text).into_iter().filter(|id| id.bytes().any(|b| b.is_ascii_alphabetic())).collect();
    let mut words = HashSet::new();
    let normalized = nfkc_lowercase(text);
    for chunk in normalized.split(|c: char| !(c.is_alphanumeric() || matches!(c, '-' | '_' | '/'))) {
        let mut latin = String::new();
        let mut last_cjk: Option<char> = None;
        // The trailing separator flushes the last run.
        for c in chunk.chars().chain(std::iter::once(' ')) {
            if is_cjk(c) {
                if let Some(prev) = last_cjk {
                    if !STOP_CHARS.contains(prev) && !STOP_CHARS.contains(c) {
                        words.insert(format!("{prev}{c}"));
                    }
                }
                last_cjk = Some(c);
            } else {
                last_cjk = None;
            }
            if !is_cjk(c) && (c.is_alphanumeric() || matches!(c, '-' | '_' | '/')) {
                latin.push(c);
                continue;
            }
            let run = std::mem::take(&mut latin);
            // `off-217` is one identifier: its `off` must not match every other ticket.
            if ids.contains(run.trim_matches(|c| matches!(c, '-' | '_' | '/'))) {
                continue;
            }
            for word in run.split(['-', '_', '/']) {
                if word.chars().count() >= 3
                    && !word.chars().all(|c| c.is_ascii_digit())
                    && !STOP_WORDS.contains(&word)
                {
                    words.insert(word.to_string());
                }
            }
        }
    }
    Words { words, ids }
}

/// Ids of the notes related to `context` (the conversation's task and title), best first.
pub fn related_notes(notes: &[MemoryRow], context: &str) -> Vec<String> {
    let query = words_of(context);
    if query.words.is_empty() && query.ids.is_empty() {
        return Vec::new();
    }
    let indexed: Vec<(&MemoryRow, Words, Words)> =
        notes.iter().map(|m| (m, words_of(&format!("{}\n{}", m.topic, m.text)), words_of(&m.topic))).collect();
    // A word found in many of this Bot's notes doesn't tell them apart.
    let common = (notes.len() / 5).max(2);
    let mut weights: HashMap<&str, (usize, f64)> = HashMap::new();
    for word in &query.words {
        let found = indexed.iter().filter(|(_, all, _)| all.words.contains(word)).count();
        if found > 0 && found <= common {
            weights.insert(word, (found, ((notes.len() + 1) as f64 / found as f64).ln()));
        }
    }
    let mut hits: Vec<(bool, f64, &MemoryRow)> = Vec::new();
    for (note, all, topic) in &indexed {
        let same_id = !query.ids.is_disjoint(&all.ids);
        let mut shared = 0;
        let mut score = 0.0;
        let mut names_topic = false;
        for (word, (found, weight)) in &weights {
            if !all.words.contains(*word) {
                continue;
            }
            shared += 1;
            score += weight;
            names_topic |= *found <= RARE_WORD_NOTES && topic.words.contains(*word);
        }
        if same_id || names_topic || shared >= MIN_SHARED_WORDS {
            hits.push((same_id, score, note));
        }
    }
    hits.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| b.1.total_cmp(&a.1))
            .then_with(|| b.2.updated_at.cmp(&a.2.updated_at))
            .then_with(|| b.2.id.cmp(&a.2.id))
    });
    hits.into_iter().take(MAX_RELATED).map(|(_, _, m)| m.id.clone()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(id: &str, topic: &str, text: &str) -> MemoryRow {
        MemoryRow {
            id: id.into(),
            user_id: "u1".into(),
            bot_id: "b".into(),
            topic: topic.into(),
            text: text.into(),
            created_at: 1,
            updated_at: 1,
            forgotten_at: None,
            scope_key: None,
            kind: "note".into(),
            fact_key: None,
            source: "bot".into(),
            evidence: None,
            source_terminal_id: None,
            valid_until: None,
            superseded_by: None,
            pinned: false,
            use_count: 0,
            last_used_at: None,
        }
    }

    fn sample() -> Vec<MemoryRow> {
        vec![
            note("nav-done", "acme-393", "2026-12-22 验收通过，任务已关闭。"),
            note("nav-plan", "acme-393", "方案：侧栏内展开子页面，线框图已画好，分支 feat/acme-shell。"),
            note("scroll", "chat-scroll", "ACME-223：对话滚动跳动的回归，消息行不能用 content-visibility。"),
            note("pixel", "meta-pixel", "Invalid ClickID warnings come from cached links."),
            note("deploy", "deploy", "发布前先跑全量测试，再打 tag。"),
            note("upload", "attachments", "新建任务和评论可以附视频、文件，单个 25 MB。"),
        ]
    }

    #[test]
    fn an_unrelated_conversation_gets_no_notes() {
        for context in ["后台用户登录问题", "New conversation", "新对话", "", "2026-12-22", "ACME-394 登录页"] {
            assert_eq!(related_notes(&sample(), context), Vec::<String>::new(), "{context}");
        }
    }

    #[test]
    fn a_ticket_number_a_topic_name_or_enough_shared_words_relate_a_note() {
        assert_eq!(related_notes(&sample(), "ACME-223 位置闪动"), ["scroll"]);
        let mut same_ticket = related_notes(&sample(), "ACME-393 顶栏");
        same_ticket.sort();
        assert_eq!(same_ticket, ["nav-done", "nav-plan"]);
        assert_eq!(related_notes(&sample(), "排查客户反馈的 Pixel 问题"), ["pixel"]);
        assert_eq!(related_notes(&sample(), "新建任务与评论支持视频上传"), ["upload"]);
        // One shared word is a coincidence.
        assert_eq!(related_notes(&sample(), "剪一段视频"), Vec::<String>::new());
    }

    #[test]
    fn words_most_notes_share_do_not_count_and_the_result_is_capped() {
        let same: Vec<MemoryRow> =
            (0..40).map(|i| note(&i.to_string(), "release", "发布流程 需要 检查 清单")).collect();
        assert!(related_notes(&same, "发布流程检查清单 release").is_empty());
        let ticket: Vec<MemoryRow> = (0..40).map(|i| note(&i.to_string(), "t", "ACME-7 x")).collect();
        assert_eq!(related_notes(&ticket, "ACME-7").len(), MAX_RELATED);
    }
}
