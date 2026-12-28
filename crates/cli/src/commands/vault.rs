use std::collections::{BTreeMap, HashMap};
use std::io::{IsTerminal, Read, Write};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

use crate::client::HubClient;
use crate::commands::terminal_bots::parse_item_key;
use crate::commands::{json_pretty, out_line};
use crate::resolve::{resolve_prefix, short_id};
use crate::CliError;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultSecretSummary {
    pub id: String,
    pub name: String,
    pub category: String,
    pub project_group: String,
    pub env_var: Option<String>,
    pub username: Option<String>,
    pub masked_preview: String,
    pub notes: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Serialize)]
pub struct CreateVaultPayload<'a> {
    pub name: &'a str,
    pub category: &'a str,
    pub project_group: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub env_var: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub username: Option<&'a str>,
    pub secret_value: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<&'a str>,
}

pub async fn list(
    client: &HubClient,
    project: Option<&str>,
    json: bool,
) -> Result<(), CliError> {
    let rows = client.list_vault(project).await?;
    if json {
        out_line(&json_pretty(&rows)?);
        return Ok(());
    }
    if rows.is_empty() {
        out_line("no vault secrets");
        return Ok(());
    }
    out_line(&format!(
        "{:<10} {:<10} {:<14} {:<18} {:<16} {}",
        "ID", "CATEGORY", "SCOPE", "ENV_VAR", "PREVIEW", "NAME"
    ));
    for r in rows {
        out_line(&format!(
            "{:<10} {:<10} {:<14} {:<18} {:<16} {}",
            short_id(&r.id),
            r.category,
            r.project_group,
            r.env_var.as_deref().unwrap_or("-"),
            r.masked_preview,
            r.name
        ));
    }
    Ok(())
}

/// Obtain the secret when `--value` was not given. On a terminal the hidden
/// reader is used (it returns one line, line ending already stripped); otherwise
/// all of stdin is read. Both readers are injected so this is testable without a TTY.
fn read_secret(
    is_terminal: bool,
    name: &str,
    hidden: impl FnOnce() -> std::io::Result<String>,
    piped: impl FnOnce() -> std::io::Result<String>,
) -> Result<String, CliError> {
    let value = if is_terminal {
        let v = hidden()
            .map_err(|e| CliError::Usage(format!("failed to read secret for {name}: {e}")))?;
        v.trim_end_matches(&['\r', '\n'][..]).to_string()
    } else {
        let v = piped()
            .map_err(|e| CliError::Usage(format!("failed to read secret from stdin: {e}")))?;
        v.trim_end_matches(&['\r', '\n'][..]).to_string()
    };
    if value.is_empty() {
        return Err(CliError::Usage("secret value must not be empty".to_string()));
    }
    Ok(value)
}

#[allow(clippy::too_many_arguments)]
pub async fn set(
    client: &HubClient,
    name: &str,
    value_arg: Option<String>,
    category: &str,
    project: &str,
    env_var: Option<&str>,
    username: Option<&str>,
    notes: Option<&str>,
    json: bool,
) -> Result<(), CliError> {
    let secret_value = match value_arg {
        Some(v) => v,
        None => read_secret(
            std::io::stdin().is_terminal(),
            name,
            || {
                // Prompt on stderr so stdout stays clean for --json consumers.
                let mut err = std::io::stderr();
                let _ = write!(err, "Secret value for {name} (input hidden): ");
                let _ = err.flush();
                // rpassword ends the line itself once the value is read.
                rpassword::read_password()
            },
            || {
                let mut buf = String::new();
                std::io::stdin().read_to_string(&mut buf)?;
                Ok(buf)
            },
        )?,
    };
    if secret_value.is_empty() {
        return Err(CliError::Usage("secret value must not be empty".to_string()));
    }
    let created = client
        .create_vault(&CreateVaultPayload {
            name,
            category,
            project_group: project,
            env_var,
            username,
            secret_value: &secret_value,
            notes,
        })
        .await?;
    if json {
        out_line(&json_pretty(&created)?);
    } else {
        out_line(&format!(
            "saved vault secret {} [{}] \"{}\" ({})",
            short_id(&created.id),
            created.project_group,
            created.name,
            created.masked_preview
        ));
    }
    Ok(())
}

fn check_bot_reveal_guard(bot_session_id: Option<&str>) -> Result<(), CliError> {
    if bot_session_id.map(str::trim).is_some_and(|s| !s.is_empty()) {
        return Err(CliError::Usage(
            "Security error: `offdesk vault reveal` is blocked inside Bot/Agent sessions \
             ($OFFDESK_BOT_SESSION_ID is set). Bots may not dump raw Vault plaintext to stdout; \
             use `offdesk vault exec --stdin <id> -- <cmd>`, \
             `offdesk vault exec --env VAR=<id> -- <cmd>`, \
             `offdesk vault exec --secret <id> -- <cmd>`, \
             or ask the owner via `offdesk vault request`."
                .to_string(),
        ));
    }
    Ok(())
}

/// Wipe a byte buffer in place using volatile writes so decrypted secrets
/// don't linger in heap memory after drop.
fn zeroize_bytes(bytes: &mut [u8]) {
    for byte in bytes.iter_mut() {
        // SAFETY: valid, exclusive reference.
        unsafe { std::ptr::write_volatile(byte, 0) };
    }
}

