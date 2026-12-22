import type { Sampler } from './tables.ts';
export { MOST_NOISE_SEED, tnoiseAt, thashAt, tnoiseSource, noiseKey } from './field.ts';

/** Each shader step is one triangle that covers the whole picture. */
export const VERTEX_SOURCE =
  '#version 300 es\nout vec2 uv;\nvoid main(){uv=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(uv*2.-1.,0.,1.);}';

/** The uniform that carries the film's own size, for `px`. */
export const FILM_SIZE_UNIFORM = 'fxFilmSize_';

/**
 * A film's fragment shader body made whole: it reads `uv` (0..1 from the bottom left), `px` (film pixels from the top
 * left) and `R` (the pixels it is drawn at), and writes `o`. Its own `main` runs inside ours, which sets those first.
 */
export function fragmentSource(body: string): string {
  // A fragment may use px for a uniform or local variable of its own.
  const pixel = /\b(?:float|int|vec[234])\s+px\b/.test(body) ? '' : 'vec2 px;\n';
  return (
    '#version 300 es\nprecision highp float;\nprecision highp int;\n' +
    `uniform vec2 R;\nuniform vec2 ${FILM_SIZE_UNIFORM};\nout vec4 o;\nin vec2 uv;\n${pixel}` +
    '#define main fxStep_\n#line 1\n' +
    body +
    '\n#undef main\n' +
    (pixel ? `void main(){px=vec2(uv.x,1.-uv.y)*${FILM_SIZE_UNIFORM};fxStep_();}\n` : 'void main(){fxStep_();}\n')
  );
}

/** What a uniform takes: how many numbers an item, and how they are sent. */
export interface UniformShape {
  count: number;
  send: 'float' | 'int' | 'uint' | 'matrix' | 'picture' | 'none';
}

const SHAPES: Record<number, UniformShape> = {
  0x1406: { count: 1, send: 'float' },
  0x8b50: { count: 2, send: 'float' },
  0x8b51: { count: 3, send: 'float' },
  0x8b52: { count: 4, send: 'float' },
  0x1404: { count: 1, send: 'int' },
  0x8b53: { count: 2, send: 'int' },
  0x8b54: { count: 3, send: 'int' },
  0x8b55: { count: 4, send: 'int' },
  0x8b56: { count: 1, send: 'int' },
  0x8b57: { count: 2, send: 'int' },
  0x8b58: { count: 3, send: 'int' },
  0x8b59: { count: 4, send: 'int' },
  0x1405: { count: 1, send: 'uint' },
  0x8dc6: { count: 2, send: 'uint' },
  0x8dc7: { count: 3, send: 'uint' },
  0x8dc8: { count: 4, send: 'uint' },
  0x8b5a: { count: 4, send: 'matrix' },
  0x8b5b: { count: 9, send: 'matrix' },
  0x8b5c: { count: 16, send: 'matrix' },
  0x8b5e: { count: 1, send: 'picture' },
};

/** The most pictures one shader may read. */
export const MOST_SHADER_PICTURES = 8;

/** The shape of a uniform of GL type `type`; a `sampler2D` takes a picture, other samplers and the rest nothing. */
export const shapeOf = (type: number): UniformShape => SHAPES[type] ?? { count: 0, send: 'none' };

/** A canvas or image a `sampler2D` reads, with a key that changes when another picture or size is given. */
export interface PictureValue {
  readonly picture: TexImageSource;
  readonly key: string;
}

/** A value given for a uniform, with colors already read as [r, g, b]. */
export type UniformValue = number | boolean | readonly number[] | PictureValue | Sampler;

export const isPictureValue = (value: UniformValue | undefined): value is PictureValue =>
  typeof value === 'object' && value !== null && 'picture' in value;

/**
 * The numbers a uniform of `shape` (and `size` items) is sent, from what the film gave: a number, a boolean, or a list
 * of numbers. A three-number color given to a vec4 gets alpha 1. Throws, saying which uniform, for anything else.
 */
export function uniformNumbers(name: string, value: UniformValue, shape: UniformShape, size: number = 1): number[] {
  if (typeof value==='object' && 'table' in value) throw new Error('Table assigned to numeric uniform '+name);
  if (isPictureValue(value)) throw new Error('uniform "' + name + '" is given a picture: only a sampler2D reads one');
  const list = typeof value === 'number' ? [value] : typeof value === 'boolean' ? [value ? 1 : 0] : Array.from(value, Number);
  if (!list.every(Number.isFinite)) throw new Error('uniform "' + name + '" is not a number');
  if (shape.count === 4 && shape.send === 'float' && list.length === 3) list.push(1);
  const want = shape.count * size;
  if (list.length === 0 || list.length % shape.count !== 0 || list.length > want)
    throw new Error('uniform "' + name + '" takes ' + shape.count + (shape.count === 1 ? ' number' : ' numbers') + ', not ' + list.length);
  return list.length === want ? list : list.concat(new Array<number>(want - list.length).fill(0));
}
