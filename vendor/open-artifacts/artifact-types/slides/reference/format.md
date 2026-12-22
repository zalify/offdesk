# Slide HTML: the whole subset

A slide file, `project/slides/<id>.html`, holds exactly one `<section id="<id>">` on a fixed
1920×1080 px canvas (or the dimensions set by `"size"` in `project/deck.json`, such as `1440×1080`
for `"4:3"` or `1080×1920` for `"9:16"`). Every style is inline in
`style="…"`. This page is the inline format, for a deck whose `project/deck.json` has no `format` key; a
deck with one shares `project/deck.css` and is written as ordinary HTML with classes
(`source-decks.md`). The page reads the file, lets people edit
it, and writes it back in the same format, normalized (canonical values, its own attribute order and
whitespace).

The subset is closed: the tags below and exactly the CSS in the table. What `open-artifacts check` reports, and
what each level means:

| Level | When | What happens |
|---|---|---|
| `error` | Structure the page cannot represent: malformed markup, an unknown or misplaced tag, a limit passed, an image that is not an upload. | The slide is **held**: shown as far as it could be read, never edited or saved, until you fix the file. `open-artifacts check` exits 1. |
| `warning` | A repair that changes what people see: a negative offset clamped to 0, an undeclared font dropped, a duplicate id dropped, a build on the wrong element dropped. | Applied when the slide is read; the next save writes the repaired form. Fix the file. |
| `info` … `dropped` | A property, value or attribute outside the subset (`unsupported`). | Dropped; the slide still opens. It did not apply: rewrite it in the subset. |
| `info` | An equivalent rewrite (a note): `pt` → `px`, `<strong>` → `<b>`, `class=` ignored, `font` shorthand expanded. | Nothing to do. |
| `info` `layout: …` | An estimate (a lint): low contrast, a box narrower than its longest word, overlapping pinned text, a long block arrow, a tiny icon, a ruled cell with no side padding. | Treat each as probably real and fix it. |

Lints are estimates from your styles: `open-artifacts check` does not render the slide.

## The inline format, in short

A deck with slides and no `format` uses inline styles: classes, `<style>`, `var()`, `project/deck.css` and fragments
do nothing in it. Every style is inline in `style="…"`, from a closed subset: px lengths (no `em`, `rem`, `vw`, `vh`),
hex, rgb, hsl or named colors, no classes, `<style>`, `z-index` or `var()`. What is outside it is dropped
when the page reads the slide; a few structural mistakes hold the whole slide read-only until the file is fixed.
The rest of this page is the whole table (its **Errors, in one list** has the limits).

- On the section: `background` (always), the text defaults (`font-family`, `color`), and the layout:
  `display:flex; flex-direction:column` (or `display:grid`), `padding:128px`, `gap`, `align-items`,
  `justify-content`. Space flow children with the parent's `gap` or `padding`; a flow child may also take a px
  `margin`, a pinned one never (move it with `left`/`top`).
- All flow content paints as one layer where the first flow child sits, so a full-bleed backdrop goes first.
- Text: inline only `<b>` `<i>` `<u>` `<a href="https://…">` `<span style="color:…">` (or `font-weight:400`, a
  regular phrase in bold text). Lists support up to nine levels.
- `data-build-in`/`data-build-out` (`fade|rise|drop|left|right|scale|pop`) on the section's pinned direct children
  are its click steps.

```html
<section id="plan" data-transition="fade" style="background:#fbfbf8;color:#1a1a1a;font-family:Inter, Arial, sans-serif;padding:128px 128px 160px;display:flex;flex-direction:column;justify-content:space-between;gap:48px">
<h2 style="font-family:'Space Grotesk', Arial, sans-serif;font-size:72px;font-weight:600;line-height:1.1">Two changes this quarter</h2>
<div style="display:flex;gap:32px">
<div style="flex:1;display:flex;flex-direction:column;gap:12px;background:#ffffff;padding:40px;border:1px solid #e3e6e4;border-radius:16px">
<h3 style="font-size:40px;font-weight:600">One onboarding path</h3>
<p style="font-size:28px;color:#4a5568">Six flows become one, owned by Support.</p>
</div>
<img src="/_blob/<id>" alt="The new welcome screen" style="width:640px;height:400px;object-fit:cover;border-radius:16px">
</div>
<p style="position:absolute;left:128px;bottom:64px;width:1664px;font-size:24px;color:#6a7179">Source: [team survey, n=__]</p>
<aside>Open with the onboarding numbers, then show what replaces the six flows.</aside>
</section>
```

