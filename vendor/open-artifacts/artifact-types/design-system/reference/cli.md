# The system's own command line

Read this when no Artifact tool runs the system for you (standalone), and, under a host, before you run `generate`
or when the person asks about the system's history, an archive of it, sharing it on the local network, or keeping it
in git. Under a host, never run `open`, `serve`, `share`, `wait` or `stop`: the host serves the page. What a system
holds and the steps that create and revise one (Creating a system, Revising a system) are in `SKILL.md`.

`open-artifacts` below stands for `node <this skill's folder>/scripts/cli.mjs` (Node 22 or later).

Write files with your file tool, straight at `<root>/project/<path>`; a file you leave alone stays as it is, and
removing a file is deleting it; a MOVE is `mv` (paths quoted). The rest goes through this skill's script:

| Command | What it does |
|---|---|
| `open-artifacts open <root> --type design-system [--title T] [--lan] [--json]` | Opens the folder in the page (writing `project/design-system.json` with its marker when there is none; `--title` names it) and prints its URL (`--json`: `{"url", …}`). Starts one local server in the background when none runs; every artifact open on this computer shares it, each at its own path, which stays the same from one start to the next. The page saves the person's edits (and the generated files) into the same folder, and shows yours as soon as you write them. |
| `open-artifacts check <root> [--json]` | Checks every file against the format: `error`, `warning` and `info` lines, each with its file under `project/` (`--json`: `{type, findings: [{file, level, message}]}`). Exits 1 while any error remains. Whether previews render is not checked. |
| `open-artifacts generate <root>` | Refreshes `tokens.css`, `manifest.json`, `api/` and the README usage block. The editor follows the same rules. Run `check` to identify custom files at the two token output paths that were left unchanged. |
| `open-artifacts upload <root> <file>… --group <Group> [--name N]` | Stores each file as `<root>/_blobs/<id>.<ext>` and prints `{url: "/_blob/<id>", record, indexPath, shownAs, next}`. Write `record` into the index at `indexPath` (with the index, LAST). A design-system upload requires a group. Use `args.group` in the host action. `<root>` must exist. |
| `open-artifacts delete-asset <root> <url>` | Removes an upload (`/_blob/<id>` or the id) once nothing names it: refused, printing `{"error":"IN_USE"}`, while the index or any file still does. Only when asked. |
| `open-artifacts archive <root> [--out file.zip\|dir]` | The whole system (files, uploads, comments, history) as one zip beside the folder, leaving out `_agent/` and this machine's files; prints the zip's path. To back it up, move it or send it: unzipped anywhere, `open` carries on. |
| `open-artifacts list [dir…]` | The design systems in the working directory (or the folders given, and those in `$OPEN_ARTIFACTS_DESIGN_SYSTEMS`), each `{title, namespace, folder, root, readme, tokens}`. |
| `open-artifacts wait <root> [--timeout 600]` | Blocks until someone sends a request or a comment from the page; prints it. Exit 2 on timeout. (`comments <root> --wait` is the same.) |
| `open-artifacts context <root>` | Prints what the viewer has open and selected right now. |
| `open-artifacts comments <root> [--all] [--json]` / `comment-reply` / `comment-resolve` | The comment threads people left on the page (Comments, below). |
| `open-artifacts history <root> …` | The system's versions (History, below). |
| `open-artifacts share <root> […]` | Shares it on the local network when the person asks (Sharing below); prints a link per role. |
| `open-artifacts status` / `open-artifacts stop` | Shows or stops the local server (`serve` runs it in the foreground instead). |

`open` starts a server on this machine: if your commands run in a sandbox without local network, run `open`, `share`
and `wait` with local network allowed (asking for that permission if your commands need approval); the other
commands only read and write files. When a host app runs the type for you (it starts the server itself and shows the
page in its own pane), use the host's way of opening the artifact instead of `open`, never run `open`, `serve`,
`share`, `wait` or `stop` there, and answer what the page sends as the host delivers it; `check`, `generate` and
`upload` work the same either way (or as the host's Artifact `call`).

No file tool: say so and hand over the files.

**Opening it.** Creating's step 4 opens the page last. (They may watch it fill instead: `open` can run first; it
writes the index, which you then treat as one already there.)

**Requests from the page.** `open-artifacts wait <root>` prints each request the person sends from the page; what it
prints and what to do with each: `reference/requests.md`.

## Comments

What people comment on, and a thread's anchor: `reference/requests.md`, Comments.

- `open-artifacts comments <root>` → the open threads, each with its id, where it is and its `messages`; `--all` adds
  the resolved ones.
- `open-artifacts comment-reply <root> <thread> <text>` (or `-`, the text on stdin): your reply, shown on the page at
  once from the agent. Reply after the change is written (Revising a system), in a sentence or two: what changed, or
  why not. `--resolve` also closes the thread; otherwise leave resolving to the person.
