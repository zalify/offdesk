//! Per-Bot independent skills discovery and workspace sync (`BOT_SKILLS_CAPABILITY`).
//!
//! - `list_machine_skills`: discovers installed skill folders containing `SKILL.md`
//!   under `~/.agents/skills`, `~/.claude/skills`, and `~/.gemini/skills`, parsing YAML
//!   frontmatter `name` and `description` cleanly (deduped by skill name).
//! - `sync_bot_skills`: safely materializes a Bot's enabled skills into
//!   `<cwd>/.claude/skills/<name>` and `<cwd>/.agents/skills/<name>` via symlinks
//!   (Unix) or directory copy fallback, recording ONLY Offdesk-managed entries in
//!   `<cwd>/.offdesk-managed-skills.json`. User-authored skill folders outside the
//!   manifest are never overwritten or deleted.

use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use offdesk_protocol::{is_safe_skill_name, BotSkillSyncEntry, MachineSkillInfo};
use serde::{Deserialize, Serialize};

pub const MANIFEST_FILENAME: &str = ".offdesk-managed-skills.json";
const TARGET_SKILL_DIRS: [&str; 2] = [".claude/skills", ".agents/skills"];
const MAX_SKILL_MD_BYTES: u64 = 128 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ParsedSkillFrontmatter {
    pub name: Option<String>,
    pub description: Option<String>,
}

/// Parse YAML frontmatter (`name` and `description`) from a `SKILL.md` file.
/// Supports quoted/unquoted single-line values as well as YAML block scalars (`>`, `>-`, `|`, `|-`).
pub fn parse_skill_frontmatter(content: &str) -> ParsedSkillFrontmatter {
    let trimmed = content.strip_prefix('\u{feff}').unwrap_or(content);
    let lines: Vec<&str> = trimmed.lines().collect();
    if lines.first().map(|l| l.trim()) != Some("---") {
        return ParsedSkillFrontmatter::default();
    }

    let mut end_idx = None;
    for (idx, line) in lines.iter().enumerate().skip(1) {
        let t = line.trim();
        if t == "---" || t == "..." {
            end_idx = Some(idx);
            break;
        }
    }
    let Some(end_idx) = end_idx else {
        return ParsedSkillFrontmatter::default();
    };

    let fm_lines = &lines[1..end_idx];
    let mut parsed = ParsedSkillFrontmatter::default();
    let mut i = 0;
    while i < fm_lines.len() {
        let raw = fm_lines[i];
        let trimmed_start = raw.trim_start();
        if trimmed_start.is_empty() || trimmed_start.starts_with('#') {
            i += 1;
            continue;
        }
        // Only inspect top-level keys (column 0).
        if raw.starts_with(' ') || raw.starts_with('\t') {
            i += 1;
            continue;
        }
        let Some((key_raw, val_raw)) = raw.split_once(':') else {
            i += 1;
            continue;
        };
        let key = key_raw.trim();
        let val_trimmed = val_raw.trim();

        let (value, next_i) = if matches!(
            val_trimmed,
            ">" | ">-" | ">+" | "|" | "|-" | "|+"
        ) {
            let folded = val_trimmed.starts_with('>');
            let mut block_lines: Vec<String> = Vec::new();
            let mut block_indent: Option<usize> = None;
            let mut j = i + 1;
            while j < fm_lines.len() {
                let candidate = fm_lines[j];
                if candidate.trim().is_empty() {
                    block_lines.push(String::new());
                    j += 1;
                    continue;
                }
                let indent = candidate.len() - candidate.trim_start_matches([' ', '\t']).len();
                if indent == 0 {
                    break;
                }
                let base_indent = *block_indent.get_or_insert(indent);
                let stripped = if indent >= base_indent {
                    &candidate[base_indent..]
                } else {
                    candidate.trim_start()
                };
                block_lines.push(stripped.trim_end().to_string());
                j += 1;
            }
            while block_lines.last().is_some_and(|l| l.is_empty()) {
                block_lines.pop();
            }
            let joined = if folded {
                fold_yaml_lines(&block_lines)
            } else {
                block_lines.join("\n")
            };
            (joined, j)
        } else {
            (unquote_yaml_scalar(val_trimmed), i + 1)
        };

        match key {
            "name" if !value.is_empty() => parsed.name = Some(value),
            "description" if !value.is_empty() => parsed.description = Some(value),
            _ => {}
        }
        i = next_i;
    }

    parsed
}

