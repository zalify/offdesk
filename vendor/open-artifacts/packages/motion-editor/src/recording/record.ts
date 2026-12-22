/**
 * The "Record" flow: the person records their screen or camera with their voice; the files are made small, stored,
 * and put in as a scene `rec-…` after the scene it was asked from (one undo step), or as the film's start.
 */

import { videoFlags } from '../host/flags.ts';
import { uiText } from '../i18n/labels.ts';
import { create } from 'zustand';
import { announce } from '@openartifactsai/editor-kit';
import type { DocumentValue } from '@openartifactsai/live-store';
import { toast } from '@openartifactsai/ui';
import {
  FILM_SCRIPT_PATH,
  MIN_RECORDING_SECONDS,
  RECORDING_OVERRUN_SECONDS,
  RECORDING_SCENE_NAME,
  SCENES_MODULE,
  addRecordingScene,
  addedRecordingRequest,
  assetDocumentPath,
  moduleDocumentPath,
  newRecordingSceneId,
  recordingRoom,
  filmFrame,
  placedFace,
  sceneModuleName,
  type RecordedFile,
} from '@openartifactsai/motion-core';
import { VideoPartError, convertVideoPart, readVideoFile } from '@openartifactsai/motion-export';
import { sendAgentRequest } from '../agent/send.ts';
import { filmSource } from '../host/live-film.ts';
import { maybeSession } from '../host/session.ts';
import { agentName, useWorking } from '../stores/working.ts';
import { addVideoAvailable, filmFor, filmIsBlank, placeOf, rowsShown } from '../clips/add-video.ts';
import { layTakeFiles, type TakeFile } from '../laid/add.ts';
import { faceCircle } from './face-circle.ts';
import { listenToTake } from './heard-takes.ts';
import { moduleDocuments, writeStep } from '../clips/edits.ts';
import { focusBackWhenReturned, stopFocusBack } from '../app/focus-return.ts';
import { CaptureError, recordingOffer, startCapture, type Capture, type CapturedTake, type RecordingOffer } from './capture.ts';
import * as words from './words.ts';

/** A file made ready to store: its bytes, size and seconds, and once stored, where. */
interface MadeFile extends RecordedFile {
  bytes: Uint8Array<ArrayBuffer>;
  sound: boolean;
  url: string | null;
}

interface Made {
  parts: Array<MadeFile & { at: number }>;
  face: MadeFile | null;
}

export type RecordPhase =
  | { kind: 'idle' }
  | { kind: 'choose' }
  | { kind: 'starting' }
  | { kind: 'recording'; startedAt: number; face: MediaStream | null; longest: number }
  | { kind: 'making'; progress: number }
  | { kind: 'saving'; waiting: boolean }
  /** Recording or making the files failed; `retry`: making them again may work. */
  | { kind: 'unmade'; said: string; retry: boolean }
  /** The files are made but did not go into the film: trying again stores them again. */
  | { kind: 'unsaved'; said: string }
  | { kind: 'added'; id: string; scene: number; blank: boolean; silent: boolean; row?: string };

interface RecordState {
  phase: RecordPhase;
  /** The scene the recording goes after; `null`: last. */
  after: string | null;
  /** Started with the rows showing and no scene to follow: the take goes on rows at the playhead. */
  toRow: boolean;
}

export const useRecord = create<RecordState>()(() => ({ phase: { kind: 'idle' }, after: null, toRow: false }));

/** What the flow holds between steps: the capture under way, its finished take, the files made from it, and which try is current. */
const flow: { capture: Capture | null; take: CapturedTake | null; made: Made | null; turn: number } = { capture: null, take: null, made: null, turn: 0 };

let encoding: AbortController | null = null;

const set = (phase: RecordPhase): void => useRecord.setState({ phase });

let asking: AbortController | null = null;
let offer: RecordingOffer | null | undefined;
/** What this page can record, read once. */
export const recordOffer = (): RecordingOffer | null => (offer === undefined ? (offer = recordingOffer()) : offer);

