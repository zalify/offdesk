/**
 * Point geometry for the hand-drawn looks: polyline lengths, thinning and
 * even spacing, smooth noise and wobble, dash patterns, pieces between sharp
 * corners, filled ribbons around a center line, and the coverage of a filled
 * shape (whether a point is inside, which stretches of a horizontal line lie
 * inside, where a segment crosses its edges).
 */

/** A point `[x, y]`. */
export type LookPoint = [number, number];

/** A box `[minX, minY, maxX, maxY]`. */
export type LookBox = [number, number, number, number];

/** A flattened outline: its points, whether it closes on itself, and where its sharp corners are. */
export interface LookOutline {
  points: LookPoint[];
  closed: boolean;
  /** Indexes into `points` of the corners a pen would lift at. */
  corners: number[];
}

/** Turning (radians) past which a joint without a marked corner still counts as one where an outline closes. */
export const LOOK_CORNER_TURN = 0.66;

/** Straight-line distance between two points. */
export function lookDistance(a: Readonly<LookPoint>, b: Readonly<LookPoint>): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

/** Length of a polyline. */
export function polylineSpan(points: readonly Readonly<LookPoint>[]): number {
  let total = 0;
  for (let index = 1; index < points.length; index++) total += lookDistance(points[index - 1]!, points[index]!);
  return total;
}

/** Signed area of a ring (positive when it runs counter-clockwise in y-up terms). */
export function ringArea(points: readonly Readonly<LookPoint>[]): number {
  let twice = 0;
  points.forEach(([x, y], index) => {
    const [nextX, nextY] = points[(index + 1) % points.length]!;
    twice += x * nextY - nextX * y;
  });
  return twice / 2;
}

/** The box around some outlines (`[∞, ∞, -∞, -∞]` when they are empty). */
export function outlinesBox(outlines: readonly { points: readonly Readonly<LookPoint>[] }[]): LookBox {
  const box: LookBox = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { points } of outlines)
    for (const [x, y] of points) {
      if (x < box[0]) box[0] = x;
      if (y < box[1]) box[1] = y;
      if (x > box[2]) box[2] = x;
      if (y > box[3]) box[3] = y;
    }
  return box;
}

/** True when two boxes overlap (touching is not overlapping). */
export function boxesOverlap(a: Readonly<LookBox>, b: Readonly<LookBox>): boolean {
  return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
}

/**
 * A polyline with the points that hardly bend it dropped: the ends stay,
 * and within each run the point furthest from the run's chord stays when it
 * is more than `tolerance` off it (Douglas–Peucker).
 */
export function thinPoints(points: readonly LookPoint[], tolerance: number): LookPoint[] {
  if (points.length < 3) return [...points];
  const kept = new Uint8Array(points.length);
  kept[0] = 1;
  kept[points.length - 1] = 1;
  const runs: Array<[number, number]> = [[0, points.length - 1]];
  for (let run = runs.pop(); run !== undefined; run = runs.pop()) {
    const [first, last] = run;
    const [ax, ay] = points[first]!;
    const [bx, by] = points[last]!;
    const chord = Math.hypot(bx - ax, by - ay);
    let [furthest, at] = [tolerance, -1];
    for (let index = first + 1; index < last; index++) {
      const [x, y] = points[index]!;
      const off = chord < 1e-6 ? Math.hypot(x - ax, y - ay) : Math.abs((x - ax) * (by - ay) - (y - ay) * (bx - ax)) / chord;
      if (off > furthest) [furthest, at] = [off, index];
    }
    if (at < 0) continue;
    kept[at] = 1;
    runs.push([first, at], [at, last]);
  }
  return points.filter((_point, index) => kept[index] === 1);
}

