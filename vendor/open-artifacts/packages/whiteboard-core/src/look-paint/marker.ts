/**
 * Felt-tip marker. A filled shape is laid in broad overlapping strokes that
 * follow the shape's main direction: where strokes cross the ink builds up,
 * the body of a big shape swells in light and shade, and the ink bleeds a
 * little past the edge in streaks. Outlines are drawn with a fine tip that
 * swells and thins as a hand presses.
 */

import { type Brush, brushOf, brushRun, strokeRuns } from './brush.ts';
import { lumaOf, saturate } from './colour.ts';
import type { Line, Medium, PaintContext, Wash } from './context.ts';
import { paintMaterial, THIN_ALPHA } from './materials.ts';
import { hashPair, noiseTile, PaintDice } from './noise.ts';
import { clamp, insideDistance, noiseField } from './raster.ts';
import { absorbanceOf, coverAt, layOver, layPale, type Rgb } from './surface.ts';

/** The marker's own ink: a warm near-black. */
const MARKER_INK: Rgb = [0.15, 0.12, 0.13];

/** The broad tip that lays a fill. */
const BROAD_TIP = brushOf({ adds: true, colour: 1, across: 11, hairs: 0.045, along: 0.012 });
/** The fine tip that draws a line. */
const FINE_TIP = brushOf({ across: 3, hairs: 0.1, along: 0.08 });

/** Lays pen ink on a pixel; on a dark board, where nothing lies under it, as pale ink. */
function layInk(context: PaintContext, at: number, alpha: number): void {
  const bare = context.chalk === undefined ? 0 : 1 - coverAt(context, at);
  layOver(context, at, MARKER_INK, alpha * (1 - bare));
  if (bare > 0 && context.chalk !== undefined) layPale(context, at, context.chalk, alpha * bare);
}

/**
 * Broad strokes across a shape along `way`, side by side over its whole
 * box: each runs through the points inside the shape (or near it) and
 * pushes a little past where it leaves. `push` is how far the ends reach;
 * `inky` strokes end short or long by chance, as a pen lifts.
 */
function layStrokes(context: PaintContext, wash: Wash, way: readonly [number, number], push: number, inky: boolean, strength: Float32Array, cover: Float32Array): void {
  const { unit } = context;
  const { patch, deep, thick, box, seed, dice } = wash;
  const half = clamp(thick * 0.42, 2 * unit, (10 + 4 * clamp((thick - 50 * unit) / (60 * unit), 0, 1)) * unit);
  const gap = half * 1.62;
  const middle = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] as const;
  const reach = Math.hypot(box[2] - box[0], box[3] - box[1]) / 2 + 4 * unit;
  const [dx, dy] = way;
  const near = half * 0.75;
  const holds = (x: number, y: number): boolean => {
    const [column, row] = [Math.floor(x - patch.x), Math.floor(y - patch.y)];
    return column >= 0 && row >= 0 && column < patch.wide && row < patch.tall && deep[row * patch.wide + column]! > 0;
  };
  const span = Math.abs(dy) * Math.max(middle[0] - patch.x, patch.x + patch.wide - middle[0]) + Math.abs(dx) * Math.max(middle[1] - patch.y, patch.y + patch.tall - middle[1]) + near + 2;
  const target = { patch, strength, cover, tooth: context.tooth, grain: [context.x, context.y] as const };
  let pass = 0;
  const nextGap = (): number => gap * (0.48 + 0.70 * dice.roll());
  for (let offset = dice.roll() * gap - reach; offset < reach; offset += nextGap()) {
    const own = new PaintDice(hashPair(pass++, seed));
    const bend = 0.095 + 0.13 * (own.roll() - 0.5);
    const tilt = 0.1 * (own.roll() - 0.5);
    const sway = reach * (Math.abs(tilt) + Math.abs(bend) / 2);
    if (Math.abs(offset) - sway > span) continue;
    let run: [number, number][] = [];
    const lay = (): void => {
      if (run.length > 1) {
        const end = (): number => (inky ? (own.roll() - 0.72) * Math.min(16 * unit, thick * 1.2) : push * (0.2 + own.roll()));
        const [back, ahead] = [end(), end()];
        const [first, last] = [run[0]!, run[run.length - 1]!];
        run[0] = [first[0] - dx * back, first[1] - dy * back];
        run[run.length - 1] = [last[0] + dx * ahead, last[1] + dy * ahead];
        const tip: Brush = { ...BROAD_TIP, half: half * (0.9 + 0.22 * own.roll()), strength: 0.92 + 0.16 * own.roll(), dry: own.roll() < 0.08 ? 0.15 : 0, along: BROAD_TIP.along / unit };
        brushRun(run, tip, Math.floor(own.roll() * 65536), target);
      }
      run = [];
    };
    for (let along = -reach; along <= reach; along += 2.5 * unit) {
      const side = offset + ((bend * along * along) / reach) * 0.5 + tilt * along;
      const [x, y] = [middle[0] + dx * along - dy * side, middle[1] + dy * along + dx * side];
      if (holds(x, y) || holds(x - dy * near, y + dx * near) || holds(x + dy * near, y - dx * near)) run.push([x, y]);
      else if (run.length > 0) lay();
    }
    lay();
  }
}

