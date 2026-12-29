//! `offdesk browser`: drive the Chromium owned by a node. Every
//! command goes through the hub to the node that owns the browser; an agent
//! browser is addressed by its id or a unique id prefix.
use std::path::{Path, PathBuf};

use base64::Engine;
use offdesk_protocol::{
    AgentBrowserCommand, AgentBrowserDialog, AgentBrowserDialogKind, AgentBrowserInfo, Base64Data,
    MachineInfo, UploadFile,
};
use serde_json::Value;

use crate::client::HubClient;
use crate::commands::onepassword;
use crate::resolve::{resolve_machine, resolve_prefix, short_id};
use crate::CliError;

pub struct WaitOptions {
    pub text: Option<String>,
    pub url_regex: Option<String>,
    pub idle_ms: Option<u64>,
    pub timeout_ms: u64,
}

/// How a `wait` ended when it did not fail outright.
pub enum WaitOutcome {
    Matched,
    /// The condition did not hold before the timeout; carries the node's message.
    TimedOut(String),
}

/// How a `handoff` ended when it did not fail outright.
pub enum HandoffOutcome {
    /// The request is posted (no `wait`).
    Requested,
    /// A person took control and handed it back.
    HandedBack,
    /// Nobody handed control back before the timeout.
    TimedOut,
}

/// A page action's result, and the dialog it made the page open, if any:
/// the action happened, and the dialog has to be answered next.
pub struct Acted<T> {
    pub result: T,
    pub dialog: Option<AgentBrowserDialog>,
}

fn acted<T>(result: T, reply: &Value) -> Acted<T> {
    Acted {
        result,
        dialog: reply
            .get("dialog")
            .and_then(|dialog| serde_json::from_value(dialog.clone()).ok()),
    }
}

/// `a confirm dialog ("Delete it?")`.
fn dialog_phrase(dialog: &AgentBrowserDialog) -> String {
    let kind = match dialog.kind {
        AgentBrowserDialogKind::Alert => "an alert",
        AgentBrowserDialogKind::Confirm => "a confirm dialog",
        AgentBrowserDialogKind::Prompt => "a prompt",
        AgentBrowserDialogKind::Beforeunload => "a \"leave this page?\" dialog",
    };
    if dialog.message.is_empty() {
        kind.to_string()
    } else {
        format!("{kind} ({:?})", dialog.message)
    }
}

/// What to tell whoever ran an action that opened a dialog; `answer` says
/// how to answer it.
pub fn dialog_note(dialog: &AgentBrowserDialog, answer: &str) -> String {
    format!(
        "the page opened {}; answer it with {answer}",
        dialog_phrase(dialog)
    )
}

/// The CLI's way to answer a dialog of `browser`.
fn cli_answer(browser: &str) -> String {
    format!("`offdesk browser dialog {browser} accept` or `dismiss`")
}

/// The note on stderr after a CLI action that opened a dialog.
fn print_dialog_note(browser: &str, dialog: Option<&AgentBrowserDialog>) {
    if let Some(dialog) = dialog {
        eprintln!("note: {}", dialog_note(dialog, &cli_answer(browser)));
    }
}

/// A screenshot as the node delivered it.
pub struct Screenshot {
    pub browser_id: String,
    pub bytes: Vec<u8>,
}

/// Where `open` goes: the named machine; else the only online machine; else
/// the machine this CLI runs on (a registered node), if it is online.
fn pick_open_machine<'a>(
    machines: &'a [MachineInfo],
    query: Option<&str>,
    local_machine_id: Option<&str>,
) -> Result<&'a MachineInfo, CliError> {
    if let Some(query) = query {
        return resolve_machine(query, machines);
    }
    if let [only] = machines {
        return Ok(only);
    }
    if let Some(local) = local_machine_id.and_then(|id| machines.iter().find(|m| m.id == id)) {
        return Ok(local);
    }
    if machines.is_empty() {
        return Err(CliError::Usage("no machine is online".to_string()));
    }
    let candidates = machines
        .iter()
        .map(|machine| format!("  {}  {}", machine.id, machine.name))
        .collect::<Vec<_>>()
        .join("\n");
    Err(CliError::Usage(format!(
        "more than one machine is online; pass --machine:\n{candidates}"
    )))
}

/// The id of the offdesk terminal this CLI runs in, if any: `OFFDESK_TERMINAL_ID`,
/// else the name of the node's tmux session (`odk_<id>` / `wmx_<id>`).
fn detect_terminal_id() -> Option<String> {
    if let Some(id) = std::env::var("OFFDESK_TERMINAL_ID")
        .ok()
        .map(|id| id.trim().to_string())
        .filter(|id| !id.is_empty())
    {
        return Some(id);
    }
    let tmux = std::env::var("TMUX").ok()?;
    if !tmux_socket_is_ours(&tmux) {
        return None;
    }
    let mut command = std::process::Command::new("tmux");
    command.args(["display-message", "-p"]);
    if let Some(pane) = std::env::var("TMUX_PANE").ok().filter(|p| !p.is_empty()) {
        command.args(["-t", &pane]);
    }
    let output = command.arg("#{session_name}").output().ok()?;
    if !output.status.success() {
        return None;
    }
    terminal_id_from_session(String::from_utf8_lossy(&output.stdout).trim())
}

