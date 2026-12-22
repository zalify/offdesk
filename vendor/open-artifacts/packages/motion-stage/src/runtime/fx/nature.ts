/**
 * `FX.nature(kit, { wind, gusts, seed })`: one wind for a painted film and what it moves (plants, flags, leaves,
 * water). Every answer depends on its arguments alone, so a film can seek to any moment and draw the same frame.
 *
 * The wind is a sum of pulses that build fast and die slowly: gusts every few seconds that cross the frame, the
 * gusts a film asks for at its own seconds, and small local puffs between them. A stem or bough is a damped spring
 * driven by that wind, so it swings past and settles back after a gust.
 */

export interface NatureTools {
  /** A number in [0, 1) for any number, the same each time. */
  hash(n: number): number;
  /** Smooth noise in about [−1, 1]. */
  noise(x: number, y: number): number;
  /** A 2d context on a new canvas, or null when the browser gives none. */
  canvas(w: number, h: number): CanvasRenderingContext2D | null;
}

export interface Leaf {
  x: number;
  y: number;
  /** Radians. */
  turn: number;
  /** Draw with scale(1, flip): a leaf seen edge-on is thin. */
  flip: number;
  /** Alpha. */
  show: number;
  n: number;
  /** The second it lands, on the clock given as `t`. */
  land?: number;
}

export interface Ring {
  x: number;
  y: number;
  r: number;
  show: number;
}

export interface Nature {
  wind(x: unknown, y: unknown, t: unknown): number;
  sway(x: unknown, y: unknown, t: unknown, options?: unknown): number;
  flutter(x: unknown, y: unknown, t: unknown, n?: unknown): number;
  leaves(t: unknown, box: unknown, ground: unknown, options?: unknown): Leaf[];
  fall(t: unknown, from: unknown, to: unknown, options?: unknown): Leaf;
  water(x: unknown, y: unknown, t: unknown, scale?: unknown): number;
  rings(t: unknown, box: unknown, options?: unknown): Ring[];
  bend(c: CanvasRenderingContext2D, picture: unknown, x: number, y: number, w: number, h: number, t: unknown, options?: unknown): (x: number, y: number) => number;
}

const num = (v: unknown, otherwise: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : otherwise);
const inRange = (v: unknown, lo: number, hi: number, otherwise: number): number => Math.min(hi, Math.max(lo, num(v, otherwise)));
const field = (from: unknown, name: string): unknown => (from && typeof from === 'object' ? Reflect.get(from, name) : undefined);
const smoothstep = (k: number): number => {
  const x = Math.min(1, Math.max(0, k));
  return x * x * (3 - 2 * x);
};
/** Far past any film; beyond about 1e15 the counting of pulses would stand still. */
const clampTime = (t: unknown): number => inRange(t, -1e6, 1e6, 0);
/** `[x, y, w, h]` (or `[x, y, second]`), each missing number 0. */
function boxOf(given: unknown): [number, number, number, number] {
  const read = (i: number): number => (Array.isArray(given) ? num(given[i], 0) : 0);
  return [read(0), read(1), read(2), read(3)];
}

/** A small first-in, first-out memo: what it drops is made again the same. */
function memo<K, V>(most: number, make: (key: K) => V): (key: K) => V {
  const kept = new Map<K, V>();
  return (key) => {
    let value = kept.get(key);
    if (value === undefined) {
      if (kept.size >= most) {
        const oldest = kept.keys().next();
        if (!oldest.done) kept.delete(oldest.value);
      }
      value = make(key);
      kept.set(key, value);
    }
    return value;
  };
}

/** A pulse of wind: e^(−a s)·(1 − e^(−b s))², written as three exponentials, scaled so its peak is `size`. */
interface Pulse {
  start: number;
  size: number;
  /** Decay rates of its three terms, and their weights. */
  rates: readonly [number, number, number];
  /** Seconds it takes to cross the frame. */
  travel: number;
  /** Where across the frame it starts (0 the side the wind comes from); with reach, a local puff. */
  centre: number;
  reach: number;
  life: number;
  id: number;
  /** Seconds from its start to its peak. */
  rise: number;
}

const TERM_WEIGHTS = [1, -2, 1] as const;

