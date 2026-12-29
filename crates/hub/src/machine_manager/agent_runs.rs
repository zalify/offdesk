//! Agent runs from what nodes report (docs/plans/2026-10-14-agent-runs.md): a coding
//! agent in a terminal's foreground opens a run, a confirmation on its screen makes it
//! wait on a person, the process leaving ends it Done, and its terminal or machine going
//! away ends it Gone. A machine coming back with the same agent still in the terminal
//! carries the Gone run on rather than starting another. What the agent says itself
//! (its hooks, `offdesk run …`) refines that: working or idle, a request with its text,
//! progress, and its own notes (A2).

use std::collections::HashSet;

use offdesk_protocol::{
    AgentAnswer, AgentKey, AgentReportKind, AgentRequestKind, AgentRunInfo, AgentRunRequest,
    AgentRunStatus, AgentSignal, AgentStart, BrowserEvent, HubToMachine, InstalledAgent, RunAgent,
    StartAgentRun, TerminalAttention, TerminalInfo, TerminalOpener, AGENT_CHOOSE_CAPABILITY,
    AGENT_FORK_CAPABILITY, AGENT_KEYS_CAPABILITY, AGENT_SANDBOX_CAPABILITY, AGENT_START_CAPABILITY, AGENT_START_DIRS_CAPABILITY, AGENT_TRANSCRIPT_CAPABILITY, FOLDER_TRUST_PROMPT, LOCAL_SESSIONS_CAPABILITY,
    FOLDER_TRUST_SOURCE, FOLDER_TRUST_YES,
};

use super::MachineManager;
use crate::db::agent_runs::{self, AgentRunRow};
use crate::db::now_ms;

