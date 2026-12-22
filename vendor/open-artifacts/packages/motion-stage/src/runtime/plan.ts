import { easeControl } from './kit/controls.ts';

/**
 * The player's runner for a painted film's plan (`W.plan`): eases, keyed values, the camera, one Layers row per
 * thing, and layers painted once per pixel scale. A plain object the film puts on `window.W` inherits these, so
 * `window.W ||= {}` is all a film writes; a film that sets `W.ease` (or any of them) itself replaces that one, and the
 * others go through `W` and so use it.
 */

/** `[second, value, ease]`: the ease shapes the way to the next key. */
export type PlanKey = readonly [number, unknown, string?];

export interface PlanThing {
  id: string;
  label?: string;
  on?: unknown;
  at?: readonly number[];
  x?: unknown;
  y?: unknown;
  size?: unknown;
  turn?: unknown;
  show?: unknown;
  color?: unknown;
  depth?: number;
  in?: number;
  out?: number;
}

export interface PlanScene {
  id: string;
  set?: string;
  cam?: { x?: unknown; y?: unknown; zoom?: unknown };
  things?: PlanThing[];
}

export interface PlanCamera {
  x: number;
  y: number;
  zoom: number;
}

/** What a thing's draw is given each frame. */
export interface ThingPlace {
  x: number;
  y: number;
  w: number;
  h: number;
  ghost?: number;
  turn: unknown;
  show: unknown;
  color: unknown;
  t: number;
}

/** The painted ground a scene draws its things on (`FX.backdrop`). */
export interface PlanGround {
  thing(name: string, how: { label?: string; on?: unknown }, draw: unknown): (place: ThingPlace) => void;
}

/** What the runner reads of a kit: the frame's size, and the cut's scene list. */
export interface PlanKit {
  W: number;
  H: number;
  json(name: string): unknown;
}

/** The painting frame a layer is drawn for: its pixel scale. */
export interface PaintFrame {
  px: number;
}

export interface PlanDeps {
  /** A CSS color as `#rrggbb`. */
  hex(css: string): string;
  /** Two colors mixed, `k` of the way from `a` to `b`. */
  mix(a: unknown, b: unknown, k: number): string;
  /** A 2d context on a new canvas of `w` by `h` real pixels. */
  canvas(w: number, h: number): CanvasRenderingContext2D;
  /** The film's own kit, for its frame size and scenes.json. */
  kit(): PlanKit;
  adjustment?(name: string, scene?: string): number;
  /** Collected while the first render tries the actual scene code. */
  mark?(id: string): void;
  tracking?(): boolean;
  /** The explicit lens and the runner's implicit view share one transform. */
  lens?(id: unknown, t: number, view: PlanCamera, explicit: boolean): PlanCamera;
}

/** The runner's names on `W`. A film may set its own; it should not use them for anything else. */
export const PLAN_RUNNER_NAMES = ['ease', 'col', 'key', 'cam', 'run', 'layer'] as const;

const POWERS: Record<string, number> = { Quad: 2, Cubic: 3, Quart: 4, Quint: 5 };
const RISING: Record<string, (x: number) => number> = {
  Sine: (x) => 1 - Math.cos((x * Math.PI) / 2),
  Expo: (x) => (x <= 0 ? 0 : Math.pow(2, 10 * (x - 1))),
  Circ: (x) => 1 - Math.sqrt(Math.max(0, 1 - x * x)),
  Back: (x) => {
    const s = 1.70158;
    return x * x * ((s + 1) * x - s);
  },
};

/** `linear`, `hold`, or in/out/inOut with Quad…Back. A name it does not know is linear. */
export function planEase(name: unknown, x: number): number {
  if (name === 'hold') return 0;
  const parts = typeof name === 'string' ? /^(inOut|in|out)(Quad|Cubic|Quart|Quint|Sine|Expo|Circ|Back)$/.exec(name) : null;
  if (!parts) return x;
  const curve = parts[2] ?? '';
  const power = POWERS[curve];
  const rise = RISING[curve] ?? ((v: number) => Math.pow(v, power ?? 1));
  if (parts[1] === 'in') return rise(x);
  if (parts[1] === 'out') return 1 - rise(1 - x);
  return x < 0.5 ? rise(2 * x) / 2 : 1 - rise(2 - 2 * x) / 2;
}

