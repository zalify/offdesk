import { clamp, mix, num, rad, record, str, type Values } from '../figures/space.ts';
import { rng, vnoise } from '../kit/random.ts';
import { fromOklab, toHex, toOklab } from '../fx/color.ts';
import { rgb } from './illumination.ts';
import { coord, ellipse, svg } from './paths.ts';
import { namedSeed, type Extents } from './profile.ts';

interface Marks {
  shape?: string;
  n?: number;
  dot?: boolean;
  grid?: boolean;
  len?: number;
  w?: number;
  tile?: number;
  jit?: number;
  o?: number;
  across?: number;
  tones?: number[];
  ink?: string;
  gap?: readonly [string, number];
}
type Pens = string[] & { stroke?: number; cap?: string };
type Frame = { w: number; h: number };
export interface Materials {
  lookOf(name?: unknown): Values;
  seedOf(options: Values): number;
  inStyle: (style: Values, fill: string) => string;
  vnoise: typeof vnoise;
  plan: (
    look: Values,
    brush: Marks,
    region: Extents,
    head: number,
    seed: number,
    tilt: number | undefined,
    inks: number,
    budget?: number,
  ) => Pens;
}

export function preset(value: unknown): Values {
  if (typeof value !== 'string') return record(value);
  const hatch = { tex: 'hatch', w: 0.36 };
  const fibres = { n: 96, w: 0.016, len: 0.33, jit: 9 };
  switch (value) {
    case 'silhouette':
      return { flat: 'var(--ink, currentColor)' };
    case 'outline':
      return { line: 0.045 };
    case 'poly':
      return { poly: true };
    case 'clear':
      return { line: 0.04 };
    case 'pen':
      return { line: 0.028, wob: 0.012 };
    case 'cut':
      return { shadow: [0.045, 0.075, 0.24], wob: 0.02, folds: false };
    case 'fashion':
      return { line: 0.016, off: [0.03, 0.03], paper: 24, wob: 0.012, folds: false };
    case 'architect':
      return { line: 0.016, paper: 62, shade: hatch };
    case 'midcentury':
      return { line: 0.026, off: [0.02, 0.01], shade: { k: 25, w: 0.35 }, wob: 0.012 };
    case 'gouache':
      return { wob: 0.01, shade: { k: 20 }, light: { k: 22 } };
    case 'riso':
      return { off: [0.03, 0.02], shade: { tex: 'dots', ink: 'var(--ink,#252266)' }, wob: 0.008 };
    case 'pencil':
      return { mono: [0.8, 0.18], wob: 0.015, line: 0.019, shade: hatch, sketch: true };
    case 'woodblock':
      return { line: 0.034, wob: 0.012, shade: { k: 14, w: 0.5 } };
    case 'brush':
      return { wob: 0.03, mono: [0.9, 0.02], shade: { k: 18, w: 0.32 } };
    case 'faceted':
      return { poly: true, shade: { k: 24, w: 0.5 }, folds: false };
    case 'oil':
      return { marks: { ...fibres, n: 110, w: 0.15, len: 0.5, jit: 22 }, shade: { k: 22 } };
    case 'pointillism':
      return { marks: { n: 220, dot: true, w: 0.045 } };
    case 'coloredPencil':
      return { marks: { ...fibres, across: 28, n: 150 } };
    case 'paintedRooms':
      return { marks: { n: 50, w: 0.2, len: 0.85 }, shade: { k: 24 }, light: { k: 16 } };
    case 'mosaic':
      return { marks: { grid: true, tile: 0.2, gap: ['var(--ground)', 0.01] } };
    case 'stainedGlass':
      return { line: 0.042, marks: { grid: true, tile: 0.6, jit: 14, gap: ['var(--ink)', 0.025] } };
    case 'embroidery':
      return { marks: { grid: true, shape: 'stitch', tile: 0.16 }, sew: { w: 0.02 } };
    case 'watercolor':
      return { line: 0.015, paper: 36, marks: { shape: 'wash', len: 1.1, w: 0.61, n: 34, o: 0.3 } };
    case 'airbrush':
      return { folds: false, finish: { grad: { l: 18, d: 21 } } };
    case 'paper':
      return { line: 0.04, finish: { tile: {} } };
    case 'pastelSketch':
      return { line: 0.016, wob: 0.016, sketch: true, marks: { shape: 'wash', len: 0.95, n: 10, w: 0.25, o: 0.26 } };
    case 'wet':
      return { folds: false, paper: 12, finish: { filter: 'wet' } };
    default:
      return { line: 0.04 };
  }
}