/// `$TMUX` is `<socket path>,<server pid>,<session index>`; the node's
/// terminals live on the `offdesk` socket (`webmux` before the rename).
fn tmux_socket_is_ours(tmux_env: &str) -> bool {
    let socket = tmux_env.split(',').next().unwrap_or("");
    matches!(
        Path::new(socket).file_name().and_then(|n| n.to_str()),
        Some("offdesk" | "webmux")
    )
}

fn terminal_id_from_session(session_name: &str) -> Option<String> {
    ["odk_", "wmx_"]
        .iter()
        .find_map(|prefix| session_name.strip_prefix(prefix))
        .filter(|id| !id.is_empty())
        .map(str::to_string)
}

fn parse<T: serde::de::DeserializeOwned>(value: Value) -> Result<T, CliError> {
    serde_json::from_value(value)
        .map_err(|error| CliError::Protocol(format!("unexpected reply from hub: {error}")))
}

async fn call(
    client: &HubClient,
    machine_id: &str,
    command: AgentBrowserCommand,
) -> Result<Value, CliError> {
    let browser = match &command {
        AgentBrowserCommand::Goto { browser_id, .. }
        | AgentBrowserCommand::Click { browser_id, .. }
        | AgentBrowserCommand::Fill { browser_id, .. }
        | AgentBrowserCommand::Upload { browser_id, .. }
        | AgentBrowserCommand::Login { browser_id, .. }
        | AgentBrowserCommand::Press { browser_id, .. }
        | AgentBrowserCommand::Dialog { browser_id, .. }
        | AgentBrowserCommand::Close { browser_id } => short_id(browser_id).to_string(),
        _ => String::new(),
    };
    client
        .agent_browser(machine_id, &command)
        .await
        .map_err(|error| match error {
            CliError::UserInControl { reason, .. } => CliError::UserInControl { browser, reason },
            other => other,
        })
}

/// Agent browsers on one machine, or on every online machine. When listing
/// everything, a machine whose node cannot answer (an older node, say) is
/// skipped with a warning (stderr) rather than failing the whole listing.
pub async fn list_browsers(
    client: &HubClient,
    machine: Option<&str>,
) -> Result<Vec<(MachineInfo, AgentBrowserInfo)>, CliError> {
    let machines = client.machines().await?;
    let targets: Vec<&MachineInfo> = match machine {
        Some(query) => vec![resolve_machine(query, &machines)?],
        None => machines.iter().collect(),
    };
    let mut all = Vec::new();
    for target in targets {
        match call(client, &target.id, AgentBrowserCommand::List).await {
            Ok(value) => {
                let infos: Vec<AgentBrowserInfo> = parse(value)?;
                all.extend(infos.into_iter().map(|info| (target.clone(), info)));
            }
            Err(error) if machine.is_none() => {
                eprintln!("warning: {}: {error}", target.name);
            }
            Err(error) => return Err(error),
        }
    }
    Ok(all)
}

/// Resolve an id / unique prefix to `(machine id, browser id)`.
async fn resolve_browser(client: &HubClient, query: &str) -> Result<(String, String), CliError> {
    let browsers = list_browsers(client, None).await?;
    let (machine, info) = resolve_prefix(query, &browsers, |(_, info)| info.id.as_str())?;
    Ok((machine.id.clone(), info.id.clone()))
}

