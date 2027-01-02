# Offdesk UI Style Guide

Canonical UI and UX rules for Offdesk (`packages/app/`), adapted from mature monochrome workbench design systems (Orca / Linear / Claude Desktop).

## Core Identity: Monochrome and Quiet

Offdesk hosts rich content (terminals, Markdown Notes, Artifacts, Agent transcripts, Databases). Its own chrome must **recede and frame**, never compete with content.

- Reach for **neutral surfaces, hairlines, and typography weight** before color.
- Reserve accent and semantic colors strictly for **state and the single primary action** (`colors.accent`, `colors.ok`, `colors.warn`, `colors.err`). Never use colored borders as decoration.
- Always use tokens (`bg-background`, `bg-frame`, `text-muted-foreground`, `border-border`, or `colors.*` from `packages/app/lib/colors.ts` in inline styles) — never hardcode hex colors in components, so all light/dark themes stay consistent.
- Colour comes from two places only: an Agent's picture, and a state (working, waiting, overdue, failed). Everything else is black, white and grey.

## Ground, Tray, Panel

Three layers, and nothing in between. This is Coss UI's frame pattern, used everywhere:

| Layer | Token | Part | What it is |
| --- | --- | --- | --- |
| Ground | `bg-canvas` (touch), `bg-background` (desktop panes) | `ListPane`, `ListDetailPage`, `DetailBody` | What a screen stands on. A page's header and every list stand straight on it |
| Tray | `bg-frame`, `rounded-2xl`, 4px padding | `CardFrame`, and through it `Meters`, `DetailProperties`, `SectionCard`, `ComposerCard` | A light grey holder that gathers what belongs together. Its name and count stand on it as a strip (`text-sub`, semibold); so does what an Agent is doing, over the composer |
| Panel | `bg-background`, `rounded-xl`, hairline border, `shadow-xs/5` | `CardPanel` | The white sheet on a tray. Fields, messages and a card's text are on a panel |

- **One layer of each.** No tray in a tray, no panel in a panel, no panel without a tray. Inside a panel, separate with a hairline.
- **A list has none of this.** Its rows lie on the ground on every screen and in a detail: no tray, no panel, no line between them, no tile behind an icon or a face. What parts them is room, and a small grey heading over a group. Only the row that is pressed, pointed at or open has a fill (`bg-accent`, `rounded-lg`), wider than its words by 12px, so the words of rows, headings and the page line up (20px from the edge on touch, 16px on the desktop, with the other text in a detail).
- **A pane of the desktop is a panel itself**: the list, what is open and a side panel are white panels 6px apart on the canvas (`AppSheet` lays them out; a screen never draws a line between two columns).
- A screen never writes `bg-frame` or `bg-canvas`, a border with a radius and a shadow, or its own card: it takes a part from the table. `odk-ui-style.test.ts` checks.
- Selected is a grey fill (`bg-accent`) with the same text; hover is half of it. No coloured edge, no bold on selection.
- Corners: `rounded-lg` a control or a small tile, `rounded-xl` a panel, `rounded-2xl` a tray, `rounded-full` a dot or a count. Nothing else.
- Shadows: `shadow-xs/5` on a panel, the popup parts' own shadow on what floats. Nothing else.

## Five Text Sizes

Text has five sizes, by what it is. Each is smaller where the screen is dense (the desktop), by itself, except `text-body`, which is 14 everywhere: **never write `touch ? "text-…" : "text-…"`, and never a size in px.**

| Class | Touch | Desktop | Use for |
| --- | --- | --- | --- |
| `text-page` | 17 | 15 | A page's name in its header; a number that is the point (a meter) |
| `text-row` | 15 | 14 | A row's title; the name of what is open |
| `text-body` | 14 | 14 | Text to read or write: a message, the composer, a property's value |
| `text-sub` | 13 | 12 | The line under a title, a tray's strip, a chip, what an Agent is doing |
| `text-tiny` | 12 | 11.5 | A time, a state at the end of a row, a property's label |

