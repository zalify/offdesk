use std::collections::BTreeMap;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::io::IsTerminal;
use std::path::Path;
use std::time::Duration;

use serde_json::{json, Value};

use crate::client::HubClient;
use crate::commands::draft::{
    clean_tags, draft_display_title, format_list_compact, infer_project_group, load_space_names,
    read_file_or_stdin, read_stdin_string, resolve_draft_full, resolve_space_id, DraftInfo,
    ListDraftsQuery, PatchDraftPayload, UpsertDraftPayload,
};
use crate::commands::open_artifact::{resolve_oa_id, wrap_page_html};
use crate::commands::terminal_bots::terminal_id_from_env;
use crate::commands::{canvas, json_pretty, out_line, share};
use crate::resolve::short_id;
use crate::CliError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ArtifactType {
    Auto,
    Html,
    Svg,
    Mermaid,
}

pub struct PushOptions {
    pub file: Option<String>,
    pub title: Option<String>,
    pub id: Option<String>,
    pub kind: ArtifactType,
    pub tags: Vec<String>,
    pub space: Option<String>,
    pub project: Option<String>,
    pub force_new: bool,
    pub no_open: bool,
    pub legacy_draft: bool,
    pub json: bool,
}

pub struct WatchOptions {
    pub file: String,
    pub title: Option<String>,
    pub id: Option<String>,
    pub kind: ArtifactType,
    pub tags: Vec<String>,
    pub space: Option<String>,
    pub project: Option<String>,
    pub legacy_draft: bool,
    pub interval_ms: u64,
}

pub struct ListOptions {
    pub space: Option<String>,
    pub project: Option<String>,
    pub query: Option<String>,
    pub limit: usize,
    pub json: bool,
}

// ---------------------------------------------------------------------------
// Pure helpers (content detection/wrapping, title inference, tag ensuring)
// ---------------------------------------------------------------------------

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn content_hash(bytes: &[u8]) -> u64 {
    let mut hasher = DefaultHasher::new();
    bytes.hash(&mut hasher);
    hasher.finish()
}

fn is_already_fenced(trimmed: &str) -> bool {
    let rest = if let Some(r) = trimmed.strip_prefix("```") {
        r
    } else if let Some(r) = trimmed.strip_prefix("~~~") {
        r
    } else {
        return false;
    };
    let lang = rest
        .lines()
        .next()
        .unwrap_or("")
        .split_whitespace()
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    matches!(lang.as_str(), "html" | "svg" | "mermaid")
}

fn starts_with_html_doc(trimmed: &str) -> bool {
    let lower = trimmed.to_ascii_lowercase();
    lower.starts_with("<!doctype html") || lower.starts_with("<html")
}

fn is_standalone_svg(trimmed: &str) -> bool {
    let lower = trimmed.to_ascii_lowercase();
    lower.starts_with("<svg") && lower.ends_with("</svg>")
}

fn looks_like_mermaid(trimmed: &str) -> bool {
    let first = trimmed
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty() && !l.starts_with("%%"))
        .unwrap_or("");
    let lower = first.to_ascii_lowercase();
    let trimmed_lower = trimmed.to_ascii_lowercase();
    if trimmed_lower.starts_with("%%{init:") {
        return true;
    }
    const PREFIXES: [&str; 24] = [
        "graph ",
        "flowchart ",
        "sequencediagram",
        "classdiagram",
        "statediagram",
        "erdiagram",
        "gantt",
        "pie",
        "journey",
        "gitgraph",
        "mindmap",
        "timeline",
        "quadrantchart",
        "requirementdiagram",
        "c4context",
        "c4container",
        "c4component",
        "c4dynamic",
        "c4deployment",
        "sankey-beta",
        "xychart-beta",
        "block-beta",
        "packet-beta",
        "architecture-beta",
    ];
    PREFIXES.iter().any(|p| lower.starts_with(p))
}

fn detect_kind_from_path(path: Option<&Path>) -> Option<ArtifactType> {
    let ext = path?.extension()?.to_str()?.to_ascii_lowercase();
    match ext.as_str() {
        "html" | "htm" => Some(ArtifactType::Html),
        "svg" => Some(ArtifactType::Svg),
        "mmd" | "mermaid" => Some(ArtifactType::Mermaid),
        _ => None,
    }
}

