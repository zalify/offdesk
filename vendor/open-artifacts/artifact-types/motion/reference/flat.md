# A flat look

Read this when the look they asked for or picked is flat, vector, graphic or geometric illustration, or when their
brand is flat and allows you to draw. It stands in for the kit, lens treatment, lighting and finish in paint.md, while paint.md's plan, runner,
sets and Layers rows stay in force. A clean, minimal or diagrammatic look is a different thing and doesn't use this
page. On brand, this page overrides the flat lines in motion.md and design-systems.md, but anything their book forbids
in so many words (shading, shadows) remains forbidden.

**Flat rules out blending, not effort.** No gradient, blur, glow, grain or vignette. Anything else a skilled
illustrator would do still happens, in shapes with hard edges. What to avoid is clip art: rounded boxes and circles in a
line, one color apiece, seen straight on against a bare wall.

- **Light becomes shapes.** The whole film has a single light direction. Each thing carries three tones: its own color,
  a darker side, and a bright edge or glint. It casts a hard shadow onto whatever it stands on and onto the wall behind.
  A lamp, a window or a flame recolors what it lands on in lighter, warmer tones of the surface's own color, shaped like
  the light makes (a pool, a slanted patch), never as a translucent cone or beam laid over the picture. Shadows use a
  palette color, never grey.
- **Things are solid.** The camera sits at the eye height of someone standing, rooms face it head on, and verticals stay
  vertical: a pot's open top is an ellipse, a counter shows a deep top with objects at its front and back, a van
  or a machine shows an end as well as a side. The floor is a surface we look across, taking a third of a wide shot, with
  things placed near and far on it, never a band along the bottom. Seams, stripes and labels bend around the form.
- **Draw what is really there.** Before drawing a thing, list its parts the way its user would (a lid's knob
  and rim, the bracket and rivets of a handle, feet, vents, a cable), then draw the parts that make it recognisable,
  overlapping where they meet. Manufactured objects (machines, vehicles, boxes, furniture) have straight edges, true
  proportions and sharp or slightly rounded corners (`W.edge`, `W.block`, `W.round`), because `FX.curve` would make them
  droop. Grown and soft things (plants, fabric, food, animals) are curved. No thing is ever a single box or circle: if it
  could be mistaken for an icon, it isn't done.
- **Depth is built from planes.** Four or five of them, each clearly lighter or darker than the next: the far distance,
  the wall, the middle, the subject, and sometimes something close to the lens that is still recognisable. Things
  overlap; nothing stands in a row with gaps between.
- **A specific place.** Roughly a dozen things in a wide shot, grouped, with quiet space between groups, all quieter
  than the subject. Each one is resting on, hanging from or sitting in something, and someone new to it could name it; drop anything
  else. Surfaces carry a pattern (tiles, boards, weave, brick) in a tone near their own, in patches fading out into
  plain wall.
- **Color in large areas.** Plan every shot first as three or four big shapes of light and dark. Walls, floors and large
  things use different palette colors, light ones included, and the dominant color changes from place to place: a thing
  the same hue as its wall vanishes, and a film that keeps to one dark hue is dull. The subject has the strongest contrast.
- **Composition.** The subject is big, off center, often cut by the frame. Build diagonals out of light and shadow. One
  or two wide shots establish the place; most shots are close, the important thing filling two thirds of the frame's
  height and redrawn with the detail you would see at that distance. Leave a quiet part of the picture (a wall, a shadow,
  a sky) for words, rather than a card or a strip along the bottom.
- **People** follow motion.md, in those three tones, large, overlapping the set, casting the same hard shadow, and at
  the same scale as the furniture next to them. The row in an evolution gag stays one flat color.
- **Fire, steam, water, smoke and leaves** are stacked shapes in three tones whose outlines keep shifting.

At the look (look.md), take a single full-size still of the widest shot. List every thing that is one plain shape,
floats, or can't be identified, and fix or remove the worst of them.

## A kit