/** Whether Record is shown: the page can add to the film, and record. */
export const recordShown = (): boolean => {
  if (!videoFlags().recording) return false;
  const can = recordOffer();
  return addVideoAvailable() && can !== null && (can.screen || can.camera);
};

/** The tip of the Record control: what it records here. */
export function recordTip(): string {
  const can = recordOffer();
  if (can === null) return words.UNAVAILABLE;
  return can.screen && can.camera ? words.RECORD_SCREEN_OR_CAMERA : can.screen ? words.RECORD_SCREEN : words.RECORD_CAMERA;
}

/** Why nothing can be recorded now (the agent is working, the film has no room), or `null`. */
export function recordOff(): string | null {
  if (useWorking.getState().activity === 'working') return words.recordAfterAgent(agentName());
  const phase = useRecord.getState().phase.kind;
  if (phase !== 'idle') return null;
  const room = recordingRoom(filmFor(filmSource.documents()));
  return room.ok ? null : words.BLOCKED[room.reason];
}

/** Record, to go after scene `after` (`null`: last): asks screen or camera when both can be recorded. */
export function startRecord(after: string | null): void {
  if (!recordShown() || useRecord.getState().phase.kind !== 'idle') return;
  const off = recordOff();
  if (off !== null) {
    toast.add({ title: off });
    return;
  }
  const can = recordOffer();
  if (can === null) return;
  useRecord.setState({ after, toRow: after === null && !filmIsBlank() && rowsShown() });
  if (can.screen && can.camera) {
    set({ kind: 'choose' });
    return;
  }
  void recordNow(can.screen ? 'screen' : 'camera');
}

/** Starts recording the screen or the camera (inside the press that chose it). */
export async function recordNow(shows: 'screen' | 'camera' | 'both'): Promise<void> {
  const can = recordOffer();
  if (can === null) return;
  const room = recordingRoom(filmFor(filmSource.documents()));
  if (!room.ok) {
    set({ kind: 'idle' });
    toast.add({ title: words.BLOCKED[room.reason] });
    return;
  }
  const mine = ++flow.turn;
  const asker = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  const visible = asker?.matches(':focus-visible') === true;
  set({ kind: 'starting' });
  try {
    asking = new AbortController();
    const capture = await startCapture(shows, can, room.left + RECORDING_OVERRUN_SECONDS, asking.signal);
    if (mine !== flow.turn) {
      capture.stop();
      void capture.done.catch(() => undefined);
      return;
    }
    flow.capture = capture;
  } catch (error) {
    if (mine !== flow.turn) return;
    set({ kind: 'idle' });
    toast.add({
      title:
        error instanceof CaptureError && error.kind === 'denied'
          ? uiText('Recording cancelled. Allow access to the selected devices to record.')
          : words.DIDNT_START,
    });
    return;
  }
  asking = null;
  const going = flow.capture;
  set({ kind: 'recording', startedAt: going.startedAt, face: going.face, longest: room.left });
  announce(words.RECORDING_NOW);
  going.done.then(
    (done) => {
      if (mine !== flow.turn) return;
      focusBackWhenReturned(() => (asker?.isConnected === true ? asker : null), visible);
      flow.capture = null;
      flow.take = done;
      flow.made = null;
      void make(mine);
    },
    () => {
      if (mine !== flow.turn) return;
      flow.capture = null;
      set({ kind: 'unmade', said: words.UNREADABLE, retry: false });
    },
  );
}

/** Stops the recording; the files are then made and stored. */
export function stopRecord(): void {
  flow.capture?.stop();
}

const partProblem = (error: unknown): { said: string; retry: boolean } => {
  if (error instanceof VideoPartError) {
    if (error.problem === 'no-encoder') return { said: words.CANT_PREPARE, retry: false };
    if (error.problem === 'too-large') return { said: words.TOO_LONG_TO_STORE, retry: false };
    if (error.problem === 'not-video' || error.problem === 'unreadable') return { said: words.UNREADABLE, retry: false };
  }
  return { said: words.PREPARE_FAILED, retry: true };
};

