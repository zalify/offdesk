/**
 * Trimming and splitting a video scene by hand (and adding one, `add-video.ts`). Each is one change of several documents (the scene's module,
 * `scenes.json`, maybe `recut.json` and a new module) written at once, and one undo step that puts them back only
 * while nothing else has changed them since.
 */

import { uiText } from '../i18n/labels.ts';
import { announce } from '@openartifactsai/editor-kit';
import type { DocumentValue } from '@openartifactsai/live-store';
import { toast } from '@openartifactsai/ui';
import {
  HAND_TITLES_MODULE,
  LAID_MODULE,
  MODULES_COLLECTION,
  RECUT_MODULE,
  TUNED_MODULE,
  readTuning,
  retimeTuning,
  tuningText,
  RETOUCHED_MODULE,
  SCENES_MODULE,
  isModuleDocument,
  moduleDocumentPath,
  sceneModuleName,
  pinnedSoundsAfterTrim,
  splitClipScene,
  titlesAfterTrim,
  titlesTrimmedOff,
  trimClipScene,
  type ClipSceneTexts,
  type ClipSplitBlock,
} from '@openartifactsai/motion-core';
import { pushUndo, type UndoDeclined } from '../engine/undo.ts';
import { filmSource, writeFilmDocuments, type FilmDocuments } from '../host/live-film.ts';
import { toastOnce } from '../player/toasts.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { agentName, useWorking } from '../stores/working.ts';
import { recordText } from '../tweaks/record-documents.ts';
import { knownClipLength, sceneClip } from './scene-clip.ts';
import { OVERLAP_AFTER_TRIM, watchVoiceOverlap } from '../voiceover/overlap.ts';
import * as words from './words.ts';

export type Changes = Map<string, DocumentValue | null>;

/** Two stored values say the same: a module by its text, anything else as JSON. */
function sameDocument(a: DocumentValue | null | undefined, b: DocumentValue | null | undefined): boolean {
  if (a == null || b == null) return a == null && b == null;
  if (isModuleDocument(a) && isModuleDocument(b)) return a.text === b.text && a.kind === b.kind;
  return JSON.stringify(a) === JSON.stringify(b);
}

const stillIs = (documents: FilmDocuments, state: Changes): boolean => [...state].every(([path, value]) => sameDocument(documents.get(path), value));

function moduleValue(documents: FilmDocuments, name: string, text: string | null): DocumentValue | null {
  if (text === null) return null;
  const current = documents.get(moduleDocumentPath(name));
  return { ...(isModuleDocument(current) ? current : { kind: name.endsWith('.json') ? 'json' : 'js' }), text };
}

/** The module documents for these texts (`null`: no module), keeping each module's other fields. */
export function moduleDocuments(modules: ReadonlyMap<string, string | null>, documents: FilmDocuments = filmSource.documents()): Changes {
  return new Map([...modules].map(([name, text]) => [moduleDocumentPath(name), moduleValue(documents, name, text)]));
}

/** Puts `next` in place of `expected`; declines while the agent works, or when something else changed it since. */
function swap(expected: Changes, next: Changes, stale: string, working: string): UndoDeclined | undefined {
  if (useWorking.getState().activity === 'working') return { said: working, keep: true };
  if (!stillIs(filmSource.documents(), expected)) return { said: stale, keep: false };
  if (!writeFilmDocuments(next)) return { said: words.NOT_WRITTEN, keep: true };
  return undefined;
}

/** What an undo step says once it has put things back (`undo`) or made them again (`redo`). */
export interface StepSays {
  undo: string;
  redo: string;
  /** Runs once an undo or a redo has written. */
  then?: () => void;
  /** More documents the undo writes with what it puts back, read as it runs (what the film has lost since). */
  alsoBack?: () => Changes;
}

function saying(declined: UndoDeclined | undefined, said: string | undefined, then?: () => void): UndoDeclined | undefined {
  if (declined === undefined && said !== undefined) announce(said);
  if (declined === undefined) then?.();
  return declined;
}

