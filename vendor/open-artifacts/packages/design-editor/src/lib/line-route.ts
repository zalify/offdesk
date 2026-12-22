import type { CanvasNote, Rect } from '@openartifactsai/design-core';

export type Pair = readonly [number, number];
export interface Bend {
  bendU: number;
  bendV: number;
}

export interface Shaft {
  from: Pair;
  to: Pair;
  bend: Bend | null;
}

export const INITIAL_BEND: Bend = { bendU: 0.5, bendV: -0.2 };
export const BEND_RANGE = { bendU: [-25, 125], bendV: [-75, 75] } as const;
export function noteBend(note: CanvasNote): Bend | null {
  if ((note.kind !== 'line' && note.kind !== 'arrow') || note.bendV === undefined) return null;
  return { bendU: note.bendU ?? 0.5, bendV: note.bendV };
}

const round = (value: number): number => Math.round(value * 1000) / 1000;
const pointText = (at: Pair) => at.map(round).join(' ');

/** The quadratic passes through the requested bend at t = 1/2. */
export function handleOf({ from, to, bend }: Shaft): Pair | null {
  if (!bend) return null;
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const along = 2 * bend.bendU - 0.5, across = bend.bendV * 2;
  return [from[0] + along * dx - across * dy, from[1] + along * dy + across * dx];
}

export function shaftData(shaft: Shaft, retrace = false): string {
  const handle = handleOf(shaft);
  const op = handle ? `Q ${pointText(handle)}` : 'L';
  const first = pointText(shaft.from);
  return `M ${first} ${op} ${pointText(shaft.to)}` + (retrace ? ` ${op} ${first}` : '');
}

export function readShaft(d: string): Shaft | null {
  const tokens = d.match(/[MmLlQq]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g);
  if (!tokens || /[^MmLlQq0-9eE+.,\s-]/.test(d) || !/^[Mm]$/.test(tokens[0]!)) return null;
  const op = tokens[3];
  if (op === undefined || !/^[LlQq]$/.test(op)) return null;
  const curved = op.toUpperCase() === 'Q';
  if (tokens.length !== (curved ? 8 : 6)) return null;
  const from: Pair = [Number(tokens[1]), Number(tokens[2])];
  const local = op === op.toLowerCase();
  const point = (at: number): Pair => [Number(tokens[at]) + (local ? from[0] : 0), Number(tokens[at + 1]) + (local ? from[1] : 0)];
  const to = point(tokens.length - 2);
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const length2 = dx * dx + dy * dy;
  if (!(length2 > 0 && Number.isFinite(length2))) return null;
  if (!curved) return { from, to, bend: null };
  const handle = point(4);
  if (!handle.every(Number.isFinite)) return null;
  const x = (handle[0] - from[0]) / 2, y = (handle[1] - from[1]) / 2;
  return {
    from, to,
    bend: { bendU: round(0.25 + (x * dx + y * dy) / length2), bendV: round((y * dx - x * dy) / length2) },
  };
}

/** Endpoints plus interior extrema. The control point itself can be well outside the drawing. */
export function lineLimits(shaft: Shaft): Pair[] {
  const { from, to } = shaft;
  const points = [from, to];
  const control = handleOf(shaft);
  if (!control) return points;
  for (const axis of [0, 1] as const) {
    const t = (from[axis] - control[axis]) / (from[axis] + to[axis] - 2 * control[axis]);
    if (!(t > 0 && t < 1)) continue;
    const at = (k: 0 | 1) => (1 - t) ** 2 * from[k] + 2 * t * (1 - t) * control[k] + t ** 2 * to[k];
    points.push([at(0), at(1)]);
  }
  return points;
}

/** An endpoint inside or a crossing of any side. Solve the quadratic in each axis, including tangencies. */
export function shaftTouches(shaft: Shaft, box: Rect): boolean {
  const { from, to } = shaft;
  const min: Pair = [box.x, box.y], max: Pair = [box.x + box.w, box.y + box.h];
  const between = (p: number, axis: 0 | 1) => p >= min[axis] && p <= max[axis];
  const inside = (p: Pair) => between(p[0], 0) && between(p[1], 1);
  if (inside(from) || inside(to)) return true;
  const control = handleOf(shaft);
  for (const axis of [0, 1] as const) {
    const other = axis === 0 ? 1 : 0;
    const a = control ? from[axis] - 2 * control[axis] + to[axis] : 0;
    const b = control ? 2 * (control[axis] - from[axis]) : to[axis] - from[axis];
    const crosses = (t: number) => {
      if (t < 0 || t > 1) return false;
      const v = control
        ? (1 - t) ** 2 * from[other] + 2 * (1 - t) * t * control[other] + t * t * to[other]
        : from[other] + t * (to[other] - from[other]);
      return between(v, other);
    };
    for (const side of [min[axis], max[axis]]) {
      const c = from[axis] - side;
      if (a === 0) {
        if (b !== 0 && crosses(-c / b)) return true;
      } else {
        const det = b * b - 4 * a * c;
        if (det < 0) continue;
        // Use the other root's product for nearly straight curves to avoid subtracting close numbers.
        const q = -0.5 * (b + (b < 0 ? -1 : 1) * Math.sqrt(det));
        if (crosses(q / a) || (q !== 0 && crosses(c / q))) return true;
      }
    }
  }
  return false;
}

export function shaftFor(note: CanvasNote, points: readonly Pair[]): Shaft | null {
  const bend = noteBend(note);
  return bend && points.length === 2 ? { from: points[0]!, to: points[1]!, bend } : null;
}

export type LineGrip = 'from' | 'bend' | 'to';

/** Point on the stroke, halfway in parameter space. */
export function gripPoint(line: Shaft, grip: LineGrip): Pair {
  if (grip !== 'bend') return line[grip];
  const { from, to } = line;
  const { bendU, bendV } = line.bend ?? { bendU: 0.5, bendV: 0 };
  const dx = to[0] - from[0], dy = to[1] - from[1];
  return [from[0] + bendU * dx - bendV * dy, from[1] + bendU * dy + bendV * dx];
}

/** Endpoint moves preserve the relative bend. Moving the bend projects onto the line and its normal. */
export function moveGrip(line: Shaft, grip: LineGrip, at: Pair, snap = false): Shaft {
  const { from, to } = line;
  if (grip !== 'bend') {
    const fixed = grip === 'from' ? to : from;
    const dx = at[0] - fixed[0], dy = at[1] - fixed[1];
    const length = Math.hypot(dx, dy);
    if (length < 0.01) return line;
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    const point = snap ? [fixed[0] + length * Math.cos(angle), fixed[1] + length * Math.sin(angle)] : at;
    return { ...line, [grip]: point.map(round) };
  }
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const norm = dx ** 2 + dy ** 2;
  if (!norm) return line;
  const x = at[0] - from[0], y = at[1] - from[1];
  const limit = (n: number, [min, max]: readonly [number, number]) => round(Math.min(max / 100, Math.max(min / 100, n)));
  const bendU = snap ? 0.5 : limit((dx * x + dy * y) / norm, BEND_RANGE.bendU);
  const bendV = limit((dx * y - dy * x) / norm, BEND_RANGE.bendV);
  return { from, to, bend: Math.abs(bendV) < 0.005 ? null : { bendU, bendV } };
}
