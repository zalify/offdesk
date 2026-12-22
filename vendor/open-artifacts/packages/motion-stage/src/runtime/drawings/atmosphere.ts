import { add, clamp, len, mix, mul, num, sub, tau, v, type V } from '../figures/space.ts';
import { toHex } from '../fx/color.ts';
import type { CameraFloor } from './perspective.ts';
import { rgb, type Lighting } from './illumination.ts';
import { svg } from './paths.ts';
import { Wind, countOf, fract, type Puff, type AirSettings } from './wind.ts';

type Light = Lighting | null;
type XY = [number, number];
interface Precipitation {
  n?: number;
  high?: number;
  speed?: number;
  far?: number;
  color?: string;
  lit?: string;
  seconds?: number;
  splash?: number;
  onGround?: (x: number, z: number) => boolean;
}
interface Foliage {
  n?: number;
  x?: number;
  z?: number;
  spread?: number;
  high?: number;
  speed?: number;
  rest?: number;
  colors?: string[];
}
interface CloudOptions {
  bands?: number;
  color?: string;
  lit?: number;
  carry?: number;
  opacity?: number;
}
const passes = new WeakMap<SVGElement, { time: number; drawn: Set<string> }>();
function start(group: SVGElement, time: number, kind: string, g: CameraFloor) {
  if (!g?.camera) {
    console.warn('kit.air.' + kind + ' needs a camera. Set view on the ground.');
    return false;
  }
  let previous = passes.get(group);
  if (!previous || previous.time !== time || previous.drawn.has(kind)) {
    group.replaceChildren();
    previous = { time, drawn: new Set() };
    passes.set(group, previous);
  }
  previous.drawn.add(kind);
  return true;
}
function visibleCircle(camera: CameraFloor, point: V, size: number) {
  const [x, y, z] = point;
  const axis = camera.p(x, y, z);
  if (!axis) return null;
  const rim = camera.p(x, y + size, z);
  if (!rim) return null;
  const distance = Math.hypot(...rim.map((n, i) => n - axis[i]));
  return distance >= 0.5 ? { loc: axis, r: distance } : null;
}
const xy = ([x, y]: XY) => x.toFixed(1) + ' ' + y.toFixed(1);
const buckets = (count: number) => Array.from({ length: count }, () => [] as string[]);
function plot(parent: SVGElement, commands: string[], color: string, alpha = 1, weight = 0, round = true) {
  const d = commands.join('');
  if (!d) return;
  const el = svg('path', parent);
  el.setAttribute('d', d);
  el.setAttribute('fill', weight ? 'none' : color);
  if (weight) {
    el.setAttribute('stroke', color);
    el.setAttribute('stroke-width', String(weight));
    if (round) el.setAttribute('stroke-linecap', 'round');
  }
  if (alpha !== 1) el.setAttribute(weight ? 'stroke-opacity' : 'fill-opacity', String(alpha));
}

function repeat(x: number, center: number, size: number) {
  const out = x - center;
  return center + out - size * Math.floor(0.5 + out / size);
}
function brighter(light: Light, position: V, threshold: number) {
  return (
    light?.get().lamps.some((lamp) => {
      const d = len(sub(v(lamp.x, lamp.y, lamp.z), position));
      return (lamp.power ?? 1) * clamp(1 - d / (lamp.reach || 6)) > threshold;
    }) ?? false
  );
}
function sunAngle(light: Light, ground: CameraFloor) {
  if (!light) return 0;
  const [x, y, z] = light.dir();
  const view = ground.fwd();
  return Math.max(0, x * view[0] + z * view[2]) * Math.max(0, 1 - y * 2.2) * clamp(y / 0.06) * clamp(light.get().sun);
}
function blend(a: string, b: string, k: number) {
  const low = rgb(a),
    high = rgb(b);
  return toHex(add(mul(low, 1 - k), mul(high, k)));
}
class Atmosphere extends Wind {
  private flake(center: XY, size: number, pattern: number) {
    const count = size < 3 ? 5 : 8;
    const ring = Array.from({ length: count }, (_, i) => {
      const r = size * (1 + this.scatter(pattern, i + 20, 0.36)),
        angle = (tau * i) / count;
      return [center[0] + r * Math.cos(angle), center[1] + r * Math.sin(angle)] as XY;
    });
    const span = (p: XY, q: XY) => xy([mix(p[0], q[0], 0.5), mix(p[1], q[1], 0.5)]);
    return 'M' + span(ring[count - 1], ring[0]) + ring.map((p, i) => 'Q' + xy(p) + ' ' + span(p, ring[(i + 1) % count])).join('') + 'Z';
  }

