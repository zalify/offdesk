#!/usr/bin/env python3
"""Windows smoke test for the hub, the node and the CLI (CI: ci.yml, windows-smoke).

Starts a dev-mode hub and a registered node in an isolated config dir, then
does what a phone does when it hands a task to Claude Code: POST
/api/agent-runs. The node opens a terminal (the pty-daemon on ConPTY), types
the PowerShell launch line, and `offdesk-node launch` starts a fake `claude`,
installed the way npm installs it on Windows (a .cmd wrapper around a node
script). The fake agent reports through the real CLI (`offdesk run note`,
`offdesk run done`) over the agent socket, and the test waits for both reports
on the run, checking the prompt arrived whole: quotes, `$`, and a second line.

Usage (from the repo root, after `cargo build -p offdesk-hub -p offdesk-machine
-p offdesk-cli`): python e2e/windows-smoke.py [target-dir]
Also runs on macOS and Linux (with tmux replaced by OFFDESK_PTY_BACKEND=native).
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TARGET = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "target", "debug")
EXE = ".exe" if os.name == "nt" else ""
HUB = os.path.join(TARGET, "offdesk-hub" + EXE)
NODE = os.path.join(TARGET, "offdesk-node" + EXE)
CLI = os.path.join(TARGET, "offdesk" + EXE)
PORT = int(os.environ.get("OFFDESK_SMOKE_PORT", "4398"))
BASE = f"http://127.0.0.1:{PORT}"
PROMPT = 'Fix it: it\'s "quoted" $(whoami) `x` %PATH% & echo pwned\nline two'

FAKE_CLAUDE_JS = r"""
const { execFileSync } = require("child_process");
const args = process.argv.slice(2);
require("fs").appendFileSync(process.env.OFFDESK_SMOKE_TRACE, JSON.stringify(args) + "\n");
if (args.includes("--version")) { console.log("2.1.0 (Claude Code)"); process.exit(0); }
console.log("fake claude argv: " + JSON.stringify(args));
const prompt = args[args.length - 1];
const cli = process.env.OFFDESK_SMOKE_CLI;
const expected = process.env.OFFDESK_SMOKE_PROMPT;
const whole = prompt === expected ? "prompt-whole" : "prompt-mangled " + JSON.stringify(prompt);
const run = (...more) => execFileSync(cli, ["run", ...more], { stdio: "inherit" });
run("note", "smoke note from " + (process.env.OFFDESK_RUN_ID ? "the run" : "nowhere"));
run("done", "smoke done " + whole);
"""

# What npm writes for a package's bin on Windows (cmd-shim), trimmed
FAKE_CLAUDE_CMD = (
    "@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\n"
    "CALL :find_dp0\r\n\r\nIF EXIST \"%dp0%\\node.exe\" (\r\n  SET \"_prog=%dp0%\\node.exe\"\r\n"
    ") ELSE (\r\n  SET \"_prog=node\"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\n"
    "endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & \"%_prog%\"  "
    "\"%dp0%\\node_modules\\fake-claude\\cli.js\" %*\r\n"
)


def call(method, path, token=None, body=None):
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(BASE + path, data=data, method=method)
    request.add_header("Content-Type", "application/json")
    if token:
        request.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(request, timeout=30) as response:
        text = response.read().decode()
        return json.loads(text) if text else None


def wait_for(what, check, seconds=60, interval=0.5):
    deadline = time.time() + seconds
    last = None
    while time.time() < deadline:
        try:
            last = check()
            if last:
                return last
        except Exception as error:  # the hub may not answer yet
            last = error
        time.sleep(interval)
    raise SystemExit(f"timed out waiting for {what} (last: {last!r})")


def main():
    work = tempfile.mkdtemp(prefix="offdesk-win-smoke-")
    config = os.path.join(work, "config")
    bin_dir = os.path.join(work, "bin")
    os.makedirs(os.path.join(bin_dir, "node_modules", "fake-claude"))
    with open(os.path.join(bin_dir, "node_modules", "fake-claude", "cli.js"), "w") as f:
        f.write(FAKE_CLAUDE_JS)
    if os.name == "nt":
        with open(os.path.join(bin_dir, "claude.cmd"), "w", newline="") as f:
            f.write(FAKE_CLAUDE_CMD)
    else:
        path = os.path.join(bin_dir, "claude")
        with open(path, "w") as f:
            f.write('#!/bin/sh\nexec node "$(dirname "$0")/node_modules/fake-claude/cli.js" "$@"\n')
        os.chmod(path, 0o755)
    # The CLI must be on PATH for the node to see it, and in the same dir as the hub
    shutil.copy(CLI, os.path.join(bin_dir, "offdesk" + EXE))

    env = dict(os.environ)
    env.update({
        "OFFDESK_DEV_MODE": "true",
        "OFFDESK_CONFIG_DIR": config,
        "OFFDESK_PTY_DAEMON_SOCK": os.path.join(work, "pty.sock"),
        "OFFDESK_PTY_BACKEND": "native",
        "OFFDESK_SMOKE_CLI": os.path.join(bin_dir, "offdesk" + EXE),
        "OFFDESK_SMOKE_PROMPT": PROMPT,
        "OFFDESK_SMOKE_TRACE": os.path.join(work, "agent-trace.txt"),
        "PATH": bin_dir + os.pathsep + env.get("PATH", ""),
        "NO_PROXY": "127.0.0.1,localhost",
    })
    if os.name != "nt":
        # Not the person's login shell, whose PATH would find a real claude first
        env["OFFDESK_SHELL"] = "/bin/sh"
        env["SHELL"] = "/bin/sh"
    hub_log = open(os.path.join(work, "hub.log"), "w")
    node_log = open(os.path.join(work, "node.log"), "w")
    procs = []
    ok = False
    try:
        print(f"==> hub on {BASE}")
        procs.append(subprocess.Popen(
            [HUB, "--listen", f"127.0.0.1:{PORT}", "--database", os.path.join(work, "hub.db")],
            env=env, stdout=hub_log, stderr=subprocess.STDOUT))
        token = wait_for("the hub", lambda: call("GET", "/api/auth/dev")["token"])

        print("==> registering the node")
        reg = call("POST", "/api/machines/register-token", token)["token"]
        subprocess.run([NODE, "register", "--hub-url", BASE, "--token", reg, "--name", "win-smoke"],
                       env=env, check=True, stdout=subprocess.DEVNULL)
        procs.append(subprocess.Popen([NODE, "start"], env=env, stdout=node_log, stderr=subprocess.STDOUT))
        machine = wait_for("the node to connect", lambda: next(
            (m for m in call("GET", "/api/machines", token) if m.get("status", "online") != "offline"), None))
        machine_id = machine["id"]
        print(f"    machine {machine_id} ({machine.get('os', '?')})")

        call("POST", "/api/mode/control", token, {"machine_id": machine_id, "device_id": "win-smoke"})

        print("==> a plain terminal")
        terminal = call("POST", f"/api/machines/{machine_id}/terminals", token,
                        {"cwd": work, "cols": 100, "rows": 30, "device_id": "win-smoke"})
        terminal_id = terminal["id"]
        wait_for("the terminal to be listed", lambda: any(
            t["id"] == terminal_id for t in call("GET", f"/api/machines/{machine_id}/terminals", token)))

        print("==> handing a task to claude (POST /api/agent-runs)")
        started = call("POST", "/api/agent-runs", token, {
            "machine_id": machine_id, "agent": "claude", "cwd": work, "prompt": PROMPT,
            "label": "windows smoke", "device_id": "win-smoke",
        })
        run_id = started["run"]["id"]
        print(f"    run {run_id}, terminal {started['terminal']['id']}")

        def reports():
            events = call("GET", f"/api/agent-runs/{run_id}/events", token)
            text = json.dumps(events)
            return events if "smoke note from the run" in text and "smoke done" in text else None
        events = wait_for("the agent's reports", reports, seconds=120, interval=1)
        text = json.dumps(events)
        if "prompt-whole" not in text:
            raise SystemExit(f"the prompt did not arrive whole: {text}")
        print(f"    {len(events)} events; the note, the done report and the whole prompt arrived")
        ok = True
        print("SMOKE OK")
    finally:
        for proc in procs:
            proc.terminate()
        for proc in procs:
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
        hub_log.close()
        node_log.close()
        if not ok:
            print("----- terminal screens")
            try:
                print(subprocess.run([NODE, "screens"], env=env, capture_output=True,
                                     text=True, errors="replace", timeout=30).stdout)
            except Exception as error:  # diagnostics only
                print(f"(no screens: {error})")
            for name in ("hub.log", "node.log", "agent-trace.txt"):
                if not os.path.exists(os.path.join(work, name)):
                    print(f"----- {name}: none")
                    continue
                print(f"----- {name}")
                with open(os.path.join(work, name), errors="replace") as f:
                    print(f.read()[-20000:])
        # The pty-daemon outlives the node by design; nothing else is left
        if os.environ.get("OFFDESK_SMOKE_KEEP"):
            print(f"kept {work}")
        else:
            shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()
