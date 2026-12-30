mod agents;
mod attach;
mod client;
mod cloud;
mod commands;
mod config;
mod keys;
mod local_machine;
mod milestones;
mod mcp;
mod resolve;

use commands::terminal_bots::{run_item, ItemAction};
use clap::{ArgGroup, Parser, Subcommand};

/// Error type for the whole CLI. Every variant maps to an exit code:
/// 0 = ok, 1 = wait timeout, 2 = usage/config/network/protocol error.
#[derive(Debug, thiserror::Error)]
pub enum CliError {
    #[error("{0}")]
    Usage(String),
    #[error("{0}")]
    Config(String),
    #[error("{0}")]
    Network(String),
    #[error("{0}")]
    Protocol(String),
    /// Offdesk Cloud refused a write made from an older version (409).
    #[error("{0}")]
    Conflict(String),
    #[error("wait timed out")]
    WaitTimeout,
    /// An agent browser command was refused because a person is controlling
    /// the browser (`browser` is filled in by the browser commands).
    #[error("{}", user_in_control_message(.browser, .reason.as_deref()))]
    UserInControl {
        browser: String,
        reason: Option<String>,
    },
    /// `take` was refused because a person operated the page moments ago.
    #[error("{}", user_active_message(*.retry_after_ms))]
    UserActive { retry_after_ms: u64 },
    /// A wrapped child process (e.g. `offdesk vault exec`) exited with a non-zero code.
    #[error("command exited with status {0}")]
    ChildExit(i32),
}

fn user_active_message(retry_after_ms: u64) -> String {
    format!(
        "A person is using this browser right now. Try again in {} s, or pass --force to take it anyway.",
        retry_after_ms.div_ceil(1000).max(1)
    )
}

fn user_in_control_message(browser: &str, reason: Option<&str>) -> String {
    let browser = if browser.is_empty() {
        "<browser>"
    } else {
        browser
    };
    let mut message = format!(
        "A person is controlling this browser. Wait for them with `offdesk browser wait-control {browser}`."
    );
    if let Some(reason) = reason {
        message.push_str(&format!("\nPending handoff request: {reason}"));
    }
    message
}

impl CliError {
    fn exit_code(&self) -> i32 {
        match self {
            CliError::WaitTimeout => 1,
            CliError::UserInControl { .. } | CliError::UserActive { .. } => 3,
            CliError::ChildExit(code) => *code,
            _ => 2,
        }
    }
}

