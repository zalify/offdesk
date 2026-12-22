import { num, record, str, type Values } from '../figures/space.ts';
import { PlacementTrack, standingOn, type Floor } from './floor.ts';
import { coord, svg, type Point } from './paths.ts';
import { CameraFloor, worldMotion, type Bearing } from './perspective.ts';
import { units } from './projection.ts';
import { commands, namedSeed, outline, warp, type Variants, type Warp } from './profile.ts';
import { decorate, inStyle, type Materials } from './finishes.ts';
import { Shape, Track } from './track.ts';

export interface Part {
  d: string;
  name?: string;
  fill?: string;
  slot?: string;
  quad?: Point[];
  group?: string;
  layer?: string;
  w?: number;
  line?: boolean | number;
  tone?: number;
  maybe?: number;
  still?: boolean;
  smooth?: boolean;
  on?: string;
  plain?: boolean;
  noShadow?: boolean;
  even?: boolean;
  along?: number;
  strength?: number;
}
interface Facet {
  parts?: Part[];
  box?: readonly [number, number, number];
  pivots?: Record<string, Point>;
  anchors?: Record<string, Point>;
}
export interface CustomShape {
  el: SVGElement;
  on?(surface: unknown, spot?: string): CustomShape;
  stand?(x: number, z?: number): CustomShape;
  play?(time: number): CustomShape;
}
export interface Definition extends Facet {
  vary?: Variants;
  paint?: readonly (string | readonly string[])[];
  make?(values: Values, tools: Materials): CustomShape;
  colors?: Record<string, string>;
  view?: string;
  views?: Record<string, Facet>;
  forms?: string[];
  heads?: number;
  metres?: number;
  bounce?: number;
  states?: Record<string, (value: number, height: number, options: Values, shape: Warp | null) => Record<string, string> | void>;
  rest?: Record<string, number>;
}
interface Slot {
  node: SVGGElement;
  quad: Point[];
}
let clipId = 0;
export class Drawing extends Shape {
  private groups = new Map<string, SVGGElement>();
  private channels = new Map<string, Track>();
  private slots = new Map<string, Slot>();
  private plan?: PlacementTrack;
  private geometry: Facet;
  private warp: Warp | null = null;
  private description: Definition;
  private options: Values;
  private height: number;
  private measured: number;
  private rev = 0;
  private time = 0;
  private shadow?: SVGEllipseElement;
  private contours = new Map<SVGPathElement, { line: number; source: string }>();
  private start?: [number, number];
  camera?: Bearing;
  plane_?: SVGGElement;
  get tall() {
    return this.measured;
  }
  constructor(kind: string, options: Values, def: Definition, height: number) {
    super(svg('g'), kind, height, options);
    this.options = options;
    this.height = height;
    this.description = def;
    const view = str(options.view, def.view ?? Object.keys(def.views ?? {})[0] ?? '');
    if (def.views && !Object.hasOwn(def.views, view)) throw new Error('Unknown view for ' + kind + ': ' + view);
    this.geometry = def.views?.[view] ?? def;
    this.measured = num(def.metres, ((def.heads ?? 4) * 1.75) / 7.9) * num(options.size, 1);
  }
  build(look: Values, next: () => number, head: number, seed: number, frame: { w: number; h: number }, lighting: unknown) {
    const shape = (this.warp = warp(this.description.vary, this.options, seed));
    const mapped = (point: Point) => (shape ? shape.pt(point) : point);
    if (shape) {
      const convert = (points: Record<string, Point> = {}) =>
        Object.fromEntries(Object.entries(points).map(([name, p]) => [name, mapped(p)]));
      this.geometry = { ...this.geometry, anchors: convert(this.geometry.anchors), pivots: convert(this.geometry.pivots) };
    }
    const unit = head / this.height;
    const finish = { ...record(look.finish), ...record(this.options.finish) };
    const root = svg('g', this.el);
    if (this.height !== 1) root.setAttribute('transform', `scale(${this.height})`);
    const palette: Values = { ...this.description.colors, ...record(this.options.colors) };
    for (const part of this.geometry.parts ?? []) {
      if (this.options.layer && this.options.layer !== (part.layer ?? 'behind')) continue;
      if (
        typeof part.maybe === 'number' &&
        next() > part.maybe &&
        !(Array.isArray(this.options.extras) && this.options.extras.includes(part.name))
      )
        continue;
      const name = part.group ?? '';
      let group = this.groups.get(name);
      if (!group) {
        group = name ? svg('g', root) : root;
        if (name) group.setAttribute('class', name);
        this.groups.set(name, group);
      }
      const fill = part.fill ?? 'body';
      if (fill === 'none' && (look.folds === false || look.flat)) continue;
      const tag = part.name ?? name;
      const fixed = shape?.rigid;
      if (fixed) fixed.lastIndex = 0;
      const rigid = !!(fixed?.test(name) || fixed?.test(tag));
      const pattern = namedSeed(seed, tag);
      const needsShape = !!(shape || look.poly || look.wob || look.marks || look.over || record(look.shade).tex || finish.tile);
      const profile = needsShape
        ? outline(
            part.d,
            shape,
            rigid,
            this.description.pivots?.[name],
            !!look.poly && !part.smooth,
            part.still ? 0 : num(look.wob) * unit,
            pattern,
          )
        : null;
      const path = svg('path', group);
      path.setAttribute('d', profile?.path ?? part.d);
      const color = inStyle(look, str(palette[fill], fill));
      const amount = look.flat ? 0 : num(part.tone);
      const line = num(look.line) * head;
      path.setAttribute(
        'fill',
        fill === 'none' ? 'none' : amount ? `color-mix(in srgb, ${color}, ${amount < 0 ? 'black' : 'white'} ${Math.abs(amount)}%)` : color,
      );
      if (fill === 'none' || (line && part.line !== false && part.line !== 0)) {
        path.setAttribute('stroke', str(this.options.ink, str(look.ink, '#262421')));
        path.setAttribute('stroke-width', coord(((line || head * 0.02) * (part.w ?? 1)) / this.height));
        path.setAttribute('stroke-linejoin', 'round');
        path.setAttribute('stroke-linecap', 'round');
      } else if (!Object.keys(look).length && part.line !== false && part.line !== 0) {
        this.contours.set(path, { line: 0.08 * unit * (part.w ?? 1), source: profile?.path ?? part.d });
      }
      if (!part.plain && Object.keys(look).length + Object.keys(finish).length > 0)
        decorate(
          path,
          {
            ...look,
            finish,
            shadow: part.noShadow ? undefined : look.shadow,
            shade: part.even ? undefined : look.shade,
            light: part.even ? undefined : look.light,
          },
          profile?.bounds ?? [0, 0, 0, 0],
          {
            head: unit,
            scale: this.height,
            frame,
            seed: pattern,
            light: this.options.light ?? lighting,
            tilt: part.along,
            strength: part.strength,
          },
        );
      if (part.slot && part.quad?.length === 4) {
        const clip = svg('clipPath', svg('defs', group));
        clip.id = 'drawing-slot-' + ++clipId;
        const outline = svg('path', clip);
        outline.setAttribute('d', path.getAttribute('d') ?? part.d);
        const node = svg('g', group);
        node.setAttribute('clip-path', 'url(#' + clip.id + ')');
        this.slots.set(part.slot, { node, quad: part.quad.map(mapped) });
      }
    }
    for (const [key, value] of Object.entries(this.description.rest ?? {})) this.set(key, value);
    return this;
  }
  fill(key: string, source: string | SVGElement, width = 1, height = 1) {
    const slot = this.slots.get(key);
    if (!slot) throw new Error('Unknown drawing slot ' + key);
    slot.node.replaceChildren();
    const box = svg('g', slot.node);
    if (width === 0) width = 1;
    if (height === 0) height = 1;
    const [a, b, , d] = slot.quad;
    const matrix = [(b[0] - a[0]) / width, (b[1] - a[1]) / width, (d[0] - a[0]) / height, (d[1] - a[1]) / height, a[0], a[1]];
    box.setAttribute('transform', 'matrix(' + matrix.map(coord).join(' ') + ')');
    if (typeof source !== 'string') box.append(source);
    else {
      const img = svg('image', box);
      img.setAttribute('width', String(width));
      img.setAttribute('height', String(height));
      img.setAttribute('preserveAspectRatio', 'xMidYMid slice');
      img.setAttribute('href', source);
    }
    return this;
  }
  at(x: number, y: number, angle = 0, xScale = 1, yScale = 1) {
    if (!this.plan) return this.position(x, y, angle, xScale, yScale);
    return this.stand(x, this.plan.place.start.z);
  }
  private state(key: string) {
    const states = this.description.states;
    if (!states || !Object.hasOwn(states, key)) throw new Error('Unknown ' + this.kind + ' state ' + key);
    return states[key];
  }
  set(key: string, value: number) {
    const result = this.state(key)(value, this.height, this.options, this.warp);
    for (const [name, transform] of Object.entries(result ?? {})) {
      const group = this.groups.get(name);
      if (!group) continue;
      const [x, y] = this.geometry.pivots?.[name] ?? [0, 0];
      group.setAttribute('transform', `translate(${x} ${y}) ${transform} translate(${-x} ${-y})`);
    }
    return this;
  }
  do(key: string, opts: Values = {}) {
    if (this.camera) opts = worldMotion(opts);
    if ((key === 'throw' || key === 'fall') && !Object.hasOwn(this.description.states ?? {}, key)) {
      if (this.plan?.add(key, { bounce: this.options.bounce ?? this.description.bounce ?? 0.3, ...opts })) this.rev++;
      return this;
    }
    this.state(key);
    const track = this.channels.get(key) ?? new Track(this.description.rest?.[key] ?? 0);
    track.cue(opts);
    this.channels.set(key, track);
    return this;
  }
  anchor(key: string) {
    const p = this.geometry.anchors?.[key];
    if (!p) throw new Error('Unknown anchor ' + key);
    return [this.x + this.direction * p[0] * this.unit, this.y + p[1] * this.unit];
  }
  private scale(floor: Floor) {
    return this.measured > 0 ? (this.measured * floor.metre) / this.height : num(this.options.size, 1);
  }
  private pose(t: number) {
    if (!this.plan) return null;
    const floor = this.plan.place.floor;
    const p = this.plan.at(t, this.height);
    const projection = floor.place(p.x, p.z, p.height, t);
    return { ...p, ...projection, scale: projection.s * this.scale(floor) };
  }
  private box() {
    if (this.geometry.box) return this.geometry.box;
    const b = this.el.getBBox();
    return b.width ? [b.x / this.height, (b.x + b.width) / this.height, b.y / this.height] : [-0.5, 0.5, -1];
  }
  spotAt(key?: string, t = this.time) {
    const offset = key ? this.geometry.anchors?.[key] : null;
    const [dx, dy] = offset ?? [0, this.box()[2]];
    const p = this.pose(t);
    const unit = this.height * (p?.scale ?? 1);
    return { x: (p?.x ?? this.x) + this.direction * dx * unit, y: (p?.y ?? this.y) + dy * unit, h: p ? p.height - dy * unit : 0 };
  }
  private edgeStyle() {
    // Simple contours can be expressed directly in pixels to avoid compounding small errors
    // when a large scale factor is applied to the silhouette and its lighting masks.
    const root = this.groups.get('');
    const inPixels =
      this.camera &&
      root &&
      root.childElementCount === this.contours.size &&
      [...this.contours].every(([path, { source }]) => path.parentNode === root && !/[aA]/.test(source));
    if (root && this.height !== 1) {
      if (inPixels) root.removeAttribute('transform');
      else root.setAttribute('transform', `scale(${this.height})`);
    }
    for (const [path, { line, source }] of this.contours) {
      const d = inPixels
        ? commands(source)
            .map(([verb, ...args]) => verb + args.map((n) => (n * this.height).toFixed(1)).join(' '))
            .join('')
        : source;
      path.setAttribute('d', d);
      if (this.camera) {
        path.setAttribute('paint-order', 'stroke');
        path.setAttribute('stroke', str(this.options.ink, '#17130f'));
        path.setAttribute('stroke-width', String(inPixels ? line * this.height : line));
        path.setAttribute('stroke-linejoin', 'round');
        path.setAttribute('stroke-linecap', 'round');
      } else for (const key of ['paint-order', 'stroke', 'stroke-width', 'stroke-linejoin', 'stroke-linecap']) path.removeAttribute(key);
    }
  }
  on(surface: unknown, spot?: string) {
    const place = standingOn(surface, this.x, spot, this);
    if (!place) return this;
    const previous = this.plan?.place.floor;
    if (previous instanceof CameraFloor && previous !== place.floor) {
      previous.leave(this);
      this.shadow?.remove();
      this.shadow = undefined;
    }
    if (place.floor instanceof CameraFloor) this.camera ??= { x: 0, z: 0, heading: 0 };
    else this.camera = undefined;
    if (this.contours.size) this.edgeStyle();
    if (this.plan) this.plan.place = place;
    else this.plan = new PlacementTrack(place);
    if (this.measured > 0 && this.kind !== 'weighed') place.floor.fit?.(this.height, this.measured);
    this.rev++;
    if (this.camera && this.start) return this.stand(...this.start);
    return this.play(this.time);
  }
  heading(angle: number) {
    if (this.camera && this.camera.heading !== angle) {
      this.camera.heading = num(angle);
      this.rev++;
    }
    return this;
  }
  stand(x: number, z = 0) {
    this.start = [x, z];
    if (this.camera) {
      Object.assign(this.camera, { x, z });
      x *= units;
      z = 0;
    }
    if (this.plan) {
      const start = this.plan.place.start;
      if (start.x !== x || start.z !== z) this.rev++;
      Object.assign(start, { x, z });
      this.play(this.time);
    }
    return this;
  }
  version(): number {
    return this.rev + (this.restsOn()?.version?.() ?? 0);
  }
  groundOf() {
    return this.plan?.place.floor ?? null;
  }
  restsOn() {
    return this.plan?.place.start.base ?? null;
  }
  footY() {
    return this.plan ? this.plan.place.floor.place(this.x, this.plan.place.start.z, 0, this.time).y : this.y;
  }
  onAt(t: number) {
    const pos = this.plan?.at(t, this.height);
    return pos ? { from: pos.from, to: pos.to, q: pos.q, stands: pos.stands } : {};
  }
  private project(floor: CameraFloor, p: NonNullable<ReturnType<Drawing['pose']>>, time: number) {
    const [left, right, top] = this.box();
    this.x = p.x;
    this.y = p.y;
    const compression = 1 - 0.22 * p.impact;
    const rotation = p.rot + p.roll;
    const pivot = 0.5 * top * this.unit;
    const factors = [(p.scale * this.direction) / compression, p.scale * compression].map((s) => s.toFixed(4)).join(' ');
    this.el.setAttribute(
      'transform',
      [`translate(${p.x} ${p.y})`, rotation ? `rotate(${rotation} 0 ${pivot.toFixed(1)})` : null, `scale(${factors})`]
        .filter(Boolean)
        .join(' '),
    );
    floor.show(this, p.x, time);
    if (!this.el.parentElement || this.options.shadow === false) {
      this.shadow?.remove();
      return;
    }
    const shadow = (this.shadow ??= svg('ellipse'));
    if (shadow.nextSibling !== this.el) this.el.before(shadow);
    const strength = 1 / (1 + p.height / (1 - top * this.unit));
    const rx = ((right - left) * this.unit * (0.65 + 0.35 * strength)) / 2;
    const attrs = { cx: p.x, cy: p.z + 2, rx, ry: 0.15 * rx };
    for (const [key, value] of Object.entries(attrs)) shadow.setAttribute(key, value.toFixed(1));
    shadow.setAttribute('class', 'contact-shadow');
    shadow.style.fill = 'rgba(60,40,30,.5)';
    const alpha = Number(this.el.style.opacity || 1);
    shadow.style.opacity = p.stands || p.ledge ? '0' : (0.62 * strength * alpha).toFixed(3);
  }
  play(t: number) {
    this.time = t;
    for (const [key, channel] of this.channels) this.set(key, channel.at(t));
    const p = this.pose(t);
    if (p) {
      this.unit = p.scale * this.height;
      const floor = this.plan?.place.floor;
      if (floor instanceof CameraFloor) {
        this.project(floor, p, t);
        return this;
      }
      const compression = 1 - 0.2 * p.impact;
      this.position(p.x, p.y, p.rot + p.roll, p.scale / compression, p.scale * compression);
      if (this.el.parentElement && this.options.shadow !== false) {
        this.shadow ??= svg('ellipse');
        const shadow = this.shadow;
        if (shadow.nextSibling !== this.el) this.el.before(shadow);
        const [left, right] = this.box();
        const radius = (right - left) * this.unit * 0.48;
        shadow.setAttribute('rx', coord(radius));
        shadow.setAttribute('ry', coord(radius * 0.12));
        shadow.setAttribute('cx', coord(p.x));
        shadow.setAttribute('cy', coord(this.footY()));
        shadow.setAttribute('fill', str(this.options.shadow, '#26170e'));
        shadow.style.opacity = p.stands ? '0' : coord((0.25 * this.unit) / (this.unit + Math.max(0, p.height)));
      }
    }
    return this;
  }
}
