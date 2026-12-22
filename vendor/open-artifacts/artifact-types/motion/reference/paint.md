# Painting each scene

Each scene's picture lives on one canvas placed beneath its text: the scene's backdrop, made with `FX.backdrop`. Its `paint` steps redraw the ground, the sky and the set on every frame, in film pixels, while its `thing` rows draw the plan's things, each with a row of its own in Layers. Both work with ordinary 2D canvas calls plus the `FX` helpers tabled at the end of this page. Anything a person might retype or restyle is HTML layered above the canvas — the words, screenshots and product screens, logo and icons, photos and clips — and paint never covers any of it.

**Exceptions.** An overlay (transparent ground, motion.md §6) has no backdrop to paint. On brand (motion.md §2), grain, vignettes, glows and gradients appear only where the brand itself uses them. A flat look is painted as flat.md says: read that page first.

## A scene

```js
// scene-field.js
kit.scene('field', {
  init(kit) {
    const ground = kit.h('<div class="ground"><div class="copy" style="right:120px;top:110px;text-align:right"><h2 class="caption">Rising with the sun</h2></div></div>');
    kit.stage.append(ground);
    this.bg = FX.backdrop(kit, { into: ground, flat: 'var(--ground)', label: 'Valley at sunrise' });
    this.behind = this.bg.paint((c, d, f) => W.valley(c, d, f));                        // sky, ridges, the field, mist
    this.things = W.run(kit, 'field', this.bg, { mill: W.mill, balloon: W.balloon });  // one Layers row per thing of the plan
    this.before = this.bg.paint((c, d, f) => W.valleyFront(c, d, f));                  // grass at the lens, the finish
    this.copy = ground.querySelector('.copy');
  },
  render(t) {
    const cam = W.cam('field', t);
    this.behind({ t, cam });
    this.things(t);
    this.before({ cam });
    this.copy.style.opacity = kit.eo(kit.seg(t, 0.3, 1.1));
  },
});
```

- **Each scene has one backdrop, inside its `.ground`.** Write the markup first, then call `FX.backdrop(kit, { into: ground, flat, label })`: `label` names the backdrop in Layers, and `flat` is a CSS color that stands in wherever the picture can't be drawn.
- **`bg.paint((c, d, f) => …)` hands back a function.** Every `render` calls it, and anything the picture depends on goes in as plain values. Inside, `c` is the 2D context, scaled to film pixels (x runs 0 to `f.W`, y runs 0 to `f.H`); `d` is the value you handed in; `f` holds `{W, H, pw, ph, px, T}` — the size in real pixels (`pw`, `ph`), the number of real pixels per film pixel (`px`), and the whole film's clock (`T`). When you paste a scene, `f.T` follows its original timeline. Use `bg.paint(fn, { still: true })` for work independent of time. Pass every varying input in `d`. A keyed `kit.control` or a `kit.controlSum` read inside the callback makes even a still layer follow the timeline. Size, color and effect changes can also trigger a redraw.
- **Color the painted surface.** Call `bg.grade({ warmth: 0.2, exposure: -0.3 })` inside `render` for a warmer, darker frame. Omit it on the next frame to clear the effect. The last call in a frame applies to the whole backdrop, leaving text and other scene layers alone. Values default to zero. `exposure` ranges from -2 to 2 stops. `warmth`, `tint`, `saturation` and `contrast` take -1 to 1. `fade`, `vignette` and `grain` take 0 to 1. Grain changes 24 times per second. On a device without WebGL, the original painting remains visible.
- **Call order is drawing order.** Whatever `render` calls first ends up furthest back: first a paint for the background, then the things, then a paint for the foreground that also carries the finish.
- **A frame depends on its time and nothing else.** Frames can be asked for in any order, so nothing passes from one frame to the next but the pictures painted once (below). Keep `Date`, `Math.random`, timers and the network out; for randomness, seed `FX.rng(seed)` inside the draw.
- **One throw and the scene is its flat color for good.** A paint or thing that throws once is never drawn again. So no radius below 0, no value that isn't finite, gradient stops passed through `FX.hex`, and a `restore` for every `save`, early returns included.
- **Real pixels.** `shadowBlur` and both shadow offsets count real pixels; scale them by `f.px`. Skip `ctx.filter`, which Safari ignores: blur with gradients instead, or paint a layer at reduced size and draw it scaled up. Never call `setTransform` or `resetTransform`; `save` and `restore` cover that need. Every `drawImage` of a layer names its width and height. Gradients and `glow` are the first tools to try.
- **Words are HTML.** Leave them a patch of clear ground in the paint and never set them on a busy area; where clear ground still falls short of 4.5:1 contrast, lay a scrim there and nowhere else. The screens and pictures that go with the words aren't things of the plan. Put all of them in a single box that fills the frame, with its transform origin at the centre, and each frame set that box's `transform` from `W.cam(id, t)` as `scale(zoom) translate(-x px, -y px) rotate(.06deg)` — the tiny rotation keeps words from stepping pixel by pixel during a slow push. Do this instead of using `kit.Camera`, so a painted shadow moves with its screen; the shadow beneath a screen belongs to that screen, in CSS.
- Never define an `FX` of your own, not even inside a comment.