/// Normalize artifact content according to `--type`, file extension, or content sniffing:
/// - Standalone `<!doctype html>`/`<html>` and `<svg>...</svg>` stay raw (rendered natively by
///   both `ArtifactStage` and `/s/{token}` public share viewer).
/// - Raw HTML fragments (`--type html` or `.html` without `<html>`) are wrapped in ```` ```html ````.
/// - Raw Mermaid source (`.mmd`/`.mermaid`, `--type mermaid`, or sniffed Mermaid header) is
///   wrapped in ```` ```mermaid ```` if not already fenced.
/// - Already fenced artifacts are returned verbatim.
pub fn prepare_artifact_content(raw: &str, file_path: Option<&Path>, kind: ArtifactType) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() || is_already_fenced(trimmed) {
        return raw.to_string();
    }

    let resolved = match kind {
        ArtifactType::Auto => detect_kind_from_path(file_path).or_else(|| {
            if starts_with_html_doc(trimmed) {
                Some(ArtifactType::Html)
            } else if is_standalone_svg(trimmed) || trimmed.to_ascii_lowercase().starts_with("<svg") {
                Some(ArtifactType::Svg)
            } else if looks_like_mermaid(trimmed) {
                Some(ArtifactType::Mermaid)
            } else {
                None
            }
        }),
        explicit => Some(explicit),
    };

    match resolved {
        Some(ArtifactType::Html) => {
            if starts_with_html_doc(trimmed) {
                raw.to_string()
            } else {
                format!("```html\n{trimmed}\n```")
            }
        }
        Some(ArtifactType::Svg) => {
            if is_standalone_svg(trimmed) {
                raw.to_string()
            } else {
                format!("```svg\n{trimmed}\n```")
            }
        }
        Some(ArtifactType::Mermaid) => format!("```mermaid\n{trimmed}\n```"),
        Some(ArtifactType::Auto) | None => raw.to_string(),
    }
}

/// Infer artifact title from explicit `--title`, file stem, or `"Untitled Artifact"`.
pub fn infer_artifact_title(explicit: Option<&str>, file_path: Option<&Path>) -> String {
    if let Some(t) = explicit.map(str::trim).filter(|s| !s.is_empty()) {
        return t.to_string();
    }
    if let Some(path) = file_path.filter(|p| *p != Path::new("-")) {
        if let Some(stem) = path.file_stem().and_then(|s| s.to_str()).map(str::trim) {
            if !stem.is_empty() {
                return stem.to_string();
            }
        }
    }
    "Untitled Artifact".to_string()
}

/// Decide whether `offdesk artifact push|watch` should stay on the legacy `#artifact`
/// Markdown draft path instead of the unified Open Artifact `page` engine:
/// - Explicit `--legacy-draft` flag
/// - Explicit `--id` that is NOT an `oa_...` id (preserving in-place iteration on existing drafts)
/// - Mermaid content (`.mmd`/`.mermaid`, `--type mermaid`, or sniffed Mermaid syntax)
pub fn should_use_legacy_draft(
    raw: &str,
    file_path: Option<&Path>,
    kind: ArtifactType,
    id_override: Option<&str>,
    legacy_flag: bool,
) -> bool {
    if legacy_flag {
        return true;
    }
    if let Some(id) = id_override.map(str::trim).filter(|s| !s.is_empty()) {
        if !id.starts_with("oa_") {
            return true;
        }
    }
    let trimmed = raw.trim();
    if is_already_fenced(trimmed) {
        let lower = trimmed.to_ascii_lowercase();
        if lower.starts_with("```mermaid") || lower.starts_with("~~~mermaid") {
            return true;
        }
    }
    match kind {
        ArtifactType::Mermaid => true,
        ArtifactType::Html | ArtifactType::Svg => false,
        ArtifactType::Auto => match detect_kind_from_path(file_path) {
            Some(ArtifactType::Mermaid) => true,
            Some(ArtifactType::Html | ArtifactType::Svg) => false,
            _ => !starts_with_html_doc(trimmed)
                && !is_standalone_svg(trimmed)
                && looks_like_mermaid(trimmed),
        },
    }
}

/// Clean user tags and ensure `"artifact"` is always included.
pub fn ensure_artifact_tag(raw: &[String]) -> Vec<String> {
    let mut tags = clean_tags(raw);
    if !tags.iter().any(|t| t.eq_ignore_ascii_case("artifact")) {
        tags.insert(0, "artifact".to_string());
    }
    tags
}

