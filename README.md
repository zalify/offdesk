<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/logo-dark.svg">
    <img src="docs/media/logo.svg" alt="Offdesk" height="48">
  </picture>
</p>

<h1 align="center">Hire a whole AI team.<br>Leave the work to them.</h1>

<p align="center">
  <a href="https://offdesk.so">Website</a> ·
  <a href="#get-started">Get started</a> ·
  <a href="#design-decisions">Design decisions</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="https://offdesk.so/discord">Discord</a>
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

<p align="center">
  <img src="site/public/_site/shots/results-en.webp" alt="Offdesk on desktop: messages on the left, a chat with the Designer Agent in the middle, and the two homepage versions it made on a canvas, one above the other." width="880">
</p>

<p align="center">
  <img src="site/public/_site/shots/messages-small-en.webp" alt="The message list on a phone: four Agents at the top, two things waiting for you, then chats by day." width="32%">
  <img src="site/public/_site/shots/phone-eng-en.webp" alt="A phone chat with the Engineer Agent, which fixed a sign-in bug and asks when to deploy." width="32%">
  <img src="site/public/_site/shots/phone-outputs-en.webp" alt="The Artifacts page on a phone: docs and a canvas marked with the Agent that made them, and a table." width="32%">
</p>

Offdesk runs a team of AI Agents on your own computers. Each Agent has a role, rules, and memory, and works through Claude Code, Codex, or Antigravity: the coding CLIs you already installed, signed in to your own subscriptions. Agents take tasks, hand work to each other, and leave docs, tables, and canvases that you open on your computer or phone.

