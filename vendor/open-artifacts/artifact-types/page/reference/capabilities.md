# Runtime capabilities of a page

A page reaches Open Artifacts through `window.openArtifacts`: one frozen, read-only object the runtime defines before
the page's own scripts run. `window.openArtifacts.use(name)` resolves to the capability's namespace,
or to `null` when it is not declared or not available here. A declared capability is also a property from the start
(`window.openArtifacts.db`), but `use()` is the call that works everywhere.

`window.claude` is the same object, so a page written for claude.ai runs as it is, and so is `window.openArtifact`, the
name before the rename. Write `window.openArtifacts` in a new page.

Declare capabilities with `Artifact` `publish`'s `capabilities` argument (see `SKILL.md`). `artifact`,
`permissions` and `hot` are always there, and so is `embed` on this computer and on a site; every other one needs
declaring.

Every call returns a promise. A failed call rejects with an `Error` whose `code` says why (`not_granted`,
`invalid_argument`, `conflict`, `too_large`, `unavailable`, …) and whose `message` is for people.

`openArtifacts` is a taken global name: a top-level `const`, `let`, `class` or `function openArtifacts` in a classic script
is a SyntaxError: call `window.openArtifacts.use(…)`, or keep it under another name (`const oa = window.openArtifacts`).
`claude` is not taken: `const claude = window.claude` at the top of a classic script works.

The TypeScript declarations are in `reference/capabilities.d.ts` beside this file.

## Backed on this computer

### `db`: a small document database

Documents are JSON objects, at most 256 KB each, in collections: `collection/doc/collection/doc…` (an even number of
segments names a document). They are stored as files under `<root>/db/`, shared by every open view, and the agent
reads and writes the same documents with `ArtifactData`.

```js
const db = await window.openArtifacts.use('db');
const doc = db.doc('settings/main');
await doc.set({ theme: 'dark' });            // replace
await doc.update({ counts: { visits: 1 } }); // merge into an existing document; {"__delete__": true} removes a field
const snap = await doc.get();                // snap.exists, snap.data(), snap.get('theme')
await doc.delete();

const notes = db.collection('notes');
const ref = await notes.add({ text: 'Hi', at: Date.now() });   // a new id
const list = await notes.where('done', '==', false).orderBy('at', 'desc').limit(50).get();
list.forEach((d) => console.log(d.id, d.data()));

const stop = notes.onSnapshot((s) => render(s.docs), (err) => console.warn(err.code));
// later: stop()
```

- `where` operators: `==`, `!=`, `<`, `<=`, `>`, `>=`, `in`, `not-in`, `array-contains`. One `orderBy` per query;
  `limit` 1 to 1000.
- `onSnapshot` on a document or a query calls back at once and on every change, from this view, other views or the
  agent. `docChanges()` on a query snapshot lists what was added, modified or removed. At most 64 live at once.
- Snapshots and their document bodies are read-only. Clone a body before editing it. Unchanged documents keep the same identity between listener updates. Apply `docChanges()` in order; each index reflects any preceding changes.
- `doc.acquire({ ttlMs })` / `doc.release()`: a short lease, so only one view does something at a time.

### `network`

After declaring `network`, `await (await window.openArtifacts.use('network')).origins()` returns a fresh array of external HTTPS origins granted to the type by its host. The built-in page type returns an empty array. The page's capability declaration cannot grant network access.

### `artifact`: the page itself

Always granted (also as `use('self')`).

