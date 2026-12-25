# AGENTS.md

## Public Repository Rules

This repository is public: code, history, branches, tags, releases, commits and PRs can be read by anyone.

- **No customer information**: Never put a real customer's or partner's name, brand, domain, contacts, or the title or content of their tasks and documents in code, test fixtures, mock data, docs, screenshots, branch names, commit messages or PRs. Don't copy real tasks, chats or terminal titles into fixtures; write made-up ones.
- **One fictional company, `Acme`**: When an example needs a company, customer or brand name, use `Acme` (`acme` in ids and paths), also inside Chinese text (`Acme 独立站增长方案`). Don't invent other company names, in any language.
- **English commits and PRs**: Write commit messages, PR titles, PR descriptions and PR comments in English, even when the conversation or the task is in Chinese.

## E2E Browser Rule

- Default browser verification must run with `pnpm e2e:test` locally or `pnpm e2e:ci` in automation.
- Those commands run Playwright and Chromium inside the `runner` container. The browser process must not depend on a host-installed browser for normal verification.
- Do not use `playwright test` directly for routine checks.
- Host-browser runs are debug-only. If container startup itself is the thing under investigation, use `pnpm e2e:test:debug-host` and say explicitly that the run did not use the container browser.

## E2E Infrastructure

- Keep the browser runtime defined in `e2e/Dockerfile.runner`.
- Keep the default E2E path aligned across local use, CI, and documentation. If one of them changes, update all of them in the same change.

## ODK UI Design System (`Coss UI -> odk-ui -> Screens`)

- **`packages/app/components/ui/`** holds official Coss UI primitives pulled from `coss.com/ui/r/`. Do **not** customize layout or typography inside `components/ui/`; keep them 1:1 with upstream Coss UI.
- **`packages/app/components/odk-ui/`** is the single ODK design-system layer wrapping `components/ui/`. Any ODK-specific visual standards, slot-based components (e.g. `SectionCard`, `CardFrame*`, `NavRow`, `SelectableCard`, `BotAvatarTile`), or future layout/typography adjustments must be made in `components/odk-ui/`.
- **All Web Component Files (`packages/app/components/**/*.web.tsx`, excluding `ui/` and `odk-ui/`)** must import UI primitives **exclusively** from `@/components/odk-ui`, fill component slots without custom card chrome/typography overrides, and emit **zero** raw `<button>`, `<input>`, `<textarea>`, `<select>`, `fixed inset-0` overlays, or bare `<SelectValue />` tags. This is **enforced recursively in CI** by `packages/app/components/odk-ui-architecture.test.ts` (run `pnpm exec vitest run packages/app/components/odk-ui-architecture.test.ts`). Before authoring or modifying any web UI, read `.agents/skills/coss-ui-craft/SKILL.md`.
- **CSS Tokens (`packages/app/global.css`)** follow official Coss UI's neutral light/dark palette (`--background`, `--card`, `--popover`, `--muted`, `--accent`, `--border`, `--input`, `--ring`, `--sidebar`) with `--primary` wired to the active ODK accent preset.
- **Pages Are Built From Named Layout Parts (`odk-ui/layout.tsx`)**: `ListDetailPage`, `ListHeader`, `FilterChips`, `ListRow`, `DetailBar`, `DetailBody` and the rest already fit the phone, the foldable and the desktop; the shell sets the frame with `PageFrameProvider`. A page only fills their slots: no own header rows, no checks for the device, no sizes per device. If a part lacks something, add it to the part for all three ends. The catalogue is in `docs/STYLEGUIDE.md` › Page Layouts, live at `/examples/page-layout.html`. Enforced by `odk-ui-architecture.test.ts`.
- **Dialog Header Close-Button Gutter**: `Dialog` (`odk-ui/overlays.tsx`) renders an absolute top-right close (`×`) button by default (`showCloseButton = true`). `DialogHeader` reserves a `pe-12` trailing gutter; never place right-aligned action buttons inside `DialogHeader` when `showCloseButton` is enabled — put secondary actions in `DialogFooter` or `DialogBody` instead (or pass `showCloseButton={false}` when rendering a custom header toolbar).
- **Banners Use `NoticeBanner` (Mobile Layout Rule)**: Every inline banner (migration prompts, sync/version state, warnings with actions) renders through `NoticeBanner` from `@/components/odk-ui` with `icon` / `title` / `description` / `actions` slots — never a hand-rolled `flex justify-between` row. On phones the text must always get the full width: below a 32rem container width the icon + text take the first row and the actions wrap onto a second row aligned with the text; from 32rem they share one row. It is a container query, so it also holds in narrow desktop panes. Copy: one short sentence with the numbers, leave out zero counts ("2 篇产出", not "0 条任务、2 篇产出"), errors go in `description` with `tone="danger"` and the action turns into "重试 / Retry". Enforced in CI: any `data-testid="…banner"` must sit on `<NoticeBanner>`, and a tinted bordered box laid out `justify-between` (the hand-rolled banner) fails the build (`odk-ui-architecture.test.ts`).
- **Banner Buttons Record Their State in Zustand (`NoticeBannerAction`)**: A button in a banner's `actions` that starts work (重试 / 重试保存 / 撤回 / 强制切换) is a `NoticeBannerAction` with an `actionKey` naming the action and its subject (`"task-ai:retry-save:<taskId>:<error.at>"`). The tap runs through `useOdkUiStore().runTrackedAction(key, fn)`, which records `running → done | failed` in `actionStates`: the button shows a spinner and its `runningLabel` ("重试中…"), ignores repeat taps while running, and stays disabled once done unless `disableWhenDone={false}`. Never track this with a local `useState` flag or leave the button live with no feedback. Put a changing part (the error's `at`) in the key when the same banner can come back for a new failure, so its button starts fresh. Plain dismiss buttons (忽略 / 知道了) stay a `Button`.
- **No Custom Sizing/Typography Overrides on Coss UI Primitives**: Never override height, line-height, font-size, or padding (`h-*`, `leading-*`, `text-*`, `px-*`, `py-*`) via `className` on `Input`, `SelectTrigger`, `Button`, `Textarea`, or `Badge` imported from `@/components/odk-ui`. Always use the primitive's built-in `size` (`sm` / `default` / `lg`) and `variant` props so Coss UI's native proportions stay intact; restrict `className` on primitives to layout positioning/width (`w-*`, `flex-1`, `shrink-0`).