/// Why an answer wasn't typed in.
#[derive(Debug, PartialEq, Eq)]
pub enum AnswerError {
    NotFound,
    /// The request moved on, was answered already, or the device lacks control.
    Conflict(&'static str),
    BadRequest(&'static str),
    /// The machine is offline or its node can't type answers yet.
    Unavailable(&'static str),
    Internal,
}

impl From<rusqlite::Error> for AnswerError {
    fn from(error: rusqlite::Error) -> Self {
        tracing::warn!("agent run answer: {}", error);
        AnswerError::Internal
    }
}

/// Why a run wasn't started.
#[derive(Debug, PartialEq, Eq)]
pub enum StartError {
    BadRequest(String),
    /// The node can't start agents yet.
    Unavailable(String),
    /// The machine couldn't open the terminal (offline, a missing folder).
    Machine(String),
    Internal,
}

impl From<rusqlite::Error> for StartError {
    fn from(error: rusqlite::Error) -> Self {
        tracing::warn!("agent run start: {}", error);
        StartError::Internal
    }
}

/// How long a started run may stay Starting: after that its agent never showed up in
/// the terminal (not installed, not logged in, it exited at once) and the run is an Error.
pub const START_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(60);
/// The size of a started agent's terminal until someone opens it.
const START_SIZE: (u16, u16) = (120, 36);

/// The keys that answer a request: an approval's yes is the menu's first option
/// (Claude and Codex both put "Yes" there) and no is Escape (their "cancel"); a
/// question's option is its number; words are typed and sent with Enter. Claude Code's
/// folder trust prompt is chosen by its label instead.
pub fn keys_for(
    request: &AgentRunRequest,
    answer: &AgentAnswer,
) -> Result<Vec<AgentKey>, AnswerError> {
    let text = answer
        .text
        .as_deref()
        .map(str::trim)
        .filter(|text| !text.is_empty());
    let typed = |text: &str| {
        let key = AgentKey::Text(text.to_string());
        if key.is_allowed() {
            Ok(vec![key, AgentKey::Enter])
        } else {
            Err(AnswerError::BadRequest(
                "Answer in one line of at most 2000 characters",
            ))
        }
    };
    match request.kind {
        // Claude Code's folder trust prompt has no numbers, and its highlight starts on
        // "No, exit": the node moves it to the yes before Enter
        AgentRequestKind::Approval if request.source == FOLDER_TRUST_SOURCE => match answer.approve {
            Some(true) => Ok(vec![AgentKey::Choose(FOLDER_TRUST_YES.to_string())]),
            Some(false) => Ok(vec![AgentKey::Escape]),
            None => Err(AnswerError::BadRequest("Approve (true) or decline (false)")),
        },
        AgentRequestKind::Approval => match answer.approve {
            Some(true) => Ok(vec![AgentKey::Digit(1)]),
            Some(false) => Ok(vec![AgentKey::Escape]),
            None => Err(AnswerError::BadRequest("Approve (true) or decline (false)")),
        },
        AgentRequestKind::Question => match (&answer.option_id, text) {
            (Some(option_id), _) => {
                let index = request
                    .options
                    .iter()
                    .position(|option| &option.id == option_id)
                    .ok_or(AnswerError::BadRequest("No such option"))?;
                if index >= 9 {
                    return Err(AnswerError::BadRequest(
                        "Only the first nine options can be picked from here",
                    ));
                }
                Ok(vec![AgentKey::Digit(index as u8 + 1)])
            }
            (None, Some(text)) => typed(text),
            (None, None) => Err(AnswerError::BadRequest("Pick an option or write an answer")),
        },
        _ => match text {
            Some(text) => typed(text),
            None => Err(AnswerError::BadRequest("Write an answer")),
        },
    }
}

/// How long after a Bot run starts the hub still answers its folder trust prompt itself.
const FOLDER_TRUST_WINDOW_MS: i64 = 120 * 1000;
/// How soon a new run in a terminal is the same work as the one that just ended.
const SAME_WORK_MS: i64 = 60 * 1000;
/// An event on a handed-over run: the turn that handed it over has stopped.
const TURN_ENDED: &str = "turn_ended";

/// How long ended runs stay in the bootstrap snapshot.
pub(super) const RECENT_RUNS_MS: i64 = 24 * 3600 * 1000;
const SNAPSHOT_RUN_LIMIT: i64 = 200;

impl MachineManager {
    /// A node reported which coding agent is in a terminal's foreground, if any.
    pub(super) async fn on_terminal_agent(
        &self,
        machine_id: &str,
        terminal_id: &str,
        agent: Option<RunAgent>,
    ) {
        let (user_id, cwd, attention) = {
            let machines = self.machines.lock().await;
            let Some(conn) = machines.get(machine_id) else {
                return;
            };
            let Some(terminal) = conn.terminals.get(terminal_id) else {
                return;
            };
            (
                conn.user_id.clone(),
                terminal.cwd.clone(),
                terminal.attention,
            )
        };
        {
            let mut here = self.agents_here.lock().unwrap();
            match agent {
                Some(_) => here.insert(terminal_id.to_string(), machine_id.to_string()),
                None => here.remove(terminal_id),
            };
        }
        let Ok(db) = self.db.get() else { return };
        let result = (|| -> rusqlite::Result<Vec<AgentRunRow>> {
            let latest = agent_runs::latest_for_terminal(&db, terminal_id)?;
            let mut changed = Vec::new();
            match (latest, agent) {
                // A run someone started: its agent showed up
                (Some(run), Some(agent))
                    if run.agent == agent && run.status == AgentRunStatus::Starting =>
                {
                    // A Bot's folder trust prompt is answered by the hub, not shown to the owner
                    let attention = self.bot_trust_filter(&db, &run, attention);
                    changed.extend(begin(&db, &run.id, attention)?);
                }
                // Still starting: the shell runs before the agent does (a start that
                // never comes is ended by `expire_start`)
                (Some(run), None) if run.status == AgentRunStatus::Starting => {}
                // The same agent still running: nothing new
                (Some(run), Some(agent)) if run.agent == agent && run.ended_at.is_none() => {}
                // It handed its work over and stays in the terminal: no new work yet
                (Some(run), Some(agent)) if run.agent == agent && handed_over(&run) => {}
                // Its machine came back with the same agent in the terminal: carry the run on
                // without overwriting its real last activity timestamp.
                (Some(run), Some(agent))
                    if run.agent == agent && run.status == AgentRunStatus::Gone =>
                {
                    changed.extend(resume_from_gone(&db, &run.id, attention)?);
                }
                (latest, Some(agent)) => {
                    if let Some(open) = latest.as_ref().filter(|run| run.ended_at.is_none()) {
                        changed.extend(agent_runs::set_status(
                            &db,
                            &open.id,
                            AgentRunStatus::Done,
                        )?);
                    }
                    // While a terminal is still waking or mid-runtime-switch (before
                    // `TerminalPromptReady` confirms the TUI is ready), open the run as
                    // `Starting` (not `Working`) when there is no attention prompt so
                    // browsers never get stuck on "Thinking & working..." while the new
                    // engine is booting or sitting idle at its prompt.
                    let waking = !self.terminal_ready_for_prompt_delivery(&db, terminal_id);
                    let initial_status = if waking && attention.is_none() {
                        AgentRunStatus::Starting
                    } else {
                        AgentRunStatus::Working
                    };
                    let run = agent_runs::insert(
                        &db,
                        machine_id,
                        terminal_id,
                        agent,
                        &cwd,
                        initial_status,
                    )?;
                    inherit(&db, &run.id, latest.as_ref())?;
                    if waking && attention.is_none() {
                        changed.push(run);
                    } else {
                        changed.extend(begin(&db, &run.id, attention)?);
                    }
                }
                // The agent left the foreground: it exited (the exit code isn't known yet)
                (Some(run), None) if run.ended_at.is_none() => {
                    changed.extend(agent_runs::set_status(&db, &run.id, AgentRunStatus::Done)?);
                }
                _ => {}
            }
            Ok(changed)
        })();
        self.announce_runs(user_id, &db, result, terminal_id);
        drop(db);
        if attention == Some(TerminalAttention::FolderTrust) {
            self.auto_trust_bot_folder(machine_id, terminal_id).await;
        }
    }

    /// The terminals whose agent handed its work over and is still there, waiting.
    pub(crate) fn agents_waiting(&self, db: &rusqlite::Connection) -> rusqlite::Result<HashSet<String>> {
        let here: Vec<String> = self.agents_here.lock().unwrap().keys().cloned().collect();
        let mut waiting = HashSet::new();
        for terminal_id in here {
            if agent_runs::latest_for_terminal(db, &terminal_id)?.is_some_and(|run| handed_over(&run)) {
                waiting.insert(terminal_id);
            }
        }
        Ok(waiting)
    }

    /// The person wants more on a task whose agent handed it over: a run on that task again,
    /// so that what the agent reports next is about it. What it's told is typed right after.
    pub(crate) fn take_up_again(&self, db: &rusqlite::Connection, user_id: &str, terminal_id: &str, task_ref: &str) {
        let result = (|| -> rusqlite::Result<Vec<AgentRunRow>> {
            let Some(previous) = agent_runs::latest_for_terminal(db, terminal_id)?.filter(handed_over) else {
                return Ok(Vec::new());
            };
            let run = agent_runs::insert(db, &previous.machine_id, terminal_id, previous.agent, &previous.cwd, AgentRunStatus::Working)?;
            agent_runs::set_origin(db, &run.id, previous.label.as_deref(), Some(task_ref))?;
            if agent_runs::is_bot_run(db, &previous.id)? {
                agent_runs::mark_bot(db, &run.id)?;
            }
            Ok(agent_runs::set_status(db, &run.id, AgentRunStatus::Working)?.into_iter().collect())
        })();
        self.announce_runs(Some(user_id.to_string()), db, result, terminal_id);
    }

    /// An unattended Bot's run sees a folder trust prompt (Claude Code or Antigravity):
    /// whether the hub answers it itself (see `auto_trust_bot_folder`) instead of asking the owner.
    fn auto_trusts(&self, db: &rusqlite::Connection, run: &AgentRunRow) -> bool {
        let is_bot = agent_runs::is_bot_run(db, &run.id).unwrap_or(false)
            || run.terminal_id.as_deref().is_some_and(|tid| {
                crate::db::terminal_bots::find_active_bot_by_terminal(db, tid)
                    .ok()
                    .flatten()
                    .is_some()
            });
        matches!(run.agent, RunAgent::Claude | RunAgent::Antigravity)
            && run.ended_at.is_none()
            && now_ms() - run.started_at < FOLDER_TRUST_WINDOW_MS
            && !self.folder_trust_auto.lock().unwrap().contains(&run.id)
            && is_bot
    }

    /// `attention` as the run should see it: the folder trust prompt of a run the hub answers
    /// itself isn't a request for a person.
    fn bot_trust_filter(
        &self,
        db: &rusqlite::Connection,
        run: &AgentRunRow,
        attention: Option<TerminalAttention>,
    ) -> Option<TerminalAttention> {
        match attention {
            Some(TerminalAttention::FolderTrust) if self.auto_trusts(db, run) => None,
            other => other,
        }
    }

    /// The owner said "give it all permissions", so a Bot started by Offdesk never waits on
    /// Claude's "Is this a project you trust?" prompt (it appears in any folder whose exact
    /// path isn't trusted yet, such as a new Space folder or a `--worktree`): within a minute
    /// of the run starting, the hub picks "Yes, I trust this folder" (the node moves the
    /// highlight there first, then presses Enter). Once per run: if the prompt is still
    /// there afterwards it becomes an ordinary approval for the owner.
    pub(super) async fn auto_trust_bot_folder(&self, machine_id: &str, terminal_id: &str) {
        let run = {
            let Ok(db) = self.db.get() else { return };
            let Ok(Some(run)) = agent_runs::latest_for_terminal(&db, terminal_id) else { return };
            if !self.auto_trusts(&db, &run) {
                return;
            }
            run
        };
        if !(self.machine_supports(machine_id, AGENT_KEYS_CAPABILITY).await
            && self.machine_supports(machine_id, AGENT_CHOOSE_CAPABILITY).await)
        {
            return;
        }
        if !self.folder_trust_auto.lock().unwrap().insert(run.id.clone()) {
            return;
        }
        let sent = self
            .send_to_machine(
                machine_id,
                HubToMachine::SendAgentKeys {
                    terminal_id: terminal_id.to_string(),
                    keys: vec![AgentKey::Choose(FOLDER_TRUST_YES.to_string())],
                },
            )
            .await;
        match sent {
            Ok(()) => tracing::info!(run_id = %run.id, terminal_id, "trusted the folder for a Bot run"),
            Err(error) => tracing::warn!(run_id = %run.id, terminal_id, "could not trust the folder for a Bot run: {error}"),
        }
    }

    /// The agent in a terminal said something about its run, through its hooks or its own
    /// report. A run opens for it if none is open (hooks often beat the 5-second poll).
    pub(super) async fn on_agent_signal(
        &self,
        machine_id: &str,
        terminal_id: &str,
        agent: Option<RunAgent>,
        source: &str,
        signal: AgentSignal,
    ) {
        let (user_id, cwd) = {
            let machines = self.machines.lock().await;
            let Some(conn) = machines.get(machine_id) else {
                return;
            };
            let Some(terminal) = conn.terminals.get(terminal_id) else {
                return;
            };
            (conn.user_id.clone(), terminal.cwd.clone())
        };
        let queue_dispatch = matches!(
            &signal,
            AgentSignal::Idle
                | AgentSignal::Report {
                    kind: AgentReportKind::Finished,
                    ..
                }
        );
        let queue_pause = matches!(
            &signal,
            AgentSignal::Report {
                kind: AgentReportKind::Blocked,
                ..
            }
        );
        let Ok(db) = self.db.get() else { return };
        let latest = match agent_runs::latest_for_terminal(&db, terminal_id) {
            Ok(latest) => latest,
            Err(e) => {
                tracing::warn!("Failed to update agent runs of {}: {}", terminal_id, e);
                return;
            }
        };
        // Ignore hook signals from a different engine than the terminal's open run
        // (e.g. a nested `claude -p` subprocess firing Claude hooks inside a host
        // Antigravity or Codex session) before mutating status or work item progress.
        if source == "hooks" {
            if let (Some(sig_agent), Some(open_run)) = (
                agent,
                latest.as_ref().filter(|run| run.ended_at.is_none()),
            ) {
                if open_run.agent != RunAgent::Other && sig_agent != open_run.agent {
                    tracing::debug!(
                        terminal_id,
                        run_id = %open_run.id,
                        run_agent = ?open_run.agent,
                        signal_agent = ?sig_agent,
                        "ignoring mismatched-engine hook signal for open agent run"
                    );
                    return;
                }
            }
        }
        // What the agent reported itself also goes into the log of the Bot work item
        // this terminal is on (deduplicated, merged within a minute).
        if let Some(uid) = user_id.as_deref() {
            sync_work_item_progress(&db, uid, terminal_id, &signal);
        }
        if matches!(signal, AgentSignal::Milestone { .. }) {
            return;
        }
        let mut todo_changed = Vec::new();
        let result = (|| -> rusqlite::Result<Vec<AgentRunRow>> {
            let (run, opened) = match latest.clone().filter(|run| run.ended_at.is_none()) {
                Some(run) => (run, false),
                // Nothing to open a run for: an unknown signal, or a finish with no work open
                None if matches!(
                    signal,
                    AgentSignal::Other
                        | AgentSignal::Report {
                            kind: AgentReportKind::Finished,
                            ..
                        }
                ) =>
                {
                    return Ok(Vec::new())
                }
                // The rest of the turn that handed its work over isn't new work: that's
                // what comes after it stopped, the next prompt
                None if after_handover(&db, latest.as_ref(), &signal)? => {
                    return Ok(Vec::new())
                }
                // Its machine (or the Hub) went away mid-run and the same agent is still
                // talking from the terminal: its hooks often beat the agent poll after a
                // reconnect, so carry the Gone run on here too rather than open a stray
                // run that would leave the Gone one (and its orchestration) behind.
                None if latest.as_ref().is_some_and(|run| {
                    run.status == AgentRunStatus::Gone
                        && agent.map_or(true, |agent| agent == run.agent)
                }) =>
                {
                    let gone = latest.clone().expect("checked above");
                    match resume_from_gone(&db, &gone.id, None)? {
                        Some(run) => (run, true),
                        None => return Ok(Vec::new()),
                    }
                }
                None => {
                    let run = agent_runs::insert(
                        &db,
                        machine_id,
                        terminal_id,
                        agent.unwrap_or(RunAgent::Other),
                        &cwd,
                        AgentRunStatus::Working,
                    )?;
                    inherit(&db, &run.id, latest.as_ref())?;
                    (run, true)
                }
            };
            let status_to = |status: AgentRunStatus| -> rusqlite::Result<Option<AgentRunRow>> {
                agent_runs::insert_event(
                    &db,
                    &run.id,
                    "status",
                    &serde_json::json!({ "status": status, "source": source }),
                )?;
                agent_runs::set_status(&db, &run.id, status)
            };
            let changed = match signal {
                AgentSignal::Working | AgentSignal::Idle => {
                    let status = if signal == AgentSignal::Working {
                        AgentRunStatus::Working
                    } else {
                        AgentRunStatus::Idle
                    };
                    let answered = agent_runs::resolve_open_request(&db, &run.id, "answered")?;
                    if answered || run.status != status {
                        status_to(status)?
                    } else {
                        None
                    }
                }
                AgentSignal::Waiting {
                    request,
                    prompt,
                    options,
                } => {
                    agent_runs::insert_request(
                        &db,
                        &run.id,
                        request,
                        prompt.as_deref(),
                        &options,
                        source,
                    )?;
                    agent_runs::insert_event(
                        &db,
                        &run.id,
                        "request",
                        &serde_json::json!({ "request": request, "prompt": prompt, "options": options, "source": source }),
                    )?;
                    agent_runs::set_status(&db, &run.id, AgentRunStatus::Waiting)?
                }
                AgentSignal::Progress(progress) => {
                    if run.progress.as_ref() != Some(&progress) {
                        agent_runs::set_progress(&db, &run.id, &progress)?
                    } else {
                        None
                    }
                }
                AgentSignal::Report { kind, text, link } => {
                    agent_runs::insert_event(
                        &db,
                        &run.id,
                        "report",
                        &serde_json::json!({ "kind": kind, "text": agent_runs::clip(&text), "link": link, "source": source }),
                    )?;
                    let reported =
                        agent_runs::set_report(&db, &run.id, kind, &text, link.as_deref())?;
                    // A local task handed to this run keeps up with it (Cloud tasks do on Cloud)
                    if let Some(uid) = user_id.as_deref() {
                        match crate::todo_runs::on_report(&db, uid, run.external_ref.as_deref(), kind, &text) {
                            Ok(Some(todo)) => todo_changed.push(todo),
                            Ok(None) => {}
                            Err(error) => tracing::warn!(run_id = %run.id, "could not update the run's todo: {error}"),
                        }
                    }
                    match kind {
                        // It stopped and needs help: it waits for instructions
                        AgentReportKind::Blocked => {
                            agent_runs::resolve_open_request(&db, &run.id, "blocked")?;
                            status_to(AgentRunStatus::Idle)?
                        }
                        AgentReportKind::Finished => status_to(AgentRunStatus::Done)?,
                        _ => reported,
                    }
                }
                AgentSignal::Milestone { .. } | AgentSignal::Other => None,
            };
            Ok(match (changed, opened) {
                (Some(row), _) => vec![row],
                (None, true) => agent_runs::find(&db, &run.id)?.into_iter().collect(),
                (None, false) => Vec::new(),
            })
        })();
        let terminal_ready_for_delivery =
            self.terminal_ready_for_prompt_delivery(&db, terminal_id);
        self.announce_runs(user_id.clone(), &db, result, terminal_id);
        drop(db);
        if let Some(uid) = user_id.as_deref() {
            for todo in todo_changed {
                self.publish_todo_updated(uid, todo);
            }
            if queue_dispatch && terminal_ready_for_delivery {
                if self.flush_pending_bot_model_switch(terminal_id).await {
                    return;
                }
                self.try_dispatch_next_queued_prompt(uid, machine_id, terminal_id)
                    .await;
                // Also a safe moment to tell a Bot what the owner answered
                self.deliver_bot_asks_for_terminal(terminal_id).await;
                self.deliver_dossier_notices_for_terminal(terminal_id).await;
                self.deliver_bot_messages_for_terminal(terminal_id).await;
                self.deliver_orchestration_mail_for_terminal(terminal_id).await;
            } else if queue_pause {
                self.pause_prompt_queue_if_non_empty(uid, terminal_id, "Agent reported blocked");
            }
        }
    }

    /// A person answers a run's open request: the answer is typed into its terminal by
    /// the node. The request stays open until the agent's signals show it moved on, but
    /// a second answer is refused so nothing is typed twice.
    pub async fn answer_agent_run(
        &self,
        user_id: &str,
        run_id: &str,
        answer: AgentAnswer,
    ) -> Result<AgentRunInfo, AnswerError> {
        let (run, request) = {
            let db = self.db.get().map_err(|_| AnswerError::Internal)?;
            let run =
                agent_runs::find_for_user(&db, run_id, user_id)?.ok_or(AnswerError::NotFound)?;
            if run.ended_at.is_some() {
                return Err(AnswerError::Conflict("This agent run has ended"));
            }
            let request = agent_runs::open_request(&db, &run.id)?
                .filter(|request| request.id == answer.request_id)
                .ok_or(AnswerError::Conflict(
                    "This request isn't waiting for an answer any more",
                ))?;
            if request.answer_sent_at_ms.is_some() {
                return Err(AnswerError::Conflict(
                    "An answer was already sent; check the terminal",
                ));
            }
            (run, request)
        };
        let terminal_id = run.terminal_id.clone().ok_or(AnswerError::Conflict(
            "This run has no terminal to answer in",
        ))?;
        let keys = keys_for(&request, &answer)?;
        if !self.user_can_access_machine(user_id, &run.machine_id).await {
            return Err(AnswerError::Unavailable("The machine is offline"));
        }
        let choosing = keys.iter().any(|key| matches!(key, AgentKey::Choose(_)));
        if !self
            .machine_supports(&run.machine_id, AGENT_KEYS_CAPABILITY)
            .await
            || (choosing && !self.machine_supports(&run.machine_id, AGENT_CHOOSE_CAPABILITY).await)
        {
            return Err(AnswerError::Unavailable(
                "Update Offdesk on that machine to answer from here",
            ));
        }
        let device = answer
            .device_id
            .as_deref()
            .filter(|device| !device.is_empty());
        if !super::control_action_allowed(
            self.get_controller(user_id, &run.machine_id).as_deref(),
            device,
        ) {
            return Err(AnswerError::Conflict("Take control of the machine first"));
        }

        let summary = serde_json::json!({ "approve": answer.approve, "option_id": answer.option_id, "text": answer.text, "device_id": device });
        let db = self.db.get().map_err(|_| AnswerError::Internal)?;
        if !agent_runs::mark_answer_sent(&db, &request.id, &summary)? {
            return Err(AnswerError::Conflict(
                "An answer was already sent; check the terminal",
            ));
        }
        if self
            .send_to_machine(
                &run.machine_id,
                HubToMachine::SendAgentKeys { terminal_id, keys },
            )
            .await
            .is_err()
        {
            db.execute(
                "UPDATE agent_run_requests SET answered_at = NULL, answer = NULL WHERE id = ?1",
                rusqlite::params![request.id],
            )?;
            return Err(AnswerError::Unavailable("The machine is offline"));
        }
        agent_runs::insert_event(
            &db,
            &run.id,
            "answer",
            &serde_json::json!({ "request_id": request.id, "answer": summary }),
        )?;
        // Declining (Escape) cancels the call and ends the agent's turn, and nothing says
        // so: Claude Code fires no hook when it's interrupted (seen in a real session). The
        // request is over and the run waits for its next instruction
        if request.kind == AgentRequestKind::Approval && answer.approve == Some(false) {
            agent_runs::resolve_open_request(&db, &run.id, "declined")?;
            agent_runs::insert_event(
                &db,
                &run.id,
                "status",
                &serde_json::json!({ "status": AgentRunStatus::Idle, "source": "answer" }),
            )?;
            agent_runs::set_status(&db, &run.id, AgentRunStatus::Idle)?;
        }
        let row = agent_runs::find(&db, &run.id)?.ok_or(AnswerError::NotFound)?;
        let info = agent_runs::to_info(&db, &row)?;
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::AgentRunUpdated { run: info.clone() },
        );
        Ok(info)
    }

    /// The conversation of a run's agent, read by its node from the agent's own session
    /// file: the last `limit` messages, or those after `after`. A run that ended has
    /// none any more (its agent's session is no longer in the terminal).
    pub async fn agent_run_conversation(
        &self,
        user_id: &str,
        run_id: &str,
        after: Option<String>,
        limit: u32,
    ) -> Result<offdesk_protocol::AgentConversation, AnswerError> {
        let run = {
            let db = self.db.get().map_err(|_| AnswerError::Internal)?;
            agent_runs::find_for_user(&db, run_id, user_id)?.ok_or(AnswerError::NotFound)?
        };
        let Some(terminal_id) = run.terminal_id.clone() else {
            return Ok(offdesk_protocol::AgentConversation::default());
        };
        let read = self
            .terminal_transcript(user_id, &run.machine_id, &terminal_id, after, None, limit)
            .await;
        if run.ended_at.is_none() {
            return read;
        }
        // Ended, often only because it sat idle and was put to sleep: what was said is still on
        // the computer and is read from there. One that left nothing to read is empty, not an
        // error.
        Ok(read.unwrap_or_default())
    }

    /// Read the coding-agent conversation for any terminal directly by
    /// `(machine_id, terminal_id)` — works even without an `agent_run` row, across `/resume`,
    /// and offline for hibernated Bots via `HubToMachine::LocalSessionTranscript` with zero wake.
    pub async fn terminal_transcript(
        &self,
        user_id: &str,
        machine_id: &str,
        terminal_id: &str,
        after: Option<String>,
        before: Option<String>,
        limit: u32,
    ) -> Result<offdesk_protocol::AgentConversation, AnswerError> {
        let machine_online = self.user_can_access_machine(user_id, machine_id).await;

        // If the terminal is hibernated (not live in `conn.terminals`) and we have a stored
        // `(agent, agent_session_ref)` on its Bot or hibernated `terminal_sessions` row,
        // serve its transcript directly from disk via `LocalSessionTranscript` without waking it.
        // For structured `agent_sessions` rows, also allow reading Hub SQLite `agent_session_events`
        // even when the machine WS is currently offline.
        let (is_live, machine_has_live_terminals) = if machine_online {
            let machines = self.machines.lock().await;
            machines
                .get(machine_id)
                .map(|conn| {
                    (
                        conn.terminals.contains_key(terminal_id),
                        !conn.terminals.is_empty(),
                    )
                })
                .unwrap_or((false, false))
        } else {
            (false, false)
        };
        if !is_live {
            // Check whether `terminal_id` is a native structured `agent_sessions` row first.
            // Structured sessions read their full native transcript from disk via
            // `LocalSessionTranscript` when online (preserving 100% of pre-switch PTY history + new
            // structured turns, tool calls, usage, and Swarm members), falling back to Hub SQLite
            // `agent_session_events` when offline or before the first native transcript flush.
            let structured_ref = self.db.get().ok().and_then(|db| {
                let sess = crate::db::agent_sessions::find_session(&db, terminal_id)
                    .ok()
                    .flatten()
                    .filter(|s| s.user_id == user_id && s.machine_id == machine_id)?;
                let kind = crate::db::agent_sessions::kind_from_name(&sess.agent_kind);
                let agent = super::structured_bots::agent_kind_to_run_agent(kind);
                let native_ref = sess
                    .acp_session_id
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && offdesk_protocol::is_session_id(s))
                    .map(str::to_string)
                    .or_else(|| {
                        crate::db::terminal_bots::find_active_bot_by_structured_session(
                            &db,
                            &sess.id,
                        )
                        .ok()
                        .flatten()
                        .and_then(|bot| bot.agent_session_ref)
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty() && offdesk_protocol::is_session_id(s))
                    });
                Some((sess.id, sess.status, agent, native_ref))
            });
            if let Some((sess_id, sess_status, agent, native_ref)) = structured_ref {
                if machine_online {
                    if let (Some(agent), Some(native_ref)) = (agent, native_ref) {
                        if self
                            .machine_supports(machine_id, LOCAL_SESSIONS_CAPABILITY)
                            .await
                        {
                            if let Ok(mut conv) = self
                                .local_session_conversation(
                                    user_id,
                                    machine_id,
                                    agent,
                                    &native_ref,
                                    after.clone(),
                                    before.clone(),
                                    limit,
                                )
                                .await
                            {
                                // Preserve Hub-synthesized trailing interruption/error notices
                                // (e.g. `本轮生成被中断（服务重启或连接断开）`) that do not exist in
                                // the agent's local on-disk transcript file.
                                // Only synthesize on full-tail reads (`after.is_none() && before.is_none()`)
                                // when the session is NOT already running a new turn: on incremental
                                // `after` polls `conv.messages` can be empty (`last_disk_at == 0`), which
                                // would falsely re-append an old interruption notice after newer messages.
                                if before.is_none()
                                    && after.is_none()
                                    && !matches!(sess_status.as_str(), "working" | "starting")
                                {
                                    if let Some(err_msg) = self.db.get().ok().and_then(|conn| {
                                        let (seq, raw_json, created_at_ms) =
                                            crate::db::agent_sessions::latest_event_with_timestamp(
                                                &conn, &sess_id,
                                            )
                                            .ok()
                                            .flatten()?;
                                        let ev =
                                            serde_json::from_str::<offdesk_protocol::AgentEvent>(
                                                &raw_json,
                                            )
                                            .ok()?;
                                        let offdesk_protocol::AgentEvent::Error { message } = ev
                                        else {
                                            return None;
                                        };
                                        let trimmed = message.trim();
                                        if trimmed.is_empty() {
                                            return None;
                                        }
                                        let err_id = format!("hub-error-{seq}");
                                        if after.as_deref() == Some(err_id.as_str()) {
                                            return None;
                                        }
                                        let last_disk_at = conv
                                            .messages
                                            .last()
                                            .and_then(|m| m.at_ms)
                                            .unwrap_or(0);
                                        if created_at_ms > 0 && last_disk_at > created_at_ms + 2_000
                                        {
                                            return None;
                                        }
                                        Some(offdesk_protocol::AgentMessage {
                                            id: err_id,
                                            role: offdesk_protocol::AgentMessageRole::Agent,
                                            text: format!("⚠️ {trimmed}"),
                                            at_ms: (created_at_ms > 0).then_some(created_at_ms),
                                            tool_name: None,
                                            questions: None,
                                            plan: None,
                                        })
                                    }) {
                                        if !conv.messages.iter().any(|m| m.id == err_msg.id) {
                                            conv.messages.push(err_msg);
                                            conv.found = true;
                                        }
                                    }
                                }
                                if conv.found && (!conv.messages.is_empty() || after.is_some()) {
                                    return Ok(conv);
                                }
                            }
                        }
                    }
                }
                let page = self
                    .db
                    .get()
                    .ok()
                    .map(|conn| {
                        super::structured_bots::extract_structured_session_messages_page(
                            &conn,
                            &sess_id,
                            after.as_deref(),
                            before.as_deref(),
                            limit as usize,
                        )
                    })
                    .unwrap_or(super::structured_bots::StructuredTranscriptPage {
                        found: false,
                        messages: Vec::new(),
                        has_earlier: false,
                        reset: false,
                    });
                return Ok(offdesk_protocol::AgentConversation {
                    found: page.found,
                    messages: page.messages,
                    usage: None,
                    reset: page.reset,
                    has_earlier: Some(page.has_earlier),
                    swarm_members: Vec::new(),
                    swarm_overview: None,
                });
            }

            if !machine_online {
                return Err(AnswerError::Unavailable("The machine is offline"));
            }

            let offline_ref = self.db.get().ok().and_then(|db| {
                if let Some(bot) =
                    crate::db::terminal_bots::find_bot_for_terminal(&db, user_id, terminal_id)
                        .ok()
                        .flatten()
                {
                    // Only the Bot's primary terminal owns `bot.agent_session_ref` and `bot.sleep_state`;
                    // parallel sub-sessions in `terminal_bot_sessions` must NEVER inherit the primary
                    // session's transcript, and instead use their own `terminal_sessions` snapshot
                    // persisted when that sub-session hibernated.
                    if bot.terminal_id != terminal_id {
                        let ts = crate::db::terminal_sessions::find_by_id(&db, terminal_id)
                            .ok()
                            .flatten()?;
                        if ts.hibernated_at.is_none() {
                            return None;
                        }
                        let session_id = ts
                            .agent_session_ref
                            .as_deref()
                            .map(str::trim)
                            .filter(|s| !s.is_empty() && offdesk_protocol::is_session_id(s))
                            .map(str::to_string);
                        let snap: Option<crate::db::terminal_bots::BotResumeSnapshot> = ts
                            .resume_json
                            .as_deref()
                            .and_then(|raw| serde_json::from_str(raw).ok());
                        let agent = snap
                            .as_ref()
                            .and_then(|s| s.agent)
                            .or_else(|| bot.engine.as_deref().map(RunAgent::from_name))
                            .or_else(|| {
                                agent_runs::latest_for_terminal(&db, terminal_id)
                                    .ok()
                                    .flatten()
                                    .map(|r| r.agent)
                            });
                        return Some((agent, session_id));
                    }
                    let session_hibernated =
                        crate::db::terminal_sessions::is_hibernated(&db, terminal_id)
                            .unwrap_or(false);
                    if !session_hibernated
                        && !matches!(
                            bot.sleep_state,
                            offdesk_protocol::BotSleepState::Hibernated
                                | offdesk_protocol::BotSleepState::WakeFailed
                                | offdesk_protocol::BotSleepState::Waking
                        )
                    {
                        return None;
                    }
                    let session_id = bot
                        .agent_session_ref
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty() && offdesk_protocol::is_session_id(s))
                        .map(str::to_string);
                    let agent = bot
                        .parsed_resume()
                        .and_then(|s| s.agent)
                        .or_else(|| bot.engine.as_deref().map(RunAgent::from_name))
                        .or_else(|| {
                            agent_runs::latest_for_terminal(&db, terminal_id)
                                .ok()
                                .flatten()
                                .map(|r| r.agent)
                        });
                    return Some((agent, session_id));
                }

                // Non-Bot / side-chat hibernated terminal with persisted offline session ref.
                let ts = crate::db::terminal_sessions::find_by_id(&db, terminal_id)
                    .ok()
                    .flatten()?;
                if ts.hibernated_at.is_none() {
                    return None;
                }
                let session_id = ts
                    .agent_session_ref
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && offdesk_protocol::is_session_id(s))
                    .map(str::to_string);
                let snap: Option<crate::db::terminal_bots::BotResumeSnapshot> = ts
                    .resume_json
                    .as_deref()
                    .and_then(|raw| serde_json::from_str(raw).ok());
                let agent = snap.as_ref().and_then(|s| s.agent).or_else(|| {
                    agent_runs::latest_for_terminal(&db, terminal_id)
                        .ok()
                        .flatten()
                        .map(|r| r.agent)
                });
                Some((agent, session_id))
            });
            if let Some((agent, session_id)) = offline_ref {
                if let (Some(agent), Some(session_id)) = (agent, session_id) {
                    if self
                        .machine_supports(machine_id, LOCAL_SESSIONS_CAPABILITY)
                        .await
                    {
                        return self
                            .local_session_conversation(
                                user_id,
                                machine_id,
                                agent,
                                &session_id,
                                after,
                                before,
                                limit,
                            )
                            .await;
                    }
                } else {
                    // Zero-turn hibernated Bot/terminal with no saved session id yet: return empty
                    // transcript cleanly without waking or failing.
                    return Ok(offdesk_protocol::AgentConversation::default());
                }
            } else if machine_has_live_terminals {
                // Hub already holds the live terminal roster for this machine and this ID is
                // neither live nor hibernated: short-circuit cleanly with zero Machine WS RPCs
                // and no "no terminal" WARN storm.
                return Ok(offdesk_protocol::AgentConversation::default());
            }
        }

        if !self
            .machine_supports(machine_id, AGENT_TRANSCRIPT_CAPABILITY)
            .await
        {
            return Err(AnswerError::Unavailable(
                "Update Offdesk on that machine to see the conversation here",
            ));
        }
        let request_id = uuid::Uuid::new_v4().to_string();
        let rx = self.register_pending(&request_id).await;
        let message = HubToMachine::AgentTranscript {
            request_id: request_id.clone(),
            terminal_id: terminal_id.to_string(),
            after,
            before,
            limit: limit.clamp(1, 200),
        };
        if self
            .send_to_machine(machine_id, message)
            .await
            .is_err()
        {
            self.remove_pending(&request_id).await;
            return Err(AnswerError::Unavailable("The machine is offline"));
        }
        match tokio::time::timeout(std::time::Duration::from_secs(10), rx).await {
            Ok(Ok(Ok(super::PendingResult::AgentTranscript(conversation)))) => Ok(conversation),
            Ok(Ok(Err(error))) => {
                tracing::warn!("terminal {terminal_id} transcript: {error}");
                Err(AnswerError::Unavailable(
                    "The machine couldn't read the conversation",
                ))
            }
            Ok(Ok(Ok(_))) => Err(AnswerError::Internal),
            Ok(Err(_)) | Err(_) => {
                self.remove_pending(&request_id).await;
                Err(AnswerError::Unavailable(
                    "The machine didn't answer in time",
                ))
            }
        }
    }

    /// The person's own recent agent sessions on a machine that no Offdesk terminal runs
    /// (`LocalSession`), written to in the last `days` days.
    pub async fn local_sessions(
        &self,
        user_id: &str,
        machine_id: &str,
        days: u32,
        limit: u32,
    ) -> Result<Vec<offdesk_protocol::LocalSession>, AnswerError> {
        self.local_sessions_ready(user_id, machine_id).await?;
        let since_ms =
            chrono::Utc::now().timestamp_millis() - i64::from(days.clamp(1, 30)) * 86_400_000;
        let request_id = uuid::Uuid::new_v4().to_string();
        let message = HubToMachine::LocalSessions {
            request_id: request_id.clone(),
            since_ms,
            limit: limit.clamp(1, 100),
        };
        match self.ask_machine(machine_id, &request_id, message).await? {
            super::PendingResult::LocalSessions(sessions) => Ok(sessions),
            _ => Err(AnswerError::Internal),
        }
    }

    /// One of those sessions' conversation, as `agent_run_conversation` reads a run's.
    pub async fn local_session_conversation(
        &self,
        user_id: &str,
        machine_id: &str,
        agent: RunAgent,
        session_id: &str,
        after: Option<String>,
        before: Option<String>,
        limit: u32,
    ) -> Result<offdesk_protocol::AgentConversation, AnswerError> {
        if !offdesk_protocol::is_session_id(session_id) {
            return Err(AnswerError::NotFound);
        }
        self.local_sessions_ready(user_id, machine_id).await?;
        let request_id = uuid::Uuid::new_v4().to_string();
        let message = HubToMachine::LocalSessionTranscript {
            request_id: request_id.clone(),
            agent,
            session_id: session_id.to_string(),
            after,
            before,
            limit: limit.clamp(1, 200),
        };
        match self.ask_machine(machine_id, &request_id, message).await? {
            super::PendingResult::AgentTranscript(conversation) => Ok(conversation),
            _ => Err(AnswerError::Internal),
        }
    }

    async fn local_sessions_ready(&self, user_id: &str, machine_id: &str) -> Result<(), AnswerError> {
        if !self.user_can_access_machine(user_id, machine_id).await {
            return Err(AnswerError::Unavailable("The machine is offline"));
        }
        if !self
            .machine_supports(machine_id, LOCAL_SESSIONS_CAPABILITY)
            .await
        {
            return Err(AnswerError::Unavailable(
                "Update Offdesk on that machine to see its sessions here",
            ));
        }
        Ok(())
    }

    /// Sends a request to a node and waits for its answer (10 s).
    async fn ask_machine(
        &self,
        machine_id: &str,
        request_id: &str,
        message: HubToMachine,
    ) -> Result<super::PendingResult, AnswerError> {
        let rx = self.register_pending(request_id).await;
        if self.send_to_machine(machine_id, message).await.is_err() {
            self.remove_pending(request_id).await;
            return Err(AnswerError::Unavailable("The machine is offline"));
        }
        match tokio::time::timeout(std::time::Duration::from_secs(10), rx).await {
            Ok(Ok(Ok(result))) => Ok(result),
            Ok(Ok(Err(error))) => {
                tracing::warn!("machine {machine_id} sessions: {error}");
                Err(AnswerError::Unavailable(
                    "The machine couldn't read its sessions",
                ))
            }
            Ok(Err(_)) | Err(_) => {
                self.remove_pending(request_id).await;
                Err(AnswerError::Unavailable(
                    "The machine didn't answer in time",
                ))
            }
        }
    }

    /// A person sends a run's agent a message: the node types it into its terminal and
    /// presses Enter, as if they typed it there. Not while it waits on a request (that
    /// takes an answer) or before the agent has started. Line breaks become spaces.
    pub async fn message_agent_run(
        &self,
        user_id: &str,
        run_id: &str,
        message: offdesk_protocol::AgentRunMessage,
    ) -> Result<AgentRunInfo, AnswerError> {
        let text = message
            .text
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        let key = AgentKey::Text(text.clone());
        if !key.is_allowed() {
            return Err(AnswerError::BadRequest(
                "Write a message of at most 2000 characters",
            ));
        }
        let run = {
            let db = self.db.get().map_err(|_| AnswerError::Internal)?;
            let run =
                agent_runs::find_for_user(&db, run_id, user_id)?.ok_or(AnswerError::NotFound)?;
            if run.ended_at.is_some() {
                return Err(AnswerError::Conflict("This agent run has ended"));
            }
            if run.status == AgentRunStatus::Starting {
                return Err(AnswerError::Conflict("The agent hasn't started yet"));
            }
            if agent_runs::open_request(&db, &run.id)?
                .is_some_and(|request| request.answer_sent_at_ms.is_none())
            {
                return Err(AnswerError::Conflict(
                    "It's waiting on a request; answer that first",
                ));
            }
            run
        };
        let terminal_id = run
            .terminal_id
            .clone()
            .ok_or(AnswerError::Conflict("This run has no terminal to type in"))?;
        if !self.user_can_access_machine(user_id, &run.machine_id).await {
            return Err(AnswerError::Unavailable("The machine is offline"));
        }
        if !self
            .machine_supports(&run.machine_id, AGENT_KEYS_CAPABILITY)
            .await
        {
            return Err(AnswerError::Unavailable(
                "Update Offdesk on that machine to send messages from here",
            ));
        }
        let device = message
            .device_id
            .as_deref()
            .filter(|device| !device.is_empty());
        if !super::control_action_allowed(
            self.get_controller(user_id, &run.machine_id).as_deref(),
            device,
        ) {
            return Err(AnswerError::Conflict("Take control of the machine first"));
        }
        if self
            .send_to_machine(
                &run.machine_id,
                HubToMachine::SendAgentKeys {
                    terminal_id,
                    keys: vec![key, AgentKey::Enter],
                },
            )
            .await
            .is_err()
        {
            return Err(AnswerError::Unavailable("The machine is offline"));
        }
        let db = self.db.get().map_err(|_| AnswerError::Internal)?;
        agent_runs::insert_event(
            &db,
            &run.id,
            "message",
            &serde_json::json!({ "text": text, "device_id": device }),
        )?;
        let row = agent_runs::find(&db, &run.id)?.ok_or(AnswerError::NotFound)?;
        let info = agent_runs::to_info(&db, &row)?;
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::AgentRunUpdated { run: info.clone() },
        );
        Ok(info)
    }

    /// Starts a coding agent in a new terminal: the node builds its command from `start`
    /// (the prompt is one argument, never shell syntax) and the run waits in Starting
    /// until the agent shows up there. The caller has checked the machine and control.
    pub async fn start_agent_run(
        &self,
        user_id: &str,
        start: StartAgentRun,
        opened_by: Option<TerminalOpener>,
        allowed_dirs: Option<Vec<String>>,
    ) -> Result<(AgentRunInfo, TerminalInfo), StartError> {
        let bad = |reason: &str| StartError::BadRequest(reason.to_string());
        let cwd = start.cwd.trim();
        if cwd.is_empty() {
            return Err(bad("Choose the folder to start in"));
        }
        let label = AgentStart::normalize_label(start.label.as_deref().unwrap_or("")).map_err(bad)?;
        let agent_start = AgentStart {
            fork_of: start
                .fork_of
                .as_deref()
                .map(str::trim)
                .filter(|id| !id.is_empty())
                .map(str::to_string),
            run_id: uuid::Uuid::new_v4().to_string(),
            agent: start.agent,
            prompt: AgentStart::normalize_prompt(start.prompt.as_deref().unwrap_or("")).map_err(bad)?,
            permission_mode: if start.sandbox.is_some() {
                start.permission_mode
            } else {
                start
                    .permission_mode
                    .or(Some(offdesk_protocol::AgentPermissionMode::Auto))
            },
            external_ref: AgentStart::normalize_label(start.external_ref.as_deref().unwrap_or(""))
                .map_err(bad)?,
            allowed_dirs,
            resume: start
                .resume
                .as_deref()
                .map(str::trim)
                .filter(|id| !id.is_empty())
                .map(str::to_string),
            bot: start.bot,
            worktree: start.worktree,
            manager: start.manager,
            label: label.clone(),
            model: AgentStart::normalize_cli_token(start.model.as_deref().unwrap_or(""))
                .map_err(bad)?,
            effort: AgentStart::normalize_cli_token(start.effort.as_deref().unwrap_or(""))
                .map_err(bad)?,
            sandbox: start.sandbox.clone(),
        };
        agent_start.validate().map_err(bad)?;
        if start.manager && !start.bot {
            return Err(bad("A manager has to be started as a Bot"));
        }
        if agent_start.worktree && agent_start.resume.is_some() {
            return Err(bad("A continued session can't start in a new worktree"));
        }
        if let Some(parent) = &agent_start.fork_of {
            if agent_start.resume.is_some() {
                return Err(bad("A branch can't also continue a session"));
            }
            if agent_start.worktree {
                return Err(bad("A branch can't start in a new worktree"));
            }
            // The conversation it branches off runs on the same machine
            if !self
                .list_terminals(Some(&start.machine_id))
                .await
                .iter()
                .any(|terminal| &terminal.id == parent)
            {
                return Err(bad("That conversation isn't running on this machine"));
            }
            if !self
                .machine_supports(&start.machine_id, AGENT_FORK_CAPABILITY)
                .await
            {
                return Err(StartError::Unavailable(
                    "Update Offdesk on that machine to branch its conversations".to_string(),
                ));
            }
        }
        if agent_start.resume.is_some()
            && !self
                .machine_supports(&start.machine_id, LOCAL_SESSIONS_CAPABILITY)
                .await
        {
            return Err(StartError::Unavailable(
                "Update Offdesk on that machine to continue its sessions from here".to_string(),
            ));
        }
        // Only a node that locks a shared Bot down may start one
        if agent_start.sandbox.is_some()
            && !self
                .machine_supports(&start.machine_id, AGENT_SANDBOX_CAPABILITY)
                .await
        {
            return Err(StartError::Unavailable(
                "Update Offdesk on that machine to share its Bots".to_string(),
            ));
        }
        // Only a node that checks real paths can keep a token inside its folders
        if agent_start.allowed_dirs.is_some()
            && !self
                .machine_supports(&start.machine_id, AGENT_START_DIRS_CAPABILITY)
                .await
        {
            return Err(StartError::Unavailable(
                "Update Offdesk on that machine to start agents with this token".to_string(),
            ));
        }
        if !self
            .machine_supports(&start.machine_id, AGENT_START_CAPABILITY)
            .await
        {
            return Err(StartError::Unavailable(
                "Update Offdesk on that machine to start agents from here".to_string(),
            ));
        }

        let summary = serde_json::json!({
            "agent": agent_start.agent,
            "permission_mode": agent_start.permission_mode,
            "label": label,
            "external_ref": agent_start.external_ref,
            "prompt_chars": agent_start.prompt.as_deref().map_or(0, |p| p.chars().count()),
            "resume": agent_start.resume,
            "fork_of": agent_start.fork_of,
        });
        let (run_id, agent, external_ref) = (
            agent_start.run_id.clone(),
            agent_start.agent,
            agent_start.external_ref.clone(),
        );
        let terminal = self
            .create_terminal_with(
                &start.machine_id,
                cwd,
                START_SIZE.0,
                START_SIZE.1,
                None,
                opened_by,
                Some(agent_start),
            )
            .await
            .map_err(StartError::Machine)?;

        let db = self.db.get().map_err(|_| StartError::Internal)?;
        if let (Some(number), Some(task_id)) = (&external_ref, start.task_id.as_deref()) {
            crate::db::task_ids::learn(&db, user_id, number, task_id, now_ms())?;
        }
        // Its hooks may have beaten this here and opened a run already: that one it is
        let row = match agent_runs::latest_for_terminal(&db, &terminal.id)?
            .filter(|run| run.ended_at.is_none())
        {
            Some(run) => {
                db.execute(
                    "UPDATE agent_runs SET label = ?1, external_ref = ?2 WHERE id = ?3",
                    rusqlite::params![label, external_ref, run.id],
                )?;
                agent_runs::find(&db, &run.id)?.ok_or(StartError::Internal)?
            }
            None => agent_runs::insert_started(
                &db,
                &run_id,
                &start.machine_id,
                &terminal.id,
                agent,
                &terminal.cwd,
                label.as_deref(),
                external_ref.as_deref(),
            )?,
        };
        if start.bot {
            // So adopting this terminal later knows Claude already has its dossier hooks
            agent_runs::mark_bot(&db, &row.id)?;
        }
        if start.manager {
            agent_runs::mark_manager(&db, &row.id)?;
        }
        agent_runs::insert_event(&db, &row.id, "start", &summary)?;
        match crate::todo_runs::on_started(&db, user_id, row.external_ref.as_deref()) {
            Ok(Some(todo)) => self.publish_todo_updated(user_id, todo),
            Ok(None) => {}
            Err(error) => tracing::warn!(run_id = %row.id, "could not update the run's todo: {error}"),
        }
        let info = agent_runs::to_info(&db, &row)?;
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::AgentRunUpdated { run: info.clone() },
        );
        Ok((info, terminal))
    }

    /// A started run whose agent never showed up in `START_TIMEOUT` is an Error.
    pub fn expire_start(&self, user_id: &str, run_id: &str) {
        let Ok(db) = self.db.get() else { return };
        let result = (|| -> rusqlite::Result<Vec<AgentRunRow>> {
            match agent_runs::find(&db, run_id)? {
                Some(run) if run.status == AgentRunStatus::Starting => {
                    agent_runs::insert_event(
                        &db,
                        run_id,
                        "status",
                        &serde_json::json!({ "status": AgentRunStatus::Error, "source": "start", "reason": "The agent didn't start; see its terminal" }),
                    )?;
                    Ok(agent_runs::set_status(&db, run_id, AgentRunStatus::Error)?
                        .into_iter()
                        .collect())
                }
                _ => Ok(Vec::new()),
            }
        })();
        self.announce_runs(Some(user_id.to_string()), &db, result, run_id);
    }

    /// The coding agent CLIs a connected machine reported, or None while it's offline.
    pub async fn installed_agents(&self, machine_id: &str) -> Option<Vec<InstalledAgent>> {
        self.machines
            .lock()
            .await
            .get(machine_id)
            .map(|conn| conn.installed_agents.clone())
    }

    /// Remaining LLM usage snapshots across all known machines belonging to `user_id`.
    pub async fn model_usage_snapshots_for_user(
        &self,
        user_id: &str,
    ) -> Vec<offdesk_protocol::MachineModelUsageSnapshot> {
        let known = self.list_known_machines_for_user(user_id).await;
        let active_counts: std::collections::HashMap<(String, String), u32> = self
            .db
            .get()
            .ok()
            .and_then(|conn| {
                let mut stmt = conn
                    .prepare(
                        "SELECT machine_id, agent, COUNT(DISTINCT terminal_id) \
                         FROM agent_runs \
                         WHERE ended_at IS NULL \
                         GROUP BY machine_id, agent",
                    )
                    .ok()?;
                let rows = stmt
                    .query_map([], |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, u32>(2)?,
                        ))
                    })
                    .ok()?;
                let mut map = std::collections::HashMap::new();
                for r in rows.flatten() {
                    map.insert((r.0, r.1), r.2);
                }
                Some(map)
            })
            .unwrap_or_default();

        let machines = self.machines.lock().await;
        known
            .into_iter()
            .map(|info| {
                let conn = machines.get(&info.id);
                let usage = conn.and_then(|c| {
                    let mut u = c.latest_model_usage.clone()?;
                    for provider in &mut u.providers {
                        if provider.cli_version.is_none() {
                            provider.cli_version = c
                                .installed_agents
                                .iter()
                                .find(|a| a.agent == provider.agent)
                                .and_then(|a| a.version.as_deref())
                                .and_then(crate::versions::extract_semver);
                        }
                        if provider.latest_cli_version.is_none() {
                            provider.latest_cli_version =
                                crate::versions::latest_cli_version(provider.agent);
                        }
                        let active = active_counts
                            .get(&(info.id.clone(), provider.agent.as_str().to_string()))
                            .copied()
                            .unwrap_or(0);
                        provider.active_session_count = Some(active);
                    }
                    Some(u)
                });
                offdesk_protocol::MachineModelUsageSnapshot {
                    machine_id: info.id,
                    machine_name: info.name,
                    online: conn.is_some(),
                    node_version: conn.and_then(|c| c.version.clone()),
                    usage,
                }
            })
            .collect()
    }

    /// Returns `(node_version, os, home_dir)` for an online machine, or `None` if offline.
    pub async fn online_machine_upgrade_info(
        &self,
        machine_id: &str,
    ) -> Option<(Option<String>, String, String)> {
        let machines = self.machines.lock().await;
        let conn = machines.get(machine_id)?;
        Some((
            conn.version.clone(),
            conn.info.os.clone(),
            conn.info.home_dir.clone(),
        ))
    }

    /// Broadcasts a `BrowserEvent` to a specific user's connected clients.
    pub fn broadcast_to_user(&self, user_id: String, event: BrowserEvent) {
        self.send_event(Some(user_id), event);
    }

    /// A terminal's attention changed: its open run waits on a person while the screen
    /// shows a confirmation, and works again once it's gone.
    pub(super) fn on_run_attention(
        &self,
        user_id: Option<String>,
        terminal_id: &str,
        attention: Option<TerminalAttention>,
    ) {
        let Ok(db) = self.db.get() else { return };
        let result = (|| -> rusqlite::Result<Vec<AgentRunRow>> {
            let Some(run) = agent_runs::latest_for_terminal(&db, terminal_id)?
                .filter(|run| run.ended_at.is_none())
            else {
                return Ok(Vec::new());
            };
            let attention = self.bot_trust_filter(&db, &run, attention);
            match (attention, run.status) {
                (Some(_), status) if status != AgentRunStatus::Waiting => {
                    Ok(begin(&db, &run.id, attention)?.into_iter().collect())
                }
                (None, AgentRunStatus::Waiting) => {
                    agent_runs::resolve_open_request(&db, &run.id, "cleared")?;
                    Ok(
                        agent_runs::set_status(&db, &run.id, AgentRunStatus::Working)?
                            .into_iter()
                            .collect(),
                    )
                }
                _ => Ok(Vec::new()),
            }
        })();
        self.announce_runs(user_id, &db, result, terminal_id);
    }

    /// A run's own agent spoke up through the API (`OFFDESK_RUN_ID`, e.g. it posted
    /// orchestration mail): if the run went Gone over a reconnect while its agent kept
    /// running, carry it on. Only while it's still the latest run in a terminal the hub
    /// can reach now. Returns whether it was revived.
    pub async fn revive_reporting_run(&self, user_id: &str, run_id: &str) -> bool {
        let (terminal_id, run) = {
            let Ok(db) = self.db.get() else { return false };
            let Ok(Some(run)) = agent_runs::find_for_user(&db, run_id, user_id) else {
                return false;
            };
            if run.status != AgentRunStatus::Gone {
                return false;
            }
            let Some(terminal_id) = run.terminal_id.clone() else { return false };
            (terminal_id, run)
        };
        let Some(terminal) = self.find_user_terminal(user_id, &terminal_id).await else {
            return false;
        };
        if !terminal.reachable {
            return false;
        }
        let Ok(db) = self.db.get() else { return false };
        let result = (|| -> rusqlite::Result<Vec<AgentRunRow>> {
            match agent_runs::latest_for_terminal(&db, &terminal_id)? {
                Some(latest) if latest.id == run.id && latest.status == AgentRunStatus::Gone => {
                    Ok(resume_from_gone(&db, &run.id, terminal.attention)?.into_iter().collect())
                }
                _ => Ok(Vec::new()),
            }
        })();
        let revived = matches!(&result, Ok(rows) if !rows.is_empty());
        if revived {
            tracing::info!(run_id = %run.id, terminal_id, "carried a Gone run on: its agent reported in");
        }
        self.announce_runs(Some(user_id.to_string()), &db, result, &terminal_id);
        revived
    }

    /// A terminal closed (or its machine says it no longer exists): its open run is Gone.
    pub(crate) fn end_terminal_runs(&self, user_id: Option<String>, terminal_id: &str) {
        self.end_terminal_runs_with_status(user_id, terminal_id, AgentRunStatus::Gone);
    }

    /// A terminal hibernated cleanly: end its open run as Done (not Gone/Error).
    pub(super) fn end_terminal_runs_cleanly(&self, user_id: Option<String>, terminal_id: &str) {
        self.end_terminal_runs_with_status(user_id, terminal_id, AgentRunStatus::Done);
    }

    fn end_terminal_runs_with_status(
        &self,
        user_id: Option<String>,
        terminal_id: &str,
        status: AgentRunStatus,
    ) {
        let Ok(db) = self.db.get() else { return };
        let result = (|| -> rusqlite::Result<Vec<AgentRunRow>> {
            match agent_runs::latest_for_terminal(&db, terminal_id)?
                .filter(|run| run.ended_at.is_none())
            {
                Some(run) => Ok(agent_runs::set_status(&db, &run.id, status)?
                    .into_iter()
                    .collect()),
                None => Ok(Vec::new()),
            }
        })();
        self.announce_runs(user_id, &db, result, terminal_id);
    }

    /// A terminal's title changed: its open run is called something new (`AgentRunInfo::title`).
    pub(super) fn on_terminal_title(&self, user_id: Option<String>, terminal_id: &str) {
        let Ok(db) = self.db.get() else { return };
        let result = agent_runs::latest_for_terminal(&db, terminal_id)
            .map(|run| run.filter(|run| run.ended_at.is_none()).into_iter().collect());
        self.announce_runs(user_id, &db, result, terminal_id);
    }

    /// A machine disconnected: its open runs are Gone until it comes back.
    pub(super) fn end_machine_runs(&self, user_id: Option<String>, machine_id: &str) {
        let Ok(db) = self.db.get() else { return };
        let result = agent_runs::end_open_for_machine(&db, machine_id, AgentRunStatus::Gone);
        self.announce_runs(user_id, &db, result, machine_id);
    }

    /// Open runs and those ended in the last day, with the runs they came from, for the
    /// bootstrap snapshot.
    pub(super) fn runs_for_snapshot(&self, user_id: &str) -> Vec<offdesk_protocol::AgentRunInfo> {
        let Ok(db) = self.db.get() else {
            return Vec::new();
        };
        let since = crate::db::now_ms() - RECENT_RUNS_MS;
        agent_runs::list_for_user(&db, user_id, since, None, SNAPSHOT_RUN_LIMIT)
            .and_then(|rows| agent_runs::with_ancestors(&db, user_id, rows))
            .and_then(|rows| {
                rows.iter()
                    .map(|row| agent_runs::to_info(&db, row))
                    .collect()
            })
            .unwrap_or_else(|e| {
                tracing::warn!("Failed to list agent runs: {}", e);
                Vec::new()
            })
    }

    fn announce_runs(
        &self,
        user_id: Option<String>,
        db: &rusqlite::Connection,
        result: rusqlite::Result<Vec<AgentRunRow>>,
        subject: &str,
    ) {
        match result.and_then(|rows| {
            rows.iter()
                .map(|row| agent_runs::to_info(db, row))
                .collect::<rusqlite::Result<Vec<_>>>()
        }) {
            Ok(runs) => {
                for run in runs {
                    self.send_event(user_id.clone(), BrowserEvent::AgentRunUpdated { run });
                }
            }
            Err(e) => tracing::warn!("Failed to update agent runs of {}: {}", subject, e),
        }
    }
}

