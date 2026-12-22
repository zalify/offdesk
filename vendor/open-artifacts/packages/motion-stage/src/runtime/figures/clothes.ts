import type { PersonPose } from './human-pose.ts';
import { bone, curve, Drawing, oval, polygon, roundBox } from './paint.ts';
import {
  add,
  between,
  clamp,
  list,
  mix,
  move,
  mul,
  num,
  orient,
  rad,
  record,
  shadeColor,
  sign,
  str,
  sub,
  unit,
  v,
  type Side,
  type V,
  type Values,
} from './space.ts';

export function wardrobe(who: PersonPose) {
  const body = record(who.actor.spec.body);
  const skin = str(who.actor.spec.skin, '#b77255');
  const wear = list(who.actor.spec.wear).map(record);
  const pieces = wear.filter((piece) => !piece.is);
  const tops = pieces.filter((piece) => !piece.legs);
  const pants = pieces.filter((piece) => !!piece.legs);
  const top = tops.at(-1) ?? { name: 'shirt', color: '#4e7379', sleeve: 0.45, to: 4 };
  const bottom = pants.at(-1) ?? { name: 'trousers', color: '#37485b', legs: 1, to: 9.6 };
  if (!tops.length) tops.push(top);
  const color = (piece: Values): string => {
    const tone = str(piece.color, '#527996');
    if (
      /^#[a-f0-9]{6}$/i.test(skin) &&
      /^#[a-f0-9]{6}$/i.test(tone) &&
      [1, 3, 5].every((i) => Math.abs(parseInt(skin.slice(i, i + 2), 16) - parseInt(tone.slice(i, i + 2), 16)) < 35)
    )
      return shadeColor(tone, '#132950', 0.4);
    return tone;
  };
  const accessory = (kind: string) => wear.find((piece) => piece.is === kind);
  const weight = clamp(num(body.weight, 0.35), 0, 1.4);
  const muscle = clamp(num(body.muscle, 0.45), 0, 1.4);
  const thick = 0.79 + 0.36 * weight + 0.18 * muscle;
  const missing = list(body.missing);
  return { wear, tops, top, bottom, skin, color, accessory, weight, thick, body, muscle, missing };
}
type Wardrobe = ReturnType<typeof wardrobe>;
const nearPart = (who: PersonPose, type: string, s: Side) => type + (who.near === s ? 'Near' : 'Far');
const shaded = (tone: string, far: boolean) => (far ? shadeColor(tone, '#273a59', 0.21) : tone);

