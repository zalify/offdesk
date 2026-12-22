/**
 * Adding a video from a file: pick a file, choose the part to keep, and it is converted to an MP4 that fits the
 * upload limit, stored, and added as a scene that shows it (after the chosen scene, else last). A film with nothing
 * in it yet becomes a film of scenes with this one. One undo step takes the scene back out.
 */

import { videoFlags } from '../host/flags.ts';
import { create } from 'zustand';
import { announce } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import type { DocumentValue } from '@openartifactsai/live-store';
import {
  ASSETS_COLLECTION,
  FILM_SCRIPT_PATH,
  MIN_CLIP_SCENE_SECONDS,
  MAX_LAID_SECONDS,
  MODULES_COLLECTION,
  SCENES_MODULE,
  TIMELINE_SETTINGS,
  addVideoRoom,
  addVideoScene,
  cleanSaidText,
  partTimedCaptions,
  saidLinesFit,
  splitSaidText,
  timeSaidLines,
  timeSaidToSpeech,
  type CaptionCueRead,
  type SaidLine,
  assetDocumentPath,
  isFilmScriptDocument,
  isModuleDocument,
  moduleDocumentPath,
  newVideoSceneId,
  roundToMs,
  sceneModuleName,
  videoSceneAsset,
  type AddVideoBlock,
  type AddVideoFilm,
  type LaidItem,
} from '@openartifactsai/motion-core';
import { prepareVideo } from '../footage/prepare.ts';
import { VideoPartError, readVideoFile, type VideoFileFacts } from '@openartifactsai/motion-export';
import { filmSource, type FilmDocuments } from '../host/live-film.ts';
import { maybeSession } from '../host/session.ts';
import { agentName, editingShown, useWorking } from '../stores/working.ts';
import { moduleDocuments, writeStep } from './edits.ts';
import { addBlock as rowBlock, layVideoPart, replaceBlock, swapLaidVideo } from '../laid/add.ts';
import * as laidWords from '../laid/words.ts';
import { rowsNow } from '../laid/rows.ts';
import { hearSpeech } from './speech.ts';
import * as words from './words.ts';

/** What a file chooser and a drop take. */
export const VIDEO_FILE_ACCEPT = 'video/*,.mov,.m4v,.mp4,.webm,.mkv';
/** With photos too. */
export const MEDIA_FILE_ACCEPT = `${VIDEO_FILE_ACCEPT},image/png,image/jpeg,image/webp,image/gif,image/avif,image/svg+xml,.png,.jpg,.jpeg,.webp,.gif,.avif,.svg`;
export const PHOTO_FILE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/avif,image/svg+xml,.png,.jpg,.jpeg,.webp,.gif,.avif,.svg';
/** Photos can be added too. */
export const ADD_PHOTOS = videoFlags().addClips;
/** The most files one add takes. */
export const ADD_AT_ONCE = 12;
const VIDEO_EXTENSIONS = /\.(mov|m4v|mp4|webm|mkv)$/i;

export const isVideoFileLike = (file: { name: string; type: string }): boolean => file.type.startsWith('video/') || VIDEO_EXTENSIONS.test(file.name);

type Phase = 'pick' | 'reading' | 'choose' | 'photo' | 'batch' | 'preparing' | 'saving' | 'added';

/** What an add put in: the first scene (from 1), whether the film was blank, how many, and of what. */
export interface AddedMedia {
  scene: number;
  /** The scene the focus goes to once the dialog closes (the first one added). */
  sceneId?: string;
  blank: boolean;
  count?: number;
  photo?: boolean;
  /** Every one added is a video. */
  videos?: boolean;
  /** Laid on its own row at the playhead, not added as a scene. */
  row?: boolean;
}

/** What the dialog was opened to add. */
export type AddKind = 'video' | 'photo';

/** A photo picked to add: its picture read, its length and words chosen. */
export interface PickedPhoto {
  file: Blob;
  /** An object URL, for the preview. */
  url: string;
  width: number;
  height: number;
  /** Enough is see-through to show it inset; and how light it is. */
  logo: boolean;
  light: number;
  /** Seconds it shows, and what it shows (for screen readers). */
  length: number;
  desc: string;
}

/** One of several files picked at once: what it is and how much of it goes in, or why it is left out. */
export interface BatchFile {
  /** Stays with the file when rows move. */
  key: number;
  file: File;
  kind: AddKind | null;
  /** Seconds it adds; 0 when it is left out. */
  seconds: number;
  /** For a video, where the part it adds starts in the file. */
  start: number;
  /** Why it is left out, or `null`. */
  skip: string | null;
  facts: VideoFileFacts | null;
  /** For a photo, what it shows (for screen readers). */
  desc: string;
}