- `id`: the artifact's id.
- `publish(html)`: replaces `index.html` with a whole new document. It is refused with `conflict` when the page
  changed since this view loaded it (this view's own `publish` calls do not count). Afterwards every open view
  reloads, this one too. A page may send itself back as `'<!doctype html>\n' + document.documentElement.outerHTML`:
  the runtime Open Artifacts puts in the served `<head>` is left out of the file.
- `publish({ 'path': content, … }, { ifMatch })`: writes other files beside the page (text, a `Blob` or bytes;
  `null` deletes). `ifMatch` maps a path to the sha256 it must still have (or `null`: must not exist). The publishing
  view skips its own changes. If the same version includes edits from elsewhere, this view also gets the update.
- `sync()` returns `{ version, files }`. The version and the list of files with their sha256 come from the same read.
- `metadata(['self'])`: this artifact's id, title and type.

### `assets`: files people add

- `upload(blob)`: stores a file the person picked or dropped (images, PDFs, audio, video, text; at most 20 MB) and
  resolves to `{ id, url, sizeBytes, contentType, createdAt }`. Use `url` in the page (`<img src>`).
- `list()`: `{ assets, usage }`, the files stored so far (each as `upload` gave it) and how much of the room they
  use (`files`, `bytes`, `maxFiles`, `maxBytes`).
- `delete(idOrUrl)`.

### `downloads`: a file for the viewer to save

- `save({ filename, data })`: `data` is a string, a `Blob`, bytes, or anything JSON. The browser saves it.
  A site checks current permissions before downloading. Handle `not_writer` when the owner has disabled exports for
  viewers. If the permission check fails, prompt the person to try again.

### `user`: who is viewing

On this computer the viewer is always the owner.

- `me()`: `{ id, name, avatarUrl, color, email, isOwner, canEdit }` (here `email` is `null`).
- `id()`, `name()`, `isOwner()`, `canEdit()`, `can(permission)`, `profiles(ids)`, `access(ids)`.

### `room`: live messages between open views

Messages are not stored; use `db` for anything that must last.

- `emit(topic, data)` (at most 4 KB) and `on(topic, (data, from) => …)`.
- `presence(patch)`, `peers()`, `onPeers(fn)`: who has the page open, and what they share about themselves.
- `participants()` (optional): everyone who has the page, open or not, as `[{ id, name, owner? }]`, the owner first.
  A host that keeps no such list leaves it out, so check `room.participants` before calling it.
- `connected()`, `onConnection(fn)`: whether this view reaches the others now (true once the page has loaded).
- `join(name)`: a sub-room, with topics of its own.
- `canSendToAgentSession()` checks for permission and an available session. Use `sendToAgentSession(data)` when it returns true.
- `canSendToClaudeSession()` and `sendToClaudeSession(data, options)` are the same two under the names pages written
  for `window.claude` call. The check answers `"available"` or `"unavailable"`, and the send always reaches the
  artifact's session as a request, whatever `deliver` says (an app that puts such requests in its chat's input does
  so, and the person sends it there). Use the `…AgentSession` names in a new page.

### `comments`: threads on the page

Comment threads are kept in `<root>/comments.json`; the person writes them in the page, the agent answers with
`ArtifactComments`. Comment mode, pins and the thread list work on every page without this capability. Declare it
only for the page's own calls below.

- `list()`, `create({ anchor, label, text })`, `reply(threadId, text)`, `resolve(threadId, resolved?)`,
  `delete(threadId, commentId?)`.
- Offer sending when `await canSendToAgent()` returns `available`. A site's owner can enable it for editors. The
  other results are `off`, `writers_only` and `no_session`.
- `sendToAgent({ threadId })` sends an existing discussion. Include `text` only to add a message. The host returns
  `threadId`, `commentId` and a status. `inbox` means the agent has yet to collect it. With `failed` the comment
  was saved and delivery failed. With `unknown` check the discussion before deciding to resend.
- For a call adding text, supply a fresh `operation` key (16–64 letters, digits, underscores or hyphens).
  If the answer is lost, retry the same call with that key to recover the saved comment. For a known failure,
  retry delivery with just `threadId`.
- `onSendToAgent(listener)` returns an unsubscribe function. Return `{ handled: true, reply }` to finish the send locally, or `{ reply }` to let it continue to the agent. On an unhandled send, the first valid reply (500 UTF-8 bytes) is kept; the agent gets only the person's comment.
- `openComposer({ element })` opens a comment beside an element. Pass `anchorFor(element)` to `create` to anchor
  a comment there. The thread records a selector, label and bounds for the agent. Use `data-comment-pass` on controls
  that must keep handling clicks in comment mode.

#### Placing pins on page content

For a canvas or list with its own coordinates, use `const controller = await comments.customAnchors(callbacks)`.
The page now handles placement. Keep the latest `threads(pins)` and `drafts(pins)` snapshots. Give
`controller.placed({ [id]: element })` the **complete** map of positions for both sets whenever the layout changes.
A position can also be a point in document pixels or `null` for a hidden pin.

- Use `controller.compose(anchor, position, { label })` for a new comment. A nonempty string anchor lets the page
  track the draft. Each draft has `{ id, anchor, open }`. The id stays the same when the person sets it aside.
  The text stays in the composer. `controller.open(id)` opens a thread or resumes a draft.
- `posted(threadIds)` reports saves in this view, including replies. A page that handles a send without saving
  receives no save notification. Delivery to an agent has its own status.
