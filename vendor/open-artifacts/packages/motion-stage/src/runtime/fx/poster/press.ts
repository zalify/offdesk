import type { Geometry } from '../../figures/paint.ts';
import { curve } from '../curve.ts';
import { makeLayer } from '../paint.ts';
import { rng } from '../numbers.ts';
import { ANGLE_OTHERWISE, PLATE_SHIFT, SCREEN_ANGLE, SHIFT_OTHERWISE, dotRadius, wobble } from './inks.ts';
import { clamp01 } from './timing.ts';

export type Ctx = CanvasRenderingContext2D;
export type Box = readonly [number, number, number, number];

/** Options a plate takes as the film gives them. */
export type PlateOptions = Record<string, unknown>;

const TAU = Math.PI * 2;
const SPECK_TILE = 384;

/** A cache that keeps the `most` used last. */
class Kept<T> {
  private readonly map = new Map<string, T>();
  private readonly most: number;
  constructor(most: number) {
    this.most = most;
  }
  get(key: string, make: () => T): T {
    const had = this.map.get(key);
    if (had !== undefined) {
      this.map.delete(key);
      this.map.set(key, had);
      return had;
    }
    const made = make();
    if (this.map.size >= this.most) {
      const oldest = this.map.keys().next();
      if (!oldest.done) this.map.delete(oldest.value);
    }
    this.map.set(key, made);
    return made;
  }
}

const str = (v: unknown, otherwise: string): string => (typeof v === 'string' && v ? v : otherwise);
const num = (v: unknown, otherwise: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : otherwise);
const pt = (v: unknown): [number, number] => (Array.isArray(v) ? [Number(v[0]) || 0, Number(v[1]) || 0] : [0, 0]);
const pts = (v: unknown): [number, number][] => (Array.isArray(v) ? v.map(pt) : []);

/**
 * The press: prints paths in spot inks on a canvas, as a screenprinter would. It knows the film's inks (by `hexOf`),
 * whether the film is flat (no specks, dots or misregistration), how many pixels a frame unit is drawn at, and how far
 * each plate has been pulled across the sheet.
 */
export class Press {
  flat = false;
  /** Pixels a frame unit is painted at. */
  px = 1;
  /** How far each plate is pulled, 0 to 1; null: all of them. */
  pulled: Readonly<Record<string, number>> | null = null;
  private readonly hexOf: (ink: string) => string;
  private readonly dotTiles = new Kept<CanvasPattern | null>(120);
  private readonly solidTiles = new Kept<CanvasPattern | null>(40);
  private readonly paths = new Kept<Path2D>(400);
  private readonly wobbles = new Kept<number[]>(60);
  private specks: HTMLCanvasElement | null = null;

  constructor(hexOf: (ink: string) => string) {
    this.hexOf = hexOf;
  }

  hex(ink: unknown): string {
    return this.hexOf(str(ink, 'key'));
  }