async fn push_open_artifact_page_once(
    client: &HubClient,
    raw: &str,
    file_path: Option<&Path>,
    title: Option<&str>,
    id_override: Option<&str>,
    raw_tags: &[String],
    space: Option<&str>,
    project: Option<String>,
    force_new: bool,
) -> Result<(String, String, bool, Value), CliError> {
    if raw.trim().is_empty() {
        return Err(CliError::Usage("artifact content must not be empty".to_string()));
    }
    let resolved_title = infer_artifact_title(title, file_path);
    let html = wrap_page_html(raw, &resolved_title);
    let space_id = match space {
        Some(q) => Some(resolve_space_id(client, q).await?),
        None => None,
    };
    let tags = clean_tags(raw_tags);
    let project_group = project.unwrap_or_else(infer_project_group);

    let target_id = if let Some(explicit_id) = id_override.map(str::trim).filter(|s| !s.is_empty()) {
        Some(resolve_oa_id(client, explicit_id).await?)
    } else if !force_new {
        let list_resp = client.oa_list(Some("page"), space_id.as_deref()).await?;
        list_resp
            .get("artifacts")
            .and_then(Value::as_array)
            .and_then(|arr| {
                arr.iter().find_map(|item| {
                    let t = item.get("title").and_then(Value::as_str)?;
                    if t.trim().eq_ignore_ascii_case(resolved_title.trim()) {
                        item.get("id").and_then(Value::as_str).map(ToOwned::to_owned)
                    } else {
                        None
                    }
                })
            })
    } else {
        None
    };

    if let Some(existing_id) = target_id {
        let mut writes = BTreeMap::new();
        writes.insert("project/index.html".to_string(), html);
        let pub_resp = client
            .oa_publish(
                &existing_id,
                &json!({ "writes": writes, "deletes": [], "record_history": true }),
            )
            .await?;
        if title.is_some() || !tags.is_empty() {
            let mut patch = serde_json::Map::new();
            if let Some(t) = title.map(str::trim).filter(|s| !s.is_empty()) {
                patch.insert("title".into(), json!(t));
            }
            if !tags.is_empty() {
                patch.insert("tags".into(), json!(tags));
            }
            if !project_group.is_empty() {
                patch.insert("project_group".into(), json!(project_group));
            }
            let _ = client.oa_patch(&existing_id, &Value::Object(patch)).await;
        }
        return Ok((existing_id, resolved_title, true, pub_resp));
    }

    let mut files = BTreeMap::new();
    files.insert("project/index.html".to_string(), html);
    let payload = json!({
        "artifact_type": "page",
        "title": resolved_title,
        "space_id": space_id,
        "terminal_id": terminal_id_from_env(),
        "tags": tags,
        "project_group": project_group,
        "files": files,
    });
    let resp = client.oa_create(&payload).await?;
    let id = resp
        .pointer("/artifact/id")
        .and_then(Value::as_str)
        .unwrap_or("?")
        .to_string();
    Ok((id, resolved_title, false, resp))
}

// ---------------------------------------------------------------------------
// Core push helper shared by `push` and `watch`
// ---------------------------------------------------------------------------

