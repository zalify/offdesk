import { useEffect, useId, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent, type ReactElement } from 'react';
import { CurrentStorage, KeepFiles, StorageChoice } from '../footage/Storage.tsx';
import { ArrowUp, Film, ImageIcon, LoaderCircle, Pause, Play, Upload, X } from 'lucide-react';
import { announce } from '@openartifactsai/editor-kit';
import { Button, Dialog, ScrubNumberField, cn, minusIgnoredMessage } from '@openartifactsai/ui';
import { MIN_CLIP_SCENE_SECONDS, PHOTO_DESC_MAX, partTimedCaptions } from '@openartifactsai/motion-core';
import { readCaptionFile } from '../captions/caption-file.ts';
import { useWorking } from '../stores/working.ts';
import { addBatch, addPhoto, askFitAdded, editBatchFile, endBatchEdit, moveBatchFileUp, pickFiles, setPhotoDesc, setPhotoLength, toggleBatchFile } from './add-media.ts';
import { addedSummary, isReady, rowAside, rowLine } from './batch-list.ts';
import { ADD_PHOTOS, MEDIA_FILE_ACCEPT, PHOTO_FILE_ACCEPT, VIDEO_FILE_ACCEPT, addVideoPart, closeAddVideo, onRowBlock, rowsShown, setVideoCues, setVideoPart, setVideoSaid, useAddVideo } from './add-video.ts';
import { edgeName, refusedNote, steppedNote, typedNote, type PartEdge, type PartNote, type PartSpan } from './part-note.ts';
import { sliderKey } from './slider-keys.ts';
import * as words from './words.ts';
import * as laidWords from '../laid/words.ts';
import { sceneCardSelector } from './focus-back.ts';
import { useAddingSpot } from './adding-spot.ts';

const THUMBS = 8;
const PART_STEP = 0.1;

/** Stills along the video, taken once it can be seeked: data URLs, `null` where one could not be taken. */
function useStrip(url: string | null, duration: number): ReadonlyArray<string | null> {
  const [stills, setStills] = useState<ReadonlyArray<string | null>>([]);
  useEffect(() => {
    setStills([]);
    if (url === null || !(duration > 0)) return;
    let stopped = false;
    const video = document.createElement('video');
    video.muted = true;
    video.preload = 'auto';
    video.src = url;
    const canvas = document.createElement('canvas');
    const take = async (): Promise<void> => {
      const taken: Array<string | null> = [];
      for (let index = 0; index < THUMBS && !stopped; index++) {
        const at = ((index + 0.5) / THUMBS) * duration;
        const seeked = new Promise<void>((resolve) => video.addEventListener('seeked', () => resolve(), { once: true }));
        video.currentTime = Math.min(at, Math.max(0, duration - 0.05));
        await Promise.race([seeked, new Promise((resolve) => setTimeout(resolve, 3000))]);
        try {
          canvas.height = 48;
          canvas.width = Math.max(1, Math.round((48 * video.videoWidth) / Math.max(1, video.videoHeight)));
          canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
          taken.push(canvas.toDataURL('image/jpeg', 0.6));
        } catch {
          taken.push(null);
        }
        if (!stopped) setStills([...taken]);
      }
    };
    video.addEventListener('loadeddata', () => void take(), { once: true });
    return () => {
      stopped = true;
      video.removeAttribute('src');
      video.load();
    };
  }, [url, duration]);
  return stills;
}