#[derive(Parser)]
#[command(
    name = "offdesk",
    version,
    about = "offdesk CLI — remote `tmux send-keys` + `capture-pane` through the hub"
)]
struct Cli {
    /// Verbose debug logging to stderr
    #[arg(short, long, global = true)]
    verbose: bool,
    /// Hub URL (or OFFDESK_URL / url in ~/.config/offdesk/config.toml)
    #[arg(long, global = true)]
    url: Option<String>,
    /// API token (or OFFDESK_TOKEN / token in ~/.config/offdesk/config.toml)
    #[arg(long, global = true)]
    token: Option<String>,
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum OrchestrateAction {
    /// Create a new multi-agent orchestration
    Create {
        /// Title of the orchestration
        title: String,
        /// Optional root agent run id (defaults to $OFFDESK_RUN_ID)
        #[arg(long)]
        root_run: Option<String>,
        /// Optional space id
        #[arg(long)]
        space: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// List orchestrations (aliases: ls, status)
    #[command(visible_aliases = ["ls", "status"])]
    List {
        /// Optional status filter (active, completed, cancelled, failed)
        #[arg(long)]
        status: Option<String>,
        /// Max results
        #[arg(long, default_value_t = 50)]
        limit: usize,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Show the parent/child run tree and recent mail for an orchestration
    Tree {
        /// Orchestration id or prefix
        id: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Spawn a child worker run inside an orchestration (alias: worker-start)
    #[command(visible_alias = "worker-start")]
    Spawn {
        /// Orchestration id or prefix (creates a new orchestration if omitted)
        #[arg(long, short = 'o')]
        orchestration: Option<String>,
        /// Agent engine (claude, codex, antigravity)
        #[arg(long, default_value = "claude")]
        agent: String,
        /// Worktree mode: current or new-child
        #[arg(long, default_value = "current")]
        worktree: String,
        /// Target machine id or name (optional when only one machine exists)
        #[arg(long)]
        machine: Option<String>,
        /// Working directory (defaults to current dir)
        #[arg(long)]
        cwd: Option<String>,
        /// Worker role (e.g. planner, implementer, verifier)
        #[arg(long)]
        role: Option<String>,
        /// Optional run label
        #[arg(long)]
        label: Option<String>,
        /// Parent run id (defaults to $OFFDESK_RUN_ID)
        #[arg(long)]
        parent: Option<String>,
        /// Task specification / initial prompt
        #[arg(long, visible_alias = "prompt")]
        spec: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Send event-driven orchestration mail (`status` never wakes; others wake idle recipients)
    Send {
        /// Orchestration id or prefix
        orchestration: String,
        /// Recipient (`dispatch:<run_id>`, `<run_id>`, or `human`)
        #[arg(long)]
        to: Option<String>,
        /// Mail kind: status, question, handoff, reply, worker_done, escalation
        #[arg(long, default_value = "handoff")]
        kind: String,
        /// Existing thread id
        #[arg(long)]
        thread: Option<String>,
        /// Sender label override
        #[arg(long)]
        from: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
        /// Message body
        #[arg(required = true)]
        message: Vec<String>,
    },
    /// Ask a question in an orchestration (wakes recipient, or surfaces in `Needs you` if `--to human`)
    Ask {
        /// Orchestration id or prefix
        orchestration: String,
        /// Recipient (`dispatch:<run_id>` or `human`)
        #[arg(long, default_value = "human")]
        to: String,
        /// Existing thread id
        #[arg(long)]
        thread: Option<String>,
        /// Sender label override
        #[arg(long)]
        from: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
        /// Question text
        #[arg(required = true)]
        message: Vec<String>,
    },
    /// Reply on an orchestration mail thread
    Reply {
        /// Orchestration id or prefix
        orchestration: String,
        /// Thread id to reply on
        #[arg(long)]
        thread: String,
        /// Recipient (`dispatch:<run_id>` or `human`)
        #[arg(long)]
        to: Option<String>,
        /// Sender label override
        #[arg(long)]
        from: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
        /// Reply text
        #[arg(required = true)]
        message: Vec<String>,
    },
    /// Report worker completion (`worker_done` mail)
    WorkerDone {
        /// Orchestration id or prefix
        orchestration: String,
        /// Recipient run (default: the run that spawned you, which is woken)
        #[arg(long)]
        to: Option<String>,
        /// Sender label override
        #[arg(long)]
        from: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
        /// Summary of completed work
        #[arg(required = true)]
        summary: Vec<String>,
    },
    /// Read recent structured transcript messages from a worker run
    WorkerRead {
        /// Worker run id (or `dispatch:<run_id>`)
        run: String,
        /// Max messages to show
        #[arg(long, default_value_t = 30)]
        limit: usize,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Wait for the next actionable mail in an orchestration (or thread)
    Wait {
        /// Orchestration id or prefix
        orchestration: String,
        /// Optional thread id filter
        #[arg(long)]
        thread: Option<String>,
        /// Timeout in seconds
        #[arg(long, default_value_t = 300)]
        timeout: u64,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Cancel an orchestration and nudge active child runs
    Cancel {
        /// Orchestration id or prefix
        id: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Update the Goal Room specification and/or alignment phase for an orchestration
    Spec {
        /// Orchestration id or prefix
        id: String,
        /// Load full GoalSpec JSON from file
        #[arg(long)]
        file: Option<String>,
        /// Target outcome statement
        #[arg(long)]
        outcome: Option<String>,
        /// Acceptance criteria (repeatable)
        #[arg(long = "criteria")]
        criteria: Vec<String>,
        /// Scope items (repeatable)
        #[arg(long = "scope")]
        scope: Vec<String>,
        /// Boundaries / constraints (repeatable)
        #[arg(long = "boundary")]
        boundaries: Vec<String>,
        /// Explicit non-goals (repeatable)
        #[arg(long = "non-goal")]
        non_goals: Vec<String>,
        /// Recorded decisions (repeatable)
        #[arg(long = "decision")]
        decisions: Vec<String>,
        /// Open questions (repeatable)
        #[arg(long = "question")]
        questions: Vec<String>,
        /// Target phase: aligning or review
        #[arg(long)]
        phase: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Confirm an orchestration's Goal Spec (`aligning`/`review` -> `running`)
    Confirm {
        /// Orchestration id or prefix
        id: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
}

#[derive(Subcommand)]
enum MsgAction {
    /// Send a direct message to another agent/terminal (optionally attaching a draft or waking it)
    Send {
        /// Recipient terminal id/prefix or role label
        #[arg(long)]
        to: String,
        /// Reply to an existing thread id/prefix
        #[arg(long)]
        thread: Option<String>,
        /// Attach a draft id (from `offdesk draft write`)
        #[arg(long)]
        draft: Option<String>,
        /// Sender label override
        #[arg(long)]
        from: Option<String>,
        /// Nudge the recipient terminal to check its inbox
        #[arg(long)]
        wake: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
        /// Message body
        #[arg(required = true)]
        message: Vec<String>,
    },
    /// Post a message to a shared project channel (defaults to current project)
    Post {
        /// Channel name (auto-inferred from cwd if omitted)
        #[arg(short, long)]
        channel: Option<String>,
        /// Attach a draft id
        #[arg(long)]
        draft: Option<String>,
        /// Sender label override
        #[arg(long)]
        from: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
        /// Message body
        #[arg(required = true)]
        message: Vec<String>,
    },
    /// Read messages addressed to this terminal/agent
    Inbox {
        /// Recipient terminal id/prefix (defaults to $OFFDESK_TERMINAL_ID)
        #[arg(long)]
        to: Option<String>,
        /// Only show unread messages
        #[arg(long)]
        unread: bool,
        /// Mark returned messages as read
        #[arg(long)]
        mark_read: bool,
        /// Max messages to return
        #[arg(long, default_value_t = 20)]
        limit: usize,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Tail a shared project channel or thread
    Tail {
        /// Project channel name (auto-inferred from cwd if omitted)
        #[arg(short, long)]
        channel: Option<String>,
        /// Specific thread id/prefix
        #[arg(long)]
        thread: Option<String>,
        /// Max messages to show
        #[arg(long, default_value_t = 20)]
        limit: usize,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Wait for a reply on a thread (exits 0 with reply, 1 on timeout)
    Wait {
        /// Thread id or unique prefix
        #[arg(long)]
        thread: String,
        /// Timeout in seconds
        #[arg(long, default_value_t = 120)]
        timeout: u64,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
}

#[derive(Subcommand)]
enum VaultAction {
    /// List saved secrets (masked previews only)
    List {
        /// Filter by project scope
        #[arg(long)]
        project: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Save an encrypted secret (without --value: hidden prompt on a terminal, stdin when piped)
    Set {
        /// Human-friendly name (e.g. "OpenAI Prod Key")
        name: String,
        /// Secret value (omit to be prompted with hidden input on a terminal, or to read stdin when piped)
        #[arg(long)]
        value: Option<String>,
        /// Category: api_key, account, token, ssh, other
        #[arg(long, default_value = "api_key")]
        category: String,
        /// Project scope ("*" for Global, or a project folder name)
        #[arg(long, default_value = "*")]
        project: String,
        /// Env var name to auto-inject into Bots (e.g. OPENAI_API_KEY)
        #[arg(long)]
        env: Option<String>,
        /// Optional account/username
        #[arg(long)]
        username: Option<String>,
        /// Optional notes
        #[arg(long)]
        notes: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Reveal and print a secret's decrypted value by id or prefix
    Reveal {
        /// Secret id or unique prefix
        id: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Run a command with Vault secrets injected via stdin, env vars, or 0600 temp files (stdout/stderr redacted; safe in Bot sessions)
    #[command(visible_alias = "run")]
    Exec {
        /// Pipe a secret's raw value into the child's stdin (secret id or unique prefix)
        #[arg(long)]
        stdin: Option<String>,
        /// Inject a secret into an env var: VAR=<id-or-prefix> (repeatable)
        #[arg(short = 'e', long = "env", value_name = "VAR=ID")]
        envs: Vec<String>,
        /// Inject a secret using its configured Vault env_var (secret id or unique prefix; repeatable)
        #[arg(short = 's', long = "secret", value_name = "ID")]
        secrets: Vec<String>,
        /// Write a secret to a 0600 temp file and expose its path in VAR: VAR=<id-or-prefix> (repeatable; wiped on exit)
        #[arg(short = 'f', long = "file", value_name = "VAR=ID")]
        files: Vec<String>,
        /// Inject all Vault secrets with env_var scoped to this project (plus Global `*`)
        #[arg(short = 'p', long)]
        project: Option<String>,
        /// Command and arguments to run directly (no shell) after `--`
        #[arg(last = true, required = true, value_name = "COMMAND")]
        command: Vec<String>,
    },
    /// Delete a secret by id or prefix
    Rm {
        /// Secret id or unique prefix
        id: String,
    },
    /// Request an encrypted secret from the owner via an inline Bot Ask card
    Request {
        /// Human-friendly secret name (e.g. "OpenAI Prod Key")
        #[arg(long)]
        name: String,
        /// Category: api_key, password, token, ssh_key, other
        #[arg(long, default_value = "api_key")]
        category: String,
        /// Optional env var name (e.g. OPENAI_API_KEY)
        #[arg(long)]
        env: Option<String>,
        /// Optional project scope (e.g. "*" or a project folder name)
        #[arg(long)]
        project: Option<String>,
        /// Optional account/username
        #[arg(long)]
        username: Option<String>,
        /// Require the owner to enter a username alongside the secret
        #[arg(long)]
        require_username: bool,
        /// Optional http:// or https:// URL where the owner can obtain the secret
        #[arg(long)]
        url: Option<String>,
        /// Optional hint shown on the request card (<= 300 chars)
        #[arg(long)]
        hint: Option<String>,
        /// Optional prompt question (defaults to "请加密存入密钥「<NAME>」")
        #[arg(long)]
        question: Option<String>,
        /// Optional work item ref (e.g. ODK-623 or #12)
        #[arg(long)]
        item: Option<String>,
        /// Wait until the owner fulfills or skips the request
        #[arg(long)]
        wait: bool,
        /// Timeout in seconds when --wait is set
        #[arg(long, default_value_t = 600)]
        timeout: u64,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
}

#[derive(clap::Args, Debug, Clone)]
struct DraftAddArgs {
    /// Memo text (joined by spaces; omit to use --file, stdin, or $EDITOR)
    text: Vec<String>,
    /// Optional title (omit for a flomo-style titleless memo)
    #[arg(short = 't', long)]
    title: Option<String>,
    /// Tag the memo, e.g. `--tag idea/ux` (repeatable or comma-separated)
    #[arg(short = 'T', long = "tag", value_delimiter = ',')]
    tags: Vec<String>,
    /// Project group name (auto-inferred from current directory if omitted)
    #[arg(short, long)]
    project: Option<String>,
    /// Space name, id, or unique prefix
    #[arg(short, long)]
    space: Option<String>,
    /// Read content from a file (`-` for stdin)
    #[arg(short, long, conflicts_with = "text")]
    file: Option<String>,
    /// Machine-readable JSON on stdout
    #[arg(long)]
    json: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, clap::ValueEnum)]
enum DraftSortArg {
    Updated,
    Created,
}

impl From<DraftSortArg> for commands::draft::DraftSort {
    fn from(value: DraftSortArg) -> Self {
        match value {
            DraftSortArg::Updated => Self::Updated,
            DraftSortArg::Created => Self::Created,
        }
    }
}

#[derive(Subcommand)]
enum DraftAction {
    /// Capture a quick flomo-style memo (title optional; always creates a new card)
    #[command(visible_aliases = ["memo", "new"])]
    Add(DraftAddArgs),
    /// Save or update a titled draft (re-writing same title in same project updates it in place)
    Write {
        /// Draft title (or pass --title)
        #[arg(value_name = "TITLE")]
        pos1: Option<String>,
        /// Optional inline content (omit to use --file or piped stdin)
        #[arg(value_name = "CONTENT")]
        pos2: Option<String>,
        /// Draft title (alternative to positional TITLE)
        #[arg(short = 't', long = "title")]
        title_flag: Option<String>,
        /// Read content from a file (`-` for stdin)
        #[arg(short, long)]
        file: Option<String>,
        /// Project group name (auto-inferred from current directory if omitted)
        #[arg(short, long)]
        project: Option<String>,
        /// Space name, id, or unique prefix
        #[arg(short, long)]
        space: Option<String>,
        /// Always create a new draft even if one with the same title exists
        #[arg(long)]
        new: bool,
        /// Tag the draft, e.g. `--tag research/competitors` (repeatable or comma-separated;
        /// replaces the draft's tags; omit to keep existing tags)
        #[arg(long = "tag", value_delimiter = ',')]
        tags: Vec<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Append a follow-up note to an existing draft/memo (records previous version)
    Append {
        /// Draft id or unique prefix
        draft: String,
        /// Text to append (joined by spaces; omit to use --file or piped stdin)
        text: Vec<String>,
        /// Read appended content from a file (`-` for stdin)
        #[arg(short, long, conflicts_with = "text")]
        file: Option<String>,
        /// Separator inserted between existing content and appended text
        #[arg(long, default_value = "\n\n")]
        sep: String,
        /// Prepend a `[YYYY-MM-DD HH:MM]` timestamp to the appended text
        #[arg(long)]
        ts: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Edit a draft's title, content, project, or space (opens $EDITOR if no flags on TTY)
    #[command(visible_alias = "update")]
    Edit {
        /// Draft id or unique prefix
        draft: String,
        /// New title (pass `""` to clear)
        #[arg(short = 't', long)]
        title: Option<String>,
        /// New content (markdown)
        #[arg(short = 'c', long, conflicts_with = "file")]
        content: Option<String>,
        /// Read new content from a file (`-` for stdin)
        #[arg(short, long)]
        file: Option<String>,
        /// Move to a different project group
        #[arg(short, long)]
        project: Option<String>,
        /// Assign to a Space (name, id, or unique prefix)
        #[arg(short, long, conflicts_with = "no_space")]
        space: Option<String>,
        /// Remove from its current Space
        #[arg(long)]
        no_space: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// List drafts/memos with flomo-style filtering
    #[command(visible_alias = "ls")]
    List {
        /// Filter by project group
        #[arg(short, long)]
        project: Option<String>,
        /// Filter by Space (name, id, or unique prefix)
        #[arg(short, long)]
        space: Option<String>,
        /// Search query (multi-word AND across title, content, project, and #tags)
        #[arg(short = 'q', long = "query")]
        query: Option<String>,
        /// Only drafts with these tags or sub-tags (repeatable or comma-separated, ANDed)
        #[arg(long = "tag", value_delimiter = ',')]
        tags: Vec<String>,
        /// Only drafts with no tags
        #[arg(long)]
        untagged: bool,
        /// Show only archived drafts
        #[arg(long, conflicts_with = "all")]
        archived: bool,
        /// Include archived drafts
        #[arg(long)]
        all: bool,
        /// Only drafts since `today`, `yesterday`, `12h`, `7d`, `2w`, `1m`, or `YYYY-MM-DD`
        #[arg(long)]
        since: Option<String>,
        /// Only drafts until `today`, `yesterday`, `12h`, `7d`, `2w`, `1m`, or `YYYY-MM-DD`
        #[arg(long)]
        until: Option<String>,
        /// Max drafts to show
        #[arg(short = 'n', long, default_value_t = 30)]
        limit: usize,
        /// Number of drafts to skip
        #[arg(long)]
        offset: Option<usize>,
        /// Sort order: updated (default) or created
        #[arg(long, value_enum, default_value_t = DraftSortArg::Updated)]
        sort: DraftSortArg,
        /// Render full flomo-style memo cards
        #[arg(long)]
        full: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Search drafts/memos by keyword and #tags with matching snippets
    #[command(visible_alias = "find")]
    Search {
        /// Search terms (ANDed; `#tag` tokens filter by tag)
        #[arg(required = true)]
        query: Vec<String>,
        /// Filter by tag (repeatable or comma-separated, ANDed)
        #[arg(short = 'T', long = "tag", value_delimiter = ',')]
        tags: Vec<String>,
        /// Filter by project group
        #[arg(short, long)]
        project: Option<String>,
        /// Filter by Space (name, id, or unique prefix)
        #[arg(short, long)]
        space: Option<String>,
        /// Include archived drafts
        #[arg(long)]
        all: bool,
        /// Max results to show
        #[arg(short = 'n', long, default_value_t = 30)]
        limit: usize,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Inspect, add, remove, or replace a draft's tags (pass no flags to view current tags)
    Tag {
        /// Draft id or unique prefix
        draft: String,
        /// Add a tag (repeatable or comma-separated)
        #[arg(long, value_delimiter = ',')]
        add: Vec<String>,
        /// Remove a tag (repeatable or comma-separated; pass --strip-inline for inline #tags)
        #[arg(long, value_delimiter = ',')]
        rm: Vec<String>,
        /// Replace all explicit tags with these (repeatable or comma-separated)
        #[arg(long, value_delimiter = ',')]
        set: Vec<String>,
        /// Remove all explicit tags (and inline #tags if --strip-inline is also passed)
        #[arg(long)]
        clear: bool,
        /// Also strip matching inline `#tag` mentions from the draft content
        #[arg(long)]
        strip_inline: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Show the tag tree with draft counts
    Tags {
        /// Filter by project group
        #[arg(short, long)]
        project: Option<String>,
        /// Filter by Space (name, id, or unique prefix)
        #[arg(short, long)]
        space: Option<String>,
        /// Include archived drafts
        #[arg(long)]
        all: bool,
        /// Print flat `#tag/sub (count)` lines instead of an indented tree
        #[arg(long)]
        flat: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Print a draft's content (or an older version with --version)
    #[command(visible_aliases = ["get", "show"])]
    Read {
        /// Draft id or unique prefix (database rows need their full id)
        draft: String,
        /// Print this saved version instead (version id or unique prefix; see `draft history`)
        #[arg(long)]
        version: Option<String>,
        /// Print metadata header (id, title, project, tags, timestamps) before content
        #[arg(long)]
        meta: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Archive (or --restore) a draft
    Archive {
        /// Draft id or unique prefix
        draft: String,
        /// Restore an archived draft back to active (alias for `draft unarchive`)
        #[arg(long)]
        restore: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Restore an archived draft back to active
    Unarchive {
        /// Draft id or unique prefix
        draft: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Permanently delete a draft
    Rm {
        /// Draft id or unique prefix
        draft: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Create a PUBLIC read-only link to a draft (anyone with the URL can view it)
    Share {
        /// Draft id or unique prefix (database rows need their full id)
        draft: String,
        /// Always show the current content instead of a frozen copy
        #[arg(long)]
        live: bool,
        /// Link lifetime: 7d, 30d or a bare number of days (default: never expires)
        #[arg(long)]
        expires: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// List active share links (of one draft, or all drafts)
    Shares {
        /// Draft id or unique prefix (database rows need their full id)
        draft: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Revoke a share link by share id, or all links of a draft
    Unshare {
        /// Share id / unique prefix, or a draft id / unique prefix (revokes all its links)
        target: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// List a draft's saved versions (newest first)
    History {
        /// Draft id or unique prefix (database rows need their full id)
        draft: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Restore a draft to a saved version (the current state is saved as a version first)
    Restore {
        /// Draft id or unique prefix (database rows need their full id)
        draft: String,
        /// Version id or unique prefix (see `draft history`)
        version: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Show flomo-style memo counts and a Unicode activity heatmap
    Stats {
        /// Number of days to include in the heatmap (1-365)
        #[arg(long, default_value_t = 90)]
        days: u32,
        /// Filter by project group
        #[arg(short, long)]
        project: Option<String>,
        /// Filter by Space (name, id, or unique prefix)
        #[arg(short, long)]
        space: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, clap::ValueEnum)]
enum TodoViewArg {
    Inbox,
    Today,
    Upcoming,
    Open,
    Done,
    Canceled,
    All,
}

impl From<TodoViewArg> for commands::todo::TodoView {
    fn from(value: TodoViewArg) -> Self {
        match value {
            TodoViewArg::Inbox => Self::Inbox,
            TodoViewArg::Today => Self::Today,
            TodoViewArg::Upcoming => Self::Upcoming,
            TodoViewArg::Open => Self::Open,
            TodoViewArg::Done => Self::Done,
            TodoViewArg::Canceled => Self::Canceled,
            TodoViewArg::All => Self::All,
        }
    }
}

impl TodoViewArg {
    /// The same view of the Bots' part of the list: `(with closed ones, only this status)`.
    fn for_items(self) -> (bool, Option<String>) {
        match self {
            TodoViewArg::Done => (true, Some("done".into())),
            TodoViewArg::Canceled => (true, Some("canceled".into())),
            TodoViewArg::All => (true, None),
            _ => (false, None),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, clap::ValueEnum)]
enum TodoPriorityArg {
    P1,
    P2,
    P3,
    None,
}

impl TodoPriorityArg {
    fn as_u8(self) -> u8 {
        match self {
            TodoPriorityArg::P1 => 3,
            TodoPriorityArg::P2 => 2,
            TodoPriorityArg::P3 => 1,
            TodoPriorityArg::None => 0,
        }
    }
}

/// How far along a task is: a Bot's words for it, or the task page's.
const TASK_STATUSES: &[&str] = &[
    "planned", "working", "waiting", "needs_you", "review", "done", "canceled", "open", "not-started", "in-progress",
    "in-review",
];

#[derive(Subcommand)]
enum TodoAction {
    /// Add a task to the person's list, or with `--mine` one you do yourself (supports inline `#tag/subtag`, `@today`/`@tmr`/`@+3d`/`@fri`/`@YYYY-MM-DD`, `!1`..`!3`)
    #[command(visible_alias = "new")]
    Add {
        /// Title (inline `@date` and `!1`..`!3` are parsed unless `--raw`)
        text: Vec<String>,
        /// Due date: `today`, `tmr`, `+Nd`, `+Nw`, `mon`..`sun`, or `YYYY-MM-DD`
        #[arg(long)]
        due: Option<String>,
        /// Priority: p1 (high), p2 (medium), p3 (low), or none
        #[arg(short = 'P', long, value_enum)]
        priority: Option<TodoPriorityArg>,
        /// Explicit tag(s), repeatable or comma-separated
        #[arg(short = 'T', long = "tag", value_delimiter = ',')]
        tags: Vec<String>,
        /// Assign to a Space (name, id, or unique prefix)
        #[arg(short, long, conflicts_with = "no_space")]
        space: Option<String>,
        /// Do not auto-assign a Space from the current terminal
        #[arg(long)]
        no_space: bool,
        /// Optional project group (defaults to `~`)
        #[arg(short, long)]
        project: Option<String>,
        /// The Offdesk Cloud list it goes on, by key or name (`offdesk task lists`); without it, the
        /// person's own
        #[arg(long, conflicts_with = "project")]
        list: Option<String>,
        /// Details, in markdown
        #[arg(long, visible_alias = "body", conflicts_with = "file")]
        note: Option<String>,
        /// Read markdown notes from a file (`-` for stdin)
        #[arg(short, long)]
        file: Option<String>,
        /// Link to a note/draft id or unique prefix
        #[arg(long = "draft", visible_alias = "note-id")]
        draft: Option<String>,
        /// Disable inline `@date` and `!1`..`!3` quick-add parsing
        #[arg(long)]
        raw: bool,
        /// You (the Bot in this conversation) do it. In a conversation started on a task, the first
        /// one is that task: nothing new is made
        #[arg(long)]
        mine: bool,
        /// What "done" means (one line); only for your own
        #[arg(long)]
        done_means: Option<String>,
        /// Where you are with it; only for your own
        #[arg(long, value_parser = ["planned", "working"])]
        status: Option<String>,
        /// Add it even though a task like it is open already
        #[arg(long)]
        new: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// The lists on Offdesk Cloud a task can go on (`task add --list`)
    Lists {
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Take a task of the person's or their team's on: you (the Bot in this conversation) do it
    /// from now on
    Take {
        /// The task's number (`ODK-12`), link or id
        id: String,
        /// What "done" means (one line)
        #[arg(long)]
        done_means: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Say how a task is going (`waiting` needs --waiting-on)
    Set {
        /// The task's number (`ODK-12`), link or id
        id: String,
        /// New status
        #[arg(long, value_parser = TASK_STATUSES.to_vec())]
        status: String,
        /// What you are waiting for (required for `--status waiting`)
        #[arg(long)]
        waiting_on: Option<String>,
        /// Short note recorded with the change
        #[arg(long)]
        note: Option<String>,
    },
    /// Write a comment on a task: progress, a link, what came out of it
    Comment {
        /// The task's number (`ODK-12`), link or id
        id: String,
        /// Comment text (`-` reads stdin)
        #[arg(long)]
        text: Option<String>,
        /// Read the comment from a file (`-` reads stdin)
        #[arg(long)]
        body_file: Option<String>,
    },
    /// Hand a finished task over for review with a PR, a diff or a note
    Review {
        /// The task's number (`ODK-12`), link or id
        id: String,
        /// Pull request URL
        #[arg(long, conflicts_with_all = ["diff_file", "diff"])]
        pr: Option<String>,
        /// Read the diff from this file
        #[arg(long, conflicts_with = "diff")]
        diff_file: Option<String>,
        /// `-` reads the diff from stdin (e.g. `git diff | offdesk task review ODK-12 --diff -`)
        #[arg(long)]
        diff: Option<String>,
        /// What was done and what to look at
        #[arg(long)]
        note: Option<String>,
    },
    /// Accept a task you handed off (or as the owner): it becomes done
    Accept {
        /// The task's number (`ODK-12`), link or id
        id: String,
        /// Why it is accepted
        #[arg(long)]
        note: String,
    },
    /// Send a task back to its Bot to rework: it becomes working again
    Reject {
        /// The task's number (`ODK-12`), link or id
        id: String,
        /// What is missing
        #[arg(long)]
        note: String,
    },
    /// Show tasks due today (including overdue)
    Today {
        /// Filter by Space (name, id, or unique prefix)
        #[arg(short, long)]
        space: Option<String>,
        /// Filter by tag (repeatable or comma-separated)
        #[arg(short = 'T', long = "tag", value_delimiter = ',')]
        tags: Vec<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Show unscheduled open tasks (Inbox)
    Inbox {
        /// Filter by Space (name, id, or unique prefix)
        #[arg(short, long)]
        space: Option<String>,
        /// Filter by tag (repeatable or comma-separated)
        #[arg(short = 'T', long = "tag", value_delimiter = ',')]
        tags: Vec<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Show open tasks scheduled after today (Upcoming)
    Upcoming {
        /// Filter by Space (name, id, or unique prefix)
        #[arg(short, long)]
        space: Option<String>,
        /// Filter by tag (repeatable or comma-separated)
        #[arg(short = 'T', long = "tag", value_delimiter = ',')]
        tags: Vec<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// List open tasks: yours first when you're a Bot, then the person's, then other Bots'
    #[command(visible_alias = "list")]
    Ls {
        /// Smart view: inbox, today, upcoming, open (default), done, or all
        #[arg(long, value_enum, default_value_t = TodoViewArg::Open)]
        view: TodoViewArg,
        /// Only yours (the Bot in this conversation)
        #[arg(long, conflicts_with_all = ["bot", "requested"])]
        mine: bool,
        /// Only this Bot's (handle or id)
        #[arg(long, conflicts_with = "requested")]
        bot: Option<String>,
        /// Only what you handed to other Bots
        #[arg(long)]
        requested: bool,
        /// Filter by Space (name, id, or unique prefix)
        #[arg(short, long)]
        space: Option<String>,
        /// Filter by tag (repeatable or comma-separated)
        #[arg(short = 'T', long = "tag", value_delimiter = ',')]
        tags: Vec<String>,
        /// Filter by exact priority: p1, p2, p3, or none
        #[arg(short = 'P', long, value_enum)]
        priority: Option<TodoPriorityArg>,
        /// Search query across title, notes, and tags
        #[arg(short = 'q', long = "query")]
        query: Option<String>,
        /// Max tasks to show
        #[arg(short = 'n', long, default_value_t = 50)]
        limit: usize,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Show one task: its details, and its log when a Bot has it
    #[command(visible_aliases = ["get", "read"])]
    Show {
        /// The task's number (`ODK-12`), link or id
        id: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Mark tasks as done. What the person gave you is theirs to accept: use `review`
    #[command(visible_aliases = ["check", "complete"])]
    Done {
        /// The tasks' numbers (`ODK-12`), links or ids
        #[arg(required = true)]
        ids: Vec<String>,
        /// What was delivered (needed for a Bot's task)
        #[arg(long)]
        note: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Cancel tasks: they won't be done after all
    Cancel {
        /// The tasks' numbers (`ODK-12`), links or ids
        #[arg(required = true)]
        ids: Vec<String>,
        /// Why (needed for a Bot's task)
        #[arg(long, visible_alias = "note")]
        reason: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Reopen one or more done or canceled tasks
    #[command(visible_alias = "reopen")]
    Undone {
        /// The tasks' numbers (`ODK-12`), links or ids
        #[arg(required = true)]
        ids: Vec<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Edit a task (opens $EDITOR when invoked with no flags on a TTY)
    #[command(visible_alias = "update")]
    Edit {
        /// The task's number (`ODK-12`), link or id
        id: String,
        /// New title
        #[arg(short = 't', long)]
        title: Option<String>,
        /// New markdown notes
        #[arg(long, conflicts_with = "file")]
        note: Option<String>,
        /// Read new notes from a file (`-` for stdin)
        #[arg(short, long)]
        file: Option<String>,
        /// New due date (`today`, `tmr`, `+Nd`, `+Nw`, `mon`..`sun`, `YYYY-MM-DD`, or `none`)
        #[arg(long, conflicts_with = "clear_due")]
        due: Option<String>,
        /// Clear the due date (moves back to Inbox)
        #[arg(long)]
        clear_due: bool,
        /// New priority: p1, p2, p3, or none
        #[arg(short = 'P', long, value_enum)]
        priority: Option<TodoPriorityArg>,
        /// Assign to a Space (name, id, or unique prefix)
        #[arg(short, long, conflicts_with = "no_space")]
        space: Option<String>,
        /// Remove from its current Space
        #[arg(long)]
        no_space: bool,
        /// Link to a note/draft id or unique prefix (pass `none` to unlink)
        #[arg(long = "draft", visible_alias = "note-id")]
        draft: Option<String>,
        /// Move it to another Offdesk Cloud list, by key or name; `personal` is the person's own
        #[arg(long)]
        list: Option<String>,
        /// Add explicit tag(s) (repeatable or comma-separated)
        #[arg(long = "add-tag", value_delimiter = ',')]
        add_tags: Vec<String>,
        /// Remove explicit tag(s) (repeatable or comma-separated)
        #[arg(long = "rm-tag", value_delimiter = ',')]
        rm_tags: Vec<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Reschedule one or more tasks (defaults to `tmr`; pass `none` to clear due date)
    #[command(visible_alias = "snooze")]
    Defer {
        /// Task number(s) followed by optional WHEN (`today`, `tmr`, `+Nd`, `+Nw`, `mon`..`sun`, `YYYY-MM-DD`, `none`)
        #[arg(required = true, value_name = "ID... [WHEN]")]
        args: Vec<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Permanently delete one or more tasks
    #[command(visible_alias = "delete")]
    Rm {
        /// The tasks' numbers (`ODK-12`), links or ids
        #[arg(required = true)]
        ids: Vec<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Promote an existing note/draft/memo into a linked task
    #[command(name = "from-note", visible_aliases = ["from-draft", "promote"])]
    FromDraft {
        /// Note/draft id or unique prefix
        draft: String,
        /// Due date: `today`, `tmr`, `+Nd`, `+Nw`, `mon`..`sun`, or `YYYY-MM-DD`
        #[arg(long)]
        due: Option<String>,
        /// Priority: p1, p2, p3, or none
        #[arg(short = 'P', long, value_enum)]
        priority: Option<TodoPriorityArg>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, clap::ValueEnum)]
enum ArtifactTypeArg {
    Auto,
    Html,
    Svg,
    Mermaid,
}

impl From<ArtifactTypeArg> for commands::artifact::ArtifactType {
    fn from(value: ArtifactTypeArg) -> Self {
        match value {
            ArtifactTypeArg::Auto => Self::Auto,
            ArtifactTypeArg::Html => Self::Html,
            ArtifactTypeArg::Svg => Self::Svg,
            ArtifactTypeArg::Mermaid => Self::Mermaid,
        }
    }
}

#[derive(Subcommand)]
enum ArtifactAction {
    /// Push a folder of screens as a design canvas, or one HTML/SVG/Mermaid file (or stdin) as a page
    #[command(visible_aliases = ["create", "update"])]
    Push {
        /// A folder with one `.html` file per screen (a design canvas), or one file (`.html`, `.svg`, `.mmd`, `-` for stdin; omit to read piped stdin)
        file: Option<String>,
        /// Artifact title (defaults to filename stem, or "Untitled Artifact" from stdin)
        #[arg(short = 't', long)]
        title: Option<String>,
        /// Update an existing artifact in-place (records previous version in history)
        #[arg(long, conflicts_with = "new")]
        id: Option<String>,
        /// Content type: auto (default), html, svg, or mermaid
        #[arg(long = "type", value_enum, default_value_t = ArtifactTypeArg::Auto)]
        kind: ArtifactTypeArg,
        /// Additional tags (repeatable or comma-separated; `#artifact` is always included)
        #[arg(short = 'T', long = "tag", value_delimiter = ',')]
        tags: Vec<String>,
        /// Space name, id, or unique prefix
        #[arg(short, long)]
        space: Option<String>,
        /// Project group name (auto-inferred from current directory if omitted)
        #[arg(short, long)]
        project: Option<String>,
        /// Always create a new artifact even if one with the same title exists
        #[arg(long)]
        new: bool,
        /// Save without popping open or focusing the Artifact Stage on connected apps
        #[arg(long)]
        no_open: bool,
        /// Force writing as a legacy `#artifact` Markdown draft instead of an Open Artifact `page`
        #[arg(long = "legacy-draft")]
        legacy_draft: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Watch a local artifact file and hot-reload the Artifact Stage on every save
    Watch {
        /// Artifact file path to watch
        file: String,
        /// Artifact title (defaults to filename stem)
        #[arg(short = 't', long)]
        title: Option<String>,
        /// Existing artifact id or unique prefix to update in-place
        #[arg(long)]
        id: Option<String>,
        /// Content type: auto (default), html, svg, or mermaid
        #[arg(long = "type", value_enum, default_value_t = ArtifactTypeArg::Auto)]
        kind: ArtifactTypeArg,
        /// Additional tags (repeatable or comma-separated; `#artifact` is always included)
        #[arg(short = 'T', long = "tag", value_delimiter = ',')]
        tags: Vec<String>,
        /// Space name, id, or unique prefix
        #[arg(short, long)]
        space: Option<String>,
        /// Project group name (auto-inferred from current directory if omitted)
        #[arg(short, long)]
        project: Option<String>,
        /// Force writing as a legacy `#artifact` Markdown draft instead of an Open Artifact `page`
        #[arg(long = "legacy-draft")]
        legacy_draft: bool,
        /// Poll interval in milliseconds (minimum 100)
        #[arg(long, default_value_t = 300)]
        interval: u64,
    },
    /// List artifacts (notes tagged `#artifact`)
    #[command(visible_alias = "list")]
    Ls {
        /// Filter by Space (name, id, or unique prefix)
        #[arg(short, long)]
        space: Option<String>,
        /// Filter by project group
        #[arg(short, long)]
        project: Option<String>,
        /// Search query across title, content, and tags
        #[arg(short = 'q', long = "query")]
        query: Option<String>,
        /// Max artifacts to show
        #[arg(short = 'n', long, default_value_t = 30)]
        limit: usize,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Open/focus an existing artifact in the Artifact Stage on connected apps
    #[command(visible_alias = "show")]
    Open {
        /// Artifact id or unique prefix
        id: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Create a PUBLIC read-only link to an artifact (live by default; pass --snapshot to freeze)
    Share {
        /// Artifact id or unique prefix
        id: String,
        /// Always show the latest version (default)
        #[arg(long, conflicts_with = "snapshot")]
        live: bool,
        /// Freeze a snapshot copy instead of tracking live edits
        #[arg(long)]
        snapshot: bool,
        /// Link lifetime: 7d, 30d or a bare number of days (default: never expires)
        #[arg(long)]
        expires: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Native Open Artifacts (slides, design, design-system, whiteboard, sheets, data, docs, motion, page)
    #[command(visible_alias = "open-artifacts")]
    Oa {
        #[command(subcommand)]
        action: OpenArtifactAction,
    },
}

#[derive(Subcommand)]
enum OpenArtifactAction {
    /// List supported Open Artifact types and their file layouts
    Types {
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Show the official authoring guide (SKILL.md or reference doc) for an Open Artifact type
    Guide {
        /// Artifact type (slides|design|design-system|whiteboard|sheets|data|docs|motion|page); omit to list all
        #[arg(value_name = "TYPE")]
        kind: Option<String>,
        /// Optional reference filename (e.g. `format.md`, `example.json`)
        #[arg(long = "ref", value_name = "FILE")]
        reference: Option<String>,
        /// List available reference filenames for this type
        #[arg(long)]
        list_refs: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Create a new Open Artifact (slides|design|design-system|whiteboard|sheets|data|docs|motion|page)
    Create {
        /// Artifact type
        #[arg(short = 'k', long = "type")]
        kind: String,
        /// Artifact title
        #[arg(short = 't', long)]
        title: String,
        /// Optional Space name or id
        #[arg(short, long)]
        space: Option<String>,
        /// Tag(s) to attach (repeatable)
        #[arg(long = "tag", value_name = "TAG")]
        tags: Vec<String>,
        /// Optional project group
        #[arg(short = 'p', long)]
        project: Option<String>,
        /// Optional local folder of initial files to upload immediately
        #[arg(long)]
        dir: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Push a single HTML/SVG file (or stdin) straight into an Open Artifact `page` (auto-reuses by title)
    PushPage {
        /// Local HTML/SVG file path (or `-` / omitted for stdin)
        file: Option<String>,
        /// Page title (defaults to filename stem)
        #[arg(short = 't', long)]
        title: Option<String>,
        /// Explicit Open Artifact id (`oa_...`) to update in place
        #[arg(long)]
        id: Option<String>,
        /// Optional Space name or id
        #[arg(short, long)]
        space: Option<String>,
        /// Tag(s) to attach (repeatable)
        #[arg(long = "tag", value_name = "TAG")]
        tags: Vec<String>,
        /// Optional project group
        #[arg(short = 'p', long)]
        project: Option<String>,
        /// Always create a new page instead of reusing by title
        #[arg(long = "new")]
        force_new: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// List Open Artifacts
    #[command(visible_alias = "list")]
    Ls {
        /// Filter by artifact type
        #[arg(short = 'k', long = "type")]
        kind: Option<String>,
        /// Filter by Space
        #[arg(short, long)]
        space: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Push a local folder of files to an Open Artifact (live-reloads open editors)
    Push {
        /// Artifact id (`oa_...`)
        id: String,
        /// Local folder to publish
        dir: String,
        /// Optional version note
        #[arg(long)]
        note: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Pull all files of an Open Artifact into a local folder
    Pull {
        /// Artifact id (`oa_...`)
        id: String,
        /// Destination folder
        dir: String,
    },
    /// Write a single relative file inside an Open Artifact
    Write {
        /// Artifact id (`oa_...`)
        id: String,
        /// Artifact-relative path (e.g. `project/deck.json`, `db/board/meta.json`)
        path: String,
        /// Read content from a local file
        #[arg(long)]
        file: Option<String>,
        /// Inline UTF-8 content
        #[arg(long)]
        content: Option<String>,
    },
    /// Read a single relative file from an Open Artifact
    Read {
        /// Artifact id (`oa_...`)
        id: String,
        /// Artifact-relative path
        path: String,
    },
    /// List comment threads on an Open Artifact
    Comments {
        /// Artifact id (`oa_...` or unique prefix)
        id: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Show metadata and file listing of an Open Artifact
    Show {
        /// Artifact id (`oa_...` or unique prefix)
        id: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Rename an Open Artifact
    Rename {
        /// Artifact id (`oa_...` or unique prefix)
        id: String,
        /// New title
        #[arg(short = 't', long)]
        title: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Delete an Open Artifact
    #[command(visible_alias = "delete")]
    Rm {
        /// Artifact id (`oa_...` or unique prefix)
        id: String,
    },
    /// Create a public read-only share link (`/s/<token>`) for an Open Artifact
    Share {
        /// Artifact id (`oa_...` or unique prefix)
        id: String,
        /// `snapshot` (frozen copy, default) or `live` (always reflects latest version)
        #[arg(long, default_value = "snapshot")]
        mode: String,
        /// Expiry in days (e.g. `7d`, `30d`, `14`)
        #[arg(long)]
        expires: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// List active public share links for Open Artifacts
    Shares {
        /// Optional artifact id (`oa_...` or unique prefix) to filter by
        id: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Revoke a public share link (by share id/prefix or artifact id)
    Unshare {
        /// Share id/prefix, or artifact id to revoke all its active shares
        query: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
}

async fn run_open_artifact_action(
    hub_client: &client::HubClient,
    action: OpenArtifactAction,
) -> Result<(), CliError> {
    match action {
        OpenArtifactAction::Types { json } => {
            commands::open_artifact::list_types(json);
            Ok(())
        }
        OpenArtifactAction::Guide {
            kind,
            reference,
            list_refs,
            json,
        } => {
            commands::open_artifact::guide(
                hub_client,
                kind.as_deref(),
                reference.as_deref(),
                list_refs,
                json,
            )
            .await
        }
        OpenArtifactAction::Create {
            kind,
            title,
            space,
            tags,
            project,
            dir,
            json,
        } => {
            commands::open_artifact::create(
                hub_client,
                &kind,
                &title,
                space.as_deref(),
                &tags,
                project.as_deref(),
                dir.as_deref(),
                json,
            )
            .await
        }
        OpenArtifactAction::PushPage {
            file,
            title,
            id,
            space,
            tags,
            project,
            force_new,
            json,
        } => {
            commands::open_artifact::push_page(
                hub_client,
                file.as_deref(),
                title.as_deref(),
                id.as_deref(),
                space.as_deref(),
                &tags,
                project.as_deref(),
                force_new,
                json,
            )
            .await
        }
        OpenArtifactAction::Ls { kind, space, json } => {
            commands::open_artifact::list(hub_client, kind.as_deref(), space.as_deref(), json).await
        }
        OpenArtifactAction::Show { id, json } => {
            commands::open_artifact::show(hub_client, &id, json).await
        }
        OpenArtifactAction::Rename { id, title, json } => {
            commands::open_artifact::rename(hub_client, &id, &title, json).await
        }
        OpenArtifactAction::Rm { id } => commands::open_artifact::remove(hub_client, &id).await,
        OpenArtifactAction::Push {
            id,
            dir,
            note,
            json,
        } => {
            commands::open_artifact::push_dir(hub_client, &id, &dir, note.as_deref(), json).await
        }
        OpenArtifactAction::Pull { id, dir } => {
            commands::open_artifact::pull_dir(hub_client, &id, &dir).await
        }
        OpenArtifactAction::Write {
            id,
            path,
            file,
            content,
        } => {
            commands::open_artifact::write_single(
                hub_client,
                &id,
                &path,
                file.as_deref(),
                content.as_deref(),
            )
            .await
        }
        OpenArtifactAction::Read { id, path } => {
            commands::open_artifact::read_single(hub_client, &id, &path).await
        }
        OpenArtifactAction::Comments { id, json } => {
            commands::open_artifact::comments(hub_client, &id, json).await
        }
        OpenArtifactAction::Share {
            id,
            mode,
            expires,
            json,
        } => {
            commands::open_artifact::share(hub_client, &id, &mode, expires.as_deref(), json).await
        }
        OpenArtifactAction::Shares { id, json } => {
            commands::open_artifact::shares(hub_client, id.as_deref(), json).await
        }
        OpenArtifactAction::Unshare { query, json } => {
            commands::open_artifact::unshare(hub_client, &query, json).await
        }
    }
}

#[derive(Subcommand)]
enum DbAction {
    /// Create a database (a table whose rows are notes/drafts)
    Create {
        /// Database name (unique within the project)
        name: String,
        /// Column as <name>:<type>[=opt1,opt2]; types: text, number, select, multi_select, date, checkbox, url (repeatable)
        #[arg(long = "col")]
        cols: Vec<String>,
        /// Project group (auto-inferred from current directory if omitted)
        #[arg(short, long)]
        project: Option<String>,
        /// Succeed and return the existing database if the name is taken
        #[arg(long)]
        if_not_exists: bool,
        /// Append an inline ```database``` embed block directly into this Note (id or unique prefix)
        #[arg(long = "in-note", visible_alias = "in-draft")]
        in_note: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// List databases
    List {
        /// Project group (auto-inferred from current directory if omitted)
        #[arg(short, long)]
        project: Option<String>,
        /// List databases of every project
        #[arg(long)]
        all_projects: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Show or change a database's columns (add/remove/rename)
    Schema {
        /// Database name, id or unique id prefix
        db: String,
        /// Add a column <name>:<type>[=opt1,opt2] (repeatable)
        #[arg(long = "add-col")]
        add_col: Vec<String>,
        /// Remove a column by name (repeatable)
        #[arg(long = "rm-col")]
        rm_col: Vec<String>,
        /// Rename the database
        #[arg(long)]
        rename: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Add a row (updates the row with the same title unless --new)
    Add {
        /// Database name, id or unique id prefix
        db: String,
        /// Row title
        title: String,
        /// Set a property: <col>=<value> (repeatable; empty value clears)
        #[arg(long = "set")]
        set: Vec<String>,
        /// Row content (markdown)
        #[arg(long, conflicts_with = "content_stdin")]
        content: Option<String>,
        /// Read row content from stdin
        #[arg(long)]
        content_stdin: bool,
        /// Always create a new row even if the title exists
        #[arg(long)]
        new: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Update a row's properties, title or content
    Update {
        /// Database name, id or unique id prefix
        db: String,
        /// Row title, id or unique id prefix
        row: String,
        /// Set a property: <col>=<value> (repeatable; empty value clears)
        #[arg(long = "set")]
        set: Vec<String>,
        /// New title
        #[arg(long)]
        title: Option<String>,
        /// New content (markdown)
        #[arg(long, conflicts_with = "content_stdin")]
        content: Option<String>,
        /// Read new content from stdin
        #[arg(long)]
        content_stdin: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Query rows. --where forms: col=v, col!=v, col~v (contains), col!~v, col>v, col>=v, col<v, col<=v, col:empty, col:not_empty (ANDed)
    Query {
        /// Database name, id or unique id prefix
        db: String,
        /// Filter expression (repeatable, ANDed)
        #[arg(long = "where")]
        where_: Vec<String>,
        /// Sort as <col>[:asc|:desc] (repeatable)
        #[arg(long)]
        sort: Vec<String>,
        /// Substring search on the title
        #[arg(long)]
        search: Option<String>,
        /// Max rows to return (hub default 100, max 500)
        #[arg(long)]
        limit: Option<usize>,
        /// Rows to skip
        #[arg(long)]
        offset: Option<usize>,
        /// Hub response as JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Print one row: properties, then content
    Get {
        /// Database name, id or unique id prefix
        db: String,
        /// Row title, id or unique id prefix
        row: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Delete rows
    Rm {
        /// Database name, id or unique id prefix
        db: String,
        /// Row titles, ids or unique id prefixes
        #[arg(required = true)]
        rows: Vec<String>,
    },
    /// Delete a database and all its rows
    Drop {
        /// Database name, id or unique id prefix
        db: String,
        /// Confirm the deletion
        #[arg(long)]
        yes: bool,
    },
    /// Import rows from a CSV file (header row required; `-` reads stdin)
    Import {
        /// Database name, id or unique id prefix
        db: String,
        /// CSV file path, or - for stdin
        file: String,
        /// Header of the title column (default: "title"/"name", else the first column)
        #[arg(long)]
        title_col: Option<String>,
        /// Create the database if missing; unknown headers become text columns
        #[arg(long)]
        create: bool,
        /// Always create new rows instead of updating same-titled ones
        #[arg(long)]
        new: bool,
        /// Project group used when creating (auto-inferred if omitted)
        #[arg(short, long)]
        project: Option<String>,
        /// Machine-readable JSON summary on stdout
        #[arg(long)]
        json: bool,
    },
    /// Export rows as CSV or JSON
    Export {
        /// Database name, id or unique id prefix
        db: String,
        /// Filter expression (repeatable, same grammar as `db query`)
        #[arg(long = "where")]
        where_: Vec<String>,
        /// Sort as <col>[:asc|:desc] (repeatable)
        #[arg(long)]
        sort: Vec<String>,
        /// Output format: csv or json
        #[arg(long, default_value = "csv")]
        format: String,
        /// Write to a file instead of stdout
        #[arg(short, long)]
        output: Option<std::path::PathBuf>,
    },
    /// Create a PUBLIC read-only live link to a database view (anyone with the URL can view it)
    Share {
        /// Database name, id or unique id prefix
        db: String,
        /// View to share: name or id (default: the first view)
        #[arg(long)]
        view: Option<String>,
        /// Link lifetime: 7d, 30d or a bare number of days (default: never expires)
        #[arg(long)]
        expires: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// List active share links of a database
    Shares {
        /// Database name, id or unique id prefix
        db: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Revoke a share link by share id, or all links of a database
    Unshare {
        /// Share id / unique prefix, or a database name / id (revokes all its links)
        target: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
}

#[derive(Subcommand)]
enum SpacesAction {
    /// List spaces
    Ls {
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Create a new space
    Create {
        /// Space name
        name: String,
        /// Default working directory for new terminals in this space
        #[arg(long)]
        cwd: Option<String>,
        /// Accent color (e.g. #3b82f6)
        #[arg(long)]
        color: Option<String>,
        /// Icon name or emoji
        #[arg(long)]
        icon: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Rename a space (by id, unique prefix, or name)
    Rename {
        /// Space id, unique prefix, or name
        space: String,
        /// New name for the space
        new_name: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Set custom Bot sidebar group display order for a space (pass no groups to clear)
    GroupOrder {
        /// Space id, unique prefix, or name
        space: String,
        /// Ordered group names
        groups: Vec<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Delete a space (unassigns its groups and drafts without deleting them)
    Rm {
        /// Space id, unique prefix, or name
        space: String,
    },
}

#[derive(Subcommand)]
enum Commands {
    /// Manage Spaces (top-level project/context containers for groups and drafts)
    Spaces {
        #[command(subcommand)]
        action: SpacesAction,
    },
    /// Manage Bots: adopt a terminal as a Bot (`adopt`, `whoami`, `set`, `archive`) and legacy SOUL.md/MEMORY.md Bots
    Bot {
        #[command(subcommand)]
        action: commands::bots::BotAction,
    },
    /// Shared Bot group chat rooms (`ls`, `read`, `reply`, `stop`)
    Group {
        #[command(subcommand)]
        action: commands::bot_groups::GroupAction,
    },
    /// The old name of a Bot's part of `offdesk task`; it still works
    #[command(hide = true)]
    Item {
        #[command(subcommand)]
        action: commands::terminal_bots::ItemAction,
    },
    /// Ask the owner a question with options and return immediately; the answer is typed into this terminal
    Ask(commands::terminal_bots::AskArgs),
    /// Hand work to another Bot, in any Space: it takes the responsibility and hands it back with `task review`
    Handoff(commands::delegation::HandoffArgs),
    /// Ask another Bot (in any Space) a question and keep the responsibility; it answers with `offdesk reply`
    Question(commands::delegation::QuestionArgs),
    /// Answer a question another Bot asked you
    Reply(commands::delegation::ReplyArgs),
    /// Tell the Space's dispatcher something (owner only); the first message starts it
    Tell(commands::delegation::TellArgs),
    /// Messages you sent and received as a Bot, latest first
    Inbox(commands::delegation::InboxArgs),
    /// Print your dossier as a Bot: who you are, the owner's rules, teammates, your notes, open items
    Dossier {
        /// For agent hooks: print nothing and exit 0 on any problem or outside a Bot terminal
        #[arg(long)]
        hook: bool,
        /// With --hook: print only a dossier newer than the last one shown in this terminal
        #[arg(long, requires = "hook")]
        changed: bool,
    },
    /// Your notes as a Bot (`add`, `search`, `scopes`, `bind`, `list`, `show`, `forget`): durable learnings that outlive this session
    Memory {
        #[command(subcommand)]
        action: commands::dossier::MemoryAction,
    },
    /// Your self-learning knowledge base (`add`, `ls`, `show`, `dismiss`, `feedback`)
    Learn {
        #[command(subcommand)]
        action: commands::learning::LearnAction,
    },
    /// Capture and triage Bot/platform improvement leads (`offdesk improve "<observation>"`, `list`, `show`, `link`, `verify`, `resolve`, `dismiss`, `maintainer`)
    Improve(commands::improve::ImproveArgs),
    /// Consult the built-in Second Brain heterogeneous model (`offdesk consult "<question>"`, `config`, `logs`)
    Consult(commands::consult::ConsultArgs),
    /// Inside a side chat (支线对话): `title` names it in a few words, `done` hands it back for
    /// the user to confirm, `reopen` goes back to work. Only the user closes it
    Chat {
        #[command(subcommand)]
        action: commands::side_chat::ChatAction,
    },
    /// Your rules as a Bot: `propose` one (applies immediately), `list` them
    Rule {
        #[command(subcommand)]
        action: commands::dossier::RuleAction,
    },
    /// Scheduled routines for a Bot (`list`, `add`, `rm`, `run`, `runs`): remind, patrol, tidy, or study on a schedule
    Routine {
        #[command(subcommand)]
        action: commands::routine::RoutineAction,
    },
    /// Your SOUL as a Bot: `show` it or `propose` a new one (applies immediately)
    Soul {
        #[command(subcommand)]
        action: commands::dossier::SoulAction,
    },
    /// The journal of what you closed (one line per finished or canceled item)
    Journal {
        /// How many lines
        #[arg(long, default_value_t = 20)]
        limit: i64,
    },
    /// Agent-to-agent communication bus (direct messages, project channels, threads)
    Msg {
        #[command(subcommand)]
        action: MsgAction,
    },
    /// Unified queue of runs, terminals, bots, and orchestrations waiting on you
    NeedsYou {
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Multi-agent orchestration (spawn workers, inspect run tree, event-driven mail)
    #[command(visible_alias = "orch")]
    Orchestrate {
        #[command(subcommand)]
        action: OrchestrateAction,
    },
    /// Manage per-terminal prompt queue and live steering
    Queue {
        #[command(subcommand)]
        action: commands::queue::QueueAction,
    },
    /// Quick flomo-style memo capture (shortcut for `offdesk note add`)
    Memo(DraftAddArgs),
    /// Design canvases (a folder of screens) and interactive pages (one file): `push`, `watch`, `ls`, `open`, `share`
    #[command(name = "artifact", visible_aliases = ["art", "wireframe"])]
    Artifact {
        #[command(subcommand)]
        action: ArtifactAction,
    },
    /// Create & update interactive Studio Open Artifacts: slides (PPT), sheets, whiteboard, design, data dashboards, and pages
    #[command(visible_alias = "open-artifact")]
    Oa {
        #[command(subcommand)]
        action: OpenArtifactAction,
    },
    /// Flomo-style notes, memos & markdown documents (for agents & humans across desktop/mobile)
    #[command(name = "note", visible_alias = "draft", alias = "notes")]
    Draft {
        #[command(subcommand)]
        action: DraftAction,
    },
    /// Every task: the person's to-dos and what Bots took on (`add`, `ls`, `take`, `set`, `review`, `done`, `comment`, `edit`)
    #[command(name = "task", visible_alias = "todo", alias = "tasks")]
    Todo {
        #[command(subcommand)]
        action: Option<TodoAction>,
        /// Filter by Space (when running bare `offdesk task`)
        #[arg(short, long)]
        space: Option<String>,
        /// Machine-readable JSON on stdout (when running bare `offdesk task`)
        #[arg(long)]
        json: bool,
    },
    /// Structured tables of drafts (task boards, comparison tables, bug lists): create, add, query, import/export
    Db {
        #[command(subcommand)]
        action: DbAction,
    },
    /// Encrypted Secrets, Accounts & API Keys Vault (`list`, `set`, `reveal`, `rm`)
    Vault {
        #[command(subcommand)]
        action: VaultAction,
    },
    /// List machines, or forget one
    Machines {
        #[command(subcommand)]
        action: Option<MachinesAction>,
        /// Include offline registered hosts
        #[arg(long)]
        all: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Show remaining LLM quota / usage across machines (Claude Code, Codex, Antigravity)
    Usage {
        /// Ask online machines to re-collect usage before printing
        #[arg(long)]
        refresh: bool,
        /// Include offline registered hosts
        #[arg(long)]
        all: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Print clickable links that download files (or open folders) from this
    /// machine in the Offdesk app
    Fetch {
        /// Files or directories on this machine
        #[arg(required = true)]
        paths: Vec<String>,
        /// Print only the file:// URL, with no escape sequences
        #[arg(long)]
        plain: bool,
    },
    /// List terminals
    Ls {
        /// Filter to one machine (id or unique prefix)
        #[arg(long)]
        machine: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Interactive TUI session picker + native raw-TTY terminal attach (great in Ghostty / Alacritty / iTerm2)
    Tui {
        /// Filter to one machine (id, prefix, or name)
        #[arg(long)]
        machine: Option<String>,
        /// Read-only watch mode (do not claim control or resize remote PTY)
        #[arg(long)]
        watch: bool,
    },
    /// Attach directly to a remote terminal in native raw-TTY mode (Ctrl+] to detach)
    Attach {
        /// Terminal id, prefix, or fuzzy title match
        target: String,
        /// Read-only watch mode (do not claim control or resize remote PTY)
        #[arg(long)]
        watch: bool,
    },
    /// Answer an agent run that waits on you (see `offdesk runs --waiting`): approve or
    /// decline, pick an option, or answer in words. Typed into its terminal for you
    Answer {
        /// Run id or unique prefix
        run: String,
        /// Approve what it asks to do
        #[arg(long, conflicts_with_all = ["decline", "option", "text"])]
        approve: bool,
        /// Decline it
        #[arg(long, conflicts_with_all = ["option", "text"])]
        decline: bool,
        /// Pick one of its options by id (as `offdesk runs --json` lists them)
        #[arg(long)]
        option: Option<String>,
        /// Answer in your own words
        #[arg(long)]
        text: Option<String>,
    },
    /// For Claude Code and Codex hooks: report the agent's state to Offdesk (reads the
    /// hook's JSON on stdin; prints nothing, always succeeds)
    #[command(hide = true)]
    Hook {
        /// claude or codex
        agent: String,
        /// The hook event, e.g. PreToolUse; `notify` for Codex's notify program
        event: String,
        /// Codex notify: the person's own notify program and its arguments (run after
        /// Offdesk's, with the same JSON), then the JSON argument Codex adds
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Report on your own work from an agent in an Offdesk terminal: a note, that
    /// you're blocked, or that you're done. People see it on the agent run
    Run {
        #[command(subcommand)]
        action: RunAction,
    },
    /// Offdesk Cloud tasks: read and post comments, with your Offdesk Cloud
    /// API key (`offdesk cloud login`). Also installed as `odc`
    Cloud {
        #[command(subcommand)]
        action: cloud::CloudAction,
    },
    /// Connect coding agents to Offdesk
    Agents {
        #[command(subcommand)]
        action: AgentsAction,
    },
    /// List agent runs: the coding agents (Claude Code, Codex) in your terminals and
    /// what they're doing. Open runs unless --all
    Runs {
        /// Filter to one machine (id, unique prefix or name)
        #[arg(long)]
        machine: Option<String>,
        /// Also runs that ended in the last day
        #[arg(long)]
        all: bool,
        /// Only runs waiting on a person (e.g. a confirmation on screen)
        #[arg(long)]
        waiting: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Start Claude Code or Codex in a new terminal with its first message. It asks
    /// for permissions as usual (there's no way to skip them from here); follow it with
    /// `offdesk runs`
    Start {
        /// Machine id, unique prefix or name
        machine: String,
        /// claude or codex
        #[arg(long, value_enum)]
        agent: StartAgent,
        /// The folder to work in, on that machine
        #[arg(long)]
        cwd: String,
        /// Its first message (passed as is; nothing in it runs in the shell)
        #[arg(long, conflicts_with = "prompt_file")]
        prompt: Option<String>,
        /// Read the first message from a file (`-` for stdin)
        #[arg(long)]
        prompt_file: Option<String>,
        /// A name for the run, shown beside it
        #[arg(long)]
        label: Option<String>,
        /// Your own reference (an issue, a task); the agent gets it as OFFDESK_EXTERNAL_REF
        #[arg(long = "ref")]
        external_ref: Option<String>,
        /// The agent's permission mode: ask (before edits and commands), accept-edits
        /// (edits go ahead, commands ask), plan (Claude only) or auto (it goes ahead
        /// without asking: Claude auto, Codex --yolo). Default: its own settings
        #[arg(long, value_enum)]
        mode: Option<StartMode>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// API tokens: list them, make one limited to agent runs (or with full access),
    /// delete one, or see what tokens did. Needs a full-access token
    Tokens {
        #[command(subcommand)]
        action: Option<TokensAction>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Webhooks: agent run events POSTed to a URL, signed (docs/webhooks.md). Needs a
    /// full-access token
    Webhooks {
        #[command(subcommand)]
        action: Option<WebhooksAction>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Bridges: servers the hub keeps a connection to, which see agent runs and,
    /// within what you allow here, answer them and start agents. Needs a full-access token
    Bridges {
        #[command(subcommand)]
        action: Option<BridgesAction>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Open a new terminal on a machine
    Open {
        /// Machine id or unique prefix
        machine: String,
        /// Working directory for the new terminal
        #[arg(long)]
        cwd: String,
        /// Shell command to run at startup
        #[arg(long)]
        cmd: Option<String>,
        /// Existing workspace group name (groups are not auto-created)
        #[arg(long)]
        group: Option<String>,
        #[arg(long)]
        cols: Option<u16>,
        #[arg(long)]
        rows: Option<u16>,
        /// Who is opening it, shown on the terminal as "opened by agent"
        /// (e.g. claude); defaults to the API token's name
        #[arg(long)]
        label: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Capture the current screen of a terminal, or of every terminal with --all (read-only watcher).
    /// JSON activity fields are observed during the capture window only.
    Read {
        /// Terminal id or unique prefix
        term: Option<String>,
        /// Capture every terminal in one batch (use --machine to filter)
        #[arg(long, conflicts_with = "term")]
        all: bool,
        /// Batch only: only terminals on this machine (id or unique prefix)
        #[arg(long, requires = "all")]
        machine: Option<String>,
        /// Print only the last N lines (after trimming blank lines)
        #[arg(long)]
        lines: Option<usize>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
        /// Stop capturing after this many ms without output
        #[arg(long, default_value = "500")]
        quiet_ms: u64,
        /// Total capture timeout in seconds, 0 = forever
        #[arg(long, default_value = "10s", value_parser = attach::parse_secs)]
        timeout: u64,
        /// Batch only: max terminals captured concurrently
        #[arg(long, default_value = "8", requires = "all")]
        concurrency: usize,
        /// Batch JSON only: also include unreachable terminals as error entries
        #[arg(long, requires = "all")]
        include_unreachable: bool,
    },
    /// Send text to a terminal (claims control, last-writer-wins)
    Send {
        /// Terminal id or unique prefix
        term: String,
        /// Text to send (joined with single spaces)
        #[arg(required = true)]
        text: Vec<String>,
        /// Do not append Enter (\\r)
        #[arg(long)]
        no_enter: bool,
    },
    /// Send key presses to a terminal (claims control, last-writer-wins)
    Key {
        /// Terminal id or unique prefix
        term: String,
        /// Keyspecs: Enter, Esc, Tab, BTab, Space, Up|Down|Left|Right, Home,
        /// End, PgUp, PgDn, Del, Backspace, F1-F12, C-<letter>, C-[
        #[arg(required = true, value_name = "KEY")]
        keys: Vec<String>,
    },
    /// Wait for a pattern or silence on a terminal (read-only watcher)
    #[command(group(
        ArgGroup::new("condition")
            .args(["pattern", "silence"])
            .required(true)
            .multiple(true)
    ))]
    Wait {
        /// Terminal id or unique prefix
        term: String,
        /// Exit 0 when this regex matches the current screen
        #[arg(long)]
        pattern: Option<String>,
        /// Exit 0 after this many ms without output
        #[arg(long)]
        silence: Option<u64>,
        /// Give up after this many seconds (default 60, 0 = forever) -> exit 1
        #[arg(long, default_value = "60")]
        timeout: u64,
    },
    /// Kill a terminal
    Kill {
        /// Terminal id or unique prefix
        term: String,
        /// Do not ask for confirmation
        #[arg(long)]
        yes: bool,
    },
    /// Rewrite a group's pane layout; open web clients update live
    Layout {
        #[command(subcommand)]
        action: LayoutAction,
    },
    /// Drive a node's Chromium (the agent browser)
    #[command(after_help = "\
Exit codes:
  0  success (wait: matched; handoff --wait / wait-control: a person is done)
  1  timeout (wait, handoff --wait, wait-control)
  2  error
  3  take: a person is using the page right now (retry later or pass --force).
     Also: a person is controlling the browser, so goto/click/fill/upload/press/login/dialog/close
     were refused. Run `offdesk browser wait-control <browser>` to wait for them,
     or `offdesk browser handoff <browser> --reason \"...\" --wait` to ask for
     help and wait until they hand control back. snapshot, screenshot, wait
     and ls still work while a person is in control.

A page that opens a window (a popup, a target=_blank link) gets an agent
browser of its own: `ls --json` shows it with `opener_browser_id`.")]
    Browser {
        #[command(subcommand)]
        action: BrowserAction,
    },
    /// Serve the agent browser as MCP tools over stdio (for Claude Code, Codex, ...)
    #[command(after_help = "\
Register it with an agent that speaks MCP, from inside an offdesk terminal:
  claude mcp add offdesk-dev -- offdesk mcp
  codex mcp add offdesk-dev -- offdesk mcp

Tools: browser_open, browser_list, browser_close, browser_goto,
browser_snapshot, browser_click, browser_fill, browser_upload, browser_press, browser_dialog,
browser_wait, browser_screenshot, browser_handoff, browser_wait_control, browser_take_control,
browser_logins, browser_login. They make the same
hub calls as `offdesk browser ...`; the hub URL and token come from the same
flags, OFFDESK_URL / OFFDESK_TOKEN, or config.toml. Only JSON-RPC goes to
stdout; diagnostics go to stderr.

A tool result with isError says a person is controlling the browser (wait with
browser_wait_control) or the call failed. browser_wait, browser_handoff and
browser_wait_control that time out are not errors; their text says so.")]
    Mcp,
    /// Versions of this CLI and the hub, and whether a newer release is out
    Version,
    /// Print how to update each part that is behind (changes nothing)
    Update,
    /// Open the hub in a browser. On the machine that runs the hub this is
    /// `offdesk-hub link`: the sign-in link, with the code for a phone;
    /// elsewhere it opens the hub's address
    Link {
        /// Print the link without opening a browser
        #[arg(long)]
        no_open: bool,
    },
}

#[derive(Subcommand)]
enum RunAction {
    /// Progress worth telling a person, e.g. "Found it: tax is added twice"
    Note {
        #[arg(required = true, num_args = 1..)]
        text: Vec<String>,
    },
    /// You stopped and need help, e.g. "2 tests still fail after 3 tries"
    Blocked {
        #[arg(required = true, num_args = 1..)]
        text: Vec<String>,
    },
    /// You finished items of your task's checklist (its `- [ ]` lines): each a number from
    /// the list or words from the item, e.g. `offdesk run check 2 "页面刷新"`. Only those
    /// boxes are ticked, on the task this run was handed (local or Offdesk Cloud)
    Check {
        #[arg(required = true, num_args = 1..)]
        items: Vec<String>,
    },
    /// The work is finished: what changed and how to check it
    Done {
        #[arg(required = true, num_args = 1..)]
        summary: Vec<String>,
        /// A link to hand over, e.g. the pull request
        #[arg(long)]
        link: Option<String>,
    },
}

#[derive(Subcommand)]
enum AgentsAction {
    /// Claude Code hooks that report each session's state (working, waiting on you,
    /// idle) to Offdesk
    Hooks {
        #[command(subcommand)]
        action: HooksAction,
    },
    /// Install, check, or remove the `offdesk` agent skill so Claude Code, Codex,
    /// and Antigravity know how to use `offdesk draft`, `browser`, `fetch`, `db`, `msg`, etc.
    Skill {
        #[command(subcommand)]
        action: SkillAction,
    },
}

#[derive(Subcommand)]
enum SkillAction {
    /// Install (or update) the built-in `offdesk` skill into ~/.agents/skills/offdesk
    /// and link it into ~/.claude/skills, ~/.codex/skills, ~/.gemini/skills and
    /// ~/.gemini/config/skills (Antigravity CLI), for the agents that are installed
    Install {
        /// Print the skill markdown to stdout instead of writing files
        #[arg(long)]
        print: bool,
        /// Overwrite an existing unmanaged SKILL.md
        #[arg(long)]
        force: bool,
        /// Quietly install or update only when needed, never over a custom SKILL.md or after
        /// an uninstall (the Node runs this when it looks for agents)
        #[arg(long, hide = true, conflicts_with_all = ["print", "force"])]
        auto: bool,
    },
    /// Show whether the installed skill matches this offdesk CLI version
    Status,
    /// Remove the offdesk-managed skill files and links
    Uninstall {
        /// Remove even if SKILL.md was customized outside offdesk
        #[arg(long)]
        force: bool,
    },
}

#[derive(Subcommand)]
enum HooksAction {
    /// Add Offdesk's hooks to Claude Code's settings and its notify to Codex's config
    /// (your own hooks and notify program stay; files are backed up first)
    Install {
        /// Only this agent's
        #[arg(long, value_enum)]
        agent: Option<StartAgent>,
        /// Print the resulting files instead of writing them
        #[arg(long)]
        print: bool,
    },
    /// Remove only Offdesk's hooks and notify again
    Uninstall {
        /// Only this agent's
        #[arg(long, value_enum)]
        agent: Option<StartAgent>,
        /// Print the resulting files instead of writing them
        #[arg(long)]
        print: bool,
    },
}

#[derive(Subcommand)]
enum BrowserAction {
    /// Open a new agent browser tab; prints its id
    Open {
        /// URL to load (default: blank page)
        #[arg(value_name = "URL")]
        page: Option<String>,
        /// Machine id, unique id prefix, or name (default: the only online machine, or this one)
        #[arg(long)]
        machine: Option<String>,
        /// Open in a fresh isolated context: no shared cookies or logins,
        /// nothing persisted, gone when its last tab closes
        #[arg(long)]
        private: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// List agent browsers (on every online machine unless --machine)
    Ls {
        /// Machine id, unique id prefix, or name
        #[arg(long)]
        machine: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Close an agent browser
    Close {
        /// Browser id or unique prefix
        browser: String,
    },
    /// Navigate to a URL
    Goto {
        /// Browser id or unique prefix
        browser: String,
        #[arg(value_name = "URL")]
        page: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Print the page as text with [ref=eN] handles for click/fill
    Snapshot {
        /// Browser id or unique prefix
        browser: String,
    },
    /// Click an element from the latest snapshot, the smallest visible
    /// element with some text that no other element covers (in any
    /// iframe), or a point of the viewport
    Click {
        /// Browser id or unique prefix
        browser: String,
        /// Element ref, e.g. e12
        #[arg(required_unless_present_any = ["text", "xy"], conflicts_with_all = ["text", "xy"])]
        element: Option<String>,
        /// Click by visible text instead of a ref, e.g. --text "账密登录".
        /// Prefers an element that is not covered by another one
        #[arg(long, conflicts_with = "xy")]
        text: Option<String>,
        /// Click at viewport coordinates X,Y in CSS pixels, e.g. --xy 640,360.
        /// Screenshots are 1:1 with CSS pixels (1280x800 viewport, scale 1),
        /// so a pixel in a plain screenshot is the point; in a --full
        /// screenshot subtract the page's scroll offset first
        #[arg(long, value_name = "X,Y", value_parser = commands::browser::parse_xy)]
        xy: Option<(f64, f64)>,
    },
    /// List the 1Password logins saved for the page the browser is on (no secrets)
    Logins {
        /// Browser id or unique prefix
        browser: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Log in with a 1Password item: fills username and password (or live 2FA
    /// TOTP code) into the page's form (iframes too); the secret is never printed
    Login {
        /// Browser id or unique prefix
        browser: String,
        /// 1Password item id or exact title (see `logins`)
        #[arg(long)]
        item: String,
        /// Optional 1Password vault id or name
        #[arg(long)]
        vault: Option<String>,
        /// Press Enter after filling
        #[arg(long)]
        submit: bool,
        /// Fill the item's live TOTP 2FA code into the page's OTP input
        #[arg(long)]
        totp: bool,
    },
    /// Type text into an element from the latest snapshot
    Fill {
        /// Browser id or unique prefix
        browser: String,
        /// Element ref, e.g. e12
        element: String,
        text: String,
    },
    /// Put local files into a page's file input. Give the ref of the upload
    /// button (it is clicked and the file chooser answered) or of the input
    /// itself; without a ref the page must have exactly one file input, or
    /// pick one with --nth
    Upload {
        /// Browser id or unique prefix
        browser: String,
        /// Element ref of the upload button or the file input, e.g. e12
        element: Option<String>,
        /// Fill the Nth file input of the page (1-based, document order)
        /// directly, for inputs and buttons that have no ref
        #[arg(long, value_parser = clap::value_parser!(u32).range(1..), conflicts_with = "element")]
        nth: Option<u32>,
        /// Local file to upload; repeat for several (25 MB in total)
        #[arg(long = "file", required = true)]
        files: Vec<std::path::PathBuf>,
    },
    /// Press a key: Enter, Tab, Escape, ArrowDown, a, ...
    Press {
        /// Browser id or unique prefix
        browser: String,
        key: String,
    },
    /// Answer the JavaScript dialog (alert, confirm, prompt, leave page) the
    /// page is showing; other page commands fail while one is open
    Dialog {
        /// Browser id or unique prefix
        browser: String,
        /// accept (OK, Leave) or dismiss (Cancel, Stay)
        answer: DialogAnswer,
        /// The text to answer a prompt with
        #[arg(long)]
        text: Option<String>,
    },
    /// Wait for text, a URL, or network idle: exit 0 matched, 1 timeout, 2 error
    Wait {
        /// Browser id or unique prefix
        browser: String,
        /// Page text to wait for
        #[arg(long)]
        text: Option<String>,
        /// Regex the page URL must match
        #[arg(long = "url-regex")]
        url_regex: Option<String>,
        /// Wait until the network has been idle this many ms
        #[arg(long)]
        idle: Option<u64>,
        /// Give up after this many seconds
        #[arg(long, default_value = "30")]
        timeout: u64,
    },
    /// Ask a person for help (log in, solve a captcha, ...); shows a banner on the browser's pane
    Handoff {
        /// Browser id or unique prefix
        browser: String,
        /// What the person should do
        #[arg(long)]
        reason: String,
        /// Block until a person has taken control and handed it back
        /// (exit 0; 1 on timeout)
        #[arg(long)]
        wait: bool,
        /// With --wait: give up after this many seconds
        #[arg(long, default_value = "600", requires = "wait")]
        timeout: u64,
    },
    /// Take control back from a person (they see the reason); refused while
    /// they are actively using the page unless --force
    Take {
        /// Browser id or unique prefix
        browser: String,
        /// Why you need the browser back (shown to the person)
        #[arg(long)]
        reason: String,
        /// Take it even if a person is using the page right now
        #[arg(long)]
        force: bool,
    },
    /// Block until no person controls the browser: exit 0 when the agent may
    /// drive it, 1 on timeout
    WaitControl {
        /// Browser id or unique prefix
        browser: String,
        /// Give up after this many seconds
        #[arg(long, default_value = "600")]
        timeout: u64,
    },
    /// Save a PNG screenshot; prints the file path
    Screenshot {
        /// Browser id or unique prefix
        browser: String,
        /// Output file (default ./browser-<id>-<timestamp>.png)
        #[arg(short, long)]
        output: Option<std::path::PathBuf>,
        /// Capture the whole page, not just the viewport
        #[arg(long)]
        full: bool,
    },
}

#[derive(Subcommand)]
enum TokensAction {
    /// Make a token. Without --full it reaches agent runs only: what it may do comes
    /// from --scope (default runs:read), and it never touches terminals. Prints the
    /// token once
    Create {
        name: String,
        /// Full access: every terminal and machine, like the CLI's own token
        #[arg(long, conflicts_with_all = ["scope", "content", "dir", "agent", "machine", "production", "max_starts", "max_answers"])]
        full: bool,
        /// runs:read, runs:answer, runs:approve, runs:start (comma-separated or repeated)
        #[arg(long, value_delimiter = ',')]
        scope: Vec<String>,
        /// What it sees of a run (default metadata: status only; never terminal output)
        #[arg(long, value_enum)]
        content: Option<ContentArg>,
        /// A folder runs:start may start agents in (and below); repeat for more
        #[arg(long)]
        dir: Vec<String>,
        /// An agent runs:start may start; repeat for both. Default: any
        #[arg(long, value_enum)]
        agent: Vec<StartAgent>,
        /// Only this machine (id, prefix or name); repeat for more. Default: every
        /// machine except production ones
        #[arg(long)]
        machine: Vec<String>,
        /// Production machines too
        #[arg(long)]
        production: bool,
        /// At most this many agent starts an hour
        #[arg(long)]
        max_starts: Option<u32>,
        /// At most this many answers and approvals an hour
        #[arg(long)]
        max_answers: Option<u32>,
    },
    /// Delete a token (id, prefix or name); whatever uses it stops working at once
    Rm {
        /// The token to delete (id, prefix or name)
        #[arg(value_name = "TOKEN")]
        which: String,
    },
    /// What tokens did (answers, approvals, starts) and what they were refused
    Audit {
        /// Only this token (id, prefix or name)
        #[arg(value_name = "TOKEN")]
        which: Option<String>,
    },
}

#[derive(Subcommand)]
enum WebhooksAction {
    /// Add a webhook. Prints its signing secret once
    Add {
        name: String,
        /// Where events are POSTed (https://…, or http:// on your own network)
        target: String,
        /// The events it gets: run.request, run.ended, run.started,
        /// run.request_resolved, run.report, run.status, run.progress
        /// (comma-separated or repeated). Default: all
        #[arg(long, value_delimiter = ',')]
        event: Vec<String>,
        /// What it sees of a run (default metadata: status only; never terminal output)
        #[arg(long, value_enum)]
        content: Option<ContentArg>,
        /// Only this machine (id, prefix or name); repeat for more
        #[arg(long)]
        machine: Vec<String>,
        /// Production machines too
        #[arg(long)]
        production: bool,
    },
    /// Send a test event (id, prefix or name)
    Test { webhook: String },
    /// Turn it on again
    On { webhook: String },
    /// Turn it off: no new events (what waits is kept)
    Off { webhook: String },
    /// Remove it and what waits for it
    Rm { webhook: String },
    /// Its recent deliveries: delivered, waiting for a retry, or given up on
    Deliveries { webhook: String },
}

#[derive(Subcommand)]
enum BridgesAction {
    /// Pair with a bridge server: paste the one-time code it shows. What it may do is
    /// decided here (default runs:read); it can't ask for more
    Add {
        name: String,
        /// The server's address: wss://… (ws:// only to this machine)
        target: String,
        /// The pairing code the server showed
        #[arg(long)]
        code: String,
        /// runs:read, runs:answer, runs:approve, runs:start (comma-separated or repeated)
        #[arg(long, value_delimiter = ',')]
        scope: Vec<String>,
        /// What it sees of a run (default metadata: status only; never terminal output)
        #[arg(long, value_enum)]
        content: Option<ContentArg>,
        /// A folder runs:start may start agents in (and below); repeat for more
        #[arg(long)]
        dir: Vec<String>,
        /// An agent runs:start may start; repeat for both. Default: any
        #[arg(long, value_enum)]
        agent: Vec<StartAgent>,
        /// Only this machine (id, prefix or name); repeat for more
        #[arg(long)]
        machine: Vec<String>,
        /// Production machines too
        #[arg(long)]
        production: bool,
        /// At most this many agent starts an hour
        #[arg(long)]
        max_starts: Option<u32>,
        /// At most this many answers and approvals an hour
        #[arg(long)]
        max_answers: Option<u32>,
    },
    /// Connect it again
    On {
        #[arg(value_name = "BRIDGE")]
        which: String,
    },
    /// Hang up and stay disconnected
    Off {
        #[arg(value_name = "BRIDGE")]
        which: String,
    },
    /// Hang up and forget it
    Rm {
        #[arg(value_name = "BRIDGE")]
        which: String,
    },
}

#[derive(Clone, Copy, clap::ValueEnum)]
enum ContentArg {
    Metadata,
    Requests,
    Notes,
    Conversation,
}

impl From<ContentArg> for offdesk_protocol::ContentLevel {
    fn from(content: ContentArg) -> Self {
        match content {
            ContentArg::Metadata => offdesk_protocol::ContentLevel::Metadata,
            ContentArg::Requests => offdesk_protocol::ContentLevel::Requests,
            ContentArg::Notes => offdesk_protocol::ContentLevel::Notes,
            ContentArg::Conversation => offdesk_protocol::ContentLevel::Conversation,
        }
    }
}

#[derive(Clone, Copy, clap::ValueEnum)]
enum StartAgent {
    Claude,
    Codex,
    #[value(alias = "agy")]
    Antigravity,
}

impl StartAgent {
    fn run_agent(self) -> offdesk_protocol::RunAgent {
        match self {
            StartAgent::Claude => offdesk_protocol::RunAgent::Claude,
            StartAgent::Codex => offdesk_protocol::RunAgent::Codex,
            StartAgent::Antigravity => offdesk_protocol::RunAgent::Antigravity,
        }
    }
}

#[derive(Clone, Copy, clap::ValueEnum)]
enum StartMode {
    Ask,
    AcceptEdits,
    Plan,
    Auto,
}

#[derive(Clone, Copy, clap::ValueEnum)]
enum DialogAnswer {
    Accept,
    Dismiss,
}

#[derive(Subcommand)]
enum LayoutAction {
    /// Rebalance every split so sibling subtrees share space by column/row count
    Equalize(LayoutArgs),
    /// Flip every split between side-by-side and stacked
    Rotate(LayoutArgs),
}

#[derive(clap::Args)]
struct LayoutArgs {
    /// Machine id, unique id prefix, or name (optional when only one machine has terminals)
    #[arg(long)]
    machine: Option<String>,
    /// Workspace group name, or `cwd:<path>` for ungrouped terminals
    #[arg(long)]
    group: String,
    /// Machine-readable JSON on stdout
    #[arg(long)]
    json: bool,
}

#[derive(Subcommand)]
enum MachinesAction {
    /// Forget a registered machine
    Rm {
        /// Machine id, unique id prefix, or unique name
        machine: String,
        /// Do not ask for confirmation
        #[arg(long)]
        yes: bool,
    },
}

fn main() {
    offdesk_protocol::service::platform_init(None);
    offdesk_protocol::service::with_big_stack(|| tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .thread_stack_size(offdesk_protocol::service::BIG_STACK)
            .build()
            .expect("failed to start the async runtime").block_on(cli_main()))
}

async fn cli_main() {
    let cli = Cli::parse_from(cloud::argv_for_alias(std::env::args_os().collect()));
    if cli.verbose {
        tracing_subscriber::fmt()
            .with_max_level(tracing::Level::DEBUG)
            .with_writer(std::io::stderr)
            .init();
    }
    let code = match run(cli).await {
        Ok(()) => 0,
        Err(CliError::ChildExit(code)) => code,
        Err(error) => {
            eprintln!("error: {error}");
            error.exit_code()
        }
    };
    std::process::exit(code);
}

/// `offdesk link`. A hub on this machine has a signing key in the offdesk
/// data directory; then `offdesk-hub link` prints the sign-in link and the
/// code, and this just runs it. Without one, the configured hub address is
/// opened — that hub signs in through its own page.
fn link(no_open: bool, configured_url: Option<&str>) -> Result<(), CliError> {
    let local_hub = offdesk_protocol::config_dir().join("jwt_secret").is_file();
    if local_hub {
        let hub = find_beside_or_on_path("offdesk-hub").ok_or_else(|| {
            CliError::Config(
                "this machine runs a hub, but offdesk-hub is not installed beside offdesk or on PATH"
                    .to_string(),
            )
        })?;
        let mut command = std::process::Command::new(hub);
        command.arg("link");
        if no_open {
            command.arg("--no-open");
        }
        let status = command.status().map_err(|error| {
            CliError::Config(format!("could not run offdesk-hub link: {error}"))
        })?;
        if status.success() {
            return Ok(());
        }
        return Err(CliError::Config(
            "offdesk-hub link did not succeed".to_string(),
        ));
    }
    let Some(url) = configured_url else {
        return Err(CliError::Config(
            "no hub runs on this machine and no hub address is configured. \
             Set OFFDESK_URL, or url in ~/.config/offdesk/config.toml, or run this on the hub's machine."
                .to_string(),
        ));
    };
    let url = url.trim_end_matches('/');
    println!("{url}");
    if !no_open {
        let mut opener = if cfg!(target_os = "macos") {
            std::process::Command::new("open")
        } else if cfg!(windows) {
            // The shell's URL handler, without cmd.exe (it would read `&` in the URL)
            let mut start = std::process::Command::new("rundll32.exe");
            start.arg("url.dll,FileProtocolHandler");
            start
        } else {
            std::process::Command::new("xdg-open")
        };
        let _ = opener
            .arg(url)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn();
    }
    Ok(())
}

fn find_beside_or_on_path(name: &str) -> Option<std::path::PathBuf> {
    let name = offdesk_protocol::release::exe_name(name);
    let beside = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|dir| dir.join(&name)))
        .filter(|path| path.is_file());
    if beside.is_some() {
        return beside;
    }
    std::env::var_os("PATH").and_then(|path| {
        std::env::split_paths(&path)
            .map(|dir| dir.join(&name))
            .find(|candidate| candidate.is_file())
    })
}

/// Read `name`, falling back to the pre-rename `legacy` variable with a
/// deprecation notice on stderr. Dropped once nobody is on webmux.
fn env_with_legacy(name: &str, legacy: &str) -> Option<String> {
    if let Ok(value) = std::env::var(name) {
        return Some(value);
    }
    let value = std::env::var(legacy).ok()?;
    eprintln!("warning: {legacy} is deprecated, use {name}");
    Some(value)
}

/// The person's preferred name from the hub, for an agent's SessionStart hook: quick and
/// silent. None when there's no usable config or the hub doesn't answer in time.
async fn hook_preferred_name(cli: &Cli) -> Option<String> {
    let file = config::load_config_file().ok().flatten();
    let env = |name: &str, legacy: &str| std::env::var(name).or_else(|_| std::env::var(legacy)).ok();
    let env_url = env("OFFDESK_URL", "WEBMUX_URL");
    let env_token = env("OFFDESK_TOKEN", "WEBMUX_TOKEN");
    let resolved = config::resolve(
        cli.url.as_deref(),
        cli.token.as_deref(),
        env_url.as_deref(),
        env_token.as_deref(),
        file.as_ref(),
    )
    .ok()?;
    let client = client::HubClient::new(&resolved).ok()?;
    tokio::time::timeout(std::time::Duration::from_millis(1500), client.preferred_name())
        .await
        .ok()?
        .ok()
}

async fn run(cli: Cli) -> Result<(), CliError> {
    // Agents' hooks and reports go to the local node: no config file, no hub, no token.
    match &cli.command {
        Commands::Hook { agent, event, args } => {
            // SessionStart in an Offdesk terminal also says how to address the person,
            // which only the hub knows; without a usable config the line is left out.
            let preferred_name = if event == "SessionStart"
                && agents::in_odk_terminal()
                && agents::adds_session_context(agent)
            {
                hook_preferred_name(&cli).await
            } else {
                None
            };
            agents::hook(agent, event, args, preferred_name.as_deref());
            return Ok(());
        }
        Commands::Run { action } => {
            let (kind, text, link) = match action {
                RunAction::Note { text } => (offdesk_protocol::AgentReportKind::Note, text, None),
                RunAction::Blocked { text } => (offdesk_protocol::AgentReportKind::Blocked, text, None),
                RunAction::Check { items } => {
                    let items: Vec<String> = items
                        .iter()
                        .map(|item| item.split_whitespace().collect::<Vec<_>>().join(" "))
                        .filter(|item| !item.is_empty())
                        .collect();
                    if items.is_empty() {
                        return Err(CliError::Usage("name the items to tick".to_string()));
                    }
                    return agents::run_report(offdesk_protocol::AgentReportKind::Check, &items.join("\n"), None);
                }
                RunAction::Done { summary, link } => (offdesk_protocol::AgentReportKind::Finished, summary, link.as_deref()),
            };
            return agents::run_report(kind, &text.join(" "), link);
        }
        Commands::Agents { action: AgentsAction::Hooks { action } } => {
            return match action {
                HooksAction::Install { agent, print } => agents::hooks(true, *print, agent.map(StartAgent::run_agent)),
                HooksAction::Uninstall { agent, print } => agents::hooks(false, *print, agent.map(StartAgent::run_agent)),
            };
        }
        Commands::Agents { action: AgentsAction::Skill { action } } => {
            return match action {
                SkillAction::Install { print, force, auto } => agents::skill_install(*print, *force, *auto),
                SkillAction::Status => agents::skill_status(),
                SkillAction::Uninstall { force } => agents::skill_uninstall(*force),
            };
        }
        _ => {}
    }
    // Purely local: needs neither a config file nor a hub.
    if let Commands::Fetch { paths, plain } = &cli.command {
        return commands::fetch::run(paths, *plain);
    }
    // Anti-recursion guard: never make any network call when already inside a consultation.
    if let Commands::Consult(args) = &cli.command {
        if args.action.is_none() && commands::consult::is_nested_consult_env() {
            return commands::consult::emit_nested_consult_skip(args.json);
        }
    }
    let file = config::load_config_file()?;
    // Offdesk Cloud is another service: the hub's --url/--token don't apply to it
    if let Commands::Cloud { action } = cli.command {
        if cli.url.is_some() || cli.token.is_some() {
            return Err(CliError::Usage(
                "--url and --token are the hub's; for Offdesk Cloud use `offdesk cloud login` \
                 (or OFFDESK_CLOUD_URL / OFFDESK_CLOUD_TOKEN)"
                    .to_string(),
            ));
        }
        return cloud::run(action, file.as_ref()).await;
    }
    let env_url = env_with_legacy("OFFDESK_URL", "WEBMUX_URL");
    // Needs no token: on the hub's machine the hub signs the link itself,
    // and anywhere else there is only an address to open.
    if let Commands::Link { no_open } = cli.command {
        let url = cli
            .url
            .clone()
            .or_else(|| env_url.clone())
            .or_else(|| file.as_ref().and_then(|f| f.url.clone()));
        return link(no_open, url.as_deref());
    }
    let env_token = env_with_legacy("OFFDESK_TOKEN", "WEBMUX_TOKEN");
    // Prints the CLI's version even without a usable config or hub.
    if let Commands::Version = cli.command {
        let client = config::resolve(
            cli.url.as_deref(),
            cli.token.as_deref(),
            env_url.as_deref(),
            env_token.as_deref(),
            file.as_ref(),
        )
        .and_then(|resolved| client::HubClient::new(&resolved))
        .ok();
        return commands::version::version(client.as_ref()).await;
    }
    // MCP starts even without a usable config: initialize and tools/list
    // work, and tool calls report the problem.
    if let Commands::Mcp = cli.command {
        let client = config::resolve(
            cli.url.as_deref(),
            cli.token.as_deref(),
            env_url.as_deref(),
            env_token.as_deref(),
            file.as_ref(),
        )
        .and_then(|resolved| client::HubClient::new(&resolved))
        .map(std::sync::Arc::new)
        .map_err(|error| error.to_string());
        let local = local_machine::read_local_machine(&local_machine::local_machine_path());
        mcp::serve(mcp::Server::new(client, local.map(|m| m.machine_id))).await;
        return Ok(());
    }
    // An agent hook never fails: with no usable config it still has its cache
    if let Commands::Dossier { hook: true, changed } = cli.command {
        let client = config::resolve(
            cli.url.as_deref(),
            cli.token.as_deref(),
            env_url.as_deref(),
            env_token.as_deref(),
            file.as_ref(),
        )
        .and_then(|resolved| client::HubClient::new(&resolved))
        .ok();
        let _ = commands::dossier::dossier(client.as_ref(), true, changed).await;
        return Ok(());
    }
    let resolved = config::resolve(
        cli.url.as_deref(),
        cli.token.as_deref(),
        env_url.as_deref(),
        env_token.as_deref(),
        file.as_ref(),
    )?;
    let hub_client = client::HubClient::new(&resolved)?;

    let quiet = matches!(cli.command, Commands::Update);
    let result = match cli.command {
        // Handled before the hub client existed; it needs no token.
        Commands::Link { .. } => unreachable!("link returns early"),
        Commands::Hook { .. } | Commands::Run { .. } | Commands::Agents { .. } => {
            unreachable!("agent commands return early")
        }
        Commands::Fetch { .. } => unreachable!("fetch returns early"),
        Commands::Cloud { .. } => unreachable!("cloud returns early"),
        Commands::Mcp => unreachable!("mcp returns early"),
        Commands::Browser { action } => match action {
            BrowserAction::Open {
                page,
                machine,
                private,
                json,
            } => {
                let local =
                    local_machine::read_local_machine(&local_machine::local_machine_path());
                let local_id = local.as_ref().map(|m| m.machine_id.as_str());
                commands::browser::open(
                    &hub_client,
                    machine.as_deref(),
                    local_id,
                    page,
                    private,
                    json,
                )
                .await
            }
            BrowserAction::Ls { machine, json } => {
                commands::browser::ls(&hub_client, machine.as_deref(), json).await
            }
            BrowserAction::Close { browser } => {
                commands::browser::close(&hub_client, &browser).await
            }
            BrowserAction::Goto {
                browser,
                page,
                json,
            } => commands::browser::goto(&hub_client, &browser, page, json).await,
            BrowserAction::Snapshot { browser } => {
                commands::browser::snapshot(&hub_client, &browser).await
            }
            BrowserAction::Click {
                browser,
                element,
                text,
                xy,
            } => commands::browser::click(&hub_client, &browser, element, text, xy).await,
            BrowserAction::Logins { browser, json } => {
                commands::browser::logins(&hub_client, &browser, json).await
            }
            BrowserAction::Login {
                browser,
                item,
                vault,
                submit,
                totp,
            } => {
                commands::browser::login(&hub_client, &browser, &item, vault.as_deref(), submit, totp)
                    .await
            }
            BrowserAction::Fill {
                browser,
                element,
                text,
            } => commands::browser::fill(&hub_client, &browser, element, text).await,
            BrowserAction::Upload {
                browser,
                element,
                nth,
                files,
            } => commands::browser::upload(&hub_client, &browser, element, nth, &files).await,
            BrowserAction::Press { browser, key } => {
                commands::browser::press(&hub_client, &browser, key).await
            }
            BrowserAction::Dialog {
                browser,
                answer,
                text,
            } => {
                let accept = matches!(answer, DialogAnswer::Accept);
                commands::browser::dialog(&hub_client, &browser, accept, text).await
            }
            BrowserAction::Wait {
                browser,
                text,
                url_regex,
                idle,
                timeout,
            } => {
                let options = commands::browser::WaitOptions {
                    text,
                    url_regex,
                    idle_ms: idle,
                    timeout_ms: timeout.saturating_mul(1000),
                };
                commands::browser::wait(&hub_client, &browser, options).await
            }
            BrowserAction::Handoff {
                browser,
                reason,
                wait,
                timeout,
            } => commands::browser::handoff(&hub_client, &browser, reason, wait, timeout).await,
            BrowserAction::Take {
                browser,
                reason,
                force,
            } => commands::browser::take(&hub_client, &browser, reason, force).await,
            BrowserAction::WaitControl { browser, timeout } => {
                commands::browser::wait_control(&hub_client, &browser, timeout).await
            }
            BrowserAction::Screenshot {
                browser,
                output,
                full,
            } => {
                commands::browser::screenshot(&hub_client, &browser, output.as_deref(), full).await
            }
        },
        Commands::Bot { action } => commands::bots::run(&hub_client, action).await,
        Commands::Group { action } => commands::bot_groups::run(&hub_client, action).await,
        Commands::Item { action } => commands::terminal_bots::run_item(&hub_client, action).await,
        Commands::Ask(args) => commands::terminal_bots::ask(&hub_client, args).await,
        Commands::Handoff(args) => commands::delegation::handoff(&hub_client, args).await,
        Commands::Question(args) => commands::delegation::question(&hub_client, args).await,
        Commands::Reply(args) => commands::delegation::reply(&hub_client, args).await,
        Commands::Inbox(args) => commands::delegation::inbox(&hub_client, args).await,
        Commands::Tell(args) => commands::delegation::tell(&hub_client, args).await,
        Commands::Dossier { hook, changed } => commands::dossier::dossier(Some(&hub_client), hook, changed).await,
        Commands::Routine { action } => commands::routine::run(&hub_client, action).await,
        Commands::Memory { action } => commands::dossier::run_memory(&hub_client, action).await,
        Commands::Learn { action } => commands::learning::run(&hub_client, action).await,
        Commands::Improve(args) => commands::improve::run(&hub_client, args).await,
        Commands::Consult(args) => commands::consult::run(&hub_client, args).await,
        Commands::Rule { action } => commands::dossier::run_rule(&hub_client, action).await,
        Commands::Chat { action } => commands::side_chat::run(&hub_client, action).await,
        Commands::Soul { action } => commands::dossier::run_soul(&hub_client, action).await,
        Commands::Journal { limit } => commands::dossier::run_journal(&hub_client, limit).await,
        Commands::Spaces { action } => match action {
            SpacesAction::Ls { json } => commands::spaces::ls(&hub_client, json).await,
            SpacesAction::Create {
                name,
                cwd,
                color,
                icon,
                json,
            } => {
                commands::spaces::create(
                    &hub_client,
                    &name,
                    cwd.as_deref(),
                    color.as_deref(),
                    icon.as_deref(),
                    json,
                )
                .await
            }
            SpacesAction::Rename {
                space,
                new_name,
                json,
            } => commands::spaces::rename(&hub_client, &space, &new_name, json).await,
            SpacesAction::GroupOrder {
                space,
                groups,
                json,
            } => commands::spaces::group_order(&hub_client, &space, &groups, json).await,
            SpacesAction::Rm { space } => commands::spaces::rm(&hub_client, &space).await,
        },
        Commands::Machines { action, json, all } => match action {
            Some(MachinesAction::Rm { machine, yes }) => {
                commands::machines::rm(&hub_client, &machine, yes).await
            }
            None => commands::machines::run(&hub_client, json, all).await,
        },
        Commands::Usage { refresh, all, json } => {
            commands::usage::run(&hub_client, refresh, all, json).await
        }
        Commands::Ls { machine, json } => commands::ls::run(&hub_client, machine, json).await,
        Commands::Tui { machine, watch } => {
            commands::tui::run_tui(&resolved, &hub_client, machine, watch).await
        }
        Commands::Attach { target, watch } => {
            commands::tui::run_attach(&resolved, &hub_client, &target, watch).await
        }
        Commands::Answer { run, approve, decline, option, text } => {
            let approve = if approve { Some(true) } else if decline { Some(false) } else { None };
            commands::runs::answer(&hub_client, &run, approve, option, text).await
        }
        Commands::Runs { machine, all, waiting, json } => {
            commands::runs::run(&hub_client, machine, all, waiting, json).await
        }
        Commands::Tokens { action, json } => match action {
            None => commands::tokens::list(&hub_client, json).await,
            Some(TokensAction::Create { name, full, scope, content, dir, agent, machine, production, max_starts, max_answers }) => {
                commands::tokens::create(
                    &hub_client,
                    commands::tokens::CreateOptions {
                        name,
                        full,
                        scopes: scope,
                        content: content.map(Into::into),
                        dirs: dir,
                        agents: agent.into_iter().map(StartAgent::run_agent).collect(),
                        machines: machine,
                        production,
                        max_starts_per_hour: max_starts,
                        max_answers_per_hour: max_answers,
                        json,
                    },
                )
                .await
            }
            Some(TokensAction::Rm { which }) => commands::tokens::rm(&hub_client, &which).await,
            Some(TokensAction::Audit { which }) => commands::tokens::audit(&hub_client, which.as_deref(), json).await,
        },
        Commands::Bridges { action, json } => match action {
            None => commands::bridges::list(&hub_client, json).await,
            Some(BridgesAction::Add { name, target, code, scope, content, dir, agent, machine, production, max_starts, max_answers }) => {
                commands::bridges::add(
                    &hub_client,
                    &target,
                    &code,
                    commands::tokens::CreateOptions {
                        name,
                        full: false,
                        scopes: scope,
                        content: content.map(Into::into),
                        dirs: dir,
                        agents: agent.into_iter().map(StartAgent::run_agent).collect(),
                        machines: machine,
                        production,
                        max_starts_per_hour: max_starts,
                        max_answers_per_hour: max_answers,
                        json,
                    },
                )
                .await
            }
            Some(BridgesAction::On { which }) => commands::bridges::set_enabled(&hub_client, &which, true).await,
            Some(BridgesAction::Off { which }) => commands::bridges::set_enabled(&hub_client, &which, false).await,
            Some(BridgesAction::Rm { which }) => commands::bridges::rm(&hub_client, &which).await,
        },
        Commands::Webhooks { action, json } => match action {
            None => commands::webhooks::list(&hub_client, json).await,
            Some(WebhooksAction::Add { name, target, event, content, machine, production }) => {
                commands::webhooks::add(
                    &hub_client,
                    commands::webhooks::AddOptions {
                        name,
                        url: target,
                        events: event,
                        content: content.map(Into::into),
                        machines: machine,
                        production,
                        json,
                    },
                )
                .await
            }
            Some(WebhooksAction::Test { webhook }) => commands::webhooks::test(&hub_client, &webhook).await,
            Some(WebhooksAction::On { webhook }) => commands::webhooks::set_enabled(&hub_client, &webhook, true).await,
            Some(WebhooksAction::Off { webhook }) => commands::webhooks::set_enabled(&hub_client, &webhook, false).await,
            Some(WebhooksAction::Rm { webhook }) => commands::webhooks::rm(&hub_client, &webhook).await,
            Some(WebhooksAction::Deliveries { webhook }) => {
                commands::webhooks::deliveries(&hub_client, &webhook, json).await
            }
        },
        Commands::Start { machine, agent, cwd, prompt, prompt_file, label, external_ref, mode, json } => {
            let prompt = match prompt_file {
                Some(path) => Some(commands::runs::read_prompt_file(&path)?),
                None => prompt,
            };
            let start = offdesk_protocol::StartAgentRun {
                fork_of: None,
                machine_id: String::new(),
                agent: agent.run_agent(),
                cwd,
                prompt,
                label,
                external_ref,
                task_id: None,
                permission_mode: mode.map(|mode| match mode {
                    StartMode::Ask => offdesk_protocol::AgentPermissionMode::Ask,
                    StartMode::AcceptEdits => offdesk_protocol::AgentPermissionMode::AcceptEdits,
                    StartMode::Plan => offdesk_protocol::AgentPermissionMode::Plan,
                    StartMode::Auto => offdesk_protocol::AgentPermissionMode::Auto,
                }),
                resume: None,
                device_id: None,
                space_id: None,
                bot: false,
                worktree: false,
                manager: false,
                model: None,
                effort: None,
                sandbox: None,
            };
            commands::runs::start(&hub_client, &machine, start, json).await
        }
        Commands::Open {
            machine,
            cwd,
            cmd,
            group,
            cols,
            rows,
            label,
            json,
        } => {
            let options = commands::open::OpenOptions {
                cwd,
                cmd,
                group,
                cols,
                rows,
                label,
                json,
            };
            commands::open::run(&hub_client, &machine, options).await
        }
        Commands::Read {
            term,
            all,
            machine,
            lines,
            json,
            quiet_ms,
            timeout,
            concurrency,
            include_unreachable,
        } => {
            let options = commands::read::ReadOptions {
                lines,
                json,
                quiet_ms,
                timeout_secs: timeout,
                machine,
                concurrency,
                include_unreachable,
            };
            commands::read::run(&hub_client, &resolved, term.as_deref(), all, options).await
        }
        Commands::Send {
            term,
            text,
            no_enter,
        } => commands::send::run(&hub_client, &resolved, &term, text, no_enter).await,
        Commands::Key { term, keys } => {
            commands::key::run(&hub_client, &resolved, &term, keys).await
        }
        Commands::Wait {
            term,
            pattern,
            silence,
            timeout,
        } => commands::wait::run(&hub_client, &resolved, &term, pattern, silence, timeout).await,
        Commands::Kill { term, yes } => commands::kill::run(&hub_client, &term, yes).await,
        Commands::Layout { action } => {
            let (op, args) = match action {
                LayoutAction::Equalize(args) => (commands::layout::Op::Equalize, args),
                LayoutAction::Rotate(args) => (commands::layout::Op::Rotate, args),
            };
            commands::layout::run(&hub_client, op, args.machine, &args.group, args.json).await
        }
        Commands::Msg { action } => match action {
            MsgAction::Send {
                to,
                thread,
                draft,
                from,
                wake,
                json,
                message,
            } => {
                commands::msg::send(
                    &hub_client,
                    &resolved,
                    &to,
                    message,
                    thread,
                    draft,
                    from,
                    wake,
                    json,
                )
                .await
            }
            MsgAction::Post {
                channel,
                draft,
                from,
                json,
                message,
            } => commands::msg::post(&hub_client, channel, message, draft, from, json).await,
            MsgAction::Inbox {
                to,
                unread,
                mark_read,
                limit,
                json,
            } => commands::msg::inbox(&hub_client, to, unread, mark_read, limit, json).await,
            MsgAction::Tail {
                channel,
                thread,
                limit,
                json,
            } => commands::msg::tail(&hub_client, channel, thread, limit, json).await,
            MsgAction::Wait {
                thread,
                timeout,
                json,
            } => commands::msg::wait(&hub_client, &thread, timeout, json).await,
        },
        Commands::NeedsYou { json } => commands::orchestrate::needs_you(&hub_client, json).await,
        Commands::Queue { action } => commands::queue::run(&hub_client, action).await,
        Commands::Orchestrate { action } => match action {
            OrchestrateAction::Create {
                title,
                root_run,
                space,
                json,
            } => commands::orchestrate::create(&hub_client, &title, root_run, space, json).await,
            OrchestrateAction::List {
                status,
                limit,
                json,
            } => commands::orchestrate::list(&hub_client, status, limit, json).await,
            OrchestrateAction::Tree { id, json } => {
                commands::orchestrate::tree(&hub_client, &id, json).await
            }
            OrchestrateAction::Spawn {
                orchestration,
                agent,
                worktree,
                machine,
                cwd,
                role,
                label,
                parent,
                spec,
                json,
            } => {
                commands::orchestrate::spawn(
                    &hub_client,
                    orchestration,
                    &agent,
                    &worktree,
                    machine,
                    cwd,
                    role,
                    label,
                    parent,
                    spec,
                    json,
                )
                .await
            }
            OrchestrateAction::Send {
                orchestration,
                to,
                kind,
                thread,
                from,
                json,
                message,
            } => {
                let mail_kind =
                    offdesk_protocol::OrchestrationMailKind::from_name(&kind).ok_or_else(|| {
                        CliError::Usage(format!(
                            "invalid --kind '{kind}'; expected status, question, handoff, reply, worker_done, or escalation"
                        ))
                    })?;
                commands::orchestrate::send_mail(
                    &hub_client,
                    &orchestration,
                    mail_kind,
                    to,
                    thread,
                    from,
                    message,
                    json,
                )
                .await
            }
            OrchestrateAction::Ask {
                orchestration,
                to,
                thread,
                from,
                json,
                message,
            } => {
                commands::orchestrate::send_mail(
                    &hub_client,
                    &orchestration,
                    offdesk_protocol::OrchestrationMailKind::Question,
                    Some(to),
                    thread,
                    from,
                    message,
                    json,
                )
                .await
            }
            OrchestrateAction::Reply {
                orchestration,
                thread,
                to,
                from,
                json,
                message,
            } => {
                commands::orchestrate::send_mail(
                    &hub_client,
                    &orchestration,
                    offdesk_protocol::OrchestrationMailKind::Reply,
                    to,
                    Some(thread),
                    from,
                    message,
                    json,
                )
                .await
            }
            OrchestrateAction::WorkerDone {
                orchestration,
                to,
                from,
                json,
                summary,
            } => {
                commands::orchestrate::send_mail(
                    &hub_client,
                    &orchestration,
                    offdesk_protocol::OrchestrationMailKind::WorkerDone,
                    to,
                    None,
                    from,
                    summary,
                    json,
                )
                .await
            }
            OrchestrateAction::WorkerRead { run, limit, json } => {
                commands::orchestrate::worker_read(&hub_client, &run, limit, json).await
            }
            OrchestrateAction::Wait {
                orchestration,
                thread,
                timeout,
                json,
            } => {
                commands::orchestrate::wait(&hub_client, &orchestration, thread, timeout, json)
                    .await
            }
            OrchestrateAction::Cancel { id, json } => {
                commands::orchestrate::cancel(&hub_client, &id, json).await
            }
            OrchestrateAction::Spec {
                id,
                file,
                outcome,
                criteria,
                scope,
                boundaries,
                non_goals,
                decisions,
                questions,
                phase,
                json,
            } => {
                commands::orchestrate::update_spec(
                    &hub_client,
                    &id,
                    commands::orchestrate::SpecArgs {
                        file,
                        outcome,
                        criteria,
                        scope,
                        boundaries,
                        non_goals,
                        decisions,
                        questions,
                        phase,
                    },
                    json,
                )
                .await
            }
            OrchestrateAction::Confirm { id, json } => {
                commands::orchestrate::confirm(&hub_client, &id, json).await
            }
        },
        Commands::Vault { action } => match action {
            VaultAction::List { project, json } => {
                commands::vault::list(&hub_client, project.as_deref(), json).await
            }
            VaultAction::Set {
                name,
                value,
                category,
                project,
                env,
                username,
                notes,
                json,
            } => {
                commands::vault::set(
                    &hub_client,
                    &name,
                    value,
                    &category,
                    &project,
                    env.as_deref(),
                    username.as_deref(),
                    notes.as_deref(),
                    json,
                )
                .await
            }
            VaultAction::Reveal { id, json } => commands::vault::reveal(&hub_client, &id, json).await,
            VaultAction::Exec {
                stdin,
                envs,
                secrets,
                files,
                project,
                command,
            } => {
                commands::vault::exec(
                    &hub_client,
                    commands::vault::VaultExecArgs {
                        stdin,
                        envs,
                        secrets,
                        files,
                        project,
                        command,
                    },
                )
                .await
            }
            VaultAction::Rm { id } => commands::vault::rm(&hub_client, &id).await,
            VaultAction::Request {
                name,
                category,
                env,
                project,
                username,
                require_username,
                url,
                hint,
                question,
                item,
                wait,
                timeout,
                json,
            } => {
                commands::vault::request(
                    &hub_client,
                    commands::vault::VaultRequestArgs {
                        name,
                        category,
                        env_var: env,
                        project_group: project,
                        username,
                        require_username,
                        url,
                        hint,
                        question,
                        item,
                        wait,
                        timeout_secs: timeout,
                        json,
                    },
                )
                .await
            }
        },
        Commands::Memo(args) => {
            commands::draft::add(
                &hub_client,
                commands::draft::AddOptions {
                    text: args.text,
                    title: args.title,
                    tags: args.tags,
                    project: args.project,
                    space: args.space,
                    file: args.file,
                    json: args.json,
                },
            )
            .await
        }
        Commands::Artifact { action } => match action {
            ArtifactAction::Push {
                file,
                title,
                id,
                kind,
                tags,
                space,
                project,
                new,
                no_open,
                legacy_draft,
                json,
            } => {
                commands::artifact::push(
                    &hub_client,
                    commands::artifact::PushOptions {
                        file,
                        title,
                        id,
                        kind: kind.into(),
                        tags,
                        space,
                        project,
                        force_new: new,
                        no_open,
                        legacy_draft,
                        json,
                    },
                )
                .await
            }
            ArtifactAction::Watch {
                file,
                title,
                id,
                kind,
                tags,
                space,
                project,
                legacy_draft,
                interval,
            } => {
                commands::artifact::watch(
                    &hub_client,
                    commands::artifact::WatchOptions {
                        file,
                        title,
                        id,
                        kind: kind.into(),
                        tags,
                        space,
                        project,
                        legacy_draft,
                        interval_ms: interval,
                    },
                )
                .await
            }
            ArtifactAction::Ls {
                space,
                project,
                query,
                limit,
                json,
            } => {
                commands::artifact::list(
                    &hub_client,
                    commands::artifact::ListOptions {
                        space,
                        project,
                        query,
                        limit,
                        json,
                    },
                )
                .await
            }
            ArtifactAction::Open { id, json } => {
                commands::artifact::open(&hub_client, &id, json).await
            }
            ArtifactAction::Share {
                id,
                live: _,
                snapshot,
                expires,
                json,
            } => {
                commands::artifact::share_artifact(
                    &hub_client,
                    &id,
                    snapshot,
                    expires.as_deref(),
                    json,
                )
                .await
            }
            ArtifactAction::Oa { action } => run_open_artifact_action(&hub_client, action).await,
        },
        Commands::Oa { action } => run_open_artifact_action(&hub_client, action).await,
        Commands::Draft { action } => match action {
            DraftAction::Add(args) => {
                commands::draft::add(
                    &hub_client,
                    commands::draft::AddOptions {
                        text: args.text,
                        title: args.title,
                        tags: args.tags,
                        project: args.project,
                        space: args.space,
                        file: args.file,
                        json: args.json,
                    },
                )
                .await
            }
            DraftAction::Write {
                pos1,
                pos2,
                title_flag,
                file,
                project,
                space,
                new,
                tags,
                json,
            } => {
                commands::draft::write(
                    &hub_client,
                    pos1,
                    pos2,
                    title_flag,
                    file,
                    project,
                    space,
                    new,
                    tags,
                    json,
                )
                .await
            }
            DraftAction::Append {
                draft,
                text,
                file,
                sep,
                ts,
                json,
            } => commands::draft::append(&hub_client, &draft, text, file, sep, ts, json).await,
            DraftAction::Edit {
                draft,
                title,
                content,
                file,
                project,
                space,
                no_space,
                json,
            } => {
                commands::draft::edit(
                    &hub_client,
                    &draft,
                    commands::draft::EditOptions {
                        title,
                        content,
                        file,
                        project,
                        space,
                        no_space,
                        json,
                    },
                )
                .await
            }
            DraftAction::List {
                project,
                space,
                query,
                tags,
                untagged,
                archived,
                all,
                since,
                until,
                limit,
                offset,
                sort,
                full,
                json,
            } => {
                commands::draft::list(
                    &hub_client,
                    commands::draft::ListOptions {
                        project,
                        space,
                        query,
                        tags,
                        untagged,
                        archived,
                        all,
                        since,
                        until,
                        limit: Some(limit),
                        offset,
                        sort: sort.into(),
                        full,
                        json,
                    },
                )
                .await
            }
            DraftAction::Search {
                query,
                tags,
                project,
                space,
                all,
                limit,
                json,
            } => {
                commands::draft::search(
                    &hub_client,
                    commands::draft::SearchOptions {
                        query,
                        tags,
                        project,
                        space,
                        all,
                        limit,
                        json,
                    },
                )
                .await
            }
            DraftAction::Tag {
                draft,
                add,
                rm,
                set,
                clear,
                strip_inline,
                json,
            } => {
                commands::draft::tag(
                    &hub_client,
                    &draft,
                    add,
                    rm,
                    set,
                    clear,
                    strip_inline,
                    json,
                )
                .await
            }
            DraftAction::Tags {
                project,
                space,
                all,
                flat,
                json,
            } => commands::draft::tags(&hub_client, project, space, all, flat, json).await,
            DraftAction::Read {
                draft,
                version,
                meta,
                json,
            } => commands::draft::read(&hub_client, &draft, version.as_deref(), meta, json).await,
            DraftAction::Share { draft, live, expires, json } => {
                commands::draft::share(&hub_client, &draft, live, expires.as_deref(), json).await
            }
            DraftAction::Shares { draft, json } => {
                commands::draft::shares(&hub_client, draft.as_deref(), json).await
            }
            DraftAction::Unshare { target, json } => {
                commands::draft::unshare(&hub_client, &target, json).await
            }
            DraftAction::History { draft, json } => {
                commands::draft::history(&hub_client, &draft, json).await
            }
            DraftAction::Restore {
                draft,
                version,
                json,
            } => commands::draft::restore(&hub_client, &draft, &version, json).await,
            DraftAction::Archive {
                draft,
                restore,
                json,
            } => commands::draft::archive(&hub_client, &draft, restore, json).await,
            DraftAction::Unarchive { draft, json } => {
                commands::draft::archive(&hub_client, &draft, true, json).await
            }
            DraftAction::Rm { draft, json } => commands::draft::rm(&hub_client, &draft, json).await,
            DraftAction::Stats {
                days,
                project,
                space,
                json,
            } => commands::draft::stats(&hub_client, days, project, space, json).await,
        },
        Commands::Todo {
            action,
            space,
            json,
        } => match action {
            None => commands::todo::overview(&hub_client, space, json).await,
            Some(TodoAction::Add {
                text,
                due,
                priority,
                tags,
                space,
                no_space,
                project,
                list,
                note,
                file,
                draft,
                raw,
                mine,
                done_means,
                status,
                new,
                json,
            }) => {
                commands::todo::add(
                    &hub_client,
                    commands::todo::AddOptions {
                        text,
                        due,
                        priority: priority.map(TodoPriorityArg::as_u8),
                        tags,
                        space,
                        no_space,
                        project,
                        list,
                        note,
                        file,
                        draft,
                        raw,
                        json,
                        mine,
                        done_means,
                        status,
                        new,
                    },
                )
                .await
            }
            Some(TodoAction::Lists { json }) => commands::task::lists(&hub_client, json).await,
            Some(TodoAction::Take { id, done_means, json }) => {
                commands::task::take_on(&hub_client, &id, done_means, json).await
            }
            Some(TodoAction::Set { id, status, waiting_on, note }) => {
                run_item(&hub_client, ItemAction::Set { number: id, status, waiting_on, note }).await
            }
            Some(TodoAction::Comment { id, text, body_file }) => {
                run_item(&hub_client, ItemAction::Comment { number: id, text, body_file }).await
            }
            Some(TodoAction::Review { id, pr, diff_file, diff, note }) => {
                run_item(&hub_client, ItemAction::Review { number: id, pr, diff_file, diff, note }).await
            }
            Some(TodoAction::Accept { id, note }) => {
                run_item(&hub_client, ItemAction::Accept { number: id, note }).await
            }
            Some(TodoAction::Reject { id, note }) => {
                run_item(&hub_client, ItemAction::Reject { number: id, note }).await
            }
            Some(TodoAction::Today { space, tags, json }) => {
                commands::todo::list(
                    &hub_client,
                    commands::todo::ListOptions {
                        view: commands::todo::TodoView::Today,
                        space,
                        tags,
                        priority: None,
                        query: None,
                        limit: None,
                        json,
                    },
                )
                .await
            }
            Some(TodoAction::Inbox { space, tags, json }) => {
                commands::todo::list(
                    &hub_client,
                    commands::todo::ListOptions {
                        view: commands::todo::TodoView::Inbox,
                        space,
                        tags,
                        priority: None,
                        query: None,
                        limit: None,
                        json,
                    },
                )
                .await
            }
            Some(TodoAction::Upcoming { space, tags, json }) => {
                commands::todo::list(
                    &hub_client,
                    commands::todo::ListOptions {
                        view: commands::todo::TodoView::Upcoming,
                        space,
                        tags,
                        priority: None,
                        query: None,
                        limit: None,
                        json,
                    },
                )
                .await
            }
            Some(TodoAction::Ls { view, mine: true, space, json, .. }) => {
                let (all, status) = view.for_items();
                commands::task::need_bot(&hub_client).await?;
                run_item(&hub_client, ItemAction::List { requested: false, all, status, space, bot: None, json }).await
            }
            Some(TodoAction::Ls { view, bot, requested, space, json, .. }) if requested || bot.is_some() => {
                let (all, status) = view.for_items();
                run_item(&hub_client, ItemAction::List { requested, all, status, space, bot, json }).await
            }
            Some(TodoAction::Ls {
                view,
                space,
                tags,
                priority,
                query,
                limit,
                json,
                ..
            }) => {
                commands::todo::list(
                    &hub_client,
                    commands::todo::ListOptions {
                        view: view.into(),
                        space,
                        tags,
                        priority: priority.map(TodoPriorityArg::as_u8),
                        query,
                        limit: Some(limit),
                        json,
                    },
                )
                .await
            }
            Some(TodoAction::Show { id, json }) => {
                run_item(&hub_client, ItemAction::Show { number: id, json }).await
            }
            Some(TodoAction::Done { ids, note, json }) => {
                commands::task::set_all(&hub_client, &ids, "done", note.as_deref(), json).await
            }
            Some(TodoAction::Cancel { ids, reason, json }) => {
                commands::task::set_all(&hub_client, &ids, "canceled", reason.as_deref(), json).await
            }
            Some(TodoAction::Undone { ids, json }) => {
                commands::task::set_all(&hub_client, &ids, "open", None, json).await
            }
            Some(TodoAction::Edit {
                id,
                title,
                note,
                file,
                due,
                clear_due,
                priority,
                space,
                no_space,
                draft,
                list,
                add_tags,
                rm_tags,
                json,
            }) => {
                commands::todo::edit(
                    &hub_client,
                    &id,
                    commands::todo::EditOptions {
                        title,
                        note,
                        file,
                        due,
                        clear_due,
                        priority: priority.map(TodoPriorityArg::as_u8),
                        space,
                        no_space,
                        draft,
                        list,
                        add_tags,
                        rm_tags,
                        json,
                    },
                )
                .await
            }
            Some(TodoAction::Defer { args, json }) => {
                commands::todo::defer(&hub_client, &args, json).await
            }
            Some(TodoAction::Rm { ids, json }) => {
                commands::todo::rm(&hub_client, &ids, json).await
            }
            Some(TodoAction::FromDraft {
                draft,
                due,
                priority,
                json,
            }) => {
                commands::todo::from_draft(
                    &hub_client,
                    &draft,
                    due,
                    priority.map(TodoPriorityArg::as_u8),
                    json,
                )
                .await
            }
        },
        Commands::Db { action } => match action {
            DbAction::Create { name, cols, project, if_not_exists, in_note, json } => {
                commands::db::create(&hub_client, &name, &cols, project, if_not_exists, in_note, json).await
            }
            DbAction::List { project, all_projects, json } => {
                commands::db::list(&hub_client, project, all_projects, json).await
            }
            DbAction::Schema { db, add_col, rm_col, rename, json } => {
                commands::db::schema(&hub_client, &db, &add_col, &rm_col, rename, json).await
            }
            DbAction::Add { db, title, set, content, content_stdin, new, json } => {
                commands::db::add(&hub_client, &db, &title, &set, content, content_stdin, new, json).await
            }
            DbAction::Update { db, row, set, title, content, content_stdin, json } => {
                commands::db::update(&hub_client, &db, &row, &set, title, content, content_stdin, json).await
            }
            DbAction::Query { db, where_, sort, search, limit, offset, json } => {
                commands::db::query(&hub_client, &db, &where_, &sort, search, limit, offset, json).await
            }
            DbAction::Get { db, row, json } => commands::db::get(&hub_client, &db, &row, json).await,
            DbAction::Rm { db, rows } => commands::db::rm(&hub_client, &db, &rows).await,
            DbAction::Drop { db, yes } => commands::db::drop_db(&hub_client, &db, yes).await,
            DbAction::Import { db, file, title_col, create, new, project, json } => {
                commands::db::import(&hub_client, &db, &file, title_col, create, new, project, json).await
            }
            DbAction::Export { db, where_, sort, format, output } => {
                commands::db::export(&hub_client, &db, &where_, &sort, &format, output).await
            }
            DbAction::Share { db, view, expires, json } => {
                commands::db::share(&hub_client, &db, view.as_deref(), expires.as_deref(), json).await
            }
            DbAction::Shares { db, json } => commands::db::shares(&hub_client, &db, json).await,
            DbAction::Unshare { target, json } => commands::db::unshare(&hub_client, &target, json).await,
        },
        Commands::Version => unreachable!("version returns early"),
        Commands::Update => commands::version::update(&hub_client).await,
    };
    if result.is_ok() && !quiet {
        commands::version::notice(&hub_client).await;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(args: &[&str]) -> Result<Cli, clap::Error> {
        Cli::try_parse_from(std::iter::once("offdesk").chain(args.iter().copied()))
    }

    #[test]
    fn browser_click_takes_a_ref_or_text() {
        assert!(parse(&["browser", "click", "b1", "e3"]).is_ok());
        assert!(parse(&["browser", "click", "b1", "--text", "账密登录"]).is_ok());
        assert!(parse(&["browser", "click", "b1"]).is_err());
        assert!(parse(&["browser", "click", "b1", "e3", "--text", "x"]).is_err());
    }

    #[test]
    fn browser_click_takes_xy_alone() {
        let cli = parse(&["browser", "click", "b1", "--xy", "640,360"]).unwrap();
        assert!(matches!(
            cli.command,
            Commands::Browser { action: BrowserAction::Click { element: None, text: None, xy: Some((x, y)), .. }, .. }
                if x == 640.0 && y == 360.0
        ));
        assert!(parse(&["browser", "click", "b1", "e3", "--xy", "1,2"]).is_err());
        assert!(parse(&["browser", "click", "b1", "--text", "x", "--xy", "1,2"]).is_err());
        assert!(parse(&["browser", "click", "b1", "--xy", "640"]).is_err());
        assert!(parse(&["browser", "click", "b1", "--xy", "a,b"]).is_err());
        assert!(parse(&["browser", "click", "b1", "--xy", "-5,10"]).is_err());
    }

    #[test]
    fn browser_upload_nth_parses() {
        let ok = parse(&["browser", "upload", "b1", "--nth", "2", "--file", "a.txt"]);
        assert!(matches!(
            ok.unwrap().command,
            Commands::Browser { action: BrowserAction::Upload { nth: Some(2), element: None, .. }, .. }
        ));
        assert!(parse(&["browser", "upload", "b1", "e3", "--file", "a.txt"]).is_ok());
        assert!(parse(&["browser", "upload", "b1", "e3", "--nth", "1", "--file", "a.txt"]).is_err());
        assert!(parse(&["browser", "upload", "b1", "--nth", "0", "--file", "a.txt"]).is_err());
    }

    #[test]
    fn browser_login_commands_parse() {
        assert!(parse(&["browser", "logins", "b1", "--json"]).is_ok());
        assert!(parse(&["browser", "login", "b1", "--item", "Aliyun", "--submit"]).is_ok());
        assert!(parse(&["browser", "login", "b1"]).is_err());
    }

    #[test]
    fn bot_runtime_mode_subcommand_parses_flags_and_validates_mode() {
        let cli = parse(&[
            "bot",
            "runtime-mode",
            "@probe",
            "structured",
            "--no-carry-context",
            "--force",
            "--json",
        ])
        .unwrap();
        assert!(matches!(
            cli.command,
            Commands::Bot {
                action: commands::bots::BotAction::RuntimeMode {
                    ref bot,
                    ref mode,
                    all: false,
                    wake: false,
                    no_wake: false,
                    no_carry_context: true,
                    force: true,
                    json: true,
                }
            } if bot.as_deref() == Some("@probe") && mode.as_deref() == Some("structured")
        ));

        let pty = parse(&["bot", "runtime-mode", "@probe", "pty"]).unwrap();
        assert!(matches!(
            pty.command,
            Commands::Bot {
                action: commands::bots::BotAction::RuntimeMode {
                    ref bot,
                    ref mode,
                    all: false,
                    wake: false,
                    no_wake: false,
                    no_carry_context: false,
                    force: false,
                    json: false,
                }
            } if bot.as_deref() == Some("@probe") && mode.as_deref() == Some("pty")
        ));

        let all = parse(&["bot", "runtime-mode", "--all", "structured", "--no-wake"]).unwrap();
        assert!(matches!(
            all.command,
            Commands::Bot {
                action: commands::bots::BotAction::RuntimeMode {
                    ref bot,
                    ref mode,
                    all: true,
                    wake: false,
                    no_wake: true,
                    ..
                }
            } if bot.as_deref() == Some("structured") && mode.is_none()
        ));
        assert_eq!(
            commands::terminal_bots::resolve_runtime_mode_args(
                Some("structured".into()),
                None,
                true,
            )
            .unwrap(),
            (None, "structured".to_string())
        );

        assert!(parse(&["bot", "runtime-mode", "@probe", "invalid"]).is_err());
        assert!(
            commands::terminal_bots::resolve_runtime_mode_args(Some("@probe".into()), None, false)
                .is_err()
        );
    }

    #[test]
    fn token_and_webhook_arguments_never_shadow_the_hub_url_or_token() {
        // A positional named like a global flag would replace the hub's token or URL
        let cli = parse(&["tokens", "rm", "t3"]).unwrap();
        assert_eq!(cli.token, None);
        assert!(matches!(cli.command, Commands::Tokens { action: Some(TokensAction::Rm { ref which }), .. } if which == "t3"));
        let cli = parse(&["tokens", "audit", "bot"]).unwrap();
        assert_eq!(cli.token, None);
        let cli = parse(&["webhooks", "add", "phone", "https://ntfy.example/runs", "--event", "run.request,run.ended"]).unwrap();
        assert_eq!(cli.url, None);
        assert!(matches!(cli.command, Commands::Webhooks { action: Some(WebhooksAction::Add { ref target, ref event, .. }), .. }
            if target == "https://ntfy.example/runs" && event.len() == 2));
        assert!(parse(&["tokens", "create", "x", "--full", "--scope", "runs:read"]).is_err(), "full is full");
        let cli = parse(&["bridges", "add", "cloud", "wss://bridge.example/hub", "--code", "AB12-CD34", "--scope", "runs:read,runs:answer"]).unwrap();
        assert_eq!((cli.url, cli.token), (None, None));
        assert!(matches!(cli.command, Commands::Bridges { action: Some(BridgesAction::Add { ref target, ref code, .. }), .. }
            if target == "wss://bridge.example/hub" && code == "AB12-CD34"));
    }

    #[test]
    fn spaces_subcommands_parse() {
        let cli = parse(&["spaces", "ls"]).unwrap();
        assert!(matches!(
            cli.command,
            Commands::Spaces {
                action: SpacesAction::Ls { json: false }
            }
        ));
        let cli = parse(&["spaces", "ls", "--json"]).unwrap();
        assert!(matches!(
            cli.command,
            Commands::Spaces {
                action: SpacesAction::Ls { json: true }
            }
        ));
        let cli = parse(&[
            "spaces",
            "create",
            "Work",
            "--cwd",
            "/home/dev/work",
            "--color",
            "#3b82f6",
            "--icon",
            "briefcase",
        ])
        .unwrap();
        assert!(matches!(
            cli.command,
            Commands::Spaces {
                action: SpacesAction::Create {
                    ref name,
                    ref cwd,
                    ref color,
                    ref icon,
                    json: false,
                }
            } if name == "Work"
                && cwd.as_deref() == Some("/home/dev/work")
                && color.as_deref() == Some("#3b82f6")
                && icon.as_deref() == Some("briefcase")
        ));
        let cli = parse(&["spaces", "rename", "Work", "Client Work"]).unwrap();
        assert!(matches!(
            cli.command,
            Commands::Spaces {
                action: SpacesAction::Rename {
                    ref space,
                    ref new_name,
                    json: false,
                }
            } if space == "Work" && new_name == "Client Work"
        ));
        let cli = parse(&["spaces", "rm", "Work"]).unwrap();
        assert!(matches!(
            cli.command,
            Commands::Spaces {
                action: SpacesAction::Rm { ref space }
            } if space == "Work"
        ));
    }

    #[test]
    fn terminal_bot_subcommands_parse() {
        use commands::bots::BotAction;
        let cli = parse(&["bot", "adopt", "--name", "Atlas", "--role", "infra", "--space", "default"]).unwrap();
        assert!(matches!(
            cli.command,
            Commands::Bot { action: BotAction::Adopt { terminal: None, ref name, ref role, handle: None, group: None, ref space, manager: false, json: false } }
                if name == "Atlas" && role.as_deref() == Some("infra") && space.as_deref() == Some("default")
        ));
        assert!(parse(&["bot", "adopt"]).is_err(), "--name is required");
        assert!(matches!(
            parse(&["bot", "adopt", "--name", "Boss", "--manager"]).unwrap().command,
            Commands::Bot { action: BotAction::Adopt { manager: true, .. } }
        ));
        assert!(matches!(
            parse(&["bot", "whoami", "--json"]).unwrap().command,
            Commands::Bot { action: BotAction::Whoami { json: true } }
        ));
        assert!(matches!(
            parse(&["bot", "archive"]).unwrap().command,
            Commands::Bot { action: BotAction::Archive { bot: None, force: false } }
        ));
        assert!(matches!(
            parse(&["bot", "archive", "@atlas", "--force"]).unwrap().command,
            Commands::Bot { action: BotAction::Archive { ref bot, force: true } } if bot.as_deref() == Some("@atlas")
        ));
        assert!(matches!(
            parse(&["bot", "ls", "--archived"]).unwrap().command,
            Commands::Bot { action: BotAction::Ls { archived: true, .. } }
        ));
        assert!(matches!(
            parse(&["bot", "restore", "@atlas"]).unwrap().command,
            Commands::Bot { action: BotAction::Restore { ref bot, json: false } } if bot == "@atlas"
        ));
        assert!(matches!(
            parse(&["bot", "restart", "@atlas"]).unwrap().command,
            Commands::Bot { action: BotAction::Restart { ref bot, force: false, fresh: false, json: false } } if bot == "@atlas"
        ));
        assert!(matches!(
            parse(&["bot", "restart", "@atlas", "--force", "--fresh", "--json"]).unwrap().command,
            Commands::Bot { action: BotAction::Restart { ref bot, force: true, fresh: true, json: true } } if bot == "@atlas"
        ));
        assert!(matches!(
            parse(&["bot", "fork", "term-1", "--name", "Clone", "--handle", "clone-1", "--role", "QA", "--group", "核心", "--space", "default", "--no-soul", "--no-rules"]).unwrap().command,
            Commands::Bot {
                action: BotAction::Fork {
                    ref terminal_id,
                    ref name,
                    ref handle,
                    ref role,
                    ref group,
                    ref space,
                    no_soul: true,
                    no_rules: true,
                    json: false,
                }
            } if terminal_id == "term-1"
                && name == "Clone"
                && handle.as_deref() == Some("clone-1")
                && role.as_deref() == Some("QA")
                && group.as_deref() == Some("核心")
                && space.as_deref() == Some("default")
        ));
        assert!(matches!(
            parse(&["bot", "set", "@atlas", "--name", "Atlas 2", "--group", "核心中台", "--handle", "atlas-2"]).unwrap().command,
            Commands::Bot {
                action: BotAction::Set {
                    ref bot,
                    ref name,
                    ref handle,
                    ref group,
                    role: None,
                    space: None,
                    manager: false,
                    no_manager: false,
                    ..
                }
            } if bot.as_deref() == Some("@atlas")
                && name.as_deref() == Some("Atlas 2")
                && handle.as_deref() == Some("atlas-2")
                && group.as_deref() == Some("核心中台")
        ));
        assert!(matches!(
            parse(&["spaces", "group-order", "建站运营", "核心中台", "已上线运营"]).unwrap().command,
            Commands::Spaces {
                action: SpacesAction::GroupOrder {
                    ref space,
                    ref groups,
                    json: false,
                }
            } if space == "建站运营" && groups == &["核心中台", "已上线运营"]
        ));
        assert!(matches!(
            parse(&[
                "bot", "set", "--name", "Nova", "--avatar", "research", "--color", "#7DD3FC",
                "--avatar-file", "/tmp/a.png"
            ])
            .unwrap()
            .command,
            Commands::Bot {
                action: BotAction::Set {
                    bot: None,
                    ref name,
                    ref avatar,
                    ref color,
                    ref avatar_file,
                    clear_avatar_image: false,
                    ..
                }
            } if name.as_deref() == Some("Nova")
                && avatar.as_deref() == Some("research")
                && color.as_deref() == Some("#7DD3FC")
                && avatar_file.as_deref() == Some("/tmp/a.png")
        ));
        assert!(matches!(
            parse(&["bot", "avatars", "--json"]).unwrap().command,
            Commands::Bot { action: BotAction::Avatars { json: true } }
        ));
        assert!(matches!(
            parse(&[
                "bot", "set", "@dev", "--due", "2026-12-30", "--due-label", "交期", "--status-text", "等客户补素材"
            ])
            .unwrap()
            .command,
            Commands::Bot {
                action: BotAction::Set {
                    ref bot,
                    ref due,
                    ref due_label,
                    ref status_text,
                    ..
                }
            } if bot.as_deref() == Some("@dev")
                && due.as_deref() == Some("2026-12-30")
                && due_label.as_deref() == Some("交期")
                && status_text.as_deref() == Some("等客户补素材")
        ));
        assert!(matches!(
            parse(&["bot", "show", "@dev", "--json"]).unwrap().command,
            Commands::Bot { action: BotAction::Show { ref bot, json: true } }
                if bot.as_deref() == Some("@dev")
        ));
        assert!(matches!(
            parse(&["oa", "types", "--json"]).unwrap().command,
            Commands::Oa { action: OpenArtifactAction::Types { json: true } }
        ));
        assert!(matches!(
            parse(&["oa", "create", "--type", "slides", "--title", "Q1 Deck"]).unwrap().command,
            Commands::Oa {
                action: OpenArtifactAction::Create { ref kind, ref title, .. }
            } if kind == "slides" && title == "Q1 Deck"
        ));
        assert!(matches!(
            parse(&["oa", "show", "oa_1234", "--json"]).unwrap().command,
            Commands::Oa { action: OpenArtifactAction::Show { ref id, json: true } } if id == "oa_1234"
        ));
        assert!(matches!(
            parse(&["oa", "rename", "oa_1234", "--title", "New"]).unwrap().command,
            Commands::Oa { action: OpenArtifactAction::Rename { ref id, ref title, json: false } }
                if id == "oa_1234" && title == "New"
        ));
        assert!(matches!(
            parse(&["oa", "rm", "oa_1234"]).unwrap().command,
            Commands::Oa { action: OpenArtifactAction::Rm { ref id } } if id == "oa_1234"
        ));
        assert!(matches!(
            parse(&["bot", "set", "@atlas", "--manager"]).unwrap().command,
            Commands::Bot {
                action: BotAction::Set {
                    ref bot,
                    manager: true,
                    no_manager: false,
                    ..
                }
            } if bot.as_deref() == Some("@atlas")
        ));
        assert!(matches!(
            parse(&["bot", "set", "@atlas", "--no-manager"]).unwrap().command,
            Commands::Bot {
                action: BotAction::Set {
                    ref bot,
                    manager: false,
                    no_manager: true,
                    ..
                }
            } if bot.as_deref() == Some("@atlas")
        ));
        assert!(
            parse(&["bot", "set", "@atlas", "--manager", "--no-manager"]).is_err(),
            "--manager and --no-manager must conflict"
        );
        assert!(matches!(
            parse(&["bot", "ls", "--terminal"]).unwrap().command,
            Commands::Bot { action: BotAction::Ls { terminal: true, .. } }
        ));
        // the legacy `bot item` group still parses
        assert!(parse(&["bot", "item", "ls"]).is_ok());
    }

    #[test]
    fn routine_commands_parse() {
        use commands::routine::RoutineAction;
        assert!(matches!(
            parse(&["routine", "list", "--bot", "@dev"]).unwrap().command,
            Commands::Routine { action: RoutineAction::List { bot: Some(ref b), json: false } } if b == "@dev"
        ));
        assert!(matches!(parse(&["routine", "ls"]).unwrap().command, Commands::Routine { action: RoutineAction::List { bot: None, .. } }));
        assert!(matches!(
            parse(&["routine", "add", "--bot", "@dev", "--name", "Standup", "--kind", "remind", "--daily", "09:00", "--weekdays", "mon,tue", "--prompt", "hi", "--grace", "30"]).unwrap().command,
            Commands::Routine { action: RoutineAction::Add(ref a) } if a.daily.as_deref() == Some("09:00")
                && a.weekdays.as_deref() == Some("mon,tue") && a.grace == Some(30) && a.prompt.as_deref() == Some("hi")
        ));
        assert!(matches!(
            parse(&["routine", "add", "--bot", "dev", "--name", "P", "--kind", "patrol", "--every-hours", "4", "--prompt", "-"]).unwrap().command,
            Commands::Routine { action: RoutineAction::Add(ref a) } if a.every_hours == Some(4) && a.daily.is_none()
        ));
        assert!(matches!(
            parse(&["routine", "add", "--bot", "@gefei", "--name", "SEO 研究", "--kind", "study", "--daily", "08:00", "--prompt", "每天调研 B2B 外贸独立站 SEO 案例"]).unwrap().command,
            Commands::Routine { action: RoutineAction::Add(ref a) }
                if a.bot.as_deref() == Some("@gefei")
                    && a.name == "SEO 研究"
                    && a.kind == "study"
                    && a.daily.as_deref() == Some("08:00")
                    && a.prompt.as_deref() == Some("每天调研 B2B 外贸独立站 SEO 案例")
        ));
        // `--bot` may be omitted inside a Bot terminal (defaults to self).
        assert!(matches!(
            parse(&["routine", "add", "--name", "SelfCheck", "--kind", "remind", "--daily", "09:00", "--prompt", "check"]).unwrap().command,
            Commands::Routine { action: RoutineAction::Add(ref a) } if a.bot.is_none() && a.name == "SelfCheck"
        ));
        // `tidy` needs no prompt, while `remind`, `patrol`, and `study` require `--prompt`.
        assert!(matches!(
            parse(&["routine", "add", "--bot", "@gefei", "--name", "记忆整理", "--kind", "tidy", "--daily", "03:00"]).unwrap().command,
            Commands::Routine { action: RoutineAction::Add(ref a) } if a.kind == "tidy" && a.prompt.is_none()
        ));
        assert!(parse(&["routine", "add", "--bot", "@gefei", "--name", "SEO 研究", "--kind", "study", "--daily", "08:00"]).is_err());
        assert!(parse(&["routine", "add", "--bot", "dev", "--name", "P", "--kind", "patrol", "--every-hours", "4"]).is_err());
        assert!(parse(&["routine", "add", "--bot", "dev", "--name", "P", "--kind", "remind", "--daily", "09:00"]).is_err());
        // A schedule is required, the two forms exclude each other, kind is checked.
        assert!(parse(&["routine", "add", "--bot", "dev", "--name", "P", "--kind", "remind", "--prompt", "hi"]).is_err());
        assert!(parse(&["routine", "add", "--bot", "dev", "--name", "P", "--kind", "remind", "--daily", "09:00", "--every-hours", "2", "--prompt", "hi"]).is_err());
        assert!(parse(&["routine", "add", "--bot", "dev", "--name", "P", "--kind", "spy", "--daily", "09:00", "--prompt", "hi"]).is_err());
        assert!(matches!(parse(&["routine", "rm", "ab12"]).unwrap().command, Commands::Routine { action: RoutineAction::Rm { ref id } } if id == "ab12"));
        assert!(matches!(parse(&["routine", "run", "ab12"]).unwrap().command, Commands::Routine { action: RoutineAction::Run { .. } }));
        assert!(matches!(parse(&["routine", "runs", "ab12", "--json"]).unwrap().command, Commands::Routine { action: RoutineAction::Runs { json: true, .. } }));
    }

    #[test]
    fn tell_command_parses() {
        assert!(matches!(
            parse(&["tell", "plan the week"]).unwrap().command,
            Commands::Tell(ref a) if a.text == "plan the week" && a.space.is_none() && !a.json
        ));
        assert!(matches!(
            parse(&["tell", "-", "--space", "Work", "--machine", "m1", "--json"]).unwrap().command,
            Commands::Tell(ref a) if a.text == "-" && a.space.as_deref() == Some("Work")
                && a.machine.as_deref() == Some("m1") && a.json
        ));
        assert!(parse(&["tell"]).is_err());
    }

    #[test]
    fn delegation_commands_parse() {
        use commands::terminal_bots::ItemAction;
        assert!(matches!(
            parse(&["handoff", "@dev", "Fix tax", "--done-means", "tests pass", "--title", "Tax", "--item", "#3", "--code"]).unwrap().command,
            Commands::Handoff(ref a) if a.bot == "@dev" && a.goal == "Fix tax" && a.done_means == "tests pass"
                && a.title.as_deref() == Some("Tax") && a.item.as_deref() == Some("#3") && a.code && a.chat == "main"
        ));
        assert!(parse(&["handoff", "@dev", "Fix tax"]).is_err(), "--done-means is required");
        assert!(matches!(
            parse(&["question", "@dev", "which db?"]).unwrap().command,
            Commands::Question(ref a) if a.bot == "@dev" && a.text == "which db?" && a.chat == "main"
        ));
        assert!(matches!(
            parse(&["question", "@dev", "parallel check", "--chat", "new"]).unwrap().command,
            Commands::Question(ref a) if a.chat == "new"
        ));
        assert!(matches!(
            parse(&["question", "@dev", "and the port?", "--chat", "55b2e072"]).unwrap().command,
            Commands::Question(ref a) if a.chat == "55b2e072"
        ));
        assert!(matches!(
            parse(&["reply", "ab12cd", "postgres"]).unwrap().command,
            Commands::Reply(ref a) if a.message == "ab12cd" && a.text == "postgres"
        ));
        assert!(matches!(parse(&["inbox"]).unwrap().command, Commands::Inbox(ref a) if a.limit == 20));
        assert!(matches!(
            parse(&["item", "review", "5", "--pr", "https://github.com/a/b/pull/1", "--note", "look at db"]).unwrap().command,
            Commands::Item { action: ItemAction::Review { ref pr, .. } } if pr.is_some()
        ));
        assert!(matches!(
            parse(&["item", "review", "5", "--diff", "-"]).unwrap().command,
            Commands::Item { action: ItemAction::Review { diff: Some(ref d), .. } } if d == "-"
        ));
        assert!(matches!(
            parse(&["item", "review", "5", "--diff-file", "/tmp/x.diff"]).unwrap().command,
            Commands::Item { action: ItemAction::Review { diff_file: Some(_), .. } }
        ));
        assert!(parse(&["item", "review", "5", "--pr", "u", "--diff", "-"]).is_err(), "one kind of evidence");
        assert!(matches!(
            parse(&["item", "accept", "5", "--note", "good"]).unwrap().command,
            Commands::Item { action: ItemAction::Accept { .. } }
        ));
        assert!(parse(&["item", "reject", "5"]).is_err(), "--note is required");
        assert!(matches!(
            parse(&["item", "list", "--requested"]).unwrap().command,
            Commands::Item { action: ItemAction::List { requested: true, .. } }
        ));
        assert!(matches!(
            parse(&["bot", "spawn", "--name", "Dev", "--role", "worker", "--worktree", "--engine", "codex", "--model", "gpt-6.3-astra", "--effort", "high"]).unwrap().command,
            Commands::Bot { action: commands::bots::BotAction::Spawn { ref name, worktree: true, ref engine, ref model, ref effort, manager: false, .. } }
                if name == "Dev"
                    && engine.as_deref() == Some("codex")
                    && model.as_deref() == Some("gpt-6.3-astra")
                    && effort.as_deref() == Some("high")
        ));
        assert!(matches!(
            parse(&["bot", "spawn", "--name", "Boss", "--manager", "--dir", "/w"]).unwrap().command,
            Commands::Bot { action: commands::bots::BotAction::Spawn { manager: true, engine: None, model: None, effort: None, .. } }
        ));
        assert!(parse(&["bot", "spawn", "--name", "X", "--engine", "gpt"]).is_err());
        assert!(parse(&["bot", "spawn", "--name", "X", "--effort", "turbo"]).is_err());
        assert!(parse(&["bot", "spawn"]).is_err(), "--name is required");
        assert!(matches!(
            parse(&["bot", "model", "--list"]).unwrap().command,
            Commands::Bot { action: commands::bots::BotAction::Model { list: true, model: None, engine: None, effort: None, .. } }
        ));
        assert!(matches!(
            parse(&["bot", "model", "gpt-6.3-astra", "--engine", "codex", "--effort", "high"]).unwrap().command,
            Commands::Bot { action: commands::bots::BotAction::Model { ref model, ref engine, ref effort, no_carry_context: false, .. } }
                if model.as_deref() == Some("gpt-6.3-astra")
                    && engine.as_deref() == Some("codex")
                    && effort.as_deref() == Some("high")
        ));
        assert!(parse(&["bot", "model", "--effort", "invalid"]).is_err());
    }

    #[test]
    fn ledger_and_ask_commands_parse() {
        use commands::terminal_bots::ItemAction;
        assert!(matches!(
            parse(&["item", "add", "Fix login", "--done-means", "tests green", "--status", "working"]).unwrap().command,
            Commands::Item { action: ItemAction::Add { ref title, ref status, .. } } if title == "Fix login" && status == "working"
        ));
        assert!(parse(&["item", "add", "x", "--status", "done"]).is_err(), "new items start planned or working");
        assert!(matches!(
            parse(&["item", "set", "3", "--status", "waiting", "--waiting-on", "CI"]).unwrap().command,
            Commands::Item { action: ItemAction::Set { ref number, ref waiting_on, .. } }
                if number == "3" && waiting_on.as_deref() == Some("CI")
        ));
        assert!(parse(&["item", "set", "3"]).is_err(), "--status is required");
        assert!(parse(&["item", "done", "3"]).is_err(), "--note is required");
        assert!(parse(&["item", "cancel", "3"]).is_err(), "--reason is required");
        assert!(matches!(
            parse(&["item", "done", "#3", "--note", "PR #9"]).unwrap().command,
            Commands::Item { action: ItemAction::Done { .. } }
        ));
        assert!(matches!(
            parse(&["item", "comment", "3", "--body-file", "-"]).unwrap().command,
            Commands::Item { action: ItemAction::Comment { text: None, body_file: Some(_), .. } }
        ));
        assert!(matches!(
            parse(&["item", "list", "--all", "--space", "Work"]).unwrap().command,
            Commands::Item { action: ItemAction::List { all: true, .. } }
        ));
        assert!(matches!(
            parse(&["item", "ls"]).unwrap().command,
            Commands::Item { action: ItemAction::List { all: false, .. } }
        ));
        assert!(matches!(
            parse(&["item", "show", "3", "--json"]).unwrap().command,
            Commands::Item { action: ItemAction::Show { json: true, .. } }
        ));
        assert!(matches!(parse(&["dossier"]).unwrap().command, Commands::Dossier { hook: false, changed: false }));
        assert!(matches!(
            parse(&["dossier", "--hook", "--changed"]).unwrap().command,
            Commands::Dossier { hook: true, changed: true }
        ));
        assert!(parse(&["dossier", "--changed"]).is_err(), "--changed needs --hook");
        assert!(matches!(
            parse(&["memory", "add", "--topic", "deploy", "uses", "fly"]).unwrap().command,
            Commands::Memory {
                action: commands::dossier::MemoryAction::Add {
                    ref topic,
                    global: false,
                    kind: None,
                    pinned: false,
                    ref text,
                }
            } if topic == "deploy" && text.len() == 2
        ));
        assert!(matches!(
            parse(&[
                "memory", "add", "--topic", "pricing", "--global", "--kind", "decision", "--pinned",
                "MOQ", "500"
            ]).unwrap().command,
            Commands::Memory {
                action: commands::dossier::MemoryAction::Add {
                    ref topic,
                    global: true,
                    ref kind,
                    pinned: true,
                    ref text,
                }
            } if topic == "pricing" && kind.as_deref() == Some("decision") && text == &["MOQ", "500"]
        ));
        assert!(parse(&["memory", "add", "no topic"]).is_err());
        assert!(matches!(
            parse(&["memory", "search", "报价", "AB-123", "--limit", "5", "--scope", "c:alex", "--json"])
                .unwrap()
                .command,
            Commands::Memory {
                action: commands::dossier::MemoryAction::Search {
                    ref query,
                    limit: 5,
                    ref scope,
                    json: true,
                }
            } if query == &["报价", "AB-123"] && scope.as_deref() == Some("c:alex")
        ));
        assert!(parse(&["memory", "search"]).is_err(), "search requires a query");
        assert!(matches!(
            parse(&["memory", "scopes", "--json"]).unwrap().command,
            Commands::Memory { action: commands::dossier::MemoryAction::Scopes { json: true } }
        ));
        assert!(matches!(
            parse(&["memory", "bind", "顶流咖啡馆"]).unwrap().command,
            Commands::Memory {
                action: commands::dossier::MemoryAction::Bind {
                    ref label,
                    clear: false,
                    json: false,
                }
            } if label == &["顶流咖啡馆"]
        ));
        assert!(matches!(
            parse(&["memory", "bind", "--clear"]).unwrap().command,
            Commands::Memory {
                action: commands::dossier::MemoryAction::Bind {
                    ref label,
                    clear: true,
                    json: false,
                }
            } if label.is_empty()
        ));
        assert!(parse(&["memory", "bind"]).is_err(), "bind requires a label or --clear");
        assert!(parse(&["memory", "bind", "Alex", "--clear"]).is_err(), "label conflicts with --clear");
        assert!(matches!(
            parse(&[
                "learn", "add", "--topic", "sqlite", "--title", "Use WAL", "--source-url", "https://sqlite.org/wal.html",
                "--source-title", "SQLite Docs", "--source-kind", "web", "--supersedes", "ab12", "Enable", "WAL"
            ])
            .unwrap()
            .command,
            Commands::Learn {
                action: commands::learning::LearnAction::Add {
                    ref topic,
                    ref title,
                    ref source_url,
                    ref source_title,
                    ref source_kind,
                    ref supersedes,
                    json: false,
                    ref summary,
                }
            } if topic == "sqlite"
                && title == "Use WAL"
                && source_url.as_deref() == Some("https://sqlite.org/wal.html")
                && source_title.as_deref() == Some("SQLite Docs")
                && source_kind.as_deref() == Some("web")
                && supersedes.as_deref() == Some("ab12")
                && summary == &["Enable", "WAL"]
        ));
        assert!(matches!(
            parse(&["learn", "ls", "--status", "all", "--topic", "rust", "--q", "borrowing", "--json"])
                .unwrap()
                .command,
            Commands::Learn {
                action: commands::learning::LearnAction::List {
                    ref status,
                    ref topic,
                    ref q,
                    json: true,
                }
            } if status.as_deref() == Some("all")
                && topic.as_deref() == Some("rust")
                && q.as_deref() == Some("borrowing")
        ));
        assert!(matches!(
            parse(&["learn", "show", "ab12", "--json"]).unwrap().command,
            Commands::Learn {
                action: commands::learning::LearnAction::Show { ref id, json: true }
            } if id == "ab12"
        ));
        assert!(matches!(
            parse(&["learn", "dismiss", "ab12", "--reason", "outdated"]).unwrap().command,
            Commands::Learn {
                action: commands::learning::LearnAction::Dismiss { ref id, ref reason }
            } if id == "ab12" && reason.as_deref() == Some("outdated")
        ));
        assert!(matches!(
            parse(&["learn", "feedback", "ab12", "--helpful", "--note", "worked"]).unwrap().command,
            Commands::Learn {
                action: commands::learning::LearnAction::Feedback {
                    ref id,
                    helpful: true,
                    unhelpful: false,
                    ref note,
                }
            } if id == "ab12" && note.as_deref() == Some("worked")
        ));
        assert!(matches!(
            parse(&["learn", "feedback", "ab12", "--unhelpful"]).unwrap().command,
            Commands::Learn {
                action: commands::learning::LearnAction::Feedback {
                    ref id,
                    helpful: false,
                    unhelpful: true,
                    note: None,
                }
            } if id == "ab12"
        ));
        assert!(parse(&["learn", "feedback", "ab12"]).is_err(), "feedback needs --helpful or --unhelpful");
        assert!(
            parse(&["learn", "feedback", "ab12", "--helpful", "--unhelpful"]).is_err(),
            "--helpful and --unhelpful conflict"
        );
        assert!(matches!(
            parse(&["chat", "title", "查", "OTA", "失败原因"]).unwrap().command,
            Commands::Chat { action: commands::side_chat::ChatAction::Title { ref text } } if text.join(" ") == "查 OTA 失败原因"
        ));
        assert!(matches!(
            parse(&["chat", "done", "Token 过期，已换新"]).unwrap().command,
            Commands::Chat { action: commands::side_chat::ChatAction::Done { .. } }
        ));
        assert!(parse(&["chat", "done"]).is_err(), "done says what it delivered");
        assert!(parse(&["chat", "close"]).is_err(), "there is no close for an agent");
        assert!(matches!(
            parse(&["rule", "propose", "never", "force-push"]).unwrap().command,
            Commands::Rule { action: commands::dossier::RuleAction::Propose { .. } }
        ));
        assert!(matches!(
            parse(&["rule", "edit", "ab12", "only", "touch", "this", "account"]).unwrap().command,
            Commands::Rule { action: commands::dossier::RuleAction::Edit { ref id, ref text } }
                if id == "ab12" && text.len() == 4
        ));
        assert!(matches!(
            parse(&["rule", "rm", "ab12"]).unwrap().command,
            Commands::Rule { action: commands::dossier::RuleAction::Remove { ref id } } if id == "ab12"
        ));
        assert!(parse(&["rule", "edit", "ab12"]).is_err(), "edit needs the new text");
        assert!(matches!(parse(&["soul", "show"]).unwrap().command, Commands::Soul { .. }));
        assert!(matches!(parse(&["journal", "--limit", "5"]).unwrap().command, Commands::Journal { limit: 5 }));
        match parse(&["ask", "Ship it?", "--option", "A", "--option", "B", "--recommended", "A", "--item", "4", "--no-free-text"])
            .unwrap()
            .command
        {
            Commands::Ask(args) => {
                assert_eq!(args.options, vec!["A", "B"]);
                assert_eq!(args.recommended.as_deref(), Some("A"));
                assert_eq!(args.item.as_deref(), Some("4"));
                assert!(args.no_free_text);
            }
            _ => panic!("expected ask"),
        }
        assert!(parse(&["ask", "Ship it?"]).is_err(), "at least one --option");
        match parse(&[
            "vault",
            "request",
            "--name",
            "OpenAI Key",
            "--category",
            "api_key",
            "--env",
            "OPENAI_API_KEY",
            "--project",
            "webmux",
            "--username",
            "ops",
            "--require-username",
            "--url",
            "https://platform.openai.com/api-keys",
            "--hint",
            "Project scoped",
            "--question",
            "Please save key",
            "--item",
            "ODK-623",
            "--wait",
            "--timeout",
            "120",
            "--json",
        ])
        .unwrap()
        .command
        {
            Commands::Vault {
                action:
                    VaultAction::Request {
                        name,
                        category,
                        env,
                        project,
                        username,
                        require_username,
                        url,
                        hint,
                        question,
                        item,
                        wait,
                        timeout,
                        json,
                    },
            } => {
                assert_eq!(name, "OpenAI Key");
                assert_eq!(category, "api_key");
                assert_eq!(env.as_deref(), Some("OPENAI_API_KEY"));
                assert_eq!(project.as_deref(), Some("webmux"));
                assert_eq!(username.as_deref(), Some("ops"));
                assert!(require_username);
                assert_eq!(url.as_deref(), Some("https://platform.openai.com/api-keys"));
                assert_eq!(hint.as_deref(), Some("Project scoped"));
                assert_eq!(question.as_deref(), Some("Please save key"));
                assert_eq!(item.as_deref(), Some("ODK-623"));
                assert!(wait);
                assert_eq!(timeout, 120);
                assert!(json);
            }
            _ => panic!("expected vault request"),
        }
        assert!(parse(&["vault", "request"]).is_err(), "--name is required");
        match parse(&[
            "vault",
            "exec",
            "--stdin",
            "a1b2c3d4",
            "--env",
            "API_KEY=abcd1234",
            "-s",
            "ef567890",
            "--file",
            "CREDS_FILE=99887766",
            "--project",
            "myapp",
            "--",
            "gh",
            "secret",
            "set",
            "DEPLOY_API_KEY",
        ])
        .unwrap()
        .command
        {
            Commands::Vault {
                action:
                    VaultAction::Exec {
                        stdin,
                        envs,
                        secrets,
                        files,
                        project,
                        command,
                    },
            } => {
                assert_eq!(stdin.as_deref(), Some("a1b2c3d4"));
                assert_eq!(envs, vec!["API_KEY=abcd1234"]);
                assert_eq!(secrets, vec!["ef567890"]);
                assert_eq!(files, vec!["CREDS_FILE=99887766"]);
                assert_eq!(project.as_deref(), Some("myapp"));
                assert_eq!(command, vec!["gh", "secret", "set", "DEPLOY_API_KEY"]);
            }
            _ => panic!("expected vault exec"),
        }
        assert!(
            parse(&["vault", "run", "--stdin", "a1b2c3d4", "--", "cat"]).is_ok(),
            "`run` alias should parse"
        );
        assert!(
            parse(&["vault", "exec", "--stdin", "a1b2c3d4"]).is_err(),
            "command after `--` is required"
        );
    }

    #[test]
    fn bot_subcommands_parse() {
        let cli = parse(&["bot", "ls", "--json"]).unwrap();
        assert!(matches!(
            cli.command,
            Commands::Bot {
                action: commands::bots::BotAction::Ls { space: None, terminal: false, archived: false, json: true }
            }
        ));
        let cli = parse(&["bot", "soul", "@atlas", "--set", "Be concise"]).unwrap();
        assert!(matches!(
            cli.command,
            Commands::Bot {
                action: commands::bots::BotAction::Soul {
                    ref bot,
                    ref set,
                    file: None,
                    json: false,
                }
            } if bot == "@atlas" && set.as_deref() == Some("Be concise")
        ));
        let cli = parse(&["bot", "memory", "atlas", "--append", "Uses Rust"]).unwrap();
        assert!(matches!(
            cli.command,
            Commands::Bot {
                action: commands::bots::BotAction::Memory {
                    ref bot,
                    set: None,
                    ref append,
                    file: None,
                    json: false,
                }
            } if bot == "atlas" && append.as_deref() == Some("Uses Rust")
        ));
        let cli = parse(&[
            "bot",
            "item",
            "add",
            "atlas",
            "Approve deploy",
            "--status",
            "needs_you",
            "--kind",
            "question",
        ])
        .unwrap();
        assert!(matches!(
            cli.command,
            Commands::Bot {
                action: commands::bots::BotAction::Item {
                    action: commands::bots::BotItemAction::Add {
                        ref bot,
                        ref title,
                        ref status,
                        ref kind,
                        ..
                    }
                }
            } if bot == "atlas" && title == "Approve deploy" && status == "needs_you" && kind == "question"
        ));
        let cli = parse(&["bot", "item", "ls", "--needs-you"]).unwrap();
        assert!(matches!(
            cli.command,
            Commands::Bot {
                action: commands::bots::BotAction::Item {
                    action: commands::bots::BotItemAction::Ls {
                        bot: None,
                        needs_you: true,
                        ..
                    }
                }
            }
        ));
        let cli = parse(&["bot", "coordinator", "get", "--space", "Orca", "--json"]).unwrap();
        assert!(matches!(
            cli.command,
            Commands::Bot {
                action: commands::bots::BotAction::Coordinator {
                    action: commands::bots::CoordinatorAction::Get {
                        ref space,
                        json: true,
                    }
                }
            } if space == "Orca"
        ));
        let cli = parse(&[
            "bot",
            "coordinator",
            "provision",
            "--space",
            "Orca",
            "--machine",
            "mac",
            "--agent",
            "claude",
        ])
        .unwrap();
        assert!(matches!(
            cli.command,
            Commands::Bot {
                action: commands::bots::BotAction::Coordinator {
                    action: commands::bots::CoordinatorAction::Provision {
                        ref space,
                        ref machine,
                        ref agent,
                        ..
                    }
                }
            } if space == "Orca" && machine.as_deref() == Some("mac") && agent == "claude"
        ));
        let cli = parse(&["bot", "coordinator", "unset", "--space", "Orca"]).unwrap();
        assert!(matches!(
            cli.command,
            Commands::Bot {
                action: commands::bots::BotAction::Coordinator {
                    action: commands::bots::CoordinatorAction::Unset {
                        ref space,
                        json: false,
                    }
                }
            } if space == "Orca"
        ));
    }

    #[test]
    fn memo_and_draft_add_parse() {
        let cli = parse(&[
            "memo",
            "Quick",
            "idea",
            "#ux/flomo",
            "-T",
            "idea,inbox",
            "-s",
            "Work",
            "--json",
        ])
        .unwrap();
        assert!(matches!(
            cli.command,
            Commands::Memo(ref a)
                if a.text == vec!["Quick", "idea", "#ux/flomo"]
                    && a.tags == vec!["idea", "inbox"]
                    && a.space.as_deref() == Some("Work")
                    && a.json
                    && a.title.is_none()
        ));

        for alias in ["add", "memo", "new"] {
            let cli = parse(&["draft", alias, "-t", "Opt", "-f", "note.md"]).unwrap();
            assert!(matches!(
                cli.command,
                Commands::Draft {
                    action: DraftAction::Add(ref a)
                } if a.title.as_deref() == Some("Opt") && a.file.as_deref() == Some("note.md")
            ));
        }

        // Cannot pass both positional text and --file.
        assert!(parse(&["memo", "hello", "-f", "a.md"]).is_err());
    }

    #[test]
    fn draft_write_supports_positional_and_title_flag() {
        let cli = parse(&["draft", "write", "My Title", "Body", "--tag", "a,b"]).unwrap();
        assert!(matches!(
            cli.command,
            Commands::Draft {
                action: DraftAction::Write {
                    ref pos1,
                    ref pos2,
                    ref title_flag,
                    ref tags,
                    ..
                }
            } if pos1.as_deref() == Some("My Title")
                && pos2.as_deref() == Some("Body")
                && title_flag.is_none()
                && tags == &vec!["a".to_string(), "b".to_string()]
        ));

        let cli = parse(&["draft", "write", "--title", "Report", "-f", "r.md", "-s", "Work"]).unwrap();
        assert!(matches!(
            cli.command,
            Commands::Draft {
                action: DraftAction::Write {
                    pos1: None,
                    ref title_flag,
                    ref file,
                    ref space,
                    ..
                }
            } if title_flag.as_deref() == Some("Report")
                && file.as_deref() == Some("r.md")
                && space.as_deref() == Some("Work")
        ));
    }

    #[test]
    fn draft_new_and_upgraded_subcommands_parse() {
        let cli = parse(&["draft", "append", "a1b2", "more", "notes", "--ts", "--sep", "\n---\n", "--json"]).unwrap();
        assert!(matches!(
            cli.command,
            Commands::Draft {
                action: DraftAction::Append {
                    ref draft,
                    ref text,
                    ref sep,
                    ts: true,
                    json: true,
                    ..
                }
            } if draft == "a1b2" && text == &vec!["more", "notes"] && sep == "\n---\n"
        ));

        for alias in ["edit", "update"] {
            let cli = parse(&["draft", alias, "a1b2", "--title", "New", "--no-space", "--json"]).unwrap();
            assert!(matches!(
                cli.command,
                Commands::Draft {
                    action: DraftAction::Edit {
                        ref draft,
                        ref title,
                        no_space: true,
                        json: true,
                        ..
                    }
                } if draft == "a1b2" && title.as_deref() == Some("New")
            ));
        }
        assert!(parse(&["draft", "edit", "a1b2", "-s", "Work", "--no-space"]).is_err());

        for alias in ["list", "ls"] {
            let cli = parse(&[
                "draft",
                alias,
                "-q",
                "pool",
                "--tag",
                "dev,rust",
                "--since",
                "7d",
                "--until",
                "today",
                "-n",
                "10",
                "--offset",
                "5",
                "--sort",
                "created",
                "--full",
                "-s",
                "Work",
            ])
            .unwrap();
            assert!(matches!(
                cli.command,
                Commands::Draft {
                    action: DraftAction::List {
                        ref query,
                        ref tags,
                        ref since,
                        ref until,
                        limit: 10,
                        offset: Some(5),
                        sort: DraftSortArg::Created,
                        full: true,
                        ref space,
                        ..
                    }
                } if query.as_deref() == Some("pool")
                    && tags == &vec!["dev", "rust"]
                    && since.as_deref() == Some("7d")
                    && until.as_deref() == Some("today")
                    && space.as_deref() == Some("Work")
            ));
        }
        assert!(parse(&["draft", "ls", "--archived", "--all"]).is_err());

        for alias in ["search", "find"] {
            let cli = parse(&["draft", alias, "root", "cause", "-T", "debug", "--all", "-n", "5"]).unwrap();
            assert!(matches!(
                cli.command,
                Commands::Draft {
                    action: DraftAction::Search {
                        ref query,
                        ref tags,
                        all: true,
                        limit: 5,
                        ..
                    }
                } if query == &vec!["root", "cause"] && tags == &vec!["debug"]
            ));
        }

        for alias in ["read", "get", "show"] {
            let cli = parse(&["draft", alias, "a1b2", "--meta", "--json"]).unwrap();
            assert!(matches!(
                cli.command,
                Commands::Draft {
                    action: DraftAction::Read { ref draft, meta: true, json: true, .. }
                } if draft == "a1b2"
            ));
        }

        let cli = parse(&["draft", "tag", "a1b2", "--rm", "old", "--strip-inline"]).unwrap();
        assert!(matches!(
            cli.command,
            Commands::Draft {
                action: DraftAction::Tag { ref draft, ref rm, strip_inline: true, .. }
            } if draft == "a1b2" && rm == &vec!["old"]
        ));
        assert!(parse(&["draft", "tag", "a1b2"]).is_ok());

        let cli = parse(&["draft", "tags", "-p", "webmux", "-s", "Work", "--all", "--flat"]).unwrap();
        assert!(matches!(
            cli.command,
            Commands::Draft {
                action: DraftAction::Tags { ref project, ref space, all: true, flat: true, .. }
            } if project.as_deref() == Some("webmux") && space.as_deref() == Some("Work")
        ));

        assert!(matches!(
            parse(&["draft", "archive", "a1b2", "--json"]).unwrap().command,
            Commands::Draft { action: DraftAction::Archive { ref draft, restore: false, json: true } } if draft == "a1b2"
        ));
        assert!(matches!(
            parse(&["draft", "unarchive", "a1b2", "--json"]).unwrap().command,
            Commands::Draft { action: DraftAction::Unarchive { ref draft, json: true } } if draft == "a1b2"
        ));
        assert!(matches!(
            parse(&["draft", "rm", "a1b2", "--json"]).unwrap().command,
            Commands::Draft { action: DraftAction::Rm { ref draft, json: true } } if draft == "a1b2"
        ));
        assert!(matches!(
            parse(&["draft", "restore", "a1b2", "v1", "--json"]).unwrap().command,
            Commands::Draft { action: DraftAction::Restore { ref draft, ref version, json: true } }
                if draft == "a1b2" && version == "v1"
        ));

        let cli = parse(&["draft", "stats", "--days", "30", "-p", "webmux", "-s", "Work", "--json"]).unwrap();
        assert!(matches!(
            cli.command,
            Commands::Draft {
                action: DraftAction::Stats { days: 30, ref project, ref space, json: true }
            } if project.as_deref() == Some("webmux") && space.as_deref() == Some("Work")
        ));
    }

    #[test]
    fn todo_bare_and_all_subcommands_parse() {
        // Bare `offdesk task`
        assert!(matches!(
            parse(&["todo"]).unwrap().command,
            Commands::Todo { action: None, space: None, json: false }
        ));
        assert!(matches!(
            parse(&["todo", "-s", "Work", "--json"]).unwrap().command,
            Commands::Todo { action: None, ref space, json: true } if space.as_deref() == Some("Work")
        ));

        // add / new
        for alias in ["add", "new"] {
            let cli = parse(&[
                "todo", alias, "Ship", "v1", "@today", "!1", "#ops",
                "--due", "tmr", "-P", "p1", "-T", "a,b", "-s", "Work",
                "--note", "details", "--draft", "d123", "--raw", "--json",
            ])
            .unwrap();
            assert!(matches!(
                cli.command,
                Commands::Todo {
                    action: Some(TodoAction::Add {
                        ref text,
                        ref due,
                        priority: Some(TodoPriorityArg::P1),
                        ref tags,
                        ref space,
                        no_space: false,
                        ref note,
                        ref draft,
                        raw: true,
                        json: true,
                        ..
                    }),
                    ..
                } if text == &vec!["Ship", "v1", "@today", "!1", "#ops"]
                    && due.as_deref() == Some("tmr")
                    && tags == &vec!["a", "b"]
                    && space.as_deref() == Some("Work")
                    && note.as_deref() == Some("details")
                    && draft.as_deref() == Some("d123")
            ));
        }
        assert!(parse(&["todo", "add", "x", "-s", "Work", "--no-space"]).is_err());
        assert!(parse(&["todo", "add", "x", "--note", "a", "-f", "b.md"]).is_err());

        // today / inbox / upcoming
        assert!(matches!(
            parse(&["todo", "today", "-s", "Work", "-T", "ops", "--json"]).unwrap().command,
            Commands::Todo { action: Some(TodoAction::Today { ref space, ref tags, json: true }), .. }
                if space.as_deref() == Some("Work") && tags == &vec!["ops"]
        ));
        assert!(matches!(
            parse(&["todo", "inbox"]).unwrap().command,
            Commands::Todo { action: Some(TodoAction::Inbox { .. }), .. }
        ));
        assert!(matches!(
            parse(&["todo", "upcoming"]).unwrap().command,
            Commands::Todo { action: Some(TodoAction::Upcoming { .. }), .. }
        ));

        // ls / list
        for alias in ["ls", "list"] {
            let cli = parse(&[
                "todo", alias, "--view", "done", "-s", "Work", "-T", "a,b",
                "-P", "p2", "-q", "auth", "-n", "20", "--json",
            ])
            .unwrap();
            assert!(matches!(
                cli.command,
                Commands::Todo {
                    action: Some(TodoAction::Ls {
                        view: TodoViewArg::Done,
                        mine: false,
                        bot: None,
                        requested: false,
                        ref space,
                        ref tags,
                        priority: Some(TodoPriorityArg::P2),
                        ref query,
                        limit: 20,
                        json: true,
                    }),
                    ..
                } if space.as_deref() == Some("Work")
                    && tags == &vec!["a", "b"]
                    && query.as_deref() == Some("auth")
            ));
        }

        // show / get / read
        for alias in ["show", "get", "read"] {
            assert!(matches!(
                parse(&["todo", alias, "a1b2", "--json"]).unwrap().command,
                Commands::Todo { action: Some(TodoAction::Show { ref id, json: true }), .. }
                    if id == "a1b2"
            ));
        }

        // done / check / complete & undone / reopen
        for alias in ["done", "check", "complete"] {
            assert!(matches!(
                parse(&["todo", alias, "a1", "b2", "--json"]).unwrap().command,
                Commands::Todo { action: Some(TodoAction::Done { ref ids, note: None, json: true }), .. }
                    if ids == &vec!["a1", "b2"]
            ));
        }
        for alias in ["undone", "reopen"] {
            assert!(matches!(
                parse(&["todo", alias, "a1", "--json"]).unwrap().command,
                Commands::Todo { action: Some(TodoAction::Undone { ref ids, json: true }), .. }
                    if ids == &vec!["a1"]
            ));
        }

        // edit / update
        for alias in ["edit", "update"] {
            let cli = parse(&[
                "todo", alias, "a1b2", "--title", "New", "--clear-due",
                "-P", "none", "--no-space", "--add-tag", "x,y", "--rm-tag", "z", "--json",
            ])
            .unwrap();
            assert!(matches!(
                cli.command,
                Commands::Todo {
                    action: Some(TodoAction::Edit {
                        ref id,
                        ref title,
                        clear_due: true,
                        priority: Some(TodoPriorityArg::None),
                        no_space: true,
                        ref add_tags,
                        ref rm_tags,
                        json: true,
                        ..
                    }),
                    ..
                } if id == "a1b2"
                    && title.as_deref() == Some("New")
                    && add_tags == &vec!["x", "y"]
                    && rm_tags == &vec!["z"]
            ));
        }
        assert!(parse(&["todo", "edit", "a1", "--due", "tmr", "--clear-due"]).is_err());

        assert!(matches!(
            parse(&["todo", "cancel", "a1", "b2", "--json"]).unwrap().command,
            Commands::Todo { action: Some(TodoAction::Cancel { ref ids, reason: None, json: true }), .. }
                if ids == &vec!["a1", "b2"]
        ));
        assert!(parse(&["todo", "cancel"]).is_err());

        // defer / snooze
        for alias in ["defer", "snooze"] {
            assert!(matches!(
                parse(&["todo", alias, "a1", "b2", "+3d", "--json"]).unwrap().command,
                Commands::Todo { action: Some(TodoAction::Defer { ref args, json: true }), .. }
                    if args == &vec!["a1", "b2", "+3d"]
            ));
        }

        // rm / delete
        for alias in ["rm", "delete"] {
            assert!(matches!(
                parse(&["todo", alias, "a1", "b2", "--json"]).unwrap().command,
                Commands::Todo { action: Some(TodoAction::Rm { ref ids, json: true }), .. }
                    if ids == &vec!["a1", "b2"]
            ));
        }

        // from-note / from-draft / promote
        for alias in ["from-note", "from-draft", "promote"] {
            assert!(matches!(
                parse(&["todo", alias, "d123", "--due", "today", "-P", "p1", "--json"]).unwrap().command,
                Commands::Todo {
                    action: Some(TodoAction::FromDraft {
                        ref draft,
                        ref due,
                        priority: Some(TodoPriorityArg::P1),
                        json: true,
                    }),
                    ..
                } if draft == "d123" && due.as_deref() == Some("today")
            ));
        }

        // --note-id alias on todo add & todo edit (without breaking --note text)
        let cli = parse(&["todo", "add", "Check report", "--note", "body", "--note-id", "n123"]).unwrap();
        assert!(matches!(
            cli.command,
            Commands::Todo {
                action: Some(TodoAction::Add { ref note, ref draft, .. }),
                ..
            } if note.as_deref() == Some("body") && draft.as_deref() == Some("n123")
        ));
        let cli = parse(&["todo", "edit", "t1", "--note", "updated body", "--note-id", "n456"]).unwrap();
        assert!(matches!(
            cli.command,
            Commands::Todo {
                action: Some(TodoAction::Edit { ref note, ref draft, .. }),
                ..
            } if note.as_deref() == Some("updated body") && draft.as_deref() == Some("n456")
        ));
    }

    #[test]
    fn note_aliases_and_db_in_note_parse() {
        for top in ["note", "notes", "draft"] {
            let cli = parse(&[top, "ls", "--tag", "design", "--json"]).unwrap();
            assert!(matches!(
                cli.command,
                Commands::Draft {
                    action: DraftAction::List { ref tags, json: true, .. }
                } if tags == &vec!["design"]
            ));
        }

        for flag in ["--in-note", "--in-draft"] {
            let cli = parse(&[
                "db",
                "create",
                "Benchmarks",
                "--col",
                "Score:number",
                flag,
                "a1b2c3d4",
                "--json",
            ])
            .unwrap();
            assert!(matches!(
                cli.command,
                Commands::Db {
                    action: DbAction::Create {
                        ref name,
                        ref in_note,
                        json: true,
                        ..
                    }
                } if name == "Benchmarks" && in_note.as_deref() == Some("a1b2c3d4")
            ));
        }
    }

    #[test]
    fn artifact_aliases_and_subcommands_parse() {
        for top in ["artifact", "art", "wireframe"] {
            for push_alias in ["push", "create", "update"] {
                let cli = parse(&[
                    top,
                    push_alias,
                    "./checkout.html",
                    "-t",
                    "Checkout Wireframe",
                    "--type",
                    "html",
                    "-T",
                    "ux,checkout",
                    "-s",
                    "Work",
                    "--no-open",
                    "--json",
                ])
                .unwrap();
                assert!(matches!(
                    cli.command,
                    Commands::Artifact {
                        action: ArtifactAction::Push {
                            ref file,
                            ref title,
                            kind: ArtifactTypeArg::Html,
                            ref tags,
                            ref space,
                            no_open: true,
                            json: true,
                            ..
                        }
                    } if file.as_deref() == Some("./checkout.html")
                        && title.as_deref() == Some("Checkout Wireframe")
                        && tags == &vec!["ux", "checkout"]
                        && space.as_deref() == Some("Work")
                ));
            }
        }

        // --id conflicts with --new
        assert!(parse(&["artifact", "push", "a.html", "--id", "abc", "--new"]).is_err());

        // watch
        let cli = parse(&[
            "art",
            "watch",
            "./wireframe.html",
            "--title",
            "Settings",
            "--id",
            "a1b2",
            "--interval",
            "500",
        ])
        .unwrap();
        assert!(matches!(
            cli.command,
            Commands::Artifact {
                action: ArtifactAction::Watch {
                    ref file,
                    ref title,
                    ref id,
                    interval: 500,
                    ..
                }
            } if file == "./wireframe.html"
                && title.as_deref() == Some("Settings")
                && id.as_deref() == Some("a1b2")
        ));

        // ls / list
        for alias in ["ls", "list"] {
            let cli = parse(&["artifact", alias, "-s", "Work", "-q", "checkout", "-n", "10", "--json"]).unwrap();
            assert!(matches!(
                cli.command,
                Commands::Artifact {
                    action: ArtifactAction::Ls {
                        ref space,
                        ref query,
                        limit: 10,
                        json: true,
                        ..
                    }
                } if space.as_deref() == Some("Work") && query.as_deref() == Some("checkout")
            ));
        }

        // open / show
        for alias in ["open", "show"] {
            assert!(matches!(
                parse(&["artifact", alias, "a1b2", "--json"]).unwrap().command,
                Commands::Artifact { action: ArtifactAction::Open { ref id, json: true } }
                    if id == "a1b2"
            ));
        }

        // share (defaults live; --snapshot freezes; --live conflicts with --snapshot)
        assert!(matches!(
            parse(&["artifact", "share", "a1b2", "--expires", "7d", "--json"]).unwrap().command,
            Commands::Artifact {
                action: ArtifactAction::Share { ref id, snapshot: false, ref expires, json: true, .. }
            } if id == "a1b2" && expires.as_deref() == Some("7d")
        ));
        assert!(matches!(
            parse(&["artifact", "share", "a1b2", "--snapshot"]).unwrap().command,
            Commands::Artifact {
                action: ArtifactAction::Share { ref id, snapshot: true, .. }
            } if id == "a1b2"
        ));
        assert!(parse(&["artifact", "share", "a1b2", "--live", "--snapshot"]).is_err());
    }
}