function pulse(id: number, start: number, size: number, rise: number, fade: number, travel: number, centre: number, reach: number): Pulse {
  const a = 1 / fade;
  const b = 1 / rise;
  // The peak, where d/ds vanishes: e^(−b s) = a / (a + 2b).
  const q = a / (a + 2 * b);
  const peak = Math.pow(q, a / b) * (1 - q) * (1 - q);
  return { start, size: size / peak, rates: [a, a + b, a + 2 * b], travel, centre, reach, life: reach ? 5 : 8, id, rise: -Math.log(q) / b };
}

/**
 * How a damped spring (natural rate `w` rad/s, damping ratio `z` < 1), at rest until s = 0, follows a force made of
 * weighted exponentials. With w = 0 it is the force itself.
 */
export function springFollow(rates: readonly number[], weights: readonly number[], s: number, w: number, z: number): number {
  let x = 0;
  let x0 = 0;
  let v0 = 0;
  rates.forEach((c, i) => {
    const g = (weights[i] ?? 0) * (w ? (w * w) / (c * c - 2 * z * w * c + w * w) : 1);
    x += g * Math.exp(-c * s);
    x0 -= g;
    v0 += g * c;
  });
  if (!w) return x;
  const wd = w * Math.sqrt(1 - z * z);
  return x + Math.exp(-z * w * s) * (x0 * Math.cos(wd * s) + ((v0 + z * w * x0) / wd) * Math.sin(wd * s));
}

const GUST_EVERY_S = 5.6;
const PUFF_EVERY_S = 1.1;
/** A random gust this close to one the film asked for gives way to it. */
const ASKED_APART_S = 4;
const BREEZE = 0.7;
const LEAF_STEP_S = 1 / 40;
const LEAF_AIR_S = 14;
const LEAF_REST_S = 4;
const LEAF_MOST_FALL = 800;
const RING_LIFE_S = 6;