  private field(
    g: CameraFloor,
    t: number,
    n: number,
    far: number,
    high: number,
    speed: number,
    snow: boolean,
    each: (index: number, point: V, screen: XY, d: number) => void,
  ) {
    if (!(far > 0 && high > 0 && speed > 0)) return;
    const lens = g.get(),
      look = g.fwd();
    const origin = add(v(lens.x, lens.y, lens.z), mul(look, lens.ortho ? 0 : 0.5 * far));
    const cycle = high / speed;
    for (let i = 0; i < countOf(n); i++) {
      const span = snow ? cycle * (1 + this.scatter(i, 9, 0.4)) : cycle;
      const frame = t / span + this.sample(i, 1);
      const id = i + Math.floor(frame) * (snow ? 911 : 977);
      const [wind, side] = this.drift(t - fract(frame) * cycle, t);
      const gust = snow ? 0.8 : 1;
      const swing = snow ? 0.35 * Math.sin(i + t * (0.9 + this.sample(i, 4))) : 0;
      const world = v(
        repeat(far * this.sample(id, 2) + gust * wind + swing, origin[0], far),
        high * (1 - fract(frame)),
        repeat(far * this.sample(id, 3) + gust * side, origin[2], far),
      );
      const projected = g.p(...world);
      if (projected) each(id, world, projected, g.depth(...world));
    }
  }
  rain(parent: SVGElement, g: CameraFloor, light: Light, t: number, options: Precipitation = {}) {
    if (!start(parent, t, 'rain', g)) return;
    const {
      n = 900,
      far = 46,
      high = 13,
      speed = 9 * Math.sqrt(this.settings.gravity),
      color = '#c7d3e0',
      lit = '#ffe2b0',
      splash = 0.35,
      seconds = 0.03,
    } = options;
    const strokes = buckets(6);
    const [vx, vz] = this.wind(t);
    const velocity = v(-vx, speed, -vz);
    this.field(g, t, n, far, high, speed, false, (id, world, at, depth) => {
      if (depth > far * 1.2) return;
      const travel = seconds * (0.8 + this.sample(id, 4) / 2);
      const tail = g.p(...add(world, mul(velocity, travel)));
      if (!tail) return;
      const band = depth < 7 ? 0 : depth < 18 ? 1 : 2;
      strokes[2 * band + Number(brighter(light, world, 0.12))].push('M' + xy(at) + 'L' + xy(tail));
    });
    strokes.forEach((lines, i) => {
      const a = Math.floor(i / 2);
      const opacity = [0.5, 0.42, 0.34][a] + (i % 2 ? 0.36 : 0);
      plot(parent, lines, i % 2 ? lit : color, opacity, [1.9, 1.1, 0.6][a] * (i % 2 ? 1.1 : 1));
    });
    const total = Math.round(countOf(n) * clamp(splash, 0, 2));
    const radius = Math.min(far, 16);
    if (!total || !(radius > 0)) return;
    const camera = g.get(),
      look = g.fwd();
    const rings = buckets(3);
    for (let i = 0; i < total; i++) {
      const frame = t / 0.3 + this.sample(i, 6);
      const id = i + 613 * Math.floor(frame),
        u = fract(frame);
      const x = repeat(radius * this.sample(id, 7), camera.x + look[0] * 7, radius);
      const z = repeat(radius * this.sample(id, 8), camera.z + look[2] * 7, radius);
      if (options.onGround && !options.onGround(x, z)) continue;
      const r = 0.03 + u * 0.17;
      const points = Array.from({ length: 8 }, (_, j) => [x + r * Math.cos((j * tau) / 8), z + r * Math.sin((j * tau) / 8)]);
      rings[Number(u >= 0.33) + Number(u >= 0.66)].push(g.path(points));
    }
    rings.forEach((lines, i) => plot(parent, lines, color, [0.42, 0.26, 0.12][i], 0.9, false));
  }
  snow(parent: SVGElement, g: CameraFloor, light: Light, t: number, options: Precipitation = {}) {
    if (!start(parent, t, 'snow', g)) return;
    const { n = 2600, far = 34, high = 9, speed = 1.1, color = '#f3f6fb', lit = '#ffe6bd' } = options;
    const shapes = buckets(6);
    const scale = (g.get().lens * 640) / 36;
    this.field(g, t, n, far, high, speed, true, (id, point, center, distance) => {
      const radius = clamp((scale * (0.02 + 0.016 * this.sample(id, 5))) / Math.max(distance, 0.8), 0.7, 4.5);
      const hot = brighter(light, point, 0.15);
      if (radius < 1.6) shapes[hot ? 5 : 4].push('M' + xy(center) + 'h.1');
      else shapes[hot ? 3 : distance < 8 ? 0 : distance < 20 ? 1 : 2].push(this.flake(center, radius, id % 50));
    });
    shapes.forEach((commands, i) =>
      plot(parent, commands, i === 3 || i === 5 ? lit : color, [0.95, 0.8, 0.62, 1, 0.7, 1][i], i === 5 ? 2.2 : i === 4 ? 2 : 0),
    );
  }
  leaves(parent: SVGElement, g: CameraFloor, light: Light, t: number, options: Foliage = {}) {
    if (!start(parent, t, 'leaves', g)) return;
    const { n = 60, x = 0, z = 12, spread = 9, high = 6, speed = 1.1, rest = 4, colors = ['#c9772e', '#d9a13a', '#a8552c'] } = options;
    if (!colors.length || !(speed > 0 && high > 0)) return;
    const airTime = high / speed,
      cycle = airTime + Math.max(0, rest);
    const groups = buckets(colors.length);
    for (let i = 0; i < countOf(n); i++) {
      const tick = t / cycle + this.sample(i, 1);
      const key = i + 733 * Math.floor(tick);
      const age = fract(tick) * cycle;
      const flight = Math.min(age, airTime);
      const [drift, cross] = this.drift(t - age, t - age + flight);
      const level = Math.max(0.02, high * (0.55 + 0.45 * this.sample(key, 5)) - speed * flight);
      const center = v(
        x + this.scatter(key, 3, spread) + 0.8 * drift + 0.6 * Math.sin(2.1 * flight + i),
        level,
        z + this.scatter(key, 4, spread) + 0.8 * cross,
      );
      const seed = this.sample(key, 6);
      const turn = level === 0.02 ? 6 * seed : t * (2.4 + 2 * seed) + i;
      const radius = 0.055 + 0.03 * this.sample(key, 2);
      const a = mul(v(Math.cos(turn), level === 0.02 ? 0 : 0.8 * Math.sin(t * 3.1 + i), Math.sin(turn)), radius);
      const b = mul(v(-0.42 * Math.sin(turn), 0.12, 0.42 * Math.cos(turn)), radius);
      groups[i % groups.length].push(g.path([sub(center, a), add(center, b), add(center, a), sub(center, b)]));
    }
    groups.forEach((paths, i) => plot(parent, paths, light ? light.lit(colors[i], v(0, 1)) : colors[i]));
  }
  puffs(parent: SVGElement, g: CameraFloor, light: Light, t: number, particles: readonly Puff[], options: CloudOptions = {}) {
    if (!start(parent, t, 'puffs', g)) return;
    const { lit = 3, carry = 1, color = '#b8b2ab' } = options;
    const n = clamp(Math.floor(num(options.bands, 4)), 1, 8);
    const groups = Array.from({ length: n }, () => buckets(3));
    const sun = light?.dir() ?? v(0.3, 0.8, -0.2);
    particles.forEach((p, i) => {
      if (!(p.life > 0 && p.t <= t && t <= p.t + p.life)) return;
      const { density, size, elapsed, age } = this.travel(t, p);
      if (density < 0.03) return;
      const flow = (p.carry ?? carry) * clamp(age * 1.6);
      const [dx, dz] = this.drift(p.t, t);
      const center = add(v(p.x + flow * dx, p.y, p.z + flow * dz), mul(v(p.vx, p.rise, p.vz), elapsed));
      const circle = visibleCircle(g, center, size);
      if (!circle) return;
      const { loc, r } = circle;
      const id = p.id ?? i;
      const [haze, core, hot] = groups[clamp(Math.floor((1 - density) * n), 0, n - 1)];
      haze.push(this.flake(loc, r * 1.3, id % 90));
      core.push(this.flake(loc, r, (id + 3) % 90));
      if (lit && id % lit === 0) hot.push(this.flake(g.p(...add(center, mul(sun, size * 0.3))) ?? loc, r * 0.82, (id + 7) % 90));
    });
    const back = sunAngle(light, g);
    const tone = (normal: V, amount: number) => (light ? blend(light.lit(color, normal), light.get().color, amount) : color);
    const shadow = tone(v(0, 0, -1), 0.3 * back),
      glow = tone(sun, 0.25 + 0.5 * back);
    for (let i = n - 1; i >= 0; i--) {
      const weight = (options.opacity || 0.8) * (0.7 + 0.5 * back) * (1 - i / n);
      plot(parent, groups[i][0], shadow, Math.min(0.5, 0.32 * weight));
      plot(parent, groups[i][1], shadow, Math.min(0.8, 0.62 * weight));
      plot(parent, groups[i][2], glow, Math.min(0.6, 0.4 * weight));
    }
  }
}
export const air = (options?: Partial<AirSettings>) => new Atmosphere(options);
