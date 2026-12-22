/**
 * Hand-made marks for the vector looks, each in drawing coordinates:
 *
 * - {@link penRibbons}: a line as a pen or pencil draws it, a filled ribbon
 *   that tapers at both ends, drifts a little, swells where the pen presses
 *   and runs heavier on the side away from the light.
 * - {@link pencilFill}: broad pencil strokes laid back and forth across a
 *   filled area, bowed, chained into zigzags and lifted between rows.
 * - {@link dotScreen}: halftone dots on a 45° grid, larger where the area is
 *   darker and away from the light.
 */

import { tuneLookColor } from './look-color.ts';
import {
  cornerPieces,
  dashPieces,
  lookDistance,
  polylineSpan,
  ribbonPath,
  ringArea,
  smoothNoise,
  stepPoints,
  stretchPoints,
  wobblePoints,
  type LookBox,
  type LookBudget,
  type LookOutline,
  type LookPoint,
} from './look-geometry.ts';
import { createSvgElement, type XmlElement } from './xml.ts';

/** Where light comes from (a unit vector, y down): the upper left. */
export const LOOK_LIGHT: Readonly<LookPoint> = [-0.55, -0.83];

/** How a pen draws a line; lengths are in look units (a drawing 800 wide has a unit of 1). */
export interface PenStyle {
  /** Line width as a share of the drawn stroke's width. */
  scale: number;
  /** Narrowest the line gets, in units. */
  narrowest?: number;
  /** How much lines thinner than about two units fade (0–1). */
  fade?: number;
  /** How much the width swells and thins along the line, as a share of the swing. */
  pressure: number;
  /** Lengths over which the start and the end taper, in units. */
  taper: readonly [number, number];
  /** Sideways drift and its wavelength, in units. */
  drift?: readonly [number, number];
  /** How far a long line runs past its ends, in units. */
  overshoot?: number;
  /** Share of a closed outline the pen goes over twice where it comes round. */
  retrace?: number;
  /** How much heavier a closed outline is on the side away from the light. */
  shade?: number;
}

/** A filled area as the fills see it. */
export interface PaintArea {
  /** Look unit (drawing size / 800). */
  unit: number;
  /** Side of the coverage grid's cells. */
  cell: number;
  format: (value: number) => string;
  random: () => number;
  /** Noise seed for this area. */
  seed: number;
  outlines: readonly LookOutline[];
  box: LookBox;
  /** Square root of the area. */
  side: number;
  /** 0–1: how far the area is from tiny (1 from about 60 units across). */
  small: number;
  /** Typical thickness: area over (most of) its diagonal. */
  thin: number;
  /** 0–1: how dark the fill is, times its alpha when translucent. */
  dark: number;
  /** True where the area shows (inside it and not covered by a later opaque fill). */
  sees: (point: LookPoint) => boolean;
  /** -1–1: how lit a point is, by where it sits in the area's box. */
  lit: (point: LookPoint) => number;
  budget: LookBudget;
}

/** Broad pencil strokes across a filled area. */
export interface PencilFillStyle {
  kind: 'pencil';
  /** Stroke width in units (before narrow areas scale it down). */
  width: number;
  /** How much of a narrow area's thickness one stroke may take. */
  fit: number;
  /** Row spacing as a share of the stroke width. */
  spacing: number;
  /** How far each stroke bows, as a share of its length. */
  bow: number;
  /** How much the rows fan apart across the area. */
  fan: number;
  /** How far strokes run past the edge, in units. */
  overshoot: number;
  /** How far strokes may stop short of the edge, in units. */
  shortfall: number;
  /** Chance a stroke carries on into the next rows as a zigzag. */
  chain: number;
  /** How much the stroke width swells and thins. */
  pressure: number;
  /** Degrees the strokes turn off the area's main axis. */
  turn: number;
  /** Offset of the whole fill, in units (scaled down for small areas). */
  offset: readonly [number, number];
  /** Opacity of the strokes. */
  strength: number;
  /** Extra opacity for small areas. */
  smallBoost?: number;
  /** Smallest area (in units, by side and thickness) that gets strokes. */
  minSize?: number;
  /** Nearly white fills fade out. */
  fadeWhite?: boolean;
  /** Only where the area is lit more than this. */
  litOver?: number;
  /** Lightness and chroma change of the stroke color. */
  tune?: readonly [number, number];
  /** On a dark board: opacity factor, lightness change and least opacity. */
  onDark: readonly [number, number, number?];
  /** Opacity follows the fill's alpha (for translucent fills). */
  byAlpha?: boolean;
}

