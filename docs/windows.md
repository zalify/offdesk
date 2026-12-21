# Running the Hub on Windows

The hub, the node (`offdesk-node`) and the CLI (`offdesk`) run natively on
Windows 10 version 1809 or later and Windows 11, x64 (Windows on Arm runs the
x64 build). No WSL. A Windows PC can be the hub, a machine registered with a
hub elsewhere, or both, like a Mac.

## Install

In PowerShell (no administrator rights needed):

```powershell
irm https://offdesk.so/install.ps1 | iex
```

That puts `offdesk-hub.exe`, `offdesk-node.exe` and `offdesk.exe` in
`%LOCALAPPDATA%\offdesk\bin`, adds that folder to your PATH, starts the hub,
registers this PC with it and prints the sign-in link and QR code. The hub and
the node are logon tasks in Task Scheduler (`\Offdesk\offdesk-hub`,
`\Offdesk\offdesk-node`): they start when you sign in to Windows and come back
a minute after a crash.

Options are environment variables, set before the line:

| Variable | What it does |
|---|---|
| `$env:OFFDESK_ONLY = "hub"` / `"node"` / `"cli"` | install or update one part only |
| `$env:OFFDESK_VERSION = "v2026.1222.0"` | a specific Hub release |
| `$env:OFFDESK_INSTALL_DIR = "D:\tools\offdesk"` | somewhere else |
| `$env:OFFDESK_NO_SERVICE = "1"` | the binaries only; start nothing |
| `$env:OFFDESK_JOIN_URL = "…"; $env:OFFDESK_JOIN_TOKEN = "…"` | join a hub elsewhere: install the node, register this PC, keep the node running |

Downloaded and run as a file, the same options are parameters:
`.\install.ps1 -Only node -HubUrl https://… -Token …`.

The first time the hub listens on the network, Windows Defender Firewall asks
whether to allow it on private networks. Allow it, or phones on the same LAN
can't reach the hub.

## Update

`offdesk update` prints what is behind and the line to run for each part; on
Windows the line is the PowerShell one, e.g.

```powershell
$env:OFFDESK_ONLY="node"; irm https://offdesk.so/install.ps1 | iex
```

The installer moves a running `.exe` aside (`<name>.exe.old`) and restarts the
task, so updating never needs the hub stopped first. A remote update from the
app (Settings › machines) works the same way: the node downloads
`offdesk-node-windows-x64.exe`, swaps it in and has Task Scheduler restart it.

## How it differs from macOS and Linux

| | macOS / Linux | Windows |
|---|---|---|
| Terminals | tmux (or the pty-daemon with `OFFDESK_PTY_BACKEND=native`) | always the pty-daemon (`offdesk-node pty-daemon`), on ConPTY. It runs detached from the node, so restarting or updating the node keeps every terminal |
| Shell in a terminal | the login shell | PowerShell 7 (`pwsh.exe`) when installed, else Windows PowerShell; `OFFDESK_SHELL` overrides it (also on Unix) |
| Starting an agent | a POSIX line typed into the shell | `& offdesk-node.exe launch <file>`: the node writes the agent's environment and arguments to a private file and `launch` starts the agent with them, so a prompt with quotes or newlines arrives whole even through npm's `.cmd` wrappers (it runs their script with node directly). See `crates/machine/src/agent_launch.rs` |
| Agent reports (`offdesk run …`, hooks) | Unix socket `agent.sock` | the same socket file over Windows' AF_UNIX (`uds_windows`) |
| Service | launchd agent / systemd user unit | Task Scheduler logon task, restart on failure; the task's console is hidden and its output goes to `%LOCALAPPDATA%\offdesk\logs\<name>.log` |
| Config and data | `~/Library/Application Support/offdesk`, `~/.config/offdesk` | `%APPDATA%\offdesk` |
| Release assets | `offdesk-node-darwin-arm64` … | `offdesk-node-windows-x64.exe` … (`crates/protocol/src/release.rs`) |

Finding agents: the node looks on PATH (with PATHEXT, so `claude.exe` from the
native installer and `codex.cmd` from npm are both found), in
`%APPDATA%\npm` and in `~\.local\bin`.

## Not yet on Windows

- Offdesk Cloud's managed connection (reaching the hub from outside the LAN
  without a tunnel of your own) is macOS and Linux only for now; a Windows hub
  is reached on the LAN or through your own tunnel or VPN.
- One Offdesk per PC: the tasks are named `\Offdesk\offdesk-hub` and
  `\Offdesk\offdesk-node` for the whole machine, so a second Windows account
  on the same PC can't install its own.
- An agent's whole command line (prompt included) has to fit Windows' limit
  of 32,767 characters; a longer prompt than that doesn't start.
- The desktop app on Windows is still a client only: it does not bundle the
  hub and node as it does on macOS. Use the PowerShell line for a hub.
- Codex's `notify` hook is not passed when a Codex terminal is woken from
  hibernation (a typed resume line can't read a file in PowerShell); the screen
  adapter still sees when Codex works and stops.
- The agent browser (Chromium for agents) and routines' headless runs have no
  Windows-specific testing yet.
- The hub keeps the PC from idle-sleeping while it runs
  (`SetThreadExecutionState`, as `caffeinate -i` on macOS); the node's own
  keep-awake setting is macOS-only. Closing a laptop's lid still sleeps it.
- The tasks run while you are signed in, like a launchd agent. A PC that
  reboots unattended needs automatic sign-in for the hub to come back.

## CI

`ci.yml` › **Windows Hub** builds the three binaries on `windows-latest`, runs
the Windows unit tests, checks that both PowerShell versions parse the
installer, runs `e2e/windows-smoke.py` (a dev hub and a registered node; a task
handed to a fake npm-installed `claude` through `POST /api/agent-runs`, which
reports back with `offdesk run note` and `offdesk run done`), and installs with
`install.ps1` from a local copy of the binaries, checking that both logon tasks
exist and the hub answers.
