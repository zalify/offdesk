# Source decks: shared CSS

Every new deck is written the way a web page is: ordinary HTML with classes, and one shared
stylesheet, `project/deck.css`, that holds the rules and `--variables` every slide uses. The page reads each slide
by browser rules, works it out to plain values, and edits it like any other slide. This page is what
differs from the inline format (`format.md`); everything it does not name (tags, `x-*` elements,
pictures, tables, limits) is the same.

## The deck

- `project/deck.json` carries `"v":5` and `"format":{"v":1,"shared":["project/deck.css"]}`, after
  `lists`:
  `{"v":5,"createdOnFiles":{"v":1,"at":"<now>"},"lists":"css","format":{"v":1,"shared":["project/deck.css"]},"title":"Q3 Review",…}`.
- `project/deck.css` is sent in the same step as the index. **Never write `format` without
  `project/deck.css`**: `open-artifacts check` errors and every slide reads unstyled. If you cannot send both,
  write the deck inline, with `"v":4` and no `format`.
- `open-artifacts open` on an empty folder writes such an index and a starter `project/deck.css` (plain defaults
  on `section`): replace the stylesheet with the deck's look before the first slide.
- A deck with slides and no `format` key is an inline deck, even with an empty `order`: revise it
  inline. Never add `format` to it, and never write classes, `var()` or fragments into its slides:
  `open-artifacts check` warns that such a slide needs `project/deck.css`, and adding the key would change how the
  inline slides look. A `format` the page does not know (another `v`, another shared file) is an error.
- `project/deck.css` in a deck without `format` does nothing (`open-artifacts check` says so).

## A slide

One `<section id="<id>">` per file, as in the inline format, with classes and inline styles as you
like. Write normal CSS. How it is read:

- **The cascade** is the browser's: the sheet, then the element's `style=""`, `!important`, selector
  specificity, source order, and inheritance of the text properties (font, size, weight, style,
  line-height, letter-spacing, colour, alignment, transform). A `body` or `section` rule sets the deck's
  defaults.
- **Values.** `var(--x, fallback)`, `em`, `rem`, `vw` / `vh` (of the slide), `pt`, `in`, `cm`, `mm`,
  and `calc()`, `min()`, `max()`, `clamp()` of those are worked out to px; `%` stays where the inline
  format takes it. Tag defaults:
  `h1` 96px, `h2` 64px, `h3` 44px, text 32px, `line-height:normal` 1.2, no default margins.
- **Box sizing.** `width` and `height` are the content box unless `box-sizing:border-box`, as in a
  browser; the page adds padding and border itself. Margins are kept and add up rather than collapse.
- **Generated content.** `::before` / `::after` with `content` becomes a line people cannot retype. A
  counter the `<section>` increments is its place in the deck:
  `section{counter-increment:page}` and `.folio::after{content:counter(page)}` make a page number.
- **Tags.** Other HTML tags become what the subset has: `header`, `footer`, `figure`, `blockquote`,
  `article`, `nav` and similar are boxes; `h4`–`h6`, `figcaption`, `dt`, `dd`, `pre`, `label` are lines;
  `strong` / `em` are bold / italic; `code`, `mark`, `small`, `sup`, `sub` and other phrases keep their
  the text. For a code sample or a ticket, `<pre>` preserves newlines and runs of spaces and uses
  a monospace face by default. Write spaces for indentation. Tabs cannot set tab stops.
- **Lists.** Use a wrapper for columns and other layout. On the list itself, choose a marker with
  `list-style-type` and its position with `list-style-position`. A rule such as
  `.route > li::marker { color: #147258 }` changes the marker color independently of the words.
  Other marker declarations and marker images drop out. A markerless list (`list-style:none`)
  can turn into plain text blocks and lose list navigation for screen readers.
- Give sibling items the same type and the same vertical margins in px. The reader can then apply
  those settings across the list. For substeps, put the sublist after its parent's words, still
  inside that `<li>`. Use the same mark, size, color and top gap throughout each depth.
  See `format.md` for numbering and indentation.
- **Skipping.** `hidden` or `data-deck-skip` on the `<section>` skips the slide when presenting and
  downloading; `data-deck-skip="false"` does not.

## The stylesheet

- `@media` is read at the slide's size (1920×1080, or 1440×1080 in a 4:3 deck): `screen`, `all`,
  `only`, `not`, `orientation` and px `min-`/`max-` `width`/`height` apply;
  `prefers-reduced-motion:no-preference` applies, `reduce` does not; any other feature never matches.
