import { mix, num, rad, type Values } from '../figures/space.ts';
import { ground, type Floor } from './floor.ts';
import { Projection, units, type Block, type ViewInput } from './projection.ts';
import type { Lighting, DistanceColor } from './illumination.ts';
import { svg } from './paths.ts';

export interface Bearing {
  x: number;
  z: number;
  heading: number;
}
interface Mount {
  camera?: Bearing;
  onAt?(time: number): { from?: object; to?: object; q?: number; stands?: object };
}
interface Subject extends Mount {
  el: SVGGraphicsElement;
  tall?: number;
  reach_?: number;
  reading_?: boolean;
  plane_?: SVGGElement;
  heading?(angle: number): unknown;
  stand?(x: number, z: number): unknown;
  do?(action: string, values: Values): unknown;
}
type Position = readonly number[];
type Layer = {
  node: SVGGElement;
  surface: SVGGElement;
  distance: number;
  index: number;
  shading?: ReturnType<typeof stencil>;
  bounds?: Pick<DOMRect, 'x' | 'y' | 'width' | 'height'>;
  update?(): void;
};

function set(el: SVGElement, attributes: Record<string, string | number>) {
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, String(value));
}
let mask = 0;
// Transient siblings (a shadow, a trailing ribbon) can still have their previous frame's position.
// Measure only the subject and fall back to its last visible box in a hidden or detached SVG.
function measure(layer: Layer, subject: SVGGraphicsElement, offset: number) {
  const hidden = new Map<SVGElement, string>();
  for (const sibling of layer.surface.children) {
    if (!(sibling instanceof SVGElement) || sibling.contains(subject)) continue;
    hidden.set(sibling, sibling.style.display);
    sibling.style.display = 'none';
  }
  try {
    const rect = layer.surface.getBBox();
    if (rect.width || rect.height) layer.bounds = rect;
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
  } finally {
    for (const [node, display] of hidden) node.style.display = display;
  }
  return layer.bounds ?? { x: offset - 50, y: -100, width: 100, height: 100 };
}

function stencil(layer: Layer) {
  const id = 'drawing-light-' + ++mask;
  const { node, surface } = layer;
  surface.id = id;
  const defs = svg('defs', node);
  const maskFor = (name: string) => {
    const matte = svg('mask', defs);
    set(matte, { id: id + '-' + name, maskUnits: 'userSpaceOnUse' });
    matte.style.maskType = 'alpha';
    svg('use', matte).setAttribute('href', '#' + id);
    return matte;
  };
  const matte = maskFor('shade'),
    fog = maskFor('fog');
  const overlay = (name: string, matte: SVGMaskElement) => {
    const rect = svg('rect', node);
    set(rect, { class: name, mask: 'url(#' + matte.id + ')' });
    return rect;
  };
  const cast = svg('path');
  cast.setAttribute('class', 'kit-cast-shadow');
  cast.style.fill = '#14102a';
  node.insertBefore(cast, surface);
  const gradient = svg('linearGradient', defs);
  set(gradient, { id: id + '-falloff', gradientUnits: 'userSpaceOnUse' });
  const hot = svg('stop', gradient),
    middle = svg('stop', gradient),
    dark = svg('stop', gradient);
  set(hot, { offset: '0', 'stop-opacity': 0.28 });
  set(middle, { offset: '.5' });
  set(dark, { offset: '1', 'stop-color': '#141030' });
  const shade = overlay('kit-shade', matte);
  shade.setAttribute('fill', 'url(#' + gradient.id + ')');
  const haze = overlay('kit-haze', fog);
  return { matte, fog, shade, haze, cast, gradient, hot, middle, dark };
}
function mounted(value: object | undefined): value is Mount & { camera: Bearing } {
  return !!value && 'camera' in value && !!value.camera;
}

function course(body: Mount, time: number, seen = new Set<Mount>()): Bearing {
  const own = body.camera ?? { x: 0, z: 0, heading: 0 };
  if (seen.has(body) || seen.size >= 8) return own;
  seen.add(body);
  const movement = body.onAt?.(time);
  const direction = (base?: object) => (mounted(base) ? course(base, time, new Set(seen)) : own);
  const from = direction(movement?.from);
  if (movement?.from === movement?.to) return from;
  const to = direction(movement?.to);
  const q = movement?.q ?? 0;
  return { x: mix(from.x, to.x, q), z: mix(from.z, to.z, q), heading: mix(from.heading, to.heading, q) };
}