/** How far each pixel lies outside a shape, at half size, up to four paint units. */
function outsideDistance(context: PaintContext, wash: Wash): { distance: Float32Array; wide: number } {
  const { patch, covered } = wash;
  const [wide, tall] = [(patch.wide + 1) >> 1, (patch.tall + 1) >> 1];
  const outside = context.scratch.take(wide * tall);
  const distance = context.scratch.take(wide * tall);
  for (let row = 0; row < tall; row++)
    for (let column = 0; column < wide; column++) outside[row * wide + column] = 1 - covered[clamp(row * 2, 0, patch.tall - 1) * patch.wide + clamp(column * 2, 0, patch.wide - 1)]!;
  insideDistance(outside, wide, tall, 4 * context.unit, distance);
  return { distance, wide };
}

function markerArea(context: PaintContext, wash: Wash): void {
  const { unit } = context;
  const { patch, covered, thick, alpha, seed, dice } = wash;
  if (wash.ink && context.chalk !== undefined) {
    for (let row = 0; row < patch.tall; row++)
      for (let column = 0; column < patch.wide; column++) layInk(context, (patch.y + row) * context.wide + patch.x + column, covered[row * patch.wide + column]! * alpha);
    return;
  }
  const colour = saturate(wash.colour, 1.055);
  const size = patch.wide * patch.tall;
  const pale = lumaOf(colour) > 0.95;
  const thin = alpha < THIN_ALPHA;
  const faint = thin && lumaOf(colour) > 0.74;
  const bleed = thin && !faint ? 3 * unit : pale || thin ? 0 : clamp((thick - 5 * unit) * 0.25, 0, 3.4 * unit);
  const way = wash.level ? { x: 1, y: 0, long: 1 } : wash.way();
  const turn = (dice.roll() - 0.5) * (0.08 + 0.14 * (1 - way.long));
  const [dx, dy] = [way.x * Math.cos(turn) - way.y * Math.sin(turn), way.x * Math.sin(turn) + way.y * Math.cos(turn)];
  const strength = context.scratch.takeClear(size);
  const cover = context.scratch.takeClear(size);
  if (thick > 3 * unit || thin) layStrokes(context, wash, [dx, dy], bleed, thin && !faint, strength, cover);
  const outside = bleed > 0 ? outsideDistance(context, wash) : undefined;
  const drift = context.scratch.take(size);
  noiseField(noiseTile('drift'), { ...patch, x: patch.x + context.x, y: patch.y + context.y }, 0.49 / unit, [seed, 0], drift);
  const ink = absorbanceOf(colour, 0.03, 0.997);
  const pigment: Rgb = [ink[0] * 0.99, ink[1] * 1.01 + 0.01, ink[2] * 0.94 + 0.003];
  paintMaterial(context, wash, drift, { medium: 'marker', colour, pigment, dx, dy, strength, cover, ...(outside && { outside }) });
}

function markerLine(context: PaintContext, line: Line): void {
  const { unit } = context;
  const { patch, rings, width, dashes, colour, alpha } = line;
  const size = patch.wide * patch.tall;
  const [strength, cover] = [context.scratch.takeClear(size), context.scratch.takeClear(size)];
  const ink = colour === undefined;
  const wall = width >= context.wall;
  const tip: Brush = { ...FINE_TIP, half: Math.max(0.45, width * (ink ? 0.62 : 0.5)), along: FINE_TIP.along / unit, taper: ink ? 1.2 : 2.2, vary: ink && !wall ? 0.08 : 0, pace: 0.009 / unit, shaded: ink && !wall ? 0.1 : 0 };
  const target = { patch, strength, cover, tooth: context.tooth, grain: [context.x, context.y] as const };
  rings.forEach((ring, index) => {
    strokeRuns(ring, tip, { width, dashes, unit, ...(line.round[index] === true && { lifts: line.lifts }) }, line.dice, (points, brush, seed) => brushRun(points, brush, seed, target));
  });
  line.shown(cover);
  const strong = alpha * (wall ? 1 : ink ? 0.94 : 0.9);
  for (let row = 0; row < patch.tall; row++)
    for (let column = 0; column < patch.wide; column++) {
      const share = cover[row * patch.wide + column]! * strong;
      if (share <= 0.004) continue;
      const pixel = (patch.y + row) * context.wide + patch.x + column;
      if (colour === undefined) layInk(context, pixel, share);
      else layOver(context, pixel, colour, share);
    }
}

export const MARKER: Medium = { wander: [0.18, 0.18], pad: 7, ink: MARKER_INK, tooth: 2, rough: 1, sheet: false, stacked: false, area: markerArea, line: markerLine };
