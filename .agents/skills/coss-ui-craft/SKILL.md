---
name: coss-ui-craft
description: Enforce authentic Coss UI (Base UI + Tailwind CSS v4) design philosophy, motion, surface elevation, typography, and strict 3-layer component architecture (`components/ui` -> `components/odk-ui` -> screens). Use when building, refactoring, or visually auditing web/desktop/mobile UI built on Coss UI.
---

# Coss UI Craft & Review Standard

Use this skill whenever designing, implementing, or reviewing UI built on **Coss UI (`@base-ui/react` + Tailwind CSS v4)**. Do not settle for "looks roughly like Coss UI" — verify every layer down to the compiled CSS, motion lifecycle, and slot API.

## 1. Strict 3-Layer Architecture
1. **`components/ui/` (Upstream Coss UI — Read-Only)**:
   - Pull official primitives directly from `https://coss.com/ui/r/<name>.json`.
   - **Never** edit typography, spacing, or layout hacks inside `components/ui/`. Keep it 1:1 with upstream Coss UI.
2. **`components/<app>-ui/` (Design System Facade — e.g. `components/odk-ui/`)**:
   - The **only** layer allowed to import from `components/ui/`.
   - Encapsulates all product-specific typography scales, slot-based containers (`SectionCard`, `Dialog*`, `SearchInput`, `NavRow`, `SelectableCard`, etc.), and domain variants.
   - Any future card/dialog/input visual tweak is made **here once**, never per-screen.
3. **Screen / Feature Files (`*.web.tsx`)**:
   - Import UI primitives **exclusively** from `@/components/odk-ui` (never `@/components/ui`).
   - Emit **zero** raw `<button>`, `<input>`, `<textarea>`, `<select>`, or hand-rolled `fixed inset-0` overlay backdrops.
   - Fill component slots (`title`, `description`, `footer`, `action`, `children`) without overriding card chrome or typography classes.

## 2. Token & Surface Layering Audit (`global.css`)
Verify these 5 invariants directly against the **compiled CSS output**:
- **Neutral Coss UI Palette (`coss.com/ui/docs/styling`)**:
  - Light: `--background: #ffffff`, `--sidebar: #fafafa`, `--card`/`--popover`: `#ffffff`, `--foreground: #262626`, `--muted-foreground: #6b6b6b`, `--muted`/`--accent`/`--secondary`: `rgb(0 0 0 / 0.04)`, `--border`: `rgb(0 0 0 / 0.08)`, `--input`: `rgb(0 0 0 / 0.10)`, `--ring`: `#a3a3a3`.
  - Dark: `--background: #141414`, `--card`/`--popover`: `#181818`, `--foreground: #f5f5f5`, `--muted-foreground: #858585`, `--muted`/`--accent`: `rgb(255 255 255 / 0.04)`, `--border`: `rgb(255 255 255 / 0.08)`, `--input`: `rgb(255 255 255 / 0.12)`.
- **Elevation Contrast**: `--background` (pure white in light mode) MUST be distinct from `--muted` / `--sidebar` (4% gray / `#fafafa`). If they share the same color, `FramePanel`, `Tabs` active pills, and `SegmentedControl` indicators turn invisible.
- **Default Border Rule**: Tailwind v4 defaults bare `border` to `currentColor` (black!). `@layer base` MUST set `*, ::after, ::before, ::backdrop, ::file-selector-button { border-color: var(--border); outline-color: var(--ring); }`.
- **No Triplet Collisions**: Never overwrite a CSS color variable (`--border`, `--background`, `--ring`) with a raw space-separated RGB triplet (`196 194 187`); invalid CSS silently falls back to `currentColor`.
- **Required Utility Tokens**: Ensure `--font-heading` and `--animate-skeleton` + `@keyframes skeleton` exist in `@theme inline`.

## 3. Motion & Base UI Lifecycle Audit (Critical!)
- **NEVER short-circuit controlled Base UI overlays with `if (!open) return null;`!**
  - Returning `null` unmounts `<Dialog>` / `<Sheet>` / `<CommandDialog>` before Base UI can run `data-starting-style` (enter) and `data-ending-style` (exit) transitions.
  - Always keep `<Root open={open} onOpenChange={onOpenChange}>` mounted and let Base UI's Portal mount/unmount with full spring/fade/scale motion.
- **Use real `Sheet` for drawers & mobile bottom sheets** — never `fixed inset-0 bg-black/35` divs without slide transitions.
- **Use real `Menu` / `Popover` / `ContextMenu`** — never hand-rolled `fixed inset-0` click-catchers with static positioned divs.

