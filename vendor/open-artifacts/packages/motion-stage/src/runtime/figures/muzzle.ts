import { type CreatureDrawing } from './creature.ts';
import { between, clamp, list, move, num, orient, other, rad, sign, type V, type Side } from './space.ts';

export function muzzle(g: CreatureDrawing, head: V, radius: number, pitch: number): void {
  const { name, family, field } = g.kind;
  const { motion: m, size, p } = g;
  const cat = family === 'cat',
    horse = family === 'horse',
    hoofed = horse || family === 'deer';
  const canine = family === 'dog',
    elephant = /elephant|mammoth/.test(name),
    pig = /pig|boar|hippo/.test(name);
  const bunny = /hare|rabbit|bunny/.test(name),
    tiny = /mouse|hamster|rat|squirrel/.test(name);
  const round = tiny || family === 'bear' || family === 'heavy' || /lion|leopard|cheetah|tiger|jaguar|cougar/.test(name);
  const pug = /pug|bulldog|persian/.test(name);
  const look = m.opts.look;
  const turn = look === 'us' ? 0 : look === 'back' ? m.facing + 150 : Array.isArray(look) ? Math.sign(num(look[0]) - head[0]) * 65 : m.facing;
  const swivel = turn + (g.front < -0.9 && look === 'back' ? -30 : 0);
  const lean = Math.sin(swivel * rad),
    across = Math.cos(swivel * rad);
  const tilt = num(m.face.tilt) * rad;
  const r = radius * field('head') * (1 + 0.28 * field('plush', 0));
  const a = pitch + g.aim(head) * 0.68;
  const local = (forward: number, down: number, z = 0, at = head): V => {
    const along = forward * Math.cos(a) - down * Math.sin(a);
    const vertical = forward * Math.sin(a) + down * Math.cos(a);
    const q = orient(at, swivel, z * r * size, vertical * r * size, along * r * size);
    const dx = q[0] - at[0],
      dy = q[1] - at[1];
    return move(at, dx * Math.cos(tilt) - dy * Math.sin(tilt), dx * Math.sin(tilt) + dy * Math.cos(tilt), q[2] - at[2]);
  };
  const angle = tilt + lean * a;
  const length = (horse ? 2.15 : hoofed ? 1.7 : pug || cat || bunny || elephant ? 0.95 : canine ? 1.85 : tiny ? 1.36 : 1.53) * field('muzzle');
  const near: Side = lean > 0 ? 'R' : 'L';
  const ear = (side: Side) => {
    const h = sign(side);
    const activation = list(m.face.ears);
    const turn = clamp(num(activation[h < 0 ? 1 : 0], num(activation[0])), -1, 1);
    const droop = clamp(
      field(
        'droop',
        /basset|beagle|spaniel|hound|retriever|labrador|poodle|puppy/.test(name) ? 0.99 : elephant ? 0.73 : canine && name === 'dog' ? 0.61 : 0,
      ) +
        turn * 0.67 -
        0.39 * m.post('alert'),
    );
    const twitch = 0.06 * Math.sin(g.time * 4.9 + h * 2) + 0.055 * Math.sin(g.time * 1.4);
    const extent = field('ears') * (elephant ? 1.28 : bunny ? 2.01 : /donkey|mule|desert fox/.test(name) ? 1.34 : round ? 0.61 : 0.91);
    const root = local(-0.42, -0.58, h * 0.61);
    const tip = (p['earTip' + side] = local(
      -extent * (0.32 + turn * 0.4 + droop * 0.41 + twitch),
      extent * (droop * 2.42 - 1 + twitch),
      extent * h * (0.28 + droop * 0.16 + twitch),
      root,
    ));
    if (extent < 0.01) return;
    if (elephant || round || droop > 0.49 || bunny) {
      const width = elephant ? 0.9 : tiny ? 0.52 : bunny ? 0.246 : droop > 0.4 ? 0.44 : 0.35;
      g.limb('head', 'ear', root, between(root, tip, 0.8), r * width * 0.74, r * width);
      if ((round && !elephant) || bunny)
        g.limb('head', 'inside', root, between(root, tip, 0.78), r * width * 0.25, r * width * 0.58, undefined, true);
    } else {
      const left = local(-0.5, -0.19, -0.24 * h, root),
        right = local(0.48, 0.23, 0.34 * h, root);
      g.panel('head', 'ear', [left, tip, right, local(0, 0.4, 0, root)]);
      g.panel('head', 'inside', [between(left, root, 0.44), between(tip, root, 0.26), between(right, root, 0.47)], undefined, true);
    }
  };
  const crown = (p.crown = local(-0.08, -1));
  const horns = field('horns', /goat|cow|ox|bison|bull|ram|buffalo|antelope|gazelle|impala|ibex|giraffe/.test(name) ? 1 : 0);
  const antlers = field('antlers', /stag|moose|reindeer|elk/.test(name) ? 1 : 0);
  const hornsOn = (side: Side) => {
    const h = sign(side);
    const root = local(-0.16, -0.77, h * 0.57);
    if (antlers) {
      const up = antlers * 1.86;
      const end = local(-up * 0.6, -up, h * up * 0.5, root);
      g.arc('head', 'horn', root, local(-up, -up * 0.52, h * up * 0.64, root), end, 0.131 * r, 0.042 * r);
      for (let j = 1; j < 4; ++j) {
        const fork = between(root, end, j * 0.235);
        g.arc(
          'head',
          'horn',
          fork,
          local(0.35, -0.2, h * 0.08, fork),
          local(0.42, -up * (0.37 + j * 0.04), h * 0.17, fork),
          0.077 * r,
          0.016 * r,
        );
      }
    }
    if (name === 'ram') {
      const mid = local(-0.58, 0.52, 0, root);
      g.arc('head', 'horn', root, local(-0.76, -0.56, 0, root), mid, 0.19 * r, 0.14 * r);
      g.arc('head', 'horn', mid, local(0.73, 0.21, 0, mid), local(0.42, -0.35, 0, mid), 0.14 * r, 0.05 * r);
    } else if (horns) {
      const tall = /ibex|gazelle|impala|antelope/.test(name) ? 1.68 : name === 'giraffe' ? 0.59 : 0.76;
      const tip = local(-0.42, -tall * horns, h * (name === 'giraffe' ? 0.09 : 0.6), root);
      g.arc('head', 'horn', root, local(-0.32, -0.28, h * 0.44, root), tip, 0.175 * r, 0.036 * r, '#b08a61');
      if (name === 'giraffe') g.disk('head', 'mane', tip, 0.156 * r);
    }
  };
  ear(other(near));
  hornsOn(other(near));
  const nose = g.handle('nose', local(length, pig ? 0.25 : elephant ? 0.51 : 0.29), Math.max(0.38, r * 2.05));
  const base = between(head, nose, 0.64);
  const jaw = clamp(num(m.face.jaw) + m.post('howl') * 0.79 + Math.max(m.post('eat'), m.post('graze')) * 0.24 * (1 + Math.sin(g.time * 11)));
  const lips = clamp(num(m.face.lips));
  p.mouth = local(-0.15, 0.3, 0, nose);
  p.chin = local(-0.25, 0.46 + jaw * 0.61, 0, nose);
  const sizeSnout = (horse ? 0.54 : pig ? 0.63 : cat ? 0.33 : 0.45) * r;
  if (jaw > 0.045 || lips > 0.14) {
    g.limb('head', 'jaw', local(0.32, 0.42), p.chin, sizeSnout * 0.89, sizeSnout * 0.47, g.color('jaw', g.color('muzzle')));
    g.limb(
      'head',
      'lips',
      local(0.54, 0.37),
      local(-0.11, 0.28 + jaw * 0.27, 0, nose),
      r * (0.1 + jaw * 0.17),
      r * (0.058 + jaw * 0.28),
      '#432635',
      true,
    );
    if (lips)
      g.panel(
        'head',
        'teeth',
        [local(-0.37, 0.13, 0, nose), local(-0.28, 0.42 + jaw * 0.22, 0, nose), local(-0.11, 0.14, 0, nose)],
        '#fdf1d2',
        true,
      );
    const tongue = clamp(num(m.face.tongue));
    if (tongue)
      g.arc('head', 'tongue', p.mouth, local(0.39, 0.22, 0, nose), local(0.12, 0.38 + 1.02 * tongue, 0, nose), r * 0.16, r * 0.15, '#d96574');
  }
  const width = r * field('skull') * (cat || round ? 1.04 : 1.086);
  g.disk('head', 'head', head, width, r, undefined, angle);
  if (g.kind.palette.cap) g.disk('head', 'cap', local(-0.2, -0.58), width * 0.86, r * 0.37, undefined, angle, true);
  if (across > -0.68 && !elephant) {
    g.limb('head', 'muzzle', base, between(base, nose, 0.76), sizeSnout * 1.28, sizeSnout);
    if (cat) {
      for (const h of [-1, 1])
        for (let k = 0; k < 3; k++) {
          const root = local(0, 0.29 + k * 0.115, 0.28 * h, nose);
          g.arc(
            'head',
            'whiskers',
            root,
            local(0.25, -0.12, h * 0.71, root),
            local(0.23, -0.23 + 0.22 * k, h * 1.35, root),
            0.014 * r,
            0.004 * r,
            '#433638',
            true,
          );
        }
    }
    const nr = (cat ? 0.16 : horse ? 0.135 : pig ? 0.4 : canine ? 0.28 : 0.2) * r;
    g.disk('head', 'nose', nose, nr, nr * 0.76, pig ? '#ba736d' : undefined, angle, true);
    if (pig) for (const h of [-1, 1]) g.disk('head', 'nostril', local(0.045, 0, 0.19 * h, nose), 0.081 * r, 0.113 * r, '#6f3c40', angle, true);
  }
  if (g.kind.palette.blaze) g.limb('head', 'blaze', local(0.71, -0.64), base, r * 0.13, r * 0.24, undefined, true);
  if (elephant) {
    const end = g.handle(
      'trunkTip',
      g.point(0.29 + 0.093 * Math.sin(g.time * 2.2), Math.max(0.12, (m.y - nose[1]) / size - 0.18), 0, nose),
      1.06,
    );
    const low = move(end, -g.dir * 0.19 * size, 0.13 * size);
    const turn = between(low, nose, 0.09);
    g.arc('head', 'head', nose, move(nose, -g.dir * 0.085 * size, (end[1] - nose[1]) * 0.65), turn, r * 0.51, r * 0.262);
    g.arc('head', 'head', turn, low, end, r * 0.26, r * 0.19);
  }
  const tusks = field('tusks', /walrus|mammoth/.test(name) ? 1.4 : /elephant|boar/.test(name) ? 0.73 : 0);
  if (tusks > 0)
    for (const h of [-1, 1]) {
      const base = local(0.83, 0.41, h * 0.45);
      g.arc(
        'head',
        'horn',
        base,
        local(0.62, 1, h * 0.13, base),
        local(1.55 * tusks, name === 'walrus' ? 1.5 : 0.36, h * 0.35, base),
        r * 0.16,
        r * 0.022,
      );
    }
  if (/rhino|unicorn/.test(name)) {
    const base = name === 'unicorn' ? crown : local(-0.23, -0.32, 0, nose);
    g.limb('head', 'horn', base, local(0.44, -1.26, 0, base), r * 0.22, r * 0.011);
  }
  if (across > -0.81)
    for (const side of [other(near), near]) {
      if (side !== near && Math.abs(lean) > 0.53) continue;
      const h = sign(side);
      const eye = local(0.55, -0.18, h * 0.54);
      if (g.kind.palette.patch && (g.kind.name === 'panda' || side === 'R'))
        g.disk('head', 'patch', eye, r * 0.38, r * 0.46, undefined, h * -0.46, true);
      if (g.kind.palette.mask) g.disk('head', 'mask', eye, r * 0.36, r * 0.27, undefined, h * -0.4, true);
      g.eye(eye, r * (g.kind.pictureBook ? 0.197 : cat ? 0.186 : tiny ? 0.178 : hoofed ? 0.158 : 0.143), side, cat);
      const brow = num(m.face.brow);
      if (brow || g.kind.palette.brows)
        g.limb(
          'head',
          'brows',
          local(-0.16, -0.28 - brow * 0.09, 0, eye),
          local(0.15, -0.31 + brow * 0.12, 0, eye),
          r * 0.046,
          r * 0.038,
          g.color('brows', g.color('mane')),
          true,
        );
    }
  ear(near);
  hornsOn(near);
}
