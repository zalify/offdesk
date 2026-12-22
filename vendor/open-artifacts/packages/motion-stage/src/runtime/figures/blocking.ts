import { held, propOf, propPoint, type Prop } from './props.ts';
import { action, type Motion } from './timing.ts';
import { between, clamp, list, move, num, orient, other, point, sideOf, smooth, str, tau, v, type Side, type V, type Values } from './space.ts';

export type Track = ReturnType<typeof action>;
export interface CastInfo {
  height: number;
  spec: Values;
  years: number;
}
export interface Troupe {
  performers: Map<object, Track>;
}
export interface Placement {
  prop: Prop;
  center: V;
  angle: number;
  page: number;
  grip: number;
  hand: Side;
}
export interface Acting {
  objects: Placement[];
  hands: Partial<Record<Side, { to: V; amount: number; grip: number }>>;
  lower: number;
  lean: number;
  turn: number;
  nod: number;
  talk: number;
}
export const childFor = new WeakMap<Prop, CastInfo>();
export const heldChild = (who: CastInfo, where = 'blanket'): Prop => {
  const wrapped = held('child', { size: [who.height * 0.44, who.height * 0.67], where });
  childFor.set(wrapped, who);
  return wrapped;
};
export const castFor = new WeakMap<object, CastInfo>();
export function carry(value: unknown): Prop | undefined {
  const thing = propOf(value);
  if (thing) return thing;
  const actor = value && typeof value === 'object' ? castFor.get(value) : undefined;
  return actor && actor.height <= 1.2 ? heldChild(actor) : undefined;
}

export const aid = (prop: Prop) => ['walker', 'crutches', 'cane'].includes(prop.kind);
function assigned(item: Prop, motion: Motion): V {
  const short = motion.size;
  const group = item.kind,
    at = v(motion.x, motion.y);
  const where = str(item.opts.where);
  if (group === 'child') {
    return orient(
      at,
      motion.facing,
      where === 'hip' ? short * 0.125 : 0,
      -short * (where === 'back' ? 0.76 : 0.66),
      short * (where === 'back' ? -0.126 : 0.166),
    );
  }
  const down = ['bag', 'case', 'bucket'].includes(group);
  return orient(
    at,
    motion.facing,
    0,
    -short * (down ? 0.405 : group === 'tray' ? 0.591 : group === 'phone' ? 0.642 : 0.6),
    short * (down ? 0.13 : 0.216),
  );
}

export function aidFor(track: Track): Prop | undefined {
  return list(track.keys[0]?.has)
    .map(carry)
    .find((p) => p && aid(p));
}
const propAt = (item: Prop, at: V, meter: number) => move(at, 0, -meter * item.height * 0.5);
const sideFor = (hint: unknown, near: Side): Side => (hint === 'L' || hint === 'R' ? hint : hint === 'far' ? other(near) : near);
const startAt = (key: Values) => num(key.t);
const length = (key: Values, sec: number) => Math.max(0.1, num(key.for, sec));
function fade(elapsed: number, duration: number): number {
  const ramp = Math.min(0.34, duration * 0.3);
  return smooth(elapsed / ramp) * smooth((duration - elapsed) / ramp);
}