const tint = (paint: string, amount: number, other: string) => `color-mix(in srgb, ${paint} ${100 - amount}%, ${other})`;
const tone = (fill: string, k: number) => tint(fill, Math.abs(k), k > 0 ? '#13141c' : '#fff9e9');
export function inStyle(look: Values, fill: string) {
  if (look.flat) return str(look.flat, fill);
  if (Array.isArray(look.ramp) || Array.isArray(look.mono)) {
    const [l, a, b] = toOklab(rgb(fill));
    const [lo, hi, chroma, hue, bias] = Array.isArray(look.ramp) ? look.ramp : [0, 1, 1, 0, 0];
    const light = mix(num(lo), num(hi, 1), l);
    const angle = Math.atan2(b, a) + num(hue) * rad;
    const c = Math.max(0, num(bias) + num(chroma, 1) * Math.hypot(a, b));
    fill = toHex(
      fromOklab(
        Array.isArray(look.mono)
          ? [num(look.mono[1]) + num(look.mono[0], 1) * light, 0, 0]
          : [light, c * Math.cos(angle), c * Math.sin(angle)],
      ),
    );
  }
  return look.paper ? tint(fill, num(look.paper), 'var(--ground, #f6f1e6)') : fill;
}
export function colorsFor(paint: readonly (string | readonly string[])[] | undefined, palette: unknown, seed: number, name: string) {
  if (!paint?.length) return {};
  let colors = Array.isArray(palette) ? palette.filter((v) => typeof v === 'string') : [];
  if (!colors.length && typeof document !== 'undefined' && typeof getComputedStyle === 'function') {
    const active = getComputedStyle(document.getElementById('stage') ?? document.documentElement);
    colors = ['--main', '--second', '--accent'].map((key) => active.getPropertyValue(key).trim()).filter(Boolean);
  }
  if (!colors.length) colors = ['#316788', '#db6533', '#d8b448', '#477f69', '#7d5891'];
  const start = namedSeed(seed, 'paint' + name);
  const result: Record<string, string> = Object.create(null);
  paint.forEach((names, i) => {
    const base = colors[(i + start) % colors.length];
    const amount = ((start >>> (i + 4)) % 5) * 7;
    const color = amount ? tint(base, amount, (start >>> (9 + i)) & 1 ? '#101018' : '#fff6e4') : base;
    for (const part of typeof names === 'string' ? [names] : names) result[part] = color;
  });
  return result;
}
export function markPlanner(frame: Frame): Materials['plan'] {
  return (look, brush, [left, top, right, bottom], head, seed, along, inks, budget) => {
    const result: Pens = Array.from({ length: clamp(Math.round(inks), 0, 512) }, () => '');
    const w = right - left,
      h = bottom - top;
    if (!result.length || !(w > 0 && h > 0)) return result;
    const next = rng(seed);
    const max = clamp(num(budget, num(look.shapes, 2000)), 1, 12000);
    const unit = Math.max(frame.h / 22, head) * 1.6;
    const tile = Math.max(0.01 * unit, num(brush.tile, num(brush.len, 0.2)) * unit, Math.sqrt((w * h) / max));
    const density = brush.grid ? Math.ceil(w / tile) * Math.ceil(h / tile) : (num(brush.n, 70) * w * h) / unit ** 2;
    const count = clamp(Math.ceil(density), 1, max);
    const thickness = unit * num(brush.w, 0.07);
    const angle = along ?? (w > h * 1.15 ? 0 : h > w * 1.15 ? 90 : 45);
    const rows = Math.ceil(w / tile);
    if (!brush.grid && !brush.shape && !brush.dot) {
      result.stroke = thickness;
      if (thickness >= 0.03 * unit) result.cap = 'round';
    }
    for (let i = 0; i < count; i++) {
      const x = left + (brush.grid ? ((i % rows) + 0.5) * tile : next() * w);
      const y = top + (brush.grid ? (Math.floor(i / rows) + 0.5) * tile : next() * h);
      const turn = rad * ((brush.grid ? 0 : angle) + num(brush.jit, 4) * (next() - 0.5) + (i & 1 ? num(brush.across) : 0));
      const length = brush.grid ? tile : unit * num(brush.len, 0.35);
      const a = Math.cos(turn),
        b = Math.sin(turn);
      const at = (u: number, v: number) => coord(x + u * a - v * b) + ' ' + coord(y + u * b + v * a);
      const k = length / 2;
      const radius = brush.shape === 'stitch' ? tile * 0.15 : brush.grid ? k : thickness * 0.5;
      const index = Math.floor(next() * result.length);
      if (brush.dot) result[index] += ellipse(x, y, thickness);
      else if (result.stroke) result[index] += 'M' + at(-k, 0) + 'L' + at(k, 0);
      else if (brush.shape === 'wash')
        result[index] += 'M' + at(-k, 0) + 'Q' + at(0, radius * 2) + ' ' + at(k, 0) + 'Q' + at(0, -radius * 2) + ' ' + at(-k, 0) + 'Z';
      else result[index] += 'M' + [at(-k, -radius), at(k, -radius), at(k, radius), at(-k, radius)].join('L') + 'Z';
    }
    return result;
  };
}
export function materials(seedOf: Materials['seedOf'], lookOf: Materials['lookOf'], size: Frame): Materials {
  return { seedOf, lookOf, plan: markPlanner(size), vnoise, inStyle };
}

