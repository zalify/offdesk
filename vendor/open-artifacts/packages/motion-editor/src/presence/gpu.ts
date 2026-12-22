/**
 * The one GPU canvas the presence effects draw with. Every effect keeps a 2D canvas of its own on the page; a draw
 * renders into a corner of the shared canvas and copies that corner across. Without WebGL 2 (or a software one), or
 * when its programs fail to link, there is no canvas and no effect shows. Programs link in the background where the
 * browser can: until then `linking` is true and effects hold still.
 */

import { usePresence } from './state.ts';
import { FULL_TRIANGLE, GRAINS_SHADER, REVEAL_EDGE_PX, REVEAL_SHADER } from './shaders.ts';

/** How often a background link is checked, in ms. */
export const LINK_POLL_MS = 8;

export interface CompileProbe {
  /** Every program has finished linking, well or not. */
  finished(): boolean;
  /** Every program linked. */
  linked(): boolean;
  lost(): boolean;
}

export interface CompileHooks {
  later(next: () => void): void;
  ready(): void;
  failed(): void;
}

/**
 * Follows programs as they link: at once when the browser links them in the foreground (`parallel` false), else by
 * asking again `later` until they are done. A lost context ends the watch without a word.
 */
export function settleCompile(probe: CompileProbe, parallel: boolean, hooks: CompileHooks): 'linking' | 'ready' | 'failed' {
  if (!parallel) return probe.linked() ? 'ready' : 'failed';
  const poll = (): void => {
    if (probe.lost()) return;
    if (!probe.finished()) hooks.later(poll);
    else if (probe.linked()) hooks.ready();
    else hooks.failed();
  };
  hooks.later(poll);
  return 'linking';
}

/** How a box's light and reveal look this frame; lengths in CSS px, times in seconds. */
export interface RevealLook {
  width: number;
  height: number;
  radius: number;
  ink: readonly [number, number, number];
  dark: boolean;
  /** A clock for the grain and the glints. */
  time: number;
  /** Since the change landed; below 0 before it has. */
  land: number;
  /** Since the box was lit. */
  on: number;
  line: number;
  lit: number;
  /** How much of the box the pictures cover (0 when there are none). */
  cover: number;
  /** The box is next, not now: a quieter, grey outline. */
  ahead: number;
  /** Only the pictures, no light. */
  plain: boolean;
}

export interface GrainLook {
  width: number;
  height: number;
  ink: readonly [number, number, number];
  dark: boolean;
  time: number;
  seed: number;
}

export interface PresenceGpu {
  readonly linking: boolean;
  /** Draws a box's light, and its pictures (before and after the change) once given. */
  reveal(target: HTMLCanvasElement, look: RevealLook, pictures: readonly WebGLTexture[]): void;
  grains(target: HTMLCanvasElement, look: GrainLook): void;
  upload(images: readonly TexImageSource[]): WebGLTexture[];
  release(textures: readonly WebGLTexture[]): void;
}

type Uniforms = Record<string, number | readonly number[]>;

interface Program {
  use(uniforms: Uniforms, textures?: Readonly<Record<string, WebGLTexture | null>>): void;
  handle: WebGLProgram;
}

function makeProgram(gl: WebGL2RenderingContext, fragment: string): Program {
  const handle = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, FULL_TRIANGLE],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type);
    if (shader === null) continue;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(handle, shader);
  }
  gl.linkProgram(handle);
  const places = new Map<string, WebGLUniformLocation | null>();
  const place = (name: string): WebGLUniformLocation | null => {
    if (!places.has(name)) places.set(name, gl.getUniformLocation(handle, name));
    return places.get(name) ?? null;
  };
  return {
    handle,
    use(uniforms, textures = {}) {
      gl.useProgram(handle);
      for (const [name, value] of Object.entries(uniforms)) {
        const at = place(name);
        if (typeof value === 'number') gl.uniform1f(at, value);
        else if (value.length === 2) gl.uniform2f(at, value[0] ?? 0, value[1] ?? 0);
        else gl.uniform3f(at, value[0] ?? 0, value[1] ?? 0, value[2] ?? 0);
      }
      Object.entries(textures).forEach(([name, texture], unit) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.uniform1i(place(name), unit);
      });
    },
  };
}