## 4. Native Coss UI Pattern Substitutions
When reviewing screens, replace these common hand-rolled anti-patterns with the real Coss UI primitive via `odk-ui`:
- **Command Palette (`⌘K`)**: Must use official `CommandDialog` + `CommandInput` + `CommandPanel` (white inset card inside `bg-muted/72` tray) + `CommandGroup`/`CommandGroupLabel` + `CommandItem` + `CommandFooter` with scroll-fade — NOT a generic `Dialog` with flat `NavRow`s.
- **Search Inputs**: Must use `SearchInput` (backed by `InputGroup` + `InputGroupAddon` + `InputGroupInput`) — NEVER `<div className="relative"><Search className="absolute" /><Input className="pl-7" /></div>` (the Coss `Input` wrapper covers absolute icons!).
- **Segmented Toggles**: Must use `SegmentedControl` + `SegmentedControlItem` (sliding white indicator pill) — NEVER hand-rolled `rounded-lg border p-0.5` button strips.
- **Cards**: Must use `SectionCard` or `CardFrame*` (`Frame` tray + white `FramePanel`) with consistent hierarchy (`15px` semibold title, `12px` muted description & footer). Which slot takes what (header `action`, `rows`, footer hint, footer `actions`) is in `docs/STYLEGUIDE.md` › Cards; inside a card use container variants (`@md:`), never `sm:` / `md:`.
- **Banners**: Must use `NoticeBanner` (`odk-ui/patterns.tsx`) — NEVER `flex flex-wrap items-center justify-between` with a `min-w-0 flex-1` text block next to `shrink-0` actions: on a phone the text collapses into a one-character-wide column. `NoticeBanner` stacks text over actions below a 32rem container and goes single-row above it. Long text goes in `title`/`description`, never in a fixed-width column. Buttons that start work are `NoticeBannerAction` (tap state recorded in Zustand `actionStates` via `runTrackedAction`: spinner + "重试中…" while running, no double taps), not a bare `Button` with a local loading flag.
- **Scrollable Flex Lists**: Every row (`NavRow`, `MenuItem`, etc.) inside `flex flex-col overflow-y-auto` MUST have `shrink-0` so WebKit/Safari never squashes row height when overflowing.
- **Shadows**: `shadow-xs/5` on a panel; what floats (menus, dialogs, sheets) brings its own from the odk-ui popup parts. Flag any `shadow-md`, `shadow-lg`, `shadow-xl` written in a screen.
- **No Hardcoded Brand Hexes**: Zero `#4F46E5` / `#111318` / `#FFFFFF` scattered in screens (except brand SVG logos or accent swatch previews).

## 5. One Look: Ground, Tray, Panel and Five Text Sizes
The full rules are in `docs/STYLEGUIDE.md` (› Ground, Tray, Panel · Five Text Sizes · Keeping It One Look). In short:
- **Three layers, one of each**: the ground (`bg-canvas` on touch, a white pane on the desktop), a tray (`CardFrame`: light grey, `rounded-2xl`), a panel on it (`CardPanel`: white, `rounded-xl`, hairline, `shadow-xs/5`). Fields and text are on a panel. **Lists have neither**: rows lie on the ground on every screen, with no box, line or tile, under a small grey heading (`ListSection`); who it is with is small on the second line (`who`), not a picture in front.
- **Screens never paint these**: no `bg-frame` / `bg-canvas`, no hand-made `rounded-* border shadow-*` box. Take `ListSection`, `ListRows`, `ListLinks`, `SectionCard`, `ComposerCard`, `DetailProperties` … and fill their slots.
- **Five text sizes by role**: `text-page`, `text-row`, `text-body`, `text-sub`, `text-tiny`. They are smaller on the desktop by themselves (`text-body` is 14 everywhere). Never `text-[13px]`, never `touch ? "text-…" : "text-…"`.
- **Corners** `rounded-lg` / `rounded-xl` / `rounded-2xl` / `rounded-full` only. **Colour** only from an Agent's picture and from a state.
- **Design drafts follow the same rules**: build a draft from the parts shown at `/examples/page-layout.html`, on a phone, a foldable and the desktop. Something the parts can't do is proposed as a change to a part, not drawn as a one-off.

## 6. Verification Checklist
Before shipping any UI change:
1. Run the recursive architectural guard test (CI-enforced for ALL `packages/app/components/**/*.web.tsx` including `drafts/`, `draftdb/`, etc.):
   ```bash
   pnpm typecheck && pnpm exec vitest run packages/app/components/odk-ui-architecture.test.ts packages/app/components/odk-ui-style.test.ts
   ```
   Must pass with 0 raw HTML controls, 0 direct `components/ui` bypasses, 0 `fixed inset-0` hand-rolled overlays, 0 bare `<SelectValue />` tags, and no file with more hand-written font sizes, corners, colours or heavy shadows than `odk-ui-style-baseline.json` records (a new file starts at none).
2. Inspect compiled CSS if tokens changed (`global-*.css`) to confirm valid `border-color` and distinct `--background` vs `--muted`.
3. Verify motion on open & close for every Dialog, Sheet, Menu, and CommandDialog.
4. Check Light + Dark + Monochrome + Colored Accent modes.
