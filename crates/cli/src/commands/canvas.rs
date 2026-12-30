//! A design canvas from a folder of screens: `offdesk artifact push <folder>`.
//!
//! Each `.html` file in the folder is one artboard, a plain self-contained page. The
//! folder's `canvas.json` may say where each goes (`boards`: `x`, `y`, `w`, `h`, `title`),
//! in which order (`order`) and what is written beside them (`notes`); an artboard it
//! leaves out is put in a row after the others, at the size its
//! `<meta name="canvas-size" content="390x844">` gives, or 1280x800.
//!
//! The result is the files of a `design` Open Artifact, with nothing in it that needs
//! the Design editor: the app shows such a canvas by itself.

use std::collections::BTreeMap;
use std::path::Path;

use serde_json::{json, Map, Value};

use crate::CliError;

const DEFAULT_SIZE: (f64, f64) = (1280.0, 800.0);
const GAP: f64 = 80.0;

fn is_board(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    !name.starts_with('.') && (lower.ends_with(".html") || lower.ends_with(".htm"))
}

/// The size an artboard asks for in `<meta name="canvas-size" content="WxH">`.
fn meta_size(html: &str) -> Option<(f64, f64)> {
    let lower = html.to_ascii_lowercase();
    let at = lower.find("name=\"canvas-size\"")?;
    let tag_start = lower[..at].rfind('<')?;
    let tag_end = at + lower[at..].find('>')?;
    let tag = &lower[tag_start..tag_end];
    let content = tag.split("content=\"").nth(1)?.split('"').next()?;
    let (w, h) = content.split_once('x')?;
    let (w, h) = (w.trim().parse::<f64>().ok()?, h.trim().parse::<f64>().ok()?);
    ((40.0..=8000.0).contains(&w) && (40.0..=8000.0).contains(&h)).then_some((w, h))
}

fn number(entry: Option<&Value>, key: &str) -> Option<f64> {
    entry?.get(key)?.as_f64().filter(|n| n.is_finite())
}

/// The canvas's files, by their path in the artifact.
pub fn build_canvas_files(title: &str, dir: &Path) -> Result<BTreeMap<String, String>, CliError> {
    let entries = std::fs::read_dir(dir)
        .map_err(|e| CliError::Usage(format!("cannot read {}: {e}", dir.display())))?;
    let mut boards: BTreeMap<String, String> = BTreeMap::new();
    for entry in entries.flatten() {
        let Some(name) = entry.file_name().to_str().map(ToOwned::to_owned) else {
            continue;
        };
        if !entry.path().is_file() || !is_board(&name) {
            continue;
        }
        if name.to_ascii_lowercase().contains(".dc.") {
            return Err(CliError::Usage(format!(
                "{name} is a Design Component, which needs the Design editor: write each artboard as a plain .html page"
            )));
        }
        let html = std::fs::read_to_string(entry.path())
            .map_err(|e| CliError::Usage(format!("cannot read {name}: {e}")))?;
        boards.insert(name, html);
    }
    if boards.is_empty() {
        return Err(CliError::Usage(format!(
            "no .html artboards in {}: put one .html file per screen in the folder",
            dir.display()
        )));
    }

    let index_path = dir.join("canvas.json");
    let given: Value = if index_path.is_file() {
        let text = std::fs::read_to_string(&index_path)
            .map_err(|e| CliError::Usage(format!("cannot read canvas.json: {e}")))?;
        serde_json::from_str(&text)
            .map_err(|e| CliError::Usage(format!("canvas.json is not valid JSON: {e}")))?
    } else {
        json!({})
    };
    let given_boards = given.get("boards").and_then(Value::as_object);

    let mut order: Vec<String> = given
        .get("order")
        .and_then(Value::as_array)
        .map(|names| {
            names
                .iter()
                .filter_map(Value::as_str)
                .filter(|name| boards.contains_key(*name))
                .map(ToOwned::to_owned)
                .collect()
        })
        .unwrap_or_default();
    order.dedup();
    for name in boards.keys() {
        if !order.contains(name) {
            order.push(name.clone());
        }
    }

    // Those the index places stay there; the rest follow in a row
    let mut placed: Map<String, Value> = Map::new();
    let mut right = 0.0_f64;
    let mut any_placed = false;
    for name in &order {
        let entry = given_boards.and_then(|b| b.get(name));
        if let (Some(x), Some(y)) = (number(entry, "x"), number(entry, "y")) {
            let (dw, dh) = meta_size(&boards[name]).unwrap_or(DEFAULT_SIZE);
            let w = number(entry, "w").unwrap_or(dw);
            let h = number(entry, "h").unwrap_or(dh);
            right = right.max(x + w);
            any_placed = true;
            placed.insert(name.clone(), json!({ "x": x, "y": y, "w": w, "h": h }));
        }
    }
    let mut cursor = if any_placed { right + GAP } else { 0.0 };
    for name in &order {
        let entry = given_boards.and_then(|b| b.get(name));
        if !placed.contains_key(name) {
            let (dw, dh) = meta_size(&boards[name]).unwrap_or(DEFAULT_SIZE);
            let w = number(entry, "w").unwrap_or(dw);
            let h = number(entry, "h").unwrap_or(dh);
            placed.insert(name.clone(), json!({ "x": cursor, "y": 0.0, "w": w, "h": h }));
            cursor += w + GAP;
        }
        if let Some(board_title) = entry
            .and_then(|e| e.get("title"))
            .and_then(Value::as_str)
            .filter(|t| !t.trim().is_empty())
        {
            placed[name]["title"] = json!(board_title);
        }
    }

    let index = json!({
        "v": 2,
        "title": title,
        "launch": { "view": "canvas" },
        "pages": [],
        "boards": placed,
        "order": order,
        "notes": given.get("notes").filter(|n| n.is_object()).cloned().unwrap_or_else(|| json!({})),
        "designSystems": [],
    });
    let mut files = BTreeMap::new();
    files.insert(
        "project/canvas.json".to_string(),
        format!("{}\n", serde_json::to_string_pretty(&index).unwrap_or_default()),
    );
    for (name, html) in boards {
        files.insert(format!("project/{name}"), html);
    }
    Ok(files)
}

