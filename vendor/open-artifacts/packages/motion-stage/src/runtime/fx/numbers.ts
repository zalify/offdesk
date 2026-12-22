/** A 32-bit integer mixer with good avalanche: every input bit moves about half the output bits. */
export function mix32(x: number): number {
  let h = x | 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x21f0aaad);
  h ^= h >>> 15;
  h = Math.imul(h, 0x735a2d97);
  h ^= h >>> 15;
  return h >>> 0;
}

/** FNV-1a over the UTF-16 units of a string. */
export function stringSeed(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

// Brush streams use Mulberry32. String seeds are folded over their UTF-16 units.
function paintSeed(value: unknown) {
  if (typeof value !== 'string') return Math.floor(Number(value) * 1_000_003) | 0;
  let hash = 7;
  for (let index = 0; index !== value.length; index++) hash = (31 * hash + value.charCodeAt(index)) | 0;
  return hash;
}

const xorShift = (word: number, bits: number) => word ^ (word >>> bits);
const unitWord = (word: number) => (word >>> 0) / 2 ** 32;

export function rng(seed: unknown): () => number {
  let state = paintSeed(seed);
  return () => {
    state = (0x6d2b79f5 + state) | 0;
    const a = Math.imul(state | 1, xorShift(state, 15));
    const b = Math.imul(a | 61, xorShift(a, 7));
    return unitWord(xorShift(a ^ (a + b), 14));
  };
}

/** A number in [0, 1) that depends only on `n`; numbers 1/4096 apart already differ. */
export function hash(n: number): number {
  const whole = Number.isFinite(n) ? Math.floor(n * 4096) : 0;
  const a = Math.imul(0x85ebca6b, 0x9e3779b9 ^ whole);
  const b = Math.imul(0xc2b2ae35, xorShift(a, 13));
  return unitWord(xorShift(b, 16));
}

const lattice = (i: number, j: number) => hash(187.13 * (j & 255) + 0.731 * (i & 255) + 0.5);
const smooth = (t: number): number => t * t * (3 - 2 * t);

/** Smooth value noise in [−1, 1]: whole numbers are its lattice, and it eases between them. */
export function noise(x: number, y: number = 0): number {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return 0;
  const i = Math.floor(x);
  const j = Math.floor(y);
  const u = smooth(x - i);
  const v = smooth(y - j);
  const top = lattice(i, j) + (lattice(i + 1, j) - lattice(i, j)) * u;
  const bottom = lattice(i, j + 1) + (lattice(i + 1, j + 1) - lattice(i, j + 1)) * u;
  return (top + (bottom - top) * v) * 2 - 1;
}

/** From 0 at t = 0 to 1, overshooting and settling: `hz` swings a second, `damp` how fast they die (per second). */
export const spring = (t: number, hz: number = 3, damp: number = 6): number =>
  t > 0 ? 1 - Math.exp(-damp * t) * Math.cos(2 * Math.PI * hz * t) : 0;

/** A knock that rings out round 0. */
export const kick = (t: number, hz: number = 4, damp: number = 8): number =>
  t > 0 ? Math.exp(-damp * t) * Math.sin(2 * Math.PI * hz * t) : 0;
