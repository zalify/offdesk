//! Conservative screen adapter, not an agent lifecycle signal. Never infer
//! completion from silence or copy terminal contents into the status protocol.
use offdesk_protocol::TerminalAttention;

/// Shared by the capture gate and screen adapter. Claude's native build can
/// report `claude.exe` as pane_current_command even on macOS.
pub fn supports_command(command: Option<&str>) -> bool {
    matches!(command, Some("claude" | "claude.exe" | "codex" | "agy" | "agy.exe" | "node"))
        || command.is_some_and(crate::agent_detect::is_native_claude)
}

/// A menu line without its highlight marker ("❯ No, exit" / "> Yes, I trust this folder" → text).
fn option_text(line: &str) -> &str {
    line.trim().trim_start_matches(['❯', '›', '>']).trim_start()
}

fn highlighted(line: &str) -> bool {
    let line = line.trim();
    line.starts_with('❯') || line.starts_with('›') || line.starts_with('>')
}

/// Claude Code's prompt before it works in a folder it hasn't opened: its two
/// unnumbered options with one highlighted, and its keyboard footer at the bottom.
fn folder_trust(lines: &[&str]) -> bool {
    // Its footer is the last line while it's live
    let footer = lines.last().is_some_and(|line| {
        let line = line.to_ascii_lowercase();
        line.contains("enter to confirm") && line.contains("esc to cancel")
    });
    let yes = lines.iter().position(|line| option_text(line) == offdesk_protocol::FOLDER_TRUST_YES);
    let no = lines.iter().position(|line| option_text(line) == "No, exit");
    let options_highlighted = [yes, no].iter().flatten().any(|&i| highlighted(lines[i]));
    footer && yes.zip(no).is_some_and(|(y, n)| y.abs_diff(n) == 1) && options_highlighted
}

/// Antigravity (`agy`) first-time workspace trust dialog:
///   Accessing workspace: /path/to/dir
///   Do you trust the contents of this project?
///   > Yes, I trust this folder
///     No, exit
/// May appear with or without a keyboard footer line; must sit at the bottom of
/// the screen so scrollback from an already-answered prompt never retriggers.
fn agy_folder_trust(lines: &[&str]) -> bool {
    let yes = lines
        .iter()
        .rposition(|line| option_text(line) == offdesk_protocol::FOLDER_TRUST_YES);
    let no = lines.iter().rposition(|line| option_text(line) == "No, exit");
    let Some((y, n)) = yes.zip(no) else {
        return false;
    };
    if y.abs_diff(n) != 1 || !(highlighted(lines[y]) || highlighted(lines[n])) {
        return false;
    }
    let first = y.min(n);
    let last = y.max(n);
    let trailing = &lines[last + 1..];
    if trailing.len() > 2 {
        return false;
    }
    let trailing_is_footer_only = trailing.iter().all(|line| {
        let lower = line.to_ascii_lowercase();
        !lower.contains("? for shortcuts")
            && (lower.contains("enter")
                || lower.contains("esc")
                || lower.contains("navigate")
                || lower.contains("select")
                || lower.contains("confirm")
                || lower.contains("cancel")
                || line.contains('↑')
                || line.contains('↓'))
    });
    if !trailing_is_footer_only {
        return false;
    }
    let header_slice = &lines[first.saturating_sub(15)..first];
    header_slice.iter().any(|line| {
        line.to_ascii_lowercase()
            .contains("do you trust the contents of this project?")
    })
}

/// How many lines down (positive) or up the highlight must move to reach the option
/// reading `label`, on this screen; None when the option or the highlight isn't there.
/// The highlight nearest to the option counts (a prompt line can also start with ❯).
pub fn choose_moves(screen: &str, label: &str) -> Option<i32> {
    let lines: Vec<_> = screen.lines().filter(|line| !line.trim().is_empty()).collect();
    let target = lines.iter().rposition(|line| option_text(line) == label.trim())?;
    let current = lines
        .iter()
        .enumerate()
        .filter(|(_, line)| highlighted(line))
        .min_by_key(|(i, _)| i.abs_diff(target))?
        .0;
    // A menu is a few adjacent lines; anything further is something else on the screen
    (current.abs_diff(target) <= 9).then(|| target as i32 - current as i32)
}

