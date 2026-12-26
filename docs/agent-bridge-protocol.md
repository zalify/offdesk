# Agent bridge protocol, version 1

A bridge connects an Offdesk hub to a server you choose (your own service, or a hosted
one such as Offdesk at offdesk.so). The hub dials out and keeps one WebSocket open; nothing has
to reach the hub. Over it the server sees the hub's coding agent runs and, within what
the person allowed **on the hub**, answers them, reads their conversations, sends them
messages and files, and starts agents. Terminal output never goes over a bridge.

`examples/bridge-server` is a small working server. The hub side is
`crates/hub/src/bridge.rs`.

## Pairing

1. The server shows a one-time pairing code (single use; the reference server's last
   ten minutes).
2. The person adds the bridge on the hub, choosing what it may do:

   ```
   offdesk bridges add cloud wss://bridge.example/hub --code AB12-CD34 \
       --scope runs:read,runs:answer --content requests
   ```

3. The hub makes its own bridge key and connects with it and the code. The server checks
   the code, stores the key (a hash of it is enough) for this hub id, and from then on
   accepts the key alone.

The scopes are the hub's to decide: `runs:read` (default), `runs:answer`,
`runs:approve`, `runs:start`, `runs:message`, with the machines, folders, agents, content
level and hourly limits of a scoped token (see `SECURITY.md`). Never full access. The
server can't widen them; it learns them in `hello`.

The content level is `metadata` (default), `requests` (what a request asks), `notes`
(the agent's own notes and handover) or `conversation`: also what the person and the
agent said, and each tool call in one line, read by the node from the agent's own session
file (Claude Code's `~/.claude/projects/…/<session>.jsonl`, Codex's open rollout) when the
server asks. Not tool output, not thinking, not the screen. The hub doesn't keep it.

## The connection

The hub opens `wss://…` (or `ws://` to the same machine) with:

| Header | |
|---|---|
| `Authorization: Bearer <bridge key>` | `obk_…`, the hub's key for this bridge |
| `X-Offdesk-Hub: <hub id>` | stable per hub |
| `X-Offdesk-Bridge-Protocol: 1` | |
| `X-Offdesk-Pairing-Code: <code>` | only until a connection with it succeeds |

The server answers 401 to an unknown key or a used, expired or unknown code; the hub
shows the error and keeps retrying with backoff. Messages are JSON text frames with a
`type`.

## Hub → server

```jsonc
{ "type": "hello", "hub_id": "…", "hub_version": "0.24.0", "protocol": 1,
  "integration": "cloud",                       // the bridge's name on the hub
  "access": { "scopes": ["runs:read", "runs:answer"], "content": "requests", … } }

{ "type": "snapshot",
  "machines": [{ "id": "…", "name": "studio", "os": "macos", "production": false, "online": true,
                 "agents": ["claude", "codex", "antigravity"] }],   // installed, once known
  "runs": [ /* runs on those machines, open or ended in the last day */ ] }

{ "type": "event", "seq": 1042,
  "event": { "type": "run.request", "timestamp": "…", "data": { "seq": 3, "run": { … }, "machine": { "id": "…", "name": "studio" } } } }

{ "type": "result", "command_id": "…", "ok": true, "run": { … } }
{ "type": "result", "command_id": "…", "ok": false, "status": 403, "error": "This bridge can't start agents; it needs runs:start" }

{ "type": "ping" }
```

- Every connection starts with `hello`, then `snapshot`, then every event the server
  hasn't acknowledged, oldest first, then events as they happen.
- `event.seq` increases for this bridge (gaps are fine). `event.event` is exactly a
  webhook body (`docs/webhooks.md`): `run.started`, `run.request`,
  `run.request_resolved`, `run.status`, `run.progress`, `run.report`, `run.title`, `run.ended`,
  plus `machine.online` / `machine.offline` (`data.machine`). Runs are the objects of
  `GET /api/agent-runs`, cut to the bridge's content level.
- A machine's `agents` are the coding agents it found installed (`claude`, `codex`,
  `antigravity`). It's left out while that isn't known (offline, an older node, or not
  probed yet); when the node reports them, a `machine.online` event carries them.