/** Writes the documents at once and makes them one undo step; `false` when the page could not write them. */
export function writeStep(next: ReadonlyMap<string, DocumentValue | null>, label: string, stale: string, says?: StepSays): boolean {
  const documents = filmSource.documents();
  const before: Changes = new Map();
  const after: Changes = new Map();
  for (const [path, value] of next) {
    const was = documents.get(path) ?? null;
    if (sameDocument(was, value)) continue;
    before.set(path, was);
    after.set(path, value);
  }
  if (after.size === 0) return true;
  if (!writeFilmDocuments(after)) {
    toast.add({ title: words.NOT_WRITTEN });
    return false;
  }
  pushChangeStep(before, after, label, stale, says);
  return true;
}

/** What changed in the film's documents since `then`: each changed path as it was then, and as it is now. */
export function changesSince(then: FilmDocuments): { before: Changes; after: Changes } {
  const now = filmSource.documents();
  const before: Changes = new Map();
  const after: Changes = new Map();
  for (const path of new Set([...then.keys(), ...now.keys()])) {
    const was = then.get(path) ?? null;
    const is = now.get(path) ?? null;
    if (sameDocument(was, is)) continue;
    before.set(path, was);
    after.set(path, is);
  }
  return { before, after };
}

const withAlso = (back: Changes, also: (() => Changes) | undefined): Changes => {
  const more = also?.();
  return more === undefined || more.size === 0 ? back : new Map([...more, ...back]);
};

/** Makes documents already written one undo step: undo puts `before` back, redo writes `after` again. */
export function pushChangeStep(before: Changes, after: Changes, label: string, stale: string, says?: StepSays): void {
  pushUndo({
    label,
    undo: () => saying(swap(after, withAlso(before, says?.alsoBack), stale, words.UNDO_WHILE_WORKING(agentName())), says?.undo, says?.then),
    redo: () => saying(swap(before, after, stale, words.REDO_WHILE_WORKING(agentName())), says?.redo, says?.then),
  });
}

const textChanges = (sceneId: string, texts: ClipSceneTexts): Map<string, string | null> =>
  new Map([
    [SCENES_MODULE, texts.scenes],
    [sceneModuleName(sceneId), texts.module],
    [RECUT_MODULE, texts.recut],
  ]);

/** Plays the scene's video from `from` to `to` (its own seconds); `false` when nothing could be written. */
export function trimScene(sceneId: string, from: number, to: number, number: number): boolean {
  const clip = sceneClip(sceneId);
  if (clip === null) return false;
  const result = trimClipScene(clip.texts, clip.form, from, to, { length: knownClipLength(clip.ref) });
  if (!result.ok) {
    if (result.reason === 'long') toastOnce(words.TRIM_TOO_LONG);
    else if (result.reason === 'past-end') toastOnce(words.TRIM_PAST_END);
    return false;
  }
  if (result.texts === clip.texts) return true;
  const changes = textChanges(sceneId, result.texts);
  // Titles and the pieces of its muted sound keep their moment in the footage: they move with the start.
  const part = useFilm.getState().clock?.parts.find((candidate) => candidate.key === sceneId);
  const shift = (result.from - clip.form.from) / clip.form.speed;
  const tuned = readTuning(recordText(TUNED_MODULE));
  if (shift && tuned.some((row) => row.scene === sceneId && row.keys)) {
    changes.set(TUNED_MODULE, tuningText(retimeTuning(tuned, sceneId, (t) => t - shift)));
  }
  const titles = titlesAfterTrim(recordText(HAND_TITLES_MODULE), sceneId, shift);
  if (titles !== undefined) changes.set(HAND_TITLES_MODULE, titles);
  const played = part !== undefined && part.filmDur > 0 ? part.playDur / part.filmDur : 1;
  const laid = pinnedSoundsAfterTrim(recordText(LAID_MODULE), sceneId, clip.form.asset, [clip.form.from, result.from], shift * played);
  if (laid !== undefined) changes.set(LAID_MODULE, laid);
  const gone = titlesTrimmedOff(recordText(HAND_TITLES_MODULE), sceneId, shift);
  if (!writeStep(moduleDocuments(changes), words.TRIM, words.TRIM_STALE)) return false;
  watchVoiceOverlap(OVERLAP_AFTER_TRIM);
  announce(words.sceneTrimmed(number));
  if (gone > 0) toast.add({ title: words.titlesTrimmedOff(gone) });
  return true;
}