async fn push_once(
    client: &HubClient,
    raw: &str,
    file_path: Option<&Path>,
    title: Option<&str>,
    id: Option<&str>,
    kind: ArtifactType,
    raw_tags: &[String],
    space: Option<&str>,
    project: Option<String>,
    force_new: bool,
    present: bool,
) -> Result<DraftInfo, CliError> {
    if raw.trim().is_empty() {
        return Err(CliError::Usage("artifact content must not be empty".to_string()));
    }
    let content = prepare_artifact_content(raw, file_path, kind);
    let space_id = match space {
        Some(q) => Some(resolve_space_id(client, q).await?),
        None => None,
    };

    if let Some(id_query) = id {
        let existing = resolve_draft_full(client, id_query).await?;
        let tags = if raw_tags.is_empty() {
            None
        } else {
            Some(ensure_artifact_tag(raw_tags))
        };
        return client
            .patch_draft(
                &existing.id,
                &PatchDraftPayload {
                    title,
                    content: Some(&content),
                    project_group: project.as_deref(),
                    archived: None,
                    tags: tags.as_deref(),
                    space_id: space_id.as_deref().map(Some),
                    present: Some(present),
                },
            )
            .await;
    }

    let resolved_title = infer_artifact_title(title, file_path);
    let project_group = project.unwrap_or_else(infer_project_group);
    let tags = ensure_artifact_tag(raw_tags);
    let source_terminal_id = std::env::var("OFFDESK_TERMINAL_ID")
        .or_else(|_| std::env::var("OFFDESK_SESSION"))
        .ok()
        .filter(|s| !s.trim().is_empty());
    let source_machine_id = crate::local_machine::read_local_machine(
        &crate::local_machine::local_machine_path(),
    )
    .map(|m| m.machine_id);

    client
        .upsert_draft(&UpsertDraftPayload {
            title: &resolved_title,
            content: &content,
            project_group: &project_group,
            source_terminal_id: source_terminal_id.as_deref(),
            source_machine_id: source_machine_id.as_deref(),
            force_new,
            tags: Some(&tags),
            space_id: space_id.as_deref(),
            present: Some(present),
        })
        .await
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/// A folder of screens becomes a design canvas: one artboard per `.html` file.
async fn push_canvas(client: &HubClient, dir: &Path, opts: PushOptions) -> Result<(), CliError> {
    let given_title = opts.title.as_deref().map(str::trim).filter(|t| !t.is_empty());
    let name = given_title
        .map(ToOwned::to_owned)
        .or_else(|| {
            dir.canonicalize()
                .ok()
                .and_then(|p| p.file_name().and_then(|n| n.to_str()).map(ToOwned::to_owned))
        })
        .unwrap_or_else(|| "Untitled Canvas".to_string());
    let space_id = match opts.space.as_deref() {
        Some(q) => Some(resolve_space_id(client, q).await?),
        None => None,
    };
    let tags = clean_tags(&opts.tags);
    let project_group = opts.project.clone().unwrap_or_else(infer_project_group);

    let by_id = opts.id.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let target_id = if let Some(explicit) = by_id {
        Some(resolve_oa_id(client, explicit).await?)
    } else if !opts.force_new {
        let list = client.oa_list(Some("design"), space_id.as_deref()).await?;
        list.get("artifacts").and_then(Value::as_array).and_then(|arr| {
            arr.iter().find_map(|item| {
                let t = item.get("title").and_then(Value::as_str)?;
                t.trim()
                    .eq_ignore_ascii_case(name.trim())
                    .then(|| item.get("id").and_then(Value::as_str).map(ToOwned::to_owned))
                    .flatten()
            })
        })
    } else {
        None
    };

    // What is there already: its title stays unless a new one is given, and a canvas made
    // in the Design editor is not this command's to overwrite
    let mut title = name;
    let mut existing: Vec<String> = Vec::new();
    if let Some(existing_id) = target_id.as_deref() {
        let current = client.oa_get(existing_id).await?;
        if current.pointer("/artifact/artifact_type").and_then(Value::as_str) != Some("design") {
            return Err(CliError::Usage(format!(
                "{existing_id} is not a design canvas: push a folder to a canvas, or a single file to a page"
            )));
        }
        existing = current
            .get("files")
            .and_then(Value::as_array)
            .map(|fs| {
                fs.iter()
                    .filter_map(|f| f.get("path").and_then(Value::as_str).map(ToOwned::to_owned))
                    .collect()
            })
            .unwrap_or_default();
        if canvas::has_design_components(&existing) {
            return Err(CliError::Usage(format!(
                "{existing_id} was made in the Design editor (it has .dc.html artboards), and pushing a folder would replace them: pass --new, or another --title, to make a separate canvas"
            )));
        }
        if given_title.is_none() {
            if let Some(kept) = current
                .pointer("/artifact/title")
                .and_then(Value::as_str)
                .filter(|t| !t.trim().is_empty())
            {
                title = kept.to_string();
            }
        }
    }
    let files = canvas::build_canvas_files(&title, dir)?;

    let boards = files.len() - 1;
    let (oa_id, updated) = if let Some(existing_id) = target_id {
        let deletes = canvas::removed_boards(&existing, &files);
        client
            .oa_publish(
                &existing_id,
                &json!({ "writes": files, "deletes": deletes, "record_history": true }),
            )
            .await?;
        let mut patch = serde_json::Map::new();
        if given_title.is_some() {
            patch.insert("title".into(), json!(title));
        }
        if !tags.is_empty() {
            patch.insert("tags".into(), json!(tags));
        }
        if !patch.is_empty() {
            let _ = client.oa_patch(&existing_id, &Value::Object(patch)).await;
        }
        (existing_id, true)
    } else {
        let resp = client
            .oa_create(&json!({
                "artifact_type": "design",
                "title": title,
                "space_id": space_id,
                "terminal_id": terminal_id_from_env(),
                "tags": tags,
                "project_group": project_group,
                "files": files,
            }))
            .await?;
        let id = resp.pointer("/artifact/id").and_then(Value::as_str).unwrap_or("?").to_string();
        (id, false)
    };

    if opts.json {
        out_line(&json_pretty(&json!({
            "id": oa_id,
            "artifact_type": "design",
            "title": title,
            "boards": boards,
            "updated": updated,
            "link": format!("odk://open-artifact/{oa_id}"),
        }))?);
    } else {
        let verb = if updated { "updated" } else { "created" };
        out_line(&format!("artifact {oa_id} \"{title}\" (design · {boards} artboards · {verb})"));
        out_line(&format!("link: odk://open-artifact/{oa_id}"));
        out_line(&format!(
            "iterate: offdesk artifact push {} --id {oa_id}  ·  one artboard: offdesk oa write {oa_id} project/<Name>.html --file <file>",
            dir.display()
        ));
    }
    Ok(())
}

pub async fn push(client: &HubClient, opts: PushOptions) -> Result<(), CliError> {
    if let Some(dir) = opts.file.as_deref().map(Path::new).filter(|p| p.is_dir()) {
        let dir = dir.to_path_buf();
        return push_canvas(client, &dir, opts).await;
    }
    let raw = if let Some(path) = opts.file.as_deref() {
        read_file_or_stdin(path)?
    } else if !std::io::stdin().is_terminal() {
        read_stdin_string()?
    } else {
        return Err(CliError::Usage(
            "no artifact file provided: pass <FILE> or pipe content via stdin".to_string(),
        ));
    };

    let file_path = opts.file.as_deref().map(Path::new);
    if !should_use_legacy_draft(
        &raw,
        file_path,
        opts.kind,
        opts.id.as_deref(),
        opts.legacy_draft,
    ) {
        let (oa_id, title, updated, resp) = push_open_artifact_page_once(
            client,
            &raw,
            file_path,
            opts.title.as_deref(),
            opts.id.as_deref(),
            &opts.tags,
            opts.space.as_deref(),
            opts.project,
            opts.force_new,
        )
        .await?;
        if opts.json {
            out_line(&json_pretty(&json!({
                "id": oa_id,
                "artifact_type": "page",
                "title": title,
                "updated": updated,
                "link": format!("odk://open-artifact/{oa_id}"),
                "response": resp,
            }))?);
        } else {
            let verb = if updated { "updated" } else { "created" };
            out_line(&format!("artifact {oa_id} \"{title}\" (page · {verb})"));
            out_line(&format!("link: odk://open-artifact/{oa_id}"));
            let file_hint = opts.file.as_deref().unwrap_or("<file>");
            out_line(&format!(
                "iterate: offdesk artifact push {file_hint} --id {oa_id}  ·  share: offdesk artifact share {oa_id}"
            ));
        }
        return Ok(());
    }

    let present = !opts.no_open;
    let draft = push_once(
        client,
        &raw,
        file_path,
        opts.title.as_deref(),
        opts.id.as_deref(),
        opts.kind,
        &opts.tags,
        opts.space.as_deref(),
        opts.project,
        opts.force_new,
        present,
    )
    .await?;

    if opts.json {
        out_line(&json_pretty(&draft)?);
    } else {
        let sid = short_id(&draft.id);
        let state = if present { "presented" } else { "saved" };
        out_line(&format!(
            "artifact {sid} \"{}\" ({state})",
            draft_display_title(&draft, 64)
        ));
        let file_hint = opts.file.as_deref().unwrap_or("<file>");
        out_line(&format!(
            "iterate: offdesk artifact push {file_hint} --id {sid}  ·  share: offdesk artifact share {sid}"
        ));
    }
    Ok(())
}

pub async fn watch(client: &HubClient, opts: WatchOptions) -> Result<(), CliError> {
    if opts.file == "-" {
        return Err(CliError::Usage("cannot watch stdin ('-'); pass a file path".to_string()));
    }
    let path = Path::new(&opts.file);
    let initial_bytes = std::fs::read(path)
        .map_err(|e| CliError::Usage(format!("failed to read '{}': {e}", opts.file)))?;
    let initial_text = String::from_utf8(initial_bytes.clone())
        .map_err(|e| CliError::Usage(format!("'{}' is not valid UTF-8: {e}", opts.file)))?;

    let use_legacy = should_use_legacy_draft(
        &initial_text,
        Some(path),
        opts.kind,
        opts.id.as_deref(),
        opts.legacy_draft,
    );

    if !use_legacy {
        let (oa_id, title, _, _) = push_open_artifact_page_once(
            client,
            &initial_text,
            Some(path),
            opts.title.as_deref(),
            opts.id.as_deref(),
            &opts.tags,
            opts.space.as_deref(),
            opts.project,
            false,
        )
        .await?;
        let mut last_hash = content_hash(&initial_bytes);
        let interval = Duration::from_millis(opts.interval_ms.max(100));
        out_line(&format!(
            "Watching {} -> Open Artifact {oa_id} \"{title}\" (odk://open-artifact/{oa_id}, Ctrl-C to stop)",
            opts.file
        ));
        loop {
            tokio::select! {
                ctrl = tokio::signal::ctrl_c() => {
                    if let Err(e) = ctrl {
                        eprintln!("warning: ctrl-c listener error: {e}");
                    }
                    out_line(&format!("Stopped watching {}", opts.file));
                    return Ok(());
                }
                _ = tokio::time::sleep(interval) => {
                    let Ok(bytes) = std::fs::read(path) else { continue; };
                    if bytes.is_empty() { continue; }
                    let next_hash = content_hash(&bytes);
                    if next_hash == last_hash { continue; }
                    let Ok(text) = String::from_utf8(bytes) else { continue; };
                    if text.trim().is_empty() { continue; }
                    let html = wrap_page_html(&text, &title);
                    let mut writes = BTreeMap::new();
                    writes.insert("project/index.html".to_string(), html.clone());
                    match client
                        .oa_publish(&oa_id, &json!({ "writes": writes, "deletes": [], "record_history": true }))
                        .await
                    {
                        Ok(_) => {
                            last_hash = next_hash;
                            out_line(&format!("updated {oa_id} ({} B)", html.len()));
                        }
                        Err(e) => {
                            eprintln!("warning: failed to push update for {oa_id}: {e}");
                        }
                    }
                }
            }
        }
    }

    let draft = push_once(
        client,
        &initial_text,
        Some(path),
        opts.title.as_deref(),
        opts.id.as_deref(),
        opts.kind,
        &opts.tags,
        opts.space.as_deref(),
        opts.project,
        false,
        true,
    )
    .await?;

    let artifact_id = draft.id.clone();
    let sid = short_id(&artifact_id).to_string();
    let mut last_hash = content_hash(&initial_bytes);
    let interval = Duration::from_millis(opts.interval_ms.max(100));

    out_line(&format!(
        "Watching {} -> artifact {sid} \"{}\" (Ctrl-C to stop)",
        opts.file,
        draft_display_title(&draft, 64)
    ));

    loop {
        tokio::select! {
            ctrl = tokio::signal::ctrl_c() => {
                if let Err(e) = ctrl {
                    eprintln!("warning: ctrl-c listener error: {e}");
                }
                out_line(&format!("Stopped watching {}", opts.file));
                return Ok(());
            }
            _ = tokio::time::sleep(interval) => {
                // Atomic editor saves briefly replace/rename the file; retry next tick on transient errors.
                let Ok(bytes) = std::fs::read(path) else {
                    continue;
                };
                if bytes.is_empty() {
                    continue;
                }
                let next_hash = content_hash(&bytes);
                if next_hash == last_hash {
                    continue;
                }
                let Ok(text) = String::from_utf8(bytes) else {
                    continue;
                };
                if text.trim().is_empty() {
                    continue;
                }
                let prepared = prepare_artifact_content(&text, Some(path), opts.kind);
                match client
                    .patch_draft(
                        &artifact_id,
                        &PatchDraftPayload {
                            content: Some(&prepared),
                            present: Some(true),
                            ..Default::default()
                        },
                    )
                    .await
                {
                    Ok(_) => {
                        last_hash = next_hash;
                        out_line(&format!("updated {sid} ({} B)", prepared.len()));
                    }
                    Err(e) => {
                        eprintln!("warning: failed to push update for {sid}: {e}");
                    }
                }
            }
        }
    }
}

pub async fn list(client: &HubClient, opts: ListOptions) -> Result<(), CliError> {
    let space_id = match opts.space.as_deref() {
        Some(q) => Some(resolve_space_id(client, q).await?),
        None => None,
    };
    let oa_resp = client.oa_list(None, space_id.as_deref()).await.ok();
    let needle = opts.query.as_deref().map(|q| q.trim().to_ascii_lowercase());
    let oa_items: Vec<Value> = oa_resp
        .as_ref()
        .and_then(|v| v.get("artifacts"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter(|item| {
            if let Some(ref proj) = opts.project {
                let pg = item.get("project_group").and_then(Value::as_str).unwrap_or("");
                if !pg.eq_ignore_ascii_case(proj) {
                    return false;
                }
            }
            if let Some(ref q) = needle {
                if !q.is_empty() {
                    let hay = format!(
                        "{} {} {}",
                        item.get("title").and_then(Value::as_str).unwrap_or(""),
                        item.get("artifact_type").and_then(Value::as_str).unwrap_or(""),
                        item.get("excerpt").and_then(Value::as_str).unwrap_or("")
                    )
                    .to_ascii_lowercase();
                    if !hay.contains(q) {
                        return false;
                    }
                }
            }
            true
        })
        .take(opts.limit)
        .collect();

    let drafts = client
        .list_drafts_query(&ListDraftsQuery {
            project: opts.project,
            space_id,
            archived: Some("active".to_string()),
            q: opts.query,
            tags: vec!["artifact".to_string()],
            limit: Some(opts.limit),
            ..Default::default()
        })
        .await?;

    if opts.json {
        out_line(&json_pretty(&json!({
            "open_artifacts": oa_items,
            "legacy_drafts": drafts,
        }))?);
        return Ok(());
    }
    if oa_items.is_empty() && drafts.is_empty() {
        out_line("no artifacts");
        return Ok(());
    }
    for item in &oa_items {
        let id = item.get("id").and_then(Value::as_str).unwrap_or("?");
        let kind = item.get("artifact_type").and_then(Value::as_str).unwrap_or("?");
        let title = item.get("title").and_then(Value::as_str).unwrap_or("");
        out_line(&format!("{id}  [{kind}]  {title}  odk://open-artifact/{id}"));
    }
    if !drafts.is_empty() {
        let now = now_ms();
        let space_names = load_space_names(client).await;
        for d in &drafts {
            let sname = d
                .space_id
                .as_deref()
                .and_then(|id| space_names.get(id))
                .map(String::as_str);
            out_line(&format!("[legacy] {}", format_list_compact(d, sname, now)));
        }
    }
    Ok(())
}

pub async fn open(client: &HubClient, id_or_prefix: &str, json: bool) -> Result<(), CliError> {
    if id_or_prefix.trim().starts_with("oa_") {
        let oa_id = resolve_oa_id(client, id_or_prefix).await?;
        let resp = client.oa_get(&oa_id).await?;
        if json {
            out_line(&json_pretty(&resp)?);
        } else {
            let title = resp.pointer("/artifact/title").and_then(Value::as_str).unwrap_or("");
            out_line(&format!("artifact {oa_id} \"{title}\"  odk://open-artifact/{oa_id}"));
        }
        return Ok(());
    }
    let draft = resolve_draft_full(client, id_or_prefix).await?;
    let updated = client
        .patch_draft(
            &draft.id,
            &PatchDraftPayload {
                present: Some(true),
                ..Default::default()
            },
        )
        .await?;
    if json {
        out_line(&json_pretty(&updated)?);
    } else {
        out_line(&format!(
            "opened artifact {} \"{}\"",
            short_id(&updated.id),
            draft_display_title(&updated, 64)
        ));
    }
    Ok(())
}

pub async fn share_artifact(
    client: &HubClient,
    id_or_prefix: &str,
    snapshot: bool,
    expires: Option<&str>,
    json: bool,
) -> Result<(), CliError> {
    let days = expires.map(share::parse_expires).transpose()?;
    let mode = if snapshot { "snapshot" } else { "live" };
    if id_or_prefix.trim().starts_with("oa_") {
        let oa_id = resolve_oa_id(client, id_or_prefix).await?;
        return crate::commands::open_artifact::share_resolved(client, &oa_id, mode, days, json).await;
    }
    let draft = resolve_draft_full(client, id_or_prefix).await?;
    let body = share::build_create_body("draft", &draft.id, mode, None, days);
    share::create(client, &body, json).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prepare_content_handles_html_svg_mermaid_and_fences() {
        // Standalone HTML doc stays raw.
        let doc = "<!DOCTYPE html><html><body><h1>Hi</h1></body></html>";
        assert_eq!(prepare_artifact_content(doc, Some(Path::new("a.html")), ArtifactType::Auto), doc);

        // HTML fragment with .html extension or --type html gets fenced so viewer.js + ArtifactStage both render it.
        let frag = "<div><button>Go</button></div>";
        assert_eq!(
            prepare_artifact_content(frag, Some(Path::new("a.html")), ArtifactType::Auto),
            "```html\n<div><button>Go</button></div>\n```"
        );
        assert_eq!(
            prepare_artifact_content(frag, None, ArtifactType::Html),
            "```html\n<div><button>Go</button></div>\n```"
        );

        // Standalone SVG stays raw.
        let svg = "<svg viewBox=\"0 0 100 100\"><circle cx=\"50\" cy=\"50\" r=\"40\"/></svg>";
        assert_eq!(prepare_artifact_content(svg, Some(Path::new("icon.svg")), ArtifactType::Auto), svg);
        assert_eq!(prepare_artifact_content(svg, None, ArtifactType::Auto), svg);

        // Raw Mermaid gets wrapped in ```mermaid.
        let mmd = "flowchart TD\n  A --> B";
        assert_eq!(
            prepare_artifact_content(mmd, Some(Path::new("flow.mmd")), ArtifactType::Auto),
            "```mermaid\nflowchart TD\n  A --> B\n```"
        );
        assert_eq!(
            prepare_artifact_content(mmd, None, ArtifactType::Auto),
            "```mermaid\nflowchart TD\n  A --> B\n```"
        );

        // Already fenced content is untouched.
        let fenced = "```mermaid title=\"Flow\"\ngraph LR\n  A --> B\n```";
        assert_eq!(prepare_artifact_content(fenced, None, ArtifactType::Mermaid), fenced);
    }

    #[test]
    fn title_inference_and_artifact_tag() {
        assert_eq!(
            infer_artifact_title(Some("  Checkout Wireframe  "), Some(Path::new("a.html"))),
            "Checkout Wireframe"
        );
        assert_eq!(
            infer_artifact_title(None, Some(Path::new("/tmp/settings-wireframe.html"))),
            "settings-wireframe"
        );
        assert_eq!(infer_artifact_title(None, Some(Path::new("-"))), "Untitled Artifact");
        assert_eq!(infer_artifact_title(None, None), "Untitled Artifact");

        assert_eq!(ensure_artifact_tag(&[]), vec!["artifact"]);
        assert_eq!(
            ensure_artifact_tag(&["#wireframe".into(), "ux".into()]),
            vec!["artifact", "wireframe", "ux"]
        );
        // Does not duplicate existing artifact tag (case-insensitive).
        assert_eq!(
            ensure_artifact_tag(&["Artifact".into(), "ui".into()]),
            vec!["Artifact", "ui"]
        );
    }

    #[test]
    fn default_cutover_routes_html_and_svg_to_open_artifact_page_and_preserves_legacy_paths() {
        // Default HTML & SVG go to Open Artifact `page`!
        assert!(!should_use_legacy_draft(
            "<!doctype html><html><body>Hi</body></html>",
            Some(Path::new("demo.html")),
            ArtifactType::Auto,
            None,
            false
        ));
        assert!(!should_use_legacy_draft(
            "<svg viewBox=\"0 0 10 10\"></svg>",
            Some(Path::new("icon.svg")),
            ArtifactType::Auto,
            None,
            false
        ));
        // Updating an `oa_...` id stays on Open Artifact `page`.
        assert!(!should_use_legacy_draft(
            "<h1>v2</h1>",
            Some(Path::new("demo.html")),
            ArtifactType::Html,
            Some("oa_1234567890abcdef"),
            false
        ));
        // Explicit `--legacy-draft` forces legacy draft path.
        assert!(should_use_legacy_draft(
            "<!doctype html><html></html>",
            Some(Path::new("demo.html")),
            ArtifactType::Html,
            None,
            true
        ));
        // Existing legacy draft `--id` (non-`oa_`) keeps updating that legacy draft in place.
        assert!(should_use_legacy_draft(
            "<!doctype html><html></html>",
            Some(Path::new("demo.html")),
            ArtifactType::Html,
            Some("a1b2c3d4"),
            false
        ));
        // Raw Mermaid falls back to legacy draft so Markdown/Mermaid rendering stays intact.
        assert!(should_use_legacy_draft(
            "flowchart TD\n  A --> B",
            Some(Path::new("flow.mmd")),
            ArtifactType::Auto,
            None,
            false
        ));
        assert!(should_use_legacy_draft(
            "graph LR\n  A --> B",
            None,
            ArtifactType::Mermaid,
            None,
            false
        ));
    }
}
