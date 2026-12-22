import { rng } from './numbers.ts';

/*
 * The outlines inside a thing painted on a backdrop, so that a person can pull their points by hand. An outline is
 * known by the path data it is drawn with: every fill, stroke and clip with that data takes the pulled one, and one
 * the film draws with other numbers is another outline. Nothing here runs until the page asks for layers or the
 * record holds points, so other films pay nothing.
 */

/** Two-by-three matrix from an outline's own units to the canvas it is drawn on, as a b c d e f. */
export type Matrix = [number, number, number, number, number, number];

/** Given an outline's data as it is drawn, the data to draw in its place; null keeps it. painted: filled or stroked, not a clip. */
export type Meet = (text: string, matrix: Matrix, painted: boolean) => string | null;

type Step = { op: string; args: readonly unknown[] } | { op: 'addPath'; inner: readonly Step[]; matrix: DOMMatrix2DInit };

interface DrawnCall {
  t: number;
  /** The backdrop's own width. */
  W: number;
  /** Draws the thing as this call did, at k times the backdrop's own pixels. */
  again: (c: CanvasRenderingContext2D, k: number) => void;
}

export interface LaidPoints {
  /** The record's value, which tells one change from another. */
  key: string;
  meet: Meet;
}

const PATH_OPS = ['moveTo', 'lineTo', 'bezierCurveTo', 'quadraticCurveTo', 'arc', 'arcTo', 'ellipse', 'rect', 'roundRect', 'closePath'] as const;
const MOST_STEPS = 60;
const MOST_CALLS = 100;
const TURN = Math.PI * 2;
export const PICTURE_MARK = 'data-film-picture';

const NativePath: typeof Path2D | null = typeof Path2D === 'function' ? Path2D : null;
const builds = new WeakMap<Path2D, Step[] | null>();
const history = new WeakMap<Element, DrawnCall[]>();
const laid = new Map<Element, LaidPoints>();
const looked = new WeakSet<Element>();
let awake = false;

const r3 = (n: number): number => Math.round(n * 1e3) / 1e3;

/** Path data written as a canvas would trace it, arcs as cubic curves. */
class PathText {
  text = '';
  open = false;
  broken = false;
  private begun = '';

  put(letter: string, numbers: readonly number[]): void {
    const written = numbers.map(r3).join(' ');
    if (letter === 'M') this.begun = written;
    this.text += letter + written;
    this.open = true;
  }

  /** A line to the point, or the start of a subpath where none is open. */
  reach(x: number, y: number): void {
    this.put(this.open ? 'L' : 'M', [x, y]);
  }

  close(): void {
    if (this.open && !this.text.endsWith('Z')) this.text += 'Z';
  }

  sweep(cx: number, cy: number, rx: number, ry: number, rotation: number, from: number, to: number, counter: boolean): void {
    const by = sweepOf(from, to, counter);
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const on = (u: number, v: number): [number, number] => [cx + cos * rx * u - sin * ry * v, cy + sin * rx * u + cos * ry * v];
    const pieces = Math.max(1, Math.ceil(Math.abs(by) / (Math.PI / 2) - 1e-6));
    const each = by / pieces;
    const handle = (4 / 3) * Math.tan(each / 4);
    const start = on(Math.cos(from), Math.sin(from));
    this.reach(start[0], start[1]);
    for (let i = 0; i < pieces; i++) {
      const a = from + i * each;
      const b = a + each;
      this.put('C', [
        ...on(Math.cos(a) - handle * Math.sin(a), Math.sin(a) + handle * Math.cos(a)),
        ...on(Math.cos(b) + handle * Math.sin(b), Math.sin(b) - handle * Math.cos(b)),
        ...on(Math.cos(b), Math.sin(b)),
      ]);
    }
    // A whole circle that is its subpath closes; one after a line does not, since Z would join it to the line's start.
    if (Math.abs(by) === TURN && this.begun === start.map(r3).join(' ')) this.text += 'Z';
  }

