import { uiText } from '../i18n/labels.ts';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { Camera, CircleDot, LoaderCircle, Monitor, Square, Trash2 } from 'lucide-react';
import { Button, Dialog, MenuItem } from '@openartifactsai/ui';
import { splitGoesOn } from '@openartifactsai/motion-core';
import type { SceneMenuContext } from '../timeline/scene-menu.ts';
import { clockParts } from '../recut/actions.ts';
import { useFilmDocuments } from '../clips/scene-clip.ts';
import { agentName, editingShown, useWorking } from '../stores/working.ts';
import { askAboutRecording, closeRecord, dropRecord, recordNow, recordOff, recordShown, retryRecord, startRecord, stopRecord, useRecord } from './record.ts';
import { canRemoveRecording, removeRecording } from './scene.ts';
import { RecordingWords } from './RecordingWords.tsx';
import * as words from './words.ts';

/** In a scene's menu: record, to go right after this scene; on a split scene, only on its last piece. */
export function RecordAfterMenuItem({ span }: SceneMenuContext): ReactElement | null {
  useWorking(editingShown);
  if (!recordShown() || splitGoesOn(clockParts(), span.index)) return null;
  const off = recordOff();
  return (
    <MenuItem icon={<CircleDot className="size-4" />} disabled={off !== null} title={off ?? undefined} data-scene-record="" onSelect={() => startRecord(span.key)}>
      {words.RECORD_AFTER_SCENE}
    </MenuItem>
  );
}

/** In the menu of a scene recorded here: take it back out (one undo step puts it back). */
export function RemoveRecordingMenuItem({ span }: SceneMenuContext): ReactElement | null {
  const documents = useFilmDocuments();
  useWorking(editingShown);
  const sceneId = span.key;
  if (sceneId === null || !canRemoveRecording(sceneId, documents)) return null;
  return (
    <MenuItem icon={<Trash2 className="size-4" />} onSelect={() => removeRecording(sceneId)}>
      {words.REMOVE_RECORDING}
    </MenuItem>
  );
}

const clock = (seconds: number): string => {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

/** While recording: how long so far, the camera's face, and Stop. */
function RecordingBar({ startedAt, face, longest }: { startedAt: number; face: MediaStream | null; longest: number }): ReactElement {
  const [now, setNow] = useState(() => performance.now());
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 250);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (video.current !== null) video.current.srcObject = face;
  }, [face]);
  const seconds = (now - startedAt) / 1000;
  // On the page itself: inside the toolbar its buttons would take the toolbar's square shape.
  return createPortal(
    <>
      <div
        role="status"
        data-recording-bar=""
        className="fixed left-1/2 top-3 z-[60] flex w-max -translate-x-1/2 items-center gap-3 whitespace-nowrap rounded-full bg-chrome px-3 py-1.5 text-[13px] text-chrome-fg shadow-chrome-popup"
      >
        <span aria-hidden className="size-2.5 animate-pulse rounded-full bg-red-500" />
        <span>{words.RECORDING_NOW}</span>
        <span className="tabular-nums text-chrome-muted">
          {clock(seconds)} / {clock(longest)}
        </span>
        <Button size="sm" onClick={dropRecord} data-discard-recording="">
          {uiText('Discard')}
        </Button>
        <Button size="sm" variant="primary" icon={<Square className="size-3.5" />} onClick={stopRecord} autoFocus data-stop-recording="">
          {words.STOP_RECORDING}
        </Button>
      </div>
      {face !== null ? (
        <video
          ref={video}
          muted
          autoPlay
          playsInline
          aria-hidden
          data-recording-face=""
          className="pointer-events-none fixed bottom-6 right-6 z-[60] size-40 rounded-full object-cover shadow-chrome-popup"
        />
      ) : null}
    </>,
    document.body,
  );
}

