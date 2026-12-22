/**
 * Shaping outlines for paint: the slow wander of a hand-drawn edge, and the
 * direction a shape mostly runs (strokes of a marker follow it).
 */

import type { Way } from './context.ts';
import { noiseTile, sampleNoise } from './noise.ts';
import type { PaintOutline } from './prepare.ts';
import type { Ring } from './raster.ts';

/**
 * Outlines scaled to pixels and set wandering: every point moved along two
 * clouds of noise, one shared by all shapes (`rough`) and one that differs
 * by `seed` (`bend`), both over a wavelength of `stride` pixels.
 */
export function wanderOutlines(outlines: readonly PaintOutline[], scale: number, stride: number, rough: number, bend: number, seed: number): Ring[] {
  const [across, down] = [noiseTile('cloud'), noiseTile('cloud2')];
  const move = (x: number, y: number): [number, number] => {
    const [u, v] = [x / stride, y / stride];
    return [
      x + stride * (rough * sampleNoise(across, u * 0.9, v * 0.9) + bend * sampleNoise(across, u * 1.7 + seed * 37, v * 1.7 + seed * 91)),
      y + stride * (rough * sampleNoise(down, u * 0.9, v * 0.9) + bend * sampleNoise(down, u * 1.7 + seed * 53, v * 1.7 + seed * 17)),
    ];
  };
  return outlines.map(({ points, closed }) => {
    const moved: [number, number][] = [];
    const segments = closed ? points.length : points.length - 1;
    for (let index = 0; index < segments; index++) {
      const [a, b] = [points[index]!, points[(index + 1) % points.length]!];
      const steps = Math.max(1, Math.ceil((Math.hypot(b[0] - a[0], b[1] - a[1]) * scale) / (7 * stride)));
      for (let step = 0; step < steps; step++) moved.push(move((a[0] + ((b[0] - a[0]) * step) / steps) * scale, (a[1] + ((b[1] - a[1]) * step) / steps) * scale));
    }
    if (!closed && points.length > 0) {
      const last = points[points.length - 1]!;
      moved.push(move(last[0] * scale, last[1] * scale));
    }
    return { points: moved, closed };
  });
}

/** The direction light falls from when a shape has none of its own. */
const RESTING_ANGLE = -1.24;

/**
 * The way a shape mostly runs: the main axis of its edges, weighted by
 * length, leaving out edges that lie along the frame (`sides`, within
 * `margin`). A shape with no clear direction leans towards a fixed slant.
 */
export function shapeWay(rings: readonly Ring[], sides: readonly [number, number, number, number], margin: number): Way {
  const sideOf = (value: number, low: number, high: number): number => (value < low + margin ? 1 : value > high - margin ? 2 : 0);
  const edges: [number, number, number, number, number][] = [];
  for (const { points } of rings)
    points.forEach((point, index) => {
      const next = points[(index + 1) % points.length]!;
      const [sideX, sideY] = [sideOf(point[0], sides[0], sides[2]), sideOf(point[1], sides[1], sides[3])];
      if ((sideX > 0 && sideX === sideOf(next[0], sides[0], sides[2])) || (sideY > 0 && sideY === sideOf(next[1], sides[1], sides[3]))) return;
      edges.push([(point[0] + next[0]) / 2, (point[1] + next[1]) / 2, Math.hypot(next[0] - point[0], next[1] - point[1]), next[0] - point[0], next[1] - point[1]]);
    });
  let [weight, meanX, meanY] = [0, 0, 0];
  for (const [x, y, length] of edges) {
    weight += length;
    meanX += x * length;
    meanY += y * length;
  }
  const total = weight || 1;
  [meanX, meanY] = [meanX / total, meanY / total];
  // Integrate the covariance over each edge. Its midpoint alone loses
  // the direction of a long edge and makes the result depend on subdivision.
  let [xx, xy, yy] = [0, 0, 0];
  for (const [x, y, length, dx, dy] of edges) {
    xx += ((x - meanX) ** 2 + dx * dx / 12) * length;
    xy += ((x - meanX) * (y - meanY) + dx * dy / 12) * length;
    yy += ((y - meanY) ** 2 + dy * dy / 12) * length;
  }
  const spread = xx + yy || 1;
  const [c, s] = [(xx - yy) / spread, (2 * xy) / spread];
  const long = Math.hypot(c, s);
  const lean = Math.max(0, 0.21 - long);
  const angle = Math.atan2(s + lean * Math.sin(RESTING_ANGLE), c + lean * Math.cos(RESTING_ANGLE)) / 2;
  return { x: Math.cos(angle), y: Math.sin(angle), long };
}

/** Rings moved by an offset (the surface's origin). */
export function shiftRings(rings: readonly Ring[], dx: number, dy: number): Ring[] {
  if (dx === 0 && dy === 0) return [...rings];
  return rings.map(({ points, closed }) => ({ closed, points: points.map(([x, y]) => [x - dx, y - dy] as const) }));
}

/** Twice the signed area of a ring (positive: clockwise on screen). */
export function ringTwiceArea(points: readonly (readonly [number, number])[]): number {
  let twice = 0;
  for (let index = 0; index < points.length; index++) {
    const [a, b] = [points[index]!, points[(index + 1) % points.length]!];
    twice += a[0] * b[1] - b[0] * a[1];
  }
  return twice;
}
