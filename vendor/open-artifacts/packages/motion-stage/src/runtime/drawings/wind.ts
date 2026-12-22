import { clamp, mix, num, tau, type V } from '../figures/space.ts';
type Vector = [number, number];
interface Gust {
  at: number;
  len: number;
  power: number;
}
export interface AirSettings {
  seed: number;
  wind: Vector;
  gravity: number;
  flutter: number;
  gusts: readonly Gust[];
}
export interface Puff {
  t: number;
  x: number;
  y: number;
  z: number;
  id?: number;
  life: number;
  r0: number;
  r1: number;
  slow?: number;
  rise?: number;
  vx?: number;
  vz?: number;
  carry?: number;
  thick?: number;
}
type Source = Partial<Pick<Puff, 'life' | 'r0' | 'r1' | 'slow' | 'rise' | 'carry' | 'thick'>> & {
  every?: number;
  back?: number;
  n?: number;
  speed?: number;
};
interface FlagOptions {
  long?: number;
  n?: number;
  phase?: number;
  wave?: number;
  stiff?: number;
  droop?: number;
}
interface Step {
  x: number;
  z: number;
}
export const fract = (n: number) => n - Math.floor(n);
export const countOf = (n: number) => clamp(Math.ceil(num(n)), 0, 6000);

function emit(t: number, interval: number, span: number, emitOne: (index: number, time: number) => Puff[], from = 0, to = t) {
  const final = Math.floor(Math.min(to, t) / interval);
  const start = Math.max(final - 5999, Math.ceil(Math.max(from, t - span) / interval));
  return Array.from({ length: countOf(final - start + 1) }, (_, i) => emitOne(start + i, (start + i) * interval)).flat();
}

