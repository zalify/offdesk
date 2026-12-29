use std::collections::BTreeMap;
use std::io::Read;
use std::path::Path;

use serde_json::{json, Value};

use crate::client::HubClient;
use crate::commands::draft::resolve_space_id;
use crate::commands::public_page;
use crate::commands::share as share_cmd;
use crate::commands::terminal_bots::terminal_id_from_env;
use crate::commands::{json_pretty, out_line};
use crate::resolve::resolve_prefix;
use crate::CliError;

pub const OPEN_ARTIFACT_TYPE_SPECS: &[(&str, &str, &str)] = &[
    (
        "slides",
        "Presentation deck (PPT)",
        "project/deck.json + project/slides/s1.html, s2.html...",
    ),
    (
        "sheets",
        "Excel-style spreadsheet with WASM formula engine",
        "sheet/sheet.json + sheet/edits.jsonl",
    ),
    (
        "whiteboard",
        "Infinite collaborative whiteboard canvas",
        "db/board/meta.json + db/board/inks.json",
    ),
    (
        "design",
        "Multi-artboard UI design screens & prototypes",
        "project/canvas.json",
    ),
    (
        "data",
        "Interactive analytics & D3 data dashboard",
        "db/meta.json",
    ),
    (
        "page",
        "Standalone interactive HTML/CSS/JS web page",
        "project/index.html",
    ),
    (
        "design-system",
        "Reusable design tokens & UI component system",
        "project/design-system.json",
    ),
    (
        "motion",
        "Timeline-based animated video / launch film",
        "db/film/meta.json",
    ),
    (
        "docs",
        "Rich block-based document (prefer `offdesk draft` for Markdown)",
        "doc/doc.json + doc/tabs/t1.json",
    ),
];

const VALID_TYPES: [&str; 9] = [
    "slides",
    "design",
    "design-system",
    "whiteboard",
    "sheets",
    "data",
    "docs",
    "motion",
    "page",
];

pub(crate) async fn resolve_oa_id(client: &HubClient, query: &str) -> Result<String, CliError> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Err(CliError::Usage("artifact id is required".into()));
    }
    // Fast path: full id works directly without an extra listing round-trip.
    if trimmed.starts_with("oa_") && trimmed.len() >= 18 {
        return Ok(trimmed.to_string());
    }
    let resp = client.oa_list(None, None).await?;
    let ids: Vec<String> = resp
        .get("artifacts")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.get("id").and_then(Value::as_str).map(ToOwned::to_owned))
                .collect()
        })
        .unwrap_or_default();
    resolve_prefix(trimmed, &ids, |id| id.as_str()).cloned()
}

pub fn list_types(json_out: bool) {
    if json_out {
        let payload = json!({
            "types": OPEN_ARTIFACT_TYPE_SPECS
                .iter()
                .map(|(id, desc, files)| json!({ "type": id, "description": desc, "files": files }))
                .collect::<Vec<_>>(),
        });
        if let Ok(text) = json_pretty(&payload) {
            out_line(&text);
        }
        return;
    }
    out_line("Open Artifact types (`offdesk oa create --type <type> --title \"<title>\"`):");
    for (id, desc, files) in OPEN_ARTIFACT_TYPE_SPECS {
        out_line(&format!("  {id:<14} {desc}"));
        out_line(&format!("                 files: {files}"));
    }
}

