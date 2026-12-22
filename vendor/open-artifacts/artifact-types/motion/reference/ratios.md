# One film in other aspect ratios

One film can play at more than one shape: the size its `scenes.json` gives (`width`, `height`) and every shape named in
that file's `"ratios"`. Nothing is split between them. Scenes, timing, words, palette, music, voice, clips and the edits
people made by hand are one set for all shapes; the shapes differ only in where things are placed, and that difference
is written once, in a single shared module. To show another shape, the page loads the whole film at that size, so your
code reads the size from `kit.W` and `kit.H` (in a paint, `f.W` and `f.H`). At the film's own shape, nothing may look
different from before.

| ratio | size | what people call it |
| --- | --- | --- |
| `"16:9"` | 1920 by 1080 | Wide |
| `"9:16"` | 1080 by 1920 | Vertical (Reels, TikTok, Shorts) |
| `"1:1"` | 1080 by 1080 | Square |
| `"4:5"` | 1080 by 1350 | Portrait |
| anything else between `"1:3"` and `"3:1"` | the biggest even-sided size inside 1920 × 1080 (or 1080 × 1920 for a tall one): `"21:9"` → 1920 × 822, `"4:3"` → 1440 × 1080, `"3:4"` → 1080 × 1440 | its numbers; besides the four, a film holds no more than six such shapes |

Write any other ratio with small whole numbers (`"21:9"`, `"3:2"`); if the smaller one would go above 10, write the long
side over 1, rounded to two decimals (`"2.39:1"`; a 1200 × 628 px banner becomes `"1.91:1"`).

Only a film built from `scenes.json` has shapes of its own; one whose `film/script` builds `window.CUT` by hand gets
another shape as a second film (film-api.md §2). So does a ratio wider than 3:1 or taller than 1:3, an exact size in
pixels the person must have, and a second film they ask for outright ("Make this animation again in another aspect
ratio").

With people, the word is "aspect ratio", plus the names in the table; a module or a file name never comes up. Since the
shapes of one film have the same words and the same seconds, a request for different words, scenes or timing in one
shape gets that answer and the offer of a second film. The film's rules don't relax at any shape: looks, readable
words, nothing harmful, nothing cut off by the frame.

## The record

In `scenes.json`, `"ratios": ["9:16", "1:1"]` names the extra shapes with those strings; the film's own shape is never
in it. Treat the list like `"prompt"`: every write of `scenes.json` carries it unchanged. A shape joins
the list after its layout exists, or in the first batch of a film planned with it from the start.

## The ratios module

The layout of every extra shape lives in `modules/shared-<n>-ratios.js` (`kind` js), numbered one past the film's
highest `shared-<n>-…` (or 1), and sent whole in one `set`. In it, `home` names the film's own shape (a shape the table lacks is
written as its size, `'1920x822'`). The module sets `W.aspect` to the shape now playing. At `home` it stops there;
at any other shape it adds that shape's CSS and puts its per-scene values into `W.plan`. A shape beyond the four needs
its size in the module's `sizes` table (`'21:9': '1920x822'`; `open-artifacts stills --ratio 21:9 --json` reports the
size it drew at), or it plays the own layout. Scenes ask `W.byRatio(value, {"9:16": …})` for a number: the entry for
the shape being played if there is one, otherwise `value`.

