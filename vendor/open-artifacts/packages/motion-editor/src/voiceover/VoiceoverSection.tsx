import { useEffect, useMemo, useRef, type KeyboardEvent, type ReactElement } from 'react';
import { RotateCcw } from 'lucide-react';
import type { VoiceoverLine } from '@openartifactsai/motion-audio';
import { VOICE_SETTINGS } from '@openartifactsai/motion-core';
import { announce } from '@openartifactsai/editor-kit';
import { Button, IconButton, ScrubNumberField, Tooltip, cn, isComposingKey } from '@openartifactsai/ui';
import { FoldSection } from '../panels/FoldSection.tsx';
import { seekTo } from '../engine/actions.ts';
import { useComments } from '../comments/comments.ts';
import { usePlayback } from '../stores/playback.ts';
import { useFilm } from '../stores/film.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import { lineBounds, lineKeys, lineStartFor, startValue, voiceClock, voiceWords } from './lines.ts';
import { moveVoiceLine } from './move.ts';
import { movableTakes } from './narration-code.ts';
import { useLaidRecord } from '../laid/state.ts';
import { recordVoiceChanges, voiceRequestFor } from './record.ts';
import { NarratorPicker } from './NarratorPicker.tsx';
import { useVoiceover } from './store.ts';
import { rerecordLine, useRerecording } from './rerecord.ts';
import * as words from './words.ts';

/** The Voiceover section of the Tweaks panel: each line's words to change, then sent to the agent to record. */
export function VoiceoverSection(): ReactElement | null {
  const lines = useVoiceover((s) => s.lines);
  if (lines === null || !lines.some((line) => line.text.trim() !== '')) return null;
  return <VoiceoverLines lines={lines} />;
}

function VoiceoverLines({ lines }: { lines: readonly VoiceoverLine[] }): ReactElement {
  const typed = useVoiceover((s) => s.typed);
  const out = useVoiceover((s) => s.out);
  const asked = useVoiceover((s) => s.asked);
  const clock = useFilm((s) => s.clock);
  const readOnly = useWorking((s) => !editingShown(s));
  const atWork = useWorking((s) => s.activity === 'working');
  const agent = useWorking((s) => s.name);
  const film = useFilm((s) => s.film);
  const live = useFilm((s) => s.stage === 'ready');
  const fresh = useVoiceover((s) => s.fresh);
  const commenting = useComments((s) => s.on);
  const keys = useMemo(() => lineKeys(lines), [lines]);
  const laidRecord = useLaidRecord();
  const movable = useMemo(() => (film === null ? new Set<string>() : movableTakes(film, lines, laidRecord.items)), [film, lines, laidRecord]);
  const ends = clock?.playTotal ?? 0;
  const still = !live || readOnly || atWork || commenting || !fresh;
  const pending = useMemo(() => voiceRequestFor(lines, typed, clock), [lines, typed, clock]);
  const recordable = pending !== null && !atWork && !asked;
  const record = (): void => {
    if (recordable) void recordVoiceChanges();
  };
  return (
    <FoldSection fold="voice" title={words.VOICEOVER}>
      <div data-voiceover="" className="flex flex-col gap-2">
        <NarratorPicker locked={still || asked || pending !== null} keys={keys} />
        {lines.map((line, index) => (
          <LineField
            key={keys[index]}
            line={line}
            lineKey={keys[index]!}
            number={index + 1}
            typed={typed[keys[index]!]}
            locked={readOnly || asked || out.has(keys[index]!)}
            going={out.has(keys[index]!)}
            start={
              movable.has(line.audio) && ends > 0
                ? { room: lineBounds(lines, index, ends), off: still || asked || out.has(keys[index]!), onMove: (to: number) => moveVoiceLine(line, to) }
                : null
            }
            onEnter={record}
          />
        ))}
        <div className="flex flex-col gap-1.5 pt-1 text-[11px] text-chrome-muted">
          {readOnly ? (
            <p>{words.READ_ONLY}</p>
          ) : (
            <>
              <Tooltip label={words.recordTip(agent)} side="top">
                <Button
                  size="sm"
                  variant={recordable ? 'primary' : 'secondary'}
                  className="self-start"
                  disabled={!recordable}
                  aria-busy={asked}
                  onClick={record}
                >
                  {pending === null ? words.RECORD_CHANGES : words.recordCount(pending.keys.length)}
                </Button>
              </Tooltip>
              {pending !== null && pending.keys.length < pending.changes ? <p>{words.moreWithNextPress(pending.changes - pending.keys.length)}</p> : null}
              {atWork && !asked && pending !== null ? <p>{words.waitForAgent(agent)}</p> : null}
            </>
          )}
        </div>
      </div>
    </FoldSection>
  );
}

interface LineFieldProps {
  line: VoiceoverLine;
  lineKey: string;
  number: number;
  typed: string | undefined;
  locked: boolean;
  going: boolean;
  /** Where a line whose take can be moved may start, and the move; `null` when it cannot be moved here. */
  start: LineStart | null;
  onEnter: () => void;
}

