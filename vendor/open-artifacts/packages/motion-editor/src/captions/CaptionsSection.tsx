import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { Plus, Upload } from 'lucide-react';
import { announce } from '@openartifactsai/editor-kit';
import { Button, ScrubNumberField, cn, isComposingKey, toast } from '@openartifactsai/ui';
import {
  MAX_CAPTION_FIELD_LENGTH,
  clipTimedCaptions,
  insertCaptionLine,
  moveCaptionLine,
  nextCaptionStart,
  replaceCaptionText,
  captionAddedOff,
  captionSplitOff,
  saidLinesFit,
  spliceClipCaptions,
  splitSaidText,
  timeSaidLines,
  activeCaptionLine,
  captionStartBounds,
  cleanSaidText,
  visibleCaptionIndices,
  type CaptionCueRead,
  type SaidLine,
} from '@openartifactsai/motion-core';
import { pause, seekTo } from '../engine/actions.ts';
import { usePlayback } from '../stores/playback.ts';
import { useWorking } from '../stores/working.ts';
import { knownClipLength, sceneClip } from '../clips/scene-clip.ts';
import { voiceClock } from '../voiceover/lines.ts';
import { captionsOpen, changeCaptions, useSceneCaptions, type SceneCaptions } from './scene-captions.ts';
import { captionWords, findCaption, inSource, onTimeline, tenths } from './timing.ts';
import { readCaptionFile } from './caption-file.ts';
import * as words from './words.ts';
import { useKeepOnLeave } from '../clips/keep-on-leave.ts';

/** The words fit as captions; says so when they do not. */
function fits(text: string): boolean {
  if (saidLinesFit(cleanSaidText(text))) return true;
  toast.add({ title: words.TOO_LONG });
  return false;
}

/** Caption files the picker offers. iPhone and iPad (and an iPad that asks as a Mac) grey out .srt and .vtt unless any file may be picked. */
export function captionFileAccept(agent: { userAgent: string; maxTouchPoints: number }): string {
  const says = (name: string): boolean => agent.userAgent.includes(name);
  const touchApple = ['iPhone', 'iPad', 'iPod'].some(says) || (says('Macintosh') && agent.maxTouchPoints > 1);
  return touchApple ? '.srt,.vtt,application/octet-stream' : '.srt,.vtt';
}

/** Keeps new words for the caption that was `line`; empty words take it out. `onSplit` hears the caption to move on to. */
export function keepCaptionWords(sceneId: string, line: SaidLine, number: number, text: string, onSplit?: (line: SaidLine | null) => void): boolean {
  if (!fits(text)) return false;
  const gone = captionWords(text) === '';
  const result = changeCaptions(
    sceneId,
    (lines) => {
      const index = findCaption(lines, line);
      if (index < 0) return null;
      const made = replaceCaptionText(lines, index, text);
      onSplit?.(captionSplitOff(lines, made, index));
      return made;
    },
    gone ? words.captionRemoved(number) : undefined,
  );
  return result === 'done';
}

/** Typed words, spread over the scene as its captions (a scene that shows none yet). */
function SaidField({ sceneId, off }: { sceneId: string; off: boolean }): ReactElement {
  const [draft, setDraft] = useState('');
  const typed = useRef<HTMLTextAreaElement | null>(null);
  const keep = (): void => {
    const text = cleanSaidText(draft);
    if (text === '' || !fits(text)) return;
    const result = changeCaptions(
      sceneId,
      (lines, scene) => (visibleCaptionIndices(lines, scene.clock.span).length > 0 ? null : spliceClipCaptions(lines, scene.clock.span, timeSaidLines(splitSaidText(text), scene.clock.span.from, scene.clock.span.to))),
      words.CAPTIONS_SAVED,
    );
    if (result !== 'done') return;
    setDraft('');
    if (typed.current !== null && document.activeElement === typed.current) focusCaptionField(typed.current, (list) => list.querySelector<HTMLTextAreaElement>('[data-caption] textarea'));
  };
  useKeepOnLeave(() => {
    if (!off) keep();
  });
  return (
    <textarea
      ref={typed}
      aria-label={words.WHATS_SAID}
      placeholder={words.WHATS_SAID_HINT}
      dir="auto"
      rows={2}
      value={draft}
      readOnly={off}
      aria-disabled={off || undefined}
      title={off ? words.WORDS_OFF : undefined}
      className={fieldClass(false)}
      onFocus={() => pause()}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={keep}
      onKeyDown={(event) => {
        if (isComposingKey(event.nativeEvent)) return;
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          keep();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          setDraft('');
        }
      }}
    />
  );
}

