# Hosting the Hub yourself

The desktop app does all of this on a Mac or Linux computer. This page is for a
NAS, a VPS, a Windows PC, or any machine you set up from a terminal.

## Install

On macOS or Linux:

```bash
curl -fsSL https://offdesk.so/install | sh
```

On Windows, in PowerShell ([windows.md](windows.md)):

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
[setup-public.md](setup-public.md).

The address in the link is the one a phone on your Wi-Fi can reach; a VPN or
a proxy in TUN mode does not fool it. If it still prints one you cannot reach,
start the hub with `OFFDESK_BASE_URL=http://<this machine's LAN IP>:4317`.

Installer flags: `--no-service` installs the binaries and stops, and the
same `offdesk-hub service install` is then yours to run; `--node-only`,
`--hub-only` and `--cli-only` install one binary; `--prefix <dir>` installs
elsewhere; `--system` uses `/usr/local/bin` (that step, and only that step,
asks for sudo). `offdesk-hub` on its own runs the hub in the foreground, for
Docker and for watching the logs. To build from source instead:
[building.md](building.md).

## Docker

What a NAS usually wants:

```bash
git clone https://github.com/zalify/offdesk && cd offdesk
JWT_SECRET=$(openssl rand -hex 32) docker compose up -d --build
```

On x64 you can leave out `--build` to use the published image,
`ghcr.io/zalify/offdesk-hub:main`; there is no arm64 image.

That binds `127.0.0.1:4317` and keeps its database in the `offdesk-data`
volume. Set `JWT_SECRET` yourself here — a container that generates one keeps
it in the volume, and losing the volume signs everybody out.

## Adding a machine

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

