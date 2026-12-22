/**
 * Trimming, splitting and joining drawn scenes by hand, all written to `recut.json` (video scenes trim and split their
 * video instead, `clips/edits.ts`). Each change is one undo step that puts the record back only while nothing else
 * has changed it since.
 */

import { videoFlags } from '../host/flags.ts';
import { uiText } from '../i18n/labels.ts';
import { announce } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import {
  TUNED_MODULE,
  HAND_TITLES_MODULE,
  LAID_MODULE,
  parseLaidRecord,
  parseHandTitles,
  readTuning,
  RECUT_MODULE,
  SCENE_SETTINGS,
  freeSplitId,
  goneSceneIds,
  joinRecutParts,
  joinsPrevious,
  parseRecutRecord,
  partSceneId,
  recutShownOnParts,
  sameRecutEntries,
  serializeRecutRecord,
  setSceneTrim,
  splitRecutPart,
  takenSceneIds,
  trimLimits,
  wholeLength,
  type RecutRecord,
  type TrimLimits,
  type TrimPart,
} from '@openartifactsai/motion-core';
import { moduleDocuments, writeStep, type StepSays } from '../clips/edits.ts';
import { sceneClip } from '../clips/scene-clip.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useVoiceover } from '../voiceover/store.ts';
import { OVERLAP_AFTER_TRIM, watchVoiceOverlap } from '../voiceover/overlap.ts';
import { useWorking } from '../stores/working.ts';
import { readRecord, refusesLaterRecord } from '../tweaks/record-documents.ts';
import { clockParts, listedPieces, listedScenes } from './actions.ts';
import { recutParts } from './lapsed.ts';
import * as words from './words.ts';

/** The playhead stays this far inside a scene to split it or trim to it, in seconds as played. */
const EDGE_ROOM = 0.5;
/** Each piece of a split keeps at least this long, as played. */
const SHORTEST_PIECE = 1;

const record = (): RecutRecord => readRecord(RECUT_MODULE, parseRecutRecord);

/** The parts as the record counts them, with the seconds each plays over now. */
export function trimParts(): TrimPart[] {
  const clock = clockParts();
  return recutParts(clock, listedScenes()).map((part, index) => ({ ...part, playDur: clock[index]?.playDur ?? part.filmDur }));
}

/** The part at `index` is a drawn scene (or a piece of one) that can be trimmed and split by hand. */
export function isDrawnPart(index: number): boolean {
  const part = clockParts()[index];
  return part !== undefined && part.key !== null && sceneClip(partSceneId(part)) === null;
}

/** The film on show is made from the record as it is now, so a change made against its parts lands where it should. */
export function recutUpToDate(): boolean {
  if (useFilm.getState().stage !== 'ready') return false;
  const listed = listedPieces();
  const now = record();
  const hidden = listed === null ? new Set<string>() : goneSceneIds(now, listed);
  return recutShownOnParts(now, listed === null ? null : listed.filter((scene) => !hidden.has(scene.id)), trimParts());
}

function writeRecut(next: RecutRecord, label: string, stale: string, says: StepSays): boolean {
  if (refusesLaterRecord(RECUT_MODULE, 'scenes')) return false;
  return writeStep(moduleDocuments(new Map([[RECUT_MODULE, serializeRecutRecord(next)]])), label, stale, says);
}

/** Where the part at `index` starts and ends in its whole scene, and how far each end may go; `null` for none. */
export function partTrim(index: number): { from: number; to: number; whole: number; limits: TrimLimits } | null {
  const parts = trimParts();
  const part = parts[index];
  const start = clockParts()[index]?.filmStart ?? 0;
  const clock = useFilm.getState().clock;
  const spoken = clock ? (useVoiceover.getState().lines ?? []).map((line) => ({ at: clock.toFilm(line.at), dur: line.dur })) : [];
  const limits = trimLimits(parts, index, start, spoken);
  if (part === undefined || limits === null) return null;
  const from = part.trimFrom ?? 0;
  return { from, to: from + part.filmDur, whole: wholeLength(part), limits };
}

/** Shows only seconds `from` to `to` of the part's whole scene; all of it again for its whole length. */
export function trimPart(index: number, from: number, to: number): boolean {
  if (!isDrawnPart(index)) return false;
  if (useWorking.getState().activity === 'working') {
    sayWhy(uiText('Wait for the current changes to finish before trimming.'));
    return false;
  }
  const range = partTrim(index)?.limits;
  if (range && (from > range.start[1] + 1e-3 || to < range.end[0] - 1e-3)) {
    const bare = trimLimits(trimParts(), index);
    sayWhy(
      bare && (range.start[1] < bare.start[1] || range.end[0] > bare.end[0])
        ? uiText('A voiceover line plays there. Move the line first.')
        : words.CANT_TRIM,
    );
    return false;
  }
  if (!recutUpToDate()) {
    toast.add({ title: words.STILL_UPDATING });
    return false;
  }
  const now = record();
  const parts = trimParts();
  const next = setSceneTrim(now, parts, index, from, to);
  if (sameRecutEntries(next, now)) {
    const current = partTrim(index);
    const same = current !== null && Math.abs(current.from - from) < 1e-3 && Math.abs(current.to - to) < 1e-3;
    if (!same) toast.add({ title: words.CANT_TRIM });
    return same;
  }
  if (!writeRecut(next, words.TRIM, words.TRIM_STALE, { undo: words.TRIM_UNDONE, redo: words.TRIM_REDONE })) return false;
  watchVoiceOverlap(OVERLAP_AFTER_TRIM);
  announce(words.trimmedTo(to - from));
  return true;
}