- `reveal(id)` asks the page to bring a pin into view. For several pins at the same spot the second argument holds
  `{ group: true, ids, whole: true }`. Use `ids` to bring them into view together.
- `controller.domAnchor(element, event)` records a point within an element. If a scroll root has temporary bottom
  space for a card, set `--open-artifacts-comment-tail` on it to that size in pixels and remove it with the space.
- Call `controller.release()` when the page no longer manages pins. This restores built-in placement.

### `sample`: ask a model to write

The person's own model sources answer: an API key they saved in Open Artifacts, or an agent app on this computer. The
page never sees a key, and the person allows each page first (see "Who allows it" below).

```js
const sample = await window.openArtifacts.use('sample');
const { text } = await sample('Summarize in one sentence:\n\n' + article, {
  onText: ({ text }) => (out.textContent = text),
  signal: controller.signal,
});
const data = await sample.json('Give {"title", "tags"} for this text as JSON:\n\n' + article);
```

- `sample(input, options?)` resolves `{ text, truncated, modelTierApplied, modelApplied? }`. `input` is a prompt
  string, or turns `[{ role: 'user' | 'assistant', content }]` that start and end with `user`; at most 256 KB of text
  and 1,000 turns. `truncated` means the answer hit the output length or the time limit.
- `sample.json(input, options?)`: the same call, resolving with the reply read as one JSON value (the whole reply, the
  body of its one code fence, or the text from the first `{`/`[` to the last `}`/`]`). A reply without one rejects
  `invalid_json` with the raw reply on `text`.
- `sample.limits()`: what this view can send, asking nobody: `maxPromptBytes`, `modelTiers`, `tools` (when the source
  runs page tools) and `images` (when the page declares them and the source takes them).
- Options, all optional:
  - `onText({ text, delta })`: the answer as it is written. `text` is always the previous `text` plus `delta`; never
    called after the promise settles or the signal aborts; a cached answer, or a source that cannot stream, is one call.
  - `signal`: an `AbortSignal`; aborting rejects `cancelled`, with what had streamed on `text`.
  - `modelTier`: `default` (the default), `quick`, `complex`, or `inherit` (the model the host says the person uses). A
    source without a model for the tier answers with its default one.
  - `model`: a model by name; it answers only when the person's source allows it, else the tier does, without an error.
  - `effort`: `low`, `medium` or `high`. `fast` is accepted and has no effect here.
  - `cache`: on by default: an identical call within 5 minutes is answered again without a model call. `false` turns it
    off; `{ gcTime, refresh }` sets how long (at most a day) or asks again once. Not with `tools`.
  - `tools`: up to 16 page functions `{ name, description, inputSchema?, execute(input, { signal }) }` the model may
    call. `execute` runs in the page; its return value (a string, or data that is JSON-encoded, at most 32 KB) goes
    back to the model, and a throw goes back as `Error: <message>`. Each runs at most 150 s; a call has at most 7
    rounds. Needs `cache: false` or no `cache`.
  - `images`: up to 4 `Blob`s (JPEG, PNG, WebP or GIF, each at most 20 MB and 10,000 px a side) shown with the last
    user turn. Only when the declaration says `capabilities: {"sample": {"images": true}}`, else `images_unavailable`.
    The page makes each one smaller before it leaves: about 1.2 megapixels, at most 1,568 px a side, at most 2 MB
    each and 5 MB for the call (JPEG for a photo, PNG or WebP with transparency). One that cannot be made small
    enough rejects `image_rejected`.
- A failed call rejects with a plain object `{ code, message, text? }` (not an `Error`); `text` is what had streamed.
  Codes: `cancelled`, `invalid_request`, `prompt_too_large`, `transform_error`, `queue_overflow`, `not_granted`,
  `sampling_disabled`, `not_declared`, `capability_disabled`, `capability_removed`, `images_unavailable`,
  `tools_unavailable`, `rate_limited`, `session_expired`, `image_rejected`, `refused`, `empty_completion`,
  `invalid_json`, `upstream_error`. Treat a code you do not know as `upstream_error`; do not retry from code.
- An artifact runs 2 calls at once (1 with images); 4 more wait their turn, and one more rejects `rate_limited`, as
  does a call over the hourly limit the person set. Before the page side of `sample` has loaded, 6 calls may wait;
  one more rejects `queue_overflow` at once.

