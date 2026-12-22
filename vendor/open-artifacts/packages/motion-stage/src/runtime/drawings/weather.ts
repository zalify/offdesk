import { clamp, num, record, str, tau, type Values } from '../figures/space.ts';
import { rng, vnoise } from '../kit/random.ts';
import { svg, coord as f, ellipse, curve, path, type Point } from './paths.ts';
import { Shape, Track } from './track.ts';
import { inStyle } from './finishes.ts';

const palettes = {
  flame: { outer: '#cf3f18', mid: '#ee7d1c', core: '#f8cf58', glow: '#ee7d1c' },
  smoke: { lit: '#b9b5ae', shade: '#8c8883' },
  steam: { body: '#e9eef0' },
  water: { far: '#7fb4c4', near: '#3f86a3', deep: '#1f5c7d', crest: '#bfe0e0', glint: '#eef6f2' },
  rain: { far: '#a9bccb', near: '#dbe5ec' },
  snow: { body: '#f6f7fa' },
  cloud: { lit: '#fbf9f3', shade: '#b4c0ce' },
};
export type WeatherName = keyof typeof palettes;
export const weatherNames = Object.keys(palettes) as WeatherName[];

const wrap = (n: number) => n - Math.floor(n);
const count = (input: unknown, alt: number) => clamp(Math.round(num(input, alt)), 1, 4096);
interface Brush {
  group: SVGGElement;
  w: number;
  h: number;
  opts: Values;
  next: () => number;
  noise: (v: number) => number;
  layer: (key: string, alpha?: number) => SVGPathElement;
  poly: boolean;
}
interface Effect {
  frame(t: number, strength: number): void;
  surface?(x: number, t: number, layer: number, strength: number): number;
}
function cloud({ w, h, group, opts, next, noise, poly, layer }: Brush): Effect {
  const lobes = count(opts.bumps, 9);
  const drift = num(opts.drift, 0.012);
  const shade = layer('shade');
  const white = layer('lit');
  const swell = Array.from({ length: lobes }, (_, i) => {
    const p = (i + 0.5) / lobes;
    return {
      x: (p - 0.5) * w * 0.8,
      r: (w * (0.74 + next() * 0.48)) / lobes,
      height: h * (0.24 + (0.36 + next() * 0.4) * Math.sin(p * Math.PI)),
      phase: next() * 50,
    };
  });
  return {
    frame(t, level) {
      const edge: Point[] = [];
      for (const a of swell) {
        const y = -a.height * (1 + 0.052 * noise(t * 0.36 + a.phase));
        const x = a.x + noise(t * 0.22 + a.phase) * 0.017 * w;
        edge.push([x - a.r, y * 0.73], [x - a.r * 0.31, y], [x + a.r * 0.38, y], [x + a.r, y * 0.72]);
      }
      const base = h * 0.035;
      edge.push([w * 0.51, -base], [0, base], [-w * 0.51, -base]);
      shade.setAttribute('d', curve(edge, poly));
      white.setAttribute(
        'd',
        curve(
          edge.map(([x, y], i) => [x * 0.99, y * (i < edge.length - 3 ? 0.96 : 1) - h * (i < edge.length - 3 ? 0.04 : 0.14)]),
          poly,
        ),
      );
      group.style.opacity = f(clamp(level));
      group.setAttribute('transform', `translate(${f(t * w * drift)} 0)`);
    },
  };
}

function flame({ w, h, opts, layer, noise, poly }: Brush): Effect {
  const levels = ['outer', 'mid', 'core'].map((key, i) => ({ item: layer(key), scale: 1 - i * 0.25, phase: i * 17 }));
  if (opts.glow) levels[0]!.item.style.filter = `drop-shadow(0 0 ${f(h * 0.17)}px ${str(record(opts.colors).glow, palettes.flame.glow)})`;
  const wind = num(opts.wind);
  return {
    frame(t, level) {
      const energy = Math.sqrt(level);
      for (const { item, scale, phase } of levels) {
        const points: Point[] = [];
        const width = w * energy * scale * 0.49;
        const height = h * energy * scale;
        for (let j = 0; j <= 24; j++) {
          const a = j / 12 - 1;
          const shape = Math.sqrt(Math.max(0, 1 - a * a));
          const bend = shape ** 3;
          const wiggle = noise(phase + t * 4 + a * 2);
          const x = width * (a + bend * (0.28 * wiggle - wind));
          const tip = 1 - 0.48 * Math.sqrt(Math.abs(a)) + 0.19 * noise(phase + a * 8 - t * 5);
          points.push([x, -shape * height * (0.08 + tip)]);
        }
        points.push([width * 0.65, 0], [0, height * 0.036], [-width * 0.65, 0]);
        item.setAttribute('d', curve(points, poly));
      }
    },
  };
}

