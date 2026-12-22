/**
 * Seeded randomness and paper textures for the painted looks: integer
 * hashing, a small dice, smooth value-noise tiles that wrap, and larger
 * texture tiles sampled from them at a slant so their grid never lines up
 * with the pixels.
 */

/** Side of a noise tile, in cells (a power of two; tiles wrap). */
export const NOISE_SIDE = 256;
/** Side of a texture tile, in pixels (a power of two; textures wrap). */
export const TEXTURE_SIDE = 512;

/** A 32-bit hash of two integers. */
export function hashPair(x: number, y: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** A 32-bit seed from text (FNV-1a, then mixed). */
export function seedFromText(text: string): number {
  let h = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) h = Math.imul(h ^ text.charCodeAt(index), 0x01000193);
  return hashPair(h, 0x5bd1e995);
}

/** A seeded dice: `roll()` gives a number in [0, 1). */
export class PaintDice {
  private state: number;

  constructor(seed: number) {
    this.state = seed | 0;
  }

  roll(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}

/**
 * A paper noise: the cell size of its coarsest octave (in tile cells) and
 * each octave's weight, coarse to fine, every octave half the cell of the
 * one before.
 */
interface NoiseRecipe {
  coarsest: number;
  weights: readonly number[];
}

/** The paper noises the looks use. */
const NOISE_RECIPES = {
  /** Large soft blooms (washes, torn edges). */
  cloud: { coarsest: 64, weights: [1, 0.55, 0.3, 0.17, 0.1, 0.06] },
  /** A second cloud, for the other axis and for speckle. */
  cloud2: { coarsest: 64, weights: [1, 0.6, 0.36, 0.22, 0.13, 0.08] },
  /** Slow drift of pigment and paper. */
  drift: { coarsest: 64, weights: [1, 0.38, 0.1] },
  /** Fine paper tooth. */
  tooth: { coarsest: 8, weights: [0.45, 1, 0.9] },
  /** Rougher paper grain. */
  rough: { coarsest: 8, weights: [0.35, 0.9, 0.6] },
  /** Paper fibre. */
  fibre: { coarsest: 4, weights: [0.5, 1] },
} as const satisfies Record<string, NoiseRecipe>;

/** The name of a paper noise. */
export type NoiseName = keyof typeof NOISE_RECIPES;

const easeCell = (t: number): number => t * t * (3 - 2 * t);

/** A wrapping value-noise tile of a recipe's octaves, scaled to mean 0 and deviation 1. */
function buildNoise(salt: number, { coarsest, weights }: NoiseRecipe): Float32Array {
  const tile = new Float32Array(NOISE_SIDE * NOISE_SIDE);
  weights.forEach((weight, octave) => {
    const cell = coarsest >> octave;
    const lattice = NOISE_SIDE / cell;
    const knot = (x: number, y: number): number => hashPair(((x % lattice) + lattice) % lattice + salt * 7919 + octave * 104729, ((y % lattice) + lattice) % lattice) / 4294967296 - 0.5;
    for (let y = 0; y < NOISE_SIDE; y++) {
      const [row, fy] = [Math.floor(y / cell), easeCell((y % cell) / cell)];
      for (let x = 0; x < NOISE_SIDE; x++) {
        const [column, fx] = [Math.floor(x / cell), easeCell((x % cell) / cell)];
        const top = knot(column, row) + (knot(column + 1, row) - knot(column, row)) * fx;
        const bottom = knot(column, row + 1) + (knot(column + 1, row + 1) - knot(column, row + 1)) * fx;
        tile[y * NOISE_SIDE + x]! += weight * (top + (bottom - top) * fy);
      }
    }
  });
  let mean = 0;
  for (const value of tile) mean += value / tile.length;
  let spread = 0;
  for (const value of tile) spread += (value - mean) ** 2 / tile.length;
  const deviation = Math.sqrt(spread) || 1;
  for (let index = 0; index < tile.length; index++) tile[index] = (tile[index]! - mean) / deviation;
  return tile;
}

const noiseTiles = new Map<NoiseName, Float32Array>();

/** A paper noise tile (built once). */
export function noiseTile(name: NoiseName): Float32Array {
  let tile = noiseTiles.get(name);
  if (tile === undefined) noiseTiles.set(name, (tile = buildNoise(Object.keys(NOISE_RECIPES).indexOf(name) + 1, NOISE_RECIPES[name])));
  return tile;
}

/** A noise tile sampled between its cells (it wraps). */
export function sampleNoise(tile: Float32Array, x: number, y: number): number {
  const [x0, y0] = [Math.floor(x), Math.floor(y)];
  const [fx, fy] = [x - x0, y - y0];
  const mask = NOISE_SIDE - 1;
  const [left, right] = [x0 & mask, (x0 + 1) & mask];
  const [up, down] = [(y0 & mask) * NOISE_SIDE, ((y0 + 1) & mask) * NOISE_SIDE];
  const a = tile[up + left]!;
  const b = tile[up + right]!;
  const c = tile[down + left]!;
  const d = tile[down + right]!;
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** A noise tile averaged down `times` times (each halves its detail; it still wraps at the same side). */
function coarser(tile: Float32Array, times: number): Float32Array {
  let current = tile;
  for (let step = 0, span = NOISE_SIDE / 2; step < times; step++, span /= 2) {
    const source = current;
    current = new Float32Array(source.length);
    for (let y = 0; y < NOISE_SIDE; y++)
      for (let x = 0; x < NOISE_SIDE; x++) {
        const [sx, sy] = [(x % span) * 2, (y % span) * 2];
        current[y * NOISE_SIDE + x] = (source[sy * NOISE_SIDE + sx]! + source[sy * NOISE_SIDE + sx + 1]! + source[(sy + 1) * NOISE_SIDE + sx]! + source[(sy + 1) * NOISE_SIDE + sx + 1]!) / 4;
      }
  }
  return current;
}

/** Slant of the texture grid against the pixels (cosine and sine of about 34°). */
const SLANT = [0.829, 0.559] as const;
const textures = new Map<string, Float32Array>();

/**
 * A texture tile of a noise at `cellsPerPixel` (noise cells per pixel),
 * sampled on a slanted grid. Very fine scales sample a coarser copy of the
 * noise, so they blur instead of aliasing. Kept per noise and scale.
 */
export function textureTile(name: NoiseName, cellsPerPixel: number): Float32Array {
  const key = `${name} ${String(cellsPerPixel)}`;
  let texture = textures.get(key);
  if (texture !== undefined) return texture;
  let [halvings, scale] = [0, cellsPerPixel];
  while (scale > 1.25 && halvings < 5) [halvings, scale] = [halvings + 1, scale / 2];
  const noise = halvings === 0 ? noiseTile(name) : coarser(noiseTile(name), halvings);
  texture = new Float32Array(TEXTURE_SIDE * TEXTURE_SIDE);
  for (let y = 0; y < TEXTURE_SIDE; y++)
    for (let x = 0; x < TEXTURE_SIDE; x++) texture[y * TEXTURE_SIDE + x] = sampleNoise(noise, (x * SLANT[0] + y * SLANT[1]) * scale, (y * SLANT[0] - x * SLANT[1]) * scale);
  if (textures.size >= 8) textures.clear();
  textures.set(key, texture);
  return texture;
}

/** A texture value at a pixel (textures wrap). */
export function textureAt(texture: Float32Array, x: number, y: number): number {
  const mask = TEXTURE_SIDE - 1;
  return texture[((y & mask) << 9) + (x & mask)]!;
}