## The plan and its runner

`shared.js` holds `window.W ||= {};`, any `W.beat`, then `W.plan`, and nothing else. The runner below comes with the player: never paste it into the film.

```js
// shared.js: the film's plan (times count from each scene's start)
window.W ||= {};
W.plan = { v: 1,
  palette: ['ground', 'main', 'second', 'accent', 'grass', 'cloth', 'cloud', 'flame'],
  scenes: [
    { id: 'field', set: 'valley', note: 'The balloon leaves the field and the camera tilts up after it',
      cam: { y: [[0, 30, 'inOutQuad'], [6, -70]], zoom: [[0, 1.02, 'inOutQuad'], [6, 1.1]] },
      things: [
        { id: 'mill', label: 'Windmill', kind: 'figure', on: 'field', at: [1460, 640, 170, 250], color: 'second', depth: 0.9 },
        { id: 'balloon', label: 'Balloon', kind: 'figure', at: [760, 640, 300, 450], y: [[0, 700, 'inOutCubic'], [6, 430]],
          turn: [[0, 0, 'inOutSine'], [3, 3, 'inOutSine'], [6, -2]], color: 'cloth', depth: 0.15 } ] },
    { id: 'clouds', set: 'sky', note: 'Drifting over a sea of cloud', cam: { x: [[0, -50, 'inOutSine'], [5, 40]] },
      things: [
        { id: 'balloon', label: 'Balloon', kind: 'figure', at: [1160, 470, 340, 510], x: [[0, 1080, 'inOutSine'], [5, 1240]],
          y: [[0, 480, 'inOutSine'], [2.5, 455, 'inOutSine'], [5, 475]], color: 'cloth', depth: 0.3 } ] } ] };

// ---- the runner, as the player has it: eases, keyed values, the camera, the things, cached layers ----
{
  const powers = { Quad: 2, Cubic: 3, Quart: 4, Quint: 5 };
  const rising = {                                   // each curve as it starts slowly ("in"); out and inOut are built from it
    Sine: (x) => 1 - Math.cos((x * Math.PI) / 2),
    Expo: (x) => (x <= 0 ? 0 : Math.pow(2, 10 * (x - 1))),
    Circ: (x) => 1 - Math.sqrt(Math.max(0, 1 - x * x)),
    Back: (x) => { const s = 1.70158; return x * x * ((s + 1) * x - s); },
  };
  const curveOf = (name) => rising[name] || (powers[name] ? (x) => x ** powers[name] : null);
  W.ease = (name, x) => {
    if (name === 'hold') return 0;
    const parts = /^(inOut|in|out)([A-Z][a-z]+)$/.exec(name || '');
    const f = parts && curveOf(parts[2]);
    if (!f) return x;                                // linear, and any name it doesn't know
    if (parts[1] === 'in') return f(x);
    if (parts[1] === 'out') return 1 - f(1 - x);
    const firstHalf = x < 0.5, y = f(firstHalf ? 2 * x : 2 - 2 * x) / 2;
    return firstHalf ? y : 1 - y;
  };

  W.col = (c) => (typeof c === 'string' && !c.startsWith('#') ? FX.hex(`var(--${c})`) : c);   // palette name to hex

  W.key = (track, t) => {                           // a plain value, or keys [[second, value, ease], …] read at t
    if (!Array.isArray(track) || !Array.isArray(track[0])) return track;
    let i = 0;
    while (i < track.length - 1 && t >= track[i + 1][0]) i++;
    const [from, a, ease] = track[i], next = track[i + 1];
    if (!next || t <= from) return a;
    const k = W.ease(ease, (t - from) / (next[0] - from));
    return typeof a === 'number' ? a + (next[1] - a) * k : FX.mixHex(W.col(a), W.col(next[1]), k);
  };

  const cut = kit.json('scenes.json')?.scenes ?? [];
  const sceneOf = (id) => W.plan.scenes.find((s) => s.id === id);
  const lens = (scene, t) => {
    const read = (axis, rest) => W.key(scene.cam?.[axis] ?? rest, t);
    return { x: read('x', 0), y: read('y', 0), zoom: read('zoom', 1) };
  };
  W.cam = (id, t) => {                              // the camera; a small jump from the scene before, on the same set, is eased away
    const here = sceneOf(id), now = lens(here, t);
    const n = cut.findIndex((s) => s.id === id), last = n > 0 ? cut[n - 1] : null, before = last && sceneOf(last.id);
    if (!before || !here.set || before.set !== here.set) return now;
    const span = Math.min(3, cut[n].dur ?? 3);
    if (t >= span) return now;
    const end = lens(before, last.dur), start = lens(here, 0);
    const near = Math.abs(Math.log(end.zoom / start.zoom)) < 0.2 && Math.hypot(end.x - start.x, end.y - start.y) * start.zoom < kit.W / 8;
    if (!near) return now;
    const left = 1 - W.ease('inOutSine', Math.max(0, t) / span);
    for (const k of ['x', 'y', 'zoom']) now[k] += (end[k] - start[k]) * left;
    return now;
  };

  W.run = (kit, id, bg, draw) => {                  // in init: a Layers row per thing; the function it returns goes in render
    const rows = (sceneOf(id).things ?? []).map((th) => [th, bg.thing(`${id}-${th.id}`, { label: th.label, on: th.on }, draw[th.id] ?? (() => {}))]);
    return (t) => {
      const cam = W.cam(id, t);
      for (const [th, row] of rows) {
        if (t < (th.in ?? -Infinity) || t > (th.out ?? Infinity)) continue;
        const follow = 1 / (1 + (th.depth ?? 0)), zoom = 1 + (cam.zoom - 1) * follow, size = W.key(th.size ?? 1, t) * zoom;
        const x = kit.W / 2 + (W.key(th.x ?? th.at[0], t) - kit.W / 2 - cam.x * follow) * zoom;
        const y = kit.H / 2 + (W.key(th.y ?? th.at[1], t) - kit.H / 2 - cam.y * follow) * zoom;
        row({ x, y, w: th.at[2] * size, h: th.at[3] * size, color: W.col(W.key(th.color ?? 'main', t)),
          show: W.key(th.show ?? 1, t), turn: W.key(th.turn ?? 0, t), t: t - (th.in ?? 0) });
      }
    };
  };

  const kept = (W.painted ||= new Map());
  W.layer = (name, f, w, h, draw) => {              // w by h film pixels, painted once for each pixel scale and kept
    const had = kept.get(name);
    if (had && had.px === f.px) return had.canvas;
    const real = (n) => Math.ceil(n * f.px);
    const g = FX.mk(real(w), real(h));
    g.scale(f.px, f.px);
    draw(g);
    kept.set(name, { px: f.px, canvas: g.canvas });
    return g.canvas;
  };
}
```

