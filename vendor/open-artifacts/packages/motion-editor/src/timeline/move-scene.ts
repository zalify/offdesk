/**
 * Moving a scene to another place (the scene menu, Alt+Shift+Left / Right, a drag on the strip), as one undo
 * step. Voiceover lines inside the scenes that shift go with them; a move that would pull a line or music timed to
 * the scenes apart from its pictures is refused with why. Once the film has the new order, the playhead goes to the
 * moved scene and, when focus was on the strip, so does focus.
 */

import { videoFlags } from '../host/flags.ts';
import { announce } from '@openartifactsai/editor-kit';
import type { DocumentValue } from '@openartifactsai/live-store';
import { toast } from '@openartifactsai/ui';
import {
  SCENES_MODULE,
  RECUT_MODULE,
  placeScene,
  sourcePieces,
  serializeRecutRecord,
  parseRecutRecord,
  recordVersion,
  TIMELINE_SETTINGS,
  decodeFilm,
  isModuleDocument,
  isVideoSceneId,
  moduleDocumentPath,
  moveSceneTo,
  parseScenesFile,
  partSceneId,
  type ClockPart,
  type SceneMove,
} from '@openartifactsai/motion-core';
import { moduleDocuments, writeStep } from '../clips/edits.ts';
import { seekTo } from '../engine/actions.ts';
import { filmEngine } from '../engine/engine-context.ts';
import { filmSource } from '../host/live-film.ts';
import { showToolbarNote } from '../edit-tools/notes.ts';
import { useFilm, type FilmState } from '../stores/film.ts';
import { agentName, useWorking } from '../stores/working.ts';
import { hasNarrationCode, narrationAts, narrationAtsWrite } from '../voiceover/narration-code.ts';
import { recutUpToDate } from '../recut/trims.ts';
import { recordText } from '../tweaks/record-documents.ts';
import { canPlaceWithVoice, voiceAlongMove, type MovedScene } from './move-voice.ts';
import { musicHoldsMove, scoreCode } from './move-music.ts';
import { laidNow } from '../laid/state.ts';
import { listPlaceAfterMove } from './timeline-math.ts';
import { focusedSceneCard } from './scene-focus.ts';
import * as words from './words.ts';

const scenesText = (): string | null => {
  const document = filmSource.documents().get(moduleDocumentPath(SCENES_MODULE));
  return isModuleDocument(document) ? document.text : null;
};

const labelOf = (id: string | null): string => {
  const part = useFilm.getState().clock?.parts.find((each) => each.key === id);
  return part?.label ?? id ?? '';
};

const clockParts = (): readonly ClockPart[] => useFilm.getState().clock?.parts ?? [];

/** The scenes as played, a scene cut in parts counted once, in the film's own seconds. */
function playedScenes(parts: readonly ClockPart[]): MovedScene[] {
  const scenes: MovedScene[] = [];
  for (const part of parts) {
    const id = partSceneId(part);
    if (id === null) continue;
    const last = scenes[scenes.length - 1];
    if (last !== undefined && last.id === id) last.dur += part.filmDur;
    else scenes.push({ id, dur: part.filmDur });
  }
  return scenes;
}

const sceneOrder = (text: string): string[] => {
  const read = parseScenesFile(text);
  return read.ok ? read.file.scenes.map((scene) => scene.id) : [];
};

/** What a move of the scene at `index` to place `to` among the other parts would do, or why it cannot. */
export function sceneMove(index: number, to: number): SceneMove | string {
  if (!videoFlags().moveScenes) return words.SCENE_CANT_MOVE;
  const parts = clockParts();
  const part = parts[index];
  const id = part?.key ?? null;
  const text = scenesText();
  if (part === undefined || id === null || text === null) return words.SCENE_CANT_MOVE;
  if (!isVideoSceneId(id) || part.piece !== undefined) return words.MOVE_ONLY_VIDEO;
  // Hidden scenes and parts cut by hand are not in the list as `scenes.json` has it.
  const place = listPlaceAfterMove(parts, index, to, useFilm.getState().scenes?.scenes ?? []);
  if (place < 0) return words.SCENE_CANT_MOVE;
  const move = moveSceneTo(text, id, place);
  if (move === 'video') return words.MOVE_ONLY_VIDEO;
  if (typeof move === 'string') return words.SCENE_CANT_MOVE;
  return move;
}

/** The documents a move writes: `scenes.json`, and the narration code when lines go along; else why it is refused. */
function moveDocuments(move: SceneMove): Map<string, DocumentValue | null> | string {
  const film = decodeFilm(filmSource.documents());
  const before = playedScenes(clockParts());
  const order = sceneOrder(move.scenes);
  if (musicHoldsMove(scoreCode(film.modules), before, order, laidNow().items)) return words.MOVE_MUSIC;
  const along = voiceAlongMove(before, order, narrationAts(film), hasNarrationCode(film));
  if ('why' in along) return along.why === 'voice' ? words.MOVE_VOICE_ACROSS : words.MOVE_VOICE_UNREAD;
  const documents = moduleDocuments(new Map([[SCENES_MODULE, move.scenes]]));
  if (along.changes.length === 0) return documents;
  const narration = narrationAtsWrite(film, along.changes);
  if (narration === null) return words.MOVE_VOICE_UNREAD;
  documents.set(narration.path, { ...filmSource.documents().get(narration.path), ...narration.data });
  return documents;
}

/** The part whose card has focus on the strip, or `null`. */
export function focusedScenePart(): number | null {
  const card = focusedSceneCard();
  return card !== null && card.index < clockParts().length ? card.index : null;
}

