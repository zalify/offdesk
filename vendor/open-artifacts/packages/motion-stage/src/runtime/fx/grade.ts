import type { GlPainter } from './gl.ts';
import type { UniformValue } from './glsl.ts';
import type { Frame } from './paint.ts';

/** A frame owns a snapshot, even if the caller reuses the same options object. */
export function readGrade(options: unknown) {
  if (!options || typeof options !== 'object') return null;
  const read = (field: string, min = -1, max = 1) => Math.max(min, Math.min(max, Number(Reflect.get(options, field)) || 0));
  const value = {
    exposure: read('exposure', -2, 2),
    warmth: read('warmth'),
    tint: read('tint'),
    contrast: read('contrast'),
    saturation: read('saturation'),
    fade: read('fade', 0),
    vignette: read('vignette', 0),
    grain: read('grain', 0),
  };
  return Object.values(value).some(Boolean) ? value : null;
}
export type Grade = NonNullable<ReturnType<typeof readGrade>>;

const source = `
uniform sampler2D plate;
uniform vec3 balance;
uniform float gain;
uniform float contrast;
uniform float saturation;
uniform float corners;
uniform float fade;
uniform float grain;
uniform float tick;

float fleck(vec2 position, float salt) {
  uvec3 p = uvec3(position, tick + salt);
  uint n = p.x * 747796405u + p.y * 2891336453u + p.z * 277803737u;
  n = ((n >> ((n >> 28u) + 4u)) ^ n) * 277803737u;
  return float((n >> 22u) ^ n) / 4294967296.0;
}

vec3 develop(vec3 encoded) {
  vec3 radiance = pow(encoded, vec3(2.2)) * balance * gain;
  if (gain > 1.0) {
    // Roll off the brightest stops, preserving white at any exposure.
    vec3 normalized = radiance / gain;
    radiance = normalized * (gain + normalized) / (1.0 + normalized * (gain - 1.0));
  }
  float radius = length(2.0 * gl_FragCoord.xy - R) / length(R);
  radiance *= 1.0 - corners * smoothstep(0.25, 1.05, radius);
  return pow(clamp(radiance, 0.0, 1.0), vec3(1.0 / 2.2));
}

void main() {
  vec4 pixel = texture(plate, uv);
  vec3 print = develop(pixel.rgb);
  if (contrast < 0.0) print = mix(print, vec3(0.46), -0.5 * contrast);
  else print = mix(print, smoothstep(0.0, 1.0, print), contrast);
  float level = dot(print, vec3(0.2126, 0.7152, 0.0722));
  print += saturation * (print - level);
  print = mix(print, print * 0.78 + vec3(0.15, 0.145, 0.14), fade);
  if (grain > 0.0) {
    vec2 cell = floor(gl_FragCoord.xy * min(720.0 / R.y, 1.0));
    float noise = fleck(cell, 11.0) - fleck(cell, 37.0);
    print += grain * noise * (1.0 - 2.2 * (level - 0.5) * (level - 0.5));
  }
  o = vec4(pixel.a * clamp(print, 0.0, 1.0), pixel.a);
}
`;

/** One pass over the whole plate, leaving other scene layers and individually selected objects untouched. */
export function gradeFrame(c: CanvasRenderingContext2D, gl: GlPainter, f: Frame, grade: Grade): void {
  const shift = 0.42 * grade.warmth;
  const ends = 1 + 0.12 * grade.tint;
  const mid = 1 - 0.22 * grade.tint;
  const white = 0.2126 * (ends + shift) + 0.7152 * mid + 0.0722 * (ends - shift);
  const input = new Map<string, UniformValue>([
    ['plate', { picture: c.canvas, key: 'frame' }],
    ['balance', [(ends + shift) / white, mid / white, (ends - shift) / white]],
    ['gain', 2 ** grade.exposure],
    ['contrast', grade.contrast],
    ['saturation', grade.saturation],
    ['corners', 0.85 * grade.vignette],
    ['fade', grade.fade],
    ['grain', 0.11 * grade.grain],
    ['tick', Math.floor(f.T * 24) % 97],
  ]);
  const surface = gl.draw(source, f.pw, f.ph, f.W, f.H, input);
  c.save();
  try {
    c.resetTransform();
    c.globalCompositeOperation = 'copy';
    c.drawImage(surface, 0, 0);
  } finally {
    c.restore();
  }
}
