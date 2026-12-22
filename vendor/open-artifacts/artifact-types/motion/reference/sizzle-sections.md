# Sections for a reel

Each chapter of a sections reel is one call, `kit.motifs.section(name, options)`. What comes back is a whole chapter of
2 to 4 bars, already laid out, already busy and cut to `W.beat`; the chapter's `dur` sets its length. The section paints
the ground, sizes the line as large as the space it gives words allows, keeps every screen and picture whole, and passes
the travelling object to whatever chapter comes next.

## Options any section takes

- `line`: one sentence. Only `slam`, `pull`, and a `hold` that has no `hero`, insist on one.
- `carry`: the travelling object.
- `back`: a lit set you painted (see below). Or `set`, the name of a faint one the player keeps ready: `street`,
  `counter`, `room`, `hills`, `clouds`, `waves` or `lights`.
- `around`: small pictures from their world, which gather in whatever space is left over by a screen, a
  strip or a product.
- `join` (below), `ground` and `ground2` (colors, `'var(--main)'` for instance), `layout` (the side the words take),
  `dir` (`left`, `right`, `up` or `down`), `kind` (`dots`, `bands` or `discs`) and `style` (`clear` or `pill`).

The player chooses anything you leave out, and chooses it differently from the chapter before. Set `ground` yourself at
the story's turns and on the `belt`, where it has to be one their logo reads on; leave the rest to the player unless a
picture calls for a particular choice.

When timing a section yourself, set `at` in scene seconds and `bars` in full bars. Read the
finish time from `s.end` on the section you got back. The first screen and the travelling object
are available as `s.screen` and `s.carry` when present. To plan a handoff, pass
`handOut: [x, y, size]` in stage pixels and read those values from `s.hand` for your next move.

## Drawings

`kit.motifs.draw(kind, options)` gives back a drawing that is finished and shaded, in the reel's own colors, with no
words on it. With `n` it gives that many, no two alike, each on a tile; `tile: false` leaves them without one. `kind` is
a name, or a list of names taken in turn:

- places: shop, house, office, stall, stage, seat, pin
- food and drink: plate, cup, can, bottle, jar, fruit
- carried and worn: gift, bag, parcel, ticket (as a receipt), pass, badge, shoe, shirt, plant; and bike, van, boat
- money: coin, chip (a coin lying flat, made for piling), cash, card, wallet, reader, vault, bank
- on screens: phone, laptop, window, toggle, button, chart, doc, task, folder, note, book, mail, chat, calendar, search
- tools: clock, bell, key, lock, shield, gear, bulb, bug, camera, mic, headset, globe
- signs: trophy, medal, star, heart, sun, moon, cloud

A drawing that its section turns or taps comes on: it lights up, shows a check or blooms, or with `turn: 'off'` it goes
dark. A `mark` then lands on it, replacing what `was` there; the marks are check, clock, alert, cross, plus, heart, star,
moon, up and down. `pick` takes one particular drawing of a kind (`pick: 2` is the third plate), and `colors` sets a bare
drawing off from the ground behind it.

## Lit sets

Most of your effort belongs here. For `back`, paint between two and four of their places (their street at night, the pass of a
kitchen, a stage, a vault). Each is an SVG of 1920 by 810, or 1080 by 1340 in an upright reel: a wall or sky in a
gradient of their colors; shapes that grow dimmer the farther away they are; pools of warm light; its own floor in the
lowest tenth; and nothing at all in the top tenth, which stays plain. No words in a set, and no people. Draw the things
only they have with the same care.

Give lights, an open door and the like the class `flip`, and they come on a beat and a half into the shot. A part with
`data-life` moves by itself: `sway`, `spin`, `hang`, `rise`, `bob`, `drift` or `shine`. Anything else you move with the
chapter's third argument, reaching a shot as `s.shots[i]`; that argument sits inside the call, once the options have
been closed: `W.chapter('free', () => ({ … }), (s, t, kit) => { … })` in the example below. Show a place twice, before and
after: dark and then lit, empty and then full. Sets live in `modules/shared-2-sets.js` and the numbered files after it,
none over 15 KB, under names that are nobody's (`W.boatyard`). A building you draw for a `row` takes `class="front"`.

