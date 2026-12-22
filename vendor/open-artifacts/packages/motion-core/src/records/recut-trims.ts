/**
 * Trimming, splitting and joining scenes by hand, all kept in `recut.json`: the scene's code and `scenes.json` stay as
 * they are, and the player shows the stretch a trim keeps, or a split scene as pieces that are scenes of their own.
 */

import { setSceneOrder, inPlayOrder } from './scene-order.ts';
import { MAX_FILM_SECONDS } from '../limits.ts';
import { isSceneId } from '../names.ts';
import type { FilmSeconds, PlaySeconds } from '../units.ts';
import {
  MAX_RECUT_SCENES,
  MAX_SPLIT_SCENES,
  MIN_SHORT_SCENE_SECONDS,
  SCENE_DURATION_EPSILON,
  isAllowedRecutDuration,
  offPartEntries,
  recutByPart,
  recutExceedsFilmLimit,
  recutFromParts,
  trimSpan,
  trimmedLength,
  wholeLength,
  type GoneListedScene,
  type PartRecut,
  type RecutEntry,
  type RecutPart,
  type RecutPiece,
  type RecutRecord,
  type RecutTrim,
} from './recut.ts';

const round6 = (value: number): number => Math.round(value * 1e6) / 1e6;
const roundMs = (value: number): number => Math.round(value * 1000) / 1000;
const film = (value: number): FilmSeconds => value as FilmSeconds;

/** A scene of the list once the record's splits are made: a piece carries where it is cut from. */
export interface ListedPiece extends GoneListedScene {
  piece?: RecutPiece;
}

/**
 * The scenes with the record's splits made: a split scene becomes its pieces, in order, each at least 1 s long, at
 * most {@link MAX_SPLIT_SCENES} scenes in all. A split counts while its scene still lasts its `was` seconds. Every
 * piece of a split scene (the first one too, which keeps the scene's id) says where it starts in it.
 */
export function splitScenes(scenes: readonly GoneListedScene[], record: RecutRecord): ListedPiece[] {
  return inPlayOrder(sourcePieces(scenes, record), record, (scene) => scene.id);
}

/** The cut points on the original timeline, regardless of where a piece now plays. */
export function sourcePieces(scenes: readonly GoneListedScene[], record: RecutRecord): ListedPiece[] {
  if (scenes.some((scene) => !(scene.dur > 0))) return [...scenes];
  const ids = new Set(scenes.map((scene) => scene.id));
  const cuts: { id: string; of: string; was: number; at: number }[] = [];
  for (const entry of record.scenes) {
    if (entry.target.by !== 'id' || entry.split === undefined || ids.has(entry.target.id)) continue;
    ids.add(entry.target.id);
    cuts.push({ id: entry.target.id, ...entry.split });
  }
  cuts.sort((a, b) => a.at - b.at);
  let room = MAX_SPLIT_SCENES - scenes.length;
  const listed = scenes.flatMap((scene): ListedPiece[] => {
    const starts = [{ id: scene.id, at: 0 }];
    for (const cut of cuts) {
      const last = starts[starts.length - 1]!.at;
      const fits = cut.at - last >= MIN_SHORT_SCENE_SECONDS - 1e-9 && scene.dur - cut.at >= MIN_SHORT_SCENE_SECONDS - 1e-9;
      if (cut.of !== scene.id || Math.abs(cut.was - scene.dur) > SCENE_DURATION_EPSILON || !fits || room <= 0) continue;
      starts.push({ id: cut.id, at: cut.at });
      room -= 1;
    }
    if (starts.length === 1) return [scene];
    return starts.map((start, index) => ({
      ...scene,
      id: start.id,
      dur: round6((starts[index + 1]?.at ?? scene.dur) - start.at),
      piece: { of: scene.id, from: film(start.at), was: film(scene.dur) },
    }));
  });
  return listed;
}

/** The scene a part shows: for a piece of a split scene, the scene it was cut from. */
export const partSceneId = (part: Pick<RecutPart, 'key' | 'piece'>): string | null => part.piece?.of ?? part.key;

/**
 * The film the stage plays is made from this record: its scenes are the list's (split as the record splits them,
 * hidden ones left out) at their whole lengths, and each part shows the stretch the record trims it to. Until then a
 * change by hand waits, since it would be made against parts that are about to change.
 */
