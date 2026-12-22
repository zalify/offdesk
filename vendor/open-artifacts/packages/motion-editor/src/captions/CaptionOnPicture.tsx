/**
 * The caption shown on the picture, changed right there: while the picture holds still, a press on the caption opens
 * a field over it with the caret at the end. Enter or leaving keeps the words, Escape drops them; focus then goes
 * back to Play. Where the caption is drawn comes from the stage's text report.
 */

import { useEffect, useRef, useState, type ReactElement } from 'react';
import { create } from 'zustand';
import type { StageCaption, StageToHost } from '@openartifactsai/motion-stage';
import { cn, isComposingKey } from '@openartifactsai/ui';
import { activeCaptionLine, clearOfSpans, heardTakeAt, takeCaptionsKey, takeHushSpans, visibleCaptionIndices } from '@openartifactsai/motion-core';
import { useLaidParts, useLaidRecord, useLaidSaid } from '../laid/state.ts';
import { useVoiceover } from '../voiceover/store.ts';
import { filmEngine } from '../engine/engine-context.ts';
import type { StageOverlayContext } from '../player/overlays.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import { useComments } from '../comments/comments.ts';
import { useFilmDocuments } from '../clips/scene-clip.ts';
import { keepCaptionWords } from './CaptionsSection.tsx';
import { sceneCaptions, takeCaptionList } from './scene-captions.ts';
import { captionWords, inSource, onTimeline } from './timing.ts';
import * as words from './words.ts';
import { playButton } from '../transport/focus-play.ts';

/** Where the stage last drew a caption, in film pixels; `null` when none shows. */
export const useCaptionBox = create<{ box: StageCaption | null }>()(() => ({ box: null }));

/** Keeps {@link useCaptionBox} to what the stage reports, and forgets it once the picture moves. */
export function watchCaptionBox(): () => void {
  const hear = (message: StageToHost): void => {
    if (message.type === 'texts') useCaptionBox.setState({ box: message.caption ?? null });
  };
  const stopHearing = filmEngine()?.onStageMessage(hear) ?? (() => undefined);
  const stopPlaying = usePlayback.subscribe((state, before) => {
    if (state.playing && !before.playing) useCaptionBox.setState({ box: null });
  });
  const stopMeta = useFilm.subscribe((state, before) => {
    if (state.meta !== before.meta) useCaptionBox.setState({ box: null });
  });
  return () => {
    stopHearing();
    stopPlaying();
    stopMeta();
    useCaptionBox.setState({ box: null });
  };
}

const percent = (fraction: number): string => `${fraction * 100}%`;

function focusPlay(): void {
  const play = playButton();
  play?.focus({ preventScroll: true });
}

export function CaptionOnPicture({ filmWidth, filmHeight, scale }: StageOverlayContext): ReactElement | null {
  const box = useCaptionBox((s) => s.box);
  const time = usePlayback((s) => s.time);
  const playing = usePlayback((s) => s.playing);
  const parts = useFilm((s) => s.clock?.parts ?? null);
  const partAt = useFilm((s) => s.clock?.partAtPlay(time) ?? -1);
  const documents = useFilmDocuments();
  const writable = useWorking((s) => editingShown(s) && s.activity !== 'working');
  const commenting = useComments((s) => s.on);
  const [editing, setEditing] = useState<{ sceneId: string; index: number } | null>(null);
  const record = useLaidRecord();
  const laidParts = useLaidParts();
  const part = parts?.[partAt];
  const laidSaid = useLaidSaid();
  const voiced = useVoiceover((s) => s.lines);
  const covers = (line: { at: number; dur: number }): boolean => line.at <= time && time < line.at + line.dur;
  // A take's line, when one shows, is drawn over the scene's: then it is the take's words that are edited here.
  const take = laidSaid.some((line) => line.take === true && covers(line)) ? heardTakeAt(record, laidParts, time) : null;
  const scene = take !== null ? takeCaptionList(takeCaptionsKey(take.item.id), record, laidParts) : sceneCaptions(part?.key ?? null, part, documents);
  const sceneNow = scene === null ? -1 : activeCaptionLine(scene.lines, inSource(scene.clock, time));
  const sceneLine = scene?.lines[sceneNow];
  const laidOver = laidSaid.some((line) => line.laid === true && covers(line) && (sceneLine === undefined || scene === null || line.at >= onTimeline(scene.clock, sceneLine.at)));
  const agentOver = clearOfSpans(voiced ?? [], takeHushSpans(record, laidParts)).some(covers);
  // A laid video's line or the agent's narration drawn there is not the scene's own: nothing to change on the picture.
  const now = take === null && (laidOver || agentOver) ? -1 : sceneNow;
  useEffect(() => {
    if (playing || !writable || commenting) setEditing(null);
  }, [playing, writable, commenting]);
  if (box === null || scene === null || !(filmWidth > 0) || !(filmHeight > 0) || playing || !writable || commenting) return null;
  const open = editing !== null && editing.sceneId === scene.sceneId ? editing.index : now;
  const line = scene.lines[open];
  if (line === undefined) return null;
  const number = visibleCaptionIndices(scene.lines, scene.clock.span).indexOf(open) + 1;
  const place = { left: percent(box.x / filmWidth), top: percent(box.y / filmHeight), width: percent(box.w / filmWidth), height: percent(box.h / filmHeight) };
  if (editing === null)
    return (
      <button
        type="button"
        tabIndex={-1}
        data-caption-spot=""
        aria-label={words.editCaption(line.text)}
        className="absolute cursor-text rounded-[4px] outline-offset-2 hover:outline-2 hover:outline-chrome-accent/70"
        style={place}
        onClick={() => setEditing({ sceneId: scene.sceneId, index: now })}
      />
    );
  return (
    <PictureField
      key={`${scene.sceneId}:${open}`}
      text={line.text}
      label={words.captionOnPicture(Math.max(1, number))}
      place={place}
      fontPx={Math.max(12, Math.round(box.h * scale * 0.5))}
      onKeep={(text) => keepCaptionWords(scene.sceneId, line, Math.max(1, number), text)}
      onDone={() => setEditing(null)}
    />
  );
}

interface FieldProps {
  text: string;
  label: string;
  place: { left: string; top: string; width: string; height: string };
  fontPx: number;
  onKeep: (text: string) => boolean;
  onDone: () => void;
}

function PictureField({ text, label, place, fontPx, onKeep, onDone }: FieldProps): ReactElement {
  const [draft, setDraft] = useState(text);
  const field = useRef<HTMLTextAreaElement | null>(null);
  const closed = useRef(false);
  useEffect(() => {
    const element = field.current;
    if (element === null) return;
    element.focus({ preventScroll: true });
    element.setSelectionRange(element.value.length, element.value.length);
  }, []);
  const close = (keep: boolean): void => {
    if (closed.current) return;
    if (keep && captionWords(draft) !== captionWords(text) && !onKeep(draft)) return;
    closed.current = true;
    onDone();
    focusPlay();
  };
  return (
    <div className="pointer-events-none absolute flex items-center justify-center" style={place}>
      <textarea
        ref={field}
        aria-label={label}
        dir="auto"
        rows={1}
        value={draft}
        className={cn(
          'pointer-events-auto min-h-full min-w-full resize-none rounded-[0.3em] bg-black px-[0.4em] py-[0.15em] text-center leading-snug text-white outline-2 outline-chrome-accent [field-sizing:content]',
        )}
        style={{ fontSize: fontPx }}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => close(true)}
        onKeyDown={(event) => {
          if (isComposingKey(event.nativeEvent)) return;
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            close(true);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            close(false);
          }
        }}
      />
    </div>
  );
}