/** Halftone dots across a filled area. */
export interface DotFillStyle {
  kind: 'dots';
  /** Grid spacing in units. */
  spacing: number;
  /** Dot sizes (in units) for the faintest and fullest tone. */
  size: readonly [number, number];
  /** How much the fill's darkness adds to the dots. */
  tone: number;
  /** How much the shadow side adds to the dots. */
  shade?: number;
  /** Tone every dot starts from. */
  floor?: number;
  /** Lightness and chroma change of the dot color. */
  tune?: readonly [number, number];
  /** Opacity of the dots. */
  strength: number;
  /** Smallest area side (in units) that gets dots. */
  minSize?: number;
  /** Dots in the pen's ink instead of the fill's color. */
  inked?: boolean;
}

/** The main axis of some outlines (radians), from the second moments of points spaced along them. */
export function mainAxis(outlines: readonly LookOutline[], unit: number): number {
  const points = outlines.flatMap((outline) => stepPoints(outline.points, true, 12 * unit));
  if (points.length === 0) return 0;
  let [sumX, sumY] = [0, 0];
  for (const [x, y] of points) [sumX, sumY] = [sumX + x, sumY + y];
  const [meanX, meanY] = [sumX / points.length, sumY / points.length];
  let [xx, yy, xy] = [0, 0, 0];
  for (const [x, y] of points) {
    const [dx, dy] = [x - meanX, y - meanY];
    xx += dx * dx;
    yy += dy * dy;
    xy += dx * dy;
  }
  const level = (sum: number): number => Math.round((sum / points.length / unit ** 2) * 100);
  return Math.atan2(2 * level(xy), level(xx) - level(yy)) / 2;
}

/** A run of strokes, one per row, that a hand would draw without lifting. */
interface StrokeChain {
  row: number;
  from: number;
  to: number;
  strokes: LookPoint[][];
}

/**
 * The straight strokes of a pencil fill (`[start, end]` each), chain by
 * chain: rows `width × spacing` apart at `angle`, each cut where the area
 * shows, ends pushed out or pulled in, and each row's strokes joined to the
 * stroke above that overlaps them.
 */
