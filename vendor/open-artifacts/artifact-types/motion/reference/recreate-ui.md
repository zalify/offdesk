# Putting a real interface in the film

Use this for the person's own product or an original design. With accessible source, take the
visible structure and exact styling from that source. Keep a real screenshot for comparison.
When the only input is a screenshot, show the supplied image. Use `motion.md` part 4 for the
specific detail that needs to change. Do not reconstruct a photograph.

## 1. Find the real thing

- Start with a distinctive label you can see in the running app. Search for it in the provided files or
  component catalog. From the button, menu or input, trace which component draws the section and which
  pieces it contains. Find the route or page too. It determines widths, gutters
  and the split between panes.
- Collect, with file:line so you can re-check: the component tree for
  each surface; the design tokens actually referenced (CSS custom
  properties → hex, including alpha greys for hairlines and hover
  washes); font stacks and the type scale (and get the font FILES — they
  become assets; a family Google hosts is named, not shipped as files); which icon set, and which icon names, are in use; radii, paddings,
  gaps, shadows, border colors; the real copy (i18n files included);
  state variants (hover, selected, loading, streaming, disabled) and
  what toggles them.
- Use the product state requested, including a feature behind a switch. When both shells fit
  and none was specified, use the one most customers see. Mention the choice and any missing
  asset at delivery. Locate the actual icons, photos and logo in the supplied files, the app's
  bundle, or the design library. Keep the originals.
- **Keep notes of your sources** in a scratch file outside the film's
  folder, never in its store: per surface, the component files
  (file:line), the token file, the icon names, the copy source, and
  every value you could NOT lift (marked "approx", with what you did
  instead). The hand-off caveats read from it.

## 2. Capture the necessary states

For both routes, save the extracted markup and matching style rules directly to local working
files outside the film. Keep the original names until scoping and pruning. Avoid retyping
large fragments. Only sanitized material goes into the film.

**A. A rendered copy is available.** Use a browser at the intended window size. Work in an
isolated copy with simulated responses, including every operation that would save data. Capture
the chosen subtree, active styles, a few measurements and a reference image for each state.
With no suitable browser use route B.

```js
// with a headless browser you already have (Playwright, for one): point it at the page and the subtree you need
await page.coverage?.startCSSCoverage?.();                    // Chromium: which rules actually apply
await page.goto(url); await page.waitForSelector(sel);
const html = await page.$eval(sel, (n) => n.outerHTML);
const css = await page.evaluate(() => [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules].map((r) => r.cssText); } catch { return []; } }).join('\n'));
const used = await page.coverage?.stopCSSCoverage?.();         // ranges → keep only used rules when pruning
await page.screenshot({ path: 'surface.png' });
const probe = await page.$$eval(sel + ' [data-testid], ' + sel + ' button', (ns) => ns.slice(0, 12).map((n) => { const c = getComputedStyle(n), r = n.getBoundingClientRect(); return [n.className, r.width, r.height, c.fontSize, c.fontWeight, c.borderRadius, c.padding, c.color, c.backgroundColor]; }));
```

Keep `probe` beside the reference image to check the geometry of each close-up.

**B. Source only.** Extract the visible tree from the component templates with
the same element nesting, the same class strings, the same inline
styles — and GENERATE its CSS rather than remembering it: for
utility-class repos run the project's own CSS build over your lifted
markup (e.g. its Tailwind config with `content` pointed at your module
files) and keep the output; for CSS modules / vanilla-extract / plain
stylesheets copy the compiled rules from the package's build output or
source; read custom properties from the token files and define them
verbatim at the top of your module. Copy exact numbers; never round to
a 4/8 px grid or substitute a framework default. Where the source
computes a size (a column clamp, a `calc()`), keep the formula.

Either way the product keeps its identity: its accent color, its
neutral buttons, its own spacing. The film's display type, accent and
lively motion belong to the cards and shapes around it, not inside
product chrome.

## 3. Make it film-ready

- **Strip behavior**: no `<script>`, handlers, iframes, external
  `src`/`href`/`url()`; a product video becomes a clip asset. Product imagery becomes film assets
  (`assets/…`, referenced through `kit.assets.url(name)`) or inline SVG.
- **Fonts**: ship the product's faces as font assets (a Google family, in a film of scenes: a slot of `fonts`, rough-cut.md's `fonts`) and map its
  families onto them with a few override rules at the end of your module
  (`--font-ui: "BrandSans-500"`, or `var(--sans)` when one of the `fonts` slots holds the files); nothing gives a mock away
  faster than a substitute typeface. **Icons**: product chrome is half icons, and a wrong
  stroke weight is the second; inline the real SVG paths (or the icon
  font as an asset) — never emoji or a look-alike.