  box(x: number, y: number, w: number, h: number, radius: number): void {
    const r = Math.min(radius, w / 2, h / 2);
    this.open = false;
    const corners: Array<[number, number, number, number]> = [
      [x, y, 1, 1],
      [x + w, y, -1, 1],
      [x + w, y + h, -1, -1],
      [x, y + h, 1, -1],
    ];
    corners.forEach(([cx, cy, sx, sy], j) => {
      if (r > 0) this.sweep(cx + sx * r, cy + sy * r, r, r, 0, Math.PI + (j * Math.PI) / 2, 1.5 * Math.PI + (j * Math.PI) / 2, false);
      else this.reach(cx, cy);
    });
    this.text += 'Z';
  }
}

/** How far an arc turns, as a canvas reads its angles. */
function sweepOf(from: number, to: number, counter: boolean): number {
  const ahead = counter ? from - to : to - from;
  if (ahead >= TURN - 1e-6) return counter ? -TURN : TURN;
  const wrapped = ((ahead % TURN) + TURN) % TURN;
  return counter ? -wrapped : wrapped;
}

/** A rounded box's one radius: null for radii a person could not pull as one. */
function radiusOf(op: string, given: unknown): number | null {
  if (op === 'rect') return 0;
  const r = Array.isArray(given) && given.length === 1 ? given[0] : given || 0;
  return typeof r === 'number' ? r : null;
}

/** The path these steps trace, as path data; null for one that can't be pulled. */
export function outlineText(steps: readonly Step[] | null | undefined): string | null {
  if (!steps || steps.length === 0 || steps.length > MOST_STEPS) return null;
  const out = new PathText();
  for (const step of steps) {
    if (!('args' in step)) return null;
    const a = step.args.map(Number);
    switch (step.op) {
      case 'moveTo':
        out.put('M', a.slice(0, 2));
        break;
      case 'lineTo':
        out.reach(a[0]!, a[1]!);
        break;
      case 'closePath':
        out.close();
        break;
      case 'bezierCurveTo':
      case 'quadraticCurveTo': {
        if (!out.open) out.put('M', a.slice(0, 2));
        const cubic = step.op === 'bezierCurveTo';
        out.put(cubic ? 'C' : 'Q', a.slice(0, cubic ? 6 : 4));
        break;
      }
      case 'arc':
        out.sweep(a[0]!, a[1]!, a[2]!, a[2]!, 0, a[3]!, a[4]!, Boolean(step.args[5]));
        break;
      case 'ellipse':
        out.sweep(a[0]!, a[1]!, a[2]!, a[3]!, a[4]!, a[5]!, a[6]!, Boolean(step.args[7]));
        break;
      case 'rect':
      case 'roundRect': {
        const radius = radiusOf(step.op, step.args[4]);
        if (radius === null || (radius !== 0 && (a[2]! < 0 || a[3]! < 0))) return null;
        out.box(a[0]!, a[1]!, a[2]!, a[3]!, radius);
        break;
      }
      default:
        return null;
    }
  }
  return /NaN|Infinity/.test(out.text) ? null : out.text;
}

/** A path made of shifted copies of other outlines (a shape's shade, its rim of light), with those outlines as met. */
function partsMet(steps: readonly Step[], matrix: Matrix, meet: Meet): Path2D | null {
  if (NativePath === null) return null;
  const own = steps.filter((step) => step.op !== 'addPath');
  const base = own.length > 0 ? outlineText(own) : '';
  if (base === null) return null;
  let changed = false;
  const parts: Array<{ text: string; matrix: DOMMatrix2DInit }> = [];
  for (const step of steps) {
    if (!('inner' in step)) continue;
    const was = outlineText(step.inner);
    const now = was === null ? null : meet(was, matrix, false);
    if (now !== null) changed = true;
    const text = now ?? was;
    if (text === null) return null;
    parts.push({ text, matrix: step.matrix });
  }
  if (!changed) return null;
  const out = new NativePath(base);
  for (const part of parts) out.addPath(new NativePath(part.text), part.matrix);
  return out;
}

type Method = (...args: unknown[]) => unknown;
const methodOf = (owner: object, name: string): Method => Reflect.get(owner, name) as Method;

