/**
 * A recorded scene after it went in: taking it back out (its files go too, unless a copy of it still plays them), and
 * moving, hiding or showing its face.
 */

import { announce } from '@openartifactsai/editor-kit';
import type { DocumentValue } from '@openartifactsai/live-store';
import { toast } from '@openartifactsai/ui';
import {
  FILM_SCRIPT_PATH,
  SCENES_MODULE,
  assetDocumentPath,
  filmFrame,
  hasFaceLine,
  isRecordingSceneId,
  moduleDocumentPath,
  parseRecordingModule,
  removeRecordingScene,
  restoreRecordingBlock,
  restoreRecordingScene,
  sceneModuleName,
  setRecordingFace,
  setRecordingFaceShape,
  recordingFaceShape,
  takeFilesId,
  isModuleDocument,
  type FacePlace,
  type RemovedRecording,
} from '@openartifactsai/motion-core';
import { pushUndo, type UndoDeclined } from '../engine/undo.ts';
import { filmSource, writeFilmDocuments, type FilmDocuments } from '../host/live-film.ts';
import { agentName, useWorking } from '../stores/working.ts';
import { addVideoAvailable } from '../clips/add-video.ts';
import { moduleDocuments, writeStep } from '../clips/edits.ts';
import { videoSceneFilm } from '../clips/remove-video.ts';
import { recordBusy } from './record.ts';
import * as words from './words.ts';

/** Whether the scene's menu offers to take this recording out: one recorded here, its module as the page wrote it. */
export const canRemoveRecording = (sceneId: string | null, documents: FilmDocuments = filmSource.documents()): boolean =>
  sceneId !== null && isRecordingSceneId(sceneId) && addVideoAvailable() && removeRecordingScene(videoSceneFilm(documents), sceneId) !== null;

/** The documents that take the scene out of the film as it is now; `null` when it can no longer go. */
function takeOut(sceneId: string): { changes: Map<string, DocumentValue | null>; removed: RemovedRecording } | null {
  const documents = filmSource.documents();
  const result = removeRecordingScene(videoSceneFilm(documents), sceneId);
  if (result === null) return null;
  const changes = moduleDocuments(new Map([[SCENES_MODULE, result.scenes], [sceneModuleName(sceneId), null]]), documents);
  if (result.removed.only) changes.set(FILM_SCRIPT_PATH, null);
  for (const name of result.removed.files) changes.set(assetDocumentPath(name), null);
  return { changes, removed: result.removed };
}

function putBack(removed: RemovedRecording, before: ReadonlyMap<string, DocumentValue | null>): UndoDeclined | undefined {
  if (useWorking.getState().activity === 'working') return { said: words.restoreBusy(agentName()), keep: true };
  const documents = filmSource.documents();
  const film = videoSceneFilm(documents);
  const block = restoreRecordingBlock(film, removed);
  if (block === 'taken') return { said: words.CHANGED_SINCE, keep: false };
  if (block !== null) return { said: words.NO_ROOM_TO_RESTORE, keep: true };
  const changes = new Map<string, DocumentValue | null>();
  if (removed.only) for (const [path, value] of before) changes.set(path, value);
  else {
    const scenes = restoreRecordingScene(film, removed);
    if (scenes === null) return { said: words.NO_ROOM_TO_RESTORE, keep: true };
    for (const [path, value] of moduleDocuments(new Map([[SCENES_MODULE, scenes], [sceneModuleName(removed.sceneId), removed.module]]), documents)) changes.set(path, value);
    for (const name of removed.files) {
      const path = assetDocumentPath(name);
      if (!documents.has(path)) changes.set(path, before.get(path) ?? null);
    }
  }
  return writeFilmDocuments(changes) ? undefined : { said: words.RESTORE_UNDO, keep: true };
}

function takeOutAgain(sceneId: string): UndoDeclined | undefined {
  if (useWorking.getState().activity === 'working') return { said: words.removeBusy(agentName()), keep: true };
  const out = takeOut(sceneId);
  if (out === null) return { said: words.CHANGED_SINCE, keep: false };
  return writeFilmDocuments(out.changes) ? undefined : { said: words.RESTORE_REDO, keep: true };
}

/** Takes the recorded scene out of the film, as one undo step; `false` when nothing was taken out. */
export function removeRecording(sceneId: string): boolean {
  if (useWorking.getState().activity === 'working') {
    toast.add({ title: words.removeBusy(agentName()) });
    return false;
  }
  if (recordBusy()) return false;
  const out = takeOut(sceneId);
  if (out === null) return false;
  const documents = filmSource.documents();
  const before = new Map<string, DocumentValue | null>([...out.changes.keys()].map((path) => [path, documents.get(path) ?? null]));
  if (!writeFilmDocuments(out.changes)) {
    toast.add({ title: words.SAVE_FAILED });
    return false;
  }
  pushUndo({ label: words.REMOVE_RECORDING, undo: () => putBack(out.removed, before), redo: () => takeOutAgain(sceneId) });
  announce(words.RECORDING_REMOVED);
  return true;
}