export function recutShownOnParts(record: RecutRecord, shown: readonly ListedPiece[] | null, parts: readonly RecutPart[]): boolean {
  if (shown === null || shown.length !== parts.length || parts.length === 0) return false;
  const values = recutByPart(record, parts);
  return parts.every((part, index) => {
    const scene = shown[index]!;
    const whole = wholeLength(part);
    const trim = values[index]!.trim ?? null;
    const span = trim === null ? null : trimSpan(trim, whole);
    return (
      scene.id === part.key &&
      Math.abs((scene.piece?.from ?? 0) - (part.piece?.from ?? 0)) < 1e-6 &&
      Math.abs(scene.dur - whole) <= SCENE_DURATION_EPSILON &&
      Math.abs((span?.[0] ?? 0) - (part.trimFrom ?? 0)) < 1e-6 &&
      Math.abs(trimmedLength(trim, whole) - part.filmDur) < 1e-6
    );
  });
}

/** A length scaled to a new stretch: the nearest of it and a millisecond either side that the bounds allow. */
function fittedLength(shown: number, wanted: number): number | undefined {
  return [wanted, roundMs(wanted + SCENE_DURATION_EPSILON), roundMs(wanted - SCENE_DURATION_EPSILON)].find((length) => isAllowedRecutDuration(shown, length));
}

/** A trim of a scene `whole` long to `[from, to]` (ms), or `null` when that keeps all of it or too little. */
function trimOf(whole: number, from: number, to: number): RecutTrim | null {
  const trim: RecutTrim = { was: film(whole), from: film(roundMs(from)), to: film(Math.min(whole, roundMs(to))) };
  return trimSpan(trim, whole) === null ? null : trim;
}

/**
 * The record with the part at `index` showing only seconds `from` to `to` of its whole scene (all of it again when
 * that is the whole), playing at the pace it plays at now. The same record when it cannot: no such scene, too little
 * kept, or the film would run past 36000 s (10 hours).
 */
export function setSceneTrim(record: RecutRecord, parts: readonly RecutPart[], index: number, from: number, to: number): RecutRecord {
  const part = parts[index];
  if (part === undefined || part.key === null) return record;
  const whole = wholeLength(part);
  const trim = trimOf(whole, from, to);
  const keepsAll = Math.abs(from) <= SCENE_DURATION_EPSILON && Math.abs(to - whole) <= SCENE_DURATION_EPSILON;
  if (trim === null && !keepsAll) return record;
  const values = recutByPart(record, parts);
  const current = values[index]!;
  const shown = trimmedLength(trim, whole);
  let dur: PartRecut['dur'] = null;
  if (current.dur !== null) {
    const length = fittedLength(shown, roundMs((shown * current.dur.v) / current.dur.was));
    if (length === undefined) return record;
    dur = Math.abs(length - shown) <= SCENE_DURATION_EPSILON ? null : { was: film(shown), v: length as PlaySeconds };
  }
  values[index] = { ...current, trim, dur };
  const next = recutFromParts(parts, values, record.about, offPartEntries(record, parts));
  return recutExceedsFilmLimit(next, parts) && !recutExceedsFilmLimit(record, parts) ? record : next;
}

/** What trimming needs of a part: as {@link RecutPart}, with the seconds it plays over now. */
export interface TrimPart extends RecutPart {
  playDur: number;
}

/** A voice line, in the film's own seconds: where it starts and how long it speaks. */
export interface VoiceSpan {
  at: number;
  dur: number;
}

/** How far each end of a part may go, in seconds of its whole scene: `[earliest, latest]` for its start and its end. */
export interface TrimLimits {
  start: [number, number];
  end: [number, number];
}

/**
 * Where the start and the end of the part at `index` may be trimmed to: at least 1 s of play kept, the film no longer
 * than 36000 s (10 hours), and the voice lines that start in it kept whole. `filmStart`: where the part's shown
 * stretch starts in the film's own seconds (the lines are given in those).
 */