/** Focus on the card of the part at `index`. */
export function focusSceneCard(index: number): void {
  document.querySelector<HTMLElement>(`[data-scene-button="${index}"]`)?.focus({ preventScroll: true });
}

const ON_STRIP = '[data-scene-button], [data-scene-menu], [data-scene-drag], [data-video-transport], [data-play-row]';
const LAND_WAIT_MS = 15_000;
let stopLanding: (() => void) | null = null;

/** Once the film plays the scenes in `order`, puts the playhead at the start of scene `id` and, when focus was on the strip or nowhere, focus on its card. */
function landOn(id: string, order: readonly string[], placed = false): void {
  stopLanding?.();
  const wanted = order.join('\n');
  const settle = (state: FilmState): boolean => {
    if (state.stage !== 'ready' || state.scenes === null || (!placed && state.scenes.scenes.map((scene) => scene.id).join('\n') !== wanted))
      return false;
    const parts = state.clock?.parts ?? [];
    // The list changes as soon as it is written; the parts once the stage has loaded the film in the new order.
    const played = placed ? parts.map((p) => p.key ?? '') : [...new Set(parts.flatMap((part) => partSceneId(part) ?? []))];
    if (placed && played.join('\n') !== wanted) return false;
    if (played.join('\n') !== order.filter((each) => played.includes(each)).join('\n')) return false;
    const index = parts.findIndex((part) => (placed ? part.key : partSceneId(part)) === id);
    const part = parts[index];
    if (part === undefined) return true;
    seekTo(part.playStart);
    const active = document.activeElement;
    if (active === null || active === document.body || active.closest(ON_STRIP) !== null) setTimeout(() => focusSceneCard(index), 0);
    return true;
  };
  if (settle(useFilm.getState())) return;
  const unsubscribe = useFilm.subscribe((state) => {
    if (settle(state)) stop();
  });
  const timer = setTimeout(() => stop(), LAND_WAIT_MS);
  const stop = (): void => {
    unsubscribe();
    clearTimeout(timer);
    if (stopLanding === stop) stopLanding = null;
  };
  stopLanding = stop;
}

interface OrderChange {
  id: string;
  was: string[];
  now: string[];
  documents: Map<string, DocumentValue | null>;
  placed: boolean;
}
function planSceneMove(index: number, to: number): OrderChange | string {
  const raw = scenesText(),
    state = useFilm.getState(),
    parts = clockParts();
  const id = parts[index]?.key;
  if (!videoFlags().moveScenes || !id || !raw || !state.scenes || state.film?.cut || index === to || to < 0 || to >= parts.length)
    return words.SCENE_CANT_MOVE;
  const text = recordText(RECUT_MODULE);
  if (recordVersion(text, 'scenes') === 'later' || !recutUpToDate()) return words.SCENE_CANT_MOVE;
  const recut = parseRecutRecord(text);
  // A clip that can move along with all its cues still has a direct edit.
  if (isVideoSceneId(id) && !parts[index]?.piece && !recut.scenes.some((row) => row.place)) {
    const move = sceneMove(index, to);
    if (typeof move !== 'string') {
      const documents = moveDocuments(move);
      if (typeof documents !== 'string') return { id, documents, was: sceneOrder(raw), now: sceneOrder(move.scenes), placed: false };
      if (documents !== words.MOVE_MUSIC) return documents;
    }
  }
  const was = parts.flatMap((p) => p.key ?? []);
  if (was.length !== parts.length || new Set(was).size !== was.length) return words.SCENE_CANT_MOVE;
  const now = was.toSpliced(index, 1).toSpliced(to, 0, id);
  const film = decodeFilm(filmSource.documents());
  const blocked = canPlaceWithVoice(parts, now, state.scenes.scenes, narrationAts(film), hasNarrationCode(film));
  if (blocked) return blocked === 'voice' ? words.MOVE_VOICE_ACROSS : words.MOVE_VOICE_UNREAD;
  const source = sourcePieces(state.scenes.scenes, recut).map((scene) => scene.id);
  const update = placeScene(recut, source, id, now[to + 1] ?? null);
  if (update === recut) return words.SCENE_CANT_MOVE;
  const documents = moduleDocuments(new Map([[RECUT_MODULE, serializeRecutRecord(update)]]));
  return { id, was, now, documents, placed: true };
}

/** Moves the scene at `index` one place earlier (-1) or later (1); `false` when it did not move, after saying why. */
export const moveScene = (index: number, step: -1 | 1): boolean => moveSceneToPlace(index, index + step);

/** Moves the scene at `index` to place `to` among the other parts (a drag on the strip); `false`, after saying why, when it did not. */
export function moveSceneToPlace(index: number, to: number): boolean {
  if (useWorking.getState().activity === 'working') {
    toast.add({ title: words.moveWhileWorking(agentName()) });
    return false;
  }
  const result = planSceneMove(index, to);
  if (typeof result === 'string') {
    toast.add({ title: result });
    return false;
  }
  const { id, now, was, documents, placed } = result;
  const before = now[now.indexOf(id) + 1] ?? null;
  // Undo and redo take turns: after an undo the scenes are as they were, after a redo as the move left them.
  let undone = false;
  const wrote = writeStep(documents, words.MOVE_SCENE, words.MOVE_STALE, {
    undo: words.MOVE_UNDONE,
    redo: words.MOVE_REDONE,
    then: () => {
      undone = !undone;
      landOn(id, undone ? was : now, placed);
    },
  });
  if (!wrote) return false;
  const name = labelOf(id);
  const said = before === null ? words.movedToEnd(name) : words.movedBefore(name, labelOf(before));
  announce(said);
  showToolbarNote({ key: `moved:${index}`, text: said });
  landOn(id, now, placed);
  return true;
}
