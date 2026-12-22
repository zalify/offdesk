import { add, between, dot, len, mul, num, rad, sub, tau, v, type V, type Values } from '../figures/space.ts';

export interface View {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  lens: number;
  ortho: number;
  horizon: number;
}
export type ViewInput = Partial<View> | ((time: number) => Partial<View>);
export interface Block {
  x: number;
  y?: number;
  z: number;
  w: number;
  h: number;
  d: number;
}
export interface Panel {
  d: string;
  n: V;
  mid: V;
  far: number;
}

type Vertex = readonly number[];
type XY = [number, number];
const near = 0.25;
export const units = 285;
const digits = (n: number) => n.toFixed(1);

function point(position: Vertex): V {
  return position.length === 2 ? v(position[0], 0, position[1]) : v(...position);
}

const standard: View = {
  lens: 35,
  ortho: 0,
  horizon: 0.5,
  yaw: 0,
  pitch: 0,
  roll: 0,
  x: 0,
  z: 0,
  y: 1.6,
};

export class Projection {
  private pose: View;
  private eye: V;
  private right: V;
  private up: V;
  private forward: V;
  private focal: number;
  private cosine: number;
  private sine: number;
  private width: number;
  private height: number;

  constructor(width: number, height: number, view: ViewInput, time: number) {
    const state = { ...standard };
    const input = typeof view === 'function' ? view(Math.max(0, time)) : view;
    for (const key of Object.keys(state) as (keyof View)[]) {
      const value = input?.[key];
      if (value != null && Number.isFinite(Number(value))) state[key] = Number(value);
    }
    if (!state.ortho) state.y = Math.max(0.05, state.y);
    const turn = state.yaw * rad;
    const tilt = state.pitch * rad;
    const horizontal = v(Math.sin(turn), 0, Math.cos(turn));
    this.forward = add(mul(horizontal, Math.cos(tilt)), v(0, Math.sin(tilt)));
    this.up = add(mul(horizontal, -Math.sin(tilt)), v(0, Math.cos(tilt)));
    this.right = v(Math.cos(turn), 0, -Math.sin(turn));
    this.eye = v(state.x, state.y, state.z);
    this.width = width;
    this.height = height;
    this.pose = state;
    this.focal = state.ortho ? width / state.ortho : width * (state.lens / 36);
    this.cosine = Math.cos(rad * state.roll);
    this.sine = Math.sin(rad * state.roll);
  }

