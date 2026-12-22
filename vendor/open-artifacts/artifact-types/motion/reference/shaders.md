# Shaders: light and matter beyond what paint draws

A shader is an extra step in a scene's backdrop (paint.md); Layers shows no row for it. Reach for one where paint
would come out flat: skies whose clouds catch the light, water holding a reflection of the set, fog, haze, flames and
smoke, air shimmering with heat, glass that warps whatever sits behind it, a gleam travelling across painted glass, metal
or panels, beams of light, and, for an opener, a title, a sizzle reel's beat or the end card, a strong ground (one or two scenes at
most). When the film has any of these, let a shader draw it (the strong ground only if the look allows it), and make the
scenes differ: clouds here, a gleam there. One treatment on every scene looks like a filter laid over the film. A
background the person asks for is built the way they describe it, inside the limits at the end of this page.

**Check yourself by imagining any paused frame: if a canvas gradient could have drawn the shader's share of it, the
shader isn't finished.** (Fog, haze, flat looks, a background they asked for and quiet ground under words are the
exceptions.) Clouds have lit rims and darker undersides, never a two-color fade. Water carries an upside-down copy of
the set and its lights, torn up by ripples, never a few blue patches. A gleam has a hard bright middle; a ground is made
of shapes with real edges.

- **It adds to the set and never replaces it.** Objects, people, animals and words remain painted or HTML, so they keep
  their Layers rows. The shader draws the matter between them, lays light across them, or takes a painted layer and
  distorts it. The person's screens, logo and pictures sit as HTML over the canvas, where no shader reaches: don't repaint
  one only to make it shine.
- **Never** behind a chart, a diagram, a table or the person's screens, whatever look the film has; never in an
  overlay; never on a brand look unless that brand's own look uses such effects (motion.md §2).
- **Flat, paper and graphic looks** take hard-edged shaders only. For clouds, water or a ground: two or three palette
  colors in long bands that run with the motion (noise stretched at least four times longer than it is wide, never in
  patches). For a gleam: one band cut with `step()`. A flat set never gets soft, photographic clouds.

**Study how each example works, then write the film's own: never reuse an example's place, colors, numbers or seed.**

A shader that sits on a thing of the plan needs the point the runner draws that thing at. The runner has no call for it,
so the film adds a helper: inside its kit, or, when the kit is already written, in another numbered shared module that
starts with `window.W ||= {};`:

```js
W.spot = (id, thing, t) => {   // where the runner draws a thing at t, camera and depth applied
  const th = W.plan.scenes.find((s) => s.id === id).things.find((x) => x.id === thing), cam = W.cam(id, t);
  const follow = 1 / (1 + (th.depth ?? 0)), zoom = 1 + (cam.zoom - 1) * follow;
  const x = kit.W / 2 + (W.key(th.x ?? th.at[0], t) - kit.W / 2 - cam.x * follow) * zoom;
  const y = kit.H / 2 + (W.key(th.y ?? th.at[1], t) - kit.H / 2 - cam.y * follow) * zoom;
  return { x, y, zoom: zoom * W.key(th.size ?? 1, t) };
};
```

## Lit clouds