Never add `format` to such a deck: adding the key would change how its slides look. A flat slide in a deck with
`format` is written in this inline format too.

## Supported CSS

One line per property: the values it takes · the elements it applies to. `text` = `h1`, `h2`, `h3`,
`p`, `ul`, `ol` and `<div data-text>`; `box` = `section` and `div`; `flow child` = a child that is not
`position:absolute`; `pinned` = `position:absolute`. Anything else (`z-index`, `float`,
`em`, `rem`, `vw`, `%` padding, `var()`, `calc()` outside `left`/`top`, …) is dropped.

```
LEN    = Npx or bare N (px); Npt converts at 1pt = 4/3 px — no em rem vw vh
PCT    = N%
N, INT = number, whole number
COLOR  = #hex | rgb[a]() | hsl[a]() | named | transparent — no currentcolor, var()
ANGLE  = Ndeg | Nturn | Nrad
ALIGN  = start | center | end | stretch | baseline (flex-start, flex-end, self-* and normal heal)
FAMILY = a deck.json face, a basic face, then serif | sans-serif | monospace | cursive | system-ui

position: absolute | relative · any element but section, span, cells; relative only matters on a div
left top right bottom: LEN | PCT | auto | calc(PCT ± LEN) · pinned only (negative → 0, a warning)
width height: LEN | PCT | auto · any but section, span, tr, x-connector; td/th: width only; table: no height
min-width: LEN | min-content | max-content · flow child
min-height max-width max-height: LEN · flow child
aspect-ratio: N | N / N · any but section
display: flex | grid | none (no display = column; inline-flex → flex) · box
flex-direction: row | column | row-reverse | column-reverse · flex box (row with no display → flex)
flex-wrap: wrap | nowrap · row box
gap: LEN [LEN] 0–512 · box
align-items: ALIGN · box
justify-content: start | center | end | space-between | space-around | space-evenly · flex box
justify-items: start | center | end | stretch · grid box
align-self: ALIGN | auto · flow child
justify-self: start | center | end | stretch | auto · grid child
flex: none | auto | N [N] [LEN | 0% | auto] · flow child (flex:1 = an equal share; an empty div + flex:1 = a spacer)
flex-grow flex-shrink: N · flow child
flex-basis: LEN | auto · flow child
margin margin-top -right -bottom -left: (LEN | auto) ×1–4, −1920–1920 (clamped) · flow child, not the section, tr or cells (on a pinned element: dropped — place it with its offsets; on an `<li>`: see Text)
grid-template-columns grid-template-rows: (LEN | Nfr | auto | repeat(INT, …))+, ≤24 tracks — no minmax, auto-fill, names, areas · grid box
grid-column grid-row: span INT (cells fill in source order) · grid child
padding: LEN ×1–4, 0–1920 (no %) · box, text, table; td/th: 0–64, one value per table
overflow: hidden | visible · div
background: COLOR | [repeating-]linear-gradient(ANGLE | to SIDE, COLOR [PCT [PCT]], … 2–8 stops) | radial-gradient([circle|ellipse] [at X% Y%], …); one gradient[, COLOR under it] · box, text, img, table, x-icon; tr, th, td: COLOR; x-shape and hr: a flat fill (a gradient heals to one color)
background-clip: text (+ -webkit-text-fill-color:transparent): the glyphs show the gradient; url(IMG) center / cover|contain is allowed only here · text
color: COLOR · text, box, span, td/th, table, x-icon, x-connector, hr
font-family: FAMILY · text, box, table (inherits)
font-size: LEN 8–1000 (clamped) · text, box, table; inherits into p and li, not h1–h3
font-weight: 100–900 (rounded to hundreds) | normal | bold · text, box, table, tr, th, td; span: ≥600 = bold, 400 or normal = regular, nothing else
font-style: normal | italic · text, box, span, td, th
font: [italic] [weight] SIZE[/LINE] FAMILY · expands to the longhands
line-height: N | PCT | LEN | normal (0.5–4× the size) · text, box, table
letter-spacing: LEN (−24–32) | Nem (−0.5–1) | normal · text, box, table
align-content: start | center | end · text (vertical alignment inside a fixed-height text box)
text-align: left | center | right | justify · text, box; td/th: no justify
text-indent: LEN [hanging] [each-line] · text, td/th (with data-cells)
writing-mode: horizontal-tb | vertical-rl | vertical-lr · text
text-wrap: wrap | pretty · text
text-transform: none | uppercase | lowercase | capitalize · text, box
white-space: normal | nowrap · text; td/th: nowrap, while the table has room
text-decoration: none | underline | line-through [solid|double|dotted|dashed|wavy] [COLOR] · text; span: underline only
font-variant-numeric: normal | tabular-nums · text, table
list-style-type: none | disc | circle | square | decimal | decimal-paren | lower-alpha | upper-alpha | lower-alpha-paren | lower-alpha-parens | upper-alpha-paren | upper-alpha-parens | lower-roman | upper-roman | lower-roman-paren | lower-roman-parens | upper-roman-paren | upper-roman-parens | circled-decimal | "TEXT" (up to 8 characters) · ul, ol, td/th (in data-cells tables)
list-style-position: outside | inside · ul, ol
list-style: [TYPE] [POSITION] (no image) · expands to the two, disc and outside when left out
-webkit-text-stroke: LEN 0–8 COLOR · text
text-shadow: LEN LEN [LEN] COLOR, … ≤8 (x y ±64, blur ≤64) · text, table
border: [LEN 0–16, img 0–32, else 1] solid | dashed | dotted | double | none [COLOR] — the style word is required · div, text, img, table, x-icon; the stroke of x-shape, hr, x-connector (≤32)
border-top -right -bottom -left: as border · div, text, img, table, x-icon, td/th (in data-cells tables); hr: border-top = its stroke
border-width, border-style: alone on x-connector only (elsewhere write border)
border-radius: LEN (≤2048 uniform, ≤256 per-corner) | PCT (≤50%) ×1–4 (TL TR BR BL; no / form) · div, text, img, table; x-shape rect/rounded
clip-path: none | polygon([nonzero|evenodd,] X Y, …) · div, img, x-shape; 3–128 points in px, %, or calc(N% ± Npx), relative to the border box
box-shadow: [inset] LEN LEN [LEN [LEN]] COLOR, … ≤8 (x y ±64, blur ≤160, spread ±32) · div, text, img, table, x-icon, x-shape
opacity: N 0–1 | PCT · any but span, cells, tr
transform: translate(LEN[, LEN]) | translateX|Y(LEN | -50%), rotate(ANGLE), scale(N 0.5–2), skew[X|Y](ANGLE ±60) — any subset, in that order, each once · any but section, span, cells, tr, x-connector; x-shape: rotate only
filter backdrop-filter: blur(LEN ≤20) brightness|contrast(N 0–2) saturate(N 0–3) grayscale|sepia|invert(N 0–1) hue-rotate(ANGLE) — any subset, each once · div, text, img, x-shape
mix-blend-mode: normal | multiply | screen | overlay | darken | lighten · div, text, img, x-shape
object-fit: cover | contain | fill · img
accepted as no-ops: margin:0, box-sizing:border-box, grid-template:none, position:static, display:block
```

