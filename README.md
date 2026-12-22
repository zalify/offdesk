<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/logo-dark.svg">
    <img src="docs/media/logo.svg" alt="Offdesk" height="48">
  </picture>
</p>

<p align="center">
  <img src="docs/media/hero-banner.png" alt="One terminal, shared by you and your agents. Any program in tmux, on all your machines, behind one hub you run." width="800">
</p>

<p align="center">
  <b>English</b> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="README.de.md">Deutsch</a> ·
  <a href="README.fr.md">Français</a> ·
  <a href="README.ja.md">日本語</a> ·
  <a href="README.ko.md">한국어</a> ·
  <a href="README.es.md">Español</a>
</p>

# Offdesk — self-hosted remote terminal for tmux and AI coding agents

**One terminal, shared by you and your agents.** Agents open, type into and
read terminals through the `offdesk` CLI; you watch the same terminals from
your phone and take the keyboard when they need you.

Access **Claude Code, Codex, OpenCode, or any terminal program** from a browser,
iPhone, Android phone, or desktop app. Offdesk connects clients to persistent
**tmux sessions** on your own macOS and Linux machines through one self-hosted
Hub. Commands run on the remote machine; clients stream terminal input and
output over WebSocket connections.

The app installs as **Offdesk**; this README calls the project Offdesk for
short. The command-line tools keep the `offdesk` name: the `offdesk` CLI, the
`offdesk-hub` server and the `offdesk-node` machine agent.

Use it to check an AI coding agent from your phone, resume a shell after a
network disconnect, or manage terminals on a Mac, Linux server, NAS, and VPS
from one interface. The machines running your Hub and sessions must stay online.

- **Persistent remote sessions:** reconnect to the same tmux terminal, including
  interactive CLIs, editors, build output, and shell history.
- **Multiple machines behind one Hub:** each `offdesk-node` connects outbound
  to the Hub; nodes need no inbound port or public IP.
- **Mobile terminal controls:** a key bar laid out as an even grid, with
  customizable shortcut keys, Shift+Tab, Shift combinations and Backspace
  repeat; the arrows, Enter and the keyboard toggle stay fixed. File
  attachments, and encrypted App pairing via QR code. Tap the terminal's name
  in the title bar to switch sessions; `[f]`, `[b]` and `[m]` beside it open
  files, the agent browser, and Machines & Hub.
- **CLI automation:** open a terminal, send input, wait for output, and read
  results with `offdesk open / send / wait / read` and JSON output. Terminals
  an agent opened are marked as such in the apps.
- **Self-hosted deployment:** Rust binaries or Docker on macOS/Linux, with
  SQLite storage and the web UI embedded in the Hub binary.
- **Encrypted App connections:** end-to-end encryption between paired Apps
  and the Hub. Ordinary browser access uses a separate sign-in flow; public
  browser access needs HTTPS and authentication.