/// Decrypted secret value held in memory and zeroized on drop.
struct SecretValue(String);

impl SecretValue {
    fn new(value: String) -> Self {
        Self(value)
    }

    fn as_str(&self) -> &str {
        &self.0
    }

    fn as_bytes(&self) -> &[u8] {
        self.0.as_bytes()
    }
}

impl std::fmt::Debug for SecretValue {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("[REDACTED]")
    }
}

impl Drop for SecretValue {
    fn drop(&mut self) {
        // SAFETY: zeroing UTF-8 bytes produces valid all-NUL UTF-8 before drop.
        unsafe { zeroize_bytes(self.0.as_bytes_mut()) };
    }
}

/// RAII private (`0600`) temporary file holding a secret for `--file VAR=ID`.
/// Overwritten with zeros and unlinked on drop.
struct TempSecretFile {
    path: PathBuf,
    len: usize,
}

impl TempSecretFile {
    fn create(bytes: &[u8]) -> Result<Self, CliError> {
        let dir = std::env::temp_dir();
        let file_name = format!("offdesk-vault-{}.tmp", uuid::Uuid::new_v4());
        let path = dir.join(file_name);

        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }

        let mut file = opts.open(&path).map_err(|e| {
            CliError::Config(format!(
                "failed to create temporary secret file {}: {e}",
                path.display()
            ))
        })?;
        if let Err(e) = file.write_all(bytes).and_then(|()| file.flush()) {
            let _ = std::fs::remove_file(&path);
            return Err(CliError::Config(format!(
                "failed to write temporary secret file {}: {e}",
                path.display()
            )));
        }
        Ok(Self {
            path,
            len: bytes.len(),
        })
    }

    fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempSecretFile {
    fn drop(&mut self) {
        if self.len > 0 {
            if let Ok(mut f) = std::fs::OpenOptions::new().write(true).open(&self.path) {
                let zeros = vec![0u8; self.len];
                let _ = f.write_all(&zeros);
                let _ = f.sync_all();
            }
        }
        let _ = std::fs::remove_file(&self.path);
    }
}

const MIN_REDACT_LEN: usize = 4;
const MIN_BASE64_REDACT_LEN: usize = 8;

/// Chunk-boundary-safe streaming secret redactor for child stdout/stderr.
struct StreamRedactor {
    needles: Vec<(Vec<u8>, Vec<u8>)>,
    max_needle_len: usize,
    pending: Vec<u8>,
}

impl StreamRedactor {
    fn new(entries: impl IntoIterator<Item = (String, String)>) -> Self {
        let mut needles: Vec<(Vec<u8>, Vec<u8>)> = Vec::new();
        let mut push_unique = |needle: Vec<u8>, replacement: &[u8]| {
            if needle.len() < MIN_REDACT_LEN {
                return;
            }
            if !needles.iter().any(|(existing, _)| existing == &needle) {
                needles.push((needle, replacement.to_vec()));
            }
        };

        for (raw_label, value) in entries {
            let label = raw_label.trim();
            let label = if label.is_empty() { "secret" } else { label };
            let replacement = format!("[REDACTED:{label}]").into_bytes();

            push_unique(value.as_bytes().to_vec(), &replacement);
            let trimmed = value.trim();
            if trimmed != value {
                push_unique(trimmed.as_bytes().to_vec(), &replacement);
            }
            if value.len() >= MIN_BASE64_REDACT_LEN {
                let b64 = base64::engine::general_purpose::STANDARD.encode(value.as_bytes());
                push_unique(b64.into_bytes(), &replacement);
                let b64_nopad =
                    base64::engine::general_purpose::STANDARD_NO_PAD.encode(value.as_bytes());
                push_unique(b64_nopad.into_bytes(), &replacement);
            }
            if trimmed != value && trimmed.len() >= MIN_BASE64_REDACT_LEN {
                let b64 = base64::engine::general_purpose::STANDARD.encode(trimmed.as_bytes());
                push_unique(b64.into_bytes(), &replacement);
                let b64_nopad =
                    base64::engine::general_purpose::STANDARD_NO_PAD.encode(trimmed.as_bytes());
                push_unique(b64_nopad.into_bytes(), &replacement);
            }
        }

        // Longest needles first so full secrets match before shorter substrings.
        needles.sort_by(|a, b| b.0.len().cmp(&a.0.len()));
        let max_needle_len = needles.iter().map(|(n, _)| n.len()).max().unwrap_or(0);

        Self {
            needles,
            max_needle_len,
            pending: Vec::new(),
        }
    }

    fn push(&mut self, chunk: &[u8]) -> Vec<u8> {
        if self.needles.is_empty() {
            return chunk.to_vec();
        }
        self.pending.extend_from_slice(chunk);
        self.drain_ready(false)
    }

    fn finish(&mut self) -> Vec<u8> {
        if self.needles.is_empty() {
            return std::mem::take(&mut self.pending);
        }
        self.drain_ready(true)
    }

    fn drain_ready(&mut self, eof: bool) -> Vec<u8> {
        let mut out = Vec::with_capacity(self.pending.len());
        let mut i = 0;
        let len = self.pending.len();
        while i < len {
            if !eof && (len - i) < self.max_needle_len {
                // Keep a short tail buffer so longer needles (or split secrets) always match completely.
                break;
            }
            if let Some((needle_len, replacement)) = self.match_at(i) {
                out.extend_from_slice(replacement);
                i += needle_len;
            } else {
                out.push(self.pending[i]);
                i += 1;
            }
        }
        if i > 0 {
            zeroize_bytes(&mut self.pending[..i]);
            self.pending.drain(..i);
        }
        out
    }