fn collect_dir_files(root: &Path, dir: &Path, out: &mut BTreeMap<String, String>) -> Result<(), CliError> {
    let entries = std::fs::read_dir(dir)
        .map_err(|e| CliError::Usage(format!("cannot read {}: {e}", dir.display())))?;
    for entry in entries {
        let entry = entry.map_err(|e| CliError::Usage(e.to_string()))?;
        let path = entry.path();
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if name_str.starts_with('.') || name_str == "node_modules" {
            continue;
        }
        if path.is_dir() {
            collect_dir_files(root, &path, out)?;
        } else if path.is_file() {
            let rel = path
                .strip_prefix(root)
                .map_err(|e| CliError::Usage(e.to_string()))?
                .to_string_lossy()
                .replace('\\', "/");
            if let Ok(text) = std::fs::read_to_string(&path) {
                out.insert(rel, text);
            }
        }
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub async fn create(
    client: &HubClient,
    artifact_type: &str,
    title: &str,
    space: Option<&str>,
    tags: &[String],
    project: Option<&str>,
    dir: Option<&str>,
    json_out: bool,
) -> Result<(), CliError> {
    if !VALID_TYPES.contains(&artifact_type) {
        return Err(CliError::Usage(format!(
            "unsupported type '{artifact_type}'; expected one of: {}",
            VALID_TYPES.join(", ")
        )));
    }
    let space_id = match space {
        Some(s) => Some(resolve_space_id(client, s).await?),
        None => None,
    };
    let terminal_id = terminal_id_from_env();
    let mut files_map: Option<BTreeMap<String, String>> = None;
    if let Some(d) = dir {
        let root = Path::new(d);
        let mut map = BTreeMap::new();
        collect_dir_files(root, root, &mut map)?;
        files_map = Some(map);
    }
    let mut payload = json!({
        "artifact_type": artifact_type,
        "title": title,
        "space_id": space_id,
        "terminal_id": terminal_id,
        "tags": tags,
        "project_group": project.unwrap_or(""),
    });
    if let Some(files) = files_map {
        payload["files"] = json!(files);
    }
    let resp = client.oa_create(&payload).await?;
    if json_out {
        out_line(&json_pretty(&resp)?);
        return Ok(());
    }
    let id = resp
        .pointer("/artifact/id")
        .and_then(Value::as_str)
        .unwrap_or("?");
    out_line(&format!(
        "Created Open Artifact ({artifact_type}): {title}\n  id:   {id}\n  link: odk://open-artifact/{id}"
    ));
    Ok(())
}

pub async fn list(
    client: &HubClient,
    artifact_type: Option<&str>,
    space: Option<&str>,
    json_out: bool,
) -> Result<(), CliError> {
    let space_id = match space {
        Some(s) => Some(resolve_space_id(client, s).await?),
        None => None,
    };
    let resp = client.oa_list(artifact_type, space_id.as_deref()).await?;
    if json_out {
        out_line(&json_pretty(&resp)?);
        return Ok(());
    }
    let items = resp
        .get("artifacts")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if items.is_empty() {
        out_line("No Open Artifacts yet.");
        return Ok(());
    }
    for item in items {
        let id = item.get("id").and_then(Value::as_str).unwrap_or("?");
        let kind = item
            .get("artifact_type")
            .and_then(Value::as_str)
            .unwrap_or("?");
        let title = item.get("title").and_then(Value::as_str).unwrap_or("");
        out_line(&format!("{id}  [{kind}]  {title}  odk://open-artifact/{id}"));
    }
    Ok(())
}

pub async fn show(client: &HubClient, id_query: &str, json_out: bool) -> Result<(), CliError> {
    let id = resolve_oa_id(client, id_query).await?;
    let resp = client.oa_get(&id).await?;
    if json_out {
        out_line(&json_pretty(&resp)?);
        return Ok(());
    }
    let art = resp.get("artifact").unwrap_or(&Value::Null);
    let kind = art.get("artifact_type").and_then(Value::as_str).unwrap_or("?");
    let title = art.get("title").and_then(Value::as_str).unwrap_or("");
    out_line(&format!("{title} [{kind}]"));
    out_line(&format!("  id:   {id}"));
    out_line(&format!("  link: odk://open-artifact/{id}"));
    let files = resp
        .get("files")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if files.is_empty() {
        out_line("  files: (none)");
    } else {
        out_line("  files:");
        for f in files {
            let p = f.get("path").and_then(Value::as_str).unwrap_or("?");
            let size = f.get("size").and_then(Value::as_u64).unwrap_or(0);
            out_line(&format!("    {p} ({size} bytes)"));
        }
    }
    Ok(())
}

pub async fn rename(
    client: &HubClient,
    id_query: &str,
    title: &str,
    json_out: bool,
) -> Result<(), CliError> {
    let id = resolve_oa_id(client, id_query).await?;
    let resp = client.oa_patch(&id, &json!({ "title": title })).await?;
    if json_out {
        out_line(&json_pretty(&resp)?);
        return Ok(());
    }
    out_line(&format!("Renamed {id} -> {title} (odk://open-artifact/{id})"));
    Ok(())
}

pub async fn remove(client: &HubClient, id_query: &str) -> Result<(), CliError> {
    let id = resolve_oa_id(client, id_query).await?;
    let _ = client.oa_delete(&id).await?;
    out_line(&format!("Deleted Open Artifact {id}"));
    Ok(())
}

pub async fn push_dir(
    client: &HubClient,
    id_query: &str,
    dir: &str,
    note: Option<&str>,
    json_out: bool,
) -> Result<(), CliError> {
    let id = resolve_oa_id(client, id_query).await?;
    let root = Path::new(dir);
    let mut writes = BTreeMap::new();
    collect_dir_files(root, root, &mut writes)?;
    let body = json!({
        "writes": writes,
        "deletes": [],
        "note": note,
        "record_history": true,
    });
    let resp = client.oa_publish(&id, &body).await?;
    if json_out {
        out_line(&json_pretty(&resp)?);
        return Ok(());
    }
    out_line(&format!(
        "Pushed {} file(s) to Open Artifact {id} (odk://open-artifact/{id})",
        writes.len()
    ));
    Ok(())
}

pub async fn pull_dir(client: &HubClient, id_query: &str, dir: &str) -> Result<(), CliError> {
    let id = resolve_oa_id(client, id_query).await?;
    let resp = client.oa_get(&id).await?;
    let files = resp
        .get("files")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let root = Path::new(dir);
    std::fs::create_dir_all(root)
        .map_err(|e| CliError::Usage(format!("cannot create {}: {e}", root.display())))?;
    let mut count = 0usize;
    for f in files {
        let Some(rel) = f.get("path").and_then(Value::as_str) else {
            continue;
        };
        let bytes = client.oa_read_file(&id, rel).await?;
        let target = root.join(rel);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| CliError::Usage(format!("cannot create {}: {e}", parent.display())))?;
        }
        std::fs::write(&target, &bytes)
            .map_err(|e| CliError::Usage(format!("cannot write {}: {e}", target.display())))?;
        count += 1;
    }
    out_line(&format!("Pulled {count} file(s) into {}", root.display()));
    Ok(())
}