export function makeNature(frame: { W: unknown; H: unknown }, options: unknown, tools: NatureTools): Nature {
  const W = num(frame.W, 1920);
  const H = num(frame.H, 1080);
  const unit = Math.min(W, H) / 1080;
  const seed = num(field(options, 'seed'), 1) % 1000;
  const power = inRange(field(options, 'wind'), -2, 2, 1);
  const way = power < 0 ? -1 : 1;
  const force = Math.abs(power);
  const pick = (a: number, b: number): number => tools.hash(a * 1.371 + b * 37.13 + seed * 5.77 + 900);
  /** 0 where the wind comes in, 1 where it leaves; held at the margins far outside the frame. */
  const across = (x: unknown): number => {
    const u = Math.min(2, Math.max(-1, num(x, 0) / W));
    return way > 0 ? u : 1 - u;
  };

  const askedSeconds = (Array.isArray(field(options, 'gusts')) ? (field(options, 'gusts') as unknown[]) : []).filter((s): s is number => typeof s === 'number' && Number.isFinite(s)).slice(0, 40);
  // Each asked gust peaks in the middle of the frame at its second.
  const asked = askedSeconds.map((second, i) => {
    const made = pulse(-1 - i, 0, 0.9, 1.2, 0.34, 1.8, 0, 0);
    return { ...made, start: second - made.rise - made.travel / 2 - 0.2 };
  });
  const gustOf = memo(64, (k: number): Pulse => {
    const made = pulse(k, (k + 0.35 * pick(k, 1)) * GUST_EVERY_S - 1.2, 0.6 + 0.3 * pick(k, 2), 0.8 + 0.6 * pick(k, 3), 0.27 + 0.1 * pick(k, 4), 1.6 + 0.65 * pick(k, 5), 0, 0);
    return asked.some((one) => Math.abs(one.start - made.start) < ASKED_APART_S) ? { ...made, size: 0 } : made;
  });

  /** A pulse as felt at (u, v) at t, by a spring of rate w and damping z (w = 0: the wind itself). */
  const felt = (p: Pulse, u: number, v: number, t: number, w: number, z: number): number => {
    const s = t - p.start - (u - p.centre) * p.travel;
    const far = p.reach ? (u - p.centre) / p.reach : 0;
    if (s <= 0 || s >= p.life || far * far > 9) return 0;
    const shape = springFollow(p.rates, TERM_WEIGHTS, s, w, z);
    const spread = p.reach ? Math.pow(1 - (far * far) / 9, 6) : 0.8 + 0.25 * tools.noise(u * 2.5 + p.id * 7.3, v * 2);
    return shape * p.size * smoothstep((p.life - s) / 2) * spread;
  };
  const gustsAt = (u: number, v: number, t: number, w: number, z: number): number => {
    let sum = 0;
    const first = Math.floor((t - 8 - Math.max(0, u) * 2.25) / GUST_EVERY_S - 0.35);
    const last = Math.floor((t + 1.2 - Math.min(0, u) * 2.25) / GUST_EVERY_S);
    for (let k = first; k <= last; k++) sum += felt(gustOf(k), u, v, t, w, z);
    for (const one of asked) sum += felt(one, u, v, t, w, z);
    return sum;
  };
  const puffOf = memo(256, (k: number): Pulse => {
    const start = (k + pick(k, 6)) * PUFF_EVERY_S;
    const centre = pick(k, 7);
    const lift = 0.5 + gustsAt(centre, 0, start, 0, 0);
    return pulse(k, start, BREEZE * (0.1 + 0.25 * pick(k, 8)) * lift, 0.5 + 0.4 * pick(k, 9), 0.35 + 0.2 * pick(k, 10), 2, centre, 0.3);
  });
  const airAt = (x: unknown, y: unknown, t: number, w: number, z: number): number => {
    const u = across(x);
    const v = num(y, 0) / H;
    // Higher up, the wind arrives a little sooner.
    const at = clampTime(t) - Math.min(2, Math.max(-1, v)) * 0.4;
    let sum = gustsAt(u, v, at, w, z);
    const first = Math.floor((at - 6.8) / PUFF_EVERY_S) - 1;
    const last = Math.floor((at + 1.8) / PUFF_EVERY_S);
    for (let k = first; k <= last; k++) sum += felt(puffOf(k), u, v, at, w, z);
    return sum + BREEZE * (0.06 + 0.08 * tools.noise(u * 2 - at * 0.3, v * 1.5 + seed));
  };

  const wind = (x: unknown, y: unknown, t: unknown): number => power * airAt(x, y, clampTime(t), 0, 0);

  const sway = (x: unknown, y: unknown, t: unknown, given?: unknown): number => {
    const now = clampTime(t);
    const n = num(field(given, 'n'), 0);
    const hz = inRange(field(given, 'hz'), 0.05, 2, 1);
    const natural = 2 * Math.PI * (0.82 + 0.36 * pick(n, 11));
    const damping = Math.min(0.98, Math.max(0, inRange(field(given, 'damp'), 0.05, 1, 0.17) * (0.8 + 0.4 * pick(n, 13))));
    // A quick stem answers a gust slower than its own hz, or it would follow the gust down and never swing back.
    const rate = natural * Math.min(hz, 0.75 * Math.pow(hz, 0.6));
    const blown = airAt(x, y, now - 0.25 * pick(n, 12), rate, damping);
    // One idle swing for all, with a phase that wanders and that neighbors nearly share; none for what is slower than a plant.
    const phase = 2.5 * now + pick(n, 14) - 7 * across(x) + 0.8 * tools.noise(now * 0.2, seed) + 0.6 * tools.noise(now * 0.25, n * 1.7);
    const idle = Math.sqrt(BREEZE) * 0.16 * smoothstep(hz * 5 - 0.5) * (1 + 0.3 * tools.noise(now * 0.3 + n * 3.1, 5)) * Math.sin(phase);
    return power * Math.tanh((0.5 + 0.2 * smoothstep(hz * 2 - 1)) * blown + idle);
  };

  const flutter = (x: unknown, y: unknown, t: unknown, nGiven?: unknown): number => {
    const n = num(nGiven, 0);
    const now = clampTime(t);
    const k = force * (airAt(x, y, now, 0, 0) + 0.1 * Math.sqrt(BREEZE));
    const shiver = Math.sin(now * (7 + 4 * pick(n, 14)) + n + 2 * tools.noise(now * 0.5, n * 2.9));
    return ((0.8 * k) / (0.45 + k)) * (0.6 + 0.4 * tools.noise(now * 0.9 + n * 5.3, n)) * shiver;
  };

  /**
   * A leaf's glide from its stem, in its own pixels: a swing side to side as it sinks, carried by the wind in the
   * middle of the frame. It owes nothing to where it is drawn, so a box that moves carries its leaves along.
   */
  interface Glide {
    at(part: 0 | 1 | 2 | 3, s: number): number;
    /** The second at which it has sunk `depth` pixels. */
    sunk(depth: number): number;
    flat: number;
  }
  const makeGlide = (n: number, start: number, carry: number): Glide => {
    const samples: number[] = [];
    let x = 0;
    let y = 0;
    let drift = 0;
    let gust = 0;
    let phase = pick(n, 15) * 6.3;
    let roll = pick(n, 18);
    const swing = 2 * Math.PI * (0.44 + 0.14 * pick(n, 16));
    const wide = 55 + 25 * pick(n, 17);
    const sink = 95 + 35 * pick(n, 19);
    const step = (): void => {
      const i = samples.length / 4;
      const s = i * LEAF_STEP_S;
      const loose = 1 - Math.exp(-s * s * 3);
      samples.push(x, y, 0.6 * Math.cos(phase + 0.7) * loose + 0.6 * Math.sin(roll * 0.5) * way, roll);
      if (i % 4 === 0) gust = wind(W / 2 + x * unit, H / 2, start + s);
      drift += (carry * Math.tanh(gust) - drift) * LEAF_STEP_S * 2;
      phase += swing * LEAF_STEP_S * (1 + 0.3 * tools.noise(s * 0.4, n * 3.3));
      roll += LEAF_STEP_S * Math.min(4, 0.8 + 4 * gust * gust);
      x += (drift + wide * Math.cos(phase)) * loose * smoothstep(s / 0.9) * LEAF_STEP_S;
      y += sink * (0.8 + 0.3 * Math.cos(phase) ** 2) * loose * LEAF_STEP_S;
    };
    const value = (part: number, i: number): number => samples[i * 4 + part] ?? 0;
    return {
      flat: (pick(n, 25) < 0.5 ? 0 : Math.PI) + 0.5 * pick(n, 26) - 0.25,
      at(part, s) {
        const k = Math.max(0, s / LEAF_STEP_S);
        const i = Math.floor(k);
        while (samples.length < i * 4 + 8) step();
        return value(part, i) + (value(part, i + 1) - value(part, i)) * (k - i);
      },
      sunk(depth) {
        while (samples.length < 8 || value(1, samples.length / 4 - 1) < depth) step();
        let lo = 0;
        let hi = samples.length / 4 - 1;
        while (hi - lo > 1) {
          const mid = (lo + hi) >> 1;
          if (value(1, mid) < depth) lo = mid;
          else hi = mid;
        }
        const span = value(1, hi) - value(1, lo);
        return (lo + (span ? (depth - value(1, lo)) / span : 0)) * LEAF_STEP_S;
      },
    };
  };
  const glides = new Map<string, Glide>();
  const glideOf = (key: string, n: number, start: number, carry: number): Glide => {
    let found = glides.get(key);
    if (!found) {
      if (glides.size >= 1500) {
        const oldest = glides.keys().next();
        if (!oldest.done) glides.delete(oldest.value);
      }
      found = makeGlide(n, start, carry);
      glides.set(key, found);
    }
    return found;
  };
  /** A leaf `along` seconds down its glide, `since` it let go, landing at `end`: it levels out as it comes in. */
  const leafOn = (g: Glide, along: number, since: number, end: number, n: number): Leaf => {
    const level = 1 - smoothstep((since - end + 0.7) / 0.9);
    return {
      x: g.at(0, along),
      y: g.at(1, along),
      turn: g.flat + g.at(2, along) * level,
      flip: 0.5 + (0.8 * Math.abs(Math.cos(g.at(3, Math.min(since, end, 60)))) - 0.3) * level,
      show: 1,
      n,
    };
  };
  const scaleOf = (v: unknown): number => inRange(v, 0.2, 4, 1) * unit;

  const leaves = (t: unknown, boxGiven: unknown, ground: unknown, given?: unknown): Leaf[] => {
    const now = clampTime(t);
    const [bx, by, bw, bh] = boxOf(boxGiven);
    const every = inRange(field(given, 'every'), 0.2, 30, 0.3);
    const size = scaleOf(field(given, 'scale'));
    const n0 = Math.round(num(field(given, 'n'), 0));
    const floor = Array.isArray(ground) ? ground : [ground, ground];
    const g0 = num(floor[0], H);
    const g1 = num(floor[1], g0);
    const found: Leaf[] = [];
    const first = Math.floor((now - LEAF_AIR_S - LEAF_REST_S - 3) / every) - 1;
    const last = Math.floor((now + 3) / every);
    for (let k = first; k <= last; k++) {
      const n = k + n0 * 91.7;
      const letGo = (k + pick(n, 20)) * every;
      // More let go in a gust.
      if (pick(n, 21) > 0.42 + force * airAt(W / 2, H / 2, letGo, 0, 0)) continue;
      const x0 = bx + pick(n, 22) * bw;
      const y0 = by + pick(n, 23) * bh;
      const drop = g0 + pick(n, 24) * (g1 - g0) - y0;
      // Later where the gust comes later.
      const since = now - letGo - (across(x0) - 0.5) * 1.75;
      if (since <= 0 || since >= LEAF_AIR_S + LEAF_REST_S || drop <= 0) continue;
      const depth = Math.min(LEAF_MOST_FALL, drop / size);
      const glide = glideOf(n + ' ' + letGo, n, letGo, 150);
      const end = Math.min(LEAF_AIR_S, glide.sunk(depth));
      const show = smoothstep(since / 0.35) * smoothstep(end + LEAF_REST_S - since) * smoothstep(drop / size / 40);
      if (!show) continue;
      const leaf = leafOn(glide, Math.min(since, end), since, end, (((k + n0 * 31) % 9973) + 9973) % 9973);
      const down = glide.at(1, end);
      found.push({ ...leaf, x: x0 + leaf.x * size, y: y0 + drop * Math.min(1, down ? leaf.y / down : 1), show, land: now - since + end });
    }
    return found;
  };

  const fall = (t: unknown, fromGiven: unknown, toGiven: unknown, given?: unknown): Leaf => {
    const from = boxOf(fromGiven);
    const to = boxOf(toGiven);
    const n = Math.abs(Math.round(num(field(given, 'n'), 0)));
    const span = Math.max(0.1, to[2] - from[2]);
    const since = Math.max(0, num(t, 0) - from[2]);
    const glide = glideOf('f' + n + ' ' + from[2], n + 0.5, from[2], 50);
    const depth = Math.min(LEAF_MOST_FALL, Math.max(30, span * 90));
    const end = glide.sunk(depth);
    const leaf = leafOn(glide, Math.min(1, since / span) * end, since, span, n);
    // A short fall glides less, and keeps to the straight way between the two points.
    const slow = Math.min(1, span / 3);
    const share = leaf.y / depth;
    const side = (leaf.x - glide.at(0, end) * share) * scaleOf(field(given, 'scale')) * slow;
    const k = share * slow + ((since * since) / span / span) * (1 - slow);
    const landed = since >= span;
    return { ...leaf, x: landed ? to[0] : from[0] + side + (to[0] - from[0]) * k, y: landed ? to[1] : from[1] + (to[1] - from[1]) * k };
  };

  // Five waves, each at its own speed, so they bunch and part.
  const waves = [0, 1, 2, 3, 4].map((i) => {
    const k = (2 * Math.PI) / ((900 / Math.pow(1.55, i)) * (0.9 + 0.2 * pick(i, 30)));
    const angle = (pick(i, 31) - 0.5) * 1.3;
    return { kx: k * Math.cos(angle) * way, ky: k * Math.sin(angle) * 2.2, speed: Math.sqrt(k * 170), phase: pick(i, 32) * 6.3, height: 0.6 / Math.pow(1.6, i) };
  });
  const water = (x: unknown, y: unknown, t: unknown, scale?: unknown): number => {
    const k = scaleOf(scale);
    // A gust raises them all for a while.
    const blown = force * airAt(x, y, clampTime(t), 1.6, 0.9);
    const px = num(x, 0) / k;
    const py = num(y, 0) / k;
    const now = clampTime(t);
    const sum = waves.reduce((total, w) => total + w.height * Math.sin(w.kx * px + w.ky * py - w.speed * now + w.phase), 0);
    return Math.tanh(sum * (0.3 + 0.1 * BREEZE + (0.35 * blown) / (1 + 0.4 * Math.abs(blown))));
  };

  const rings = (t: unknown, boxGiven: unknown, given?: unknown): Ring[] => {
    const now = clampTime(t);
    const [bx, by, bw, bh] = boxOf(boxGiven);
    const size = scaleOf(field(given, 'scale'));
    const n0 = num(field(given, 'n'), 0) * 91.7;
    const every = inRange(field(given, 'every'), 0.05, 30, 1.7);
    const found: Ring[] = [];
    const splash = (n: number, at: number, big: number): void => {
      for (let j = 0; j < 4; j++) {
        const s = now - at - j * 0.26 * (1 + j * 0.25);
        if (!(s > 0 && s < RING_LIFE_S)) continue;
        found.push({
          x: bx + pick(n, 41) * bw + power * BREEZE * 10 * size * (now - at),
          y: by + pick(n, 42) * bh,
          r: size * big * (170 * (1 - Math.exp(-s / 0.9)) + 26 * s) * (1 - j * 0.1),
          show: (1 - Math.exp(-s / 0.07)) * Math.exp(-s / (1.5 * big)) * (1 - j / 5) * smoothstep((RING_LIFE_S - s) / 2),
        });
      }
    };
    const at = field(given, 'at');
    if (at !== undefined) {
      const seconds = (Array.isArray(at) ? at : [at]).slice(0, 200);
      seconds.forEach((s, i) => {
        if (typeof s === 'number' && Number.isFinite(s)) splash(i + n0, s, 1);
      });
    } else {
      for (let k = Math.floor((now - RING_LIFE_S - 1.4) / every) - 1; k <= Math.floor(now / every); k++)
        if (pick(k + n0, 40) > 0.2) splash(k + n0, (k + pick(k + n0, 43)) * every, 0.55 + 0.6 * pick(k + n0, 44));
    }
    return found;
  };

  const spare = new WeakMap<object, CanvasRenderingContext2D>();
  const none = (): number => 0;
  const bend: Nature['bend'] = (c, pictureGiven, x, y, w, tall, t, given) => {
    const canvasOf = field(pictureGiven, 'canvas');
    const picture = (canvasOf ?? pictureGiven) as CanvasImageSource & { width: number; height: number };
    if (!(w > 0 && tall > 0 && picture && picture.width > 0 && picture.height > 0 && Number.isFinite(x + y + w + tall))) return none;
    const now = clampTime(t);
    const give = Math.abs(inRange(field(given, 'give'), -0.4, 0.4, 0.1));
    const hz = inRange(field(given, 'hz'), 0.05, 2, Math.min(1.2, 0.4 + (150 * unit) / tall));
    const n = num(field(given, 'n'), 0);
    const damp = num(field(given, 'damp'), 0.22);
    const m = c.getTransform();
    const toFilm = W / c.canvas.width;
    // By where it shows: a thing drawn around 0, 0 and maybe mirrored.
    const facing = m.a / (Math.hypot(m.a, m.b) || 1);
    const leanAt = (px: number, id: number): [number, number, number] => {
      const fx = (m.a * px + m.c * (y + tall) + m.e) * toFilm;
      const fy = (m.b * px + m.d * (y + tall) + m.f) * toFilm;
      // One swing from foot to top, the top a little late.
      const at = (up: number): number => facing * sway(fx, fy, now - 0.15 * up, { hz, damp, n: id });
      return [at(0), at(1), at(2)];
    };
    // 0 for a tree, which leans as one; 1 for a row or a field, whose parts lean each their own way.
    const apart = smoothstep((w / tall - 1.2) / 0.8);
    const gap = Math.max(tall * 0.7, w / 12);
    const columns = apart ? Math.ceil((w / gap) * 2 - 1e-6) : 1;
    const rows = Math.min(24, Math.max(4, Math.ceil(picture.height / 16)));
    const whole = leanAt(x + w / 2, n);
    const parts: Array<[number, number, number]> = [];
    for (let i = 0; apart && i <= columns / 2 + 1; i++) parts.push(leanAt(x + gap * i, n + 3 + i * 3));
    const edges = Array.from({ length: columns + 1 }, (_, i) => {
      const at = apart && i < columns ? (gap * i) / 2 : w * Math.min(1, i);
      const a = Math.floor(at / gap);
      const k = at / gap - a;
      const lean = whole.map((v, up) => {
        if (!apart) return v;
        const left = parts[a]?.[up] ?? v;
        const right = parts[a + 1]?.[up] ?? left;
        return v + (left + (right - left) * k - v) * apart;
      });
      return { at, lean };
    });
    // Bounded, so no two columns cross and a picture squeezed thin asks for no vast canvas.
    const most = Math.min(give * tall * 1.6, (gap * 0.45) / Math.max(apart, 0.01), (Math.max(picture.width, picture.height) * w) / picture.width);
    const offset = (column: number, up: number): number => {
      if (!most) return 0;
      const lean = edges[column]?.lean ?? [0, 0, 0];
      const a = up * 2;
      const b = Math.min(1, Math.floor(a));
      const v = (lean[b] ?? 0) + ((lean[b + 1] ?? lean[b] ?? 0) - (lean[b] ?? 0)) * (a - b);
      return most * Math.tanh((v * give * tall) / most) * Math.pow(up, 1.8);
    };
    const pw = picture.width;
    const ph = picture.height;
    const perPixel = pw / w;
    const pad = Math.ceil(most * perPixel) + 1;
    const overlap = Math.ceil((pad * 2) / rows) + 2;
    let g = spare.get(picture);
    if (!g || g.canvas.width < pw + 2 * pad || g.canvas.height !== ph) {
      const made = tools.canvas(Math.ceil((pw + 2 * pad) / 64) * 64, ph);
      if (!made) {
        c.drawImage(picture, x, y, w, tall);
        return none;
      }
      g = made;
      spare.set(picture, g);
    }
    g.resetTransform();
    g.clearRect(0, 0, g.canvas.width, g.canvas.height);
    // Cells that lean, meeting on a canvas aside: rows on whole pixels, each column cut into the one before, so their soft edges show no seams.
    for (let j = 0; j < rows; j++) {
      const y0 = Math.round((ph * j) / rows);
      const y1 = Math.round((ph * (j + 1)) / rows);
      if (y1 <= y0) continue;
      const u0 = 1 - y0 / ph;
      const u1 = 1 - y1 / ph;
      for (let i = 0; i < columns; i++) {
        const x0 = Math.round((edges[i]?.at ?? 0) * perPixel);
        let x1 = Math.round((edges[i + 1]?.at ?? w) * perPixel);
        if (x1 <= x0) continue;
        const a = offset(i, u0) * perPixel;
        const b = offset(i, u1) * perPixel;
        const a1 = offset(i + 1, u0) * perPixel;
        const b1 = offset(i + 1, u1) * perPixel;
        const slant = (b - a + b1 - a1) / 2;
        g.setTransform(1 + (a1 + b1 - a - b) / 2 / (x1 - x0), 0, slant / (y1 - y0), 1, pad + x0 + (a + b - slant) / 2, y0);
        if (i) {
          g.globalCompositeOperation = 'destination-out';
          g.fillRect(0, 0, overlap * 3, y1 - y0);
        }
        g.globalCompositeOperation = 'lighter';
        x1 = Math.min(pw, x1 + overlap);
        g.drawImage(picture, x0, y0, x1 - x0, y1 - y0, 0, 0, x1 - x0, y1 - y0);
      }
    }
    g.globalCompositeOperation = 'source-over';
    c.drawImage(g.canvas, 0, 0, pw + 2 * pad, ph, x - pad / perPixel, y, w + (2 * pad) / perPixel, tall);
    return (px, py) => {
      const along = Math.min(w, Math.max(0, num(px - x, 0)));
      const up = Math.min(1, Math.max(0, num((y + tall - py) / tall, 0)));
      let i = 0;
      while (i < columns - 1 && (edges[i + 1]?.at ?? w) < along) i++;
      const lo = edges[i]?.at ?? 0;
      const hi = edges[i + 1]?.at ?? w;
      return offset(i, up) + ((offset(i + 1, up) - offset(i, up)) * (along - lo)) / (hi - lo || 1);
    };
  };

  return { wind, sway, flutter, leaves, fall, water, rings, bend };
}