fn fold_yaml_lines(lines: &[String]) -> String {
    let mut out = String::new();
    let mut prev_blank = false;
    for (idx, line) in lines.iter().enumerate() {
        if line.is_empty() {
            if !out.is_empty() {
                out.push('\n');
            }
            prev_blank = true;
        } else {
            if idx > 0 && !out.is_empty() && !prev_blank {
                out.push(' ');
            }
            out.push_str(line.trim());
            prev_blank = false;
        }
    }
    out.trim().to_string()
}

fn unquote_yaml_scalar(raw: &str) -> String {
    let s = raw.trim();
    if s.len() >= 2 && s.starts_with('"') && s.ends_with('"') {
        let inner = &s[1..s.len() - 1];
        let mut out = String::with_capacity(inner.len());
        let mut chars = inner.chars();
        while let Some(c) = chars.next() {
            if c == '\\' {
                match chars.next() {
                    Some('n') => out.push('\n'),
                    Some('r') => out.push('\r'),
                    Some('t') => out.push('\t'),
                    Some('"') => out.push('"'),
                    Some('\\') => out.push('\\'),
                    Some(other) => {
                        out.push('\\');
                        out.push(other);
                    }
                    None => out.push('\\'),
                }
            } else {
                out.push(c);
            }
        }
        out.trim().to_string()
    } else if s.len() >= 2 && s.starts_with('\'') && s.ends_with('\'') {
        s[1..s.len() - 1].replace("''", "'").trim().to_string()
    } else {
        s.to_string()
    }
}

/// Discover installed skills on this machine from `~/.agents/skills`, `~/.claude/skills`,
/// and `~/.gemini/skills`.
pub fn list_machine_skills() -> Result<Vec<MachineSkillInfo>, String> {
    let home = dirs::home_dir().ok_or_else(|| "Could not determine home directory".to_string())?;
    Ok(list_machine_skills_for_home(&home))
}

pub fn list_machine_skills_for_home(home: &Path) -> Vec<MachineSkillInfo> {
    let roots = [
        ("agents", home.join(".agents").join("skills")),
        ("claude", home.join(".claude").join("skills")),
        ("gemini", home.join(".gemini").join("skills")),
    ];
    list_machine_skills_in_roots(&roots)
}

pub fn list_machine_skills_in_roots(roots: &[(&str, PathBuf)]) -> Vec<MachineSkillInfo> {
    let mut seen: HashSet<String> = HashSet::new();
    let mut skills: Vec<MachineSkillInfo> = Vec::new();

    for (scope, root) in roots {
        let Ok(entries) = fs::read_dir(root) else {
            continue;
        };
        let mut dir_entries: Vec<_> = entries.filter_map(|e| e.ok()).collect();
        dir_entries.sort_by_key(|e| e.file_name());

        for entry in dir_entries {
            let Some(dir_name) = entry.file_name().to_str().map(str::to_string) else {
                continue;
            };
            if !is_safe_skill_name(&dir_name) {
                continue;
            }
            let skill_dir = entry.path();
            if !skill_dir.is_dir() {
                continue;
            }
            let skill_md = skill_dir.join("SKILL.md");
            if !skill_md.is_file() {
                continue;
            }

            let frontmatter = read_skill_md_limited(&skill_md)
                .map(|text| parse_skill_frontmatter(&text))
                .unwrap_or_default();

            let name = frontmatter
                .name
                .filter(|n| is_safe_skill_name(n))
                .unwrap_or(dir_name);

            if !seen.insert(name.clone()) {
                continue;
            }

            let resolved_path = fs::canonicalize(&skill_dir).unwrap_or(skill_dir);
            skills.push(MachineSkillInfo {
                name,
                description: frontmatter.description.unwrap_or_default(),
                source_path: resolved_path.to_string_lossy().into_owned(),
                scope: (*scope).to_string(),
            });
        }
    }

    skills.sort_by(|a, b| {
        a.name
            .to_lowercase()
            .cmp(&b.name.to_lowercase())
            .then_with(|| a.name.cmp(&b.name))
    });
    skills
}