**The plan** is plain data with no functions in it. Its scene ids are the ids in `scenes.json`.

- **`set`** names the place, and every scene in that place, wide or close, gives the same name. When two scenes in a row share a `set`, the runner smooths away a small jump of the camera between them, so a new shot of the same place should change more than a little.
- **A thing** is a layer with an `id` (lowercase letters and digits) and a `label` (what a person would call it, shown in Layers). `kind` gives its rough shape (one of box, circle, tri, hill, dots, figure); `at` is its box in film pixels (centre x, centre y, width, height); `color` is a palette name or a hex; then `depth`, and `in` and `out` in seconds. The list order is the drawing order, back to front. A `show` of 0 means it isn't drawn.
- **Gravity** applies to a real place filmed side-on; a flat-lay, a view from above, a diagram or an abstract shot can float. In such a place, a thing that stands gives what it stands on as `on` (`'counter'`), and the foot of its box sits safely within that surface whatever its size or the camera does. Everything else is hung from something drawn, held, held from outside the frame, or falling. People and animals have no `on`.
- **A move** is a plain number, or a list of keys `[[second, value, ease], …]` where each ease shapes the way toward the following key. Keys can drive the camera's `x`, `y` and `zoom`, and on a thing its `x`, `y`, `size`, `turn` (in degrees), `color` and `show` (0 to 1).
- **Eases:** `linear`, `hold`, or a prefix `in`, `out` or `inOut` joined to one of Quad, Cubic, Quart, Quint, Sine, Expo, Circ, Back — `outExpo`, say.
- **The camera carries the things along, not the ground.** For the ground, each paint receives `W.cam(id, t)` and offsets its own layers by it. The camera's `x` and `y` count from the centre of the frame: on 1920×1080, `x` 440 and `y` −240 bring the point 1400, 300 to the middle. Parallax comes from `depth`: a thing at 0 keeps pace with the camera, 1 is distant, 4 barely shifts, −0.3 is near (keep it above −1). Grounds and skies are painted wider than the frame, so no move ever reaches their edge. For a 1080×1920 film, the plan uses that tall frame's coordinates.
- **Put the main motion in the plan's keys,** never buried in the drawing code. Group the detail so each scene ends up with between three and twelve layers, and make the subject large, roughly a third of the frame.