/** A polyline (or ring) with points added so none are more than `step` apart; its own points stay. */
export function stepPoints(points: readonly LookPoint[], closed: boolean, step: number): LookPoint[] {
  const spaced: LookPoint[] = [];
  const segments = closed ? points.length : points.length - 1;
  for (let index = 0; index < segments; index++) {
    const [ax, ay] = points[index]!;
    const [bx, by] = points[(index + 1) % points.length]!;
    const parts = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
    for (let part = 0; part < parts; part++) spaced.push([ax + ((bx - ax) * part) / parts, ay + ((by - ay) * part) / parts]);
  }
  const end = points.at(-1);
  if (!closed && end !== undefined) spaced.push([end[0], end[1]]);
  return spaced;
}

/** A pseudo-random value in [-1, 1) for a lattice point. */
function latticeValue(column: number, row: number, seed: number): number {
  let hash = Math.imul(column, 0x27d4eb2d) ^ Math.imul(row, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
  hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return ((hash ^ (hash >>> 16)) >>> 0) / 2147483648 - 1;
}

/** Smooth value noise in [-1, 1]: lattice values eased between whole-number points. */
export function smoothNoise(x: number, y: number, seed: number): number {
  const [column, row] = [Math.floor(x), Math.floor(y)];
  const ease = (t: number): number => t * t * (3 - 2 * t);
  const [across, down] = [ease(x - column), ease(y - row)];
  const top = latticeValue(column, row, seed) * (1 - across) + latticeValue(column + 1, row, seed) * across;
  const bottom = latticeValue(column, row + 1, seed) * (1 - across) + latticeValue(column + 1, row + 1, seed) * across;
  return top * (1 - down) + bottom * down;
}

/** A polyline shaken by smooth noise: each point moves up to `amount`, bumps about `wavelength` apart. */
export function wobblePoints(points: readonly LookPoint[], closed: boolean, amount: number, wavelength: number, seed: number, tolerance: number): LookPoint[] {
  if (!(amount > 0)) return [...points];
  const shaken = stepPoints(points, closed, Math.max(1.5, wavelength / 4)).map(([x, y]): LookPoint => [
    x + amount * smoothNoise(x / wavelength, y / wavelength, seed),
    y + amount * smoothNoise(x / wavelength + 31.7, y / wavelength - 12.3, seed ^ 0x5bd1e995),
  ]);
  return thinPoints(shaken, tolerance);
}

/** A polyline with its ends pulled out along their end segments by `before` and `after`. */
export function stretchPoints(points: readonly LookPoint[], before: number, after: number): LookPoint[] {
  if (points.length < 2) return [...points];
  const pull = (from: Readonly<LookPoint>, to: Readonly<LookPoint>, by: number): LookPoint => {
    const length = lookDistance(from, to) || 1;
    return [to[0] + ((to[0] - from[0]) / length) * by, to[1] + ((to[1] - from[1]) / length) * by];
  };
  const head = before > 0 ? [pull(points[1]!, points[0]!, before)] : [];
  const tail = after > 0 ? [pull(points.at(-2)!, points.at(-1)!, after)] : [];
  return [...head, ...points, ...tail];
}

/** The inked pieces of a polyline under a dash pattern (`dash gap dash gap …`). */
export function dashPieces(points: readonly LookPoint[], pattern: readonly number[]): LookPoint[][] {
  const pieces: LookPoint[][] = [];
  if (points.length < 2 || pattern.length === 0) return pieces;
  let [slot, left, inked] = [0, pattern[0]!, true];
  let current: LookPoint[] = [[points[0]![0], points[0]![1]]];
  for (let index = 1; index < points.length; index++) {
    let from: LookPoint = [points[index - 1]![0], points[index - 1]![1]];
    const to = points[index]!;
    let remaining = lookDistance(from, to);
    while (remaining > left) {
      const t = left / remaining;
      from = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
      remaining -= left;
      if (inked) pieces.push([...current, from]);
      current = [from];
      inked = !inked;
      slot = (slot + 1) % pattern.length;
      left = pattern[slot]!;
    }
    left -= remaining;
    if (inked) current.push([to[0], to[1]]);
  }
  if (inked && current.length > 1) pieces.push(current);
  return pieces;
}

/**
 * An outline as the strokes a pen would draw: one piece from corner to
 * corner when `atCorners` and it has corners, otherwise the whole outline
 * (a closed one runs back to its start).
 */
export function cornerPieces(outline: LookOutline, atCorners: boolean): LookPoint[][] {
  const { points, closed } = outline;
  const corners = atCorners ? outline.corners.filter((corner) => closed || (corner > 0 && corner < points.length - 1)) : [];
  if (corners.length === 0) return [closed ? [...points, points[0]!] : [...points]];
  if (!closed) return [0, ...corners].map((start, index) => points.slice(start, (corners[index] ?? points.length - 1) + 1));
  return corners.map((start, index) => {
    const end = corners[(index + 1) % corners.length]!;
    return end > start ? points.slice(start, end + 1) : [...points.slice(start), ...points.slice(0, end + 1)];
  });
}

/** How sharply a path turns (radians, 0–π) at `at`, coming from `from` and going on to `to`. */
function turnAt(from: Readonly<LookPoint>, at: Readonly<LookPoint>, to: Readonly<LookPoint>): number {
  const [inX, inY, outX, outY] = [at[0] - from[0], at[1] - from[1], to[0] - at[0], to[1] - at[1]];
  return Math.abs(Math.atan2(inX * outY - inY * outX, inX * outX + inY * outY));
}

/**
 * Reads a flattened polyline (`x y x y …`) as an outline: repeated points
 * mark corners (and are dropped), and one that ends where it starts closes.
 */
export function outlineFromPolyline(polyline: readonly number[]): LookOutline {
  const points: LookPoint[] = [];
  const corners: number[] = [];
  for (let index = 0; index + 1 < polyline.length; index += 2) {
    const [x, y] = [polyline[index]!, polyline[index + 1]!];
    const last = points.at(-1);
    if (last !== undefined && last[0] === x && last[1] === y) corners.push(points.length - 1);
    else points.push([x, y]);
  }
  const [first, end] = [points[0], points.at(-1)];
  const closed = points.length > 3 && first !== undefined && end !== undefined && first[0] === end[0] && first[1] === end[1];
  if (closed) {
    points.pop();
    if (turnAt(points.at(-1)!, first, points[1]!) > LOOK_CORNER_TURN) corners.unshift(0);
  }
  return { points, closed, corners: [...new Set(corners.filter((corner) => corner < points.length))].sort((a, b) => a - b) };
}

/** Path data through points (`M x y L x y …`, closed with `Z`). */
export function pointsPathData(points: readonly Readonly<LookPoint>[], closed: boolean, format: (value: number) => string): string {
  const [first, ...rest] = points;
  if (first === undefined) return '';
  return `M${format(first[0])} ${format(first[1])}${rest.length > 0 ? 'L' : ''}${rest.map(([x, y]) => `${format(x)} ${format(y)}`).join(' ')}${closed ? 'Z' : ''}`;
}

/** Rounds numbers for path data: tenths for drawings at board scale, finer for tiny ones. */
export function lookNumberFormat(unit: number): (value: number) => string {
  const scale = unit >= 0.5 ? 10 : unit >= 0.05 ? 100 : 1000;
  return (value) => String(Math.round(value * scale) / scale);
}

/** A round cap: points around `center` from one side of the ribbon to the other. */
function roundCap(center: Readonly<LookPoint>, from: Readonly<LookPoint>, tolerance: number): LookPoint[] {
  const [dx, dy] = [from[0] - center[0], from[1] - center[1]];
  if (Math.hypot(dx, dy) < 2 * tolerance) return [];
  return [1, 2, 3, 4, 5].map((step) => {
    const angle = (-step * Math.PI) / 6;
    return [center[0] + dx * Math.cos(angle) - dy * Math.sin(angle), center[1] + dx * Math.sin(angle) + dy * Math.cos(angle)];
  });
}

/**
 * A filled ribbon around a center line, as closed path data: `halfWidth`
 * gives the half width at each distance along the line (given the line's
 * length and its unit heading there), points are spaced `step` apart, and
 * both ends are round.
 */
export function ribbonPath(
  center: readonly LookPoint[],
  halfWidth: (along: number, length: number, heading: Readonly<LookPoint>) => number,
  step: number,
  tolerance: number,
  format: (value: number) => string,
): string {
  const line = stepPoints(thinPoints(center, tolerance), false, step);
  const length = polylineSpan(line);
  if (!(length > 0)) return '';
  const [left, right]: [LookPoint[], LookPoint[]] = [[], []];
  let along = 0;
  line.forEach((point, index) => {
    const [before, after] = [line[Math.max(0, index - 1)]!, line[Math.min(line.length - 1, index + 1)]!];
    const reach = lookDistance(before, after) || 1;
    const heading: LookPoint = [(after[0] - before[0]) / reach, (after[1] - before[1]) / reach];
    const [nx, ny] = [-heading[1], heading[0]];
    if (index > 0) along += lookDistance(line[index - 1]!, point);
    const half = halfWidth(along, length, heading);
    left.push([point[0] + nx * half, point[1] + ny * half]);
    right.push([point[0] - nx * half, point[1] - ny * half]);
  });
  right.reverse();
  return pointsPathData(
    [...thinPoints(left, tolerance * 0.7), ...roundCap(line.at(-1)!, left.at(-1)!, tolerance), ...thinPoints(right, tolerance * 0.7), ...roundCap(line[0]!, right.at(-1)!, tolerance)],
    true,
    format,
  );
}

/** An edge of a shape's outline that is not level: `[x0, y0, x1, y1]`. */
type CoverageEdge = readonly [number, number, number, number];

/**
 * Where a filled shape (one or more rings, nonzero or even-odd) covers the
 * plane. Edges are bucketed into horizontal bands so inside tests and level
 * cuts only look at the edges near the height asked about.
 */
export class ShapeCoverage {
  readonly box: LookBox;
  private readonly evenOdd: boolean;
  private readonly edges: CoverageEdge[] = [];
  private readonly bands: number[][];
  private readonly bandHeight: number;
  /** Edge tests made so far (callers keep a budget with it). */
  work = 0;

  constructor(outlines: readonly { points: readonly Readonly<LookPoint>[] }[], evenOdd: boolean) {
    this.evenOdd = evenOdd;
    this.box = outlinesBox(outlines);
    for (const { points } of outlines)
      points.forEach((point, index) => {
        const next = points[(index + 1) % points.length]!;
        if (point[1] !== next[1]) this.edges.push([point[0], point[1], next[0], next[1]]);
      });
    const count = Math.max(1, Math.min(48, Math.ceil(this.edges.length / 4)));
    this.bandHeight = (this.box[3] - this.box[1]) / count || 1;
    this.bands = Array.from({ length: count }, () => []);
    this.edges.forEach(([, y0, , y1], index) => {
      for (let band = this.bandOf(Math.min(y0, y1)); band <= this.bandOf(Math.max(y0, y1)); band++) this.bands[band]!.push(index);
    });
  }

  private bandOf(y: number): number {
    return Math.max(0, Math.min(this.bands.length - 1, Math.floor((y - this.box[1]) / this.bandHeight)));
  }

  private inside(winding: number): boolean {
    return this.evenOdd ? (winding & 1) === 1 : winding !== 0;
  }

  /** True when the point is inside the shape. */
  contains([x, y]: Readonly<LookPoint>): boolean {
    const box = this.box;
    if (!(x > box[0] && x < box[2] && y > box[1] && y < box[3])) return false;
    let winding = 0;
    const band = this.bands[this.bandOf(y)]!;
    this.work += band.length;
    for (const index of band) {
      const [x0, y0, x1, y1] = this.edges[index]!;
      if (y0 <= y === y1 <= y) continue;
      if (x0 + ((y - y0) / (y1 - y0)) * (x1 - x0) < x) winding += y1 > y0 ? 1 : -1;
    }
    return this.inside(winding);
  }

  /** The stretches `[fromX, toX]` of the level line at `y` that lie inside, left to right. */
  spans(y: number): Array<[number, number]> {
    if (!(y > this.box[1] && y < this.box[3])) return [];
    const crossings: Array<[number, number]> = [];
    const band = this.bands[this.bandOf(y)]!;
    this.work += band.length;
    for (const index of band) {
      const [x0, y0, x1, y1] = this.edges[index]!;
      if (y0 <= y !== y1 <= y) crossings.push([x0 + ((y - y0) / (y1 - y0)) * (x1 - x0), y1 > y0 ? 1 : -1]);
    }
    crossings.sort((a, b) => a[0] - b[0]);
    const stretches: Array<[number, number]> = [];
    let winding = 0;
    for (const [x, turn] of crossings) {
      const was = this.inside(winding);
      winding += turn;
      const is = this.inside(winding);
      if (!was && is) stretches.push([x, x]);
      else if (was && !is) stretches.at(-1)![1] = x;
    }
    return stretches;
  }

  /** Adds to `into` each fraction (0–1) along `a`→`b` where the segment crosses the shape's edges. */
  crossings(a: Readonly<LookPoint>, b: Readonly<LookPoint>, into: number[]): void {
    const [minY, maxY] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
    if (Math.max(a[0], b[0]) < this.box[0] || Math.min(a[0], b[0]) > this.box[2] || maxY < this.box[1] || minY > this.box[3]) return;
    const seen = new Set<number>();
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    for (let band = this.bandOf(minY); band <= this.bandOf(maxY); band++)
      for (const index of this.bands[band]!) {
        if (seen.has(index)) continue;
        seen.add(index);
        this.work += 1;
        const [x0, y0, x1, y1] = this.edges[index]!;
        const [ex, ey] = [x1 - x0, y1 - y0];
        const across = dx * ey - dy * ex;
        if (across === 0) continue;
        const [ox, oy] = [x0 - a[0], y0 - a[1]];
        const along = (ox * ey - oy * ex) / across;
        const onEdge = (ox * dy - oy * dx) / across;
        if (along > -1e-6 && along < 1 + 1e-6 && onEdge > -1e-6 && onEdge < 1 + 1e-6) into.push(along);
      }
  }
}

/**
 * The pieces of a polyline where `keep` holds, cut where it crosses the
 * edges of `covers` (`keep` is asked at the middle of each stretch between
 * crossings).
 */
export function keptPieces(points: readonly LookPoint[], covers: readonly ShapeCoverage[], keep: (point: LookPoint) => boolean): LookPoint[][] {
  const pieces: LookPoint[][] = [];
  let current: LookPoint[] = [];
  const close = (): void => {
    if (current.length > 1) pieces.push(current);
    current = [];
  };
  for (let index = 1; index < points.length; index++) {
    const [a, b] = [points[index - 1]!, points[index]!];
    const cuts: number[] = [];
    for (const cover of covers) cover.crossings(a, b, cuts);
    const stops = [...new Set([0, ...cuts.filter((t) => t > 1e-6 && t < 1 - 1e-6), 1])].sort((x, y) => x - y);
    const at = (t: number): LookPoint => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    for (let stop = 1; stop < stops.length; stop++) {
      const [from, to] = [stops[stop - 1]!, stops[stop]!];
      if (keep(at((from + to) / 2))) {
        if (current.length === 0) current.push(at(from));
        current.push(at(to));
      } else close();
    }
  }
  close();
  return pieces;
}

/** A small seeded random generator (xorshift32 over an FNV-1a hash of the seed text). */
export function seededLookRandom(seedText: string): () => number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < seedText.length; index++) hash = Math.imul(hash ^ seedText.charCodeAt(index), 0x01000193);
  let state = hash >>> 0 || 0x9e3779b9;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
}

/** Work a look may still do; once spent, the look gives up and the drawing is drawn plain. */
export class LookBudget {
  private left: number;

  constructor(total: number) {
    this.left = total;
  }

  /** Spends `amount`; false once the budget is gone. */
  spend(amount: number): boolean {
    this.left -= amount;
    return this.left >= 0;
  }

  /** True while some budget is left. */
  get open(): boolean {
    return this.left >= 0;
  }
}