  // Paths, in frame units.
  rect(x: number, y: number, w: number, h: number, r = 0): Path2D {
    const p = new Path2D();
    if (r) p.roundRect(x, y, w, h, r);
    else p.rect(x, y, w, h);
    return p;
  }
  oval(x: number, y: number, rx: number, ry = rx, turn = 0): Path2D {
    const p = new Path2D();
    p.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), turn, 0, TAU);
    return p;
  }
  ring(x: number, y: number, inner: number, outer: number): Path2D {
    const p = new Path2D();
    p.arc(x, y, Math.max(0, outer), 0, TAU);
    p.moveTo(x + inner, y);
    p.arc(x, y, Math.max(0, inner), 0, TAU, true);
    return p;
  }
  poly(points: unknown, close = true): Path2D {
    const p = new Path2D();
    pts(points).forEach(([x, y], i) => (i === 0 ? p.moveTo(x, y) : p.lineTo(x, y)));
    if (close) p.closePath();
    return p;
  }
  smooth(points: unknown, close = true): Path2D {
    const p = new Path2D();
    curve(p, Array.isArray(points) ? points : [], close);
    return p;
  }
  outline(d: unknown): Path2D {
    const text = String(d);
    return this.paths.get(text, () => new Path2D(text));
  }
  join(paths: unknown[]): Path2D {
    const p = new Path2D();
    for (const q of paths.flat(Infinity)) if (q instanceof Path2D) p.addPath(q);
    return p;
  }

  /** Clips to the part of the sheet plate `ink` has been pulled over; false: none of it yet. */
  private pull(c: Ctx, ink: string): boolean {
    const k = this.pulled?.[ink] ?? 1;
    if (k >= 1) return true;
    if (k <= 0) return false;
    const w = c.canvas.width;
    const h = c.canvas.height;
    // The pull runs up the sheet for b and paper, right to left for the key, left to right for the rest.
    const upward = ink === 'b' || ink === 'paper';
    const across = (upward ? h : w) + 200 * this.px;
    const side = upward ? w : h;
    const front = k * across - 100 * this.px;
    const ragged = this.wobbles.get('pull' + this.px, () => wobble(rng(5), 24, 70 * this.px));
    const place = (u: number, v: number): [number, number] => (upward ? [v, h - u] : ink === 'key' ? [w - u, v] : [u, v]);
    const edge = new Path2D();
    edge.moveTo(...place(-300, -9));
    ragged.forEach((d, i) => edge.lineTo(...place(front + d, (i * (side + 18)) / 24 - 9)));
    edge.lineTo(...place(-300, side + 9));
    const inFrame = new Path2D();
    inFrame.addPath(edge, c.getTransform().inverse());
    c.clip(inFrame);
    return true;
  }

  /** A halftone of tint level 0 to 12 for plate `ink`, dots `pitch` apart. */
  private dots(ink: string, level: number, pitch: number): CanvasPattern | null {
    const hex = this.hex(ink);
    const angle = SCREEN_ANGLE[ink] ?? ANGLE_OTHERWISE;
    // Small tiles turned at an angle are slow to repeat: a 45° screen is an upright checkerboard of dots.
    const square = angle === 45;
    const cell = square ? 34 : 48;
    const pattern = this.dotTiles.get(hex + '/' + level + '/' + square, () => {
      const g = makeLayer(cell * 4, cell * 4);
      g.fillStyle = hex;
      const r = dotRadius(level) * cell;
      for (let i = -1; i < 5; i++)
        for (let j = -1; j < 5; j++) {
          if (square && (i + j) % 2 === 0) continue;
          g.beginPath();
          if (square) g.arc(i * cell, j * cell, (r * 2) / Math.SQRT2, 0, TAU);
          else g.arc((i + 0.5) * cell, (j + 0.5) * cell, r, 0, TAU);
          g.fill();
        }
      return g.createPattern(g.canvas, 'repeat');
    });
    pattern?.setTransform(square ? new DOMMatrix().scale(pitch / Math.SQRT2 / cell) : new DOMMatrix().rotate(angle).scale(pitch / cell));
    return pattern;
  }

  /** A flat ink with the stock showing through in specks, laid on `under` where given. */
  solid(c: Ctx, ink: string, under?: string): string | CanvasPattern {
    const hex = this.hex(ink);
    if (this.flat) return hex;
    this.specks ??= this.speckTile();
    const specks = this.specks;
    const pattern = this.solidTiles.get(hex + '/' + (under ?? ''), () => {
      const g = makeLayer(SPECK_TILE, SPECK_TILE);
      g.fillStyle = hex;
      g.fillRect(0, 0, SPECK_TILE, SPECK_TILE);
      g.globalCompositeOperation = 'destination-out';
      g.drawImage(specks, 0, 0);
      if (under) {
        g.globalCompositeOperation = 'destination-over';
        g.fillStyle = under;
        g.fillRect(0, 0, SPECK_TILE, SPECK_TILE);
      }
      return g.createPattern(g.canvas, 'repeat');
    });
    if (!pattern) return hex;
    const m = c.getTransform();
    const scale = Math.hypot(m.a, m.b) || 1;
    const k = Math.min(3, Math.max(0.1, (1.1 * this.px) / scale));
    pattern.setTransform(new DOMMatrix().scale(k));
    return pattern;
  }

  /** Register the clothes against the silhouette. A prop stays on top, exactly on its grip. */
  figure(c: Ctx, frame: Geometry, colors: Record<string, string>, shadow: boolean): void {
    const { meter, outline, lines, p } = frame;
    const pitch = Math.max(5, meter / 36);
    const left = p['toeL'];
    const right = p['toeR'];
    if (shadow && left && right) {
      const spread = Math.hypot(left[0] - right[0], left[1] - right[1]);
      const ground = this.oval((left[0] + right[0]) / 2, Math.max(left[1], right[1]), spread / 2 + meter * 0.24, meter * 0.048);
      this.ink(c, ground, 'key', { tint: 0.45, over: true, pitch, reg: 0 });
    }
    const style = {
      style: 'flat',
      colors,
      shadow: false,
      shade: false,
      paint: (target: Ctx, path: Path2D, name: string) => {
        target.fillStyle = this.solid(target, name);
        target.fill(path, 'evenodd');
      },
    };
    c.save();
    try {
      if (!this.pull(c, 'key')) return;
      c.fillStyle = this.hex('key');
      c.fill(outline);
      c.save();
      try {
        c.clip(outline);
        const shift = this.flat ? 0 : meter / 95;
        c.translate(shift, shift * 0.66);
        frame.draw(c, { ...style, held: false });
        this.ink(c, frame.shade, 'key', { tint: 0.3, over: true, pitch, reg: 0 });
        c.fillStyle = this.hex('key');
        c.globalAlpha *= 0.55;
        c.fill(lines);
      } finally {
        c.restore();
      }
      frame.draw(c, { ...style, only: 'held' });
    } finally {
      c.restore();
    }
  }

  private speckTile(): HTMLCanvasElement {
    const g = makeLayer(SPECK_TILE, SPECK_TILE);
    const random = rng(11);
    for (let i = 0; i < 3600; i++) {
      g.globalAlpha = 0.12 + random() * 0.5;
      const size = random() < 0.94 ? 1 + random() * 1.2 : 2.8;
      g.fillRect(random() * SPECK_TILE, random() * SPECK_TILE, size, size);
    }
    return g.canvas;
  }

  /** A plate: solid, or dots for `tint`; `over` overprints; `gap` a dark sliver out of register under it. */
  ink(c: Ctx, path: Path2D, inkName: unknown, o: PlateOptions = {}): void {
    const ink = str(inkName, 'key');
    const rule: CanvasFillRule = o['rule'] === 'evenodd' ? 'evenodd' : 'nonzero';
    c.save();
    try {
      if (!this.pull(c, str(o['with'], ink))) return;
      const [dx, dy] = this.flat ? [0, 0] : (PLATE_SHIFT[ink] ?? SHIFT_OTHERWISE);
      const reg = num(o['reg'], 1);
      if (o['gap'] && !this.flat) {
        c.fillStyle = this.hex(str(o['gap'], 'key'));
        c.fill(path, rule);
      }
      if (o['over']) c.globalCompositeOperation = 'multiply';
      c.translate(dx * reg, dy * reg);
      const tint = num(o['tint'], 0);
      if (tint && this.flat) c.globalAlpha *= tint;
      c.fillStyle = tint && !this.flat ? (this.dots(ink, Math.round(tint * 12), num(o['pitch'], 14)) ?? this.hex(ink)) : this.solid(c, ink);
      c.fill(path, rule);
    } finally {
      c.restore();
    }
  }

  /** A halftone that darkens from `d0` at `a` to `d1` at `b`, inside `path`. */
  tone(c: Ctx, path: Path2D, inkName: unknown, a: unknown, b: unknown, d0 = 0, d1 = 0.6, pitch = 14, rule: CanvasFillRule = 'nonzero'): void {
    if (this.flat) return;
    const ink = str(inkName, 'key');
    const [ax, ay] = pt(a);
    const [bx, by] = pt(b);
    const length = Math.hypot(bx - ax, by - ay) || 1;
    const ux = (bx - ax) / length;
    const uy = (by - ay) / length;
    const BANDS = 12;
    const FAR = 5000;
    const levelOf = (i: number): number => Math.min(12, Math.round(12 * (i < 0 ? d0 : i >= BANDS ? d1 : d0 + ((d1 - d0) * (i + 0.5)) / BANDS)));
    const toFrame = (u: number, v: number): [number, number] => [ax + ux * u - uy * v, ay + uy * u + ux * v];
    c.save();
    try {
      if (!this.pull(c, ink)) return;
      c.clip(path, rule);
      // Bands of one level are laid as one strip, the first and last running on past the ends.
      let i = -1;
      while (i <= BANDS) {
        const level = levelOf(i);
        let j = i + 1;
        while (j <= BANDS && levelOf(j) === level) j++;
        if (level >= 1) {
          const from = i < 0 ? -FAR : (length * i) / BANDS;
          const to = j > BANDS ? length + FAR : j < 1 ? 0 : (length * j) / BANDS;
          c.fillStyle = this.dots(ink, level, pitch) ?? this.hex(ink);
          c.beginPath();
          c.moveTo(...toFrame(from, FAR));
          c.lineTo(...toFrame(to, FAR));
          c.lineTo(...toFrame(to, -FAR));
          c.lineTo(...toFrame(from, -FAR));
          c.fill();
        }
        i = j;
      }
    } finally {
      c.restore();
    }
  }

  line(c: Ctx, path: Path2D, inkName: unknown = 'key', width = 8, o: PlateOptions = {}): void {
    const ink = str(inkName, 'key');
    c.save();
    try {
      if (!this.pull(c, str(o['with'], ink))) return;
      if (o['over']) c.globalCompositeOperation = 'multiply';
      c.strokeStyle = this.hex(ink);
      c.lineWidth = width;
      c.lineJoin = 'round';
      c.lineCap = o['cap'] === 'butt' || o['cap'] === 'square' ? o['cap'] : 'round';
      if (Array.isArray(o['dash'])) c.setLineDash(o['dash'].map(Number));
      if (o['draw'] !== undefined) {
        const L = num(o['len'], 3000);
        c.setLineDash([L * clamp01(num(o['draw'], 0)), L * 2]);
      }
      c.stroke(path);
    } finally {
      c.restore();
    }
  }

  /** A main part: its plate, a halftone on its shadow side, a cut highlight up and left, an outline. */
  form(c: Ctx, path: Path2D, ink: unknown, box: unknown, o: PlateOptions = {}): void {
    const [x, y, w, h] = Array.isArray(box) ? box.map((v) => Number(v) || 0) : [0, 0, 0, 0];
    const rule: CanvasFillRule = o['rule'] === 'evenodd' ? 'evenodd' : 'nonzero';
    this.ink(c, path, ink, o);
    if (o['shade'] !== false) this.tone(c, path, str(o['shade'], 'key'), [x + w * 0.4, y + h * 0.3], [x + w, y + h], 0, num(o['dark'], 0.5), num(o['pitch'], 13), rule);
    if (o['lit']) {
      // What is inside the part and not inside the part moved down and right: a crescent along its top left.
      const inset = num(o['edge'], 0) || Math.min(w, h) * 0.045;
      const crescent = new Path2D();
      crescent.rect(x - 999, y - 999, w + 1998, h + 1998);
      crescent.addPath(path, new DOMMatrix().translate(inset, inset));
      c.save();
      try {
        c.clip(path, rule);
        this.ink(c, crescent, str(o['lit'], 'paper'), { rule: 'evenodd', reg: 0 });
      } finally {
        c.restore();
      }
    }
    if (o['line']) this.line(c, path, str(o['line'], 'key'), num(o['w'], 7));
  }

  /** A hard shadow, overprinted in dots. */
  cast(c: Ctx, path: Path2D, dx = 30, dy = 30, ink: unknown = 'key', tint = 0.55): void {
    c.save();
    try {
      c.translate(dx, dy);
      this.ink(c, path, ink, { over: true, tint, pitch: 12, reg: 0 });
    } finally {
      c.restore();
    }
  }

  /** Draws `draw` placed at x, y, scaled by `k` (a number or [x, y]) and turned by `degrees`. */
  at(c: Ctx, x: number, y: number, k: unknown, degrees: number, draw: (c: Ctx) => void): void {
    const [kx, ky] = Array.isArray(k) ? [Number(k[0]) || 0, Number(k[1]) || 0] : [num(k, 1), num(k, 1)];
    if (!Array.isArray(k) && !(kx > 0)) return;
    c.save();
    try {
      c.translate(x, y);
      c.rotate(((Number(degrees) || 0) * Math.PI) / 180);
      c.scale(kx, ky);
      draw(c);
    } finally {
      c.restore();
    }
  }

  /** Streaks racing across a box, `dir` 1 to the left (leaving the right), -1 to the right. */
  speed(c: Ctx, x: number, y: number, w: number, h: number, t: number, ink: unknown = 'key', seed = 1, dir = 1): void {
    const random = rng(seed);
    const streaks = new Path2D();
    for (let i = 0; i < 16; i++) {
      const long = w * (0.12 + random() * 0.3);
      const far = (random() + t * (1.2 + random())) % 1;
      const thick = 5 + random() * 12;
      const top = y + random() * h;
      const left = dir > 0 ? x + w - far * (w + long) : x - long + far * (w + long);
      streaks.moveTo(left, top);
      streaks.lineTo(left + long, top - thick / 2);
      streaks.lineTo(left + long, top + thick / 2);
      streaks.closePath();
    }
    c.save();
    try {
      c.clip(this.rect(x, y, w, h));
      this.ink(c, streaks, ink, { reg: 0 });
    } finally {
      c.restore();
    }
  }

  /** A round thing from its profile, `[radius, y]` from top to bottom, seen a little from above. */
  lathe(c: Ctx, profile: unknown, ink: unknown, o: PlateOptions = {}): Path2D {
    const rows = pts(profile);
    const top = rows[0] ?? [0, 0];
    const bottom = rows[rows.length - 1] ?? top;
    const widest = Math.max(0, ...rows.map(([r]) => r));
    const tilt = num(o['tilt'], 0.16);
    const body = new Path2D();
    rows.forEach(([r, y], i) => (i === 0 ? body.moveTo(r, y) : body.lineTo(r, y)));
    body.ellipse(0, bottom[1], bottom[0], bottom[0] * tilt, 0, 0, Math.PI);
    for (let i = rows.length - 1; i >= 0; i--) {
      const [r, y] = rows[i] ?? [0, 0];
      body.lineTo(-r, y);
    }
    body.ellipse(0, top[1], top[0], top[0] * tilt, 0, Math.PI, TAU);
    this.ink(c, body, ink, o);
    this.tone(c, body, str(o['shade'], 'key'), [widest * 0.1, 0], [widest, 0], 0, num(o['dark'], 0.6), num(o['pitch'], 12));
    if (o['lit'] !== false) {
      const band = [...rows.map(([r, y]): [number, number] => [-r * 0.72, y]), ...rows.map(([r, y]): [number, number] => [-r * 0.56, y]).reverse()];
      this.ink(c, this.poly(band), str(o['lit'], 'paper'), { reg: 0 });
    }
    if (o['top']) this.ink(c, this.oval(0, top[1], top[0] * 0.94, top[0] * tilt * 0.94), o['top'], { reg: 0 });
    return body;
  }

  /** A tube along points: an outline, its ink, and a thin highlight. */
  tube(c: Ctx, points: unknown, width: number, ink: unknown, o: PlateOptions = {}): void {
    const list = pts(points);
    const path = list.length > 2 ? this.smooth(list, false) : this.poly(list, false);
    this.line(c, path, str(o['edge'], 'key'), width + Math.max(5, width * 0.2), o);
    this.line(c, path, ink, width, o);
    if (o['lit'] === false) return;
    c.save();
    try {
      c.translate(-width * 0.2, -width * 0.2);
      this.line(c, path, str(o['lit'], 'paper'), width * 0.16, o);
    } finally {
      c.restore();
    }
  }

  /** Wisps rising `height` from x, y and fading as they go. */
  steam(c: Ctx, x: number, y: number, height: number, t: number, ink: unknown = 'paper', count = 3): void {
    const steps = [0, 0.25, 0.5, 0.75, 1];
    for (let i = 0; i < count; i++) {
      const rise = (t * 0.5 + i / count) % 1;
      const middle = x + (i - (count - 1) / 2) * height * 0.2;
      const side = (u: number, s: number): [number, number] => [
        middle + Math.sin(u * 5 + t * 3 + i * 2) * height * 0.07 * (0.3 + u) + s * height * 0.045 * Math.sin(u * Math.PI),
        y - height * (0.08 + rise * 0.25 + u * 0.65),
      ];
      const wisp = this.smooth([...steps.map((u) => side(u, 1)), ...[...steps].reverse().map((u) => side(u, -1))]);
      this.ink(c, wisp, ink, { tint: 0.75 * Math.sin(Math.min(1, rise * 1.1 + 0.12) * Math.PI) + 0.15, pitch: 9, reg: 0 });
    }
  }

  /** What stands behind the hero: stripes, a split, or a ramp of dots. */
  field(c: Ctx, frame: { W: number; H: number }, kind: unknown, ink: unknown, where: unknown, t = 0): void {
    const { W, H } = frame;
    const [x, y, r] = Array.isArray(where) ? [num(where[0], W / 2), num(where[1], H / 2), num(where[2], Math.min(W, H) * 0.6)] : [W / 2, H / 2, Math.min(W, H) * 0.6];
    if (kind === 'stripes') {
      const bars: Path2D[] = [];
      for (let i = 0; i < 17; i++) bars.push(this.rect((i - 8 + (t % 1)) * r * 0.55, -W, r * 0.27, W * 2));
      this.at(c, x, y, 1, 20, (g) => this.ink(g, this.join(bars), ink, { tint: 0.4, pitch: 16 }));
    } else if (kind === 'split')
      this.ink(c, this.poly([
        [x + H * 0.25, -H],
        [W * 2, -H],
        [W * 2, H * 2],
        [x - H * 0.5, H * 2],
      ]), ink);
    else this.tone(c, this.rect(-W, -H, W * 3, H * 3), ink, [0, y - r], [0, y + r], 0, 0.9, 22);
  }
}