    fn match_at(&self, offset: usize) -> Option<(usize, &[u8])> {
        let slice = &self.pending[offset..];
        for (needle, replacement) in &self.needles {
            if slice.starts_with(needle) {
                return Some((needle.len(), replacement.as_slice()));
            }
        }
        None
    }
}

impl Drop for StreamRedactor {
    fn drop(&mut self) {
        for (needle, _) in &mut self.needles {
            zeroize_bytes(needle);
        }
        zeroize_bytes(&mut self.pending);
    }
}

async fn copy_redacted<R, W>(
    mut reader: R,
    mut writer: W,
    mut redactor: StreamRedactor,
) -> std::io::Result<()>
where
    R: AsyncRead + Unpin,
    W: AsyncWrite + Unpin,
{
    let mut buf = [0u8; 8192];
    loop {
        let n = reader.read(&mut buf).await?;
        if n == 0 {
            break;
        }
        let out = redactor.push(&buf[..n]);
        zeroize_bytes(&mut buf[..n]);
        if !out.is_empty() {
            writer.write_all(&out).await?;
            writer.flush().await?;
        }
    }
    let tail = redactor.finish();
    if !tail.is_empty() {
        writer.write_all(&tail).await?;
        writer.flush().await?;
    }
    Ok(())
}

#[derive(Debug, Clone)]
pub struct VaultExecArgs {
    pub stdin: Option<String>,
    pub envs: Vec<String>,
    pub secrets: Vec<String>,
    pub files: Vec<String>,
    pub project: Option<String>,
    pub command: Vec<String>,
}

fn is_valid_env_var_name(name: &str) -> bool {
    let mut chars = name.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    (first.is_ascii_alphabetic() || first == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn parse_env_spec(spec: &str, flag: &str) -> Result<(String, String), CliError> {
    let Some((var, id)) = spec.split_once('=') else {
        return Err(CliError::Usage(format!(
            "{flag} expects VAR=<id-or-prefix>, got \"{spec}\""
        )));
    };
    let var = var.trim();
    let id = id.trim();
    if !is_valid_env_var_name(var) {
        return Err(CliError::Usage(format!(
            "invalid env var name \"{var}\" in {flag} (must match [A-Za-z_][A-Za-z0-9_]*)"
        )));
    }
    if id.is_empty() {
        return Err(CliError::Usage(format!(
            "missing secret id or prefix in {flag} \"{spec}\""
        )));
    }
    Ok((var.to_string(), id.to_string()))
}

fn select_project_secrets<'a>(
    all: &'a [VaultSecretSummary],
    project: &str,
) -> BTreeMap<String, &'a VaultSecretSummary> {
    let mut selected = BTreeMap::new();
    for secret in all {
        if secret.project_group == "*" {
            if let Some(env_var) = secret.env_var.as_deref().map(str::trim).filter(|s| !s.is_empty())
            {
                selected.insert(env_var.to_string(), secret);
            }
        }
    }
    for secret in all {
        if secret.project_group == project {
            if let Some(env_var) = secret.env_var.as_deref().map(str::trim).filter(|s| !s.is_empty())
            {
                selected.insert(env_var.to_string(), secret);
            }
        }
    }
    selected
}

struct ExecPlan {
    command: Vec<String>,
    env_bindings: BTreeMap<String, SecretValue>,
    file_bindings: BTreeMap<String, SecretValue>,
    stdin_secret: Option<SecretValue>,
    redaction_entries: Vec<(String, String)>,
}