export function trimLimits(parts: readonly TrimPart[], index: number, filmStart = 0, lines: readonly VoiceSpan[] = []): TrimLimits | null {
  const part = parts[index];
  if (part === undefined || !(part.playDur > 0)) return null;
  const from = part.trimFrom ?? 0;
  const to = from + part.filmDur;
  const pace = part.filmDur / part.playDur;
  const least = MIN_SHORT_SCENE_SECONDS * Math.max(1, pace);
  const total = parts.reduce((sum, other) => sum + other.playDur, 0);
  const room = Math.max(0, MAX_FILM_SECONDS - SCENE_DURATION_EPSILON - total) * pace;
  const sceneStart = filmStart - from;
  const spoken = lines.filter((line) => line.at >= filmStart - SCENE_DURATION_EPSILON && line.at < filmStart + part.filmDur);
  const voiceFrom = spoken.length === 0 ? Infinity : Math.min(...spoken.map((line) => line.at - sceneStart));
  const voiceTo = spoken.length === 0 ? -Infinity : Math.max(...spoken.map((line) => line.at - sceneStart + line.dur * pace));
  const up = (value: number): number => Math.ceil(value * 1000 - 1e-6) / 1000 + 0;
  const down = (value: number): number => Math.floor(value * 1000 + 1e-6) / 1000;
  return {
    start: [Math.min(from, up(Math.max(0, from - room))), Math.max(from, down(Math.min(to - least, voiceFrom)))],
    end: [Math.min(to, up(Math.max(from + least, voiceTo))), Math.max(to, Math.min(wholeLength(part), down(to + room)))],
  };
}

/** An id for a new piece of scene `id`: `<id>-part2`, `-part3`… (the id cut to 25 characters), not yet taken. */
export function freeSplitId(id: string, taken: Iterable<string>): string | null {
  const used = new Set(taken);
  for (let count = 2; count < 100; count += 1) {
    const candidate = `${id.slice(0, 25)}-part${count}`;
    if (!used.has(candidate)) return candidate;
  }
  return null;
}

/** Why a part cannot be split: a piece would be under 1 s (`place`), or anything else (`other`). */
export type SplitRefusal = 'place' | 'other';

/**
 * The record with the part at `index` cut in two `at` seconds into its whole scene (seconds as its Start and End
 * count them, trimmed or not), the second piece taking the id `newId`. Each piece keeps its share of the trim and of the length set by hand, and the name; only the first keeps
 * the entrance. `listed`: the scenes as played (pieces counted), hidden ones too; `most`: the most scenes allowed.
 */
export function splitRecutPart(
  record: RecutRecord,
  parts: readonly RecutPart[],
  index: number,
  at: number,
  newId: string,
  listed: readonly ListedPiece[],
  most: number = MAX_SPLIT_SCENES,
): { record: RecutRecord } | { why: SplitRefusal } {
  const part = parts[index];
  if (part === undefined || part.key === null || !isSceneId(newId) || listed.length >= Math.min(most, MAX_SPLIT_SCENES)) return { why: 'other' };
  if (listed.some((scene) => scene.id === newId) || record.scenes.some((entry) => entry.target.by === 'id' && entry.target.id === newId)) return { why: 'other' };
  const values = recutByPart(record, parts);
  const current = values[index]!;
  const whole = wholeLength(part);
  const trimFrom = part.trimFrom ?? 0;
  const source: RecutPiece = part.piece ?? { of: part.key, from: film(0), was: film(whole) };
  const cut = roundMs(source.from + at);
  const firstWhole = round6(cut - source.from);
  const secondWhole = round6(whole - firstWhole);
  const shownEnd = trimFrom + part.filmDur;
  const piece = (key: string, start: number, length: number, from: number, to: number, before: number | null): { part: RecutPart; value: PartRecut } | null => {
    if (to - from < MIN_SHORT_SCENE_SECONDS - 1e-9) return null;
    const trim = trimOf(length, from, to);
    const shown = trimmedLength(trim, length);
    let dur: PartRecut['dur'] = null;
    if (current.dur !== null) {
      const wanted = before === null ? roundMs((shown * current.dur.v) / current.dur.was) : round6(current.dur.v - before);
      const fitted = fittedLength(shown, wanted);
      if (fitted === undefined) return null;
      dur = { was: film(shown), v: fitted as PlaySeconds };
    }
    const { whole: _whole, trimFrom: _from, ...rest } = part;
    return {
      part: { ...rest, key, filmDur: film(length), piece: { ...source, from: film(start) } },
      value: {
        ...(key === part.key && current.place ? { place: current.place } : {}),
        trim,
        dur,
        name: current.name,
        enter: key === newId ? null : (current.enter ?? null),
      },
    };
  };
  const first = piece(part.key, source.from, firstWhole, trimFrom, firstWhole, null);
  const second = first && piece(newId, cut, secondWhole, 0, shownEnd - firstWhole, first.value.dur?.v ?? null);
  if (first === null || second === null) return { why: 'place' };
  const nextParts = parts.toSpliced(index, 1, first.part, second.part);
  const nextValues = values.toSpliced(index, 1, first.value, second.value);
  const raw = recutFromParts(nextParts, nextValues, record.about, offPartEntries(record, parts));
  // The split follows its first half even if the scene was dragged to the end.
  let next = raw;
  if (current.place) {
    const positions = new Map(
      record.scenes.flatMap((row) => (row.target.by === 'id' && row.place ? [[row.target.id, row.place.was] as const] : [])),
    );
    const ids = listed.map((row) => row.id);
    const original = [...ids].sort((a, b) => (positions.get(a) ?? ids.indexOf(a)) - (positions.get(b) ?? ids.indexOf(b)));
    const add = (rows: string[]) => rows.flatMap((id) => (id === part.key ? [id, newId] : [id]));
    next = setSceneOrder(raw, add(original), add(ids));
  }
  const fits = next.scenes.length <= MAX_RECUT_SCENES && recutExceedsFilmLimit(next, nextParts) === recutExceedsFilmLimit(record, parts);
  return fits ? { record: next } : { why: 'other' };
}

