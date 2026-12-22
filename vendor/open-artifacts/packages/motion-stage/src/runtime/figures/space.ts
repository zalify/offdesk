/** Screen x and y plus depth towards the camera, in the same units. */
export type V = [number, number, number];
export type PointMap = Record<string, V>;
export type Side = 'L' | 'R';
export type Values = Record<string, unknown>;
export const sides: readonly Side[] = ['L', 'R'];
export const rad = Math.PI / 180;
export const tau = Math.PI * 2;
export const clamp = (x: number, a = 0, b = 1): number => Math.min(b, Math.max(a, x));
export const mix = (a: number, b: number, f: number): number => a + (b - a) * f;
export const smooth = (t: number): number => clamp(t) ** 2 * (3 - 2 * clamp(t));
export const num = (n: unknown, fallback = 0): number => (typeof n === 'number' && Number.isFinite(n) ? n : fallback);
export const str = (s: unknown, fallback = ''): string => (typeof s === 'string' && s ? s : fallback);
export function record(x: unknown): Values {
  return x !== null && typeof x === 'object' && !Array.isArray(x) ? (x as Values) : {};
}
export const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : value == null ? [] : [value]);
export const sideOf = (facing: number): Side => (Math.sin(facing * rad) > 1e-6 ? 'R' : 'L');
export const other = (s: Side): Side => (s === 'L' ? 'R' : 'L');
export const sign = (s: Side): number => (s === 'L' ? 1 : -1);
export const v = (x = 0, y = 0, z = 0): V => [x, y, z];
export const add = (a: V, b: V): V => v(a[0] + b[0], a[1] + b[1], a[2] + b[2]);
export const sub = (a: V, b: V): V => v(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const mul = (a: V, r: number): V => v(a[0] * r, a[1] * r, a[2] * r);
export const move = (a: V, x: number, y: number, z = 0): V => v(a[0] + x, a[1] + y, a[2] + z);
export const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const len = (a: V): number => Math.hypot(...a);
export const unit = (a: V, otherwise: V = v(1)): V => (len(a) < 1e-7 ? otherwise : mul(a, 1 / len(a)));
export const between = (a: V, b: V, t: number): V => v(mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t));
export const yaw = (a: V, angle: number): V => {
  const c = Math.cos(angle * rad),
    s = Math.sin(angle * rad);
  return v(c * a[0] + s * a[2], a[1], -s * a[0] + c * a[2]);
};
export function orient(origin: V, facing: number, across: number, down: number, ahead: number): V {
  return add(origin, yaw(v(across, down, ahead), facing));
}
export const point = (input: unknown, alt: V, scale = 1): V =>
  Array.isArray(input) ? v(num(input[0], alt[0]), num(input[1], alt[1]), num(input[2], alt[2] / scale) * scale) : alt;

/** The joint is on a circle perpendicular to the root-to-target line. Resolve its bend towards a preferred pole. */
export function hinge(origin: V, goal: V, first: number, second: number, pole: V): { tip: V; joint: V; miss: number } {
  const delta = sub(goal, origin);
  const span = len(delta);
  const axis = unit(delta, v(0, 1));
  const d = clamp(span, Math.max(0.00001, Math.abs(first - second) + 0.000001), first + second);
  const axial = (d * d + first * first - second * second) / (2 * d);
  const height = Math.sqrt(Math.max(0, first * first - axial * axial));
  const project = (direction: V) => sub(direction, mul(axis, dot(direction, axis)));
  const radial = unit(project(pole), unit(project(Math.abs(axis[0]) > 0.9 ? v(0, 0, 1) : v(1))));
  const joint = add(add(origin, mul(axis, axial)), mul(radial, height));
  return { joint, tip: add(origin, mul(axis, d)), miss: Math.abs(span - d) };
}

export const shadeColor = (color: string, target: string, amount: number): string => {
  const rgb = (value: string) => {
    if (/^#[a-f0-9]{3}$/i.test(value))
      value =
        '#' +
        value
          .slice(1)
          .split('')
          .map((x) => x + x)
          .join('');
    return /^#[a-f0-9]{6}$/i.test(value) ? parseInt(value.slice(1), 16) : null;
  };
  const a = rgb(color),
    b = rgb(target);
  if (a === null || b === null) return color;
  return (
    '#' +
    [16, 8, 0]
      .map((shift) =>
        Math.round(mix((a >> shift) & 255, (b >> shift) & 255, clamp(amount)))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
};

export type Notice = (line: string) => void;
export function notices() {
  const lines = new Set<string>();
  return {
    add: (line: string) => {
      if (lines.size < 32) lines.add(line);
    },
    read: () => [...lines],
  };
}
