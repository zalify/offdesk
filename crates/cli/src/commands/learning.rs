//! `offdesk learn ...`: Bot autonomous self-learning knowledge base CLI.
//!
//! Operates inside a Bot's terminal (`$OFFDESK_TERMINAL_ID` set), addressing the hub's
//! `/api/terminal-bots/me/lessons` endpoints.

use std::io::Read;

use clap::{ArgGroup, Subcommand};
use reqwest::Method;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::client::HubClient;
use crate::commands::terminal_bots::{terminal_id_from_env, urlencode};
use crate::resolve::short_id;
use crate::CliError;

#[derive(Subcommand, Debug)]
pub enum LearnAction {
    /// Record a new self-learned lesson (active immediately; secrets are redacted by the hub)
    Add {
        /// Short topic, e.g. `rust`, `sqlite`, or `refunds`
        #[arg(long)]
        topic: String,
        /// Concise title of the lesson
        #[arg(long)]
        title: String,
        /// Optional source URL (`http://`, `https://`, or `odk://`)
        #[arg(long)]
        source_url: Option<String>,
        /// Optional human-readable source title
        #[arg(long)]
        source_title: Option<String>,
        /// Source kind: study, web, feedback, work_item, or owner
        #[arg(long)]
        source_kind: Option<String>,
        /// Optional existing lesson id or unique prefix that this lesson supersedes
        #[arg(long)]
        supersedes: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
        /// Lesson summary (`-` reads stdin)
        #[arg(required = true, num_args = 1..)]
        summary: Vec<String>,
    },
    /// List learned lessons (default: active)
    #[command(visible_alias = "ls")]
    List {
        /// Filter by status: active, dismissed, superseded, or all
        #[arg(long)]
        status: Option<String>,
        /// Filter by topic
        #[arg(long)]
        topic: Option<String>,
        /// Filter by keyword query
        #[arg(long, short = 'q')]
        q: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Show full detail and event history for one lesson by id or unique prefix
    Show {
        /// Lesson id or unique prefix
        id: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Dismiss a lesson so it is no longer injected into your dossier
    Dismiss {
        /// Lesson id or unique prefix
        id: String,
        /// Optional reason for dismissing
        #[arg(long)]
        reason: Option<String>,
    },
    /// Record helpful or unhelpful feedback on a lesson
    #[command(group(
        ArgGroup::new("verdict")
            .required(true)
            .multiple(false)
            .args(["helpful", "unhelpful"])
    ))]
    Feedback {
        /// Lesson id or unique prefix
        id: String,
        /// Mark this lesson as helpful
        #[arg(long)]
        helpful: bool,
        /// Mark this lesson as unhelpful
        #[arg(long)]
        unhelpful: bool,
        /// Optional feedback note
        #[arg(long)]
        note: Option<String>,
    },
}

