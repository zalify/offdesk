import { coord, svg } from '../drawings/paths.ts';
import { clamp, seg, smoothstep, step } from '../kit/math.ts';
import { coastlines, onLand } from './coasts.ts';
import { flight, Projection, type Location, type ViewOptions } from './projection.ts';

export interface MapOptions extends ViewOptions {
  w?: number;
  h?: number;
  sea?: string;
  land?: string;
  ink?: string;
  look?: string | Record<string, unknown>;
  seed?: number;
  paint?: (path: string, style: Record<string, unknown>) => SVGElement | { el: SVGElement };
}

interface Pin {
  at?: number;
  r?: number;
  color?: string;
  ink?: string;
  label?: string;
  size?: number;
  text?: string;
  halo?: string;
  side?: 'left' | 'right';
}

interface Route {
  from?: number;
  to?: number;
  head?: boolean;
  color?: string;
  w?: number;
  bow?: number;
}

interface Annotation {
  position(): void;
  seek(t: number): void;
}

export type MapFactory = (options?: MapOptions) => Atlas;
const factories = new WeakMap<object, MapFactory>();

/** Use the scene's own dimensions, even if the function is saved and called later. */
export function mapFor(view: { readonly W: number; readonly H: number }): MapFactory {
  const existing = factories.get(view);
  if (existing) return existing;
  const build: MapFactory = (o = {}) => new Atlas(o.w || view.W, o.h || view.H, o);
  factories.set(view, build);
  return build;
}

let serial = 0;
function clip(defs: SVGDefsElement, parent: SVGElement): SVGClipPathElement {
  const shape = svg('clipPath', defs);
  shape.id = 'geo-clip-' + ++serial;
  parent.setAttribute('clip-path', `url(#${shape.id})`);
  return shape;
}

function attributes(node: SVGElement, values: Record<string, string | number>): void {
  for (const [key, value] of Object.entries(values)) node.setAttribute(key, String(value));
}

function pinMark(view: Projection, marks: SVGElement, point: Location, style: Pin): Annotation {
  const radius = style.r || Math.max(5, view.x / 100);
  const group = svg('g', marks);
  group.setAttribute('class', 'pin');
  const dot = svg('circle', group);
  attributes(dot, { r: radius, fill: style.color || 'var(--accent)', stroke: style.ink || 'var(--second)', 'stroke-width': radius / 3 });
  if (style.label) {
    const label = svg('text', group);
    const alignLeft = style.side === 'left';
    const size = style.size || Math.max(18, view.x / 31);
    label.textContent = style.label;
    label.style.font = `600 ${size}px var(--sans, sans-serif)`;
    attributes(label, {
      x: (alignLeft ? -1.8 : 1.8) * radius, y: size * 0.34, 'text-anchor': alignLeft ? 'end' : 'start',
      fill: style.text || 'var(--second)', stroke: style.halo || 'var(--ground)', 'paint-order': 'stroke', 'stroke-width': size / 5,
    });
  }
  return {
    position() {
      const { x, y, facing } = view.project(point);
      group.style.display = facing < 0 ? 'none' : '';
      group.setAttribute('transform', `translate(${coord(x)} ${coord(y)})`);
    },
    seek(t) {
      const k = seg(t - (style.at ?? 0), 0, 0.35);
      group.style.opacity = String(k);
      dot.setAttribute('r', coord(radius * (1 + (1 - k) / 2)));
    },
  };
}

export function routePaths(view: Projection, samples: readonly Location[], bow: number): string[] {
  const result: string[] = [];
  let previous: number | undefined;
  const angle = Math.PI / Math.max(1, samples.length - 1);
  for (const [i, sample] of samples.entries()) {
    const { x, y, facing } = view.project(sample);
    if (facing < 0) {
      previous = undefined;
      continue;
    }
    const newPart = previous === undefined || Math.abs(previous - x) > view.x;
    const xy = Math.round(x * 10) / 10 + ' ' + Math.round((y - view.x * bow / 5 * Math.sin(i * angle)) * 10) / 10;
    if (newPart) result.push('M' + xy);
    else result[result.length - 1] += 'L' + xy;
    previous = x;
  }
  return result;
}