/** Runs `run`, which draws on `c`; each outline it fills, strokes or clips to is handed to `meet`, which may give data to draw instead. */
export function paintThrough(c: CanvasRenderingContext2D, meet: Meet, run: () => void): void {
  const proto = Object.getPrototypeOf(c) as object;
  let current: Step[] = [];
  let builtAt: string | null = null;
  let moved = false;
  const transform = (): Matrix => {
    const t = c.getTransform();
    return [t.a, t.b, t.c, t.d, t.e, t.f];
  };
  const native = (name: string, args: readonly unknown[]): unknown => Reflect.apply(methodOf(proto, name), c, args);
  const swaps = new Map<string, Method>();
  for (const op of PATH_OPS)
    swaps.set(op, (...args) => {
      const at = transform().join();
      if (builtAt === null) builtAt = at;
      else if (builtAt !== at) moved = true;
      current.push({ op, args });
      return native(op, args);
    });
  swaps.set('beginPath', () => {
    current = [];
    builtAt = null;
    moved = false;
    return native('beginPath', []);
  });
  for (const kind of ['fill', 'stroke', 'clip'] as const)
    swaps.set(kind, (...args) => {
      const first = args[0];
      const given = NativePath !== null && first instanceof NativePath;
      const matrix = transform();
      const steps = given ? builds.get(first) : !moved && builtAt === matrix.join() ? current : null;
      const text = outlineText(steps);
      const replaced = text === null ? null : meet(text, matrix, kind !== 'clip');
      const path = replaced !== null && NativePath !== null ? new NativePath(replaced) : given && text === null && steps ? partsMet(steps, matrix, meet) : null;
      return path === null ? native(kind, args) : native(kind, [path, ...(given ? args.slice(1) : args)]);
    });
  for (const kind of ['fill', 'stroke'] as const)
    swaps.set(kind + 'Rect', (...args) => {
      const text = outlineText([{ op: 'rect', args }]);
      // A box filled with a gradient is a glow or a shade, not a shape.
      const replaced = text === null ? null : meet(text, transform(), typeof Reflect.get(c, kind + 'Style') === 'string');
      return replaced === null || NativePath === null ? native(kind + 'Rect', args) : native(kind, [new NativePath(replaced)]);
    });
  for (const [name, swap] of swaps) Object.defineProperty(c, name, { value: swap, configurable: true, writable: true });
  try {
    run();
  } finally {
    for (const name of swaps.keys()) Reflect.deleteProperty(c, name);
  }
}

/** From now on, paths built step by step note their steps, since a ready-made path can't be read back. */
function notePaths(): void {
  if (NativePath === null) return;
  const proto = NativePath.prototype;
  for (const op of PATH_OPS) {
    const own = Reflect.get(proto, op) as Method | undefined;
    if (typeof own !== 'function') continue;
    Reflect.set(proto, op, function (this: Path2D, ...args: unknown[]) {
      const steps = builds.get(this);
      if (steps && steps.length <= MOST_STEPS) steps.push({ op, args });
      return Reflect.apply(own, this, args);
    });
  }
  const add = methodOf(proto, 'addPath');
  Reflect.set(proto, 'addPath', function (this: Path2D, other: Path2D, matrix?: DOMMatrix2DInit) {
    const mine = builds.get(this);
    const theirs = other instanceof NativePath ? builds.get(other) : null;
    builds.set(this, mine && theirs ? (matrix ? [...mine, { op: 'addPath', inner: [...theirs], matrix }] : [...mine, ...theirs]) : null);
    return Reflect.apply(add, this, [other, matrix]);
  });
  Reflect.set(
    globalThis,
    'Path2D',
    new Proxy(NativePath, {
      construct(target, args, newTarget) {
        const made = Reflect.construct(target, args, newTarget) as Path2D;
        if (args.length === 0) builds.set(made, []);
        return made;
      },
    }),
  );
}

export function wakePainted(): void {
  if (awake || NativePath === null) return;
  awake = true;
  notePaths();
}

export const paintedAwake = (): boolean => awake;

/** Called at each call that draws a thing; a second call at the same moment takes the first one's place. */
export function noteDrawn(standIn: Element, t: number, W: number, again: DrawnCall['again']): void {
  let calls = history.get(standIn);
  if (!calls) history.set(standIn, (calls = []));
  if (calls.at(-1)?.t === t) calls.pop();
  calls.push({ t, W, again });
  if (calls.length > MOST_CALLS) calls.shift();
}