/// Whether Claude Code or Codex shows a turn in progress. Claude keeps a
/// spinner line at the left edge while it works ("✻ Sprouting…", later
/// "· Sprouting… (6s · ↓ 80 tokens)") and turns it into "✻ Crunched for 19s"
/// when the turn ends; Codex shows "• Working (11s • esc to interrupt)" just
/// above its prompt. Their other screen changes (hints, recaps, the status
/// line, a repaint on focus) don't mean the agent is working.
pub fn agent_working(screen: &str) -> bool {
    let spinner = screen.lines().any(|line| {
        let mut chars = line.trim_end().chars();
        let glyph = chars.next();
        let Some(text) = chars.as_str().strip_prefix(' ') else {
            return false;
        };
        let Some((label, after)) = text.split_once('…') else {
            return false;
        };
        matches!(glyph, Some('·' | '✢' | '✳' | '✶' | '✻' | '✽' | '*'))
            && !label.trim().is_empty()
            && (after.is_empty() || (after.starts_with(" (") && after.ends_with(')')))
    });
    let interrupt = screen
        .lines()
        .rev()
        .filter(|line| !line.trim().is_empty())
        .take(8)
        .any(|line| line.to_ascii_lowercase().contains("esc to interrupt"));
    spinner || interrupt
}

/// A numbered menu option without its marker ("> 1. Yes, run" → Some("Yes, run")), with
/// whether it is the highlighted one. Antigravity highlights with `>`.
fn numbered_option(line: &str) -> Option<(bool, &str)> {
    let line = line.trim();
    let rest = line.trim_start_matches(['❯', '›', '>']);
    let marked = rest.len() != line.len();
    let rest = rest.trim_start();
    let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
    let text = rest[digits..].strip_prefix(". ")?;
    (digits > 0).then_some((marked, text.trim_start()))
}

/// Antigravity's live permission prompt: its footer in the last two lines, a capitalised
/// question near the bottom, a highlighted "Yes" option and a later "No" option.
fn agy_confirmation(lines: &[&str]) -> bool {
    let footer = lines.iter().rev().take(2).any(|line| line.to_ascii_lowercase().contains("esc to cancel"));
    let recent = &lines[lines.len().saturating_sub(25)..];
    let question = recent
        .iter()
        .any(|line| line.ends_with('?') && line.chars().next().is_some_and(char::is_uppercase));
    // Wherever the person moved the highlight, the prompt still waits
    let highlighted = recent.iter().any(|line| numbered_option(line).is_some_and(|(marked, _)| marked));
    let yes = lines
        .iter()
        .rposition(|line| numbered_option(line).is_some_and(|(_, text)| text.starts_with("Yes")))
        .filter(|_| highlighted);
    // The last "No" option sits right above the hint and footer; a prompt that scrolled
    // up behind later output (the turn works on) doesn't count
    let no = |from: usize| {
        lines.iter().rposition(|line| numbered_option(line).is_some_and(|(_, text)| text.starts_with("No")))
            .is_some_and(|i| i > from && i + 4 >= lines.len())
    };
    footer && question && yes.is_some_and(no)
}

/// Claude Code asking whether to go through with a `/model` or `/effort` that was just
/// entered, because the conversation is cached for the current one ("Switch model?"),
/// with its yes highlighted. It takes the whole keyboard: a message typed now is
/// swallowed and its Enter answers this instead (OFF-220). A confirmation asked by the
/// person's own hook has another text and isn't this one.
pub fn cached_switch_prompt(screen: &str) -> bool {
    let lines = non_empty_lines(screen);
    let Some(title) = lines
        .iter()
        .rposition(|line| matches!(*line, "Switch model?" | "Change effort level?"))
    else {
        return false;
    };
    // Claude wraps its text itself, so in a narrow terminal a sentence spans lines
    let dialog = lines[title..].join(" ").to_ascii_lowercase();
    dialog.contains("this conversation is cached for the current")
        && dialog.ends_with("esc to cancel")
        && lines[title..]
            .iter()
            .any(|line| numbered_option(line).is_some_and(|(marked, text)| marked && text.starts_with("Yes")))
}

