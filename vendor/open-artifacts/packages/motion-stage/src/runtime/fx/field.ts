// One tile is shared by all seeds. The third coordinate shears successive slices across it.
const PERIOD = 1024;
const advance = [17, 913] as const;
const stride = [0x5f356491, 0xe336beb9, 0xa6d23e7f] as const;
const MULTIPLIER = 0x846ca68b;
const FIRST = 0x7feb352d;
const cellBits = (word: number) => Math.imul(word ^ (word >>> 15), MULTIPLIER);
function scatter(input: number) {
  return cellBits(Math.imul(input ^ (input >>> 16), FIRST));
}

export const MOST_NOISE_SEED = 999_999_999;

export function noiseKey(seed: unknown): number {
  if (typeof seed !== 'number' || !Number.isInteger(seed) || Math.abs(seed) > MOST_NOISE_SEED)
    throw new Error('FX.tnoise takes a seed: a whole number of up to nine digits');
  const word = cellBits(Math.imul(0x9e3779b9 ^ seed ^ (seed >>> 16), FIRST));
  return (word ^ (word >>> 16)) >>> 0;
}

const wrap = (n: number) => n & (PERIOD - 1);
const offset = (key: number): [number, number] => [wrap(key), wrap(key >>> 10)];

function input(n: number) {
  if (!Number.isFinite(n)) throw new TypeError('FX.tnoiseJS expects finite coordinates.');
  return Math.fround(n);
}

function axis(n: number): [number, number] {
  const p = input(n);
  const start = Math.floor(p);
  const t = p - start;
  return [start, t * t * (3 - 2 * t)];
}

function sample(column: number, row: number) {
  return scatter(stride[0] * wrap(column) + stride[1] * wrap(row)) >>> 24;
}

export function field(seed: number) {
  const key = noiseKey(seed);
  const [dx, dy] = offset(key);
  function thash(x: number, y: number, z = 0) {
    const cells = [x, y, z];
    const word = stride.reduce<number>((sum, step, i) => sum + Math.imul(Math.floor(input(cells[i]!)), step), key);
    return (cellBits(word) >>> 8) / 2 ** 24;
  }
  function tnoise(x: number, y: number, z = 0) {
    const [left, fx] = axis(x);
    const [top, fy] = axis(y);
    const [layer, fz] = axis(z);
    const plane = (k: number) => {
      const col = left + dx + advance[0] * k;
      const row = top + dy + advance[1] * k;
      function horizontal(r: number) {
        const lo = sample(col, r);
        return lo + fx * (sample(col + 1, r) - lo);
      }
      const a = horizontal(row);
      return a + fy * (horizontal(row + 1) - a);
    };
    const value = plane(layer);
    return (fz ? value + fz * (plane(layer + 1) - value) : value) / 255;
  }
  return { thash, tnoise };
}

export const thashAt = (seed: number, x: number, y: number, z?: number) => field(seed).thash(x, y, z);
export const tnoiseAt = (seed: number, x: number, y: number, z?: number) => field(seed).tnoise(x, y, z);

const images = new WeakMap<WebGL2RenderingContext, WebGLTexture>();
export const FIELD_TEXTURE = 'fxFieldTile_';

// RGBA store the four corners of a cell. The high bytes give the next slice.
export function fieldPixels() {
  const count = PERIOD ** 2;
  const grid = new Uint8Array(count);
  for (let k = 0; k < count; k++) grid[k] = sample(wrap(k), Math.floor(k / PERIOD));
  const result = new Uint16Array(count * 4);
  const index = (col: number, row: number) => wrap(row) * PERIOD + wrap(col);
  for (let y = 0; y < PERIOD; y++) {
    for (let x = 0; x < PERIOD; x++) {
      const k = y * PERIOD + x;
      const slices = grid[k] | (grid[index(x + advance[0], y + advance[1])] << 8);
      result[4 * k] = slices;
      result[4 * index(x - 1, y) + 1] = slices;
      result[4 * index(x, y - 1) + 2] = slices;
      result[4 * index(x - 1, y - 1) + 3] = slices;
    }
  }
  return result;
}

export function bindField(gl: WebGL2RenderingContext, program: WebGLProgram, unit: number) {
  const at = gl.getUniformLocation(program, FIELD_TEXTURE);
  if (!at) return;
  if (unit >= gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS)) throw new Error('No texture unit left for FX.tnoise');
  gl.activeTexture(gl.TEXTURE0 + unit);
  let texture = images.get(gl);
  if (!texture) {
    const name = gl.createTexture();
    if (!name) throw new Error('Cannot allocate a noise texture.');
    texture = name;
    gl.bindTexture(gl.TEXTURE_2D, name);
    const flipped: boolean = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
    try {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16UI, PERIOD, PERIOD, 0, gl.RGBA_INTEGER, gl.UNSIGNED_SHORT, fieldPixels());
    } finally {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flipped);
    }
    for (const parameter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, parameter, gl.NEAREST);
    images.set(gl, name);
    gl.canvas.addEventListener('webglcontextlost', () => images.delete(gl), { once: true });
  } else {
    gl.bindTexture(gl.TEXTURE_2D, texture);
  }
  gl.uniform1i(at, unit);
}

export function tnoiseSource(seed: number): string {
  const key = noiseKey(seed);
  const [dx, dy] = offset(key);
  const [sx, sy, sz] = stride.map((n) => n + 'u');
  return `
precision highp int;
precision highp float;
uniform highp usampler2D ${FIELD_TEXTURE};
uvec4 fieldCell(ivec3 index) {
  ivec2 tile = index.xy + ivec2(${dx}, ${dy}) + ivec2(${advance.join(', ')}) * index.z;
  return texelFetch(${FIELD_TEXTURE}, tile & ${PERIOD - 1}, 0);
}
float fieldSample(vec4 corners, vec2 weight) {
  vec2 rows = mix(corners.xz, corners.yw, weight.x);
  return mix(rows.x, rows.y, weight.y) / 255.;
}
float tnoise(vec3 p) {
  uvec4 samples = fieldCell(ivec3(floor(p)));
  vec3 w = fract(p);
  w = (w * w) * (3.0 - w * 2.0);
  vec4 lo = vec4(ivec4(samples & 255u));
  vec4 hi = vec4(ivec4(samples >> 8u));
  return fieldSample(mix(lo, hi, w.z), w.xy);
}
float tnoise(vec2 p) {
  vec2 w = fract(p);
  uvec4 samples = fieldCell(ivec3(floor(p), 0.0));
  return fieldSample(vec4(ivec4(samples & 255u)), (w * w) * (3.0 - w * 2.0));
}
float thash(vec3 p) {
  uvec3 lanes = uvec3(${sx}, ${sy}, ${sz}) * uvec3(ivec3(floor(p)));
  uint h = (lanes.z + lanes.y) + (lanes.x + ${key}u);
  h = ${MULTIPLIER}u * (h ^ (h >> 15));
  return float(h >> 8) * (1. / 16777216.);
}
float thash(vec2 p) { return thash(vec3(p, 0.0)); }
#line 1
`;
}