/// `open` prints just the id so `B=$(offdesk browser open URL)` works;
/// `goto` prints the resulting url and title. `--json` prints everything.
fn print_info(info: &AgentBrowserInfo, json: bool, id_only: bool) -> Result<(), CliError> {
    if json {
        super::out_line(&super::json_pretty(info)?);
    } else if id_only {
        super::out_line(&info.id);
    } else {
        super::out_line(&format!("{}\t{}", info.url, info.title));
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Shared core: each function does the hub round trips and returns data. The
// CLI wrappers below print it and map outcomes to exit codes; `offdesk mcp`
// formats the same data as tool results.
// ---------------------------------------------------------------------------

pub async fn open_browser(
    client: &HubClient,
    machine: Option<&str>,
    local_machine_id: Option<&str>,
    url: Option<String>,
    private: bool,
) -> Result<AgentBrowserInfo, CliError> {
    let machines = client.machines().await?;
    let target = pick_open_machine(&machines, machine, local_machine_id)?;
    // The terminal id only means something on the machine it came from.
    let opener_terminal_id = if local_machine_id == Some(target.id.as_str()) {
        detect_terminal_id()
    } else {
        None
    };
    let command = AgentBrowserCommand::Open {
        url,
        opener_terminal_id,
        private,
    };
    let value = call(client, &target.id, command).await?;
    let info = parse(value)?;
    if let Err(error) = check_private_honored(private, &info) {
        // Never leave the non-private tab behind: the caller wanted isolation.
        let _ = call(
            client,
            &target.id,
            AgentBrowserCommand::Close {
                browser_id: info.id.clone(),
            },
        )
        .await;
        return Err(error);
    }
    Ok(info)
}

/// An old node (or hub) ignores the unknown `private` field and opens a
/// normal tab that shares the persistent profile's logins. Refuse that.
fn check_private_honored(requested: bool, info: &AgentBrowserInfo) -> Result<(), CliError> {
    if requested && !info.private {
        return Err(CliError::Protocol(
            "this machine's node (or the hub) is too old for private browser tabs: it opened a \
             normal tab, which was closed again. Update offdesk on the machine and the hub, \
             or open without --private."
                .to_string(),
        ));
    }
    Ok(())
}

/// The `offdesk browser ls` table (no trailing newline).
fn format_table(browsers: &[(MachineInfo, AgentBrowserInfo)]) -> String {
    let mut lines = vec![format!(
        "{:<10} {:<16} {:<40} {}",
        "ID", "MACHINE", "URL", "TITLE"
    )];
    // Private tabs are marked in the title column (kept minimal on purpose).
    for (machine, info) in browsers {
        lines.push(format!(
            "{:<10} {:<16} {:<40} {}",
            short_id(&info.id),
            machine.name,
            info.url,
            if info.private {
                format!("[private] {}", info.title)
            } else {
                info.title.clone()
            }
        ));
    }
    lines.join("\n")
}

pub async fn close_browser(client: &HubClient, browser: &str) -> Result<(), CliError> {
    let (machine_id, browser_id) = resolve_browser(client, browser).await?;
    call(
        client,
        &machine_id,
        AgentBrowserCommand::Close { browser_id },
    )
    .await?;
    Ok(())
}

pub async fn goto_browser(
    client: &HubClient,
    browser: &str,
    url: String,
) -> Result<AgentBrowserInfo, CliError> {
    let (machine_id, browser_id) = resolve_browser(client, browser).await?;
    let value = call(
        client,
        &machine_id,
        AgentBrowserCommand::Goto { browser_id, url },
    )
    .await?;
    parse(value)
}

/// The page as text, without trailing newlines.
pub async fn snapshot_text(client: &HubClient, browser: &str) -> Result<String, CliError> {
    let (machine_id, browser_id) = resolve_browser(client, browser).await?;
    let value = call(
        client,
        &machine_id,
        AgentBrowserCommand::Snapshot { browser_id },
    )
    .await?;
    let text = value
        .get("snapshot")
        .and_then(Value::as_str)
        .ok_or_else(|| CliError::Protocol("reply has no snapshot".to_string()))?;
    Ok(text.trim_end_matches('\n').to_string())
}

/// What `click` aims at.
pub enum ClickTarget {
    /// A `[ref=eN]` handle from the latest snapshot.
    Ref(String),
    /// The smallest visible element with this text, in any frame, that no
    /// other element covers.
    Text(String),
    /// A point of the viewport, in CSS pixels.
    Xy(f64, f64),
}

impl ClickTarget {
    /// From the CLI / MCP arguments: exactly one of ref, text and xy.
    pub fn from_args(
        element: Option<String>,
        text: Option<String>,
        xy: Option<(f64, f64)>,
    ) -> Result<Self, CliError> {
        match (element, text, xy) {
            (Some(element), None, None) => Ok(Self::Ref(element)),
            (None, Some(text), None) => Ok(Self::Text(text)),
            (None, None, Some((x, y))) => Ok(Self::Xy(x, y)),
            _ => Err(CliError::Usage(
                "click needs exactly one of a ref, --text or --xy".to_string(),
            )),
        }
    }
}

/// Parse `X,Y` (CSS pixels of the viewport, both zero or more).
pub fn parse_xy(s: &str) -> Result<(f64, f64), String> {
    let bad = || format!("expected X,Y in CSS pixels, like 640,360 (got {s:?})");
    let (x, y) = s.split_once(',').ok_or_else(bad)?;
    let x: f64 = x.trim().parse().map_err(|_| bad())?;
    let y: f64 = y.trim().parse().map_err(|_| bad())?;
    if !x.is_finite() || !y.is_finite() || x < 0.0 || y < 0.0 {
        return Err(bad());
    }
    Ok((x, y))
}

/// Click; for a text or point target returns what was clicked (tag and text).
pub async fn click_element(
    client: &HubClient,
    browser: &str,
    target: ClickTarget,
) -> Result<Acted<Option<String>>, CliError> {
    let (machine_id, browser_id) = resolve_browser(client, browser).await?;
    let (r#ref, text, xy) = match target {
        ClickTarget::Ref(element) => (Some(element), None, None),
        ClickTarget::Text(text) => (None, Some(text), None),
        ClickTarget::Xy(x, y) => (None, None, Some((x, y))),
    };
    let value = call(
        client,
        &machine_id,
        AgentBrowserCommand::Click {
            browser_id,
            r#ref,
            text,
            xy,
        },
    )
    .await?;
    let clicked = value
        .get("clicked")
        .and_then(Value::as_str)
        .map(str::to_string);
    Ok(acted(clicked, &value))
}

/// The registrable domain of the page a browser is on.
fn page_domain(url: &str) -> Result<String, CliError> {
    offdesk_protocol::domain::registrable_domain_of_url(url).ok_or_else(|| {
        CliError::Usage(format!(
            "the browser is not on a web page ({}); open the login page first",
            if url.is_empty() { "blank" } else { url }
        ))
    })
}

async fn resolve_browser_info(
    client: &HubClient,
    query: &str,
) -> Result<(String, AgentBrowserInfo), CliError> {
    let browsers = list_browsers(client, None).await?;
    let (machine, info) = resolve_prefix(query, &browsers, |(_, info)| info.id.as_str())?;
    Ok((machine.id.clone(), info.clone()))
}

fn is_unknown_variant_err(err: &CliError) -> bool {
    let msg = err.to_string();
    msg.contains("unknown variant")
        && (msg.contains("one_password_logins") || msg.contains("one_password_login"))
}

/// The page's URL and the 1Password logins saved for its domain (no secrets).
/// Uses the Hub->Node 1Password executor first (so Bots never need local tokens),
/// falling back to CLI-local `op` only when talking to an older Hub/Node.
pub async fn find_logins(
    client: &HubClient,
    browser: &str,
) -> Result<(String, Vec<onepassword::LoginItem>), CliError> {
    let (machine_id, info) = resolve_browser_info(client, browser).await?;
    match call(
        client,
        &machine_id,
        AgentBrowserCommand::OnePasswordLogins {
            browser_id: info.id.clone(),
            token: None,
            allowed_vaults: Vec::new(),
        },
    )
    .await
    {
        Ok(value) => {
            let url = value["url"]
                .as_str()
                .unwrap_or(&info.url)
                .to_string();
            let items: Vec<onepassword::LoginItem> =
                serde_json::from_value(value["items"].clone()).unwrap_or_default();
            if let Some(skipped) = value["skipped"].as_array() {
                for s in skipped {
                    if let (Some(title), Some(reason)) =
                        (s["title"].as_str(), s["reason"].as_str())
                    {
                        eprintln!("skipped 1Password login \"{title}\": {reason}");
                    }
                }
            }
            Ok((url, items))
        }
        Err(err) if is_unknown_variant_err(&err) => {
            let domain = page_domain(&info.url)?;
            let items = onepassword::matching(onepassword::list_login_items().await?, &domain);
            Ok((info.url, items))
        }
        Err(err) => Err(err),
    }
}

/// What the node reports about a login: field names and frame hosts only.
pub struct LoginOutcome {
    pub reply: Value,
}

/// Log in with a 1Password item: fetches credentials on the Node (using Hub-managed
/// Service Account token or local `op` desktop integration), verifies origin/domain,
/// and fills username/password (or live TOTP on 2FA steps) via CDP.
pub async fn login_with_item(
    client: &HubClient,
    browser: &str,
    item: &str,
    vault: Option<&str>,
    submit: bool,
    fill_totp: bool,
) -> Result<LoginOutcome, CliError> {
    let (machine_id, info) = resolve_browser_info(client, browser).await?;
    match call(
        client,
        &machine_id,
        AgentBrowserCommand::OnePasswordLogin {
            browser_id: info.id.clone(),
            item: item.to_string(),
            vault: vault.map(str::to_string),
            submit,
            fill_totp,
            token: None,
            allowed_vaults: Vec::new(),
        },
    )
    .await
    {
        Ok(reply) => Ok(LoginOutcome { reply }),
        Err(err) if is_unknown_variant_err(&err) => {
            let domain = page_domain(&info.url)?;
            let credentials = onepassword::get_credentials(item, vault).await?;
            if credentials.domains.is_empty() {
                return Err(CliError::Usage(
                    "that 1Password item has no website; add its URL in 1Password first"
                        .to_string(),
                ));
            }
            if !credentials.domains.contains(&domain) {
                return Err(CliError::Usage(format!(
                    "that 1Password item is for {}, but the browser is on {domain}; not filling it",
                    credentials.domains.join(", ")
                )));
            }
            if credentials.username.is_none()
                && credentials.password.is_none()
                && credentials.totp.is_none()
            {
                return Err(CliError::Usage(
                    "that 1Password item has no username, password, or totp".to_string(),
                ));
            }
            let reply = call(
                client,
                &machine_id,
                AgentBrowserCommand::Login {
                    browser_id: info.id,
                    username: credentials.username,
                    password: credentials.password,
                    totp: credentials.totp,
                    allowed_domains: credentials.domains,
                    submit,
                    fill_totp,
                },
            )
            .await?;
            Ok(LoginOutcome { reply })
        }
        Err(err) => Err(err),
    }
}

pub async fn fill_element(
    client: &HubClient,
    browser: &str,
    element: String,
    text: String,
) -> Result<Acted<()>, CliError> {
    let (machine_id, browser_id) = resolve_browser(client, browser).await?;
    let value = call(
        client,
        &machine_id,
        AgentBrowserCommand::Fill {
            browser_id,
            r#ref: element,
            text,
        },
    )
    .await?;
    Ok(acted((), &value))
}

/// What the node reports after setting the files.
pub struct UploadOutcome {
    pub files: Vec<String>,
    pub input: String,
}

/// Most bytes of files one `upload` sends (the node enforces it too).
const MAX_UPLOAD_BYTES: u64 = 25 * 1024 * 1024;

/// Read `paths`, check they fit, and encode them for an `Upload`.
fn read_upload_files(paths: &[PathBuf]) -> Result<Vec<UploadFile>, CliError> {
    if paths.is_empty() {
        return Err(CliError::Usage("upload needs at least one file".to_string()));
    }
    let mut total = 0;
    for path in paths {
        let meta = std::fs::metadata(path).map_err(|error| {
            CliError::Usage(format!("could not read {}: {error}", path.display()))
        })?;
        if !meta.is_file() {
            return Err(CliError::Usage(format!("{} is not a file", path.display())));
        }
        total += meta.len();
    }
    if total > MAX_UPLOAD_BYTES {
        return Err(CliError::Usage(
            "files exceed 25 MB in total; upload fewer or smaller files".to_string(),
        ));
    }
    paths
        .iter()
        .map(|path| {
            let bytes = std::fs::read(path).map_err(|error| {
                CliError::Usage(format!("could not read {}: {error}", path.display()))
            })?;
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| "file".to_string());
            Ok(UploadFile {
                name,
                data: Base64Data::new(base64::engine::general_purpose::STANDARD.encode(bytes)),
            })
        })
        .collect()
}

pub async fn upload_files(
    client: &HubClient,
    browser: &str,
    element: Option<String>,
    nth: Option<u32>,
    paths: &[PathBuf],
) -> Result<Acted<UploadOutcome>, CliError> {
    let files = read_upload_files(paths)?;
    let (machine_id, browser_id) = resolve_browser(client, browser).await?;
    let value = call(
        client,
        &machine_id,
        AgentBrowserCommand::Upload {
            browser_id,
            r#ref: element,
            nth,
            files,
        },
    )
    .await?;
    let names = |value: &Value| {
        value["files"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|n| n.as_str().map(str::to_string))
            .collect()
    };
    let outcome = UploadOutcome {
        files: names(&value),
        input: value["input"].as_str().unwrap_or("file input").to_string(),
    };
    Ok(acted(outcome, &value))
}

pub async fn press_key(
    client: &HubClient,
    browser: &str,
    key: String,
) -> Result<Acted<()>, CliError> {
    let (machine_id, browser_id) = resolve_browser(client, browser).await?;
    let value = call(
        client,
        &machine_id,
        AgentBrowserCommand::Press { browser_id, key },
    )
    .await?;
    Ok(acted((), &value))
}

/// Answer the JavaScript dialog the page is showing; returns that dialog.
pub async fn answer_dialog(
    client: &HubClient,
    browser: &str,
    accept: bool,
    prompt_text: Option<String>,
) -> Result<AgentBrowserDialog, CliError> {
    let (machine_id, browser_id) = resolve_browser(client, browser).await?;
    let value = call(
        client,
        &machine_id,
        AgentBrowserCommand::Dialog {
            browser_id,
            accept,
            prompt_text,
        },
    )
    .await?;
    parse(value["dialog"].clone())
}

/// `accepted confirm "Delete it?"`: what `dialog` did.
pub fn describe_answer(dialog: &AgentBrowserDialog, accept: bool) -> String {
    let kind = match dialog.kind {
        AgentBrowserDialogKind::Alert => "alert",
        AgentBrowserDialogKind::Confirm => "confirm",
        AgentBrowserDialogKind::Prompt => "prompt",
        AgentBrowserDialogKind::Beforeunload => "leave-page dialog",
    };
    let verb = if accept { "accepted" } else { "dismissed" };
    if dialog.message.is_empty() {
        format!("{verb} {kind}")
    } else {
        format!("{verb} {kind} {:?}", dialog.message)
    }
}

pub async fn wait_for_page(
    client: &HubClient,
    browser: &str,
    options: WaitOptions,
) -> Result<WaitOutcome, CliError> {
    if options.text.is_none() && options.url_regex.is_none() && options.idle_ms.is_none() {
        return Err(CliError::Usage(
            "wait needs at least one of --text, --url, --idle".to_string(),
        ));
    }
    let (machine_id, browser_id) = resolve_browser(client, browser).await?;
    let value = call(
        client,
        &machine_id,
        AgentBrowserCommand::Wait {
            browser_id,
            text: options.text,
            url_regex: options.url_regex,
            idle_ms: options.idle_ms,
            timeout_ms: options.timeout_ms,
        },
    )
    .await?;
    let matched = value
        .get("matched")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if matched {
        return Ok(WaitOutcome::Matched);
    }
    let message = value
        .get("message")
        .and_then(Value::as_str)
        .unwrap_or("wait timed out");
    Ok(WaitOutcome::TimedOut(message.to_string()))
}

/// Longest single long-poll; the hub caps one at 60 s.
const CONTROL_POLL_MS: u64 = 50_000;

/// Long-poll the hub until `wait_for` holds (true) or `timeout_ms` pass
/// (false).
async fn wait_for_control(
    client: &HubClient,
    machine_id: &str,
    browser_id: &str,
    wait_for: &str,
    timeout_ms: u64,
) -> Result<bool, CliError> {
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_millis(timeout_ms);
    loop {
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        let poll_ms = (remaining.as_millis() as u64).min(CONTROL_POLL_MS);
        if client
            .agent_browser_wait_control(machine_id, browser_id, wait_for, poll_ms)
            .await?
        {
            return Ok(true);
        }
        if remaining.is_zero() || tokio::time::Instant::now() >= deadline {
            return Ok(false);
        }
    }
}

/// True once no person controls the browser, false on timeout.
pub async fn wait_until_agent_controls(
    client: &HubClient,
    browser: &str,
    timeout_ms: u64,
) -> Result<bool, CliError> {
    let (machine_id, browser_id) = resolve_browser(client, browser).await?;
    wait_for_control(client, &machine_id, &browser_id, "agent", timeout_ms).await
}

/// Ask a person for help. With `wait`, block until they have taken control
/// and handed it back, or `timeout_ms` pass.
pub async fn request_handoff(
    client: &HubClient,
    browser: &str,
    reason: &str,
    wait: bool,
    timeout_ms: u64,
) -> Result<HandoffOutcome, CliError> {
    let (machine_id, browser_id) = resolve_browser(client, browser).await?;
    client
        .agent_browser_handoff(&machine_id, &browser_id, reason)
        .await?;
    if !wait {
        return Ok(HandoffOutcome::Requested);
    }
    if wait_for_control(client, &machine_id, &browser_id, "resolved", timeout_ms).await? {
        Ok(HandoffOutcome::HandedBack)
    } else {
        Ok(HandoffOutcome::TimedOut)
    }
}

/// Take control back from a person. The hub refuses with `UserActive` while
/// they operated the page in the last 30 s, unless `force`.
pub async fn take_control(
    client: &HubClient,
    browser: &str,
    reason: &str,
    force: bool,
) -> Result<(), CliError> {
    let (machine_id, browser_id) = resolve_browser(client, browser).await?;
    client
        .agent_browser_reclaim(&machine_id, &browser_id, reason, force)
        .await
}

pub async fn take_screenshot(
    client: &HubClient,
    browser: &str,
    full_page: bool,
) -> Result<Screenshot, CliError> {
    let (machine_id, browser_id) = resolve_browser(client, browser).await?;
    let value = call(
        client,
        &machine_id,
        AgentBrowserCommand::Screenshot {
            browser_id: browser_id.clone(),
            full_page,
        },
    )
    .await?;
    let encoded = value
        .get("png_base64")
        .and_then(Value::as_str)
        .ok_or_else(|| CliError::Protocol("reply has no screenshot".to_string()))?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|error| CliError::Protocol(format!("invalid screenshot data: {error}")))?;
    Ok(Screenshot { browser_id, bytes })
}