/** A recorded scene's face, when its module still has the face line: where it is, `null` while hidden. */
export function recordingFace(
  sceneId: string | null,
  documents: FilmDocuments = filmSource.documents(),
): { place: FacePlace | null; shape: 'circle' | 'square' } | null {
  if (sceneId === null || !isRecordingSceneId(sceneId)) return null;
  const module = documents.get(moduleDocumentPath(sceneModuleName(sceneId)));
  if (!isModuleDocument(module) || !hasFaceLine(module.text)) return null;
  const take = parseRecordingModule(module.text);
  if (take === null || take.id !== sceneId) return null;
  const face = take.face;
  if (face === null) {
    const filesId = /^(rec-[a-z0-9]{6})-1\.mp4$/.exec(take.parts[0]?.[0] ?? '')?.[1];
    return filesId !== undefined && documents.has(`assets/${filesId}-face.mp4`) ? { place: null, shape: recordingFaceShape(take) } : null;
  }
  return { place: { x: face.x, y: face.y, w: face.w }, shape: recordingFaceShape(take) };
}

/** The recorded scenes that show the same take's face as `sceneId` (itself first): pieces of one recording. */
export function faceScenes(sceneId: string, documents: FilmDocuments = filmSource.documents()): string[] {
  const own = documents.get(moduleDocumentPath(sceneModuleName(sceneId)));
  const take = isModuleDocument(own) ? parseRecordingModule(own.text) : null;
  const filesId = take === null ? null : takeFilesId(take);
  if (filesId === null) return [sceneId];
  const others: string[] = [];
  for (const [path, value] of documents) {
    if (!path.startsWith('modules/scene-rec-') || !isModuleDocument(value)) continue;
    const other = parseRecordingModule(value.text);
    if (other !== null && other.id !== sceneId && takeFilesId(other) === filesId && hasFaceLine(value.text)) others.push(other.id);
  }
  return [sceneId, ...others];
}

/**
 * Moves the face (`place`), hides it (`null`) or shows it again in its corner (`'corner'`) in each of `sceneIds`, as
 * one undo step.
 */
export function setFace(sceneIds: string | readonly string[], place: FacePlace | 'corner' | null): boolean {
  const documents = filmSource.documents();
  const scenes = documents.get(moduleDocumentPath(SCENES_MODULE));
  const frame = filmFrame(isModuleDocument(scenes) ? scenes.text : null);
  const texts = new Map<string, string>();
  for (const sceneId of typeof sceneIds === 'string' ? [sceneIds] : sceneIds) {
    const module = documents.get(moduleDocumentPath(sceneModuleName(sceneId)));
    if (!isModuleDocument(module)) continue;
    const text = setRecordingFace(module.text, place, frame);
    if (text !== null && text !== module.text) texts.set(sceneModuleName(sceneId), text);
  }
  if (texts.size === 0) return false;
  const label = place === null ? words.HIDE_FACE : place === 'corner' ? words.SHOW_FACE : words.MOVE_FACE;
  const was = typeof sceneIds === 'string' && typeof place === 'object' && place !== null ? recordingFace(sceneIds, documents)?.place ?? null : null;
  const says = was !== null && typeof place === 'object' && place !== null ? { undo: words.faceMoved(was, place, frame), redo: words.faceMoved(place, was, frame) } : undefined;
  if (!writeStep(moduleDocuments(texts, documents), label, words.CHANGED_SINCE, says)) return false;
  if (place === null) announce(words.FACE_HIDDEN);
  else if (place === 'corner') announce(words.FACE_SHOWN);
  else if (says !== undefined) announce(says.redo);
  return true;
}

/** Shows the face in a circle or a rounded square in each of `sceneIds`, as one undo step. */
export function setFaceShape(sceneIds: readonly string[], shape: 'circle' | 'square'): boolean {
  const documents = filmSource.documents();
  const texts = new Map<string, string>();
  for (const sceneId of sceneIds) {
    const module = documents.get(moduleDocumentPath(sceneModuleName(sceneId)));
    if (!isModuleDocument(module)) continue;
    const text = setRecordingFaceShape(module.text, shape);
    if (text !== null && text !== module.text) texts.set(sceneModuleName(sceneId), text);
  }
  if (texts.size === 0) return false;
  if (!writeStep(moduleDocuments(texts, documents), words.CHANGE_FACE_SHAPE, words.CHANGED_SINCE)) return false;
  announce(words.faceShapeLabel(shape));
  return true;
}