Study how it is built, don't copy its object, and adapt it to the film's style. `base.css` defines `--ink` (the
palette's darkest color), `--glow` (its lightest) and every other color name a draw uses. `W.block` measures in the set's
film pixels.

```js
// modules/shared-1-kit.js
window.W ||= {};
W.L = { x: -.8, y: -.6 };   // the direction toward the light, one for the whole film
W.VP = [kit.W / 2, kit.H * .35];   // the horizon: a top under this line is visible
W.tone = (hex) => ({
  base: hex,
  light: FX.mixHex(hex, W.col('glow'), .3),
  shade: FX.mixHex(hex, W.col('ink'), .28),
  deep: FX.mixHex(hex, W.col('ink'), .55),
});
W.poly = (pts) => { const p = new Path2D(); pts.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y))); p.closePath(); return p; };
// Straight sides with eased corners; a third number on a point sets that corner's radius.
W.edge = (pts, r = 10) => {
  const p = new Path2D(), last = pts[pts.length - 1];
  p.moveTo((pts[0][0] + last[0]) / 2, (pts[0][1] + last[1]) / 2);
  pts.forEach(([x, y, k], i) => { const [nx, ny] = pts[(i + 1) % pts.length]; p.arcTo(x, y, nx, ny, k ?? r); });
  p.closePath();
  return p;
};
// One outline in three hard tones: the shade side runs `depth` px in from the side away from the light.
W.flat = (c, path, hex, depth = 30) => {
  const t = W.tone(hex);
  const band = (d, fill) => {
    const m = new Path2D();
    m.rect(-4000, -4000, 8000, 8000);
    m.addPath(path, new DOMMatrix().translate(W.L.x * d, W.L.y * d));
    c.fillStyle = fill;
    c.fill(m, 'evenodd');
  };
  c.fillStyle = t.base;
  c.fill(path);
  c.save(); c.clip(path); band(depth, t.shade); band(-depth / 5, t.light); c.restore();
};
// A box seen from eye level: its front, plus the top and the side that face us. k: 0 to 1, how far its edges run toward W.VP.
W.block = (c, x, y, w, h, k, hex) => {
  const t = W.tone(hex), toward = ([px, py]) => [px + (W.VP[0] - px) * k, py + (W.VP[1] - py) * k];
  const leftOfEye = x + w < W.VP[0], sideX = leftOfEye ? x + w : x;
  if (leftOfEye || x > W.VP[0]) {
    const lit = leftOfEye === W.L.x > 0;
    c.fillStyle = lit ? FX.mixHex(hex, t.light, .5) : t.deep;
    c.fill(W.poly([[sideX, y], toward([sideX, y]), toward([sideX, y + h]), [sideX, y + h]]));
  }
  if (y > W.VP[1]) { c.fillStyle = t.light; c.fill(W.poly([[x, y], toward([x, y]), toward([x + w, y]), [x + w, y]])); }
  c.fillStyle = t.base;
  c.fillRect(x, y, w, h);
};
// A turned thing (pot, cup, lamp, tank) from its profile, [y, radius] from top to bottom; open: how round its ellipses look.
W.round = (c, profile, hex, open = .2) => {
  const t = W.tone(hex), [topY, topR] = profile[0], [footY, footR] = profile[profile.length - 1];
  const rim = Array.from({ length: 9 }, (_, i) => [footR * Math.cos((i / 8) * Math.PI), footY + footR * open * Math.sin((i / 8) * Math.PI)]);
  const side = profile.slice(0, -1);
  const outline = new Path2D();
  FX.curve(outline, [...side.map(([y, r]) => [r, y]), ...rim, ...side.reverse().map(([y, r]) => [-r, y])]);
  outline.closePath();
  W.flat(c, outline, hex, footR * .5);
  c.fillStyle = t.light; c.beginPath(); c.ellipse(0, topY, topR, topR * open, 0, 0, FX.TAU); c.fill();
  c.fillStyle = t.deep; c.beginPath(); c.ellipse(0, topY, topR * .9, topR * open * .9, 0, 0, FX.TAU); c.fill();
  return outline;
};
// A hard shadow on the ground, thrown away from the light.
W.cast = (c, x, y, w, length, groundHex) => {
  c.fillStyle = W.tone(groundHex).shade;
  c.beginPath(); c.ellipse(x, y, w / 2, w * .1, 0, 0, FX.TAU); c.fill();
  const dx = -W.L.x * length, dy = length * .25;
  c.fill(W.poly([[x - w / 2, y], [x + w / 2, y], [x + w / 2 + dx, y + dy], [x - w * .3 + dx, y + dy]]));
};
// A thing's draw: a stovetop kettle, in a 400 by 320 box.
W.kettle = (c, o) => {
  c.globalAlpha *= o.show;
  c.scale(o.w / 400, o.h / 320);
  const t = W.tone(o.color);
  const stroke = (pts, width, color) => { c.lineWidth = width; c.lineCap = 'round'; c.strokeStyle = color; c.beginPath(); FX.curve(c, pts); c.stroke(); };
  W.cast(c, 0, 150, 260, 140, W.col('counter'));
  const spout = new Path2D();
  FX.curve(spout, [[-90, 70], [-150, 20], [-190, -70], [-168, -80], [-120, -10], [-80, 20]], true);
  W.flat(c, spout, o.color, 8);   // the spout, behind the body
  const body = W.round(c, [[-40, 70], [-10, 104], [80, 128], [140, 120]], o.color);
  c.save(); c.clip(body);
  stroke([[-130, 40], [0, 58], [130, 40]], 6, t.deep);   // a seam that follows the form
  c.fillStyle = t.light; c.fill(W.poly([[-70, -6], [-54, 0], [-60, 104], [-78, 98]]));   // one glint
  c.restore();
  W.round(c, [[-62, 22], [-48, 34], [-40, 46]], W.col('ink'), .3);   // the lid's knob and lip
  stroke([[-90, -40], [-60, -130], [60, -130], [92, -40]], 14, t.shade);   // the handle, in front
};
```