interface Coat {
  head: number;
  seed: number;
  scale: number;
  frame: Frame;
  tilt?: number;
  strength?: number;
  light?: unknown;
}
let nextId = 0;
export function decorate(node: SVGPathElement, look: Values, bounds: Extents, coat: Coat) {
  const paint = node.getAttribute('fill') ?? 'none';
  if (!node.parentElement || paint === 'none' || look.flat) return;
  const { head, scale, frame, seed } = coat;
  const container = node.parentElement;
  const copy = (under: boolean) => {
    const shape = node.cloneNode(false) as SVGPathElement;
    shape.removeAttribute('stroke');
    if (under) container.insertBefore(shape, node);
    else container.append(shape);
    return shape;
  };
  if (Array.isArray(look.shadow)) {
    const shadow = copy(true);
    shadow.style.fill = '#131015';
    shadow.style.opacity = String(num(look.shadow[2], 0.23));
    shadow.setAttribute('transform', `translate(${head * num(look.shadow[0], 0.05)} ${head * num(look.shadow[1], 0.06)})`);
  }
  if (Array.isArray(look.glow)) {
    const edge = copy(true);
    edge.style.fill = 'none';
    edge.style.stroke = look.glow[0];
    edge.style.strokeWidth = String(head * num(look.glow[1], 0.1));
    edge.style.opacity = String(num(look.glow[2], 0.5));
  }
  if (Array.isArray(look.dash)) node.setAttribute('stroke-dasharray', look.dash.map((v) => coord(num(v) * head)).join(' '));
  if (look.sketch || Array.isArray(look.off)) {
    const gap = Array.isArray(look.off) ? look.off : [0.02, 0.02];
    const stroke = node.cloneNode(false) as SVGPathElement;
    stroke.style.fill = 'none';
    stroke.setAttribute('transform', `translate(${head * num(gap[0])} ${head * num(gap[1])})`);
    node.after(stroke);
  }
  if (look.sew) {
    const o = record(look.sew);
    const line = copy(false);
    line.style.fill = 'none';
    line.style.stroke = str(o.ink, '#faf1d5');
    line.style.strokeWidth = String(head * num(o.w, 0.02));
    line.setAttribute('stroke-dasharray', `${num(o.len, 0.09) * head} ${num(o.gap, 0.04) * head}`);
  }
  const finish = record(look.finish);
  const dark = record(look.shade),
    lit = record(look.light),
    grad = record(finish.grad);
  if (dark.k || lit.k || finish.grad) {
    const g = svg('linearGradient');
    node.before(g);
    g.id = 'coat-' + ++nextId;
    const direction = Array.isArray(coat.light) ? coat.light : record(coat.light).dir;
    const [x, y] = Array.isArray(direction) ? direction : [-0.6, -0.8];
    const gradientAxis = (n: number) => String(0.5 + num(n) * 0.5);
    for (const [key, value] of Object.entries({ x1: x, y1: y, x2: -x, y2: -y })) g.setAttribute(key, gradientAxis(value));
    const stop = (at: number, color: string) => {
      const t = svg('stop', g);
      t.setAttribute('offset', String(clamp(at)));
      t.style.stopColor = color;
    };
    const color = (k: number) => (k ? tone(paint, k) : paint);
    stop(0, color(-num(grad.l, num(lit.k))));
    if (!finish.grad) {
      stop(num(lit.w, 0.15), paint);
      stop(1 - num(dark.w, 0.25), paint);
    }
    stop(1, color(num(grad.d, num(dark.k))));
    node.setAttribute('fill', 'url(#' + g.id + ')');
  }
  const texture = look.over ?? (dark.tex ? dark : null);
  const marks = record(
    look.marks ??
      (texture
        ? { n: 90, dot: record(texture).tex === 'dots', w: 0.016, len: 0.4, ink: record(texture).ink }
        : finish.tile
          ? { dot: true, w: 0.009, n: 110, o: 0.35 }
          : null),
  ) as Marks;
  if (!Object.keys(marks).length) return;
  const clip = svg('clipPath');
  clip.id = 'coat-' + ++nextId;
  const cut = svg('path', clip);
  cut.setAttribute('d', node.getAttribute('d') ?? '');
  container.append(clip);
  const group = svg('g');
  group.setAttribute('clip-path', 'url(#' + clip.id + ')');
  container.append(group);
  const tones = marks.tones?.length ? marks.tones : [14, -12, 23, -8];
  const paths = markPlanner({ w: frame.w / scale, h: frame.h / scale })(look, marks, bounds, head, seed, coat.tilt, tones.length);
  paths.forEach((d, i) => {
    if (!d) return;
    const ink = marks.ink || tone(paint, tones[i] * (coat.strength ?? 1));
    const shape = svg('path', group);
    shape.setAttribute('d', d);
    shape.setAttribute('fill', paths.stroke ? 'none' : ink);
    if (paths.stroke) {
      shape.style.stroke = ink;
      shape.style.strokeWidth = String(paths.stroke);
      shape.style.strokeLinecap = 'round';
    }
    if (marks.o != null) shape.style.opacity = String(marks.o);
    if (marks.gap) {
      shape.style.stroke = marks.gap[0];
      shape.style.strokeWidth = String(marks.gap[1] * head);
    }
  });
}