export function worldMotion(options: Values) {
  const action = { ...options };
  for (const k of ['x', 'height']) if (action[k] != null) action[k] = units * num(action[k]);
  if (action.y != null) action.y = -units * num(action.y);
  if (action.z != null) {
    console.warn('Use heading(degrees) before the move to send this object along the depth axis.');
    delete action.z;
  }
  return action;
}

export class CameraFloor implements Floor {
  readonly camera = true;
  readonly metre = units;
  readonly gravity: number;
  lighting?: Lighting;
  atmosphere?: DistanceColor;
  private frame: Projection;
  private sample: (t: number) => Projection;
  private current = 0;
  private layers = new Map<Subject, Layer>();
  private serial = 0;

  constructor(view: ViewInput, width: number, height: number, gravity?: number) {
    this.sample = (t) => new Projection(width, height, view, t);
    this.frame = this.sample(0);
    this.gravity = gravity && gravity > 0 ? gravity : 1;
  }
  look(time: number) {
    if (time !== this.current) {
      this.frame = this.sample(time);
      this.current = time;
    }
    return this;
  }
  get() {
    return this.frame.get();
  }
  numbers() {
    return this.get();
  }
  fwd() {
    return this.frame.fwd();
  }
  ppmAt(x: number, z: number) {
    return this.frame.ppmAt(x, z);
  }
  p(x: number, y: number, z: number) {
    return this.frame.p(x, y, z);
  }
  at(x: number, z: number, height = 0) {
    return this.frame.at(x, z, height);
  }
  depth(x: number, y: number, z: number) {
    return this.frame.depth(x, y, z);
  }
  far(x: number, y: number, z: number) {
    return this.depth(x, y, z);
  }
  sees(n: Position, c: Position) {
    return this.frame.sees(n, c);
  }
  floor() {
    return this.frame.floor();
  }
  path(positions: readonly Position[], open = false) {
    return this.frame.path(positions, open);
  }
  line(start: Position, end: Position) {
    return this.frame.line(start, end);
  }
  ball(x: number, y: number, z: number, r: number) {
    return this.frame.ball(x, y, z, r);
  }
  spot(x: number, z: number, r: number, options?: Values) {
    return this.frame.spot(x, z, r, options);
  }
  shadow(box: Block, x: number, z: number) {
    return this.frame.shadow(box, x, z);
  }
  box(box: Block) {
    return this.frame.box(box);
  }
  fit() {
    return this;
  }
  ledge(a: number, b: number, h: number): { ground: CameraFloor; x0: number; x1: number; h: number } {
    return { ground: this, x0: units * Math.min(a, b), x1: units * Math.max(a, b), h: units * h };
  }
  // Placement tracks run in local pixels. The outer SVG group projects the entire track, including attachments.
  place(x: number, z = 0, height = 0) {
    return { x, y: z - height, s: 1, ppm: units, roll: 0 };
  }
  adopt(body: Subject) {
    if (body.camera) return;
    const direction = { x: 0, z: 0, heading: 0 };
    const stand = body.stand?.bind(body);
    const move = body.do?.bind(body);
    body.camera = direction;
    body.heading = (angle) => {
      direction.heading = num(angle);
      return body;
    };
    body.stand = (x, z) => {
      direction.x = num(x);
      direction.z = num(z);
      stand?.(units * direction.x, 0);
      return body;
    };
    if (move)
      body.do = (action, values) => {
        move(action, worldMotion(values));
        return body;
      };
  }
  leave(body: Subject) {
    const layer = this.layers.get(body);
    if (!layer) return;
    if (layer.surface.contains(body.el)) layer.node.before(body.el);
    layer.node.remove();
    this.layers.delete(body);
    body.plane_ = undefined;
  }
  enter(body: Subject) {
    const layer = this.layers.get(body);
    const parent = body.el.parentNode;
    if (parent && parent === layer?.surface) return;
    if (layer) layer.node.remove();
    if (!parent) {
      this.layers.delete(body);
      return;
    }
    const node = svg('g'),
      surface = svg('g', node);
    node.setAttribute('class', 'kit-cast');
    surface.setAttribute('class', 'kit-plane');
    parent.insertBefore(node, body.el);
    surface.appendChild(body.el);
    body.plane_ = surface;
    this.layers.set(body, { node, surface, distance: 0, index: ++this.serial });
  }
  private sort(current: Layer) {
    const parent = current.node.parentElement;
    if (!parent) return;
    const records = new Map([...this.layers.values()].map((layer) => [layer.node, layer]));
    const slots = [...parent.children].filter((e): e is SVGGElement => records.has(e as SVGGElement));
    const sorted = slots.map((k) => records.get(k)!).sort((a, b) => b.distance - a.distance || a.index - b.index);
    if (sorted.every((layer, i) => slots[i] === layer.node)) return;
    // Keep unrelated siblings in the same slots while two drawings cross.
    const markers = slots.map((n) => {
      const marker = document.createComment('');
      parent.replaceChild(marker, n);
      return marker;
    });
    markers.forEach((slot, i) => parent.replaceChild(sorted[i].node, slot));
  }
  relight() {
    for (const [body, layer] of this.layers) {
      if (!layer.node.parentNode || !layer.surface.contains(body.el)) this.layers.delete(body);
      else if (layer.node.style.display !== 'none') layer.update?.();
    }
  }
  show(body: Subject, offset: number, time: number) {
    this.enter(body);
    const layer = this.layers.get(body);
    if (!layer || !body.camera) return;
    const frame = time === this.current ? this.frame : this.sample(time);
    const location = course(body, time);
    const move = offset / units - location.x;
    const x = location.x + move * Math.cos(rad * location.heading);
    const z = location.z + move * Math.sin(rad * location.heading);
    const tall = body.tall || 1.75;
    const point = frame.at(x, z);
    const top = frame.p(x, tall, z);
    if (!point || !top || !point.ppm) {
      layer.node.style.display = 'none';
      return;
    }
    const dx = top[0] - point.x,
      dy = point.y - top[1];
    const roll = Math.hypot(dx, dy) > 1 ? Math.atan2(dx, dy) / rad : point.roll;
    const scale = point.s;
    const base = `translate(${point.x.toFixed(1)} ${point.y.toFixed(1)}) rotate(${roll.toFixed(2)})`;
    layer.node.style.display = '';
    layer.surface.setAttribute('transform', `${base} scale(${scale.toFixed(4)}) translate(${(-offset).toFixed(1)} 0)`);
    if (body.reading_) return;
    const distance = frame.depth(x, 0, z);
    layer.update = () => {
      if (!this.lighting && !this.atmosphere) return;
      const fx = (layer.shading ??= stencil(layer));
      const bounds = measure(layer, body.el, offset);
      const reach = (body.reach_ ?? 0) + Math.max(0, -bounds.y - bounds.height);
      const u = point.x + (bounds.x + 0.5 * bounds.width - offset) * scale;
      const w = point.y + (bounds.y + 0.5 * bounds.height) * scale;
      const length = Math.max(bounds.width, bounds.height) * scale;
      const box = (size: number) => ({
        x: (u - size).toFixed(1),
        y: (w - size).toFixed(1),
        width: (size * 2).toFixed(1),
        height: (size * 2).toFixed(1),
      });
      const broad = box(length * 1.2 + reach * scale);
      set(fx.fog, broad);
      const haze = this.atmosphere?.haze(distance) ?? 0;
      set(fx.haze, broad);
      fx.haze.style.fill = this.atmosphere?.get().air ?? 'none';
      fx.haze.style.opacity = haze.toFixed(3);
      fx.shade.style.display = this.lighting ? '' : 'none';
      if (!this.lighting) return;
      const shade = this.lighting.bodyShadow(this, x, z, tall, Math.max(0.13 * tall, (0.35 * bounds.width) / units));
      fx.cast.setAttribute('d', shade.d);
      fx.cast.style.opacity = (Number(shade.strength.toFixed(3)) * (1 - haze)).toFixed(3);
      const tint = this.lighting.across(this, x, z, tall);
      const ax = tint.ux * length * 0.4,
        ay = tint.uy * length * 0.4;
      set(fx.gradient, { x1: (u + ax).toFixed(1), y1: (w + ay).toFixed(1), x2: (u - ax).toFixed(1), y2: (w - ay).toFixed(1) });
      const area = box(1.12 * length + reach * scale);
      set(fx.matte, area);
      set(fx.shade, area);
      set(fx.hot, { 'stop-color': tint.warm });
      set(fx.middle, { 'stop-color': tint.cool, 'stop-opacity': (0.85 * tint.base).toFixed(2) });
      set(fx.dark, { 'stop-opacity': (0.25 + 0.45 * tint.base).toFixed(2) });
    };
    layer.update();
    const seen = new Set<Mount>();
    let support = body.onAt?.(time).stands;
    while (mounted(support) && !seen.has(support)) {
      seen.add(support);
      support = support.onAt?.(time).stands;
    }
    layer.distance = distance - seen.size * 0.05;
    this.sort(layer);
  }
}

export function stageGround(options: Values = {}, width = 1920, height = 1080) {
  if (!options?.view) return ground(options);
  return new CameraFloor(options.view as ViewInput, width, height, num(options.gravity, 1));
}