export type SplitBlock = ClipSplitBlock | 'wait' | 'controls';

/** The scene's own second the playhead is at, or `null` when it is not in the scene. */
function playheadInScene(sceneId: string): number | null {
  const part = useFilm.getState().clock?.parts.find((candidate) => candidate.key === sceneId);
  if (part === undefined || !(part.playDur > 0)) return null;
  const into = usePlayback.getState().time - part.playStart;
  return into < 0 || into > part.playDur ? null : (into * part.filmDur) / part.playDur;
}

function splitWith(sceneId: string, write: boolean): SplitBlock | null {
  const clip = sceneClip(sceneId);
  if (clip === null) return 'other';
  if (readTuning(recordText(TUNED_MODULE)).some((row) => row.scene === sceneId)) return 'controls';
  const documents = filmSource.documents();
  const listed = useFilm.getState().scenes?.scenes.find((scene) => scene.id === sceneId);
  const part = useFilm.getState().clock?.parts.find((candidate) => candidate.key === sceneId);
  // The film on show is behind the documents (a change is still loading): its playhead says nothing yet.
  if (useFilm.getState().stage !== 'ready' || listed === undefined || part === undefined || Math.abs(listed.dur - part.filmDur) > 0.001) return 'wait';
  const prefix = `${MODULES_COLLECTION}/`;
  const modules = new Set([...documents.keys()].flatMap((path) => (path.startsWith(prefix) ? [path.slice(prefix.length)] : [])));
  const retouched = documents.get(moduleDocumentPath(RETOUCHED_MODULE));
  const film = { modules, retouched: isModuleDocument(retouched) ? retouched.text : null };
  const result = splitClipScene(clip.texts, clip.form, film, playheadInScene(sceneId) ?? Number.NaN);
  if (!result.ok) return result.reason;
  if (!write) return null;
  const changes = textChanges(sceneId, result.split.texts);
  changes.set(sceneModuleName(result.split.id), result.split.module);
  if (!writeStep(moduleDocuments(changes), words.SPLIT, words.SPLIT_STALE)) return 'other';
  announce(words.SPLIT_DONE);
  return null;
}

/** Why the scene cannot be split at the playhead now, or `null`. */
export const splitBlock = (sceneId: string): SplitBlock | null => splitWith(sceneId, false);

/** Splits the scene at the playhead; why not, said aloud, when it cannot. */
export function splitScene(sceneId: string): boolean {
  const block = splitWith(sceneId, true);
  if (block !== null) announceSplitBlock(block);
  return block === null;
}

export const splitBlockWords = (block: SplitBlock): string => {
  switch (block) {
    case 'place':
      return words.SPLIT_PLACE;
    case 'wait':
      return words.SPLIT_WAIT;
    case 'controls':
      return uiText('This scene has controls you changed, so it can\u2019t be split. Reset them to split it.');
    case 'looks':
      return words.SPLIT_LOOKS;
    case 'bare':
      return words.SPLIT_BARE;
    case 'other':
      return words.SPLIT_OTHER;
    default: {
      const never: never = block;
      return never;
    }
  }
};

export function announceSplitBlock(block: SplitBlock): void {
  const said = splitBlockWords(block);
  announce(said);
  toast.add({ title: said });
}
