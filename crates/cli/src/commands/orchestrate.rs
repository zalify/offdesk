use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use offdesk_protocol::{
    AgentRunInfo, GoalSpec, NeedsYouItem, OrchestrationDetail, OrchestrationMailKind,
    OrchestrationPhase, RunAgent, SpawnChildRunRequest, WorktreeMode,
};

use crate::client::HubClient;
use crate::commands::{json_pretty, out_line};
use crate::resolve::{resolve_prefix, short_id};
use crate::CliError;

fn current_run_id() -> Option<String> {
    std::env::var("OFFDESK_RUN_ID")
        .ok()
        .filter(|s| !s.trim().is_empty())
}

fn default_sender_label(from_run_id: Option<&str>) -> String {
    if let Ok(name) = std::env::var("OFFDESK_AGENT_NAME") {
        if !name.trim().is_empty() {
            return name;
        }
    }
    if let Some(rid) = from_run_id {
        return short_id(rid).to_string();
    }
    "orchestrator".to_string()
}

pub fn format_needs_you_lines(items: &[NeedsYouItem]) -> Vec<String> {
    if items.is_empty() {
        return vec!["nothing waiting on you".to_string()];
    }
    let mut lines = Vec::with_capacity(items.len() + 1);
    lines.push(format!(
        "{:<22} {:<20} {:<10} {}",
        "KIND", "TITLE", "REF", "PROMPT"
    ));
    for item in items {
        let ref_id = item
            .run_id
            .as_deref()
            .or(item.terminal_id.as_deref())
            .or(item.bot_session_id.as_deref())
            .or(item.mail_id.as_deref())
            .map(short_id)
            .unwrap_or("-");
        let prompt = item
            .prompt
            .as_deref()
            .unwrap_or("")
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        let clipped: String = prompt.chars().take(80).collect();
        lines.push(format!(
            "{:<22} {:<20} {:<10} {}",
            item.kind.as_str(),
            item.title.chars().take(20).collect::<String>(),
            ref_id,
            clipped
        ));
    }
    lines
}

pub async fn needs_you(client: &HubClient, json: bool) -> Result<(), CliError> {
    let items = client.needs_you().await?;
    if json {
        out_line(&json_pretty(&items)?);
        return Ok(());
    }
    for line in format_needs_you_lines(&items) {
        out_line(&line);
    }
    Ok(())
}

pub async fn create(
    client: &HubClient,
    title: &str,
    root_run_id: Option<String>,
    space_id: Option<String>,
    json: bool,
) -> Result<(), CliError> {
    let root = root_run_id.or_else(current_run_id);
    let orch = client
        .create_orchestration(title, root.as_deref(), space_id.as_deref())
        .await?;
    if json {
        out_line(&json_pretty(&orch)?);
    } else {
        out_line(&format!(
            "created orchestration {} ({}) — {}",
            short_id(&orch.id),
            orch.status.as_str(),
            orch.title
        ));
    }
    Ok(())
}

pub async fn list(
    client: &HubClient,
    status: Option<String>,
    limit: usize,
    json: bool,
) -> Result<(), CliError> {
    let rows = client.list_orchestrations(status.as_deref(), limit).await?;
    if json {
        out_line(&json_pretty(&rows)?);
        return Ok(());
    }
    if rows.is_empty() {
        out_line("no orchestrations");
        return Ok(());
    }
    out_line(&format!("{:<10} {:<10} {}", "ID", "STATUS", "TITLE"));
    for o in rows {
        out_line(&format!(
            "{:<10} {:<10} {}",
            short_id(&o.id),
            o.status.as_str(),
            o.title
        ));
    }
    Ok(())
}