/// Whether a run ended by its agent reporting its work finished.
fn handed_over(run: &AgentRunRow) -> bool {
    run.ended_at.is_some()
        && matches!(&run.report, Some(report) if report.kind == AgentReportKind::Finished)
}

/// Whether a signal opens nothing because it's what's left of a handed-over turn. Its end
/// is noted on the run: work after it is new, and what needs a person always shows.
fn after_handover(
    db: &rusqlite::Connection,
    latest: Option<&AgentRunRow>,
    signal: &AgentSignal,
) -> rusqlite::Result<bool> {
    let Some(run) = latest.filter(|run| handed_over(run)) else {
        return Ok(false);
    };
    let ended = agent_runs::has_event(db, &run.id, TURN_ENDED)?;
    Ok(match signal {
        AgentSignal::Idle => {
            if !ended {
                agent_runs::insert_event(db, &run.id, TURN_ENDED, &serde_json::json!({}))?;
            }
            true
        }
        AgentSignal::Working | AgentSignal::Progress(_) => !ended,
        _ => false,
    })
}

/// What a new run in a terminal takes from the one before it. A run that ended on its own a
/// moment ago is the same work, whatever made it look over, so it stays on its task. After
/// a handover the task is with its person: later work there keeps the name, not the task.
fn inherit(
    db: &rusqlite::Connection,
    run_id: &str,
    previous: Option<&AgentRunRow>,
) -> rusqlite::Result<()> {
    let Some(previous) = previous else {
        return Ok(());
    };
    let moment_ago = previous
        .ended_at
        .is_some_and(|ended| now_ms() - ended < SAME_WORK_MS);
    if handed_over(previous) {
        agent_runs::set_origin(db, run_id, previous.label.as_deref(), None)
    } else if moment_ago {
        agent_runs::set_origin(
            db,
            run_id,
            previous.label.as_deref(),
            previous.external_ref.as_deref(),
        )
    } else {
        Ok(())
    }
}