fn read_skill_md_limited(path: &Path) -> Option<String> {
    let file = fs::File::open(path).ok()?;
    let mut buf = String::new();
    file.take(MAX_SKILL_MD_BYTES).read_to_string(&mut buf).ok()?;
    Some(buf)
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum ManagedLinkMode {
    Symlink,
    Copy,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
struct ManagedTargetRecord {
    dir: String,
    mode: ManagedLinkMode,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
struct ManagedSkillEntry {
    source_path: String,
    targets: Vec<ManagedTargetRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
struct ManagedSkillsManifest {
    version: u32,
    #[serde(default)]
    entries: BTreeMap<String, ManagedSkillEntry>,
}

fn read_manifest(cwd: &Path) -> Result<(ManagedSkillsManifest, bool), String> {
    let path = cwd.join(MANIFEST_FILENAME);
    match fs::read_to_string(&path) {
        Ok(text) => {
            let parsed: ManagedSkillsManifest = serde_json::from_str(&text)
                .map_err(|e| format!("Invalid {MANIFEST_FILENAME}: {e}"))?;
            Ok((parsed, true))
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok((
            ManagedSkillsManifest {
                version: 1,
                entries: BTreeMap::new(),
            },
            false,
        )),
        Err(err) => Err(format!("Failed to read {MANIFEST_FILENAME}: {err}")),
    }
}

fn write_manifest(cwd: &Path, manifest: &ManagedSkillsManifest) -> Result<(), String> {
    let path = cwd.join(MANIFEST_FILENAME);
    let tmp = cwd.join(format!("{MANIFEST_FILENAME}.tmp"));
    let json = serde_json::to_string_pretty(manifest)
        .map_err(|e| format!("Failed to serialize {MANIFEST_FILENAME}: {e}"))?;
    fs::write(&tmp, format!("{json}\n"))
        .map_err(|e| format!("Failed to write {}: {e}", tmp.display()))?;
    fs::rename(&tmp, &path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("Failed to replace {}: {e}", path.display())
    })
}

fn expand_cwd(cwd: &str) -> Result<PathBuf, String> {
    let trimmed = cwd.trim();
    if trimmed.is_empty() {
        return Err("Bot workspace cwd is empty".into());
    }
    if trimmed == "~" {
        return dirs::home_dir().ok_or_else(|| "Could not resolve home directory".into());
    }
    if let Some(rest) = trimmed.strip_prefix("~/").or_else(|| trimmed.strip_prefix("~\\")) {
        let home = dirs::home_dir()
            .ok_or_else(|| "Could not resolve home directory".to_string())?;
        return Ok(home.join(rest));
    }
    Ok(PathBuf::from(trimmed))
}

fn validate_skill_source(source_path: &str) -> Result<PathBuf, String> {
    let trimmed = source_path.trim();
    if trimmed.is_empty() {
        return Err("Skill source_path is empty".into());
    }
    let path = PathBuf::from(trimmed);
    if !path.is_absolute() {
        return Err(format!("Skill source_path must be absolute: {trimmed}"));
    }
    if path
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err(format!(
            "Skill source_path must not contain parent traversal: {trimmed}"
        ));
    }
    let canonical = fs::canonicalize(&path)
        .map_err(|e| format!("Skill source_path does not exist ({trimmed}): {e}"))?;
    if !canonical.is_dir() {
        return Err(format!("Skill source_path is not a directory: {trimmed}"));
    }
    if !canonical.join("SKILL.md").is_file() {
        return Err(format!(
            "Skill source_path does not contain SKILL.md: {trimmed}"
        ));
    }
    Ok(canonical)
}

fn remove_managed_target(cwd: &Path, name: &str, target: &ManagedTargetRecord) -> Result<(), String> {
    if !is_safe_skill_name(name) || !TARGET_SKILL_DIRS.contains(&target.dir.as_str()) {
        return Ok(());
    }
    let dest = cwd.join(&target.dir).join(name);
    let meta = match fs::symlink_metadata(&dest) {
        Ok(m) => m,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(err) => {
            return Err(format!(
                "Failed to inspect managed skill {}: {err}",
                dest.display()
            ))
        }
    };

    match target.mode {
        ManagedLinkMode::Symlink => {
            if !meta.file_type().is_symlink() {
                // The user replaced our symlink with a real folder/file — NEVER delete it.
                return Ok(());
            }
            remove_symlink(&dest)
                .map_err(|e| format!("Failed to remove managed symlink {}: {e}", dest.display()))
        }
        ManagedLinkMode::Copy => {
            if meta.file_type().is_symlink() {
                remove_symlink(&dest)
                    .map_err(|e| format!("Failed to remove managed link {}: {e}", dest.display()))
            } else if meta.is_dir() {
                fs::remove_dir_all(&dest).map_err(|e| {
                    format!("Failed to remove managed skill copy {}: {e}", dest.display())
                })
            } else {
                fs::remove_file(&dest)
                    .map_err(|e| format!("Failed to remove managed file {}: {e}", dest.display()))
            }
        }
    }
}

fn remove_symlink(path: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        if path.is_dir() {
            return fs::remove_dir(path);
        }
    }
    fs::remove_file(path)
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir_recursive(&src_path, &dst_path)?;
        } else if file_type.is_file() {
            fs::copy(&src_path, &dst_path)?;
        } else if file_type.is_symlink() {
            let resolved = fs::canonicalize(&src_path)?;
            if resolved.is_dir() {
                copy_dir_recursive(&resolved, &dst_path)?;
            } else if resolved.is_file() {
                fs::copy(&resolved, &dst_path)?;
            }
        }
    }
    Ok(())
}

