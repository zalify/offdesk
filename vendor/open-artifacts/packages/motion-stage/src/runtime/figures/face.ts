import { bone, curve, Drawing, oval, place, polygon, roundBox } from './paint.ts';
import type { PersonPose } from './human-pose.ts';
import { clamp, list, move, num, rad, record, shadeColor, str, v, type Values } from './space.ts';

export function hairBack(art: Drawing, who: PersonPose): void {
  const hair = record(who.actor.spec.hair),
    lengths = list(hair.length);
  const cm = num(lengths[2], num(lengths[0], 6));
  if (cm < 14 && !hair.tie) return;
  const { headRadius: r, face, m, p } = who;
  const color = str(hair.color, '#352931'),
    view = Math.sin(face * rad),
    back = move(p.head!, -view * r * 0.45, -r * 0.18);
  const end = move(back, -r * 0.17 * view + Math.sin(m.now * 3.4) * m.pace * r * 0.13, cm * 0.008 * m.meter);
  if (hair.tie) {
    const tie = record(hair.tie),
      at = move(back, -view * r * 0.46, (num(tie.at, 0.5) - 0.65) * r * 1.28);
    art.add('head', 'hair', color, oval(at, r * 0.45, r * 0.44), at, r * 0.46);
    if (tie.wound) return;
    if (tie.plait) {
      for (let i = 0; i < 9; i++) {
        const knot = move(at, (i % 2 ? 1 : -1) * r * 0.066, cm * 0.00091 * m.meter * i);
        art.add('head', 'hair', color, oval(knot, r * (0.225 - 0.012 * i), r * 0.185, i % 2 ? 0.71 : -0.71), knot, r * 0.18);
      }
    } else art.add('head', 'hair', color, curve(at, move(at, -view * r * 0.56, r * 0.35), end, r * 0.24, r * 0.14), at, r);
  } else {
    const w = r * (0.79 + 0.17 * num(hair.volume, 1));
    art.add('head', 'hair', shadeColor(color, '#271f27', 0.13), bone(back, end, w, w * 0.82), back, w);
  }
}