```js
// modules/shared-2-sky.js: evening clouds over the painted sky, lit from the sun
window.W ||= {};
W.cloudGL = FX.tnoise(31847) + `
uniform float t, cover, horizon, drift; uniform vec2 sun; uniform vec3 lit, shade, rim;
float fbm(vec2 p){ float v = 0., a = .5; for (int i = 0; i < 5; i++) { v += a * tnoise(p); p = p * 2.1 + vec2(3.1, 1.7); a *= .5; } return v; }
float cloud(vec2 p){                                                    // p: film pixels / 320; above 0 is inside a cloud
  vec2 bend = vec2(tnoise(p * .4 + vec2(t * .015, 0.)), tnoise(p * .4 + vec2(5.2, t * .01)));
  return fbm(p * vec2(1., 2.4) + bend + vec2(t * .04, 0.)) - cover;     // squashed: clouds wider than tall
}
void main(){
  vec2 p = (px + vec2(drift, 0.)) / 320.;
  float here = cloud(p);
  float a = smoothstep(0., .07, here) * (1. - smoothstep(horizon - 180., horizon, px.y));   // a crisp edge, none near the horizon
  if (a <= 0.) { o = vec4(0.); return; }                                // open sky costs little
  vec2 toSun = normalize(sun - px) * 24. / 320.;
  float thick = 0.;
  for (int i = 1; i <= 6; i++) thick += max(cloud(p + toSun * float(i)), 0.);
  float light = exp(-thick * 2.6);                                      // little cloud toward the sun: lit
  float belly = clamp((here - cloud(p + vec2(0., .1))) * 7., 0., 1.);   // more cloud here than just below: an underside
  vec3 c = mix(shade, lit, light) * (1. - .3 * belly * (1. - light));
  c += rim * light * (1. - a) * .55;                                    // thin lit edges
  o = vec4(min(c, vec3(1.)) * a, a);
}`;
// scene-dusk.js, in init: this.back = this.bg.paint(W.duskSky) (sky plus the sun's halo), this.clouds = this.bg.shader(W.cloudGL),
// after it the set, its things and the front paint. Each render:
//   const sun = [1480, 690], cam = W.cam('dusk', t);   // where W.duskSky draws the sun, in film pixels
//   this.back({ t, cam, sun });
//   this.clouds({ t, cover: .48, horizon: 760, drift: cam.x * .3, sun, lit: W.tones().sun, shade: FX.mixHex(W.tones().sky, W.tones().ink, .45), rim: W.tones().sun });
```

On a flat look, cut the light and the edge hard (`step(.5, light)`, `a = step(.5, a)`) and drop the rim. Leave open sky
where the words go.

## Water that mirrors the set

To let a shader see what is painted, hand it a canvas as a uniform declared `uniform sampler2D`. In this example the
shore and anything afloat are painted a second time into a layer of their own, which the water samples flipped.