export function leg(art: Drawing, who: PersonPose, s: Side, outfit: Wardrobe): void {
  const { bottom, body, thick, skin, accessory, color, missing } = outfit;
  if (missing.includes('leg' + s)) return;
  const { size: h, p, near, actor } = who;
  const part = nearPart(who, 'leg', s);
  const hip = p['hip' + s]!,
    knee = p['knee' + s]!,
    ankle = p['ankle' + s]!,
    toe = p['toe' + s]!;
  const amount = clamp((num(bottom.to, 10) - 5) / 5, 0.18, 1);
  const loose = num(bottom.ease, 3) * 0.0027;
  const widths = [
    h * thick * (0.062 + loose) * num(body.thighs, 1),
    h * thick * (0.033 + loose),
    h * thick * (0.021 + loose + num(bottom.flare) * 0.016),
  ];
  const nearSide = near === s;
  const tint = shaded(color(bottom), !nearSide);
  const label = str(bottom.name, 'trousers');
  const middle = between(hip, knee, 0.5);
  if (amount < 0.88) {
    const legColor = shaded(skin, !nearSide);
    art.add(part, 'skin', legColor, bone(hip, knee, 0.052 * h * thick, 0.033 * h * thick), middle, 0.06 * h);
    art.add(part, 'skin', legColor, bone(knee, ankle, 0.033 * h * thick, 0.021 * h * thick), between(knee, ankle, 0.5), 0.037 * h);
  }
  const hem = amount < 0.52 ? between(hip, knee, amount / 0.52) : knee;
  art.add(part, label, tint, bone(hip, hem, widths[0]!, amount < 0.52 ? widths[0]! * 0.88 : widths[1]!), middle, widths[0]);
  if (amount > 0.52) {
    const end = between(knee, ankle, clamp((amount - 0.52) / 0.393));
    art.add(part, label, tint, bone(knee, end, widths[1]!, widths[2]!), between(knee, end, 0.5), widths[1]);
  }
  const socks = accessory('socks');
  const shoes = accessory('shoes');
  const cloth = shoes ?? socks;
  const sole = shaded(str(cloth?.color, actor.years < 1.5 ? color(bottom) : '#343542'), !nearSide);
  const foot = Math.max(0.013, h * 0.023 * num(body.feet, 1) * num(shoes?.bulk, 1));
  const front = Math.abs(Math.cos(who.m.facing * rad));
  const toeAt = move(toe, sign(s) * 0.018 * h * front, -foot * 0.98);
  const heel = orient(ankle, who.m.facing, 0, foot * 0.073, -0.011 * h);
  if (shoes && front > 0.27) {
    const instep = between(heel, toeAt, 0.45);
    art.add(part, 'shoes', sole, roundBox(instep, foot * (1.86 + 0.91 * front), foot * 2.12, foot * 0.85), instep, foot * 1.6);
  }
  if (socks || num(shoes?.to, 9.6) < 9.25) {
    const up = between(knee, ankle, clamp((num(cloth?.to, 8.75) - 7) / 2.4));
    art.add(part, shoes ? 'boots' : 'socks', sole, bone(up, heel, foot * 1.24, foot), heel, foot);
  }
  art.add(part, shoes ? 'shoes' : 'feet', sole, bone(heel, toeAt, foot * 1.04, foot * 0.84), between(heel, toeAt, 0.5), foot * 1.8);
  if (shoes)
    art.add(
      part,
      'sole',
      shadeColor(sole, '#111a2b', 0.33),
      bone(move(heel, 0, 0.7 * foot), move(toeAt, 0, 0.66 * foot), foot * 0.188),
      heel,
      foot,
      true,
    );
}

