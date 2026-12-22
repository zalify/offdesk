/** Batch the lighting and pigment calculation without copying a surface or its underlying layers. */
import { wbGeom } from '@openartifactsai/wasm-wb-geom';
import { warmPigmentPaper } from '../wet-strokes.ts';
import { channelSpread, lumaOf } from './colour.ts';
import type { PaintContext, Wash } from './context.ts';
import { textureAt } from './noise.ts';
import { layOver, liftTo, type Rgb, soak } from './surface.ts';

interface Marker {
  medium: 'marker';
  colour: Rgb;
  pigment: Rgb;
  dx: number;
  dy: number;
  outside?: { distance: Float32Array; wide: number };
  strength: Float32Array;
  cover: Float32Array;
}

interface Watercolor {
  medium: 'watercolor';
  edgeInk: Rgb;
  bodyInk: Rgb;
  white: boolean;
  shift: readonly [number, number];
  speckle: Float32Array;
  speckleAt: readonly [number, number];
  bloom: Float32Array;
  backrun: Float32Array;
  dryBack: Float32Array;
}

const BATCH = 8192;
export const THIN_ALPHA = 0.5;

/**
 * Five common planes, then three marker or four watercolor samples.
 * The returned records describe the deposit independently of the backdrop.
 * Keep the surface operations in order so a layer can be recomposed later.
 */
export function paintMaterial(context: PaintContext, wash: Wash, drift: Float32Array, material: Marker | Watercolor): void {
  const { patch, covered, deep, thick, alpha } = wash;
  const { unit, paper, scratch } = context;
  const marker = material.medium === 'marker';
  const colour = marker ? material.colour : wash.colour;
  const edge = marker ? material.pigment : material.edgeInk;
  const body = marker ? material.pigment : material.bodyInk;
  const texture = marker ? context.tooth : context.rough;
  const light = wash.light();
  const { wide, tall } = patch;
  const count = wide * tall;
  const pitch = marker ? 8 : 9;
  const data = scratch.take(pitch * Math.min(count, BATCH));
  const args = [wide, tall, unit, thick, alpha, lumaOf(colour), patch.x + context.x, patch.y + context.y];
  if (marker) args.push(wash.seed, material.dx, material.dy, Number(material.outside !== undefined));
  else {
    const sides = wash.runsTo.reduce((bits, touched, side) => bits | (Number(touched) << side), 0);
    args.push(...material.shift, Number(material.white), Number(channelSpread(colour) > 0.22), patch.x, patch.y, ...wash.box, ...context.sides, sides);
  }
  const params = new Float64Array(args);
  warmPigmentPaper();
  const geom = wbGeom();
  const shade = marker ? geom.marker_wash : geom.watercolor_wash;
  for (let start = 0; start < count; start += BATCH) {
    const end = Math.min(start + BATCH, count);
    let column = start % wide;
    let row = Math.floor(start / wide);
    for (let at = start, offset = 0; at < end; at++, offset += pitch) {
      const x = patch.x + column;
      const y = patch.y + row;
      data[offset] = covered[at]!;
      data[offset + 1] = deep[at]!;
      data[offset + 2] = light[at]!;
      data[offset + 3] = textureAt(texture, x + context.x, y + context.y);
      data[offset + 4] = drift[at]!;
      if (marker) {
        const { outside } = material;
        data[offset + 5] = material.strength[at]!;
        data[offset + 6] = material.cover[at]!;
        data[offset + 7] = outside ? outside.distance[(row >> 1) * outside.wide + (column >> 1)]! : 0;
      } else {
        data[offset + 5] = material.bloom[at]!;
        data[offset + 6] = textureAt(material.speckle, x + material.speckleAt[0], y + material.speckleAt[1]);
        data[offset + 7] = material.backrun[at]!;
        data[offset + 8] = material.dryBack[at]!;
      }
      if (++column === wide) {
        column = 0;
        row++;
      }
    }

    const deposit = shade(params, start, data.subarray(0, (end - start) * pitch));
    if (deposit.length !== (end - start) * 4) throw new Error('Invalid wash dimensions');
    column = start % wide;
    let pixel = (patch.y + Math.floor(start / wide)) * context.wide + patch.x + column;
    for (let offset = 0; offset < deposit.length; offset += 4) {
      const opacity = deposit[offset]!;
      const lift = deposit[offset + 1]!;
      const pigment = deposit[offset + 2]!;
      if (alpha < THIN_ALPHA) {
        if (lift > 0) liftTo(context, pixel, paper, lift);
        if (opacity > 0) layOver(context, pixel, colour, opacity);
      } else {
        if (opacity > 0) layOver(context, pixel, paper, opacity);
        if (lift > 0) liftTo(context, pixel, paper, lift);
        if (pigment !== 0) soak(context, pixel, edge, body, deposit[offset + 3]!, pigment);
      }
      pixel++;
      if (++column === wide) {
        column = 0;
        pixel += context.wide - wide;
      }
    }
  }
}