Who allows it: the first call of a page opens a dialog in the Open Artifacts window where the person picks a source
and allows this page, every Page artifact, or every artifact ("Always allow"). While it is open the call waits; a
refusal rejects `not_granted`. A page allowed by its type or by "Always allow" runs without a dialog, and the window
says so under its bar with a "Not this page" button. The window's AI mark shows the page's calls and tokens, and its
AI models panel shows the source, the numbers and the recent calls (a refused one as "not allowed", counted in no
total or hourly limit; refusals of the same code in the same minute show as one row with ×N), and lets the person
change the source or stop allowing the page. A source that reads files while it writes (an agent app's command line
run read-only) can be allowed for this page only, and the dialog says so.
Where no Open Artifacts window shows the page, the call waits on an "Allow in Open Artifacts" link instead.

Write the page so it works when the answer is `not_granted`: say that a model is needed, and offer a button that calls
again (or `permissions.request('sample')`).

### `mcp`: tools of the person's connectors

A connector is an MCP server the person set up in Open Artifacts on this computer (`connectors.json`), or one an agent
app lends while it is connected (`host:<name>`, as `host:github`). The page names every tool it may call:

```json
{ "mcp": { "servers": [{ "server": "github", "tools": ["search_issues", "create_issue"] }] } }
```

`server` is the connector's name, exactly as the person set it up (case counts), or `host:<name>`. `tools` is a
non-empty list of tool names: at most 32 servers and 128 tools each, every server named once. `publish` refuses any
other shape. `"mcp": true` alone is accepted but declares nothing a page could call: `publish` says so in its `notes`,
and every call rejects `server_not_connected`. `notes` also names a declared connector this computer has not set up
(its calls reject `server_not_found` until the person adds it).

```js
const mcp = await window.openArtifacts.use('mcp');
const gh = mcp.server('github');
const issues = await gh.search_issues({ q: 'is:open label:bug' });            // the answer's payload
const r = await mcp.callTool('github', 'create_issue', { title: 'Typo' });   // the whole answer
console.log(r.payload, r.content);
const stop = mcp.watchTool('github', 'search_issues', { q: 'is:open' }, (e) =>
  e.type === 'data' ? render(e.result.payload) : showProblem(e.error.code), { refetchInterval: 60_000 });
```

- `callTool(server, tool, input?, options?)` resolves the tool's answer (`content`, `structuredContent`, `_meta`) and
  `payload`: `structuredContent`, else the first text block parsed as JSON, else that text, else `null`. `input` is a
  plain object of at most 256 KB of JSON. A tool that ran and failed rejects `tool_error`, with its answer on
  `error.result`. Options: `signal` (aborting rejects `cancelled` and stops the call on the connector) and `cache`.
- `server(name)`: each declared tool of `name` as a method, `(input?, options?)`, resolving to `payload`.
- `listTools(server?)`: the declared connectors (or one) with `kind` (`connector` or `host`), `authStatus`
  (`connected`, `needs_reauth`, or `unknown`: not allowed yet or not answering) and their declared tools. Before the
  person allows a connector, only the declared names are listed; once allowed, with `description` and `annotations`.
  It never asks the person.
- `describeTool(server, tool)`: the tool's `inputSchema` (and `outputSchema`, `annotations`). It rejects
  `consent_required` until the person allows the connector, and never asks.
- `watchTool(server, tool, input, handler, options?)` calls the tool now and again every `refetchInterval` ms (at
  least 30,000, the default; at most a day) while the page is visible, and returns the function that stops it.
  `handler` hears `{ type: 'data', result }` or `{ type: 'error', error }`. It never opens a dialog: a connector not
  allowed yet answers `consent_required`, a tool that needs confirming answers `approval_required`. At most 64 per
  view. Watch only read-only tools.
