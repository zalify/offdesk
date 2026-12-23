use std::collections::BTreeMap;
use std::io::Read;
use std::path::Path;

use serde_json::{json, Value};

use crate::client::HubClient;
use crate::commands::draft::resolve_space_id;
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

async fn resolve_oa_id(client: &HubClient, query: &str) -> Result<String, CliError> {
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

pub async fn create(
    client: &HubClient,
    artifact_type: &str,
    title: &str,
    space: Option<&str>,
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
