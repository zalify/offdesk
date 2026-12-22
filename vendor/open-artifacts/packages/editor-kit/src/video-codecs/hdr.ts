/**
 * HDR video (PQ or HLG) brought to standard range while it is written again. Browsers that map HDR when they draw get
 * each frame drawn onto a canvas; browsers that decode it as if it were standard range already get a WebGL2 pass
 * that does the mapping (or the canvas, without WebGL2).
 */

import { VideoSampleSink, type InputVideoTrack, type VideoSample } from 'mediabunny';

export type HdrTransfer = 'pq' | 'hlg';

const MOST_MOOV_BYTES = 16 * 1024 * 1024;
const MOST_TOP_BOXES = 64;
const WALKED = new Set(['trak', 'mdia', 'minf', 'stbl']);
/** Bytes a visual sample entry has before its child boxes. */
const VISUAL_ENTRY_FIELDS = 78;

interface Box {
  type: string;
  /** Where its content starts and ends in the view. */
  from: number;
  to: number;
}

const typeAt = (view: DataView, at: number): string => String.fromCharCode(...[0, 1, 2, 3].map((index) => view.getUint8(at + index)));

function boxesIn(view: DataView, from: number, to: number): Box[] {
  const boxes: Box[] = [];
  for (let at = from; at + 8 <= to; ) {
    const size = view.getUint32(at);
    if (size < 8 || at + size > to) break;
    boxes.push({ type: typeAt(view, at + 4), from: at + 8, to: at + size });
    at += size;
  }
  return boxes;
}

/** The content of the file's `moov` box, among its first top-level boxes; null when there is none or it is huge. */
async function readMoov(file: Blob): Promise<DataView | null> {
  let at = 0;
  for (let count = 0; count < MOST_TOP_BOXES && at + 8 <= file.size; count++) {
    const head = new DataView(await file.slice(at, at + 16).arrayBuffer());
    let size = head.getUint32(0);
    let headSize = 8;
    if (size === 1) {
      if (head.byteLength < 16) return null;
      size = Number(head.getBigUint64(8));
      headSize = 16;
    } else if (size === 0) size = file.size - at;
    if (size < headSize) return null;
    if (typeAt(head, 4) === 'moov') {
      if (size > MOST_MOOV_BYTES) return null;
      return new DataView(await file.slice(at + headSize, at + size).arrayBuffer());
    }
    at += size;
  }
  return null;
}

const handlerOf = (view: DataView, trak: Box): string | null => {
  const media = boxesIn(view, trak.from, trak.to).find((box) => box.type === 'mdia');
  const handler = media ? boxesIn(view, media.from, media.to).find((box) => box.type === 'hdlr') : undefined;
  return handler && handler.to - handler.from >= 12 ? typeAt(view, handler.from + 8) : null;
};

/** The child boxes of the first video track's first sample entry. */
function videoEntry(view: DataView, from: number, to: number): Box | null {
  for (const box of boxesIn(view, from, to)) {
    if (box.type === 'stsd') {
      const entry = box.from + 8;
      if (box.to - box.from < 8 || entry + 8 + VISUAL_ENTRY_FIELDS > box.to) return null;
      return { type: 'entry', from: entry + 8 + VISUAL_ENTRY_FIELDS, to: Math.min(box.to, entry + view.getUint32(entry)) };
    }
    if (!WALKED.has(box.type)) continue;
    if (box.type === 'trak' && handlerOf(view, box) !== 'vide') continue;
    const found = videoEntry(view, box.from, box.to);
    if (found) return found;
  }
  return null;
}

/** "pq" or "hlg" when an MP4 or QuickTime file's video sample entry has a `colr` box that says so, else null. */
export async function colrTransfer(file: Blob): Promise<HdrTransfer | null> {
  try {
    const moov = await readMoov(file);
    const entry = moov ? videoEntry(moov, 0, moov.byteLength) : null;
    if (!moov || !entry) return null;
    for (const box of boxesIn(moov, entry.from, entry.to)) {
      if (box.type !== 'colr' || box.to - box.from < 10) continue;
      const kind = typeAt(moov, box.from);
      if (kind !== 'nclx' && kind !== 'nclc') continue;
      const transfer = moov.getUint16(box.from + 6);
      return transfer === 16 ? 'pq' : transfer === 18 ? 'hlg' : null;
    }
    return null;
  } catch {
    return null;
  }
}

/** One triangle that covers the whole viewport (the parts outside it are clipped). */
const COVERING_TRIANGLE = new Float32Array([-1, -1, 3, -1, -1, 3]);

const VERTEX = `#version 300 es
in vec2 corner;
out vec2 spot;
void main() {
  spot = vec2(corner.x * 0.5 + 0.5, 0.5 - corner.y * 0.5);
  gl_Position = vec4(corner, 0.0, 1.0);
}`;

/**
 * PQ (absolute) or HLG (relative, with its system gamma at 1000 nits) to nits, BT.2020 to BT.709, reference white at
 * 203 nits, highlights above 0.8 rolled off, then the sRGB curve.
 */
