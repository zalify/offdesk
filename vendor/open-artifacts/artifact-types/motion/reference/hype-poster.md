# A gig poster

The film is a series of screenprinted posters: bright spot inks on colored paper, one subject far too big for the
sheet, type that locks onto it, and sheets that slap down, tear away and get dealt on the beat. **The player's
`FX.poster` is the whole kit; don't write one of your own.** It prints the inks, fits the type and swaps the sheets.
What you bring is the idea, the drawings and the shots; the kit has no ready-made objects or icons. It stands in for
the plan, the runner and `paint.md`'s kit. `shared.js` is just `window.W ||= {}; W.beat = …; W.G = FX.poster(kit);`,
each scene is a `G.scene`, and no scene takes `enter`.

## Inks and type

Set the inks in `base.css`:

| Variable | Ink | What it is for |
|---|---|---|
| `--main` | `a` | a vivid ink |
| `--accent` | `b` | a second vivid ink |
| `--third` | `c` | a light ink |
| `--second` | `key` | the darkest ink |
| `--paper` | `paper` | highlights and type; never a sheet, a card or a panel |
| `--ground` | `ground` | one more vivid ink |

Without colors of theirs, take four or five inks out of the subject's own world (its neon, its turf, its tiles, its
char), every bit as vivid as the rows below. If nothing comes, take a row by the film id's third character from
the end, as a number, modulo 6 (counting as `direction.md` does):

| Row | a | b | c | key | paper | ground |
|---|---|---|---|---|---|---|
| 0 | #FF3D7F | #12B5A6 | #FFD21F | #17123F | #FFF4DC | #FF6A1F |
| 1 | #F2542D | #2B59FF | #FFC7D9 | #12143A | #FFF8EC | #FFB400 |
| 2 | #00A878 | #FF5E5B | #D8F34E | #0B2B26 | #FBFFE9 | #35B7FF |
| 3 | #7A3CFF | #FF8A1F | #7DF0D4 | #1B0B3B | #FFF3F8 | #FF4FA3 |
| 4 | #1E7BFF | #FF4B33 | #FFE45C | #0A1B3D | #F4FBFF | #19C6B7 |
| 5 | #E0218A | #00857C | #FFBE0B | #2A0A2E | #FFF1E0 | #8AD1FF |

When the colors are theirs, give them these jobs, the most vivid going to `a`, `b` and `ground`, and keep their faces
and logo unchanged. A brand that allows no texture gets `--finish: flat` (and then everything goes bigger and bolder);
one that writes in sentence case gets `--case: mixed`. With no face of theirs, put a single heavy Google family in both
`display` and `sans` of `fonts` (`sizzle.md` shows the slot), picked by the id's final character: 0–3 or g–k, Anton;
4–7 or l–q, League Gothic; 8, 9, a, b or r–v, Bevan (only for short words in a wide film, Anton otherwise); c–f or w–z,
Big Shoulders. Put its weight in `--heavy`: 400, or 900 for Big Shoulders.

## The kit

An ink is `'a'`, `'b'`, `'c'`, `'key'`, `'paper'` or `'ground'`, a hex, or the name of a variable set in `base.css`;
anything else prints as key, and the film reports it. Shapes come from `G.rect(x, y, w, h, r)`, `G.oval(x, y, rx, ry)`,
`G.ring(x, y, r0, r1)`, `G.poly(points, close)`, `G.curve(points, close)` (smooth through the points), `G.svg('M…')`
(the best way to a true outline) and `G.all(paths)`.

**Printing.**

- `G.form(c, path, ink, [x, y, w, h], { shade, dark, lit, edge, gap, line })`: every main part. It prints the plate,
  then dots on its shadow side (`shade` names their ink, or is false), a highlight cut along its upper left
  (`lit: 'paper'`, `edge` its width) and a dark sliver where the plate missed its register (`gap: 1`, or an ink).
- `G.ink(c, path, ink, { over, tint, gap })`: a plain plate. `over` prints it on top of what is there; `tint` from 0 to
  1 prints it as dots.
- `G.tone(c, path, ink, from, to, d0, d1, pitch)`: dots that grow from `from` to `to`.
- `G.line(c, path, ink, width, { draw, len, dash })`: a stroke; `draw` from 0 to 1 draws it on along `len`.
- `G.cast(c, path, dx, dy)`: a hard shadow, only ever onto a surface.
- `G.speed(c, x, y, w, h, t, ink)`: speed streaks.
- `G.field(c, f, kind, ink, [x, y, size], t)`: what stands behind the hero: `stripes`, a `split`, or `ramp`. Never put
  rays, a disc or rings behind a badge, an animal or a person.