/**
 * Once the list shows it, moves the focus from `from` to the caption field `find` picks in the same list, the caret at
 * its end; leaves it when the focus went elsewhere meanwhile.
 */
function focusCaptionField(from: HTMLElement, find: (list: HTMLElement) => HTMLTextAreaElement | null, tries = 20): void {
  const list = from.closest<HTMLElement>('[data-captions-of]');
  if (list === null) return;
  const attempt = (left: number): void => {
    if (document.activeElement !== from && document.activeElement !== document.body) return;
    const field = find(list);
    if (field === null || field === from) {
      if (left > 0) requestAnimationFrame(() => attempt(left - 1));
      return;
    }
    field.focus();
    if (document.activeElement === field) field.setSelectionRange(field.value.length, field.value.length);
  };
  requestAnimationFrame(() => attempt(tries));
}

/** The field of the caption that starts at `line`'s second and says its words. */
const captionFieldFor =
  (line: SaidLine) =>
  (list: HTMLElement): HTMLTextAreaElement | null => {
    const field = list.querySelector<HTMLTextAreaElement>(`[data-caption-at="${line.at}"] textarea`);
    return field !== null && field.value === line.text ? field : null;
  };

const fieldClass = (near: boolean): string =>
  cn(
    'max-h-40 min-h-[26px] w-full min-w-0 resize-none rounded-[5px] border bg-chrome-field px-2 py-1 text-[13px] leading-4 outline-none [field-sizing:content]',
    'focus:border-[var(--vid-played)] read-only:text-chrome-muted',
    near ? 'border-[var(--vid-played)]/60' : 'border-chrome-line',
  );

interface RowProps {
  scene: SceneCaptions;
  /** The caption's place in the scene's list, from 1. */
  number: number;
  /** Its index in the video's captions; -1 for the new, empty one. */
  index: number;
  line: SaidLine;
  now: boolean;
  picked: boolean;
  off: boolean;
  onPick: () => void;
  onDone?: () => void;
}

function CaptionRow({ scene, number, index, line, now, picked, off, onPick, onDone }: RowProps): ReactElement {
  const [draft, setDraft] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement | null>(null);
  const fresh = index < 0;
  const at = onTimeline(scene.clock, line.at);
  useEffect(() => {
    if (fresh) field.current?.focus();
  }, [fresh]);
  // Enter with the caret at the end of words that became several captions moves on to the last of them.
  const keep = (atEnd = false): void => {
    if (draft === null) return;
    if (captionWords(draft) === captionWords(line.text)) return setDraft(null);
    let next: SaidLine | null = null;
    const moveOn = (): void => {
      if (atEnd && next !== null && field.current !== null) focusCaptionField(field.current, captionFieldFor(next));
    };
    if (fresh) {
      if (captionWords(draft) === '' || !fits(draft)) return;
      const result = changeCaptions(
        scene.sceneId,
        (lines, now) => {
          const made = insertCaptionLine(lines, line.at, draft, now.clock.span);
          next = made === null ? null : captionAddedOff(lines, made);
          return made;
        },
        words.captionAdded(number),
      );
      if (result === 'done') {
        moveOn();
        onDone?.();
      }
      return;
    }
    if (
      keepCaptionWords(scene.sceneId, line, number, draft, (made) => {
        next = made;
      })
    ) {
      setDraft(null);
      moveOn();
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (isComposingKey(event.nativeEvent)) return;
    if (event.key === 'Enter' && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      if (!event.repeat) keep(event.currentTarget.selectionStart === event.currentTarget.value.length);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (fresh) onDone?.();
      else setDraft(null);
    }
  };
  const show = (): void => {
    pause();
    seekTo(at + 0.02);
  };
  return (
    <div role="listitem" aria-current={now || undefined} data-caption={index} data-caption-at={fresh ? undefined : line.at} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-1 gap-y-1">
      {fresh ? (
        <span className="flex h-6 items-center px-2 text-[11px] tabular-nums text-chrome-muted">{voiceClock(at)}</span>
      ) : (
        <Button
          variant="ghost"
          size="sm"
          className="tabular-nums text-chrome-muted"
          data-caption-show=""
          aria-label={words.goToCaption(number, voiceClock(at))}
          onClick={() => {
            onPick();
            show();
          }}
        >
          {voiceClock(at)}
        </Button>
      )}
      <textarea
        ref={field}
        aria-label={words.captionLabel(number)}
        placeholder={words.WHATS_SAID}
        dir="auto"
        rows={1}
        maxLength={Math.max(MAX_CAPTION_FIELD_LENGTH, line.text.length)}
        readOnly={off}
        value={draft ?? line.text}
        className={fieldClass(now)}
        onFocus={() => {
          onPick();
          if (!fresh) show();
        }}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          keep();
          if (fresh && captionWords(draft ?? '') === '') onDone?.();
        }}
        onKeyDown={onKeyDown}
      />
      {picked && !fresh ? <CaptionStart scene={scene} index={index} number={number} at={at} off={off} /> : null}
    </div>
  );
}

