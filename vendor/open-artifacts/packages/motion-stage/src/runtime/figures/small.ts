import { type CreatureDrawing, markings } from './creature.ts';
import { oval } from './paint.ts';
import { between, clamp, move, other, shadeColor, sign, tau, type Side } from './space.ts';

export function small(g: CreatureDrawing) {
  const { kind, motion: m, p, size, time, dir } = g;
  const { name, field } = kind;
  const spider = /spider|tarantula|widow|jumping/.test(name);
  const frog = /frog|toad/.test(name);
  const snake = /snake|python|cobra|rattlesnake|viper/.test(name);
  const turtle = /turtle|tortoise/.test(name);
  const snail = /snail|slug/.test(name);
  const bat = name === 'bat' || name === 'fruit';
  const dragon = /^(dragon|griffin|pterosaur|wyvern)$/.test(name);
  const winged = /butterfly|swallowtail|luna|moth|bat|fruit/.test(name);
  const beetle = /ladybug|beetle|scarab/.test(name);
  const bee = /bee|wasp/.test(name);
  const fly = winged || bee || dragon || /damselfly|dragonfly|firefly|mosquito|fly/.test(name);
  const flight = fly ? clamp(m.post('fly') + m.post('hover') + m.post('glide') + (m.move === 'fly' ? m.pace : 0)) : 0;
  const six = kind.family === 'insect' && !bat;
  const crawling = /caterpillar|worm|woolly|snail|slug|centipede/.test(name);
  const insect = six || bat;
  const rhythm = time * (dragon || bat ? 9 : winged ? 18 : 35);
  const bounce = Math.sin(time * 3.17) * 0.019;
  const length = (insect ? 0.376 : dragon ? 0.58 : frog ? 0.406 : turtle ? 0.615 : 0.641) * field('girth');
  const radius = (insect ? 0.168 : frog ? 0.271 : turtle ? 0.332 : 0.211) * field('girth');
  const leg = (insect ? 0.137 : frog ? 0.231 : crawling ? 0.102 : 0.292) * field('legs');
  const center = g.handle('chest', g.point(0, bounce - (radius + leg) * (1 - flight)));
  const local = (x: number, y: number, z = 0, at = center) => g.point(x, y, z, at);
  const tipLong = /crocodile|alligator|iguana|^dragon$|lizard|gecko|newt|komodo|bearded|day|frilled|axolotl/.test(name);
  const tailLength = (tipLong ? 0.91 : snake ? 1.379 : 0.264) * field('tail');
  const headSize = (insect ? 0.143 : frog ? 0.26 : 0.198) * field('head');
  const head = g.handle('head', local(length * (snake ? 0.6 : 1.03), snake ? -0.35 : dragon ? -0.436 : snail ? -0.259 : -0.061));
  const atEnd = local(-length, 0.019);
  const tip = g.handle(
    'tailTip',
    snake ? g.point(-0.967, -0.09) : local(-tailLength, 0.097 * Math.sin(time * 2.12), 0.257 * Math.cos(time * 2.12), atEnd),
  );
  p.hips = local(-length * 0.741, 0);
  p.tail = tip;
  p.crown = move(head, 0, -headSize * size);
  p.withers = local(0.1, -radius);
  p.back = move(center, 0, -radius * size);
  p.croup = local(-length * 0.734, -radius * 0.77);
  p.belly = move(center, 0, radius * size);
  p.collar = between(head, center, 0.41);
  if (flight < 0.81) g.ground = oval(g.floor, (length + 0.21) * size, 0.054 * size);
  const wing = (s: Side) => {
    if (!fly) return;
    const signSide = sign(s),
      part = s === g.near ? 'near' : 'far';
    const span = (dragon ? 1.04 : bat ? 0.793 : winged ? 0.594 : 0.462) * field('span');
    const extend = clamp(0.32 + flight * 0.654);
    const lift = Math.sin(rhythm + signSide * 0.144) * (1 - m.post('glide')) * extend;
    const pivot = local(0.104, -radius * 0.66, signSide * 0.087);
    const end = local(-span * 0.51, (-0.453 + lift * 0.732) * span, 0.712 * span * signSide, pivot);
    end[0] += signSide * size * span * g.side * 0.29;
    p['wing' + s] = end;
    const fill = winged || dragon ? g.color('wing') : '#abc9d6';
    if (bat || dragon) {
      const thumb = local(0.111, span * (-0.528 + lift * 0.514), span * 0.487 * signSide, pivot);
      const end2 = local(-0.323, span * (-0.33 + lift * 0.44), span * 0.816 * signSide, pivot);
      g.panel(part, 'wing', [pivot, thumb, end, between(end, center, 0.47), end2, local(-length, 0.024)], fill);
      g.limb(part, 'flight', pivot, thumb, 0.042, 0.026);
      g.limb(part, 'flight', thumb, end, 0.028, 0.016);
      g.limb(part, 'flight', thumb, end2, 0.016, 0.009);
    } else {
      for (let i = 0; i < 2; i++) {
        const to = move(end, dir * (0.29 - 0.41 * i) * size, i * 0.216 * size);
        const w = winged ? 0.222 : bee ? 0.107 : 0.061;
        g.limb(part, 'wing', pivot, to, w * 0.41, w * (i ? 0.79 : 1), fill);
        if (winged) {
          const a = between(to, pivot, 0.272);
          g.limb(part, 'flight', pivot, a, 0.056, 0.149, shadeColor(g.color('body'), '#ffd486', 0.21));
          for (let j = 0; j < 3; j++) {
            const z = (j - 1) * 0.644;
            g.disk(part, 'spot', move(to, Math.sin(z) * size * w * 0.75, -Math.cos(z) * size * w * 0.64), 0.019, 0.019, '#ffe0b5', 0, true);
          }
        }
      }
    }
  };
  const feet = (side: Side) => {
    if (snake || snail || name === 'worm') return;
    const q = side === g.near ? 'near' : 'far';
    const n = name === 'centipede' ? 13 : spider ? 4 : six ? 3 : 2;
    const thick = insect ? 0.021 : frog ? 0.073 : turtle ? 0.084 : 0.056;
    const across = sign(side);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const f = 1 - 2 * t;
      const hip = local(f * length * 0.579, 0.049, 0.104 * across);
      const step = m.steps(side, t);
      const goal = g.point(f * length + clamp(step.forward / size, -0.298, 0.298), -thick - step.up / size, 0.33 * across);
      const target = between(goal, local(f * 0.21 - 0.088, 0.219, 0.142 * across), flight);
      const foot = i === 0 ? g.handle('fore' + side, target) : i === n - 1 ? g.handle('hind' + side, target) : target;
      const knee = local(f * (length + 0.073), -0.069 - (spider ? 0.151 : 0), across * 0.304);
      if (frog && i > 0) {
        const bent = local(-0.129, 0.08, 0.27 * across);
        g.limb(q, 'legs', hip, bent, 0.148, 0.128);
        g.limb(q, 'legs', bent, foot, 0.083, 0.052);
      } else {
        const middle = between(knee, foot, 0.42);
        g.limb(q, 'legs', hip, middle, thick * 1.42, thick);
        g.limb(q, 'legs', middle, foot, thick, 0.72 * thick);
      }
      g.limb(q, 'legs', foot, local(0.069, 0.009, 0, foot), thick, 0.51 * thick);
      if (frog || name === 'gecko')
        for (let j = 0; j < 3; j++) g.limb(q, 'toes', foot, local(0.143, 0.023, 0.116 * (j - 1), foot), 0.022, 0.018);
    }
  };
  if (snake) {
    const root = g.point(0.367, -0.106);
    let start = tip;
    for (let i = 1; i <= 22; i++) {
      const t = i / 22;
      const lateral = 0.272 * Math.sin(2 * tau * t - m.phase * 2.748 + time * 1.46);
      const next = g.point(-0.967 + t * 1.334, -0.108 - Math.sin(tau * t) * 0.021, lateral);
      g.limb('tail', 'body', start, next, 0.037 + 0.067 * t, 0.042 + 0.066 * t);
      start = next;
    }
    g.limb('tail', 'body', start, root, 0.091, 0.098);
    g.arc('body', 'body', root, local(-0.274, -0.18), head, 0.098, 0.137);
    if (name === 'cobra') g.disk('body', 'back', local(0.044, -0.154, 0, head), 0.183, 0.246);
  } else {
    if (tipLong || name === 'chameleon' || name === 'scorpion') {
      const curl = /scorpion|chameleon/.test(name);
      const mid = local(-length - 0.16, curl ? -0.47 : 0.16);
      if (curl) tip[1] = mid[1] + 0.16 * size;
      g.arc('tail', 'body', p.hips, mid, tip, radius * 0.83, 0.022);
    }
    wing(other(g.near));
    feet(other(g.near));
    if (dragon || turtle || snail) g.limb('body', 'throat', center, head, 0.149, 0.108);
    if (name === 'griffin') g.disk('head', 'mane', head, 0.256, 0.247, g.color('mane'));
    if (crawling && !snail)
      for (let i = 0; i < 8; i++) {
        const x = (1 - i / 4) * length;
        g.disk('body', 'body', local(x, 0.063 * Math.sin(1.14 * i + time * 3)), 0.126, 0.145, i % 2 ? '#718c46' : '#a0b75f');
      }
    else if (snail) {
      g.limb('body', 'body', local(-0.441, 0.097), local(0.326, 0.093), 0.094, 0.124);
      const shell = local(-0.121, -0.127);
      if (name === 'snail') {
        g.disk('body', 'shell', shell, 0.281, 0.282, '#996a52');
        for (let j = 0; j < 43; j++) {
          const turn = j * 0.265;
          g.disk(
            'body',
            'rib',
            move(shell, Math.cos(turn) * size * j * 0.0053, Math.sin(turn) * size * j * 0.0053),
            0.022,
            0.022,
            '#dfb880',
            0,
            true,
          );
        }
      }
    } else {
      const body = g.disk(
        'body',
        turtle ? 'shell' : 'body',
        center,
        length * (0.72 + 0.28 * Math.abs(g.side)),
        radius,
        turtle ? '#776344' : undefined,
      );
      markings(g, body.path, center, length, radius, 0);
      if (bee || beetle || turtle) {
        const n = bee ? 3 : 5;
        for (let i = 0; i < n; i++) {
          const x = ((i + 0.5) / n - 0.5) * length * 1.456;
          if (bee) g.limb('body', 'marks', local(x, -radius * 0.754), local(x + 0.044, radius * 0.85), 0.039, 0.037, '#463230', true);
          else
            g.disk(
              'body',
              'marks',
              local(x, (i % 2 ? 1 : -1) * radius * 0.36),
              length * 0.121,
              radius * (turtle ? 0.414 : 0.211),
              turtle ? '#a3905b' : '#211e2a',
              0,
              true,
            );
        }
      }
      if (/dragon|iguana|chameleon|crocodile|alligator|bearded|frilled/.test(name) && !six)
        for (let i = 0; i < 10; i++) {
          const x = (i / 10 - 0.45) * length * 1.473;
          g.panel('body', 'back', [local(x, -radius * 0.72), local(x - 0.046, -radius * 1.28), local(x + 0.083, -radius * 0.75)]);
        }
    }
    feet(g.near);
    wing(g.near);
  }
  const snout =
    (/griffin|pterosaur/.test(name) ? 0.377 : /crocodile|alligator/.test(name) ? 0.651 : dragon ? 0.36 : 0.82 * headSize) * field('beak');
  const nose = g.handle('nose', local(snout, 0.031, 0, head));
  if (name === 'frilled' || name === 'axolotl')
    for (let i = -3; i <= 3; i++)
      g.limb('head', 'frill', head, local(-0.36 * Math.cos(0.422 * i), 0.441 * Math.sin(0.422 * i), 0, head), 0.042, 0.026, '#c86743');
  if (snout > 0.19) g.limb('head', 'muzzle', head, nose, headSize * 0.66, dragon ? 0.009 : 0.063, dragon ? g.color('beak') : g.color('head'));
  g.disk('head', 'head', head, headSize, headSize * 0.908, insect && !snail ? g.color('wing') : undefined);
  p.mouth = between(head, nose, 0.73);
  p.chin = move(p.mouth, 0, size * 0.057);
  if (snake || frog) {
    const reach = snake ? 0.246 : 0.457 * m.post('eat');
    if (reach > 0) g.limb('head', 'tongue', nose, local(reach, 0.048 * Math.sin(time * 22), 0, nose), 0.012, 0.006, '#b54551');
  }
  for (const s of [other(g.near), g.near]) {
    const h = sign(s);
    const tip = local(bat ? -0.028 : -0.098, -headSize * 1.792, h * 0.108, head);
    p['earTip' + s] = tip;
    if (bat || dragon) g.panel('head', 'ear', [local(-0.148, -0.046, 0, head), tip, local(0.014, -0.076, 0, head)]);
    else if ((six && !spider) || snail) g.limb('head', 'feelers', head, tip, 0.012, 0.007);
    if (s !== g.near && Math.abs(g.side) > 0.532) continue;
    const eye = snail ? tip : local(headSize * 0.51, frog ? -headSize * 0.724 : -headSize * 0.23, headSize * h * 0.444, head);
    if (frog) g.disk('head', 'head', eye, 0.113);
    g.eye(eye, headSize * (insect ? 0.31 : 0.22), s, snake || dragon);
  }
}
