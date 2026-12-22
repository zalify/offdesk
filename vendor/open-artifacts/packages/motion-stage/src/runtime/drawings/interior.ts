import { between, clamp, dot, mix, num, v, type V } from '../figures/space.ts';
import { rgb, type Lamp, type Lighting } from './illumination.ts';
import type { CameraFloor } from './perspective.ts';
import { svg } from './paths.ts';

type Wall = 'back' | 'left' | 'right';
type Span = readonly [number, number];
interface Pane {
  wall: Wall;
  at: Span;
  y: Span;
  sky?: string;
  land?: string;
  bars?: Span;
  glow?: number;
  curtains?: string;
}
interface Interior {
  x: number;
  z: number;
  w: number;
  h: number;
  d: number;
  walls: string;
  floor: string;
  trim: string;
  ceiling: string;
  dado: number;
  boards: number;
  windows: Pane[];
}
type Surface = (u: number, v: number) => V;
interface Side {
  point: Surface;
  ends: Span;
  normal: V;
}
type Pigment = string | { value: string; opacity: number };
const middle = ([a, b]: Span) => 0.5 * (a + b);
const pad = ([a, b]: Span, extra: number): Span => [a - extra, b + extra];
const bound = (span: Span, ends: Span): Span => [clamp(num(span[0]), ...ends), clamp(num(span[1]), ...ends)];
const strip = (c: number, w: number): Span => [c - w, c + w];
function corners(plane: Surface, [a, b]: Span, [lo, hi]: Span) {
  return [plane(a, lo), plane(b, lo), plane(b, hi), plane(a, hi)];
}

let sequence = 0;
class Paint {
  private defs: SVGDefsElement;
  private ground: CameraFloor;
  private root: SVGElement;
  private key: string;
  constructor(g: CameraFloor, parent: SVGElement, key: string) {
    this.ground = g;
    this.root = parent;
    this.key = key;
    parent.replaceChildren();
    this.defs = svg('defs', parent);
  }
  area(points: V[], fill: string) {
    const face = svg('path', this.root);
    face.setAttribute('d', this.ground.path(points));
    face.style.fill = fill;
  }
  ramp(a: V, b: V, colour: (point: V) => Pigment) {
    const gradient = svg('linearGradient', this.defs);
    gradient.id = this.key + '-' + this.defs.childElementCount;
    gradient.setAttribute('gradientUnits', 'userSpaceOnUse');
    const screen = (u: number) => this.ground.p(...between(a, b, u));
    let left = 0,
      right = 1;
    while (left < 1 && !screen(left)) left += 0.05;
    while (right > left && !screen(right)) right -= 0.05;
    const [x, y] = screen(left) ?? [0, 0];
    const [x2, y2] = screen(right) ?? [1, 0];
    const dx = x2 - x,
      dy = y2 - y;
    for (const [name, value] of Object.entries({ x1: x, y1: y, x2, y2 })) gradient.setAttribute(name, '' + value);
    // Equal distances along the wall become unequal intervals in the projected gradient.
    for (let sample = 0; sample <= 6; sample++) {
      const t = mix(left, right, sample / 6);
      const position = screen(t);
      const p = position ? ((position[0] - x) * dx + (position[1] - y) * dy) / (dx * dx + dy * dy || 1) : sample / 6;
      const ink = colour(between(a, b, t));
      const stop = svg('stop', gradient);
      stop.setAttribute('offset', clamp(p).toFixed(4));
      stop.setAttribute('stop-color', typeof ink === 'string' ? ink : ink.value);
      stop.setAttribute('stop-opacity', String(typeof ink === 'string' ? 1 : ink.opacity));
    }
    return 'url(#' + gradient.id + ')';
  }
  shadow(a: V, b: V, density: number) {
    const axis = a[1] !== b[1] ? 1 : 0;
    return this.ramp(a, b, (p) => ({
      value: '#1c0e16',
      opacity: density * ((b[axis] - p[axis]) / (b[axis] - a[axis])) ** 2,
    }));
  }
}