pub fn render_tree(detail: &OrchestrationDetail) -> Vec<String> {
    let mut lines = Vec::new();
    lines.push(format!(
        "Orchestration {} [{}] — {}",
        short_id(&detail.orchestration.id),
        detail.orchestration.status.as_str(),
        detail.orchestration.title
    ));
    if detail.runs.is_empty() {
        lines.push("  (no runs)".to_string());
    } else {
        let mut children: HashMap<Option<&str>, Vec<&AgentRunInfo>> = HashMap::new();
        let ids: HashSet<&str> = detail.runs.iter().map(|r| r.id.as_str()).collect();
        for run in &detail.runs {
            let parent = run.parent_run_id.as_deref().filter(|pid| ids.contains(pid));
            children.entry(parent).or_default().push(run);
        }
        fn walk<'a>(
            parent: Option<&'a str>,
            depth: usize,
            children: &HashMap<Option<&'a str>, Vec<&'a AgentRunInfo>>,
            lines: &mut Vec<String>,
        ) {
            if let Some(list) = children.get(&parent) {
                for run in list {
                    let indent = "  ".repeat(depth + 1);
                    let role = run
                        .role
                        .as_deref()
                        .or(run.label.as_deref())
                        .unwrap_or(run.agent.as_str());
                    lines.push(format!(
                        "{}- {} [{}] ({}, {})",
                        indent,
                        short_id(&run.id),
                        run.status.as_str(),
                        role,
                        run.agent.as_str()
                    ));
                    walk(Some(run.id.as_str()), depth + 1, children, lines);
                }
            }
        }
        walk(None, 0, &children, &mut lines);
    }
    if !detail.mail.is_empty() {
        lines.push("Mail:".to_string());
        for m in detail.mail.iter().rev().take(10).rev() {
            let to = m.to_label.as_deref().unwrap_or("all");
            lines.push(format!(
                "  [{}] {} -> {} ({}): {}",
                m.kind.as_str(),
                m.from_label,
                to,
                short_id(&m.thread_id),
                m.body
            ));
        }
    }
    lines
}

pub async fn tree(client: &HubClient, id: &str, json: bool) -> Result<(), CliError> {
    let detail = client.get_orchestration(id).await?;
    if json {
        out_line(&json_pretty(&detail)?);
        return Ok(());
    }
    for line in render_tree(&detail) {
        out_line(&line);
    }
    Ok(())
}

/// Compute a sibling git worktree path for `--worktree new-child`.
pub fn child_worktree_path(repo_dir: &Path, slug: &str) -> PathBuf {
    let clean_slug: String = slug
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    let clean_slug = clean_slug.trim_matches('-');
    let suffix = if clean_slug.is_empty() {
        "worker"
    } else {
        clean_slug
    };
    let parent = repo_dir.parent().unwrap_or(repo_dir);
    let base = repo_dir
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("repo");
    parent.join(format!("{base}-wt-{suffix}"))
}

fn try_create_local_child_worktree(cwd: &str, slug: &str) -> Option<String> {
    let dir = Path::new(cwd);
    if !dir.exists() {
        return None;
    }
    let check = std::process::Command::new("git")
        .args(["-C", cwd, "rev-parse", "--show-toplevel"])
        .output()
        .ok()?;
    if !check.status.success() {
        return None;
    }
    let top = String::from_utf8_lossy(&check.stdout).trim().to_string();
    let wt_path = child_worktree_path(Path::new(&top), slug);
    let branch = format!(
        "orch/{}",
        wt_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("worker")
    );
    let wt_str = wt_path.to_str()?.to_string();
    let status = std::process::Command::new("git")
        .args([
            "-C", &top, "worktree", "add", &wt_str, "-b", &branch, "HEAD",
        ])
        .status()
        .ok()?;
    if status.success() {
        Some(wt_str)
    } else {
        None
    }
}

