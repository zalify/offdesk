/**
 * Watercolor. A filled shape is a wash on paper: pigment pools darker at
 * its ragged edge, granulates with the paper's grain, blooms where the wash
 * dried unevenly, settles darker towards the bottom of a big shape, leaves
 * a few sparkles of bare paper, and dries back from the frame where it runs
 * off. Thin washes stay light and soft-edged. Lines are a loaded brush that
 * swells and runs dry.
 */

import { type Brush, brushOf, brushRun, strokeRuns } from './brush.ts';
import { nearWhite, saturate } from './colour.ts';
import type { Line, Medium, PaintContext, Wash } from './context.ts';
import { paintMaterial, THIN_ALPHA } from './materials.ts';
import { noiseTile, textureAt, textureTile } from './noise.ts';
import { MARKER } from './marker.ts';
import { noiseField, seedShift, smoothstep } from './raster.ts';
import { absorbanceOf, layOver, liftTo, type Rgb, soak } from './surface.ts';

/** The tone a wash's edge and pen lines take in watercolor. */
const EDGE_TONE: Rgb = [0.24, 0.19, 0.18];
/** Absorbance of white paint laid thick: a dark pooled edge. */
const WHITE_EDGE: Rgb = [0.15, 0.125, 0.09];
/** A round brush loaded with paint: it swells, wobbles and runs dry. */
const LOADED_BRUSH = brushOf({ taper: 5, vary: 0.5, pace: 0.012, soft: 1.6, strength: 0.95, hairs: 0.4, across: 2, along: 0.35, tooth: 0.08, dry: 0.06 });

function watercolorArea(context: PaintContext, wash: Wash): void {
  const { unit } = context;
  const { patch, thick, colour, alpha, seed } = wash;
  const size = patch.wide * patch.tall;
  const white = nearWhite(colour);
  const faint = alpha < THIN_ALPHA;
  const big = smoothstep(5 * unit, 40 * unit, thick);
  const base = white && !faint ? WHITE_EDGE : absorbanceOf(saturate(colour, 1.22), 0.034, 0.995);
  const edgeInk: Rgb = [base[0] * 0.94, base[1] + 0.002, base[2] * 1.035];
  const bodyInk: Rgb = [base[0] * 1.035 + 0.011, base[1] * 0.98, base[2] * 0.883];
  const [shiftA, shiftB] = seedShift(seed, 0.731, 0.377);
  const runsOff = wash.runsTo.some(Boolean);
  const onPaper = { ...patch, x: patch.x + context.x, y: patch.y + context.y };
  const bloom = context.scratch.take(size);
  const drift = context.scratch.take(size);
  noiseField(noiseTile('cloud'), onPaper, 1.31 / unit, [shiftA, shiftB], bloom, 1.45);
  noiseField(noiseTile('drift'), onPaper, 0.97 / unit, [shiftA, shiftB], drift, 2.2);
  const backrun = big > 0.3 ? context.scratch.take(size) : drift;
  if (big > 0.3) noiseField(noiseTile('drift'), onPaper, 1.72 / unit, [shiftB, shiftA], backrun, 1.83);
  const dryBack = runsOff ? context.scratch.take(size) : drift;
  if (runsOff) noiseField(noiseTile('drift'), onPaper, 0.45 / unit, [shiftA + 37, shiftB + 91], dryBack);
  const speckle = textureTile('cloud2', 1.6 / unit);
  const speckleAt = [Math.floor(shiftA * 3.7 * unit) + context.x, Math.floor(shiftB * 3.7 * unit) + context.y] as const;
  paintMaterial(context, wash, drift, {
    medium: 'watercolor', white, edgeInk, bodyInk, shift: [shiftA, shiftB],
    speckle, speckleAt, bloom, backrun, dryBack,
  });
}

function watercolorLine(context: PaintContext, line: Line): void {
  const { unit, paper, rough } = context;
  const { patch, width, dashes, colour, alpha } = line;
  const ink = colour === undefined;
  const wide = width > context.wall;
  const penLine = ink && !wide;
  const rings = line.rings.map((ring, index) => ({ ring, round: line.round[index] === true })).filter(({ round }) => !(penLine && line.shows && round));
  if (rings.length === 0) return;
  if (ink && !wide && !line.shows) {
    // A separate annotation in ink stays crisp above the washes.
    MARKER.line(context, line);
    return;
  }
  const allRound = penLine && rings.every(({ round }) => round);
  const size = patch.wide * patch.tall;
  const [strength, cover] = [context.scratch.takeClear(size), context.scratch.takeClear(size)];
  const half = Math.max(0.45, unit, (allRound ? 0.75 : 1) * width * (wide ? 0.48 : !ink ? 0.5 : width < 1.6 * unit ? 0.44 : 0.42));
  const brush: Brush = {
    ...LOADED_BRUSH,
    half,
    along: LOADED_BRUSH.along / unit,
    pace: LOADED_BRUSH.pace / unit,
    ...(!wide && width < 3 * unit && { soft: 1, vary: 0.2, tooth: 0.04 }),
    ...(wide && { soft: 1, hairs: 0.1, dry: 0, tooth: 0, vary: 0.06 }),
  };
  const target = { patch, strength, cover, tooth: context.tooth, grain: [context.x, context.y] as const };
  for (const { ring, round } of rings) strokeRuns(ring, brush, { width, dashes, unit, ...(round && { lifts: line.lifts }) }, line.dice, (points, runBrush, seed) => brushRun(points, runBrush, seed, target));
  line.shown(cover);
  const pigment = absorbanceOf(colour ?? EDGE_TONE, 0.02, 0.995);
  for (let row = 0; row < patch.tall; row++)
    for (let column = 0; column < patch.wide; column++) {
      const at = row * patch.wide + column;
      const share = cover[at]! * (allRound ? 0.75 : 1);
      if (share <= 0.004) continue;
      const [x, y] = [patch.x + column, patch.y + row];
      const pixel = y * context.wide + x;
      liftTo(context, pixel, paper, share * alpha * 0.9);
      if (!ink || wide) layOver(context, pixel, paper, share * alpha);
      soak(context, pixel, pigment, pigment, 0, share * alpha * ((wide ? 0.82 : 1) + 0.3 * strength[at]! - 0.1 * textureAt(rough, x + context.x, y + context.y)));
    }
}

export const WATERCOLOR: Medium = { wander: [0.31, 0.31], pad: 3, ink: EDGE_TONE, tooth: 1, rough: 1.7, sheet: true, stacked: false, area: watercolorArea, line: watercolorLine };