class Room {
  private shape: Interior;
  private sides: Record<Wall, Side>;
  private windows: Pane[];
  private span: Span;
  private run: Span;
  private id = 'room-' + ++sequence;
  private connected?: { ground: CameraFloor; lighting: Lighting; lamps: Lamp[] };
  constructor(options: Partial<Interior> = {}) {
    const room = (this.shape = {
      x: 0,
      z: 0,
      w: 7,
      h: 2.6,
      d: 6,
      windows: [],
      walls: '#e8d2b4',
      trim: '#fff4e0',
      ceiling: '#f1e6d6',
      floor: '#b9794d',
      dado: 0,
      boards: 0.24,
      ...options,
    });
    const across = (this.span = strip(room.x, room.w / 2));
    const away = (this.run = [room.z, room.z + room.d]);
    const side = (x: number, sign: number): Side => ({ point: (z, y) => v(x, y, z), normal: v(sign), ends: away });
    this.sides = {
      left: side(across[0], 1),
      right: side(across[1], -1),
      back: { point: (x, y) => v(x, y, away[1]), normal: v(0, 0, -1), ends: across },
    };
    this.windows = room.windows.map((entry) => {
      if (!Object.hasOwn(this.sides, entry.wall)) throw new Error('kit.room: choose left, right or back for a window wall.');
      if (!Array.isArray(entry.at) || !Array.isArray(entry.y))
        throw new Error('kit.room: provide a pair of coordinates for both at and y.');
      const at = bound(entry.at, pad(this.sides[entry.wall].ends, -0.1));
      const y = bound(entry.y, [0.05, room.h - 0.05]);
      if (at.some((x, i) => x !== entry.at[i] || y[i] !== entry.y[i]))
        console.warn('kit.room: clipped a window to the ' + entry.wall + ' wall.');
      return { ...entry, at, y };
    });
  }
  get() {
    return this.shape;
  }
  on(ground: CameraFloor, lighting: Lighting) {
    if (!ground?.camera || !lighting?.lit) throw new Error('kit.room: use .on(kit.ground({view}), kit.light()).');
    const key = JSON.stringify(this.shape);
    const lights = lighting.get();
    const lamps = this.windows.map(({ wall, at, y, glow }) => {
      const { point, normal } = this.sides[wall];
      const center = point(middle(at), middle(y));
      return {
        x: center[0] + 1.6 * normal[0],
        z: center[2] + 1.6 * normal[2],
        y: center[1],
        power: 0,
        room: key,
        glow,
        reach: 0.62 * this.shape.d,
        color: lights.color,
      };
    });
    lights.lamps = [...lights.lamps.filter((l) => l.room !== key), ...lamps];
    this.connected = { ground, lighting, lamps };
    this.roomLight();
    return this;
  }
  private roomLight() {
    if (!this.connected) throw new Error('kit.room: connect the room to a camera and light before drawing.');
    const { lighting, lamps } = this.connected;
    for (const lamp of lamps) {
      lamp.power = (lamp.glow ?? lighting.strength()) * 0.8;
      lamp.color = lighting.get().color;
    }
    return this.connected;
  }
  private pane(fill: Paint, entry: Pane, sun: Lighting) {
    const { at, y, wall, bars = [2, 2] } = entry;
    const { point, normal } = this.sides[wall];
    const center = middle(at),
      trim = this.shape.trim;
    const sky = rgb(entry.sky || '#fff3d2'),
      land = rgb(entry.land || '#a9c9cf');
    // Interpolate the window colours in byte space so half-way values round to the brighter stop.
    const exterior = fill.ramp(point(center, y[1]), point(center, y[0]), (pt) => {
      const distance = (y[1] - pt[1]) / (y[1] - y[0] || 1);
      const channels = sky.map((channel, i) => Math.round(mix(Math.round(255 * channel), Math.round(255 * land[i]), distance)));
      return 'rgb(' + channels.join(',') + ')';
    });
    fill.area(corners(point, pad(at, 0.08), pad(y, 0.08)), trim);
    fill.area(corners(point, at, y), exterior);
    bars.forEach((count, axis) => {
      const region = axis ? y : at;
      for (let i = 1; i < Math.min(128, count); i++) {
        const bar = strip(mix(...region, i / count), 0.025);
        fill.area(corners(point, axis ? at : bar, axis ? bar : y), trim);
      }
    });
    if (entry.curtains)
      for (const sign of [-1, 1]) {
        const center = (sign < 0 ? at[0] : at[1]) + sign * 0.2;
        const cloth = strip(center, 0.25);
        fill.area(
          corners(point, cloth, [Math.max(0.1, y[0] - 0.4), y[1] + 0.18]),
          sun.lit(entry.curtains, normal, point(cloth[0], 1.5), true),
        );
      }
  }
  draw(parent: SVGElement) {
    const { ground: g, lighting: sun } = this.roomLight();
    const paint = new Paint(g, parent, this.id);
    const [left, right] = this.span;
    const [near, far] = this.run;
    const { h, dado, boards, walls, floor, ceiling, trim } = this.shape;
    const z = clamp(g.get().z + 1, middle(this.run), far);
    const flat =
      (y: number): Surface =>
      (x, depth) =>
        v(x, y, depth);
    const ink = (c: string, n: V) => (at: V) => sun.lit(c, n, at, true);
    for (const y of [h, 0]) {
      const surface = flat(y);
      const gradient = paint.ramp(surface(left, z), surface(right, z), ink(y ? ceiling : floor, v(0, y ? -1 : 1)));
      paint.area(corners(surface, this.span, this.run), gradient);
    }
    if (boards >= 0.05) {
      for (let i = 1; i <= 4096 && left + boards * i < right; i++) {
        const u = left + i * boards;
        paint.area(corners(flat(0), [u, u + 0.012], this.run), 'rgba(30,14,16,.34)');
      }
    }
    for (const [name, { point, normal, ends }] of Object.entries(this.sides)) {
      const [start, end] = ends;
      const center = name === 'back' ? middle(ends) : z;
      if (!g.sees(normal, point(center, h / 2))) continue;
      const gradient = paint.ramp(point(start, 1.3), point(end, 1.3), ink(walls, normal));
      paint.area(corners(point, ends, [0, h]), gradient);
      if (dado) {
        paint.area(corners(point, ends, [0, dado]), 'rgba(60,30,40,.2)');
        paint.area(corners(point, ends, strip(dado, 0.02)), trim);
      }
      const corner = paint.shadow(point(center, 0), point(center, 0.55), 0.42);
      paint.area(corners(point, ends, [0, 0.55]), corner);
      if (name === 'back') {
        for (const x of [left, right]) {
          const toward = x + (x === left ? 0.9 : -0.9);
          paint.area(corners(point, [x, toward], [0, h]), paint.shadow(point(x, 1.3), point(toward, 1.3), 0.3));
        }
      }
    }
    for (const window of this.windows) {
      const { normal, point } = this.sides[window.wall];
      if (g.sees(normal, point(middle(window.at), middle(window.y)))) this.pane(paint, window, sun);
    }
    return this;
  }
  sun(parent: SVGElement) {
    const { lighting, ground: g } = this.roomLight();
    parent.replaceChildren();
    const strength = lighting.strength();
    if (!strength) return this;
    const [dx, dz] = lighting.cast();
    for (const { wall, at, y } of this.windows) {
      const side = this.sides[wall];
      if (dot(side.normal, lighting.dir()) >= 0) continue;
      const hit: Surface = (along, h) => {
        const [x, , z] = side.point(along, h);
        return v(clamp(x + h * dx, ...this.span), 0, clamp(z + h * dz, ...this.run));
      };
      for (const [grow, weight] of [
        [0.22, 0.12],
        [0.11, 0.14],
        [0, 0.3],
      ]) {
        const path = g.path(corners(hit, pad(at, grow), pad(y, grow)));
        if (!path) continue;
        const pool = svg('path', parent);
        pool.style.fill = lighting.get().color;
        pool.style.opacity = String(weight * strength);
        pool.setAttribute('d', path);
      }
    }
    return this;
  }
}
export const room = (options?: Partial<Interior>) => new Room(options);