/** Makes each recorded file small enough to store (an MP4 the film plays), then stores them. */
async function make(mine: number): Promise<void> {
  const recorded = flow.take;
  if (recorded === null) return;
  if (recorded.seconds < Math.max(1, MIN_RECORDING_SECONDS)) {
    set({ kind: 'unmade', said: words.TOO_SHORT, retry: false });
    return;
  }
  if (flow.made === null) {
    const files = [...recorded.parts.map((part) => part.file), ...(recorded.face === null ? [] : [recorded.face])];
    const out: MadeFile[] = [];
    encoding?.abort();
    const controller = new AbortController();
    encoding = controller;
    const { signal } = controller;
    set({ kind: 'making', progress: 0 });
    try {
      for (const [index, file] of files.entries()) {
        const facts = await readVideoFile(file, { longest: true, signal });
        const microphone = recorded.voice === 'face' ? file === recorded.face : recorded.voice === 'part' && index === 0;
        const part = await convertVideoPart(file, {
          start: 0,
          end: facts.duration,
          facts,
          signal,
          voiceCleanup: microphone && videoFlags().voiceCleanup,
          onProgress: (progress) => {
            if (mine === flow.turn) set({ kind: 'making', progress: (index + progress) / files.length });
          },
        });
        if (mine !== flow.turn) return;
        out.push({ bytes: part.bytes, w: part.width, h: part.height, dur: facts.duration, sound: part.sound, url: null });
      }
    } catch (error) {
      if (mine !== flow.turn) return;
      const problem = partProblem(error);
      set({ kind: 'unmade', said: problem.said, retry: problem.retry });
      return;
    } finally {
      if (encoding === controller) encoding = null;
    }
    flow.made = {
      parts: recorded.parts.map((part, index) => ({ ...out[index]!, at: part.at })),
      face: recorded.face === null ? null : out[recorded.parts.length]!,
    };
  }
  await save(mine);
}

const mp4 = (file: MadeFile): Blob => new Blob([file.bytes], { type: 'video/mp4' });