/** Profile and front views share the same skull, jaw, ear line, hairline and eye sockets. */
export function head(art: Drawing, who: PersonPose, wear: Values[], skin: string): void {
  const { actor, headRadius: r, face, lean, p, m } = who;
  const origin = p.head!;
  const hair = record(actor.spec.hair),
    lengths = list(hair.length);
  const top = num(lengths[0], 6),
    side = num(lengths[1], top);
  const color = str(hair.color, actor.years > 67 ? '#9c9182' : '#34272b');
  const f = Math.sin(face * rad),
    front = Math.cos(face * rad),
    profile = Math.abs(f);
  const dir = f < 0 ? -1 : 1;
  const little = actor.years < 7;
  const line = shadeColor(skin, '#19172a', 0.69),
    lip = shadeColor(skin, '#943934', 0.47);
  const width = little ? 0.914 : 0.786;
  const make = (shape: Path2D, tint: string, name = 'skin', detail = false) => {
    return art.add('head', name, tint, place(shape, origin, r, r, lean / rad), origin, r, detail);
  };
  const jaw = new Path2D();
  jaw.moveTo(-width, -0.09);
  jaw.bezierCurveTo(-width, -1.32, width, -1.32, width, -0.09);
  jaw.bezierCurveTo(width, 0.45, 0.48 + 0.24 * f, 0.95, 0.14 * f, 0.99);
  jaw.bezierCurveTo(-0.43 + 0.27 * f, 0.98, -width, 0.57, -width, -0.09);
  jaw.closePath();
  make(jaw, skin);
  if (front > -0.13) {
    if (profile > 0.51) make(polygon(v(dir * 0.6, -0.18), v(f * 0.968, 0.214), v(dir * 0.53, 0.335)), skin);
    const blink = (m.now + actor.height * 3.7) % 3.8;
    const shut = blink < 0.108 || m.post('sleep') > 0.4;
    const eyes = profile > 0.75 ? [dir] : [-1, 1];
    for (const s of eyes) {
      const x = f * 0.47 + s * 0.309 * Math.max(0.42, front),
        y = 0.01 + (little ? 0.105 : 0);
      make(curve(v(x - 0.127, y - 0.13), v(x, y - 0.2), v(x + 0.108, y - 0.146), 0.026, 0.018), color, 'brow', true);
      make(
        shut ? bone(v(x - 0.081, y + 0.04), v(x + 0.08, y + 0.04), 0.018) : oval(v(x, y + 0.05), little ? 0.068 : 0.048, little ? 0.078 : 0.061),
        line,
        'eye',
        true,
      );
      if (little && !shut) make(oval(v(x + 0.019, y + 0.02), 0.018), '#fff5df', 'eye-light', true);
    }
    const nose = v(f * 0.69, 0.31);
    make(curve(move(nose, -0.062, -0.048), move(nose, 0, 0.03), move(nose, 0.072, -0.024), 0.016), shadeColor(skin, line, 0.43), 'nose', true);
    const lips = v(f * 0.525, 0.548);
    make(
      who.act.talk > 0.18
        ? oval(lips, 0.117, 0.046 + 0.052 * who.act.talk)
        : curve(move(lips, -0.13, -0.026), move(lips, 0, 0.068), move(lips, 0.129, -0.028), 0.019),
      lip,
      'mouth',
      true,
    );
    if (num(hair.beard) > 0 && actor.years >= 16) {
      const edge = clamp(0.09 + num(hair.beard) * 0.033, 0.12, 0.46);
      make(curve(v(-0.55 + f * 0.24, 0.42), v(f * 0.22, 1.18), v(0.55 + f * 0.24, 0.42), edge, edge * 0.83), color, 'beard', true);
    }
  }
  if (top > 0 || side > 0) {
    const volume = clamp(num(hair.volume, 1), 0, 2);
    const depth = clamp(0.05 * top, 0.012, 0.45) * volume;
    if (front < -0.13) {
      make(oval(v(0, -0.12 + depth * 0.15), width + 0.083 * volume, 0.988 + depth * 0.64), color, 'hair');
    } else {
      const fringe = num(hair.fringe),
        recede = clamp(num(hair.recede));
      const brim = -0.51 + clamp(fringe * 0.037, 0, 0.62) - recede * 0.28;
      const cap = new Path2D();
      cap.moveTo(-width - 0.041, 0.073 - 0.11 * f);
      cap.bezierCurveTo(-width - 0.24 * volume, -1.37 - depth, width + 0.28 * volume, -1.276 - depth, width + 0.04, 0.052 + 0.1 * f);
      cap.quadraticCurveTo(0.67, -0.37, 0.45, brim - 0.01);
      cap.bezierCurveTo(0.2, brim - 0.17, -0.08, brim + 0.15, -0.52, brim + 0.03);
      cap.quadraticCurveTo(-0.629, -0.25, -width - 0.041, 0.073 - 0.11 * f);
      cap.closePath();
      make(cap, color, 'hair');
      const locks = clamp(num(hair.curl), 0, 1);
      if (locks > 0) {
        for (let i = 0; i < 9; i++) {
          const angle = Math.PI * (1.08 + i * 0.1075);
          make(
            oval(v(Math.cos(angle) * width * 0.89, -0.17 + Math.sin(angle) * (0.81 + depth * 0.7)), 0.09 + 0.149 * locks),
            color,
            'hair',
            true,
          );
        }
      }
      if (side >= 2) {
        const n = side > 18 ? 0.41 : 0.112 * volume;
        make(oval(v(-dir * width * 0.87, -0.23), n, 0.435 + 0.2 * n, 0.14 * dir), color, 'hair', true);
      }
      if (num(hair.rope) > 0) {
        for (let i = 0; i < 7; i++) {
          const root = v(-dir * (0.68 - 0.04 * i), -0.18 - 0.086 * i);
          make(bone(root, move(root, -dir * 0.13, clamp(num(hair.rope) * 0.05, 0.31, 3.4)), 0.062), color, 'hair', true);
        }
      }
    }
  }
  if (front > -0.6) {
    const ear = v(-dir * width * Math.max(0.22, front) - 0.19 * f, 0.142);
    make(oval(ear, 0.153, 0.191, -0.15 * dir), skin, 'skin', true);
    make(oval(ear, 0.062, 0.107), shadeColor(skin, line, 0.22), 'ear', true);
  }
  for (const item of wear) {
    const tag = str(item.is),
      tone = str(item.color, '#33536a');
    if (tag === 'hat') {
      const height = clamp((num(item.tall, 4) * 0.01 * m.meter) / r, 0.12, 1.9);
      const brim = clamp((num(item.brim, num(record(item.brim).front, 4)) * 0.01 * m.meter) / r, 0, 2);
      make(roundBox(v(0, -0.551 - height * 0.48), 1.924, height + 0.29, 0.06 + 0.57 * num(item.round, 0.57)), tone, 'hat');
      make(oval(v(0.28 * brim * f, -0.515), 1.03 + brim * 0.45, 0.086), shadeColor(tone, '#151c31', 0.18), 'hat', true);
    } else if ((tag === 'hood' && item.up) || tag === 'wrap') {
      const halo = new Path2D();
      halo.ellipse(0, -0.063, 0.989, 1.18, 0, 0, Math.PI * 2);
      halo.moveTo(f * 0.22 + 0.72, 0.17);
      halo.ellipse(f * 0.22, 0.17, 0.72, 0.791, 0, 0, Math.PI * 2, true);
      make(halo, tone, tag);
    }
  }
}
