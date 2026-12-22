import { clamp, list, move, num, point, record, shadeColor, str, v, type PointMap, type Side, type V, type Values } from './space.ts';

export type Brush = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export interface Surface {
  name: string;
  color: string;
  path: Path2D;
  part: string;
  center: V;
  width: number;
  detail?: boolean;
  after?: (c: Brush) => void;
}
export interface Geometry {
  shapes: Surface[];
  outline: Path2D;
  shade: Path2D;
  lines: Path2D;
  p: PointMap;
  near: Side;
  meter: number;
  bed?: { head: number; foot: number; top: number; floor: number };
  draw(c: Brush, look?: Values): Geometry;
}
export type Light = readonly number[];
export interface PerformanceArt {
  at(t: number, light?: Light): Geometry;
  draw(c: Brush, t: number, look?: Values): Geometry;
  notes(): string[];
}

export function oval(at: V, rx: number, ry = rx, angle = 0): Path2D {
  const path = new Path2D();
  path.ellipse(at[0], at[1], Math.max(0.01, rx), Math.max(0.01, ry), angle, 0, Math.PI * 2);
  return path;
}
export function polygon(...points: V[]): Path2D {
  const path = new Path2D();
  points.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
  path.closePath();
  return path;
}
export function roundBox(at: V, w: number, h: number, r = 0): Path2D {
  const path = new Path2D();
  path.roundRect(at[0] - w / 2, at[1] - h / 2, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
  return path;
}
export function bone(a: V, b: V, r: number, end = r): Path2D {
  const path = new Path2D();
  const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const normal = angle - Math.PI / 2;
  const from = Math.max(0.01, r),
    to = Math.max(0.01, end);
  path.arc(a[0], a[1], from, normal + Math.PI, normal + Math.PI * 2);
  path.arc(b[0], b[1], to, normal, normal + Math.PI);
  path.closePath();
  return path;
}
export function curve(start: V, knot: V, tip: V, r: number, end = r): Path2D {
  const path = new Path2D();
  const arc = (a: V, b: V) => Math.atan2(b[1] - a[1], b[0] - a[0]) - Math.PI / 2;
  const a = arc(start, knot),
    b = arc(knot, tip),
    m = arc(start, tip),
    half = (r + end) / 2;
  path.arc(start[0], start[1], Math.max(r, 0.01), a + Math.PI, a + Math.PI * 2);
  path.quadraticCurveTo(knot[0] + half * Math.cos(m), knot[1] + half * Math.sin(m), tip[0] + end * Math.cos(b), tip[1] + end * Math.sin(b));
  path.arc(tip[0], tip[1], Math.max(end, 0.01), b, b + Math.PI);
  path.quadraticCurveTo(knot[0] - half * Math.cos(m), knot[1] - half * Math.sin(m), start[0] - r * Math.cos(a), start[1] - r * Math.sin(a));
  path.closePath();
  return path;
}
export const raised = (a: V, b: V, y: number): V => v((a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + y, (a[2] + b[2]) / 2);
export function place(path: Path2D, at: V, sx: number, sy = sx, angle = 0): Path2D {
  const out = new Path2D();
  out.addPath(path, new DOMMatrix().translate(at[0], at[1]).rotate(angle).scale(sx, sy));
  return out;
}

const palettes: Record<string, Values> = {
  soft: { shade: '#45537a', warm: '#ffe1a1' },
  flat: { shade: false },
  paper: { shade: '#6f5973', warm: '#ffe6b9' },
  line: { ink: '#30333c', paper: '#faf4e3', line: 0.0035, shade: false },
  comic: { ink: '#231f2a', line: 0.006, shade: '#363364' },
  marker: { ink: '#433a43', shade: '#995267', line: 0.002 },
  wash: { shade: '#35547d', warm: '#fff0cf' },
};

type Paint = (c: Brush, path: Path2D, color: string, name: string) => void;
const isPaint = (value: unknown): value is Paint => typeof value === 'function';

/** Prepare a whole coat once. Individual plates clip to it in depth order, keeping markings continuous across joints. */
function coatBrush(art: Drawing, paint: Paint) {
  const points = Object.values(art.p);
  const margin = art.size * 0.65;
  const x = Math.min(art.at[0], ...points.map((p) => p[0])) - margin;
  const y = Math.min(art.at[1], ...points.map((p) => p[1])) - margin;
  const w = Math.max(art.at[0], ...points.map((p) => p[0])) + margin - x;
  const h = Math.max(art.at[1], ...points.map((p) => p[1])) + margin - y;
  const scale = Math.min(1.5, 896 / Math.max(w, h));
  const cache = new Map<string, HTMLCanvasElement>();
  return (c: Brush, path: Path2D, fill: string, name: string) => {
    let tile = cache.get(fill);
    if (!tile) {
      tile = document.createElement('canvas');
      tile.width = Math.ceil(w * scale);
      tile.height = Math.ceil(h * scale);
      const ctx = tile.getContext('2d');
      if (!ctx) return paint(c, path, fill, name);
      ctx.scale(tile.width / w, tile.height / h);
      ctx.translate(-x, -y);
      paint(ctx, art.outline, fill, name);
      cache.set(fill, tile);
    }
    c.clip(path, 'evenodd');
    c.drawImage(tile, x, y, w, h);
  };
}

export class Drawing {
  protected continuous = false;
  protected simplicity = 0;
  readonly shapes: Surface[] = [];
  readonly p: PointMap = {};
  readonly outline = new Path2D();
  readonly lines = new Path2D();
  readonly shade = new Path2D();
  readonly at: V;
  readonly light: V;
  readonly near: Side;
  readonly size: number;
  readonly meter: number;
  bed?: Geometry['bed'];
  ground: Path2D | null = null;
  constructor(at: V, size: number, meter: number, near: Side, light?: Light) {
    this.at = at;
    this.near = near;
    this.size = size;
    this.meter = meter;
    this.light = point(light, [-0.7, -1, 0]);
  }
  add(part: string, name: string, color: string, path: Path2D, center: V = this.at, width = this.size * 0.1, detail = false): Surface {
    const shape = { part, name, color, path, center, width, detail };
    this.shapes.push(shape);
    if (detail) this.lines.addPath(path);
    else {
      this.outline.addPath(path);
      // An inset strip along the side opposite the light also gives a reusable clipped shadow path.
      const dx = -Math.sign(this.light[0] || -1) * width * 0.42;
      this.shade.addPath(oval(move(center, dx, 0), width * 0.22, width * 0.52));
    }
    return shape;
  }
  join(part: string, child: Geometry): void {
    this.outline.addPath(child.outline);
    this.lines.addPath(child.lines);
    this.shade.addPath(child.shade);
    for (const surface of child.shapes) this.shapes.push({ ...surface, part });
  }
  finish(): Geometry {
    const shape = this;
    return {
      outline: this.outline,
      lines: this.lines,
      shade: this.shade,
      p: this.p,
      near: this.near,
      meter: this.meter,
      shapes: this.shapes,
      ...(this.bed ? { bed: this.bed } : {}),
      draw(c, look = {}) {
        shape.render(c, look);
        return this;
      },
    };
  }
  private render(c: Brush, look: Values): void {
    const opts = { ...palettes[str(look.style, 'soft')], ...look };
    const only = list(opts.only);
    const colors = record(opts.colors);
    const style = str(opts.style, 'soft');
    const light = point(opts.light, this.light);
    const direction = Math.atan2(light[1], light[0]);
    const line = Math.max(0.45, this.size * num(opts.line, 0.004));
    const flat = opts.flat === true ? str(opts.ink, '#252a2f') : str(opts.flat);
    const ink = str(opts.ink);
    const rim = str(opts.rim);
    const shade = opts.shade === false ? '' : str(opts.shade);
    const warm = str(opts.warm, '#ffeab4');
    const simplify = clamp(num(opts.simple, this.simplicity));
    const texture = this.continuous && isPaint(opts.paint) && !flat && typeof document !== 'undefined' ? coatBrush(this, opts.paint) : null;
    c.save();
    try {
      if (!only.length && opts.shadow !== false && this.ground) {
        c.save();
        c.fillStyle = str(opts.shadow, '#171f32');
        c.globalAlpha *= 0.2;
        c.fill(this.ground);
        c.restore();
      }
      if (rim && !only.length) {
        c.strokeStyle = rim;
        c.lineWidth = num(opts.rimWidth, 0.012) * this.size * 2;
        c.lineJoin = 'round';
        c.stroke(this.outline);
      }
      for (const s of this.shapes) {
        if (only.length && !only.includes(s.part) && !only.includes(s.name)) continue;
        if (opts.held === false && s.part === 'held') continue;
        if (opts.lanyard === false && s.name === 'lanyard') continue;
        if (s.detail && simplify > 0.53 && /^(hair-line|seam|brow|gill|lace|strand|crease|nostril|dot|wrinkle|whiskers|lines)$/.test(s.name))
          continue;
        const path = s.path;
        const color = flat || str(colors[s.name], s.color);
        const forced = opts.mono === true;
        const paper = str(opts.paper, '#f9f4e8');
        const fill = forced ? (s.detail ? ink || '#202431' : paper) : color;
        c.save();
        try {
          if (style === 'paper' && !s.detail) {
            c.shadowColor = 'rgba(17,13,45,.19)';
            c.shadowOffsetY = line * 0.65;
            c.shadowBlur = line;
          }
          if (style === 'wash') c.globalAlpha *= 0.89;
          if (isPaint(opts.paint) && !flat) {
            c.save();
            try {
              if (texture) texture(c, path, fill, s.name);
              else if (s.part === 'head' && opts.shade !== false && (s.name === 'hair' || s.name === 'skin')) {
                const rect = new Path2D();
                rect.rect(s.center[0] - this.size, s.center[1] - this.size, this.size * 2, this.size * 2);
                c.clip(path, 'evenodd');
                opts.paint(c, rect, fill, s.name);
              } else opts.paint(c, path, fill, s.name);
            } finally {
              c.restore();
            }
          } else {
            c.fillStyle = style === 'line' && !s.detail && !flat ? shadeColor(fill, paper, 0.57) : fill;
            c.fill(path, 'evenodd');
          }
          if (simplify > 0.1 && !s.detail && !flat && !opts.paint) {
            c.lineWidth = Math.min(this.size * 0.012, s.width * 0.08) * simplify;
            c.lineJoin = 'round';
            c.strokeStyle = fill;
            c.stroke(path);
          }
          if (style === 'paper') {
            c.shadowColor = 'transparent';
            c.shadowBlur = 0;
          }
          if (!flat && !s.detail && shade && (!opts.paint || look.shade !== undefined || s.part === 'head')) {
            const span = Math.max(0.4, s.width);
            const x = Math.cos(direction) * span,
              y = Math.sin(direction) * span;
            const grad = c.createLinearGradient(s.center[0] - x, s.center[1] - y, s.center[0] + x, s.center[1] + y);
            const facet = clamp(num(opts.facet) + (style === 'comic' || style === 'paper' ? 1 : 0));
            grad.addColorStop(0, shade);
            grad.addColorStop(0.12 + facet * 0.28, shade);
            grad.addColorStop(0.5, 'transparent');
            grad.addColorStop(1, warm);
            c.save();
            c.globalAlpha *= (style === 'soft' ? 0.148 : 0.235) * (1 - 0.68 * simplify);
            c.fillStyle = grad;
            c.fill(path, 'evenodd');
            if (style === 'comic') {
              c.clip(path, 'evenodd');
              const dotSize = Math.max(1, line * 0.8);
              const dots = new Path2D();
              for (let i = -10; i <= 10; i++)
                for (let j = -10; j <= 10; j++) {
                  if (i * x + j * y > 0) continue;
                  const d = span / 10;
                  dots.moveTo(s.center[0] + i * d + dotSize, s.center[1] + j * d);
                  dots.arc(s.center[0] + i * d, s.center[1] + j * d, Math.min(0.24 * d, dotSize * 0.4), 0, Math.PI * 2);
                }
              c.fillStyle = ink || shade;
              c.fill(dots);
            }
            c.restore();
          }
          if (ink && !s.detail && !flat) {
            c.lineWidth = line;
            c.lineJoin = 'round';
            c.lineCap = 'round';
            c.strokeStyle = ink;
            c.stroke(path);
          } else if (!flat && opts.lines && !s.detail && s.part !== 'body' && s.part !== 'head') {
            c.strokeStyle = str(opts.lines, '#334157');
            c.globalAlpha *= 0.28;
            c.lineWidth = line * 0.65;
            c.stroke(path);
          }
          if (!flat) s.after?.(c);
        } finally {
          c.restore();
        }
      }
    } finally {
      c.restore();
    }
  }
}
