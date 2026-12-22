/**
 * The surface a painted look is laid on: premultiplied color and coverage
 * per pixel in float planes, and the ways paint goes onto it (laid over,
 * soaked in as pigment, shaded, lit). A layer's surface also tracks what it
 * does to the layers under it, so layers can be painted one by one and
 * stacked afterwards.
 */

/** An RGB color, channels 0–1. */
export type Rgb = readonly [number, number, number];

/** What a layer does to what lies under it, per pixel. */
export interface UnderPlanes {
  /** Share of what lies under that still shows (1: all of it). */
  rest: Float32Array;
  /** How much of each channel of what lies under passes through the layer's pigment. */
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
  /** How much the layer hides what lies under (opaque fills, wide opaque lines). */
  hides: Float32Array;
  /** Paper the layer lays on what lies under (a wash lies on paper). */
  paper?: Float32Array;
  /** Share of pale ink (on a dark board, ink where nothing lies under). */
  pale?: Float32Array;
  /** Share of rim (on a dark board, a light rim round dark parts). */
  rim?: Float32Array;
}

/** A painting in progress. */
export interface Surface {
  wide: number;
  tall: number;
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
  a: Float32Array;
  under?: UnderPlanes;
}

/** A blank surface. */
export function blankSurface(wide: number, tall: number): Surface {
  const size = wide * tall;
  return { wide, tall, r: new Float32Array(size), g: new Float32Array(size), b: new Float32Array(size), a: new Float32Array(size) };
}

/** Under planes for a layer picture: everything under shows, nothing hidden. */
export function openUnder(size: number, withPaper: boolean, withPale: boolean): UnderPlanes {
  const ones = (): Float32Array => new Float32Array(size).fill(1);
  return {
    rest: ones(),
    r: ones(),
    g: ones(),
    b: ones(),
    hides: new Float32Array(size),
    ...(withPaper && { paper: new Float32Array(size) }),
    ...(withPale && { pale: new Float32Array(size), rim: new Float32Array(size) }),
  };
}

/** Fades what a layer lets through at a pixel by `keep`. */
function fadeUnder(under: UnderPlanes, index: number, keep: number): void {
  under.rest[index]! *= keep;
  if (under.pale) under.pale[index]! *= keep;
  if (under.rim) under.rim[index]! *= keep;
}

/** Lays `color` over a pixel at `alpha`. */
export function layOver(surface: Surface, index: number, color: Rgb, alpha: number): void {
  const keep = 1 - alpha;
  surface.r[index] = surface.r[index]! * keep + color[0] * alpha;
  surface.g[index] = surface.g[index]! * keep + color[1] * alpha;
  surface.b[index] = surface.b[index]! * keep + color[2] * alpha;
  surface.a[index] = surface.a[index]! * keep + alpha;
  if (surface.under) fadeUnder(surface.under, index, keep);
}

/** Lays pale ink over a pixel (a layer remembers its share, to redo it over what lies under). */
export function layPale(surface: Surface, index: number, color: Rgb, alpha: number): void {
  layOver(surface, index, color, alpha);
  if (surface.under?.pale) surface.under.pale[index]! += alpha;
}

/** How covered a pixel is, counting paper a layer lays on what lies under. */
export function coverAt(surface: Surface, index: number): number {
  const under = surface.under;
  return under?.paper === undefined ? surface.a[index]! : surface.a[index]! + under.paper[index]! * under.rest[index]!;
}

/** Raises a pixel's coverage to `alpha` with `color` (only the part missing). */
export function liftTo(surface: Surface, index: number, color: Rgb, alpha: number): void {
  const missing = alpha - coverAt(surface, index);
  if (missing <= 0) return;
  const under = surface.under;
  if (under?.paper !== undefined && under.rest[index]! > 0.02) {
    under.paper[index]! += missing / under.rest[index]!;
    return;
  }
  surface.r[index]! += color[0] * missing;
  surface.g[index]! += color[1] * missing;
  surface.b[index]! += color[2] * missing;
  surface.a[index] = under === undefined ? alpha : surface.a[index]! + missing;
}

/** e^-x for pigment, from a table. */
const PASS_TABLE = Float32Array.from({ length: 4097 }, (_value, index) => Math.exp(-index / 512));