async fn run_exec_plan<WOut, WErr>(
    plan: ExecPlan,
    stdout_writer: WOut,
    stderr_writer: WErr,
) -> Result<(), CliError>
where
    WOut: AsyncWrite + Unpin + Send + 'static,
    WErr: AsyncWrite + Unpin + Send + 'static,
{
    let Some((program, args)) = plan.command.split_first() else {
        return Err(CliError::Usage(
            "command is required after `--` (e.g. `offdesk vault exec --stdin <id> -- gh secret set ...`)"
                .to_string(),
        ));
    };

    // Materialize 0600 temporary files before spawning; RAII guard wipes and deletes them on exit.
    let mut temp_files: Vec<TempSecretFile> = Vec::with_capacity(plan.file_bindings.len());
    let mut file_env_paths: Vec<(String, PathBuf)> = Vec::with_capacity(plan.file_bindings.len());
    for (var, secret) in &plan.file_bindings {
        let tmp = TempSecretFile::create(secret.as_bytes())?;
        file_env_paths.push((var.clone(), tmp.path().to_path_buf()));
        temp_files.push(tmp);
    }

    let mut cmd = tokio::process::Command::new(program);
    cmd.args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    if plan.stdin_secret.is_some() {
        cmd.stdin(Stdio::piped());
    } else {
        cmd.stdin(Stdio::inherit());
    }

    for (var, secret) in &plan.env_bindings {
        cmd.env(var, secret.as_str());
    }
    for (var, path) in &file_env_paths {
        cmd.env(var, path);
    }

    let mut child = cmd.spawn().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            CliError::Config(format!("command `{program}` was not found on PATH"))
        } else {
            CliError::Config(format!("failed to spawn `{program}`: {e}"))
        }
    })?;

    let stdin_task = match (plan.stdin_secret, child.stdin.take()) {
        (Some(secret), Some(mut stdin)) => Some(tokio::spawn(async move {
            // Write raw secret bytes without adding an extra newline; ignore BrokenPipe
            // in case the child exits before reading all of stdin.
            let _ = stdin.write_all(secret.as_bytes()).await;
            let _ = stdin.shutdown().await;
            drop(stdin);
            drop(secret);
        })),
        _ => None,
    };

    let stdout_redactor = StreamRedactor::new(plan.redaction_entries.clone());
    let stderr_redactor = StreamRedactor::new(plan.redaction_entries);

    let child_stdout = child
        .stdout
        .take()
        .ok_or_else(|| CliError::Protocol("missing piped stdout on child process".to_string()))?;
    let child_stderr = child
        .stderr
        .take()
        .ok_or_else(|| CliError::Protocol("missing piped stderr on child process".to_string()))?;

    let stdout_task = tokio::spawn(copy_redacted(child_stdout, stdout_writer, stdout_redactor));
    let stderr_task = tokio::spawn(copy_redacted(child_stderr, stderr_writer, stderr_redactor));

    let status = tokio::select! {
        res = child.wait() => res.map_err(|e| CliError::Config(format!("failed waiting on `{program}`: {e}")))?,
        _ = tokio::signal::ctrl_c() => {
            let _ = child.kill().await;
            let _ = child.wait().await;
            drop(temp_files);
            return Err(CliError::ChildExit(130));
        }
    };

    if let Some(task) = stdin_task {
        let _ = task.await;
    }
    let _ = stdout_task.await;
    let _ = stderr_task.await;

    // Explicitly drop RAII temp files (zeroes & deletes) before returning.
    drop(temp_files);

    if status.success() {
        Ok(())
    } else {
        Err(CliError::ChildExit(status.code().unwrap_or(1)))
    }
}

pub async fn exec(client: &HubClient, args: VaultExecArgs) -> Result<(), CliError> {
    if args.command.is_empty() {
        return Err(CliError::Usage(
            "command is required after `--` (e.g. `offdesk vault exec --stdin <id> -- gh secret set ...`)"
                .to_string(),
        ));
    }

    let stdin_ref = args
        .stdin
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let project_scope = args
        .project
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    if stdin_ref.is_none()
        && args.envs.is_empty()
        && args.secrets.is_empty()
        && args.files.is_empty()
        && project_scope.is_none()
    {
        return Err(CliError::Usage(
            "specify at least one secret source: --stdin <id>, --env VAR=<id>, --secret <id>, --file VAR=<id>, or --project <scope>"
                .to_string(),
        ));
    }

    // Parse explicit VAR=ID flags before hitting the Hub so syntax errors fail fast.
    let mut parsed_envs = Vec::with_capacity(args.envs.len());
    for spec in &args.envs {
        parsed_envs.push(parse_env_spec(spec, "--env")?);
    }
    let mut parsed_files = Vec::with_capacity(args.files.len());
    for spec in &args.files {
        parsed_files.push(parse_env_spec(spec, "--file")?);
    }

    let all = client.list_vault(None).await?;

    // Resolve all referenced Vault secrets (deduplicating reveal requests by canonical ID).
    let mut env_targets: BTreeMap<String, VaultSecretSummary> = BTreeMap::new();
    if let Some(scope) = project_scope {
        let matched = select_project_secrets(&all, scope);
        if matched.is_empty()
            && stdin_ref.is_none()
            && parsed_envs.is_empty()
            && args.secrets.is_empty()
            && parsed_files.is_empty()
        {
            return Err(CliError::Usage(format!(
                "no Vault secrets with an env_var found for project \"{scope}\" (or global `*`)"
            )));
        }
        for (var, summary) in matched {
            env_targets.insert(var, summary.clone());
        }
    }

    for id_or_prefix in &args.secrets {
        let target = resolve_prefix(id_or_prefix.trim(), &all, |s| s.id.as_str())?;
        let env_var = target
            .env_var
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| {
                CliError::Usage(format!(
                    "vault secret {} \"{}\" has no env_var configured; use `--env VAR={}` or `--stdin {}` instead",
                    short_id(&target.id),
                    target.name,
                    short_id(&target.id),
                    short_id(&target.id)
                ))
            })?;
        if !is_valid_env_var_name(env_var) {
            return Err(CliError::Usage(format!(
                "vault secret {} has invalid env_var name \"{env_var}\"",
                short_id(&target.id)
            )));
        }
        env_targets.insert(env_var.to_string(), target.clone());
    }

    for (var, id_or_prefix) in parsed_envs {
        let target = resolve_prefix(&id_or_prefix, &all, |s| s.id.as_str())?;
        env_targets.insert(var, target.clone());
    }

    let mut file_targets: BTreeMap<String, VaultSecretSummary> = BTreeMap::new();
    for (var, id_or_prefix) in parsed_files {
        let target = resolve_prefix(&id_or_prefix, &all, |s| s.id.as_str())?;
        file_targets.insert(var, target.clone());
    }

    let stdin_target = match stdin_ref {
        Some(id_or_prefix) => Some(resolve_prefix(id_or_prefix, &all, |s| s.id.as_str())?.clone()),
        None => None,
    };

    // Fetch each unique secret once from the Hub.
    let mut revealed_cache: HashMap<String, SecretValue> = HashMap::new();
    let mut all_ids: Vec<String> = Vec::new();
    for s in env_targets
        .values()
        .chain(file_targets.values())
        .chain(stdin_target.iter())
    {
        if !all_ids.contains(&s.id) {
            all_ids.push(s.id.clone());
        }
    }
    for id in all_ids {
        let plain = client.reveal_vault(&id).await?;
        revealed_cache.insert(id, SecretValue::new(plain));
    }

    let mut redaction_entries: Vec<(String, String)> = Vec::new();
    let mut env_bindings: BTreeMap<String, SecretValue> = BTreeMap::new();
    for (var, summary) in env_targets {
        if let Some(secret) = revealed_cache.get(&summary.id) {
            redaction_entries.push((var.clone(), secret.as_str().to_string()));
            env_bindings.insert(var, SecretValue::new(secret.as_str().to_string()));
        }
    }

    let mut file_bindings: BTreeMap<String, SecretValue> = BTreeMap::new();
    for (var, summary) in file_targets {
        if let Some(secret) = revealed_cache.get(&summary.id) {
            redaction_entries.push((var.clone(), secret.as_str().to_string()));
            file_bindings.insert(var, SecretValue::new(secret.as_str().to_string()));
        }
    }

    let stdin_secret = stdin_target.and_then(|summary| {
        revealed_cache.get(&summary.id).map(|secret| {
            let label = summary
                .env_var
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(summary.name.as_str())
                .to_string();
            redaction_entries.push((label, secret.as_str().to_string()));
            SecretValue::new(secret.as_str().to_string())
        })
    });

    drop(revealed_cache);

    let plan = ExecPlan {
        command: args.command,
        env_bindings,
        file_bindings,
        stdin_secret,
        redaction_entries,
    };

    run_exec_plan(plan, tokio::io::stdout(), tokio::io::stderr()).await
}