/** The video in a strip of stills, the part to keep between two handles; a key that pushes the other handle says so. */
function PartStrip({ duration, start, end, onNote }: { duration: number; start: number; end: number; onNote: (note: PartNote | null) => void }): ReactElement {
  const url = useAddVideo((s) => s.url);
  const stills = useStrip(url, duration);
  const strip = useRef<HTMLDivElement>(null);
  const toSecond = (clientX: number): number => {
    const box = strip.current?.getBoundingClientRect();
    if (box === undefined || !(box.width > 0)) return 0;
    return Math.round((((clientX - box.left) / box.width) * duration) / PART_STEP) * PART_STEP;
  };
  const handle = (edge: 'start' | 'end'): ReactElement => {
    const value = edge === 'start' ? start : end;
    const move = (to: number, keyed = false): void => {
      const before = { start, end };
      const after = edge === 'start' ? setVideoPart(to, end, 'start') : setVideoPart(start, to, 'end');
      onNote(keyed && after !== null ? steppedNote(edge, before, after) : null);
    };
    const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      event.currentTarget.focus({ preventScroll: true });
    };
    const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) move(toSecond(event.clientX));
    };
    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
      const keyMove = sliderKey(event.key);
      if (keyMove === null) return;
      event.preventDefault();
      if ('to' in keyMove) move(keyMove.to === 'min' ? 0 : duration, true);
      else move(value + keyMove.step * (event.shiftKey ? 1 : PART_STEP), true);
    };
    return (
      <div
        role="slider"
        tabIndex={0}
        aria-label={edge === 'start' ? words.PART_START : words.PART_END}
        aria-valuemin={0}
        aria-valuemax={Math.round(duration * 1000) / 1000}
        aria-valuenow={value}
        aria-valuetext={words.intoVideo(value)}
        className="absolute top-0 bottom-0 z-10 -ml-1.5 flex w-3 cursor-ew-resize justify-center outline-none focus-visible:[&>span]:bg-accent"
        style={{ left: `${(value / duration) * 100}%` }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onKeyDown={onKeyDown}
      >
        <span className="w-1 rounded-full bg-fg" />
      </div>
    );
  };
  return (
    <div ref={strip} aria-label={words.PART_STRIP} role="group" className="relative h-12 overflow-hidden rounded-md bg-surface-2">
      <div className="flex h-full">
        {Array.from({ length: THUMBS }, (_, index) => {
          const still = stills[index] ?? null;
          return (
            <span key={index} className="block h-full flex-1 overflow-hidden">
              {still === null ? null : <img src={still} alt="" draggable={false} className="block h-full w-full object-cover" />}
            </span>
          );
        })}
      </div>
      <div className="pointer-events-none absolute inset-y-0 left-0 bg-black/55" style={{ width: `${(start / duration) * 100}%` }} />
      <div className="pointer-events-none absolute inset-y-0 right-0 bg-black/55" style={{ width: `${(1 - end / duration) * 100}%` }} />
      <div
        className="pointer-events-none absolute inset-y-0 rounded-sm border-2 border-accent"
        style={{ left: `${(start / duration) * 100}%`, width: `${((end - start) / duration) * 100}%` }}
      />
      {handle('start')}
      {handle('end')}
    </div>
  );
}

/** The preview, playing only the part. */
function PartPreview({ start, end }: { start: number; end: number }): ReactElement {
  const url = useAddVideo((s) => s.url);
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    const element = video.current;
    if (element === null || playing) return;
    element.currentTime = start;
  }, [start, playing]);
  const toggle = (): void => {
    const element = video.current;
    if (element === null) return;
    if (playing) {
      element.pause();
      return;
    }
    if (element.currentTime < start || element.currentTime >= end - 0.05) element.currentTime = start;
    void element.play().catch(() => setPlaying(false));
  };
  return (
    <div className="flex flex-col gap-2">
      <video
        ref={video}
        src={url ?? undefined}
        playsInline
        preload="auto"
        className="aspect-video w-full rounded-md bg-black object-contain"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(event) => {
          if (event.currentTarget.currentTime >= end) {
            event.currentTarget.pause();
            event.currentTarget.currentTime = end;
          }
        }}
      />
      <div className="flex justify-start">
        <Button size="sm" icon={playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />} onClick={toggle}>
          {playing ? words.PAUSE_PART : words.PLAY_PART}
        </Button>
      </div>
    </div>
  );
}

function PickView(): ReactElement {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const kind = useAddVideo((s) => s.kind);
  const photo = kind === 'photo';
  const onDrop = (event: DragEvent<HTMLDivElement>): void => {
    // Handled here, so the page's own guard against stray drops lets it through.
    event.preventDefault();
    setOver(false);
    const files = [...event.dataTransfer.files];
    if (files.length > 0) void pickFiles(files);
  };
  return (
    <div
      className={cn('flex flex-col items-center gap-3 rounded-lg border border-dashed border-line px-4 py-8 text-center', over && 'border-accent bg-accent/5')}
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        setOver(true);
      }}
      onDragLeave={(event) => {
        // Moving onto the icon, the words or the button is not leaving the drop zone.
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={onDrop}
    >
      {photo ? <ImageIcon className="size-6 text-fg-muted" aria-hidden /> : <Film className="size-6 text-fg-muted" aria-hidden />}
      <p className="text-[13px] text-fg-muted">{photo ? words.DROP_PHOTO_HERE : ADD_PHOTOS ? words.DROP_MEDIA_HERE : words.DROP_HERE}</p>
      <Button variant="primary" onClick={() => input.current?.click()}>
        {photo ? words.CHOOSE_PHOTO : words.CHOOSE_FILE}
      </Button>
      <input
        ref={input}
        type="file"
        multiple={!photo}
        accept={photo ? PHOTO_FILE_ACCEPT : ADD_PHOTOS ? MEDIA_FILE_ACCEPT : VIDEO_FILE_ACCEPT}
        className="hidden"
        aria-label={photo ? words.CHOOSE_PHOTO : words.CHOOSE_FILE}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = '';
          if (files.length > 0) void pickFiles(files);
        }}
      />
      {!photo && <KeepFiles />}
    </div>
  );
}