const isTrack = (value: unknown): value is readonly PlanKey[] => Array.isArray(value) && Array.isArray(value[0]);

/** Only a short arrival can overshoot. An exit to zero must settle without reappearing. */
function canRebound(from: PlanKey, to: PlanKey): boolean {
  const seconds = to[0] - from[0];
  return (
    seconds > 0 &&
    seconds <= 1.6 &&
    /^(?:out|inOut)/.test(from[2] ?? '') &&
    typeof from[1] === 'number' &&
    typeof to[1] === 'number' &&
    (from[1] < 0 || to[1] !== 0)
  );
}

function inspectTrack(track: readonly PlanKey[], subject: boolean, mark: (id: string) => void): void {
  let last: PlanKey | undefined;
  for (const key of track) {
    if (!Array.isArray(key)) continue;
    if (last && last[1] !== key[1]) mark('_trails');
    if (last && subject && canRebound(last, key)) mark('_bounce');
    if (/^(?:in|out)/.test(key[2] ?? '')) mark('_ease');
    last = key;
  }
}

/** The object a call went through: the film's W, whose own eases and colors win. */
interface Through {
  ease(name: unknown, x: number): number;
  col(value: unknown): unknown;
  key(track: unknown, t: number): unknown;
  cam(id: unknown, t: number): PlanCamera;
  plan?: { scenes?: PlanScene[] };
  painted?: Map<string, { px: number; canvas: HTMLCanvasElement }>;
}

/** A track read at `t`: before its first key, the first value; past its last, the last. */
export function keyedValue(track: unknown, t: number, via: Pick<Through, 'ease' | 'col'>, mix: PlanDeps['mix'], bounce = 0, sharp = 0): unknown {
  if (!isTrack(track)) return track;
  const first = track[0];
  if (!first) return undefined;
  if (t <= first[0]) return first[1];
  for (let i = 1; i < track.length; i++) {
    const to = track[i];
    const from = track[i - 1];
    if (!to || !from || t >= to[0]) continue;
    const progress = (t - from[0]) / (to[0] - from[0]);
    const curve = (p: number): number => via.ease(from[2], p);
    const eased = /^(inOut|out|in)/.exec(from[2] ?? '')?.[1];
    const rebound = bounce && canRebound(from, to) ? bounce : 0;
    const k = eased && (sharp || rebound) ? easeControl(eased, progress, curve, sharp, rebound) : curve(progress);
    if (typeof from[1] !== 'number' || typeof to[1] !== 'number') return mix(via.col(from[1]), via.col(to[1]), k);
    const value = from[1] + (to[1] - from[1]) * k;
    return bounce && from[1] >= 0 && to[1] >= 0 ? Math.max(0, value) : value;
  }
  return track[track.length - 1]?.[1];
}

const missing = (call: string, what: string): TypeError => new TypeError('W.' + call + ': ' + what);

function sceneIn(via: Through, call: string, id: unknown): PlanScene {
  const found = via.plan?.scenes?.find((scene) => scene.id === id);
  if (!found) throw missing(call, 'W.plan.scenes has no scene with the id ' + String(id).slice(0, 40) + ', so its entry is undefined');
  return found;
}

function lensOf(via: Through, scene: PlanScene, t: number): PlanCamera {
  const cam = scene.cam ?? {};
  return { x: Number(via.key(cam.x ?? 0, t)), y: Number(via.key(cam.y ?? 0, t)), zoom: Number(via.key(cam.zoom ?? 1, t)) };
}

interface CutScene {
  id?: unknown;
  dur?: number;
}