export class Wind {
  protected settings: AirSettings;
  constructor(input: Partial<AirSettings> = {}) {
    this.settings = { gravity: 1, gusts: [], flutter: 0.25, seed: 5, wind: [1.2, 0], ...input };
  }
  set(changes: Partial<AirSettings>) {
    Object.assign(this.settings, changes);
    return this;
  }
  protected sample(id: number, band: number) {
    const phase = 127.1 * id + 311.7 * band + 74.7 * this.settings.seed;
    return fract(43758.5453 * Math.sin(phase));
  }
  protected scatter(id: number, band: number, range: number) {
    return (this.sample(id, band) - 0.5) * range;
  }
  power(t: number) {
    const { flutter, gusts } = this.settings;
    const ripple = flutter * (Math.sin(1.3 * t) + Math.sin(2.9 * t + 1) / 2);
    return gusts.reduce((sum, g) => {
      if (!(g.len > 0 && t > g.at && t < g.at + g.len)) return sum;
      return sum + g.power * Math.sin(Math.PI * ((t - g.at) / g.len)) ** 2;
    }, 1 + ripple);
  }
  private vector(k: number): Vector {
    const [x, z] = this.settings.wind;
    return [x * k, z * k];
  }
  wind(t: number) {
    return this.vector(this.power(t));
  }
  drift(start: number, end: number) {
    const { flutter, gusts } = this.settings;
    const wave = (f: number, phase: number) => (Math.cos(f * start + phase) - Math.cos(f * end + phase)) / f;
    let span = end - start + flutter * (wave(1.3, 0) + 0.5 * wave(2.9, 1));
    for (const gust of gusts) {
      if (gust.len <= 0) continue;
      const a = clamp((start - gust.at) / gust.len),
        b = clamp((end - gust.at) / gust.len);
      span += 0.5 * gust.len * gust.power * (b - a + (Math.sin(a * tau) - Math.sin(b * tau)) / tau);
    }
    return this.vector(span);
  }
  lean(t: number, stiff = 3, phase = 0) {
    const speed = Math.hypot(...this.wind(t - 0.1 * phase));
    const amount = speed / (speed + (stiff || 3));
    return amount + 0.14 * amount * Math.sin((5 + 3 * amount) * t + phase);
  }
  ribbon(x: number, y: number, z: number, time: number, options: FlagOptions = {}) {
    const { long = 1.2, n = 10, phase = 0, wave = 0.16, stiff = 2.5, droop = 1 } = options;
    const points: V[] = [[x, y, z]];
    const size = Math.max(1, countOf(n) - 1);
    const length = long / size;
    const force = this.lean(time, stiff, phase);
    const angle = (force - 1) * 1.45 * droop;
    const bearing = this.vector(1 / (Math.hypot(...this.settings.wind) || 1));
    for (let i = 1; i <= size; i++) {
      const u = i / size;
      const pitch = angle + Math.sin(phase + time * (7 + force * 5) - 6 * u) * wave * (u + 0.3);
      const d = length * Math.cos(pitch);
      x += d * bearing[0];
      y += length * Math.sin(pitch);
      z += d * bearing[1];
      points.push([x, y, z]);
    }
    return points;
  }
  smoke(x: number, y: number, z: number, t: number, o: Source = {}): Puff[] {
    const interval = Math.max(0.02, num(o.every, 0.07)),
      life = num(o.life, 5.5),
      r0 = num(o.r0, 0.12);
    return emit(t, interval, life * 1.2, (id, born) => [
      {
        x: x + this.scatter(id, 11, r0),
        y,
        z: z + this.scatter(id, 13, r0),
        t: born,
        id,
        r0,
        slow: o.slow ?? 0.55,
        thick: o.thick,
        r1: (o.r1 ?? 0.85) * (1 + this.scatter(id, 14, 0.6)),
        rise: (o.rise ?? 1.1) * (1 + this.scatter(id, 15, 0.4)),
        life: life * (1 + this.scatter(id, 12, 0.4)),
      },
    ]);
  }
  dust(where: (t: number) => Step, start: number, end: number, t: number, o: Source = {}): Puff[] {
    const interval = Math.max(0.01, num(o.every, 0.014)),
      life = num(o.life, 0.95);
    return emit(
      t,
      interval,
      life * 1.3,
      (slot, born) => {
        const a = where(born),
          b = where(born + 0.02);
        const x = a.x - b.x,
          z = a.z - b.z;
        const scale = (o.back ?? 1.1) / (Math.hypot(x, z) || 1);
        return [0, 1].map((k) => ({
          x: a.x + this.scatter(slot, 3 + k, 0.2),
          z: a.z + this.scatter(slot, 5 + k, 0.2),
          y: 0.04,
          t: born,
          id: 2 * slot + k,
          vx: x * scale,
          vz: z * scale,
          carry: o.carry ?? 0.5,
          thick: o.thick ?? 0.5,
          slow: o.slow ?? 2.4,
          life: life * (1 + this.scatter(slot, k + 7, 0.6)),
          r0: o.r0 ?? 0.03,
          r1: (o.r1 ?? 0.17) * (1 + this.scatter(slot, k + 9, 0.6)),
          rise: (o.rise ?? 0.46) * this.sample(slot, k + 11),
        }));
      },
      start,
      end,
    );
  }
  burst(x: number, z: number, start: number, t: number, o: Source = {}): Puff[] {
    const n = t < start ? 0 : countOf(o.n ?? 40);
    const speed = o.speed ?? 2.2;
    return Array.from({ length: n }, (_, i) => {
      const angle = (tau * i) / n + this.sample(i, 16);
      return {
        x,
        z,
        y: 0.05,
        t: start,
        vx: speed * Math.cos(angle),
        vz: speed * Math.sin(angle),
        r0: o.r0 ?? 0.04,
        r1: (o.r1 ?? 0.2) * (1 + this.scatter(i, 18, 0.6)),
        rise: (o.rise ?? 0.3) * this.sample(i, 19),
        life: (o.life ?? 1) * (1 + this.scatter(i, 17, 0.6)),
        slow: o.slow ?? 3.2,
        thick: 0.55,
        carry: 0.4,
      };
    });
  }
  protected travel(time: number, p: Puff) {
    const age = time - p.t;
    const ratio = age / p.life;
    const anti = p.slow || 1.4;
    const elapsed = -Math.expm1(-age * anti) / anti;
    return {
      elapsed,
      age,
      size: mix(p.r0, p.r1, ratio ** 0.55),
      density: (p.thick ?? 1) * Math.max(0, 1 - ratio) * clamp(age * 6),
    };
  }
}
