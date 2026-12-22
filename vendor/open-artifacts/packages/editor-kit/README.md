# @openartifactsai/editor-kit

What the artifact editors (`design-editor`, `slides-editor`,
`whiteboard-editor`, `design-system-editor`) share beyond the UI primitives of
`@openartifactsai/ui`. It is private and is not built on its own: each editor's
Vite build compiles the sources it imports.

The kit holds behavior and views. Each editor keeps its document model and
stores, and connects them to the kit through a small **adapter**: an object of
callbacks the kit calls. The kit never imports an editor.

## Entries

| Import | What | Rules |
|---|---|---|
| `@openartifactsai/editor-kit` | Pure modules: stores, controllers, helpers (`src/index.ts`) | `.ts` only. No React views, no `@openartifactsai/ui`, lucide or Base UI. Loads in `node --test`. |
| `@openartifactsai/editor-kit/language` | `setKitLanguage` accepts the editor’s label, template and region functions. Set them before loading the kit. | Plain TypeScript. Editors that omit the adapter keep their English labels. |
| `@openartifactsai/editor-kit/react` | The shared views (`src/react.ts`) | May import `@openartifactsai/ui`, React, lucide. |
| `@openartifactsai/editor-kit/video-shrink` | Shrinking videos over the 20 MB limit before they are stored (`src/video-shrink/`): the plan for each try, the queue (`queueShrink`, `cancelShrink`, `useVideoShrink`), the messages, and the worker it starts (mediabunny) | `.ts` only. Kept out of the pure entry so editors without videos do not bundle the worker. |
| `@openartifactsai/editor-kit/video-shrink/notice` | `VideoShrinkNotice`: the toast that shows the queue's progress and Cancel | Mount it once in an editor that queues shrinks. |
| `@openartifactsai/editor-kit/styles.css` | `@source "./"`, so Tailwind scans the kit for class names | Import it after the UI kit's sheet. |

`test/isolation.test.ts` enforces these rules: it checks every import in
`src/`, keeps the pure modules free of views, and loads the pure entry in
node.

## What lives where

Pure entry (`src/`):

