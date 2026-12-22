/**
 * A caption list as the page reads and writes it, by key: a video scene's (its SAID line, changed in one undo step
 * together with every split part of the same video that shows the same captions), a heard take's words
 * (`take:<id>`) or a laid video's lines (`row:<id>`), both kept in laid.json.
 */

import { useMemo } from 'react';
import { announce } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import {
  MODULES_COLLECTION,
  SAID_LINES_HARD_MAX,
  SCENE_MODULE_PREFIX,
  clipCaptionLang,
  clipSceneCaptions,
  MAX_LAID_LINES,
  isModuleDocument,
  laidSaidFields,
  laidTextFits,
  laidVideoStart,
  rowOfCaptionsKey,
  sceneModuleName,
  serializeLaidRecord,
  sharedCaptionChanges,
  takeCaptionsOf,
  takeOfCaptionsKey,
  takeSaidSpan,
  upsertLaidItem,
  withTakeSaid,
  withTakeWords,
  moduleDocumentPath,
  type CaptionPart,
  type ClockPart,
  type LaidPart,
  type LaidRecord,
  type SaidLine,
} from '@openartifactsai/motion-core';
import { changeLaid, laidBlock, laidNow, laidParts, useLaidParts, useLaidRecord } from '../laid/state.ts';
import { filmSource, type FilmDocuments } from '../host/live-film.ts';
import { useFilm } from '../stores/film.ts';
import { useWorking } from '../stores/working.ts';
import { moduleDocuments, writeStep } from '../clips/edits.ts';
import { sceneClip, useFilmDocuments } from '../clips/scene-clip.ts';
import { captionClock, placedCaptions, type CaptionClock, type TimelineCaption } from './timing.ts';
import * as words from './words.ts';

export interface SceneCaptions {
  /** The list's key: a scene's id, `take:<id>` or `row:<id>`. */
  sceneId: string;
  /** All the video's captions, in its own seconds (a split part shares them). */
  lines: SaidLine[];
  clock: CaptionClock;
  asset: string;
  /** A take's words, not a scene's. */
  take?: true;
  /** The language they are in, when the scene says. */
  lang?: string;
}

/** The scene's captions, or `null` when it is not a video scene that can show them. */
export function sceneCaptions(sceneId: string | null, part: ClockPart | undefined, documents: FilmDocuments = filmSource.documents()): SceneCaptions | null {
  if (sceneId === null || part === undefined) return null;
  const clip = sceneClip(sceneId, documents);
  if (clip === null) return recordedCaptions(sceneId, part, documents);
  const spot = clipSceneCaptions(clip.texts.module);
  const clock = captionClock(clip.form, part);
  if (spot === null || clock === null) return null;
  const lang = clipCaptionLang(clip.texts.module);
  return { sceneId, lines: spot.lines, clock, asset: clip.form.asset, ...(lang === undefined ? {} : { lang }) };
}

/** A scene recorded on the page reads its voice's own lines, over the stretch of the take it plays. */
function recordedCaptions(sceneId: string, part: ClockPart, documents: FilmDocuments): SceneCaptions | null {
  const module = documents.get(moduleDocumentPath(sceneModuleName(sceneId)));
  const span = isModuleDocument(module) ? takeSaidSpan(module.text, sceneId, part.filmDur) : null;
  if (span === null || !(part.playDur > 0)) return null;
  return { sceneId, lines: span.lines, clock: { span: { from: span.from, to: span.to }, clip: { start: part.playStart, from: span.from, speed: part.filmDur / part.playDur } }, asset: span.voice };
}

/** The scenes' modules by name, as the page has them now. */
function sceneModules(documents: FilmDocuments): Map<string, string> {
  const prefix = `${MODULES_COLLECTION}/${SCENE_MODULE_PREFIX}`;
  const modules = new Map<string, string>();
  for (const [path, value] of documents) if (path.startsWith(prefix) && isModuleDocument(value)) modules.set(path.slice(MODULES_COLLECTION.length + 1), value.text);
  return modules;
}