The runner owns six names on `W` (ease, col, key, cam, run, layer). A film that assigns one swaps out the player's version, so the film's own helpers take other names. A shader that sits on a thing works out where the runner draws it with a small helper of the film's own (shaders.md).

**A thing's draw** has the form `(c, o, f) => …` and draws around 0, 0 in film pixels, filling a box `o.w` wide and `o.h` tall. Position, turn, camera, depth and any Scale a person set by hand are all in place before it is called. Its `o` argument carries the place (`o.x`, `o.y`), the size (`o.w`, `o.h`), and `color`, `show`, `turn` and `t`. Fill with `o.color`: it holds the Fill a person picked, when they picked one. `o.t` is seconds since the thing entered. `show` means whatever you make it mean — fade with `c.globalAlpha *= o.show`, or wipe, grow or count by it. A thing with `on` has its base and its contact shadow at `o.h / 2`, and every part of it rests on, or is fixed to, another part. Every thing has a draw.

## The kit

Build a small library of your own, so the whole film reads as one hand's work and no scene falls back on a bare `fillRect` or `arc`. Keep it in `modules/shared-1-kit.js`, hung on `W`.

- **Shape:** `FX.curve` threads outlines through points, with a seeded wobble. Trace a creature or an object as one contour observed from life, at least thirty points, never a stack of ovals and boxes. `FX.curve` can draw straight into a context (call `beginPath` first) or build a `Path2D`. In the kit below, `W.form` makes a `Path2D` from the points and records its bounds — the shape `W.paint` expects.
- **Paint:** one function lays the base color into a path and then, clipped to it, adds a shadow side, bounce light, a rim, and texture (grain, fibres, strokes that follow the form). Shift hue as well as value: cool shadows under warm light, and every shadow a color in its own right. A creature is one path, so its joints never show.
- **Edge:** a line that thickens and breaks off, a dry or ragged edge, or no line; let some edges melt into shadow.
- **Light:** give every drawing a single light — direction, color, strength — so one changed value relights the whole shot. Across the full frame, daylight scenes included, multiply by a light map (a rich ambient, with a pool opened around each source), then lay glow, shafts and haze on top. Anything resting on the ground throws a soft shadow pointing away from the light, and a darker contact shadow right at its foot. One exception: the row in an evolution gag (motion.md §2) is drawn flat and last, after the finish.
- **Color:** read the palette as hex through `FX.hex` or `W.col('grass')`, never typed in, and derive every other tone from it with `FX.shade` and `FX.mixHex`, including the light's colors, so one palette change recolors the whole film.
- **Scale:** a color helper that derives a family of tones from the palette and tints them for light and distance, plus a scatter tool that sets down hundreds of forms, each a little different.
- **Finish:** the closing step of the front paint. Add `FX.bloom(c, f, .25)` wherever light glows, then `FX.vignette(c, f, .3)` and `FX.grain(c, f, .06)`. Blur or smear fast motion, let form edges break up, and show wear and use.