pub async fn write_single(
    client: &HubClient,
    id_query: &str,
    rel_path: &str,
    file: Option<&str>,
    content: Option<&str>,
) -> Result<(), CliError> {
    let id = resolve_oa_id(client, id_query).await?;
    let text = if let Some(c) = content {
        c.to_string()
    } else if let Some(f) = file {
        std::fs::read_to_string(f)
            .map_err(|e| CliError::Usage(format!("cannot read {f}: {e}")))?
    } else {
        let mut buf = String::new();
        std::io::stdin()
            .read_to_string(&mut buf)
            .map_err(|e| CliError::Usage(format!("failed to read stdin: {e}")))?;
        if buf.is_empty() {
            return Err(CliError::Usage(
                "provide --file <path>, --content <text>, or pipe content on stdin".into(),
            ));
        }
        buf
    };
    let mut writes = BTreeMap::new();
    writes.insert(rel_path.to_string(), text);
    let _ = client
        .oa_publish(
            &id,
            &json!({ "writes": writes, "deletes": [], "record_history": true }),
        )
        .await?;
    out_line(&format!("Updated {rel_path} on {id} (odk://open-artifact/{id})"));
    Ok(())
}

pub async fn read_single(client: &HubClient, id_query: &str, rel_path: &str) -> Result<(), CliError> {
    let id = resolve_oa_id(client, id_query).await?;
    let bytes = client.oa_read_file(&id, rel_path).await?;
    let text = String::from_utf8_lossy(&bytes);
    out_line(&text);
    Ok(())
}