Offdesk is open source and self-hosted, and no account is needed on your local network. This README covers how Offdesk is built and why; for a product tour, see [offdesk.so](https://offdesk.so).

## Get started

Install Offdesk on the computer that stays on, create an Agent, and scan the QR code with your phone.

| | | |
|---|---|---|
| **macOS** | [offdesk.so/mac](https://offdesk.so/mac) | Universal `.dmg`, signed and notarized. Hub or client. |
| **Windows** | [offdesk.so/windows](https://offdesk.so/windows) | x64 `.msi`. Client; to host a Hub, use the PowerShell line below. |
| **Linux** | [offdesk.so/linux](https://offdesk.so/linux) | x64 `.AppImage`; `.deb` and `.rpm` on the [release page](https://offdesk.so/desktop). Hub or client; a Hub needs tmux. |
| **iPhone** | [TestFlight](https://testflight.apple.com/join/rV4ktaGv) | |
| **Android** | [offdesk.so/apk](https://offdesk.so/apk) | arm64; [universal APK](https://offdesk.so/apk/universal) if unsure. |

To install without the desktop app on a NAS, a VPS, or a headless box:

```bash
# macOS, Linux
curl -fsSL https://offdesk.so/install | sh
```

```powershell
# Windows 10 1809+ and 11, no WSL
irm https://offdesk.so/install.ps1 | iex
```

The installer puts the Hub, the node, and the CLI on the machine, runs them as services, registers this machine, and prints a sign-in link with a QR code. That link signs in whoever has it. See [docs/self-hosting.md](docs/self-hosting.md) for installer options, Docker, and adding machines. For network setup, read [docs/setup-lan.md](docs/setup-lan.md) for LAN access, [docs/setup-public.md](docs/setup-public.md) for connecting from outside your network, and [docs/windows.md](docs/windows.md) for Windows hosts.

## Design decisions

Eight decisions shape the code. Each one says what it costs or where it stops.

### Agents run the real CLI

An Agent is Claude Code, Codex, or Antigravity running in a real terminal session on your machine: tmux on macOS and Linux, or Offdesk's own PTY daemon on ConPTY on Windows. Offdesk starts the engine and types into it directly. Because it does not reimplement the engine loop or proxy model calls, your login, config, MCP servers, repositories, and tools work as they do when you run the CLI by hand. Any chat can be switched to its terminal view so you can take the keyboard. The cost is upkeep: Offdesk has to follow each coding CLI's behavior as it changes.

### The chat is a view, not a second copy

Coding CLIs already write their conversations to session files on disk. The node reads that file and turns it into the chat: what was said and each tool call as one line, without tool output or the model's thinking. For active Agents, it checks the file every 250 ms and reads only the bytes appended since last time. There is one record of what happened, and the engine keeps it: a message you sent counts as received once it appears there. The consequence is that the full conversation stays on the machine where the Agent runs and is unavailable while that machine is offline.

### State is reported, not guessed

Agents report their status through hooks that Claude Code, Codex, and Antigravity call, and through `offdesk run …`, over a Unix socket on the machine that only your user can open. The socket carries reports only: nothing sent to it can control a terminal, and Agents need no token to write to it. Where hooks fall short, the node reads the screen, but only for specific signs, such as a confirmation prompt or Antigravity's status line. It never takes silence to mean "finished". The cost is that an engine Offdesk has no adapter for is just a program in a terminal, with no state to show.

### An Agent outlives its session

An Agent is a name, a role, and a dossier in the Hub, apart from any conversation: Soul (who it is), Rules, Memory (what it learned), and open work items. So you can switch an Agent between engines, open several conversations with it, or let an idle one shut down to free memory and wake with the same terminal id when a message arrives. Claude Code gets the dossier through session hooks, and again after context compaction; other engines get a line telling them to run `offdesk dossier`.

You and the Agent can both edit its Soul and Rules, and a rule it removes stays visible to you. Team rules are yours alone. Rules are instructions to a model, not access control. The Hub does check what it can: a memory extracted from a conversation must quote the text it came from.

### A handoff moves responsibility

`offdesk handoff @eng "…" --done-means "…"` creates a work item the receiver owns, with an acceptance condition. The receiver hands it back for review with evidence: a PR or diff for code, a note for anything else. The requester accepts it or sends it back. `offdesk question` asks without moving responsibility. Every item keeps an append-only log, exchanges happen in a normal chat you can open, and engines need not match. Text from another Agent is labeled as coming from a teammate, not from you. Limits stop loops: at most 20 undelivered messages per Agent, and an identical message to the same Agent within a minute is refused.

### Typing into a live terminal is a guarded write

Typing into an active terminal can go wrong: a line sent at the wrong moment can run in a bare shell or confirm a dialog. Before delivering a message from an Agent, or your answer to its question, the Hub checks that the machine is reachable, an engine is running there, nobody is typing, and no confirmation prompt is on screen. If any check fails, the Hub holds the message. Each message is typed at most once: if the Hub cannot tell whether a send got through, it does not repeat it, preferring a missed delivery over a duplicate write.

### Work products live outside the chat

Docs, tables, and canvases are records in the Hub with versions, comments, and links, rather than attachments buried in a transcript. Agents write them with the CLI (`offdesk draft`, `offdesk db`, `offdesk artifact`), you open them beside the chat, and the next Agent reads the same record. Storing deliverables in the Hub instead of inside a session file keeps them accessible across chats and handoffs. Code is the exception: repositories and files an Agent writes straight to disk stay on that machine until you or an Agent put them in the Hub.

### Machines dial out

Each node opens one outbound WebSocket to the Hub, so a laptop behind a hotel router and a NAS behind NAT need no inbound port. Phones and desktop apps pair by QR code carrying the Hub's public key; from then on, App-to-Hub traffic is end-to-end encrypted (Noise IK, X25519, ChaCha20-Poly1305). When you are away, the optional Offdesk relay forwards records it cannot read, though it still sees IP addresses, timing, and sizes. Two other paths are not end-to-end encrypted: a plain browser session needs HTTPS, and the node-to-Hub link needs TLS or a private network when a machine is remote.

## Architecture

You run one Hub, and one node on every machine where Agents work. Everything else is a client of the Hub.

```mermaid
flowchart TB
  app["Desktop and phone apps"]
  relay["Offdesk relay (optional)"]
  web["Browser, offdesk CLI"]
  subgraph hub ["Hub: one, on a machine you run"]
    direction LR
    api["Sign-in, API, routing"] --- team["Agents, tasks, handoffs, deliverables"] --- db[("SQLite and file store")]
  end
  subgraph node ["Node: one on each machine"]
    direction LR
    pty["Terminal sessions"] --- engines["Claude Code, Codex, Antigravity"] --- files["Repositories, session files"]
  end
  cloud["Offdesk Cloud (optional)"]
  app -- "end-to-end encrypted" --> hub
  app -. "when you're away" .-> relay
  relay -. "ciphertext" .-> hub
  web -- "HTTPS, WebSocket" --> hub
  hub <-- "WebSocket, opened by the node" --> node
  hub <-. "shared team tasks" .-> cloud
```

| Part | Where | Built with | Responsible for |
|---|---|---|---|
| Hub, `offdesk-hub` | [`crates/hub`](crates/hub) | Rust, Axum, SQLite | Sign-in, routing, Agents and their dossiers, tasks, handoffs, routines, deliverables. Serves the web UI from its own binary. |
| Node, `offdesk-node` | [`crates/machine`](crates/machine) | Rust, tmux or a PTY daemon | Terminal sessions, starting and waking engines, reading session files, files, the agent browser |
| CLI, `offdesk` | [`crates/cli`](crates/cli) | Rust | What Agents use to report, hand off and write deliverables; what you use to script it. Also an MCP server (`offdesk mcp`) |
| Protocol | [`crates/protocol`](crates/protocol) | Rust | Wire types shared by the three above, with named capabilities so mixed versions keep working |
| Encryption | [`crates/secure`](crates/secure) | Rust, Snow | The Noise channel between App and Hub |
| Web UI | [`packages/app`](packages/app) | React, Vite, TanStack Query, Zustand | One interface for browser, desktop and phone |
| Terminal renderer | [`crates/native-term`](crates/native-term), [`crates/term-wasm`](crates/term-wasm) | Rust, wgpu, WebAssembly | Drawing terminals natively and in the browser |
| App shells | [`packages/desktop`](packages/desktop) | Tauri 2 | macOS, Windows, Linux, Android, iOS |

### What happens when you send a message

```mermaid
sequenceDiagram
  participant You
  participant Hub
  participant Node
  participant Agent as Agent CLI
  You->>Hub: Message
  Note over Hub: Wake the Agent<br/>if it is asleep
  Hub->>Node: Type this into terminal T
  Node->>Agent: Text, then Enter
  Agent-->>Node: Hook: working
  Agent->>Agent: Appends to its session file
  Node-->>Hub: New lines from the session file
  Hub-->>You: Chat updates on every open device
  Agent-->>Node: Hook: idle
```

A handoff between Agents takes the same path, with the guarded-write checks before the typing step. If your message never shows up in the session file, the app offers a retry.

### Where data lives

| Data | Lives in | Note |
|---|---|---|
| Code, repositories, local files | The machine | Agents read them in place |
| Full conversations | The engine's own session files on the machine | The Hub fetches them on request. The exception is a chat run without a terminal, whose events the Hub stores |
| Terminal output and scrollback | The terminal session on the machine | Not stored in the Hub |
| Agents, dossiers, tasks, handoffs, docs, tables, canvases | The Hub's SQLite database, with larger files in a content-addressed store beside it | Your hardware |
| Latest-message previews, and conversation excerpts used to extract memories | The Hub | Derived from the session files |
| Secrets | The Hub's vault, encrypted at rest with ChaCha20-Poly1305 | |
| Shared team tasks | Offdesk Cloud, only if you connect it | Hosted, closed source |

The model provider still receives whatever the engine sends it, as when you run the CLI yourself.

### Updates and recovery

Restarting or updating the Hub or a node does not stop running Agents, because terminals live in a separate process. After a machine reboots, the node recreates its terminals and resumes Claude Code and Codex sessions.

When the Hub was installed by the desktop app, it updates itself: it checks the hash of each new binary, restarts, and puts the old binaries back if the new ones do not come up. The interface inside the apps updates separately as signed bundles; a bundle that fails to start falls back to the previous one. See [docs/web-ui-updates.md](docs/web-ui-updates.md) and [docs/releasing.md](docs/releasing.md) for details.

## Scripting it

Agents report and hand off work through the CLI, and your own shell scripts can use the same commands.

```bash
# Start an engine in a new terminal and follow it
offdesk start studio --agent codex --cwd ~/work/app --prompt "Fix the failing tests"
offdesk runs --waiting

# From inside an Agent: hand work over, ask, report
offdesk handoff @eng "Fix blank sign-in in Safari" --done-means "Sign-in works in Safari 17 and 18, with a test"
offdesk ask "When should I deploy?" --option "Tonight at 11" --option "Now" --recommended "Tonight at 11"
offdesk run done "Fixed and tested" --link https://github.com/acme/app/pull/42

# Or drive any terminal program on any of your machines
T=$(offdesk open nas --cwd ~/work/app --cmd "npm test" --json | jq -r .id)
offdesk wait $T --silence 5000 --timeout 600
offdesk read $T --lines 80
```

See [docs/cli.md](docs/cli.md) for the full reference. Other automation interfaces include the [agent browser](docs/agent-browser.md) (a Chromium that Agents drive and hand to you when they need a person), [webhooks](docs/webhooks.md), and the [bridge protocol](docs/agent-bridge-protocol.md) for connecting your own server.

## Security model

A full-access token is remote code execution on every registered machine; treat it like an SSH private key. Tokens for integrations can be limited to Agent runs and constrained by scope, machine, folder, and rate. Any route not explicitly opened to them refuses them.

Agents run as your user, with your files and your permissions. An Agent's own permission mode is the boundary; Offdesk does not add a sandbox around it by default. See [SECURITY.md](SECURITY.md) and [docs/encrypted-connections.md](docs/encrypted-connections.md) for details. The encryption has not been independently audited.

## Open source and Offdesk Cloud

Everything in this repository is [MIT licensed](LICENSE): the Hub, node, CLI, Web UI, and the desktop and phone apps. Third-party components keep their own licenses, including [Coss UI](packages/app/COSS-UI-LICENSE.md) (MIT), [Open Artifacts](vendor/open-artifacts/LICENSE) (Apache-2.0), and the [bundled fonts](packages/app/public/fonts). See [TRADEMARKS.md](TRADEMARKS.md) for using the Offdesk name and logos.

Offdesk Cloud ([offdesk.so](https://offdesk.so)) is a separate, closed-source hosted service that is invite-only for now. It provides shared task lists for teams, a morning summary of the day before, and the encrypted relay. The Hub works without it.

## Credits

The interface is built with [Coss UI](https://coss.com/ui), an MIT-licensed component library based on [Base UI](https://base-ui.com). Thank you to the people who make it.

## Contributing

Build instructions are in [docs/building.md](docs/building.md), and repository layout, local setup, and tests are in [CONTRIBUTING.md](CONTRIBUTING.md). File bugs on [Issues](https://github.com/zalify/offdesk/issues) and ask questions on [Discord](https://offdesk.so/discord).
