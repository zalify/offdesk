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

It runs behind /usr/local/bin/claude (a bash wrapper doing `exec -a claude`), because
tmux names a shebang script's pane command after the interpreter (`python3`), not the script.
"""

import json
import subprocess
import sys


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
        for out_line in result.stdout.splitlines():
            print(f"FAKE-CLAUDE CONTEXT: {out_line}", flush=True)


settings = settings_from_argv()
print("FAKE-CLAUDE ready", flush=True)
if settings is not None:
    print(f"FAKE-CLAUDE SETTINGS: {json.dumps(settings, separators=(',', ':'), ensure_ascii=False)}", flush=True)
    run_hooks(settings, "SessionStart", {"hook_event_name": "SessionStart", "source": "startup"})
while True:
    line = sys.stdin.readline()
    if line == "":
        break
    text = line.rstrip(chr(10)).rstrip(chr(13))
    if settings is not None:
        run_hooks(settings, "UserPromptSubmit", {"hook_event_name": "UserPromptSubmit", "prompt": text})
    print(f"FAKE-CLAUDE GOT: {text}", flush=True)