/// Reopens a `Gone` run after a machine reconnect or Hub restart without
/// overwriting `updated_at`. Runs whose last recorded status was `Idle` resume
/// directly as `Idle` so the subsequent idle hook heartbeat is a no-op.
fn resume_from_gone(
    db: &rusqlite::Connection,
    run_id: &str,
    attention: Option<TerminalAttention>,
) -> rusqlite::Result<Option<AgentRunRow>> {
    match attention {
        Some(TerminalAttention::Confirmation) => {
            agent_runs::insert_request(db, run_id, AgentRequestKind::Approval, None, &[], "screen")?;
            agent_runs::set_status_preserving_updated_at(db, run_id, AgentRunStatus::Waiting)
        }
        Some(TerminalAttention::FolderTrust) => {
            agent_runs::insert_request(
                db,
                run_id,
                AgentRequestKind::Approval,
                Some(FOLDER_TRUST_PROMPT),
                &[],
                FOLDER_TRUST_SOURCE,
            )?;
            agent_runs::set_status_preserving_updated_at(db, run_id, AgentRunStatus::Waiting)
        }
        None => {
            let resume_status = match agent_runs::last_recorded_status(db, run_id)? {
                Some(AgentRunStatus::Idle) => AgentRunStatus::Idle,
                _ => AgentRunStatus::Working,
            };
            agent_runs::set_status_preserving_updated_at(db, run_id, resume_status)
        }
    }
}

