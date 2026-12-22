/**
 * The GPU programs of the presence effects. Each draws into one region of the shared canvas, given in pixels by
 * `uAt` (its lower left corner) and `uRes` (its size); coordinates below are in CSS pixels of the box, y down.
 */

/** How long the light front takes to cross a box when the agent's change lands, in seconds. */
export const REVEAL_S = 1.2;
/** How far (CSS px) a reveal is drawn outside its box, for the halo. */
export const REVEAL_EDGE_PX = 7;
/** How often the light ring leaves the corner while the agent works on a box, in seconds. */
export const WORKING_RING_S = 1.6;

export const FULL_TRIANGLE = `#version 300 es
void main(){
  vec2 corner = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(corner, 0.0, 1.0);
}`;

const COMMON = `#version 300 es
precision highp float;
out vec4 outColor;
uniform vec2 uAt, uRes, uSize;
uniform vec3 uInk;
uniform float uDark;
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float valueNoise(vec2 p) {
  vec2 cell = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(cell), b = hash21(cell + vec2(1.0, 0.0));
  float c = hash21(cell + vec2(0.0, 1.0)), d = hash21(cell + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float ease(float x) {
  x = clamp(x, 0.0, 1.0);
  return x * x * (3.0 - 2.0 * x);
}
float pulse(float x) { return exp(-x * x); }
float roundedBox(vec2 p, vec2 size, float radius) {
  vec2 q = abs(p - size * 0.5) - size * 0.5 + radius;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
}
vec2 regionPoint() {
  vec2 local = gl_FragCoord.xy - uAt;
  return vec2(local.x, uRes.y - local.y) / uRes;
}
`;

/**
 * The working light and the landing reveal of one box. Before a change lands: an outline, a halo outside it and a
 * ring of light that leaves a corner above and left of the box every few seconds. When it lands (`uLand` >= 0): a
 * soft front spreads from that corner, showing `uTo` where `uFrom` was, with a bright edge, a few glints, a slight
 * bend of the picture near the front and faint dots behind it.
 */
export const REVEAL_SHADER = `${COMMON}
uniform sampler2D uFrom, uTo;
uniform float uRadius, uTime, uLand, uOn, uLine, uLit, uCover, uAhead, uPlain, uEdge;
const float REVEAL = ${REVEAL_S.toFixed(2)};
const float RING = ${WORKING_RING_S.toFixed(2)};
vec3 picture(sampler2D image, vec2 p) {
  return textureLod(image, clamp(p / uSize, 0.0, 1.0), 0.0).rgb;
}
void main() {
  vec2 p = regionPoint() * (uSize + 2.0 * uEdge) - uEdge;
  float side = min(uSize.x, uSize.y);
  float edge = roundedBox(p, uSize, uRadius);
  float inside = 1.0 - ease((edge + 1.0) * 0.5);

  vec2 corner = -vec2(0.25, 0.35) * side;
  vec2 away = p - corner;
  float dist = length(away);
  float start = length(corner);
  float soft = 100.0 + 0.5 * side;
  float finish = length(uSize - corner) + 40.0 + soft;
  float band = (90.0 + 0.3 * side) * 0.45;
  float wobble = (valueNoise(p / 150.0 + uTime) - 0.5) * 16.0;

  float landed = step(0.0, uLand);
  float done = clamp(uLand / REVEAL, 0.0, 1.0);
  float moving = landed * (1.0 - ease((done - 0.8) / 0.2));
  float front = mix(start - 60.0, finish, ease(done));
  float ahead = dist - front - wobble;

  float speck = hash21(floor(p / 0.7) + floor(uTime * 30.0) * 17.0) - 0.5;
  float reach = clamp(-ahead / soft, 0.0, 1.0);
  float shown = done >= 1.0 ? 1.0 : landed * clamp(ease(reach) + speck * 0.24 * reach * (1.0 - reach), 0.0, 1.0);

  float lean = min(ahead, 0.0) / (1.6 * band);
  float bend = lean * exp(-lean * lean) * 2.2 * moving * min(0.01 * band * 2.2, 2.5) * ease(-edge / 18.0);
  vec2 q = p - away / max(dist, 0.001) * bend;

  float rim = pulse((ahead + band * 0.35) / band) * moving;
  float cycle = fract(uOn / RING);
  float ringAt = mix(start - band * 2.0, finish, ease(cycle));
  float ring = pulse((dist - ringAt - wobble) / band) * uLit * (1.0 - landed * ease((uLand - 0.2) / 0.4))
    * ease(cycle / 0.08) * (1.0 - ease((cycle - 0.9) / 0.1));
  vec2 spot = floor(p / 6.0);
  vec2 inCell = fract(p / 6.0) - 0.5;
  float twinkle = (1.0 - ease((length(inCell) - 0.06) / 0.12)) * step(0.982, hash21(spot + 11.0))
    * (0.5 + 0.5 * sin(uTime * 9.0 + hash21(spot + 21.0) * 40.0))
    * pulse((ahead + band * 0.35 - (hash21(spot + 3.0) - 0.5) * band * 1.6) / (band * 0.6)) * moving;

  vec3 glow = mix(mix(uInk, vec3(1.0), uDark > 0.5 ? 0.72 : 0.45), vec3(1.0), clamp(twinkle * 1.5, 0.0, 1.0));
  float glowA = clamp(rim * (uDark > 0.5 ? 0.11 : 0.16) + ring * (uDark > 0.5 ? 0.06 : 0.08) + twinkle * (uDark > 0.5 ? 0.4 : 0.35), 0.0, 1.0)
    * (1.0 - uPlain);

  vec4 color = vec4(0.0);
  if (uCover > 0.0) {
    vec3 was = picture(uFrom, q);
    vec3 now = picture(uTo, q);
    vec3 base = mix(was, now, shown);
    mat2 turn = mat2(0.7071, -0.7071, 0.7071, 0.7071);
    vec2 grid = turn * gl_FragCoord.xy;
    vec2 dotAt = (floor(grid / 4.0) + 0.5) * 4.0;
    float light = dot(now, vec3(0.299, 0.587, 0.114));
    float dotR = 2.2 * sqrt(clamp(((uDark > 0.5 ? light : 1.0 - light) - 0.06) * 1.15, 0.0, 1.0));
    float dots = (1.0 - ease((length(grid - dotAt) - dotR + 0.6) / 1.2)) * 0.9;
    vec3 printed = mix(base, mix(uInk, vec3(1.0), 0.25), dots);
    base = mix(base, printed, ease(pulse((ahead + soft * 0.45) / (soft * 0.5)) * moving * 1.2) * mix(0.15, 1.0, ease(length(now - was) * 5.0)) * 0.08);
    base = uDark > 0.5 ? base + glow * glowA * 0.85 : mix(base, glow, glowA);
    float dither = (hash21(gl_FragCoord.xy + 13.0) - 0.5) / 255.0;
    color = vec4(clamp(base + dither, 0.0, 1.0), 1.0) * uCover * inside;
  }
  float over = glowA * (uDark > 0.5 ? 0.85 : 1.0) * inside * (1.0 - uCover);
  color = mix(color, vec4(glow, 1.0), over);

  float outline = (1.0 - ease((abs(edge + 0.5) - 0.5) / 0.7)) * mix(0.4, 0.14, uAhead) * uLine;
  float halo = (edge > 0.0 ? 1.0 - ease((edge - 4.5) / 0.8) : 0.0) * (uDark > 0.5 ? 0.22 : 0.14) * uLit * uLine;
  vec3 lineInk = mix(uInk, vec3(uDark), uAhead);
  outColor = mix(color, vec4(lineInk, 1.0), clamp(outline + halo, 0.0, 1.0) * (1.0 - uPlain));
}`;

