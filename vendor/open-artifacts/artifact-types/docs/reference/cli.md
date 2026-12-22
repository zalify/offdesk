# The doc's own command line

Read this when no Artifact tool runs the doc for you (standalone), and, under a host, when the person asks for an
archive of the doc's folder, what the folder holds, or to keep it in git. Under a host, never run `open`, `serve`,
`share`, `wait` or `stop`: the host serves the page, and `SKILL.md` (With the Artifact tool) has how the other
commands map onto its tool.

Standalone, a new doc is a folder `designs/<slug>/` in the working directory unless the person names another
(`<slug>`: the title in lowercase words joined by `-`; a title not in Latin letters takes a short English
rendering of it: `designs/hiring-plan-2027/`).

`open-artifacts` below stands for `node <this skill's folder>/scripts/cli.mjs` (Node 22 or later).

## The commands

`create` from a birth, the main reads, `update`, `batch`, `delete`, `upload` and `check` are in `SKILL.md`, The
calls. The rest:

| Command | Does |
|---|---|
| `open-artifacts create <root> --markdown <file> [--name n]` | Makes it from a markdown file (`-`: stdin); the name defaults to its first `# ` line. |
| `open-artifacts import <root> <file> [--name n]` | A Markdown, text, Word (.docx) or PDF file as a new tab of the doc in the folder, or as a new doc when the folder holds none: `{ok, format, tabs, bytes, images, notes, created?}`. See `files.md`. |
| `open-artifacts read <root> <tab> --suggestions [--at <rev>]` | The open suggestions in the tab (`suggestions.md`); with `--at`, the ones the newest kept version at or before that rev held. The answer names the rev it read. |
| `open-artifacts read <root> <tab> --history` / `--at <rev>` | The tab's versions / the tab as a version left it (`versions.md`). |
| `open-artifacts export <root> [--tab t] [--out f.md]` | The doc as markdown (on stdout without `--out`), each tab under a `<!-- tab: name -->` line when there are several. |
| `open-artifacts export <root> --format docx\|pdf\|html [--tab t] [--paper a4\|letter] [--out file]` | The doc as a Word file, a PDF or a page to print: `{ok, out, format, bytes, pages?, notes?}`. See `files.md`. |
| `open-artifacts archive <root> [--out file.zip\|dir]` | The whole folder, history and comments too, as one zip beside it (`--out`: another file or folder), to back it up, move it to another computer or send it to someone; prints the zip's path. Unzipped anywhere, `open` carries on. `_agent/`, the share links and this machine's files stay out. |
| `open-artifacts open <root> --type docs [--title T] [--lan] --json` | Starts the page in the background and prints `{"url": …}`. All the artifacts open on this computer share one server; run again, it reuses the one running. An empty folder gets a blank doc named `T` (then `create` fills it). `--lan` also shares it (Sharing). |
| `open-artifacts share <root>` / `--off` | Shares the doc on the local network (starting the server if needed) and prints a link per role / stops sharing it there. See Sharing. |
| `open-artifacts comments <root> [--all] [--json]` / `wait <root>` | The comments people left in the page / waits for one they send you. See `comments.md`. |
| `open-artifacts comment-reply <root> <thread> <text\|->` / `comment-resolve <root> <thread>` | Answers one (`--resolve` closes it too) / closes one (`--reopen`). |
| `open-artifacts comment-add <root> <text\|-> [--tab t] --on "<words>"` | Starts a thread of your own on those words (`--suggestion <id>`: on a suggestion; neither: a note on the tab as a whole). See `comments.md`. |
| `open-artifacts status` / `open-artifacts stop` | Shows or stops the local server (every artifact on it); `serve` runs it in the foreground instead. |

- `<call>` and `<birth>` are a JSON file, `-` for stdin, or the JSON itself. From a shell heredoc, quote its word
  (`<<'EOF'`), so the shell leaves `$` and backticks alone. `--compact` prints a write's answer on one line.
- **While the page's server has the doc open**, send your calls through it: the open pages show a write at once.
  The commands here find a server `open` started and go through it; under Open Artifacts, run them with its
  `Artifact call` tool. A command that cannot reach the server (a sandbox without local network) writes the folder
  itself: it waits for a write in progress, and the open pages show it a moment later. Never edit the JSON files by
  hand. A server started before the skill was updated keeps the old code: `stop`, then `open`.