interface LineStart {
  room: readonly [number, number];
  off: boolean;
  onMove: (to: number) => boolean;
}

/** A movable line's start: typed, stepped or scrubbed, or put at the playhead; said aloud once it moves. */
function LineStartField({ number, at, start }: { number: number; at: number; start: LineStart }): ReactElement {
  const go = (to: number): void => {
    const next = lineStartFor(start.room, to);
    if (start.off) return;
    if (next !== startValue(at) && !start.onMove(next)) return;
    announce(words.lineStartsAt(number, next));
  };
  return (
    <div className="flex min-w-0 items-center gap-1" data-voice-start="">
      <ScrubNumberField
        key={at}
        aria-label={words.startOfLine(number)}
        label={words.START}
        className="w-28"
        value={startValue(at)}
        unit={words.SECONDS_UNIT}
        step={0.1}
        largeStep={1}
        precision={2}
        min={startValue(start.room[0])}
        max={startValue(start.room[1])}
        disabled={start.off}
        onCommit={go}
      />
      <Button
        variant="ghost"
        size="sm"
        data-voice-to-playhead=""
        aria-label={words.moveLineToPlayhead(number)}
        aria-disabled={start.off || undefined}
        className={start.off ? 'opacity-40' : undefined}
        onClick={() => go(usePlayback.getState().time)}
      >
        {words.MOVE_TO_PLAYHEAD}
      </Button>
    </div>
  );
}

function LineField({ line, lineKey, number, typed, locked, going, start, onEnter }: LineFieldProps): ReactElement {
  const field = useRef<HTMLTextAreaElement | null>(null);
  const focused = useRef(false);
  const own = voiceWords(line.text);
  const changed = typed !== undefined && voiceWords(typed) !== own;
  const max = VOICE_SETTINGS.maxLineChars;
  const clock = voiceClock(line.at);
  // A field taken away while it has the focus says so on its way.
  useEffect(
    () => () => {
      if (focused.current) useVoiceover.getState().select(null);
    },
    [],
  );
  const type = (value: string): void => useVoiceover.getState().type(lineKey, value === own ? undefined : value);
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (isComposingKey(event.nativeEvent) || (event.key !== 'Enter' && event.key !== 'Escape')) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') event.currentTarget.blur();
    else if (!event.shiftKey) onEnter();
  };
  return (
    <div data-voice-line={number} data-going={going ? '' : undefined} className="flex flex-col gap-0.5">
      <div className="flex h-6 items-center justify-between">
        <Button variant="ghost" size="sm" className="tabular-nums text-chrome-muted" aria-label={words.goToLine(number, clock)} onClick={() => seekTo(line.at)}>
          {clock}
        </Button>
        {typed !== undefined && !locked ? (
          <IconButton
            label={words.resetLine(number)}
            size="sm"
            icon={<RotateCcw />}
            className="opacity-50 hover:opacity-100 focus-visible:opacity-100"
            onClick={() => {
              useVoiceover.getState().type(lineKey, undefined);
              field.current?.focus();
            }}
          />
        ) : null}
      </div>
      <textarea
        ref={field}
        aria-label={words.lineLabel(number)}
        rows={1}
        maxLength={max}
        readOnly={locked || own.length > max}
        placeholder={typed !== undefined ? words.LINE_GOING : undefined}
        value={typed ?? own}
        className={cn(
          'max-h-40 min-h-[26px] w-full min-w-0 resize-none rounded-[5px] border bg-chrome-field px-2 py-1 text-[13px] leading-4 outline-none [field-sizing:content]',
          'focus:border-[var(--vid-played)] read-only:text-chrome-muted',
          changed ? 'border-[var(--vid-played)]' : 'border-chrome-line',
          going && 'line-through',
        )}
        onFocus={() => {
          focused.current = true;
          useVoiceover.getState().select(number);
        }}
        onBlur={() => {
          focused.current = false;
          useVoiceover.getState().select(null);
        }}
        onChange={(event) => type(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {changed && voiceWords(typed ?? '') !== '' && !locked ? <RerecordButton lineKey={lineKey} number={number} /> : null}
      {start !== null ? <LineStartField number={number} at={line.at} start={start} /> : null}
    </div>
  );
}

/**
 * "Record this line": the one changed line recorded again in the voice that said it, by the page where the person's
 * speech source made its clip, else by the agent (`rerecord.ts`).
 */
function RerecordButton({ lineKey, number }: { lineKey: string; number: number }): ReactElement {
  const busy = useRerecording((s) => s.key);
  const working = useWorking((s) => s.activity === 'working');
  const mine = busy === lineKey;
  return (
    <Button
      variant="secondary"
      size="sm"
      className="self-start"
      data-voice-rerecord={number}
      aria-busy={mine || undefined}
      disabled={busy !== null || working}
      onClick={() => void rerecordLine(lineKey, number)}
    >
      {mine ? words.recordingLine(number) : words.RECORD_THIS_LINE}
    </Button>
  );
}
