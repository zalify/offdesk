/**
 * The music and the effects as a person set them in laid.json, and the music's variations: score.js is variation 1,
 * score-2.js to score-9.js the others, and the music band's `take` says which one plays.
 */

import { MODULE_PART_PATTERN, SCENES_MODULE } from '../names.ts';
import type { ScoreMix } from '../score.ts';
import { MAX_SCORE_TAKES, type LaidBand, type LaidBandName, type LaidRecord } from './laid.ts';

/** A change to a band: the variation (music only), its level, removed or not, muted or not (keeping how loud it was). */
export interface LaidBandChange {
  take?: number;
  level?: number;
  off?: boolean;
  muted?: boolean;
  at?: number | null;
  from?: number | null;
  to?: number | null;
}

const roundLevel = (level: number): number => Math.round(Math.max(0, Math.min(1, level)) * 100) / 100;

/** The band muted (level 0, keeping its level in `loud`) or heard again at the level it had. */
function withMuted(band: LaidBand, muted: boolean): LaidBand {
  const { level, loud, ...rest } = band;
  const was = level !== undefined && level < 0.01 ? loud : level;
  if (muted) return { ...rest, level: 0, loud: was ?? 1 };
  return was !== undefined && was < 1 ? { ...rest, level: was } : rest;
}

/** The record with one band changed; a band left as it plays by default is dropped. */
export function withLaidBand(record: LaidRecord, name: LaidBandName, change: LaidBandChange): LaidRecord {
  const was = change.muted === undefined ? (record[name] ?? {}) : withMuted(record[name] ?? {}, change.muted);
  const take = change.take ?? was.take ?? 1;
  const level = change.level ?? was.level ?? 1;
  const off = change.off ?? was.off === true;
  const next: LaidBand = {
    ...(name === 'music' && take > 1 ? { take } : {}),
    ...(level < 1 ? { level: roundLevel(level) } : {}),
    ...(off ? { off: true as const } : {}),
    ...(level === 0 && was.loud !== undefined ? { loud: was.loud } : {}),
  };
  for (const key of ['at', 'from', 'to'] as const) {
    const value = change[key] === undefined ? was[key] : change[key];
    if (value != null && value !== 0) next[key] = Math.round(value * 1000) / 1000;
  }
  if ((next.to ?? Infinity) - (next.from ?? 0) < 0.3 - 1e-6) return record;
  const { [name]: _gone, ...rest } = record;
  return Object.keys(next).length === 0 ? rest : { ...rest, [name]: next };
}

/** How loud a band plays: 0 when removed. */
export const laidBandLevel = (record: LaidRecord, name: LaidBandName): number => (record[name]?.off === true ? 0 : (record[name]?.level ?? 1));

/** Whether a band is muted: heard at no level, while not removed. */
export const isLaidBandMuted = (band: LaidBand | undefined): boolean => band !== undefined && band.level !== undefined && band.level < 0.01;

/** The score's mix as the record sets it, or undefined when both play in full. */
export function laidScoreMix(record: LaidRecord | null): ScoreMix | undefined {
  if (record === null) return undefined;
  const mix = { music: laidBandLevel(record, 'music'), effects: laidBandLevel(record, 'effects') };
  return mix.music < 1 || mix.effects < 1 ? mix : undefined;
}

/** The module of music variation `take` (2 to 9). */
export const scoreTakeModule = (take: number): string => `score-${take}.js`;

/** Whether a module (or a part of a split one) belongs to variation `take`. */
export const isScoreTakeModule = (name: string, take: number): boolean => {
  const whole = MODULE_PART_PATTERN.exec(name)?.[1] ?? name;
  return whole === scoreTakeModule(take);
};

/** Whether a module (or part) is a music variation's, other than score.js. */
export const isExtraScoreTakeModule = (name: string): boolean => /^score-[2-9]\.js(?:~[1-9][0-9]?)?$/.test(name);

export const EXTRA_SCORE_TAKES: readonly number[] = Array.from({ length: MAX_SCORE_TAKES - 1 }, (_, index) => index + 2);

const hasScenesModule = (names: readonly string[]): boolean => names.some((name) => name === SCENES_MODULE || name.startsWith(`${SCENES_MODULE}~`));

/** The variations a film has: 1 always, and each score-<n>.js of a film written scene by scene. */
export const scoreTakesPresent = (names: readonly string[]): number[] => [
  1,
  ...(hasScenesModule(names) ? EXTRA_SCORE_TAKES.filter((take) => names.some((name) => isScoreTakeModule(name, take))) : []),
];

/** Whether new variations can be asked for: only a film written scene by scene has them. */
export const takesCanBeAsked = (names: readonly string[]): boolean => hasScenesModule(names);

/** The variations with no module yet. */
export const freeScoreTakes = (names: readonly string[]): number[] => EXTRA_SCORE_TAKES.filter((take) => !names.some((name) => isScoreTakeModule(name, take)));

/** The variation that plays: the band's, while the film has it, else 1. */
export const pickedScoreTake = (record: LaidRecord, takes: readonly number[]): number => {
  const take = record.music?.take;
  return take !== undefined && takes.includes(take) ? take : 1;
};

/** The next two variations to ask for: the lowest with no module, other than the one the band names. */
export const nextScoreTakes = (names: readonly string[], record: LaidRecord): number[] =>
  freeScoreTakes(names)
    .filter((take) => take !== record.music?.take)
    .slice(0, 2);
