import { add, between, clamp, list, mix, num, point, record, smooth, str, sub, v, yaw, type Side, type V, type Values } from './space.ts';

interface Anchor {
  offset: V;
  origin: number;
}
interface Sample {
  stamp: number;
  x: number;
  y: number;
  size: number;
  facing: number;
  anchors: Map<string, Anchor>;
  options: Values;
  key: Values;
  expression: Values;
  pose: Values;
  posture: string;
}
export interface Motion {
  now: number;
  x: number;
  y: number;
  size: number;
  facing: number;
  meter: number;
  stride: number;
  phase: number;
  lift: number;
  move: string;
  pace: number;
  opts: Values;
  face: Values;
  pose: Values;
  post(name: string): number;
  target(name: string, base: V): V;
  changes: Set<string>;
  steps(side: Side, offset?: number): { forward: number; up: number };
}

const positions = /^(?:head|chest|hips|nose|tailTip|trunkTip|(?:foot|toe|hand|knee|elbow|hind|fore)(?:R|L|Near|Far))$/;
const decelerate = (t: number): number =>
  t < 0.13 ? (t * t) / (0.26 * 0.87) : t > 0.87 ? 1 - (1 - t) ** 2 / (0.26 * 0.87) : (t - 0.065) / 0.87;
const turn = (a: number, b: number, t: number): number => a + (((((b - a + 180) % 360) + 360) % 360) - 180) * t;
const gestures = new Set([
  'clap',
  'wave',
  'talk',
  'nod',
  'point',
  'reach',
  'type',
  'take',
  'give',
  'put',
  'drink',
  'eat',
  'write',
  'turn',
  'use',
  'call',
  'tap',
  'scan',
  'photo',
  'pour',
  'show',
  'read',
]);
const ease = (curve: unknown, u: number): number =>
  typeof curve === 'function'
    ? clamp(num(curve(u), u))
    : curve === 'linear'
      ? u
      : curve === 'in'
        ? u * u
        : curve === 'out'
          ? 1 - (1 - u) ** 2
          : smooth(u);
function tendency(a: Values, b: Values, u: number): Values {
  const out: Values = { ...a };
  for (const [id, next] of Object.entries(b)) {
    if (typeof next === 'number') out[id] = mix(num(a[id]), next, u);
    else if (Array.isArray(next) && Array.isArray(a[id])) {
      const prev = a[id];
      out[id] = next.map((n, i) => mix(num(prev[i]), num(n), u));
    } else if (u > 0.5) out[id] = next;
  }
  return out;
}