- `G.lathe(c, [[radius, y], …], ink, { top, shade })`: anything round, from its profile top to bottom. `G.tube(c,
  points, width, ink)`: a bike's frame, a noodle, a lace, a stream. Steam rises from `G.steam(c, x, y, height, t)`.
- `G.at(c, x, y, scale, degrees, (c) => …)` places a drawing. `G.hex(ink)` gives an ink's color, `G.on(ink)` the ink
  that reads on it.
- `const pose = G.figure(c, performance, t, {colors: {jacket: 'a'}})` prints the figure in the poster's
  inks at scene second `t`. Use `pose.p.handR` to meet the right hand. The same pose gives you the
  silhouette in `pose.outline` and the scale in `pose.meter`. Set `shadow: false` to omit the floor shadow.

**Time.** `G.key(t, [[s, v], …], ease)` (held before the first key and after the last), `G.pop(t, at)` (a landing),
`G.step(t, beats)` (a count that lands on the beats), `G.seg(t, a, b)`, and the eases `G.out`, `G.in`, `G.io` and
`G.back`. Inside a scene's `set`, `G.run(c, f, t, beats, [{ stock, draw(c, t), join }, …])` shows several pictures one
after another under words that stay: each `draw` gets its own `t` from 0, and `join` names how it comes on.

**A sheet** is `G.scene(id, { … })`, with:

- `stock`, the ink of its paper; `back(c, f)`, the place, which doesn't move; `set(c, t, f)`, everything in it that moves;
- `things`, **each hero and each object someone might want to move, hide or recolor, every one on its own**:
  `{ label, ink (the main one), box: [x, y, w, h] about its centre, on, move(t), draw(c, t) }`, where `move` returns
  `x`, `y`, `size` and `turn`, and `frame: 1` draws in the frame's own pixels;
- `over(c, t, f)`, bands behind the words, which the camera doesn't move; `words`; `front(c, t)`, drawn over the
  words, for a thing's edge in front of them;
- `world`, HTML the camera moves with (a logo, a screen, the lettering on a sign or on a thing), which appears,
  words apart, as the sheet lands;
- `cam` (`x`, `y` and `zoom` keys); `print`, which inks go down during its first beat and in what order (false for
  none); `dive` and `from` (`{ at, zoom }`); `join` (`{ kind, dir }`); `act(t, s, kit)` and `init(s, kit)`.

**Words** are one `<p>` per line, each carrying `data-box="left,top,width,height"`. Fitted to fill that box, a line is
stamped down whole at `data-in` (in beats; 0 means it is already printed when the sheet arrives). `data-on` is
the ink under it, `data-ink` its own ink, `data-ink2` its offset copy (or `none`); `data-wide` stretches it (up to 1.5),
and `data-align`, `data-turn` and `data-out` do what they say. Keep every box 90 px inside the frame.

Here is a three-sheet poster for a noodle stall. Learn from how it is made, never from its things, words or numbers.

```css
#stage { --main:#E8432E; --accent:#C6F04D; --third:#FFC93C; --second:#1B1035; --paper:#FFF6E2; --ground:#6B2FD6; --heavy:400 }
```