/** What happened to one file of several once the add is over: not added (`off`), or added without its sound. */
export interface BatchNote {
  key: number;
  name: string;
  said: string;
  off: boolean;
}

export interface AddVideoState {
  open: boolean;
  /** The scene to put it after; `null`: last. */
  after: string | null;
  phase: Phase;
  file: File | null;
  /** An object URL of the file, for the preview. */
  url: string | null;
  facts: VideoFileFacts | null;
  /** The part to keep, in the file's seconds. */
  start: number;
  end: number;
  /** The longest part one add may keep now. */
  longest: number;
  /** 0–1 through the conversion. */
  progress: number;
  error: string | null;
  /** The scene it became (from 1), and whether it is all the film has; `count` scenes from there. */
  added: AddedMedia | null;
  kind: AddKind;
  photo: PickedPhoto | null;
  batch: readonly BatchFile[] | null;
  /** The file of the batch being added now, from 1. */
  batchAt: number;
  /** The row of the batch being trimmed or edited, by key; `null` while the list shows. */
  editing: number | null;
  /** The row whose Trim or Edit to focus once the list is back. */
  backTo: number | null;
  notes: readonly BatchNote[];
  /** Words typed for what the video says, shown as its captions. */
  said: string;
  /** Captions read from an SRT or VTT file, in the file's seconds; used instead of the typed words. */
  cues: readonly CaptionCueRead[] | null;
  /** The laid video the chosen part replaces, or `null` when it is added. */
  over: LaidItem | null;
  /** The chosen part is being made into a scene of its own: its card stands in the scene strip meanwhile. */
  placing: boolean;
  /** Opened with the rows showing and no scene to follow: what is added goes on its own row at the playhead. */
  toRow: boolean;
}

const CLOSED: AddVideoState = {
  open: false,
  after: null,
  phase: 'pick',
  file: null,
  url: null,
  facts: null,
  start: 0,
  end: 0,
  longest: 0,
  progress: 0,
  error: null,
  added: null,
  kind: 'video',
  photo: null,
  batch: null,
  batchAt: 0,
  editing: null,
  backTo: null,
  notes: [],
  said: '',
  cues: null,
  over: null,
  placing: false,
  toRow: false,
};

export const useAddVideo = create<AddVideoState>()(() => CLOSED);

let running: AbortController | null = null;

/** The add under way, so only the latest one writes. */
export function startRun(): AbortController {
  running?.abort();
  running = new AbortController();
  return running;
}
export const isRunning = (controller: AbortController): boolean => running === controller;
export function endRun(controller: AbortController): void {
  if (running === controller) running = null;
}

const prefix = (collection: string): string => `${collection}/`;
const count = (documents: FilmDocuments, collection: string): number => [...documents.keys()].filter((path) => path.startsWith(prefix(collection))).length;

export function filmFor(documents: FilmDocuments): AddVideoFilm {
  const script = documents.get(FILM_SCRIPT_PATH);
  const scenes = documents.get(moduleDocumentPath(SCENES_MODULE));
  return {
    script: isFilmScriptDocument(script) ? script.code : '',
    scenes: isModuleDocument(scenes) ? scenes.text : null,
    moduleCount: count(documents, MODULES_COLLECTION),
    assetCount: count(documents, ASSETS_COLLECTION),
  };
}

export const roomWords = (reason: AddVideoBlock): string => {
  switch (reason) {
    case 'files':
      return words.NO_ROOM_FILES;
    case 'scenes':
      return words.NO_ROOM_SCENES;
    case 'length':
      return words.NO_ROOM_LENGTH;
    case 'videos':
      return words.NO_ROOM_VIDEOS;
    case 'form':
      return words.NOT_SCENES;
    default: {
      const never: never = reason;
      return never;
    }
  }
};

/** The page can add videos here at all: it may write, and the host stores uploads. */
export function addVideoAvailable(): boolean {
  if (!videoFlags().addClips) return false;
  const current = maybeSession();
  return current !== null && current.assets !== null && current.canEdit && !current.inline && editingShown(useWorking.getState());
}