/** A picked caption's start on the timeline: typed, stepped or scrubbed, or put at the playhead. */
function CaptionStart({ scene, index, number, at, off }: { scene: SceneCaptions; index: number; number: number; at: number; off: boolean }): ReactElement | null {
  const bounds = captionStartBounds(scene.lines, index, scene.clock.span);
  if (bounds === null) return null;
  const line = scene.lines[index]!;
  const move = (to: number): void => {
    if (!captionsOpen()) return;
    const moved = moveCaptionLine(scene.lines, index, inSource(scene.clock, to), scene.clock.span);
    const next = moved?.[index];
    if (moved == null || next === undefined) return;
    const said = words.captionStartsAt(number, tenths(onTimeline(scene.clock, next.at)));
    if (next.at === line.at) {
      announce(said);
      return;
    }
    changeCaptions(
      scene.sceneId,
      (lines, now) => {
        const place = findCaption(lines, line);
        return place < 0 ? null : moveCaptionLine(lines, place, next.at, now.clock.span);
      },
      said,
    );
  };
  return (
    <div className="col-start-2 flex min-w-0 flex-wrap items-center gap-1" data-caption-start="">
      <ScrubNumberField
        key={at}
        aria-label={words.startOfCaption(number)}
        label={words.START}
        className="w-28"
        value={tenths(at)}
        unit={words.SECONDS_UNIT}
        step={0.1}
        largeStep={1}
        precision={1}
        min={Math.min(tenths(at), Math.ceil(onTimeline(scene.clock, bounds.min) * 10) / 10)}
        max={Math.max(tenths(at), Math.floor(onTimeline(scene.clock, bounds.max) * 10) / 10)}
        disabled={off}
        onCommit={move}
      />
      <Button
        variant="ghost"
        size="sm"
        data-caption-to-playhead=""
        aria-label={words.moveCaptionToPlayhead(number)}
        aria-disabled={off || undefined}
        className={off ? 'opacity-40' : undefined}
        onClick={() => {
          if (!off) move(usePlayback.getState().time);
        }}
      >
        {words.MOVE_TO_PLAYHEAD}
      </Button>
    </div>
  );
}

function useCaptionFile(scene: SceneCaptions): (cues: readonly CaptionCueRead[]) => void {
  return (cues) => {
    const { lines, left } = clipTimedCaptions(cues, scene.clock.span.from, scene.clock.span.to);
    const ref = sceneClip(scene.sceneId)?.ref ?? null;
    const length = ref === null ? null : knownClipLength(ref);
    const longer = length !== null && (cues.at(-1)?.from ?? 0) > length;
    if (lines.length === 0) {
      toast.add({ title: left > 0 ? words.CHANGE_FULL : longer ? words.FILE_LONGER : words.FILE_NONE_HERE });
      return;
    }
    const result = changeCaptions(
      scene.sceneId,
      (now, current) => spliceClipCaptions(now, current.clock.span, clipTimedCaptions(cues, current.clock.span.from, current.clock.span.to).lines),
      words.fromFile(lines.length),
    );
    if (result !== 'done') return;
    if (longer) toast.add({ title: words.FILE_LONGER });
    if (left > 0) toast.add({ title: words.lastDidNotFit(left) });
  };
}

