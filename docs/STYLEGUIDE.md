# Offdesk UI Style Guide

Canonical UI and UX rules for Offdesk (`packages/app/`), adapted from mature monochrome workbench design systems (Orca / Linear / Claude Desktop).

## Core Identity: Monochrome and Quiet

Offdesk hosts rich content (terminals, Markdown Notes, Artifacts, Agent transcripts, Databases). Its own chrome must **recede and frame**, never compete with content.

- Reach for **neutral surfaces, hairlines, and typography weight** before color.
- Reserve accent and semantic colors strictly for **state and the single primary action** (`colors.accent`, `colors.ok`, `colors.warn`, `colors.err`). Never use colored borders as decoration.
- Never nest cards inside cards. Prefer unframed layouts with subtle hairlines (`colors.border`) and generous breathing room.
- Always use `colors.*` and `colorAlpha.*` tokens from `packages/app/lib/colors.ts` — never hardcode hex colors in components so all light/dark themes stay consistent.

## Strict Type Scale

Use these 5 type steps across all web/desktop surfaces. Avoid arbitrary intermediate sizes (`12.5px`, `13.5px`, `14.5px`).

| Role | Size | Line-height | Use for |
| --- | --- | --- | --- |
| Body / Composer | `14px` | `1.55` | Primary prose, message bodies, composer input, default buttons |
| Dense UI / Rows | `13px` | `1.45` | Sidebar items, list rows, tool activity lines, panel headers |
| Sub-text / Code | `12px` | `1.45` | Timestamps, secondary metadata, inline code, tool output, paths |
| Category Labels | `11px` | `1.2` | Uppercase section headings (`fontWeight: 600`, `letterSpacing: "0.05em"`) |
| Badges / Pills | `10px` | `1.2` | Compact status pills, unread counts, mono tags |

- **Prose & UI chrome**: sans-serif (`system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif`).
- **Paths, commands, diffs, IDs, terminal chrome**: monospace (`var(--font-mono), ui-monospace, monospace`).

## Surface & Row Hierarchy

- **Canvas**: `colors.bg0` (main reading & conversation surface).
- **Lifted panels / sidebars / composer**: `colors.bg1` separated by `1px solid ${colors.border}`.
- **Interactive hover / active row**: idle `transparent`, hover subtle `colors.bg2`, selected `colors.bg2` with `colors.fg0` + `fontWeight: 600` (no loud colored borders).
- **Primary action**: solid `colors.accent` with `colors.bg0` text — only ONE per flow.
- **Quiet back-out path**: Cancel, Close, Dismiss, and Stop are ghost/neutral controls — never red/destructive and never competing with the primary action.
- **Destructive**: Delete/Remove only; always confirm irreversible actions.

## Cards: Header / Body / Footer

Every card in Settings is a `SectionCard` from `odk-ui`; new cards elsewhere should be too. Fill its slots, don't rebuild them:

| Part | Slot | What goes there |
| --- | --- | --- |
| Header, left | `icon`, `title` | What the card is about |
| Header, below | `description` | One sentence, always at full width |
| Header, right | `action` | One small thing about the whole card: a status badge, a count, "Refresh all" |
| Body | `children` | Content and fields. For a list of rows set `rows`; each row brings `px-4 py-3` |
| Footer, left | `footer` | A hint or a state in words ("Unsaved changes") |
| Footer, right | `actions` | Buttons that act on the card (save, check, switch), the main one last |

- **By the card's width, not the screen's.** On a foldable the Settings nav takes a third of the screen: the card is about 420px wide while `sm:` already matches. `SectionCard` wraps on its own and is a container, so its content uses `@md:` / `@lg:`, never `sm:` / `md:`.
- A button that submits a form in the body goes in `actions` with `form="<form id>"`. A button that belongs to one field or row (add a key, invite, remove a member) stays next to it in the body.
- No card inside a card: use a hairline between sections, or one inset box.
- `odk-ui-architecture.test.ts` checks these for the Settings files.

## Page Layouts

A page is built from the named parts in `odk-ui/layout.tsx` and `odk-ui/actions.tsx`. The shell says how its screen is laid out, once, with `PageFrameProvider`; the parts take their sizes, the way back and "over the list or beside it" from that. **A page fills slots and never asks which device it is on**: no `isPhone`, no `density` prop, no own header row. What a page needs and no part has is added to the part, for every end at once.

