#!/usr/bin/env python3
"""Fake interactive Claude Code for the Bots acceptance e2e.

The hub only types a Bot's answer into a terminal where the node detects a coding
agent in the foreground (crates/machine/src/agent_detect.rs: `claude`, `codex`, `agy`),
never into a bare shell. This stands in for a hand-started Claude Code session: it prints
a banner, then echoes every line it reads from stdin as `FAKE-CLAUDE GOT: <line>`, so a
spec can assert exactly what was typed and how often.

It also emulates Claude's hook injection for a Bot started by Offdesk: when its argv has
`--settings <file>` it prints `FAKE-CLAUDE SETTINGS: <compact JSON>`, runs the file's
SessionStart hook commands once at start and its UserPromptSubmit hook commands before each
line it reads, and prints their stdout as `FAKE-CLAUDE CONTEXT: <line>`.

The terminal a spec reads is a viewport (tmux keeps the scrollback), so the output is kept short:
SETTINGS shows only `claudeMdExcludes`, the dossier hook commands and (a manager's) `permissions` and
`--permission-mode`, and CONTEXT shows the first
MAX_CONTEXT_LINES lines of each hook run (the dossier's identity and rules come first).

A start prompt (the last positional argument, as `agent-runs` passes it) is printed once as
`FAKE-CLAUDE PROMPT: <prompt>` right after the banner.

Print mode (`claude -p ...`, how Bot routines run) is a separate, one-shot path: it reads the prompt
from stdin (or the last argument), prints `FAKE-CLAUDE PRINT MODE`, then `FAKE-CLAUDE ARGS: <argv>`
(the `--settings` file shown as `<settings>`) and `FAKE-CLAUDE TERMINAL: <$OFFDESK_TERMINAL_ID>`, and exits.
- A patrol prompt (it holds `定时巡查「`) also gets `FAKE-CLAUDE PATROL: <the routine's text>`.
- A tidy prompt (it holds `OFFDESK-TIDY-OPS`) is answered with the ops JSON a tidy expects:
  `{"ops":[]}`, or, when the prompt holds `FAKE-TIDY-REWRITE` (or `$FAKE_CLAUDE_TIDY=rewrite`), a
  rewrite of the first listed memory to `FAKE-TIDY-REWRITTEN`.

It runs behind /usr/local/bin/claude (a bash wrapper doing `exec -a claude`), because
tmux names a shebang script's pane command after the interpreter (`python3`), not the script.
"""

import json
import os
import subprocess
import sys

MAX_CONTEXT_LINES = 14
VALUE_FLAGS = {"--settings", "--permission-mode", "--model", "--append-system-prompt"}


def settings_from_argv():
    args = sys.argv[1:]
    if "--settings" not in args:
        return None
    index = args.index("--settings")
    if index + 1 >= len(args):
        return None
    try:
        with open(args[index + 1], encoding="utf-8") as handle:
            return json.load(handle)
    except (OSError, ValueError):
        return None


def hook_commands(settings, event):
    groups = ((settings or {}).get("hooks") or {}).get(event) or []
    return [
        hook["command"]
        for group in groups
        for hook in group.get("hooks", [])
        if hook.get("type") == "command" and hook.get("command")
    ]


def run_hooks(settings, event, payload):
    """Runs each hook like Claude does (`sh -c`, the event JSON on stdin) and prints its stdout."""
    for command in hook_commands(settings, event):
        try:
            result = subprocess.run(
                ["sh", "-c", command],
                input=json.dumps(payload),
                capture_output=True,
                text=True,
                timeout=20,
            )
        except (OSError, subprocess.SubprocessError):
            continue
        lines = result.stdout.splitlines()
        for out_line in lines[:MAX_CONTEXT_LINES]:
            print(f"FAKE-CLAUDE CONTEXT: {out_line}", flush=True)
        if len(lines) > MAX_CONTEXT_LINES:
            print(f"FAKE-CLAUDE CONTEXT: ... {len(lines) - MAX_CONTEXT_LINES} more lines", flush=True)


TIDY_MARKER = "OFFDESK-TIDY-OPS"


def print_mode():
    """One-shot `claude -p`: read the prompt, answer once, exit (no TUI, no hooks)."""
    args = sys.argv[1:]
    # The prompt is on stdin for routines; fall back to the last non-flag argument.
    prompt = "" if sys.stdin.isatty() else sys.stdin.read()
    if not prompt.strip() and args and not args[-1].startswith("-"):
        prompt = args[-1]
    shown = []
    for index, arg in enumerate(args):
        if index > 0 and args[index - 1] == "--settings":
            arg = "<settings>"
        shown.append(arg if arg else "''")
    print("FAKE-CLAUDE PRINT MODE", flush=True)
    print(f"FAKE-CLAUDE ARGS: {' '.join(shown)}", flush=True)
    print(f"FAKE-CLAUDE TERMINAL: {os.environ.get('OFFDESK_TERMINAL_ID', '')}", flush=True)
    if TIDY_MARKER in prompt:
        ops = []
        if "FAKE-TIDY-REWRITE" in prompt or os.environ.get("FAKE_CLAUDE_TIDY") == "rewrite":
            memories = prompt.split("记忆：\n", 1)[-1]
            for raw in memories.splitlines():
                try:
                    memory = json.loads(raw)
                except ValueError:
                    continue
                if isinstance(memory, dict) and memory.get("id"):
                    ops.append({"op": "rewrite", "id": memory["id"], "text": "FAKE-TIDY-REWRITTEN"})
                    break
        print(json.dumps({"ops": ops}, ensure_ascii=False), flush=True)
    elif "定时巡查「" in prompt:
        routine_text = prompt.split("定时巡查「", 1)[1].splitlines()
        print(f"FAKE-CLAUDE PATROL: {' '.join(routine_text[:2])[:200]}", flush=True)


if "-p" in sys.argv[1:] or "--print" in sys.argv[1:]:
    print_mode()
    sys.exit(0)

settings = settings_from_argv()
print("FAKE-CLAUDE ready", flush=True)
# A start prompt is the last positional argument (not the value of a flag).
_argv = sys.argv[1:]
if _argv and not _argv[-1].startswith("-") and (len(_argv) == 1 or _argv[-2] not in VALUE_FLAGS):
    print(f"FAKE-CLAUDE PROMPT: {' '.join(_argv[-1].split())[:200]}", flush=True)
if settings is not None:
    shown = {
        "claudeMdExcludes": settings.get("claudeMdExcludes"),
        "hooks": {
            event: [c for c in hook_commands(settings, event) if "dossier" in c]
            for event in ("SessionStart", "UserPromptSubmit")
        },
    }
    # A manager's settings carry permission rules and it runs in dontAsk mode: show both
    # (only then, so every other Bot's line stays as it was)
    if settings.get("permissions"):
        shown["permissions"] = settings["permissions"]
        args = sys.argv[1:]
        if "--permission-mode" in args and args.index("--permission-mode") + 1 < len(args):
            shown["mode"] = args[args.index("--permission-mode") + 1]
    print(f"FAKE-CLAUDE SETTINGS: {json.dumps(shown, separators=(',', ':'), ensure_ascii=False)}", flush=True)
    run_hooks(settings, "SessionStart", {"hook_event_name": "SessionStart", "source": "startup"})
while True:
    line = sys.stdin.readline()
    if line == "":
        break
    text = line.rstrip(chr(10)).rstrip(chr(13))
    if settings is not None:
        run_hooks(settings, "UserPromptSubmit", {"hook_event_name": "UserPromptSubmit", "prompt": text})
    print(f"FAKE-CLAUDE GOT: {text}", flush=True)