/** Item ownership is evaluated on the scene clock. Seeking through an exchange in either direction needs no state replay. */
function possessions(self: object, track: Track, m: Motion, troupe: Troupe, near: Side) {
  const slots = new Map<Prop, Placement>();
  const dir = Math.sin((m.facing * Math.PI) / 180) < 0 ? -1 : 1;
  const giveDuration = 1.8;
  function regular(item: Prop, hand: Side): Placement {
    let center = assigned(item, m);
    if (item.hands === 1 && item.kind !== 'child') center = orient(center, m.facing, (hand === 'R' ? -1 : 1) * m.size * 0.073, 0, 0);
    return { prop: item, center, hand, angle: 0, grip: 1, page: 0 };
  }
  function exchange(placement: Placement, from: Track, to: Track, t: number, over: unknown) {
    const left = assigned(placement.prop, from.at(t + giveDuration / 2));
    const right = assigned(placement.prop, to.at(t + giveDuration / 2));
    const middle = between(left, right, 0.5);
    middle[1] = Math.min(middle[1] - 0.05 * m.size, num(over, Infinity) - placement.prop.height * m.meter * 0.6);
    const u = clamp((m.now - t) / giveDuration);
    placement.center = between(placement.center, middle, smooth(1 - Math.abs(2 * u - 1)));
  }
  function objectOn(entry: Track, at: number) {
    let carried: Prop | undefined;
    for (const key of entry.keys) {
      if (startAt(key) > at) break;
      if (key.has) carried = carry(list(key.has)[0]);
      if (key.do === 'take') carried = carry(key.thing);
      if ((key.do === 'put' || key.do === 'give') && startAt(key) < at) carried = undefined;
    }
    return carried;
  }
  for (const [actor, performance] of troupe.performers) {
    if (actor === self) continue;
    for (const key of performance.keys) {
      const t = startAt(key);
      if (key.do !== 'give' || key.to !== self || m.now <= t) continue;
      const prop = objectOn(performance, t);
      if (!prop) continue;
      const received = regular(prop, near);
      exchange(received, performance, track, t, key.over);
      if (m.now < t + giveDuration * 0.5) received.grip = -smooth(((m.now - t) * 2) / giveDuration);
      slots.set(prop, received);
    }
  }
  for (const key of track.keys) {
    const hand = sideFor(key.hand, near);
    const delta = m.now - startAt(key);
    if (delta >= 0 && key.has) {
      list(key.has)
        .slice(0, 2)
        .forEach((value, i) => {
          const item = carry(value);
          if (item && !aid(item)) slots.set(item, regular(item, i ? other(hand) : hand));
        });
    }
    const verb = str(key.do);
    if (['take', 'drink', 'tap', 'write'].includes(verb) && key.thing && Array.isArray(key.from)) {
      const item = carry(key.thing);
      if (!item || slots.has(item)) continue;
      const here = regular(item, hand);
      const start = propAt(item, point(key.from, v(), m.meter), m.meter);
      const hold = verb === 'drink' ? 3.2 : verb === 'take' ? 1.9 : length(key, 2);
      const portable = verb === 'take' || verb === 'drink';
      const u = clamp(delta / hold);
      const lifting = verb === 'drink' ? smooth((u - 0.19) / 0.18) * smooth((0.81 - u) / 0.18) : smooth((u - 0.38) / 0.5);
      here.grip = portable ? smooth(u / (verb === 'drink' ? 0.19 : 0.38)) * (verb === 'drink' ? smooth((1 - u) / 0.19) : 1) : 0;
      here.center = between(start, here.center, portable ? lifting : 0);
      if (verb === 'drink') {
        const tilt = fade(delta - 0.88, 1.5);
        here.angle = -57 * tilt;
        here.center = between(here.center, orient(v(m.x, m.y), m.facing, 0, -0.856 * m.size, 0.11 * m.size), tilt);
      }
      slots.set(item, here);
      continue;
    }
    if (delta < 0) continue;
    const current = [...slots.values()].find((slot) => slot.hand === hand && slot.grip > 0) ?? [...slots.values()].find((slot) => slot.grip > 0);
    if (!current) continue;
    const { prop } = current;
    if (verb === 'give' && typeof key.to === 'object' && key.to) {
      const otherTrack = troupe.performers.get(key.to);
      if (otherTrack) {
        if (m.now >= startAt(key) + giveDuration) {
          slots.delete(prop);
          continue;
        }
        exchange(current, track, otherTrack, startAt(key), key.over);
        if (m.now >= startAt(key) + giveDuration * 0.5) current.grip = -Math.max(1e-8, smooth(((giveDuration - delta) * 2) / giveDuration));
      }
    } else if (verb === 'put' && Array.isArray(key.to)) {
      current.center = between(current.center, propAt(prop, point(key.to, v(), m.meter), m.meter), smooth(delta / 1.08));
      current.grip = smooth((1.78 - delta) / 0.7);
    } else {
      const dur = length(key, 2.1);
      if (verb === 'turn' && delta > dur * 0.5) current.page++;
      const strength = fade(delta, dur);
      if (!strength) continue;
      const root = v(m.x, m.y);
      const reach = (h: number, f: number) => orient(root, m.facing, 0, -m.size * h, m.size * f);
      const to = point(key.to, reach(0.68, 0.31), m.meter);
      const aims: Record<string, V> = {
        read: reach(0.715, 0.244),
        show: to,
        turn: reach(0.715, 0.244),
        photo: reach(0.83, 0.211),
        call: orient(root, m.facing, 0.065 * m.size, -0.921 * m.size, 0),
        drink: reach(0.856, 0.119),
        scan: to,
        tap: to,
        pour: move(to, 0, -0.12 * m.size),
        use: to,
        eat: between(to, reach(0.86, 0.091), fade(delta - 0.22, dur - 0.45)),
        write: reach(0.65, 0.2),
      };
      const aim = aims[verb];
      if (aim) current.center = between(current.center, aim, strength);
      current.angle = ({ pour: -62, drink: -51, eat: -16, write: -18, read: -12, scan: 14 }[verb] ?? 0) * strength;
    }
  }
  return { items: [...slots.values()], dir };
}