Spellings folded into the table (an `info` note): `padding-top|right|bottom|left|inline|block` →
`padding`; `row-gap`, `column-gap`, `grid-gap` → `gap`; `inset` → the four offsets; `flex-flow`;
`place-items`, `place-self`; `overflow-x|y`; `text-decoration-line|style|color`;
`-webkit-text-stroke-width|color`; `background-image` and `background-color` → `background`;
`-webkit-background-clip`; `-webkit-backdrop-filter`; `border-width|style|color` together → `border`;
`rotate` and `translate` → `transform`. `!important` is ignored.

Inherited text properties: `font-family`, `font-size`, `font-weight`, `font-style`, `line-height`,
`letter-spacing`, `color`, `text-align`, `text-transform`, set on the section or a `div`, flow down to
the text inside, except that `font-size` and `font-weight` never reach `h1`–`h3` (their tag defaults
hold until set on them).

## The slide

`<section id="<id>" data-transition="fade|push|magic" hidden style="…">`

- `id` equals the file name (`plan.html` → `id="plan"`; an error otherwise). Ids are
  `[A-Za-z0-9_-]{1,64}`.
- Always set `background` (a color or a gradient), the text defaults (`font-family`, `color`), and the
  layout: `display:flex; flex-direction:column` or `display:grid`, `padding` (the margins, normally
  128px), `gap`, `align-items`, `justify-content`.
- Children flow in it; `position:absolute` pins a child to the slide instead
  (`left`/`right`/`top`/`bottom`/`width`/`height`; `left` AND `right` = stretch; `left:50%` +
  `transform:translateX(-50%)` centers). Keep pinned boxes on the canvas and, normally, inside the
  128px margins (left + width ≤ 1792, top + height ≤ 952). A negative offset is clamped to 0 with a
  warning, so give an overhanging sticker room in its parent's padding.