// --- hub response shapes ----------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
#[allow(dead_code)]
struct LessonRow {
    id: String,
    topic: String,
    title: String,
    summary: String,
    #[serde(default)]
    source_kind: String,
    #[serde(default)]
    source_url: Option<String>,
    #[serde(default)]
    source_title: Option<String>,
    #[serde(default)]
    status: String,
    #[serde(default)]
    confidence: f64,
    #[serde(default)]
    helpful_count: i64,
    #[serde(default)]
    unhelpful_count: i64,
    #[serde(default)]
    score: f64,
    #[serde(default)]
    superseded_by: Option<String>,
    #[serde(default)]
    dismiss_reason: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
struct LessonCounts {
    #[serde(default)]
    active: i64,
    #[serde(default)]
    dismissed: i64,
    #[serde(default)]
    superseded: i64,
}

#[derive(Debug, Clone, Deserialize)]
struct LessonsListEnvelope {
    lessons: Vec<LessonRow>,
    #[serde(default)]
    counts: LessonCounts,
}

#[derive(Debug, Clone, Deserialize)]
struct LessonEventRow {
    #[serde(default)]
    actor: String,
    #[serde(default)]
    kind: String,
    #[serde(default)]
    note: Option<String>,
    #[serde(default)]
    ref_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct LessonDetailEnvelope {
    lesson: LessonRow,
    #[serde(default)]
    events: Vec<LessonEventRow>,
}

// --- helpers ----------------------------------------------------------------------------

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

fn joined_text(words: Vec<String>) -> Result<String, CliError> {
    let text = if words.len() == 1 && words[0] == "-" {
        read_stdin()?
    } else {
        words.join(" ")
    };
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

fn resolve_lesson_id<'a>(key: &str, lessons: &'a [LessonRow]) -> Result<&'a LessonRow, CliError> {
    let key = key.trim();
    if key.is_empty() {
        return Err(CliError::Usage("give a lesson id (`offdesk learn ls` shows them)".into()));
    }
    if let Some(lesson) = lessons.iter().find(|l| l.id == key) {
        return Ok(lesson);
    }
    let matches: Vec<&LessonRow> = lessons.iter().filter(|l| l.id.starts_with(key)).collect();
    match matches.as_slice() {
        [one] => Ok(one),
        [] => Err(CliError::Usage(format!(
            "no lesson matching '{key}' (`offdesk learn ls --status all` shows them)"
        ))),
        many => Err(CliError::Usage(format!(
            "'{key}' matches {} lessons: use a longer id",
            many.len()
        ))),
    }
}

async fn resolve_lesson_remote(
    client: &HubClient,
    terminal: Option<&str>,
    prefix: &str,
) -> Result<String, CliError> {
    let raw: Value = client
        .call_bot(Method::GET, "/terminal-bots/me/lessons?status=all&limit=500", None, terminal)
        .await?;
    let env: LessonsListEnvelope = from_value(raw)?;
    Ok(resolve_lesson_id(prefix, &env.lessons)?.id.clone())
}

fn build_list_path(status: Option<&str>, topic: Option<&str>, q: Option<&str>) -> String {
    let mut query = Vec::new();
    if let Some(s) = status.map(str::trim).filter(|s| !s.is_empty()) {
        query.push(format!("status={}", urlencode(s)));
    }
    if let Some(t) = topic.map(str::trim).filter(|s| !s.is_empty()) {
        query.push(format!("topic={}", urlencode(t)));
    }
    if let Some(q) = q.map(str::trim).filter(|s| !s.is_empty()) {
        query.push(format!("q={}", urlencode(q)));
    }
    if query.is_empty() {
        "/terminal-bots/me/lessons".to_string()
    } else {
        format!("/terminal-bots/me/lessons?{}", query.join("&"))
    }
}

pub async fn run(client: &HubClient, action: LearnAction) -> Result<(), CliError> {
    let terminal_id = need_bot_terminal("`offdesk learn`")?;
    let terminal = Some(terminal_id.as_str());

    match action {
        LearnAction::Add {
            topic,
            title,
            source_url,
            source_title,
            source_kind,
            supersedes,
            json,
            summary,
        } => {
            let summary = joined_text(summary)?;
            let supersedes_id = match supersedes.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                Some(prefix) => Some(resolve_lesson_remote(client, terminal, prefix).await?),
                None => None,
            };
            let mut body = serde_json::Map::new();
            body.insert("topic".into(), json!(topic));
            body.insert("title".into(), json!(title));
            body.insert("summary".into(), json!(summary));
            if let Some(kind) = source_kind.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                body.insert("source_kind".into(), json!(kind));
            }
            if let Some(url) = source_url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                body.insert("source_url".into(), json!(url));
            }
            if let Some(st) = source_title.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                body.insert("source_title".into(), json!(st));
            }
            if let Some(sup) = supersedes_id {
                body.insert("supersedes_id".into(), json!(sup));
            }
            let payload = Value::Object(body);
            let raw: Value = client
                .call_bot(Method::POST, "/terminal-bots/me/lessons", Some(&payload), terminal)
                .await?;
            if json {
                super::out_line(&super::json_pretty(&raw)?);
            } else {
                let lesson: LessonRow = from_value(raw)?;
                super::out_line(&format!(
                    "saved lesson {} [{}] {} (score {:.2})",
                    short_id(&lesson.id),
                    lesson.topic,
                    lesson.title,
                    lesson.score
                ));
            }
        }
        LearnAction::List { status, topic, q, json } => {
            let path = build_list_path(status.as_deref(), topic.as_deref(), q.as_deref());
            let raw: Value = client.call_bot(Method::GET, &path, None, terminal).await?;
            if json {
                super::out_line(&super::json_pretty(&raw)?);
            } else {
                let env: LessonsListEnvelope = from_value(raw)?;
                if env.lessons.is_empty() {
                    super::out_line(&format!(
                        "(no lessons; active: {}, dismissed: {}, superseded: {})",
                        env.counts.active, env.counts.dismissed, env.counts.superseded
                    ));
                } else {
                    for l in &env.lessons {
                        let status_tag = if l.status != "active" {
                            format!(" ({})", l.status)
                        } else {
                            String::new()
                        };
                        super::out_line(&format!(
                            "{}  [{}]{} {:.2} (+{}/-{})  {} — {}",
                            short_id(&l.id),
                            l.topic,
                            status_tag,
                            l.score,
                            l.helpful_count,
                            l.unhelpful_count,
                            l.title,
                            one_line(&l.summary, 80)
                        ));
                    }
                }
            }
        }
        LearnAction::Show { id, json } => {
            let full_id = resolve_lesson_remote(client, terminal, &id).await?;
            let path = format!("/terminal-bots/me/lessons/{}", urlencode(&full_id));
            let raw: Value = client.call_bot(Method::GET, &path, None, terminal).await?;
            if json {
                super::out_line(&super::json_pretty(&raw)?);
            } else {
                let detail: LessonDetailEnvelope = from_value(raw)?;
                let l = &detail.lesson;
                super::out_line(&format!(
                    "[{}] {} ({}, status: {}, score: {:.2}, +{} / -{})",
                    l.topic,
                    l.title,
                    short_id(&l.id),
                    l.status,
                    l.score,
                    l.helpful_count,
                    l.unhelpful_count
                ));
                if let Some(st) = l.source_title.as_deref().filter(|s| !s.is_empty()) {
                    super::out_line(&format!("source: {} ({})", st, l.source_kind));
                } else {
                    super::out_line(&format!("source: {}", l.source_kind));
                }
                if let Some(url) = l.source_url.as_deref().filter(|s| !s.is_empty()) {
                    super::out_line(&format!("url: {url}"));
                }
                if let Some(reason) = l.dismiss_reason.as_deref().filter(|s| !s.is_empty()) {
                    super::out_line(&format!("dismiss_reason: {reason}"));
                }
                if let Some(sup) = l.superseded_by.as_deref().filter(|s| !s.is_empty()) {
                    super::out_line(&format!("superseded_by: {}", short_id(sup)));
                }
                super::out_line("");
                super::out_line(&l.summary);
                if !detail.events.is_empty() {
                    super::out_line("");
                    super::out_line("events:");
                    for ev in &detail.events {
                        let mut line = format!("  - {} ({})", ev.kind, ev.actor);
                        if let Some(ref_id) = ev.ref_id.as_deref().filter(|s| !s.is_empty()) {
                            line.push_str(&format!(" [ref: {ref_id}]"));
                        }
                        if let Some(note) = ev.note.as_deref().filter(|s| !s.is_empty()) {
                            line.push_str(&format!(": {}", one_line(note, 100)));
                        }
                        super::out_line(&line);
                    }
                }
            }
        }
        LearnAction::Dismiss { id, reason } => {
            let full_id = resolve_lesson_remote(client, terminal, &id).await?;
            let path = format!("/terminal-bots/me/lessons/{}/dismiss", urlencode(&full_id));
            let body = match reason.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                Some(r) => json!({ "reason": r }),
                None => json!({}),
            };
            let raw: Value = client.call_bot(Method::POST, &path, Some(&body), terminal).await?;
            let lesson: LessonRow = from_value(raw)?;
            super::out_line(&format!("dismissed lesson {} [{}]", short_id(&lesson.id), lesson.topic));
        }
        LearnAction::Feedback { id, helpful, unhelpful: _, note } => {
            let full_id = resolve_lesson_remote(client, terminal, &id).await?;
            let path = format!("/terminal-bots/me/lessons/{}/feedback", urlencode(&full_id));
            let mut body = serde_json::Map::new();
            body.insert("helpful".into(), json!(helpful));
            if let Some(n) = note.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                body.insert("note".into(), json!(n));
            }
            let payload = Value::Object(body);
            let raw: Value = client.call_bot(Method::POST, &path, Some(&payload), terminal).await?;
            let lesson: LessonRow = from_value(raw)?;
            super::out_line(&format!(
                "recorded {} feedback on {} (score {:.2}, +{} / -{})",
                if helpful { "helpful" } else { "unhelpful" },
                short_id(&lesson.id),
                lesson.score,
                lesson.helpful_count,
                lesson.unhelpful_count
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(id: &str, topic: &str) -> LessonRow {
        LessonRow {
            id: id.into(),
            topic: topic.into(),
            title: "title".into(),
            summary: "summary".into(),
            source_kind: "study".into(),
            source_url: None,
            source_title: None,
            status: "active".into(),
            confidence: 0.5,
            helpful_count: 0,
            unhelpful_count: 0,
            score: 0.5,
            superseded_by: None,
            dismiss_reason: None,
        }
    }

    #[test]
    fn resolve_lesson_id_handles_exact_unique_prefix_and_ambiguity() {
        let rows = vec![sample("aaaa1111-0000", "rust"), sample("aaaa2222-0000", "sql")];
        assert_eq!(resolve_lesson_id("aaaa1", &rows).unwrap().id, "aaaa1111-0000");
        assert_eq!(resolve_lesson_id("aaaa2222-0000", &rows).unwrap().id, "aaaa2222-0000");
        assert!(resolve_lesson_id("aaaa", &rows).is_err());
        assert!(resolve_lesson_id("zzzz", &rows).is_err());
    }

    #[test]
    fn build_list_path_encodes_filters() {
        assert_eq!(build_list_path(None, None, None), "/terminal-bots/me/lessons");
        assert_eq!(
            build_list_path(Some("all"), Some("rust"), Some("wal mode")),
            "/terminal-bots/me/lessons?status=all&topic=rust&q=wal%20mode"
        );
    }
}