| Part | What it is |
| --- | --- |
| `ListDetailPage` | A list and what is picked in it: beside it on the foldable and the desktop, a full page over it on a phone |
| `AppSidebar` | The desktop's way around: the space, the one thing to start, the pages, the computer and settings. Folded it is a column of icons with their names on hover; open it says the names and holds the chats |
| `SidebarGlance` | In the folded sidebar while the chats are out of sight: who works or waits, as an `AgentFigure` |
| `AppSheet` | The page beside an `AppSidebar`, as one sheet with an edge |
| `ListPane` | Only the list's side of that, where the shell itself holds what is open (the chats); `hidden` keeps its scroll and search |
| `ListHeader` | The one row over the list: avatar (or `onBack`, for a list opened from another), name (or a menu), search, then `ListHeaderAction`s with + last |
| `ListTitleMenu` | The page's name as a menu, in `ListHeader`'s `title`: which computer, which list |
| `FilterChips` | One row of kinds, states or the person's own groups, one of them on; a group has its actions behind a long press or right click |
| `ListPins` | Over the rows, what is kept at hand: `lg` pictures with names, five in a row. Folded it is one row; unfolded it adds `others` and `actions`. Pins are dragged into order |
| `ListAsks`, `ListAsk`, `ListAskRow`, `ListAsksMore` | Over the rows, what waits for the person: one in full with its answers and an `AgentFigure`, others in a line, the rest behind 还有 N 个. An answer is offered only with what it is about; `openToo` when it is something to look at first |
| `ListBody`, `ListSectionHeading` | The scrolling part, with those three in `top`; the line over a group, which folds it when it gets `onToggle` |
| `ListSection` | A heading with its rows: folds, says what to do while `empty`, and keeps `unread` in sight while folded |
| `ListRow` | One thing: `icon` or `picture`, `title`, `time`, `meta` (who and when, in a `metaTone`), `trailing` (a count, a state). `working` (工作中) stands where `time` does, with three moving dots |
| `ListTiles`, `ListTile` | In place of rows, for things told apart by how they look: two or more in a row, each a 4:3 `cover` with an `xs` `picture`, `title` and `meta` under it |
| `ListAvatar` | A row's `picture`, `sm`, `md` or `lg`: a portrait; `text` with the tool's `mark` on the corner for a chat without an Agent; `plain` for an icon. It moves while it works (a portrait types at its desk, an icon breathes), and nothing goes round it |
| `ListState`, `ListCount` | A word on how it is doing; how many are new; on a row with a `picture`, its `unread` instead |
| `ActionsMenu` | What can be done with a row, written once: `onOpenActions` gives it a place, and it is a bottom sheet after a long press on touch, a menu after a right click or ⋯ on the desktop |
| `ActionsItem`, `ActionsGroup`, `ActionsDivider` | An icon and a verb; more of them behind one line (移入分组); a line between kinds |
| `NameDialog` | Asks for one name: a new group, a rename |
| `ListRowMenu` | The state in front of a `ListRow` as a menu of its own, in its `control` |
| `ListHost` | The one thing such a list is about, over its links: who is there (`figures`, not on the desktop), its name, its state and its `Meters`. Pressing it opens how it is doing |
| `ListLinks`, `ListLink` | A short, fixed set of places to go in one card: the parts of a computer, its folders. Each has its icon, name and how it is doing |
| `ListNotice` | A banner at the top of the rows: the computer is away |
| `ListLoading` | In place of the rows on the first load: rows without their words, never half a list |
| `ListEmpty` | In place of the rows: loading again, nothing there yet, or what went wrong, and what to do |
| `DetailBar` | The row over what is open. Back, expand and close come by themselves; the page gives the name (`DetailTitle`) or segments, `actions` and `menu`. A `DetailBarAction` with `text` leads somewhere else: icon and word where there is room, the icon where not |
| `DetailBarAction`, `DetailBarButton`, `DetailBarMenu` | An icon; a button with text (at most one is `primary`); ⋯, with Delete last |
| `DetailTitle`, `DetailTitleField`, `DetailSaveState` | The name (pressing it renames; with `picture` and `meta` it also says who made it and when), the name while writing, 保存中 / 已保存 |
| `DetailBody`, `DetailMessage` | A column to read or write in; one line for loading, errors or nothing picked |
| `DetailProperties`, `DetailProperty` | Under the name, what is known about it (状态, 交给, 截止, 列表) on one plate: four in a row, two where it is narrow. Pressing one changes it, so it goes in a `MenuTrigger`'s `render` |
| `Meters` | How much of each is used, side by side: a percentage, a bar, and in red what is nearly full |
| `DetailRows` | `ListRow`s as the content of a detail |
| `DetailStep` | Around something opened within a detail (a terminal in the list of terminals): back leads to where it was opened, with the back button and the swipe too |
| `DetailPanel` | Around a detail shown in a chat's side panel |
| `DetailPane` | Around the `DetailBar` of what the shell itself holds (a chat, its side panel, Settings): `onBack` (with how many others are `waiting`), `onToggleExpanded`, `onClose` |
| `DetailTabs` | The views of a side panel, in its `DetailBar`, with how many there are in one |
| `ConfirmDialog`, `ConfirmDeleteDialog` | Asks once before something that can't be undone; the second one before deleting |
| `useConfirmDelete` | The same dialog for a screen's delete buttons: `confirmDelete({ title, onDelete })` on press, `confirmDeleteDialog` rendered once. Everything that deletes saved data asks; `odk-ui-architecture.test.ts` checks |
| `ComposerDock`, `ComposerCard`, `ComposerField` | Under a chat: where the box stands, the box, and in it the text with its buttons (`compact`: one row) |
| `ComposerSeat` | First in `ComposerCard`, one row: an `AgentFigure`, what it is doing, and one action (停下). Gone when there is nothing to say |
| `ComposerAsk`, `ComposerAskOptions`, `ComposerAskOption` | Over the text in `ComposerCard`: what waits for the person, answered by pressing one, by the buttons in its `footer`, or by writing. A long one scrolls between its title and `footer` |
| `ComposerStart` | A page for something that isn't there yet (新对话): a question, a large `AgentFigure` on the box, and the choices under it |
| `ComposerChoices`, `ComposerChoice`, `ComposerChoiceMore` | Under the box: pictures with names, one of them on (who gets it) |
| `FormPage` | Something new to fill in (a task): a page of its own on the phone and the foldable, a dialog on the desktop. It has the button that makes it, `tools`, a `choice` of where it goes, `files`, and `failure`. Leaving with the way back keeps what was typed; the page brings it back |
| `FormName`, `FormText`, `FormTool`, `FormChoice` | In a `FormPage`: its name in one line, what else there is to say, something to add or switch on, one of a few |
| `PhonePage` | A full page over a touch screen, for the few cases `ListDetailPage` and `FormPage` don't cover |

