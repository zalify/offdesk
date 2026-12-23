//! Milestones of an agent's work, read off the commands it ran (OFF-187): tests, a build, a
//! pull request, a screenshot. The hub writes them into the log of the Bot's work item, so
//! the person sees them without the agent having to say so.
//!
//! Only the command's name goes out ("✓ cargo test"), never its arguments or output, and
//! nothing when it isn't clear how it went: `cargo test | tail` exits 0 when tests fail.

use std::sync::LazyLock;

use offdesk_protocol::AgentSignal;
use regex::Regex;
use serde_json::Value;

fn re(pattern: &str) -> Regex {
    Regex::new(pattern).expect("a valid pattern")
}

/// Test and build commands, at the start of a part of the command line.
static CHECK: LazyLock<Regex> = LazyLock::new(|| {
    re(concat!(
        r"^(?:npx\s+(?:-y\s+)?|pnpm\s+exec\s+|bunx\s+|yarn\s+)?(",
        r"cargo\s+(?:nextest\s+run|test|build)|go\s+(?:test|build)|swift\s+(?:test|build)|",
        r"(?:pnpm|npm|yarn|bun)\s+(?:run\s+)?(?:test|build)(?:[:\w-]*)|npm\s+t|node\s+--test|deno\s+test|",
        r"vitest|jest|pytest|playwright\s+test|(?:vite|next|tauri)\s+build|make\s+(?:test|build)|",
        r"xcodebuild|(?:\./)?gradlew\s+(?:test|build|assemble\w*)",
        r")(?:\s|$)"
    ))
});
static NOT_A_RUN: LazyLock<Regex> =
    LazyLock::new(|| re(r"\s--?(?:help|version|list|no-run|showBuildSettings)\b"));
static SETUP: LazyLock<Regex> = LazyLock::new(|| re(r"^(?:(?:time|env)\s+|[A-Za-z_]\w*=\S*\s+)+"));
static ONLY_SETUP: LazyLock<Regex> = LazyLock::new(|| re(r"^(?:cd|export|source|set)(?:\s|$)"));
static FAILED: LazyLock<Regex> = LazyLock::new(|| {
    re(
        r"(?m)test result: FAILED|error: could not compile|\b[1-9]\d* (?:failed|failing)\b|^ℹ fail [1-9]|error TS\d+|ELIFECYCLE|BUILD FAILED",
    )
});
static PASSED: LazyLock<Regex> = LazyLock::new(|| {
    re(
        r"(?m)test result: ok|\b[1-9]\d* (?:passed|passing)\b|^ℹ fail 0|BUILD (?:SUCCEEDED|SUCCESSFUL)|Finished `\w+` profile|built in \d",
    )
});
static PR_URL: LazyLock<Regex> =
    LazyLock::new(|| re(r"https://github\.com/[\w.-]+/[\w.-]+/pull/(\d+)"));
static SCREENSHOT: LazyLock<Regex> = LazyLock::new(|| {
    re(
        r"^(?:screencapture\s|xcrun\s+simctl\s+io\s+\S+\s+screenshot|offdesk\s+browser\s+screenshot|offdesk\s+fetch\s.*\.(?:png|jpe?g|webp)\b)",
    )
});
static IMAGE: LazyLock<Regex> = LazyLock::new(|| re(r"([^/\s'\x22]+\.(?:png|jpe?g|webp))\b"));

/// The strings a tool answered with, whatever shape the agent gives them.
fn output(value: &Value, into: &mut String) {
    match value {
        Value::String(text) => {
            into.push_str(text);
            into.push('\n');
        }
        Value::Array(items) => items.iter().for_each(|item| output(item, into)),
        Value::Object(fields) => fields.values().for_each(|item| output(item, into)),
        _ => {}
    }
}

fn milestone(text: String, link: Option<String>) -> Option<AgentSignal> {
    Some(AgentSignal::Milestone { text, link })
}