/** A typed start or end being settled: the field commits, then says where it held the value. */
interface TypedPart {
  edge: PartEdge;
  before: PartSpan;
  after: PartSpan;
  held: 'max' | 'min' | null;
  /** Left by moving the focus away (Enter and the arrow keys only say what they pushed). */
  left: boolean;
}

function ChooseView(): ReactElement | null {
  const facts = useAddVideo((s) => s.facts);
  const start = useAddVideo((s) => s.start);
  const end = useAddVideo((s) => s.end);
  const longest = useAddVideo((s) => s.longest);
  const [note, setNote] = useState<PartNote | null>(null);
  const noteId = useId();
  const leaving = useRef(false);
  const typed = useRef<TypedPart | null>(null);
  if (facts === null) return null;
  const total = facts.duration;
  const shortest = Math.min(MIN_CLIP_SCENE_SECONDS, total);
  const tell = (next: PartNote | null): void => {
    setNote(next);
    if (next !== null) announce(next.words);
  };
  const settle = (edge: PartEdge, change: (entry: TypedPart) => void): void => {
    if (typed.current === null || typed.current.edge !== edge) {
      const { start: now, end: then } = useAddVideo.getState();
      typed.current = { edge, before: { start: now, end: then }, after: { start: now, end: then }, held: null, left: leaving.current };
      queueMicrotask(() => {
        const entry = typed.current;
        typed.current = null;
        if (entry === null) return;
        tell(entry.left ? typedNote(entry.edge, entry.held, entry.before, entry.after) : steppedNote(entry.edge, entry.before, entry.after));
      });
    }
    change(typed.current);
  };
  const field = (edge: PartEdge): ReactElement => (
    <ScrubNumberField
      aria-label={edge === 'start' ? words.PART_START : words.PART_END}
      aria-describedby={note?.edge === edge ? noteId : undefined}
      label={edgeName(edge)}
      value={edge === 'start' ? start : end}
      unit={words.SECONDS_UNIT}
      step={PART_STEP}
      largeStep={1}
      precision={1}
      min={edge === 'start' ? 0 : Math.round(shortest * 1000) / 1000}
      max={Math.round((edge === 'start' ? Math.max(0, total - shortest) : total) * 1000) / 1000}
      strict
      onCommit={(value) =>
        settle(edge, (entry) => {
          const now = useAddVideo.getState();
          entry.after = (edge === 'start' ? setVideoPart(value, now.end, 'start') : setVideoPart(now.start, value, 'end')) ?? entry.after;
        })
      }
      onLimit={(limits) => {
        if (limits.some((limit) => limit.reason === 'no-minus')) announce(minusIgnoredMessage(edgeName(edge)));
        const held = limits.map((limit) => limit.reason).find((reason): reason is 'max' | 'min' => reason !== 'no-minus');
        if (held !== undefined) settle(edge, (entry) => void (entry.held = held));
      }}
      onRefuse={() => tell(refusedNote(edge))}
    />
  );
  return (
    <div className="flex flex-col gap-3">
      <PartPreview start={start} end={end} />
      <PartStrip duration={total} start={start} end={end} onNote={setNote} />
      <div
        className="grid grid-cols-2 gap-2"
        onBlurCapture={() => void (leaving.current = true)}
        onBlur={() => void (leaving.current = false)}
      >
        {field('start')}
        {field('end')}
      </div>
      {note === null ? null : (
        <p id={noteId} data-part-told="" className={cn('text-xs', note.refused ? 'text-danger' : 'text-fg-muted')}>
          {note.words}
        </p>
      )}
      <p className="text-xs text-fg-muted">{words.partNote(end - start, total, longest)}</p>
    </div>
  );
}