```js
// modules/shared-5-ratios.js: where the bakery film's shots sit in its extra frames
window.W ||= {};
(() => {
  const home = '16:9'; // the film's own shape
  const sizes = { '16:9': '1920x1080', '9:16': '1080x1920', '1:1': '1080x1080', '4:5': '1080x1350' };
  const playing = `${kit.W}x${kit.H}`;
  W.aspect = Object.keys(sizes).find((shape) => sizes[shape] === playing) ?? home;
  W.byRatio = (value, perShape) => {
    if (W.aspect === home || !perShape || !Object.hasOwn(perShape, W.aspect)) return value;
    return perShape[W.aspect];
  };
  if (W.aspect === home) return; // the own frame: nothing below runs

  const tall = {
    style: `
      .oven-head { left:90px !important; right:90px !important; top:300px !important; max-width:none !important }
      .order-note { left:90px !important; right:90px !important; top:330px !important; bottom:auto !important; max-width:none !important }`,
    scenes: {
      oven: {
        cam: { zoom: 1.12, y: 40 },
        things: {
          loaf: { at: [540, 1240, 900, 600] },
          steam: { at: [540, 880, 360, 460], y: [[0, 900, 'outSine'], [5, 800]] },
        },
      },
      order: {
        cam: {
          zoom: [[0, 0.62, 'hold'], [1, 1.5]],
          x: [[0, 420, 'hold'], [1, 120]],
          y: [[0, -490, 'hold'], [1, -560]],
        },
      },
    },
  };
  const portrait = {
    style: '.oven-head { max-width:880px !important } .order-note { max-width:880px !important }',
    scenes: { oven: { things: { loaf: { at: [540, 860, 860, 580] } } } },
  };
  const shape = { '9:16': tall, '4:5': portrait }[W.aspect];
  if (!shape) return;
  if (shape.style) kit.css(shape.style);
  for (const scene of W.plan?.scenes ?? []) {
    const change = shape.scenes?.[scene.id];
    if (!change) continue;
    if (change.cam) scene.cam = change.cam;
    for (const thing of scene.things ?? []) {
      const given = change.things?.[thing.id];
      if (!given) continue;
      if (given.at) { delete thing.x; delete thing.y; } // a new box starts from its own centre
      Object.assign(thing, given);
    }
  }
})();
```

- **Camera and things.** A `cam` given for a scene takes the place of that scene's whole camera at that shape. A
  thing's entry overrides only the keys it names, except that a fresh `at` clears the thing's `x` and `y`, which you
  then repeat alongside it. All numbers are pixels of that shape.
- **The own shape stays exactly as it was.** None of your writes may change any value the own shape relies on. Inside
  scenes and paints, a pixel value that fits only the own shape is wrapped as `W.byRatio(<value>, {…})`, and you replace
  a literal 1920 or 1080 that stands for the frame's width or height with `kit.W`, `kit.H`, `f.W` or `f.H`; at the own
  shape these give the old number back.
- **One set of elements for every shape.** By-hand edits find things by tag, class, words and order, so none of those
  may vary between shapes. Per-shape CSS does nothing beyond placing boxes and setting their size (`left`, `top`,
  `width`, `max-width`, `flex-direction`, `transform`, `object-position`); colors never change with the shape. To win
  over an inline `style` or CSS a scene sets itself, a rule needs `!important`. Text whose size someone fixed by hand
  (`"px"` in `retouched.json`) keeps that size at all shapes; make its box bigger rather than its type smaller.
- **No `W.plan` in the film** (an older film, or one drawn its own way): use the same module with a `style` and no
  `scenes`, and call `W.byRatio` from the scenes wherever they hold pixel values. Call it from a scene or inside a
  function only, never at the top level of another shared module, since that module may run before this one.

## Laying out a shape

Every extra shape is composed again, square and 4:5 included: moving the wide shot into a taller frame and leaving bare
ground around it is not a layout. Ahead of any look, check every scene at vertical, square and 4:5 against these
numbers: the subject takes 70 to 90% of the frame's width, no strip of empty ground, floor or sky is more than a fifth
of the frame's height, and no type is smaller than at the own shape.

- **Vertical.** The picture runs the full height of the frame; an upper half of picture over a lower half of empty
  ground is a failure. Things that stood in a row are stacked and then enlarged: a thing's entry can carry `size`
  (usually 1.3 to 1.8), and the camera can move closer. Words sit in a clear band of their own, over or under the
  subject, kept 80 px or more from both sides, and the height between is filled with far layers, props or a second
  element of the scene. Words and logos stay out of the strips Reels and TikTok lay their controls over: 250 px at the
  top, 420 px at the bottom and 120 px on the right (for Shorts, 670 px at the bottom). Captions the player sets under a
  voice are exempt.