#[allow(clippy::too_many_arguments)]
pub async fn spawn(
    client: &HubClient,
    orchestration_id: Option<String>,
    agent: &str,
    worktree: &str,
    machine: Option<String>,
    cwd: Option<String>,
    role: Option<String>,
    label: Option<String>,
    parent_run_id: Option<String>,
    spec: Option<String>,
    json: bool,
) -> Result<(), CliError> {
    let run_agent = RunAgent::from_name(agent);
    if run_agent == RunAgent::Other {
        return Err(CliError::Usage(format!(
            "unsupported agent '{agent}'; expected claude, codex, or antigravity"
        )));
    }
    let worktree_mode = WorktreeMode::from_name(worktree).ok_or_else(|| {
        CliError::Usage(format!(
            "invalid --worktree '{worktree}'; expected current or new-child"
        ))
    })?;

    let machines = client.machines().await?;
    let target_machine = if let Some(m) = machine.as_deref() {
        resolve_prefix(m, &machines, |x| x.id.as_str())
            .or_else(|_| {
                machines
                    .iter()
                    .find(|x| x.name.eq_ignore_ascii_case(m))
                    .ok_or_else(|| CliError::Usage(format!("machine '{m}' not found")))
            })?
            .clone()
    } else if machines.len() == 1 {
        machines[0].clone()
    } else {
        return Err(CliError::Usage(
            "multiple machines found; specify --machine <id|name>".into(),
        ));
    };

    let mut target_cwd = cwd.unwrap_or_else(|| {
        std::env::current_dir()
            .ok()
            .and_then(|p| p.to_str().map(str::to_string))
            .unwrap_or_else(|| target_machine.home_dir.clone())
    });

    if worktree_mode == WorktreeMode::NewChild {
        let slug = role.as_deref().or(label.as_deref()).unwrap_or("worker");
        let unique = format!("{slug}-{}", &uuid::Uuid::new_v4().to_string()[..6]);
        if let Some(created_wt) = try_create_local_child_worktree(&target_cwd, &unique) {
            target_cwd = created_wt;
        }
    }

    let orch_id = match orchestration_id {
        Some(id) => id,
        None => {
            let title = label
                .as_deref()
                .or(role.as_deref())
                .unwrap_or("Orchestration");
            let created = client
                .create_orchestration(title, current_run_id().as_deref(), None)
                .await?;
            created.id
        }
    };

    let started = client
        .spawn_orchestration_child(
            &orch_id,
            &SpawnChildRunRequest {
                machine_id: target_machine.id,
                agent: run_agent,
                cwd: target_cwd,
                worktree_mode,
                role,
                label,
                prompt: spec,
                parent_run_id: parent_run_id.or_else(current_run_id),
                external_ref: None,
                permission_mode: None,
                device_id: Some(client.device_id().to_string()),
            },
        )
        .await?;

    if json {
        out_line(&json_pretty(&started)?);
    } else {
        out_line(&format!(
            "spawned worker run {} (terminal {}) in orchestration {}",
            short_id(&started.run.id),
            short_id(&started.terminal.id),
            short_id(&orch_id)
        ));
    }
    Ok(())
}

fn strip_dispatch_prefix(raw: &str) -> &str {
    raw.strip_prefix("dispatch:")
        .or_else(|| raw.strip_prefix("run:"))
        .unwrap_or(raw)
}

#[allow(clippy::too_many_arguments)]
pub async fn send_mail(
    client: &HubClient,
    orchestration_id: &str,
    kind: OrchestrationMailKind,
    to: Option<String>,
    thread_id: Option<String>,
    from_label: Option<String>,
    body_parts: Vec<String>,
    json: bool,
) -> Result<(), CliError> {
    let body = body_parts.join(" ");
    if body.trim().is_empty() {
        return Err(CliError::Usage("message body must not be empty".into()));
    }
    let from_run = current_run_id();
    let sender = from_label.unwrap_or_else(|| default_sender_label(from_run.as_deref()));

    let (to_run_id, to_label) = match to.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        None => (None, None),
        Some("human") | Some("user") => (None, Some("human".to_string())),
        Some(raw) => {
            let cleaned = strip_dispatch_prefix(raw);
            (Some(cleaned.to_string()), Some(cleaned.to_string()))
        }
    };

    let mail = client
        .post_orchestration_mail(
            orchestration_id,
            kind,
            &body,
            thread_id.as_deref(),
            from_run.as_deref(),
            Some(&sender),
            to_run_id.as_deref(),
            to_label.as_deref(),
        )
        .await?;

    if json {
        out_line(&json_pretty(&mail)?);
    } else {
        let suppressed = match mail.wake_suppressed_reason.as_deref() {
            // The Hub keeps it and wakes the recipient once it's safe to type
            Some(reason) if reason.starts_with("queued:") => format!(
                " [wake queued until the recipient can take it: {}]",
                &reason["queued:".len()..]
            ),
            Some(reason) => format!(" [wake suppressed: {reason}]"),
            None => String::new(),
        };
        out_line(&format!(
            "sent {} mail {} (thread {}){}",
            mail.kind.as_str(),
            short_id(&mail.id),
            short_id(&mail.thread_id),
            suppressed
        ));
    }
    Ok(())
}

pub async fn worker_read(
    client: &HubClient,
    run_id: &str,
    limit: usize,
    json: bool,
) -> Result<(), CliError> {
    let conv = client
        .agent_run_messages(strip_dispatch_prefix(run_id), limit)
        .await?;
    if json {
        out_line(&json_pretty(&conv)?);
        return Ok(());
    }
    if conv.messages.is_empty() {
        out_line("(no messages yet)");
        return Ok(());
    }
    for msg in conv.messages {
        out_line(&format!("[{:?}] {}", msg.role, msg.text));
    }
    Ok(())
}

