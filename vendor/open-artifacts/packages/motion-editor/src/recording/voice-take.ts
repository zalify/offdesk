/**
 * Recording a voiceover: the person speaks over the film as it plays silently, from the start of the scene at the
 * playhead to the end (or again over one take's stretch), with the camera on or not. The recording becomes a
 * `voice-xxxxxx.mp4` file (their camera video, or a tiny blank picture, with the voice) laid as a take, one step.
 */

import { videoFlags } from '../host/flags.ts';
import { create } from 'zustand';
import { announce } from '@openartifactsai/editor-kit';
import type { DocumentValue } from '@openartifactsai/live-store';
import { toast } from '@openartifactsai/ui';
import {
  LAID_MODULE,
  MAX_ASSETS,
  recordVersion,
  TAKE_NO_VIDEO_SIZE,
  assetDocumentPath,
  hasRoomForTake,
  isLaidTake,
  laidTakeFace,
  laidVoiceOn,
  laidWithTake,
  newTakeAssetName,
  owedTakeSpans,
  serializeLaidRecord,
  setLaidVoice,
  takeSpan,
  withOwed,
  withOwedSpans,
  type LaidItem,
  type LaidPart,
  type LaidRecord,
  type TakeSpan,
} from '@openartifactsai/motion-core';
import { VideoPartError, convertVideoPart, readVideoFile } from '@openartifactsai/motion-export';
import { pause, play, seekTo, setMuted } from '../engine/actions.ts';
import { filmSource } from '../host/live-film.ts';
import { maybeSession } from '../host/session.ts';
import { moduleDocuments, writeStep } from '../clips/edits.ts';
import { recordText } from '../tweaks/record-documents.ts';
import { changeLaid, laidNow, laidParts, tellOwedTakes } from '../laid/state.ts';
import { usePlayback } from '../stores/playback.ts';
import { agentName, useWorking } from '../stores/working.ts';
import { useVoiceover } from '../voiceover/store.ts';
import { recordOffer } from './record.ts';
import * as words from './voice-words.ts';

export type VoicePhase =
  | { kind: 'idle' }
  | { kind: 'starting' }
  | { kind: 'recording'; span: TakeSpan; startedAt: number; face: MediaStream | null }
  | { kind: 'making'; progress: number; waiting?: boolean; written?: boolean }
  | { kind: 'unsaved'; said: string }
  | { kind: 'refused'; said: string };

interface VoiceState {
  phase: VoicePhase;
}

export const useVoiceTake = create<VoiceState>()(() => ({ phase: { kind: 'idle' } }));

const set = (phase: VoicePhase): void => useVoiceTake.setState({ phase });

/** A take may run this much past its stretch, and stops this long after the film reaches its end. */
const EXTRA_SECONDS = 0.9;
const END_GRACE_MS = 300;
const MIN_TAKE_RECORDING_SECONDS = 1;
const CAMERA_SIDE = 640;

interface Recorded {
  file: Blob;
  camera: boolean;
  seconds: number;
  late: number;
  span: TakeSpan;
  laidOn: string;
}

interface Made {
  bytes: Uint8Array<ArrayBuffer>;
  w: number;
  h: number;
  dur: number;
  url: string | null;
  name: string | null;
}

let recorder: { stop(): void } | null = null;
let recorded: Recorded | null = null;
let made: Made | null = null;
let run = 0;
let encoding: AbortController | null = null;

const filmEnd = (parts: readonly LaidPart[]): number => {
  const last = parts.at(-1);
  return last === undefined ? 0 : last.start + last.dur;
};

const partsSignature = (parts: readonly LaidPart[]): string => JSON.stringify(parts.map((part) => [part.key, part.dur]));

/** A new take starts where the scene at the playhead starts (at the very end: the film's start). */
function startOfSceneAt(parts: readonly LaidPart[], t: number): number {
  if (t >= filmEnd(parts) - 0.05) return 0;
  return parts.findLast((part) => part.start <= t + 0.0001)?.start ?? 0;
}

/** The page can record a voice here. */
export const voiceTakesShown = (): boolean => videoFlags().recording && recordOffer()?.microphone === true;

/** And with the camera. */
export const voiceCameraShown = (): boolean => voiceTakesShown() && recordOffer()?.camera === true;