- **The message list is one flat list by time.** An Agent's own chat has the Agent's name; a task has its own name, with who is on it before the last message and its number (OFF-240) at the end of that line; a plain chat has its folder's name as its picture. Pinned and waiting ones stay in the list too. Nothing is nested. On the phone and the foldable it is laid out as chat apps do (`ListBody lined`): rows from edge to edge with a line between them, what is new as a red dot on the picture, the time as a clock, and the pinned ones on grey at the top with a row that folds them (`ListPinned`).
- **A task to review is a row like any other**, in its group, with 等你审核 after its number. It is approved on its own page, in one press, and the notice takes it back. Nothing stands over the task list.
- An Agent is an `AgentPortrait` in a row, and an `AgentFigure` where it sits at an edge (`working`, `asking`, `done`).
- **What an Agent does now and asks is said at the composer**, once: not in the chat's bar and not as a card among the messages.
- **Text is one step smaller on the desktop** than on a phone or foldable. The parts do it by themselves; text to read or write takes `var(--odk-text-body)`, lines about it `var(--odk-text-sub)` (`global.css`).
- Pass icons bare (`<Plus />`): the part gives them their size.
- **Back is one step at a time**, however it is asked for: the arrow in the bar, Android's back button, or the swipe in from the left edge that `EdgeBack` adds in the iPhone app. The parts above register themselves; anything else that covers the page calls `useMobileBackHandler`.
- See them all, on each end, on the dev server at `/examples/page-layout.html` (`packages/app/examples/page-layout.tsx`).
- The chat's bar is `PrecisionLiveChatHeader` on every end; the shell only passes its `place`. A new chat action goes in its ⋯ once. The task a chat is about stands in it as a button with its number (`lib/chatTasks.ts`), and the task's way back leads to the chat.
- `odk-ui-architecture.test.ts` keeps header rows made by hand out of screens.