- Selectors: type, class, id, `*`, the four combinators, `:first-child`, `:last-child`,
  `:nth-child()`, `:nth-of-type()` and their kin, `:only-child`, `:not()`, `:root`, `:empty`,
  `::before`, `::after`. Use `::marker` on list items for color. Attribute selectors, `:is()`, `:where()`, `:has()`, `:hover`,
  `::first-line` and nested rules drop their rule, each with a warning on `project/deck.css`.
- `@import`, `@supports`, `@container`, `@layer` blocks and `@scope` are dropped with a warning: write
  the rules plainly. `@keyframes`, `@property` and `@starting-style` are kept for presenting (see
  Motion); `@font-face` and `@page` are skipped quietly; fonts come from deck.json `faces`
  (`fonts.md`).
- A `<style>` block inside a source slide (up to 64 KB) is scoped to that slide, though shared rules belong in `project/deck.css`. `<script>` is still rejected.

A rule like `.card p` also hits a `<p class="num">` inside it, and outranks `.num`, so that class's
colour or size is lost with no note. Write `.card .num`, or give the general text its own class. People
can't edit `::before` or `::after` text in its own box, and will ask you to change it; write words they
may change as real text.

## What does not carry over

What the inline format lacks is dropped from a source slide too, with an `info … dropped` line naming
the property (the table in `format.md` is what survives). Motion is kept apart from the still
slide: the editor, thumbnails and exports draw every slide at rest (fragments shown, animations at
their own style), and it plays only when presenting (below).

What to write instead of what is dropped (`→` names the replacement; with no arrow, nothing replaces
it):

- Stacking: `z-index`, `order` → source order; later elements paint on top (`format.md`, The slide).
- Layout: `float`, `columns`, `display:table` or `inline-block` side by side → flex or grid.
  `vertical-align`, `align-content` → `align-items`. `position:fixed` or `sticky` → `absolute`.
  `width:fit-content` → `align-self:start` in a flex column.
- Grid: `grid-template-areas`, `grid-area`, `grid-auto-*`, named lines, line numbers, `minmax()`,
  `auto-fill` → tracks of px, `fr`, `auto` or `repeat(N, …)`, cells in source order, `span N` to widen
  one.
- Clipping uses `clip-path:polygon(...)` on a `<div>`, `<img>` or `<x-shape>`. Coordinates accept px,
  percentages and `calc(N% ± Npx)`. Shared `var()` values can supply px cuts (`images.md`).
  `mask`, and `inset()`, `circle()`, `ellipse()` or any other `clip-path` shape → `border-radius`, or an
  `<svg>`. Use `overflow:hidden` on a `<div>` for box overflow.
- Fills: `url()` backgrounds, `background-size`, `background-position` → an `<img>` (a `url()` fills
  only text, with `background-clip:text`). `conic-gradient` or a second gradient layer → one
  gradient, or an `<svg>`. `object-position`.
- Borders: `outline` → `border`. A `border` needs its style word (`solid`, `dashed`, …).
- Transforms: 3D functions; functions out of the order translate, rotate, scale, skew; `filter:
  drop-shadow()` → `box-shadow`.
- Text: `hyphens`, `word-break`, `text-overflow`, `-webkit-line-clamp`, and `text-wrap` values aside from `wrap`/`pretty` → size the box instead.
  `font-variant`, `font-feature-settings` → `font-variant-numeric:tabular-nums`. `white-space` other than `normal` or
  `nowrap` → `<br>`. `text-indent` and `writing-mode:vertical-rl|lr` work directly on text blocks.
- Inside a line: a phrase keeps colour, bold, italic, underline, `<sup>`, `<sub>`, and a weight of 400 inside
  bolder text (a regular phrase). A size, face, padding or pill → a block of its own.
- Links accept HTTP(S) and `mailto:` addresses. A local fragment alone leaves only the words. Whole objects can link via `data-href` (including `#<slideId>`, `next`, `previous`, `first`, `last`). Preserve existing slide links and `<span data-words>` (including `data-words="math"`).
- Tables supply clean horizontal rules by default, or full cell-level borders and merges via `<table data-cells>` (`format.md`).
- Caps: the ranges in `format.md`'s table (`font-size` 8–1000 px, `border` up to 16 px / 32 px on `<img>`, `border-radius` up to 2048 px uniform, `gap` 512, `padding` 1920, `margin` ±1920, 24 grid tracks, 2–8 gradient stops, 8 shadow layers) hold here too: `open-artifacts check` names a value past one and what became of it.