/// (Re)starts a run: Waiting with a request when the screen shows a confirmation,
/// otherwise Working.
fn begin(
    db: &rusqlite::Connection,
    run_id: &str,
    attention: Option<TerminalAttention>,
) -> rusqlite::Result<Option<AgentRunRow>> {
    match attention {
        Some(TerminalAttention::Confirmation) => {
            agent_runs::insert_request(db, run_id, AgentRequestKind::Approval, None, &[], "screen")?;
            agent_runs::set_status(db, run_id, AgentRunStatus::Waiting)
        }
        // Claude Code's folder trust prompt: an approval, said in Offdesk's own words
        Some(TerminalAttention::FolderTrust) => {
            agent_runs::insert_request(
                db,
                run_id,
                AgentRequestKind::Approval,
                Some(FOLDER_TRUST_PROMPT),
                &[],
                FOLDER_TRUST_SOURCE,
            )?;
            agent_runs::set_status(db, run_id, AgentRunStatus::Waiting)
        }
        None => agent_runs::set_status(db, run_id, AgentRunStatus::Working),
    }
}

/// Copy an agent's own progress report (`offdesk run progress` with a step, or
/// `offdesk report`) into the log of the Bot work item its terminal is on. Hook signals
/// (working / idle / waiting) carry no words of the agent's and are left out; milestones
/// (tests, a build, a PR) are read off the commands it ran.
fn sync_work_item_progress(db: &rusqlite::Connection, user_id: &str, terminal_id: &str, signal: &AgentSignal) {
    use crate::db::bot_item_progress::{progress_step_text, record_progress, ProgressReport, MILESTONE};
    let (text, link, source) = match signal {
        AgentSignal::Progress(progress) => (
            progress_step_text(progress.done, progress.total, progress.current.as_deref()),
            None,
            "progress",
        ),
        // A check's text is checklist item numbers, not words for the log
        AgentSignal::Report { kind, text, link }
            if !matches!(kind, AgentReportKind::Other | AgentReportKind::Check) =>
        {
            (text.clone(), link.as_deref(), kind.as_str())
        }
        AgentSignal::Milestone { text, link } => (text.clone(), link.as_deref(), MILESTONE),
        _ => return,
    };
    let report = ProgressReport { text: &text, link, source };
    if let Err(e) = record_progress(db, user_id, terminal_id, &report, now_ms()) {
        tracing::warn!("could not write progress to the work item of terminal {terminal_id}: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use offdesk_protocol::{MachineInfo, MachineToHub};

    fn test_db(machine_id: &str) -> crate::db::DbPool {
        let pool = crate::db::create_pool(":memory:").unwrap();
        {
            let conn = pool.get().unwrap();
            crate::db::init_db(&conn).unwrap();
            crate::db::users::create_user(&conn, "user-1", "test", "u1", "User 1", None, "admin")
                .unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                machine_id,
                "user-1",
                &format!("machine-{machine_id}"),
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
        }
        pool
    }

    async fn setup_manager_with_terminal(
        machine_id: &str,
        terminal_id: &str,
    ) -> (MachineManager, crate::db::DbPool) {
        let pool = test_db(machine_id);
        let manager = MachineManager::new(pool.clone());
        manager
            .register_machine(
                MachineInfo {
                    id: machine_id.to_string(),
                    name: format!("machine-{machine_id}"),
                    os: "linux".to_string(),
                    home_dir: "/tmp".to_string(),
                    production: false,
                },
                Some("user-1".to_string()),
            )
            .await;
        manager
            .handle_machine_message(
                machine_id,
                MachineToHub::ExistingTerminals {
                    terminals: vec![TerminalInfo {
                        id: terminal_id.to_string(),
                        machine_id: machine_id.to_string(),
                        title: format!("Terminal {terminal_id}"),
                        cwd: "/tmp/repo".to_string(),
                        title_source: Default::default(),
                        workspace_group_id: None,
                        cols: 120,
                        rows: 36,
                        attention: None,
                        opened_by: None,
                        last_activity_ms: None,
                        last_message_ms: None,
                        last_said: None,
                        custom_title: None,
                        reachable: true,
                    }],
                },
            )
            .await;
        (manager, pool)
    }

    #[tokio::test]
    async fn mismatched_engine_hook_signal_is_ignored_while_open_run_active() {
        let (manager, pool) = setup_manager_with_terminal("m1", "t1").await;

        // Open an Antigravity run in Working status.
        manager
            .on_terminal_agent("m1", "t1", Some(RunAgent::Antigravity))
            .await;
        let initial = {
            let db = pool.get().unwrap();
            agent_runs::latest_for_terminal(&db, "t1").unwrap().unwrap()
        };
        assert_eq!(initial.agent, RunAgent::Antigravity);
        assert_eq!(initial.status, AgentRunStatus::Working);
        assert!(initial.ended_at.is_none());

        // Nested `claude -p` emits Claude hook signals (Idle, Waiting, Finished report).
        // All of them must be ignored while the Antigravity run is open.
        manager
            .on_agent_signal("m1", "t1", Some(RunAgent::Claude), "hooks", AgentSignal::Idle)
            .await;
        manager
            .on_agent_signal(
                "m1",
                "t1",
                Some(RunAgent::Claude),
                "hooks",
                AgentSignal::Waiting {
                    request: AgentRequestKind::Approval,
                    prompt: Some("Bash: echo hi".into()),
                    options: vec![],
                },
            )
            .await;
        manager
            .on_agent_signal(
                "m1",
                "t1",
                Some(RunAgent::Claude),
                "hooks",
                AgentSignal::Report {
                    kind: AgentReportKind::Finished,
                    text: "nested claude done".into(),
                    link: None,
                },
            )
            .await;

        {
            let db = pool.get().unwrap();
            let after_claude = agent_runs::latest_for_terminal(&db, "t1").unwrap().unwrap();
            assert_eq!(after_claude.id, initial.id);
            assert_eq!(after_claude.agent, RunAgent::Antigravity);
            assert_eq!(after_claude.status, AgentRunStatus::Working);
            assert!(after_claude.ended_at.is_none());
            assert!(after_claude.report.is_none());
            assert!(agent_runs::open_request(&db, &initial.id).unwrap().is_none());
        }

        // A matching Antigravity hook signal still updates the open run normally.
        manager
            .on_agent_signal(
                "m1",
                "t1",
                Some(RunAgent::Antigravity),
                "hooks",
                AgentSignal::Idle,
            )
            .await;
        {
            let db = pool.get().unwrap();
            let after_agy = agent_runs::latest_for_terminal(&db, "t1").unwrap().unwrap();
            assert_eq!(after_agy.id, initial.id);
            assert_eq!(after_agy.status, AgentRunStatus::Idle);
        }

        // Non-hook reports (e.g. `offdesk report`) are never dropped by the hook guard.
        manager
            .on_agent_signal(
                "m1",
                "t1",
                Some(RunAgent::Claude),
                "report",
                AgentSignal::Report {
                    kind: AgentReportKind::Note,
                    text: "progress note".into(),
                    link: None,
                },
            )
            .await;
        {
            let db = pool.get().unwrap();
            let after_report = agent_runs::latest_for_terminal(&db, "t1").unwrap().unwrap();
            assert_eq!(
                after_report.report.as_ref().map(|r| r.text.as_str()),
                Some("progress note")
            );
        }
    }

    #[tokio::test]
    async fn hook_signal_still_applies_to_open_other_agent_run() {
        let (manager, pool) = setup_manager_with_terminal("m1", "t-other").await;

        {
            let db = pool.get().unwrap();
            agent_runs::insert(
                &db,
                "m1",
                "t-other",
                RunAgent::Other,
                "/tmp/repo",
                AgentRunStatus::Working,
            )
            .unwrap();
        }

        manager
            .on_agent_signal(
                "m1",
                "t-other",
                Some(RunAgent::Claude),
                "hooks",
                AgentSignal::Idle,
            )
            .await;

        let db = pool.get().unwrap();
        let run = agent_runs::latest_for_terminal(&db, "t-other")
            .unwrap()
            .unwrap();
        assert_eq!(run.agent, RunAgent::Other);
        assert_eq!(run.status, AgentRunStatus::Idle);
    }
}
