import type { ScoreData, ScoreEvent } from '@openartifactsai/motion-core';

/**
 * The score's drum hits, for pictures that hit with their music: `kit.hits`, `kit.bounce` and `kit.slam`. They are
 * read from the score as the film wrote it, so a person's speed, trims and hidden scenes never move them.
 */

export type HitKind = 'kick' | 'snare' | 'crash' | 'all';

export interface HitOptions {
  on?: unknown;
  /** Hits quieter than this share of the loudest of their kind in the stretch are ghosts, left out. */
  min?: unknown;
  from?: unknown;
  to?: unknown;
  /** kit.bounce: seconds from 1 back to 0. */
  decay?: unknown;
}

/** The stretch a kit reads: a scene's own (its start in the film, its length), or the whole film from 0. */
export interface HitStretch {
  start: number;
  end: number;
}

interface Hit {
  t: number;
  loud: number;
}

/** The names that count as each kind, as a score writes them. impact and boom are effects heard as a crash. */
const NAMED: Record<Exclude<HitKind, 'all'>, readonly string[]> = {
  kick: ['kick', 'punch'],
  snare: ['snare', 'clap', 'smack', 'snap', 'rim'],
  crash: ['crash', 'big', 'impact', 'boom'],
};
/** The synths' older names for the same drums. */
const OLDER: Readonly<Record<string, string>> = { sidestick: 'rim', stick: 'rim', openhat: 'open', bd: 'kick', sd: 'snare', cymbal: 'crash' };
/** Drum names that are drums even on the effects track. */
const DRUM_NAMES = new Set([...NAMED.kick, ...NAMED.snare, 'crash', 'big']);
const EFFECT_HITS = new Set(['impact', 'boom']);
/** Two hits closer than this are one. */
const SAME_HIT_S = 0.03;
/** Leeway for a beat's float error and a scene's rounded start. */
const LEEWAY_S = 3e-3;
/** A bounce takes at most about three hits a second of played time. */
const BOUNCE_GAP_S = 0.34;

const finite = (v: unknown, otherwise: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : otherwise);

/** The name an event is known by: lower case, older drum names read as theirs. */
export function hitName(patch: unknown): string {
  const name = String(patch ?? '').toLowerCase();
  return Object.hasOwn(OLDER, name) ? (OLDER[name] ?? name) : name;
}

export const isHitKind = (on: string): on is HitKind => on === 'all' || Object.hasOwn(NAMED, on);

/** The kind asked for: a string, `{ on }`, or kick. */
export function hitKindOf(given: unknown): string {
  if (typeof given === 'string') return given;
  const on = given && typeof given === 'object' ? Reflect.get(given, 'on') : undefined;
  return typeof on === 'string' ? on : 'kick';
}

/** Every hit of a kind in the whole score, in film seconds, sorted, with hits closer than 30 ms made one. */
export function drumHits(events: readonly ScoreEvent[], kind: HitKind): Hit[] {
  const stops = events.filter((event) => event.track !== undefined && hitName(event.patch) === 'stop');
  const muted = (event: ScoreEvent): boolean => event.track !== undefined && stops.some((stop) => stop.track === event.track && event.t >= stop.t && event.t < stop.t + stop.dur);
  const wanted = kind === 'all' ? null : new Set(NAMED[kind]);
  const found: Hit[] = [];
  for (const event of events) {
    const name = hitName(event.patch);
    const drum = (event.kind === 'drum' && name !== 'stop' && name !== 'filter') || (event.kind === 'fx' && DRUM_NAMES.has(name));
    const effect = event.kind === 'fx' && EFFECT_HITS.has(name);
    if (wanted ? !(drum || effect) || !wanted.has(name) : !drum) continue;
    if (muted(event)) continue;
    found.push({ t: event.t, loud: Number(event.vel) || 0 });
  }
  found.sort((a, b) => a.t - b.t || b.loud - a.loud);
  return found.filter((hit, i) => i === 0 || hit.t - (found[i - 1]?.t ?? -Infinity) > SAME_HIT_S);
}

/** The hits of one stretch, in its own seconds: ghosts and those outside from and to (each with 3 ms of leeway) left out. */
export function hitsInStretch(all: readonly Hit[], stretch: HitStretch, options: HitOptions | null): number[] {
  const end = stretch.end === Infinity ? Infinity : stretch.end - stretch.start - LEEWAY_S;
  const own = all.map((hit) => ({ t: hit.t - stretch.start, loud: hit.loud })).filter((hit) => hit.t >= -LEEWAY_S && hit.t < end);
  const loudest = own.reduce((most, hit) => Math.max(most, hit.loud), 0);
  const least = finite(options?.min, 1 / 3) * loudest;
  const from = finite(options?.from, -Infinity) - LEEWAY_S;
  const to = finite(options?.to, Infinity) + LEEWAY_S;
  return own.filter((hit) => hit.loud >= least && hit.t >= from && hit.t <= to).map((hit) => hit.t);
}