```js
// modules/shared-1-kit.js: the one hand every drawing is made with
window.W ||= {};
W.tones = () => {                                     // every tone of the film, taken from the palette
  const sky = W.col('ground'), haze = W.col('second');
  return { sky, haze, ink: W.col('main'), grass: W.col('grass'), cloth: W.col('cloth'), cloud: W.col('cloud'), flame: W.col('flame'),
    sun: FX.mixHex(W.col('accent'), '#ffffff', 0.35), far: FX.mixHex(haze, sky, 0.55) };
};
W.light = (C) => ({ x: -0.6, y: -0.8, warm: FX.mixHex(C.sun, C.flame, 0.4), cool: FX.mixHex(C.haze, C.sky, 0.35) });   // low sun, upper left
W.form = (points, wobble = 0, seed = 1) => {          // a closed outline through the points, a little unsteady, and its bounds
  const shaken = points.map(([x, y], i) => [x + FX.noise(i * 0.7, seed) * wobble, y + FX.noise(seed, i * 0.7) * wobble]);
  const path = new Path2D();
  FX.curve(path, shaken, true);
  const xs = shaken.map((p) => p[0]), ys = shaken.map((p) => p[1]);
  return { path, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
};
W.paint = (c, form, col, L, inside) => {              // base color, any detail, then light across the form: warm toward L, cool away
  const mx = (form.x0 + form.x1) / 2, my = (form.y0 + form.y1) / 2, r = Math.max(1, Math.hypot(form.x1 - form.x0, form.y1 - form.y0) / 2);
  const lx = mx + L.x * r, ly = my + L.y * r;
  c.save();
  c.fillStyle = col;
  c.fill(form.path);
  c.clip(form.path);
  if (inside) inside(c);
  c.globalCompositeOperation = 'multiply';
  c.fillStyle = FX.lin(c, lx, ly, mx - L.x * r, my - L.y * r, [0, '#ffffff'], [0.45, '#ffffff'], [1, L.cool]);
  c.fill(form.path);
  c.globalCompositeOperation = 'screen';
  c.fillStyle = FX.lin(c, lx, ly, mx, my, FX.rgba(L.warm, 0.5), FX.rgba(L.warm, 0));
  c.fill(form.path);
  c.restore();
};
W.scatter = (count, seed, put) => {                   // sets down many forms, each told its own seeded random function
  const r = FX.rng(seed);
  for (let i = 0; i < count; i++) put(r, i);
};
W.air = FX.nature(kit);                               // one wind for every scene (film-api.md)
```

`W.layer` belongs to the runner the player provides, and the kit never defines a second one. Layers get repainted whenever the size changes, so a layer's draw has to give the identical picture each time — seed any randomness inside it. Name a layer by where it belongs (`valley-ridges`): two layers under one name both show whichever picture was painted first. Reuse layers across scenes and hold a film to roughly eight, because every layer stays in memory permanently.

## Sets and things

A set goes down in layers: far distance, middle ground, the floor that things rest on, and one thing near the lens. Paint each layer once through `W.layer`, wider than the camera's widest move, and draw it at its own depth so a push carries near layers further than far ones. A prop belongs to the layer it stands on; trees get a layer of their own. Derive their sizes from `f.W` and `f.H`, which keeps tall films covered too. Block in the large masses of light and dark before the small ones, and put detail wherever the story sends the eye: wear, clutter, signs of whoever lives or works there. Behind the words and the subject keep things calmer, and darker or lighter than what is in front. Repeated things each vary a little — size, color, angle, timing. For a different time of day, change the light pass instead of repainting. Then give the set life over time: steam, dust, traffic, glints on water, and plants moved by `FX.nature`.