/** The camera of scene `id` at `t`; when the scene before shares its `set`, a small jump between them settles over the first 3 s. */
export function planCamera(via: Through, id: unknown, t: number, cut: readonly CutScene[], frameWidth: number): PlanCamera {
  const here = sceneIn(via, 'cam', id);
  const now = lensOf(via, here, t);
  const n = cut.findIndex((scene) => scene.id === id);
  const last = n > 0 ? cut[n - 1] : undefined;
  const before = last ? via.plan?.scenes?.find((scene) => scene.id === last.id) : undefined;
  const span = Math.min(3, cut[n]?.dur ?? 3);
  if (!last || !before || !before.set || before.set !== here.set || !(t < span)) return now;
  const end = lensOf(via, before, last.dur ?? 0);
  const start = lensOf(via, here, 0);
  const small = Math.abs(Math.log(end.zoom / start.zoom)) < 0.2 && Math.hypot(end.x - start.x, end.y - start.y) * start.zoom < frameWidth / 8;
  if (!small) return now;
  const left = 1 - via.ease('inOutSine', Math.max(0, t) / span);
  return { x: now.x + (end.x - start.x) * left, y: now.y + (end.y - start.y) * left, zoom: now.zoom + (end.zoom - start.zoom) * left };
}

/** Where a thing is drawn at `t`: its keys, moved by the camera at its depth. */
export function thingPlace(via: Through, scene: PlanScene, thing: PlanThing, t: number, cam: PlanCamera, frame: { W: number; H: number }): ThingPlace {
  const box = thing.at;
  if (!Array.isArray(box))
    throw missing('run', 'the thing ' + String(thing.id).slice(0, 40) + ' of the scene ' + String(scene.id).slice(0, 40) + ' has no at list, so its place is undefined');
  const follow = 1 / (1 + (thing.depth ?? 0));
  const zoom = 1 + (cam.zoom - 1) * follow;
  const scale = Number(via.key(thing.size ?? 1, t)) * zoom;
  const x = Number(via.key(thing.x ?? box[0], t));
  const y = Number(via.key(thing.y ?? box[1], t));
  return {
    x: frame.W / 2 + (x - frame.W / 2 - cam.x * follow) * zoom,
    y: frame.H / 2 + (y - frame.H / 2 - cam.y * follow) * zoom,
    w: (box[2] ?? 0) * scale,
    h: (box[3] ?? 0) * scale,
    turn: via.key(thing.turn ?? 0, t),
    show: via.key(thing.show ?? 1, t),
    color: via.col(via.key(thing.color ?? 'main', t)),
    t: t - (thing.in ?? 0),
  };
}

const viaOf = (self: unknown, fallback: () => unknown): Through => {
  const used = self !== null && typeof self === 'object' ? self : fallback();
  return used as Through;
};

/**
 * The runner's methods. Each reads the rest through the `W` it was called on (or the window's, when called bare), so
 * a film's own `W.ease` shapes `W.key`, `W.cam` and `W.run` too.
 */