- **Square and 4:5.** A row stays a row if it fits in 1080 px with 80 px free at each end. More than three things in a
  row (cards, a diagram's boxes) break into two rows. A stack, words counted, totals roughly 900 px tall in square and
  1150 px in 4:5, with space between its parts.
- **Wide, when the film is tall.** Lay the stack out as a row, and put the words next to the subject.
- **Other shapes** follow whichever of the four is nearest, worked out in their own pixels. Beyond 16:9 the frame gets
  shorter instead of wider: fit everything, the words too, into the lower height, reduce the camera's zoom rather than
  crop a subject's top or bottom, and spread things out across its width. For shapes from square up to 16:9 (4:3, 3:2) the frame
  narrows: tighten the gaps first, then wrap. Taller than 9:16 it narrows as well: stack more and wrap words earlier.
- **Words.** Vertical, square and 4:5 are watched on phones: headlines 80 px or larger, labels 44 px or larger, and
  never below the own shape's sizes. With letters roughly 0.6 of the type size wide, 88 px type fits some 17 letters in
  1080 px, so widen the box and let the line wrap rather than shrinking the type.
- **Paints** take their dimensions from `f.W` and `f.H`, reaching past any camera move at every shape, and put a
  horizon or a floor at a fraction of `f.H` that the shape's things stand on.
- **Wide material in a tall frame** (a screen, a screenshot, a clip). It may not sit as a thin band in an otherwise
  empty frame, nor keep the small card it had in wide: the card widens to the full frame and to half its height or more
  (`.shop-screen { inset:280px 0 auto 0 !important; height:1080px !important }`). Viewed on a phone, the smallest words
  that matter must measure at least 28 px on the stage; a 1440 px screenshot with 14 px text therefore plays at 2× zoom
  or more onto the part that matters, the frame cutting off the rest. It may appear whole only as a passing moment of a
  second or less. Two ways work: crop and aim, using `object-fit:cover` with `object-position` pointed at the part that
  matters, or a brief whole view under zoom 1, on a ground composed for the shot, then a cut in to the important part,
  readable, the frame cutting off the rest. In the module above, the `order` scene shows its whole screenshot at zoom
  .62 for one second, then cuts in to the row it is about, while its note moves up out of the strip Reels covers. For a clip, give that shape's
  `style` something like `'.baker-clip { object-fit:cover !important; object-position:62% 40% }'`, aimed at whoever is
  in it. A cursor or a mark placed on the stage gets its position through `W.byRatio`.

**A sizzle reel** goes by `sizzle.md` at every shape, and where the two pages differ, `sizzle.md` wins. Its sections lay
themselves out again for each size, so the most a shape may need is a change to a `free` chapter's picture.

## Several shapes asked for at the start (a new film)

The own shape is the first one they name, or the one they will mostly use (YouTube or a slide deck: wide; Reels or
TikTok: vertical). The first batch already lists the rest in `"ratios"`. Each scene is planned for every shape at the
time it is planned, the ratios module comes right after the kit as `shared-2-ratios.js` (number 1 stays the kit's), and
scenes use `W.byRatio` for their pixel values. The own shape gets the look of look.md. Each other shape is then checked once, and again after a mend, over
and above look.md's three looks: by `snapshot` while the page is showing that shape (the view context names the shape
on show, as `"ratio": "9:16"`; none means the own shape), by `open-artifacts stills --ratio 9:16` (with `--version
<id>` for another version), or else scene by scene in thought against the numbers above.

## A shape added to a finished film

The page's request is "Add another aspect ratio to this animation: 9:16, 1080 by 1920 pixels." or "Add other aspect
ratios to this animation: …", sometimes followed by "Read it as it is now first, and keep what was changed by hand."
The same ask in their own words is handled the same way.

1. `list` `modules` and read everything, every document in full: `scenes.json`, `base.css`, `shared.js`, the shared
   modules, the scenes, and the by-hand records (by-hand.md). The shape is the only change you make.
2. Create the ratios module, or give the existing one a block for the new shape with a small edit; then make the small
   edits that scenes and paints need.
3. Check the new shape. For each scene, the first question is whether it is just the wide shot in a taller frame; if
   so, compose it again. Look by `snapshot` while the page shows the shape; when that can't be done, go through the
   scenes in thought by their numbers. Mend and check again, at most three looks for one new shape. With several new
   shapes, look at every one once, fix them together in a single batch (whole files, `if_match`), and then look again
   only at the shape that changed the most.
4. Finish with one `set` of `scenes.json` (`if_match`) that adds the shape to `"ratios"` and touches nothing else.
5. Tell them in two sentences which aspect ratio is new, that the film's own one is as it was and still carries what was
   changed by hand, and what, if anything, didn't fit.

## Changes to a film that has shapes

- A change leaves no listed shape behind: whatever is added or moved, a new scene, new words, all get their values in
  every shape's block in the same round. When the layout changed, check each shape it reached, as in step 3 above.
- To remove a shape, drop it from `"ratios"` and delete its block from the module. To change the film's own shape,
  keep it as it is and add the wanted one as an extra shape.
- If they still want a separate film in another aspect ratio, make one as SKILL.md's "Making a film" says.