/** What the video says, typed: spread over the part as its captions. */
function SaidField({ off }: { off: boolean }): ReactElement {
  const said = useAddVideo((s) => s.said);
  return (
    <label className="flex flex-col gap-1 text-xs">
      <span className="text-fg-muted">{words.WHATS_SAID}</span>
      <textarea
        rows={2}
        dir="auto"
        className="max-h-32 min-h-[52px] resize-none rounded-md border border-line bg-surface px-2 py-1 text-[13px] outline-none [field-sizing:content] focus-visible:border-accent"
        value={said}
        placeholder={words.WHATS_SAID_HINT}
        disabled={off}
        onChange={(event) => setVideoSaid(event.target.value)}
      />
    </label>
  );
}

/** Captions from a file: how many fall in the part, and a button to take them away. */
function CaptionFileStatus(): ReactElement | null {
  const cues = useAddVideo((s) => s.cues);
  const start = useAddVideo((s) => s.start);
  const end = useAddVideo((s) => s.end);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  if (cues === null) return null;
  const { lines, left } = partTimedCaptions(cues, start, end);
  return (
    <div ref={box} className="flex flex-wrap items-center gap-x-2 text-xs" data-captions-from-file="">
      <span id={id} role="status">
        {words.captionsFromFile(lines.length)}
        {left > 0 ? <span className="block text-fg-muted">{words.lastDidNotFit(left)}</span> : null}
      </span>
      <Button
        size="sm"
        variant="ghost"
        aria-label={words.REMOVE_CAPTION_FILE}
        aria-describedby={id}
        data-caption-file-remove=""
        onClick={() => {
          const dialog = box.current?.closest('[role="dialog"]');
          setVideoCues(null);
          announce(words.CAPTION_FILE_REMOVED);
          requestAnimationFrame(() => dialog?.querySelector<HTMLElement>('[data-caption-file]')?.focus());
        }}
      >
        {words.REMOVE}
      </Button>
    </div>
  );
}

/** What the video says: typed, or read from an SRT or VTT file; nothing to say for a video without sound. */
function SaidArea({ off }: { off: boolean }): ReactElement | null {
  const facts = useAddVideo((s) => s.facts);
  const cues = useAddVideo((s) => s.cues);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  if (facts === null || !facts.hasSound) return null;
  if (cues !== null) return <CaptionFileStatus />;
  return (
    <div ref={box} className="flex flex-col gap-1">
      <SaidField off={off} />
      <Button
        size="sm"
        variant="ghost"
        className="self-start"
        icon={<Upload className="size-3.5" />}
        data-caption-file=""
        disabled={off}
        onClick={() => input.current?.click()}
      >
        {words.USE_CAPTION_FILE}
      </Button>
      <input
        ref={input}
        type="file"
        accept=".srt,.vtt"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file === undefined) return;
          const dialog = box.current?.closest('[role="dialog"]');
          void readCaptionFile(file).then((read) => {
            if (read.length === 0) {
              useAddVideo.setState({ error: words.CAPTION_FILE_UNREAD });
              return;
            }
            setVideoCues(read);
            requestAnimationFrame(() => dialog?.querySelector<HTMLElement>('[data-caption-file-remove]')?.focus());
          });
        }}
      />
    </div>
  );
}

/** A photo to add: the picture, how long it shows and what it shows. */
function PhotoView(): ReactElement | null {
  const photo = useAddVideo((s) => s.photo);
  const longest = useAddVideo((s) => s.longest);
  const phase = useAddVideo((s) => s.phase);
  if (photo === null) return null;
  const off = phase !== 'photo';
  return (
    <div className="flex flex-col gap-3" data-add-photo="">
      <img src={photo.url} alt="" className="aspect-video w-full rounded-md bg-surface-2 object-contain" />
      <ScrubNumberField
        aria-label={words.LENGTH}
        aria-description={words.IN_SECONDS}
        label={words.LENGTH}
        value={photo.length}
        unit={words.SECONDS_UNIT}
        step={PART_STEP * 5}
        largeStep={1}
        precision={1}
        min={0.5}
        max={Math.max(0.5, Math.round(longest * 1000) / 1000)}
        disabled={off}
        onCommit={setPhotoLength}
      />
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-fg-muted">{words.DESCRIPTION}</span>
        <input
          type="text"
          className="h-8 rounded-md border border-line bg-surface px-2 text-[13px] outline-none focus-visible:border-accent"
          value={photo.desc}
          maxLength={PHOTO_DESC_MAX}
          placeholder={words.DESCRIPTION_PLACEHOLDER}
          disabled={off}
          onChange={(event) => {
            if (event.target.value.length >= PHOTO_DESC_MAX && photo.desc.length < PHOTO_DESC_MAX) announce(words.DESCRIPTION_FULL);
            setPhotoDesc(event.target.value);
          }}
        />
      </label>
    </div>
  );
}