/** Stores the made files and puts the recording into the film as it is now. */
async function save(mine: number): Promise<void> {
  const recorded = flow.take;
  const files = flow.made;
  const assets = maybeSession()?.assets ?? null;
  if (recorded === null || files === null) return;
  if (assets === null) {
    set({ kind: 'unsaved', said: words.SAVE_FAILED });
    return;
  }
  set({ kind: 'saving', waiting: false });
  for (let told = false; useWorking.getState().activity === 'working'; told = true) {
    if (!told) announce(words.WAITING_FOR_AGENT);
    set({ kind: 'saving', waiting: true });
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (mine !== flow.turn) return;
  }
  set({ kind: 'saving', waiting: false });
  const documents = filmSource.documents();
  const taken = (id: string): boolean => {
    const film = filmFor(documents);
    return documents.has(moduleDocumentPath(sceneModuleName(id))) || [...documents.keys()].some((path) => path.startsWith(`assets/${id}-`)) || (film.scenes ?? '').includes(`"${id}"`);
  };
  const id = newRecordingSceneId(taken);
  if (id === null) {
    set({ kind: 'unsaved', said: words.SAVE_FAILED });
    return;
  }
  const voiceFile = recorded.voice === 'face' ? files.face : recorded.voice === 'part' ? files.parts[0] : null;
  const film = filmFor(documents);
  const screen = files.parts[0];
  if (useRecord.getState().toRow && files.parts.length === 1 && screen !== undefined) {
    const frame = filmFrame(film.scenes);
    const takes: TakeFile[] = [{ video: mp4(screen), w: screen.w, h: screen.h, name: RECORDING_SCENE_NAME, heard: recorded.voice === 'part', circle: null }];
    if (files.face !== null) takes.push({ video: mp4(files.face), w: files.face.w, h: files.face.h, name: words.FACE, heard: recorded.voice === 'face', circle: faceCircle(placedFace(frame, screen, undefined), frame) });
    const laid = await layTakeFiles(takes, recorded.seconds);
    if (mine !== flow.turn) return;
    if (laid !== null) {
      if ('problem' in laid) {
        set({ kind: 'unsaved', said: laid.problem });
        return;
      }
      flow.take = null;
      flow.made = null;
      const silent = voiceFile !== null && !voiceFile.sound;
      // Laid with nothing more to say, the take needs no dialog.
      if (!silent) {
        closeRecord();
        announce(words.ADDED_ON_ROW);
        return;
      }
      set({ kind: 'added', id: '', scene: 0, blank: false, silent, row: laid.id });
      return;
    }
  }
  const scene = {
    id,
    name: RECORDING_SCENE_NAME,
    after: useRecord.getState().after,
    seconds: recorded.seconds,
    shows: recorded.shows,
    parts: files.parts.map((part) => ({ at: part.at, w: part.w, h: part.h, dur: part.dur })),
    face: files.face === null ? null : { w: files.face.w, h: files.face.h, dur: files.face.dur },
    voice: recorded.voice,
  };
  const texts = addRecordingScene(film, scene);
  if (texts === null) {
    const room = recordingRoom(film);
    set({ kind: 'unsaved', said: room.ok ? words.LONGER_THAN_ROOM : words.makeRoom(words.BLOCKED[room.reason]) });
    return;
  }
  const byName = new Map<string, MadeFile>(texts.assets.map((asset, index) => [asset.name, index < files.parts.length ? files.parts[index]! : files.face!]));
  try {
    for (const [name, file] of byName) {
      if (file.url === null) file.url = (await assets.upload(new Blob([file.bytes], { type: 'video/mp4' }), { name })).url;
      if (mine !== flow.turn) return;
    }
  } catch {
    if (mine === flow.turn) set({ kind: 'unsaved', said: words.SAVE_FAILED });
    return;
  }
  // The film may have changed while the files were stored: the scene goes into the film as it is now.
  const now = addRecordingScene(filmFor(filmSource.documents()), scene);
  if (now === null) {
    set({ kind: 'unsaved', said: words.NO_LONGER_FITS });
    return;
  }
  const changes = new Map<string, DocumentValue | null>(
    moduleDocuments(
      new Map([
        [SCENES_MODULE, now.scenes],
        [sceneModuleName(id), now.module],
      ]),
    ),
  );
  for (const asset of now.assets) changes.set(assetDocumentPath(asset.name), { ref: byName.get(asset.name)!.url!, mime: 'video/mp4', w: asset.w, h: asset.h });
  if (now.script !== null) changes.set(FILM_SCRIPT_PATH, { code: now.script });
  if (!writeStep(changes, words.ADD_RECORDING, words.NO_LONGER_FITS)) {
    set({ kind: 'unsaved', said: words.SAVE_FAILED });
    return;
  }
  const number = placeOf(filmSource.documents(), id);
  const blank = film.script.trim() === '' && film.scenes === null;
  announce(words.recordingAdded(number));
  set({ kind: 'added', id, scene: number, blank, silent: voiceFile !== null && !voiceFile.sound });
  if (voiceFile !== null && voiceFile.sound) listenToTake(id, voiceFile.bytes);
  flow.take = null;
  flow.made = null;
}

/** After a failure: makes the files again, or stores them again. */
export function retryRecord(): void {
  const mine = ++flow.turn;
  void make(mine);
}

/** Closes the flow, dropping a recording that did not go in. */
export function closeRecord(): void {
  stopFocusBack();
  flow.turn++;
  encoding?.abort();
  asking?.abort();
  asking = null;
  flow.capture?.stop();
  flow.capture = null;
  flow.take = null;
  flow.made = null;
  useRecord.setState({ phase: { kind: 'idle' }, after: null, toRow: false });
}

/** Closes the recording before anything was added, and says so. */
export function dropRecord(): void {
  closeRecord();
  announce(words.NO_RECORDING_ADDED);
}

/** Asks the agent to build the film around the recording, or to fit it in. */
export function askAboutRecording(blank: boolean, scene: number): void {
  void sendAgentRequest(addedRecordingRequest(blank, scene));
  closeRecord();
}

/** The flow is busy with a recording (so other edits wait). */
export const recordBusy = (): boolean => {
  const kind = useRecord.getState().phase.kind;
  return kind === 'starting' || kind === 'recording' || kind === 'making' || kind === 'saving';
};