export function torso(art: Drawing, who: PersonPose, outfit: Wardrobe): void {
  const { body, tops, weight, thick, skin, color, accessory, bottom } = outfit;
  const { p, size: h, m } = who;
  const hip = p.hips!,
    waist = p.waist!,
    shoulder = p.shoulders!,
    head = p.head!;
  const local = unit(sub(hip, shoulder), v(0, 1));
  const across = v(local[1], -local[0]);
  const axis = (fraction: number) => between(shoulder, hip, fraction);
  const x = (from: V, w: number) => add(from, mul(across, w));
  const size = (base: number, piece: Values) => h * (base * thick + 0.0028 * num(piece.ease, 3));
  const side = Math.sin(m.facing * rad);
  const front = Math.cos(m.facing * rad);
  const width = clamp(0.98 - 0.28 * Math.abs(side), 0.65, 1);
  const hipRadius = size(0.104, bottom) * num(body.hips, 1) * (0.82 + width * 0.18);
  const neckWidth = h * 0.041 * clamp(num(body.neck, 1), 0.5, 2);
  art.add('body', 'skin', skin, bone(shoulder, head, neckWidth, neckWidth * 0.86), p.neck, neckWidth);
  art.add('body', str(bottom.name, 'trousers'), color(bottom), oval(hip, hipRadius, h * 0.068), hip, hipRadius);
  const backpack = accessory('backpack');
  if (backpack && front > 0) {
    const back = orient(p.chest!, m.facing, 0, 0.023 * h, -0.107 * h);
    art.add('body', 'backpack', str(backpack.color, '#90543f'), roundBox(back, 0.152 * h, 0.244 * h, 0.044 * h), back, 0.131 * h);
  }
  for (const [i, item] of tops.entries()) {
    const tone = color(item),
      name = str(item.name, 'shirt');
    const from = clamp(num(item.from), 0, 4);
    const to = clamp(num(item.to, 4), 1.5, 10);
    const a = axis(from / 4);
    const length = to / 4;
    const base = to <= 4.5 ? axis(length) : between(hip, between(p.ankleR!, p.ankleL!, 0.5), clamp((to - 4) / 5.7));
    const chest = size(0.109, item) * width * num(body.chest, 1);
    const shoulderW = Math.max(chest * 0.96, size(0.121, item) * width * num(body.shoulders, 1));
    const belly = clamp(num(body.belly) + num(body.bump) * 1.56, 0, 2.5);
    const abdomen = x(waist, side * 0.043 * h * belly);
    const waistWidth = mix(chest, size(0.09 + 0.026 * weight, item) * num(body.waist, 1), num(item.fit, 0.76));
    const hemWidth = (to > 3 ? hipRadius : waistWidth) * (1 + num(item.flare) * 0.29);
    const path = new Path2D();
    const sidePoints = (d: number) =>
      [x(a, d * shoulderW), x(axis(0.28), d * chest), x(abdomen, d * waistWidth), x(base, d * hemWidth)] as const;
    const [l0, l1, l2, l3] = sidePoints(-1),
      [r0, r1, r2, r3] = sidePoints(1);
    path.moveTo(l0[0], l0[1]);
    const line = m.meter;
    const yoke = axis(-0.226);
    path.quadraticCurveTo(yoke[0], yoke[1], r0[0], r0[1]);
    path.bezierCurveTo(r1[0], r1[1], r2[0], r2[1], r3[0], r3[1]);
    const fold = add(base, mul(local, h * 0.031));
    path.quadraticCurveTo(fold[0], fold[1], l3[0], l3[1]);
    path.bezierCurveTo(l2[0], l2[1], l1[0], l1[1], l0[0], l0[1]);
    path.closePath();
    if (item.arc !== undefined && front < -0.3) continue;
    art.add('body', name, tone, path, p.chest, chest);
    if (item.open && i > 0 && front > -0.12) {
      const opening = list(item.open);
      const upper = (num(opening[0], 10) * line) / 200,
        lower = (num(opening[1], 6) * line) / 200;
      art.add(
        'body',
        'opening',
        color(tops[i - 1]!),
        polygon(x(a, -upper), x(a, upper), x(base, lower), x(base, -lower)),
        waist,
        waistWidth,
        true,
      );
    }
    const trim = record(item.trim);
    if (item.trim) art.add('body', 'trim', str(trim.color, '#eec58c'), bone(l3, r3, (num(trim.wide, 1.1) * line) / 200), base, hemWidth, true);
    for (const band of list(item.bands)) {
      const [start, end, paint] = list(band);
      const at = axis(num(start) / 4),
        stop = axis(num(end) / 4);
      art.add('body', 'band', str(paint, '#e2be77'), polygon(x(at, -chest), x(at, chest), x(stop, chest), x(stop, -chest)), at, chest, true);
    }
    if (item.collar || item.lapel || item.neck) {
      const deep = clamp(num(item.neck, item.lapel ? 15 : 6) * line * 0.01, h * 0.014, h * 0.14);
      const down = add(a, mul(local, deep));
      const tint = shadeColor(tone, '#fff5e5', 0.24);
      if (front > -0.2) art.add('body', 'collar', tint, polygon(x(a, -neckWidth * 1.65), x(a, neckWidth * 1.65), down), a, neckWidth, true);
    }
    if (item.belt) {
      const belt = record(item.belt);
      const at = axis(num(belt.at, 3) / 4);
      art.add(
        'body',
        'belt',
        str(belt.color, '#473831'),
        bone(x(at, -waistWidth), x(at, waistWidth), (num(belt.wide, 3.5) * line) / 200),
        at,
        waistWidth,
        true,
      );
    }
  }
  if (accessory('scarf')) {
    const cloth = str(accessory('scarf')!.color, '#c8624f');
    art.add('body', 'scarf', cloth, oval(p.neck!, neckWidth * 1.6, neckWidth * 0.61), p.neck, neckWidth);
    art.add(
      'body',
      'scarf',
      cloth,
      curve(p.neck!, move(p.neck!, -neckWidth, neckWidth), move(waist, -neckWidth, 0), neckWidth * 0.52),
      p.chest,
      neckWidth,
    );
  }
  if (front > -0.2) {
    for (const name of ['lanyard', 'tie'] as const) {
      const item = accessory(name);
      if (!item) continue;
      const cord = str(item.color, '#bd5b46');
      if (name === 'tie') art.add('body', name, cord, bone(shoulder, waist, 0.011 * h, 0.021 * h), p.chest, 0.04 * h, true);
      else {
        const end = axis(0.53);
        for (const sign of [-1, 1]) art.add('body', name, cord, bone(x(shoulder, neckWidth * sign), end, 0.0041 * h), end, 0.04 * h, true);
        art.add(
          'body',
          name,
          str(item.card, '#f4e5c5'),
          roundBox(add(end, mul(local, 0.031 * h)), 0.056 * h, 0.068 * h, 0.004 * h),
          end,
          0.051 * h,
          true,
        );
      }
    }
  }
  if (accessory('bag') || (backpack && front <= 0)) {
    const at = backpack ? p.chest! : x(hip, h * 0.103);
    const hue = str((backpack ?? accessory('bag'))?.color, '#805644');
    art.add('body', 'strap', hue, bone(x(shoulder, -h * 0.061), at, h * 0.011), at, 0.04 * h, true);
    art.add('body', backpack ? 'backpack' : 'bag', hue, roundBox(at, h * 0.163, h * (backpack ? 0.22 : 0.16), h * 0.031), at, 0.12 * h);
  }
}

