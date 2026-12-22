import { type CreatureDrawing, markings } from './creature.ts';
import { muzzle } from './muzzle.ts';
import { oval } from './paint.ts';
import { between, clamp, hinge, len, mix, move, num, other, sign, sub, v, type Side } from './space.ts';

/** A walk transfers weight between diagonals. A gallop gathers the hind feet and extends both forelegs. */
export function quadruped(g: CreatureDrawing) {
  const { name, family, field } = g.kind;
  const { motion: m, p, dir, size } = g;
  const cat = family === 'cat',
    dog = family === 'dog',
    horse = family === 'horse',
    deer = family === 'deer';
  const pig = /pig|boar/.test(name);
  const hoof = horse || deer || family === 'farm';
  const elephant = /elephant|mammoth/.test(name);
  const huge = family === 'heavy';
  const slender = deer || /hound|whippet|cheetah|foal|fox/.test(name);
  const cobby = /corgi|basset|dachshund|otter|badger|weasel|ferret|wolverine/.test(name);
  const bunny = /rabbit|bunny|hare/.test(name);
  const tiny = family === 'small mammal';
  const vertical = /meerkat|kangaroo|wallaby/.test(name);
  const fat = huge || (family === 'bear' && !cobby) || /cow|bull|bison|sheep|capybara|guinea pig|hamster/.test(name) || pig;
  const hugeNeck = name === 'giraffe';
  const neck = field('neck') * (hugeNeck ? 1.02 : /llama|camel|alpaca|okapi/.test(name) ? 0.68 : horse || deer ? 0.55 : fat ? 0.22 : 0.31);
  const infant = /cub|puppy|kitten|piglet|elephant calf|fawn|calf|foal|chihuahua|lamb/.test(name);
  const short = infant || bunny || /pony|pug|bulldog|koala|panda|hamster|chihuahua|poodle/.test(name);
  const thick = huge || /bull|cow|bison|buffalo|ox|yak|mastiff|draft horse|hippo|bear|sheep|capybara|bulldog|pug/.test(name);
  const slim = /greyhound|whippet|gazelle|cheetah|foal|great dane|jackal/.test(name);
  const length =
    field('body') *
    (name === 'dachshund'
      ? 1.71
      : cobby
        ? 1.32
        : short
          ? 0.78
          : tiny
            ? 0.85
            : hugeNeck
              ? 0.66
              : cat
                ? 1.11
                : horse
                  ? 0.89
                  : huge
                    ? 1.06
                    : slim
                      ? 0.91
                      : 1);
  const girth = field('thick') * (thick ? 0.395 : fat ? 0.342 : tiny ? 0.34 : hugeNeck ? 0.21 : slender || slim ? 0.207 : short ? 0.31 : 0.269);
  const width = (fat ? 0.25 : slender ? 0.123 : 0.177) * field('wide');
  const skull = infant
    ? 0.283
    : elephant
      ? 0.273
      : huge
        ? 0.314
        : tiny
          ? 0.281
          : slender || slim
            ? 0.176
            : horse || deer
              ? 0.156
              : cat
                ? 0.251
                : thick
                  ? 0.265
                  : 0.224;
  const fluff = field('coat', /sheep|lamb|poodle|alpaca|yak|persian|mammoth|highland cow/.test(name) ? 1 : 0.17);
  const legHeight = field('legs') * (1 - girth * 1.9) * (cobby ? 0.62 : infant ? 0.86 : slim ? 1.19 : 1) * (1 - 0.26 * field('plush', 0));
  const rootHeight = girth + legHeight;
  const doSet = (...actions: string[]) => clamp(actions.reduce((sum, act) => sum + m.post(act), 0));
  const down = doSet('lie', 'loaf', 'sleep', 'curl', 'rest', 'flop', 'roll');
  const sit = clamp(doSet('beg', 'sit') + (vertical ? 1 : 0));
  const lower = doSet('sniff', 'graze', 'drink', 'eat');
  const play = doSet('bow', 'stretch');
  const curl = doSet('curl', 'sleep', 'loaf');
  const rear = m.post('rear');
  const crouch = doSet('crouch', 'stalk', 'scared');
  const up = doSet('alert', 'howl', 'beg');
  const gallop = m.move === 'run' || m.move === 'canter';
  const rolling = m.post('roll') * Math.sin(Math.PI * m.now);
  const tick = m.phase * Math.PI;
  const bob = m.pace * (gallop ? 0.085 : 0.03) * Math.cos(tick * 2) + 0.011 * Math.sin(g.time * 2.83);
  const stance = rootHeight + bob - crouch * legHeight * 0.6;
  const yHip = mix(stance, girth + 0.03, clamp(down + sit));
  const yShoulder = mix(stance - 0.065 * lower + 0.04 * up, mix(girth, 0.14, play), clamp(down + play)) + rear * length * 0.69 + sit * 0.092;
  const spacing = length * (1 - 0.43 * sit - 0.66 * rear - 0.48 * curl + 0.095 * play + 0.094 * m.pace * Math.sin(tick));
  const hips = g.handle('hips', g.point(-spacing * 0.5 - 0.13 * sit, -yHip, rolling * 0.23), 0.69);
  const chest = g.handle('chest', g.point(spacing * 0.5 - 0.16 * sit, -yShoulder, -rolling * 0.1), 0.69);
  const center = between(hips, chest, 0.5);
  p.withers = move(chest, 0, -girth * size);
  p.belly = move(center, 0, girth * size);
  p.croup = move(hips, 0, -girth * 0.97 * size);
  p.back = between(p.withers, p.croup, 0.5);
  const runStretch = m.pace * (gallop ? 0.23 : 0.07);
  const reach = neck + 0.099;
  const aim = g.aim(chest);
  const raise =
    mix(hugeNeck ? 1.32 : horse ? 1.08 : deer ? 0.98 : thick ? 0.42 : cat ? 0.61 : 0.87, 0.42, runStretch + 0.36 * crouch) +
    up * 0.24 -
    aim * 0.4 +
    Math.sin(tick) * runStretch * 0.15;
  const normal = g.point(reach * Math.max(0.32, Math.cos(raise)) + 0.067 + runStretch, -reach * Math.sin(raise), 0, chest);
  const low = g.point(reach * 0.82 + 0.16, -0.28);
  const folded = g.point(0.16, -girth * 0.52, dir * width * 1.52);
  const sleepy = between(normal, g.point(reach * 0.89, -skull * 1.2), down);
  const head = g.handle('head', between(between(sleepy, low, lower), folded, curl), 0.83);
  p.collar = between(chest, head, 0.57);
  g.ground = oval(v(m.x, m.y + m.lift), (0.42 + spacing * 0.5 * Math.abs(g.side)) * size, 0.076 * size);
  const tail = () => {
    const high = cat || /squirrel|skunk|chipmunk|fox|husky/.test(name);
    const plume = field(
      'plume',
      /squirrel|skunk/.test(name)
        ? 1.7
        : /fox|red panda|raccoon|persian|husky|golden retriever/.test(name)
          ? 1
          : horse
            ? 0.62
            : dog
              ? 0.31
              : 0.07,
    );
    const span =
      field('tail') *
      (bunny || /hamster|bear|^panda|koala|hippo|guinea pig|sheep|lynx|bobcat|corgi|pig|pug/.test(name)
        ? 0.167
        : cat || /raccoon|red panda|squirrel|mouse|rat|kangaroo|fox/.test(name)
          ? 0.98
          : horse || elephant
            ? 0.81
            : 0.66);
    const wag = num(m.opts.wag, cat ? 0.18 : 0.09);
    const swing = Math.sin(g.time * (3 + wag * 10)) * wag;
    const root = g.point(-girth * 0.47, -girth * 0.51, 0, hips);
    const fall = /raccoon|red panda/.test(name) ? -0.396 : high ? (cat ? -0.75 : -0.56) : horse || hoof || huge ? 0.91 : dog ? -0.2 : 0.56;
    const end = g.point(-span * mix(dog ? 0.94 : 0.55, 0.91, down), span * (fall - 0.33 * swing) * (1 - down), span * swing, root);
    end[1] = Math.min(end[1], m.y - 0.05 * size);
    const tip = g.handle('tailTip', between(end, g.point(0.15, -girth * 0.35, dir * width * 1.3), curl));
    if (span < 0.015) return;
    const first = between(root, tip, 0.32),
      knot = g.point(-span * (high ? 0.46 : 0.16), span * (cat ? 0.38 : dog ? -0.18 : 0.06), 0, first);
    knot[1] = Math.min(knot[1], m.y - 0.025 * size);
    const b = between(knot, tip, 0.7);
    const r = 0.032 + 0.086 * plume;
    g.arc('tail', 'tail', root, knot, b, r * (horse || bunny ? 1.3 : 0.82), r);
    g.limb('tail', huge || hoof ? 'mane' : 'tip', b, tip, r * 1.03, bunny ? 0.107 : horse ? 0.058 : r * 0.51);
    if (/raccoon|red panda|tiger/.test(name)) {
      const at = (u: number) => between(between(root, knot, u), between(knot, b, u), u);
      for (let i = 1; i <= 4; i++)
        g.limb(
          'tail',
          'ring',
          at(i * 0.22),
          at(i * 0.22 + 0.042),
          r * 0.91,
          r * 0.94,
          g.color('ring', name === 'red panda' ? '#eec196' : '#433239'),
          true,
        );
    }
  };
  const leg = (side: Side, fore: boolean) => {
    const part = side === g.near ? 'near' : 'far';
    const h = sign(side);
    const root = fore ? chest : hips;
    const pivot = g.point(0, 0.015, width * h, root);
    const r = field('paws') * (huge ? 0.128 : slender || slim ? 0.044 : fat ? 0.091 : cat ? 0.056 : 0.061);
    const pad = (hoof ? 0.069 : 0.052) * field('paws');
    const gap = fore ? 0 : m.move === 'walk' ? 0.66 : 1;
    const step = m.steps(side, gap);
    const run = (fore ? 1 : -1) * Math.sin(tick + (fore ? 0 : 0.64) + h * 0.35) * m.pace;
    const stride = gallop ? run * 0.56 : clamp(step.forward / size, -0.47, 0.47);
    const footLift = gallop ? Math.max(0, -run) * 0.26 : step.up / size;
    const raised = fore ? clamp(rear + m.post('beg') + m.post('paw') * +(side === g.near)) : 0;
    const crawl = fore ? 0.15 * down + 0.45 * play - 0.39 * curl : sit * 0.36 + 0.27 * down;
    const restX = fore ? length * 0.54 - 0.13 * sit : -length * 0.51;
    const target = g.point(restX + crawl + stride, -pad - footLift - raised * (0.65 + rear * 0.51) - Math.abs(rolling) * 0.2, width * h * 1.16);
    const foot = g.handle((fore ? 'fore' : 'hind') + side, move(target, 0, pad * size), 0.81);
    const toe = move(foot, 0, -pad * size);
    const ank = g.point(fore ? -0.046 : -(0.108 + sit * 0.18), -Math.min(0.145, (Math.abs(toe[1] - pivot[1]) / size) * 0.46), 0, toe);
    const reach = len(sub(ank, pivot)) / size;
    const span = Math.max(reach * (huge || fore ? 0.501 : 0.532), (legHeight + girth) * (huge ? 0.244 : 0.372));
    const pole = sub(g.point(fore ? -0.93 : 0.94, 0, 0.034 * h), g.floor);
    const joint = hinge(pivot, ank, span * size, span * size, pole).joint;
    joint[1] = Math.min(m.y - pad * size, joint[1]);
    const coat = g.color('legs');
    const top = fore ? girth * 0.52 : girth * (bunny || cat ? 0.81 : 0.694);
    g.limb(part, fore ? 'shoulders' : 'legs', pivot, joint, top, r * 1.28, g.color(fore ? 'shoulders' : 'legs', coat));
    g.limb(part, 'stockings', joint, ank, r * 1.13, r * 0.71, g.color('stockings', coat));
    g.limb(part, 'socks', ank, toe, r * 0.69, r * 0.8, g.color('socks', coat));
    g.disk(
      part,
      hoof ? 'hoof' : 'paws',
      g.point(hoof ? 0.018 : 0.034, 0, 0, toe),
      r * (hoof ? 1.12 : 1.42),
      pad,
      g.color(hoof ? 'hoof' : 'socks', g.color('paws')),
    );
  };
  const legs = (side: Side) => {
    leg(side, false);
    leg(side, true);
  };
  const body = () => {
    const dx = chest[0] - hips[0],
      dy = chest[1] - hips[1];
    const angle = Math.atan2(dy * g.dir, dx * g.dir);
    const rx = (Math.hypot(dx, dy) / size) * 0.5 + Math.max(girth, width * 1.38);
    const ry = Math.max(0.04, girth * (1 + 0.044 * fluff));
    const ruff = field('ruff', name === 'lion' ? 1 : name === 'bison' ? 0.58 : 0.04);
    const mane = field('mane', horse ? 1 : deer ? 0.34 : 0);
    if (name === 'camel' || name === 'bison') g.disk('body', 'back', between(p.back, p.croup, name === 'camel' ? 0.41 : -0.48), 0.26, 0.247);
    if (name === 'hedgehog' || fluff > 0.64) {
      for (let j = 0; j < 24; j++) {
        const a = (Math.PI * j) / 12;
        const x = Math.cos(a) * rx * 0.94,
          y = Math.sin(a) * ry * 0.92;
        const at = move(center, (x * Math.cos(angle) - y * Math.sin(angle)) * size, (y * Math.cos(angle) + x * Math.sin(angle)) * size);
        if (name === 'hedgehog' && y <= 0) g.panel('body', 'mane', [at, g.point(-0.185, -0.173, 0, at), move(at, 0.149 * size, 0)]);
        else if (fluff > 0.64) g.disk('body', 'body', at, fluff * 0.077);
      }
    }
    const belly = move(center, 0, ry * 0.56 * size);
    g.disk('body', 'belly', belly, rx * 0.81, ry * 0.55 * field('waist'), undefined, angle);
    if (mane > 0) g.limb('body', 'mane', p.withers, g.point(-0.117, -0.044, 0, head), 0.096 * mane, 0.088 * mane);
    const surface = g.disk('body', 'body', center, rx, ry, undefined, angle);
    markings(g, surface.path, center, rx, ry, angle);
    if (g.kind.palette.saddle) g.disk('body', 'saddle', between(center, p.back, 0.485), rx * 0.72, ry * 0.52, undefined, angle, true);
    const collar = between(chest, head, 0.54);
    g.limb('body', 'chest', chest, collar, girth * 0.82, skull * 0.84);
    const neckSurface = g.limb('body', 'head', g.point(-0.043, -0.075, 0, chest), head, girth * 0.71, skull * 0.72);
    if (hugeNeck) markings(g, neckSurface.path, collar, skull * 1.33, neck * 0.6, g.dir * 0.55);
    if (ruff > 0.11) g.disk('body', 'mane', head, skull + 0.18 * ruff, skull + 0.19 * ruff);
    if (g.kind.palette.collar && g.kind.paint.collar) g.limb('body', 'collar', collar, between(chest, head, 0.6), skull * 0.99, skull);
  };
  const face = () =>
    muzzle(g, head, skull, (horse ? 0.69 : deer ? 0.31 : hoof ? 0.21 : 0.031) + 0.52 * lower - m.post('howl') * 0.87 + curl * 0.31);
  if (g.front < -0.71) face();
  if (curl < 0.5 && g.front > -0.68) tail();
  legs(other(g.near));
  body();
  legs(g.near);
  if (curl >= 0.5 || g.front <= -0.68) tail();
  if (g.front >= -0.71) face();
}
