//! The checklist in a task's Markdown (`- [ ] …` lines, OFF-193): an agent working on a
//! task ticks the items it finished (`offdesk run check`, `offdesk cloud check`). Only the
//! box of each chosen line changes; every other byte of the text stays as it was. The Hub
//! applies it to local todos; Offdesk Cloud has the same rules for its tasks.

/// An agent run's `external_ref` for a Hub todo (a local task): `todo:<id>`. A local
/// task's `ODK-n` is only its place in the list, so the todo's id is what links them.
pub const LOCAL_TODO_REF_PREFIX: &str = "todo:";

/// The Hub todo a run's `external_ref` names, if it names one.
pub fn local_todo_id(external_ref: &str) -> Option<&str> {
    external_ref
        .trim()
        .strip_prefix(LOCAL_TODO_REF_PREFIX)
        .map(str::trim)
        .filter(|id| !id.is_empty())
}

/// One `- [ ]` / `- [x]` line outside code fences.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChecklistItem {
    /// 1-based, in the order the items appear.
    pub number: usize,
    /// Index of its line in the description split on '\n'.
    line: usize,
    /// Byte offset of the character inside the brackets.
    mark: usize,
    pub checked: bool,
    pub text: String,
}

pub fn items(description: &str) -> Vec<ChecklistItem> {
    let mut found = Vec::new();
    let mut fence: Option<&str> = None;
    for (line_index, line) in description.split('\n').enumerate() {
        let trimmed = line.trim_start();
        let marker = ["```", "~~~"].into_iter().find(|m| trimmed.starts_with(m));
        if let Some(marker) = marker {
            fence = match fence {
                Some(open) if open == marker => None,
                Some(open) => Some(open),
                None => Some(marker),
            };
            continue;
        }
        if fence.is_some() {
            continue;
        }
        let indent = line.len() - trimmed.len();
        let mut chars = trimmed.char_indices();
        let Some((_, bullet)) = chars.next() else {
            continue;
        };
        if !matches!(bullet, '-' | '*' | '+') {
            continue;
        }
        let rest = &trimmed[1..];
        let spaces = rest.len() - rest.trim_start_matches([' ', '\t']).len();
        if spaces == 0 {
            continue;
        }
        let rest = &rest[spaces..];
        let bytes = rest.as_bytes();
        if bytes.len() < 3 || bytes[0] != b'[' || bytes[2] != b']' {
            continue;
        }
        let checked = match bytes[1] {
            b' ' => false,
            b'x' | b'X' => true,
            _ => continue,
        };
        let after = &rest[3..];
        if !(after.is_empty() || after.starts_with([' ', '\t', '\r'])) {
            continue;
        }
        found.push(ChecklistItem {
            number: found.len() + 1,
            line: line_index,
            mark: indent + 1 + spaces + 1,
            checked,
            text: after.trim().to_string(),
        });
    }
    found
}

/// The items `queries` name: a number from the list, or words that appear in exactly one
/// item (an open one first, so "状态" picks the open item when a ticked one also says it).
pub fn pick<'a>(
    all: &'a [ChecklistItem],
    queries: &[String],
) -> Result<Vec<&'a ChecklistItem>, String> {
    let mut picked: Vec<&ChecklistItem> = Vec::new();
    for query in queries {
        let query = query.trim();
        if query.is_empty() {
            continue;
        }
        let item = if let Ok(number) = query.parse::<usize>() {
            all.iter()
                .find(|item| item.number == number)
                .ok_or_else(|| {
                    format!(
                        "there is no item {number}; the task has {} checklist item(s)",
                        all.len()
                    )
                })?
        } else {
            let needle = query.to_lowercase();
            let matching: Vec<&ChecklistItem> = all
                .iter()
                .filter(|item| item.text.to_lowercase().contains(&needle))
                .collect();
            let open: Vec<&ChecklistItem> = matching
                .iter()
                .copied()
                .filter(|item| !item.checked)
                .collect();
            match (open.as_slice(), matching.as_slice()) {
                ([one], _) => *one,
                ([], [one]) => *one,
                (_, []) => return Err(format!("no checklist item says '{query}'")),
                _ => {
                    let numbers: Vec<String> =
                        matching.iter().map(|i| i.number.to_string()).collect();
                    return Err(format!(
                        "'{query}' matches items {}; give the number",
                        numbers.join(", ")
                    ));
                }
            }
        };
        if !picked.iter().any(|p| p.number == item.number) {
            picked.push(item);
        }
    }
    Ok(picked)
}