- A control (`Button`, `Input`, `Badge`, `Select`) has its own size; don't pass it `text-*`, `h-*` or padding.
- Weight: 400 for text, 500 for a row's title, 600 for a page's or a tray's name. Nothing bolder.
- **Prose & UI chrome**: sans-serif. **Paths, commands, diffs, IDs, terminal chrome**: monospace (`font-mono`).
- The sizes are in `global.css` (`--odk-text-*`), and `lib/cn.ts` knows them as sizes, so `cn("text-sm", "text-row")` keeps the last one.

## Actions

- **Primary action**: solid `Button` — only ONE per flow.
- **Quiet back-out path**: Cancel, Close, Dismiss, and Stop are ghost/outline controls — never red/destructive and never competing with the primary action.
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
- A `SectionCard` is a tray with its panel. No card inside a card: use a hairline between sections, or one inset box.
- `odk-ui-architecture.test.ts` checks these for the Settings files.

## Page Layouts

A page is built from the named parts in `odk-ui/layout.tsx` and `odk-ui/actions.tsx`. The shell says how its screen is laid out, once, with `PageFrameProvider`; the parts take their sizes, the way back and "over the list or beside it" from that. **A page fills slots and never asks which device it is on**: no `isPhone`, no `density` prop, no own header row. What a page needs and no part has is added to the part, for every end at once.