pub async fn comments(client: &HubClient, id_query: &str, json_out: bool) -> Result<(), CliError> {
    let id = resolve_oa_id(client, id_query).await?;
    let resp = client.oa_comments(&id).await?;
    if json_out {
        out_line(&json_pretty(&resp)?);
        return Ok(());
    }
    let threads = resp
        .get("threads")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if threads.is_empty() {
        out_line("No comments.");
        return Ok(());
    }
    for t in threads {
        let tid = t.get("id").and_then(Value::as_str).unwrap_or("?");
        let resolved = t.get("resolved").and_then(Value::as_bool).unwrap_or(false);
        let status = if resolved { "resolved" } else { "open" };
        out_line(&format!("[{status}] {tid}"));
        for m in t
            .get("messages")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let name = m.get("name").and_then(Value::as_str).unwrap_or("User");
            let text = m.get("text").and_then(Value::as_str).unwrap_or("");
            out_line(&format!("  {name}: {text}"));
        }
    }
    Ok(())
}

/// Fetch the official Open Artifacts authoring guide (`SKILL.md` or a specific `reference/<file>`)
/// from the Hub so any Bot on any machine can author valid `slides`, `sheets`, `design`,
/// `whiteboard`, `data`, `docs`, `motion`, or `page` artifacts without guessing schemas.
pub async fn guide(
    client: &HubClient,
    artifact_type: Option<&str>,
    reference: Option<&str>,
    list_refs: bool,
    json_out: bool,
) -> Result<(), CliError> {
    let Some(kind) = artifact_type.map(str::trim).filter(|s| !s.is_empty()) else {
        let resp = client.oa_guides_list().await?;
        if json_out {
            out_line(&json_pretty(&resp)?);
            return Ok(());
        }
        let guides = resp
            .get("guides")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        if guides.is_empty() {
            out_line("No Open Artifact guides available on this Hub.");
            return Ok(());
        }
        out_line("Available Open Artifact guides (`offdesk oa guide <type> [--ref <file>]`):");
        for g in guides {
            let t = g.get("type").and_then(Value::as_str).unwrap_or("?");
            let refs: Vec<&str> = g
                .get("references")
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_str).collect())
                .unwrap_or_default();
            out_line(&format!("  {t:<14} ({} reference files)", refs.len()));
        }
        return Ok(());
    };

    if !VALID_TYPES.contains(&kind) {
        return Err(CliError::Usage(format!(
            "unsupported type '{kind}'; expected one of: {}",
            VALID_TYPES.join(", ")
        )));
    }
    let resp = client.oa_guide(kind, reference).await?;
    if json_out {
        out_line(&json_pretty(&resp)?);
        return Ok(());
    }
    if list_refs {
        let refs: Vec<&str> = resp
            .get("references")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_str).collect())
            .unwrap_or_default();
        if refs.is_empty() {
            out_line(&format!("No reference files for '{kind}'."));
        } else {
            out_line(&format!("Reference files for '{kind}' (`offdesk oa guide {kind} --ref <file>`):"));
            for r in refs {
                out_line(&format!("  {r}"));
            }
        }
        return Ok(());
    }
    let content = resp.get("content").and_then(Value::as_str).unwrap_or("");
    out_line(content);
    if reference.is_none() {
        let refs: Vec<&str> = resp
            .get("references")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_str).collect())
            .unwrap_or_default();
        if !refs.is_empty() {
            out_line(&format!(
                "\n---\nReference docs (`offdesk oa guide {kind} --ref <name>`): {}",
                refs.join(", ")
            ));
        }
    }
    Ok(())
}

pub(crate) fn wrap_page_html(raw: &str, title: &str) -> String {
    let trimmed = raw.trim();
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("<!doctype html") || lower.starts_with("<html") {
        return raw.to_string();
    }
    let esc_title = title
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    if lower.starts_with("<svg") && lower.ends_with("</svg>") {
        return format!(
            "<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n<title>{esc_title}</title>\n<style>html,body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#fafaf9;padding:24px;box-sizing:border-box;}}svg{{max-width:100%;height:auto;}}</style>\n</head>\n<body>\n{trimmed}\n</body>\n</html>\n"
        );
    }
    format!(
        "<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n<title>{esc_title}</title>\n</head>\n<body>\n{trimmed}\n</body>\n</html>\n"
    )
}