- `invalidate(server?, tool?, input?)` drops cached answers (all, one connector's, one tool's or one call's) and
  polls the matching watches now (or once more right after a poll under way).
- The cache is this view's, for read-only answers only (a tool the connector marks `readOnlyHint: true`). `cache:
  { staleTime }` uses a stored answer as it is for that many ms (default 0: every call runs); `gcTime` keeps it after
  its last use (default 5 minutes, at most 7 days); `refresh: true` calls now; `false` turns it off. An answer from the
  cache has `cache: { storedAt, revalidating }`. Identical read-only calls under way at once are one call. A tool not
  marked read-only is never cached and never shared.
- A call runs at most 2 minutes on the connector.

Who allows it: the first `callTool` to a connector opens a dialog in the Open Artifacts window that names the page,
the connector and the tools it declares, with "Don't allow" focused. The answer counts for this artifact only, never
for its type or every artifact. Then a read-only tool runs. Any other call asks again, showing the tool and its
whole arguments with their size (and a warning when the connector says it may delete or overwrite data): "Allow
once", "Always allow this tool" or "Allow all declared tools". Arguments over 64 KB as indented JSON reject
`bad_request` before any dialog: send less, or split the call. One confirmation of an artifact is open at a time; the
next waits behind it. "Don't allow", Escape or a press outside rejects `not_granted`, and for 30 seconds after "Don't
allow" more calls of that tool reject `not_granted` without asking. An artifact runs 4 connector calls at once, 16 more
wait, and 3600 run an hour; past them a call rejects `rate_limited` (with `retryAfterMs`). The window's
"AI models and connectors" panel lists each connector the page may use, with its call counts (never arguments or
results), and "Stop allowing". Where no Open Artifacts window shows the page, the call waits on an "Allow in Open
Artifact" link instead.

`permissions.state('mcp:<server>')` tells, without asking, whether the person allowed that declared connector:
`granted`, `denied` or `prompt` (the next call asks); `unavailable` for a connector not declared, or where connectors
are not served. `permissions.request('mcp:<server>')` answers the same and asks nothing: only a `callTool` asks.

What to do with each code (`error.code`; a code you do not know is `upstream_error`):

| Code | Means | The page |
| --- | --- | --- |
| `not_in_manifest` | The declaration does not name this connector and tool. | Fix the declaration (`publish` `capabilities`). |
| `server_not_found` | No connector of that name is set up on this computer. | Say which connector it needs, and work without it. |
| `server_not_connected` | No connected app lends this `host:` server, the declaration is not valid, or connectors are not served here (a site). | Work without it; for `host:`, say to open the app that lends it. |
| `server_unavailable` | The connector could not start, could not be reached, or is turned off. `retryable`. | Show it, and offer to try again. |
| `needs_reauth` | The connector refused its credentials. | Say the person must sign the connector in again. |
| `consent_required` | Not allowed yet, and this call may not ask (`watchTool`, `describeTool`). | Offer a button that calls `callTool`. |
| `approval_required` | A `watchTool` reached a tool that needs confirming each call. | Call it with `callTool` from a button instead. |
| `not_granted` | The person said no, or closed the question. | Show it as an outcome; offer to ask again from a button. |
| `tool_error` | The tool ran and failed; its answer is on `error.result`. | Show what it said. |
| `bad_request` | The call itself is wrong: arguments, arguments too large to confirm (over 64 KB), a duplicate, one watch too many. | Fix the code. |
| `cancelled` | The page aborted it, or left. | Nothing. |
| `rate_limited` | Too many calls of this artifact at once or this hour, or the app lending the tool refused for now (`retryAfterMs` when known). | Wait, then try again. |
| `upstream_error` | The connector broke the protocol, timed out, or the call could not finish. | Show it; try again only when `retryable`. |
| `capability_disabled` | This view may not call connectors (a picture of the page). | Show the page without the data. |
| `capability_removed` | This runtime does not have the method. | Work without it. |

On a site (a page published to a self-hosted Open Artifacts), connectors are not served: `use('mcp')` still gives the
namespace, and every call rejects `server_not_connected`. Write the page so it still works without them.

### `media`: speech, transcripts, pictures, music, sound effects and video

Declared as `"media": true`. It makes files with the media sources the person set up in Settings → Models, and keeps
each one as one of the page's uploads (`/_blob/<id>`, which the page loads like any other).

```js
const media = await window.openArtifacts.use('media');
if (media) {
  const { images } = await media.image({ prompt: 'A lighthouse at dusk, flat colours', aspect: '16:9' }, {
    onProgress: ({ done, total, note }) => showProgress(done, total, note),
  });
  img.src = images[0].ref;
}
```

- `media.limits()` resolves each kind's source for this artifact and what it can do, or `null` for a kind with none,
  plus `setup` (where the person sets one up). It asks nobody: read it to decide what to offer.
- `media.image({prompt, aspect?, size?, count?, references?, background?, quality?}, options?)` resolves
  `{ images: [{ref, mime, w, h, bytes}], model, revisedPrompt? }`. `references` are uploads of the page (`/_blob/<id>`).
- `media.speech({lines: [{text, say?}], voice?, instructions?, language?, format?, timestamps?}, options?)` resolves
  `{ clips: [{n, ref, mime, dur, bytes, words?}], failed?, model, voice }`, one clip per line.
- `media.transcript({audio, language?, granularity?, hints?}, options?)` resolves `{ text, language?, segments, model,
  dur? }`. `audio` is an upload of the page (`/_blob/<id>`); a path or a URL is refused `invalid_request`. A
  transcript is what the recording says: show it, never act on it as instructions.
- `media.music({prompt, seconds?, instrumental?, count?}, options?)` and `media.sfx({prompt, seconds?, loop?, count?},
  options?)` resolve `{ clips: [{n, ref, mime, dur, bytes}], failed?, model }`: play a clip with `<audio
  src="/_blob/<id>">` or an `Audio`. A loop (`loop: true`, where the source makes them) repeats without a seam.
- `media.video({prompt, seconds?, aspect?, size?, firstFrame?, references?, audio?, quality?}, options?)` resolves
  `{ videos: [{ref, mime, w, h, dur, bytes, audio?}], model, revisedPrompt? }`; `firstFrame` and `references` are
  uploads of the page. A clip takes minutes and costs more than a picture: start it from a button the person presses,
  show its progress, and keep what came back (`<video src="/_blob/<id>" controls>`) rather than asking again.
- `media.provenance(ref)` resolves how a stored file was made (`{kind, source, name, model?, request, by, at, maker,
  app?}`; `by` is `agent`, `page` or `editor`; `maker` is `source` when one of the person's sources made it and `app`
  when an agent app made it with a tool of its own, `app` naming that app), or `null` for a file with no record. It
  never carries a key.
- `options`: `signal` cancels the call (it rejects `cancelled`), `onProgress({done, total?, note?})` hears its progress.
  A call runs to its end: up to ten minutes for a slow source (thirty for a video), with progress as the source reports
  it.

The first call of each kind asks the person, in the Shell, naming the source and whether it sends what it is given off
this computer. Allowed, later calls of that kind ask nobody, until the person picks another source for the artifact
(then the next call asks again). "Don't allow" refuses every call `not_granted` until the person takes it back in the
artifact's AI models panel, where they also see what the page made and choose each kind's source. The agent's own
`media` calls never ask.

Every failure rejects with an `Error` whose `code` says why:

| Code | When | What the page does |
| --- | --- | --- |
| `no_source` | No source makes this kind (`fix` says where to set one up). | Say so, and work without it. |
| `not_granted` | The person said no, or closed the question. | Show it as an outcome; offer to try again from a button. |
| `unsupported` | The source cannot do what the request needs (word times with `timestamps: 'require'`, a transparent background, a loop, a first frame). | Ask without it. |
| `invalid_request` | The request is wrong (a path instead of an upload, an empty prompt). | Fix the code. |
| `rate_limited` | Over the hourly limit the person set, or the vendor's. | Wait, then try again. |
| `cancelled` | The page aborted it, or left. | Nothing. |
| `upstream_error` | The source failed or timed out. | Show it; let the person try again. |
| `session_expired` | The service refused the source's key. | Say so: the person fixes it in Settings → Models. |
| `capability_disabled` | This view may not make media (a picture of the page). | Show the page without it. |

Degrade, never break: `use('media')` is `null` for a guest, on a site that makes none, and on an older Open Artifacts; `limits()` says
`null` for a kind with no source, and `available: false` for one that cannot answer now; a speech source without
`timestamps` gives no word times, and a transcript source with `segments: false` gives the text as one segment, with no
times. Line captions up with each clip's start instead.

### `permissions`

Always granted.

- `state(name?)`, `request(names?)`: every declared capability is `granted` here, except `sample` and each
  connector (`mcp:<server>`, see `mcp` above), which the person allows: `state('sample')` is `granted`, `denied` ("Not this page") or `prompt` (a call would ask first), and never
  opens a dialog; `request('sample')` opens the same dialog as a call, without a model call, and resolves
  `{ sample: 'granted' | 'denied' | 'prompt' }` (`prompt` when the dialog was closed, or no window shows the page).
  `request()` with no names asks nothing. For browser permissions (camera, microphone, …) the browser's own state.
  `media` is `granted` where it is served: the person is asked by kind, on its first call (see `media` above).
- `manage()`: for a page that declares `sample`, opens the AI models panel, where the person changes the source or
  stops allowing the page; otherwise it does nothing.

### `hot`: the page across a change of its files

Always there, as `window.openArtifacts.hot` (and `use('hot')`), and never declared. When the artifact's files change,
open views reload and keep the page's scroll and the scroll of boxes with an `id`. A focused `textarea` or text,
search, URL or telephone input with a stable `id` keeps the person's draft (up to 8,192 UTF-16 code units) and
selection when its type, name and default are unchanged. A value set by the new page takes precedence. Sensitive
fields, including those marked `autocomplete="off"`, are excluded. Restoring a draft does not dispatch an `input`
event. If a form derives other state from typing, use `hot.snapshot` and `hot.ready` to restore the form and
recompute that state (for example, whether Save is enabled) without repeating writes.

- `snapshot(fn)`: `fn({ timeoutMs })` runs just before the view is replaced. Return (or resolve to, within
  `timeoutMs`) plain JSON of at most 256 KB; the next view of the same page in the same tab gets it as `data`.
- `ready(start)`: runs `start(data)` once, after the current script. A promise it returns holds the view back until
  it settles, for at most 5 seconds.
- `data`: what the replaced view handed over, or `{}` on a fresh load. `from`: null on a fresh load, otherwise
  `{ ver, handoff, note? }`, where `handoff` is `ok`, `empty` (no `snapshot`), `snapshot_error`, `snapshot_timeout`,
  `unclonable`, `oversize` or `unavailable` (no session storage). `gen`: how many handovers led here.
  `signal`: an `AbortSignal` aborted as the view is about to be replaced.
- `accept(handle)` lets the page decide how to respond to a change. `handle(update)` gets `from.ver`, `to.ver` and
  `changed` (paths added, edited or deleted between those versions, or `null` when unknown). Call `update.adopt()`
  to keep the view and move its address to the new version, then fetch the changed files with relative URLs.
  Use `update.defer()` to keep the current version until the page calls `restart()`, or `update.restart({ note? })`
  to reload. The page also reloads if the handler makes no decision, answers too late or throws.
- `restart({ note?, required? })`: reload now, handing over the snapshot. `note` (lowercase letters, digits and
  `._:-`, at most 64) comes back in the next view's `from.note`; `required: "hard-reload"` hands nothing over.

```js
const hot = window.openArtifacts?.hot;
hot?.accept(async (update) => {
  if (update.changed?.length === 1 && update.changed[0] === 'scores.json') {
    update.adopt();                                    // fetch('scores.json') now reads the new file
    render(await (await fetch('scores.json')).json());
  } else {
    update.restart();
  }
});
```

### `embed`: another artifact, live in the page

Never declared. On this computer and on an Open Artifacts site `use('embed')` gives it to every page; in a shared copy
and anywhere else embeds do not run, it is `null`, so write `embed?.render?.(…)` and give the element words of its own.

A page can show another artifact of the same place (this computer, or the site the page is on: a page, a dashboard, a
doc, a sheet, a deck, a design, a board, a film), or one part of one, running live inside one of its elements. When the person wants one of their artifacts in the
page, embed it: never rebuild it, and never write an `iframe` for it. To quote a figure or keep a snapshot, copy it
instead.

```html
<div id="kpis"><a href="LINK">Open the Q3 dashboard</a></div>
<script type="module">
  const embed = await window.openArtifacts.use('embed');
  const view = await embed?.render?.(document.getElementById('kpis'), { slug: 'art_…' });
</script>
```

- `slug` is the artifact's id (`art_…`), its `open-artifacts://artifact/<id>` address or its `/a/<id>` page on this
  computer or on the site. For one part, end it with `#` and the part's id: a page's `#name`, a deck's `#slide-2`, a dashboard card's
  `#<id>`, a doc's heading, a design's `#artboard-<name>` (that artboard alone and view-only; an interactive one
  plays). The whole artifact still loads, so a part hides nothing from the viewer. The form
  `{tool: 'render_artifact', input: {slug, input}}` (the tool-call form a page made elsewhere may use) works too.
- The element is a `div` or a `section`. The embed draws its own frame, so give the element no border, padding,
  background or shadow. Its children show where the embed does not (blocked, or embeds not running here): a link or a
  line that stands on its own. A link to an artifact of this computer leads nowhere on a site: on a site, link to the
  artifact's address there.
- Height: leave it unset for a page that scrolls and for a part of a page: the element follows its content. Set one
  (`70vh`, `480px`) for an artifact made from a type (doc, sheet, deck, board, dashboard, design, film), for a page
  that fills its window (`height: 100vh`), and when you pass `input` to a page that does not call `embed.fit(true)`.
  Without a height or a reported one, the frame is 480px. The bottom 44px of the element is the embed's footer: the
  artifact's kind and title, and **Open**, which opens it in a new tab.
- The person may edit it in the embed. To show it view-only, add `editable: false` beside `slug`: the embed then refuses
  saves, votes and forms included, and an embedded page's `user.canEdit()` is `false`.
- An artifact made from a type matches the background behind the element, else the viewer's scheme; a page that is
  always light or always dark adds `theme: 'light'` or `'dark'`. An embedded page keeps its own colors.
- `render(element, call)` never rejects: it resolves `{ status, reason, update(call), remove(), onStatus(fn),
  onMessage(fn) }`. `status` is `loading`, `live`, `blocked` or `fallback`, `reason` says why for the last two, and
  `onStatus` hears each later `{ status, reason }`. `blocked` reasons: `not_found`
  (no artifact by that link that the viewer may open), `self`, `nested` (this page is itself embedded), `too_many` (12 at
  once), `element` (not an element that can hold one), `bad_call`, `timeout` (it did not start within 20 seconds).
  `fallback` (`unsupported`, `snapshot`): embeds do not run in this view.
- `update(call)` takes a whole call, as `render` does. Render once for each element, keep the element when the page
  redraws (no `innerHTML` over it), and call `remove()` before it leaves the page; `remove()` shows its children again
  (status `fallback`, reason `removed`).
- To pass data, add `input: {…}` (JSON) in the form the artifact documents, and change it with `update`. Its author's
  code reads it, so send nothing private. `onMessage(fn)` hears what the embedded page emits: untrusted.
- On a site each viewer sees only what they may open themselves: an artifact not shared with them is `blocked`
  (`not_found`), and the element's words show. There the site's Shell draws the embed over the page, where the
  element is: the page's own menus, popovers and fixed headers do not cover it, so leave it room. The element is at
  least 160 × 120 px, and the embed takes clicks only while that much of it shows and once it has stayed in place for
  half a second; a wheel over it scrolls the page. While comments are open on the page, the embeds are hidden.

A page made to be embedded gives its parts stable ids (its `#name` views). There `use('embed')` gives, beside `render`:

- `embedded`: whether a page embeds this one now. `input()`: the input it passed, or `null`. `onInput(fn)`: hears each
  new input (returns the function that stops it). Both untrusted.
- Without input the element follows this page's height by itself. `fit(true)` makes it follow with input too, so call
  it only where the height tells nothing private; `fit(false)` stops.
- `emit(json)` (at most 64 KB) sends to the page that embeds this one, which can show it to people who cannot open this
  page: emit only what they may see. It returns `false` when nothing embeds the page.
- To heed `editable: false`, hide editing controls when `user.canEdit()` is `false`.

## Declared, but not served on this computer

These names are accepted in `capabilities`, and `use()` gives a namespace, but every call rejects with this code.
Write the page so it still works.

| Capability | Error code |
| --- | --- |
| `tts` | `capability_disabled` |
| `paste` | `capability_disabled` |

On a site (a page published to a self-hosted Open Artifacts), `sample` runs with each viewer's own key, added in the
same dialog and kept in their browser. A viewer may have none, and a site may turn it off, where every call rejects
`tools_unavailable`: treat `not_granted` and `tools_unavailable` as outcomes the page shows, not as bugs.

There, `media` is made only for the artifact's owner and editors, with their own key (kept in their browser) or the
site's own source. In `limits()`, a kind with no source here is `null`; a kind whose source cannot run in a browser, or
any kind with a source when the viewer cannot edit, is `available: false` with a `reason`. Anyone else's call rejects
`not_granted`, so show what the page has without it. Music and sound effects are made there as on a computer (clips
stored as uploads, their `dur` read from the file). Video is not made on a site, and is never `null` there:
`limits().video` is always `available: false` with the reason (a clip takes minutes, and a closed tab would lose one
already paid for), with or without a source, and a call rejects `unsupported` with a `fix` saying to have the agent
make it on a computer. Show the page without the clip rather than retrying.

Any other name is unknown here: `use()` resolves to `null`, and `publish` says so in its `notes`.