/// Whether a canvas has an artboard only the Design editor can show (a `.dc.html` outside
/// its design system): a folder is never pushed over such a canvas.
pub fn has_design_components(existing: &[String]) -> bool {
    existing.iter().any(|path| {
        path.strip_prefix("project/").is_some_and(|name| {
            !name.starts_with("ds/") && name.to_ascii_lowercase().contains(".dc.htm")
        })
    })
}

/// Artboards the canvas had that the folder no longer has: they go when it is pushed again.
pub fn removed_boards(existing: &[String], files: &BTreeMap<String, String>) -> Vec<String> {
    existing
        .iter()
        .filter(|path| {
            path.strip_prefix("project/")
                .is_some_and(|name| !name.contains('/') && is_board(name))
                && !files.contains_key(*path)
        })
        .cloned()
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Folder(std::path::PathBuf);
    impl Folder {
        fn path(&self) -> &Path {
            &self.0
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn folder(files: &[(&str, &str)]) -> Folder {
        let dir = std::env::temp_dir().join(format!("offdesk-canvas-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        for (name, body) in files {
            std::fs::write(dir.join(name), body).unwrap();
        }
        Folder(dir)
    }

    fn index(files: &BTreeMap<String, String>) -> Value {
        serde_json::from_str(&files["project/canvas.json"]).unwrap()
    }

    #[test]
    fn screens_without_an_index_go_in_a_row_at_their_own_size() {
        let dir = folder(&[
            ("Desktop.html", "<html><body>d</body></html>"),
            ("Phone.html", "<head><meta name=\"canvas-size\" content=\"390x844\"></head>"),
            ("notes.txt", "not a screen"),
        ]);
        let files = build_canvas_files("Vault", dir.path()).unwrap();
        assert_eq!(
            files.keys().collect::<Vec<_>>(),
            ["project/Desktop.html", "project/Phone.html", "project/canvas.json"]
        );
        let idx = index(&files);
        assert_eq!(idx["title"], "Vault");
        assert_eq!(idx["order"], json!(["Desktop.html", "Phone.html"]));
        assert_eq!(idx["boards"]["Desktop.html"], json!({ "x": 0.0, "y": 0.0, "w": 1280.0, "h": 800.0 }));
        assert_eq!(idx["boards"]["Phone.html"], json!({ "x": 1360.0, "y": 0.0, "w": 390.0, "h": 844.0 }));
    }

    #[test]
    fn the_index_places_orders_and_names_boards_and_the_rest_follow() {
        let dir = folder(&[
            ("A.html", "a"),
            ("B.html", "b"),
            ("C.html", "c"),
            (
                "canvas.json",
                r#"{"boards":{"B.html":{"x":100,"y":50,"w":400,"h":300,"title":"手机"},"C.html":{"w":200,"h":100},"Gone.html":{"x":0,"y":0}},
                    "order":["C.html","Gone.html","B.html"],"notes":{"n1":{"x":0,"y":-60,"text":"三端"}}}"#,
            ),
        ]);
        let idx = index(&build_canvas_files("T", dir.path()).unwrap());
        assert_eq!(idx["order"], json!(["C.html", "B.html", "A.html"]));
        assert_eq!(idx["boards"]["B.html"], json!({ "x": 100.0, "y": 50.0, "w": 400.0, "h": 300.0, "title": "手机" }));
        // After the placed one's right edge (500) and a gap
        assert_eq!(idx["boards"]["C.html"], json!({ "x": 580.0, "y": 0.0, "w": 200.0, "h": 100.0 }));
        assert_eq!(idx["boards"]["A.html"]["x"], json!(860.0));
        assert!(idx["boards"].get("Gone.html").is_none());
        assert_eq!(idx["notes"]["n1"]["text"], "三端");
    }

    #[test]
    fn an_empty_folder_and_a_design_component_are_refused() {
        let empty = folder(&[("readme.md", "x")]);
        assert!(build_canvas_files("T", empty.path()).is_err());
        let dc = folder(&[("Main.dc.html", "<x-dc></x-dc>")]);
        let err = format!("{:?}", build_canvas_files("T", dc.path()).unwrap_err());
        assert!(err.contains("plain .html"), "{err}");
    }

    #[test]
    fn a_screen_taken_out_of_the_folder_leaves_the_canvas() {
        let dir = folder(&[("A.html", "a")]);
        let files = build_canvas_files("T", dir.path()).unwrap();
        let existing = vec![
            "project/canvas.json".to_string(),
            "project/A.html".to_string(),
            "project/Old.html".to_string(),
            "project/ds/kit/Button.html".to_string(),
        ];
        assert_eq!(removed_boards(&existing, &files), ["project/Old.html"]);
        assert!(!has_design_components(&existing));
    }

    #[test]
    fn a_canvas_made_in_the_design_editor_is_told_apart() {
        let paths = |all: &[&str]| all.iter().map(|p| p.to_string()).collect::<Vec<_>>();
        assert!(has_design_components(&paths(&["project/canvas.json", "project/Main.dc.html"])));
        assert!(has_design_components(&paths(&["project/parts/Card.DC.html"])));
        assert!(!has_design_components(&paths(&["project/A.html", "project/ds/kit/Button.dc.html"])));
    }
}