/** Why a take can't be recorded from `from` now, or null. */
export function voiceTakeOff(from = 0): string | null {
  const phase = useVoiceTake.getState().phase;
  if (phase.kind === 'starting' || phase.kind === 'recording') return words.AFTER_RECORDING_STOPS;
  const working = useWorking.getState();
  if (working.activity === 'working') return words.recordAfterAgent(agentName());
  if (working.readOnlyReason !== null) return working.readOnlyReason;
  if (recordVersion(recordText(LAID_MODULE), 'items') === 'later') return words.RECORDING_UNAVAILABLE;
  const parts = laidParts();
  if (parts.length === 0) return words.RECORDING_UNAVAILABLE;
  const assets = [...filmSource.documents().keys()].filter((path) => path.startsWith('assets/')).length;
  if (assets >= MAX_ASSETS || !hasRoomForTake(laidNow(), parts, from)) return words.NO_ROOM_FOR_VOICEOVER;
  return null;
}

async function openStreams(camera: boolean): Promise<{ stream: MediaStream; face: MediaStream | null; stop: () => void }> {
  const devices = navigator.mediaDevices;
  const media = await devices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true },
    ...(camera ? { video: { width: { ideal: CAMERA_SIDE }, height: { ideal: CAMERA_SIDE }, facingMode: 'user' } } : {}),
  });
  const stopAll: Array<() => void> = [() => media.getTracks().forEach((track) => track.stop())];
  let picture = media.getVideoTracks()[0] ?? null;
  if (picture === null) {
    // The file still needs a picture: a tiny blank one.
    const canvas = Object.assign(document.createElement('canvas'), { width: TAKE_NO_VIDEO_SIZE, height: TAKE_NO_VIDEO_SIZE });
    const context = canvas.getContext('2d');
    context?.fillRect(0, 0, canvas.width, canvas.height);
    const blank = canvas.captureStream(5);
    picture = blank.getVideoTracks()[0] ?? null;
    const timer = setInterval(() => context?.fillRect(0, 0, 1, 1), 200);
    stopAll.push(() => {
      clearInterval(timer);
      blank.getTracks().forEach((track) => track.stop());
    });
  }
  const stream = new MediaStream([...media.getAudioTracks(), ...(picture === null ? [] : [picture])]);
  return { stream, face: camera && media.getVideoTracks().length > 0 ? new MediaStream(media.getVideoTracks()) : null, stop: () => stopAll.forEach((each) => each()) };
}

const RECORDED_TYPES = ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm'];

/**
 * Records a take: a new one from the scene at the playhead to the end of the film, or again over `item`'s stretch
 * (with the camera when that take had a face). Pressing it while recording stops the recording.
 */