function smoke({ w, h, opts, next, layer, noise }: Brush): Effect {
  const shade = layer('shade'),
    lit = layer('lit');
  const puffs = count(opts.puffs, 16);
  const wind = num(opts.wind, 0.34);
  const rate = num(opts.rate, 6) / puffs;
  const seeds = Array.from({ length: puffs }, () => next() * 1000);
  return {
    frame(t, level) {
      let back = '',
        front = '';
      for (const [i, s] of seeds.entries()) {
        const age = wrap(i / puffs + t * rate);
        const r = w * (0.052 + age * 0.18) * Math.sqrt(1 - age ** 12) * Math.sqrt(level);
        const x = w * age * (wind + 0.2 * noise(s + t * 0.9));
        const y = -age * h * (0.75 + level * 0.22);
        back += ellipse(x, y, r, r * 0.87);
        front += ellipse(x - r * 0.15, y - r * 0.21, r * 0.88, r * 0.75);
      }
      shade.setAttribute('d', back);
      lit.setAttribute('d', front);
    },
  };
}

function steam({ w, h, opts, next, layer, poly, noise }: Brush): Effect {
  const strands = count(opts.wisps, 4);
  const item = layer('body', 0.8);
  const period = Math.max(0.05, num(opts.rate, 3.6));
  const seeds = Array.from({ length: strands }, () => next() * 20);
  return {
    frame(t, level) {
      let d = '';
      for (const [i, s] of seeds.entries()) {
        const age = wrap(t / period + i / strands);
        const envelope = Math.sin(Math.PI * age);
        const left: Point[] = [],
          right: Point[] = [];
        for (let j = 0; j <= 15; j++) {
          const p = j / 15;
          const u = age * age + (Math.sqrt(age) - age * age) * p;
          const y = -h * u * (0.5 + 0.5 * level);
          const x = w * ((i + 0.5) / strands - 0.5) * 0.48 + w * (0.12 * noise(s + u * 4 - t) + num(opts.wind) * u);
          const radius = w * 0.034 * envelope * Math.sin(p * Math.PI) * level;
          left.push([x - radius, y]);
          right.push([x + radius, y]);
        }
        d += curve([...left, ...right.reverse()], poly);
      }
      item.setAttribute('d', d);
    },
  };
}

function water({ w, h, opts, next, layer }: Brush): Effect {
  const height = num(opts.swell, 0.065) * h;
  const wave = Math.max(0.1, num(opts.wave, Math.max(w * 0.3, h * 0.9)));
  const rows = ['far', 'near', 'deep'].map((name) => layer(name));
  const countX = clamp(Math.ceil((24 * w) / wave), 24, 512);
  const crest = layer('crest'),
    shine = layer('glint');
  const offsets = rows.map(() => next() * tau);
  const glints = Array.from({ length: 18 }, () => ({ u: next(), v: next(), phase: next() * tau }));
  function surface(x: number, t: number, i: number, level: number) {
    const band = clamp(Math.round(i), 0, 2);
    const turn = (tau * x) / wave + offsets[band]!;
    const ripple = Math.sin(turn - t * 1.6) + 0.31 * Math.sin(2.3 * turn + t * 1.1) + 0.16 * Math.cos(3.3 * turn - t * 3.5);
    return -h * [0.94, 0.7, 0.44][band]! + height * (0.1 + 0.9 * level) * (0.52 + 0.22 * band) * ripple;
  }
  return {
    surface,
    frame(t, level) {
      let foam = '';
      rows.forEach((row, i) => {
        let d = '';
        for (let j = 0; j <= countX; j++) {
          const x = w * (j / countX - 0.5);
          const y = surface(x, t, i, level);
          d += (j ? 'L' : 'M') + f(x) + ' ' + f(y);
          if (i === 2 && j % 2 === 0 && y < -0.47 * h) foam += ellipse(x, y, (w / countX) * 1.5, h * 0.009);
        }
        row.setAttribute('d', d + `L${f(w / 2)} 0H${f(-w / 2)}Z`);
      });
      crest.setAttribute('d', foam);
      shine.setAttribute(
        'd',
        glints
          .map(({ u, v, phase }) =>
            ellipse(w * (u - 0.5) * 0.92, -h * (0.055 + v * 0.59), (0.01 + 0.009 * Math.cos(phase + t * 3)) * w, h * 0.006),
          )
          .join(''),
      );
    },
  };
}