/** 1 on a hit, falling to 0 over `decay`; hits closer than `gap` to the last one kept are passed over. */
export function bounceAt(t: number, hits: readonly number[], decay: number, gap: number): number {
  let last = -Infinity;
  let kept = -Infinity;
  for (const hit of hits) {
    if (hit - kept < gap) continue;
    kept = hit;
    if (hit <= t + 1e-4) last = hit;
    else break;
  }
  if (last === -Infinity) return 0;
  const left = 1 - Math.max(0, (t - last) / decay);
  return left <= 1e-9 ? 0 : left ** 3;
}

export interface Landing {
  /** Scale. */
  s: number;
  /** Opacity. */
  o: number;
}

const easeOut = (x: number): number => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
const between = (a: number, b: number, k: number): number => a + (b - a) * k;

/**
 * A landing on the hit at `at`: unseen before it (a frame 3.5 ms early counts as on it), whole from its first frame,
 * from `from` down past 0.92 and settled at 1 after `dur`. null: `at` is no time in the stretch, so nothing lands.
 */
export function landingAt(t: number, at: unknown, end: number, from: number, dur: number): Landing | null {
  if (typeof at !== 'number' || !Number.isFinite(at) || at >= end - 1e-4) return null;
  if (!(t >= at - 3.5e-3)) return { s: from, o: 0 };
  const p = Math.min(1, Math.max(0, (t - at) / dur));
  const s = p < 0.4 ? between(from, 0.92, easeOut(p / 0.4)) : between(0.92, 1, easeOut((p - 0.4) / 0.6));
  return { s, o: 1 };
}

export interface HitReaderDeps {
  /** The score as recorded, on the film's own time; null before it is known or when the film has none. */
  score(): ScoreData | null;
  /** Whether the score has been recorded (it is, after every scene's init). */
  scored(): boolean;
  /** Film seconds per played second now: a person's speed for the scene, times the play speed. */
  rate(): number;
}

/** A kit's own stretch: a scene's kit has its start and dur; the film's kit reads the whole film. */
export function stretchOf(kit: unknown): HitStretch {
  const start = kit && typeof kit === 'object' ? Reflect.get(kit, 'start') : undefined;
  const dur = kit && typeof kit === 'object' ? Reflect.get(kit, 'dur') : undefined;
  const from = typeof start === 'number' ? start : 0;
  return { start: from, end: typeof dur === 'number' && dur > 0 ? from + dur : Infinity };
}

export interface HitReader {
  hits(kit: unknown, given: unknown): number[];
  bounce(kit: unknown, t: number, given: unknown): number;
  slam(kit: unknown, t: number, at: unknown, given: unknown): Landing;
}

export function makeHitReader(deps: HitReaderDeps): HitReader {
  let readFrom: ScoreData | null = null;
  let byKind = new Map<HitKind, Hit[]>();
  const toldKinds = new Set<string>();
  let toldSlam = false;
  const of = (kind: HitKind): Hit[] => {
    const score = deps.score();
    if (score !== readFrom) {
      readFrom = score;
      byKind = new Map();
    }
    let list = byKind.get(kind);
    if (!list) byKind.set(kind, (list = drumHits(score?.events ?? [], kind)));
    return list;
  };
  const read = (kit: unknown, given: unknown): number[] => {
    const kind = hitKindOf(given);
    if (!isHitKind(kind)) {
      const shown = kind.slice(0, 20);
      // A bounce asks every frame: said once for each name.
      if (!toldKinds.has(shown)) {
        toldKinds.add(shown);
        console.error('kit.hits: ' + JSON.stringify(shown) + ' is not kick, snare, crash or all');
      }
      return [];
    }
    const options = given && typeof given === 'object' ? (given as HitOptions) : null;
    return hitsInStretch(of(kind), stretchOf(kit), options);
  };
  return {
    // 3 ms late, far under a frame: hits.find(h => h >= W.b(n)) finds the hit on that beat despite float error.
    hits: (kit, given) => read(kit, given).map((t) => t + LEEWAY_S),
    bounce(kit, t, given) {
      const decay = given && typeof given === 'object' ? finite(Reflect.get(given, 'decay'), 0.2) : 0.2;
      const gap = BOUNCE_GAP_S * Math.max(1, deps.rate()) - 1e-4;
      return bounceAt(t, read(kit, given), decay > 0 ? decay : 0.2, gap);
    },
    slam(kit, t, at, given) {
      const options = given && typeof given === 'object' ? (given as HitOptions & { dur?: unknown }) : null;
      const from = finite(options?.from, 1.3);
      const dur = finite(options?.dur, 0.28);
      const stretch = stretchOf(kit);
      const end = stretch.end === Infinity ? Infinity : stretch.end - stretch.start;
      const landing = landingAt(t, at, end, from, dur > 0 ? dur : 0.28);
      if (landing) return landing;
      if (!toldSlam && deps.scored()) {
        toldSlam = true;
        const late = typeof at === 'number' && Number.isFinite(at);
        const what = late ? `a landing at ${at.toFixed(2)} s, at or past the end of its scene (${end.toFixed(2)} s),` : `a landing time of ${String(at).slice(0, 20)},`;
        console.error(`kit.slam: ${what} has no hit to land on, so its words show without a landing`);
      }
      return { s: 1, o: 1 };
    },
  };
}
