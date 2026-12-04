#!/usr/bin/env python3
"""Fake interactive Claude Code for the Bots acceptance e2e.

The hub only types a Bot's answer into a terminal where the node detects a coding
agent in the foreground (crates/machine/src/agent_detect.rs: `claude`, `codex`, `agy`),
never into a bare shell. This stands in for a hand-started Claude Code session: it prints
a banner, then echoes every line it reads from stdin as `FAKE-CLAUDE GOT: <line>`, so a
spec can assert exactly what was typed and how often.

It runs behind /usr/local/bin/claude (a bash wrapper doing `exec -a claude`), because
tmux names a shebang script's pane command after the interpreter (`python3`), not the script.
"""

import sys

print("FAKE-CLAUDE ready", flush=True)
while True:
    line = sys.stdin.readline()
    if line == "":
        break
    print(f"FAKE-CLAUDE GOT: {line.rstrip(chr(10)).rstrip(chr(13))}", flush=True)
