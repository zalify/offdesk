import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactElement } from 'react';
import type { FilmRect } from '@openartifactsai/motion-stage';
import { cn, isComposingKey } from '@openartifactsai/ui';
import { redo, undo, useUndo } from '../engine/undo.ts';
import type { StageOverlayContext } from '../player/overlays.ts';
import { usePlayback } from '../stores/playback.ts';
import { endTyping, saveTyping, showTyping, useTyping, type TypingSession } from './typing.ts';
import * as words from './words.ts';
import { playButton } from '../transport/focus-play.ts';

/** What may be pressed while typing on the picture without ending it. */
const KEEPS_TYPING = '[data-type-on-picture], [data-video-text-bar]';
const squeezed = (text: string): string => text.replace(/\s+/g, ' ').trim();
const percent = (fraction: number): string => `${fraction * 100}%`;

function focusAfter(): void {
  const handle = document.querySelector<HTMLElement>('[data-layer-move], [data-laid-move]');
  if (handle !== null) handle.focus({ preventScroll: true });
  else playButton()?.focus({ preventScroll: true });
}

/** A caret move or a selection a press on the words makes: the stage says which unit is nearest the point. */
type PointerPick = 'caret' | 'drag' | 'word';

/**
 * The words being typed on the picture: a ring round them, the caret and selection where the stage says they fall,
 * and a field out of sight that takes the keys. Enter, Esc or Tab end it, as does a press anywhere else; the words are
 * saved when they changed.
 */
export function TypeOnPicture({ filmWidth, filmHeight }: StageOverlayContext): ReactElement | null {
  const session = useTyping((s) => s.session);
  // Playing ends the typing: the box goes, which saves the words.
  const playing = usePlayback((s) => s.playing);
  if (session === null || playing || !(filmWidth > 0) || !(filmHeight > 0)) return null;
  return <TypingBox key={session.key} session={session} filmWidth={filmWidth} filmHeight={filmHeight} />;
}