- Paint order: later children paint on top, and all flow content paints as ONE layer where the first
  flow child sits. A pinned backdrop (picture, stripe, scrim) listed after the first flow child hides
  the flow text: list backdrops first.
- `<aside>`: the speaker notes, plain text (`<p>` and `<br>` keep line breaks; other markup is
  dropped), the section's last child, at most 4,000 characters. It takes no space on the slide. A second
  `<aside>` is joined to the first (a warning).
- `hidden`: the slide is skipped when presenting. `data-transition`: how this slide leaves (`fade`, `push`,
  or `magic`); optional `data-transition-style="<look> <dir> <ms>"` selects a variant (`cover`, `uncover`, `wipe`, `cube`
  for push; `black`, `blinds`, `box`, `circle`, `clock`, `diamond`, `split`, `zoom` for fade; add `in` to close inward).
  `data-advance="<seconds>"` auto-advances during presentation, and `data-loop` restarts after the final slide.
- `data-not-shown`: preserves harmless unrenderable markup on round-trip without executing or displaying it.
- In a deck with `format`, a slide may include one inline `<style>` block (up to 64 KB; `<script>` is still rejected).
- Comments are `<!-- text -->`. A browser ends `<!-->`, `<!--->` and `--!>` at once, so the text after
  them shows on the slide, and a comment inside an `<iframe>` is text to it: both are warnings.
- Nothing outside the section: no `<!doctype>`, `<html>`, `<head>`, `<body>`, `<title>`, `<meta>`,
  `<link>` or `<style>` (errors). The deck's title, outline and fonts live in `project/deck.json`.

## Language and direction

- A deck that isn't in English names its language on every `<section>`: `lang="fr"`, `lang="pt-BR"`.
  A heading, paragraph, list or text box in some other language carries its own `lang` (an English
  paragraph in a French deck: `lang="en"`); a phrase inside a line can't. Translating text? Change its
  `lang` too. A value that isn't a language tag is dropped (a warning), and so is `lang` anywhere else.
- Arabic, Hebrew, Persian and Urdu read from the right: `dir="rtl"` on every `<section>`. Lines, list
  markers, rows and table columns then begin on the right, so keep the children in reading order. A
  heading, paragraph or text box in a left-to-right language takes `dir="ltr"`; lists and tables go the
  slide's way. `dir` takes only `rtl` or `ltr`.
- Write such a slide in its own language, with Latin letters only for names (unless asked for both)
  and one set of digits. Pick a font made for that script (Vazirmatn, Noto Sans Arabic, Heebo, Noto
  Kufi Arabic, Noto Nastaliq Urdu), a line-height of 1.5 or more (2 for Urdu), and no
  letter-spacing or italics. Arrows and pinned positions don't flip: point arrows left and put an
  accent bar on the right.

## Text

- `<h1>` `<h2>` `<h3>` `<p>` (tag defaults 96/64/44/32px, weights 600/600/600/400, line-heights
  1.1/1.15/1.2/1.4; text with no `font-family` anywhere uses the system UI font). Set `font-size`
  yourself: 24px and up everywhere, labels, cells and footers too (not checked). `<h4>`–`<h6>` are
  errors: use `<h3>` or `<p>`.
- Write each step as an `<li>` inside `<ol>` or `<ul>`. Add a sublist inside its parent item after the
  main text. The editor supports nine levels. Tab indents a branch and Shift+Tab moves it back.
  Keep `data-indent="N"` when editing an outline that skips N levels. Apply `start` and `reversed`
  only on the outer numbered list, outside a text box.
- Put type and layout on the list. For extra space between items, give every item the same
  nonnegative top or bottom margin in px. Use one look per level. A nested list can set
  `list-style-type`, `list-style-position`, `font-size`, `color` and `margin-top`. Inconsistent markers at
  the same level can fall back to the default. The editor can store a marker's own color in
  `data-marker-color`. In a deck with a shared stylesheet, use `li::marker` in that sheet.
- `<div data-text>` (`data-text="N"`: the list indent in px, 0–256) of unstyled `<p>`, `<h1>`–`<h3>`,
  `<ul>`, `<ol>` = ONE text box: style the div; styles on its children are dropped, except a list's
  `list-style-type` and `list-style-position`.