// ---------------------------------------------------------------------------
// CLI commands
// ---------------------------------------------------------------------------

pub async fn open(
    client: &HubClient,
    machine: Option<&str>,
    local_machine_id: Option<&str>,
    url: Option<String>,
    private: bool,
    json: bool,
) -> Result<(), CliError> {
    let info = open_browser(client, machine, local_machine_id, url, private).await?;
    print_info(&info, json, true)
}

pub async fn ls(client: &HubClient, machine: Option<&str>, json: bool) -> Result<(), CliError> {
    let browsers = list_browsers(client, machine).await?;
    if json {
        let infos: Vec<&AgentBrowserInfo> = browsers.iter().map(|(_, info)| info).collect();
        super::out_line(&super::json_pretty(&infos)?);
        return Ok(());
    }
    super::out_line(&format_table(&browsers));
    Ok(())
}

pub async fn close(client: &HubClient, browser: &str) -> Result<(), CliError> {
    close_browser(client, browser).await
}

pub async fn goto(
    client: &HubClient,
    browser: &str,
    url: String,
    json: bool,
) -> Result<(), CliError> {
    let info = goto_browser(client, browser, url).await?;
    print_info(&info, json, false)?;
    print_dialog_note(browser, info.dialog.as_ref());
    Ok(())
}