/// The description with the given items ticked (`checked`) or cleared; None when nothing
/// changes.
pub fn set(description: &str, chosen: &[&ChecklistItem], checked: bool) -> Option<String> {
    let mut lines: Vec<String> = description.split('\n').map(str::to_string).collect();
    let mut changed = false;
    for item in chosen {
        if item.checked == checked {
            continue;
        }
        let line = &mut lines[item.line];
        line.replace_range(item.mark..item.mark + 1, if checked { "x" } else { " " });
        changed = true;
    }
    changed.then(|| lines.join("\n"))
}

pub fn render(all: &[ChecklistItem]) -> Vec<String> {
    all.iter()
        .map(|item| {
            format!(
                "{:>3}. [{}] {}",
                item.number,
                if item.checked { "x" } else { " " },
                item.text
            )
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const DESCRIPTION: &str = "## 目标\n说明文字 - [ ] 不是条目\n\n## 验收标准\r\n- [ ] 状态自动更新\r\n  * [x] 已有的保持不变\n- [ ] 页面可见刷新\n```md\n- [ ] 代码里的示例\n```\n-[ ] 没有空格\n- [ ]\n> 引用";

    #[test]
    fn finds_items_outside_code_fences() {
        let all = items(DESCRIPTION);
        let texts: Vec<(usize, bool, &str)> = all
            .iter()
            .map(|i| (i.number, i.checked, i.text.as_str()))
            .collect();
        assert_eq!(
            texts,
            vec![
                (1, false, "状态自动更新"),
                (2, true, "已有的保持不变"),
                (3, false, "页面可见刷新"),
                (4, false, ""),
            ]
        );
    }

    #[test]
    fn ticking_changes_only_the_boxes() {
        let all = items(DESCRIPTION);
        let chosen = pick(&all, &["1".into(), "刷新".into()]).unwrap();
        let next = set(DESCRIPTION, &chosen, true).unwrap();
        assert_eq!(
            next,
            DESCRIPTION
                .replacen("- [ ] 状态自动更新", "- [x] 状态自动更新", 1)
                .replacen("- [ ] 页面可见刷新", "- [x] 页面可见刷新", 1)
        );
        // The ticked item stays ticked; the code sample is untouched
        assert!(next.contains("  * [x] 已有的保持不变") && next.contains("- [ ] 代码里的示例"));
        // Again: nothing to change
        let again = items(&next);
        assert_eq!(
            set(&next, &pick(&again, &["1".into()]).unwrap(), true),
            None
        );
    }

    #[test]
    fn clearing_a_box() {
        let all = items(DESCRIPTION);
        let next = set(DESCRIPTION, &pick(&all, &["2".into()]).unwrap(), false).unwrap();
        assert!(next.contains("  * [ ] 已有的保持不变"));
    }

    #[test]
    fn picking_by_words_prefers_open_items_and_refuses_ambiguity() {
        let description = "- [x] 更新状态\n- [ ] 更新 todo\n- [ ] 更新页面";
        let all = items(description);
        assert!(pick(&all, &["更新".into()]).is_err());
        assert_eq!(pick(&all, &["TODO".into()]).unwrap()[0].number, 2);
        assert_eq!(pick(&all, &["状态".into()]).unwrap()[0].number, 1);
        assert!(pick(&all, &["9".into()]).is_err());
        assert!(pick(&all, &["nothing".into()]).is_err());
    }
}