/** Why no video can be added now, or `null` with the longest part one add may keep. */
function addBlock(): { said: string } | { longest: number; blank: boolean } {
  if (useWorking.getState().activity === 'working') return { said: words.AGENT_WORKING(agentName()) };
  const room = addVideoRoom(filmFor(filmSource.documents()));
  return room.ok ? { longest: room.longest, blank: room.blank } : { said: roomWords(room.reason) };
}

/** The timeline shows rows of laid things that a new one can join. */
export function rowsShown(): boolean {
  return videoFlags().timelineRows && rowsNow().length > 0 && rowBlock() === null;
}

/** Whether the film is blank: nothing to play yet (the place to offer a video). */
export function filmIsBlank(documents: FilmDocuments = filmSource.documents()): boolean {
  const film = filmFor(documents);
  return film.script.trim() === '' && film.scenes === null;
}

/** Opens the dialog to add a video after scene `after` (`null`: last); or says why none can be added. */
export function openAddVideo(after: string | null): void {
  if (!addVideoAvailable()) return;
  const block = addBlock();
  closeAddVideo();
  if ('said' in block) {
    toast.add({ title: block.said });
    return;
  }
  const toRow = after === null && !block.blank && rowsShown();
  useAddVideo.setState({ ...CLOSED, open: true, after, longest: toRow ? MAX_LAID_SECONDS : block.longest, toRow });
}

/** Opens the dialog to add a photo after scene `after` (`null`: last). */
export function openAddPhoto(after: string | null): void {
  if (!addVideoAvailable() || !ADD_PHOTOS) return;
  closeAddVideo();
  if (useWorking.getState().activity === 'working') {
    toast.add({ title: words.AGENT_WORKING_MEDIA(agentName()) });
    return;
  }
  useAddVideo.setState({ ...CLOSED, open: true, after, kind: 'photo', toRow: after === null && !filmIsBlank() && rowsShown() });
}

export function closeAddVideo(): void {
  running?.abort();
  running = null;
  const { url, photo } = useAddVideo.getState();
  if (url !== null) URL.revokeObjectURL(url);
  if (photo !== null) URL.revokeObjectURL(photo.url);
  useAddVideo.setState(CLOSED);
}

/** Back to picking a file, keeping the dialog open. */
export function backToPick(error: string): void {
  const { url, photo } = useAddVideo.getState();
  if (url !== null) URL.revokeObjectURL(url);
  if (photo !== null) URL.revokeObjectURL(photo.url);
  useAddVideo.setState({ phase: 'pick', file: null, url: null, facts: null, start: 0, end: 0, progress: 0, error, photo: null, batch: null, batchAt: 0, editing: null, backTo: null, notes: [] });
}

export const problemWords = (error: unknown): string => {
  if (!(error instanceof VideoPartError)) return words.COULDNT_ADD;
  switch (error.problem) {
    case 'not-video':
      return words.NOT_A_VIDEO;
    case 'unreadable':
      return words.CANT_READ;
    case 'no-encoder':
      return words.CANT_PREPARE;
    case 'too-large':
      return words.TOO_LONG_TO_STORE;
    case 'failed':
      return words.COULDNT_ADD;
    default: {
      const never: never = error.problem;
      return never;
    }
  }
};

/** Reads a picked or dropped file; anything but a video this browser reads is refused with a reason. */
export async function pickVideoFile(file: File): Promise<void> {
  if (!isVideoFileLike(file)) {
    backToPick(words.NOT_A_VIDEO);
    return;
  }
  const { url } = useAddVideo.getState();
  if (url !== null) URL.revokeObjectURL(url);
  useAddVideo.setState({ phase: 'reading', file, url: null, facts: null, error: null, cues: null, said: '' });
  let facts: VideoFileFacts;
  try {
    facts = await readVideoFile(file);
  } catch (error) {
    if (useAddVideo.getState().file === file) backToPick(problemWords(error));
    return;
  }
  const state = useAddVideo.getState();
  if (!state.open || state.file !== file) return;
  // A replacement starts as long as the video it replaces.
  const end = roundToMs(Math.min(facts.duration, state.longest, state.over?.dur ?? Number.POSITIVE_INFINITY));
  useAddVideo.setState({ phase: 'choose', facts, url: URL.createObjectURL(file), start: 0, end });
}