## Using motion and click steps

**Motion.** Use it where it helps the point, as ordinary CSS in `project/deck.css`; it plays only when presenting,
as the slide appears. `@keyframes` with `animation`, and `@starting-style` with a `transition`, play when the slide
arrives. For these, make the plain rule the finished look, which the editor, thumbnails and exports show, and put the
start in `from` or `@starting-style`. Animate `opacity`, `transform`, `background-color`, `border-color`, `filter` and
`box-shadow`, and `color` on text, not size or position. In an animation an `<x-shape>` can fade but not move or
turn: put it in a `<div>` that does. Never make a slide flash more than three times a second, even if asked: the page
slows or stops what would. Avoid endless loops beside text. By default play motion on arrival, staged with
`animation-delay` (or a `transition-delay` such as `calc(var(--i) * 80ms)`), with the whole slide shown within a
second. A line or dot in a drawing arrives with the boxes it joins, never before them, so stage the `<svg>` too, with
`animation-delay` and `both`. Put dots on a curve in the slide's `<svg>` with `<animateMotion>`, not an embed or a
moved box. A count-up is an animation on a registered numeric `@property` (Motion, below).
Nothing reacts to the pointer and no script runs, so `:hover`, a pure `transition` and class changes of your own don't
fire. Put motion inside `@media (prefers-reduced-motion: no-preference)`; never write rules under
`@media (prefers-reduced-motion: reduce)`: they never run. A viewer with Reduce Motion gets no animation and sees the
plain rule.

**Click steps.** A click step is for the speaker's pace. `class="fragment"` waits for its click: a pinned one
(`position:absolute`, a direct child of the section) is a build that fades in, one in the flow fades in at its own
click; they step in `data-fragment-index` order, and fragments without one follow in document order. The editor,
thumbnails and exports draw every fragment shown (`.fragment.visible`), so that is the look to style; HTML export
shows flow fragments from the start. A word inside a line and a table row can't be a step.

To move on from a slide, add `data-transition="fade|push|magic"` to the `<section>` of the slide being left.

## Motion

When presenting, a source slide plays what `project/deck.css` gives it, as the slide appears:

- `animation` with the deck's `@keyframes` (rules that load anything, `url(…)`, are left out).
  Put motion inside `@media (prefers-reduced-motion: no-preference)`; with reduced motion on, nothing
  plays anyway.
- `@starting-style` plus `transition`: the element starts from its `@starting-style` and moves to its
  own style with the transition's duration, easing and delay, so a `transition-delay` (e.g.
  `calc(var(--i) * 80ms)`) staggers a list in. Without a transition it would only cut, so nothing plays.
- Count-up: an animation whose first keyframe sets a registered numeric `@property` counts the first
  number in the element's text up from that value, keeping its decimals and thousands commas:

  ```css
  @property --n { syntax: '<integer>'; inherits: false; initial-value: 0 }
  @keyframes count { from { --n: 0 } }
  .n { animation: count 1.2s ease-out both }   /* <p class="n">93%</p> counts 0 → 93% */
  ```
- Fragments: a `class="fragment"` that is pinned (`position:absolute`, a direct child of the section)
  becomes a build that fades in; one in the flow fades in at its own click. Both step in
  `data-fragment-index` order (index N steps with build N + 1); fragments without one follow in
  document order. HTML export shows flow fragments from the start.
- SVG SMIL (`<animate>`, `<animateTransform>`, `<animateMotion>`, `<set>`) plays only when presenting.
- Flash guard: nothing changes more than three times a second. A looping animation (or SMIL) faster
  than that stands still or is removed, a finite one is slowed down to it, a two-keyframe one-shot of
  100–333 ms takes 334 ms, and SMIL with several `begin` times or an unreadable `dur` / `calcMode` is
  removed. Animations on an element that also has `data-build-in`/`-out` give way to the build.
- Pure `transition` (no `@starting-style`), hover and state classes, `offset-*` and scroll-driven
  timelines do not play.

## People's edits

The page writes an edit back into the slide's own markup: new words in place, a changed style as an
inline `style` on that one tag beside its classes, an added or removed element in place. When that
would not read back as what the person sees (an edit to generated content, a change the cascade
would undo), the page saves the whole slide **flat**: `<section data-flat …>`, every style inline, no
classes, no longer following `project/deck.css`. A slide a person adds is flat too. Leave `data-flat`
where you find it, and write a flat slide in the inline format (`format.md`); to bring it back to the
sheet, rewrite it with classes and drop `data-flat`.
