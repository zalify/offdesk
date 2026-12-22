import { tables, sampler } from './tables.ts';
import { sendUniform } from './uniform.ts';
import { FILM_SIZE_UNIFORM, MOST_SHADER_PICTURES, VERTEX_SOURCE, fragmentSource, isPictureValue, shapeOf, uniformNumbers } from './glsl.ts';
import type { UniformShape, UniformValue } from './glsl.ts';

/** What the computer's WebGL can do for shaders. */
export interface GlReport {
  /** It draws, and what it draws can be read back. */
  can: boolean;
  /** It draws in software: too slow to run shaders while the film plays. */
  soft: boolean;
}

export type Surface = OffscreenCanvas | HTMLCanvasElement;

const SOFT_RENDERERS = /swiftshader|llvmpipe|softpipe|software|basic render/i;

function newSurface(): Surface {
  if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(1, 1);
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  return canvas;
}

const OPTIONS: WebGLContextAttributes = { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true };

function contextOf(surface: Surface): WebGL2RenderingContext | null {
  try {
    const made = surface.getContext('webgl2', OPTIONS);
    return made instanceof WebGL2RenderingContext ? made : null;
  } catch {
    return null;
  }
}

function rendererOf(gl: WebGL2RenderingContext): string {
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
}

/** Whether a red, then a green, cleared on a WebGL2 surface come out the way the shaders' pictures do. */
export function probeGl(): GlReport {
  try {
    const surface = newSurface();
    const gl = contextOf(surface);
    if (!gl) return { can: false, soft: false };
    const soft = SOFT_RENDERERS.test(rendererOf(gl));
    surface.width = 2;
    surface.height = 2;
    const reader = document.createElement('canvas');
    reader.width = 1;
    reader.height = 1;
    const read = reader.getContext('2d', { willReadFrequently: true });
    if (!read) return { can: false, soft };
    const shows = (red: number, green: number): boolean => {
      gl.clearColor(red, green, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      read.clearRect(0, 0, 1, 1);
      read.drawImage(surface, 0, 0, 1, 1);
      const d = read.getImageData(0, 0, 1, 1).data;
      return red ? (d[0] ?? 0) > 200 && (d[1] ?? 0) < 60 : (d[1] ?? 0) > 200 && (d[0] ?? 0) < 60;
    };
    const can = shows(1, 0) && shows(0, 1);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return { can, soft };
  } catch {
    return { can: false, soft: false };
  }
}

interface Uniform {
  at: WebGLUniformLocation;
  type: number;
  shape: UniformShape;
  size: number;
}

interface Program {
  program: WebGLProgram;
  uniforms: Map<string, Uniform>;
}

/** A picture's size in pixels, as a key. */
function pixelSize(picture: TexImageSource): string {
  const p = picture as { width?: unknown; height?: unknown; naturalWidth?: unknown; naturalHeight?: unknown; videoWidth?: unknown; videoHeight?: unknown };
  return String(p.naturalWidth ?? p.videoWidth ?? p.width) + 'x' + String(p.naturalHeight ?? p.videoHeight ?? p.height);
}

/** The fault in a shader, its lines as the film wrote them. */
const faultOf = (gl: WebGL2RenderingContext, shader: WebGLShader): string => (gl.getShaderInfoLog(shader) ?? '').trim().split('\n').slice(0, 8).join('\n');

/** Every shader of the film draws on one WebGL2 surface, its picture then copied onto the backdrop. */
export class GlPainter {
  private surface: Surface | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private programs = new Map<string, Program>();
  private textures: WebGLTexture[] = [];
  /** Pictures marked `still`, uploaded once per size. */
  private stills = new WeakMap<object, { texture: WebGLTexture; size: string }>();

  private context(): WebGL2RenderingContext {
    if (this.gl && !this.gl.isContextLost()) return this.gl;
    this.programs.clear();
    this.textures = [];
    this.stills = new WeakMap();
    this.surface = newSurface();
    this.gl = contextOf(this.surface);
    if (!this.gl) throw new Error('WebGL2 is not available');
    return this.gl;
  }

  /** Compiles a film's shader body, or throws with what the compiler said. */
  compile(body: string): void {
    this.program(body);
  }

  private program(body: string): Program {
    const gl = this.context();
    const kept = this.programs.get(body);
    if (kept) return kept;
    const stage = (type: number, source: string): WebGLShader => {
      const shader = gl.createShader(type);
      if (!shader) throw new Error('the shader could not be made');
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        const fault = faultOf(gl, shader);
        gl.deleteShader(shader);
        throw new Error('the shader does not compile:\n' + fault);
      }
      return shader;
    };
    const vertex = stage(gl.VERTEX_SHADER, VERTEX_SOURCE);
    const fragment = stage(gl.FRAGMENT_SHADER, fragmentSource(body));
    const program = gl.createProgram();
    if (!program) throw new Error('the shader could not be made');
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      const fault = (gl.getProgramInfoLog(program) ?? '').trim();
      gl.deleteProgram(program);
      throw new Error('the shader does not link:\n' + fault);
    }
    const uniforms = new Map<string, Uniform>();
    const count = Number(gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS)) || 0;
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(program, i);
      if (!info) continue;
      const name = info.name.replace(/\[0\]$/, '');
      const at = gl.getUniformLocation(program, info.name);
      if (at) uniforms.set(name, { at, type: info.type, shape: shapeOf(info.type), size: info.size });
    }
    const made = { program, uniforms };
    this.programs.set(body, made);
    return made;
  }

  /**
   * The shader drawn at `pw` by `ph` real pixels for a film `W` by `H`, with `values` for its uniforms (colors read
   * as [r, g, b] already); a uniform they leave out is 0. Gives the surface it drew on.
   */
  draw(body: string, pw: number, ph: number, W: number, H: number, values: ReadonlyMap<string, UniformValue>): Surface {
    const gl = this.context();
    const surface = this.surface;
    if (!surface) throw new Error('WebGL2 is not available');
    const made = this.program(body);
    if (surface.width !== pw) surface.width = pw;
    if (surface.height !== ph) surface.height = ph;
    gl.viewport(0, 0, pw, ph);
    gl.useProgram(made.program);
    tables(gl, made.program, Object.fromEntries(values));
    let unit = 0;
    for (const [name, uniform] of made.uniforms) {
      const value = name === 'R' ? [pw, ph] : name === FILM_SIZE_UNIFORM ? [W, H] : values.get(name);
      if (sampler(value)) continue;
      if (uniform.shape.send === 'picture') {
        if (value !== undefined && !isPictureValue(value)) throw new Error('uniform "' + name + '" is a sampler2D: give it a canvas or an image');
        if (unit >= MOST_SHADER_PICTURES) throw new Error('a shader reads ' + MOST_SHADER_PICTURES + ' pictures at most');
        this.bindPicture(gl, uniform.at, unit++, value?.picture);
        continue;
      }
      if (uniform.shape.send === 'none') continue;
      const numbers = value === undefined ? new Array<number>(uniform.shape.count * uniform.size).fill(0) : uniformNumbers(name, value, uniform.shape, uniform.size);
      sendUniform(gl, uniform, numbers);
    }
    gl.disable(gl.BLEND);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return surface;
  }

  /**
   * A picture on texture unit `unit`, laid the way `uv` runs (its top at uv.y 1), its colors not times their alpha. A
   * picture marked `still` is uploaded once for each size. No picture: one see-through pixel.
   */
  private bindPicture(gl: WebGL2RenderingContext, at: WebGLUniformLocation, unit: number, picture: TexImageSource | undefined): void {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.uniform1i(at, unit);
    const still = picture !== undefined && (picture as { still?: unknown }).still === true;
    const size = picture === undefined ? '' : pixelSize(picture);
    if (still && picture !== undefined) {
      const kept = this.stills.get(picture);
      if (kept && kept.size === size) {
        gl.bindTexture(gl.TEXTURE_2D, kept.texture);
        return;
      }
    }
    const texture = still ? (this.stills.get(picture as object)?.texture ?? gl.createTexture()) : (this.textures[unit] ??= gl.createTexture());
    if (!texture) throw new Error('the shader could not be given its picture');
    if (still) this.stills.set(picture as object, { texture, size });
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (picture === undefined) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  /** Lets the browser have its WebGL context back: it keeps only a few. */
  release(): void {
    this.gl?.getExtension('WEBGL_lose_context')?.loseContext();
    this.gl = null;
    this.surface = null;
    this.programs.clear();
    this.textures = [];
    this.stills = new WeakMap();
  }
}