pub async fn reveal(client: &HubClient, id_or_prefix: &str, json: bool) -> Result<(), CliError> {
    let bot_session_id = std::env::var("OFFDESK_BOT_SESSION_ID").ok();
    check_bot_reveal_guard(bot_session_id.as_deref())?;
    let all = client.list_vault(None).await?;
    let target = resolve_prefix(id_or_prefix, &all, |s| s.id.as_str())?;
    let value = client.reveal_vault(&target.id).await?;
    if json {
        out_line(&json_pretty(&serde_json::json!({
            "id": target.id,
            "name": target.name,
            "value": value,
        }))?);
    } else {
        out_line(&value);
    }
    Ok(())
}

pub async fn rm(client: &HubClient, id_or_prefix: &str) -> Result<(), CliError> {
    let all = client.list_vault(None).await?;
    let target = resolve_prefix(id_or_prefix, &all, |s| s.id.as_str())?;
    client.delete_vault(&target.id).await?;
    out_line(&format!("deleted vault secret {} \"{}\"", short_id(&target.id), target.name));
    Ok(())
}

#[derive(Debug, Clone)]
pub struct VaultRequestArgs {
    pub name: String,
    pub category: String,
    pub env_var: Option<String>,
    pub project_group: Option<String>,
    pub username: Option<String>,
    pub require_username: bool,
    pub url: Option<String>,
    pub hint: Option<String>,
    pub question: Option<String>,
    pub item: Option<String>,
    pub wait: bool,
    pub timeout_secs: u64,
    pub json: bool,
}

fn request_terminal_id() -> Result<String, CliError> {
    std::env::var("OFFDESK_TERMINAL_ID")
        .or_else(|_| std::env::var("OFFDESK_SESSION"))
        .ok()
        .map(|id| id.trim().to_string())
        .filter(|id| !id.is_empty())
        .ok_or_else(|| {
            CliError::Usage(
                "`offdesk vault request` must run inside an Offdesk terminal ($OFFDESK_TERMINAL_ID is not set)"
                    .to_string(),
            )
        })
}

/// Build the `POST /api/bot-asks` JSON payload for `offdesk vault request`.
pub fn build_vault_request_payload(args: &VaultRequestArgs) -> Result<Value, CliError> {
    let name = args.name.trim();
    if name.is_empty() {
        return Err(CliError::Usage("name must not be empty".to_string()));
    }
    let category = {
        let c = args.category.trim();
        if c.is_empty() { "api_key" } else { c }
    };

    let mut spec = serde_json::Map::new();
    spec.insert("name".to_string(), json!(name));
    spec.insert("category".to_string(), json!(category));
    spec.insert("require_username".to_string(), json!(args.require_username));

    if let Some(env) = args.env_var.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        spec.insert("env_var".to_string(), json!(env));
    }
    if let Some(pg) = args.project_group.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        spec.insert("project_group".to_string(), json!(pg));
    }
    if let Some(user) = args.username.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        spec.insert("username".to_string(), json!(user));
    }
    if let Some(url) = args.url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let lower = url.to_ascii_lowercase();
        let ok = (lower.starts_with("http://") && url.len() > "http://".len())
            || (lower.starts_with("https://") && url.len() > "https://".len());
        if !ok || url.chars().any(char::is_whitespace) {
            return Err(CliError::Usage(
                "url must be a valid http:// or https:// URL".to_string(),
            ));
        }
        spec.insert("url".to_string(), json!(url));
    }
    if let Some(hint) = args.hint.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        spec.insert("hint".to_string(), json!(hint));
    }

    let question = args
        .question
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| format!("请加密存入密钥「{name}」"));

    let mut payload = json!({
        "question": question,
        "options": [],
        "allow_free_text": false,
        "secret_spec": Value::Object(spec),
    });
    if let Some(item) = args.item.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        payload["item"] = json!(parse_item_key(item)?);
    }
    Ok(payload)
}