```js
// modules/shared-2-valley.js: the valley at sunrise, for every scene set there; written before scene-field.js
window.W ||= {};
W.valley = (c, d, f) => {                             // behind the things: sky, sun, ridges, the field, low mist
  const C = W.tones(), L = W.light(C), wide = f.W * 1.3, left = (f.W - wide) / 2;
  const sky = W.layer('valley-sky', f, wide, f.H * 1.2, (g) => {
    g.fillStyle = FX.lin(g, 0, 0, 0, f.H * 0.8, FX.mixHex(C.haze, C.sky, 0.7), C.sky, FX.mixHex(C.sky, C.sun, 0.5));
    g.fillRect(0, 0, wide, f.H * 1.2);
    W.scatter(14, 7, (r) => {                         // long thin clouds, lit from below
      g.fillStyle = FX.rgba(FX.mixHex(C.cloud, C.sun, r() * 0.5), 0.25 + r() * 0.3);
      g.beginPath();
      g.ellipse(r() * wide, f.H * (0.12 + r() * 0.3), 90 + r() * 210, 6 + r() * 10, 0, 0, FX.TAU);
      g.fill();
    });
  });
  c.drawImage(sky, left - d.cam.x * 0.1, -f.H * 0.1 - d.cam.y * 0.1, wide, f.H * 1.2);   // the sky barely moves
  FX.glow(c, f.W * 0.3 - d.cam.x * 0.1, f.H * 0.56 - d.cam.y * 0.1, f.H * 0.55, C.sun, 0.75);

  const ridges = W.layer('valley-ridges', f, wide, f.H * 0.55, (g) => {
    for (let k = 0; k < 3; k++) {                     // three ridges, palest at the back
      const top = [];
      for (let x = 0; x <= wide; x += 60) top.push([x, f.H * (0.1 + k * 0.1) + FX.noise(x / 420, k * 5 + 2) * 70]);
      const ridge = W.form([[-80, f.H * 0.6], ...top, [wide + 80, f.H * 0.6]]);
      W.paint(g, ridge, FX.mixHex(C.far, C.grass, k * 0.3), L);
    }
  });
  c.drawImage(ridges, left - d.cam.x * 0.3, f.H * 0.3 - d.cam.y * 0.3, wide, f.H * 0.55);

  const field = W.layer('valley-field', f, wide, f.H * 0.6, (g) => {
    const hill = [];
    for (let x = 0; x <= wide; x += 50) hill.push([x, 30 + FX.noise(x / 600, 11) * 26]);
    W.paint(g, W.form([[-80, f.H * 0.7], ...hill, [wide + 80, f.H * 0.7]]), C.grass, L, (h) => {
      W.scatter(420, 21, (r) => {                     // tufts, darker and bigger toward the front
        const x = r() * wide, y = 40 + r() ** 1.6 * f.H * 0.55, k = y / (f.H * 0.6);
        h.strokeStyle = FX.rgba(FX.shade(C.grass, -0.25 - r() * 0.2), 0.5);
        h.lineWidth = 1 + k * 3;
        h.beginPath(); h.moveTo(x, y); h.lineTo(x + 6 + k * 14, y - 2 - k * 6); h.stroke();
      });
    });
  });
  c.drawImage(field, left - d.cam.x * 0.7, f.H * 0.55 - d.cam.y * 0.7, wide, f.H * 0.6);

  for (let i = 0; i < 5; i++) {                       // low mist drifting right, slowly, with the time
    const x = ((i * 523 + d.t * 22) % (f.W + 900)) - 450, y = f.H * (0.6 + i * 0.03) - d.cam.y * 0.6;
    c.fillStyle = FX.rad(c, x, y, 0, 420, FX.rgba(C.cloud, 0.3), FX.rgba(C.cloud, 0));
    c.fillRect(x - 420, y - 420, 840, 840);
  }
};
W.valleyFront = (c, d, f) => {                        // in front of the things: grass by the lens, then the finish
  const C = W.tones(), wide = f.W * 1.3;
  const near = W.layer('valley-near', f, wide, f.H * 0.25, (g) => {
    W.scatter(260, 33, (r) => {                       // blades that lean, each its own height and shade
      const x = r() * wide, tall = 60 + r() * 140, lean = (r() - 0.5) * 60;
      g.strokeStyle = FX.mixHex(FX.shade(C.grass, -0.45), C.ink, r() * 0.3);
      g.lineWidth = 3 + r() * 4;
      g.lineCap = 'round';
      g.beginPath(); g.moveTo(x, f.H * 0.25); g.quadraticCurveTo(x + lean * 0.3, f.H * 0.25 - tall * 0.6, x + lean, f.H * 0.25 - tall); g.stroke();
    });
  });
  c.drawImage(near, (f.W - wide) / 2 - d.cam.x * 1.3, f.H * 0.8 - d.cam.y * 1.3, wide, f.H * 0.25);
  FX.bloom(c, f, 0.2);
  FX.vignette(c, f, 0.28);
  FX.grain(c, f, 0.05);
};

// modules/shared-3-balloon.js: the balloon and the windmill, things that show in more than one scene
window.W ||= {};
W.balloon = (c, o) => {                               // a thing: striped envelope, ropes, basket, in a box 200 by 300
  const C = W.tones(), L = W.light(C);
  c.globalAlpha *= o.show;
  c.scale(o.w / 200, o.h / 300);
  const half = (u) => 26 * u + 100 * Math.sin(Math.PI * Math.pow(u, 0.75)) * (1 - 0.35 * u);   // width of the envelope, top (0) to mouth (1)
  const side = Array.from({ length: 24 }, (_, i) => { const u = i / 23; return [half(u), -150 + 190 * u]; });
  const envelope = W.form([...side, ...side.slice(1).reverse().map(([x, y]) => [-x, y])], 1.5, 4);
  W.paint(c, envelope, o.color, L, (g) => {
    for (let k = -3; k < 4; k += 2) {                 // every other gore a paler cloth
      const band = [];
      for (let i = 0; i <= 12; i++) { const u = i / 12; band.push([half(u) * k / 4, -150 + 190 * u]); }
      for (let i = 12; i >= 0; i--) { const u = i / 12; band.push([half(u) * (k + 1) / 4, -150 + 190 * u]); }
      g.fillStyle = FX.mixHex(o.color, C.cloud, 0.45);
      g.beginPath(); FX.curve(g, band, true); g.fill();
    }
  });
  c.strokeStyle = FX.mixHex(C.ink, C.sky, 0.3);
  c.lineWidth = 1.6;
  for (const s of [-1, 1]) { c.beginPath(); c.moveTo(s * 25, 42); c.lineTo(s * 20, 96); c.stroke(); }   // ropes down to the basket
  c.fillStyle = C.ink;
  c.fillRect(-9, 70, 18, 10);                         // the burner
  const basket = W.form([[-24, 96], [0, 94], [24, 96], [22, 120], [19, 138], [0, 140], [-19, 138], [-22, 120]], 0.8, 9);
  W.paint(c, basket, FX.mixHex(C.cloth, C.ink, 0.55), L, (g) => {
    g.strokeStyle = FX.rgba(C.ink, 0.35);
    for (let y = 102; y < 140; y += 7) { g.beginPath(); g.moveTo(-26, y); g.lineTo(26, y + 1); g.stroke(); }   // the weave
  });
};
W.mill = (c, o) => {                                  // a thing: a tower whose sails turn with o.t, in a box 170 by 250
  const C = W.tones(), L = W.light(C);
  c.globalAlpha *= o.show;
  c.scale(o.w / 170, o.h / 250);
  c.fillStyle = FX.rgba(C.ink, 0.25);
  c.beginPath(); c.ellipse(14, 124, 52, 6, 0, 0, FX.TAU); c.fill();   // its shadow on the grass, away from the sun
  const tower = W.form([[-17, -62], [0, -84], [17, -62], [22, 0], [31, 122], [0, 125], [-31, 122], [-22, 0]], 1, 2);
  W.paint(c, tower, o.color, L);
  const spin = 0.3 + o.t * 0.6;
  for (let k = 0; k < 4; k++) {                       // four sails round the hub
    c.save();
    c.translate(0, -68);
    c.rotate(spin + (k * Math.PI) / 2);
    W.paint(c, W.form([[4, -3], [104, -10], [108, 8], [8, 4]]), FX.mixHex(C.cloud, C.sky, 0.4), L);
    c.restore();
  }
};
```

