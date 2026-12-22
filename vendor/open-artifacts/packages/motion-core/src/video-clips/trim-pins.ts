/**
 * What moving a video scene's start does to what is pinned to its moments: the titles on the scene and the pieces of
 * its own sound split off while the clip is muted. Each keeps the moment of footage it was on, so it moves by as much
 * as the start did; one that falls off the new start is cut, and dropped when too little of it is left.
 */

import { MAX_HAND_TITLE_TIME, handTitlesVersion, parseHandTitles, serializeHandTitles, type HandTitle } from '../records/hand-titles.ts';
import { MIN_TITLE_SECONDS } from '../records/hand-title-times.ts';
import { MAX_LAID_SECONDS, MIN_LAID_SECONDS, parseLaidRecord, serializeLaidRecord, type LaidItem } from '../records/laid.ts';
import { recordVersion } from '../records/common.ts';
import { roundToMs } from './form.ts';

const NEAR = 0.001;

const near = (a: number, b: number): boolean => Math.abs(a - b) < NEAR;

/** The title moved back by `shift` of the scene's seconds (a negative shift: the start moved earlier); `null`: dropped. */
function movedTitle(title: HandTitle, shift: number): HandTitle | null {
  if (title.from === undefined && title.to === undefined) return title;
  const to = title.to === undefined ? undefined : Math.min(MAX_HAND_TITLE_TIME, roundToMs(title.to - shift));
  if (shift > 0 && to !== undefined && to < MIN_TITLE_SECONDS) return null;
  // A title that ran from the scene's start now starts where the old start sits.
  let from = title.from !== undefined ? Math.max(0, roundToMs(title.from - shift)) : to !== undefined && shift < 0 ? roundToMs(-shift) : undefined;
  if (from !== undefined && to === MAX_HAND_TITLE_TIME && from > MAX_HAND_TITLE_TIME - MIN_TITLE_SECONDS) from = roundToMs(MAX_HAND_TITLE_TIME - MIN_TITLE_SECONDS);
  const { from: _from, to: _to, ...rest } = title;
  return { ...rest, ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) };
}

/**
 * `hand-titles.json` once the scene's start moved by `shift` of its own seconds; `undefined` when it stays as it is
 * (no move, no titles on the scene, or a record the page does not write).
 */
export function titlesAfterTrim(text: string | null, sceneId: string, shift: number): string | null | undefined {
  if (text === null || Math.abs(shift) < NEAR || handTitlesVersion(text) !== 'ours') return undefined;
  const titles = parseHandTitles(text);
  if (!titles.some((title) => title.scene === sceneId)) return undefined;
  let changed = false;
  const next = titles.flatMap((title) => {
    if (title.scene !== sceneId) return [title];
    const moved = movedTitle(title, shift);
    if (moved === null || moved.from !== title.from || moved.to !== title.to) changed = true;
    return moved === null ? [] : [moved];
  });
  if (!changed) return undefined;
  const written = serializeHandTitles(next);
  return written === text ? undefined : written;
}

/** How many of the scene's titles a move of its start by `shift` takes away (they sat wholly on the part trimmed off). */
export function titlesTrimmedOff(text: string | null, sceneId: string, shift: number): number {
  if (text === null || shift < NEAR || handTitlesVersion(text) !== 'ours') return 0;
  return parseHandTitles(text).filter((title) => title.scene === sceneId && movedTitle(title, shift) === null).length;
}

/** A piece of the scene's own sound, split off it while its clip is muted. */
const pinnedSound = (item: LaidItem, sceneId: string, asset: string): boolean =>
  item.kind === 'sound' && item.of === sceneId && item.scene === sceneId && item.asset === asset;

function withSpan(item: LaidItem, at: number, dur: number, from: number | undefined): LaidItem {
  const { from: _from, ...rest } = item;
  return { ...rest, at, dur, ...(from !== undefined && from > 0 ? { from } : {}) };
}

/**
 * `laid.json` once the scene's start moved from its video's second `starts[0]` to `starts[1]`, `shift` seconds as the
 * scene plays: the pieces of its own sound split off while it is muted keep their moment in the video. A piece that
 * began the scene and the start moved earlier grows to begin it still. `undefined` when it stays as it is.
 */
export function pinnedSoundsAfterTrim(text: string | null, sceneId: string, asset: string, starts: readonly [number, number], shift: number): string | undefined {
  if (text === null || Math.abs(shift) < NEAR || recordVersion(text, 'items') !== 'ours') return undefined;
  const record = parseLaidRecord(text);
  if (!record.mutes.some((mute) => mute.scene === sceneId && mute.asset === asset)) return undefined;
  let changed = false;
  const items = record.items.flatMap((item): LaidItem[] => {
    if (!pinnedSound(item, sceneId, asset)) return [item];
    let next: LaidItem | null;
    if (shift < 0 && item.at < NEAR && near(item.from ?? 0, starts[0])) next = withSpan(item, 0, roundToMs(Math.min(MAX_LAID_SECONDS, item.dur - shift)), roundToMs(starts[1]));
    else {
      const at = roundToMs(item.at - shift);
      if (at >= 0) next = withSpan(item, Math.min(MAX_LAID_SECONDS, at), item.dur, item.from);
      else {
        const from = roundToMs((item.from ?? 0) - at);
        const dur = roundToMs(item.dur + at);
        next = dur < MIN_LAID_SECONDS || from > MAX_LAID_SECONDS ? null : withSpan(item, 0, dur, from);
      }
    }
    if (next === null || !near(next.at, item.at) || !near(next.dur, item.dur) || !near(next.from ?? 0, item.from ?? 0)) changed = true;
    return next === null ? [] : [next];
  });
  if (!changed) return undefined;
  const written = serializeLaidRecord({ ...record, items });
  return written === null || written === text ? undefined : written;
}