```js
// modules/shared.js
window.W ||= {};
W.beat = 60 / 120;
W.G = FX.poster(kit);
// modules/shared-2-things.js
// The bowl, drawn about its rim's centre and 1000 px across: a turned body, broth, noodles, an egg and steam.
W.bowl = (c, t, steam = true) => { const G = W.G;
  G.cast(c, G.oval(40, 430, 430, 70), 0, 0);
  G.lathe(c, [[500, 0], [490, 120], [430, 280], [300, 400], [180, 430]], 'b', { top: 'key', shade: 'key', lit: 'paper' });
  G.ink(c, G.oval(0, 0, 450, 70), 'c', { gap: 'key' });
  for (let i = 0; i < 7; i++) G.tube(c, [[-380 + i * 60, -10 + (i % 3) * 14], [-200 + i * 50, 40], [60 + i * 30, -20], [320 - i * 20, 30]], 16, 'c', { edge: 'key' });
  G.form(c, G.oval(210, -10, 120, 60), 'paper', [90, -70, 240, 120], { shade: false });
  G.ink(c, G.oval(220, -12, 62, 36), 'c', { gap: 'a' });
  G.form(c, G.poly([[-330, -60], [-150, -110], [-120, -40], [-300, 10]]), 'a', [-330, -110, 210, 120], { lit: 'paper' });
  if (steam) G.steam(c, -120, -40, 520, t); };
// Chopsticks and the noodles hanging from them, in frame pixels.
W.lift = (c, t) => { const G = W.G, up = G.key(t, [[0, 380], [W.beat * 2, 120]], G.out);
  G.tube(c, [[1400, -60], [980, up + 40]], 40, 'third', { edge: 'key' });
  G.tube(c, [[1560, -40], [1020, up + 70]], 40, 'third', { edge: 'key' });
  for (let i = 0; i < 9; i++) G.tube(c, [[990 + i * 6, up + 60], [940 + i * 22, up + 400], [900 + i * 28, 1180]], 22, 'c', { edge: 'key' }); };
```

```js
// modules/scene-open.js
// the bowl rises into the name and covers the feet of its letters; then the camera dives into the broth
{ const G = W.G, b = W.beat;
  const bowl = (c, t, steam) => G.at(c, 960, G.key(t, [[-0.2, 1240], [b, 480]], G.out), 1.3, 0, (c) => W.bowl(c, t, steam));
  kit.scene('open', G.scene('open', { stock: 'ground', print: ['a', 'key'], dive: { at: [860, 490], zoom: 5 },
    words: '<p data-box="120,40,1680,380" data-in="0" data-wide="1.3" data-ink="paper" data-ink2="a">Night Noodles</p>'
      + '<p data-box="560,946,800,92" data-in="1" data-on="key" data-ink="c" data-ink2="none">Fridays at the pier</p>',
    back: (c, f) => G.field(c, f, 'ramp', 'key', [960, 900, 700]),
    things: { bowl: { label: 'Bowl', ink: 'b', box: [960, 760, 1400, 840], frame: 1, draw: (c, t) => bowl(c, t, true) } },
    over: (c) => G.ink(c, G.rect(-20, 920, 1960, 180), 'key'),
    front: (c, t) => { c.clip(G.rect(-20, -20, 1960, 440)); bowl(c, t, false); } })); }
// modules/scene-lift.js
// no words: one part at work, off three edges
{ const G = W.G;
  kit.scene('lift', G.scene('lift', { stock: 'c', join: { kind: 'tear', dir: -1 }, from: { at: [960, 900], zoom: 5 },
    back: (c, f) => G.field(c, f, 'stripes', 'a', [960, 540, 800], 0),
    things: { noodles: { label: 'Noodles', ink: 'c', box: [1100, 540, 1300, 1300], frame: 1, draw: W.lift } } })); }
// modules/scene-close.js
// the close: the bowl whole and still steaming, the name, then the day and the place
{ const G = W.G;
  kit.scene('close', G.scene('close', { stock: 'c', join: { kind: 'pull', dir: 'down' },
    words: '<p data-box="100,250,1000,420" data-in="0.5" data-wide="1.2" data-ink="key" data-ink2="a">Fridays</p>'
      + '<p data-box="110,740,820,190" data-in="1.5" data-ink="key" data-ink2="b">Pier 9, 6 pm</p>',
    back: (c, f) => G.field(c, f, 'split', 'ground', [1300, 540, 700]),
    things: { bowl: { label: 'Bowl', ink: 'b', box: [1560, 640, 800, 800], frame: 1, draw: (c, t) => G.at(c, 1560, 570, 0.78, 0, (c) => W.bowl(c, t)) } } })); }
```

## The sheets

Make ten to twelve in 25 seconds, each two to six beats long, no two in a row alike and each on a different stock, and
start every one already moving. **The drawing is what the film is.** Choose two or three heroes and spend 5 to 8 KB on
each. In thought, write down a hero's true proportions and every part its maker would inspect (for a shoe: the last,
the toe spring, the heel counter, the collar, the tongue, the eyelets, the midsole, the tread), place 15 to 30 points
of its outline on a grid, and only then draw it, from two angles. **Write the heroes and the Title first, look at that
sheet at full size, and redraw whatever is lumpy or hard to name before you write another sheet;** that look comes on
top of the three. Draw their place from details that are its own (its tiles, its signs, its skyline), never a stock
backdrop.