## Frontend State Architecture (`TanStack Query + Zustand`)

- **Server / Remote State → TanStack Query (`packages/app/lib/queryClient.ts`)**: All Hub and Cloud remote entities (bootstrap, bots, todos, drafts, spaces, asks, transcripts, dossiers, remote file trees, Cloud lists/tasks/canvases, task-AI settings) must use `useQuery` + `odkQueryClient` + `odkQueryKeys` and write updates through `setSharedQueryData` (`replaceEqualDeep` structural sharing). Never introduce manual `useEffect + setInterval` polling or raw `useState` caches for remote data.
- **Client UI State & Unified Dispatchers → Zustand (`packages/app/lib/odkUiStore.ts`)**: Shared client navigation (`activeNav`, `activeStageTab`, `stageOpen`, `selectedAgentId`, `activeThreadId`, `activeSpaceId`), composer drafts, global dialogs, and client preference/ephemeral stores (`useAgentAvatarStore`, `useTaskAiEnrichStore`) must use Zustand with granular selectors (`useOdkUiStore((s) => s.field)`). Do not write new hand-rolled `useSyncExternalStore` + `listeners = new Set()` stores.
- **Dialog / Form Isolation (`packages/app/lib/useDialogOpenInit.ts`)**: Form draft fields inside dialogs must initialize strictly via `useDialogOpenInit(open, entityId, () => ...)` on `false -> true` open transitions or primitive entity ID changes — never inside a `useEffect` depending on live-synced object/array props (`agent`, `thread`, `selectableAgents`, `lists`). Enforced in CI by `odk-ui-architecture.test.ts`.

## Conversation Times (`last_message_ms`)

- A conversation's time and place in the list come from `TerminalInfo.last_message_ms`: the last message's own time in the agent's transcript, read by the node (`agent_transcript::last_message_ms`), stored by the hub in `terminal_sessions.last_message_at`, forward only. Write only a message's own time there, never "now" from a connect, restart, resume or status change.
- Never sort or date conversations by `agent_runs` times, `last_activity_ms` or a file's mtime: restarts move all of them. The restart-wave filter in `usePrecisionHubState.ts` is only a fallback for older hubs and nodes; don't extend it to fix a new case, fix what feeds `last_message_ms`.
- In the node, "couldn't ask" is not "nothing there": when tmux or the pty daemon can't be read, skip the poll (`PtyManager::try_pane_infos`). Reporting "no agent" for every terminal ends every run and opens new ones (OFF-206).