/** Screen or camera, when both can be recorded. */
function ChooseDialog(): ReactElement {
  return (
    <Dialog open onOpenChange={(open) => !open && dropRecord()} title={words.RECORD} className="w-[min(24rem,calc(100vw-2rem))]" footer={<Button onClick={dropRecord}>{words.CANCEL}</Button>}>
      <div className="flex flex-col gap-2" data-record-choose="">
        <Button icon={<Monitor className="size-4" />} onClick={() => void recordNow('screen')} autoFocus data-record-screen="">
          {words.RECORD_SCREEN}
        </Button>
        <Button icon={<Camera className="size-4" />} onClick={() => void recordNow('camera')} data-record-camera="">
          {words.RECORD_CAMERA}
        </Button>
        <Button icon={<CircleDot className="size-4" />} onClick={() => void recordNow('both')} data-record-both="">
          {uiText('Screen, camera and microphone')}
        </Button>
      </div>
    </Dialog>
  );
}

/** After recording: making and storing the files, what went wrong, or where the recording went. */
function AddRecordingDialog(): ReactElement | null {
  const phase = useRecord((s) => s.phase);
  const agent = agentName();
  if (phase.kind !== 'making' && phase.kind !== 'saving' && phase.kind !== 'unmade' && phase.kind !== 'unsaved' && phase.kind !== 'added') return null;
  const working = phase.kind === 'making' || phase.kind === 'saving';
  const footer =
    phase.kind === 'making' || phase.kind === 'saving' ? (
      <Button onClick={closeRecord}>{words.CANCEL}</Button>
    ) : phase.kind === 'unsaved' || (phase.kind === 'unmade' && phase.retry) ? (
      <>
        <Button onClick={closeRecord}>{words.DISCARD}</Button>
        <Button variant="primary" onClick={retryRecord}>
          {words.TRY_AGAIN}
        </Button>
      </>
    ) : phase.kind === 'added' && phase.row !== undefined ? (
      <Button variant="primary" onClick={closeRecord}>
        {words.DONE}
      </Button>
    ) : phase.kind === 'added' ? (
      <>
        <Button onClick={closeRecord}>{words.DONE}</Button>
        <Button variant="primary" onClick={() => askAboutRecording(phase.blank, phase.scene)}>
          {phase.blank ? words.askMakeAround(agent) : words.askFitIn(agent)}
        </Button>
      </>
    ) : (
      <Button variant="primary" onClick={closeRecord}>
        {words.CLOSE}
      </Button>
    );
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && !working && closeRecord()}
      title={words.ADD_RECORDING}
      className="w-[min(28rem,calc(100vw-2rem))]"
      footer={footer}
    >
      <div className="flex flex-col gap-3 text-[13px]" data-add-recording="">
        {phase.kind === 'making' ? (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between gap-3">
              <span>{words.PREPARING}</span>
              <span className="tabular-nums text-fg-muted">{Math.round(phase.progress * 100)}%</span>
            </div>
            <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(phase.progress * 100)} className="h-1.5 overflow-hidden rounded-full bg-bg-muted">
              <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${phase.progress * 100}%` }} />
            </div>
          </div>
        ) : null}
        {phase.kind === 'saving' ? (
          <p className="flex items-center gap-2 text-fg-muted" aria-live="polite">
            <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
            {phase.waiting ? words.WAITING_FOR_AGENT : words.SAVING}
          </p>
        ) : null}
        {phase.kind === 'unmade' || phase.kind === 'unsaved' ? (
          <p role="alert" className="text-danger">
            {phase.said}
          </p>
        ) : null}
        {phase.kind === 'added' ? <p>{phase.row !== undefined ? words.ADDED_ON_ROW : phase.blank ? words.FIRST_SCENE : words.addedAsScene(phase.scene)}</p> : null}
        {phase.kind === 'added' && phase.silent ? <p className="text-fg-muted">{words.SILENT}</p> : null}
        {phase.kind === 'added' && phase.row === undefined ? <RecordingWords sceneId={phase.id} /> : null}
      </div>
    </Dialog>
  );
}

/** Everything the Record flow shows over the page. */
export function RecordLayer(): ReactElement | null {
  const phase = useRecord((s) => s.phase);
  if (phase.kind === 'choose') return <ChooseDialog />;
  if (phase.kind === 'recording') return <RecordingBar startedAt={phase.startedAt} face={phase.face} longest={phase.longest} />;
  return <AddRecordingDialog />;
}
