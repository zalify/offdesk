import { isPlainObject } from '../json.ts';
import { SCENE_ID_PATTERN } from '../names.ts';
import type { LaidRecord } from './laid.ts';

export const MAX_FX_EDITS = 64;
export const MAX_VISIBLE_CUES = 200;
export const MAX_FX_TIME = 36_000;
export const MIN_BAND_SECONDS = 0.3;
export const semitoneRate = (n = 0): number => Math.pow(2, Math.max(-12, Math.min(12, n)) / 12);

/** The scene, sound, pitch and time it was written at identify one gesture in the score. */
export interface SoundCue {
  scene: string;
  sound: string;
  note?: number;
  t: number;
}

export interface SoundAdjustment {
  by?: number;
  level?: number;
  pitch?: number;
  as?: string;
  off?: true;
}
export type SoundEdit = SoundCue & SoundAdjustment;

function soundName(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const patch = value.startsWith('@') ? value.substring(1) : value;
  return patch.length > 0 && patch.length <= 54 && !/[^a-z0-9-]/.test(patch);
}
const inRange = (v: unknown, a: number, b: number): v is number => typeof v === 'number' && v >= a && v <= b;

export const soundCueId = (cue: SoundCue): string => JSON.stringify([cue.scene, cue.sound, cue.note ?? null, cue.t]);

export function parseSoundCue(value: unknown): SoundCue | null {
  if (!isPlainObject(value)) return null;
  const { scene, sound, t, note } = value;
  if (
    typeof scene !== 'string' ||
    (!SCENE_ID_PATTERN.test(scene) && !/^_\d{1,2}$/.test(scene)) ||
    !soundName(sound) ||
    !inRange(t, -3, MAX_FX_TIME)
  )
    return null;
  if (note !== undefined && (!inRange(note, 1, 127) || !Number.isInteger(note))) return null;
  return { scene, t, sound, ...(typeof note === 'number' ? { note } : {}) };
}

export function readSoundEdits(values: unknown): SoundEdit[] {
  const valid: SoundEdit[] = [];
  const seen = new Set<string>();
  if (!Array.isArray(values)) return valid;
  for (const value of values.slice(0, MAX_FX_EDITS)) {
    const cue = parseSoundCue(value);
    if (!cue || !isPlainObject(value) || seen.has(soundCueId(cue))) continue;
    const { by, pitch, level, as, off } = value;
    if (by !== undefined && !inRange(by, -MAX_FX_TIME, MAX_FX_TIME)) continue;
    if (pitch !== undefined && (!inRange(pitch, -12, 12) || !Number.isInteger(pitch))) continue;
    if (level !== undefined && !inRange(level, 0, 1)) continue;
    if (as !== undefined && !soundName(as)) continue;
    if (off !== undefined && off !== true) continue;
    const item: SoundEdit = { ...cue };
    if (typeof by === 'number' && by !== 0) item.by = by;
    if (typeof pitch === 'number' && pitch !== 0) item.pitch = pitch;
    if (typeof level === 'number' && level !== 1) item.level = level;
    if (typeof as === 'string' && as !== cue.sound) item.as = as;
    if (off === true) item.off = true;
    if (Object.keys(item).length === Object.keys(cue).length) continue;
    valid.push(item);
    seen.add(soundCueId(cue));
  }
  return valid;
}

export const adjustmentFor = (record: LaidRecord, cue: SoundCue): SoundEdit | undefined =>
  record.fx?.find((edit) => soundCueId(edit) === soundCueId(cue));

/** A null change resets this sound, including a deletion. Null result means no slot left. */
export function setSoundEdit(record: LaidRecord, cue: SoundCue, change: SoundAdjustment | null): LaidRecord | null {
  const { fx = [], ...rest } = record;
  const index = fx.findIndex((edit) => soundCueId(edit) === soundCueId(cue));
  const next = [...fx];
  const original = parseSoundCue(cue);
  if (original === null) return record;
  const updated: SoundEdit = { ...original, ...(index < 0 ? {} : fx[index]), ...change };
  if (updated.level !== undefined) updated.level = Math.round(Math.max(0, Math.min(1, updated.level)) * 100) / 100;
  if (updated.pitch !== undefined) updated.pitch = Math.max(-12, Math.min(12, Math.round(updated.pitch)));
  if (updated.by !== undefined) updated.by = Math.round(updated.by * 100) / 100;
  const entry = change === null ? undefined : readSoundEdits([updated])[0];
  if (index >= 0) next.splice(index, 1);
  if (entry) next.splice(index < 0 ? next.length : index, 0, entry);
  if (next.length > MAX_FX_EDITS) return null;
  return next.length ? { ...rest, fx: next } : rest;
}

export function mergeEffects(base: SoundEdit[] = [], next: SoundEdit[] = [], live: SoundEdit[] = []): SoundEdit[] {
  const entries = (list: SoundEdit[]) => new Map(list.map((e) => [soundCueId(e), e]));
  const a = entries(base),
    b = entries(next),
    result = entries(live);
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    if (JSON.stringify(a.get(key)) !== JSON.stringify(result.get(key))) continue;
    const entry = b.get(key);
    if (!entry) result.delete(key);
    else result.set(key, entry);
  }
  return [...result.values()].slice(0, MAX_FX_EDITS);
}

/** A small timing revision can leave several possible matches for repeated hits. Match in time
 * order with a one-to-one assignment that minimises motion and the number of unmatched edits. */
export function assignEffects(cues: readonly SoundCue[], edits: readonly SoundEdit[]): Map<string, SoundEdit> {
  const result = new Map<string, SoundEdit>();
  const family = (c: SoundCue) => JSON.stringify([c.scene, c.sound, c.note ?? null]);
  const buckets = new Map<string, { sources: Map<string, SoundCue>; changes: SoundEdit[] }>();
  for (const edit of edits.slice(0, MAX_FX_EDITS)) {
    const id = family(edit);
    const bucket = buckets.get(id) ?? { sources: new Map<string, SoundCue>(), changes: [] as SoundEdit[] };
    bucket.changes.push(edit);
    buckets.set(id, bucket);
  }
  for (const cue of cues) buckets.get(family(cue))?.sources.set(soundCueId(cue), cue);
  for (const { sources, changes } of buckets.values()) {
    if (!sources.size) continue;
    const order = (a: SoundCue, b: SoundCue) => a.t - b.t;
    const sounds = [...sources.values()].sort(order);
    const pending = changes.sort(order);
    const columns = sounds.length + 1;
    const trace = new Uint8Array(columns * (pending.length + 1));
    let previous = new Float64Array(columns);
    for (let row = 1; row <= pending.length; row++) {
      const cost = new Float64Array(columns);
      cost[0] = row * 150;
      for (let col = 1; col < columns; col++) {
        const distance = Math.abs(pending[row - 1]!.t - sounds[col - 1]!.t);
        const pair = distance <= 0.500001 ? previous[col - 1]! + distance * 100 : Infinity;
        const skip = cost[col - 1]!;
        const drop = previous[col]! + 150;
        cost[col] = Math.min(pair, skip, drop);
        trace[row * columns + col] = pair <= skip && pair <= drop ? 2 : drop < skip ? 1 : 0;
      }
      previous = cost;
    }
    let column = columns - 1;
    let row = pending.length;
    while (column && row) {
      const choice = trace[row * columns + column];
      if (choice === 2) result.set(soundCueId(sounds[column - 1]!), pending[row - 1]!);
      if (choice !== 0) row--;
      if (choice !== 1) column--;
    }
  }
  return result;
}
