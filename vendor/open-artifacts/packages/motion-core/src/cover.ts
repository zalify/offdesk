import type { FilmClock } from './clock.ts';
import { isFiniteNumber, isPlainObject, type JsonObject } from './json.ts';
import { FILM_COLLECTION, isSceneId } from './names.ts';
import { partSceneId } from './records/recut-trims.ts';
import { filmSeconds, playSeconds } from './units.ts';

/**
 * `film/cover`: the frame the film's thumbnail is taken at. With `scene`, `at` is seconds into that scene as it was
 * written (before any trim or split), so the picture stays put when scenes are trimmed, retimed or moved; without, `at`
 * is the film's own time.
 */
export const FILM_COVER_PATH = `${FILM_COLLECTION}/cover`;

export interface FilmCover {
  scene?: string;
  at: number;
}

const toMs = (seconds: number): number => Math.round(seconds * 1000) / 1000;

export function readFilmCover(data: unknown): FilmCover | null {
  if (!isPlainObject(data) || data['v'] !== 1) return null;
  const at = data['at'];
  if (!isFiniteNumber(at) || at < 0) return null;
  const scene = data['scene'];
  if (scene !== undefined && !isSceneId(scene)) return null;
  return scene === undefined ? { at } : { scene, at };
}

export const filmCoverRecord = (cover: FilmCover): JsonObject => ({ v: 1, ...(cover.scene !== undefined ? { scene: cover.scene } : {}), at: cover.at });

export const sameCover = (a: FilmCover | null, b: FilmCover | null): boolean => a?.scene === b?.scene && a?.at === b?.at;

type Part = FilmClock['parts'][number];

/** Where in its scene a part begins. */
const startInScene = (part: Part): number => (part.piece?.from ?? 0) + (part.trimFrom ?? 0);

/** The frame at played second `time`, kept in its scene's own time when it falls in a scene. */
export function coverAtPlay(clock: FilmClock, time: number): FilmCover {
  const index = clock.partAtPlay(playSeconds(time));
  const part = clock.parts[index];
  const scene = part === undefined ? null : partSceneId(part);
  if (part === undefined || scene === null || time > part.playStart + part.playDur + 1e-6) {
    return { at: toMs(Math.max(0, clock.toFilm(playSeconds(time)))) };
  }
  const into = Math.max(0, time - part.playStart);
  const rate = part.playDur > 0 ? part.filmDur / part.playDur : 1;
  return { scene, at: toMs(startInScene(part) + into * rate) };
}

/**
 * The played second the cover is at, one frame inside the end of whatever holds it; `null` without a cover or when no
 * part shows its scene any more. A scene shown in several parts gives the part nearest the moment.
 */
export function coverPlayTime(clock: FilmClock, cover: FilmCover | null, fps: number): number | null {
  if (cover === null) return null;
  const frame = fps > 0 ? 1 / fps : 0;
  const before = (end: number, start: number): number => Math.max(start, end - frame);
  if (cover.scene === undefined) return Math.min(clock.toPlay(filmSeconds(cover.at)), before(clock.playTotal, 0));
  const away = (part: Part): number => {
    const start = startInScene(part);
    return Math.max(start - cover.at, cover.at - start - part.filmDur + 1e-6, 0);
  };
  let nearest: Part | undefined;
  for (const part of clock.parts) {
    if (partSceneId(part) !== cover.scene) continue;
    if (nearest === undefined || away(part) < away(nearest)) nearest = part;
  }
  if (nearest === undefined) return null;
  const rate = nearest.filmDur > 0 ? nearest.playDur / nearest.filmDur : 1;
  const into = Math.max(0, cover.at - startInScene(nearest)) * rate;
  return Math.min(nearest.playStart + into, before(nearest.playStart + nearest.playDur, nearest.playStart));
}