pub async fn wait(
    client: &HubClient,
    orchestration_id: &str,
    thread_id: Option<String>,
    timeout_secs: u64,
    json: bool,
) -> Result<(), CliError> {
    let my_run = current_run_id();
    let deadline = Instant::now() + Duration::from_secs(timeout_secs.max(1));
    let initial = client
        .list_orchestration_mail(orchestration_id, None, thread_id.as_deref(), false, 100)
        .await?;
    let seen: HashSet<String> = initial.into_iter().map(|m| m.id).collect();

    loop {
        if Instant::now() >= deadline {
            return Err(CliError::WaitTimeout);
        }
        tokio::time::sleep(Duration::from_millis(800)).await;
        let mail = client
            .list_orchestration_mail(orchestration_id, None, thread_id.as_deref(), false, 100)
            .await?;
        if let Some(m) = mail.into_iter().find(|m| {
            !seen.contains(&m.id)
                && m.kind.should_wake()
                && (my_run.is_none() || m.from_run_id.as_deref() != my_run.as_deref())
        }) {
            if json {
                out_line(&json_pretty(&m)?);
            } else {
                out_line(&format!(
                    "[{}] {} (thread {}): {}",
                    m.kind.as_str(),
                    m.from_label,
                    short_id(&m.thread_id),
                    m.body
                ));
            }
            return Ok(());
        }
    }
}

pub async fn cancel(client: &HubClient, id: &str, json: bool) -> Result<(), CliError> {
    let orch = client.cancel_orchestration(id).await?;
    if json {
        out_line(&json_pretty(&orch)?);
    } else {
        out_line(&format!(
            "cancelled orchestration {} — {}",
            short_id(&orch.id),
            orch.title
        ));
    }
    Ok(())
}

#[derive(Debug, Default)]
pub struct SpecArgs {
    pub file: Option<String>,
    pub outcome: Option<String>,
    pub criteria: Vec<String>,
    pub scope: Vec<String>,
    pub boundaries: Vec<String>,
    pub non_goals: Vec<String>,
    pub decisions: Vec<String>,
    pub questions: Vec<String>,
    pub phase: Option<String>,
}

pub fn build_goal_spec(base: Option<GoalSpec>, args: &SpecArgs) -> Result<GoalSpec, CliError> {
    let mut spec = if let Some(path) = args.file.as_deref() {
        let raw = std::fs::read_to_string(path)
            .map_err(|e| CliError::Usage(format!("failed to read spec file '{path}': {e}")))?;
        serde_json::from_str::<GoalSpec>(&raw)
            .map_err(|e| CliError::Usage(format!("invalid GoalSpec JSON in '{path}': {e}")))?
    } else {
        base.unwrap_or_default()
    };

    if let Some(outcome) = args.outcome.as_deref() {
        spec.outcome = outcome.trim().to_string();
    }
    if !args.criteria.is_empty() {
        spec.acceptance_criteria = args.criteria.clone();
    }
    if !args.scope.is_empty() {
        spec.scope = args.scope.clone();
    }
    if !args.boundaries.is_empty() {
        spec.boundaries = args.boundaries.clone();
    }
    if !args.non_goals.is_empty() {
        spec.non_goals = args.non_goals.clone();
    }
    if !args.decisions.is_empty() {
        spec.decisions = args.decisions.clone();
    }
    if !args.questions.is_empty() {
        spec.open_questions = args.questions.clone();
    }
    Ok(spec)
}

pub async fn update_spec(
    client: &HubClient,
    id: &str,
    args: SpecArgs,
    json: bool,
) -> Result<(), CliError> {
    let phase = match args.phase.as_deref() {
        Some(raw) => Some(OrchestrationPhase::from_name(raw).ok_or_else(|| {
            CliError::Usage(format!(
                "invalid --phase '{raw}'; expected aligning, review, running, done, or cancelled"
            ))
        })?),
        None => None,
    };

    let existing_spec = if args.file.is_none() {
        client
            .get_orchestration(id)
            .await
            .ok()
            .and_then(|d| d.orchestration.spec)
    } else {
        None
    };
    let spec = build_goal_spec(existing_spec, &args)?;
    let updated = client.update_orchestration_spec(id, &spec, phase).await?;
    if json {
        out_line(&json_pretty(&updated)?);
    } else {
        out_line(&format!(
            "updated spec for orchestration {} [phase: {}]",
            short_id(&updated.id),
            updated.phase.as_str()
        ));
    }
    Ok(())
}

