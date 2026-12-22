import { type CreatureDrawing, markings } from './creature.ts';
import { oval } from './paint.ts';
import { between, clamp, mix, move, num, other, shadeColor, sign, type Side } from './space.ts';

export function bird(g: CreatureDrawing) {
  const { name, family, field } = g.kind;
  const { motion: m, size, time, dir, p } = g;
  const owl = /owl|tawny/.test(name);
  const raptor = family === 'raptor';
  const swimmer = /duck|goose|swan|mallard|pelican|puffin|gull/.test(name);
  const penguin = /penguin|rockhopper/.test(name);
  const wader = /egret|stork|crane|heron|flamingo|ibis|sandpiper/.test(name);
  const long = wader || /swan|goose|ostrich|emu|cassowary/.test(name);
  const chicken = /chicken|hen|rooster|turkey/.test(name);
  const game = family === 'running';
  const peacock = name === 'peacock';
  const flight = clamp(
    m.post('fly') + m.post('hover') + m.post('glide') + m.post('land') * 0.52 + (m.move === 'fly' || m.move === 'glide' ? m.pace : 0),
  );
  const peck = clamp(m.post('peck') + m.post('eat') + m.post('drink'));
  const rest = clamp(m.post('rest') + m.post('sleep'));
  const fan = m.post('display');
  const fast = /hummingbird|chickadee|sparrow|wren/.test(name);
  const glide = Math.max(m.post('glide'), m.move === 'glide' ? m.pace : 0);
  const phase = time * (fast ? 33 : raptor ? 6.5 : 12.8);
  const beat = (1 - glide) * Math.sin(phase);
  const bigSea = /albatross|duckling/.test(name);
  const scale = field('girth');
  const w =
    (penguin ? 0.203 : wader ? 0.252 : bigSea ? 0.44 : swimmer ? 0.513 : owl ? 0.262 : game ? 0.39 : fast ? 0.302 : raptor ? 0.392 : 0.371) *
    scale;
  const h = (penguin ? 0.356 : wader ? 0.127 : fast ? 0.181 : raptor ? 0.303 : swimmer ? 0.247 : game ? 0.299 : 0.254) * scale;
  const legs = (wader ? 0.41 : long && !swimmer ? 0.31 : swimmer ? 0.138 : penguin ? 0.093 : 0.21) * field('legs');
  const home = -(legs + h) + rest * 0.11 + peck * 0.038 + 0.014 * Math.sin(time * 2.23) + 0.023 * m.pace * Math.sin(m.phase * Math.PI);
  const body = g.handle('chest', g.point(0, mix(home, beat * 0.046, flight)), 0.8);
  const r =
    (name === 'duckling' || name === 'chick' ? 0.23 : fast ? 0.154 : long ? 0.102 : owl ? 0.273 : penguin ? 0.159 : game ? 0.144 : 0.186) *
    field('head');
  const turn = Math.max(0.03, Math.abs(g.side));
  const wide = w * (0.65 + 0.35 * turn);
  const a = dir * mix(owl || penguin ? -0.77 : swimmer || long ? -0.083 : -0.4, -0.07, flight);
  p.hips = g.point(-w * 0.44, 0, 0, body);
  p.back = move(body, 0, -h * size);
  p.withers = p.back;
  p.croup = g.point(-w * 0.61, -h * 0.36, 0, body);
  p.belly = move(body, 0, h * size);
  const reach = field('neck') * (long ? (swimmer ? 0.532 : 0.413) : penguin ? 0.351 : owl ? 0.297 : 0.285);
  const neckY = mix(-reach + rest * 0.124 + g.aim(body) * 0.115, swimmer ? -0.16 : -0.114, flight);
  const neckX = mix(owl || penguin ? 0.081 : swimmer ? 0.391 : long ? 0.27 : 0.236, long ? 0.622 : 0.374, flight);
  const natural = g.point(neckX, neckY, 0, body);
  const head = g.handle('head', between(natural, g.point(w * 1.48, -0.149 - 0.037 * Math.cos(time * 10.51)), peck));
  p.collar = between(body, head, 0.72);
  const root = g.point(-w * 0.76, h * 0.23, 0, body);
  const longFeathers = peacock || /phoenix|macaw|pheasant|quetzal|cockatoo|rooster|magpie|swallow/.test(name);
  const tail = field('tail') * (longFeathers ? 0.489 : penguin || game ? 0.184 : fast ? 0.189 : raptor ? 0.357 : 0.274);
  const wag = num(m.opts.wag, 0.2);
  const end = g.handle(
    'tail',
    g.point(
      -tail,
      tail * (chicken ? -1.041 : swimmer ? -0.51 : peacock ? 0.37 : longFeathers ? 0.63 : 0.17) - 0.058 * beat * flight,
      tail * wag * Math.sin(time * 3.17),
      root,
    ),
  );
  p.tailTip = end;
  if (flight < 0.91) g.ground = oval(g.floor, (wide + 0.034) * size, 0.039 * size);
  const legsOn = (s: Side) => {
    const q = s === g.near ? 'near' : 'far';
    const side = sign(s);
    const hip = g.point(-0.026, 0.04, side * w * 0.33, body);
    const { forward, up } = m.steps(s);
    const foot = g.handle(
      'foot' + s,
      between(
        g.point(forward / size, -up / size - 0.024, side * w * 0.38),
        g.point(wader ? -0.74 : -0.326, h * 0.53, side * w * 0.22, body),
        flight,
      ),
      0.669,
    );
    const hock = g.point(-0.094, 0.037, 0, between(hip, foot, 0.63));
    const hue = g.color('claw', penguin ? '#443f4a' : '#ba7640');
    g.limb(q, 'legs', hip, hock, game ? 0.035 : 0.019, 0.014, hue);
    g.limb(q, 'legs', hock, foot, 0.015, 0.012, hue);
    if (swimmer) g.panel(q, 'legs', [foot, g.point(0.144, 0.023, -0.056, foot), g.point(0.17, 0.017, 0.056, foot)], hue);
    for (const across of [-1, 0, 1]) g.limb(q, 'legs', foot, g.point(0.111, 0.014, 0.055 * across, foot), 0.017, 0.008, hue);
    g.limb(q, 'legs', foot, g.point(-0.054, 0.014, 0, foot), 0.016, 0.009, hue);
  };
  const wing = (s: Side) => {
    const hSide = sign(s);
    const q = s === g.near ? 'near' : 'far';
    const stretch = clamp(flight + 0.32 * fan);
    const root = g.point(0.095, -0.056, w * 0.41 * hSide, body);
    const breadth = (raptor || /albatross|stork|swan|pelican/.test(name) ? 1.43 : penguin ? 0.43 : chicken ? 0.59 : 0.81) * field('span');
    const lateral = hSide * breadth * (0.73 - 0.24 * Math.abs(beat));
    const pointAt = (ahead: number, dy: number, f: number) => {
      const folded = g.point(-w * 1.34 * f + 0.02, -0.067 + 0.183 * f, w * 0.54 * hSide, body);
      const spread = g.point(ahead * breadth, breadth * dy, lateral * f, root);
      spread[0] += size * g.side * breadth * (-0.24 * f - hSide * 0.15);
      return between(folded, spread, stretch);
    };
    const lift = beat * 0.644 - 0.213;
    const elbow = pointAt(0.12, lift * 0.48 - 0.186, 0.49);
    const wrist = pointAt(-0.056, lift * 0.73 - 0.089, 0.73);
    const tip = pointAt(-0.163, lift, 1);
    p['wing' + s] = tip;
    const under = g.point(-0.19, 0.046, 0, elbow);
    const shade = g.color('flight');
    if (penguin && stretch < 0.12) {
      const end = g.point(-0.16, 0.281, w * 0.675 * hSide, body);
      g.arc(q, 'wing', root, g.point(-0.144, 0.087, w * 0.7 * hSide, body), end, 0.089, 0.02);
      p['wing' + s] = end;
    } else if (stretch > 0.12) {
      g.panel(q, 'wing', [root, elbow, wrist, tip, g.point(-0.17, 0.086, 0, wrist), under, g.point(-w, 0.081, 0, root)]);
      g.limb(q, 'wing', root, elbow, 0.095, 0.061);
      g.limb(q, 'wing', elbow, wrist, 0.083, 0.046);
      for (let i = 0; i < 8; i++) {
        const u = i / 7;
        const origin = between(root, wrist, u);
        const edge = pointAt(-0.41 + 0.23 * u, lift * (u * 0.79 + 0.25) + 0.18 * (1 - u), 0.19 + 0.88 * u);
        g.limb(q, 'flight', origin, edge, 0.091 * (1 - u * 0.42), 0.035 * (1 - u * 0.49), shadeColor(shade, '#ffffff', (i % 2) * 0.09));
      }
    } else {
      const center = g.point(-0.041, -0.042, w * 0.45 * hSide, body);
      g.disk(q, 'wing', center, wide * 0.86, h * 0.686, undefined, a + 0.23 * dir);
      for (let i = 0; i < 4; i++) {
        const to = g.point(-w * (1.1 - 0.18 * i), 0.158 - 0.058 * i, w * hSide * 0.36, body);
        g.limb(q, 'flight', center, to, 0.089, 0.026, shadeColor(shade, '#ffffff', i * 0.051));
      }
    }
  };
  const feathers = () => {
    const n = peacock ? 13 : 5;
    for (let i = 0; i < n; i++) {
      const u = (2 * i) / (n - 1) - 1;
      const tip = g.point(-0.041 + 0.112 * u * u, 0.051 * u, 0.126 * u, end);
      const arc = u * 1.29;
      const target = between(
        tip,
        move(root, Math.sin(arc) * 0.821 * size, -Math.cos(arc) * size * 0.947),
        fan * (peacock || name === 'turkey' ? 1 : 0.19),
      );
      g.arc(
        'tail',
        'tail',
        root,
        g.point(-tail * 0.69, chicken || peacock ? -0.31 : 0, 0.07 * u, root),
        target,
        0.071,
        0.038,
        peacock ? '#238a71' : name === 'rooster' ? '#284947' : g.color('tail'),
      );
      if (peacock) {
        g.disk('tail', 'tip', target, 0.048, 0.059, '#e4bb5c');
        g.disk('tail', 'eye', target, 0.029, 0.034, '#294f89');
      }
    }
  };
  const headOn = () => {
    const base = g.point(0.132, -0.063, 0, body);
    const bend = g.point(name === 'swan' ? -0.151 : long ? 0.083 : 0.042, 0, 0, between(base, head, 0.66));
    g.arc('body', 'throat', base, bend, head, r * 0.77, r * 0.573, g.color('throat', g.color('head')));
    const red = chicken || /cardinal|cockatoo|woodpecker/.test(name);
    const song = m.post('sing') * (0.51 + 0.46 * Math.sin(time * 24));
    const jaw = clamp(num(m.face.jaw) + song + 0.26 * peck);
    const length =
      field('beak') *
      (name === 'kiwi' ? 0.327 : /hummingbird|stork|pelican|toucan|kingfisher|heron/.test(name) ? 0.38 : swimmer ? 0.24 : raptor ? 0.08 : 0.127);
    const slope = peck * 0.94 + g.aim(head) * 0.59 + num(m.face.tilt) * 0.013;
    const nose = g.handle('nose', g.point((r * 0.8 + length) * Math.cos(slope), r * 0.36 + (r + length) * Math.sin(slope), 0, head), 0.42);
    if (red)
      for (let j = 0; j < 3; j++)
        g.limb(
          'head',
          'crest',
          head,
          g.point(-r * 0.54 * j, -r * 1.22 + j * r * 0.19, 0, head),
          r * 0.31,
          r * (chicken ? 0.25 : 0.06),
          '#cc4337',
        );
    const tint = /^duck$|mallard/.test(name) ? '#2d584a' : name === 'bald eagle' ? '#fff4e6' : g.color('head');
    g.disk('head', 'head', head, r * (owl ? 1.11 : 1), r, tint);
    p.crown = move(head, 0, -r * size);
    const irisHead = owl ? 0 : g.side;
    for (const s of [other(g.near), g.near]) {
      p['earTip' + s] = g.point(-r * 0.53, -r * 0.59, r * sign(s) * 0.51, head);
      if (s !== g.near && Math.abs(irisHead) > 0.489) continue;
      const eye = owl ? move(head, sign(s) * size * r * 0.43, 0) : g.point(0.32 * r, -0.12 * r, r * 0.48 * sign(s), head);
      if (owl) g.disk('head', 'mask', eye, 0.507 * r, 0.583 * r, '#f0ddbe', 0, true);
      g.eye(eye, owl ? 0.291 * r : 0.158 * r, s);
    }
    const depth = /toucan|puffin|pelican/.test(name) ? 0.109 : swimmer ? 0.059 : raptor ? 0.039 : 0.041;
    const beak = owl ? move(head, 0, 0.21 * r * size) : g.point(0.74 * r, 0.34 * r, 0, head);
    if (owl) {
      nose[0] = head[0];
      nose[1] = head[1] + r * size * 0.66;
    }
    const bottom = g.point(-0.048, depth * (0.33 + jaw * 1.61), 0, nose);
    g.panel('head', 'jaw', [g.point(-0.019, depth, 0, beak), beak, bottom], shadeColor(g.color('beak'), '#652f24', 0.35));
    g.limb('head', 'beak', beak, nose, depth, swimmer ? 0.018 : 0.005);
    if (raptor || /parrot|cockatoo|macaw/.test(name)) g.limb('head', 'beak', nose, g.point(-0.02, 0.058, 0, nose), depth * 0.57, 0.003);
    p.mouth = between(beak, nose, 0.39);
    p.chin = bottom;
  };
  const back = other(g.near);
  feathers();
  wing(back);
  legsOn(back);
  legsOn(g.near);
  const shape = g.disk('body', 'body', body, wide, h, undefined, a);
  markings(g, shape.path, body, wide, h, a);
  const breast = g.point(w * 0.236, h * 0.212, 0.008, body);
  g.disk('body', 'breast', breast, wide * 0.761, h * 0.794, name.endsWith('robin') ? '#c5553a' : penguin ? '#fff3d9' : g.color('breast'), a);
  if (penguin || owl) wing(g.near);
  headOn();
  if (!penguin && !owl) wing(g.near);
}
