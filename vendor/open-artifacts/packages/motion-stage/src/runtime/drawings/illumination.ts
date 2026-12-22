import { add, clamp, dot, len, mix, mul, num, rad, sub, v, type V } from '../figures/space.ts';
import { readColor } from '../fx/css-color.ts';
import { toHex } from '../fx/color.ts';
import type { Floor } from './floor.ts';
import { CameraFloor } from './perspective.ts';

export interface Lamp {
  x: number;
  y: number;
  z: number;
  color?: string;
  power?: number;
  reach?: number;
  room?: string;
  glow?: number;
}
interface Daylight {
  ambient: string;
  amb: number;
  sun: number;
  color: string;
  soft: number;
  az: number;
  el: number;
  lamps: Lamp[];
}
interface Fog {
  half: number;
  most: number;
  air: string;
}

export function rgb(color: string) {
  const [r, g, b] = readColor(color);
  return v(r, g, b);
}
function blend(a: string, b: string, weight: number) {
  const [r, g, blue] = rgb(a),
    other = rgb(b);
  return toHex(v(mix(r, other[0], weight), mix(g, other[1], weight), mix(blue, other[2], weight)));
}

export class DistanceColor {
  private options: Fog;
  private floors = new Set<CameraFloor>();
  constructor(values: Partial<Fog> = {}) {
    this.options = { air: '#dfe6ee', most: 0.92, half: 90, ...values };
  }
  set(values: Partial<Fog>) {
    Object.assign(this.options, values);
    for (const floor of this.floors) floor.relight();
    return this;
  }
  on(floor: Floor) {
    if (!(floor instanceof CameraFloor)) return this;
    this.floors.add(floor);
    floor.atmosphere = this;
    floor.relight();
    return this;
  }
  get() {
    return this.options;
  }
  haze(distance: number) {
    const { half, most } = this.options;
    return half ? Math.min(most, 1 - 2 ** (-Math.max(0, distance) / half)) : 0;
  }
  tint(color: string, distance: number) {
    return blend(color, this.options.air, this.haze(distance));
  }
  fade(node: HTMLElement | SVGElement, distance: number) {
    node.style.opacity = (1 - this.haze(distance)).toFixed(3);
    return this;
  }
}

function lampAt(lamp: Lamp): V {
  return v(lamp.x, lamp.y, lamp.z);
}
const lampHue = (lamp: Lamp) => lamp.color || '#ffcf8a';
export class Lighting {
  private options: Daylight;
  private floors = new Set<CameraFloor>();
  constructor(values: Partial<Daylight> = {}) {
    this.options = { color: '#fff2dc', ambient: '#aab6d0', sun: 1, amb: 0.55, el: 35, az: -70, soft: 0.5, lamps: [], ...values };
  }
  get() {
    return this.options;
  }
  set(values: Partial<Daylight>) {
    Object.assign(this.options, values);
    for (const floor of this.floors) floor.relight();
    return this;
  }
  on(floor: Floor) {
    if (!(floor instanceof CameraFloor)) return this;
    this.floors.add(floor);
    floor.lighting = this;
    floor.relight();
    return this;
  }
  dir(): V {
    const direction = this.options.az * rad;
    const elevation = this.options.el * rad;
    const h = Math.cos(elevation);
    return v(h * Math.sin(direction), Math.sin(elevation), h * Math.cos(direction));
  }
  strength() {
    return this.options.sun * clamp(this.dir()[1] / 0.06);
  }
  cast(): [number, number] {
    const [x, y, z] = this.dir();
    const ratio = -1 / Math.max(y, 0.12);
    return [ratio * x, ratio * z];
  }
  lit(color: string, normal: V, point?: V, inside = false) {
    const { ambient, amb, color: direct, lamps } = this.options;
    let light = mul(rgb(ambient), amb);
    if (!inside) light = add(light, mul(rgb(direct), this.strength() * Math.max(0, dot(normal, this.dir()))));
    if (point)
      for (const item of lamps) {
        const delta = sub(lampAt(item), point);
        const distance = len(delta) || 1;
        const ramp = 1 + (distance / (item.reach || 6)) ** 2;
        const incidence = Math.max(0.15, dot(normal, delta) / distance);
        light = add(light, mul(rgb(lampHue(item)), ((item.power ?? 1) * incidence) / ramp));
      }
    const [r, g, b] = rgb(color);
    return toHex([r * light[0], g * light[1], b * light[2]]);
  }
  near(x: number, z: number) {
    let closest: Lamp | null = null;
    let gap = Infinity;
    for (const item of this.options.lamps) {
      const d = Math.hypot(item.x - x, item.z - z);
      if (item.power !== 0 && d < gap) {
        gap = d;
        closest = item;
      }
    }
    return closest && gap < 2 * (closest.reach || 6) ? closest : null;
  }
  across(floor: CameraFloor, x: number, z: number, height: number) {
    const lamp = this.strength() < 0.2 ? this.near(x, z) : null;
    const sunlight = this.dir();
    const center = v(x, 0.5 * height, z);
    const p = floor.p(...center),
      q = floor.p(...(lamp ? lampAt(lamp) : add(center, mul(sunlight, 2))));
    const dx = q && p ? q[0] - p[0] : sunlight[0],
      dy = q && p ? q[1] - p[1] : -sunlight[1];
    const scale = Math.hypot(dx, dy) || 1;
    const { amb, sun, ambient, color } = this.options;
    const day = sun ? this.strength() / sun : 1;
    const cool = toHex(mul(rgb(ambient), mix(amb, 1, day)));
    return {
      ux: dx / scale,
      uy: dy / scale,
      cool,
      warm: lamp ? lampHue(lamp) : blend(cool, color, day),
      base: Math.max(0, 1 - amb - 0.55 * this.strength()),
    };
  }
  bodyShadow(floor: CameraFloor, x: number, z: number, height: number, width: number) {
    const brightness = this.strength();
    const lamp = brightness < 0.2 ? this.near(x, z) : null;
    const [a, b] = this.cast();
    let dx = height * a,
      dz = height * b;
    if (lamp) {
      const scale = Math.min(height / Math.max(0.4, lamp.y - height), 4 / (Math.hypot(x - lamp.x, z - lamp.z) || 1));
      dx = (x - lamp.x) * scale;
      dz = (z - lamp.z) * scale;
    }
    const k = width / (Math.hypot(dx, dz) || 1);
    const rim = (along: number, side: number, atEnd: boolean) => [
      x + (atEnd ? dx : 0) + k * (along * dx - side * dz),
      z + (atEnd ? dz : 0) + k * (along * dz + side * dx),
    ];
    const d = floor.path([
      rim(0, 1, false),
      rim(0, 0.55, true),
      rim(0.55, 0, true),
      rim(0, -0.55, true),
      rim(0, -1, false),
      rim(-0.6, 0, false),
    ]);
    const opacity = lamp ? 0.42 * clamp(num(lamp.power, 1)) : 0.5 * clamp(brightness);
    return { d, strength: opacity * (1 - 0.45 * this.options.soft) };
  }
}
export const light = (options?: Partial<Daylight>) => new Lighting(options);
export const depth = (options?: Partial<Fog>) => new DistanceColor(options);