```js
// modules/shared-3-lake.js: the lake, mirroring the painted far shore, its lamps and the boat
window.W ||= {};
W.lakeGL = FX.tnoise(66130) + `
uniform float t, shoreline; uniform vec3 deep, glint; uniform sampler2D shore;   // shoreline: uv.y of the shore line
float fbm(vec2 p){ float v = 0., a = .5; for (int i = 0; i < 4; i++) { v += a * tnoise(p); p = p * 2.03 + 7.; a *= .5; } return v; }
void main(){
  float below = shoreline - uv.y;                                       // how far under the shore line
  float a = smoothstep(0., 1.5 * fwidth(uv.y), below);
  if (a <= 0.) { o = vec4(0.); return; }
  float scale = 1. / (below + .06);                                     // nearer water: bigger waves
  vec2 q = vec2((uv.x - .5) * R.x / R.y * .6, 1.2) * scale + vec2(0., t * .5);
  float wave = fbm(q);
  float crest = pow(1. - abs(tnoise(q * vec2(1.3, 3.)) * 2. - 1.), 10.);
  vec2 wobble = (vec2(wave, crest) - .5) * vec2(.02, .01) * (1. + below * 6.);
  vec2 mirror = vec2(uv.x, max(min(shoreline + below, 1.) + wobble.y, shoreline + .002)) + vec2(wobble.x, 0.);
  // A narrow cone of samples stretches the bright reflections along the ripples.
  vec3 sumLight = vec3(0.), strongest = vec3(0.);
  float widthY = (1. + 5. * below) / R.y;
  for (int tap = -2; tap <= 2; ++tap) {
    vec2 p = vec2(mirror.x, clamp(mirror.y + float(tap) * widthY, shoreline + .002, 1.));
    vec3 incoming = texture(shore, p).rgb;
    sumLight += incoming;
    strongest = max(strongest, incoming);
  }
  float gleam = smoothstep(.62, .97, dot(strongest, vec3(.299, .587, .114)));
  vec3 set = mix(sumLight * .2, strongest, gleam * .76);
  vec3 c = mix(deep, set, .35 + .45 * exp(-below * 5.));               // more mirror toward the far shore
  c *= .8 + .4 * smoothstep(.3, .8, wave);                              // dark troughs
  c += glint * set * crest;                                             // crests catch what they mirror
  o = vec4(c * a, a);
}`;
// scene-lake.js, in init (W.lakeShore paints the sky and the shore down to the shore line, y 700; W.lakeFlat the water,
// only where shaders can't run):
//   const f = { W: kit.W, H: kit.H, pw: kit.W, ph: kit.H, px: 1, T: 0 }, still = this.still = { x: 0, y: 0, zoom: 1 };
//   const boat = W.spot('lake', 'boat', 0), waterline = 830;   // the boat's waterline, in film pixels
//   this.shore = W.layer('lake-mirror', f, kit.W, kit.H, (g) => {
//     W.lakeShore(g, { t: 0, cam: still }, f);
//     g.save(); g.translate(boat.x, boat.y - 2 * (waterline - 700)); g.scale(boat.zoom, boat.zoom);   // lifted twice its depth below the line
//     W.boat(g, { w: 400, h: 150, color: W.col('main'), t: 0, show: 1, turn: 0 }, f); g.restore();     // every floating thing, by its own draw
//   });
//   this.shore.still = true;   // sent to the GPU a single time
//   this.back = this.bg.paint((c, d, f) => { W.lakeShore(c, d, f); if (FX.flat) W.lakeFlat(c, f, 700); });
//   this.water = this.bg.shader(W.lakeGL);
//   this.things = W.run(kit, 'lake', this.bg, { boat: W.boat }); this.front = this.bg.paint(W.lakeFront);
// In render:
//   this.back({ t, cam: this.still });
//   this.water({ t, shoreline: 1 - 700 / kit.H, shore: this.shore, deep: 'var(--lake)', glint: FX.shade(W.tones().far, .7) });
//   this.things(t); this.front({ t, cam: this.still });
```

Since the reflection is painted only once, that scene (a set of its own) keeps the camera and anything afloat still and
stays brief; something that crosses the water gets a dark wake painted beneath it in place of a reflection. Put the
shoreline no higher than the middle of the frame: the water can only reflect what lies above it.

## A gleam crossing a painted thing

