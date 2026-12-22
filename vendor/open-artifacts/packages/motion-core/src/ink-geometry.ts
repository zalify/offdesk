/** Small vector sums for strokes drawn on the picture. */

export interface InkPoint {
  x: number;
  y: number;
}

export const minus = (a: InkPoint, b: InkPoint): InkPoint => ({ x: a.x - b.x, y: a.y - b.y });
export const plus = (a: InkPoint, b: InkPoint): InkPoint => ({ x: a.x + b.x, y: a.y + b.y });
export const times = (a: InkPoint, k: number): InkPoint => ({ x: a.x * k, y: a.y * k });
export const dot = (a: InkPoint, b: InkPoint): number => a.x * b.x + a.y * b.y;
export const cross = (a: InkPoint, b: InkPoint): number => a.x * b.y - a.y * b.x;
export const size = (a: InkPoint): number => Math.hypot(a.x, a.y);
export const gap = (a: InkPoint, b: InkPoint): number => size(minus(a, b));
export const between = (a: InkPoint, b: InkPoint, t = 0.5): InkPoint => plus(a, times(minus(b, a), t));

/** How long the stroke is, end to end along its points. */
export function pathLength(points: readonly InkPoint[]): number {
  return points.reduce((sum, point, i) => (i === 0 ? 0 : sum + gap(points[i - 1]!, point)), 0);
}

/** The cosine of the turn made at `b` going from `a` to `c`: 1 straight on, -1 straight back. */
export function bendCosine(a: InkPoint, b: InkPoint, c: InkPoint): number {
  const into = minus(b, a);
  const out = minus(c, b);
  return dot(into, out) / (size(into) * size(out) || 1);
}

/** The signed angle of the turn at `b` (radians, -π to π). */
export function bendAngle(a: InkPoint, b: InkPoint, c: InkPoint): number {
  const into = minus(b, a);
  const out = minus(c, b);
  return Math.atan2(cross(into, out), dot(into, out));
}

/** How far `point` is from the line through `a` and `b` (from `a` when they nearly meet). */
export function offLine(a: InkPoint, b: InkPoint, point: InkPoint): number {
  const along = minus(b, a);
  const length = size(along);
  return length < 1 ? gap(a, point) : Math.abs(cross(along, minus(point, a))) / length;
}

/** The points the stroke cannot lose and stay within `slack` of itself (its first and last always). */
export function keyPoints(points: readonly InkPoint[], slack: number): InkPoint[] {
  const first = points[0]!;
  const last = points[points.length - 1]!;
  let pick = -1;
  let most = slack;
  points.forEach((point, i) => {
    if (i === 0 || i === points.length - 1) return;
    const off = offLine(first, last, point);
    if (off > most) {
      most = off;
      pick = i;
    }
  });
  if (pick < 0) return [first, last];
  const head = keyPoints(points.slice(0, pick + 1), slack);
  return head.slice(0, -1).concat(keyPoints(points.slice(pick), slack));
}

/** `count` points spread evenly along the stroke. */
export function evenPoints(points: readonly InkPoint[], count: number): InkPoint[] {
  const spacing = pathLength(points) / (count - 1);
  const out: InkPoint[] = [];
  let at = 1;
  let passed = 0;
  for (let n = 0; n < count; n += 1) {
    const want = n * spacing;
    for (; at < points.length - 1; at += 1) {
      const piece = gap(points[at - 1]!, points[at]!);
      if (passed + piece >= want) break;
      passed += piece;
    }
    const from = points[at - 1]!;
    const to = points[at] ?? from;
    out.push(between(from, to, Math.min(1, (want - passed) / (gap(from, to) || 1))));
  }
  return out;
}

/** A box round the points. */
export function boundsOf(points: readonly InkPoint[]): { x: number; y: number; w: number; h: number } {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
