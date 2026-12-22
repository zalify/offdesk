import { clamp, mix, num, str, tau, type Values } from '../figures/space.ts';
import { svg } from './paths.ts';

type XY = [number, number];
type Joint = { tail: number[]; ear: number; key: string };
interface MovingDrawing {
  el: SVGGraphicsElement;
  play(time: number): unknown;
  spot?(name: string): readonly number[];
  anchor?(name: string): readonly number[];
  version?(): number;
  leansOn?(): MovingDrawing[];
  sway_?: Joint;
  camera?: object;
  reading_?: number;
  quiet_?: number;
  reach_?: number;
  view_?: string;
}

const fps = 60;
const pair = (x: number, y: number): XY => [x, y];
const offset = (p: XY, q: XY, k: number) => pair(p[0] + q[0] * k, p[1] + q[1] * k);
const blend = (a: XY, b: XY, t: number) => pair(mix(a[0], b[0], t), mix(a[1], b[1], t));
const difference = (a: XY, b: XY) => offset(a, b, -1);
function resized([x, y]: XY, size: number) {
  const scale = size / (Math.hypot(x, y) || 1);
  return pair(x * scale, y * scale);
}

function lowPass(points: XY[]) {
  return points.map((_, i) => {
    let sum = pair(0, 0);
    for (let j = i - 6; j <= i + 6; j++) sum = offset(sum, points[clamp(j, 0, points.length - 1)], 1);
    return pair(sum[0] / 13, sum[1] / 13);
  });
}

function scan(body: MovingDrawing, until: number, spot: string, delta: XY, now: number) {
  const last = Math.ceil((until + 2) * fps);
  const samples: XY[] = [];
  const sides: number[] = [];
  const quiet = num(body.quiet_),
    read = num(body.reading_);
  body.quiet_ = quiet + 1;
  body.reading_ = read + 1;
  try {
    for (let i = 0; i <= last; i++) {
      body.play(i / fps - 2);
      const affine = body.el.transform.baseVal.consolidate()?.matrix;
      const anchor = spot ? (body.spot ?? body.anchor)?.call(body, spot) : undefined;
      samples.push(pair((anchor?.[0] ?? affine?.e ?? 0) + delta[0], (anchor?.[1] ?? affine?.f ?? 0) + delta[1]));
      sides.push((affine?.a ?? 1) < 0 ? -1 : 1);
    }
  } finally {
    body.reading_ = read;
    body.quiet_ = quiet;
    body.play(now);
  }
  const trajectory = lowPass(samples);
  const frame = (t: number) => clamp((t + 2) * fps, 0, last);
  return {
    at(t: number) {
      const n = frame(t),
        i = Math.min(last - 1, Math.floor(n));
      return blend(trajectory[i], trajectory[i + 1], n - i);
    },
    facing: (t: number) => sides[Math.round(frame(t))],
  };
}

function positions(body: MovingDrawing, options: Values, spot: string, delta: XY) {
  const end = clamp(num(options.to) || 12, 1, 120);
  let view: string | undefined;
  let sample: ReturnType<typeof scan>;
  return (now: number) => {
    const visited = new Set([body]);
    for (const node of visited) for (const parent of node.leansOn?.() ?? []) visited.add(parent);
    const tag = JSON.stringify([...visited].map((node) => [node.view_, node.version?.()]));
    if (view !== tag) {
      sample = scan(body, end, spot, delta, now);
      view = tag;
    }
    return sample;
  };
}