## Things, screens and pieces

**A thing** can be one of the drawings above, an SVG you wrote (keep its `viewBox`; in a list, each one is put on a
tile), markup with its width and height given in `base.css`, or the asset name of a picture. Keep the things in one list to a
single shape. In a list, any words on the things turn into bars; only `hold` with `large` or with `compare` keeps the
words, for a name they asked to be shown. Photos are cropped to their place, so give each one its focus, the point where
the faces or the product are, as shares of its width and height: `'crew.jpg@0.5,0.35'`. A PNG without a focus stays
whole, as does any picture given `whole: true`. When a thing turns, its `.flip` parts appear, its `.was` parts leave and
it gains the class `on`.

**A screen** is either markup without a device frame of its own, or the asset name of a screenshot: a phone is given a frame by the
player, and `device: false` turns that off for a product photo or a poster.

**A piece** of a screen is a selector into its markup. For a screenshot it is `{ at: [x, y, w, h], as: '<div …>' }`:
its place in the picture, in shares, together with a live rebuild of it, roughly 520 px wide, whose few words are
48 px or bigger.

## The sections

Times are in beats from the section's start; E is its last beat. "Words" is how many words a line can hold over
2 bars. The sides after the options are the values its `layout` takes.

- **`place`**, the backbone of most reels. The line takes its band at the top on beat 1 and stays there as the picture
  under it changes. In each shot things land and then turn, one by one, while the view drifts and then steps closer, and
  a whip takes it into the next shot. Options: `shots`, a list of one to three, each two bars or longer, each
  `{ back, row, pile, hang, days, deep, screen, burst, floor }`; and `hero`, with the line or by itself.
  - `row` stands along the floor: one to three big things, or six to eight bare drawings side by side (a shelf, a
    counter, a street). The others stand whole, six at most.
  - `hang` hangs things from a rail. `pile` (a single picture) drops and stacks up beside the row or on it. `days`
    (4 to 8) passes suns and moons overhead. `deep: true` draws back until the row is a whole town. `burst` throws
    pictures out. `screen` rises at one side. `floor` colors the floor.
  - Words: 5. Sides: top.
- **`slam`**. Beats 0 to 1.5, the things slam down; 2, a whip carries the view to the screen and brings the line; 2.5, the
  object drops into the screen; 3, a piece lifts out next to it; from 4 on, the things fly into it, or further screens arrive. Options:
  `things` (two to four pictures), `screen` (one, or a list), `lift` (a piece). Words: 4. Sides: left, right.
- **`many`**. It opens on one picture; at beat 1 the view pulls back to a whole frame of them; at 2 the line comes and a
  whip moves to its side, nine to a page; at 3 across to the other page, at 4 in close on one, at 5 back out; from E-3
  every one turns. Options: `items`, 12 to 18. Words: 4. Sides: left, right, top, bottom.
- **`pull`**. Beat 1, the line and a tap; 2 (or 3, over 3 bars), the piece lifts out as the strip rolls by; around E-4
  the swap comes slamming in while the strip springs back. Over 2 bars, the line or the swap may hold words, not both. Options:
  `from` (a piece, or a thing when there is no screen), `screen`, `strip` (3 to 6 as a number, for suns and moons; or
  pictures; a word shows only its first letter), `swap`, and `snap`, which tile it goes back to (counted from 0) or a
  picture that stands for the whole strip. Words: 5. Sides: left, right.
- **`taps`**. Pictures ripple in; on beat 1 the line, and the object taps a picture every half beat, turning each; next
  their screen, whose button (three words at most) lifts out early enough to be read; the tap at E-2; at E-1.5 a flood
  of color and a burst. Options: `screen`, `items` (9 to 18), `button` (a thing or a piece), `flood` (a color), `burst`
  (bare pictures, or else the object). Words: 5. Sides: left, right, top.
- **`hold`**. The line on beat 1, the `hero` figure on 2; pictures slide in each half beat and after that change on every
  beat. Options: `hero` (such as `'$4,243'` or `'40 doors'`), `items`, `large: true` (a window, photo or product of theirs,
  shown one at a time and each only once, filling its half), `compare` (two short labels, a word or two each, like
  `['August', 'Today']`: the first two `items` shown whole, next to each other or one above the other, the second coming
  in on beat 2 and both remaining, the labels on top). Words: 5. Sides: middle, left, right, top, bottom.
