# Code frames

A code frame pairs an animated canvas program with regular slide text layered above it. One shared module runs across the entire deck, so slides can define custom animated transitions between one another. Call them "code slides" when talking to the viewer. People cannot drag elements drawn on the canvas, so visual changes go through you, while headings, paragraphs, speaker notes, slide order, and undo remain editable directly in the deck.

Reach for code frames when the viewer requests animated code slides or a continuous film-like deck. Once a deck uses code frames, keep newly added slides in the same style.

## Files and structure

- `project/scene.js`: shared module loaded ahead of every slide frame. Put palette constants, surface helpers, rigged characters, reusable props, and shared camera code at the top level, with a short header comment summarizing the module's parts. Write `project/scene.js` before the slides that reference it.
- Slide entry: place an `<x-embed>` as the first child inside `<section>`, covering the full canvas and staying within 16 KB. Never include literal `</script>` or `</x-embed>` strings inside the script body:

```html
<section id="launch" style="background:#EEEBE2">
<x-embed id="scene" aria-label="An orbital probe rises past a ringed planet"
  style="position:absolute;inset:0;width:1920px;height:1080px"><script>
frame({
  draw(ctx, state) { /* canvas artwork */ },
  words(state) { /* text poses */ },
  from: { cover(ctx, move) { /* custom transition */ } },
})
</script></x-embed>
<h1 id="headline" style="position:absolute;left:120px;top:96px;width:1040px">Orbit readiness</h1>
<aside>Opening remarks for the launch window.</aside>
</section>
```

- Always give every `<x-embed>` a clear `aria-label` describing the scene for screen readers, and keep it updated when the visual changes.
- Keep slide text as pinned `h1`–`h3` and `p` elements with stable `id` attributes and transparent backgrounds (no borders or fills), letting the canvas draw backing shapes behind them. The `<section>` background shows before the first draw completes.
- Transition duration lives in `project/deck.json` under `moves`, keyed as `"<fromId>><toId>"`: `"moves": {"cover>launch": {"seconds": 2.4}}`. Omitting an entry uses the default 2.2 seconds. The transition handler belongs inside the destination slide.

## The `frame({ draw, words, from })` API

- `draw(c, s)` renders the frame into a 2D canvas context scaled to slide coordinates (`W` by `H`, matching `1920×1080` or the deck's custom `size`).
- `words(s)` transforms slide text elements without altering saved markup via `s.word(id, opts)` accepting translation (`x`, `y`), `scale`, `rotate` (radians), `opacity`, typewriter reveal `type` (`0`–`1`), per-glyph callback `letters`, line clipping (`masked: true`), and rounded-box `clip`/`clipOut` (`{ x, y, w, h, r }`). Offsets are relative to the element's saved layout box; `letters: (glyph, index, total) => ({ x, y, scale, rotate, opacity })` receives `{ x, y, w, h, word, line, key }` per glyph (identical words share `key`). Poses skip elements that are rotated, translucent, gradient-filled, click-revealed, list items, or rendered in connected scripts like Arabic.
- `from: { prevId(c, m) { ... } }` draws the transition arriving from `prevId`. `m.p` progresses from `0` to `1` across `m.seconds`; `m.a` and `m.b` expose the departing and arriving states, and `m.a.draw(c)` draws the previous frame at its exact departure state. Foreground (`m.front`), viewport (`m.view`), cursor (`m.pointer`), and ambient `m.clock` match the same properties on `s`. Unposed text fades out early and fades in late; elements sharing both `id` and wording glide smoothly between slides.
- Register a fallback transition in `project/scene.js` with `anyMove((c, m) => { ... })` so reordered slides still blend cleanly. Attach plain numeric state (`frame({ cast: { ... }, ... })`, read via `m.a.data.cast`) to drive seamless hand-offs.

### State object `s`

- `t`: elapsed seconds on the current slide (`0` during arrival transitions); `hold`: resting timestamp once the main beat finishes; `cue`: array of estimated seconds for each clause in speaker notes (`cue[0]` is `0`; guard later indices like `s.cue[2] ?? s.hold * 0.6`); `clock`: continuous monotonic seconds for ambient motion.
- `box(id)`, `letters(id)`, `ids`: live measurements of the slide's text elements. Check `box(id).none` in case a user deleted a text element.
- `pointer`: `{ x, y, k }` or `null`, where `k` eases smoothly between `0` and `1` as the pointer enters and settles.
- `view`: visible viewport bounds `{ x, y, w, h }`, which may extend beyond the nominal slide rect.
- `front()`: optional foreground 2D context composited above slide text for brief passes; leave text unobstructed by `s.hold`.

### Built-in worker helpers

Every worker exposes these globals to `scene.js` and slide frames:
- Geometry and interpolation: slide dimensions `W` and `H`, full-turn constant `TAU`, `clamp(v, lo, hi)`, `lerp(a, b, t)`, and progress slicer `seg(t, start, end)`.
- Easing curves on `ease`: `in`, `out`, `soft`, `smooth`, `back`, and `spring`.
- Procedural utilities: seeded PRNG `rng(seed)`, 2D gradient `noise(x, y)`, cached offscreen buffer `layer(key, width, height, drawFn)`, and shared-word matcher `twins(s, id, other, otherId)`.

- `twins` pairs matching characters between two text blocks so shared words can fly from one headline into the next.
- `layer` caches an offscreen canvas by `key` and dimensions for grain, shading, or heavy static passes. Derive keys only from immutable parameters—never from `t`, pointer coordinates, or text bounds—and cross-fade cached layers with `globalAlpha`. Keys defined in `scene.js` are shared across slides.
- WebGL is available on `new OffscreenCanvas(w, h)` blitted via `drawImage`; always include a 2D fallback when WebGL context creation returns `null`.

## Determinism, exports, and safety

- Keep rendering purely functional in `s`: avoid `Math.random`, `Date`, timers, or mutable cross-frame state. Use closed-form equations or pre-simulate once at module load and sample by time.
- Transitions must match `m.a` seamlessly at any departure timestamp `m.a.t` and converge on `m.b` at `t = 0`, parameterized strictly by `m.p`.
- Deliver the complete composition and full-opacity text by `s.hold`. That exact state drives thumbnails, editor previews, PDF/PPTX/PNG stills, and Reduced Motion playback. Ambient loops continue on `clock` afterward.
- Anchor shapes and callouts relative to `s.box(id)` so user edits or drags never cause overlaps.
- The worker has no DOM, network access, external images, or canvas text drawing; stick to standard JavaScript, `Path2D`, `DOMMatrix`, `ImageData`, `OffscreenCanvas`, and WebGL, keeping each frame under 10 ms.
- Flash safety: never flash more than three times per second, and transition large luminance changes over at least 0.5 seconds. The editor inspects rendered output and halts flashing frames as a still with a warning.

## Craft and verification

- Aim for poster-grade composition on every hold frame: unified color field, clear focal hierarchy, subtle texture, and crisp contrast behind every headline. Vary scale and ground between neighboring frames.
- Give figures weight, anticipation, and settle; link visual beats to `s.cue` and keep headlines legible within half a second.
- Since you cannot watch live playback directly, verify every text box coordinate against figure bounds at `t = 0`, mid-beat, and `s.hold`, double-check syntax and symbol names before saving, and tell the viewer you have not watched the live motion yet. Note on first use that presenting in a pop-out window displays stills rather than live frames.