fn non_empty_lines(screen: &str) -> Vec<&str> {
    screen.lines().map(str::trim).filter(|s| !s.is_empty()).collect()
}

/// Command-aware turn-in-progress check. Antigravity (`agy`) replaces its
/// idle footer (`? for shortcuts`) with `esc to cancel` at the bottom edge
/// while a turn is running.
pub fn agent_working_for(command: Option<&str>, screen: &str) -> bool {
    if matches!(command, Some("agy" | "agy.exe")) {
        let lines = non_empty_lines(screen);
        // Its permission and workspace-trust prompts wait on the person, never work.
        if agy_folder_trust(&lines) || folder_trust(&lines) || agy_confirmation(&lines) {
            return false;
        }
        let agy_working = screen
            .lines()
            .rev()
            .map(str::trim)
            .find(|line| !line.is_empty())
            .is_some_and(|line| {
                let lower = line.to_ascii_lowercase();
                lower.starts_with("esc to cancel")
                    && !lower.contains("enter to confirm")
                    && !lower.contains("tab to amend")
            });
        return agy_working || agent_working(screen);
    }
    agent_working(screen)
}

pub fn detect(command: Option<&str>, screen: &str) -> Option<TerminalAttention> {
    if !supports_command(command) {
        return None;
    }
    let lines = non_empty_lines(screen);
    if matches!(command, Some("agy" | "agy.exe")) {
        if agy_folder_trust(&lines) || folder_trust(&lines) {
            return Some(TerminalAttention::FolderTrust);
        }
        return agy_confirmation(&lines).then_some(TerminalAttention::Confirmation);
    }
    if folder_trust(&lines) || agy_folder_trust(&lines) {
        return Some(TerminalAttention::FolderTrust);
    }
    // Both TUIs put a keyboard instruction below their live choice selector.
    // Requiring it at the bottom avoids retaining a prompt in scrollback after
    // the command has resumed. Unknown versions/localizations fail quietly.
    let footer = lines.iter().rev().take(2).any(|line| {
        let line = line.to_ascii_lowercase();
        line.contains("esc to cancel") || line.contains("esc to reject")
    });
    let question = lines.iter().any(|line| {
        matches!(
            *line,
            "Do you want to proceed?"
                | "Would you like to run the following command?"
                | "Would you like to make the following edits?"
        ) || (line.starts_with("Do you want to ") && line.ends_with('?'))
    });
    let selected = lines.iter().any(|line| {
        line.strip_prefix('❯')
            .or_else(|| line.strip_prefix('›'))
            .is_some_and(|s| matches!(s.trim_start().as_bytes().first(), Some(b'1'..=b'3')))
    });
    let yes = lines.iter().any(|line| {
        line.trim_start_matches(['❯', '›', ' '])
            .starts_with("1. Yes")
    });
    let reject = lines.iter().any(|line| {
        let line = line.trim_start_matches(['❯', '›', ' ']);
        line.starts_with("2. No") || line.starts_with("3. No")
    });
    (footer && question && selected && yes && reject).then_some(TerminalAttention::Confirmation)
}

#[cfg(test)]
mod tests {
    use super::*;
    const CLAUDE: &str = "Bash command\n  npm test\nDo you want to proceed?\n❯ 1. Yes\n  2. Yes, and don't ask again\n  3. No\nEsc to cancel · Tab to amend";
    // Native Claude's two-choice read-permission prompt, as captured by tmux.
    const CLAUDE_NATIVE: &str = "Bash command\n  sed -n '40,95p' component.tsx\nRead component source\n\n │ A command the shell parser cannot analyze asks the person\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n Esc to cancel · Tab to amend\n";
    const CODEX: &str = "Would you like to run the following command?\n$ cargo test\n› 1. Yes, proceed (y)\n  2. No, and tell Codex what to do differently (esc)\nPress enter to confirm or esc to cancel";