export function makePlanRunner(deps: PlanDeps, currentW: () => unknown): object {
  let cutScenes: CutScene[] | null = null;
  const cut = (): CutScene[] => {
    if (cutScenes) return cutScenes;
    const read = deps.kit().json('scenes.json');
    const list = read && typeof read === 'object' ? Reflect.get(read, 'scenes') : null;
    cutScenes = Array.isArray(list) ? list : [];
    return cutScenes;
  };
  // A camera and a painted object can share a track. Only the latter takes the object's motion effects.
  let reading: 'manual' | 'object' | 'camera' = 'manual';
  function read<T>(kind: typeof reading, callback: () => T): T {
    const previous = reading;
    reading = kind;
    try {
      return callback();
    } finally {
      reading = previous;
    }
  }
  const runner = {
    ease(name: unknown, x: number): number {
      if (reading === 'camera' || typeof name !== 'string' || !/^(?:in|out)/.test(name)) return planEase(name, x);
      deps.mark?.('_ease');
      const sharp = deps.adjustment?.('_ease') ?? 0;
      const shape = name.startsWith('inOut') ? 'both' : name.startsWith('in') ? 'in' : 'out';
      return easeControl(shape, x, (u) => planEase(name, u), sharp);
    },
    col(value: unknown): unknown {
      return typeof value === 'string' && !value.startsWith('#') ? deps.hex('var(--' + value + ')') : value;
    },
    key(this: unknown, track: unknown, t: number): unknown {
      if (!isTrack(track)) return track;
      const subject = reading === 'object' && typeof track[0]?.[1] === 'number';
      if (reading !== 'camera' && typeof track[0]?.[1] === 'number' && deps.mark && deps.tracking?.() !== false) {
        inspectTrack(track, subject, deps.mark);
      }
      const via = viaOf(this, currentW);
      if (reading === 'camera') return keyedValue(track, t, via, deps.mix);
      // Shape progress once, before both the ease and the overshoot. A film can supply its own ease.
      const plain = via.ease === runner.ease ? { ease: planEase, col: (value: unknown) => via.col(value) } : via;
      return keyedValue(track, t, plain, deps.mix, subject ? deps.adjustment?.('_bounce') : 0, deps.adjustment?.('_ease'));
    },
    cam(this: unknown, id: unknown, t: number): PlanCamera {
      const view = read('camera', () => planCamera(viaOf(this, currentW), id, t, cut(), deps.kit().W));
      return deps.lens?.(id, t, view, reading === 'manual') ?? view;
    },
    run(this: unknown, kit: PlanKit, id: unknown, bg: PlanGround, draw: Record<string, unknown> = {}): (t: number) => void {
      const via = viaOf(this, currentW);
      const scene = sceneIn(via, 'run', id);
      const things = scene.things ?? [];
      const rows = things.map((thing) => bg.thing(String(id) + '-' + thing.id, { label: thing.label, on: thing.on }, draw[thing.id] ?? (() => undefined)));
      return (t) => {
        const cam = read('object', () => via.cam(id, t));
        things.forEach((thing, i) => {
          if (t < (thing.in ?? -Infinity) || t > (thing.out ?? Infinity)) return;
          const placeAt = (second: number): ThingPlace => {
            const p = read('object', () => thingPlace(via, scene, thing, second, cam, kit));
            if (Number(p.show) > 1 && deps.adjustment?.('_bounce')) p.show = 1;
            return p;
          };
          const place = placeAt(t);
          const tail = deps.adjustment?.('_trails') ?? 0;
          if (tail) {
            const earliest = Math.max(0, thing.in ?? 0);
            for (let n = 5; n > 0; n--) {
              const then = t - (n * tail) / 20;
              if (then < earliest) continue;
              const ghost = placeAt(then);
              if (
                Math.max(
                  Math.abs(place.x - ghost.x),
                  Math.abs(place.y - ghost.y),
                  Math.abs(place.w - ghost.w),
                  Math.abs(place.h - ghost.h),
                  Math.abs(Number(place.turn) - Number(ghost.turn)),
                ) > 0.5
              ) {
                rows[i]?.({ ...ghost, ghost: (6 - n) * 0.057 * Math.min(1, tail * 3) });
              }
            }
          }
          rows[i]?.(place);
        });
      };
    },
    layer(this: unknown, name: string, frame: PaintFrame, w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): HTMLCanvasElement {
      const via = viaOf(this, currentW);
      const kept = (via.painted ??= new Map());
      const had = kept.get(name);
      if (had && had.px === frame.px) return had.canvas;
      const g = deps.canvas(Math.ceil(w * frame.px), Math.ceil(h * frame.px));
      g.scale(frame.px, frame.px);
      draw(g);
      kept.set(name, { px: frame.px, canvas: g.canvas });
      return g.canvas;
    },
  };
  for (const name of PLAN_RUNNER_NAMES) Object.defineProperty(runner, name, { enumerable: false });
  return runner;
}

/**
 * `W` on `global` stays unset until the film sets it. A plain object set there gets the runner as its prototype;
 * anything else (an object of a class, a frozen one, a number) is kept as given.
 */
export function installPlanRunner(global: object, deps: PlanDeps): void {
  let held: unknown;
  const runner = makePlanRunner(deps, () => held);
  Object.defineProperty(global, 'W', {
    configurable: true,
    enumerable: true,
    get: () => held,
    set(value: unknown) {
      held = value;
      if (value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype && Object.isExtensible(value)) Object.setPrototypeOf(value, runner);
    },
  });
}
