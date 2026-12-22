/** What a smooth curve is drawn into: a 2D context after beginPath, or a Path2D. */
export interface CurveTarget {
  moveTo(x: number, y: number): void;
  bezierCurveTo(ax: number, ay: number, bx: number, by: number, x: number, y: number): void;
  closePath(): void;
}

export type Point = readonly [number, number];

function pointAt(points: readonly unknown[], i: number): Point {
  const p = points[i];
  if (!Array.isArray(p)) return [0, 0];
  const x = Number(p[0]);
  const y = Number(p[1]);
  return [Number.isFinite(x) ? x : 0, Number.isFinite(y) ? y : 0];
}

/**
 * A curve through every point (a Catmull-Rom spline, laid as cubic Béziers). Closed, it runs on from the last point
 * back to the first; open, its ends leave and reach their points straight on.
 */
export function curve(target: CurveTarget, points: readonly unknown[], close: boolean = false): void {
  const n = points.length;
  if (n === 0) return;
  const at = (i: number): Point => pointAt(points, close ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i)));
  const first = at(0);
  target.moveTo(first[0], first[1]);
  const lean = (i: number): Point => {
    const back = at(i - 1);
    const ahead = at(i + 1);
    return [(ahead[0] - back[0]) / 6, (ahead[1] - back[1]) / 6];
  };
  for (let i = 1; i < (close ? n + 1 : n); i++) {
    const [ax, ay] = at(i - 1);
    const [bx, by] = at(i);
    const [lx, ly] = lean(i - 1);
    const [mx, my] = lean(i);
    target.bezierCurveTo(ax + lx, ay + ly, bx - mx, by - my, bx, by);
  }
  if (close) target.closePath();
}