    // Claude Code 2.1's folder trust prompt, as captured by tmux in a new folder
    const TRUST: &str = " Accessing workspace:\n /private/tmp/work\n Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source\n project, or work from your team). If not, take a moment to review what's in this folder first.\n Claude Code'll be able to read, edit, and execute files here.\n Security guide\n ❯ No, exit\n   Yes, I trust this folder\n Enter to confirm · Esc to cancel\n";

    // Claude Code 2.1.337 started with `--permission-mode bypassPermissions` in a fresh git dir
    // (tmux `capture-pane -p -J`), whose joined line is wider than the pane
    const TRUST_2_1_337: &str = "\n────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────\n Accessing workspace:\n\n /tmp/claude-1000/trustcheck/fresh\n\n Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source project, or work from your team). If not, take a moment to\n review what's in this folder first.\n\n Claude Code'll be able to read, edit, and execute files here.\n\n Security guide\n\n ❯ No, exit\n   Yes, I trust this folder\n\n Enter to confirm · Esc to cancel\n";

    // Claude Code 2.1.357 after `/model claude-opus-5-6`, in a phone-width terminal
    const SWITCH_MODEL: &str = "❯ /model claude-opus-5-6            \n\n────────────────────────────────────\n  Switch model?\n  Your next response will be\n  slower and use more tokens\n\n  This conversation is cached for\n  the current model. Switching to\n  Opus 5.6 means the full history\n  gets re-read.\n\n  ❯ 1. Yes, switch to Opus 5.6\n    2. No, go back\n\n  enter to confirm · esc to cancel\n";

    #[test]
    fn recognizes_the_cached_switch_prompt_only_while_its_yes_is_highlighted() {
        assert!(cached_switch_prompt(SWITCH_MODEL));
        // 2.1.339 capitalises its footer
        assert!(cached_switch_prompt(&SWITCH_MODEL.replace("enter to confirm · esc", "Enter to confirm · Esc")));
        // The person moved to "No": theirs to answer
        let on_no = SWITCH_MODEL.replace("❯ 1. Yes", "  1. Yes").replace("    2. No", "  ❯ 2. No");
        assert!(!cached_switch_prompt(&on_no));
        // Answered: the prompt is back under it
        let answered = "❯ /model claude-opus-5-6\n  ⎿  Set model to Opus 5.6\n❯ \n  ⏵⏵ auto mode on\n";
        assert!(!cached_switch_prompt(answered));
        assert!(!cached_switch_prompt(&format!("{SWITCH_MODEL}{answered}")));
        // A hook's own confirmation, and other prompts
        let hook = SWITCH_MODEL.replace("This conversation is cached for", "A PreModelSwitch hook asked you to confirm.");
        assert!(!cached_switch_prompt(&hook));
        assert!(!cached_switch_prompt(CLAUDE));
        assert!(!cached_switch_prompt(TRUST));
    }

    #[test]
    fn recognizes_the_folder_trust_prompt_of_a_bypass_permissions_start_and_moves_to_its_yes() {
        assert_eq!(detect(Some("claude"), TRUST_2_1_337), Some(TerminalAttention::FolderTrust));
        // The highlight starts on "No, exit": one line down reaches the yes the hub picks
        assert_eq!(choose_moves(TRUST_2_1_337, offdesk_protocol::FOLDER_TRUST_YES), Some(1));
        // Once Claude shows its input prompt it's gone
        let prompt = "Claude Code v2.1.337\n❯ \n⏵⏵ bypass permissions on (shift+tab to cycle)\n";
        assert_eq!(detect(Some("claude"), prompt), None);
    }