- `open-artifacts comment-resolve <root> <thread>` closes one (`--reopen` opens it again).
- Live, while the page is open: a thread the owner sends to you is printed by `open-artifacts wait <root>` like a
  request. Handle it (change, then reply), then start the wait again. No background commands? The page just saves
  comments, and you read them when asked.

## Sharing

The person can open the system to people on the same Wi-Fi or LAN, one link per role: `editor` changes it,
`commenter` comments, `viewer` looks. Whoever opens a link types a name and is in as that role; their page goes
read-only (or comment-only) by itself and the server refuses the rest; what they change and comment lands in the same
folder as the owner's. Commenters leave and answer threads without changing the system. Only the owner, the person at
this computer, sends requests to you, saves downloads here and changes the sharing; on this computer they stay the
owner even when they open a link. What guests comment is saved for you to read with `open-artifacts comments <root>`.

- **Under a host**, sharing is the person's: `Artifact {action: "open", url, panel: "share"}` opens the Share panel for
  them, `Artifact {action: "share", url}` tells you how it is shared. Never turn it on yourself.
- **Standalone**, when the person asks: `open-artifacts share <root>` shares it (starting the server if it isn't
  running) and prints a link per role (`open-artifacts open <root> --lan` shares as it opens); `--off` stops.
  `--disable <role>` / `--enable <role>` turn links off or on (`<role>`: one, `editor,viewer`, or `all`; off holds
  whoever came by it until it is on again), `--reset <role>` gives a role a new link (the old one stops working and
  whoever came by it is out), `--role <guest>=<role>` and `--remove <guest>` change who joined (`<guest>`: an id it
  prints). The link options leave it shared or not as it was. `--json` prints the state as JSON.
- Tell the person plainly: the links are plain HTTP on the local network, so others there can read what passes, and a
  link is the permission: send each only to whom it is meant for, and reset one that went further. Links keep working
  after a restart while the server gets its port back; otherwise `share` prints new ones to give out again. Nothing
  reaches past the local network; there is no tunnel.
- The links and the people who joined are in `<root>/.sharing.json`: leave it, and keep it out of git.

## History

The server keeps the system's versions in `<root>/history/` (leave it): who changed which file, and when.

- What a person saves on the page is theirs, under the name they joined with (the owner's: this computer's user
  name). A change to the files made any other way, by you or a command, is the agent's. The first version is the
  files as they were when the server first kept a history. One author's changes close together are one version; the
  newest 500 are kept.
- `open-artifacts history <root> [--json]` lists them, newest first, with who made each and what it changed (it
  records your own latest edits first); `open-artifacts history <root> show <n> <path>` prints a file as version `n`
  left it; `open-artifacts history <root> restore <n> [path…]` brings version `n` back, whole or only those paths
  (`tokens.json`, `README.md`: under `project/`). A restore is a new version, so it can be undone too, and open pages
  update. Asked to undo or go back: list first, pick the version by its time and files, and restore only what was
  meant.
- Someone else's save reaches an open page without a reload: the files it changed update in place. Two people on one
  file: when the page has unsaved edits on a file someone else just saved, the two are merged first; only when both
  changed the same things does the page ask the person to pick Use theirs or Keep mine.
- When you overwrite part of something a person changed a moment before, the version records whose change it
  replaced, and that person gets a notice on the page that offers to bring theirs back ("Bring back"). So read before
  you write, and check the file (or the history) when it matters.
- Asked who changed something, `open-artifacts history <root> --json` (or `<root>/history/index.json`: `versions`,
  oldest first, each with when, who (`by`: `"human"`, `"agent"` for you, `"system"` for the first) and `changes`,
  path → sha256, null for a delete; a content is `<root>/history/objects/<sha256>`, the file's bytes).

## Keeping it in git

`open-artifacts open` writes `<root>/.gitignore` when the folder has none. It leaves out what only this computer's
server needs: `_agent/`, `history/` (the versions; git keeps its own), `.artifact*`, `.sharing.json` (the share
links), logs, save temp files and `.DS_Store`. Everything else, `project/`, `_blobs/` (when the system has uploads)
and `comments.json` included, is the system and goes in git. A `.gitignore` already there is the person's: leave it.
Moving or backing up the system is copying or cloning the folder, or `open-artifacts archive <root>`;
`open-artifacts open` there starts it again.

Commit, push or set up git only when asked. Asked to check the system before each commit: write
`.git/hooks/pre-commit` (and `chmod +x` it) in the repository that holds `<root>`, with this skill's folder as an
absolute path and `<root>` relative to the repository's top (a hook already there: add the line to it):

```sh
#!/bin/sh
node "<this skill's folder>/scripts/cli.mjs" check "<root>" > /dev/null || { echo "The system has problems: run cli.mjs check <root> to see them." >&2; exit 1; }
```