**Acting on paper.** Build a performance with `reference/people.md` and pass it to `G.figure`, choosing
ink colors that hold against the stock. For a close view of an action you can show what it affects, a key turning in its lock, a stream landing on the food, a screen
held over the code. A place looks lived in through what people leave and use (bikes parked, a queue's rope, lights
on in the stalls), never through an empty plaza. No sheet is filler: each one tells a fact or a step.

**Fill the sheet.** The hero takes up at least two thirds of the frame and often runs off one or two edges. Something tall
in a wide frame leans or lies along the diagonal; a wide one in a tall frame is stood on end or shown from overhead.
Fill what is behind it with its place or a `G.field`, never an empty third. The main line is at least 240 px high (160 on a band), and
the word that matters most is the biggest.

1. **Title:** the name spans the frame from the very first frame while the hero rises into it; `front` covers only the
   feet of one or two letters, a tenth of their height at most.
2. **Macro:** two or three beats without words: one part doing its job, cropped on three sides, with enough of it
   showing to be named.
3. **Many:** one large in front and rows of them going back on a single floor and out at the sides, with the number
   huge and clear above. Counting people means showing people: rows of empty hard hats or shoes look like a
   memorial. No counter, no wallpaper of the thing, nothing small over the digits.
4. **Run:** words that stay while three or four different pictures change beneath them, two beats apiece; the run
   travels (from dusk into night, from mild to wild).
5. **Place:** seen straight on, or along its street, edge to edge, with its name on a sign of its own. Dive in through
   its door.
6. **Words on the thing:** the offer they make, printed on a shirt, box, ticket or can that fills the frame and then opens,
   pours or slides.
7. **At work:** the thing being used, whole, and then a step in to where it touches.
8. **Peak,** wordless, just before the close: one-beat macros of the heroes in a row, or the hero crossing at speed, or
   things of theirs that stack (tickets, sleeves, boxes) dropping squarely onto each other. Never cards with pictures on.
9. **Close,** 3.5 seconds, never a repeat of the Title: the whole hero, standing upright on something and still at
   work, with the name, one enormous line (what to do, the offer, or the date) and no more than one strip of small
   facts. Not three bars of words over little things in a row.

Three sheets at most get a band across the top or bottom; elsewhere, set the words on a sign, on the thing, behind the
hero, or turned to a diagonal. They always stand on flat ink, never on dots or on the drawing. Never: words on one
half and the picture on the other; an idea drawn as an icon; a stand-in (blank cards, grey bars, a sun over a
mountain); dots inside discs that become eyes.

**It has to make sense.** Before drawing anything, say what holds it up: a standing thing touches a floor, a counter or
whatever is under it; a pour comes out of an unbroken vessel and lands somewhere; steam lifts away from the hot thing; a shadow
falls on a surface; every part is attached to another; a span reaches both its ends or leaves the frame; doors are
taller than people would be; whatever is held is held. An app screen of theirs goes in `world`, uncut, 80% of the frame's height.

## Joins and sound

A sheet's `join` brings it in over the sheet before, words included (the first sheet has none): `slap` (`dir` 1 or −1),
`tear` (1 or −1), `deal` (`up`, `down`, `left` or `right`), `pull` (a squeegee drawn `down` or `up`). Every kind
appears once or twice. One or two times, the camera can `dive` into a flat area and the next sheet arrive `from` an area of the same
ink (a zoom of 4 to 6). Twice, match-cut, or carry something over (its shape, place and size unchanged, with
`print: false`). Every sheet arrives full and stays full. Give the
words their reading time before a join begins, a beat ahead of the cut.

The music follows `hype.md`, dry and punchy at 114 to 128: drums that sound played, a bass line, and chord stabs on a
sound from the subject's world, with no washes of pad. A `thump` when things pile up, a `click` when two touch, and no
other effects.

## At the look

Open every sheet as a full-size still, the way a printer checks a proof, plus the times around two joins, and redraw the
two weakest sheets from scratch. Mend each line of the film's errors that starts `poster,`, and also: a thing
nobody could name, a floating part, a word cut off, covered or set on dots, an empty band, two sheets that
look alike, a spiral or a four-armed pinwheel, and a sheet in red, black and white or grey alone.