/** Carry authored handles in the torso's local basis, so translating, scaling and turning a held pose stay coherent. */
export function action(keys: unknown, height: number, animal = false) {
  const series = list(keys)
    .map(record)
    .sort((a, b) => num(a.t) - num(b.t));
  if (!series.length) series.push({});
  const samples: Sample[] = [];
  for (const key of series) {
    const previous = samples.at(-1);
    const stamp = Math.max(0, num(key.t));
    const x = num(key.x, previous?.x ?? 0),
      y = num(key.y, previous?.y ?? 0);
    const size = clamp(num(key.tall, num(key.meter, (previous?.size ?? height * 200) / height) * height), 0.1, 1e6);
    const facing = num(key.facing, previous?.facing ?? 0);
    const reset = key.rest === true || record(key.pose).rest === true;
    const anchors = new Map(reset ? [] : previous?.anchors);
    const pose = { ...(reset ? {} : previous?.pose), ...record(key.pose) };
    for (const [handle, value] of Object.entries(record(key.pose))) {
      if (!positions.test(handle)) continue;
      if (value === null) anchors.delete(handle);
      else if (Array.isArray(value)) {
        const q = point(value, v(x, y), size / height);
        anchors.set(handle, { origin: facing, offset: v((q[0] - x) / size, (q[1] - y) / size, q[2] / size) });
      }
    }
    const kind = str(key.do);
    const posture = kind && (animal || !gestures.has(kind)) ? kind : (previous?.posture ?? 'stand');
    const options = { ...previous?.options, ...key };
    if (key.look !== undefined) pose.look = key.look;
    samples.push({
      stamp,
      x,
      y,
      size,
      facing,
      anchors,
      pose,
      expression: { ...previous?.expression, ...record(key.face) },
      key,
      options,
      posture,
    });
  }
  function at(now: number): Motion {
    const i = samples.findIndex((frame) => frame.stamp > now);
    const a = samples[i < 0 ? samples.length - 1 : Math.max(0, i - 1)]!,
      b = samples[i < 0 ? samples.length - 1 : i]!;
    const dt = b.stamp - a.stamp;
    const u = dt > 0 ? clamp((now - a.stamp) / dt) : 0;
    const change = ease(b.key.ease, u);
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const distance = Math.hypot(dx, dy, (b.size - a.size) * 1.3);
    const mean = (a.size + b.size) / 2;
    const velocity = distance / mean / Math.max(0.01, dt);
    const mode = str(b.key.move, animal ? (velocity > 4.6 ? 'run' : velocity > 2 ? 'trot' : 'walk') : 'walk');
    const jumping = mode === 'jump' || mode === 'hop';
    const flight = mode === 'fly' || mode === 'swim' || mode === 'glide' || mode === 'slide';
    const moving = distance > 0.01;
    const run = mode === 'run' || mode === 'canter';
    const step = (animal ? (run ? 1.55 : 0.78) : run ? 0.58 : 0.32) * mean;
    const count = Math.max(1, Math.round(distance / step));
    const p = flight || jumping || b.key.ease !== undefined ? change : decelerate(u);
    const pace = moving ? Math.min(1, Math.min(p, 1 - p) * count * 3) : 0;
    const phase = p * count;
    const size = mix(a.size, b.size, p);
    const x = mix(a.x, b.x, p);
    const stride = distance / count;
    const swing = jumping ? Math.max(0, 1 - ((u - 0.5) / 0.4) ** 2) : 0;
    const lift = jumping
      ? num(b.key.height, (animal ? 0.65 : 0.24) * size) * swing -
        size * 0.055 * (Math.sin(Math.PI * clamp(u / 0.13)) + Math.sin(Math.PI * clamp((1 - u) / 0.13)))
      : 0;
    const y = mix(a.y, b.y, p) - lift;
    const heading = num(b.key.heading, Math.abs(dx) > 0.15 * distance ? (dx < 0 ? -90 : 90) : dy < 0 ? 180 : 0);
    const authored = turn(a.facing, b.facing, change);
    const facing = moving && !flight ? turn(authored, heading, smooth(Math.min(1, p * 6, (1 - p) * 6))) : authored;
    const origin = v(x, y);
    const resolve = (handle: Anchor | undefined, base: V) =>
      handle ? add(origin, yaw(v(handle.offset[0] * size, handle.offset[1] * size, handle.offset[2] * size), facing - handle.origin)) : base;
    const changes = new Set([...a.anchors.keys(), ...b.anchors.keys()]);
    return {
      x,
      y,
      size,
      meter: size / height,
      now,
      facing,
      move: mode,
      lift,
      pace,
      phase,
      stride: flight ? 0 : stride * pace,
      opts: change < 0.5 ? a.options : b.options,
      pose: tendency(a.pose, b.pose, change),
      face: tendency(a.expression, b.expression, change),
      post: (name) => mix(+(a.posture === name), +(b.posture === name), change),
      changes,
      target(name, base) {
        const first = resolve(a.anchors.get(name), base),
          second = resolve(b.anchors.get(name), base);
        const result = between(first, second, change);
        if (/^hand/.test(name)) result[1] -= Math.min(0.06 * size, Math.hypot(...sub(first, second)) * 0.14) * Math.sin(change * Math.PI);
        return result;
      },
      steps(side, offset = 0) {
        if (!moving || flight) return { forward: 0, up: 0 };
        if (jumping) return { forward: (side === 'L' ? 1 : -1) * size * 0.14 * swing, up: size * 0.1 * swing };
        // During support the contact is fixed in world space. Only the swinging foot advances to its next contact.
        const parity = side === 'L' ? 0 : 1;
        const n = phase + offset;
        const swingAt = Math.floor((n - parity) / 2) * 2 + parity;
        const f = clamp(n - swingAt);
        const last = swingAt <= 1 ? 0 : clamp(swingAt - 0.5, 0, count),
          next = swingAt < 0 ? 0 : swingAt >= count - 2 ? count : clamp(swingAt + 1.5, 0, count);
        const ground = mix(last, next, smooth(f));
        const up = Math.sin(Math.PI * f) * (run ? 0.13 : animal ? 0.14 : 0.065) * size;
        return { forward: (ground - phase) * stride, up };
      },
    };
  }
  return { keys: series, at };
}