function routeMark(view: Projection, marks: SVGElement, stops: readonly Location[], style: Route): Annotation {
  const samples = flight(stops);
  const width = style.w || Math.max(3, view.x / 160);
  const color = style.color || 'var(--second)';
  const group = svg('g', marks);
  group.setAttribute('class', 'route');
  const head = style.head === false ? null : svg('circle', marks);
  if (head) attributes(head, { class: 'route-head', fill: color, r: 1.8 * width });
  const from = style.from ?? 0, to = style.to ?? from + 2;
  const legs: Array<{ path: SVGPathElement; offset: number; length: number }> = [];
  let total = 0;
  return {
    position() {
      const paths = routePaths(view, samples, style.bow ?? 0);
      while (legs.length > paths.length) legs.pop()!.path.remove();
      total = 0;
      for (const [index, commands] of paths.entries()) {
        const path = legs[index]?.path ?? svg('path', group);
        attributes(path, { d: commands, fill: 'none', stroke: color, 'stroke-width': width, 'stroke-linecap': 'round' });
        const length = path.getTotalLength();
        path.style.strokeDasharray = `${length} ${length}`;
        legs[index] = { path, offset: total, length };
        total += length;
      }
    },
    seek(t) {
      const phase = from < to ? smoothstep(from, to, t) : step(t, from);
      const distance = phase * total;
      if (head) {
        head.style.opacity = '0';
        if (!distance) {
          head.removeAttribute('cx');
          head.removeAttribute('cy');
        }
      }
      for (const { path, offset, length } of legs) {
        const shown = clamp(distance - offset, 0, length);
        path.style.opacity = shown ? '1' : '0';
        path.style.strokeDashoffset = String(length - shown);
        if (head && shown && distance <= offset + length) {
          const p = path.getPointAtLength(shown);
          attributes(head, { cx: p.x, cy: p.y });
          if (phase < 1) head.style.opacity = '1';
        }
      }
    },
  };
}

function valid(point: Location): boolean {
  return Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]);
}

export class Atlas {
  readonly el = svg('g');
  readonly w: number;
  readonly h: number;
  private readonly view: Projection;
  private readonly marks: SVGGElement;
  private readonly mask: SVGPathElement;
  private readonly outline?: SVGPathElement;
  private readonly notes = new Map<string, Annotation>();
  private time?: number;
  private warned = false;

  constructor(w: number, h: number, options: MapOptions) {
    this.view = new Projection(w, h, options);
    this.w = w;
    this.h = h;
    this.el.setAttribute('class', 'map');
    const defs = svg('defs', this.el);
    const art = svg('g', this.el);
    art.setAttribute('class', 'art');
    attributes(svg('rect', clip(defs, art)), { width: w, height: h });
    const sea = options.sea || 'var(--ground)';
    if (this.view.kind === 'globe') {
      attributes(svg('circle', art), { class: 'sea', cx: w / 2, cy: h / 2, r: this.view.scale, fill: sea });
    } else {
      const water = svg('rect');
      this.el.insertBefore(water, art);
      attributes(water, { class: 'sea', x: -w, y: -h, width: 3 * w, height: 3 * h, fill: sea });
    }
    const land = svg('g', art);
    land.setAttribute('class', 'land');
    const fill = options.land || 'var(--main)';
    if (options.paint) {
      const tile = options.paint(`M0 0H${w}V${h}H0Z`, { fill, look: options.look, seed: options.seed ?? 1 });
      this.mask = svg('path', clip(defs, land));
      this.mask.setAttribute('clip-rule', 'evenodd');
      land.appendChild('el' in tile ? tile.el : tile);
    } else {
      this.mask = svg('path', land);
      attributes(this.mask, { class: 'coast', fill, 'fill-rule': 'evenodd' });
      const pen = typeof options.look === 'object' ? options.look : null;
      const width = typeof pen?.line === 'number' ? pen.line * 40 : options.ink ? 1.2 : 0;
      if (width > 0) {
        this.outline = svg('path', land);
        const ink = options.ink || (typeof pen?.ink === 'string' ? pen.ink : 'var(--second)');
        attributes(this.outline, { class: 'coast-line', stroke: ink, 'stroke-width': width, 'stroke-linejoin': 'round', fill: 'none' });
      }
    }
    this.redraw();
    this.marks = svg('g', art);
    this.marks.setAttribute('class', 'marks');
  }

  private redraw(): void {
    const paths = coastlines(this.view);
    this.mask.setAttribute('d', paths.fill);
    this.outline?.setAttribute('d', paths.stroke);
    for (const note of this.notes.values()) note.position();
    if (this.time !== undefined) this.play(this.time);
  }

  private add(key: string, make: () => Annotation): this {
    if (!this.notes.has(key)) {
      const note = make();
      this.notes.set(key, note);
      note.position();
    }
    return this;
  }

  private skip(): this {
    if (!this.warned) console.warn('Skipped an invalid map annotation. Use [longitude, latitude] with finite numbers.');
    this.warned = true;
    return this;
  }

  xy(point: Location): [number, number] {
    const { x, y } = this.view.project(point);
    return [x, y];
  }

  onLand(point: Location): boolean {
    return onLand(point);
  }

  pin(point: Location, options: Pin = {}): this {
    if (!valid(point)) return this.skip();
    return this.add('pin:' + JSON.stringify([point, options]), () => pinMark(this.view, this.marks, point, options));
  }

  route(stops: readonly Location[], options: Route = {}): this {
    if (!Array.isArray(stops) || stops.length === 0 || !stops.every(valid)) return this.skip();
    return this.add('route:' + JSON.stringify([stops, options]), () => routeMark(this.view, this.marks, stops, options));
  }

  spin(degrees: number): this {
    if (this.view.spin(degrees)) this.redraw();
    return this;
  }

  play(t: number): this {
    this.time = t;
    for (const note of this.notes.values()) note.seek(t);
    return this;
  }
}