- `open` starts a server on this machine: if your commands run in a sandbox without local network, run `open`,
  `share` and `wait` with local network allowed, asking for that permission if your commands need approval.
  Commands that only read and write files work in the sandbox. The page's address changes when the server
  restarts: run `open` again and give the person the new `url`.

## Comments

Answering comments, commenting on the doc yourself and the requests a page sends are in `comments.md`: read it
before you act on one. One part of it matters as soon as the page is open:

- **Live, while the page is open**: a comment or reply that names `@agent` is addressed to you and marks the thread
  sent. Run `open-artifacts wait <root>` (`comments <root> --wait` is the same) as a background command that tells
  you when it exits: it prints the sent thread, as `[Artifact edit request sent to agent] Comment: <words>` with its
  context (the thread's `id`, `where`, `location` and `messages`, as data), and exits. Handle it, reply in the
  thread, then start the wait again. One sent while nothing waits comes back from the next wait at once; with no
  request within `--timeout` seconds (600 by default) it exits 2. Tell the person once that `@agent` in a comment
  reaches you. No background commands? Skip it: comments are then just saved, and you read them when asked and
  before revising a doc they reviewed.

## Sharing

`open-artifacts share <root>` opens the doc to the local network (the same Wi-Fi or LAN) and prints a link for each
role (the other artifacts on the same server stay closed to the network); `open-artifacts open <root> --lan` shares
as it opens.

- `editor`: edits the doc and comments. `commenter`: comments and reacts with emoji, no edits. `viewer`: reads
  only. Whoever opens a link types a name and is in as that role; edits, comments, reactions and cursors show live
  in every open page, and land in the same folder.
- The person at this computer is the owner: everything, and the only one who sends to you and changes the sharing.
  On this computer they stay the owner even when they open a link.
- Give the person the links (or the one for the role they want to give) to pass on. The links stay the same
  across restarts while the server gets its port back; otherwise `share <root>` prints new ones to give out again.
- `share <root> --disable <role>` / `--enable <role>` turns a link off or on (`<role>`: one, `editor,viewer`, or
  `all`); off, it holds everyone who came by it, and they are back when it is on again. `--reset <role>` gives the
  role a new link: the old one stops working and the people who came by it are out. `--role <guest>=<role>` gives
  someone who joined another role and `--remove <guest>` drops them (`<guest>`: an id from the `guests` it prints);
  someone dropped is out at once. `--off` stops sharing on the network, and only `share <root>` alone opens it: the
  link options leave it shared or not as it was; the page still opens here. `--json` prints the state as JSON.
- Tell the person plainly: it is plain http on the local network, so anyone there can read what passes, and a link
  is the permission: whoever has one gets its role, so send each only to the people meant to have it, and
  `--reset` a role's link that went further. When this computer has a Tailscale address, `share` also prints the
  same links at that address, for people on the owner's tailnet. Nothing else reaches past the local network; there
  is no tunnel. For a wider audience, `export` a copy instead.
- **Under a host**, sharing is the person's: `Artifact {action: "open", url, panel: "share"}` opens the Share panel
  for them, `Artifact {action: "share", url}` tells you how it is shared. Never turn it on yourself.

## On disk

Under `<root>/doc/`: `doc.json` (the doc's id, name, tabs, dropdown lists and `display`), `tabs/<tab id>.json` (one
tab's blocks and its rev; a deleted tab's file moves to `tabs/.deleted/`), `history/<tab id>/` (`index.json`, its
versions; `<rev>.json`, the tab at each version but the newest) and `.sessions.json` (the writers' id counters: the
page predicts the ids of what people type from them). Beside it in `<root>`: `_blobs/` (the pictures),
`comments.json` (change it with the comment commands), `exports/` (what `export` wrote), `_agent/` (the requests
between the page and you) and `.sharing.json` (the share links and the people who joined, with the secrets their
browsers hold: keep it out of anything you hand on). Use the script, not the files: the ids, revs and counters must
agree.

`open` writes `<root>/.gitignore` when the folder has none, leaving out of git what only this computer's server
needs (`_agent/`, every `history/` folder, `doc/history/` included, `.artifact*`, `.sharing.json`, logs, save temp
files, `.DS_Store`); the rest, `doc/`, `_blobs/` and `comments.json`, is the doc. A `.gitignore` already there is
the person's: leave it. Commit, push or set up git only when asked.