/**
 * Where a picture is still to come: slow warm waves under a fine grain, flowing as `uTime` runs. Drawn faint, it
 * reads as a surface being worked on.
 */
export const GRAINS_SHADER = `${COMMON}
uniform float uTime, uSeed;
void main() {
  vec2 p = regionPoint() * uSize;
  vec2 q = p + 100.0 * vec2(
    sin(p.y / 240.0 + uTime * 0.4 + uSeed) + 0.5 * sin(p.x / 170.0 - uTime * 0.3),
    sin(p.x / 260.0 - uTime * 0.35) + 0.6 * sin(p.y / 160.0 + uTime * 0.25 + uSeed));
  q += 240.0 * (vec2(valueNoise(p / 500.0 + uTime * 0.05 + uSeed), valueNoise(p / 500.0 + 9.0 - uTime * 0.04)) - 0.5);
  float wave = 0.5 + 0.4 * sin(6.2832 * ((q.x * 0.6 + q.y) / 600.0 - uTime * 0.1)) + 0.1 * sin(q.x / 110.0 - q.y / 200.0 + uTime * 0.5);
  vec2 cell = gl_FragCoord.xy - uAt;
  float grain = (hash21(cell) + hash21(cell + 71.0) - 1.0) * 0.45;
  float w = clamp(wave + grain * 0.45 * (0.5 + 2.0 * wave * (1.0 - wave)), 0.0, 1.0);
  float fill = mix(0.06, 0.19, pow(w, 1.4)) * max(0.0, 1.0 + 0.75 * (hash21(cell + 211.0) - 0.5)) * 1.5 * (1.0 - 0.2 * uDark);
  fill *= ease(uTime * 1.27 - 0.2 * wave);
  vec3 pale = mix(uInk, vec3(1.0), uDark > 0.5 ? 0.55 : 0.72);
  vec3 deep = mix(uInk, vec3(1.0), uDark > 0.5 ? 0.3 : 0.38);
  outColor = vec4(mix(pale, deep, ease(w * 1.1)), 1.0) * fill;
}`;