pub async fn snapshot(client: &HubClient, browser: &str) -> Result<(), CliError> {
    super::out_line(&snapshot_text(client, browser).await?);
    Ok(())
}

pub async fn click(
    client: &HubClient,
    browser: &str,
    element: Option<String>,
    text: Option<String>,
    xy: Option<(f64, f64)>,
) -> Result<(), CliError> {
    let target = ClickTarget::from_args(element, text, xy)?;
    let clicked = click_element(client, browser, target).await?;
    if let Some(what) = &clicked.result {
        super::out_line(&format!("clicked {what}"));
    }
    print_dialog_note(browser, clicked.dialog.as_ref());
    Ok(())
}

/// The `logins` table, or JSON with `--json`.
pub async fn logins(client: &HubClient, browser: &str, json: bool) -> Result<(), CliError> {
    let (url, items) = find_logins(client, browser).await?;
    if json {
        super::out_line(&super::json_pretty(&items)?);
        return Ok(());
    }
    if items.is_empty() {
        eprintln!("no 1Password login is saved for {url}");
        return Ok(());
    }
    super::out_line(&onepassword::format_table(&items));
    Ok(())
}

/// Fill a 1Password login into the page; prints what was filled (never values).
pub async fn login(
    client: &HubClient,
    browser: &str,
    item: &str,
    vault: Option<&str>,
    submit: bool,
    fill_totp: bool,
) -> Result<(), CliError> {
    let outcome = login_with_item(client, browser, item, vault, submit, fill_totp).await?;
    super::out_line(&outcome.reply.to_string());
    print_dialog_note(browser, acted((), &outcome.reply).dialog.as_ref());
    Ok(())
}