/** Precompute particles. Their phase is analytic, with no emitter state to reset when seeking. */
function precipitation({ w, h, opts, next, layer }: Brush, snow: boolean): Effect {
  const depth = snow ? [layer('body', 0.5), layer('body', 0.75), layer('body')] : [layer('far', 0.6), layer('near', 0.85)];
  const number = count(opts.n, snow ? 120 : Math.max(60, (w * h) / 5500));
  const wind = num(opts.wind, snow ? 0.05 : 0.16);
  const radius = num(opts.size, snow ? Math.max(0.8, h / 126) : Math.max(4, h / 17));
  const points = Array.from({ length: number }, () => {
    const lane = Math.floor(next() ** 1.45 * depth.length);
    const scale = (lane + 1) / depth.length;
    const speed = (snow ? 0.18 : 2.2) * (0.42 + scale * 0.67) * (0.7 + next() * 0.6);
    return { lane, speed, size: radius * (0.42 + scale * 0.6) * (0.8 + 0.36 * next()), u: next(), v: next(), phase: next() * tau };
  });
  return {
    frame(t, level) {
      const paths = depth.map(() => '');
      const visible = Math.round(number * clamp(level));
      for (let i = 0; i < visible; i++) {
        const { u, v, lane, speed, size, phase } = points[i]!;
        const advance = speed * t;
        const height = wrap(v + advance);
        const y = (height - 1) * h;
        const x = w * (wrap(u + (snow ? Math.sin(t * 1.7 + phase) * 0.033 : 0) - (wind * advance * h) / w) - 0.5);
        if (snow) paths[lane] += ellipse(x, y, size, size * 0.93);
        else if (opts.ground !== false && y > -size) {
          const k = 1 + y / size;
          paths[lane] += ellipse(x, -0.09 * size, size * (0.12 + k * 0.25), size * 0.08 * (1 - k));
        } else {
          const length = Math.min(size, -y);
          paths[lane] +=
            `M${f(x)} ${f(y)}l${f((-wind * length) / 2 + size * 0.048)} ${f(length * 0.5)}L${f(x - wind * length)} ${f(y + length)}Z`;
        }
      }
      depth.forEach((item, i) => item.setAttribute('d', paths[i]!));
    },
  };
}

const weather: Record<WeatherName, (brush: Brush) => Effect> = {
  cloud,
  flame,
  steam,
  smoke,
  water,
  snow: (b) => precipitation(b, true),
  rain: (b) => precipitation(b, false),
};

export class Weather extends Shape {
  private rate: number;
  private effect: Effect;
  private track = new Track(1);
  private last?: [number, number];
  surface?: (x: number, t: number, layer?: number) => number;
  constructor(kind: WeatherName, opts: Values, seed: number, look: Values) {
    const h = Math.max(1, num(opts.h, num(opts.w, 200)));
    super(svg('g'), kind, h, opts);
    const group = svg('g', this.el);
    const w = Math.max(1, num(opts.w, h));
    const backdrop = str(opts.bg);
    const light = backdrop.match(/^#?([a-f0-9]{6})$/i);
    const [r, g, b] = [0, 2, 4].map((i) => (light ? parseInt(light[1].slice(i, i + 2), 16) : 0));
    const cloudBase = kind === 'cloud' && 0.3 * r + 0.59 * g + 0.11 * b > 255 * 0.72 ? { lit: '#dfe5ec', shade: '#8f9fb2' } : {};
    const colors: Values = { ...palettes[kind], ...cloudBase, ...record(opts.colors) };
    this.rate = clamp(num(opts.fps, kind === 'rain' || kind === 'snow' ? 24 : 12), 0.01, 1000);
    this.effect = weather[kind]({
      group,
      w,
      h,
      opts,
      poly: !!look.poly,
      next: rng(seed),
      noise: vnoise(seed),
      layer: (key, alpha) => {
        const item = path(group, inStyle(look, str(colors[key], 'currentColor')), alpha);
        if (look.line) {
          item.setAttribute('stroke', str(opts.ink, str(look.ink, '#262421')));
          item.setAttribute('stroke-width', f(num(look.line) * num(opts.hh, 30)));
          item.setAttribute('stroke-linejoin', 'round');
        }
        return item;
      },
    });
    const surface = this.effect.surface;
    if (surface) this.surface = (x, t, i = 2) => this.y + surface((x - this.x) * this.direction, this.tick(t), i, this.strength(t));
    this.play(0);
  }
  private tick(t: number) {
    return Math.floor(t * this.rate + 1e-6) / this.rate;
  }
  private strength(t: number) {
    return clamp(this.track.at(t), 0, 8);
  }
  at(x: number, y: number, angle = 0) {
    return this.position(x, y, angle);
  }
  private channel(key: string) {
    if (key !== 'level') throw new Error(`Use the level control for ${this.kind}`);
    return this.track;
  }
  set(key: string, value: number) {
    this.channel(key).base = value;
    return this;
  }
  do(key: string, cue: Values = {}) {
    this.channel(key).cue(cue);
    return this;
  }
  play(t: number) {
    const frame = this.tick(t);
    const amount = this.strength(t);
    if (this.last?.[0] !== frame || this.last[1] !== amount) {
      this.effect.frame(frame, amount);
      this.last = [frame, amount];
    }
    return this;
  }
  // Atmospheric effects have no contact point.
  on() {
    return this;
  }
  stand() {
    return this;
  }
}