- **`photos`**. Beats 0 and 1, photos cover the frame; on 2 the line, with a cut each beat beside it; from E-3 a wall of
  them. Options: `photos` (4 to 8). Words: 4. Sides: left, right, top, bottom.
- **`free`**. The line on beat 1 next to your own picture, shown whole and moved by your code on the beats. Options:
  `picture`, and `path`, the object's stops as `[beat, x, y]` with x and y in shares of the picture. Words: 5. Sides:
  left, right.
- **`belt`**, the close. Belts of pictures step along and turn, or a `row` from a place runs across the bottom. The
  object becomes the logo on beat 1 when `dur` is 3.6 to 4, on beat 2 when it is 4.1 to 5.5, or on beat 8, after a
  `line`, when it is 7.2 to 8; the tag comes one beat later. Options: `items` or `row` (`pile` too), `logo`, `tag` (a short sentence: the name, a
  date, or what to do). Words: 6, and 4 for a tag in 3.6 seconds. Sides: top, middle, left, bottom, right.

A reel with no screens (an event, a year in review) still has them all: `place`, `photos`, `many` and `hold` hold the
pictures and the hero figure, `pull` lays a picture over its strip, and `slam` accepts a chart or a picture where a
screen would go.

**People.** For `place` and `free` give `people` up to three actors. Use `{who:W.courier,do:'wave'}`
to request an action. A performance created with `act` also works, in a space 1100 wide and 1000 high.
Use `look` for its surface. Read `reference/people.md` before casting. The automatic arrangement uses
one scale and a shared floor for everyone. Leave space for the full bodies and their gestures.

## Joins

Every chapter but the first comes on through a transition in their colors that carries the travelling object, and no
kind repeats. Without a `join`, the player takes one the reel has not used yet, trying `swipe`, `iris`, `shutter`,
`circle` and `carry` before the others, and never `poke` or `circle` next to people or photos. Name one yourself when the
story means it: `split` when one thing becomes many, `fuse` when many become one, `tiles` for everyone done, `calendar`
for days going by, `halftone` only when `carry` is a picture. Apart from `fuse`, these run a beat longer, so the section
after them starts a beat later and its line holds two fewer words. At the story's turn, `speak` (up to six words) or
`dock` (`{ name, text }`) says one of the reel's lines as a short sentence; that chapter gets an extra bar and no `line`.

To show a choice settling on a result, give the section
`join: { name: 'wheel', items: ['Small', 'Medium', 'Large'] }`. Supply at least three short labels.
The last one lands at the top of the wheel. Leave time to read it before the chapter's action.

## Inside a scene

You can also join two layers in a single scene. Build both in `init`, append them in order and give
`kit.motifs.join` the two elements. Set `at` to the cut in **scene seconds**. The transition starts
one beat earlier. Check `cut.start()` and `cut.end` against your scene length. Call `cut.render(t)`
on every frame, including before and after the cut, so the right layer stays visible when scrubbing.

Allow six seconds for this scene at 125 BPM. The background drifts throughout and one burst
marks the landing.

```js
kit.scene('size', {
  init(kit) {
    const m = kit.motifs;
    this.ground = m.movingGround({ kind: 'blobs', color: '#163643', ink: '#286070', speed: 0.8 });
    const card = text => kit.el('div', {
      text, style: 'position:absolute;inset:0;display:grid;place-items:center;font:700 84px system-ui;color:white'
    });
    const from = card('Pick a size'), to = card('Large');
    kit.stage.append(from, to);
    this.cut = m.join('wheel', { from, to, at: 1.5, items: ['Small', 'Medium', 'Large'] });
    this.cut.ready();
    this.pop = m.burst({ at: this.cut.end, from: [kit.W / 2, kit.H * 0.7], n: 14 });
  },
  render(t) {
    this.ground.render(t);
    this.cut.render(t);
    this.pop.render(t);
  }
});
```