The Hub, node, CLI, and the protocol and encryption crates in this repository
are **MIT licensed**; the Web UI and the desktop and phone apps are
source-available under **FSL-1.1-MIT** ([License](#license)).
Self-hosting needs no vendor account. Optionally, the hosted **Offdesk**
([offdesk.so](https://offdesk.so)) provides managed remote access as a separate,
closed-source service. Its open-source
local connector checks encrypted reachability and automatically restarts after
sustained tunnel failures, with backoff for extended outages.

Questions, setups that did not work, things you want it to do:
[Discord](https://discord.gg/aFUu6VMzc).

## Download

| | | |
|---|---|---|
| **macOS** | [offdesk.so/mac](https://offdesk.so/mac) | One dmg for Apple silicon and Intel, signed and notarized. Can be the hub. |
| **Windows** | [offdesk.so/windows](https://offdesk.so/windows) | x64 `.msi`. A client. |
| **Linux** | [offdesk.so/linux](https://offdesk.so/linux) | x64 `.AppImage`; `.deb` and `.rpm` on [the release page](https://offdesk.so/desktop). A client. |
| **iPhone / iPad** | [Join TestFlight](https://testflight.apple.com/join/rV4ktaGv) | Use the App for encrypted pairing; a browser can use the Hub sign-in link. |
| **Android** | [offdesk.so/apk](https://offdesk.so/apk) | `arm64-v8a`; [`/apk/universal`](https://offdesk.so/apk/universal) if unsure. |
| **Hub, node, CLI** | `curl -fsSL https://offdesk.so/install \| sh` | Linux and macOS, x64 and arm64. For a NAS, a VPS, anything without a screen. |
| **Hub, node, CLI on Windows** | `irm https://offdesk.so/install.ps1 \| iex` | Windows 10 1809+ and 11, in PowerShell, no WSL. See [docs/windows.md](docs/windows.md). |

Every link follows the newest release of that kind. The Windows and Linux desktop
apps are clients; a Windows PC hosts a Hub with the PowerShell line above, and
Linux with the install script (tmux installed separately).

## Documentation

- [macOS installation and phone pairing](https://offdesk.so/docs/mac)
  ([中文图文指南](https://offdesk.so/zh/docs/mac))
- [LAN setup](docs/setup-lan.md) and [public access with HTTPS, OAuth, or Tailscale](docs/setup-public.md)
- [End-to-end encrypted App connections](docs/encrypted-connections.md) and
  [optional remote access through Offdesk (offdesk.so)](docs/managed-connections.md)
- [Localhost web previews](docs/web-previews.md): opt-in forwarding with a
  dedicated preview domain and HTTPS ingress, separate from terminal E2EE
- [HTML file previews](docs/html-file-previews.md): open an `.html` file of a
  machine as a page in the desktop or Android app
- [Customize terminal keys](docs/terminal-keys.md): key placement, Shift combinations
  and backward deletion without reopening the system keyboard
- [Agent browser](docs/agent-browser.md): a Chromium on a machine that
  agents drive with `offdesk browser`, and hand to you when they need a person
- [Build from source](docs/building.md) · [Security model](SECURITY.md)
- [Release notes and version history](https://github.com/zalify/offdesk/releases)

## Install

Start with the illustrated Mac setup guide: [English](https://offdesk.so/docs/mac) ·
[简体中文](https://offdesk.so/zh/docs/mac). It includes real App screenshots,
phone pairing, first-terminal steps, and the scope of our clean-account testing.

On the machine that stays on — a Mac, a NAS — which is usually also the first
machine you want to reach.

**On a Mac:** download the app from [offdesk.so/mac](https://offdesk.so/mac)
(signed and notarized, one dmg for Apple silicon and Intel). Open it and it
asks one question: which machine is this? Choose **The one that stays on** and
it installs the hub, the node and tmux as services that run at login and
restart if they stop, registers this machine, and shows the code your phone
scans. The app stays in the menu bar, where the phone code, the hub address and
**Add a machine** live. Choose **Just connecting** and it is a client of a hub
somewhere else, like the phone.

**On a NAS, a VPS, or anything without a screen:**

```bash
curl -fsSL https://offdesk.so/install | sh
```

On Windows, in PowerShell ([docs/windows.md](docs/windows.md)):

```powershell
irm https://offdesk.so/install.ps1 | iex
```

That one line installs the three binaries — the **hub**, the **offdesk-node**
agent, and the **CLI** — into `~/.local/bin` for Linux and macOS on x64 and
arm64 (`%LOCALAPPDATA%\offdesk\bin` on Windows, where the services are logon
tasks in Task Scheduler), then starts the hub as a service that runs at login and restarts if it
stops, registers this machine with it, and prints a link that signs you in:

```
  offdesk is running at http://192.168.1.10:4317
  data: /Users/you/Library/Application Support/offdesk
  It starts at login and restarts if it stops. Logs: ~/Library/Logs/offdesk/offdesk-hub.stdout.log

  This machine is registered as "studio" and its node runs as a service
  too, so the first terminal you open is a shell right here.

  Scan this with your phone's camera (good for 15 minutes), or open the link:

    █▀▀▀▀▀█ ▀▄█ ▄ █▀▀▀▀▀█
    …

    http://192.168.1.10:4317/?token=eyJhbGciOi…
```

Scan the code with your phone, or open the link on this machine (it opens in
your browser by itself when you are at the terminal), and you are the hub's
owner, looking at a terminal on this machine. The web UI is inside the
binary; there is nothing else to install and nothing to configure. On a Mac
the hub also keeps the machine from idle-sleeping while it runs
(`--allow-idle-sleep` to opt out; the display and the lid are unaffected).

To see the link and the code again, from any terminal on that machine:

```bash
offdesk-hub link
```

(`offdesk link` does the same once the CLI is set up, and opens a remote
hub's address when there is no hub on this machine.)

The link signs in whoever has it, so keep it off shared terminals. It stops
being printed once you configure GitHub or Google sign-in — which you want the
moment the hub is reachable from outside your network:
[docs/setup-public.md](docs/setup-public.md).

The address in the link is the one a phone on your Wi-Fi can reach; a VPN or
a proxy in TUN mode does not fool it. If it still prints one you cannot reach,
start the hub with `OFFDESK_BASE_URL=http://<this machine's LAN IP>:4317`.

Installer flags: `--no-service` installs the binaries and stops, and the
same `offdesk-hub service install` is then yours to run; `--node-only`,
`--hub-only` and `--cli-only` install one binary; `--prefix <dir>` installs
elsewhere; `--system` uses `/usr/local/bin` (that step, and only that step,
asks for sudo). `offdesk-hub` on its own runs the hub in the foreground, for
Docker and for watching the logs. To build from source instead:
[docs/building.md](docs/building.md).

### Or in Docker

What a NAS usually wants:

```bash
git clone https://github.com/zalify/offdesk && cd offdesk
JWT_SECRET=$(openssl rand -hex 32) docker compose up -d --build
```

That binds `127.0.0.1:4317` and keeps its database in the `offdesk-data`
volume. Set `JWT_SECRET` yourself here — a container that generates one keeps
it in the volume, and losing the volume signs everybody out.

<!-- TODO(ryan): the container workflow already publishes
     ghcr.io/zalify/offdesk-hub on every push to main, but the package is
     private — an anonymous `docker pull` gets 401. Make it public
     (github.com/orgs/zalify/packages -> offdesk-hub -> Package settings ->
     Change visibility) and the clone-and-build above becomes:

       docker run -d --name offdesk-hub -p 4317:4317 \
         -e JWT_SECRET=$(openssl rand -hex 32) \
         -v offdesk-data:/app/data ghcr.io/zalify/offdesk-hub:main -->

## How it works

The Hub routes terminal traffic between clients and registered nodes. Each node
keeps an outbound WebSocket connection to the Hub and runs tmux locally.
Both the Hub and the nodes serving active sessions need to stay online.

| Component | Technology | Responsibility |
| --- | --- | --- |
| Hub | Rust, Axum, SQLite | Authentication, machine registry, terminal routing, embedded web UI |
| Node | Rust, tmux, WebSocket | Persistent terminals on each macOS or Linux machine |
| Web client | React, TypeScript, xterm.js | Interactive terminal rendering in the browser |
| Native apps | Tauri, shared web UI | Desktop/mobile client, QR pairing, encrypted native transport |
| CLI | Rust, JSON output | Scriptable terminal control for developers and coding agents |

1. **Hub** — `offdesk-hub`. One process on the machine that stays on, SQLite
   beside it, the web UI baked in. It knows every machine you own, and it is
   the only address a client ever needs.
2. **Node** — `offdesk-node`, and tmux. On every machine you want to reach,
   the hub's own machine included. It dials out to the hub and keeps one
   WebSocket open, so nothing on it needs an inbound port or a public IP: a
   laptop behind a hotel router and a NAS behind a home NAT both show up in
   one list. Every terminal is a tmux session on the machine that owns it. It
   outlives the app, the network, and you walking away. Uninstall Offdesk,
   ssh in, `tmux attach`, and your sessions are still there.
3. **Client** — anything that talks to the hub. A browser tab, the iPhone or
   Android app, the desktop app, the `offdesk` CLI, another agent on another
   machine. A client never touches a node directly; it asks the hub for a
   machine, and the hub brokers bytes between it and tmux. That is why two
   screens can share one terminal: whoever typed last holds the keyboard,
   everyone else watches live.

```
      clients                   hub                       nodes
  ┌────────────────┐      ┌──────────────┐        ┌──────────────────────┐
  │ browser, phone │      │ offdesk-hub  │        │ offdesk-node         │
  │ desktop app    │◄────►│              │◄──────►│   tmux ── claude     │
  └────────────────┘  WS  │  Axum + WS   │   WS   │   tmux ── vim        │
                          │  SQLite      │        │   tmux ── htop       │
  ┌────────────────┐      │              │        └──────────────────────┘
  │  offdesk CLI   │◄────►│  control     │        ┌──────────────────────┐
  │  another agent │  WS  │  lease       │◄──────►│ offdesk-node (NAS)   │
  └────────────────┘      └──────────────┘   WS   └──────────────────────┘
```

Two screens on one terminal is the same picture twice: the desk's browser and
the phone are both clients of the one hub, attached to the one tmux session.

**Who may type.** The desk and the phone attach to the same tmux session and
see the same bytes. The control lease decides who may type: it is held per
(user, machine), and sending input claims it — last writer wins, no queue.
Everyone else keeps receiving output but their keystrokes, resizes, and image
pastes are dropped: they are watching, live, not disconnected. Reading and
waiting never claim it. The lease is held in memory, so it does not survive a
hub restart. Because tmux runs with `window-size manual`, a phone attaching
never resizes the desk.

### Adding a machine

The machine the hub runs on is registered by the install. For every other
machine you want to reach, open the hub in a browser and choose **Add a machine**
in the machine switcher (a fresh hub with no machine yet lands on that page
by itself). It shows one line, with a token filled in:

```bash
curl -fsSL https://offdesk.so/install | sh -s -- --hub-url ws://192.168.1.10:4317/ws/machine --token <token>
```

Paste it into a terminal on the new machine. It installs the agent alone,
registers the machine with your hub, and keeps the agent running as a
service — a systemd user service on Linux, a launchd agent on macOS. tmux is
required; the agent checks for it at startup and exits if it is missing.

`<token>` is a registration token: the hub mints one for each new machine,
and it is the only thing tying a node to your hub. You do not type it by
hand; it is on the line the page shows. Each token works once and expires 24
hours after it is issued; generate another for the next machine. The same
line also moves a machine from one hub to another, and re-registers the
machine the hub runs on if the install left it on a hub it already belonged
to.

By hand, the line is `offdesk-node register --hub-url … --token …` followed
by `offdesk-node service install`. Registering restarts an agent service that
is already installed, so the new hub takes effect at once.

`service install` keeps it running across reboots — a systemd user service on
Linux, a launchd agent on macOS. `offdesk-node start` runs it in the
foreground instead.

On macOS, a running node prevents automatic idle system sleep by default so it
stays reachable. The display may still turn off, and closing a laptop lid,
choosing Sleep, or a critically low battery can still put the Mac to sleep. To
opt out, add `"prevent_idle_sleep": false` to
`~/Library/Application Support/offdesk/machine.json`, then restart the node
with `offdesk-node service restart` (or stop and start a foreground node).

## Two setups

The same binaries either way. The only question is whether your phone can
already reach the hub's address.

- **At home, off the desk** — hub on your Mac or NAS, phone on the same Wi-Fi.
  No TLS, no domain. → [docs/setup-lan.md](docs/setup-lan.md)
- **Away from home** — hub on a VPS behind Caddy, at home behind a Cloudflare
  Tunnel, or on your tailnet. The guide compares them by who ends up able to
  read your traffic. → [docs/setup-public.md](docs/setup-public.md)

## Troubleshooting

- [Local network works, but Remote connection is Unreachable](docs/troubleshooting/remote-connection.md)

## On your phone

The browser is the whole client. Open the hub's URL and you are there, on
any phone. A full terminal with a key bar for Ctrl-C, Esc, Tab and the
arrows, because agents ask questions and builds need a Ctrl-C. The keys form
an even grid: `↑` sits above `↓`, and the arrows, Enter and the keyboard
toggle never move. The rest can be rearranged in Settings
([customize terminal keys](docs/terminal-keys.md)).

The title bar shows the terminal you are in, its machine, and whether you are
in control or watching. Tap the terminal's name for the session switcher,
where new terminals start too. Beside it, `[f]` opens the machine's files
(from the `[m]` menu on the narrowest phones), `[b]` the agent browser, and
`[m]` Machines & Hub.

When Claude Code or Codex in another terminal asks for a confirmation, a strip
under the title bar lists it. Tap a terminal to open it, or its `[enter]` to
confirm the currently selected option while keeping your current view. The
terminal you are in gets a waiting card above the keys instead. See
[terminal attention and input behavior](docs/terminal-attention.md) for detection
limits and which components need updating.

Three packaged clients also ship:

- **iPhone / iPad** — join the [public TestFlight beta](https://testflight.apple.com/join/rV4ktaGv).
  Open **Scan QR Code** in the App and scan the Hub's encrypted pairing code.
  Encrypted connections use the App's own signed interface, which updates
  over the air like the desktop and Android apps (from 0.9.2); the app itself
  updates through TestFlight. One build works with any hub. Two switches on the
  phone can stand in the way of a hub on the LAN, and the app names them when
  they do: Local Network, and on phones sold in China, Wireless Data. Built
  from `v*` tags and released together with the hub.
- **Android** — an APK from [offdesk.so/apk](https://offdesk.so/apk), which always
  points at the newest app build (`/apk/universal` for the universal one);
  take `arm64-v8a` on a modern phone, `universal` if unsure. Sideload it; it
  provides in-app update checks, clipboard and encrypted pairing. On first
  launch it scans the code the hub shows — on the terminal at install, under
  the Phone button, or `offdesk-hub link` — and is signed in; one APK works
  with any hub, nothing about a hub is compiled into it. The address can also
  be typed, and the sign-in link pasted.
- **Desktop** — macOS ([offdesk.so/mac](https://offdesk.so/mac), signed
  and notarized), Windows ([/windows](https://offdesk.so/windows)) and Linux
  ([/linux](https://offdesk.so/linux)), with an auto-updater. tmux-style tabs,
  pane headers that show who opened a terminal, and a status line that shows
  a terminal waiting on you. On a Mac it can be the hub — see
  [Install](#install); on Windows and Linux it is a client, and asks for the
  hub's link. Built from `v*` tags and released together with the hub.

To build any of them yourself: [docs/building.md](docs/building.md).

### Bring your own agent

Offdesk does not wrap an agent or speak its protocol. It hands you the terminal
the agent is already running in, with your own subscription, your own config,
your own dotfiles. Anything that runs in tmux runs here: Claude Code, Codex,
OpenCode, Gemini CLI, Aider, vim, htop, a build that takes an hour. No
agent-specific integration is required for terminal access.

On Linux and macOS, the node also recognizes local Codex session names for
the terminal list, even when Codex only puts the project name in its terminal
title. This needs no Codex configuration change. It reads metadata for the
session held open by that pane's Codex process; if the session cannot be
identified or its metadata is unavailable, the normal terminal title is used.

## For agents

One token, and any agent can drive any machine you own. Any script, or any
agent on any machine, can **open** a terminal on any other machine registered
to your hub, **send** keystrokes into it, **wait** on it, and **read** it
back. Not an agent session: a terminal, so whatever you drive is whatever you
would have run by hand.

```bash
T=$(offdesk open nas --cwd ~/projects/foo --cmd claude --json | jq -r .id)
offdesk send $T "fix the type errors in src/auth.ts; stop when tests pass"
offdesk wait $T --silence 5000 --timeout 600     # or --pattern '❯' to await a prompt
offdesk read $T --lines 80                       # collect the result
offdesk kill $T --yes
```

### Setting up the CLI

The installer already placed it. Create an API token in the web UI (Settings →
API tokens → Create), then either write it to a config file:

```toml
# ~/.config/offdesk/config.toml  (chmod 600)
# macOS: ~/Library/Application Support/offdesk/config.toml
url   = "https://your-hub.example.com"
token = "odk_..."
```

or export `OFFDESK_URL` and `OFFDESK_TOKEN`. `--url` and `--token` override
both.

### Commands

```
offdesk machines [--all] [--json]               # list machines (default: online; --all includes offline)
offdesk machines rm <id|name> [--yes]           # forget a registered machine
offdesk ls [--machine <id>] [--json]            # list terminals: id, title, group, cwd, size, reachable, opened by
offdesk open <machine> --cwd <dir> [--cmd <shell command>] [--group <name>] [--label <name>] [--json]
offdesk read <term> [--lines N] [--json]        # capture the current screen as text
offdesk read --all [--machine <id>] [--lines N] [--json] [--concurrency N] [--include-unreachable]
                                                # batch-capture every terminal's screen in one call
offdesk send <term> <text...> [--no-enter]      # type text (Enter appended by default)
offdesk key  <term> <KEY>...                    # Enter Esc Tab BTab Up Down Left Right C-c C-d F1-F12 ...
offdesk wait <term> [--pattern <regex>] [--silence <ms>] [--timeout <sec>]
offdesk kill <term> [--yes]
offdesk layout equalize --group <name|cwd:path> [--machine <id>] [--json]
                                                # rebalance a group's pane splits evenly; web clients update live
offdesk layout rotate --group <name|cwd:path> [--machine <id>] [--json]
                                                # flip every split between side-by-side and stacked
offdesk browser open [URL] [--machine M] [--private] [--json]   # open a node's Chromium tab (--private: fresh isolated context); prints its id
offdesk browser ls [--machine M] [--json]           # list agent browsers
offdesk browser goto|snapshot|click|fill|upload|press|dialog|wait|screenshot|close <browser> ...
                                                # drive it; see docs/agent-browser.md
offdesk browser handoff <browser> --reason "Please log in" [--wait]   # ask a person for help
offdesk browser wait-control <browser>          # block while a person controls it (exit 1 on timeout)
offdesk browser take <browser> --reason "..." [--force]   # take control back from a person
offdesk mcp                                     # the agent browser and agent runs (list_runs, get_run, answer_request, start_run) as MCP tools: claude mcp add offdesk-dev -- offdesk mcp
offdesk fetch <path>... [--plain]               # print click-to-download links (OSC 8) for files/folders on this machine; max 20 MiB per file; no hub token needed
offdesk link [--no-open]                        # open the hub in a browser; on the hub's machine, the sign-in link + code
offdesk runs [--all] [--waiting] [--machine <id>] [--json]
                                                # agent runs: which coding agent each terminal runs and what it's doing
offdesk agents hooks install|uninstall [--agent claude|codex] [--print]
                                                # add (or remove) Claude Code hooks and Codex's notify that report each session's state; your own hooks and notify program stay
offdesk run note|blocked <text>                 # from an agent in an Offdesk terminal: report progress, or that it needs help
offdesk run done <summary> [--link <url>]       # ... or that the work is finished; no hub token needed
offdesk run check <item...>                     # ... or that it finished checklist items of its task (number or words); the Hub ticks a local task, Cloud its own
offdesk answer <run> --approve | --decline | --option <id> | --text <words>
                                                # answer an agent run waiting on you; typed into its terminal for you
offdesk start <machine> --agent claude|codex --cwd <dir> [--prompt <text> | --prompt-file <path>]
        [--label <name>] [--ref <id>] [--mode ask|accept-edits|plan|auto]
                                                # start an agent in a new terminal with its first message; it asks for permissions unless --mode auto
offdesk tokens [--json]                         # API tokens and what each may do
offdesk tokens create <name> [--scope runs:read,runs:answer,runs:approve,runs:start] [--content metadata|requests|notes]
        [--dir <folder>]... [--agent claude|codex]... [--machine <m>]... [--production] [--max-starts N] [--max-answers N] | --full
                                                # a token for a program: agent runs only (default runs:read), or --full; printed once
offdesk tokens rm <token>                       # delete one; offdesk tokens audit [<token>] shows what tokens did and were refused
offdesk webhooks [--json]                       # webhooks: agent run events POSTed to a URL (docs/webhooks.md)
offdesk webhooks add <name> <url> [--event run.request,run.ended,...] [--content ...] [--machine <m>]... [--production]
                                                # prints the signing secret once
offdesk webhooks test|on|off|rm|deliveries <webhook>
offdesk bridges [--json]                        # bridges: servers the hub keeps connected, which see runs and act within what you allow
offdesk bridges add <name> <wss-url> --code <pairing code> [--scope ...] [--content ...] [--dir ...]... (docs/agent-bridge-protocol.md)
offdesk cloud login [--key odk_...]             # Offdesk Cloud (offdesk.so): save its API key (offdesk.so › Settings › API keys); its own key, not the hub's
offdesk cloud whoami [--json]                   # who the key acts for, and their teams
offdesk cloud comments <task> [--json]          # a task's comments, oldest first (OFF-146, or zalify/OFF-146)
offdesk cloud comment <task> <text...>          # comment on it; @username notifies people; `-` reads the text from stdin
offdesk cloud check <task> [items...] [--undo]  # tick a Cloud task's checklist (`- [ ]` lines) by hand, with your Cloud key. No items: list them
offdesk cloud logout                            # forget the key. `odc ...` is short for `offdesk cloud ...`
offdesk bridges on|off|rm <bridge>              # off and rm hang up at once
```

- Machines and terminals are addressed by **id prefix** (first column of `ls`);
  ambiguous prefixes list candidates.
- Terminals the CLI opens are marked "opened by agent" in the apps and in
  `ls`, named by `--label` or else the API token's name, so you can tell them
  from your own. Terminals opened in an app are not marked.
- Exit codes: `0` success or wait condition met · `1` wait timed out ·
  `2` usage/config/network error · `3` an agent browser command was refused
  because a person controls the browser. `--json` on every command that prints.
- `--lines N` means "the last N rendered lines of the current screen" (after
  trailing blank lines are trimmed) in both text and JSON mode; JSON also
  reports `lines_total` (pre-slice count) and `truncated`.
- All printed and serialized output is sanitized — control bytes stripped,
  `\n`/`\t` and Unicode kept. Safe to pipe to `jq`.
- `send` types the text, then sends Enter as a **separate delayed frame**
  (150 ms plus 60 ms per newline, capped at 800 ms) so TUI apps that treat
  multi-line bursts as pastes still submit. `--no-enter` sends the text frame
  only.
- `read --all --json` lists **reachable terminals only** by default, with
  `skipped_unreachable_count` at the top level; `--include-unreachable`
  restores their `{"error":"unreachable"}` entries. Each captured entry carries
  `pane_title`, `title_source` (`osc`/`process`/`none`), `foreground_process`
  (`{has_foreground_process, process_name}`, null on lookup failure),
  `activity` (`active`/`quiet`/`idle`) and `idle_ms` — activity is observed
  during the capture window only. `cwd` is live (tmux `pane_current_path`), not
  creation-time.

### Semantics you must know

1. **`send`/`key` claim control** (last-writer-wins). Other clients on the same
   account become view-only until a human reclaims. Read first if a human might
   be typing. The CLI also claims the lease for `open` and `kill`.
2. **`read`/`wait` are pure watchers.** They never claim control and never
   disturb other clients — tmux runs `window-size manual`, so attaching does
   not resize anyone's view.
3. **`read` sees the current screen only**, reconstructed from tmux's attach
   repaint. It cannot see scrollback. For long output, have the agent in the
   session write a file and read that.
4. **Don't poll with repeated `read`** — each call costs an attach, about a
   second. Hold a `wait` for the condition instead.
5. **For an overview of every terminal, use `read --all`.** Do not loop N CLI
   processes over `read`: it is N×(TLS + attach), and a consumer that doesn't
   drain stdout concurrently can deadlock on the pipe buffer.
6. `REACHABLE=no` terminals belong to offline machines and can't be attached.
   `read --all` skips them and reports the count on stderr and as
   `skipped_unreachable_count` in JSON.
7. **A token is remote code execution on every registered machine.** Mint one
   per agent, name it, and revoke it individually when you're done.

## How it compares

The tools that gather several machines into one place hand you a chat; the
ones that hand you a real terminal run one server per machine. Every cell
below is from the vendor's own docs, sourced in the comment under the table.
Checked 2026-09-01; these products move fast, so re-check before relying on
any row.

| | Any terminal program | Machines per hub | Traffic goes through | Agents can drive it via CLI | Self-hosted |
|---|---|---|---|---|---|
| **Offdesk** | Anything that runs in tmux | Any number, one URL | Your own hub | `open` / `send` / `wait` / `read` | Yes, MIT |
| Claude Code Remote Control | No — a Claude Code session, not a terminal | Sessions from several machines in one list | Anthropic's servers; transcript stored there | Not documented | No |
| VibeTunnel | Yes — `vt <any command>`, `vt --shell` | One server per machine | Your choice: LAN, Tailscale, ngrok, Cloudflare | Launches commands only; no send/read/wait against a running session | Yes, MIT |
| Happy Coder | No — wraps `claude` and `codex` | Several; `spawn --machine`, `machines` | slopus cloud by default, end-to-end encrypted | `create` / `send` / `history` / `wait` | Optional, MIT |
| Omnara | Agent sessions; no raw terminal documented | Several at once per agent | `api.omnara.com` by default | CLI and REST: `POST .../inputs`, SSE timeline | Optional, Apache-2.0 |
| Orca | Yes — real terminal, 30+ CLI agents | One server per machine; SSH worktrees reach out from it | Orca Relay by default, or direct on the LAN | `orca terminal create/send/read/wait` | Yes, MIT |

<!-- Sources, checked 2026-09-01.

Offdesk: docs/facts.md in this repo.

Claude Code Remote Control — https://code.claude.com/docs/en/remote-control
  Terminal: it connects claude.ai/code and the Claude app to "a Claude Code
    session running on your machine"; the surface is the conversation.
  Machines: "Open claude.ai/code or the Claude app and find the session by
    name in the session list"; auto-generated names are prefixed with the
    machine hostname.
  Traffic: "it registers with the Anthropic API and polls for work. When you
    connect from another device, the server routes messages between the web or
    mobile client and your local session" and "the session transcript ... is
    stored on Anthropic servers".
  CLI: no CLI for driving a Remote Control session is documented.

VibeTunnel — https://github.com/amantus-ai/vibetunnel
  Terminal: "Run any command in the browser", `vt --shell` for an interactive
    shell. Machines: one Node server per machine; no multi-machine
    orchestration documented. Traffic: README lists Tailscale, ngrok,
    Cloudflare Quick Tunnel, Pinggy, Pangolin, or the local network.
  CLI: `vt` is "a bash script that internally calls `vibetunnel fwd`" and
    launches a new session; the only other verbs are `follow`, `unfollow`,
    `title`. Licence: MIT.

Happy Coder — https://github.com/slopus/happy
  Terminal: "Start using `happy` instead of `claude` or `codex`".
  Machines + CLI: happy-agent provides `machines`, `spawn --machine <id>`,
    `create`, `send`, `history`, `wait` —
    https://github.com/slopus/happy/tree/main/packages/happy-agent
  Traffic: default server is happy-api.slopus.com, end-to-end encrypted;
    self-hosting at https://happy.engineering/docs/guides/self-hosting/
    Licence: MIT.

Omnara — https://github.com/omnara-ai/omnara and https://docs.omnara.com/api/overview
  Terminal: the API is scoped to agent sessions; no raw shell access is
    documented. Machines: "An agent can run with no machines or use several at
    once. These can be sandboxes, your own machines, or both."
  Traffic: "Hosted routes live under: https://api.omnara.com/v1", and
    "Self-hosted deployments serve the same API from their own origin".
  CLI: "Use Omnara programmatically via the CLI, Typescript CLI, or REST API".
  Licence: Apache-2.0.

Orca — https://github.com/stablyai/orca and https://www.onorca.dev/docs
  Terminal: "anything that runs in a terminal will run inside Orca".
  Machines: https://www.onorca.dev/docs/remote-servers — `orca serve` runs
    headless and "agents keep running when the client laptop sleeps or
    disconnects", but "A Remote Orca Server is tied to a single machine ...
    one server cannot reach or manage other machines"; SSH worktrees are how
    it reaches out to another box.
  Traffic: https://www.onorca.dev/docs/mobile — "Prefer Orca Relay for pairing
    when it is available — sign-in is required for Relay only"; LAN pairing is
    the alternative.
  CLI: https://www.onorca.dev/docs/cli/overview — `orca terminal list, read,
    send, wait, create, split`. Licence: "Orca is free and open source under
    the MIT License."
-->

### What the table says

The field splits in two, and the split is not about quality.

**Fan-in, but a conversation.** Claude Code Remote Control, Happy Coder, and
Omnara all let several machines report to one place. What you get there is an
agent session, not a terminal — which is the right trade if the agent is all
you wanted.

**A real terminal, but one server per machine.** VibeTunnel and Orca both give
you a genuine terminal. Both run one server per machine: VibeTunnel by design,
Orca because a Remote Orca Server is tied to a single host and reaches other
boxes over SSH.

Offdesk is the combination: walk away from any machine you own and pick up the
real terminal from your phone, through a server you run. Each of the five drops
one of those three — the agent, the machine, or the server.

That is the only claim this table supports, and it is narrower than "better".
If you want parallel git worktrees, diff review, and a browser and emulator
harness around your agents, **Orca** does far more than Offdesk and is also
MIT. If you want one machine's terminal in a browser with the least possible
setup, **VibeTunnel** is a smaller thing to run. If you only ever drive Claude
Code and want zero setup, **Remote Control** is already in your CLI.

## Security

**A token is remote code execution on every registered machine.** It opens
terminals and types into them, and a terminal runs whatever your shell runs.
Treat one like an SSH key, not an API key.

What the hub gives you to contain that:

- **One token per agent.** Every token has a name you choose at creation.
- **Individual revoke.** Deleting one token does not touch the others.
- **Last used.** Every token records the last time it authenticated, so you can
  tell which ones are live.
- Tokens are stored as SHA-256 hashes. The plaintext is shown once, at
  creation, and is not recoverable.

The sign-in link the hub prints signs in whoever has it; treat it like a
password. The control lease is not a security boundary, and it does not stop
anyone holding a valid token.

Threat model, what the control lease does and does not prevent, and what the
hub keeps in SQLite: [SECURITY.md](SECURITY.md).

## Questions, answered

**Is Offdesk an SSH client?** Offdesk uses its own Hub/node WebSocket transport.
Install `offdesk-node` on a machine to expose its tmux sessions through the Hub;
Offdesk does not connect to an arbitrary SSH server. You can still use SSH
separately to administer that machine or attach to its tmux sessions.

**Do terminals survive a browser or phone disconnect?** tmux runs on the node,
so closing a client or losing its network connection does not end the session.
Reconnect to the same terminal when the Hub and node are reachable again.
A host shutdown or reboot is different: tmux does not preserve running processes
across a reboot.

**Do I need an account?** Self-hosting needs no vendor account: installation
creates a local user and a sign-in link. Optional remote access through the hosted
Offdesk (offdesk.so) uses a separate sign-in.

**Does my traffic go through offdesk.so?** Direct LAN connections go to your
Hub. Optional remote access through Offdesk (offdesk.so) routes encrypted App
traffic through a managed address under `*.relay.offdesk.cloud`. A self-managed tunnel uses its provider.
[Encrypted pairing](docs/encrypted-connections.md) protects terminal content
between the App and Hub; an ordinary browser sign-in link is a different mode.

**Is it only for Claude Code?** It is a terminal. Claude Code, Codex, OpenCode,
a build that takes an hour, or vim — whatever runs in tmux runs here, and
Offdesk does not know or care which.

**What about iPhone?** There is an app, on TestFlight for now — see
[On your phone](#on-your-phone). Without it, the browser is the whole client:
scan the hub's code with the camera, and add the page to the home screen.
Android has an app too. Use the in-app scanner for encrypted pairing codes;
use the ordinary sign-in link when connecting through a browser.

**What if two people type at once?** The control lease decides who may type.
Sending input claims it — last writer wins, no queue. Everyone else keeps
receiving output, so they watch live instead of being disconnected.

## Community

[Discord](https://discord.gg/aFUu6VMzc) for questions and setups; GitHub
[issues](https://github.com/zalify/offdesk/issues) for bugs.

## License

Everything under `crates/` (the Hub, node, CLI, and the protocol and
encryption crates) and `packages/shared` is MIT. The Web UI (`packages/app`)
and the desktop, Android and iOS apps (`packages/desktop`) are under the
Functional Source License, FSL-1.1-MIT: you can read, audit, build, modify and
use them, including at work, but not offer them as a competing product, and
each version becomes MIT two years after its release. Versions up to 0.25.0
are entirely MIT. See [LICENSE](LICENSE) and [TRADEMARKS.md](TRADEMARKS.md).
The optional hosted Offdesk service (offdesk.so) is maintained separately and
is not included here.
