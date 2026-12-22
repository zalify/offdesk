import { laidLineEnds, type LaidXY } from './laid-place.ts';
import { isStrokeShape, type LaidItem, type LaidBox, type LineBend } from './laid.ts';

type Area = { width: number; height: number };
type XY = LaidXY;
export interface Chord {
  a: XY;
  b: XY;
  middle: XY;
  control: XY;
}
const mix = (a: XY, b: XY, t: number): XY => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const distance = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);
const fmt = (v: number) => Math.round(v * 1000) / 1000;
const clamp = (n: number, low: number, high: number) => fmt(Math.max(low, Math.min(high, n)));
const point = (p: XY) => fmt(p.x) + ',' + fmt(p.y);
const pixels = (p: XY, area: Area): XY => ({ x: p.x * area.width, y: p.y * area.height });

/** The handle sits halfway along the quadratic's parameter. Its coordinates are measured on the chord and its normal. */
export function chord(a: XY, b: XY, bend?: LineBend): Chord {
  const mid = mix(a, b, 0.5);
  const middle = bend?.v
    ? {
        x: a.x + bend.u * (b.x - a.x) - bend.v * (b.y - a.y),
        y: a.y + bend.u * (b.y - a.y) + bend.v * (b.x - a.x),
      }
    : mid;
  return { a, b, middle, control: mix(mid, middle, 2) };
}
export function onCurve({ a, b, control }: Chord, t: number): XY {
  return mix(mix(a, control, t), mix(control, b, t), t);
}
export function laidCurve(item: LaidItem, area: Area): Chord {
  const [a, b] = laidLineEnds(item.box ?? { x: 0, y: 0, w: 1, h: 1 }, item.points ?? ['w', 'e']);
  return chord(pixels(a, area), pixels(b, area), item.bend);
}
export function bendAt({ a, b }: Chord, handle: XY, snap = 0): LineBend | undefined {
  const x = b.x - a.x,
    y = b.y - a.y;
  const length = Math.hypot(x, y);
  if (length < 0.001) return;
  const dx = (handle.x - a.x) / length,
    dy = (handle.y - a.y) / length;
  const gap = dy * x - dx * y;
  if (Math.abs(gap) <= snap) return;
  const v = clamp(gap / length, -10, 10);
  return v ? { u: clamp((dx * x + dy * y) / length, -10, 10), v } : undefined;
}
export function bendLine(item: LaidItem, bend?: LineBend): LaidItem {
  const { bend: prior, ...rest } = item;
  return bend?.v ? { ...rest, bend } : rest;
}
export function curveBox(line: Chord): LaidBox {
  const { a, b, control } = line;
  const extent = (k: 'x' | 'y') => {
    const t = (a[k] - control[k]) / (a[k] + b[k] - 2 * control[k]);
    const values = [a[k], b[k]];
    if (t > 0 && t < 1) values.push(onCurve(line, t)[k]);
    return [Math.min(...values), Math.max(...values)] as const;
  };
  const [x, right] = extent('x'),
    [y, bottom] = extent('y');
  return { x, y, w: right - x, h: bottom - y };
}
/** Picture bounds in pixels. Using the endpoint box during a bend misses the outside of the curve. */
export function shapeBounds(item: LaidItem, area: Area): LaidBox {
  const box = item.box ?? { x: 0, y: 0, w: 1, h: 1 };
  if (item.bend && isStrokeShape(item.shape)) return curveBox(laidCurve(item, area));
  return { ...pixels(box, area), w: box.w * area.width, h: box.h * area.height };
}

/** Trim the shaft along the curve and align the arrow with its final section. */
export function lineDrawing(line: Chord, arrow: boolean, stroke: number): { d: string; head?: string } {
  const { a, b, control } = line;
  const bent = distance(mix(a, b, 0.5), line.middle) > 0.001;
  const draw = (t: number) =>
    'M' + point(a) + (bent ? ' Q' + point(mix(a, control, t)) + ' ' + point(onCurve(line, t)) : ' L' + point(mix(a, b, t)));
  if (!arrow || distance(a, b) < 0.01) return { d: draw(1) };
  const length = Math.min(4 * stroke, distance(a, b) * 0.64);
  const backAt = (d: number): number => {
    let lo = 0,
      hi = 1;
    for (let i = 0; i < 23; i++) {
      const t = (lo + hi) / 2;
      if (distance(onCurve(line, t), b) < d) hi = t;
      else lo = t;
    }
    return lo;
  };
  const base = onCurve(line, backAt(length));
  const wing = (k: number) => ({ x: base.x + k * (b.y - base.y), y: base.y - k * (b.x - base.x) });
  return { d: draw(backAt(length * (bent ? 0.7 : 0.5))), head: [b, wing(0.5), wing(-0.5)].map(point).join(' ') };
}

/** Keep a narrow pointer target around the ink, leaving objects behind a diagonal selectable. */
export function lineTarget(line: Chord, radius: number): LaidBox & { clipPath: string } {
  const { a, b, control } = line;
  const bounds = curveBox(line);
  const x = bounds.x - radius,
    y = bounds.y - radius,
    w = bounds.w + 2 * radius,
    h = bounds.h + 2 * radius;
  const steps = Math.max(12, Math.min(96, Math.ceil((distance(a, control) + distance(b, control)) / 15)));
  const outside: XY[] = [],
    inside: XY[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps,
      p = onCurve(line, t);
    const first = mix(a, control, t),
      second = mix(control, b, t);
    const k = radius / Math.max(0.001, distance(first, second));
    const dx = (second.x - first.x) * k,
      dy = (second.y - first.y) * k;
    const cap = i === 0 ? -1 : i === steps ? 1 : 0;
    const at = { x: p.x - x + cap * dx, y: p.y - y + cap * dy };
    outside.push({ x: at.x - dy, y: at.y + dx });
    inside.push({ x: at.x + dy, y: at.y - dx });
  }
  const path = [...outside, ...inside.reverse()].map((p) => fmt(p.x) + 'px ' + fmt(p.y) + 'px');
  return { x, y, w, h, clipPath: 'polygon(' + path.join(',') + ')' };
}
