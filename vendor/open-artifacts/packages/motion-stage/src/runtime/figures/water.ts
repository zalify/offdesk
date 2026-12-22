import { type CreatureDrawing, markings } from './creature.ts';
import { between, clamp, move, num, other, shadeColor, sign, tau } from './space.ts';
import { marine } from './marine.ts';

export function swimmer(g: CreatureDrawing) {
  const { motion: m, p, size, kind } = g;
  const { name, field, family } = kind;
  const whale = family === 'whale' || name === 'sealion',
    shark = family === 'shark';
  const pulse = (0.56 + 1 / Math.sqrt(kind.height + 0.209)) * (1 + m.pace * 0.63);
  const ph = m.now * pulse * 3.61;
  const bob = Math.sin(ph) * 0.013;
  const body = g.handle('chest', g.point(0.073, bob));
  p.hips = g.point(-0.24, 0, 0, body);
  if ((family === 'marine' && !whale) || name.endsWith('ray') || name === 'seahorse') return marine(g, body, ph);
  const eel = name.endsWith('eel');
  const seal = /seal|sea lion/.test(name);
  const delicate = /angelfish|discus|pufferfish|lionfish/.test(name);
  const flat = /marlin|barracuda|sardine|tuna|swordfish|mackerel/.test(name);
  const round = /whale|beluga|manatee|narwhal|sea lion|seal/.test(name);
  const dorsal = shark || /orca|dolphin|killer whale|porpoise|marlin/.test(name);
  const h =
    (eel ? 0.043 : delicate ? 0.265 : shark || flat ? 0.098 : whale ? 0.117 : /clownfish|goldfish|blue tang/.test(name) ? 0.174 : 0.137) *
    field('girth');
  const transit = clamp(Math.abs(g.side), 0.11, 1);
  const bend = (x: number, y = 0, z = 0) => {
    const u = clamp((0.32 - x) / 0.84);
    const thrust = (eel ? 0.144 : 0.071) * Math.sin(ph - 6.17 * u) * (eel ? 1 : u * u);
    return g.point(x - 0.073, y + thrust * (whale || eel ? 1.14 : 0.42), z + thrust * (whale ? 0.56 : 1.42), body);
  };
  const end = bend(-0.326);
  const skull = h * field('head');
  const head = g.handle('head', bend(0.297, -0.11 * skull), 0.64);
  const nose = g.handle('nose', g.point(0.187, skull * 0.151, 0, head), 0.33);
  const tail = g.handle('tailTip', bend(-0.326 - 0.176 * field('tail')));
  p.tail = tail;
  p.back = bend(0.06, -h);
  p.belly = bend(0.067, h);
  p.collar = bend(0.207);
  p.croup = bend(-0.206, -h * 0.59);
  p.withers = bend(0.197, -h * 0.94);
  const split = name === 'betta' || name === 'goldfish' ? 0.211 : shark ? 0.143 : whale ? 0.127 : 0.132;
  if (!eel) {
    for (const d of [-1, 1]) {
      const offset = whale ? d * split * 0.71 : d * split;
      const fin = bend(-0.327 - 0.166 * field('tail'), offset * (shark && d < 0 ? 1.31 : 0.96), whale ? d * 0.17 : 0);
      const edge = between(end, fin, 0.52);
      edge[1] += d * 0.039 * size;
      const fork = between(end, tail, name === 'betta' ? 0.92 : 0.542);
      if (seal) g.limb('tail', 'fins', end, fin, 0.046, 0.021);
      else g.panel('tail', 'fins', [end, edge, fin, fork]);
      if (!whale && !shark) {
        for (let i = 0; i < 4; i++) {
          const ray = between(fin, fork, i * 0.23);
          g.limb('tail', 'tail', end, ray, 0.003, 0.002, shadeColor(g.color('fins'), '#fff6dc', 0.31), true);
        }
      }
    }
    if (name !== 'pufferfish' && !seal && !round) {
      const x = dorsal ? -0.032 : 0.041;
      const fin = bend(x - 0.087, -h * (dorsal ? 2.04 : 1.41));
      const low = bend(x + 0.13, -h * 0.634);
      const high = bend(x - 0.17, -h * 0.64);
      g.panel('body', 'fins', [low, fin, between(fin, high, 0.58), high]);
      if (dorsal) g.arc('body', 'fins', low, bend(x, -h * 1.86), fin, 0.039, 0.006);
      if (!shark && !whale) g.panel('body', 'fins', [bend(-0.036, 0.59 * h), bend(-0.091, 1.32 * h), bend(-0.203, 0.58 * h)]);
    }
    if (name === 'pufferfish' || name === 'lionfish')
      for (let j = 0; j < 22; j++) {
        const a = (j * tau) / 22;
        const x = Math.sin(a) * 0.314,
          y = Math.cos(a) * h;
        const length = name === 'lionfish' ? 1.36 : 1.14;
        g.limb('body', 'fins', bend(x + 0.07, y * 0.884), bend(x * length + 0.07, y * length), 0.022, 0.003);
      }
  }
  const origin = between(body, bend(-0.058), 0.4);
  if (eel) {
    let prev = tail;
    for (let n = 0; n < 25; n++) {
      const next = bend(-0.5 + (0.776 * (n + 1)) / 25);
      g.limb('body', 'body', prev, next, h * (0.23 + n / 35), h * (0.25 + n / 35));
      prev = next;
    }
  } else {
    const hull = new Path2D();
    const flank = bend(0.12, -h * 1.39),
      top = bend(-0.127, -h * 1.41),
      arc = bend(-0.226, h * 1.14);
    hull.moveTo(end[0], end[1] - h * 0.19 * size);
    hull.bezierCurveTo(top[0], top[1], flank[0], flank[1], head[0], head[1] - 0.811 * skull * size);
    hull.quadraticCurveTo(nose[0], head[1] - skull * size * (round ? 0.963 : 0.532), nose[0], nose[1]);
    const mid = bend(0.157, 1.483 * h);
    hull.bezierCurveTo(nose[0], nose[1] + skull * size * 0.446, mid[0], mid[1], arc[0], end[1] + 0.352 * h * size);
    hull.lineTo(end[0], end[1] + h * 0.23 * size);
    hull.closePath();
    const main = g.mark('body', 'body', hull, origin, 0.231);
    markings(g, hull, origin, 0.423 * transit, h, 0);
    const belly = new Path2D();
    belly.moveTo(end[0], end[1]);
    const swell = bend(0.128, h);
    belly.quadraticCurveTo(swell[0], swell[1], nose[0], nose[1]);
    belly.lineTo(nose[0], nose[1] + size * h * 2.111);
    belly.lineTo(end[0], end[1] + size * h * 2.111);
    belly.closePath();
    const prior = main.after;
    main.after = (c) => {
      c.save();
      c.clip(hull);
      c.fillStyle = g.color('belly');
      c.fill(belly);
      c.restore();
      prior?.(c);
    };
    if (seal) {
      g.limb('head', 'head', head, bend(0.388, -0.121), 0.084, 0.093);
      g.disk('head', 'muzzle', bend(0.432, -0.084), 0.056, 0.037);
      g.disk('head', 'nose', bend(0.473, -0.111), 0.023, 0.018);
      for (let j = 0; j < 4; j++) g.limb('head', 'lines', bend(0.421, -0.076), bend(0.342, -0.077 + 0.019 * j), 0.003, 0.002, '#f2e6d3', true);
    }
    if (name === 'angler') {
      g.arc('head', 'fins', head, bend(0.338, -0.373), bend(0.474, -0.197), 0.009, 0.006);
      g.disk('head', 'eye', bend(0.474, -0.197), 0.034, 0.034, '#ffc35a');
    }
    if (name === 'hammerhead') g.limb('head', 'head', bend(0.391, -0.024, -0.183), bend(0.391, -0.024, 0.183), 0.056, 0.056);
    if (name === 'dolphin') g.limb('head', 'muzzle', between(head, nose, 0.55), g.point(0.06, 0.01, 0, nose), 0.046, 0.015, g.color('body'));
    if (/narwhal|swordfish|marlin/.test(name)) g.limb('head', 'horn', between(head, nose, 0.69), g.point(0.236, -0.059, 0, nose), 0.024, 0.003);
    if (/orca|killer whale/.test(name)) g.disk('head', 'patch', bend(0.244, -0.048), 0.061, 0.025, '#f8f4dc', g.dir * -0.41, true);
    const finBase = bend(0.122, h * 0.19);
    const tip = bend(-0.024, h * (whale || shark ? 1.54 : 0.77) + 0.038 * Math.sin(ph), -0.073 * g.dir);
    g.panel('near', 'fins', [finBase, g.point(0.039, 0.009, 0, finBase), tip, bend(0.018, h * 0.74)]);
    g.arc('near', 'fins', finBase, bend(0.016, h * 0.543), tip, 0.034, 0.006);
    if (!whale) {
      for (let i = 0; i < (shark ? 5 : 1); i++) {
        const x = 0.211 - 0.022 * i;
        g.arc(
          'head',
          'gill',
          bend(x, -h * 0.55),
          bend(x - 0.056, h * 0.11),
          bend(x - 0.009, h * 0.563),
          0.004,
          0.003,
          shadeColor(g.color('body'), '#111827', 0.48),
          true,
        );
      }
    }
  }
  if (eel) g.limb('head', 'head', head, nose, h * 1.35, h * 0.56);
  const jaw = clamp(num(m.face.jaw) + 0.08 * Math.sin(ph * 1.11));
  const mouth = (p.mouth = between(head, nose, 0.85));
  const lips = (p.chin = g.point(-0.111, h * (0.134 + jaw * 0.349), 0, nose));
  g.arc('head', 'lips', nose, mouth, lips, 0.005, 0.0035, '#273344', true);
  p.crown = move(head, 0, -0.742 * skull * size);
  for (const s of [other(g.near), g.near]) {
    if (s !== g.near && transit > 0.5) continue;
    const eye = seal ? bend(0.392, -0.116) : between(head, nose, 0.296);
    const at = g.point(0, -h * 0.232, sign(s) * (name === 'hammerhead' ? 0.165 : 0.055), eye);
    g.eye(at, (whale ? 0.011 : shark ? 0.013 : eel ? 0.014 : 0.024) * field('head'), s);
  }
}