function pencilRows(style: PencilFillStyle, area: PaintArea, width: number, scale: number, angle: number): LookPoint[][] {
  const { unit, cell, random, box } = area;
  const along: LookPoint = [Math.cos(angle), Math.sin(angle)];
  const across: LookPoint = [-along[1], along[0]];
  const center: LookPoint = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  const reach = Math.hypot(box[2] - box[0], box[3] - box[1]) / 2 + width;
  const tilt = (random() - 0.3) * style.fan;
  const sample = cell * 1.5;
  if (!area.budget.spend(((2 * reach) / (width * style.spacing)) * ((2 * reach) / sample))) return [];
  const place = (distance: number, offset: number): LookPoint => [center[0] + distance * along[0] + offset * across[0], center[1] + distance * along[1] + offset * across[1]];
  const chains: StrokeChain[] = [];
  let above: StrokeChain[] = [];
  for (let row = -reach; row < reach; row += width * style.spacing * (0.82 + random() * 0.36)) {
    const runs: Array<[number, number]> = [];
    let start: number | undefined;
    let last = 0;
    const endRun = (): void => {
      if (start !== undefined && last - start >= width * 0.35) runs.push([start, last]);
      start = undefined;
    };
    for (let distance = -reach; distance <= reach; distance += sample) {
      const point = place(distance, row + distance * tilt * (row / reach) * 0.3);
      if (area.sees(point) && (style.litOver === undefined || area.lit(point) > style.litOver)) {
        start ??= distance;
        last = distance;
      } else endRun();
    }
    endRun();
    const here: StrokeChain[] = [];
    for (const [from, to] of runs) {
      if (!area.budget.spend(20)) return [];
      const reachOut = (): number => unit * scale * (style.overshoot * (0.1 + random() * 1.1) - style.shortfall * random() * random() * 1.8);
      const [a, b] = [from - reachOut(), to + reachOut()];
      if (b - a < width * 0.4) continue;
      const shift = (random() - 0.5) * width * 0.22;
      const slope = (random() - 0.5) * 0.05 + ((tilt * row) / reach) * 0.5;
      const stroke = [place(a, row + shift + a * slope), place(b, row + shift + b * slope)];
      let chain = above.find((candidate) => candidate.row !== row && candidate.from < to && candidate.to > from);
      if (chain === undefined) {
        chain = { row, from, to, strokes: [] };
        chains.push(chain);
      }
      chain.strokes.push(stroke);
      Object.assign(chain, { row, from, to });
      here.push(chain);
    }
    above = here;
  }
  return chains.flatMap((chain) => chain.strokes);
}

/** A point on the cubic from `a` to `b` whose handles both lean by `lean`. */
function leaningCurvePoint(a: Readonly<LookPoint>, b: Readonly<LookPoint>, lean: Readonly<LookPoint>, t: number): LookPoint {
  const u = 1 - t;
  const [w0, w1, w2, w3] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return [w0 * a[0] + w1 * (a[0] + lean[0]) + w2 * (b[0] + lean[0]) + w3 * b[0], w0 * a[1] + w1 * (a[1] + lean[1]) + w2 * (b[1] + lean[1]) + w3 * b[1]];
}

/**
 * Broad pencil strokes across a filled area in `color` at `strength`, as a
 * group, or `undefined` when none fit. `limit` caps the path data written.
 */
export function pencilFill(style: PencilFillStyle, area: PaintArea, color: string, strength: number, limit: { chars: number }): XmlElement | undefined {
  const { unit, random, format } = area;
  const scale = Math.max(0.2, Math.min(1, (area.thin * style.fit) / (style.width * unit)));
  const width = style.width * unit * scale;
  const angle = mainAxis(area.outlines, unit) + ((style.turn + (random() - 0.5) * 9) * Math.PI) / 180;
  const heading: LookPoint = [Math.cos(angle), Math.sin(angle)];
  const side = random() < 0.5 ? -1 : 1;
  const strokes = pencilRows(style, area, width, scale, angle);
  const group = createSvgElement('g');
  let [next, backward] = [0, random() < 0.5];
  while (next < strokes.length && limit.chars > 0 && area.budget.spend(30)) {
    const line: LookPoint[] = [];
    for (let left = random() < style.chain ? 2 + Math.floor(random() * 4) : 1; left > 0 && next < strokes.length; left--) {
      const stroke = strokes[next]!;
      const [start, end] = backward ? [stroke[1]!, stroke[0]!] : [stroke[0]!, stroke[1]!];
      const bow = (backward ? -1 : 1) * side * style.bow * (0.5 + random()) * Math.min(1, (90 * unit) / Math.max(polylineSpan(stroke), unit) + 0.35);
      const previous = line.at(-1);
      if (previous !== undefined) {
        if (lookDistance(previous, start) > width * 3.2) break;
        const lean = width * (0.25 + random() * 0.35) * (backward ? 1 : -1);
        for (const t of [0.2, 0.4, 0.6, 0.8]) line.push(leaningCurvePoint(previous, start, [heading[0] * lean, heading[1] * lean], t));
      }
      const [dx, dy] = [end[0] - start[0], end[1] - start[1]];
      const skew = (random() - 0.5) * 0.5;
      for (let step = 0; step <= 12; step++) {
        const t = step / 12;
        const sway = 4 * t * (1 - t) * (1 + skew * (t - 0.5) * 2) * bow;
        line.push([start[0] + dx * t - dy * sway, start[1] + dy * t + dx * sway]);
      }
      next++;
      backward = !backward;
    }
    const phase = random() * 70;
    const half = (width * (0.86 + random() * 0.28)) / 2;
    const tint = (random() - 0.5) * 0.04;
    const opacity = Math.min(1, strength * (0.9 + random() * 0.2));
    const pressed = (distance: number): number => 1 + style.pressure * smoothNoise((phase + distance) / (46 * unit), 1.5, area.seed);
    const lifted = (distance: number, length: number): number => Math.min(1, 0.72 + distance / (1.4 * width), 0.6 + (length - distance) / (1.6 * width));
    const d = ribbonPath(line, (distance, length) => half * pressed(distance) * lifted(distance, length), Math.max(5 * unit, 0.3 * width), unit / 4, format);
    if (d === '') continue;
    limit.chars -= d.length;
    const path = createSvgElement('path');
    path.setAttribute('d', d);
    path.setAttribute('fill', tuneLookColor(color, tint));
    path.setAttribute('fill-opacity', opacity.toFixed(2));
    group.appendChild(path);
  }
  if (group.children.length === 0) return undefined;
  const nudge = unit * (0.3 + 0.7 * area.small);
  group.setAttribute('transform', `translate(${format(style.offset[0] * nudge)} ${format(style.offset[1] * nudge)})`);
  return group;
}