/** How much light passes through pigment of absorbance `x`. */
export function passThrough(x: number): number {
  if (x <= 0) return 1;
  if (x >= 8) return PASS_TABLE[4096]!;
  return PASS_TABLE[Math.floor(x * 512)]!;
}

/** Absorbance per channel of a pigment color, its channels kept in [low, high]. */
export function absorbanceOf(color: Rgb, low: number, high: number): [number, number, number] {
  const one = (channel: number): number => -Math.log(Math.min(high, Math.max(low, channel * 0.985 + 0.015)));
  return [one(color[0]), one(color[1]), one(color[2])];
}

/**
 * Soaks pigment into a pixel: each channel keeps what passes through the
 * absorbance between `from` and `to` (mixed by `mix`) at `amount`. A layer
 * soaks what lies under it the same way.
 */
export function soak(surface: Surface, index: number, from: Rgb, to: Rgb, mix: number, amount: number): void {
  const pass = (channel: 0 | 1 | 2): number => passThrough((from[channel] + (to[channel] - from[channel]) * mix) * amount);
  const [r, g, b] = [pass(0), pass(1), pass(2)];
  surface.r[index]! *= r;
  surface.g[index]! *= g;
  surface.b[index]! *= b;
  const under = surface.under;
  if (under === undefined) return;
  under.r[index]! *= r;
  under.g[index]! *= g;
  under.b[index]! *= b;
  const least = Math.min(r, g, b);
  if (under.pale) under.pale[index]! *= least;
  if (under.rim) under.rim[index]! *= least;
}

/** Lays a cut-paper shadow on a pixel: it darkens what is there, a little blue, and adds some cover of its own. */
export function layShadow(surface: Surface, index: number, alpha: number): void {
  const keep = 1 - alpha;
  const cover = surface.a[index]!;
  surface.r[index]! *= keep;
  surface.g[index]! *= keep;
  surface.b[index] = surface.b[index]! * keep + 0.1 * alpha * cover;
  surface.a[index] = cover * keep + alpha * (cover + (1 - cover) * 0.55);
  const under = surface.under;
  if (under === undefined) return;
  const rest = 1 - 0.55 * alpha;
  under.rest[index]! *= rest;
  under.r[index]! *= keep / rest;
  under.g[index]! *= keep / rest;
  under.b[index]! *= keep / rest;
  if (under.pale) under.pale[index]! *= keep;
  if (under.rim) under.rim[index]! *= keep;
}

/** Lays paper lit by `light` (1: as it is) over a pixel. */
export function layLit(surface: Surface, index: number, color: Rgb, light: number, alpha: number): void {
  const lit = (channel: number): number => Math.min(1, Math.max(0, channel * light));
  layOver(surface, index, [lit(color[0]), lit(color[1]), lit(color[2])], alpha);
}

/** Straight RGBA bytes of a surface. */
export function surfaceBytes(surface: Surface): Uint8ClampedArray<ArrayBuffer> {
  const bytes = new Uint8ClampedArray(surface.wide * surface.tall * 4);
  for (let index = 0, at = 0; index < surface.wide * surface.tall; index++, at += 4) {
    const alpha = surface.a[index]!;
    if (alpha <= 0.002) continue;
    bytes[at] = (surface.r[index]! * 255) / alpha;
    bytes[at + 1] = (surface.g[index]! * 255) / alpha;
    bytes[at + 2] = (surface.b[index]! * 255) / alpha;
    bytes[at + 3] = alpha * 255;
  }
  return bytes;
}

/** Scratch planes reused while painting (handed out in order, handed back by count). */
export class ScratchPlanes {
  private readonly planes: Float32Array[] = [];
  private lent = 0;

  /** A plane of at least `size` (its old contents left in). */
  take(size: number): Float32Array {
    const index = this.lent++;
    const plane = this.planes[index];
    if (plane !== undefined && plane.length >= size) return plane;
    return (this.planes[index] = new Float32Array(size));
  }

  /** A plane of at least `size`, its first `size` values zero. */
  takeClear(size: number): Float32Array {
    return this.take(size).fill(0, 0, size);
  }

  /** A mark to hand planes back to. */
  get mark(): number {
    return this.lent;
  }

  /** Hands back every plane taken since `mark`. */
  release(mark: number): void {
    this.lent = mark;
  }
}