export function perform(self: object, track: Track, m: Motion, troupe: Troupe, head: V, chest: V): Acting {
  const near = sideOf(m.facing);
  const { items, dir } = possessions(self, track, m, troupe, near);
  const act: Acting = { objects: items, hands: {}, nod: 0, talk: 0, lean: 0, lower: 0, turn: 0 };
  const size = m.size;
  const target = (side: Side, to: V, amount: number, grip: number) => {
    act.hands[side] = { to, amount, grip };
    const reach = Math.max(0, Math.abs(to[0] - chest[0]) - 0.21 * size);
    const down = to[1] - chest[1] + 0.05 * size;
    const need = clamp((Math.hypot(to[0] - chest[0], down, to[2] - chest[2]) / size - 0.32) * 5);
    const bend = clamp((to[0] - chest[0]) * 0.53, -size * 0.17, size * 0.17) * need * amount;
    if (Math.abs(bend) > Math.abs(act.lean)) act.lean = bend;
    act.lower = Math.max(act.lower, clamp(to[1] - chest[1] - 0.246 * size + reach * 0.39, 0, 0.38 * size) * amount);
  };
  for (const slot of items) {
    const child = slot.prop.kind === 'child',
      where = str(slot.prop.opts.where);
    if (where === 'carrier' || !slot.grip) continue;
    const two = slot.prop.hands === 2 || (child && where !== 'hip');
    for (const side of two ? [near, other(near)] : [slot.hand]) {
      const grip = two
        ? orient(slot.center, m.facing, (side === 'R' ? -1 : 1) * slot.prop.width * m.meter * 0.47, slot.prop.height * m.meter * 0.22, 0)
        : propPoint(slot.center, slot.prop.grip, slot.angle, dir, m.meter);
      target(side, grip, Math.abs(slot.grip), 0.8);
    }
  }
  for (const key of track.keys) {
    const kind = str(key.do),
      u = m.now - startAt(key),
      total = length(key, 1.7);
    if (u < 0 || u > total) continue;
    const amount = fade(u, total),
      wave = Math.sin(tau * u * 2.05);
    const hand = sideFor(key.hand, near);
    const free = act.hands[hand] ? other(hand) : hand;
    const sign = free === 'R' ? -1 : 1;
    const place = (x: number, y: number, z: number) => orient(chest, m.facing, x * size, y * size, z * size);
    const goal = point(key.to, place(0.17 * sign, -0.085, 0.36), m.meter);
    switch (kind) {
      case 'wave': {
        const start = track.at(startAt(key));
        const fixed = sideFor(key.hand, sideOf(start.facing));
        const waving = act.hands[fixed] ? other(fixed) : fixed;
        const yaw = Math.sin((start.facing * Math.PI) / 180);
        const outward = Math.abs(yaw) > 0.65 ? Math.sign(yaw) : waving === 'L' ? 1 : -1;
        const base = (m.facing * Math.PI) / 180;
        const reach = 0.254 + 0.049 * wave;
        target(
          waving,
          move(head, outward * size * reach, size * (0.048 + 0.016 * Math.cos(6 * u)), size * (0.07 + 0.032 * Math.cos(base))),
          amount,
          0,
        );
        break;
      }
      case 'point':
      case 'reach':
        target(free, goal, amount, kind === 'point' ? 0.62 : 0.08);
        break;
      case 'clap':
      case 'type':
        for (const s of ['L', 'R'] as const) {
          const side = s === 'R' ? -1 : 1;
          target(
            s,
            kind === 'clap'
              ? place(side * (0.042 + 0.034 * wave), -0.019, 0.217)
              : move(goal, side * 0.038 * size, 0.009 * size * Math.sin(33 * u + side)),
            amount,
            0.14,
          );
        }
        break;
      case 'tap':
      case 'write': {
        const item = items.find((x) => x.prop === key.thing) ?? items[0];
        target(free, move(item?.center ?? goal, 0.021 * size * wave, 0.012 * size * Math.sin(22 * u)), amount, 0.36);
        break;
      }
      case 'nod':
        act.nod = amount * Math.sin(u * tau * 1.7);
        break;
      case 'talk':
        act.talk = amount * (0.52 + 0.48 * Math.sin(u * tau * 4));
        act.nod = 0.3 * amount * wave;
        break;
    }
  }
  return act;
}