/// What a finished tool call amounts to, if it's worth a line in the work item's log.
pub fn milestone_signal(event: &str, input: &Value) -> Option<AgentSignal> {
    let failed = match event {
        "PostToolUse" => false,
        "PostToolUseFailure" => true,
        _ => return None,
    };
    if !matches!(input.get("tool_name")?.as_str()?, "Bash" | "shell") {
        return None;
    }
    let tool_input = input.get("tool_input")?;
    if tool_input.get("run_in_background").and_then(Value::as_bool) == Some(true) {
        return None;
    }
    // What follows a heredoc is text, not commands
    let command = tool_input
        .get("command")?
        .as_str()?
        .split("<<")
        .next()?
        .trim();
    let parts: Vec<String> = command
        .split(['|', ';', '&', '\n'])
        .map(|part| {
            SETUP
                .replace(part.trim().trim_start_matches('('), "")
                .into_owned()
        })
        .filter(|part| !part.is_empty())
        .collect();
    // The exit code speaks for every part only when they're joined by `&&` alone
    let whole = !command.replace("&&", "").contains(['|', ';', '&', '\n']);
    let mut said = String::new();
    for key in ["tool_response", "error"] {
        output(input.get(key).unwrap_or(&Value::Null), &mut said);
    }

    if !failed && parts.iter().any(|part| part.starts_with("gh pr create")) {
        if let Some(found) = PR_URL.captures(&said) {
            return milestone(format!("PR #{}", &found[1]), Some(found[0].to_string()));
        }
    }
    let merges = |part: &String| part.starts_with("gh pr merge") && !part.contains("--auto");
    if !failed && whole && parts.iter().any(merges) {
        return milestone("✓ gh pr merge".into(), None);
    }

    let mut checks: Vec<String> = Vec::new();
    for part in parts.iter().filter(|part| !NOT_A_RUN.is_match(part)) {
        if let Some(found) = CHECK.captures(part) {
            let name = found[1].split_whitespace().collect::<Vec<_>>().join(" ");
            if !checks.contains(&name) {
                checks.push(name);
            }
        }
    }
    if !checks.is_empty() {
        let others = parts
            .iter()
            .any(|part| !CHECK.is_match(part) && !ONLY_SETUP.is_match(part));
        let passed = if whole && !failed {
            true
        } else if FAILED.is_match(&said) || (failed && whole && !others) {
            false
        } else if !failed && PASSED.is_match(&said) {
            true
        } else {
            return None;
        };
        let mark = if passed { '✓' } else { '✗' };
        return milestone(format!("{mark} {}", checks.join(", ")), None);
    }

    let shot = parts.iter().find(|part| SCREENSHOT.is_match(part))?;
    if failed {
        return None;
    }
    match IMAGE.captures_iter(shot).last() {
        Some(name) => milestone(format!("Screenshot · {}", &name[1]), None),
        None => milestone("Screenshot".into(), None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn text(event: &str, command: &str, out: &str) -> Option<String> {
        let input = json!({ "tool_name": "Bash", "tool_input": { "command": command }, "tool_response": { "stdout": out, "stderr": "" } });
        match milestone_signal(event, &input)? {
            AgentSignal::Milestone { text, .. } => Some(text),
            _ => None,
        }
    }
    fn ok(command: &str, out: &str) -> Option<String> {
        text("PostToolUse", command, out)
    }

    #[test]
    fn tests_and_builds_say_how_they_went_without_their_arguments() {
        assert_eq!(
            ok("cd /w && TOKEN=secret cargo test -p hub", "").as_deref(),
            Some("✓ cargo test")
        );
        assert_eq!(
            ok("cargo build && pnpm run build", "").as_deref(),
            Some("✓ cargo build, pnpm run build")
        );
        assert_eq!(
            text(
                "PostToolUseFailure",
                "cd /w && npx vitest run a.test.ts",
                ""
            )
            .as_deref(),
            Some("✗ vitest")
        );
        // Behind a pipe the exit code is the last command's: only the output counts
        assert_eq!(
            ok(
                "cargo test 2>&1 | tail -5",
                "test result: FAILED. 3 passed; 1 failed"
            )
            .as_deref(),
            Some("✗ cargo test")
        );
        assert_eq!(
            ok(
                "cargo test 2>&1 | tail -5",
                "test result: ok. 3 passed; 0 failed"
            )
            .as_deref(),
            Some("✓ cargo test")
        );
        assert_eq!(ok("cargo test 2>&1 | tail -5", "   Compiling hub"), None);
        // Something else in the chain may be what failed
        assert_eq!(
            text(
                "PostToolUseFailure",
                "cargo build && ./deploy.sh",
                "no such host"
            ),
            None
        );
    }

    #[test]
    fn what_only_mentions_a_test_is_nothing() {
        assert_eq!(ok("grep -rn 'cargo test' .", ""), None);
        assert_eq!(ok("git commit -F - <<'E'\ncargo test passes\nE", ""), None);
        assert_eq!(ok("cargo test --help", ""), None);
        assert_eq!(ok("ls", "3 passed"), None);
        let background = json!({ "tool_name": "Bash", "tool_input": { "command": "cargo test", "run_in_background": true }, "tool_response": "" });
        assert_eq!(milestone_signal("PostToolUse", &background), None);
        let edit = json!({ "tool_name": "Edit", "tool_input": { "command": "cargo test" } });
        assert_eq!(milestone_signal("PostToolUse", &edit), None);
    }

    #[test]
    fn pull_requests_and_screenshots() {
        let input = json!({ "tool_name": "Bash", "tool_input": { "command": "gh pr create --title x --body \"$(cat <<'E'\nhi\nE\n)\"" },
            "tool_response": { "stdout": "https://github.com/zalify/Offdesk/pull/1200\n" } });
        assert_eq!(
            milestone_signal("PostToolUse", &input),
            Some(AgentSignal::Milestone {
                text: "PR #1200".into(),
                link: Some("https://github.com/zalify/Offdesk/pull/1200".into())
            })
        );
        assert_eq!(
            ok("gh pr merge 1200 --squash", "").as_deref(),
            Some("✓ gh pr merge")
        );
        assert_eq!(ok("gh pr merge 1200 --squash --auto", ""), None);
        assert_eq!(
            ok("offdesk fetch --plain /w/out/phone.png", "").as_deref(),
            Some("Screenshot · phone.png")
        );
        assert_eq!(ok("offdesk fetch /w/report.pdf", ""), None);
    }
}
