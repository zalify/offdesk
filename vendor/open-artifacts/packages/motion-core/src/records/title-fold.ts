/**
 * When the agent folds a trim or length set on the page into a scene of its own (the record's entry goes away and the
 * scene now lasts what the page made it), the hand titles on that scene are moved into its new seconds, so each stays
 * where it was seen. Pure.
 */

import { MAX_HAND_TITLE_TIME, parseHandTitles, serializeHandTitles } from './hand-titles.ts';
import { MIN_TITLE_SECONDS, fitTitleTimes, roundTitleTime, titlesOnScene } from './hand-title-times.ts';
import { MAX_SCENE_DURATION_SCALE, MIN_SCENE_DURATION_SCALE, type RecutEntry, type RecutRecord } from './recut.ts';

/** How a scene's seconds changed when its entry was folded in: `whole` before, of which `start` on and `kept` long, times `rate`. */
export interface FoldedScene {
  whole: number;
  start: number;
  kept: number;
  rate: number;
}

const idOf = (entry: RecutEntry): string | undefined => (entry.target.by === 'id' ? entry.target.id : undefined);

/**
 * The scenes whose trim or length was in `before` and is gone from `after` while the scene (`lengths`: each scene's
 * own length now) no longer lasts its whole length. A scene split by hand, or a piece of one, is left alone.
 */
export function foldedScenes(before: RecutRecord, after: RecutRecord, lengths: ReadonlyMap<string, number>): Map<string, FoldedScene> {
  const out = new Map<string, FoldedScene>();
  const splitOf = new Set(before.scenes.flatMap((entry) => (entry.split === undefined ? [] : [entry.split.of])));
  for (const entry of before.scenes) {
    const id = idOf(entry);
    if (id === undefined || entry.split !== undefined || splitOf.has(id)) continue;
    const later = after.scenes.filter((other) => idOf(other) === id);
    const trimGone = entry.trim !== undefined && !later.some((other) => other.trim !== undefined);
    const lengthGone = entry.dur !== undefined && !later.some((other) => other.dur !== undefined);
    const whole = entry.trim?.was ?? entry.dur?.was ?? 0;
    const now = lengths.get(id);
    if ((!trimGone && !lengthGone) || now === undefined || Math.abs(now - whole) <= (trimGone ? 0.015 : 0.001)) continue;
    const kept = entry.trim === undefined ? whole : Math.max(0, Math.min(entry.trim.to, whole) - entry.trim.from);
    const rate = lengthGone && entry.dur !== undefined && Math.abs(entry.dur.was - kept) < 0.001 && kept > 0 ? entry.dur.v / kept : 1;
    out.set(id, {
      whole,
      start: trimGone && entry.trim !== undefined && kept !== whole ? entry.trim.from : 0,
      kept,
      rate: rate >= MIN_SCENE_DURATION_SCALE && rate <= MAX_SCENE_DURATION_SCALE ? rate : 1,
    });
  }
  return out;
}

/** `titles` (the titles file) with the titles of each folded scene moved into its new seconds; the same text when none move. */
export function titlesAfterFold(titles: string | null, before: RecutRecord, after: RecutRecord, lengths: ReadonlyMap<string, number>): string | null {
  if (titles === null) return titles;
  const list = parseHandTitles(titles);
  if (list.every((title) => title.from === undefined && title.to === undefined)) return titles;
  const folded = foldedScenes(before, after, lengths);
  if (folded.size === 0) return titles;
  let changed = false;
  const next = list.map((title) => {
    const scene = folded.get(title.scene);
    if (scene === undefined) return title;
    const fitted = fitTitleTimes(title, scene.whole, titlesOnScene(list, title));
    const end = scene.start + scene.kept;
    // A title wholly outside the stretch kept stays as it is: it no longer shows either way.
    if ((fitted.from ?? 0) >= end || (fitted.to ?? Infinity) <= scene.start) return title;
    const moved = (time: number): number => roundTitleTime(Math.min(MAX_HAND_TITLE_TIME, (Math.min(end, Math.max(scene.start, time)) - scene.start) * scene.rate));
    const from = fitted.from === undefined ? undefined : moved(fitted.from);
    const to = fitted.to === undefined ? undefined : Math.min(MAX_HAND_TITLE_TIME, Math.max(moved(fitted.to), roundTitleTime((from ?? 0) + MIN_TITLE_SECONDS)));
    if (from === title.from && to === title.to) return title;
    changed = true;
    return { ...title, ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) };
  });
  return changed ? serializeHandTitles(next) : titles;
}