| Part | What it is |
| --- | --- |
| `ListDetailPage` | A list and what is picked in it: beside it on the foldable and the desktop, a full page over it on a phone |
| `AppSidebar` | The desktop's way around: the space, the one thing to start, the pages, the computer and settings. Folded it is a column of icons with their names on hover; open it says the names and holds the chats |
| `SidebarGlance` | In the folded sidebar while the chats are out of sight: who works or waits, as an `AgentFigure` |
| `AppGround` | What the desktop app stands on: the canvas, under its `AppSidebar` and `AppSheet` |
| `AppSheet` | The page beside an `AppSidebar`: its panes, side by side on the canvas and a little apart |
| `AppMain` | What is open, in an `AppSheet`: one pane. When what it holds brings its own panes (a `ListDetailPage`, `AppPanes`) it only gives them their place |
| `AppPanes`, `AppPane`, `AppPaneResizer` | Panes the shell lays out itself: a chat and the side panel beside it, with the handle in the gap between them |
| `ListPane` | Only the list's side of that, where the shell itself holds what is open (the chats); `hidden` keeps its scroll and search. In an `AppSheet` it is a pane of its own |
| `ListHeader` | The one row over the list: avatar (or `onBack`, for a list opened from another), name (or a menu), search, then `ListHeaderAction`s with + last |
| `ListTitleMenu` | The page's name as a menu, in `ListHeader`'s `title`: which computer, which list |
| `FilterChips` | One row of kinds, states or the person's own groups, one of them on (with `onClear` none until one is picked, and tapping it again turns it off); a group has its actions behind a long press or right click |
| `ListPins` | Over the rows, what is kept at hand: `lg` pictures with names, bare, five in a row. Folded it is one row; unfolded it adds `others` and `actions`; four or fewer need no folding, and `actions` stand in the row. A pin's `status` is three moving dots (`live`) or an amber dot (`attention`) at its picture's corner, and its words are for a screen reader and the pointer; it can be the `active` one, or `dim`. Pins are dragged into order (`sorting` for touch). The message list keeps its agents here: an agent's own chat is its picture, and a row only while it waits for the person |
| `ListBody` | The scrolling part, with `ListPins` and `FilterChips` in `top` |
| `ListSection` | Rows with a name: a small grey heading with its `count` over them. Folds with `onToggle`, says what to do while `empty`, and keeps `unread` in sight while folded |
| `ListRows` | Rows that belong together without a name. A `ListRow` is always inside one of these two; `flush` among the fields of a form |
| `ListRow` | One thing: `title` and `time`, and under them `meta`. What a row of a chat or a task says about itself stands on the second line, never in front: `who` (a `ListAvatar` of size `line`) for the Agent on it, or `from` for its project or the chat it came from (`↳ 首页改版`), then the last words, and at the end (`metaEnd`) its number or how many are new. `working` is three moving dots in place of `time`. `metaTone="attention"` puts an amber dot before the name, and `answers` (`ListAnswers`) the buttons under the question. A `picture` or `icon` in front is for a row about somebody or something with a look of its own: an Agent, a project, a folder. A row does not repeat at its end what its group already says |
| `ListAnswers` | In a `ListRow`'s `answers`: the command it asks about word for word, and what the person can answer right there; the first answer is the main one. An answer is offered only with what it is about |
| `ListTiles`, `ListTile` | In place of rows, for things told apart by how they look: two or more in a row, each a 4:3 `cover` that brings the colour of its kind, and under it, on the ground, an `xs` `picture` (the kind's icon, tinted the same), `title` and `meta`, with who made it (`by`) at the end |
| `ListAvatar` | Who or what something is: a portrait or an icon (`plain`), with no plate behind it, or a name in letters (`text`, with the tool's `mark` on its corner) for a person or a folder. `line` in a row's second line, `sm` and `md` in front of a row, `lg` in `ListPins`. It moves while it works (a portrait types, an icon breathes), and nothing goes round it |
| `ListState`, `ListCount` | A word on how it is doing; how many are new (`quiet` on the rows of the message list) |
| `ActionsMenu` | What can be done with a row, written once: `onOpenActions` gives it a place, and it is a bottom sheet after a long press on touch, a menu after a right click or ⋯ on the desktop |
| `ActionsItem`, `ActionsGroup`, `ActionsDivider` | An icon and a verb; more of them behind one line (移入分组); a line between kinds |
| `NameDialog` | Asks for one name: a new group, a rename |
| `ListRowMenu` | The state in front of a `ListRow` as a menu of its own, in its `control` |
| `ListHost` | The one thing such a list is about, over its links: who is there (`figures`, not on the desktop), its name, its state and its `Meters`. Pressing it opens how it is doing |
| `ListLinks`, `ListLink` | A short, fixed set of places to go: the parts of a computer, its folders (`titled` writes the label over them). Each has its icon, name and how it is doing |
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
| `DetailPanel` | Around a detail shown in a chat's side panel. What is shown there (an output, a table, a board) has one `DetailBar` and nothing else over or under it: no bar written by hand, no strip of hints at the foot. A row of tabs comes over it only when several are open. In a chat it stands beside the chat and its bar (`ChatWithPreview`), and expanding takes them both |
| `DetailFloatingBar` | A few `DetailBarAction`s that float at the foot of a canvas or a picture (which artboard, zoom), so it needs no second bar. Nothing floats while there is nothing to press |
| `DetailPane` | Around the `DetailBar` of what the shell itself holds (a chat, its side panel, Settings): `onBack` (with how many others are `waiting`), `onToggleExpanded`, `onClose` |
| `DetailTabs` | The views of a side panel, in its `DetailBar`, with how many there are in one |
| `ConfirmDialog`, `ConfirmDeleteDialog` | Asks once before something that can't be undone; the second one before deleting |
| `useConfirmDelete` | The same dialog for a screen's delete buttons: `confirmDelete({ title, onDelete })` on press, `confirmDeleteDialog` rendered once. Everything that deletes saved data asks; `odk-ui-architecture.test.ts` checks |
| `ComposerDock`, `ComposerCard`, `ComposerField` | Under a chat: where the box stands, the box (a tray, and the panel that is written in), and in it the text with its buttons (`compact`: one row) |
| `ComposerSeat` | `ComposerCard`'s `seat`, one row on the tray: an `AgentFigure` standing on the panel, what it is doing, and one action (停下). Gone when there is nothing to say |
| `ComposerCard`'s `foot`, `ComposerFootChoice`, `ComposerFootEnd` | On the tray under the panel: what holds for the whole chat and not for this message. Where it runs and which model are `ComposerFootChoice`s (ghost, each opens a menu); how full the chat is stands at `ComposerFootEnd`. They never go in the panel. A chat's one row on a phone has no foot until it is used; a new chat always has it |
| `ComposerTool`, `ComposerExtra`, `ComposerSteerButton` | What stands in the panel's last row, and acts on this message. The row always keeps attaching and sending; a tool that can be done another way is `extra` (or inside `ComposerExtra`) and gives way while the card itself is narrow, on any screen. While the agent works the send button queues, and `ComposerSteerButton` is the one button added. Nothing there may cover or squeeze out anything else |
| `ComposerAsk`, `ComposerAskOptions`, `ComposerAskOption` | Over the text, in `ComposerCard`'s panel: what waits for the person, answered by pressing one, by the buttons in its `footer`, or by writing. A long one scrolls between its title and `footer` |
| `ComposerStart` | A page for something that isn't there yet (新对话): a question, a large `AgentFigure` on the box, and the choices under it |
| `ComposerChoices`, `ComposerChoice`, `ComposerChoiceMore` | Under the box: pictures with names, one of them on (who gets it) |
| `FormPage` | Something new to fill in (a task): a page of its own on the phone and the foldable, a dialog on the desktop. It has the button that makes it, `tools`, a `choice` of where it goes, `files`, and `failure`. Leaving with the way back keeps what was typed; the page brings it back |
| `FormName`, `FormText`, `FormTool`, `FormChoice` | In a `FormPage`: its name in one line, what else there is to say, something to add or switch on, one of a few |
| `PhonePage` | A full page over a touch screen, for the few cases `ListDetailPage` and `FormPage` don't cover |

- **The message list: what waits, then what is pinned, then by day** (今天, 昨天, 更早). A chat is there once: one that asks something, or whose agent says it is done (a side chat to check), is under 等你处理 with its answers, and not in the list below too. An Agent's own chat has the Agent's name; a task has its own name and its number (OFF-240) at the end of the second line; a side chat names the chat it came from. Nothing is nested.
- **In a list, colour is for what waits for the person** and for an Agent's face. Work is moving dots in the text's own colour, and what is new is darker text with a black count.
- **A task to review is a row like any other**, in its group, with 等你审核 after its number. It is approved on its own page, in one press, and the notice takes it back. Nothing stands over the task list.
- An Agent is an `AgentPortrait` in a row, and an `AgentFigure` where it sits at an edge (`working`, `asking`, `done`).
- Agents are drawn in one **set of portraits** at a time (`lib/agentAvatarSets.ts`): the desk figures, or glass behind the desk (`AgentGlass`). The person picks the set in Settings, it is kept in the Hub (`agent.avatarSet`), and every Agent changes at once. Screens never draw a set themselves: they use `AgentPortrait`, `AgentFigure` and `ListAvatar`, which follow it. A new set is a new entry there, with a still look and the `working`, `asking` and `done` ones. `LAYOUT_AVATAR_SET=glass` runs the layout suite in the glass set.
- **What an Agent does now and asks is said at the composer**, once: not in the chat's bar and not as a card among the messages.
- **Text is smaller on the desktop** than on a phone or foldable, except text to read or write. The parts do it by themselves; text a page writes takes one of the five classes above.
- Pass icons bare (`<Plus />`): the part gives them their size.
- **Back is one step at a time**, however it is asked for: the arrow in the bar, Android's back button, or the swipe in from the left edge that `EdgeBack` adds in the iPhone app. The parts above register themselves; anything else that covers the page calls `useMobileBackHandler`.
- See them all, on each end, on the dev server at `/examples/page-layout.html` (`packages/app/examples/page-layout.tsx`).
- The chat's bar is `PrecisionLiveChatHeader` on every end; the shell only passes its `place`. A new chat action goes in its ⋯ once. The task a chat is about stands in it as a button with its number (`lib/chatTasks.ts`), on touch as an icon with the number under the name, and the task's way back leads to the chat. An Agent's own chat has no such button: its open tasks are counted in the line under its name and listed when the title is pressed. Nothing else stands beside the name, so the name has the room.
- `odk-ui-architecture.test.ts` keeps header rows made by hand out of screens.

## Keeping It One Look

For whoever designs or builds a screen next, person or Agent:

1. **Start from the gallery**, `/examples/page-layout.html` on the dev server: every part, on a phone, a foldable and the desktop. A design draft is made of these parts, not of free rectangles; what the gallery cannot show is a change to a part, proposed as such.
2. **A page fills slots.** If you are about to write a border, a radius, a shadow, a background or a font size in a screen, the part is missing something: add it to the part in `odk-ui`, for every end at once, and show it in the gallery.
3. **The checks say no for you.** `pnpm exec vitest run packages/app/components/odk-ui-style.test.ts` fails when a file gains a hand-written font size, corner, colour or heavy shadow, when a screen paints the canvas or a tray, or when a size is switched by density. Old code is counted in `odk-ui-style-baseline.json`, and the numbers only go down (`STYLE_BASELINE=lower` records a clean-up). A real exception carries `style-ok: <why>` on its line.
4. **Prove it on three ends.** `e2e/tests/layout-guard.spec.ts` opens the pages at phone, foldable and desktop sizes, light and dark; with `LAYOUT_SHOTS=<dir>` it saves what it saw. Look at them before asking for a review.

## Agent & Bot Transcript Craft

Both `BotChatWorkspace.web.tsx` and `TerminalChatOverlay.web.tsx` are **siblings** and MUST share `AgentActivityFeed.web.tsx`:

1. **Semantic Tool Lines**: never show raw programmer strings (`run_command`, `read_file`, `tool`). Parse tool calls into a concise human verb + target with a fixed-slot Lucide icon (`Eye` Read, `SquareTerminal` Ran, `Pencil` Edited, `Search` Searched, `Globe` Web, `Bot` Agent, `Brain` Thought).
2. **Grouped Tool Run Summaries**: summarize settled runs semantically (e.g. `Read 3 files · Ran 2 commands` with separate `1 failed` count if any), not generic `5 steps`.
3. **Progressive Disclosure**: keep each tool line to 1 calm row; click any step to inspect its command/output detail. Never dump raw `<pre>` output inline by default.
4. **Quiet Live Activity Row**: while working, show a clean `Loader2` spinner + live current action + elapsed timer (`12s`) + expandable live thought/steps. Auto-collapse smoothly once the final Markdown reply arrives.
5. **What Is In A Chat** (`odk-ui/chat.tsx`; a screen writes no bubble or card of its own):
   - The Agent's words are text on the chat's ground: no bubble, no card.
   - `ChatBubble`: what the person wrote, on their side, and only that. `about` is the question it answers.
   - `ChatStart`, `ChatStartChoice`: before the first message. The question a new chat asks too, who it is with standing on a tray, and on it a few things to say, sent by pressing one. The bar has the name already, so it isn't said again, and no path or id is shown. A terminal with no agent known in it has an `EmptyState` with the way to the terminal instead: a suggestion pressed there would be typed into it as a command.
   - `ChatNote`: what comes from another Agent (its picture, its name, which opens its chat, what it wants in a word), a reminder, or several notices at once (`items`). A tray with that on its strip and the words on the panel, on the left. Never the raw line the Hub typed (`[offdesk orch … ]`, `[Offdesk] @… `): `parseOffdeskSystemNotice` reads those, and the message list shows only the words.
   - `ChatEventLine`: what one line says in full (ODK-12 已通过审核, 标记为完成, 档案已同步). In the middle, never a card.
   - `ChatOutputs`, `ChatOutput`: what a message made, all on one tray.
   - `ChatEventDisclosure`, `ChatEventRow`: a grey line that opens its details on a tray.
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