Take the way it is built, never its place, its colors, its shapes or its timings.

Cast a person once with `kit.person` (`reference/people.md`). For a full-frame thing, undo the
center offset in its canvas coordinates before drawing the performance on the shared floor. Use the
scene time. Apply the same lighting, surface and contact shadows to people, animals and scenery.

## Light, focus and materials

Define one light for the set, with `x` and `y` pointing toward the source and `warm` and `cool` chosen from
the scene colors. In a flat illustration follow `reference/flat.md` instead. Outside flat work, choose a
surface finish that suits the medium. Separate distant detail, the focal surface and near silhouettes.
Keep large enough margins for the travel of the camera.

- `FX.surface(c, material, x, y, w, h, color, seed)` gives stone, wood, cloth, metal or plaster. Clip first
  for an irregular shape. A stable seed keeps the texture steady.
- `FX.lens(name, f, w, h, radius, draw, options)` returns a cached canvas. Paint it with `draw(g)` once and
  composite with `drawImage`. Try radii around 10 to 24 px, larger behind a product. `focus` gives the
  sharp row, `depth` the region around it, `hot` the strength of bright spots. Distinguish variants by name.
  Measure `focus` from the top of the layer. Set `hot: 0` for plain blur. Draw the result at the requested
  size with `c.drawImage(layer, x, y, w, h)` since the cached bitmap can have fewer pixels.
