import { Drawing, bone, curve, oval, place, polygon, roundBox, type Brush, type Geometry } from './paint.ts';
import { clamp, list, move, num, point, rad, record, shadeColor, str, v, type V, type Values } from './space.ts';

const measures: Record<string, number[]> = {
  cup: [0.09, 0.09],
  glass: [0.08, 0.14],
  mug: [0.09, 0.11],
  bottle: [0.09, 0.26],
  jug: [0.16, 0.23],
  sandwich: [0.13, 0.07],
  fruit: [0.084, 0.08],
  box: [0.32, 0.24],
  bag: [0.29, 0.35],
  case: [0.43, 0.31],
  bucket: [0.25, 0.3],
  clipboard: [0.22, 0.31],
  tablet: [0.18, 0.26],
  book: [0.3, 0.21],
  paper: [0.22, 0.29],
  phone: [0.076, 0.15],
  scanner: [0.16, 0.16],
  card: [0.086, 0.054],
  keys: [0.08, 0.07],
  plate: [0.26, 0.04],
  bowl: [0.16, 0.09],
  tray: [0.44, 0.05],
  pen: [0.14, 0.012],
  fork: [0.2, 0.02],
  spoon: [0.16, 0.028],
  brush: [0.2, 0.042],
  tool: [0.31, 0.06],
  wrench: [0.33, 0.06],
  hammer: [0.32, 0.12],
  screwdriver: [0.25, 0.04],
  cane: [0.135, 0.88],
  walker: [0.54, 0.85],
  crutches: [0.18, 1.33],
};
export interface Prop {
  kind: string;
  opts: Values;
  width: number;
  height: number;
  depth: number;
  grip: V;
  tip: V;
  hands: number;
  draw(c: Brush, x: number, y: number, meter: number, look?: Values): Geometry;
}
const valid = new WeakSet<object>();
export const propOf = (value: unknown): Prop | undefined =>
  value !== null && typeof value === 'object' && valid.has(value) ? (value as Prop) : undefined;
const devices = new Set(['tablet', 'phone', 'scanner', 'clipboard', 'card', 'book', 'paper']);
const tools = new Set(['pen', 'fork', 'brush', 'tool', 'spoon', 'hammer', 'screwdriver', 'wrench']);
const handles = new Set(['case', 'bucket', 'bag']);
export function held(kind: string, options: unknown = {}): Prop {
  const opts = record(options);
  const [nativeW = 0.2, nativeH = 0.17] = measures[kind] ?? [];
  const size = list(opts.size);
  const width = clamp(num(size[0], nativeW), 0.003, 3);
  const height = clamp(num(size[1], (nativeH * width) / nativeW), 0.003, 3);
  const depth = clamp(num(size[2], Math.min(width, height)), 0.002, 3);
  const g = handles.has(kind)
    ? v(0, -height * 0.5)
    : tools.has(kind)
      ? v(-width * 0.28)
      : kind === 'mug' || kind === 'jug'
        ? v(-width * 0.66)
        : v(0, height * 0.1);
  const grip = point(opts.grip, g, 1);
  const tip = point(opts.tip, v(width * 0.5, tools.has(kind) ? 0 : -height * 0.5));
  if (Array.isArray(opts.grip)) for (let i = 0; i < 2; i++) grip[i] = grip[i]! / 1000;
  if (Array.isArray(opts.tip)) for (let i = 0; i < 2; i++) tip[i] = tip[i]! / 1000;
  const hands =
    (kind === 'box' && width >= 0.24) || (tools.has(kind) && width > 0.6) || ['tray', 'walker', 'crutches', 'book'].includes(kind) ? 2 : 1;
  const item: Prop = {
    kind,
    width,
    height,
    depth,
    grip,
    tip,
    opts,
    hands,
    draw(c, x, y, meter, look = {}) {
      const center = v(x, y - (height * meter) / 2);
      const art = new Drawing(center, Math.max(width, height) * meter, meter, 'R');
      drawProp(art, item, center, 0, 1, 0, 0);
      return art.finish().draw(c, look);
    },
  };
  valid.add(item);
  return item;
}