/** A heard take's words as a caption list, or `null` when it is not heard. */
export function takeCaptionList(key: string, record: LaidRecord, parts: readonly LaidPart[]): SceneCaptions | null {
  const take = takeCaptionsOf(record, parts, key);
  if (take === null) return null;
  return { sceneId: key, lines: take.lines, clock: { span: take.span, clip: { start: take.start, from: take.span.from, speed: 1 } }, asset: take.item.asset ?? '', take: true };
}

/** A laid video's lines as a caption list, in the file's own seconds; `null` when it is no video on the timeline. */
export function rowCaptionList(key: string, record: LaidRecord, parts: readonly LaidPart[]): SceneCaptions | null {
  const id = rowOfCaptionsKey(key);
  const item = id === null ? undefined : record.items.find((each) => each.id === id);
  const start = item === undefined ? null : laidVideoStart(item, parts);
  if (item === undefined || start === null) return null;
  const from = item.from ?? 0;
  const lines = [...(item.said ?? [])].sort((a, b) => a.at - b.at);
  return { sceneId: key, lines, clock: { span: { from, to: from + item.dur }, clip: { start, from, speed: 1 } }, asset: item.asset ?? '', ...(item.lang === undefined ? {} : { lang: item.lang }) };
}

/** The caption list a laid.json key names (a take's words or a laid video's lines), or `null` for a scene's key. */
export function laidCaptionList(key: string, record: LaidRecord, parts: readonly LaidPart[]): SceneCaptions | null {
  if (takeOfCaptionsKey(key) !== null) return takeCaptionList(key, record, parts);
  if (rowOfCaptionsKey(key) !== null) return rowCaptionList(key, record, parts);
  return null;
}

const isLaidKey = (key: string): boolean => takeOfCaptionsKey(key) !== null || rowOfCaptionsKey(key) !== null;

/** {@link sceneCaptions} for the scene with this id as the clock plays it, kept current; for a laid.json key, its list. */
export function useSceneCaptions(sceneId: string | null): SceneCaptions | null {
  const documents = useFilmDocuments();
  const part = useFilm((s) => s.clock?.parts.find((candidate) => candidate.key === sceneId));
  const record = useLaidRecord();
  const parts = useLaidParts();
  const laid = sceneId !== null && isLaidKey(sceneId);
  return useMemo(
    () => (laid && sceneId !== null ? laidCaptionList(sceneId, record, parts) : sceneCaptions(sceneId, part, documents)),
    [laid, sceneId, record, parts, part, documents],
  );
}

/** Every video scene's captions on the timeline, in order. */
export function filmCaptions(parts: readonly ClockPart[], documents: FilmDocuments): TimelineCaption[] {
  return parts
    .flatMap((part) => {
      const scene = sceneCaptions(part.key, part, documents);
      return scene === null ? [] : placedCaptions(scene.lines, scene.clock, scene.lang);
    })
    .sort((a, b) => a.at - b.at);
}

export type CaptionChange = 'done' | 'busy' | 'gone' | 'full';

const PROBLEM: Record<Exclude<CaptionChange, 'done'>, string> = {
  busy: words.CHANGE_BUSY,
  gone: words.CHANGE_GONE,
  full: words.CHANGE_FULL,
};

/** The other clip scenes' modules, for captions their parts share. */
function clipParts(documents: FilmDocuments): CaptionPart[] {
  const prefix = `${MODULES_COLLECTION}/${SCENE_MODULE_PREFIX}`;
  const parts: CaptionPart[] = [];
  for (const [path, value] of documents) {
    if (!path.startsWith(prefix) || !path.endsWith('.js') || !isModuleDocument(value)) continue;
    const sceneId = path.slice(prefix.length, -'.js'.length);
    const clip = sceneClip(sceneId, documents);
    if (clip !== null) parts.push({ name: sceneModuleName(sceneId), text: value.text, asset: clip.form.asset });
  }
  return parts;
}

/**
 * Gives the scene the captions `edit` makes of its own (with the stretch it plays), in one undo step; `said` is
 * announced once written. Says why not when it cannot: the agent at work, the captions changed, or too many.
 */
