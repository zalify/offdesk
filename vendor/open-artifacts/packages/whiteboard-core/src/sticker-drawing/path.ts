/**
 * Reading the line paths of a hand-drawn sticker: SVG path data (absolute or relative `M L H V C S Q T A Z`) turned
 * into straight runs, with how many points and how much length they add up to. The same reading sizes a drawing
 * (its caps count points and length) and draws it (the runs are what gets a hand-drawn wobble).
 *
 * Curves become runs of short pieces, about {@link CURVE_PIECE} long, 3 to 28 of them for a Bézier and up to 40 for
 * an arc (at least one for every seventh of a half turn). A sharp corner (a turn of more than 38°) is counted twice,
 * as a pen pauses there.
 */

/** One straight run: `[x0, y0, x1, y1, …]`. */
export type Run = number[];

/** A path read into runs. */
export interface PathRuns {
  runs: Run[];
  /** Points in all runs (a sharp corner counts twice). */
  points: number;
  /** Total length of the runs. */
  length: number;
}

/** About how long a piece of a flattened curve is. */
const CURVE_PIECE = 3.5;
/** A turn sharper than this, in radians, is a corner the pen stops at. */
const CORNER_TURN = (38 * Math.PI) / 180;
const ARGS_PER_COMMAND: Readonly<Record<string, number>> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

interface Vertex {
  x: number;
  y: number;
  /** Inside a curve: never a corner. */
  curve: boolean;
}

type Point = readonly [number, number];

const distance = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mix = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

function pieces(length: number, most: number): number {
  return Math.min(most, Math.max(3, Math.ceil(length / CURVE_PIECE)));
}

/** Signed angle from vector `a` to vector `b`, in (-π, π]. */
function angleBetween(ax: number, ay: number, bx: number, by: number): number {
  return Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
}

/** How far the pen turns at `at`, coming from `from` and going on to `to` (0: straight on, π: back). */
function turnAt(from: { x: number; y: number }, at: { x: number; y: number }, to: { x: number; y: number }): number {
  return Math.abs(angleBetween(at.x - from.x, at.y - from.y, to.x - at.x, to.y - at.y));
}

const isDigit = (char: string | undefined): boolean => char !== undefined && char >= '0' && char <= '9';

/** Where the digits starting at `from` end. */
function digitsEnd(text: string, from: number): number {
  let at = from;
  while (isDigit(text[at])) at++;
  return at;
}

/**
 * The command letters and numbers of path data, or `undefined` when it holds anything else. Spaces and commas part
 * them; a number may start with `-` (never `+`), have a fraction and an exponent.
 */
function tokensOf(path: string): (string | number)[] | undefined {
  const tokens: (string | number)[] = [];
  let at = 0;
  while (at < path.length) {
    const char = path[at]!;
    if (char === ',' || /\s/.test(char)) {
      at++;
      continue;
    }
    if (Object.hasOwn(ARGS_PER_COMMAND, char.toUpperCase())) {
      tokens.push(char);
      at++;
      continue;
    }
    const first = char === '-' ? at + 1 : at;
    const whole = digitsEnd(path, first);
    let end = path[whole] === '.' ? digitsEnd(path, whole + 1) : whole;
    // Some digit, before or after the point.
    if (end - first - (path[whole] === '.' ? 1 : 0) <= 0) return undefined;
    if (path[end] === 'e' || path[end] === 'E') {
      const sign = path[end + 1] === '-' || path[end + 1] === '+' ? 1 : 0;
      const power = digitsEnd(path, end + 1 + sign);
      if (power > end + 1 + sign) end = power;
    }
    tokens.push(Number(path.slice(at, end)));
    at = end;
  }
  return tokens;
}