/// 1-command ergonomic push of a standalone HTML/SVG file (or stdin) into an Open Artifact `page`.
/// Reuses an existing `page` with the same title in the target Space unless `--new` is passed,
/// or updates `--id` in place.
#[allow(clippy::too_many_arguments)]
pub async fn push_page(
    client: &HubClient,
    file: Option<&str>,
    title: Option<&str>,
    id_override: Option<&str>,
    space: Option<&str>,
    tags: &[String],
    project: Option<&str>,
    force_new: bool,
    json_out: bool,
) -> Result<(), CliError> {
    let raw_content = if let Some(f) = file.filter(|p| *p != "-") {
        std::fs::read_to_string(f)
            .map_err(|e| CliError::Usage(format!("cannot read {f}: {e}")))?
    } else {
        let mut buf = String::new();
        std::io::stdin()
            .read_to_string(&mut buf)
            .map_err(|e| CliError::Usage(format!("failed to read stdin: {e}")))?;
        buf
    };
    if raw_content.trim().is_empty() {
        return Err(CliError::Usage("page content cannot be empty".into()));
    }

    let resolved_title = title
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
        .or_else(|| {
            file.filter(|p| *p != "-")
                .and_then(|p| Path::new(p).file_stem())
                .and_then(|s| s.to_str())
                .map(ToOwned::to_owned)
        })
        .unwrap_or_else(|| "Interactive Page".to_string());

    let html = wrap_page_html(&raw_content, &resolved_title);
    let space_id = match space {
        Some(s) => Some(resolve_space_id(client, s).await?),
        None => None,
    };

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
        if title.is_some() || !tags.is_empty() || project.is_some() {
            let mut patch = serde_json::Map::new();
            if let Some(t) = title.map(str::trim).filter(|s| !s.is_empty()) {
                patch.insert("title".into(), json!(t));
            }
            if !tags.is_empty() {
                patch.insert("tags".into(), json!(tags));
            }
            if let Some(pg) = project {
                patch.insert("project_group".into(), json!(pg));
            }
            let _ = client.oa_patch(&existing_id, &Value::Object(patch)).await;
        }
        if json_out {
            out_line(&json_pretty(&json!({
                "id": existing_id,
                "updated": true,
                "link": format!("odk://open-artifact/{existing_id}"),
                "publish": pub_resp,
            }))?);
            return Ok(());
        }
        out_line(&format!(
            "Updated Open Artifact (page): {resolved_title}\n  id:   {existing_id}\n  link: odk://open-artifact/{existing_id}"
        ));
        return Ok(());
    }

    let mut files = BTreeMap::new();
    files.insert("project/index.html".to_string(), html);
    let payload = json!({
        "artifact_type": "page",
        "title": resolved_title,
        "space_id": space_id,
        "terminal_id": terminal_id_from_env(),
        "tags": tags,
        "project_group": project.unwrap_or(""),
        "files": files,
    });
    let resp = client.oa_create(&payload).await?;
    if json_out {
        out_line(&json_pretty(&resp)?);
        return Ok(());
    }
    let id = resp
        .pointer("/artifact/id")
        .and_then(Value::as_str)
        .unwrap_or("?");
    out_line(&format!(
        "Created Open Artifact (page): {resolved_title}\n  id:   {id}\n  link: odk://open-artifact/{id}"
    ));
    Ok(())
}

pub async fn share(
    client: &HubClient,
    id_query: &str,
    mode: &str,
    expires: Option<&str>,
    json_out: bool,
) -> Result<(), CliError> {
    if mode != "snapshot" && mode != "live" {
        return Err(CliError::Usage(format!(
            "invalid --mode '{mode}' (expected 'snapshot' or 'live')"
        )));
    }
    let expires_days = match expires {
        Some(raw) => Some(share_cmd::parse_expires(raw)?),
        None => None,
    };
    let id = resolve_oa_id(client, id_query).await?;
    share_resolved(client, &id, mode, expires_days, json_out).await
}