const FRAGMENT = `#version 300 es
precision highp float;
in vec2 spot;
out vec4 colour;
uniform sampler2D picture;
uniform bool perceptual;
const float M1 = 0.1593017578125;
const float M2 = 78.84375;
const float C1 = 0.8359375;
const float C2 = 18.8515625;
const float C3 = 18.6875;
vec3 pqNits(vec3 signal) {
  vec3 p = pow(max(signal, 0.0), vec3(1.0 / M2));
  return 10000.0 * pow(max(p - C1, 0.0) / (C2 - C3 * p), vec3(1.0 / M1));
}
vec3 hlgScene(vec3 signal) {
  const float A = 0.17883277;
  const float B = 0.28466892;
  const float C = 0.55991073;
  vec3 low = signal * signal / 3.0;
  vec3 high = (exp((signal - C) / A) + B) / 12.0;
  return mix(low, high, step(0.5, signal));
}
vec3 hlgNits(vec3 signal) {
  vec3 scene = hlgScene(signal);
  float luma = dot(scene, vec3(0.2627, 0.6780, 0.0593));
  return 1000.0 * pow(max(luma, 1e-6), 0.2) * scene;
}
const mat3 TO_709 = mat3(
  1.6605, -0.1246, -0.0182,
  -0.5876, 1.1329, -0.1006,
  -0.0728, -0.0083, 1.1187);
vec3 srgb(vec3 linear) {
  vec3 low = 12.92 * linear;
  vec3 high = 1.055 * pow(linear, vec3(1.0 / 2.4)) - 0.055;
  return mix(low, high, step(0.0031308, linear));
}
void main() {
  vec3 signal = texture(picture, spot).rgb;
  vec3 nits = perceptual ? pqNits(signal) : hlgNits(signal);
  vec3 linear = max(TO_709 * (nits / 203.0), 0.0);
  float peak = max(linear.r, max(linear.g, linear.b));
  if (peak > 0.8) linear *= (0.8 + 0.2 * (1.0 - exp((0.8 - peak) / 0.2))) / peak;
  colour = vec4(srgb(clamp(linear, 0.0, 1.0)), 1.0);
}`;

const madeContexts: WebGL2RenderingContext[] = [];

/** Lets go of every WebGL context the tone mappers made. */
export function releaseToneMappers(): void {
  for (const context of madeContexts.splice(0)) {
    try {
      context.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // Already lost.
    }
  }
  kept = null;
}

type ToneMap = (picture: TexImageSource) => OffscreenCanvas;

function compile(gl: WebGL2RenderingContext): WebGLProgram | null {
  const program = gl.createProgram();
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(kind);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) === true ? program : null;
}

/** A WebGL2 pass mapping a `transfer` picture decoded as standard range; null without WebGL2. */
function makeToneMap(width: number, height: number, transfer: HdrTransfer): ToneMap | null {
  try {
    const canvas = new OffscreenCanvas(width, height);
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, preserveDrawingBuffer: true });
    if (!gl) return null;
    madeContexts.push(gl);
    const program = compile(gl);
    if (!program) return null;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, COVERING_TRIANGLE, gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, 'corner');
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    gl.uniform1i(gl.getUniformLocation(program, 'perceptual'), transfer === 'pq' ? 1 : 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.viewport(0, 0, width, height);
    return (picture) => {
      if (gl.isContextLost()) throw new Error('the WebGL context was lost');
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return canvas;
    };
  } catch {
    return null;
  }
}

let kept: { key: string; map: ToneMap | null } | null = null;

/** One tone map kept for the last size and transfer; a lost context drops it so the next frame makes a new one. */
function toneMapFor(width: number, height: number, transfer: HdrTransfer): ToneMap | null {
  const key = `${width}x${height}:${transfer}`;
  if (kept?.key !== key) {
    const made = makeToneMap(width, height, transfer);
    const entry: { key: string; map: ToneMap | null } = { key, map: null };
    if (made) {
      entry.map = (picture) => {
        try {
          return made(picture);
        } catch (error) {
          if (kept === entry) kept = null;
          throw error;
        }
      };
    }
    kept = entry;
  }
  return kept.map;
}

/** "pq" or "hlg" from the track's colour space, or from the file's `colr` box when the track says nothing. */
async function transferOf(track: InputVideoTrack, file: Blob): Promise<HdrTransfer | null> {
  // The DOM's list of transfers leaves out the HDR ones the decoders report.
  const transfer: string | null | undefined = (await track.getColorSpace().catch(() => null))?.transfer;
  if (transfer === 'pq' || transfer === 'hlg') return transfer;
  return transfer === undefined || transfer === null ? colrTransfer(file) : null;
}

/** Whether the first frame comes out of the decoder without an HDR transfer (so the browser didn't map it). */
async function decodedAsStandard(track: InputVideoTrack): Promise<boolean> {
  const frame = await track
    .getFirstTimestamp()
    .then((at) => new VideoSampleSink(track).getSample(at))
    .catch(() => null);
  if (!frame) return false;
  try {
    const transfer: string | null = frame.colorSpace.transfer;
    return transfer !== 'pq' && transfer !== 'hlg';
  } finally {
    frame.close();
  }
}

export type FrameStep = (sample: VideoSample) => OffscreenCanvas;

/**
 * How each frame of an HDR video reaches standard range at `width` × `height`; null for a standard range video. The
 * frame is drawn onto a canvas, and through the tone map when the browser decodes it unmapped and WebGL2 works.
 */
export async function standardRangeStep(track: InputVideoTrack, file: Blob, width: number, height: number): Promise<FrameStep | null> {
  const transfer = await transferOf(track, file);
  const high = transfer !== null || (await track.hasHighDynamicRange().catch(() => false));
  if (!high) return null;
  const flat = new OffscreenCanvas(width, height);
  const paint = flat.getContext('2d', { alpha: false });
  const toneMap = transfer === null || !(await decodedAsStandard(track)) ? null : toneMapFor(width, height, transfer);
  return (sample) => {
    if (paint !== null) sample.draw(paint, 0, 0, width, height);
    return toneMap === null ? flat : toneMap(flat);
  };
}