pub async fn fill(
    client: &HubClient,
    browser: &str,
    element: String,
    text: String,
) -> Result<(), CliError> {
    let filled = fill_element(client, browser, element, text).await?;
    print_dialog_note(browser, filled.dialog.as_ref());
    Ok(())
}

pub async fn upload(
    client: &HubClient,
    browser: &str,
    element: Option<String>,
    nth: Option<u32>,
    paths: &[PathBuf],
) -> Result<(), CliError> {
    let done = upload_files(client, browser, element, nth, paths).await?;
    let outcome = &done.result;
    super::out_line(&format!(
        "uploaded {} to {}",
        outcome.files.join(", "),
        outcome.input
    ));
    print_dialog_note(browser, done.dialog.as_ref());
    Ok(())
}

pub async fn press(client: &HubClient, browser: &str, key: String) -> Result<(), CliError> {
    let pressed = press_key(client, browser, key).await?;
    print_dialog_note(browser, pressed.dialog.as_ref());
    Ok(())
}

pub async fn dialog(
    client: &HubClient,
    browser: &str,
    accept: bool,
    prompt_text: Option<String>,
) -> Result<(), CliError> {
    let answered = answer_dialog(client, browser, accept, prompt_text).await?;
    super::out_line(&describe_answer(&answered, accept));
    Ok(())
}