/**
 * Halftone dots over a filled area in `color`: one path per dot size, each
 * dot a round-capped stroke of almost no length.
 */
export function dotScreen(style: DotFillStyle, area: PaintArea, color: string): XmlElement[] {
  const { unit, box, format } = area;
  const gap = style.spacing * unit;
  const [cx, cy] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  const reach = Math.hypot(box[2] - box[0], box[3] - box[1]) / 2 + gap;
  /** The grid runs at 45°: `u` along one diagonal, `v` along the other. */
  const unturn = (u: number, v: number): LookPoint => [Math.SQRT1_2 * (u - v), Math.SQRT1_2 * (u + v)];
  const [centerU, centerV] = [Math.SQRT1_2 * (cx + cy), Math.SQRT1_2 * (cy - cx)];
  const shade = (style.shade ?? 0) * Math.min(1, area.side / (130 * unit));
  const snap = (value: number): number => (unit >= 0.5 ? Math.round(value) : value);
  const tick = `h${unit >= 0.5 ? '.01' : String(Number((unit / 100).toPrecision(1)))}`;
  if (area.dark < 0.015 || !area.budget.spend(((2 * reach) / gap) ** 2)) return [];
  const levels: string[] = [];
  for (let row = Math.ceil((centerV - reach) / gap); row * gap < centerV + reach; row++)
    for (let column = Math.ceil((centerU - reach) / gap); column * gap < centerU + reach; column++) {
      const point = unturn(gap * (column + (row % 2) / 2), gap * row);
      if (!area.sees(point)) continue;
      const tone = style.tone * area.dark + shade * area.lit(point) + (style.floor ?? 0);
      if (!(tone > 0.04)) continue;
      const level = Math.min(9, Math.floor(10 * Math.min(1, tone)));
      levels[level] = (levels[level] ?? '') + `M${format(snap(point[0]))} ${format(snap(point[1]))}${tick}`;
    }
  const paths: XmlElement[] = [];
  levels.forEach((d, level) => {
    const path = createSvgElement('path');
    path.setAttribute('d', d);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', color);
    path.setAttribute('stroke-width', format(2 * unit * (style.size[0] + ((style.size[1] - style.size[0]) * (level + 0.6)) / 10)));
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-opacity', String(style.strength));
    paths.push(path);
  });
  return paths;
}

