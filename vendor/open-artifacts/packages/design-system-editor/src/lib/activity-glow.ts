/**
 * One transparent surface for all the visible rows. Draw only small clipped
 * rectangles around their edges. The static outline stays in the DOM even if
 * the browser cannot provide a rendering context.
 */
const vertex = `#version 300 es
void main() {
  vec2 v = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
  gl_Position = vec4(v, 0., 1.);
}`;

const fragment = `#version 300 es
precision highp float;
uniform vec4 bounds;
uniform float time;
uniform float scale;
out vec4 pixel;
void main() {
  vec2 size = bounds.zw * .5;
  vec2 delta = gl_FragCoord.xy / scale - bounds.xy - size;
  float radius = min(9., min(size.x, size.y));
  vec2 corner = abs(delta) - size + radius;
  float edge = length(max(corner, 0.)) + min(max(corner.x, corner.y), 0.) - radius;
  float phase = dot(delta / max(size, vec2(1.)), vec2(1.7, -.54)) - time * 2.6;
  float sweep = pow(.5 + .5 * cos(phase), 3.);
  float halo = exp(-abs(edge) * .23);
  float border = 1. - smoothstep(.1, 1.4, abs(edge));
  vec3 tint = mix(vec3(.12, .51, .88), vec3(.40, .38, .92), .5 + .5 * sin(phase));
  float alpha = halo * (.04 + .20 * sweep) + border * (.32 + .40 * sweep);
  pixel = vec4(tint * alpha, alpha);
}`;

export interface Indicator {
  follow(rows: readonly HTMLElement[]): void;
  dispose(): void;
}

export function illuminate(canvas: HTMLCanvasElement, main: HTMLElement): Indicator {
  let rows: readonly HTMLElement[] = [];
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, powerPreference: 'low-power' });
  if (!gl) throw new Error('No drawing context');
  const program = gl.createProgram();
  if (!program) throw new Error('No drawing program');
  const shader = (type: number, text: string) => {
    const part = gl.createShader(type);
    if (!part) throw new Error('No shader');
    try {
      gl.shaderSource(part, text);
      gl.compileShader(part);
      if (!gl.getShaderParameter(part, gl.COMPILE_STATUS)) throw new Error('Shader unavailable');
      gl.attachShader(program, part);
    } finally {
      gl.deleteShader(part);
    }
  };
  try {
    shader(gl.VERTEX_SHADER, vertex);
    shader(gl.FRAGMENT_SHADER, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Could not link the drawing program');
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  }
  gl.useProgram(program);
  const box = gl.getUniformLocation(program, 'bounds');
  const phase = gl.getUniformLocation(program, 'time');
  const ratio = gl.getUniformLocation(program, 'scale');
  const start = performance.now();
  let frame = 0;
  let last = -Infinity;
  let dirty = true;
  let visible = false;

  const draw = (now: number): void => {
    frame = 0;
    if (document.hidden || gl.isContextLost()) return;
    if (!dirty && now - last < 32) { frame = requestAnimationFrame(draw); return; }
    last = now;
    const port = main.getBoundingClientRect();
    const scale = Math.min(devicePixelRatio, 1.5, 1800 / Math.max(port.width, port.height, 1));
    const width = Math.round(port.width * scale);
    const height = Math.round(port.height * scale);
    if (!width || !height) return;
    if (dirty || width !== canvas.width || height !== canvas.height) {
      dirty = false;
      canvas.width = width;
      canvas.height = height;
      Object.assign(canvas.style, { left: `${port.left}px`, top: `${port.top}px`, width: `${port.width}px`, height: `${port.height}px` });
      gl.viewport(0, 0, width, height);
      gl.uniform1f(ratio, scale);
    }
    gl.disable(gl.SCISSOR_TEST);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.SCISSOR_TEST);
    gl.uniform1f(phase, (now - start) / 1000);
    visible = false;
    for (const row of rows) {
      const rect = row.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.bottom < port.top || rect.top > port.bottom) continue;
      visible = true;
      const x = rect.left - port.left;
      const y = port.bottom - rect.bottom;
      gl.scissor(Math.floor((x - 16) * scale), Math.floor((y - 16) * scale), Math.ceil((rect.width + 32) * scale), Math.ceil((rect.height + 32) * scale));
      gl.uniform4f(box, x, y, rect.width, rect.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    if (visible) frame = requestAnimationFrame(draw);
  };
  const resume = () => { if (!frame && !document.hidden) frame = requestAnimationFrame(draw); };
  const resize = new ResizeObserver(() => { dirty = true; resume(); });
  resize.observe(main);
  document.addEventListener('scroll', resume, true);
  document.addEventListener('visibilitychange', resume);
  return {
    follow(next) {
      for (const row of rows) if (!next.includes(row)) resize.unobserve(row);
      for (const row of next) if (!rows.includes(row)) resize.observe(row);
      rows = next;
      resume();
    },
    dispose() {
      cancelAnimationFrame(frame);
      document.removeEventListener('scroll', resume, true);
      document.removeEventListener('visibilitychange', resume);
      resize.disconnect();
      gl.deleteProgram(program);
    },
  };
}