pub async fn request(client: &HubClient, args: VaultRequestArgs) -> Result<(), CliError> {
    let terminal = request_terminal_id()?;
    let payload = build_vault_request_payload(&args)?;
    let created = client.create_bot_ask(&payload, &terminal).await?;
    let ask_id = created
        .get("id")
        .and_then(Value::as_str)
        .ok_or_else(|| CliError::Protocol("missing id in bot ask response".to_string()))?
        .to_string();

    if !args.wait {
        if args.json {
            out_line(&json_pretty(&created)?);
        } else {
            let status = created.get("status").and_then(Value::as_str).unwrap_or("open");
            out_line(&format!(
                "Requested encrypted secret \"{}\" (ask {}, status: {}). The owner can submit it directly into Vault; the receipt will be delivered to this terminal.",
                args.name.trim(),
                short_id(&ask_id),
                status
            ));
        }
        return Ok(());
    }

    let poll_interval = Duration::from_secs(2);
    let deadline = Instant::now() + Duration::from_secs(args.timeout_secs);
    let mut current = created;
    loop {
        let status = current.get("status").and_then(Value::as_str).unwrap_or("open");
        match status {
            "open" => {
                let now = Instant::now();
                if now >= deadline {
                    return Err(CliError::WaitTimeout);
                }
                let wait_for = (deadline - now).min(poll_interval);
                tokio::time::sleep(wait_for).await;
                current = client.get_bot_ask(&ask_id).await?;
            }
            "answered" => {
                if args.json {
                    out_line(&json_pretty(&current)?);
                } else {
                    let receipt = current
                        .get("answer_text")
                        .and_then(Value::as_str)
                        .unwrap_or("Secret saved to Vault.");
                    out_line(receipt);
                }
                return Ok(());
            }
            "skipped" => {
                if args.json {
                    out_line(&json_pretty(&current)?);
                }
                return Err(CliError::Protocol(format!(
                    "secret request {} was skipped by the owner",
                    short_id(&ask_id)
                )));
            }
            other => {
                if args.json {
                    out_line(&json_pretty(&current)?);
                }
                return Err(CliError::Protocol(format!(
                    "secret request {} closed with status '{other}'",
                    short_id(&ask_id)
                )));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn never() -> std::io::Result<String> {
        panic!("reader must not be called")
    }

    #[test]
    fn piped_input_keeps_trailing_newline_trim() {
        let v = read_secret(false, "N", never, || Ok("s3cret\r\n\n".to_string())).unwrap();
        assert_eq!(v, "s3cret");
    }

    #[test]
    fn piped_input_preserves_inner_and_leading_whitespace() {
        let v = read_secret(false, "N", never, || Ok(" a b \n".to_string())).unwrap();
        assert_eq!(v, " a b ");
    }

    #[test]
    fn terminal_uses_hidden_reader_and_strips_newline() {
        let v = read_secret(true, "N", || Ok("tty-secret\n".to_string()), never).unwrap();
        assert_eq!(v, "tty-secret");
    }

    #[test]
    fn empty_input_is_rejected_on_both_paths() {
        assert!(matches!(
            read_secret(true, "N", || Ok(String::new()), never),
            Err(CliError::Usage(m)) if m.contains("empty")
        ));
        assert!(matches!(
            read_secret(false, "N", never, || Ok("\n".to_string())),
            Err(CliError::Usage(m)) if m.contains("empty")
        ));
    }

    #[test]
    fn reader_error_is_a_usage_error() {
        let err = std::io::Error::new(std::io::ErrorKind::Other, "boom");
        assert!(matches!(
            read_secret(true, "N", || Err(err), never),
            Err(CliError::Usage(m)) if m.contains("boom")
        ));
    }

    #[test]
    fn vault_request_payload_builds_spec_and_defaults_question() {
        let args = VaultRequestArgs {
            name: "OpenAI Prod Key".to_string(),
            category: "api_key".to_string(),
            env_var: Some("OPENAI_API_KEY".to_string()),
            project_group: Some("webmux".to_string()),
            username: Some("ops@example.com".to_string()),
            require_username: true,
            url: Some("https://platform.openai.com/api-keys".to_string()),
            hint: Some("Use a scoped project key".to_string()),
            question: None,
            item: Some("ODK-623".to_string()),
            wait: false,
            timeout_secs: 600,
            json: false,
        };
        let payload = build_vault_request_payload(&args).unwrap();
        assert_eq!(payload["question"], "请加密存入密钥「OpenAI Prod Key」");
        assert_eq!(payload["options"], json!([]));
        assert_eq!(payload["allow_free_text"], false);
        assert_eq!(payload["item"], "ODK-623");
        assert_eq!(payload["secret_spec"]["name"], "OpenAI Prod Key");
        assert_eq!(payload["secret_spec"]["category"], "api_key");
        assert_eq!(payload["secret_spec"]["env_var"], "OPENAI_API_KEY");
        assert_eq!(payload["secret_spec"]["project_group"], "webmux");
        assert_eq!(payload["secret_spec"]["username"], "ops@example.com");
        assert_eq!(payload["secret_spec"]["require_username"], true);
        assert_eq!(payload["secret_spec"]["url"], "https://platform.openai.com/api-keys");
        assert_eq!(payload["secret_spec"]["hint"], "Use a scoped project key");
    }

    #[test]
    fn vault_request_payload_uses_custom_question_and_rejects_bad_url_or_name() {
        let base = VaultRequestArgs {
            name: "DB Password".to_string(),
            category: "password".to_string(),
            env_var: None,
            project_group: None,
            username: None,
            require_username: false,
            url: None,
            hint: None,
            question: Some("Please save staging DB password".to_string()),
            item: None,
            wait: true,
            timeout_secs: 120,
            json: true,
        };
        let payload = build_vault_request_payload(&base).unwrap();
        assert_eq!(payload["question"], "Please save staging DB password");
        assert!(payload.get("item").is_none());
        assert!(payload["secret_spec"].get("env_var").is_none());
        assert!(payload["secret_spec"].get("url").is_none());

        let mut bad_url = base.clone();
        bad_url.url = Some("javascript:alert(1)".to_string());
        assert!(matches!(
            build_vault_request_payload(&bad_url),
            Err(CliError::Usage(m)) if m.contains("http://")
        ));

        let mut empty_name = base;
        empty_name.name = "   ".to_string();
        assert!(matches!(
            build_vault_request_payload(&empty_name),
            Err(CliError::Usage(m)) if m.contains("empty")
        ));
    }

    #[test]
    fn reveal_is_blocked_inside_bot_sessions_and_allowed_for_humans() {
        // Normal human terminal (no OFFDESK_BOT_SESSION_ID or whitespace-only) is allowed.
        assert!(check_bot_reveal_guard(None).is_ok());
        assert!(check_bot_reveal_guard(Some("")).is_ok());
        assert!(check_bot_reveal_guard(Some("   ")).is_ok());

        // Inside a Bot/Agent session, raw plaintext reveal must be blocked with a clear security error.
        let err = check_bot_reveal_guard(Some("sess-bot-123")).unwrap_err();
        match err {
            CliError::Usage(msg) => {
                assert!(msg.contains("Security error"), "unexpected error: {msg}");
                assert!(msg.contains("OFFDESK_BOT_SESSION_ID"), "unexpected error: {msg}");
                assert!(msg.contains("plaintext"), "unexpected error: {msg}");
                assert!(msg.contains("offdesk vault exec"), "unexpected error: {msg}");
            }
            other => panic!("expected CliError::Usage, got {other:?}"),
        }
    }

    #[test]
    fn parse_env_spec_validates_name_and_id() {
        assert_eq!(
            parse_env_spec("DEPLOY_API_KEY=a1b2c3d4", "--env").unwrap(),
            ("DEPLOY_API_KEY".to_string(), "a1b2c3d4".to_string())
        );
        assert!(parse_env_spec("NO_EQUALS", "--env").is_err());
        assert!(parse_env_spec("123BAD=abc", "--env").is_err());
        assert!(parse_env_spec("GOOD=", "--env").is_err());
        assert!(parse_env_spec("BAD-NAME=abc", "--file").is_err());
    }

    #[test]
    fn select_project_secrets_overrides_global_with_project_scope() {
        let mk = |id: &str, scope: &str, env: Option<&str>| VaultSecretSummary {
            id: id.to_string(),
            name: id.to_string(),
            category: "api_key".to_string(),
            project_group: scope.to_string(),
            env_var: env.map(str::to_string),
            username: None,
            masked_preview: "***".to_string(),
            notes: None,
            created_at: 0,
            updated_at: 0,
        };
        let all = vec![
            mk("global-1", "*", Some("SHARED_KEY")),
            mk("global-2", "*", Some("API_KEY")),
            mk("proj-1", "myapp", Some("API_KEY")),
            mk("proj-no-env", "myapp", None),
            mk("other-1", "otherapp", Some("OTHER_KEY")),
        ];
        let picked = select_project_secrets(&all, "myapp");
        assert_eq!(picked.len(), 2);
        assert_eq!(picked["SHARED_KEY"].id, "global-1");
        assert_eq!(picked["API_KEY"].id, "proj-1");
    }

    #[test]
    fn stream_redactor_catches_chunk_split_and_base64_and_trimmed_secrets() {
        let secret = "tok_test_SuperSecretToken987654321";
        let b64 = base64::engine::general_purpose::STANDARD.encode(secret.as_bytes());
        let mut r = StreamRedactor::new(vec![(
            "API_KEY".to_string(),
            format!("{secret}\n"),
        )]);

        // Feed byte-by-byte to stress chunk-boundary splitting.
        let input = format!("prefix {secret} middle {b64} suffix\n");
        let mut out = Vec::new();
        for ch in input.as_bytes().chunks(3) {
            out.extend_from_slice(&r.push(ch));
        }
        out.extend_from_slice(&r.finish());
        let rendered = String::from_utf8(out).unwrap();
        assert!(!rendered.contains(secret), "raw secret leaked: {rendered}");
        assert!(!rendered.contains(&b64), "base64 secret leaked: {rendered}");
        assert_eq!(
            rendered,
            "prefix [REDACTED:API_KEY] middle [REDACTED:API_KEY] suffix\n"
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn run_exec_plan_injects_stdin_env_and_temp_file_and_redacts_stdout_stderr() {
        use std::os::unix::fs::PermissionsExt;
        use std::sync::{Arc, Mutex};

        #[derive(Clone, Default)]
        struct SharedBuf(Arc<Mutex<Vec<u8>>>);
        impl AsyncWrite for SharedBuf {
            fn poll_write(
                self: std::pin::Pin<&mut Self>,
                _cx: &mut std::task::Context<'_>,
                buf: &[u8],
            ) -> std::task::Poll<std::io::Result<usize>> {
                self.0.lock().unwrap().extend_from_slice(buf);
                std::task::Poll::Ready(Ok(buf.len()))
            }
            fn poll_flush(
                self: std::pin::Pin<&mut Self>,
                _cx: &mut std::task::Context<'_>,
            ) -> std::task::Poll<std::io::Result<()>> {
                std::task::Poll::Ready(Ok(()))
            }
            fn poll_shutdown(
                self: std::pin::Pin<&mut Self>,
                _cx: &mut std::task::Context<'_>,
            ) -> std::task::Poll<std::io::Result<()>> {
                std::task::Poll::Ready(Ok(()))
            }
        }

        let env_secret = "env_secret_value_abc123456";
        let stdin_secret = "stdin_secret_value_xyz987654";
        let file_secret = "file_secret_value_mnop456789";

        // Child script checks:
        // 1. $MY_ENV equals expected length (proves env injected) and echoes it to stdout (must be redacted)
        // 2. stdin matches expected secret (proves raw stdin piped) and echoes it to stderr (must be redacted)
        // 3. $MY_FILE exists with mode 0600, contains file_secret, and prints its path so we verify cleanup after exit
        let script = r#"
import os, stat, sys
env_val = os.environ["MY_ENV"]
stdin_val = sys.stdin.read()
fpath = os.environ["MY_FILE"]
mode = stat.S_IMODE(os.stat(fpath).st_mode)
with open(fpath, "r") as f:
    file_val = f.read()
assert len(env_val) == 26, len(env_val)
assert len(stdin_val) == 28, len(stdin_val)
assert len(file_val) == 28, len(file_val)
assert mode == 0o600, oct(mode)
print(f"OUT:{env_val}|FILE:{file_val}|PATH:{fpath}")
print(f"ERR:{stdin_val}", file=sys.stderr)
"#;

        let mut env_bindings = BTreeMap::new();
        env_bindings.insert("MY_ENV".to_string(), SecretValue::new(env_secret.to_string()));
        let mut file_bindings = BTreeMap::new();
        file_bindings.insert("MY_FILE".to_string(), SecretValue::new(file_secret.to_string()));

        let plan = ExecPlan {
            command: vec!["python3".to_string(), "-c".to_string(), script.to_string()],
            env_bindings,
            file_bindings,
            stdin_secret: Some(SecretValue::new(stdin_secret.to_string())),
            redaction_entries: vec![
                ("MY_ENV".to_string(), env_secret.to_string()),
                ("MY_FILE".to_string(), file_secret.to_string()),
                ("STDIN_KEY".to_string(), stdin_secret.to_string()),
            ],
        };

        let out_buf = SharedBuf::default();
        let err_buf = SharedBuf::default();
        run_exec_plan(plan, out_buf.clone(), err_buf.clone())
            .await
            .unwrap();

        let stdout = String::from_utf8(out_buf.0.lock().unwrap().clone()).unwrap();
        let stderr = String::from_utf8(err_buf.0.lock().unwrap().clone()).unwrap();

        assert!(!stdout.contains(env_secret), "env secret leaked: {stdout}");
        assert!(!stdout.contains(file_secret), "file secret leaked: {stdout}");
        assert!(!stderr.contains(stdin_secret), "stdin secret leaked: {stderr}");
        assert!(stdout.contains("OUT:[REDACTED:MY_ENV]|FILE:[REDACTED:MY_FILE]|PATH:"), "{stdout}");
        assert!(stderr.contains("ERR:[REDACTED:STDIN_KEY]"), "{stderr}");

        // Verify temporary secret file was deleted after child exited.
        let path_str = stdout.split("|PATH:").nth(1).unwrap().trim();
        assert!(!Path::new(path_str).exists(), "temp file still exists: {path_str}");

        // Also check TempSecretFile permissions directly.
        let tmp = TempSecretFile::create(b"top-secret-bytes").unwrap();
        let mode = std::fs::metadata(tmp.path()).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
        let tmp_path = tmp.path().to_path_buf();
        drop(tmp);
        assert!(!tmp_path.exists());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn run_exec_plan_propagates_child_exit_code() {
        let plan = ExecPlan {
            command: vec!["sh".to_string(), "-c".to_string(), "exit 42".to_string()],
            env_bindings: BTreeMap::new(),
            file_bindings: BTreeMap::new(),
            stdin_secret: None,
            redaction_entries: vec![],
        };
        let err = run_exec_plan(plan, tokio::io::sink(), tokio::io::sink())
            .await
            .unwrap_err();
        assert!(matches!(err, CliError::ChildExit(42)), "got {err:?}");
    }
}