/** Seconds into the part's whole scene the playhead is at, when it is at least half a second inside the part. */
function playheadInPart(index: number): number | null {
  const part = clockParts()[index];
  if (part === undefined || !(part.playDur > 0)) return null;
  const into = usePlayback.getState().time - part.playStart;
  if (into < EDGE_ROOM - 1e-6 || into > part.playDur - EDGE_ROOM + 1e-6) return null;
  return (part.trimFrom ?? 0) + (into * part.filmDur) / part.playDur;
}

/** Trims the part's start (or end) to the playhead. */
export function trimToPlayhead(index: number, edge: 'start' | 'end'): boolean {
  const at = playheadInPart(index);
  const current = partTrim(index);
  if (at === null || current === null) {
    toast.add({ title: words.TRIM_HERE_WHY });
    return false;
  }
  return edge === 'start' ? trimPart(index, at, current.to) : trimPart(index, current.from, at);
}

/** Why the part at `index` cannot be split at the playhead now, or `null` when it can. */
export function recutSplitWhy(index: number): words.SplitWhy | null {
  return splitWith(index, false);
}

function splitWith(index: number, write: boolean): words.SplitWhy | null {
  const part = clockParts()[index];
  if (!videoFlags().splitScenes || part === undefined || !isDrawnPart(index)) return 'other';
  if (!recutUpToDate()) return 'wait';
  if (Math.min(part.filmDur, part.playDur) < 2 * SHORTEST_PIECE) return 'short';
  const at = playheadInPart(index);
  if (at === null) return 'place';
  const now = record();
  const listed = listedPieces();
  const id = partSceneId(part);
  if (readRecord(TUNED_MODULE, readTuning).some((row) => row.scene === id)) return 'controls';
  if (
    readRecord(HAND_TITLES_MODULE, parseHandTitles).some((row) => row.scene === id) ||
    readRecord(LAID_MODULE, parseLaidRecord).items.some((row) => row.scene === id || row.of === id)
  )
    return 'layers';
  const newId = id === null || listed === null ? null : freeSplitId(id, takenSceneIds(now, listed));
  if (newId === null || listed === null) return 'other';
  const result = splitRecutPart(now, trimParts(), index, at, newId, listed);
  if ('why' in result) return result.why === 'place' ? 'near' : 'other';
  if (!write) return null;
  if (!writeRecut(result.record, words.SPLIT, words.SPLIT_STALE, { undo: words.SPLIT_UNDONE, redo: words.SPLIT_REDONE })) return 'other';
  announce(words.SCENE_SPLIT);
  return null;
}

/** Splits the part at the playhead; why not, said and shown, when it cannot. */
export function splitPart(index: number): boolean {
  const why = splitWith(index, true);
  if (why !== null) sayWhy(words.SPLIT_WHY[why]);
  return why === null;
}

export function sayWhy(said: string): void {
  announce(said);
  toast.add({ title: said });
}

/** The part at `index` has a piece of the same scene right before it (`previous`) or right after it (`next`). */
export function canJoin(index: number, side: 'previous' | 'next'): boolean {
  return videoFlags().splitScenes && joinsPrevious(trimParts(), side === 'previous' ? index : index + 1);
}

/** Why the part cannot be joined with that neighbour now, or `null`. */
export function joinWhy(index: number, side: 'previous' | 'next'): string | null {
  if (useWorking.getState().activity === 'working') return words.JOIN_LATER;
  if (!canJoin(index, side)) return words.CANT_JOIN;
  if (!recutUpToDate()) return words.STILL_UPDATING;
  return null;
}

/** Joins the part with the piece of the same scene before or after it, as one undo step. */
export function joinPart(index: number, side: 'previous' | 'next'): boolean {
  const why = joinWhy(index, side);
  const next = why === null ? joinRecutParts(record(), trimParts(), side === 'previous' ? index : index + 1) : null;
  if (next === null) {
    sayWhy(why ?? words.CANT_JOIN);
    return false;
  }
  if (!writeRecut(next, words.JOIN, words.JOIN_STALE, { undo: words.JOIN_UNDONE, redo: words.JOIN_REDONE })) return false;
  announce(words.PARTS_JOINED);
  return true;
}