export async function recordVoiceTake(options: { camera?: boolean; item?: LaidItem; scene?: number; through?: boolean } = {}): Promise<void> {
  if (recorder !== null) {
    recorder.stop();
    return;
  }
  const item = options.item;
  const camera = options.camera ?? item?.face !== undefined;
  const parts = laidParts();
  const record = laidNow();
  const part = options.scene === undefined ? undefined : parts[options.scene];
  if (options.scene !== undefined && part === undefined) return;
  const span = item
    ? takeSpan(record, parts, item)
    : {
        from: part?.start ?? startOfSceneAt(parts, usePlayback.getState().time),
        to: part && !options.through ? part.start + part.dur : filmEnd(parts),
      };
  if (span === null) return;
  const why = voiceTakeOff(span.from);
  if (why !== null) {
    toast.add({ title: why });
    return;
  }
  const mine = ++run;
  encoding?.abort();
  recorded = null;
  made = null;
  set({ kind: 'starting' });
  let streams: Awaited<ReturnType<typeof openStreams>>;
  try {
    streams = await openStreams(camera);
  } catch (error) {
    if (mine !== run) return;
    set({ kind: 'idle' });
    const denied = error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError');
    toast.add({ title: denied ? words.RECORDING_UNAVAILABLE : words.RECORDING_DIDNT_START });
    return;
  }
  if (mine !== run) return streams.stop();
  const mimeType = RECORDED_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? '';
  let media: MediaRecorder;
  try {
    media = new MediaRecorder(streams.stream, mimeType === '' ? {} : { mimeType });
  } catch {
    streams.stop();
    set({ kind: 'idle' });
    toast.add({ title: words.RECORDING_DIDNT_START });
    return;
  }
  const chunks: Blob[] = [];
  media.addEventListener('dataavailable', (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  });
  const wasMuted = usePlayback.getState().muted;
  let startedAt = 0;
  let playedAt = 0;
  let reached = span.from;
  let ended = false;
  let endTimer: ReturnType<typeof setTimeout> | undefined;
  const laidOn = partsSignature(parts);
  let unsubscribe = (): void => undefined;
  const stop = (): void => {
    if (ended) return;
    ended = true;
    clearTimeout(endTimer);
    unsubscribe();
    if (media.state !== 'inactive') media.stop();
    else finish();
  };
  recorder = { stop };
  const finish = (): void => {
    recorder = null;
    streams.stop();
    pause();
    setMuted(wasMuted);
    seekTo(span.from);
    if (mine !== run) return;
    const seconds = startedAt === 0 ? 0 : (performance.now() - startedAt) / 1000;
    const late = playedAt === 0 ? 0 : (playedAt - startedAt) / 1000;
    const heard = Math.min(reached - span.from, seconds - late);
    if (chunks.length === 0) {
      set({ kind: 'idle' });
      toast.add({ title: words.RECORDING_DIDNT_START });
      return;
    }
    if (heard < MIN_TAKE_RECORDING_SECONDS) {
      set({ kind: 'refused', said: words.RECORDING_TOO_SHORT });
      return;
    }
    recorded = {
      file: new Blob(chunks, { type: media.mimeType || mimeType || 'video/webm' }),
      camera: streams.face !== null,
      seconds,
      late,
      span: { from: span.from, to: reached },
      laidOn,
    };
    void make(mine);
  };
  media.addEventListener('stop', finish);
  media.addEventListener('error', stop);
  media.addEventListener('start', () => {
    startedAt = performance.now();
    set({ kind: 'recording', span, startedAt: Date.now(), face: streams.face });
    setMuted(true);
    pause();
    seekTo(span.from);
    // The film plays silently over the stretch; reaching its end stops the recording.
    requestAnimationFrame(() => {
      if (ended) return;
      playedAt = performance.now();
      play();
      unsubscribe = usePlayback.subscribe((state) => {
        if (state.playing && state.time < span.to) {
          reached = Math.max(reached, state.time);
          return;
        }
        if (state.playing && state.time >= span.to) {
          unsubscribe();
          reached = span.to;
          stop();
          return;
        }
        const atEnd = state.time >= span.to - 0.05 || state.ended;
        unsubscribe();
        if (!atEnd) return stop();
        reached = span.to;
        endTimer = setTimeout(stop, END_GRACE_MS);
      });
    });
  });
  const longest = (span.to - span.from + EXTRA_SECONDS) * 1000;
  setTimeout(stop, longest + 2000);
  try {
    media.start(1000);
  } catch {
    stop();
  }
}

export const stopVoiceTake = (): void => recorder?.stop();

/** Makes the recording an MP4 the film plays, stores it and lays it into the film (each step once: a retry goes on from where it stopped). */
async function make(mine: number): Promise<void> {
  const take = recorded;
  if (take === null) return;
  set({ kind: 'making', progress: 0 });
  if (made === null) {
    encoding?.abort();
    const controller = new AbortController();
    encoding = controller;
    const { signal } = controller;
    try {
      const facts = await readVideoFile(take.file, { longest: true, signal });
      const length = Math.min(take.seconds - take.late, take.span.to - take.span.from, facts.duration - take.late);
      const part = await convertVideoPart(take.file, {
        start: take.late,
        end: take.late + length,
        facts,
        signal,
        voiceCleanup: videoFlags().voiceCleanup,
        onProgress: (progress) => {
          if (mine === run) set({ kind: 'making', progress: progress * 0.8 });
        },
      });
      if (mine !== run) return;
      if (!part.sound) {
        set({ kind: 'unsaved', said: words.VOICEOVER_NOT_SAVED });
        return;
      }
      const w = take.camera ? part.width : TAKE_NO_VIDEO_SIZE;
      const h = take.camera ? part.height : TAKE_NO_VIDEO_SIZE;
      made = { bytes: part.bytes, w, h, dur: Math.round(length * 1000) / 1000, url: null, name: null };
    } catch (error) {
      if (mine !== run) return;
      set(error instanceof VideoPartError && (error.problem === 'not-video' || error.problem === 'unreadable') ? { kind: 'refused', said: words.RECORDING_UNREADABLE } : { kind: 'unsaved', said: words.VOICEOVER_NOT_SAVED });
      return;
    } finally {
      if (encoding === controller) encoding = null;
    }
  }
  await lay(mine, take, made);
}