## Agent & Bot Transcript Craft

Both `BotChatWorkspace.web.tsx` and `TerminalChatOverlay.web.tsx` are **siblings** and MUST share `AgentActivityFeed.web.tsx`:

1. **Semantic Tool Lines**: never show raw programmer strings (`run_command`, `read_file`, `tool`). Parse tool calls into a concise human verb + target with a fixed-slot Lucide icon (`Eye` Read, `SquareTerminal` Ran, `Pencil` Edited, `Search` Searched, `Globe` Web, `Bot` Agent, `Brain` Thought).
2. **Grouped Tool Run Summaries**: summarize settled runs semantically (e.g. `Read 3 files · Ran 2 commands` with separate `1 failed` count if any), not generic `5 steps`.
3. **Progressive Disclosure**: keep each tool line to 1 calm row; click any step to inspect its command/output detail. Never dump raw `<pre>` output inline by default.
4. **Quiet Live Activity Row**: while working, show a clean `Loader2` spinner + live current action + elapsed timer (`12s`) + expandable live thought/steps. Auto-collapse smoothly once the final Markdown reply arrives.
5. **Messages From Other Agents Are Letters**: what another Agent asks, answers or hands over is a `ChatLetter` (`odk-ui`), on the left: its picture, its name (which opens its chat), what it wants in a word, then its words. Never the raw line the Hub typed (`[offdesk orch … ]`, `[Offdesk] @… `): `parseOffdeskSystemNotice` reads those, and the message list shows only the words. The user's own side is only what the user wrote.
6. **Duration-Matched Feedback**:
   - `<100ms`: no spinner.
   - `100ms–1s`: disabled control only.
   - `1–3s`: spinner or label swap. A `React.lazy` pane uses `PaneLoading` (`odk-ui`) as its `Suspense` fallback: its spinner waits 1s. Size a `Spinner` with `className` (`size-4`).
   - `3s+`: live stage label + elapsed timer + Stop control; if no backend ack within `12s`, surface a direct Retry/Wake recovery action instead of an infinite spinner.

## Screen UX Review Checklist

Before merging any UI PR, verify:
1. **Progressive disclosure**: high-frequency actions visible; low-frequency actions tucked into menus or collapsible drawers.
2. **1–2 click workflows**: starter prompts send immediately; common actions require no unnecessary modal/confirmation.
3. **Copy quality**: concise, direct verbs and concrete nouns; never overclaim actions not backed by real state.
4. **Alignment & breathing room**: consistent left grid, right-aligned counts/timestamps, no jammed toolbars.
5. **Dialog header close-button clearance**: `Dialog` renders a floating top-right `×` button (`showCloseButton = true`). Keep `DialogHeader` limited to title + description (with its built-in `pe-12` trailing gutter) and never place right-aligned action buttons in `DialogHeader` — move secondary actions (e.g. Refresh / Re-check) to `DialogFooter` or `DialogBody`, or disable `showCloseButton` if supplying a custom header bar.
6. **Respect Coss UI primitive sizing & typography**: Do not pass custom `h-*`, `leading-*`, `text-*`, or padding overrides in `className` to `Input`, `SelectTrigger`, `Button`, `Textarea`, or `Badge`. Use their built-in `size` and `variant` props and limit `className` to layout width/flex (`w-*`, `flex-1`, `shrink-0`).
6. **Cross-platform**: respect macOS traffic-light gutter (`top: 36px` on desktop Tauri), `⌘` on Mac vs `Ctrl+` elsewhere, and clean mobile/compact responsiveness.
7. **Dates and times**: use `DatePicker`, `DateRangePicker`, `TimePicker` or `DateTimePicker` (or `Calendar` / `RangeCalendar` without a field) from `odk-ui`, not `<Input type="date">` or `type="time"`. All take `value` / `onValueChange` with plain strings: a day is `YYYY-MM-DD`, a time `HH:mm` (`HH:mm:ss` with `seconds`), a moment `YYYY-MM-DDTHH:mm`, and empty is `null`. `min` / `max` limit them, and `disabled` takes `true`, a list of days or a function. See every one of them on the dev server at `/examples/date-time.html` (`packages/app/examples/date-time.tsx`).