- **Prune** the CSS to rules that match something on screen (a coverage
  pass in a headless page, or by hand from the class list) — a lifted
  app stylesheet is 400 KB+, a pruned scene is 30–150 KB. Keep
  `@font-face` out (assets register themselves); keep keyframes out
  (they won't run). Split what remains into modules per surface.
- **Namespace each plate** (prefix or wrapper class) — two lifted
  surfaces will share a class name (`.session`, `.composer`) and one
  silently restyles the other.
- **Recreate the viewport.** Scope root and body rules to a wrapper of the captured size. Resolve
  media queries there. Convert viewport and root-relative lengths to measured pixels and anchor
  fixed elements inside the wrapper. Keep clickable elements as elements, with inert links.
  Expand SVG references, hide scrollbars, and explicitly reset inherited margins and sizing.
  For a typed field show the text in a styled block. Use a static canvas capture or animate
  its measured data. Preserve system font stacks.
- **States are attributes you toggle from t** (`data-hover`,
  `data-sel`, `data-on` + rules for them) — `:hover` and friends never
  fire in a film: menu open, row hover tint, selected ring, button
  pressed, "Saving…", toast shown. Menus, popovers, toasts and "after"
  states live in the same markup, positioned where they open; a change
  big enough to reflow the page is a second fragment you cross-fade to,
  or a transform/clip you animate (`translateY` for scroll, `clip-path`
  for a panel growing).
- **Product micro-animations** (a spinner, a progress shimmer, a
  thinking mark) come from the product's own sprite or keyframe data,
  stepped from t (`frame = floor(t*30) % n`) — never a look-alike. Large
  sprite JSON shrinks 30–45 % by rounding path coordinates to integers;
  keep it in a `.json` module.
- **Dynamic text is spans**: a typed field is a text node you set to the
  typist's prefix plus a caret element; streamed prose is one
  `<span class="w">` per word revealed by count; status rows are list
  items revealed by index with the product's own shimmer class while
  "running" (drive the shimmer's phase from t).
- **Hooks**: put `data-v="send"`-style attributes on everything the
  cursor clicks, the camera frames or a mark annotates, so your cut can
  find them (`kit.srect`/`kit.center`/`kit.camrect`) by a stable selector.
- **Size.** Start at the CSS size you measured. Enlarge the window with the camera. For a
  phone keep the device in frame and cut to the one detail that needs emphasis.

## 4. Check fidelity

Render the isolated state with the film CSS and no network. Compare it with the reference at
the same window size before saving it. An aligned overlay makes shifted edges visible. A pixel
difference image with a small tolerance helps separate antialiasing from changed pixels.
Check the buttons and rows against `probe`. Inspect text wrapping, exact weights, icon strokes,
alpha fills, rounding, focus rings, scrolling and the order of a dragged item and its shadow.
Repeat until the remaining differences are intentional. If there is no live view, use the
supplied screenshot or source values. Include one full-size comparison at the film review.

## 5. When the input is a design, not shipped code

A design file's exported HTML, an HTML prototype or a Figma export is
lifted the same way (route A on its HTML; its token sheet for values).
Say in the hand-off which parts are design rather than product, and put
"Concept mock · Month YYYY" small and grey on the closing card (small, but
still 4.5 to 1 against what lies right behind it). Never
invent product features to fill a beat; film what exists or what the
design shows.

## When the film shows a product being used

- **Decide what the film proves, and show only that.** One real task from
  the ask to the result; many different results in a row; the same task
  the old way and then the new; or a reveal held back to the end. Two or
  three steps that carry the product's worth beat a tour of every menu.
- **Keep the trigger and the result, shorten the wait.** The click or
  the typed ask is seen, the loading is cut to a beat, and the result is
  held longest: it is what the viewer came for. A result never shows
  before the action that causes it, in the background either.
- **The person touches the real thing, not its caption** — retype the
  placeholder inline, scrub the number field, recolor through the real
  popover; never edit a heading that merely labels the design. Best
  single beat in the walkthroughs: the cursor drifting down a menu with
  the row tint following before it settles — a person deciding.
- **Fidelity is the whole trick.** Called out as
  blockers: a 28 px toolbar button drawn 24, a selection ring spanning the
  row instead of hugging the text, a drag ghost painting under artboards,
  text snapping under a slow zoom. Use their own or fictional names and data.
  Anything speculative gets a readable grey "Concept mock · Month YYYY" on the
  closing card, at 4.5 to 1 or more against what lies right behind it.

## Small things that are easy to get wrong

- Cursor: about 30 px on screen at any zoom (counter-scale by 1/z), a click ring and press dip, a 5–8% hover tint on targets.
- Marks that annotate UI ride with the camera; 8–10 px at 1080p, drawn on over 0.3–0.45 s, held 0.8 s or more.
- Establish the desktop window before closing in. Frame a complete line, roughly 26 px at
  final size. That can mean a 1.9x view for 14 px text. If it still clips, cut to a complete
  detail. Follow `look.md` for invented screens and `walkthrough.md` for the photo layout.
- Keep a phone whole unless asked to zoom. It usually fills 85 to 90 percent of the height.
  Make space for captions and allow more room in square and vertical frames. Cut to a full
  enlarged card or button when the viewer needs to read it. Keep labels outside the device.
  Keep invented phone layouts simple with few rows.
- Causality: the field is clicked, text types with visible keystrokes (20–26 characters a second, with jitter), the button lights, the result builds.

## The kit for product films

**Marks** draw themselves on, as if by hand: `const marks = new kit.Marks(kit.svgLayer()); marks.add({id, kind, t0, dur, out,
color, width, …geometry}); marks.render(t)`. Set `color` from the film's palette: a mark with none draws red. Kinds and geometry: `circle {x,y,w,h}`, `underline {x,y,w}`, `arrow {from:[x,y], to:[x,y]}`,
`bracket {x,y,h,side}`, `scribble {x,y,w,h}`, `burst {x,y,r}`, `check {x,y,size}`, `cross`, `path {d:[[x,y],…]}`.

For screens over a painting follow `W.cam` as in `paint.md`. For a camera over footage the
following coordinates refer to `kit.Camera`.

**Geometry** for camera keys and cursor targets (stage px; measure in
`init` after building, or per frame for moving things): `kit.srect(node)` → `{x,y,w,h}` as seen on the
stage (camera included); `kit.camrect(node, cam)` → the same in the
camera's un-zoomed scene space (author camera keys, marks and cursor
targets in this space); `kit.center(node, dx, dy)` → a `() => [x,y]`
for cursor keys; `kit.phraseRect(el, 'phrase')` /
`kit.phraseCamRect(el, phrase, cam)` → the box of a sub-string (null
until it has streamed in) for underlines and circles.

**Pointers stay on their targets.** Anything that points (the cursor, a click ring, a highlight, a badge, an
annotation) must sit on its target in every frame, camera moves included. So derive its position from the target each
frame instead of hard-coding stage coordinates: `at: kit.center(el)` for cursor keys, `geom: () => kit.srect(el)` for
circles, for a point inside a screenshot, that fraction of its `kit.srect`, and for a mark without words on a
painted object, the object's own draw. The kit mounts the cursor and the annotation layer; keep them there, draw them
after everything else, and toggle a target's visibility with opacity, not `display: none`.

**Cursor** — `const cur = kit.cursor()` mounts the arrow at stage level
and returns it; move `cur.el` into your camera layer to author in scene
coordinates (it then scales with the zoom; counter-scale by 1/z if you
want it a constant ~30 px). `cur.keys = [{t, at: [x,y] | () => [x,y],
bow?: 0.12, lin?}]` (eased, arced travel between keys), `cur.clicks =
[t…]` (ring + press dip), `cur.holds = [[a,b]…]`, `cur.ewSpans`,
`cur.shapes = [{spans: [[a,b]], gfx: kit.cursors.text}]`,
`cur.visible = t => opacity`; `cur.render(t)`.

**Walkthrough devices** — `kit.chip(text, {x, y, anchor: [ax, ay]})`
→ a caption chip (white pill, 26 px system sans unless `style:
'font-family:…'` names a font asset; leader + dot to the anchor);
`kit.show(node, t, tIn, tOut?)` fades/raises it from t;
For a desktop demo, use the soft accent ring and the surrounding panel color described
in `walkthrough.md`. Avoid a dark scrim.

**Plates (HTML sprites)** — `await kit.raster(htmlOrNode, {css, width,
height, scale = 1})` in `init` → a canvas of that fragment rendered with
the stage fonts by the export's own DOM rasterizer; `drawImage` it per
frame for heavy static screens you only pan or zoom. Whatever `init`
makes or decodes (plates, `kit.assets.image()`, measured rects) lives
for the whole film; frames never reload assets. `kit.plateStats()`.

## Content and design rules

In a film, motion.md and finalize.md decide how much to draw and when to ask.

- **Do not add filler content.** Never pad a film with placeholder text,
  dummy sections or informational material just to fill space. Every
  row should belong to the task. Keep the ordinary details that make the app credible.
  Leave out unrelated numbers, icons and statistics.
- **Targeted changes stay targeted.** When the person asks for a small
  change (some text, a color, one element), change ONLY that, and leave
  all other layout, spacing, fonts, sizes, positions, colors and content
  as they are. A redesign or a new direction is different. If a broader
  change would help, finish what they asked and SUGGEST the rest.
- **Follow an existing design's visual vocabulary.** When adding to an
  existing UI, match its copywriting, palette, tone, states, animation,
  shadows, cards, layout patterns and density.
- **Avoid AI slop tropes:** gradient backgrounds everywhere, emoji
  (unless the brand uses them), and containers with rounded corners and
  a left-border accent color.
- **Recreate from source, not from memory or screenshots.** When the
  source is reachable (a repo, a pasted file, a design system), read it
  and build from it: copy the assets the design uses and exact numeric
  values (paddings, radii, font sizes, line-heights), never rounded to a
  4/8 px grid or a framework default. Screenshots are high-level
  guidance only.
- **Do not recreate copyrighted designs.** Asked to recreate a company's
  distinctive UI patterns, proprietary command structures or branded
  visual elements, refuse unless the person works at that company, and
  help them make an original design instead. Nothing tells you where
  they work but what they say, so ask when it's unclear (questions.md).
