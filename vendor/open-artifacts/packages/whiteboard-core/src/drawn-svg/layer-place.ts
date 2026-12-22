/**
 * Moving and resizing one layer of a drawing by hand: where a drag or an
 * arrow key puts it, written as the layer's own matrix.
 *
 * All of it is in the drawing's viewBox units. A layer may go past the
 * drawing's edges by up to one drawing's size, and a resize keeps its
 * shape: it scales from the corner across from the one pulled.
 */

import type { LayerBox } from './layers.ts';
import type { SvgMatrix } from './svg-geometry.ts';

/** A corner of a layer's box. */
export type LayerCorner = 'nw' | 'ne' | 'se' | 'sw';

/** A move by an offset, or a resize by a factor pulling one corner. */
export type LayerGesture = { readonly by: readonly [number, number] } | { readonly times: number; readonly corner: LayerCorner };

/** A layer as it stands now, in a drawing whose viewBox is `0 0 size`. */
export interface HeldLayer {
  /** Its own matrix. */
  place: SvgMatrix;
  /** The box it covers, its matrix applied. */
  box: LayerBox;
  size: readonly [number, number];
}

/** Bounds on a hand resize. */
export const LAYER_RESIZE_BOUNDS = {
  /** A layer is not made smaller than this on its short side (one already smaller is not made smaller). */
  shortestSide: 8,
  /** Its matrix is not shrunk below a third of its own units, nor grown past three times. */
  leastScale: 1 / 3,
  mostScale: 3,
} as const;

/** Offsets and factors this close to nothing change nothing. */
const STILL = { offset: 0.005, factor: 0.0001 } as const;

/** Where a held layer may reach: the drawing and one drawing's size around it, or further when it already is. */
function reachOf({ box, size: [w, h] }: HeldLayer): LayerBox {
  return [Math.min(-w, box[0]), Math.min(-h, box[1]), Math.max(2 * w, box[2]), Math.max(2 * h, box[3])];
}

const within = (value: number, least: number, most: number): number => Math.min(most, Math.max(least, value));

/** An offset cut short so the layer stays within its reach. */
export function layerOffsetWithin(held: HeldLayer, [dx, dy]: readonly [number, number]): [number, number] {
  const reach = reachOf(held);
  const { box } = held;
  return [within(dx, reach[0] - box[0], reach[2] - box[2]), within(dy, reach[1] - box[1], reach[3] - box[3])];
}

/** The point a resize pulling `corner` scales from. */
export function anchorAcross([left, top, right, bottom]: LayerBox, corner: LayerCorner): [number, number] {
  return [corner.endsWith('w') ? right : left, corner.startsWith('n') ? bottom : top];
}

/** The least and the most a matrix stretches anything (its singular values). */
export function matrixStretch([a, b, c, d]: SvgMatrix): [number, number] {
  const even = Math.hypot(a + d, b - c) / 2;
  const odd = Math.hypot(a - d, b + c) / 2;
  return [Math.abs(even - odd), even + odd];
}

/** A resize factor cut short by the bounds and so the layer stays within its reach. */
export function layerFactorWithin(held: HeldLayer, times: number, corner: LayerCorner): number {
  const { box, place } = held;
  const [least, most] = matrixStretch(place);
  const short = Math.min(box[2] - box[0], box[3] - box[1]);
  const floor = Math.min(1, Math.max(short >= LAYER_RESIZE_BOUNDS.shortestSide ? LAYER_RESIZE_BOUNDS.shortestSide / short : 1, Math.min(1, LAYER_RESIZE_BOUNDS.leastScale / least)));
  let ceiling = Math.max(1, LAYER_RESIZE_BOUNDS.mostScale / most);
  const anchor = anchorAcross(box, corner);
  const reach = reachOf(held);
  box.forEach((edge, side) => {
    const from = anchor[side % 2]!;
    if (edge !== from) ceiling = Math.min(ceiling, Math.max(1, (reach[side]! - from) / (edge - from)));
  });
  return within(times, floor, ceiling);
}

/** The factor a pulled corner asks for: along whichever side it changes more. */
export function cornerFactor([left, top, right, bottom]: LayerBox, corner: LayerCorner, [dx, dy]: readonly [number, number]): number {
  const [w, h] = [right - left, bottom - top];
  const across = w > 0 ? (w + (corner.endsWith('e') ? dx : -dx)) / w : undefined;
  const down = h > 0 ? (h + (corner.startsWith('s') ? dy : -dy)) / h : undefined;
  if (across === undefined || down === undefined) return Math.max(0, across ?? down ?? 1);
  return Math.max(0, Math.abs(across - 1) >= Math.abs(down - 1) ? across : down);
}

/**
 * The layer's matrix after `gesture`, within bounds and rounded as it is
 * written; `held.place` itself when the gesture changes nothing.
 */
export function placeLayer(held: HeldLayer, gesture: LayerGesture): SvgMatrix {
  const [a, b, c, d, e, f] = held.place;
  let next: SvgMatrix;
  if ('by' in gesture) {
    const [dx, dy] = layerOffsetWithin(held, gesture.by);
    if (Math.max(Math.abs(dx), Math.abs(dy)) < STILL.offset) return held.place;
    next = [a, b, c, d, e + dx, f + dy];
  } else {
    const times = layerFactorWithin(held, gesture.times, gesture.corner);
    if (Math.abs(times - 1) < STILL.factor) return held.place;
    const [x, y] = anchorAcross(held.box, gesture.corner);
    next = [a * times, b * times, c * times, d * times, x + (e - x) * times, y + (f - y) * times];
  }
  const rounded = next.map((entry, index) => {
    const unit = index < 4 ? 1e4 : 100;
    return Math.round(entry * unit) / unit || 0;
  });
  return [rounded[0]!, rounded[1]!, rounded[2]!, rounded[3]!, rounded[4]!, rounded[5]!];
}

/** Whether two matrices are the same entry for entry. */
export function sameLayerMatrix(one: SvgMatrix, other: SvgMatrix): boolean {
  return one.every((entry, index) => entry === other[index]);
}

/** What takes the layer from `held.place` to `next`: `next` after the inverse of the place. */
export function layerChange(held: HeldLayer, next: SvgMatrix): SvgMatrix {
  const [a, b, c, d, e, f] = held.place;
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) return [1, 0, 0, 1, 0, 0];
  const inverse: SvgMatrix = [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
  const [p, q, r, s, t, u] = next;
  const [ia, ib, ic, id, ie, iff] = inverse;
  return [p * ia + r * ib, q * ia + s * ib, p * ic + r * id, q * ic + s * id, p * ie + r * iff + t, q * ie + s * iff + u];
}

/** The box the layer covers once its matrix is `next`. */
export function layerBoxAt(held: HeldLayer, next: SvgMatrix): LayerBox {
  const [a, b, c, d, e, f] = layerChange(held, next);
  const [left, top, right, bottom] = held.box;
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [x, y] of [
    [left, top],
    [right, top],
    [right, bottom],
    [left, bottom],
  ] as const) {
    xs.push(a * x + c * y + e);
    ys.push(b * x + d * y + f);
  }
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