export function changeCaptions(sceneId: string, edit: (lines: readonly SaidLine[], scene: SceneCaptions) => SaidLine[] | null, said?: string): CaptionChange {
  const result = writeCaptions(sceneId, edit);
  if (result === 'done') {
    if (said !== undefined) announce(said);
    else if (rowOfCaptionsKey(sceneId) !== null) announce(words.CAPTIONS_SAVED);
  } else toast.add({ title: PROBLEM[result] });
  return result;
}

function writeCaptions(sceneId: string, edit: (lines: readonly SaidLine[], scene: SceneCaptions) => SaidLine[] | null): CaptionChange {
  if (useWorking.getState().activity === 'working') return 'busy';
  if (takeOfCaptionsKey(sceneId) !== null) return writeTakeWords(sceneId, edit);
  if (rowOfCaptionsKey(sceneId) !== null) return writeRowLines(sceneId, edit);
  const documents = filmSource.documents();
  const part = useFilm.getState().clock?.parts.find((candidate) => candidate.key === sceneId);
  const scene = sceneCaptions(sceneId, part, documents);
  if (scene === null) return 'gone';
  const next = edit(scene.lines, scene);
  if (next === null) return 'gone';
  if (next.length > SAID_LINES_HARD_MAX) return 'full';
  const module = sceneClip(sceneId, documents)?.texts.module;
  if (module === undefined) {
    const recorded = withTakeSaid(sceneModules(documents), sceneId, next, sceneModuleName);
    if (recorded === null) return 'gone';
    return writeStep(moduleDocuments(recorded, documents), words.CAPTIONS, words.CAPTIONS_STALE, words.CAPTION_STEP_SAYS) ? 'done' : 'gone';
  }
  const changes = sharedCaptionChanges({ name: sceneModuleName(sceneId), text: module, asset: scene.asset }, clipParts(documents), next);
  if (changes === null) return 'gone';
  return writeStep(moduleDocuments(changes, documents), words.CAPTIONS, words.CAPTIONS_STALE, words.CAPTION_STEP_SAYS) ? 'done' : 'gone';
}

/** A take's words changed in laid.json, in one undo step. */
function writeTakeWords(key: string, edit: (lines: readonly SaidLine[], scene: SceneCaptions) => SaidLine[] | null): CaptionChange {
  if (laidBlock() !== null) return 'busy';
  const id = takeOfCaptionsKey(key) ?? '';
  const scene = takeCaptionList(key, laidNow(), laidParts());
  const next = scene === null ? null : edit(scene.lines, scene);
  if (next === null) return 'gone';
  if (withTakeWords(laidNow(), id, next) === null) return 'full';
  const written = changeLaid(words.RECORDED_VOICE_CAPTIONS, (record) => withTakeWords(record, id, next) ?? record);
  return written === null ? 'gone' : 'done';
}

/** A laid video's lines changed in laid.json, in one undo step; too many lines, or a file past its size, is full. */
function writeRowLines(key: string, edit: (lines: readonly SaidLine[], scene: SceneCaptions) => SaidLine[] | null): CaptionChange {
  if (laidBlock() !== null) return 'busy';
  const id = rowOfCaptionsKey(key) ?? '';
  const scene = rowCaptionList(key, laidNow(), laidParts());
  const next = scene === null ? null : edit(scene.lines, scene);
  if (next === null) return 'gone';
  const withLines = (record: LaidRecord): LaidRecord | null => {
    const found = record.items.find((item) => item.id === id);
    if (found === undefined) return null;
    const { said: _said, lang, ...rest } = found;
    return upsertLaidItem(record, { ...rest, ...laidSaidFields(next, lang) });
  };
  const made = withLines(laidNow());
  if (made === null) return 'gone';
  const text = serializeLaidRecord(made);
  if (next.length > MAX_LAID_LINES || text === null || !laidTextFits(text)) return 'full';
  const written = changeLaid(words.CAPTIONS, (record) => withLines(record) ?? record);
  return written === null ? 'gone' : 'done';
}

/** Whether captions can be changed now; says why not when they cannot. */
export function captionsOpen(): boolean {
  if (useWorking.getState().activity !== 'working') return true;
  toast.add({ title: words.BUSY });
  return false;
}