/** Sets the part to keep, within the file, at least half a second and at most the longest allowed. */
export function setVideoPart(start: number, end: number, moved: 'start' | 'end'): { start: number; end: number } | null {
  const { facts, longest } = useAddVideo.getState();
  if (facts === null) return null;
  const total = facts.duration;
  const shortest = Math.min(MIN_CLIP_SCENE_SECONDS, total);
  let from = Math.min(Math.max(0, start), total - shortest);
  let to = Math.min(Math.max(end, from + shortest), total);
  if (moved === 'start') {
    if (to - from > longest) to = from + longest;
    if (to - from < shortest) from = to - shortest;
  } else {
    to = Math.min(Math.max(end, shortest), total);
    from = Math.min(Math.max(0, start), to - shortest);
    if (to - from > longest) from = to - longest;
  }
  const part = { start: roundToMs(from), end: roundToMs(to) };
  useAddVideo.setState(part);
  return part;
}

/** The scene's place, from 1, once the film has it. */
export function placeOf(documents: FilmDocuments, id: string): number {
  const scenes = documents.get(moduleDocumentPath(SCENES_MODULE));
  if (!isModuleDocument(scenes)) return 1;
  try {
    const list = (JSON.parse(scenes.text) as { scenes?: Array<{ id?: unknown }> }).scenes ?? [];
    return Math.max(1, list.findIndex((scene) => scene.id === id) + 1);
  } catch {
    return 1;
  }
}

/** Why the video cannot go on its own row now, or `null` when the dialog may offer it. */
export function onRowBlock(): string | null {
  return videoFlags().timelineRows ? rowBlock() : words.COULDNT_ADD;
}

/** Opens the dialog on `file` to replace laid video `item` with a part of it, converted as an add is. */
export function openReplaceVideo(item: LaidItem, file: File): void {
  const block = replaceBlock(item);
  if (block !== undefined) {
    if (block !== null) toast.add({ title: block });
    return;
  }
  closeAddVideo();
  useAddVideo.setState({ ...CLOSED, open: true, over: item, longest: MAX_LAID_SECONDS });
  void pickVideoFile(file);
}

/**
 * Converts, stores and adds the chosen part: as a scene, or with `onRow` laid on its own row at the playhead (the same
 * part and conversion, shown whole inside the picture, with no captions).
 */