```js
// modules/shared-4-studio.js: a sheen crossing the painted tablet, a step after the things (the tablet stays a painted thing)
window.W ||= {};
W.sheenGL = `
uniform vec2 at, size; uniform float corner, sweep; uniform vec3 sky, hot;
float roundBox(vec2 p, vec2 hs, float r){ vec2 q = abs(p) - hs + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
void main(){
  vec2 p = px - at;                                                     // film pixels from the tablet's center
  float edge = roundBox(p, size * .5, corner);
  float inside = 1. - smoothstep(-1., 1., edge);                       // its shape, and nothing outside
  if (inside <= 0.) { o = vec4(0.); return; }
  float across = (p.x + .6 * p.y) / (size.x + .6 * size.y) - sweep;   // a slanted line; sweep -1 to 1 carries it over
  float band = .45 * exp(-across * across * 50.) + .8 * exp(-across * across * 1500.);   // a wide soft sheen, a sharp core
  float skyLight = .3 * (1. - smoothstep(-.6, .6, p.y / size.y - .4 * p.x / size.x));     // brighter toward the top left
  float rimLight = .3 * exp(min(edge, 0.) * .5);                        // a lit rim just inside the edge
  vec3 c = sky * skyLight + hot * (band + rimLight);
  float peak = max(c.r, max(c.g, c.b));
  o = vec4(c / max(peak, 1.) * .8 * inside, min(peak, 1.) * .8 * inside);   // added light; the paint's hue survives
}`;
// scene-studio.js: init creates this.sheen = this.bg.shader(W.sheenGL) once W.run is done (it covers all the things,
// so nothing may pass in front of the tablet). Each render, after this.things(t):
//   const th = W.plan.scenes.find((s) => s.id === 'studio').things.find((x) => x.id === 'tablet'), p = W.spot('studio', 'tablet', t);
//   this.sheen({ at: [p.x, p.y], size: [th.at[2] * p.zoom, th.at[3] * p.zoom], corner: 10 * p.zoom,
//     sweep: -1 + 2 * kit.eio(kit.seg(t, .5, 2.2)), sky: W.tones().sky, hot: FX.shade(W.tones().sun, .6) });
```

## Heat or glass that bends the set

```js
// modules/shared-5-desert.js: hot air above the road, bending a painted layer of the set behind
window.W ||= {};
W.heatGL = FX.tnoise(21409) + `
uniform float t, amount; uniform vec4 area; uniform sampler2D set;   // area: the hot air (x, y, w, h); amount: the bend; both in film pixels
void main(){
  vec2 b = (px - area.xy) / area.zw;
  float k = smoothstep(0., .1, b.x) * smoothstep(0., .1, 1. - b.x) * smoothstep(0., .1, b.y) * smoothstep(0., .1, 1. - b.y);
  if (k <= 0.) { o = vec4(0.); return; }
  vec2 rise = vec2(tnoise(vec3(px / 36. + vec2(0., t * 1.4), t * .8)), tnoise(vec3(px / 36. + vec2(7., t * 1.4), t * .8))) - .5;
  vec2 shift = rise * 2. * amount * k * b.y / vec2(textureSize(set, 0));   // more low down, where the air is hottest
  vec4 p = texture(set, uv + shift);
  o = vec4(p.rgb * p.a, p.a) * k;
}`;
// scene-desert.js: this.heat = this.bg.shader(W.heatGL) comes straight after the back paint and ahead of the things; the
// camera stays put, and anything moving through the area is a thing of the plan. Each render:
//   this.heat({ t, amount: 12, area: [180, 620, 960, 150], set: this.road });   // this.road: back paint kept as a W.layer, .still
```

## A bold ground

```js
// modules/shared-2-bold.js: flowing palette bands, a stripe each two beats, quiet behind the title
window.W ||= {};
W.boldGL = FX.tnoise(58302) + `
uniform float t, beat; uniform vec3 c1, c2, c3; uniform vec4 calm;   // calm: the title's box (x, y, w, h) in film pixels
float fbm(vec2 p){ float v = 0., a = .5; for (int i = 0; i < 4; i++) { v += a * tnoise(p); p = p * 2.03 + 7.; a *= .5; } return v; }
void main(){
  vec2 q = mat2(.95, .31, -.31, .95) * px / vec2(1500., 320.);         // long bands that flow, never patches
  float away = smoothstep(0., 200., length(px - clamp(px, calm.xy, calm.xy + calm.zw)));   // 0 on the title, growing to 1 farther off
  vec2 warp = vec2(fbm(q + vec2(t * .12, 0.)), fbm(q + vec2(3.7, -t * .1)));
  float v = mix(.3, fbm(q + warp), away);                               // the first color, calm, under the words
  float pass = fract((px.x + .4 * px.y) / 2400. - t / (2. * beat));    // a diagonal band, once every two beats
  v += .1 * away * smoothstep(0., .04, pass) * (1. - smoothstep(.12, .16, pass));
  vec3 c = mix(c1, c2, smoothstep(.47, .48, v));                        // hard edges between three colors
  c = mix(c, c3, smoothstep(.6, .61, v));
  o = vec4(c, 1.);
}`;
// scene-opener.js: this.ground = this.bg.shader(W.boldGL) draws the ground beneath the title and every painted thing
// (the backdrop's flat color matches c1). Each render:
//   this.ground({ t, beat: W.beat ?? .5, c1: 'var(--ground)', c2: 'var(--accent)', c3: 'var(--main)', calm: [90, 70, 820, 240] });
```

Take a ground's shapes from the subject: wavy or broken stripes, waves or layers of cut paper do as well as liquid. With a
red or brown accent, give the ground another color.

## How each kind of matter looks

- **Beams of light:** at least three, soft-edged, uneven, almost parallel, coming through a window, a doorway or a break
  in leaves or cloud (no sun in the frame, and never aimed at one lone figure), broken up by slow noise. Light landing on
  a floor or a wall is one soft pool.
- **Fog and haze:** translucent (alpha no higher than .6), placed between the far and middle paints, denser near the
  ground. **Flames:** noise drifting upward inside the flame's outline, a soft flicker, a pale hot center; smoke
  translucent and spreading as it rises. **Something poured, a splash, an aurora:** a band that follows a curve, its edge
  frayed by noise. **Light under water:** a soft mesh of ridged noise drifting over the bottom.

## Light and depth

- **Let the shader carry the light.** The matter gets a bright center inside a slowly fading glow (`exp(-d * k)`) that
  spills beyond it as translucent light across the set. Where the glow covers objects, its alpha stays at .45 or less,
  and the same light is painted onto them as well (`W.light`).
- **Distance and scale.** Colors grow paler toward the horizon and stay full up close; when a scene is about the matter,
  give it a third of the frame or more.
- **Finishing** (`FX.grain`, `FX.vignette`; skip it on a flat or brand look) goes on last, in the front paint, as
  paint.md describes, so the shader and the paint end up under the same grain.

## The step

- **`this.x = this.bg.shader(glsl)`** is called in `init` and gives back a function. Call that function from every
  `render`, at its place among the steps, with all of its uniforms each time: one never passed reads as 0, and one you
  skip keeps whatever it last held, which would make a frame depend on the frames before it. Passing `undefined` or
  `NaN` leaves the backdrop on its flat color from then on.
- **The GLSL** is the body of an ES 3.0 fragment shader. Inputs: `vec2 uv` (0 to 1, origin bottom left), `vec2 px`
  (film pixels, origin top left, like the HTML) and `vec2 R` (device pixels, which change from player to player: use it
  for the aspect only). Output: `vec4 o`, written on every path, because nothing clears it. Translucency is
  premultiplied, `vec4(c * a, a)`, and the color never exceeds the alpha.
- **Uniforms:** a single number turns into a `float`, two to four numbers into `vec2`…`vec4`, and a string is read as a CSS
  color and arrives as a `vec3` with no alpha. Colors come from the palette (`'var(--lake)'` or a `W.tones()` value), not
  typed into the GLSL, so recoloring by hand reaches the shader; every name used must exist in `base.css` or `W.tones`.
  Time and camera values go in as numbers.
- **A painted layer** (a canvas, for example from `W.layer`, or an image from `kit.assets.image`) is bound to a `uniform
  sampler2D` and sampled with `texture(name, uv)`, upright and stretched over the whole frame. Paint it once in `init`,
  at film size, under its own name, with `f` set to `{ W: kit.W, H: kit.H, pw: kit.W, ph: kit.H, px: 1, T: 0 }`, and mark
  it `.still = true` so that it isn't sent to the GPU again on each frame; it is one of paint.md's eight layers. Its
  colors come in un-premultiplied: use `vec4(p.rgb * p.a, p.a)` except where the layer is opaque at that spot. Eight pictures
  per shader at most.
- **Noise.** Open the GLSL with a single `FX.tnoise(seed)`, the seed a whole number of your choosing, nine digits at
  most. That gives you `tnoise(vec2 or vec3)`, which is smooth, and `thash`, one value per cell, both between 0 and 1 and
  identical on every machine. Build all noise from these, not from `fract(sin(…))`.
  To line up painted details with a shader, use `const field = FX.tnoiseJS(seed)` in JavaScript. Pass the
  same coordinates to `field.tnoise(x, y, z)` or `field.thash(x, y, z)`. Omit `z` for a 2D field.
- **When the GLSL fails to compile,** the scene shows only its name card, and stills taken on a machine without WebGL
  won't reveal it (look.md), so proofread it before sending. Leave out `#version`, `gl_FragColor` and `texture2D`, and
  don't declare your own `uv`, `px`, `R` or `o`. Every float literal needs its point (`2.`). `smoothstep`'s first edge
  must be lower than its second (for a falling edge, `1. - smoothstep(a, b, x)`). JavaScript values go in as uniforms,
  never spliced in with `${…}`. Don't name anything `in`, `out`, `input`, `output`, `dot`, `step`, `smooth`, `flat`,
  `sample`, `filter`, `patch`, `half`, `short`, `long`, `active`, `fixed`, `union`, `cast`, or any other GLSL built-in
  or C++ keyword.
- **Around a thing:** read where it is and how big from `W.spot` and draw relative to that with `px`, leaving the thing
  itself fully painted. On a slow machine the shader stays where it was first drawn, so in that scene keep the camera
  and the thing close to still, the thing standing upright, the light soft and close to its own colors, and skip the step while the
  thing is off screen.
- **No WebGL** (disabled or unsupported): the step paints nothing and `FX.flat` is set. Just then, paint a
  simple substitute for the matter next to it (the `…Flat` functions above). For a ground the substitute is the
  backdrop's flat color, so make that the ground's first color.
- **Sharing:** put a place's shader text on `W`, inside that place's shared module (finalize.md §2), and vary it between
  scenes through its uniforms alone: each distinct text is compiled while the film loads.

### Reusing a shader result

For a texture to draw with `drawImage`, create `this.renderTile = FX.shader(w, h, glsl)` in `init` when
`!FX.flat`. Each call to `this.renderTile({time: t})` updates the same canvas. Omitted uniforms retain
their values, so pass every changing input on each frame. For two independent pictures, create two renderers.

For a lookup table, define `const lookup = FX.table([width, height], body)` once. The body writes `o`
at each `uv`. Pass `lookup({gain: 0.6})` to a `sampler2D` uniform if the body declares `uniform float gain`.
With `[width, height, depth]`, use `uvw` in the table body and read the result through a `sampler3D`.

## Limits

- **Calm and safe.** Nothing flashes, or jumps between dark and light, over three times in a second. Lightning
  strikes once; a band or stripe passes a given point no more often than every two beats. Words on top of a shader keep
  4.5:1 contrast as drawn: the words, their logo and a painted product rest on calm ground, inside one box a line taller
  and wider than the words (`calm` above).
- **Nothing that reads as a target or a symbol, unless they ask for that pattern.** No concentric rings, spirals,
  crosshairs, bullseyes or bursts of rays, above all around a person, a badge or the product. No camouflage (little
  patches in three shades of any hue), no loud ground made of blobs in red or brown (lava or a pour counts as matter, not ground),
  and no straight bands someone could take for a flag. Everything on motion.md's never-draw list applies to shaders as
  well, whatever the request.
- **Cost.** The shader runs for every pixel on every frame, and an expensive one makes the player render the whole
  scene at a lower resolution. Begin with four octaves, loops of around eight, and at most two shader steps per scene;
  go beyond that only when the result is clearly better (clouds, water), and never ray-march a volume.
- **The first frame has to hold up on its own.** A slow machine may freeze the shader, often on the scene's opening
  frame, while the rest keeps playing: that frame must already look right, and nothing the story depends on may move
  only inside the shader.
- **Export** obeys paint.md's Cost: animate inside the shader through its uniforms, never by fading, rotating or
  clipping the canvas.
