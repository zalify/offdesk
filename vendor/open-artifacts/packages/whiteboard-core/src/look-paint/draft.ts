/** Shape direction, ink and brush spacing for the two passes of a painted draft. */
import { wbGeom } from '@openartifactsai/wasm-wb-geom';
import { DRAFT_LOOK } from '../drawn-svg/look-vector.ts';
import { brushOf, brushRun, strokeRuns } from './brush.ts';
import { paintRgb, saturate } from './colour.ts';
import type { Line, Medium, PaintContext, Wash } from './context.ts';
import type { Patch } from './raster.ts';
import type { Rgb } from './surface.ts';

const lead = paintRgb(DRAFT_LOOK.ink)!;
const chalk = paintRgb(DRAFT_LOOK.darkInk!)!;
const hatch = DRAFT_LOOK.opaque.find((pass) => pass.kind === 'pencil')!;
const empty = new Float32Array();

interface Deposit {
  coverage: Float32Array;
  pigment: Float32Array;
  colour: Rgb;
  alpha: number;
  seed: number;
  hatch?: { x: number; y: number; spacing: number };
}

/** A patch can be much smaller than a layer. Transfer just the rows it touches. */
function deposit(surface: PaintContext, patch: Patch, paint: Deposit): void {
  const start = surface.wide * patch.y + patch.x;
  const end = start + (patch.tall - 1) * surface.wide + patch.wide;
  const plane = (values?: Float32Array): Float32Array => values?.subarray(start, end) ?? empty;
  const count = patch.wide * patch.tall;
  const { coverage, pigment, colour, alpha, seed, hatch } = paint;
  const layout = new Uint32Array([patch.wide, patch.tall, surface.wide, seed, hatch ? 0 : 1]);
  const settings = new Float32Array([...colour, alpha, hatch?.x ?? 1, hatch?.y ?? 0, hatch?.spacing ?? 1, surface.chalk ? 1 : 0]);
  const ok = wbGeom().draft_paint(
    layout, settings, coverage.subarray(0, count), pigment.subarray(0, count),
    plane(surface.r), plane(surface.g), plane(surface.b), plane(surface.a),
    plane(surface.under?.rest), plane(surface.under?.pale), plane(surface.under?.rim),
  );
  if (!ok) throw new RangeError('Invalid draft paint patch');
}

const inkFor = (context: PaintContext): Rgb => context.chalk === undefined ? lead : chalk;

function shade(context: PaintContext, wash: Wash): void {
  const way = wash.way();
  // Follow an elongated shape. With no dominant axis, a relaxed stroke runs nearly horizontally.
  const turn = Math.min(1, Math.max(0, (way.long - 0.13) * 2.6));
  const angle = Math.atan2(way.y, way.x) * turn + (hatch.turn + 8 * (wash.dice.roll() - 0.5)) * Math.PI / 180;
  const width = Math.min(context.unit * hatch.width, wash.thick * hatch.fit);
  const colour = wash.ink ? inkFor(context) : saturate(wash.colour, DRAFT_LOOK.tune[1]);
  deposit(context, wash.patch, {
    coverage: wash.covered, pigment: wash.deep, colour, alpha: wash.alpha, seed: wash.seed,
    hatch: { x: Math.cos(angle), y: Math.sin(angle), spacing: Math.max(0.5, width * hatch.spacing) },
  });
}

function outline(context: PaintContext, line: Line): void {
  const { patch, rings, width, dashes, dice } = line;
  const { unit, tooth, scratch } = context;
  const count = patch.wide * patch.tall;
  const strength = scratch.takeClear(count);
  const cover = scratch.takeClear(count);
  const target = { patch, strength, cover, tooth, grain: [context.x, context.y] as const };
  rings.forEach((ring, index) => {
    const edge = line.round[index] === true;
    const style = edge ? DRAFT_LOOK.outline : DRAFT_LOOK.line;
    const half = Math.max(0.48, width * style.scale * 0.535);
    const tip = brushOf({
      half, colour: 1, tooth: 0.045, hairs: 0.052, across: 6, along: 0.2 / unit,
      soft: Math.max(0.85, half * 0.22), vary: style.pressure * 0.17, pace: 0.035 / unit,
      taper: style.taper[0] * unit / (2 * half), shaded: style.shade ?? 0,
    });
    const plan = { width, unit, dashes, ...(edge && { lifts: line.lifts }) };
    strokeRuns(ring, tip, plan, dice, (points, brush, seed) => brushRun(points, brush, seed, target));
  });
  line.shown(cover);
  deposit(context, patch, {
    coverage: cover, pigment: strength, colour: line.colour ?? inkFor(context), alpha: line.alpha, seed: Math.floor(dice.roll() * 65536),
  });
}

export const DRAFT: Medium = {
  ink: lead, wander: [0.28, 0.38], pad: 36, tooth: 1.4, rough: 0, sheet: false, stacked: false, area: shade, line: outline,
};