    #[test]
    fn recognizes_claude_folder_trust_apart_from_confirmations() {
        assert_eq!(detect(Some("claude.exe"), TRUST), Some(TerminalAttention::FolderTrust));
        assert_eq!(detect(Some("2.1.307"), TRUST), Some(TerminalAttention::FolderTrust));
        let moved = TRUST.replace("❯ No, exit", "  No, exit").replace("  Yes, I trust", "❯ Yes, I trust");
        assert_eq!(detect(Some("claude"), &moved), Some(TerminalAttention::FolderTrust));
        // Not while something else is on top, not without its footer, not in a shell
        assert_eq!(detect(Some("claude"), &format!("{TRUST}Working…\n")), None);
        assert_eq!(detect(Some("claude"), &TRUST.replace("Enter to confirm · Esc to cancel", "")), None);
        assert_eq!(detect(Some("claude"), &TRUST.replace('❯', " ")), None);
        assert_eq!(detect(Some("zsh"), TRUST), None);
        // A confirmation is still one
        assert_eq!(detect(Some("claude"), CLAUDE), Some(TerminalAttention::Confirmation));
    }

    #[test]
    fn choosing_moves_the_highlight_from_wherever_it_is() {
        assert_eq!(choose_moves(TRUST, "Yes, I trust this folder"), Some(1));
        assert_eq!(choose_moves(TRUST, "No, exit"), Some(0));
        let moved = TRUST.replace("❯ No, exit", "  No, exit").replace("  Yes, I trust", "❯ Yes, I trust");
        assert_eq!(choose_moves(&moved, "Yes, I trust this folder"), Some(0));
        assert_eq!(choose_moves(&moved, "No, exit"), Some(-1));
        assert_eq!(choose_moves(TRUST, "Yes, proceed"), None, "not on the screen");
        assert_eq!(choose_moves(&TRUST.replace('❯', " "), "No, exit"), None, "no highlight");
    }

    #[test]
    fn recognizes_live_claude_and_codex_confirmations() {
        for (command, screen) in [("claude", CLAUDE), ("codex", CODEX), ("node", CODEX)] {
            assert_eq!(
                detect(Some(command), screen),
                Some(TerminalAttention::Confirmation)
            );
        }
    }
    #[test]
    fn native_claude_is_captured_and_detected() {
        assert!(supports_command(Some("claude.exe")));
        assert_eq!(
            detect(Some("claude.exe"), CLAUDE_NATIVE),
            Some(TerminalAttention::Confirmation)
        );
        let moved = CLAUDE_NATIVE
            .replace("❯ 1.", "  1.")
            .replace("  2.", "❯ 2.");
        assert_eq!(
            detect(Some("claude.exe"), &moved),
            Some(TerminalAttention::Confirmation)
        );
        assert_eq!(detect(Some("claude.exe"), "❯ \nReady for input"), None);
        assert_eq!(
            detect(
                Some("claude.exe"),
                &format!("{CLAUDE_NATIVE}Running\nResult\nReady")
            ),
            None
        );
    }

    #[test]
    fn native_alias_keeps_the_capture_gate_and_prompt_checks_conservative() {
        for command in [
            None,
            Some("zsh"),
            Some("bash"),
            Some("my-claude.exe"),
            Some("claude.exe.bak"),
        ] {
            assert!(!supports_command(command));
            assert_eq!(detect(command, CLAUDE_NATIVE), None);
        }
        for incomplete in [
            CLAUDE_NATIVE.replace('❯', ""),
            CLAUDE_NATIVE.replace("Do you want to proceed?", ""),
            CLAUDE_NATIVE.replace("Esc to cancel · Tab to amend", ""),
            CLAUDE_NATIVE.replace("2. No", ""),
        ] {
            assert_eq!(detect(Some("claude.exe"), &incomplete), None);
        }
    }

    #[test]
    fn moving_the_selection_does_not_clear_attention() {
        let moved = CODEX.replace("› 1.", "  1.").replace("  2.", "› 2.");
        assert_eq!(
            detect(Some("codex"), &moved),
            Some(TerminalAttention::Confirmation)
        );
    }
    #[test]
    fn ignores_shells_logs_incomplete_prompts_and_resolved_history() {
        assert_eq!(detect(Some("zsh"), CLAUDE), None);
        assert_eq!(detect(None, CODEX), None);
        assert_eq!(detect(Some("codex"), "Finished. Waiting for input"), None);
        assert_eq!(
            detect(
                Some("codex"),
                "Would you like to run the following command?"
            ),
            None
        );
        assert_eq!(detect(Some("codex"), &CODEX.replace('›', "")), None);
        assert_eq!(
            detect(Some("codex"), &format!("{CODEX}\nRunning\nResult\nReady")),
            None
        );
        assert_eq!(detect(Some("claude"), ""), None);
    }