/// Exit 0 when the condition matched, 1 on timeout (message on stderr), 2 on
/// error.
pub async fn wait(client: &HubClient, browser: &str, options: WaitOptions) -> Result<(), CliError> {
    match wait_for_page(client, browser, options).await? {
        WaitOutcome::Matched => Ok(()),
        WaitOutcome::TimedOut(message) => {
            eprintln!("{message}");
            std::process::exit(1);
        }
    }
}

/// Exit 0 once no person controls the browser, 1 on timeout.
pub async fn wait_control(
    client: &HubClient,
    browser: &str,
    timeout_secs: u64,
) -> Result<(), CliError> {
    if wait_until_agent_controls(client, browser, timeout_secs.saturating_mul(1000)).await? {
        return Ok(());
    }
    eprintln!("a person is still controlling this browser");
    std::process::exit(1);
}

/// Ask a person for help. With `wait`, block until they have taken control
/// and handed it back (exit 0), or exit 1 after `timeout_secs`.
pub async fn handoff(
    client: &HubClient,
    browser: &str,
    reason: String,
    wait: bool,
    timeout_secs: u64,
) -> Result<(), CliError> {
    match request_handoff(client, browser, &reason, wait, timeout_secs.saturating_mul(1000))
        .await?
    {
        HandoffOutcome::Requested | HandoffOutcome::HandedBack => Ok(()),
        HandoffOutcome::TimedOut => {
            eprintln!("timed out waiting for a person to help");
            std::process::exit(1);
        }
    }
}

/// Take the browser back from a person; exit 3 when they are using it.
pub async fn take(
    client: &HubClient,
    browser: &str,
    reason: String,
    force: bool,
) -> Result<(), CliError> {
    take_control(client, browser, &reason, force).await?;
    println!("The agent now controls this browser.");
    Ok(())
}

fn unix_seconds() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn default_screenshot_path(browser_id: &str, timestamp: u64) -> PathBuf {
    PathBuf::from(format!(
        "./browser-{}-{timestamp}.png",
        short_id(browser_id)
    ))
}