- Inline, inside text only: `<a href="https://…|mailto:…">`, `<span style="color:…">`, `<b>`, `<i>`, `<u>`, `<sup>`, `<sub>`, and
  `<br>`. `<strong>` → `<b>`, `<em>` → `<i>` (notes); `<code>`, `<s>`, `<mark>` and
  the like keep their text and lose the tag. A `<span>` takes `color`, `font-weight` (600 and up → `<b>`; `400` or
  `normal` is a regular phrase, a lighter word in a bold heading; other weights are dropped),
  `font-style:italic` (→ `<i>`), `text-decoration:underline` (→ `<u>`) and nothing else: no sizes or
  fonts on spans (use two blocks). Give links an absolute HTTP(S) or `mailto:` address. The words remain
  if an address is rejected. Whole-object links use `data-href` (an HTTP(S)/`mailto:` address, `#<slideId>`, or
  `next`/`previous`/`first`/`last`). For a jump within this deck inside text, copy the slide link from the page, including
  the URL before `#slide-~`.
- `<span data-words style="…">` holds type a person chose for some words on the page (face, size,
  weight, slant, line height, spacing, case, small caps, strikethrough, text-shadow, or highlight `background`). Keep it, style and all, when you edit the
  surrounding text. `<span data-words="math">` renders UnicodeMath expressions (such as `a^2+b^2=c^2` or `∫_0^∞ e^(-x) dx`)
  as MathML in the editor and native OMML equations in PowerPoint export.
- Multi-paragraph and structured text attributes: `data-space="24"` sets spacing after `<br>` lines, `data-columns="2 48"`
  splits a text block into columns with a gap, `data-tabs="300 r1200"` aligns `&#9;` tab stops (`l`/`r`/`c`/`d`),
  and `data-lines="..."` preserves per-line alignment, indents, line height, build step, or custom markers on imported slides.
- Text written straight into a `div` or the section is wrapped in a `<p>` (a warning).
- At most 20,000 characters and 100 inline marks in one text element.
- A pill is a `<p>` with `background` + `padding` + `border-radius`.
- Give pinned text a `width` so it wraps. Text wraps only at spaces; a word wider than its box breaks
  mid-word (a lint), so size every box to its longest word: about 0.6 × `font-size` per character
  (more for bold or capitals) plus padding. At 44px, five cards across 1664px hold about 11 characters
  each.