fn materialize_skill(
    source: &Path,
    dest: &Path,
    force_copy: bool,
) -> Result<ManagedLinkMode, String> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create {}: {e}", parent.display()))?;
    }

    #[cfg(unix)]
    if !force_copy {
        if std::os::unix::fs::symlink(source, dest).is_ok() {
            return Ok(ManagedLinkMode::Symlink);
        }
    }

    #[cfg(not(unix))]
    let _ = force_copy;

    copy_dir_recursive(source, dest).map_err(|e| {
        let _ = fs::remove_dir_all(dest);
        format!(
            "Failed to copy skill from {} to {}: {e}",
            source.display(),
            dest.display()
        )
    })?;
    Ok(ManagedLinkMode::Copy)
}

/// Sync a Bot's enabled skills into `<cwd>/.claude/skills` and `<cwd>/.agents/skills`.
pub fn sync_bot_skills(cwd: &str, enabled_skills: &[BotSkillSyncEntry]) -> Result<u32, String> {
    let cwd_path = expand_cwd(cwd)?;
    sync_bot_skills_in_dir(&cwd_path, enabled_skills, false)
}

fn sync_bot_skills_in_dir(
    cwd: &Path,
    enabled_skills: &[BotSkillSyncEntry],
    force_copy: bool,
) -> Result<u32, String> {
    if !cwd.is_dir() {
        return Err(format!(
            "Bot workspace directory does not exist: {}",
            cwd.display()
        ));
    }
    let canonical_cwd = fs::canonicalize(cwd).unwrap_or_else(|_| cwd.to_path_buf());

    // Validate all requested entries upfront before mutating the workspace.
    let mut desired: BTreeMap<String, PathBuf> = BTreeMap::new();
    for entry in enabled_skills {
        if !is_safe_skill_name(&entry.name) {
            return Err(format!("Unsafe skill name rejected: {:?}", entry.name));
        }
        let canonical_source = validate_skill_source(&entry.source_path)?;
        desired.insert(entry.name.clone(), canonical_source);
    }

    let (old_manifest, manifest_existed) = read_manifest(&canonical_cwd)?;

    // 1. Remove managed entries for skills that were disabled.
    for (old_name, old_entry) in &old_manifest.entries {
        if !desired.contains_key(old_name) {
            for target in &old_entry.targets {
                remove_managed_target(&canonical_cwd, old_name, target)?;
            }
        }
    }

    // 2. Sync desired skills into both `.claude/skills` and `.agents/skills`.
    let mut new_manifest = ManagedSkillsManifest {
        version: 1,
        entries: BTreeMap::new(),
    };
    let mut synced_count: u32 = 0;

    for (name, source_path) in &desired {
        let source_str = source_path.to_string_lossy().into_owned();
        let old_entry = old_manifest.entries.get(name);
        let mut managed_targets: Vec<ManagedTargetRecord> = Vec::new();
        let mut present_in_any_target = false;

        for rel_dir in TARGET_SKILL_DIRS {
            let dest = canonical_cwd.join(rel_dir).join(name);
            // Never link/copy a skill onto itself.
            if dest == *source_path {
                present_in_any_target = true;
                continue;
            }

            let previously_managed = old_entry
                .and_then(|e| e.targets.iter().find(|t| t.dir == rel_dir));

            if let Some(prev_target) = previously_managed {
                let already_up_to_date = match (prev_target.mode, fs::symlink_metadata(&dest)) {
                    (ManagedLinkMode::Symlink, Ok(meta))
                        if meta.file_type().is_symlink() && !force_copy =>
                    {
                        fs::read_link(&dest)
                            .ok()
                            .and_then(|p| fs::canonicalize(p).ok())
                            .is_some_and(|resolved| resolved == *source_path)
                    }
                    _ => false,
                };

                if already_up_to_date {
                    managed_targets.push(prev_target.clone());
                    present_in_any_target = true;
                    continue;
                }

                // If user replaced our symlink with a real folder, do not clobber it and
                // stop tracking it as managed.
                if prev_target.mode == ManagedLinkMode::Symlink {
                    if let Ok(meta) = fs::symlink_metadata(&dest) {
                        if !meta.file_type().is_symlink() {
                            present_in_any_target = true;
                            continue;
                        }
                    }
                }

                remove_managed_target(&canonical_cwd, name, prev_target)?;
            } else if fs::symlink_metadata(&dest).is_ok() {
                // Real user-authored skill folder (or unmanaged entry): NEVER clobber!
                present_in_any_target = true;
                continue;
            }

            let mode = materialize_skill(source_path, &dest, force_copy)?;
            managed_targets.push(ManagedTargetRecord {
                dir: rel_dir.to_string(),
                mode,
            });
            present_in_any_target = true;
        }

        if !managed_targets.is_empty() {
            new_manifest.entries.insert(
                name.clone(),
                ManagedSkillEntry {
                    source_path: source_str,
                    targets: managed_targets,
                },
            );
        }
        if present_in_any_target {
            synced_count += 1;
        }
    }

    if manifest_existed || !new_manifest.entries.is_empty() {
        write_manifest(&canonical_cwd, &new_manifest)?;
    }

    Ok(synced_count)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "offdesk-bot-skills-{label}-{}",
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_skill(root: &Path, folder: &str, skill_md: &str) -> PathBuf {
        let dir = root.join(folder);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("SKILL.md"), skill_md).unwrap();
        fs::write(dir.join("helper.txt"), format!("helper for {folder}")).unwrap();
        dir
    }

    #[test]
    fn parses_yaml_frontmatter_variants() {
        let simple = "---\nname: code-review\ndescription: Review pull requests cleanly.\n---\n# Body";
        let parsed = parse_skill_frontmatter(simple);
        assert_eq!(parsed.name.as_deref(), Some("code-review"));
        assert_eq!(
            parsed.description.as_deref(),
            Some("Review pull requests cleanly.")
        );

        let quoted_crlf = "\u{feff}---\r\nname: \"my-skill\"\r\ndescription: 'It''s a \"great\" skill'\r\n---\r\nBody";
        let parsed = parse_skill_frontmatter(quoted_crlf);
        assert_eq!(parsed.name.as_deref(), Some("my-skill"));
        assert_eq!(
            parsed.description.as_deref(),
            Some("It's a \"great\" skill")
        );

        let folded = "---\nname: research\ndescription: >-\n  Research a topic\n  using primary sources.\n\n  Save findings.\n---\n# Research";
        let parsed = parse_skill_frontmatter(folded);
        assert_eq!(parsed.name.as_deref(), Some("research"));
        assert_eq!(
            parsed.description.as_deref(),
            Some("Research a topic using primary sources.\nSave findings.")
        );

        let literal = "---\nname: tdd\ndescription: |\n  Line one\n  Line two\n...\n# TDD";
        let parsed = parse_skill_frontmatter(literal);
        assert_eq!(parsed.name.as_deref(), Some("tdd"));
        assert_eq!(parsed.description.as_deref(), Some("Line one\nLine two"));

        let no_fm = "# Just markdown\nNo frontmatter here.";
        let parsed = parse_skill_frontmatter(no_fm);
        assert_eq!(parsed, ParsedSkillFrontmatter::default());
    }

    #[test]
    fn discovers_skills_across_scopes_and_dedups_by_name() {
        let home = temp_dir("discover");
        let agents_root = home.join(".agents").join("skills");
        let claude_root = home.join(".claude").join("skills");
        let gemini_root = home.join(".gemini").join("skills");

        write_skill(
            &agents_root,
            "code-review",
            "---\nname: code-review\ndescription: From agents\n---\n",
        );
        write_skill(
            &claude_root,
            "code-review",
            "---\nname: code-review\ndescription: Duplicate from claude\n---\n",
        );
        write_skill(
            &claude_root,
            "deploy-helper",
            "---\ndescription: Uses folder name fallback\n---\n",
        );
        write_skill(
            &gemini_root,
            "gemini-only",
            "---\nname: gemini-only\ndescription: From gemini\n---\n",
        );
        // Folder without SKILL.md must be ignored
        fs::create_dir_all(agents_root.join("not-a-skill")).unwrap();
        // Hidden folder must be ignored
        write_skill(&agents_root, ".hidden-skill", "---\nname: hidden\n---\n");

        let found = list_machine_skills_for_home(&home);
        assert_eq!(found.len(), 3);
        assert_eq!(found[0].name, "code-review");
        assert_eq!(found[0].description, "From agents");
        assert_eq!(found[0].scope, "agents");

        assert_eq!(found[1].name, "deploy-helper");
        assert_eq!(found[1].description, "Uses folder name fallback");
        assert_eq!(found[1].scope, "claude");

        assert_eq!(found[2].name, "gemini-only");
        assert_eq!(found[2].description, "From gemini");
        assert_eq!(found[2].scope, "gemini");

        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn syncs_enables_disables_and_never_clobbers_user_authored_skills() {
        let root = temp_dir("sync");
        let skills_store = root.join("store");
        let workspace = root.join("workspace");
        fs::create_dir_all(&workspace).unwrap();

        let skill_a = write_skill(&skills_store, "alpha", "---\nname: alpha\n---\n");
        let skill_b = write_skill(&skills_store, "beta", "---\nname: beta\n---\n");
        let skill_user = write_skill(&skills_store, "custom", "---\nname: custom\n---\n");

        // Pre-existing user-authored skill in `.claude/skills/custom` and `.agents/skills/handwritten`
        let user_claude_custom = workspace.join(".claude/skills/custom");
        fs::create_dir_all(&user_claude_custom).unwrap();
        fs::write(user_claude_custom.join("SKILL.md"), "USER AUTHORED CLAUDE").unwrap();

        let user_agents_only = workspace.join(".agents/skills/handwritten");
        fs::create_dir_all(&user_agents_only).unwrap();
        fs::write(user_agents_only.join("SKILL.md"), "USER HANDWRITTEN").unwrap();

        // Enable alpha, beta, and custom
        let synced = sync_bot_skills_in_dir(
            &workspace,
            &[
                BotSkillSyncEntry {
                    name: "alpha".into(),
                    source_path: skill_a.to_string_lossy().into_owned(),
                },
                BotSkillSyncEntry {
                    name: "beta".into(),
                    source_path: skill_b.to_string_lossy().into_owned(),
                },
                BotSkillSyncEntry {
                    name: "custom".into(),
                    source_path: skill_user.to_string_lossy().into_owned(),
                },
            ],
            false,
        )
        .unwrap();
        assert_eq!(synced, 3);

        // alpha and beta exist in both `.claude/skills` and `.agents/skills`
        assert!(workspace.join(".claude/skills/alpha/SKILL.md").is_file());
        assert!(workspace.join(".agents/skills/alpha/SKILL.md").is_file());
        assert!(workspace.join(".claude/skills/beta/SKILL.md").is_file());
        assert!(workspace.join(".agents/skills/beta/SKILL.md").is_file());

        // User's `.claude/skills/custom` was NOT clobbered, while `.agents/skills/custom` WAS synced
        assert_eq!(
            fs::read_to_string(user_claude_custom.join("SKILL.md")).unwrap(),
            "USER AUTHORED CLAUDE"
        );
        assert!(
            !fs::symlink_metadata(&user_claude_custom)
                .unwrap()
                .file_type()
                .is_symlink()
        );
        assert!(workspace.join(".agents/skills/custom/SKILL.md").is_file());

        // Manifest tracks alpha (both dirs), beta (both dirs), and custom (ONLY `.agents/skills`)
        let (manifest, existed) = read_manifest(&workspace).unwrap();
        assert!(existed);
        assert_eq!(manifest.entries["alpha"].targets.len(), 2);
        assert_eq!(manifest.entries["beta"].targets.len(), 2);
        assert_eq!(manifest.entries["custom"].targets.len(), 1);
        assert_eq!(manifest.entries["custom"].targets[0].dir, ".agents/skills");

        // Now disable beta and custom, keeping only alpha
        let synced = sync_bot_skills_in_dir(
            &workspace,
            &[BotSkillSyncEntry {
                name: "alpha".into(),
                source_path: skill_a.to_string_lossy().into_owned(),
            }],
            false,
        )
        .unwrap();
        assert_eq!(synced, 1);

        // beta removed from both dirs
        assert!(fs::symlink_metadata(workspace.join(".claude/skills/beta")).is_err());
        assert!(fs::symlink_metadata(workspace.join(".agents/skills/beta")).is_err());

        // custom removed ONLY from `.agents/skills`; user's `.claude/skills/custom` and `handwritten` are intact!
        assert!(fs::symlink_metadata(workspace.join(".agents/skills/custom")).is_err());
        assert_eq!(
            fs::read_to_string(user_claude_custom.join("SKILL.md")).unwrap(),
            "USER AUTHORED CLAUDE"
        );
        assert_eq!(
            fs::read_to_string(user_agents_only.join("SKILL.md")).unwrap(),
            "USER HANDWRITTEN"
        );

        // alpha remains synced
        assert!(workspace.join(".claude/skills/alpha/SKILL.md").is_file());
        assert!(workspace.join(".agents/skills/alpha/SKILL.md").is_file());

        let (manifest, _) = read_manifest(&workspace).unwrap();
        assert_eq!(manifest.entries.len(), 1);
        assert!(manifest.entries.contains_key("alpha"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn copy_fallback_syncs_and_cleans_up_cleanly() {
        let root = temp_dir("copy-fallback");
        let skills_store = root.join("store");
        let workspace = root.join("workspace");
        fs::create_dir_all(&workspace).unwrap();

        let skill_a = write_skill(&skills_store, "alpha", "---\nname: alpha\n---\n");
        let synced = sync_bot_skills_in_dir(
            &workspace,
            &[BotSkillSyncEntry {
                name: "alpha".into(),
                source_path: skill_a.to_string_lossy().into_owned(),
            }],
            true,
        )
        .unwrap();
        assert_eq!(synced, 1);
        assert!(workspace.join(".claude/skills/alpha/helper.txt").is_file());
        assert!(
            !fs::symlink_metadata(workspace.join(".claude/skills/alpha"))
                .unwrap()
                .file_type()
                .is_symlink()
        );

        // Disable all -> managed copies removed
        let synced = sync_bot_skills_in_dir(&workspace, &[], true).unwrap();
        assert_eq!(synced, 0);
        assert!(!workspace.join(".claude/skills/alpha").exists());
        assert!(!workspace.join(".agents/skills/alpha").exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn guards_against_path_traversal_and_invalid_sources() {
        let root = temp_dir("guards");
        let skills_store = root.join("store");
        let workspace = root.join("workspace");
        fs::create_dir_all(&workspace).unwrap();

        let valid_skill = write_skill(&skills_store, "ok", "---\nname: ok\n---\n");
        let no_md_dir = skills_store.join("no-md");
        fs::create_dir_all(&no_md_dir).unwrap();

        for bad_name in ["../escape", "a/b", "a\\b", ".", "..", ".hidden", "", "C:bad"] {
            let err = sync_bot_skills_in_dir(
                &workspace,
                &[BotSkillSyncEntry {
                    name: bad_name.into(),
                    source_path: valid_skill.to_string_lossy().into_owned(),
                }],
                false,
            )
            .unwrap_err();
            assert!(err.contains("Unsafe skill name"), "expected rejection for {bad_name}, got: {err}");
        }

        // Missing SKILL.md
        let err = sync_bot_skills_in_dir(
            &workspace,
            &[BotSkillSyncEntry {
                name: "no-md".into(),
                source_path: no_md_dir.to_string_lossy().into_owned(),
            }],
            false,
        )
        .unwrap_err();
        assert!(err.contains("SKILL.md"));

        // Relative source_path rejected
        let err = sync_bot_skills_in_dir(
            &workspace,
            &[BotSkillSyncEntry {
                name: "ok".into(),
                source_path: "relative/path".into(),
            }],
            false,
        )
        .unwrap_err();
        assert!(err.contains("absolute"));

        // Nonexistent source_path rejected
        let err = sync_bot_skills_in_dir(
            &workspace,
            &[BotSkillSyncEntry {
                name: "ok".into(),
                source_path: root.join("does-not-exist").to_string_lossy().into_owned(),
            }],
            false,
        )
        .unwrap_err();
        assert!(err.contains("does not exist"));

        let _ = fs::remove_dir_all(&root);
    }
}