export function arm(art: Drawing, who: PersonPose, s: Side, outfit: Wardrobe, handOnly = false): void {
  const { p, size: h, near, grips } = who;
  const { skin, thick, accessory, color, missing } = outfit;
  if (missing.includes('arm' + s)) return;
  const part = nearPart(who, 'arm', s);
  const a = p['shoulder' + s]!,
    b = p['elbow' + s]!,
    w = p['wrist' + s]!,
    palm = p['hand' + s]!,
    fingers = p['fingers' + s]!;
  const tone = shaded(skin, s !== near);
  const scale = thick * h;
  if (!handOnly) {
    art.add(part, 'skin', tone, bone(a, b, 0.036 * scale, 0.026 * scale), between(a, b, 0.5), 0.041 * scale);
    art.add(part, 'skin', tone, bone(b, w, 0.027 * scale, 0.016 * scale), between(b, w, 0.5), 0.032 * scale);
    for (const top of outfit.tops) {
      const sleeve = clamp(num(top.sleeve, who.actor.years < 1.5 ? 1 : 0.33));
      if (sleeve < 0.025 || num(top.from) > 0.5) continue;
      const cap = 0.037 * scale + num(top.ease, 3) * 0.0027 * h;
      const name = str(top.name, 'shirt');
      const edge = between(a, b, clamp(sleeve * 1.95));
      const cloth = shaded(color(top), s !== near);
      art.add(part, name, cloth, bone(a, edge, cap, cap * 0.81), between(a, edge, 0.52), cap);
      if (sleeve > 0.51) {
        const wrist = between(b, w, (sleeve - 0.51) / 0.49);
        art.add(part, name, cloth, bone(b, wrist, cap * 0.81, cap * 0.61), between(b, wrist, 0.5), cap);
      }
    }
  }
  const gloves = accessory('gloves');
  const fill = gloves ? str(gloves.color, '#504c4c') : tone;
  const radius = 0.0194 * h * num(outfit.body.hands, 1);
  const grip = grips[s];
  const label = gloves ? 'gloves' : 'skin';
  const axis = unit(sub(fingers, palm), v(0, 1));
  const normal = v(-axis[1] * sign(s), axis[0] * sign(s));
  art.add(part, label, fill, bone(w, palm, radius * 0.78, radius), palm, radius * 1.26);
  const pointing = who.act.hands[s]?.grip === 0.62;
  for (let i = 0; i < 4; i++) {
    const start = add(palm, mul(normal, (i - 1.5) * radius * 0.42));
    const tip = add(start, mul(axis, radius * (pointing && i === 0 ? 2.58 : 1.62 - 0.11 * Math.abs(i - 1) - grip * 0.87)));
    art.add(part, label, fill, bone(start, tip, 0.26 * radius, 0.214 * radius), palm, radius, true);
  }
  const thumb = add(palm, mul(normal, -radius * 0.91));
  art.add(part, label, fill, bone(w, add(thumb, mul(axis, radius * (1.09 - grip * 0.5))), radius * 0.48, radius * 0.32), palm, radius, true);
}
