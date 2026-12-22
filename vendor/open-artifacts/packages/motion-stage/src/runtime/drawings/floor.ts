import { clamp, mix, num, record, str, type Values } from '../figures/space.ts';

export interface Floor {
  readonly camera?: boolean;
  gravity: number;
  metre: number;
  place(x: number, z: number, height: number, time?: number): { x: number; y: number; s: number; roll: number; ppm: number };
  fit?(pixels: number, metres: number): unknown;
}
interface Rest {
  x: number;
  z: number;
  height: number;
  ledge?: boolean;
  base?: Support;
  spot?: string;
}
export interface Support {
  spotAt(key: string | undefined, t: number): { x: number; y?: number; h: number };
  groundOf?(): Floor | null;
  restsOn?(): Support | null;
  version?(): number;
}
export function ground(options: Values = {}) {
  const baseline = num(options.y, 940);
  let ratio = Math.max(0, num(options.metre));
  const floor = {
    gravity: num(options.gravity) > 0 ? num(options.gravity) : 1,
    get metre() {
      return ratio || 400;
    },
    set metre(n: number) {
      if (num(n) > 0) ratio = n;
    },
    fit(px: number, m: number) {
      if (!ratio && num(px) > 0 && num(m) > 0) ratio = px / m;
      return floor;
    },
    place(x: number, z = 0, h = 0) {
      return { x: num(x), y: baseline + num(z) - num(h), s: 1, roll: 0, ppm: floor.metre };
    },
    ledge(a: number, b: number, h: number): { ground: Floor; x0: number; x1: number; h: number } {
      return { ground: floor, x0: Math.min(a, b), x1: Math.max(a, b), h: num(h) };
    },
  };
  return floor;
}

type Move = { at: number; end: number; x?: number; z?: number; spin: number; bounce: number; rise: number; drop: boolean; target: unknown };
function rest(value: unknown, x: number, z: number, spot?: string): Rest {
  const [object, key] = Array.isArray(value) ? value : [value, spot];
  const support = record(object);
  if (typeof support.spotAt === 'function') return { x, z, height: 0, base: object as Support, spot: str(key, 'top') };
  if (typeof support.x0 === 'number') return { x: clamp(x, support.x0, num(support.x1, x)), z, height: num(support.h), ledge: true };
  return { x, z, height: 0 };
}
export function standingOn(surface: unknown, x: number, key: string | undefined, self: Support) {
  const start = rest(surface, x, 0, key);
  const visited = new Set([self]);
  for (let body = start.base; body; body = body.restsOn?.() ?? undefined) {
    if (visited.has(body)) return null;
    visited.add(body);
  }
  const item = record(surface);
  const candidate = start.base?.groundOf?.() ?? item.ground ?? item;
  const floor: Floor | null =
    typeof record(candidate).place === 'function'
      ? (candidate as Floor)
      : start.base
        ? ground({ y: start.base.spotAt(start.spot, 0).y })
        : null;
  return floor ? { start, floor } : null;
}
type Pose = {
  ledge?: boolean;
  x: number;
  z: number;
  height: number;
  rot: number;
  impact: number;
  from?: Support;
  to?: Support;
  q: number;
  stands?: Support;
};
type Placement = NonNullable<ReturnType<typeof standingOn>>;

/** A flight is a function of its launch and landing, including the position of a moving support.
 * Re-evaluating it at an earlier time never advances another object's animation. */
export class PlacementTrack {
  private moves: Move[] = [];
  private busy = false;
  place: Placement;
  constructor(place: Placement) {
    this.place = place;
  }
  add(kind: string, o: Values) {
    const at = num(o.from);
    const move: Move = {
      at,
      end: num(o.to),
      drop: kind === 'fall',
      spin: num(o.spin),
      bounce: clamp(num(o.bounce, 0.22), 0, 0.94),
      x: typeof o.x === 'number' ? o.x : undefined,
      z: typeof o.z === 'number' ? o.z : undefined,
      rise: num(o.height, -1),
      target: o.onto,
    };
    if (this.moves.some((m) => m.at === at && m.drop === move.drop)) return false;
    this.moves.push(move);
    this.moves.sort((a, b) => a.at - b.at);
    return true;
  }
  private on(s: Rest, t: number) {
    const spot = s.base?.spotAt(s.spot, t);
    if (!spot) return s;
    const height = spot.y === undefined ? spot.h : this.place.floor.place(spot.x, s.z, 0, t).y - spot.y;
    return { ...s, x: spot.x, height };
  }
  at(t: number, size: number): Pose {
    const { start, floor } = this.place;
    if (this.busy) return { ...start, q: 1, impact: 0, rot: 0 };
    this.busy = true;
    try {
      let support = start;
      let rot = 0,
        impact = 0;
      const acceleration = 9.8 * floor.metre * floor.gravity;
      for (const m of this.moves) {
        const elapsed = t - m.at;
        if (elapsed < 0) break;
        const a = this.on(support, m.at);
        const end = rest(m.target, m.x ?? a.x, m.z ?? a.z);
        const b = this.on(end, m.end > m.at ? m.end : m.at);
        const delta = b.height - a.height;
        const apex = Math.max(delta, 0) + (m.rise >= 0 ? m.rise : Math.max(size / 2, Math.abs(b.x - a.x) / 4));
        const seconds = (distance: number) => Math.sqrt((2 * Math.max(0, distance)) / acceleration);
        const duration = Math.max(0.01, m.drop ? seconds(-delta) : m.end > m.at ? m.end - m.at : seconds(apex) + seconds(apex - delta));
        if (elapsed < duration) {
          const q = elapsed / duration;
          const aim = this.on(end, t);
          return {
            x: mix(a.x, aim.x, q),
            z: mix(a.z, aim.z, q),
            height: mix(a.height, b.height, q) + acceleration * 0.5 * elapsed * (duration - elapsed),
            q,
            from: a.base,
            to: end.base,
            rot: m.spin * q * 360,
            impact: 0,
          };
        }
        support = end;
        rot = (m.spin % 1) * 360;
        let after = elapsed - duration;
        const arrival = Math.abs((acceleration * duration) / 2 - delta / duration);
        const compression = (velocity: number, age: number) => clamp(velocity / (acceleration * 0.7)) * Math.exp(-16 * age);
        const firstImpact = floor.camera ? compression(arrival, after) : 0;
        // A projected prop keeps some sideways motion as it bounces. A flat drawing settles at its authored x.
        let drift = floor.camera ? (0.3 * (b.x - a.x)) / duration : 0;
        let last = arrival;
        let speed = (floor.camera ? arrival : (acceleration * duration) / 2 - delta / duration) * m.bounce;
        if (!m.target)
          for (let i = 0; i < 6 && speed > Math.sqrt(6 * acceleration); i++) {
            const span = (2 * speed) / acceleration;
            if (after < span)
              return {
                ...end,
                x: end.x + drift * after,
                height: after * (speed - 0.5 * acceleration * after),
                rot,
                impact: firstImpact,
                q: 1,
              };
            end.x += drift * span;
            drift *= 0.5;
            last = speed;
            after -= span;
            speed *= m.bounce;
          }
        impact = floor.camera ? compression(last, after) : Math.exp(-after * 17) * clamp(duration);
      }
      return { ...this.on(support, t), q: 1, impact, rot, from: support.base, to: support.base, stands: support.base };
    } finally {
      this.busy = false;
    }
  }
}