- `white-space:nowrap` keeps one line (a flow box grows; a pinned box's text runs past its edge).
  `flex-wrap:wrap` on a row lets its children wrap. `min-width:min-content` or `max-content` on a flow
  text element or column keeps it at least as wide as its longest word or line (siblings shrink).
- `data-fit="shrink|none|grow"` on a text element, list, text box or table: what happens when its box
  is smaller than its text. `shrink` (the default) scales all its text down by one factor, to 60% of
  its size at most (never under 8px), then clips; `none` keeps the size and overflows; `grow` is never
  squeezed by its flex parent. See `layout.md`.

## Containers

- `<div>`: a flex row or column, or a grid; no `display` = a column. An empty
  `<div style="flex:1">` is a spacer. A `<div>` is invisible unless it has a `background`, `border` or
  `box-shadow`. Keep nesting shallow (under 3–4 levels for readability).
- `position:relative` on a `<div>` makes it the host of its `position:absolute` children (offsets are
  then relative to it). Without `relative`, an absolute child of a flow `<div>` pins to the slide (a
  note). A pinned `<div>` is itself the containing block of its pinned children.
- When a host sizes itself, pinned children can still use percentages for their offsets. Pinned
  boxes and text can also use them for width or height. Give other layers a size in px on any
  automatic axis. For instance, with no definite host width, a pinned image's `width:60%` becomes 60px.
- `data-group` on a `<div>` marks a group people made on the page; `data-group data-diagram="<kind>"`
  marks a structured editable diagram (`list`, `row`, `steps`, `grid`, `cycle`, `hub`, `tree`, `pyramid`,
  `venn`) whose steps can be rearranged in Properties. Keep both attributes intact.
- `data-keep-ratio` locks an element's aspect ratio during resizing.
- `data-locked` on an element (not on the `<section>`) is a lock a person set on the page: keep it, and
  don't move, resize or delete that element. Whatever sits inside a locked element is locked with it.
- Keep slides concise (slide file ≤ 1 MB, non-SVG/embed body ≤ 240 KB, ≤ 4,000 table cells, ≤ 5,000 elements).

## Pictures and video

`<img src alt style="width; height; object-fit:cover|contain; border-radius">`:

- `src` is an upload, `/_blob/<id>` exactly as `open-artifacts upload` printed it, or an installed design-system
  file, `project/ds/<folder>/<path>`. A `data:` URI, an http(s) URL or a bare file name is an error.
- `alt` = what it shows, at most 500 characters; `alt=""` for decoration. Write it only from what you
  know: what the person told you it shows, a picture file they gave you that you looked at yourself, a
  chart or drawing you made, or a file name that says it plainly, with nothing added. Don't know? Leave
  `alt` off, save, name the picture that still has no description and ask what it shows.
- An `<img>` without `alt` that was in the deck before you read it was added by a person and nobody has
  described it yet: leave it as it is (no `alt=""`, no guess), mention once that it has no description,
  and ask what it shows if they want one. `check` warns about it until then; that is expected.
- A sized empty frame without a background shows a checkerboard while editing. Nothing appears there
  during presentation. Keep the specified width and height so the frame can be filled later.
- Preserve a crop (`data-crop="ZOOM X% Y%"`, zoom 1–50) and the person's decorative setting while
  editing the same picture. The editor pairs `data-alt="decorative"` with an empty `alt` and stores
  any former description in `data-alt-kept`. To undo that choice, restore the saved words as `alt`
  and remove both data attributes. If the saved value is empty, omit `alt`. Let the editor create
  the saved value. Remove both attributes when supplying a new description.
- A different picture needs its own description and crop. Clear `data-crop`, `data-alt`,
  `data-alt-kept`, `data-video-still` and the old `alt`. Only changing the preview image of a video?
  Keep the words about the video. See `revising.md`.
- `width`/`height` attributes are ignored: size it in `style`.
- A clip: `data-video="/_blob/<id>"` on the `<img>` (the picture is its still); a hosted video:
  `data-video-youtube|vimeo|loom|drive="<id>"`. Options and limits: `images.md`. A `<video>` is read
  and saved as `<img data-video>`.

## Tables

- Each row (`<tr>`) holds `<td>` or `<th>` cells. Write text with optional inline emphasis, links,
  color and line breaks. Keep images and lists outside the grid. Allow up to 100 rows and 64 columns,
  subject to the limit of 4,000 cells across the slide. The first row of `<th>` cells is the header.
  A short row gains empty cells. Avoid `<caption>`, `<col>`, `rowspan` and `colspan` in slide files.
- Put `width` on first-row cells, in px or %. Unspecified columns share the remaining width.
  Set the base font and size on the table. Set `text-align` consistently within each column.
  Use `white-space:nowrap` only if the whole line fits.
- A solid `background` on `<thead>` or `<tr>` bands rows. A cell can override the fill and set its
  own `color`, `font-weight` and `font-style`. Try `font-weight:700` on a total row. For a single
  exception, highlight the value in its cell and spell out the meaning in words too.
- Cells pad 0.35em 0.6em unless a cell sets `padding` (one value for the whole table); never
  `padding:… 0` on a text cell: cells are ruled and the text would sit on the line (a lint).
- Rows are as tall as their content and a table as tall as its rows (a `height` on it is ignored). A
  row ≈ 2.1 × the font size per line of text; every row must fit under the heading. If not, use
  24–28px or split the table.
- Make each column at least as wide as its longest word (0.6 × font size per character). Five or more columns at 32px in a half-width table do not fit: 24–26px, or
  abbreviate.
- Standard tables ignore `rowspan` and `colspan`. Add `data-cells` (`<table data-cells>`) when you need
  merged cells (`colspan`, `rowspan`), `<col>` column widths, `<tr height>` minimum row heights, per-cell
  borders (`border`, `border-top|right|bottom|left`), per-cell `vertical-align`, `padding`, `font-size`,
  `line-height`, hanging `text-indent`, or per-cell `list-style-type` (where `<br>` separates list items).
  Tables with `data-cells` omit default hairlines and header shading so each cell's own borders govern.
- Merged group headers on a standard table can also use a painted flex row above it. Rotated headers: `diagrams.md`.

## Drawings and live embeds

### Native charts

`<x-chart kind="column|bar|line|area|combo|pie|doughnut|scatter|radar|waterfall|funnel|bubble" data-rows="…">`:
native data-driven charts rendered crisply in SVG, editable via the Chart inspector and spreadsheet data dialog,
and exported as native editable PowerPoint charts with embedded `.xlsx` workbooks (up to 190 KB of chart data).
Supports `stacked="on|percent"`, `smooth="on"`, `markers="on"`, `legend`, `labels`, `grid`, `table`, `colors`,
`axis-x`, `axis-y`, `axis-y2`, `right-series`, `line-series`, `hole`, `totals`, and `title`.

Give an `<svg>` drawing a meaningful `aria-label`. On an existing drawing, `data-alt="none"` flags a missing
description. Mention that once. The decorative mark and its saved text work like a picture's. Restore
or replace the words in `aria-label` here. Clear both `data-alt` and `data-alt-kept` when assigning a
description or redrawing the graphic.

`<svg aria-label="…" viewBox …>…</svg>`: custom illustrations and curved paths. One
opaque graphic: paths, shapes, gradients, filters, local `#id` references only. At most 500 KB. These
are errors, and a drawing with one is not shown (its markup is dropped, never placed on the page): a
`<script>`, `<foreignObject>`, `<iframe>`, `<object>`, `<embed>`, `<video>` or `<audio>`; an HTML tag
inside it (`<p>`, `<div>`, `<img>`, `<span>` …, which would end the svg); an `on*=` handler; an
`href` / `xlink:href` that is not a local `#id`, or a `src`; a `url()`, `@import` or `image-set()` to
anything but a local `#id`; `javascript:` anywhere; SMIL whose `attributeName` is an event handler,
`href` or `xlink:href`; a doctype or entity declaration. The check reads the code as the browser does,
comments and `<style>` text included, after decoding character references. A drawing that passes is
kept as written (an `xmlns` is added when it is missing). `<text>` gets a warning: fonts never load in
an svg, so labels are `<p>`s over it. Use numeric entities (`&#160;`) or the XML five (`&amp;` …);
other characters literally (`—`). A named entity the reader does not know (`&colon;`, `&sol;` …) is an
error. Size it with `style` (`width`,
`height`) matching the `viewBox`. An svg takes no background, border or shadow: put it in a painted
`div`.

`<x-embed style="position:absolute; left; top; width; height">…HTML…</x-embed>`: a small live page in
a sandboxed frame. The content is the BODY of a page (inline `<style>` and `<script>` are fine; no
`<html>`/`<head>`): it runs with scripts allowed and no network at all (`img-src data: blob:`,
`font-src data:`), so it cannot load files, fonts or libraries. The deck's fonts and styles do NOT
reach it: use a system font stack. Its background is transparent until painted; people cannot click or
type into it. A DIRECT child of `<section>`, pinned, with a width and a height (inside a `<div>`, or in
the flow, is an error); at most 16 KB each and 8 per slide. Thumbnails, the overview and exports show a
placeholder, not the page. The check does not read its contents, so keep its text 24px and up. In an
embed, animate with CSS `@keyframes`, not SMIL (SMIL can stand still until its first loop ends), obey
`@media (prefers-reduced-motion: reduce)` by settling directly at the end state (and listening to `matchMedia`
changes in script), and keep it light. For full-slide animated canvas scenes, see `reference/code-frames.md`.
To embed another Open Artifacts item live on a slide (`<div data-artifact="LINK" data-live>`), see `reference/live-artifacts.md`.

## Shapes, icons and connectors

A shape other than a line can include one label. Put a paragraph, heading or list inside the shape,
and set its type on that inner element. Plain words work too. The label travels with the shape. Leave
the color to the editor for automatic contrast, or choose a color that reads on the fill. Preserve
`data-ink` where the editor has recorded automatic contrast. Leave icons, lines and connectors empty.

- A painted `<div>` IS a rectangle. `<hr>` is a line: `border-top` (or `border`) is its stroke and
  thickness, else `color`; `width` as usual.
- `<x-shape kind="rect|rounded|ellipse|diamond|arrow-right|arrow-left|arrow-up|arrow-down|line"
  style="background; border; box-shadow; opacity; width; height; transform:rotate(…)">`: each kind
  fills its box (`background` accepts a color or gradient; `border` is its stroke). Freeform silhouettes pair
  `kind="rect"` with a percentage `outline` path using absolute `M`/`L`/`Q`/`C`/`Z` commands (for example
  `outline="M0 15 L80 15 L100 50 L80 85 L0 85 Z"`);
  imported shapes may also carry `lines`, `shades`, `dash`, `text-inset`, and `aria-label`. A block arrow's head is the last
  40% of its length: keep it near 2:1 (a lint past 3:1). `border-radius` only on `rect`/`rounded`.
- `<x-icon name="…" style="color; width; height">`, one of these names, exactly:
  `Activity Book Chart Chat Check CheckCircle Clock Cloud Code Database Globe GraduationCap Home Key
  Lightbulb Lightning Link Lock PaperPlane Play Search Settings Star ThumbsUp Tool Trust Users
  Verified Warning Wrench`. Any other name is an error. The glyph draws at about 70% of the box: give it
  at least 32px (a lint below).
- `<x-connector x1 y1 x2 y2 head="end|both|none" route="straight|hv|vh|elbow" head-start="…" head-end="…"
  style="color; border-width; border-style:solid|dashed|dotted; opacity">` (per-end heads accept `filled`, `open`, `dot`,
  `diamond`, or `none`): a line with constant-size heads (`hv` = across then
  down, `vh` = down then across, `elbow` = three segments; optional `turn="h|v N [curved]"` sets the
  bend position or S-curve, `head-size="W L"` scales arrowheads, `dash="8 3"` sets custom dash lengths). Coordinates are px or `%` of its host, the
  section or a `position:relative` `<div>`; all four are required once any is given. A connector with
  coordinates is a pinned layer and takes no `left`, `top`, `width`,
  `height` or fill. Without coordinates it is a flow child whose line runs corner to corner of its box
  from `from="tl|tr|bl|br"` (default `tl`); in a row it is a 96px straight arrow. `width` and `height`
  on a flow connector are dropped today: size it with `flex`, or see `diagrams.md`.
- With coordinates, `from="start right"` and `to="goal left"` attach to elements named `start` and
  `goal`. Keep their ids. A straight route can also have a curve, for example `bend="0.5 -0.2"`.
  See `diagrams.md` for the coordinate system and how to edit these connections.

## Motion (when presenting)

- `data-timing`: per-element animation configured in the Animate tab (effects `fade`, `rise`, `drop`, `left`,
  `right`, `scale`, `pop`, `move`, `scroll`, or `none` to disable CSS motion; plus `step`, `leaves`, `auto`,
  `with`, `duration`, `delay`, `easing`, `x`, `y`, and click-trigger `on:<id>`). Overrides CSS animations and
  `data-build-in`/`-out`.
- `data-build-in` / `data-build-out="fade|rise|drop|left|right|scale|pop [order 1–50] [auto]"` on the
  section's direct `position:absolute` children only (elsewhere dropped, a warning). Numbered builds
  play first, by number (one number = one step, played together); the rest follow in source order,
  one step each (an element's build-in before its build-out). `auto` plays that step on its own after
  the previous one, without a click.
- `data-transition` on the section: `fade`, `push` or `magic`. Magic move: `data-transition="magic"` on
  the slide that arrives, plus the same `id` on the matching pinned element of both slides.
- SMIL inside an `<svg>` (`<animate>`, `<animateTransform>`, `<animateMotion>`, `<set>`) plays only when
  presenting, and only when it changes at most three times a second with one `begin` and a readable
  `dur`. One that animates an event handler or `href` / `xlink:href` is an error (Drawings, above).
  Elsewhere the drawing stands still at its own attributes. Nothing plays with reduced motion.
- CSS animations, `@starting-style` entrances, count-ups and in-flow fragments: source decks only
  (`source-decks.md`, Motion).

## Not in this subset

Any CSS not in the table (dropped); `<style>`, `<link>`, `<script>`, `<iframe>`, `<canvas>` and
`<object>` outside `<x-embed>` (errors); `on*=` handlers (dropped, a warning); merged
cells; hover states; keyframes (a source deck plays them, `source-decks.md`); `class` (ignored);
`z-index` (paint order is source order).

## Errors, in one list

Malformed or unclosed markup; anything outside the one `<section>`; a section id that differs from the
file name; an unknown or misplaced tag (`<link>`, `<script>`, `<iframe>` included; `<style>` in an inline
deck or over 64 KB in a source deck), `x-shape` kind or `x-icon` name; `<h4>`–`<h6>`; an image
`src` that is not `/_blob/<id>` or `project/ds/…`; an `<x-embed>` that is not a pinned direct child of the
section, over 16 KB or over 8 on a slide; an `<svg>` over 500 KB, or holding a script, handler,
foreignObject, HTML tag, external reference, `javascript:`, an unknown named entity, or SMIL that
animates a handler or `href` (that drawing is not shown); a table over 100 × 64; more than 4,000 table
cells or 5,000 elements on a slide; an `<x-connector>` missing a coordinate; chart data over 190 KB;
a slide file over 1 MB (or over 240 KB outside its `<svg>` and `<x-embed>` blocks).