/** Adds the points of a cubic Bézier from `p0` (not included) to `p3`. */
function addCubic(out: Vertex[], p0: Point, p1: Point, p2: Point, p3: Point): void {
  const count = pieces(distance(p0, p1) + distance(p1, p2) + distance(p2, p3), 28);
  for (let i = 1; i <= count; i++) {
    const t = i / count;
    const a = mix(p0, p1, t);
    const b = mix(p1, p2, t);
    const c = mix(p2, p3, t);
    const [x, y] = mix(mix(a, b, t), mix(b, c, t), t);
    out.push({ x, y, curve: i < count });
  }
}

/** Adds the points of an elliptical arc (SVG endpoint form) from `from` (not included) to `to`. */
function addArc(out: Vertex[], from: Point, radii: Point, degrees: number, large: boolean, sweep: boolean, to: Point): void {
  let rx = Math.abs(radii[0]);
  let ry = Math.abs(radii[1]);
  if (rx < 1e-6 || ry < 1e-6 || distance(from, to) < 1e-9) {
    out.push({ x: to[0], y: to[1], curve: false });
    return;
  }
  const phi = (degrees * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const hx = (from[0] - to[0]) / 2;
  const hy = (from[1] - to[1]) / 2;
  const px = cos * hx + sin * hy;
  const py = cos * hy - sin * hx;
  const grow = (px * px) / (rx * rx) + (py * py) / (ry * ry);
  if (grow > 1) {
    rx *= Math.sqrt(grow);
    ry *= Math.sqrt(grow);
  }
  const top = Math.max(0, rx * rx * ry * ry - rx * rx * py * py - ry * ry * px * px);
  const factor = (large === sweep ? -1 : 1) * Math.sqrt(top / (rx * rx * py * py + ry * ry * px * px));
  const ux = (factor * rx * py) / ry;
  const uy = (-factor * ry * px) / rx;
  const cx = cos * ux - sin * uy + (from[0] + to[0]) / 2;
  const cy = sin * ux + cos * uy + (from[1] + to[1]) / 2;
  // On the unit circle the arc runs from `a` to `b`; the sweep flag says which way round.
  const [ax, ay] = [(px - ux) / rx, (py - uy) / ry];
  const [bx, by] = [(-px - ux) / rx, (-py - uy) / ry];
  const start = angleBetween(1, 0, ax, ay);
  const shortWay = angleBetween(ax, ay, bx, by);
  const span = sweep ? (shortWay < 0 ? shortWay + 2 * Math.PI : shortWay) : shortWay > 0 ? shortWay - 2 * Math.PI : shortWay;
  const reach = Math.abs(span);
  const count = Math.max(pieces(reach * Math.max(rx, ry), 40), Math.ceil((reach * 7) / Math.PI));
  for (let i = 1; i < count; i++) {
    const angle = start + (span * i) / count;
    const ex = rx * Math.cos(angle);
    const ey = ry * Math.sin(angle);
    out.push({ x: cx + cos * ex - sin * ey, y: cy + sin * ex + cos * ey, curve: true });
  }
  out.push({ x: to[0], y: to[1], curve: false });
}

/** A traced subpath as a run: corners of the pen (not inside a curve, turning sharply) twice. */
function runOf(vertices: readonly Vertex[]): Run {
  const run: Run = [];
  vertices.forEach((vertex, i) => {
    run.push(vertex.x, vertex.y);
    const before = vertices[i - 1];
    const after = vertices[i + 1];
    if (!vertex.curve && before !== undefined && after !== undefined && turnAt(before, vertex, after) > CORNER_TURN) run.push(vertex.x, vertex.y);
  });
  return run;
}

/**
 * Reads path data into runs, or `undefined` when it is not path data, has a number past `limit` (either way, as
 * written or once relative moves are added up), or has no run of two points or more.
 */
export function readPathRuns(path: string, limit: number): PathRuns | undefined {
  const tokens = tokensOf(path);
  if (tokens === undefined) return undefined;
  const runs: Run[] = [];
  let open: Vertex[] = [];
  let pen: Point = [0, 0];
  let start: Point = [0, 0];
  let command = '';
  let lastCommand = '';
  let lastControl: Point | undefined;
  const finish = () => {
    if (open.length >= 2) runs.push(runOf(open));
    open = [];
  };
  const lineTo = (to: Point) => {
    open.push({ x: to[0], y: to[1], curve: false });
    pen = to;
  };

  for (let i = 0; i < tokens.length; ) {
    const token = tokens[i]!;
    if (typeof token === 'string') {
      command = token;
      i++;
      if (command.toUpperCase() !== 'Z') continue;
    } else if (command === '' || command.toUpperCase() === 'Z') {
      return undefined;
    }
    const upper = command.toUpperCase();
    const count = ARGS_PER_COMMAND[upper]!;
    const args = tokens.slice(i, i + count);
    if (args.length < count || args.some((arg) => typeof arg !== 'number' || !Number.isFinite(arg) || Math.abs(arg) > limit)) return undefined;
    i += count;
    const n = args as number[];
    const relative = command !== upper;
    const at = (k: number): Point => (relative ? [n[k]! + pen[0], n[k + 1]! + pen[1]] : [n[k]!, n[k + 1]!]);
    let control: Point | undefined;
    switch (upper) {
      case 'M':
        finish();
        pen = start = at(0);
        open.push({ x: pen[0], y: pen[1], curve: false });
        command = relative ? 'l' : 'L';
        break;
      case 'L':
        lineTo(at(0));
        break;
      case 'H':
        lineTo([n[0]! + (relative ? pen[0] : 0), pen[1]]);
        break;
      case 'V':
        lineTo([pen[0], n[0]! + (relative ? pen[1] : 0)]);
        break;
      case 'Z': {
        if (distance(pen, start) > 1e-6) lineTo(start);
        const first = open[0];
        const second = open[1];
        const beforeLast = open[open.length - 2];
        // A closed loop that comes back round smoothly goes on through its first piece, so no corner shows there.
        if (first && second && beforeLast && open.length > 3 && turnAt(beforeLast, first, second) <= CORNER_TURN) open.push({ ...second, curve: false });
        finish();
        open.push({ x: start[0], y: start[1], curve: false });
        pen = start;
        break;
      }
      case 'C':
      case 'S': {
        const smooth = upper === 'S';
        const reflected: Point = lastControl && (lastCommand === 'C' || lastCommand === 'S') ? [2 * pen[0] - lastControl[0], 2 * pen[1] - lastControl[1]] : pen;
        const first = smooth ? reflected : at(0);
        const second = smooth ? at(0) : at(2);
        const end = smooth ? at(2) : at(4);
        addCubic(open, pen, first, second, end);
        control = second;
        pen = end;
        break;
      }
      case 'Q':
      case 'T': {
        const quad = upper === 'Q' ? at(0) : lastControl && (lastCommand === 'Q' || lastCommand === 'T') ? ([2 * pen[0] - lastControl[0], 2 * pen[1] - lastControl[1]] as Point) : pen;
        const end = upper === 'Q' ? at(2) : at(0);
        addCubic(open, pen, mix(pen, quad, 2 / 3), mix(end, quad, 2 / 3), end);
        control = quad;
        pen = end;
        break;
      }
      case 'A': {
        const end = at(5);
        addArc(open, pen, [n[0]!, n[1]!], n[2]!, n[3] !== 0, n[4] !== 0, end);
        pen = end;
        break;
      }
    }
    lastControl = control;
    lastCommand = upper;
  }
  finish();
  if (runs.length === 0 || runs.some((run) => run.some((value) => Math.abs(value) > limit))) return undefined;
  let points = 0;
  let length = 0;
  for (const run of runs) {
    points += run.length / 2;
    for (let k = 2; k < run.length; k += 2) length += Math.hypot(run[k]! - run[k - 2]!, run[k + 1]! - run[k - 1]!);
  }
  return { runs, points, length };
}
