import { clamp, mix, num, type Values } from '../figures/space.ts';
import { rng } from '../kit/random.ts';
import { coord, type Point } from './paths.ts';

type Operation = [string, ...number[]];
type Variable = 'long' | 'tall' | 'slope' | 'dome' | 'taper';
export type Variants = Partial<Record<Variable, Point>> & { rigid?: RegExp; half?: number; base?: number };
export interface Warp {
  long: number;
  tall: number;
  rigid?: RegExp;
  pt(p: Point): Point;
  all(path: Operation[]): Operation[];
}

export function namedSeed(base: number, name: string) {
  let hash = Math.imul(base, 0x9e3779b1);
  for (const ch of name) hash = Math.imul(ch.charCodeAt(0) ^ hash, 0x1000193);
  return hash >>> 0;
}

function remap(command: Operation, convert: (p: Point) => Point): Operation {
  const [op, ...nums] = command;
  const result: Operation = [op];
  for (let i = 0; i < nums.length; i += 2) {
    const [x, y] = convert([nums[i], nums[i + 1]]);
    result.push(x, y);
  }
  return result;
}

export function warp(variants: Variants | undefined, input: Values, seed: number): Warp | null {
  if (!variants) return null;
  const next = rng(namedSeed(seed, 'vary' + String(input.kind)));
  next();
  next();
  function sample(key: Variable, base: number) {
    const span = variants?.[key];
    return num(input[key], span ? mix(span[0], span[1], next()) : base);
  }
  const long = sample('long', 1);
  const tall = sample('tall', 1);
  const lean = sample('slope', 0);
  const lift = sample('dome', 0);
  const narrow = sample('taper', 0);
  const pivot = clamp(num(variants.base), 0, 0.999);
  const radius = variants.half || 1.2;
  const pt = ([x, y]: Point): Point => {
    const altitude = clamp(-y, 0, 1.3);
    const fraction = Math.max(0, altitude - pivot) / (1 - pivot);
    const scaled = pivot === 0 ? y * tall : y + (1 - tall) * fraction;
    const skew = (Math.max(0, altitude - Math.max(0.3, pivot)) * x * lean) / 0.7;
    const top = lift * fraction ** 2 * (1 - (x / radius) ** 2);
    return [long * x * (1 - fraction * narrow), scaled + skew - top];
  };
  return { pt, long, tall, rigid: variants.rigid, all: (commands) => commands.map((command) => remap(command, pt)) };
}

const arity: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, A: 7, C: 6, S: 4, Q: 4, T: 2, Z: 0 };
const axes = (i: number) => i % 2 === 0;
export function commands(d: string) {
  const stream = d.match(/[a-z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/gi) ?? [];
  const ops: Operation[] = [];
  let origin: Point = [0, 0],
    at: Point = [0, 0],
    start: Point = [0, 0];
  let last = '',
    verb = '';
  for (let i = 0; i < stream.length; ) {
    if (/^[a-z]$/i.test(stream[i])) verb = stream[i++];
    let code = verb.toUpperCase();
    const size = arity[code];
    if (size === undefined || i + size > stream.length) return [];
    const args = stream.slice(i, i + size).map(Number);
    if (args.some((x) => !Number.isFinite(x))) return [];
    i += size;
    if (code === 'Z') {
      ops.push(['Z']);
      at = start;
      verb = '';
    } else {
      if (code === 'A') {
        args.splice(0, 5);
        code = 'L';
      }
      origin = at;
      const relative = verb === verb.toLowerCase();
      if (code === 'H' || code === 'V') {
        const q = args[0] + (relative ? at[code === 'H' ? 0 : 1] : 0);
        args.splice(0, 1, ...(code === 'H' ? [q, at[1]] : [at[0], q]));
        code = 'L';
      } else if (relative) {
        for (let k = 0; k < args.length; k++) args[k] += at[axes(k) ? 0 : 1];
      }
      if (code === 'S' || code === 'T') {
        code = code === 'S' ? 'C' : 'Q';
        const prev = ops.at(-1);
        if (last === code && prev) args.unshift(2 * origin[0] - Number(prev.at(-4)), 2 * origin[1] - Number(prev.at(-3)));
        else args.unshift(origin[0], origin[1]);
      }
      at = [args[args.length - 2], args[args.length - 1]];
      if (code === 'M') {
        start = at;
        verb = relative ? 'l' : 'L';
      }
      ops.push([code, ...args]);
    }
    last = code;
  }
  return ops;
}

export type Extents = [number, number, number, number];
export function extents(ops: Operation[]): Extents {
  const bounds: Extents = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [, ...nums] of ops)
    for (let i = 0; i < nums.length; i++) {
      const axis = i % 2;
      bounds[axis] = Math.min(bounds[axis], nums[i]);
      bounds[axis + 2] = Math.max(bounds[axis + 2], nums[i]);
    }
  return Number.isFinite(bounds[0]) ? bounds : [0, 0, 0, 0];
}

function moved(ops: Operation[], shape: Warp, point: Point | undefined) {
  const [x, y, X, Y] = extents(ops);
  const at = point ?? [(x + X) / 2, (y + Y) / 2];
  const [a, b] = shape.pt(at);
  return ops.map((cmd) => remap(cmd, ([u, w]) => [u + a - at[0], w + b - at[1]]));
}

export function outline(
  d: string,
  shape: Warp | null,
  rigid: boolean,
  pivot: Point | undefined,
  angular: boolean,
  jitter: number,
  seed: number,
) {
  const raw = commands(d);
  const path = shape ? (rigid ? moved(raw, shape, pivot) : shape.all(raw)) : raw;
  const next = rng(seed);
  const geometry = path
    .map((cmd) => {
      const [op, ...args] = cmd;
      const vertex = op === 'Q' || op === 'C';
      if (angular && vertex) return 'L' + args.slice(-2).map(coord).join(' ');
      return op + args.map((x) => String(+(x + (next() - 0.5) * 2 * jitter).toFixed(6))).join(' ');
    })
    .join('');
  return { path: geometry || d, bounds: extents(path) };
}