pub async fn screenshot(
    client: &HubClient,
    browser: &str,
    output: Option<&Path>,
    full_page: bool,
) -> Result<(), CliError> {
    let shot = take_screenshot(client, browser, full_page).await?;
    let path = output
        .map(Path::to_path_buf)
        .unwrap_or_else(|| default_screenshot_path(&shot.browser_id, unix_seconds()));
    std::fs::write(&path, shot.bytes).map_err(|error| {
        CliError::Config(format!("could not write {}: {error}", path.display()))
    })?;
    super::out_line(&path.display().to_string());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn machine(id: &str, name: &str) -> MachineInfo {
        MachineInfo {
            id: id.to_string(),
            name: name.to_string(),
            os: "linux".to_string(),
            home_dir: "/home".to_string(),
            production: false,
        }
    }

    #[test]
    fn open_uses_the_only_online_machine() {
        let machines = vec![machine("m-1", "nas")];
        assert_eq!(pick_open_machine(&machines, None, None).unwrap().id, "m-1");
    }

    #[test]
    fn open_prefers_the_named_machine() {
        let machines = vec![machine("m-1", "nas"), machine("m-2", "laptop")];
        assert_eq!(
            pick_open_machine(&machines, Some("laptop"), Some("m-1"))
                .unwrap()
                .id,
            "m-2"
        );
    }

    #[test]
    fn open_falls_back_to_the_local_machine() {
        let machines = vec![machine("m-1", "nas"), machine("m-2", "laptop")];
        assert_eq!(
            pick_open_machine(&machines, None, Some("m-2")).unwrap().id,
            "m-2"
        );
    }

    #[test]
    fn open_with_several_machines_lists_them() {
        let machines = vec![machine("m-1", "nas"), machine("m-2", "laptop")];
        let error = pick_open_machine(&machines, None, Some("m-9")).unwrap_err();
        let message = error.to_string();
        assert!(message.contains("--machine"), "{message}");
        assert!(
            message.contains("m-1") && message.contains("laptop"),
            "{message}"
        );
    }

    #[test]
    fn open_with_no_machines_is_a_usage_error() {
        assert!(pick_open_machine(&[], None, None).is_err());
    }

    #[test]
    fn screenshot_default_path_uses_short_id() {
        assert_eq!(
            default_screenshot_path("abcdef0123456789", 42),
            PathBuf::from("./browser-abcdef01-42.png")
        );
    }

    #[test]
    fn browser_prefix_resolution() {
        let browsers = vec![
            (machine("m-1", "nas"), info("abc111")),
            (machine("m-2", "laptop"), info("abc222")),
            (machine("m-2", "laptop"), info("def333")),
        ];
        let (m, i) = resolve_prefix("def", &browsers, |(_, i)| i.id.as_str()).unwrap();
        assert_eq!((m.id.as_str(), i.id.as_str()), ("m-2", "def333"));
        let error = resolve_prefix("abc", &browsers, |(_, i)| i.id.as_str()).unwrap_err();
        assert!(error.to_string().contains("ambiguous"));
    }

    fn info(id: &str) -> AgentBrowserInfo {
        AgentBrowserInfo {
            id: id.to_string(),
            machine_id: None,
            url: String::new(),
            title: String::new(),
            opener_terminal_id: None,
            ..Default::default()
        }
    }

    #[test]
    fn private_check_refuses_a_normal_tab() {
        let mut i = info("abc");
        assert!(check_private_honored(false, &i).is_ok());
        let err = check_private_honored(true, &i).unwrap_err().to_string();
        assert!(err.contains("too old for private browser tabs"), "{err}");
        i.private = true;
        assert!(check_private_honored(true, &i).is_ok());
    }

    #[test]
    fn table_marks_private_tabs() {
        let machine = machine("m", "box");
        let mut a = info("aaaaaaaaaa");
        a.title = "Plain".into();
        let mut b = info("bbbbbbbbbb");
        b.title = "Secret".into();
        b.private = true;
        let table = format_table(&[(machine.clone(), a), (machine, b)]);
        assert!(table.contains("[private] Secret"), "{table}");
        assert!(!table.contains("[private] Plain"), "{table}");
    }

    #[test]
    fn tmux_socket_and_session_parsing() {
        assert!(tmux_socket_is_ours("/tmp/tmux-1000/offdesk,1234,0"));
        assert!(tmux_socket_is_ours("/tmp/tmux-1000/webmux,1,2"));
        assert!(!tmux_socket_is_ours("/tmp/tmux-1000/default,1234,0"));
        assert!(!tmux_socket_is_ours(""));
        assert_eq!(
            terminal_id_from_session("odk_3f2a-b1").as_deref(),
            Some("3f2a-b1")
        );
        assert_eq!(terminal_id_from_session("wmx_abc").as_deref(), Some("abc"));
        assert_eq!(terminal_id_from_session("work"), None);
        assert_eq!(terminal_id_from_session("odk_"), None);
    }

    #[test]
    fn user_in_control_prints_the_wait_hint_and_exits_3() {
        let error = CliError::UserInControl {
            browser: "abcd1234".to_string(),
            reason: Some("Please log in".to_string()),
        };
        assert_eq!(error.exit_code(), 3);
        let message = error.to_string();
        assert!(
            message.starts_with(
                "A person is controlling this browser. Wait for them with \
                 `offdesk browser wait-control abcd1234`."
            ),
            "{message}"
        );
        assert!(message.contains("Please log in"), "{message}");
        assert_eq!(CliError::Usage("x".into()).exit_code(), 2);
        assert_eq!(CliError::WaitTimeout.exit_code(), 1);
    }

    #[test]
    fn user_active_exits_3_with_the_retry_hint() {
        let error = CliError::UserActive { retry_after_ms: 4200 };
        assert_eq!(error.exit_code(), 3);
        assert_eq!(
            error.to_string(),
            "A person is using this browser right now. Try again in 5 s, or pass --force to take it anyway."
        );
        let zero = CliError::UserActive { retry_after_ms: 0 };
        assert!(zero.to_string().contains("in 1 s"));
    }

    #[test]
    fn click_needs_exactly_one_of_ref_text_and_xy() {
        assert!(matches!(
            ClickTarget::from_args(Some("e1".into()), None, None),
            Ok(ClickTarget::Ref(r)) if r == "e1"
        ));
        assert!(matches!(
            ClickTarget::from_args(None, Some("账密登录".into()), None),
            Ok(ClickTarget::Text(t)) if t == "账密登录"
        ));
        assert!(matches!(
            ClickTarget::from_args(None, None, Some((640.0, 360.5))),
            Ok(ClickTarget::Xy(x, y)) if x == 640.0 && y == 360.5
        ));
        assert!(ClickTarget::from_args(None, None, None).is_err());
        assert!(ClickTarget::from_args(Some("e1".into()), Some("x".into()), None).is_err());
        assert!(ClickTarget::from_args(Some("e1".into()), None, Some((1.0, 2.0))).is_err());
        assert!(ClickTarget::from_args(None, Some("x".into()), Some((1.0, 2.0))).is_err());
    }

    #[test]
    fn xy_parses_two_non_negative_numbers() {
        assert_eq!(parse_xy("640,360"), Ok((640.0, 360.0)));
        assert_eq!(parse_xy(" 12.5 , 7 "), Ok((12.5, 7.0)));
        for bad in ["", "640", "640,", ",360", "a,b", "1,2,3", "-1,5", "5,-1", "nan,1", "inf,1"] {
            assert!(parse_xy(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn an_action_that_opened_a_dialog_says_how_to_answer_it() {
        let reply = serde_json::json!({"dialog": {"kind": "confirm", "message": "Delete it?"}});
        let done = acted((), &reply);
        let dialog = done.dialog.expect("dialog");
        assert_eq!(
            dialog_note(&dialog, &cli_answer("abcd1234")),
            "the page opened a confirm dialog (\"Delete it?\"); answer it with \
             `offdesk browser dialog abcd1234 accept` or `dismiss`"
        );
        assert!(acted((), &serde_json::json!({})).dialog.is_none());
    }

    #[test]
    fn dialog_answers_are_described() {
        let dialog = |kind, message: &str| AgentBrowserDialog {
            kind,
            message: message.to_string(),
            default_prompt: String::new(),
        };
        assert_eq!(
            describe_answer(&dialog(AgentBrowserDialogKind::Confirm, "Delete it?"), true),
            "accepted confirm \"Delete it?\""
        );
        assert_eq!(
            describe_answer(&dialog(AgentBrowserDialogKind::Beforeunload, ""), false),
            "dismissed leave-page dialog"
        );
    }

    #[test]
    fn page_domain_is_the_registrable_domain() {
        assert_eq!(page_domain("https://passport.aliyun.com/a").unwrap(), "aliyun.com");
        assert!(page_domain("about:blank").is_err());
        assert!(page_domain("").is_err());
    }
}