For a repeated accent, give `burst` a list of seconds in `at`. To throw your own shapes, return
a fresh element from `make(i)`. For a mark you can position yourself, append the element returned
by `kit.motifs.logo({ src: 'mark.svg', h: 80 })`. Use the asset's name or set a name in type
with `{ src: 'Paper Box', h: 80, ink: '#163643' }`.

### Three ways to reveal a change

Each snippet below is a separate option for `init(kit)`. Keep the handle and call `this.move.render(t)`
every frame. Use scene seconds throughout. Here `from` and `to` are elements you made in the scene.

**Travel between dates.** Number the cards from zero. Supply stage-sized elements in `screens`.
The strip moves them into their cards. It pulls back from the first, crosses the dates, then fills
the frame with the last. `this.move.done(t)` becomes 1 when the camera settles.

```js
this.move = kit.motifs.calendarStrip({
  start: '2027-01-30', days: 4, from: 0, to: 3, screens: { 0: from, 3: to }
}).program({ t0: 0.5, zoomOut: 0.6, pan: 1.8, zoomIn: 0.6 });
```

**Move one detail.** Place both elements at their final coordinates. With `manage: true`, the
block hides the source as it leaves and reveals the destination on arrival. To fan out, pass a list
of destinations in `to` and a delay in `stagger`.

```js
this.move = kit.motifs.blockTransition({ manage: true, color: '#257064' })
  .schedule([{ at: 1, from, to, tumble: 0.5, hold: 0.25 }]);
```

**Open a window.** Put the artwork behind the shutter. The sheets part, frame the detail at `to`,
then close. Use `this.move.covers(t)` to pick a moment to swap the artwork under the closed sheets.

```js
this.move = kit.motifs.paperShutter({ color: '#163643' }).program([
  { part: { at: 0.4 } }, { iris: { at: 1.6, to, pad: 20 } }, { close: { at: 3.2 } }
]);
```

## A free chapter