export async function addVideoPart(askedOnRow = false): Promise<void> {
  const state = useAddVideo.getState();
  const assets = maybeSession()?.assets ?? null;
  if (state.file === null || state.facts === null || state.phase !== 'choose' || assets === null) return;
  const over = state.over;
  const onRow = askedOnRow || state.toRow;
  const rowRefused = onRow && over === null ? onRowBlock() : null;
  const block =
    over !== null ? { longest: MAX_LAID_SECONDS, blank: false } : onRow ? (rowRefused === null ? { longest: MAX_LAID_SECONDS, blank: false } : { said: rowRefused }) : addBlock();
  if ('said' in block) {
    useAddVideo.setState({ error: block.said });
    return;
  }
  const seconds = state.end - state.start;
  const typed = state.facts.hasSound && state.cues === null ? cleanSaidText(state.said) : '';
  if (typed !== '' && !saidLinesFit(typed)) {
    useAddVideo.setState({ error: words.SAID_TOO_LONG });
    return;
  }
  if (seconds > block.longest + 1e-6) {
    setVideoPart(state.start, state.start + block.longest, 'start');
    useAddVideo.setState({ longest: block.longest, error: words.TOO_LONG_TO_STORE });
    return;
  }
  const controller = new AbortController();
  running?.abort();
  running = controller;
  useAddVideo.setState({ phase: 'preparing', progress: 0, error: null, placing: !onRow && over === null });
  const fail = (said: string): void => {
    if (running !== controller) return;
    running = null;
    useAddVideo.setState({ phase: 'choose', progress: 0, error: said, placing: false });
  };
  let part: Awaited<ReturnType<typeof prepareVideo>>;
  try {
    part = await prepareVideo(state.file, {
      start: state.start,
      end: state.end,
      facts: state.facts,
      signal: controller.signal,
      onProgress: (progress) => {
        if (running === controller) useAddVideo.setState({ progress });
      },
    });
  } catch (error) {
    if (!controller.signal.aborted) fail(problemWords(error));
    return;
  }
  if (running !== controller) return;
  const captions = await captionsFor(state, part, typed);
  const said = part.from ? captions?.map((line) => ({ ...line, at: roundToMs(line.at + part.from) })) : captions;
  if (running !== controller) return;
  useAddVideo.setState({ phase: 'saving' });
  if (over !== null) {
    const silent = state.facts.hasSound && !part.sound;
    const problem = await swapLaidVideo(
      over,
      part.file,
      { w: part.width, h: part.height },
      seconds,
      silent ? undefined : laidWords.mediaReplaced('video'),
      part.local,
      part.from,
      said,
    );
    if (problem !== null) {
      fail(problem);
      return;
    }
    if (running !== controller) return;
    running = null;
    closeAddVideo();
    if (silent) toast.add({ title: words.REPLACED_SILENT });
    return;
  }
  if (onRow) {
    const laid = await layVideoPart(
      part.file,
      { w: part.width, h: part.height },
      seconds,
      words.VIDEO_ADDED_ON_ROW,
      part.local,
      part.from,
      said,
    );
    if ('problem' in laid) {
      fail(laid.problem);
      return;
    }
    if (running !== controller) return;
    running = null;
    if (state.facts.hasSound && !part.sound) toast.add({ title: words.SOUND_NOT_KEPT });
    useAddVideo.setState({ phase: 'added', progress: 1, added: { scene: 0, blank: false, row: true } });
    return;
  }
  const documents = filmSource.documents();
  const scenesNow = new Set([...documents.keys()]);
  const id = newVideoSceneId(
    (candidate) =>
      scenesNow.has(moduleDocumentPath(sceneModuleName(candidate))) ||
      scenesNow.has(assetDocumentPath(videoSceneAsset(candidate))) ||
      (filmFor(documents).scenes ?? '').includes(`"${candidate}"`),
  );
  if (id === null) {
    fail(words.COULDNT_ADD);
    return;
  }
  let url: string;
  try {
    url = part.local?.ref ?? (await assets.upload(part.file, { name: videoSceneAsset(id) })).url;
  } catch {
    fail(words.COULDNT_ADD);
    return;
  }
  if (running !== controller) return;
  // The film may have changed while the video was converted: the scene goes into the film as it is now.
  const film = filmFor(filmSource.documents());
  const texts = addVideoScene(film, {
    id,
    from: part.from,
    dur: seconds,
    width: part.width,
    height: part.height,
    after: state.after,
    ...(said !== undefined && said.length > 0 ? { said } : {}),
  });
  if (texts === null) {
    const room = addVideoRoom(film);
    fail(room.ok ? words.COULDNT_ADD : roomWords(room.reason));
    return;
  }
  const changes = new Map<string, DocumentValue | null>(
    moduleDocuments(
      new Map([
        [SCENES_MODULE, texts.scenes],
        [sceneModuleName(id), texts.module],
      ]),
    ),
  );
  changes.set(assetDocumentPath(videoSceneAsset(id)), part.local ?? { ref: url, mime: 'video/mp4', w: part.width, h: part.height });
  if (texts.script !== null) changes.set(FILM_SCRIPT_PATH, { code: texts.script });
  if (!writeStep(changes, words.ADD_VIDEO, words.ADD_VIDEO_STALE)) {
    fail(words.COULDNT_ADD);
    return;
  }
  running = null;
  const scene = placeOf(filmSource.documents(), id);
  const blank = film.script.trim() === '' && film.scenes === null;
  announce(words.videoAddedAs(scene));
  if (state.facts.hasSound && !part.sound) toast.add({ title: words.SOUND_NOT_KEPT });
  useAddVideo.setState({ phase: 'added', progress: 1, added: { scene, blank, sceneId: id } });
}

/**
 * The added part's captions, in its own seconds: a caption file's that fall in the part, else the typed words timed to
 * the speech heard in it (spread evenly when none is heard in time).
 */
async function captionsFor(
  state: AddVideoState,
  part: { bytes: Uint8Array<ArrayBuffer> | null; sound: boolean },
  typed: string,
): Promise<SaidLine[] | undefined> {
  const seconds = state.end - state.start;
  if (state.cues !== null) {
    const lines = partCaptions(state.cues, state.start, state.end);
    return lines.length > 0 ? lines : undefined;
  }
  if (typed === '') return undefined;
  if (!part.sound || !part.bytes) return timeSaidLines(splitSaidText(typed), 0, seconds);
  return timeSaidToSpeech(typed, 0, seconds, await hearSpeech(part.bytes));
}

const partCaptions = (cues: readonly CaptionCueRead[], start: number, end: number): SaidLine[] => partTimedCaptions(cues, start, end).lines;

/** Keeps the captions read from a file for the video being added; `null` takes them away. */
export function setVideoCues(cues: readonly CaptionCueRead[] | null): void {
  useAddVideo.setState({ cues, error: null });
}

/** Keeps the words typed for what the video says. */
export function setVideoSaid(text: string): void {
  useAddVideo.setState({ said: text, error: null });
}