/** The part after the one at `index` is another piece of the same split scene: something added after it would land inside that scene. */
export function splitGoesOn(parts: readonly Pick<RecutPart, 'piece'>[], index: number): boolean {
  const of = parts[index]?.piece?.of;
  return of !== undefined && parts[index + 1]?.piece?.of === of;
}

/** The part at `index` is the piece right after the part before it, cut from the same scene: the two can be joined. */
export function joinsPrevious(parts: readonly RecutPart[], index: number): boolean {
  const before = parts[index - 1];
  const part = parts[index];
  if (before?.piece === undefined || part?.piece === undefined || part.piece.of !== before.piece.of) return false;
  return Math.abs(before.piece.from + wholeLength(before) - part.piece.from) <= SCENE_DURATION_EPSILON;
}

/**
 * The record with the piece at `index` joined to the one before it: one part from the first one's start to the
 * second one's end, as trimmed. A length set by hand stays only when both played at the same pace. `null` when they
 * cannot be joined.
 */
export function joinRecutParts(record: RecutRecord, parts: readonly RecutPart[], index: number): RecutRecord | null {
  if (!joinsPrevious(parts, index)) return null;
  const values = recutByPart(record, parts);
  const before = parts[index - 1]!;
  const after = parts[index]!;
  const first = values[index - 1]!;
  const second = values[index]!;
  const beforeWhole = wholeLength(before);
  const afterWhole = wholeLength(after);
  const whole = round6(beforeWhole + afterWhole);
  const from = first.trim === null || first.trim === undefined ? 0 : first.trim.from;
  const to = beforeWhole + (second.trim === null || second.trim === undefined ? afterWhole : second.trim.to);
  const trim = trimOf(whole, from, to);
  const shown = trimmedLength(trim, whole);
  let dur: PartRecut['dur'] = null;
  if (first.dur !== null && second.dur !== null && Math.abs(first.dur.v / first.dur.was - second.dur.v / second.dur.was) <= 0.01) {
    const length = fittedLength(shown, round6((shown * (first.dur.v + second.dur.v)) / (first.dur.was + second.dur.was)));
    if (length !== undefined) dur = { was: film(shown), v: length as PlaySeconds };
  }
  const { trimFrom: _from, ...rest } = before;
  const joined: RecutPart = { ...rest, filmDur: film(whole), whole: film(whole) };
  const nextParts = parts.toSpliced(index - 1, 2, joined);
  const nextValues = values.toSpliced(index - 1, 2, { ...first, trim, dur });
  const next = recutFromParts(nextParts, nextValues, record.about, offPartEntries(record, parts));
  return recutExceedsFilmLimit(next, nextParts) && !recutExceedsFilmLimit(record, parts) ? null : next;
}

/** The record's entries are the same, in any order. */
export function sameRecutEntries(a: RecutRecord, b: RecutRecord): boolean {
  const keys = (record: RecutRecord): string => JSON.stringify(record.scenes.map((entry) => JSON.stringify(entry)).sort());
  return keys(a) === keys(b);
}

/** The ids the record and the list already use, so a new piece's id is free of both. */
export const takenSceneIds = (record: RecutRecord, listed: readonly GoneListedScene[]): string[] => [
  ...listed.map((scene) => scene.id),
  ...record.scenes.flatMap((entry: RecutEntry) => (entry.target.by === 'id' ? [entry.target.id] : [])),
];