- `FX.rest(c,x,y,width,L,height)` puts the shadow at the foot of the object. In that same local frame use
  `FX.form` for volume. Work from farthest to nearest around the origin. `shape` may be `flat`, `lying`,
  `turned` or `round`. Available materials are `matte`, `cloth`, `plastic`, `metal`, `glass` and `glaze`.
  A flat piece can specify `face` as `side` or `top`. Tune `edge` and `cast`, or use `sunk` for a recess.
- `FX.relight(c,f,ambient,spots)` tints the frame outside the lit areas. Each spot gives x, y, radius,
  color and optional strength. Do this in the front pass before any bloom, vignette or grain.

For example, this painted button can sit on a shelf. Give the drawing a name specific to its colors and
light. Cache only stable surfaces. Keep animation, controls and scene time outside the cached callback.

```js
const lamp = {x:-0.8, y:-0.45, warm:'#ffdcb1', cool:'#483454'}
FX.rest(c, 0, 65, 178, lamp, 120)
FX.form(c, f, 'brass-switch', 208, 156, lamp, part => {
  part(g => {
    g.fillStyle = '#bd7431'
    g.beginPath()
    g.roundRect(-93,-50,186,114,26)
    g.fill()
  }, {shape:'flat', face:'side', edge:8, mat:'metal'})
  part(g => {
    g.fillStyle = '#39515e'
    g.beginPath()
    g.arc(-4,-7,41,0,Math.PI*2)
    g.fill()
  }, {shape:'round', mat:'glaze'})
})
```

## FX

| helper | what it gives |
|---|---|
| `TAU` | 2π |
| `mk(w, h)` | an off-screen 2D context |
| `rgba(hex, a)`, `hex(css)` | a hex color with alpha; any CSS color turned into hex |
| `shade(hex, k)`, `mixHex(a, b, k)` | darker toward black (k down to −1) or lighter toward white (up to 1); a blend of two |
| `lin(c, x0, y0, x1, y1, …stops)`, `rad(c, x, y, r0, r1, …stops)` | linear and radial gradients; two or more stops, each a hex or `[at, color]` |
| `glow(c, x, y, r, color, a)` | a soft glow |
| `noise(x, y)` | smooth noise from −1 to 1 |
| `spring(t, hz, damp)`, `kick(t, hz, damp)` | rises from 0 to 1 and overshoots; a hit that rings and decays (`damp` per second, by default 6 and 8) |
| `curve(c or a Path2D, points, close)` | threads a smooth path through the points |
| `cover(c, picture, w, h)` | a picture covering w × h around the origin (translate first) |
| `rng(seed)`, `hash(n)` | a seeded random function; a hash of a number |
| `grain(c, f, a)`, `vignette(c, f, a, hex)`, `bloom(c, f, a)` | the finish |

For a finish over several layers, create `this.finish = FX.finish(kit, {into: box, grain: .2, vignette: .15, moving: true})`
in `init` and call `this.finish()` in `render` to advance the grain. Keep text outside that box and skip the
individual grain and vignette passes underneath.

Canvas can't resolve `var()`. A `fillStyle` set to `'var(--x)'` is silently dropped (the earlier fill remains), and a gradient stop written like that throws. `FX.hex` only sees variables defined on `#stage`, so keep the palette there (in `base.css`) and write `FX.hex('var(--grass)')` or `W.col('grass')`; add alpha through `FX.rgba`, since `hex` discards it.

## Cost

Drawing cost lands on the player and on Export equally, so pay it once: anything still goes through `W.layer`, and per frame you draw just those pictures plus whatever moves. A layer is painted at full size on the first frame where it shows up, so keep each one's painting under a second. Blurs and blend modes across the whole frame should be rare; one `bloom` per frame is the limit. Export can lay the picture under each frame without copying it as long as: nothing on the stage has a negative `z-index`, a `backdrop-filter` or a `mix-blend-mode`; everything else in `.ground` is absolutely positioned; and neither the canvas nor any box around it is faded, rotated, filtered, clipped, masked or rounded. So fade the words and the things themselves, and keep transitions within the paint: a hard cut, or an `enter` of fade, wipe or iris in `scenes.json` (rough-cut.md).