| Module | Contents |
|---|---|
| `collab/comments.ts` | `createComments(adapter)`: the comments store and actions (threads, drafts, replies, resolve, send to agent). A post can finish after its card closes. The controller keeps the thread and leaves the next draft or selection alone. |
| `collab/history.ts` | `createHistory(adapter)`: the version history store (list, preview, restore, notices). |
| `collab/history-wiring.ts` | `wireVersionHistory`, `readVersionFiles`: history over the `history` capability with a files store. |
| `collab/presence.ts` | `createPresence(adapter)`, peer colors (`PEER_COLORS`, `AGENT_COLOR`, `peerColor`), `peerValue`. |
| `collab/collab.ts` | `createCollab`: the glue between comments, history and the Shell (chrome report, commands, the right-hand panel, Esc and comment-mode keys). |
| `collab/pins.ts` | Camera math for comment pins and cards. |
| `collab/pin-face.ts` | Numbered pins: `authorColors(name, agent, present?)`, `pinColors(thread, present?)`, `pinBadgeText(n)`, `pinBadgeWidth(n)`, `pinBadgeColors(resolved)`, `pinWidth(n)`, `pinTooltip`, `threadNumber`, `pinBox(point, viewport, width?)`. |
| `annotate/` | The annotation tools (see [Annotation tools](#annotation-tools)): `AnnotateSurface`, `createAnnotate` (made by `createComments`), the marks' model and history, geometry and hit-testing, drawing (`drawMarks`), what marks touch (`touchTargets`, `readFreehand`), the picture (`pictureBox`, `composePicture`) and their words (`ANNOTATE_WORDS`). |
| `merge.ts` | `mergeLines(base, ours, theirs, { adjacent })`: three-way line merge. `adjacent: 'conflict'` (slides) refuses changes on touching lines; the default `'merge'` (design system) takes both. |
| `find.ts` | `occurrences`, `excerpt`, `stepIndex`, `createFind(adapter)`, `highlightText`, `clearFindHighlights` (CSS Custom Highlight API). |
| `roles.ts` | `roleAbilities(role)`, `readOnlyLabel(role)`. |
| `session.ts` | `connectHost(names)`, `sessionSlot()`, `GUEST_VIEWER`, `artifactPath`, `projectPath`. |
| `shell.ts` | `agentChrome`, `chromeReporter` (deduped reports), `createShellBridge` (a bridge with a React hook for what the Shell draws). |
| `agent.ts` | `agentResultMessage(result, subject)`, `sendFailure`, `watchAgentStatus`. |
| `downloads.ts` | `saveFile` (host downloads, else the browser), `browserDownload`, `browserDownloadUrl`. |
| `export-delivery.ts` | An export the host did not save: `saveExport` (a host save that answers with the kind of refusal: `withheld`, `no_host_save`, `too_large`, `not_saved`), `handOverExport`, `useExportDelivery` (the files of the "Export ready" dialog) and its words (`DELIVERY_WORDS`, `deliveryNote`, `DOWNLOADS_WITHHELD_MESSAGE`). |
| `export-notes.ts` | `useExportNotes`: the notes an export left, for the Export notes dialog. |
| `follow.ts` | `createFollower(host)`: following the agent's work on a canvas (frames new work once the agent is quiet, counts what lands out of view and on which side, stops when the viewer takes over). The editor supplies boxes, camera and timers through a `FollowHost`. |
| `design-systems.ts` | `createSystemsLoader(adapter)`: reads installed design systems under `project/ds/` and reloads them when they change. |
| `stash.ts` | `storedJson`, `stashFresh`, `STASH_KEEP_MS`, `normalizeJson`: recovery stashes in `localStorage`. |
| `page-link.ts` | `#page=` links and browser history for pages. |
| `announce.ts` | `announce(message)` for the screen reader live region. |
| `keys.ts` | `isApplePlatform`, `MOD`, `ALT`, `SHIFT`, `modKey`, `isTextField`. |
| `align.ts` | `ALIGN_ACTIONS`, `alignInfo`, `alignShortcut`, `alignActionOfKey`, `alignOffsets`, `isAligned`: lining picked things up with each other (the six actions and their ⌥ letters). |

React entry: `CommentViews` (pins, capture, cards), `CommentList`, `AnnotateToolbar`, `MarksCanvas`,
`AnnotationThumb` and `AnnotationFallback`,
`HistoryViews` (aside, preview bar), `PresenceViews` (avatars, cursors, peer
boxes), `Announcer`, `chrome.tsx` (`ChromeButton`, `ChromeMenu*`, `Card`,
`Tip`, `POPUP`…), `FindBar`, `ShortcutsSheet` (a keyboard shortcuts dialog from groups of rows),
`ExportDeliveryDialog` ("Export ready": download a file the host did not save again, or drag it out) and
`ExportNotesDialog`.

Token helpers for installed design systems (`styleDeclarations`, `styleTag`,
`installedKey`, `lengthPx`) live in `@openartifactsai/design-system-core`
(`installed.ts`) because they describe the token format, not an editor.

## Adopting a module

1. Add `"@openartifactsai/editor-kit": "0.1.0"` to the editor's `dependencies`
   and run `npm install` (the workspace symlink resolves it; no Vite alias is
   needed).
2. In the editor's `styles.css`, after `@import "@openartifactsai/ui/styles.css";`,
   add `@import "@openartifactsai/editor-kit/styles.css";`. Define the chrome
   tokens the shared views use in the editor's `@theme`: the colors
   `--color-chrome`, `-fg`, `-muted`, `-accent`, `-hover`, `-line`,
   `-pressed`, `-pressed-fg` and `-focus` (the focus outline), and the
   shadows `--shadow-chrome` and `--shadow-chrome-popup`.
3. Write the adapter next to the editor's store, usually in
   `src/services/<module>.ts`, and export what the rest of the editor uses
   from there. Components import views from `/react`.
4. Delete the editor's own copy and its tests; the kit's tests cover the
   shared part. Keep tests for what the adapter adds.

## Adapter contracts

- **`CommentsAdapter<A>`** (`A`: the editor's anchor). Required: `parse`,
  `serialize`, `label`, `canComment`, `canSendToAgent`. Optional: `location`
  (stored for the agent), `state` (`ok`/`moved`/`detached`/`orphaned`),
  `stateNote`, `reveal`, `notify`, `agentName`, `onModeChange`, `noun`,
  `maxThreads`, `place` (the thing a thread is on and the units of its numbers, merged into `location` as `target` and
  `space`), and `annotate` (an `AnnotateSurface<A>`: comment mode gets the annotation tools).
- **`HistoryAdapter<P>`** (`P`: a loaded preview). `loadPreview(history, n)`
  reads version `n`; optional `notify` and `noun`.
- **`PresenceAdapter<S>`** (`S`: what the editor publishes besides the
  pointer). `key`, `snapshot`, `parse`, `watch(changed)` (returns an
  unsubscribe), `pointer(event)` (world point or `null`), optional
  `wrotePath`.
- **`createCollab({ comments, history, adapter })`**. `comments` and `history`
  are a kit controller or an editor's own store of the same shape
  (`CollabComments`, `CollabHistory`). `CollabAdapter`: `onSurface`,
  `readOnly`, optional `showSurface`, `commentOnSelection` and `pageButton`.
- **`FindAdapter<M>`** (`M`: a match). `search(query)`, `reveal(match, index,
  count)`, `onClose`, optional `start(matches)` and `noResults`. Stepping
  searches again, so matches follow edits. For highlights, call
  `highlightText(doc, root, query, ownerOf, occurrence)`; `ownerOf(parent)`
  says which element owns a text node (its key and whether it is the current
  match) or `null` to skip it.
- **`SystemsLoaderAdapter<R, S>`**. `artifact()`, `records()`,
  `subscribe(listener)`, `read(record, tokens, text)` and `loaded(result)`. Call
  `start()` once the session is connected. The loader reloads when the
  installed records change or a copy's `tokens.json` changes, and drops reads
  that a newer reload overtook.
- **Session**. `connectHost(['artifact', 'agent', …])` installs the page
  provider, then connects the user, the named capabilities and the Shell, and
  returns `{ viewer, abilities, shell, ...capabilities }`. Keep the result in
  a `sessionSlot()`. A page that connected to the Shell before the session
  (to report early) passes that connection as `connectHost(names, shell)`.
- **Shell**. Use `chromeReporter(shell, build)` when the editor subscribes
  its own stores and handles commands itself (design, slides, design
  system). Use `createShellBridge(() => shell)` when several modules
  contribute parts of the report and register command handlers
  (whiteboard).
- **Save state**. Report `saved: 'saving'` for edits that are on their way,
  including edits still waiting out the write debounce (a live-store `dirty`
  status); the Shell shows "Saving…" only once it lasts half a second.
  `unsaved` is for edits the page could not save, and the Shell shows it as a
  failure ("Couldn't save", with a retry when `save_now` is enabled).
- **Opening**. A page that needs a moment after it connects to draw its first
  view (the whiteboard, restoring its camera and loading its board) reports
  `ready: false` as early as it can, and `ready: true` once that view is up.
  The Shell keeps its loading cover over the page until then, for at most
  `CHROME_READY_TIMEOUT_MS` (10 s), and ignores `ready: false` once the page
  has been shown. A page that never sends `ready` shows on its first report.
- **Downloads**. `saveFile(downloads, name, blob)` returns `{ to: 'host' }`
  or `{ to: 'browser' }`, so the editor can choose its toast.

## Annotation tools

Editors use `watchCanvasPinches` on the common ancestor of the content and its floating tools. The annotation toolbar
passes along pinches that stay inside its shadow root. Views that zoom by a factor can use `watchTrackpadZoom` to
handle Safari's scale and accompanying wheels together. Motion sets `fixedPicture` on the toolbar over a film frame
so a pinch there leaves the timeline alone. Ordinary scrolling, tool presses and typing stay inside the comments layer.

An editor whose comments adapter has `annotate` gets, in comment mode, a toolbar at the bottom of the surface:
Comment (pick a place, as before) | Pen | Shapes (line, arrow, rectangle, ellipse, step) | Text, then, with a drawing
tool in hand or marks drawn, colour, width and **Write comment** (it puts focus in the comment's field, also when pressed again with the comment open after more marks, which it then takes in), while there is anything to undo or redo, undo, redo
and clear, and Close. Its menus open above it. On a narrow surface the tools fold into one menu, then the colour and
the width join them and Write comment becomes an arrow (`toolbar-layout.ts`, measured). It is one Tab stop: the
arrows, Home and End move between its controls (Write comment has no key of its own: the arrows reach it). F6 that the editor leaves alone puts the focus on that Tab stop, and so does `focusAnnotateToolbar(root)`, which an editor's own F6 regions call for the bar the toolbar stands in for; F6 on the toolbar goes back to where the focus came from. When the new comment's field closes (Escape, Mark) with the focus left nowhere, the focus comes back to the toolbar. With focus on it, the keys it does not use itself act as on the surface (Escape included, after a menu: a menu open, Escape only closes it). Keys on the surface: V, P, R, O, A, L, T (less the editor's
`reservedKeys`), ⌘/Ctrl+Z, ⇧⌘/Ctrl+Z (Ctrl+Y off Apple platforms), arrows (move; with ⌘/Ctrl resize; a held key is
one undo step), Delete, Enter (the pick: next mark; a shape tool: that shape over the middle of what shows; Step: a
stamp there; Text: a label field), Esc. Steps are numbered 1, 2, 3 in the order they were placed; deleting one
numbers the rest again. A pen click leaves a dot. A stroke belongs to the pointer that began it: other
fingers are ignored, and a cancelled pointer keeps the stroke or shape as far as it got (a move goes back). The layer
is a Tab stop (`role="application"`) with `touch-action: none`; keyboard actions, undo and redo are read out with
where the mark is. The marks are posted with the comment as `annotation` (in the artifact's own space, with what they
touch), with a picture of what was in view (reaching past it for the anchor and the marks, cut to the space's
bounds) and a thumbnail; the agent also reads them in words in `detail`. The thumbnail draws thin strokes wider so
they survive reduction and compression; the full-size picture and saved marks keep their original widths.

Close (or the editor's Comment button, through `requestClose`) with marks or words not posted asks first, its title
and line naming what would go: "Discard your marks?", "Discard your comment?" or "Discard your marks and words?".
Keep editing keeps everything and puts the focus back where it was; Discard drops the marks and the words written with
them and ends comment mode. Comment mode ending any other way clears the new comment's words too, unless marks still
wait (they keep them), so the next comment starts empty. A comment set aside on its pencil pin (`parked`) keeps its
words.

The surface is what the editor knows (all coordinates in its space; TSDoc on each member in `annotate/surface.ts`):

| Member | |
|---|---|
| `space()` | The space marks are drawn in now (`{ kind: 'slide', unit: 'px', width, height, at: { slide } }`), or `null` (the tools wait). |
| `camera()` | Layer pixels from space units: `layer = space × zoom + (x, y)`. The layer is the box `CommentCapture` fills. |
| `bounds?()` | Where marks may go (default: the space's size). |
| `anchorOf(box)` | The anchor of a comment on marks drawn on their own (an area, or the smallest element holding them). |
| `boxOf(anchor)` | The anchor's box now, or `null` where it does not resolve. Posted marks scale from the box they were drawn with to this one. |
| `targets(box)` | The artifact's things near a box, each with `bounds`: what marks cover and point at. |
| `picture(box, scale)` | A picture of the content only (no pins, selection or guides) at `scale` px per unit. Within 3 s. |
| `drawing?(on)` | Marking starts or stops (a film pauses on its frame). |
| `version?()` | The artifact's history version, kept with the annotation. |
| `reservedKeys?` | Letters the editor keeps in comment mode (a film's R, J, K, L): the tools do not take them, the toolbar hands them on and leaves their hint out. |
| `areas?` | `false` where a drag with the comment pick comments on no area: the pick's tip then only offers a click (`pickDetailNoArea`). Default `true`. |
| `shownLayer?()` | The part of the layer that shows (layer pixels) when the editor's panels or bars cover the rest, or the layer spans more than the artifact's scroller: Enter with a draw tool adds its mark in the middle of it. Default: the whole layer. |

Wiring, in short:

```ts
const comments = createComments<Anchor>({
  ...adapter,
  place: (anchor) => ({ target: targetOf(anchor), space: currentSpace() }),
  annotate: {
    space: () => ({ kind: 'slide', unit: 'px', width: 1920, height: 1080, at: { slide: current().id } }),
    camera: () => ({ x: 0, y: 0, zoom: scale() }),
    anchorOf: (box) => areaAnchor(box),
    boxOf: (anchor) => boxOfAnchor(anchor),
    targets: (box) => elementsNear(box).map((el) => ({ id: el.id, kind: el.kind, label: el.text, bounds: [el.x, el.y, el.w, el.h] })),
    picture: (box, scale) => renderSlide(current(), box, scale),
  },
});
```

```tsx
<div className="relative">            {/* the surface */}
  <CommentCapture comments={comments} … />   {/* draws the marks and takes the presses */}
  <CommentPins comments={comments} … />      {/* posted marks show while a card is open or a pin hovered */}
  <AnnotateToolbar comments={comments} />
</div>
```

`createCollab` reports `comments.annotate: true`, takes the Shell's `comments_mode` `tool`, and routes the keys (with
`repeat`) and Escape (a press, then the selection, then the composer, the card, and the mode, which asks before marks not posted are
dropped). The composer's header has a pen button at the right of what the comment is on: "Add marks" with no marks, "Marks · 3" with
some; either goes back to marking. When the picture could not be taken it shows "Try again" and "Post without picture".
In a card every message with marks shows its thumbnail as an attachment (`AnnotationAttachment`), which opens the full
picture; while the thread is open its marks are also drawn on the artifact again, unless its place changed shape by more
than 25% or is gone, when a line under the picture says the place may have changed. The comment list shows the
thumbnail. The feature's words share one noun, "mark": "Add marks", "Marks · 3", "Marking tools".

The words are in `ANNOTATE_WORDS`: an editor's language test adds `Object.values(ANNOTATE_WORDS)` to the kit's labels,
and its locales translate them.

## Numbered pins

A thread the host numbered (`thread.n`) gets a numbered pin in every editor. The pin is its author's avatar in the
pin's shape: 36 px, a 2 px white rim and a soft shadow in both themes, filled with the colour the author has in this
artifact (`CommentPins`' `authorColor`; the Design System passes its presence colours), else the one their name always
gets (`peerColorFromId`, the same in every editor), and the plain avatar's grey only when the thread has no author
name; the agent's threads take the agent avatar's brand fill and glyph (`pinColors`). One initial (15 px, medium) sits in the
middle, its colour chosen for contrast. A badge with the thread's number hangs off the bottom-right corner, written
`#7` as the card and the list write it (`pinBadgeText`; the pin's accessible name stays "Comment 7"): white 11.5 px
semibold tabular digits on near-black ink in both themes (`pinBadgeColors`: it names the thread, so it is not
blue, which stays for news, the open ring and the comment being written), 18 px high, a 1.5 px white rim and a shadow. Its left edge stays where a
one-digit badge has it, clear of the tip and the initial, and a longer number grows it to the right, past the pin
(`pinBadgeWidth`). Resolved, the pin turns grey and the badge a lighter grey. Every other avatar of a comment's author (card header and replies, list rows, `@` suggestions, Docs' comment
initials) takes the same colours from `authorColors`, and keeps the person's colour when the thread is resolved; an
editor that knows people's colours here provides them with `AuthorColorContext` (the Design System, from presence). A dot with a white rim at the top-right marks news
since the viewer last opened it; an accent ring goes round the pin while it is open. The pin sits above and to the right
of its point, its sharp corner at the bottom left; it hangs below, sharp corner at the top left, only where there is no
room above (`pinBox`; its `up` says which way the card opens, apart from the pin's side). The comment being written is
an accent pin with a pencil. `pinWidth` is the room a pin takes across, out to the badge's rim (51 for one digit, then 8
more a digit): edge tabs, the stack (numbered pins 8 px apart), the gap kept from the surface's right edge and where the
card opens all use it. `#n` shows in list rows and card headers. Threads without a number keep the plain avatar pin.

## Left in the editors

These look alike but are not shared yet, because they depend on each
editor's document store, file kinds or look:

- `services/sync.ts` (the debounced publish, conflict merge and offline
  retry). The loop has the same shape everywhere, but what is sent, how it is
  acknowledged and when it saves again differ per store.
- Each editor's `systemFromTokens` and recovery banner.
- The whiteboard's chrome, find and announcer, and the slides comments
  service. They have their own views and comment semantics.
- The design system's history and presence, and its markdown, live-props,
  type and comment-anchor helpers. They have no second user yet.

Move one into the kit when a second editor needs the same thing.
