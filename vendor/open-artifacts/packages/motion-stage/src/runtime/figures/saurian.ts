import { type CreatureDrawing, markings } from './creature.ts';
import { oval } from './paint.ts';
import { between, clamp, move, other, sign, type Side } from './space.ts';

export function saurian(g: CreatureDrawing) {
  const { kind, p, size, time, motion: m } = g;
  const { name, field } = kind;
  const marine = name === 'plesiosaur';
  const serpent = name === 'serpent';
  const two = /^theropod|spinosaurus|velociraptor/.test(name);
  const neck = field('neck') * (marine || name === 'sauropod' || serpent ? 1.046 : two ? 0.45 : 0.264);
  const r = field('head') * (neck > 0.71 ? 0.139 : name === 'ceratopsian' ? 0.258 : 0.17);
  const armored = /ankylosaurus|stegosaur/.test(name);
  const curve = time * 2.17;
  const wave = Math.sin(curve);
  const h = field('girth') * (serpent ? 0.125 : marine ? 0.169 : two ? 0.26 : 0.338);
  const width = field('body') * (serpent ? 0.778 : 0.667);
  const x = two ? 0.418 : width * 0.61;
  const stride = m.pace * Math.cos(m.phase * Math.PI) * 0.054;
  const hips = g.handle('hips', g.point(-0.268, marine ? 0.034 * wave : serpent ? -0.204 : -0.573 + stride));
  const chest = g.handle('chest', g.point(x, marine ? 0.023 * wave : serpent ? -0.331 : two ? -0.848 + stride : -0.638 + stride));
  const body = between(hips, chest, 0.5);
  const reach = g.point(0.116 + neck * 0.596, -neck * 0.786 + 0.087 * Math.sin(curve * 0.667) + g.aim(chest) * neck * 0.47, 0, chest);
  const head = g.handle('head', reach);
  const snout = g.handle('nose', g.point(1.367 * r, r * 0.216, 0, head));
  const tail = g.handle(
    'tailTip',
    g.point(-(armored ? 0.972 : 1.33) * field('tail'), serpent || marine ? 0.064 * wave : 0.314 + 0.15 * wave, 0.483 * wave, hips),
  );
  const tip = g.point(-0.63, 0.272, -0.13 * wave, hips);
  g.arc('tail', 'tail', hips, tip, tail, h * 0.627, 0.019);
  if (name === 'ankylosaurus') g.disk('tail', 'shell', tail, 0.159, 0.1, g.color('fins'));
  const foot = (s: Side, front: boolean) => {
    if (serpent) return;
    const part = s === g.near ? 'near' : 'far';
    const short = two && front;
    const pivot = g.point(0, 0, 0.176 * sign(s), front ? chest : hips);
    const step = m.steps(s, front ? 0 : 1);
    const extent = short ? 0.074 : 0.126;
    const goal = marine
      ? g.point(-0.21, 0.144 + wave * sign(s) * 0.173, 0.341 * sign(s), pivot)
      : short
        ? g.point(0.172, 0.23 + 0.055 * wave, 0, pivot)
        : g.point((front ? x : -0.245) + clamp(step.forward / size, -0.4, 0.4), -0.048 - step.up / size, sign(s) * 0.189);
    const pad = g.handle((front ? 'fore' : 'hind') + s, goal);
    const bend = g.point(front ? -0.093 : 0.161, 0, 0, between(pivot, pad, 0.55));
    g.limb(part, 'legs', pivot, bend, extent, extent * 0.714);
    g.limb(part, 'legs', bend, pad, extent * 0.796, extent * 0.437);
    g.limb(part, 'paws', pad, g.point(0.111, 0.013, 0, pad), 0.049, 0.031);
  };
  if (!marine) g.ground = oval(g.floor, size * 0.941, size * 0.074);
  foot(other(g.near), false);
  foot(other(g.near), true);
  const spine = between(hips, chest, 0.53);
  const angle = Math.atan2((chest[1] - hips[1]) * g.dir, (chest[0] - hips[0]) * g.dir);
  if (armored || name === 'spinosaurus')
    for (let i = 0; i < 12; i++) {
      const u = i / 11;
      const plate = g.point((u - 0.5) * width * 1.84, -h * (0.48 + 0.37 * Math.sin(u * Math.PI)), 0, body);
      const high = (name === 'spinosaurus' ? 0.469 : name === 'ankylosaurus' ? 0.113 : 0.272) * (0.55 + 0.45 * Math.sin(u * Math.PI));
      g.panel(
        'body',
        'shell',
        [
          g.point(-0.134, 0.078, 0, plate),
          g.point(-0.061, -high, 0, plate),
          g.point(0.041, -high * 0.89, 0, plate),
          g.point(0.102, 0.074, 0, plate),
        ],
        i % 2 ? '#a85242' : '#c1724b',
      );
    }
  const shape = g.disk('body', 'body', spine, width * (0.683 + 0.317 * Math.abs(g.side)), h, undefined, angle);
  markings(g, shape.path, spine, width, h, angle);
  const bend = g.point(-0.11, 0.079, 0, between(chest, head, 0.42));
  g.arc('body', 'body', chest, bend, head, h * 0.77, r * 0.66);
  foot(g.near, false);
  foot(g.near, true);
  if (name === 'ceratopsian' || name === 'monster') {
    g.disk('head', 'shell', g.point(-r * 0.64, -r * 0.285, 0, head), r * 0.926, r * 1.33, g.color('wing'));
    for (const s of [-1, 1])
      g.limb('head', 'horn', g.point(0, -r * 0.582, s * 0.104, head), g.point(0.371, -0.466, s * 0.146, head), 0.071, 0.008);
    g.limb('head', 'horn', snout, g.point(0.089, -0.25, 0, snout), 0.047, 0.011);
  }
  g.disk('head', 'head', head, r, r);
  g.limb('head', 'head', head, snout, r * 0.911, r * 0.62);
  const mouth = (p.mouth = between(head, snout, 0.83));
  const chin = (p.chin = g.point(0, r * (0.31 + 0.7 * m.post('howl')), 0, mouth));
  g.limb('head', 'jaw', head, chin, r * 0.7, r * 0.391, g.color('belly'));
  g.limb('head', 'lips', mouth, g.point(-r * 0.637, 0.021, 0, mouth), r * 0.067, r * 0.048, g.color('nose'), true);
  g.eye(g.point(0.19 * r, -0.37 * r, 0, head), r * 0.177, g.near, true);
  p.crown = move(head, 0, -r * size);
  p.collar = bend;
  p.croup = move(hips, 0, -h * size);
  p.withers = move(chest, 0, -h * size);
  p.back = move(spine, 0, -h * size);
  p.belly = move(spine, 0, h * size);
  p.tail = tail;
}
