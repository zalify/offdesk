# The `offdesk` CLI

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

## Setting up the CLI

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

## Commands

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
offdesk agents hooks install|uninstall [--agent claude|codex|antigravity] [--print]
                                                # add (or remove) Claude Code and Antigravity hooks and Codex's notify, which report each session's state; your own hooks and notify program stay
offdesk run note|blocked <text>                 # from an agent in an Offdesk terminal: report progress, or that it needs help
offdesk run done <summary> [--link <url>]       # ... or that the work is finished; no hub token needed
offdesk run check <item...>                     # ... or that it finished checklist items of its task (number or words); the Hub ticks a local task, Cloud its own
offdesk answer <run> --approve | --decline | --option <id> | --text <words>
                                                # answer an agent run waiting on you; typed into its terminal for you
offdesk start <machine> --agent claude|codex|antigravity --cwd <dir> [--prompt <text> | --prompt-file <path>]
        [--label <name>] [--ref <id>] [--mode ask|accept-edits|plan|auto]
                                                # start an agent in a new terminal with its first message; it asks for permissions unless --mode auto
offdesk tokens [--json]                         # API tokens and what each may do
offdesk tokens create <name> [--scope runs:read,runs:answer,runs:approve,runs:start] [--content metadata|requests|notes]
        [--dir <folder>]... [--agent claude|codex|antigravity]... [--machine <m>]... [--production] [--max-starts N] [--max-answers N] | --full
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

### Commands for Agents

Run these inside an Agent's own terminal. `offdesk <command> --help` has every option.

```
offdesk dossier                                 # who you are: Soul, Rules, Memory, teammates, open items
offdesk handoff <agent> <goal> --done-means <text> [--code] [--chat new|main|<id>]
                                                # hand work over; the receiver owns it (--code: comes back only with a PR or a diff)
offdesk question <agent> <text>                 # ask a teammate and keep the responsibility
offdesk reply <message> <text>                  # answer a teammate's question
offdesk inbox                                   # messages you sent and received
offdesk task add|lists|ls|show|take|set|comment|review|accept|reject|done|cancel   # `offdesk item` still works
                                                # your work items and their log
offdesk ask <question> --option <text>... [--recommended <text>]
                                                # ask the owner; the answer is typed into this terminal
offdesk memory add|list|show|forget             # notes that outlive this session
offdesk rule propose|list                       # your rules
offdesk draft write|read|list|share ...         # docs
offdesk db create|add|query|export ...          # tables
offdesk artifact push|watch|ls|share ...        # canvases and pages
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

## Semantics you must know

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

## Who may type

The desk and the phone attach to the same tmux session and
see the same bytes. The control lease decides who may type: it is held per
(user, machine), and sending input claims it — last writer wins, no queue.
Everyone else keeps receiving output but their keystrokes, resizes, and image
pastes are dropped: they are watching, live, not disconnected. Reading and
waiting never claim it. The lease is held in memory, so it does not survive a
hub restart. Because tmux runs with `window-size manual`, a phone attaching
never resizes the desk.