let shared: PresenceGpu | null | undefined;

const canCopy = (): boolean => typeof CanvasRenderingContext2D !== 'undefined' && 'reset' in CanvasRenderingContext2D.prototype;

function openGpu(): PresenceGpu | null {
  if (typeof document === 'undefined' || !canCopy()) return null;
  const surface = document.createElement('canvas');
  const gl = surface.getContext('webgl2', { antialias: false, depth: false, failIfMajorPerformanceCaveat: true });
  if (gl === null) return null;
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  const reveal = makeProgram(gl, REVEAL_SHADER);
  const grains = makeProgram(gl, GRAINS_SHADER);
  const programs = [reveal.handle, grains.handle];
  let linking = parallel !== null;
  surface.addEventListener('webglcontextlost', () => {
    if (shared === gpu) shared = undefined;
    usePresence.setState({ gpu: 'unknown' });
  });

  const draw = (target: HTMLCanvasElement, run: () => void): void => {
    const { width, height } = target;
    if (width === 0 || height === 0 || gl.isContextLost()) return;
    if (surface.width < width) surface.width = width;
    if (surface.height < height) surface.height = height;
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    run();
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const out = target.getContext('2d');
    if (out === null) return;
    out.reset();
    out.drawImage(surface, 0, surface.height - height, width, height, 0, 0, width, height);
  };

  const gpu: PresenceGpu = {
    get linking() {
      return linking;
    },
    reveal(target, look, pictures) {
      draw(target, () =>
        reveal.use(
          {
            uAt: [0, 0],
            uRes: [target.width, target.height],
            uSize: [look.width, look.height],
            uEdge: REVEAL_EDGE_PX,
            uInk: look.ink,
            uDark: Number(look.dark),
            uRadius: Math.min(look.radius, look.width / 2, look.height / 2),
            uTime: look.time % 1000,
            uLand: look.land,
            uOn: look.on,
            uLine: look.line,
            uLit: look.lit,
            uCover: pictures.length > 0 ? look.cover : 0,
            uAhead: look.ahead,
            uPlain: Number(look.plain),
          },
          { uFrom: pictures[0] ?? null, uTo: pictures.at(-1) ?? null },
        ),
      );
    },
    grains(target, look) {
      draw(target, () =>
        grains.use({
          uAt: [0, 0],
          uRes: [target.width, target.height],
          uSize: [look.width, look.height],
          uInk: look.ink,
          uDark: Number(look.dark),
          uTime: look.time,
          uSeed: look.seed,
        }),
      );
    },
    upload(images) {
      return images.flatMap((image) => {
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return [texture];
      });
    },
    release(textures) {
      for (const texture of textures) gl.deleteTexture(texture);
    },
  };

  const outcome = settleCompile(
    {
      finished: () => programs.every((program) => gl.getProgramParameter(program, parallel?.COMPLETION_STATUS_KHR ?? gl.LINK_STATUS) === true),
      linked: () => programs.every((program) => gl.getProgramParameter(program, gl.LINK_STATUS) === true),
      lost: () => gl.isContextLost(),
    },
    parallel !== null,
    {
      later: (next) => void setTimeout(next, LINK_POLL_MS),
      ready: () => {
        linking = false;
        usePresence.setState({ gpu: 'ready' });
      },
      failed: () => {
        if (shared === gpu) shared = null;
        usePresence.setState({ gpu: 'none' });
      },
    },
  );
  if (outcome === 'failed') return null;
  usePresence.setState({ gpu: outcome });
  return gpu;
}

/** The shared GPU canvas, made on first use; `null` when this browser cannot draw the effects. */
export function presenceGpu(): PresenceGpu | null {
  if (shared === undefined) {
    shared = openGpu();
    if (shared === null) usePresence.setState({ gpu: 'none' });
  }
  return shared;
}

/** The GPU canvas is there but its programs are still linking. */
export const gpuLinking = (): boolean => shared?.linking === true;