// Convolve past anchor displacements with a damped spring instead of advancing a simulation on each draw.
function response(hz: number, loss: number, drag: number) {
  const f = hz * tau;
  const z = clamp(loss, 0.01, 0.95);
  const decay = z * f;
  const rate = f * Math.sqrt(1 - z * z);
  const lag = (drag * f * f - decay) / rate;
  const length = Math.ceil(Math.min(3, 4 / decay) * fps);
  const weights = Array.from({ length }, (_, i) => {
    const t = i / fps;
    return Math.exp(-decay * t) * (Math.cos(t * rate) + lag * Math.sin(t * rate));
  });
  return (history: XY[]) => weights.reduce((a, w, i) => offset(a, history[i], w), pair(0, 0));
}
function impulses(track: ReturnType<typeof scan>, t: number) {
  let last = track.at(t);
  return Array.from({ length: 3 * fps }, (_, i) => {
    const pt = track.at(t - (i + 1) / fps);
    const delta = difference(pt, last);
    last = pt;
    return delta;
  });
}
const following = new WeakSet<MovingDrawing>();
export function follow<T extends MovingDrawing>(body: T, options: Values = {}) {
  if (following.has(body)) return body;
  following.add(body);
  const rest = body.play;
  const shift = Array.isArray(options.off) ? options.off : [];
  const trace = positions(body, options, str(options.spot), pair(num(shift[0]), num(shift[1])));
  const bends = [response(2.6, 0.24, 0.03), response(1.9, 0.2, 0.05), response(1.3, 0.17, 0.07)];
  const quick = response(2.2, 0.2, 0.05);
  const force = num(options.amount, 1) / (num(options.h) || 300);
  body.play = (time: number) => {
    const t = num(time);
    let track;
    const prior = body.play;
    body.play = rest;
    try {
      track = trace(t);
    } finally {
      body.play = prior;
    }
    const changes = impulses(track, t);
    const sign = track.facing(t);
    const curve = bends.map((fn) => fn(changes));
    const tail = Array.from({ length: 6 }, (_, i) => {
      const j = i < 3 ? 0 : 1;
      const [x, y] = blend(curve[j], curve[j + 1], i * 0.4 - j);
      return 46 * Math.tanh(((110 * sign * x - 160 * y) * force * (0.35 + 0.13 * i)) / 46);
    });
    const [a, b] = quick(changes);
    const ear = 62 * Math.tanh(((242 * b - 220 * sign * a) * force) / 62);
    const previous = body.sway_;
    const rounded = tail.map((n) => n.toFixed(2));
    body.sway_ = { ear, tail, key: rounded.join(',') + '/' + ear.toFixed(2) };
    try {
      rest.call(body, t);
    } finally {
      body.sway_ = previous;
    }
    return body;
  };
  return body;
}

function outline(center: XY[], width: number, taper: number) {
  const fmt = ([x, y]: XY) => x.toFixed(1) + ' ' + y.toFixed(1);
  const last = center.length - 1;
  const normals = center.map((_, i) => {
    const [dx, dy] = difference(center[Math.min(last, i + 1)], center[Math.max(0, i - 1)]);
    return resized([-dy, dx], 0.5 * width * (1 - (taper * i) / last));
  });
  const edge = (sign: number) => {
    const points = center.map((pt, i) => offset(pt, normals[i], sign));
    if (sign < 0) points.reverse();
    const middle = points.slice(1, -1).map((p, i) => 'Q' + fmt(p) + ' ' + fmt(blend(p, points[i + 2], 0.5)));
    return fmt(points[0]) + middle.join('') + 'L' + fmt(points[last]);
  };
  return 'M' + edge(1) + 'L' + edge(-1) + 'Z';
}
export function trail(parent: SVGElement, body: MovingDrawing, options: Values = {}) {
  if (!body?.spot && !body?.anchor) {
    console.warn('A trail needs a named spot or anchor on its drawing.');
    return () => [] as XY[];
  }
  const count = clamp(Math.round(num(options.seg) || 7), 1, 256);
  const width = num(options.width) || 34;
  const length = num(options.length) || 300;
  const translation = pair(num(options.dx, -16), num(options.dy, 70));
  const trace = positions(body, options, str(options.spot, 'head'), translation);
  body.reach_ = Math.max(body.reach_ ?? 0, length + width + Math.hypot(...translation));
  const path = svg('path', parent);
  path.setAttribute('class', str(options.cls, 'trail'));
  Object.assign(path.style, {
    fill: str(options.color, 'var(--main)'),
    stroke: str(options.ink, 'var(--second)'),
    strokeWidth: String(num(options.line, 3)),
    strokeLinejoin: 'round',
  });
  const step = length / count;
  const springs = Array.from({ length: count }, (_, i) =>
    response(
      Math.max(0.01, num(options.hz) || 2.2) / (1 + i * 0.22),
      num(options.damp, 0.16),
      (num(options.drag) || 0.12) * (1.25 + 0.25 * i),
    ),
  );
  return (time: number, wind = 0) => {
    const points = trace(time);
    if (body.camera && body.el.parentNode && body.el.parentNode !== path.parentNode) body.el.parentNode.appendChild(path);
    const kick = impulses(points, time);
    const center = [points.at(time)];
    let prior = pair(0, 0);
    for (const [index, spring] of springs.entries()) {
      const [x, y] = spring(kick);
      const next = pair(x + (index + 1) * wind, 0.45 * y);
      const dir = difference(next, prior);
      dir[1] += step;
      center.push(offset(center[index], resized(dir, step), 1));
      prior = next;
    }
    path.setAttribute('d', outline(center, width, num(options.taper, 0.45)));
    return center;
  };
}