    #[test]
    fn agent_working_reads_the_turn_in_progress() {
        const RULE: &str = "────────────────────────────────────────";
        let claude = |spinner: &str| {
            format!(
                "❯ Run sleep 12\n⏺ Waiting · 2s\n  ⎿  $ sleep 12\n{spinner}\n{RULE}\n❯ \n{RULE}\n  ⏵⏵ auto mode on (shift+tab to cycle)\n"
            )
        };
        assert!(agent_working(&claude("✻ Sprouting…")));
        assert!(agent_working(&claude("· Sprouting… (6s · ↓ 80 tokens)")));
        assert!(agent_working(&claude("✶ Updating the release notes… (2m 3s · ↓ 3.1k tokens · esc to interrupt)")));
        // A finished turn, the clipboard hint and a recap are not work.
        assert!(!agent_working(&claude("✻ Crunched for 19s · done 3:39 PM")));
        assert!(!agent_working(&format!(
            "{}  Image in clipboard · ctrl+v to paste\n",
            claude("✻ Baked for 1m 7s · done 10:28 PM")
        )));
        assert!(!agent_working(&claude("※ recap: The ad renders cleanly at every size…")));
        // Transcript lines are indented, so quoted spinner text doesn't count.
        assert!(!agent_working(&claude("  ⎿  ✻ Sprouting… (6s · ↓ 80 tokens)")));

        let codex = |status: &str| {
            format!("• I'll run sleep 12 now.\n{status}\n\n› Ask Codex to do anything\n\n  gpt-6.1-sol high · ~/repo\n")
        };
        assert!(agent_working(&codex("◦ Working (6s • esc to interrupt) · 1 background terminal running")));
        assert!(!agent_working(&codex("• ok")));
        // "esc to interrupt" far up the screen is history, not the live status.
        let history = format!("esc to interrupt\n{}", "line\n".repeat(10));
        assert!(!agent_working(&history));
    }

    #[test]
    fn antigravity_working_reads_the_bottom_footer() {
        let working = "⣯  0/5 steps · Running command...\n────────\n>\n────────\nesc to cancel                                                        auto · Gemini 4 Neon · medium\n";
        let idle = "────────\n>\n────────\n? for shortcuts                                                      auto · Gemini 4 Neon · medium\n";
        assert!(supports_command(Some("agy")));
        assert!(agent_working_for(Some("agy"), working));
        assert!(!agent_working_for(Some("agy"), idle));
        // Claude's confirmation footer ("Esc to cancel · Tab to amend") must not count as working.
        assert!(!agent_working_for(Some("claude"), CLAUDE));
        assert!(!agent_working_for(Some("agy"), CLAUDE));
    }

    const AGY_PROMPT: &str = "● Ran (node --input-type=module -e ' import { readFileSync } from \"node:fs\"; …) (ctrl+o to expand)\n\nCommand\n────────────────────────────\n\nReason: `offdesk item review 4` submits the item for review …\nRequesting permission for:\n   node --input-type=module -e '\n   import { readFileSync } from \"node:fs\";\n\n   … (45 lines hidden)\n\nRun this command?\n> 1. Yes, run command\n  2. Yes, and always allow in this conversation for commands that start with 'node --input-type=module -e '\nimport { readFileSync } from \"node:fs\";\nimport { e...'\n  3. Yes, and always allow for commands that start with 'node …' (Persist to settings.json)\n  4. No, cancel\n\n  ↑/↓ Navigate · tab Amend · ctrl+g edit/expand command\nesc to cancel                                                    auto · Gemini 4 Neon · high\n";