- `ping` every 30 s; the hub reconnects when it hears nothing for 90 s.

## Server → hub

```jsonc
{ "type": "ack", "seq": 1042 }                  // stored everything up to here
{ "type": "answer", "command_id": "…", "run_id": "…", "request_id": "…",
  "option_id": "2" }                            // or "text": "…", or "approve": true|false
{ "type": "start", "command_id": "…", "machine_id": "…", "agent": "claude", "cwd": "~/work/shop",
  "prompt": "…", "label": "…", "external_ref": "…", "task_id": "…", "permission_mode": "ask",
  "resume": "…" }                               // optional: continue that session
{ "type": "message", "command_id": "…", "run_id": "…", "text": "…" }
{ "type": "messages", "command_id": "…", "run_id": "…", "after": "…", "limit": 100 }
{ "type": "sessions", "command_id": "…", "days": 7, "limit": 50 }
{ "type": "session_messages", "command_id": "…", "machine_id": "…", "agent": "claude",
  "session_id": "…", "after": "…", "limit": 100 }
{ "type": "upload_begin", "command_id": "…", "run_id": "…", "name": "IMG_1.png", "size": 12345 }
{ "type": "upload_chunk", "command_id": "…", "upload_id": "…", "index": 0, "data": "<base64>" }
{ "type": "upload_end", "command_id": "…", "upload_id": "…" }
{ "type": "pong" }
```

- **ack**: events up to `seq` are delivered and won't be sent again. Until then they're
  kept, across disconnects and hub restarts, and sent again on the next connection.
  Process an event, store `seq`, then ack it; drop an event whose `seq` you've stored.
- **answer** needs `runs:approve` for an approval and `runs:answer` otherwise; `request_id`
  must be the run's open request. **start** needs `runs:start`, and only on its machines,
  with its agents, in its folders. Both go through the same checks as the hub's HTTP API,
  count toward the hourly limits, and are recorded in the hub's audit as `bridge:<name>`.
  `result.status` is that API's HTTP status.
- `command_id` is yours: a command id the hub has carried out gets the same `result`
  again, not a second go.
- **message** needs `runs:message`: the text is typed into the run's terminal and sent
  with Enter, as if the person typed it there (line breaks become spaces, at most 2000
  characters). Refused (409) while the run waits on a request (answer it) or before its
  agent has started. It counts toward the hourly limit of answers.
- **messages** needs the `conversation` content level. Its result is
  `{ "ok": true, "messages": [{ "id", "role": "user" | "agent" | "tool", "text", "at_ms" }],
  "found": true }`, oldest first: the last `limit` (at most 200), or those after the
  message id `after`. Ids only grow within a session, so polling with the last id gets
  what's new. `found` is false when the run has ended or its agent has no session file.
  A read: its result isn't kept, and a repeat reads again.
- A node without the `agent-transcript-v1` capability (older ones) can't read conversations: `messages` gets status 503 for its runs.
- **sessions** lists the person's own recent Claude Code and Codex sessions on its
  machines that no Offdesk terminal runs: started in their own terminal, or ended. It
  needs the `conversation` content level (a session's title is what the person first
  said in it, or the name Claude Code gave it). Its result is `{ "ok": true, "sessions":
  [{ "machine_id", "agent", "session_id", "cwd", "title", "updated_at_ms",
  "open_elsewhere" }] }`, newest first, those written to in the last `days` (default 7,
  at most 30). A machine that's offline or can't list them is left out.
  `open_elsewhere`: an agent outside Offdesk has it open now. **session_messages** reads
  one as **messages** reads a run. Both are reads, as **messages** is.
