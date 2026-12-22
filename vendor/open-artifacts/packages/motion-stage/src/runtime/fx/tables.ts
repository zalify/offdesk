import { VERTEX_SOURCE, shapeOf, uniformNumbers } from './glsl.ts';
import { bindField, FIELD_TEXTURE } from './field.ts';
import { sendUniform } from './uniform.ts';

type GL = WebGL2RenderingContext;
interface Description {
  size: number[];
  source: string;
  repeat: boolean;
  id: number;
}
const definitions = new WeakSet<object>();
let next = 0;

export interface Sampler {
  table: Description;
  key: string;
  values: ReadonlyMap<string, number[] | Sampler>;
  readonly u: Readonly<Record<string, number[] | Sampler>>;
}
export function sampler(value: unknown): value is Sampler {
  return !!value && typeof value === 'object' && definitions.has(value);
}
export function table(size: number[], body: string, options: { repeat?: boolean } = {}) {
  if (
    !Array.isArray(size) ||
    ![2, 3].includes(size.length) ||
    size.some((n) => !Number.isInteger(n) || n < 1 || n > (size.length === 3 ? 256 : 2048)) ||
    size.reduce((v, n) => v * n, 1) > 4194304
  ) {
    throw new Error('FX.table needs [width,height] up to 2048 or [width,height,depth] up to 256, with at most 4194304 entries');
  }
  const description: Description = { size: size.slice(), source: String(body), repeat: !!options.repeat, id: ++next };
  const sample = (params: Record<string, unknown> = {}) => {
    const values = new Map<string, number[] | Sampler>();
    for (const [key, v] of Object.entries(params)) {
      if (sampler(v)) {
        values.set(key, v);
        continue;
      }
      const row = Array.isArray(v)
        ? v.flat()
        : ArrayBuffer.isView(v) && !(v instanceof DataView)
          ? [...(v as Float32Array)]
          : [typeof v === 'boolean' ? Number(v) : v];
      if (!row.length || !row.every(Number.isFinite)) throw new Error('FX.table expects numbers for ' + key);
      values.set(key, row);
    }
    const fields: string[] = [];
    for (const [name, value] of values) fields.push(name + '=' + (sampler(value) ? value.key : value.join(',')));
    const result: Sampler = {
      table: description,
      key: String(description.id) + '(' + fields.join(';') + ')',
      values,
      get u() {
        return Object.fromEntries([...values].map(([name, value]) => [name, Array.isArray(value) ? value.slice() : value]));
      },
    };
    definitions.add(result);
    return result;
  };
  Object.defineProperty(sample, 'table', {
    get() {
      throw new Error('Call the table with its inputs before passing it to a shader.');
    },
  });
  return sample;
}

