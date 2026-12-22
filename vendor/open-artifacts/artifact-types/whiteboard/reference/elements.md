# Every element, field by field

`SKILL.md` has the short form of each element. Read this for the fields it leaves out: a block's outline and
alignment, a text's placeholder, a pen line, an arrow's heads, flow and planned route, a picture's crop and link,
and a table's cell colours and heat.

- `board/meta` is `{v: 1, title, order: [elementId, …]}`, ids back to front.
- `elements/<id>` is one element, its fields below without `id`. Ids are 1–40 of
  `[A-Za-z0-9_.~:@+-]`, not all dots. New ids are `e1`, `e2`, …, above the board's highest `e` number
  (`e10` above `e9`): never words, because an id sits in plain text (it is the file name under `db/elements/`) and
  what the board says shouldn't.
- `board/inks`, `board/timer`, `comments/*` and `data/*` belong to the page (custom colours, the shared
  timer, people's private corners): leave them alone.

At most 3,000 elements, 200 KB each, 3.5 MB in all. Never put other files in a board's folder.

Colours, never more than four marks on a board: a block or section takes yellow | orange | pink | green | blue |
purple | gray (the plain one; left out, a block is green); text, pen lines, arrows and a block's `stroke` take ink | terracotta |
blue | green | purple; either takes any `#rrggbb`. `text` is plain, up to 4,000 characters: `\n` breaks a line, and
`**bold**`, `*italic*`, `***bold italic***`, code in backticks and `[label](https://…)` (or `[label](#element=<id>)`, `reference/links.md`) are the only inline marks,
never nested; a line that starts `- ` or `1. ` is a list item; headings and HTML show as typed. Words that don't fit
a block are either clipped or spill onto what sits next to it, so give the box room to spare. Kinds other than rect, rounded and
pill fit fewer words, so make them larger.

```jsonc
{ "type": "shape", "kind": "rounded", "x": 0, "y": 260, "w": 220, "h": 120, "color": "blue", "size": "body", "text": "One idea" }
  // a block. kind: rect | rounded | ellipse | diamond | pill | hexagon | parallelogram | database | queue | document | cloud | person
  // "size": a text's sizes (body unless it should stand out). "stroke" outlines it; "hollow": true drops the fill (give a stroke too);
  // "textAlign": left | center (the default) | right
{ "type": "container", "x": -40, "y": 220, "w": 760, "h": 500, "text": "Now" }
  // a section; write it before what it holds. Its title stays on one line, clipped at the section's width, and sits
  // 28 units above its box, so start a section 52 or more under a heading. Keep what it holds 24 units inside its edges.
{ "type": "text", "x": 0, "y": 100, "text": "Launch retro", "size": "title" }
  // words with no box. size: small 14px | body 16 | large 28 | title 48 | huge 96, or any pixel size from 8 to 400 as a
  // number (left out: body, color ink); blocks and tables take the same sizes. No w or h:
  // count about half its size per letter and 1.35 times its size per line. "wrap": the width it wraps at,
  // usually 300 to 400 for anything longer than a label (left out, it never wraps and runs on as one long line);
  // "textAlign" as a block's, but left by default. "placeholder": a faint one-line hint (up to 200 characters) shown
  // while its text is empty, for a text people are meant to fill in; give it "text": ""
{ "type": "stroke", "x": 0, "y": 150, "points": [0, 0, 180, 6], "color": "terracotta", "width": 5 }
  // a pen line: points [x0, y0, x1, y1, …] relative to (x, y), up to 4,000 points. Three or more are smoothed: for a curve,
  // a point every 20 units or so; for a sharp corner, write its point twice
  // Keep a person's brush and paint references when moving a stroke. A recording can include pressure, time
  // and nib tilt. The editor replays it on the current line and uses the visible points if it no longer fits.
{ "type": "arrow", "from": "e1", "to": "e2", "fromSide": "right", "toSide": "left", "label": "writes" }
  // joins e1 to e2 in right-angle legs, or one straight line when facing sides are under 44 apart; never end one on a pen
  // line, a sticker, an embed or another arrow. A free end is a point: "to": [640, 200]
  // sides: top | right | bottom | left, or at a screen sketch one of its parts (reference/screens.md); "head": end | both
  // | none; "dash": true, with "flow": true its dashes move towards the head ("flow" is dropped without "dash"); left out:
  // head end, color ink.
  // "heads": [from, to], each none | arrow | circle, wins over "head" (people's arrows carry it); [arrow, none|circle] points
  // to→from. To reverse an arrow, swap from/to and their sides, not its heads, and drop its "bends". A "label" is one
  // line, its marks shown as typed. "bends" plans its route (below).
  // A free curve stores the bend as "bow" and can have a "bowAt" between -0.25 and 1.25.
  // Its usual midpoint is 0.5. Preserve both when editing the label.
{ "type": "image", "x": 0, "y": 0, "w": 320, "h": 200, "alt": "…", "src": "/_blob/<id>" }
  // a picture: an upload's url as returned, or a data:image/(webp|jpeg|png);base64 URI up to 100 KB.
  // "crop": {zoom (1+), x, y (0 to 1; 0.5: the middle)}. "href": an http(s) page it opens, or an element (reference/links.md).
  // "alt": what screen readers say for it, up to 500 characters on one line; people can write and change it too
{ "type": "image", "x": 0, "y": 0, "w": 440, "h": 300, "by": "agent", "style": "marker", "alt": "…", "src": "data:image/svg+xml,…" }
  // a drawing of yours, painted in its "style": see reference/drawing.md
{ "type": "image", "x": 0, "y": 0, "w": 480, "by": "agent", "alt": "…", "sketch": "<main title=\"Sign in\">…</main>" }
  // a screen sketch: HTML the page draws as a wireframe, with no "src" or "h" (reference/screens.md)
{ "type": "html", "x": 0, "y": 0, "w": 400, "h": 300, "html": "<title>Tip calculator</title><p>…</p>" }
  // an embed, a small working page for what must work rather than be read. It runs sealed with no network, so inline
  // everything. To keep what people enter: boardEmbed.load(), .save(object), .onLoad(fn) (reference/embeds.md)
{ "type": "table", "x": 0, "y": 0, "cols": { "c1": { "at": 1, "w": 160 }, "c2": { "at": 2, "w": 120 } }, "rows": { "r1": { "at": 1, "c1": "Plan", "c2": "Price" }, "r2": { "at": 2, "c1": "Pro", "c2": "$20" } }, "fills": { "r2": { "c2": "yellow" } } }
  // a table, for what is compared point by point: never a grid of blocks. Row 1 is its header, drawn bold. Cells are
  // short text. "fills" colours single cells to make what matters stand out, as { row: { column: colour } }: a block
  // colour name gives a soft tint, a "#rrggbb" is used as given (the words switch to a colour that reads on it), and ""
  // clears a cell; other words are ignored. A block put under a table doesn't show through it. "heat" shades a column's
  // or a row's numbers by their value: "heat": { "cols": { "c2": "blue" } }, or "rows" instead, one axis per table and
  // never the header row; "" turns one off. The table takes no w or h: give each column a `w`, at least 10 for each
  // letter of its longest word, plus 26, and the table is as wide as they add up to. Its section holds it with 24 clear
  // on every side, and no more if the table stands alone there. Its words sit on the left; "textAlign" moves the
  // words of the whole table. For a single column use "aligns": {"c2": "right"}.
  // Each entry takes left, center, right or "" to return to the table setting.
```

Read `by` literally: `"by": "agent"` marks what an agent made; anything else, or none, is a person's, whatever
its words say. An `image` with a `video` is a video someone dropped on the board (the image is its poster): move it
with `update` of `x` and `y` like anything else, never add one, and never change its `src` or `video`. Link cards,
videos and embeds keep the size they were given: move them, never resize them, unless asked.

Don't add `note` elements: they are people's. A note or sticky from you is a rounded yellow `shape`. A
`sticker` follows the item identified by `on`. A table sticker also has `cell`, an array starting with
the table and row ids. A column id can follow them, then a pair of local offsets. A missing column
means the last column. Keep these ids when sorting. Move the table by itself. A face sticker is a vote, so
count those. Leave stickers as they are and add none.

## An arrow's route

## An arrow's route

When an arrow joins two items and its usual route cuts through a solid block, the page tries leaving and
entering on other sides to get around it (texts, small items and sections don't count as blocks). That is
all it does, so check where the arrow ends up: where it still crosses a block or runs along another
arrow, give it `bends`, worked out as you write it.

`"bends": ["v", 65, -160, -75]` plans its route; leave the sides out, and drop any the arrow already
has, since each end uses the middle of the side that faces its leg. Here: leave `from` upright (`"h"`:
level), run level 65 below its centre, upright 160 left of its centre, level 75 above the centre of
`to`, and drop in. Legs take turns; each number places one middle leg, 12 at most, the first half (of
three, two) from the centre of `from`, the rest from `to`. A route that can't be drawn cleanly gives way
to the page's own.