The third argument of a `free` chapter is called on every frame with `(s, t, kit)`, and `s.picture` is the picture. Have
something change on most beats, worked out from `t` and nothing else, with `kit.lerp`, `kit.eo`, `kit.seg(t, a, b)`
(from 0 to 1), `kit.slam(t, at)` (a landing's opacity and scale as `{ o, s }`) and `kit.count(el, t, t0, t1)`. Next to a
line the picture is 1100 by 1000; without a line, it takes the frame's shape. Fill it to the edges with a place in three
depths, far, middle and near, and keep words out of it. To set a drawing inside it, wrap it in an SVG of its own:
`'<svg x="60" y="580" width="280" height="280">' + W.pic('house') + '</svg>'`.

## A worked example: Pitstop, 20 s at 117

Pitstop is an invented app for booking a bicycle repair. Learn from how it is built; don't reuse its order, things,
words, colors or notes. Four lines carry the story, the one figure is 45 min, and the rest is pictures. A bell goes from
chapter to chapter; the street is shown at dawn with its shops still dark, the workshop with its lights coming on. Each
`desc` repeats its chapter's line and any figure on screen, since a listener gets only the chapter's name and that one
sentence. `brand` says where the colors, type or logo come from: `"system"`, `"given"` or `"none"`, as in
[Rough cut](rough-cut.md). The sets here are trimmed for the page; a real reel's are several times as rich.

```json
{"v":1,"prompt":"2","stage":"final","lang":"en","look":{"name":"Pitstop","line":"Teal, tomato and cream: a lit workshop and a street at dawn, one bell, cut to club drums"},
 "width":1920,"height":1080,"fps":60,"background":"#0E3B43","palettes":[["#FFF4E6","#E4572E","#0E3B43","#FFC145"]],"theirs":1,"brand":"given",
 "scenes":[
  {"id":"flat","name":"A flat","dur":4.1,"desc":"Bikes stand in a row on a street at dawn, then days pass over a dark shop: “A flat tyre on Monday.”"},
  {"id":"full","name":"Booked up","dur":4.1,"desc":"One shop pulls back into twelve, and a clock lands on each: “Every shop is booked.”"},
  {"id":"book","name":"A free stand","dur":4.1,"desc":"The bell taps shop after shop, then the app's “Book” button, which floods the frame: “Pitstop finds a free stand.”"},
  {"id":"fixed","name":"Fixed","dur":4.1,"desc":"The workshop lights come on over three bikes and a big 45 min: “Fixed while you wait.”"},
  {"id":"close","name":"Pitstop","dur":3.6,"desc":"The bell lands as the Pitstop name over a street of shops, with “Pitstop gets you rolling.”"}]}
```

```css
#stage { --ground:#FFF4E6; --main:#E4572E; --second:#0E3B43; --accent:#FFC145; font-family:var(--sans, system-ui, sans-serif); color:var(--second) }
.pit { width:390px; height:844px; box-sizing:border-box; padding:56px 22px 0; background:var(--ground); font-size:18px }
.pit h2 { margin:0 0 18px; font-size:32px }
.pit .slot { display:flex; justify-content:space-between; margin-bottom:10px; padding:20px; border-radius:14px; background:#FFFFFF }
.pit .book { margin-top:28px; padding:18px 0; border-radius:18px; background:var(--main); color:#FFFFFF; text-align:center; font-size:28px; font-weight:800 }
```

```js
// modules/shared.js
window.W ||= {};
W.beat = 60 / 117;
W.at = (beats) => beats * W.beat;
// one chapter from a section; `each`, when given, runs every frame after it
W.chapter = (name, options, each) => ({
  init(kit) { this.part = kit.motifs.section(name, options(kit)); },
  render(t, kit) { this.part.render(t); if (each) each(this.part, t, kit); },
});
W.pic = (kind, o) => kit.motifs.draw(kind, o);
W.loose = (kind, n, o) => kit.motifs.draw(kind, { ...o, n, tile: false });
W.bell = W.pic('bell');   // the one thing the reel carries
W.app = '<div class="pit"><h2>Pitstop</h2><div class="slot">Mon 9:00<b>Free</b></div><div class="slot">Mon 9:30<b>Free</b></div><div class="slot">Mon 10:00<b>Free</b></div><div class="book">Book</div></div>';
// modules/shared-2-sets.js
// two lit sets, cut short for the page; a reel's own hold far more
const times = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');
const pool = `<radialGradient id="pool"><stop stop-color="#FFE2A8" stop-opacity=".8"/><stop offset="1" stop-color="#FFE2A8" stop-opacity="0"/></radialGradient>`;
W.dawn = `<svg viewBox="0 0 1920 810"><defs>${pool}<linearGradient id="dawnsky" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#0E3B43"/><stop offset="1" stop-color="#E98A5B"/></linearGradient></defs>
<rect width="1920" height="810" fill="url(#dawnsky)"/>
${times(9, (i) => `<rect x="${i * 220 - 40}" y="${330 + (i * 71) % 150}" width="200" height="500" fill="#123F47"/>${times(3, (j) => `<rect x="${i * 220 + j * 55}" y="${380 + (i * 71) % 150 + j * 40}" width="30" height="40" fill="#1C5560"/>`)}`)}
<g data-soft="1" class="flip"><ellipse cx="960" cy="760" rx="1000" ry="200" fill="url(#pool)"/></g>
<rect y="740" width="1920" height="70" fill="#0A2C33"/></svg>`;
W.workshop = `<svg viewBox="0 0 1920 810"><defs>${pool}<linearGradient id="shopwall" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#0E3B43"/><stop offset="1" stop-color="#1F5F68"/></linearGradient></defs>
<rect width="1920" height="810" fill="url(#shopwall)"/>
${times(6, (i) => `<rect x="${160 + i * 280}" y="180" width="200" height="16" fill="#2B7480"/><circle cx="${200 + i * 280}" cy="250" r="36" fill="none" stroke="#2B7480" stroke-width="10"/>`)}
<g class="flip" data-soft="1">${times(3, (i) => `<path d="M${560 + i * 400} 80l-170 660h340z" fill="#FFE2A8" opacity=".15"/><ellipse cx="${560 + i * 400}" cy="730" rx="260" ry="90" fill="url(#pool)"/>`)}</g>
<rect y="730" width="1920" height="80" fill="#3B2A22"/></svg>`;
```

```js
// one module a chapter: modules/scene-flat.js, scene-full.js and so on
kit.scene('flat', W.chapter('place', () => ({
  line: 'A flat tyre on Monday.', carry: W.bell, ground: 'var(--second)',
  shots: [{ back: W.dawn, row: W.loose('bike', 3) }, { back: W.dawn, row: W.loose(['shop', 'house'], 8, { turn: 'off' }), days: 4 }],
})));
kit.scene('full', W.chapter('many', () => ({
  line: 'Every shop is booked.', carry: W.bell, ground: 'var(--second)',
  items: W.pic('shop', { n: 12, turn: 'off', mark: 'clock' }),
})));
kit.scene('book', W.chapter('taps', () => ({
  line: 'Pitstop finds a free stand.', carry: W.bell, ground: 'var(--second)', flood: 'var(--accent)',
  items: W.pic(['shop', 'office'], { n: 9, mark: 'check' }), screen: W.app, button: '.book', burst: W.pic(['bike', 'bell', 'gear']),
})));
kit.scene('fixed', W.chapter('place', () => ({
  line: 'Fixed while you wait.', hero: '45 min', carry: W.bell, ground: 'var(--accent)',
  shots: [{ back: W.workshop, row: W.loose('bike', 3, { mark: 'check' }) }],
}), (part, t, kit) => {
  // the third argument: a move of your own, worked out from t alone
  const up = kit.seg(t, 0, W.at(2));
  part.shots[0].style.filter = `brightness(${kit.lerp(0.7, 1, up)})`;
}));
kit.scene('close', W.chapter('belt', () => ({
  carry: W.bell, ground: 'var(--ground)', set: 'street', row: W.loose('shop', 8), logo: 'Pitstop', tag: 'Pitstop gets you rolling.',
})));
```

```js
// modules/score.js
kit.score(function (S, T) {
S.tempo(117);
// D major, I–V–vi–IV, one chord a bar, carried on through every chapter
const chords = { D: [50, 54, 57, 62], A: [49, 52, 57, 61], Bm: [50, 54, 59, 62], G: [50, 55, 59, 62] };
const roots = { D: 38, A: 33, Bm: 35, G: 31 };
const groove = (n, bar, chord) => {
  const at = bar * 4;
  for (const beat of [0, 1, 2, 3]) n('drums', at + beat, 0.25, null, 0.75, 'punch');
  for (const beat of [1, 3]) { n('drums', at + beat, 0.25, null, 0.5, 'clap'); n('drums', at + beat, 0.25, null, 0.4, 'smack'); }
  for (const beat of [0.5, 1.5, 2.5, 3.5]) n('drums', at + beat, 0.25, null, 0.45, 'open');
  for (const beat of [0, 1, 2, 3]) n('bass', at + beat, 0.75, roots[chord], 0.7, 'sub');
  n('keys', at, 1, chords[chord], 0.6, 'pluck');
  n('keys', at + 1.5, 0.5, chords[chord], 0.6, 'pluck');
  n('keys', at + 2.5, 0.5, chords[chord], 0.6, 'pluck');
};
// a chapter: its chords, its accents as [beat, sound, loudness], and anything more
const chapter = (id, bars, accents, more) => S.scene(T[id], (n) => {
  bars.forEach((chord, bar) => groove(n, bar, chord));
  for (const [beat, sound, loud] of accents) n(sound === 'crash' ? 'drums' : 'fx', beat, sound === 'impact' ? 2 : 0.5, null, loud, sound);
  if (more) more(n);
});
chapter('flat', ['D', 'A'], [[3.75, 'whoosh', 0.3]]);
chapter('full', ['Bm', 'G'], [[0, 'thump', 0.4]]);
chapter('book', ['D', 'A'], [[0, 'crash', 0.5], [6, 'click', 0.4]], (n) => {
  for (const track of ['drums', 'bass', 'keys']) n(track, 7.5, 0.25, null, 1, 'stop');   // the reel's one drop
});
chapter('fixed', ['Bm', 'G'], [[0, 'crash', 0.6]]);
chapter('close', ['G', 'A', 'D'], [[1, 'impact', 0.6]]);
S.master({ loudness: -14, pump: 9, fadeOut: 1.5 });
});
```

The stop half a beat before the workshop scene is this reel's single drop, and the impact lands with the logo.