/** Several files to add at once: each with what it adds, or why it is left out; each can be moved up, trimmed or edited. */
function BatchView(): ReactElement | null {
  const batch = useAddVideo((s) => s.batch);
  const phase = useAddVideo((s) => s.phase);
  const backTo = useAddVideo((s) => s.backTo);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (backTo !== null) list.current?.querySelector<HTMLElement>(`[data-batch-edit="${backTo}"]`)?.focus();
  }, [backTo]);
  if (batch === null) return null;
  const ready = batch.filter((item) => item.skip === null).length;
  const firstReady = batch.findIndex(isReady);
  const off = phase !== 'batch';
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-fg-muted" aria-live="polite">
        {words.filesReady(ready, batch.length - ready)}
      </p>
      <ul ref={list} aria-label={words.FILES_TO_ADD} className="flex max-h-60 flex-col gap-1 overflow-auto">
        {batch.map((item, index) => {
          const name = item.file.name;
          const aside = rowAside(item);
          const listed = isReady(item);
          return (
            <li key={item.key} data-batch-row={item.key} className="flex items-center gap-2 rounded-md bg-surface-2 px-2 py-1.5">
              {item.kind === 'photo' ? <ImageIcon className="size-3.5 shrink-0" aria-hidden /> : <Film className="size-3.5 shrink-0" aria-hidden />}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate">{name}</span>
                {item.facts && item.kind === 'video' && (
                  <StorageChoice key={item.key + ':' + item.start} file={item.file} facts={item.facts} short />
                )}
                <span className={cn('text-xs', item.skip === null ? 'text-fg' : 'text-fg-muted')}>
                  {rowLine(item)}
                  {aside === null ? null : <span className="text-fg-muted"> · {aside}</span>}
                </span>
              </span>
              {listed ? (
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<ArrowUp className="size-3.5" />}
                  aria-label={words.moveUp(name)}
                  aria-disabled={index === firstReady || undefined}
                  className={index === firstReady ? 'opacity-40' : undefined}
                  disabled={off}
                  data-batch-up=""
                  onClick={() => moveBatchFileUp(item.key)}
                />
              ) : null}
              {listed ? (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={item.kind === 'photo' ? words.editNamed(name) : words.trimNamed(name)}
                  disabled={off}
                  data-batch-edit={item.key}
                  onClick={() => void editBatchFile(item.key)}
                >
                  {item.kind === 'photo' ? words.EDIT : words.TRIM}
                </Button>
              ) : null}
              {item.kind !== null && (item.skip === null || item.skip === words.LEFT_OUT) ? (
                <Button size="sm" disabled={off} onClick={() => toggleBatchFile(item.key)}>
                  {item.skip === null ? words.leaveOut(name) : words.putBackIn(name)}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** What became of the files that were not added, or went in without their sound. */
function NotesView(): ReactElement | null {
  const notes = useAddVideo((s) => s.notes);
  if (notes.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1" data-batch-notes="">
      {notes.map((note) => (
        <li key={note.key} className="flex flex-col rounded-md bg-surface-2 px-2 py-1.5">
          <span className="truncate">{note.name}</span>
          <span className={cn('text-xs', note.off ? 'text-fg-muted' : 'text-fg')}>{note.said}</span>
        </li>
      ))}
    </ul>
  );
}

function WorkingView(): ReactElement {
  const phase = useAddVideo((s) => s.phase);
  const progress = useAddVideo((s) => s.progress);
  const batch = useAddVideo((s) => s.batch);
  const at = useAddVideo((s) => s.batchAt);
  const share = Math.round(Math.min(1, Math.max(0, progress)) * 100);
  const total = batch?.filter((item) => item.skip === null).length ?? 0;
  return (
    <div className="flex flex-col gap-2" aria-live="polite">
      <div className="flex items-center gap-2 text-xs">
        <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
        <span>{batch !== null && at > 0 ? (phase === 'saving' ? words.savingFile(at, total) : words.preparingFile(at, total)) : phase === 'saving' ? words.SAVING : words.PREPARING}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={share}>
        <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${phase === 'saving' ? 100 : share}%` }} />
      </div>
    </div>
  );
}

/** The dialog shrunk onto the card of the scene being made: how far along it is, and a way to stop. */
function ShrunkView({ saving, progress }: { saving: boolean; progress: number }): ReactElement {
  const stop = useRef<HTMLButtonElement | null>(null);
  // The focused control of the full dialog is gone; the focus stays in the dialog.
  useEffect(() => {
    if (document.hasFocus() && (document.activeElement === document.body || document.activeElement === null)) stop.current?.focus({ preventScroll: true });
  }, []);
  const share = Math.round(Math.min(1, Math.max(0, progress)) * 100);
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1.5 px-2 text-xs" data-adding-shrunk="">
      {saving ? (
        <p className="min-w-0 flex-1 truncate" aria-live="polite">
          {words.SAVING}
        </p>
      ) : (
        <div role="progressbar" aria-label={words.PREPARING} aria-valuemin={0} aria-valuemax={100} aria-valuenow={share} className="flex min-w-0 flex-1 items-baseline gap-1.5">
          <span className="min-w-0 flex-1 truncate">{words.PREPARING}</span>
          <span className="tabular-nums text-fg-muted">{share}%</span>
        </div>
      )}
      <button ref={stop} type="button" aria-label={words.CANCEL} className="shrink-0 rounded p-0.5 text-fg-muted hover:bg-hover hover:text-fg" onClick={closeAddVideo}>
        <X className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}

function AddedView(): ReactElement | null {
  const added = useAddVideo((s) => s.added);
  const agent = useWorking((s) => s.name);
  if (added === null) return null;
  const count = added.count ?? 1;
  const said = added.row === true
    ? added.photo === true || added.videos === false
      ? words.addedOnRows(count)
      : count > 1
        ? words.ADDED_IN_TURN
        : words.ADDED_ON_ROW
    : count === 0
      ? addedSummary({ count: 0, first: 0, skipped: 0, silent: 0, videosOnly: added.videos === true })
      : count > 1
      ? added.blank
        ? added.videos === true
          ? words.addedVideosToBlank(agent)
          : words.addedFilesToBlank(agent)
        : words.addedScenes(added.scene, added.scene + count - 1)
      : added.blank
        ? added.photo === true
          ? words.addedPhotoToBlank(agent)
          : words.addedToBlank(agent)
        : words.addedAs(added.scene);
  return (
    <>
      <p className="text-[13px]">{said}</p>
      <NotesView />
    </>
  );
}

/** Adding a video: pick a file, choose the part, add it as a scene. */
export function AddVideoDialog(): ReactElement | null {
  const open = useAddVideo((s) => s.open);
  const phase = useAddVideo((s) => s.phase);
  const error = useAddVideo((s) => s.error);
  const added = useAddVideo((s) => s.added);
  const agent = useWorking((s) => s.name);
  const kind = useAddVideo((s) => s.kind);
  const photo = useAddVideo((s) => s.photo);
  const batch = useAddVideo((s) => s.batch);
  const editing = useAddVideo((s) => s.editing);
  const start = useAddVideo((s) => s.start);
  const end = useAddVideo((s) => s.end);
  const over = useAddVideo((s) => s.over);
  const after = useAddVideo((s) => s.after);
  const placing = useAddVideo((s) => s.placing);
  const progress = useAddVideo((s) => s.progress);
  // While the part is made into a scene and saved, the dialog sits on its card in the strip, when that card is in view.
  const spot = useAddingSpot(open && placing && (phase === 'preparing' || phase === 'saving'));
  // Offered while the rows on the timeline can take one: redrawn as the agent starts or stops and comment mode turns.
  useWorking((s) => s.activity);
  if (!open) return null;
  const busy = phase === 'reading' || phase === 'preparing' || phase === 'saving';
  const ready = batch?.filter((item) => item.skip === null).length ?? 0;
  const many = (added?.count ?? 1) > 1;
  const none = added?.count === 0;
  const addButton =
    editing !== null ? (
      <Button variant="primary" disabled={phase !== 'choose' && phase !== 'photo'} onClick={() => endBatchEdit(true)}>
        {words.DONE}
      </Button>
    ) : batch !== null ? (
      <Button variant="primary" disabled={phase !== 'batch' || ready === 0} onClick={() => void addBatch()}>
        {words.addCount(ready)}
      </Button>
    ) : photo !== null ? (
      <Button variant="primary" disabled={phase !== 'photo'} onClick={() => void addPhoto()}>
        {words.ADD}
      </Button>
    ) : over !== null && (phase === 'choose' || phase === 'preparing' || phase === 'saving') ? (
      <Button variant="primary" data-replace-video="" disabled={phase !== 'choose'} onClick={() => void addVideoPart()}>
        {words.REPLACE}
      </Button>
    ) : phase === 'choose' || phase === 'preparing' || phase === 'saving' ? (
      <>
        {after !== null && rowsShown() && onRowBlock() === null ? (
          <Button data-add-row="" disabled={phase !== 'choose' || end - start < MIN_CLIP_SCENE_SECONDS} onClick={() => void addVideoPart(true)}>
            {words.ADD_ON_ROW}
          </Button>
        ) : null}
        <Button variant="primary" disabled={phase !== 'choose'} onClick={() => void addVideoPart()}>
          {words.ADD}
        </Button>
      </>
    ) : null;
  const footer =
    phase === 'added' && none ? (
      <Button key="done" variant="primary" onClick={closeAddVideo} autoFocus>
        {words.DONE}
      </Button>
    ) : phase === 'added' && added?.row === true ? (
      <Button key="done" variant="primary" onClick={closeAddVideo} autoFocus>
        {words.DONE}
      </Button>
    ) : phase === 'added' ? (
      <>
        <Button key="done" onClick={closeAddVideo} autoFocus={many}>
          {words.DONE}
        </Button>
        <Button
          variant="primary"
          onClick={() => {
            if (added !== null) void askFitAdded(added);
            closeAddVideo();
          }}
        >
          {many ? words.askFitThem(agent) : words.askFit(agent)}
        </Button>
      </>
    ) : (
      <>
        <Button key="cancel" onClick={editing !== null ? () => endBatchEdit(false) : closeAddVideo}>
          {words.CANCEL}
        </Button>
        {addButton}
      </>
    );
  const title = over !== null ? laidWords.replacePrompt('video') : batch !== null ? words.ADD_VIDEO_OR_PHOTO : kind === 'photo' || photo !== null ? words.ADD_PHOTO : words.ADD_VIDEO;
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) closeAddVideo();
      }}
      title={title}
      className="w-[min(34rem,calc(100vw-2rem))]"
      footer={spot === null ? footer : undefined}
      place={spot}
      keepOnOutsideClick={phase === 'preparing' || phase === 'saving'}
      finalFocus={phase === 'added' && added?.sceneId !== undefined ? () => document.querySelector<HTMLElement>(sceneCardSelector(added.sceneId ?? '')) ?? true : undefined}
    >
      {spot !== null ? (
        <ShrunkView saving={phase === 'saving'} progress={progress} />
      ) : (
      <div className="flex flex-col gap-3 text-[13px]">
        {phase === 'pick' ? <PickView /> : null}
        {phase === 'reading' ? (
          <p className="flex items-center gap-2 text-fg-muted" aria-live="polite">
            <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
            {kind === 'photo' || batch !== null ? words.READING_FILE : words.READING}
          </p>
        ) : null}
        {batch !== null && editing === null && phase !== 'added' && phase !== 'reading' ? <BatchView /> : null}
        {photo !== null && phase !== 'added' ? <PhotoView /> : null}
        {(batch === null || editing !== null) && photo === null && (phase === 'choose' || phase === 'preparing' || phase === 'saving') ? (
          <>
            <ChooseView />
            <CurrentStorage/>
            {editing === null ? <SaidArea off={phase !== 'choose'} /> : null}
          </>
        ) : null}
        {phase === 'preparing' || phase === 'saving' ? <WorkingView /> : null}
        {phase === 'added' ? <AddedView /> : null}
        {error !== null && !busy ? (
          <p role="alert" className="text-xs text-danger">
            {error}
          </p>
        ) : null}
        {phase !== 'added' ? <p className="text-xs text-fg-muted">{kind === 'photo' || photo !== null || batch !== null ? words.RIGHTS_NOTE_MEDIA : words.RIGHTS_NOTE}</p> : null}
      </div>
      )}
    </Dialog>
  );
}