export function propPoint(center: V, local: V, angle: number, facing: number, meter: number): V {
  const a = angle * rad;
  return move(
    center,
    facing * meter * (local[0] * Math.cos(a) - local[1] * Math.sin(a)),
    meter * (local[1] * Math.cos(a) + local[0] * Math.sin(a)),
  );
}

/** Local object geometry and custom callbacks are in millimetres. */
export function drawProp(art: Drawing, item: Prop, center: V, angle: number, facing: number, t: number, page: number): void {
  const { kind, opts } = item;
  const w = item.width * 1000,
    h = item.height * 1000,
    scale = art.meter * 0.001;
  const color = str(opts.color, tools.has(kind) ? '#526774' : devices.has(kind) ? '#263846' : '#cb8150');
  const trim = str(opts.trim, shadeColor(color, '#22263a', 0.32)),
    fill = str(opts.fill, '#fcf0d1');
  const pos = (x: number, y: number) => propPoint(center, v(x * 0.001, y * 0.001), angle, facing, art.meter);
  function add(path: Path2D, tint = color, name = kind, detail = false) {
    return art.add(
      'held',
      name,
      tint,
      place(path, center, scale * facing, scale, angle * facing),
      center,
      Math.max(w, h) * scale * 0.58,
      detail,
    );
  }
  function callback(c: Brush, fn: unknown, x: number, y: number, width: number, height: number, index = page): void {
    if (typeof fn !== 'function') return;
    c.save();
    try {
      c.translate(center[0], center[1]);
      c.scale(scale * facing, scale);
      c.rotate(angle * rad);
      c.translate(x, y);
      fn(c, width, height, t, index);
    } finally {
      c.restore();
    }
  }
  const custom = opts.draw;
  let front: ReturnType<typeof add>;
  if (typeof custom === 'function') {
    front = add(new Path2D());
    front.after = (c) => callback(c, custom, 0, 0, w, h);
  } else if (tools.has(kind)) {
    const radius = Math.min(h * 0.26, w * 0.03);
    front = add(bone(v(-w * 0.45), v(w * 0.44), radius));
    add(bone(v(-w * 0.44), v(-w * 0.09), radius * 1.6), trim, kind, true);
    if (kind === 'hammer') add(roundBox(v(w * 0.4), w * 0.18, h, h * 0.09), '#707985');
    else if (kind === 'spoon') add(oval(v(w * 0.36), w * 0.15, h * 0.5), '#a7b7c3');
    else if (kind === 'fork') for (const y of [-0.5, 0, 0.5]) add(bone(v(w * 0.26), v(w * 0.5, y * h), radius * 0.46), '#a7b7c3');
    else if (kind === 'wrench') {
      for (const y of [-0.42, 0.42]) add(bone(v(w * 0.34), v(w * 0.48, y * h), radius * 1.14), '#a7b7c3');
    } else if (kind === 'brush') add(roundBox(v(w * 0.39), w * 0.22, h, 2), fill);
    else add(polygon(v(w * 0.36, -radius), v(w * 0.51, 0), v(w * 0.36, radius)), trim);
  } else if (devices.has(kind)) {
    front = add(roundBox(v(), w, h, Math.min(w, h) * 0.072));
    const margin = Math.min(w, h) * 0.07;
    front = add(roundBox(v(), w - 2 * margin, h - 2 * margin, margin * 0.4), fill, 'face', true);
    if (kind === 'book') add(bone(v(0, -h * 0.45), v(0, h * 0.45), margin * 0.13), trim, kind, true);
    if (kind === 'clipboard') add(roundBox(v(0, -h * 0.45), w * 0.34, h * 0.16, margin * 0.68), trim);
    if (!opts.face) {
      for (let i = 0; i < 3; i++) add(roundBox(v(0, h * (0.08 * i - 0.12)), w * (i === 2 ? 0.41 : 0.61), h * 0.025, 1), trim, kind, true);
    }
  } else if (['cup', 'mug', 'jug', 'glass', 'bottle', 'bucket', 'bowl', 'plate', 'tray'].includes(kind)) {
    const taper = kind === 'bowl' ? 0.27 : 0.42;
    if (kind === 'mug' || kind === 'jug') add(curve(v(-w * 0.37, -h * 0.3), v(-w, -h * 0.14), v(-w * 0.4, h * 0.26), w * 0.07), trim);
    if (kind === 'bucket') add(curve(v(-w * 0.44), v(0, -h * 0.98), v(w * 0.44), w * 0.028), trim);
    if (kind === 'bottle') {
      add(roundBox(v(0, -h * 0.28), w * 0.46, h * 0.45, w * 0.09));
      add(roundBox(v(0, -h * 0.45), w * 0.54, h * 0.11, w * 0.06), trim);
      front = add(roundBox(v(0, h * 0.12), w, h * 0.76, w * 0.21));
      add(roundBox(v(0, h * 0.15), w, h * 0.34, w * 0.05), fill, 'label', true);
    } else {
      const top = kind === 'bucket' ? -h * 0.19 : -h * 0.4;
      front = add(polygon(v(-w * 0.5, top), v(w * 0.5, top), v(w * taper, h * 0.46), v(-w * taper, h * 0.46)));
      add(oval(v(0, h * 0.46), w * taper, h * 0.04));
      add(oval(v(0, top), w * 0.5, h * 0.095), trim);
      add(oval(v(0, top), w * 0.43, h * 0.065), fill, 'contents', true);
    }
  } else if (kind === 'fruit') {
    front = add(oval(v(), w * 0.5, h * 0.48));
    add(oval(v(w * 0.13, -h * 0.46), w * 0.15, h * 0.065, -0.5), trim);
  } else if (kind === 'sandwich') {
    front = add(roundBox(v(), w, h, h * 0.4));
    add(roundBox(v(), w * 1.04, h * 0.28, h * 0.14), fill);
  } else if (kind === 'keys') {
    front = add(oval(v(-w * 0.35), w * 0.18));
    add(bone(v(-w * 0.31), v(w * 0.43, h * 0.28), h * 0.11), trim);
  } else {
    const handle = handles.has(kind);
    if (handle) add(curve(v(-w * 0.28, -h * 0.23), v(0, -h * 0.77), v(w * 0.28, -h * 0.23), w * 0.035), trim);
    front = add(roundBox(v(0, handle ? h * 0.12 : 0), w, handle ? h * 0.75 : h, w * 0.035));
    if (kind === 'box') {
      add(roundBox(v(), w * 0.12, h, 0), shadeColor(color, '#fff1b2', 0.45), 'tape', true);
      add(roundBox(v(0, -h * 0.39), w, h * 0.035, 0), trim, 'flap', true);
    } else add(roundBox(v(0, -h * 0.09), w, h * 0.05), trim);
  }
  const face = opts.face;
  if (typeof face === 'function') {
    const prior = front.after;
    front.after = (c) => {
      prior?.(c);
      if (kind === 'book') {
        callback(c, face, -0.45 * w, -0.45 * h, w * 0.45, h * 0.9, page * 2);
        callback(c, face, 0, -0.45 * h, w * 0.45, h * 0.9, page * 2 + 1);
      } else callback(c, face, -0.44 * w, -0.44 * h, w * 0.88, h * 0.88);
    };
  }
  art.p.tip = pos(item.tip[0] * 1000, item.tip[1] * 1000);
  art.p.grip = pos(item.grip[0] * 1000, item.grip[1] * 1000);
}