/** A stroke to draw with a pen. */
export interface PenLine {
  outlines: readonly LookOutline[];
  /** Stroke width in drawing units. */
  width: number;
  dashes: readonly number[];
  /** Treat every outline as closed (the outline of a filled shape). */
  closeAll: boolean;
  unit: number;
  random: () => number;
  seed: number;
  format: (value: number) => string;
  budget: LookBudget;
  /** Splits a piece of the line into runs by the color each is drawn in. */
  colors: (piece: LookPoint[]) => Array<{ points: LookPoint[]; color: string }>;
}

/** A closed loop started at a random point and carried on past it by `share` of its points, as a pen goes over its start again. */
function retraced(points: readonly LookPoint[], share: number, random: () => number): LookPoint[] {
  const start = Math.floor(random() * (points.length - 1));
  const past = Math.ceil(share * points.length);
  return points.slice(start, -1).concat(points.slice(0, start + past + 1));
}

/** A line drawn with a pen: path data (filled ribbons) by color. */
export function penRibbons(pen: PenStyle, line: PenLine): Map<string, string> {
  const { unit, random, budget } = line;
  const full = Math.max((pen.narrowest ?? 0) * unit, line.width * pen.scale);
  const dashLength = line.dashes.reduce((total, dash) => total + dash, 0);
  const drawn = new Map<string, string>();
  for (const source of line.outlines) {
    const outline = line.closeAll ? { ...source, closed: true } : source;
    const length = polylineSpan(outline.points);
    if (!budget.spend(6 * outline.points.length + (3 * length) / unit + (dashLength > 0 ? (400 * length * line.dashes.length) / dashLength : 0))) break;
    const pieces = dashLength > 0 ? dashPieces(cornerPieces(outline, false)[0] ?? [], line.dashes) : cornerPieces(outline, true);
    const winding = outline.closed ? Math.sign(ringArea(outline.points)) : 0;
    const heavy = (pen.shade ?? 0) > 0.3 && outline.closed && full < 14 * unit ? Math.min(1, length / (360 * unit)) : 1;
    const weight = 0.55 + 0.45 * heavy;
    for (const { points, color } of pieces.flatMap((piece) => line.colors(piece))) {
      const span = polylineSpan(points);
      if (!budget.spend(points.length + 20)) return drawn;
      if (dashLength === 0 && span < unit / 2) continue;
      let path = outline.closed && pieces.length === 1 && pen.retrace !== undefined && points.length > 6 ? retraced(points, pen.retrace, random) : points;
      if (pen.overshoot !== undefined && span > 14 * unit) path = stretchPoints(path, pen.overshoot * unit * (0.2 + random()), pen.overshoot * unit * (0.2 + random()));
      if (pen.drift !== undefined) path = wobblePoints(path, false, pen.drift[0] * unit * Math.min(1, span / (40 * unit)), pen.drift[1] * unit, line.seed, 0.2 * unit);
      const phase = random() * 60;
      const d = ribbonPath(
        path,
        (distance, total, heading) => {
          const swing = Math.min(full / 2, 1.7 * unit) * (dashLength > 0 ? Math.min(1, total / (12 * unit)) : 1);
          const lean = (heading[0] * LOOK_LIGHT[1] - heading[1] * LOOK_LIGHT[0]) * winding;
          const pressed = weight * (full / 2 + swing * pen.pressure * smoothNoise((distance + phase) / (36 * unit), 0.5, line.seed)) * (1 + (pen.shade ?? 0) * heavy * lean);
          const tapered =
            pressed -
            swing * 0.8 * Math.max(0, 1 - distance / Math.min(pen.taper[0] * unit, total * 0.4)) -
            swing * 0.88 * Math.max(0, 1 - (total - distance) / Math.min(pen.taper[1] * unit, total * 0.45));
          return Math.max(0.1 * unit, tapered);
        },
        8 * unit,
        0.15 * unit,
        line.format,
      );
      if (d !== '') drawn.set(color, (drawn.get(color) ?? '') + d);
    }
  }
  return drawn;
}
