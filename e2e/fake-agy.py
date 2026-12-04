#!/usr/bin/env python3
"""Fake Antigravity (`agy`) CLI for the Bots e2e specs.

The machine's headless runner looks up engine binaries on PATH, and
e2e/machine.json overrides claude/codex/grok/kimi but not agy. Installing this
script as `agy` in the node image therefore exercises the real headless runner
(spawn, cwd, stream-json parsing, hub event pipeline) without a real model.

It speaks the Antigravity stream-json shape the runner parses and replies with
the working directory it was spawned in, so a spec can assert the manager ran
in the Space's default directory.
"""

import json
import os
import sys


def emit(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()


conversation_id = "fake-agy-conversation"
if "--resume" in sys.argv:
    idx = sys.argv.index("--resume")
    if idx + 1 < len(sys.argv):
        conversation_id = sys.argv[idx + 1]

reply = f"FAKE-MANAGER cwd={os.getcwd()}"

emit({"event": "init", "conversation_id": conversation_id})
emit(
    {
        "event": "step_update",
        "step_update": {
            "conversation_id": conversation_id,
            "step_type": "agent_response",
            "state": "DONE",
            "step_index": 1,
            "text_delta": reply,
        },
    }
)
emit({"event": "result", "result": {"conversation_id": conversation_id, "status": "SUCCESS"}})