function CaptionFileButton({ scene, replaces, off }: { scene: SceneCaptions; replaces: boolean; off: boolean }): ReactElement {
  const input = useRef<HTMLInputElement | null>(null);
  const use = useCaptionFile(scene);
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        data-caption-file=""
        aria-disabled={off || undefined}
        className={cn('self-start', off && 'opacity-40')}
        onClick={() => {
          if (off || !captionsOpen()) return;
          pause();
          input.current?.click();
        }}
      >
        <Upload className="size-3.5" aria-hidden />
        {replaces ? words.REPLACE_FROM_FILE : words.USE_FILE}
      </Button>
      <input
        ref={input}
        type="file"
        accept={captionFileAccept(navigator)}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file === undefined) return;
          void readCaptionFile(file).then((cues) => {
            if (cues.length === 0) toast.add({ title: words.FILE_UNREAD });
            else use(cues);
          });
        }}
      />
    </>
  );
}

/**
 * A caption list in Tweaks (a video scene's, or a heard take's): one row each, a field for words when it has none, and a
 * file to read them from. `title` heads it (Captions by default); `foot` goes under it.
 */
export function SceneCaptionRows({ sceneId, off, title = words.CAPTIONS, foot }: { sceneId: string | null; off: boolean; title?: string; foot?: ReactNode }): ReactElement | null {
  const scene = useSceneCaptions(sceneId);
  const time = usePlayback((s) => s.time);
  const busy = useWorking((s) => s.activity === 'working');
  const [picked, setPicked] = useState<number | null>(null);
  const [adding, setAdding] = useState<number | null>(null);
  if (scene === null || sceneId === null) return null;
  const locked = off || busy;
  const shown = visibleCaptionIndices(scene.lines, scene.clock.span);
  const now = activeCaptionLine(scene.lines, inSource(scene.clock, time));
  const rows = [
    ...shown.map((index) => ({ index, line: scene.lines[index]! })),
    ...(adding === null ? [] : [{ index: -1, line: { at: adding, dur: 0, text: '' } }]),
  ].sort((a, b) => a.line.at - b.line.at);
  const addAtPlayhead = (): void => {
    if (locked || !captionsOpen()) return;
    pause();
    const at = nextCaptionStart(scene.lines, inSource(scene.clock, usePlayback.getState().time), scene.clock.span);
    if (at === null) toast.add({ title: words.NO_ROOM });
    else setAdding(at);
  };
  return (
    <div data-captions-of={sceneId} className="flex flex-col gap-2 pt-1">
      <span className="text-xs font-medium text-chrome-muted">{title}</span>
      {rows.length === 0 ? (
        <SaidField sceneId={sceneId} off={locked} />
      ) : (
        <>
          <div role="list" aria-label={title} className="flex flex-col gap-2">
            {rows.map(({ index, line }, position) => (
              <CaptionRow
                key={index < 0 ? 'new' : `${index}:${line.at}:${line.text}`}
                scene={scene}
                number={position + 1}
                index={index}
                line={line}
                now={index >= 0 && index === now}
                picked={index >= 0 && picked === index}
                off={locked}
                onPick={() => setPicked(index)}
                onDone={() => setAdding(null)}
              />
            ))}
          </div>
          <Button variant="ghost" size="sm" className={cn('self-start', locked && 'opacity-40')} data-caption-add="" aria-disabled={locked || undefined} onClick={addAtPlayhead}>
            <Plus className="size-3.5" aria-hidden />
            {words.ADD_AT_PLAYHEAD}
          </Button>
        </>
      )}
      <CaptionFileButton scene={scene} replaces={rows.length > 0} off={locked} />
      {foot === undefined || foot === null ? null : <div className="flex flex-wrap gap-1">{foot}</div>}
    </div>
  );
}