pub async fn confirm(client: &HubClient, id: &str, json: bool) -> Result<(), CliError> {
    let confirmed = client.confirm_orchestration(id).await?;
    if json {
        out_line(&json_pretty(&confirmed)?);
    } else {
        out_line(&format!(
            "confirmed orchestration {} — phase is now {}",
            short_id(&confirmed.id),
            confirmed.phase.as_str()
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use offdesk_protocol::{AgentRunStatus, NeedsYouKind, OrchestrationInfo, OrchestrationStatus};

    #[test]
    fn child_worktree_path_sanitizes_slug() {
        let p = child_worktree_path(Path::new("/work/offdesk"), "API / Auth Worker");
        assert_eq!(p, PathBuf::from("/work/offdesk-wt-api---auth-worker"));
    }

    #[test]
    fn render_tree_indents_child_runs_under_parent() {
        let mk_run = |id: &str, parent: Option<&str>, role: &str| AgentRunInfo {
            id: id.into(),
            machine_id: "m1".into(),
            terminal_id: Some("t1".into()),
            agent: RunAgent::Claude,
            cwd: "/repo".into(),
            status: AgentRunStatus::Working,
            request: None,
            progress: None,
            report: None,
            label: None,
            external_ref: None,
            task_id: None,
            title: None,
            parent_run_id: parent.map(str::to_string),
            orchestration_id: Some("orch-12345678".into()),
            role: Some(role.into()),
            started_at_ms: 1,
            updated_at_ms: 1,
            ended_at_ms: None,
        };
        let detail = OrchestrationDetail {
            orchestration: OrchestrationInfo {
                id: "orch-12345678".into(),
                title: "Build Track 2".into(),
                root_run_id: Some("root-11111111".into()),
                space_id: None,
                status: OrchestrationStatus::Active,
                phase: OrchestrationPhase::Running,
                spec: None,
                created_at_ms: 1,
                updated_at_ms: 1,
            },
            runs: vec![
                mk_run("root-11111111", None, "coordinator"),
                mk_run("child-22222222", Some("root-11111111"), "implementer"),
            ],
            mail: vec![],
        };
        let lines = render_tree(&detail);
        assert!(lines[0].contains("Build Track 2"));
        assert!(lines[1].starts_with("  - root-111"));
        assert!(lines[2].starts_with("    - child-22"));
    }

    #[test]
    fn format_needs_you_lines_handles_empty_and_items() {
        assert_eq!(format_needs_you_lines(&[]), vec!["nothing waiting on you"]);
        let lines = format_needs_you_lines(&[NeedsYouItem {
            id: "run_request:r1".into(),
            kind: NeedsYouKind::RunRequest,
            title: "worker-a".into(),
            prompt: Some("Approve PR?".into()),
            options: vec![],
            machine_id: Some("m1".into()),
            terminal_id: Some("t1".into()),
            run_id: Some("run-abcdef12".into()),
            request_id: Some("req-1".into()),
            bot_session_id: None,
            orchestration_id: None,
            mail_id: None,
            agent: Some("claude".into()),
            cwd: Some("/repo".into()),
            waiting_since_ms: 10,
            ..Default::default()
        }]);
        assert_eq!(lines.len(), 2);
        assert!(lines[1].contains("run_request"));
        assert!(lines[1].contains("Approve PR?"));
    }

    #[test]
    fn build_goal_spec_merges_flags_over_existing_spec() {
        let base = GoalSpec {
            outcome: "Old outcome".into(),
            acceptance_criteria: vec!["Existing criterion".into()],
            scope: vec!["Hub".into()],
            boundaries: vec![],
            non_goals: vec![],
            decisions: vec!["Keep SQLite".into()],
            open_questions: vec!["Need mobile?".into()],
        };
        let merged = build_goal_spec(
            Some(base),
            &SpecArgs {
                outcome: Some("New outcome".into()),
                scope: vec!["Hub".into(), "Web".into()],
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(merged.outcome, "New outcome");
        assert_eq!(merged.acceptance_criteria, vec!["Existing criterion"]);
        assert_eq!(merged.scope, vec!["Hub", "Web"]);
        assert_eq!(merged.decisions, vec!["Keep SQLite"]);
    }
}
