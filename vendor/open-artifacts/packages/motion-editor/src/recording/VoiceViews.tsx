import { uiText } from '../i18n/labels.ts';
import { useEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { Camera, Mic, Pencil, Square, Volume2, VolumeX } from 'lucide-react';
import { Button, Dialog, IconButton, MenuItem, SwitchInput } from '@openartifactsai/ui';
import { ChromeMenuItem } from '@openartifactsai/editor-kit/react';
import {
  readingCues,
  DEFAULT_TAKE_FACE,
  LAID_VOICES,
  faceOfSpot,
  faceSpotOf,
  isLaidTake,
  takeAt,
  withTakeFace,
  withTakeFaceShape,
  laidTakeFace,
  type FaceShape,
  TAKE_NO_VIDEO_SIZE,
  assetDocumentPath,
  isAssetDocument,
  withTakeFacesSet,
  laidVoiceOn,
  setLaidVoice,
  type FaceSpot,
  type LaidItem,
  type LaidRecord,
  type LaidVoice,
} from '@openartifactsai/motion-core';
import type { StageOverlayContext } from '../player/overlays.ts';
import { usePlayback } from '../stores/playback.ts';
import { agentName, editingShown, useWorking } from '../stores/working.ts';
import { useVoiceover } from '../voiceover/store.ts';
import { takeCaptionsAction } from '../captions/TakeCaptions.tsx';
import { changeLaid, laidNow, useLaidParts, useLaidRecord, useLaidUi } from '../laid/state.ts';
import { dropVoiceTake, recordVoiceTake, retryVoiceTake, stopVoiceTake, useVoiceTake, voiceCameraShown, voiceTakeOff, voiceTakesShown } from './voice-take.ts';
import { readAlongAt, readAlongLines, readAlongTail, splitSaidWords, type ReadAlongLine } from './read-along.ts';
import * as words from './voice-words.ts';
import { CHANGE_FACE_SHAPE, FACE_HIDDEN, FACE_SHOWN, HIDE_FACE, MOVE_FACE, SHOW_FACE, faceMoved, faceShapeLabel } from './words.ts';
import { FaceControls, type FaceHandle } from './FaceOverlay.tsx';
import { useFilmDocuments } from '../clips/scene-clip.ts';

/** In the add menu, after Record: a voiceover over the film, and one with the camera. */
export function VoiceMenuItems(): ReactElement | null {
  useVoiceTake((s) => s.phase.kind);
  useWorking(editingShown);
  const parts = useLaidParts();
  if (!voiceTakesShown() || parts.length === 0) return null;
  const off = voiceTakeOff();
  return (
    <>
      <ChromeMenuItem icon={<Mic />} disabled={off !== null} title={off ?? undefined} onSelect={() => void recordVoiceTake()}>
        {words.RECORD_VOICEOVER}
      </ChromeMenuItem>
      {voiceCameraShown() ? (
        <ChromeMenuItem icon={<Camera />} disabled={off !== null} title={off ?? undefined} onSelect={() => void recordVoiceTake({ camera: true })}>
          {words.RECORD_VOICEOVER_WITH_CAMERA}
        </ChromeMenuItem>
      ) : null}
    </>
  );
}

/** In the More menu when adding has no menu of its own: record a voiceover, or stop the one being recorded. */
export function RecordVoiceRow(): ReactElement | null {
  const phase = useVoiceTake((s) => s.phase.kind);
  const parts = useLaidParts();
  if (!voiceTakesShown() || parts.length === 0) return null;
  const live = phase === 'recording';
  const off = live ? null : voiceTakeOff();
  return (
    <MenuItem disabled={!live && off !== null} title={off ?? undefined} onSelect={() => (live ? stopVoiceTake() : void recordVoiceTake())}>
      {live ? words.STOP_RECORDING : words.RECORD_VOICEOVER}
    </MenuItem>
  );
}

/** Turns a voice on or off as one step; the person's own voice and the agent's take turns. */
export function setVoiceOn(voice: LaidVoice, on: boolean): boolean {
  const agent = agentName();
  const label = voice === 'own' ? words.RECORDED_VOICE : words.agentVoice(agent);
  const said = voice === 'own' ? (on ? words.RECORDED_VOICE_ON : words.RECORDED_VOICE_MUTED) : on ? words.agentVoiceOn(agent) : words.agentVoiceMuted(agent);
  return changeLaid(label, (laid) => setLaidVoice(voice === 'own' ? setLaidVoice(laid, 'agent', !on) : laid, voice, on), said) !== null;
}

/** The voices a film has: the person's own always, the agent's when it narrates. */
const voicesOf = (speaks: boolean): LaidVoice[] => (speaks ? ['own', 'agent'] : ['own']);

/** Whether the mute buttons show: once there is a take, or while a voice is off. */
export const voiceHeadsShown = (record: LaidRecord): boolean => record.items.some(isLaidTake) || LAID_VOICES.some((voice) => !laidVoiceOn(record, voice));

/** Mute buttons for the voices, at the start of the timeline. */
export function VoiceHeads(): ReactElement | null {
  const record = useLaidRecord();
  const speaks = useVoiceover((s) => s.lines !== null);
  const writable = useWorking(editingShown);
  const recording = useVoiceTake((s) => s.phase.kind === 'recording');
  if (!voiceHeadsShown(record)) return null;
  const agent = agentName();
  return (
    <div className="sticky left-0 z-[1] flex h-full w-max items-center gap-1 px-1" data-voice-heads="">
      {voicesOf(speaks).map((voice) => {
        const on = laidVoiceOn(record, voice);
        const label = voice === 'own' ? (on ? words.MUTE_RECORDED_VOICE : words.UNMUTE_RECORDED_VOICE) : on ? words.muteAgentVoice(agent) : words.unmuteAgentVoice(agent);
        return (
          <span key={voice} data-voice-head={voice} className="flex items-center gap-1 rounded-md bg-chrome/80 pr-1.5 text-[11px] text-chrome-muted">
            <IconButton
              size="sm"
              label={label}
              icon={on ? <Volume2 /> : <VolumeX />}
              disabled={!writable || recording}
              onClick={() => void setVoiceOn(voice, !on)}
            />
            {voice === 'own' ? words.RECORDED_VOICE : words.agentVoice(agent)}
          </span>
        );
      })}
    </div>
  );
}

/** In a take's card: the voices as switches, and recording it again. */
export function TakeControls({ item }: { item: LaidItem }): ReactElement | null {
  const record = useLaidRecord();
  const speaks = useVoiceover((s) => s.lines !== null);
  const phase = useVoiceTake((s) => s.phase.kind);
  useWorking(editingShown);
  if (!isLaidTake(item)) return null;
  const agent = agentName();
  const off = phase === 'idle' ? voiceTakeOff() : words.AFTER_RECORDING_STOPS;
  const captions = takeCaptionsAction(item);
  return (
    <div className="flex flex-col gap-2" data-take-controls={item.id}>
      {voicesOf(speaks).map((voice) => (
        <label key={voice} data-voice-switch={voice} className="flex min-h-6 items-center justify-between gap-3 text-[12px]">
          <span className="min-w-0 flex-1">{voice === 'own' ? words.RECORDED_VOICE : words.agentVoice(agent)}</span>
          <SwitchInput
            aria-label={voice === 'own' ? words.RECORDED_VOICE : words.agentVoice(agent)}
            checked={laidVoiceOn(record, voice)}
            disabled={item.locked === true}
            onChange={(on) => void setVoiceOn(voice, on)}
          />
        </label>
      ))}
      {voiceTakesShown() ? (
        <Button size="sm" icon={<Mic className="size-3.5" />} disabled={off !== null} title={off ?? undefined} data-take-again="" onClick={() => void recordVoiceTake({ item })}>
          {words.RECORD_AGAIN}
        </Button>
      ) : null}
      {captions !== null ? (
        <Button size="sm" icon={<Pencil className="size-3.5" />} data-take-captions="" onClick={captions.go}>
          {captions.label}
        </Button>
      ) : null}
    </div>
  );
}

/** In the More menu while the agent's voice is turned off. */
export function UnmuteAgentRow(): ReactElement | null {
  const record = useLaidRecord();
  const speaks = useVoiceover((s) => s.lines !== null);
  const writable = useWorking(editingShown);
  if (!speaks || laidVoiceOn(record, 'agent')) return null;
  const agent = agentName();
  return (
    <MenuItem disabled={!writable} onSelect={() => void setVoiceOn('agent', true)}>
      {words.unmuteAgentVoice(agent)}
    </MenuItem>
  );
}

export const unmuteAgentRowShown = (): boolean => useVoiceover.getState().lines !== null && !laidVoiceOn(laidNow(), 'agent');

const clock = (seconds: number): string => {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

/** While a voiceover records: what is recording, for how long, and Stop. */
function VoiceRecordingBar({ startedAt, length }: { startedAt: number; length: number }): ReactElement {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  return createPortal(
    <div
      role="status"
      data-voice-recording-bar=""
      className="fixed left-1/2 top-3 z-[60] flex w-max -translate-x-1/2 items-center gap-3 whitespace-nowrap rounded-full bg-chrome px-3 py-1.5 text-[13px] text-chrome-fg shadow-chrome-popup"
    >
      <span aria-hidden className="size-2.5 animate-pulse rounded-full bg-red-500" />
      <span>{words.RECORDING_YOUR_VOICE}</span>
      <span className="tabular-nums text-chrome-muted">
        {clock((now - startedAt) / 1000)} / {clock(length)}
      </span>
      <Button size="sm" onClick={dropVoiceTake} data-discard-voice="">
        {uiText('Discard')}
      </Button>
      <Button size="sm" variant="primary" icon={<Square className="size-3.5" />} onClick={stopVoiceTake} autoFocus data-stop-voice="">
        {words.STOP_RECORDING}
      </Button>
    </div>,
    document.body,
  );
}

/** Making the take, and what went wrong with it. */
function VoiceoverDialog(): ReactElement | null {
  const phase = useVoiceTake((s) => s.phase);
  const words_ = useRef<HTMLDivElement>(null);
  if (phase.kind !== 'making' && phase.kind !== 'unsaved' && phase.kind !== 'refused') return null;
  const working = phase.kind !== 'refused';
  const written = phase.kind === 'making' && phase.written === true;
  const footer =
    phase.kind === 'refused' ? (
      <Button variant="primary" onClick={dropVoiceTake}>
        {words.CLOSE}
      </Button>
    ) : (
      <>
        {written ? null : <Button onClick={dropVoiceTake}>{phase.kind === 'making' ? words.CANCEL : words.DISCARD}</Button>}
        {phase.kind === 'unsaved' ? (
          <Button
            variant="primary"
            onClick={() => {
              words_.current?.focus();
              retryVoiceTake();
            }}
          >
            {words.TRY_AGAIN}
          </Button>
        ) : null}
      </>
    );
  const progress = phase.kind === 'making' ? Math.round(phase.progress * 100) : 0;
  return (
    <Dialog open onOpenChange={(open) => !open && !working && dropVoiceTake()} title={words.ADD_VOICEOVER} className="w-[min(24rem,calc(100vw-2rem))]" footer={footer}>
      <div ref={words_} tabIndex={-1} data-voice-words="" data-add-voice="" className="flex flex-col gap-3 text-[13px] outline-none">
        {phase.kind === 'making' ? (
          <div className="flex flex-col gap-1.5">
            <span>{phase.waiting === true ? words.WAITING_FOR_AGENT : words.PREPARING_VOICEOVER}</span>
            <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} className="h-1.5 overflow-hidden rounded-full bg-bg-muted">
              <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${progress}%` }} />
            </div>
          </div>
        ) : (
          <p role="alert" className="text-danger">
            {phase.said}
          </p>
        )}
      </div>
    </Dialog>
  );
}

/** What recording a voiceover shows over the page. */
export function VoiceLayer(): ReactElement | null {
  const phase = useVoiceTake((s) => s.phase);
  if (phase.kind === 'recording') return <VoiceRecordingBar startedAt={phase.startedAt} length={phase.span.to - phase.span.from} />;
  return <VoiceoverDialog />;
}

/** The face spot of a camera take while it records, in the picture's own fractions. */
function liveFaceSpot(filmWidth: number, filmHeight: number): FaceSpot {
  return faceSpotOf(laidTakeFace(laidNow()) ?? DEFAULT_TAKE_FACE, { width: filmWidth, height: filmHeight });
}

/** Keeps the lines clear of the face: beside it when it sits near a side, else above it. */
function clearOfFace(face: FaceSpot | null, aspect: number): CSSProperties | undefined {
  if (face === null || face.y < 0.5) return undefined;
  const inset = Math.min(face.x, 1 - face.x) + face.w / 2 + 0.01;
  if (inset <= 0.25) return { insetInline: `${inset * 100}%` };
  return { bottom: `${(1.01 - face.y + (face.w * aspect) / 2) * 100}%` };
}

/** Over the picture while a voiceover records: the line to say now, how far it has got, and the one after. */
export function ReadAlongOverlay({ box, filmWidth, filmHeight }: StageOverlayContext): ReactElement | null {
  const phase = useVoiceTake((s) => s.phase);
  const time = usePlayback((s) => s.time);
  const spoken = useVoiceover((s) => s.lines);
  const parts = useLaidParts();
  const record = useLaidRecord();
  const camera = useRef<HTMLVideoElement>(null);
  const face = phase.kind === 'recording' ? phase.face : null;
  useEffect(() => {
    if (camera.current !== null) camera.current.srcObject = face;
  }, [face]);
  if (phase.kind !== 'recording') return null;
  const list: ReadAlongLine[] = readAlongLines(readingCues(record, parts, spoken), parts);
  const { now, said, next } = readAlongAt(list, time);
  const spot = face === null ? null : liveFaceSpot(filmWidth, filmHeight);
  const across = spot === null ? 0 : spot.w * box.width;
  const [saidText, leftText] = now === null ? ['', ''] : splitSaidWords(now.text, said);
  return (
    <div className="pointer-events-none absolute inset-0" data-read-along-layer="">
      {spot !== null ? (
        <video
          ref={camera}
          muted
          autoPlay
          playsInline
          aria-hidden
          data-live-take-face=""
          className="absolute rounded-full border border-white object-cover"
          style={{ left: spot.x * box.width - across / 2, top: spot.y * box.height - across / 2, width: across, height: across }}
        />
      ) : null}
      {now === null && next === null ? null : (
        <div data-animation-read-along="" className="absolute inset-x-[5%] bottom-[4%] z-[7] flex justify-center" style={clearOfFace(spot, box.width / Math.max(1, box.height))}>
          <div
            dir="auto"
            className="max-w-full text-balance rounded-xl bg-[#141413] px-[0.9em] py-[0.5em] text-center leading-tight text-white"
            style={{ fontSize: `max(1rem, ${Math.min(30, box.height * 0.048)}px)` }}
          >
            {now === null ? null : (
              <div className="line-clamp-4 font-medium">
                {now.cue === true ? saidText : readAlongTail(saidText)}
                <span className="text-[#929088]">{leftText}</span>
              </div>
            )}
            {next === null ? null : (
              <div className="mt-[0.3em] line-clamp-2 text-[max(0.75rem,0.6em)] text-[#929088]">{next.cue === true ? words.nextScene(next.text) : next.text}</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Over the paused picture where a take recorded with the camera is heard: its face, with the controls a recorded
 * scene's face has. A hidden one shows as a ring to show it again.
 */
export function TakeFaceOverlay({ box, filmWidth, filmHeight }: StageOverlayContext): ReactElement | null {
  const time = usePlayback((s) => s.time);
  const playing = usePlayback((s) => s.playing);
  const record = useLaidRecord();
  const parts = useLaidParts();
  const documents = useFilmDocuments();
  const writable = useWorking(editingShown);
  const recording = useVoiceTake((s) => s.phase.kind !== 'idle');
  const carded = useLaidUi((s) => s.selected !== null);
  if (playing || !writable || recording || carded || !laidVoiceOn(record, 'own')) return null;
  const take = takeAt(record, parts, time);
  const filmed = (item: LaidItem): boolean => {
    if (!isLaidTake(item)) return false;
    const file = documents.get(assetDocumentPath(item.asset!));
    return isAssetDocument(file) && (file.w ?? 0) > TAKE_NO_VIDEO_SIZE;
  };
  if (take === null || !filmed(take)) return null;
  const frame = { width: filmWidth, height: filmHeight };
  const stored = take.face ?? laidTakeFace(record);
  const shape: FaceShape = stored.shape ?? 'circle';
  const showing = (laid: LaidRecord): number => laid.items.filter((item) => item.face !== undefined).length;
  const thisTake = (item: LaidItem): boolean => item.id === take.id;
  const place = faceSpotOf(stored, frame);
  const handle: FaceHandle = {
    place,
    hidden: take.face === undefined,
    frame,
    shape,
    move: (next) => void changeLaid(MOVE_FACE, (laid) => withTakeFace(laid, { ...faceOfSpot(next, frame), ...(shape === 'square' ? { shape } : {}) }), faceMoved(next, place, frame), faceMoved(place, next, frame)),
    ...(take.face !== undefined
      ? {
          reshape: (next: FaceShape) =>
            void (next !== shape && changeLaid(CHANGE_FACE_SHAPE, (laid) => withTakeFaceShape(laid, next), faceShapeLabel(next), faceShapeLabel(shape))),
        }
      : {}),
    hide: () => void changeLaid(HIDE_FACE, (laid) => withTakeFacesSet(laid, thisTake, undefined, shape), FACE_HIDDEN, FACE_SHOWN),
    ...(showing(record) > 1 ? { hideAll: () => void changeLaid(HIDE_FACE, (laid) => withTakeFacesSet(laid, filmed, undefined, shape), FACE_HIDDEN, FACE_SHOWN) } : {}),
    show: () =>
      void changeLaid(SHOW_FACE, (laid) => withTakeFacesSet(laid, showing(laid) === 0 ? filmed : thisTake, laidTakeFace(laid), shape), FACE_SHOWN, FACE_HIDDEN),
  };
  return <FaceControls key={take.id} box={box} face={handle} />;
}