/** A thing drawn since outlines were first asked for. */
export const isPaintedThing = (el: Element): boolean => history.has(el);

/** The first time a thing is drawn once awake: true once. */
export function firstLook(standIn: Element): boolean {
  if (looked.has(standIn)) return false;
  looked.add(standIn);
  return true;
}

/**
 * Marks a thing that paints a photo or video, which is never bent: `draw` draws it once on a one-pixel canvas that
 * tells of any picture it is given (a canvas or a pattern may hold a photo too).
 */
export function paintsPicture(standIn: Element, draw: (c: CanvasRenderingContext2D) => void): boolean {
  if (standIn.hasAttribute(PICTURE_MARK)) return true;
  const probe = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
  if (probe === null) return false;
  let saw = false;
  const proto = Object.getPrototypeOf(probe) as object;
  for (const name of ['drawImage', 'putImageData'])
    Object.defineProperty(probe, name, {
      value: (...args: unknown[]) => {
        saw = true;
        return Reflect.apply(methodOf(proto, name), probe, args);
      },
    });
  for (const name of ['fillStyle', 'strokeStyle']) {
    const style = Object.getOwnPropertyDescriptor(proto, name);
    if (!style?.get || !style.set) continue;
    const { get, set } = style;
    Object.defineProperty(probe, name, {
      get: () => Reflect.apply(get, probe, []),
      set: (value: unknown) => {
        if (value instanceof CanvasPattern) saw = true;
        Reflect.apply(set, probe, [value]);
      },
    });
  }
  // The film's own run of random numbers is left as it stands.
  const random = Math.random;
  Math.random = rng(1);
  try {
    draw(probe);
  } catch {
    // Told where the thing is drawn.
  } finally {
    Math.random = random;
  }
  if (saw) standIn.setAttribute(PICTURE_MARK, '');
  return saw;
}

let scratch: CanvasRenderingContext2D | null = null;

/** The outlines the call paints, each once, as data and matrix, in the order they are painted. */
function paintedBy(call: DrawnCall, k: number, seed: number): Map<string, Matrix> {
  const found = new Map<string, Matrix>();
  scratch ??= Object.assign(document.createElement('canvas'), { width: 2, height: 2 }).getContext('2d');
  const c = scratch;
  if (c === null) return found;
  c.setTransform(1, 0, 0, 1, 0, 0);
  Math.random = rng(seed);
  paintThrough(
    c,
    (text, matrix, painted) => {
      if (painted && !found.has(text)) found.set(text, matrix);
      return null;
    },
    () => {
      c.save();
      try {
        call.again(c, k);
      } finally {
        c.restore();
      }
    },
  );
  return found;
}

/**
 * The outlines painted at the thing's latest call that are also painted at its first, a middle and its last but one,
 * which are drawn at half the size with other random numbers: one that goes by the moment, the size or chance would
 * show a pull at one moment alone. W: the backdrop's own width; none until the thing has been drawn three times.
 */
export function readPainted(standIn: Element): { W: number; held: Array<{ text: string; matrix: Matrix }> } | null {
  const calls = history.get(standIn);
  const latest = calls?.at(-1);
  if (!calls || !latest) return null;
  if (calls.length < 3) return { W: latest.W, held: [] };
  const random = Math.random;
  try {
    const mine = paintedBy(latest, 1, 1);
    const others = [calls[0]!, calls[calls.length >> 1]!, calls[calls.length - 2]!].filter((call) => call !== latest).map((call, i) => paintedBy(call, 0.5, i + 2));
    const held = [...mine].filter(([text]) => others.every((other) => other.has(text))).map(([text, matrix]) => ({ text, matrix }));
    return { W: latest.W, held };
  } finally {
    Math.random = random;
  }
}

export function layPoints(standIn: Element, key: string, meet: Meet): void {
  laid.set(standIn, { key, meet });
}

export function clearLaidPoints(): void {
  laid.clear();
}

export const laidPointsOn = (standIn: Element): LaidPoints | null => laid.get(standIn) ?? null;