- **start** with `resume` continues that session (`claude --resume`, `codex resume`) in a
  new terminal, in `cwd` (the session's), under the same checks as any start. Continuing
  one that's `open_elsewhere` makes two agents write it: ask the person to close the
  other first.
- A node without the `local-sessions-v1` capability gets status 503 for `session_messages`
  and `start` with `resume`, and is left out of `sessions`.
- **upload_begin**, **upload_chunk** and **upload_end** save a file (an image, a video,
  anything up to 100 MB) on the machine a run is on, so its agent can read it. They need
  `runs:message`, and the run must be open on a machine the bridge may reach. The file
  lands in `~/.offdesk/attachments/<run_id>/` under its name (the last part of `name`,
  at most 120 bytes; "file" when nothing is left). A name already there gets a free one
  (`IMG_1 copy.png`). Then send a **message** that names the path.
  - `upload_begin` answers `{ "ok": true, "upload_id": "…", "chunk_bytes": 1048576 }`.
    Status 404 for an unknown run, 409 for an ended one, 413 above 100 MB, 503 when the
    machine is offline or its Offdesk is too old to take files. Each upload counts once
    toward the hourly limit of answers.
  - `upload_chunk` sends the file's next `chunk_bytes` (the last one may be shorter) as
    base64, one at a time and in order from 0. It answers `{ "ok": true, "received":
    12345 }`, the bytes saved so far. A chunk out of order gets 400; a chunk that fails
    ends the upload, so start again.
  - `upload_end` answers `{ "ok": true, "path": "/Users/me/.offdesk/attachments/<run_id>/IMG_1.png",
    "size": 12345 }`. The audit records the path and size, never the content.
  - Only the bridge that began an upload can go on with it. One nobody touches for 10
    minutes is dropped, and the machine deletes what it got.
  - Results are kept for repeats like any command's; a chunk's data never is. The same
    goes over HTTP for an API token with `runs:message`: `POST
    /api/agent-runs/<run_id>/files/begin` (`{name, size}`), `…/files/chunk` (`{upload_id,
    index, data}`) and `…/files/end` (`{upload_id}`), with the same answers less `ok` (a refusal is its status and a line of text).
- `cancel` is reserved; this hub answers it with `ok: false`, status 501. Unknown types
  are ignored.

## Shared Bots

A person can share one of their Claude Bots with a member of their Space (共享 Bot,
`/api/terminal-bots/<bot_id>/shares`). The member talks to it from their own Offdesk through the
server; it runs on the person's machine, locked down to what the share grants.

- Right after the snapshot, and again whenever a share changes, the hub sends `{ "type":
  "shares", "shares": [...] }`: every share, each with `id`, `member_id` (the member's id
  on the server), `member_name`, `bot` (`id`, `name`, `handle`, `role`, `machine_id`),
  `tools`, `state` (`active` or `paused`) and `usage` (this month's `est_usd`,
  `monthly_usd`, `conversations`). Never its MCP servers or secrets. A share missing from
  the list is gone.
- The server passes a member's commands on with `share_id` and `member_id`:
  `member_start` (`prompt`), `member_message` (`run_id`, `text`), `member_messages`
  (`run_id`, `after`, `limit`; a read), `member_answer` (as `answer`), and
  `member_upload_begin` / `_chunk` / `_end` (as `upload_*`, up to 20 GB, saved in the
  member's `uploads` folder). The share decides, not the bridge's own access: only the
  member's own runs, only while the share is active and under its monthly limit, audited
  as `share:<bot>:<member>`. Answers are as for the plain commands.

## Task ids

A task's number (`external_ref`, `ref`) is for people: its key can be renamed, a moved task gets
another one, and two teams can have the same. Its id is the task. So where a message names a
task by number, it also says the id when the sender knows it: `task_id` on `start` and on runs,
`task.id` on `mention`, `on_id` on an item. The id wins; the number is only used without one.

The hub keeps the ids next to the numbers in its database. For numbers it has no id for (from
before it kept them, or that an app or a person gave), it asks its Offdesk Cloud, and only that:

- `{ "type": "resolve_refs", "refs": ["OFF-187", …] }`, up to 200, one message at a time.
- The server answers `{ "type": "refs", "refs": [{ "ref", "task_id", "list_id" }] }`
  (`list_id` null: the person's own list), or for one it can't place `{ "ref", "error" }`:
  `missing` when no task the person can open has it, `ambiguous` when two do. It never picks.
  Those rows stay as they are, and the hub asks again a day later.

## Work items

A Bot keeps its work as items (`offdesk task`, #51), each called `ODK-<n>` on the hub. Once
the hub is connected they are tasks of the person's own list on its Offdesk Cloud, with the
item's id as theirs and that list's next number, which the hub shows from then on (`ref` in
the answer); `ODK-<n>` still finds them on both. Teams don't see them. Items go only to the hub's Offdesk Cloud
(`OFFDESK_CLOUD_URL`), never to another server, only for Bots on machines the bridge reaches,
and only at content level `notes` or `conversation`. Items closed before the first time they
could be sent stay on the hub.

One piece of work is one task: the first item a Bot adds in a conversation started on a Cloud
task (`external_ref`) has `on` and `on_id`, that task's ref and id, and becomes that task instead of a new one.
So does one a Bot took from the person's to-dos (`offdesk task take`): it waits until the to-do is
a task on Cloud, then is sent as that task.

- The hub sends `{ "type": "items", "items": [...] }`, one message at a time: each item has
  `id`, `number` (of its `ODK-<n>`), `list_number` (true: the hub shows the number the task has
  in its list; hubs from before send none, and their tasks get `ODK-<n>`), `on`, `on_id`, `title`, `body`, `done_means`, `status`, `machine`, `bot`
  (`id`, `name`, `handle`), `todo` (true: the task is one of the person's to-dos, whose words and
  dates go as below; the item only says who works on it and how far it is) and `events`: the part of its log the server doesn't have (`seq`,
  `kind`, `actor_kind`, `payload`, `at`; `asked` also has `ask` with its options). Long texts
  are clipped and a diff is never sent. A progress report goes after a minute, once no other
  is merged into it.
- The server answers `{ "type": "items_ack", "items": [{ "id", "seq", "task_id", "ref" }] }`;
  `gone: true` when the task was deleted (nothing more is sent), or `error` (offered again
  after 10 minutes). Applying an event twice must do nothing.
- What people do to the task comes as `{ "type": "item_change", "change_id", "item_id",
  "change" }`, sent again until the hub answers `{ "type": "item_change_ack", "change_id",
  "ok", "error"? }`. The hub applies each `change_id` once, in order:
  - `{ "kind": "status", "status", "note"?, "byOwner"? }` (`not-started`, `in-progress`,
    `in-review`, `done`, `canceled`) needs `runs:message`. With `byOwner` the Bot is told in its
    terminal; a teammate's change is only written down.
  - `{ "kind": "answer", "askId", "option"?, "text"? }` (the option's place, from 0) needs
    `runs:answer` or `runs:approve`.
  - Events these write carry `payload.via: "cloud"`.

## To-dos

The person's to-dos on the hub and their tasks on its Offdesk Cloud are the same list, kept the
same by the hub, with no app open. Like items, this is only for the hub's Offdesk Cloud
(`OFFDESK_CLOUD_URL`), never another server, and needs content level `notes` or `conversation`
and `runs:message`.

It goes over HTTP next to the socket's address (`wss://…/api/bridge` → `https://…/api/bridge/…`),
with the headers the socket is opened with. The hub asks when a to-do changes on it, when the
server says `{ "type": "todos_changed" }`, and every minute. A server without these paths answers
404 (or 403 `origin_mismatch`); the hub asks again an hour later, and the to-dos stay on the hub.

- `POST todos` with `{ "cursor", "changes": [...], "follow": [...], "fetch": [...] }`: `cursor` is from the last
  answer (null at first), `follow` are team tasks the hub also has, `fetch` are tasks it wants
  whatever the cursor. A change (up to 100) has the to-do's `id`, its `task_id` once it has one,
  and one or more of:
  - `new`: `list_id` (null: the person's own), `number` (of its `ODK-<n>`), `title`, `notes`,
    `status`, `tags`, `start_date`, `due_date`, `source_id`. The task gets the to-do's id, so
    sending it twice makes one task.
  - `set`: only what changed: `title`, `notes` with the `base_version` they were written from,
    `status`, `start_date`, `due_date`, `recurrence`, `tags_added`, `tags_removed`, `list_id`.
  - `comments`: `[{ "id", "body" }]`, each posted once.
  - `deleted: true`: the task goes to the trash. A team's task is never deleted this way.
- It answers `{ "account", "lists", "results", "tasks", "gone", "cursor", "more" }`. `lists` are
  where a task can go (`id`, `key`, `name`, `path`). Each result is `{ "id", "task"?, "said"?,
  "gone"?, "error"? }`; one with an `error` is offered again later and holds up nothing. `tasks`
  changed since the cursor, `gone` are deleted. At first only open tasks of the person's own list
  come; a team's come only once the hub has them.
- Changed on both sides while they were apart, each field keeps the side that changed it. When
  both changed the same one the hub's is kept, except the notes: there the server's stay, and
  the hub's are posted as a comment, so nothing written is lost.
- Another `account` than before: the hub starts over and deletes nothing.
- A to-do's priority is a tag on the task: `p1` high, `p2` medium, `p3` low.
- `GET tasks/alike?title=` answers `{ "tasks": [{ "id", "ref", "title", "status", "list" }] }`:
  open tasks on any of the person's lists that may say the same.
- `GET tasks?task=` answers one task by ref (`APP-12`, `acme/APP-12`) or id: 404 when there is
  none, 409 when two teams have that number. `GET tasks/<id>/comments` answers its `comments`.
- `POST tasks/<id>/attachments?name=` with the file as the body, up to 25 MB.

## Mentions

A person can mention one of their own Bots in a comment on a task (`@odk`), and the hub hands
the Bot that task, with no app open. Only a Bot's own person can: a teammate's mention is
words. This is only for the hub's Offdesk Cloud (`OFFDESK_CLOUD_URL`), and needs `runs:start`
and `runs:message`.

- After the snapshot, and again whenever it changes, the hub sends `{ "type": "bots", "bots":
  [{ "id", "name", "handle", "machine_id" }] }`: every Bot this bridge may start (its machine,
  agent and folder). One missing from the list can't be mentioned any more.
- For each Bot a comment mentions, the server sends `{ "type": "mention", "mention_id",
  "bot_id", "task": { "id", "ref", "title", "description" }, "comment": { "text", "files" } }`
  (`files`: how many were posted with it), when the comment is posted, on every connection and
  with every ping, until the hub answers `{ "type": "mention_ack", "mention_id", "ok",
  "run_id"?, "error"? }`.
- The hub takes each `mention_id` once. The comment goes into the Bot's conversation on that
  task when one goes on (hibernated ones wake), else a new one starts, whose run has the task's
  ref as `external_ref`. `run_id` is the run that got it.
- It answers once the Bot has the comment, or can't get it. While the Bot's machine is
  offline, an earlier comment is still opening the conversation, or the hourly limit is
  reached, it says nothing, and the mention waits on the server.

## Revoking

`offdesk bridges off <name>` or `rm <name>` (or Settings) hangs up at once; a removed
bridge's key no longer exists on the hub. A server that wants to drop a hub forgets its
key and answers 401.

## Versions

`protocol` in `hello` is the major version. New message types and fields may appear
within it; ignore what you don't know. A breaking change is a new major version.
