# CLAUDE.md

Read and follow `AGENTS.md` and `.agents/skills/coss-ui-craft/SKILL.md` for every task in this repository.

## Mandatory Web UI Standard (Coss UI -> `odk-ui` -> Screens)

- **Never** write raw `<button>`, `<input>`, `<textarea>`, `<select>`, or `fixed inset-0` overlay backdrops in any `packages/app/components/**/*.web.tsx` file (including subdirectories such as `drafts/` and `draftdb/`).
- **Never** import directly from `@/components/ui` or edit files inside `packages/app/components/ui/`.
- **Always** import UI primitives from `@/components/odk-ui` (`Button`, `IconButton`, `Input`, `SearchInput`, `Textarea`, `CodeEditorTextarea`, `Checkbox`, `Switch`, `Select`, `Badge`, `ActionChip`, `NavRow`, `UnstyledAction`, `Dialog`, `Sheet`, `Popover`, `Tabs`, `SegmentedControl`, `SectionCard`, `CardFrame*`).
- **Never** write bare self-closing `<SelectValue />` — always pass `items={labelMap}` to `<Select>` and explicit label children inside `<SelectValue>`.
- **Banners**: every inline banner is `NoticeBanner` (on phones the text takes the first row and the buttons wrap to a second row); its buttons that start work are `NoticeBannerAction` with an `actionKey`, so the tap state (running / done / failed) lives in Zustand (`useOdkUiStore().actionStates` via `runTrackedAction`). Never hand-roll `flex justify-between` text-plus-button rows.
- **State Management**: Server data must live in TanStack Query (`odkQueryClient` / `odkQueryKeys` / `setSharedQueryData`); shared client UI state & dispatchers must live in Zustand (`useOdkUiStore`); dialog forms must initialize with `useDialogOpenInit` (never `useEffect` depending on live entity objects).
- **Before committing or opening a PR** that touches `packages/app/`, you MUST run and pass:
  ```bash
  pnpm typecheck
  pnpm exec vitest run packages/app/components/odk-ui-architecture.test.ts packages/app/components/odk-ui-style.test.ts
  ```
- **One look**: surfaces are ground / tray (`CardFrame`) / panel (`CardPanel`), rows of a list lie straight on the ground, text has five sizes (`text-page`, `text-row`, `text-body`, `text-sub`, `text-tiny`), and screens write neither by hand. See `docs/STYLEGUIDE.md` › Ground, Tray, Panel and › Keeping It One Look; `odk-ui-style.test.ts` counts hand-written sizes, corners, colours and shadows per file and lets the numbers only go down.