function TypingBox({ session, filmWidth, filmHeight }: { session: TypingSession; filmWidth: number; filmHeight: number }): ReactElement {
  const typed = useTyping((s) => s.typed);
  const field = useRef<HTMLTextAreaElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState(true);
  const box = typed?.box ?? session.box;
  const latest = useRef({ text: session.text, saved: session.text, ended: false, typed: false, undone: false });
  // The selection's end that stays put while a press drags or Shift extends.
  const anchor = useRef(0);
  const asked = useRef<PointerPick | null>(null);
  const told = useRef('');

  const tell = (at?: { x: number; y: number }): void => {
    const input = field.current;
    if (input === null) return;
    const key = [input.selectionStart, input.selectionEnd, input.value].join();
    if (at === undefined && key === told.current) return;
    told.current = key;
    showTyping(input.value, input.selectionStart, input.selectionEnd, at);
  };

  /** The words to save: changed and not empty, spaces squeezed. */
  const changed = (): string | null => {
    const now = squeezed(latest.current.text);
    return now !== '' && now !== squeezed(latest.current.saved) ? now : null;
  };
  const end = (refocus: boolean): void => {
    if (latest.current.ended) return;
    latest.current.ended = true;
    endTyping(changed());
    if (refocus) setTimeout(focusAfter, 0);
  };
  const endRef = useRef(end);
  endRef.current = end;

  // The stage's answer to a point: the caret goes there, a drag selects to it, a double press takes the word.
  useEffect(() => {
    const input = field.current;
    const hit = typed?.hit;
    const pick = asked.current;
    if (input === null || hit === undefined || pick === null) return;
    asked.current = null;
    if (pick === 'caret') {
      anchor.current = hit;
      input.setSelectionRange(hit, hit);
    } else if (pick === 'drag') {
      const from = anchor.current;
      if (hit < from) input.setSelectionRange(hit, from, 'backward');
      else input.setSelectionRange(from, hit, 'forward');
    } else {
      const value = input.value;
      const before = /\S*$/.exec(value.slice(0, hit))?.[0].length ?? 0;
      const after = /^\S*/.exec(value.slice(hit))?.[0].length ?? 0;
      input.setSelectionRange(hit - before, hit + after);
    }
    tell();
    // Only a new answer moves the caret.
  }, [typed]);

  useLayoutEffect(() => {
    const input = field.current;
    if (input === null) return;
    input.value = session.text;
    input.focus({ preventScroll: true });
    if (session.from === undefined) input.select();
    else input.setSelectionRange(input.value.length, input.value.length);
    if (typeof session.from === 'object') {
      asked.current = 'caret';
      tell(session.from);
    } else tell();
    const onSelection = (): void => void (document.activeElement === input && tell());
    document.addEventListener('selectionchange', onSelection);
    // A press anywhere else ends the typing; the window losing focus saves what is typed and keeps it going.
    const onPress = (event: PointerEvent): void => void (event.target instanceof Element && event.target.closest(KEEPS_TYPING) === null && endRef.current(false));
    const onBlur = (event: FocusEvent): void => {
      if (event.target !== window) return;
      if (document.activeElement !== input) return endRef.current(false);
      const text = changed();
      if (text === null) return;
      latest.current.saved = text;
      saveTyping(text);
    };
    window.addEventListener('pointerdown', onPress, true);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('selectionchange', onSelection);
      window.removeEventListener('pointerdown', onPress, true);
      window.removeEventListener('blur', onBlur);
      endRef.current(false);
    };
    // One session per mount.
  }, []);

  const pointTo = (pick: PointerPick, event: ReactMouseEvent): void => {
    const rect = area.current?.getBoundingClientRect();
    if (rect === undefined || rect.width === 0 || rect.height === 0) return;
    asked.current = pick;
    tell({ x: ((event.clientX - rect.left) / rect.width) * filmWidth, y: ((event.clientY - rect.top) / rect.height) * filmHeight });
  };
  const placed = (part: FilmRect): CSSProperties => ({
    left: percent(part.x / filmWidth),
    top: percent(part.y / filmHeight),
    width: percent(part.w / filmWidth),
    height: percent(part.h / filmHeight),
  });

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (isComposingKey(event.nativeEvent)) {
      event.stopPropagation();
      return;
    }
    const mod = event.metaKey || event.ctrlKey;
    const step = mod && !event.altKey && event.key.toLowerCase() === 'z' ? (event.shiftKey ? 'redo' : 'undo') : mod && !event.altKey && event.key.toLowerCase() === 'y' ? 'redo' : null;
    // Before anything is typed (or once typing is undone back to the start), undo and redo are the editor's.
    if (step !== null) {
      const { typed: wasTyped, undone, text } = latest.current;
      const back = step === 'undo' && undone && text === session.text && useUndo.getState().canUndo;
      if (!wasTyped || back) {
        event.preventDefault();
        if (!event.repeat) {
          end(true);
          if (step === 'undo') undo();
          else redo();
        }
        return;
      }
    }
    const caret = typed?.caret ?? null;
    const lineY = caret === null || mod || event.altKey ? Number.NaN : event.key === 'ArrowUp' ? caret.y - caret.h / 2 : event.key === 'ArrowDown' ? caret.y + caret.h * 1.5 : Number.NaN;
    if (caret !== null && lineY > box.y && lineY < box.y + box.h) {
      event.preventDefault();
      anchor.current = event.currentTarget.selectionStart;
      asked.current = event.shiftKey ? 'drag' : 'caret';
      tell({ x: caret.x, y: lineY });
      return;
    }
    if (event.key !== 'Enter' && event.key !== 'Escape' && event.key !== 'Tab') return;
    event.preventDefault();
    event.nativeEvent.stopImmediatePropagation();
    if (!event.repeat) end(true);
  };

  const caret = focused ? (typed?.caret ?? null) : null;
  return (
    <div ref={area} data-type-on-picture="" className="pointer-events-none absolute inset-0" style={{ zIndex: 7 }}>
      {typed?.painted === true
        ? null
        : (typed?.sel ?? []).map((row, index) => <div key={index} className="absolute bg-[#2a78d6]/35" style={placed(row)} />)}
      {caret !== null ? (
        <div
          key={`${caret.x} ${caret.y}`}
          className="absolute -ml-px w-0.5 bg-chrome-accent"
          style={{ left: percent(caret.x / filmWidth), top: percent(caret.y / filmHeight), height: percent(caret.h / filmHeight), backgroundColor: typed?.ink || undefined }}
        />
      ) : null}
      <div
        className={cn(
          "pointer-events-auto absolute cursor-text after:pointer-events-none after:absolute after:-inset-y-0.5 after:border-2 after:border-chrome-accent after:content-['']",
          session.title === undefined ? 'after:-inset-x-[5px]' : 'after:-inset-x-0.5',
        )}
        style={placed(box)}
        onPointerDown={(event) => {
          event.stopPropagation();
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          const input = field.current;
          input?.focus({ preventScroll: true });
          if (event.shiftKey && input !== null) anchor.current = input.selectionDirection === 'backward' ? input.selectionEnd : input.selectionStart;
          pointTo(event.shiftKey ? 'drag' : 'caret', event);
        }}
        onPointerMove={(event) => {
          event.stopPropagation();
          if (event.buttons === 1 && event.currentTarget.hasPointerCapture(event.pointerId) && asked.current === null) pointTo('drag', event);
        }}
        onMouseDown={(event) => event.preventDefault()}
        onPointerUp={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          if (event.detail === 2) pointTo('word', event);
          else if (event.detail > 2) {
            asked.current = null;
            field.current?.select();
          }
        }}
      />
      <textarea
        ref={field}
        aria-label={words.TEXT_ON_PICTURE}
        dir="auto"
        rows={1}
        wrap="off"
        maxLength={Math.max(session.max, session.text.length)}
        spellCheck={false}
        className="pointer-events-none absolute size-px resize-none overflow-hidden border-0 p-0 text-base opacity-0 outline-none"
        style={{ left: percent(box.x / filmWidth), top: `min(${percent((box.y + box.h) / filmHeight)}, 100% - 1px)` }}
        onInput={(event) => {
          latest.current.text = event.currentTarget.value;
          latest.current.typed = true;
          latest.current.undone = (event.nativeEvent as InputEvent).inputType === 'historyUndo';
          tell();
        }}
        onFocus={() => setFocused(true)}
        onBlur={(event) => {
          setFocused(false);
          if (event.relatedTarget instanceof Element && event.relatedTarget.closest(KEEPS_TYPING) === null) end(false);
        }}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}