    #[test]
    fn antigravity_permission_prompt_is_a_confirmation_not_work() {
        assert_eq!(detect(Some("agy"), AGY_PROMPT), Some(TerminalAttention::Confirmation));
        assert!(!agent_working_for(Some("agy"), AGY_PROMPT));
        // The highlight can move
        let moved = AGY_PROMPT.replace("> 1.", "  1.").replace("  4. No", "> 4. No");
        assert_eq!(detect(Some("agy"), &moved), Some(TerminalAttention::Confirmation));
        assert!(!agent_working_for(Some("agy"), &moved));
        let unmarked = AGY_PROMPT.replace("> 1.", "  1.");
        assert_eq!(detect(Some("agy"), &unmarked), None, "needs a highlighted option");
        let second = AGY_PROMPT.replace("> 1. Yes, run command", "1. Yes, run command").replace("  2. Yes, and always allow in", "> 2. Yes, and always allow in");
        assert_eq!(detect(Some("agy"), &second), Some(TerminalAttention::Confirmation));
        // Prompt gone: idle footer, or a later working screen
        let idle = format!("{AGY_PROMPT}● Done\n────────\n>\n────────\n? for shortcuts      auto · Gemini 4 Neon · high\n");
        assert_eq!(detect(Some("agy"), &idle), None);
        assert!(!agent_working_for(Some("agy"), &idle));
        let working = format!("{AGY_PROMPT}⣯  1/5 steps · Running command...\n────────\n>\n────────\nesc to cancel      auto · Gemini 4 Neon · high\n");
        assert_eq!(detect(Some("agy"), &working), None);
        assert!(agent_working_for(Some("agy"), &working));
        // Not for other commands, and not without its parts
        assert_eq!(detect(Some("zsh"), AGY_PROMPT), None);
        assert_eq!(detect(Some("agy"), &AGY_PROMPT.replace("Run this command?", "run this command")), None);
        assert_eq!(detect(Some("agy"), &AGY_PROMPT.replace("4. No, cancel", "4. Cancel")), None);
    }

    const AGY_TRUST: &str = "Accessing workspace: /tmp/demo-project\n\nDo you trust the contents of this project?\n\n> Yes, I trust this folder\n  No, exit\n";

    #[test]
    fn antigravity_workspace_trust_prompt_detected_and_chooses_yes() {
        assert_eq!(
            detect(Some("agy"), AGY_TRUST),
            Some(TerminalAttention::FolderTrust)
        );
        assert_eq!(
            detect(Some("agy.exe"), AGY_TRUST),
            Some(TerminalAttention::FolderTrust)
        );
        assert!(!agent_working_for(Some("agy"), AGY_TRUST));
        // `>` is already on "Yes, I trust this folder" -> 0 arrow moves + Enter.
        assert_eq!(
            choose_moves(AGY_TRUST, offdesk_protocol::FOLDER_TRUST_YES),
            Some(0)
        );

        // When highlight is on "No, exit", still detected as FolderTrust and moves up 1.
        let on_no = AGY_TRUST
            .replace("> Yes, I trust this folder", "  Yes, I trust this folder")
            .replace("  No, exit", "> No, exit");
        assert_eq!(
            detect(Some("agy"), &on_no),
            Some(TerminalAttention::FolderTrust)
        );
        assert_eq!(
            choose_moves(&on_no, offdesk_protocol::FOLDER_TRUST_YES),
            Some(-1)
        );

        // With an esc-to-cancel footer, still FolderTrust and never reported as working.
        let with_footer = format!("{AGY_TRUST}Enter to confirm · Esc to cancel\n");
        assert_eq!(
            detect(Some("agy"), &with_footer),
            Some(TerminalAttention::FolderTrust)
        );
        assert!(!agent_working_for(Some("agy"), &with_footer));

        // Once trusted and the ready chat UI renders below it, FolderTrust clears.
        let after_trust = format!(
            "{AGY_TRUST}\n────────\n>\n────────\n? for shortcuts      auto · Gemini 4 Neon · high\n"
        );
        assert_eq!(detect(Some("agy"), &after_trust), None);
    }
}