const pools = new WeakMap<GL, Map<Description, Entry>>();
interface Entry {
  texture: WebGLTexture;
  target: number;
  key: string;
  cells: number;
  program: WebGLProgram;
}
function program(gl: GL, body: string) {
  const p = gl.createProgram();
  if (!p) throw new Error('FX.table could not allocate a program');
  const source = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler3D;
uniform vec2 R;
uniform float depthLayer_;
out vec4 o;
vec2 uv;
vec3 uvw;
#define main paintLookup_
#line 1
${body}
#undef main
void main(){
  uv=gl_FragCoord.xy/R;
  uvw=vec3(uv,depthLayer_);
  o=vec4(0.);
  paintLookup_();
  o=clamp(o,vec4(-60000.),vec4(60000.));
}`;
  for (const text of [VERTEX_SOURCE, source]) {
    const shader = gl.createShader(text === VERTEX_SOURCE ? gl.VERTEX_SHADER : gl.FRAGMENT_SHADER);
    if (!shader) throw new Error('FX.table could not allocate a shader');
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const error = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      gl.deleteProgram(p);
      throw new Error('FX.table failed to compile. ' + error);
    }
    gl.attachShader(p, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    const error = gl.getProgramInfoLog(p);
    gl.deleteProgram(p);
    throw new Error('FX.table failed to link. ' + error);
  }
  return p;
}

function allocate(gl: GL, d: Description): Entry {
  const [w = 1, h = 1, depth] = d.size;
  const texture = gl.createTexture();
  if (!texture) throw new Error('FX.table could not allocate a texture');
  const target = depth ? gl.TEXTURE_3D : gl.TEXTURE_2D;
  gl.bindTexture(target, texture);
  const format = gl.getExtension('EXT_color_buffer_float')
    ? gl.getExtension('OES_texture_float_linear')
      ? gl.RGBA32F
      : gl.RGBA16F
    : gl.RGBA8;
  if (depth) gl.texStorage3D(target, 1, format, w, h, depth);
  else gl.texStorage2D(target, 1, format, w, h);
  for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, ...(depth ? [gl.TEXTURE_WRAP_R] : [])])
    gl.texParameteri(target, key, d.repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
  for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(target, key, gl.LINEAR);
  return { texture, target, key: '', cells: Math.max(262144, w * h * (depth ?? 1)), program: program(gl, d.source) };
}
function load(gl: GL, item: Sampler, pinned: Map<Description, string>, path: Set<Description>): Entry {
  const d = item.table;
  if (path.has(d)) throw new Error('FX.table cannot read its own result');
  if (pinned.has(d) && pinned.get(d) !== item.key) throw new Error('Use two FX.table objects for two values in the same shader');
  pinned.set(d, item.key);
  let entries = pools.get(gl);
  if (!entries) {
    entries = new Map();
    pools.set(gl, entries);
    gl.canvas.addEventListener('webglcontextlost', () => pools.delete(gl), { once: true });
  }
  const old = entries.get(d);
  if (old && old.key === item.key) {
    entries.delete(d);
    entries.set(d, old);
    return old;
  }
  path.add(d);
  const nested = new Map<string, Entry>();
  for (const [name, row] of item.values) if (sampler(row)) nested.set(name, load(gl, row, pinned, path));
  path.delete(d);
  const current = old ?? allocate(gl, d);
  entries.set(d, current);
  let cells = [...entries.values()].reduce((sum, p) => sum + p.cells, 0);
  for (const [key, entry] of entries) {
    if (cells <= 8388608) break;
    if (pinned.has(key)) continue;
    entries.delete(key);
    gl.deleteTexture(entry.texture);
    gl.deleteProgram(entry.program);
    cells -= entry.cells;
  }
  if (cells > 16777216) throw new Error('Reduce the number or size of shader tables');
  const [w = 1, h = 1, depth] = d.size;
  const p = current.program;
  gl.useProgram(p);
  gl.uniform2f(gl.getUniformLocation(p, 'R'), w, h);
  link(gl, p, nested);
  for (let i = 0; i < Number(gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS)); i++) {
    const info = gl.getActiveUniform(p, i);
    if (!info) continue;
    const name = info.name.replace(/\[0\]$/, '');
    if (name === FIELD_TEXTURE || name === 'R' || name === 'depthLayer_' || nested.has(name)) continue;
    const at = gl.getUniformLocation(p, info.name);
    if (!at) continue;
    const v = item.values.get(name),
      shape = shapeOf(info.type);
    if (!v || sampler(v)) throw new Error(`Missing a value for ${name} in FX.table`);
    sendUniform(gl, { at, shape }, uniformNumbers(name, v, shape, info.size));
  }
  const fbo = gl.createFramebuffer();
  if (!fbo) throw new Error('Could not allocate a frame for FX.table');
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.viewport(0, 0, w, h);
  const z = gl.getUniformLocation(p, 'depthLayer_');
  try {
    for (let i = 0; i < (depth ?? 1); i++) {
      if (depth) gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, current.texture, 0, i);
      else gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, current.target, current.texture, 0);
      if (!i && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
        throw new Error('FX.table is too large for this device');
      gl.uniform1f(z, (i + 0.5) / (depth ?? 1));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    current.key = item.key;
  } finally {
    gl.deleteFramebuffer(fbo);
  }
  return current;
}
function link(gl: GL, p: WebGLProgram, entries: Map<string, Entry>) {
  let unit = 8;
  for (const [name, entry] of entries) {
    const at = gl.getUniformLocation(p, name);
    if (!at) continue;
    if (unit >= gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS)) throw new Error('Too many shader tables');
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(entry.target, entry.texture);
    gl.uniform1i(at, unit++);
  }
  bindField(gl, p, unit);
}

export function tables(gl: GL, p: WebGLProgram, inputs: Record<string, unknown> = {}) {
  const items = Object.entries(inputs).filter((entry): entry is [string, Sampler] => sampler(entry[1]));
  if (gl.isContextLost()) return;
  if (items.length === 0) {
    const previous: number = gl.getParameter(gl.ACTIVE_TEXTURE);
    try {
      bindField(gl, p, 8);
    } finally {
      gl.activeTexture(previous);
    }
    return;
  }
  const viewport: Int32Array = gl.getParameter(gl.VIEWPORT);
  const read: WebGLFramebuffer | null = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
  const draw: WebGLFramebuffer | null = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
  const unit: number = gl.getParameter(gl.ACTIVE_TEXTURE);
  const mask: boolean[] = gl.getParameter(gl.COLOR_WRITEMASK);
  const flags = [gl.BLEND, gl.CULL_FACE, gl.DEPTH_TEST, gl.RASTERIZER_DISCARD, gl.SCISSOR_TEST, gl.STENCIL_TEST].filter((f) =>
    gl.isEnabled(f),
  );
  const pinned = new Map<Description, string>();
  const results = new Map<string, Entry>();
  try {
    gl.activeTexture(gl.TEXTURE0 + 8);
    for (const flag of flags) gl.disable(flag);
    gl.colorMask(true, true, true, true);
    for (const [name, row] of items) results.set(name, load(gl, row, pinned, new Set()));
  } finally {
    gl.viewport(viewport[0] ?? 0, viewport[1] ?? 0, viewport[2] ?? 1, viewport[3] ?? 1);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
    gl.useProgram(p);
    gl.colorMask(!!mask[0], !!mask[1], !!mask[2], !!mask[3]);
    for (const flag of flags) gl.enable(flag);
    gl.activeTexture(unit);
  }
  try {
    link(gl, p, results);
  } finally {
    gl.activeTexture(unit);
  }
}