/// A page goes to Offdesk Cloud when there is a key for it: the Hub's own link usually
/// opens only on this computer. Everything else, and a page without a key, gets the Hub's.
pub(crate) async fn share_resolved(
    client: &HubClient,
    id: &str,
    mode: &str,
    expires_days: Option<u32>,
    json_out: bool,
) -> Result<(), CliError> {
    let resp = client.oa_get(id).await?;
    let field = |key: &str| {
        resp.pointer(&format!("/artifact/{key}"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string()
    };
    let artifact_type = field("artifact_type");
    if artifact_type == "page" {
        if let Some(cloud) = public_page::cloud_client() {
            return public_page::share(client, &cloud, id, &field("title"), expires_days, json_out).await;
        }
    }
    let body = share_cmd::build_create_body("open_artifact", id, mode, None, expires_days);
    share_cmd::create_as(client, &body, Some(&artifact_type), json_out).await
}

pub async fn shares(
    client: &HubClient,
    id_query: Option<&str>,
    json_out: bool,
) -> Result<(), CliError> {
    let target_id = match id_query {
        Some(q) => Some(resolve_oa_id(client, q).await?),
        None => None,
    };
    // Its page on Cloud first: the Hub knows nothing of it
    let on_cloud = match target_id.as_deref() {
        Some(id) => public_page::shared(id).await,
        None => None,
    };
    let Some(page) = on_cloud else {
        return share_cmd::list(client, "open_artifact", target_id.as_deref(), json_out).await;
    };
    if json_out {
        let mut all = vec![page];
        let hub = client.shares_list(target_id.as_deref()).await?;
        all.extend(
            hub.as_array()
                .cloned()
                .unwrap_or_default()
                .into_iter()
                .filter(|s| s.get("kind").and_then(Value::as_str) == Some("open_artifact")),
        );
        out_line(&json_pretty(&Value::Array(all))?);
        return Ok(());
    }
    out_line(&format!(
        "{}  page on Offdesk Cloud  {}",
        page.get("url").and_then(Value::as_str).unwrap_or(""),
        share_cmd::expiry_text(page.get("expires_at").and_then(Value::as_i64), share_cmd::now_ms())
    ));
    let hub = client.shares_list(target_id.as_deref()).await?;
    if hub.as_array().is_some_and(|shares| !shares.is_empty()) {
        share_cmd::list(client, "open_artifact", target_id.as_deref(), false).await?;
    }
    Ok(())
}

pub async fn unshare(client: &HubClient, query: &str, json_out: bool) -> Result<(), CliError> {
    // An artifact's page on Cloud goes too; a share id names only a link of the Hub's
    let on_cloud = match resolve_oa_id(client, query).await {
        Ok(id) => public_page::unshare(&id).await?,
        Err(_) => None,
    };
    if let Some(page) = &on_cloud {
        if json_out {
            out_line(&json_pretty(page)?);
        } else {
            out_line(&format!(
                "turned off the page on Offdesk Cloud \"{}\" ({})",
                page.get("target_title").and_then(Value::as_str).unwrap_or(""),
                page.get("url").and_then(Value::as_str).unwrap_or("")
            ));
        }
    }
    let hub = unshare_hub(client, query, json_out).await;
    match hub {
        // Nothing of the Hub's to revoke is fine when the page on Cloud was
        Err(CliError::Usage(_)) if on_cloud.is_some() => Ok(()),
        other => other,
    }
}

async fn unshare_hub(client: &HubClient, query: &str, json_out: bool) -> Result<(), CliError> {
    share_cmd::unshare(client, "open_artifact", query, json_out, || async {
        let id = resolve_oa_id(client, query).await?;
        let resp = client.oa_get(&id).await?;
        let title = resp
            .pointer("/artifact/title")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        Ok((id, title))
    })
    .await
}