async function lay(mine: number, take: Recorded, file: Made): Promise<void> {
  const assets = maybeSession()?.assets ?? null;
  if (assets === null) return set({ kind: 'unsaved', said: words.VOICEOVER_NOT_SAVED });
  if (file.url === null || file.name === null) {
    const taken = [...filmSource.documents().keys()].filter((path) => path.startsWith('assets/')).map((path) => path.slice('assets/'.length));
    const name = newTakeAssetName(taken);
    try {
      file.url = (await assets.upload(new Blob([file.bytes], { type: 'video/mp4' }), { name })).url;
      file.name = name;
    } catch {
      if (mine === run) set({ kind: 'unsaved', said: words.VOICEOVER_NOT_SAVED });
      return;
    }
    if (mine !== run) return;
  }
  // The film's scenes are needed to lay the take: wait while the agent works.
  for (let told = false; useWorking.getState().activity === 'working' || laidParts().length === 0; told = true) {
    set({ kind: 'making', progress: 0.9, waiting: true });
    if (!told) announce(words.WAITING_FOR_AGENT);
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (mine !== run) return;
  }
  const parts = laidParts();
  const record = laidNow();
  const hasVideo = file.w > TAKE_NO_VIDEO_SIZE;
  const span = { from: take.span.from, to: Math.min(take.span.to, take.span.from + file.dur) };
  const speaks = useVoiceover.getState().lines !== null;
  // The first take of the person's own voice mutes the agent's narration where theirs plays.
  const muteAgent = speaks && laidVoiceOn(record, 'agent') && (!record.items.some(isLaidTake) || !laidVoiceOn(record, 'own'));
  const documents = filmSource.documents();
  const assetCount = [...documents.keys()].filter((path) => path.startsWith('assets/')).length;
  const withTake = assetCount >= MAX_ASSETS ? null : laidWithTake(record, parts, file.name!, span, hasVideo ? laidTakeFace(record) : undefined);
  if (withTake === null) return set({ kind: 'unsaved', said: words.NO_ROOM_FOR_VOICEOVER });
  const voiced: LaidRecord = setLaidVoice(muteAgent ? setLaidVoice(withTake, 'agent', false) : withTake, 'own', true);
  // What the new take cuts from older ones is owed, as with any change to the takes.
  const next = withOwed(voiced, owedTakeSpans(withOwedSpans(new Map(), record), record, voiced));
  const changes = new Map<string, DocumentValue | null>(moduleDocuments(new Map([[LAID_MODULE, serializeLaidRecord(next)]])));
  changes.set(assetDocumentPath(file.name!), { ref: file.url, mime: 'video/mp4', w: file.w, h: file.h });
  set({ kind: 'making', progress: 1, written: true });
  if (!writeStep(changes, words.ADD_VOICEOVER, words.VOICEOVER_NOT_RESTORED)) return set({ kind: 'unsaved', said: words.VOICEOVER_NOT_SAVED });
  recorded = null;
  made = null;
  set({ kind: 'idle' });
  if (next.owed !== undefined) tellOwedTakes();
  seekTo(span.from);
  if (partsSignature(laidParts()) !== take.laidOn) toast.add({ title: words.EDIT_CHANGED_WHILE_RECORDING });
  if (take.camera && !hasVideo) toast.add({ title: words.CAMERA_VIDEO_NOT_SAVED });
  if (!muteAgent) {
    announce(words.VOICEOVER_ADDED);
    return;
  }
  // It stays until the person plays, edits, or presses Unmute.
  const laidText = recordText(LAID_MODULE);
  const stops: Array<() => void> = [];
  const close = (): void => {
    for (const stop of stops.splice(0)) stop();
    toast.close(id);
  };
  const id = toast.add({
    title: words.voiceoverAddedMuted(agentName()),
    timeout: 0,
    actionProps: {
      children: words.UNMUTE,
      onClick: () => {
        close();
        changeLaid(words.agentVoice(agentName()), (laid) => setLaidVoice(laid, 'agent', true), words.agentVoiceOn(agentName()));
      },
    },
  });
  stops.push(
    usePlayback.subscribe((state) => {
      if (state.playing) close();
    }),
    filmSource.subscribe(() => {
      if (recordText(LAID_MODULE) !== laidText) close();
    }),
  );
}

/** After "not saved": makes or stores the take again. */
export function retryVoiceTake(): void {
  void make(++run);
}

/** Drops the take being made, or closes what was said about it. */
export function dropVoiceTake(): void {
  run += 1;
  encoding?.abort();
  recorder?.stop();
  recorded = null;
  made = null;
  set({ kind: 'idle' });
}

/** A recording is on, or a take is being made. */
export const voiceTakeBusy = (): boolean => useVoiceTake.getState().phase.kind !== 'idle';