  get() {
    return { ...this.pose };
  }
  fwd(): V {
    return [...this.forward];
  }
  depth(x: number, y: number, z: number) {
    const relative = sub(v(x, y, z), this.eye);
    return this.pose.ortho ? dot(relative, this.forward) : len(relative);
  }
  sees(normal: Vertex, center: Vertex) {
    const toEye = this.pose.ortho ? mul(this.forward, -1) : sub(this.eye, point(center));
    return dot(point(normal), toEye) > 0;
  }
  private local(position: V): V {
    const relative = sub(position, this.eye);
    return v(dot(relative, this.right), dot(relative, this.up), dot(relative, this.forward));
  }
  private visible(depth: number) {
    return !!this.pose.ortho || depth >= near;
  }
  private scale(depth: number) {
    return this.pose.ortho ? this.focal : this.visible(depth) ? this.focal / depth : 0;
  }
  private screen([x, y, z]: V): XY {
    const k = this.scale(z);
    return [
      0.5 * this.width + k * (this.cosine * x - this.sine * y),
      this.height * this.pose.horizon - k * (this.sine * x + this.cosine * y),
    ];
  }
  p(x: number, y: number, z: number): XY | null {
    const q = this.local(v(x, y, z));
    return this.visible(q[2]) ? this.screen(q) : null;
  }
  ppmAt(x: number, z: number) {
    return this.scale(this.local(v(x, 0, z))[2]);
  }
  at(x: number, z: number, height = 0) {
    const q = this.local(v(x, height, z));
    if (!this.visible(q[2])) return null;
    const pixel = this.screen(q);
    const ppm = this.scale(q[2]);
    return { x: pixel[0], y: pixel[1], s: ppm / units, ppm, roll: this.pose.roll };
  }
  path(vertices: readonly Vertex[], open = false) {
    const path: string[] = [];
    const append = (q: V) => {
      const [x, y] = this.screen(q);
      path.push(digits(x) + ' ' + digits(y));
    };
    const points = vertices.map((p) => this.local(point(p)));
    for (const [i, a] of points.entries()) {
      const b = points[i + 1] ?? (open ? null : points[0]);
      const enters = this.visible(a[2]);
      if (enters) append(a);
      if (!b || enters === this.visible(b[2])) continue;
      const edge = between(a, b, (near - a[2]) / (b[2] - a[2]));
      edge[2] = near;
      append(edge);
    }
    return path.length < 2 ? '' : 'M' + path.join('L') + (open ? '' : 'Z');
  }
  line(a: Vertex, b: Vertex) {
    return this.path([a, b], true);
  }
  ball(x: number, y: number, z: number, radius: number) {
    const q = this.local(v(x, y, z));
    if (!this.visible(q[2])) return '';
    const [u, w] = this.screen(q);
    const r = radius * this.scale(q[2]);
    const arc = (span: number) => `a${digits(r)} ${digits(r)} 0 1 0 ${digits(span)} 0`;
    return `M${digits(u - r)} ${digits(w)}${arc(r * 2)}${arc(-2 * r)}Z`;
  }
  box(block: Block): Panel[] {
    const { x, z, w, h, d, y = 0 } = block;
    const facing: Panel[] = [];
    const panel = (normal: V, across: V, down: V, mid: V) => {
      if (!this.sees(normal, mid)) return;
      const corner = sub(mid, mul(add(across, down), 0.5));
      const opposite = add(corner, across);
      const data = this.path([corner, opposite, add(opposite, down), add(corner, down)]);
      facing.push({ d: data, n: normal, mid, far: this.depth(...mid) });
    };
    const across = v(w),
      up = v(0, h),
      back = v(0, 0, d);
    for (const side of [-1, 1]) {
      panel(v(0, 0, side), across, up, v(x, y + h / 2, z + (side * d) / 2));
      panel(v(side), back, up, v(x + (side * w) / 2, y + h / 2, z));
    }
    panel(v(0, 1), across, back, v(x, y + h, z));
    return facing.sort((a, b) => b.far - a.far);
  }
  spot(x: number, z: number, radius: number, options: Values = {}) {
    const length = num(options.long) || 1;
    const angle = rad * num(options.dir);
    const sin = Math.sin(angle),
      cos = Math.cos(angle);
    return this.path(
      Array.from({ length: 20 }, (_, i) => {
        const t = (tau * i) / 20;
        const px = radius * ((1 + Math.cos(t)) * length - 1);
        const py = radius * Math.sin(t);
        return [x + px * cos - py * sin, z + py * cos + px * sin];
      }),
    );
  }
  shadow(block: Block, sx: number, sz: number) {
    // A swept rectangle is a hexagon unless the displacement is axial.
    const left = block.x - block.w / 2,
      top = block.z - block.d / 2;
    const dx = sx * block.h,
      dz = sz * block.h;
    const right = left + block.w,
      bottom = top + block.d;
    const a = left + Math.min(0, dx),
      b = right + Math.max(0, dx);
    const c = top + Math.min(0, dz),
      d = bottom + Math.max(0, dz);
    const w = Math.abs(dx),
      h = Math.abs(dz);
    if (!w || !h)
      return this.path([
        [a, c],
        [b, c],
        [b, d],
        [a, d],
      ]);
    return this.path(
      dx * dz > 0
        ? [
            [a, c],
            [b - w, c],
            [b, c + h],
            [b, d],
            [a + w, d],
            [a, d - h],
          ]
        : [
            [a, c + h],
            [a + w, c],
            [b, c],
            [b, d - h],
            [b - w, d],
            [a, d],
          ],
    );
  }
  floor() {
    const w = this.width,
      h = this.height;
    if (this.pose.ortho || this.pose.pitch < -80) return `M${-w} ${-h}H${2 * w}V${2 * h}H${-w}Z`;
    const rise = Math.tan(rad * this.pose.pitch) * this.focal;
    const section = (u: number, r: number) =>
      digits(w * 0.5 + u * this.cosine + r * this.sine) + ' ' + digits(h * this.pose.horizon - u * this.sine + r * this.cosine);
    const width = 3 * w + Math.abs(rise);
    const bottom = rise + 4 * w + Math.abs(rise) * 2;
    return 'M' + [section(-width, rise), section(width, rise), section(width, bottom), section(-width, bottom)].join('L') + 'Z';
  }
}
