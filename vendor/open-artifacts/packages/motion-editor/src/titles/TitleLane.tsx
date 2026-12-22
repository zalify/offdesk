import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactElement } from 'react';
import { cn } from '@openartifactsai/ui';
import { moveTitleTime, titleKeyStep, titleRunBounds, titleSpan, titlesOnScene, type HandTitle, type TitleEdge, type TitlePart, type TitleTimes } from '@openartifactsai/motion-core';
import { seekTo } from '../engine/actions.ts';
import { usePlayback } from '../stores/playback.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import type { LaneContext, RowBox } from '../timeline/lanes.ts';
import { timeToX } from '../timeline/timeline-math.ts';
import { formatPlaybackTime } from '../transport/time-format.ts';
import { pickTitle, previewTitle, setTitle } from './actions.ts';
import { useAllTitles, useTitleParts, useTitles } from './store.ts';
import * as words from './words.ts';
import { holdLocked, nameWithStates, refuseIfLocked } from '../objects/actions.ts';

export const TITLE_LANE_HEIGHT = 22;
/** A press drags a chip or grip once the pointer went this far across (CSS pixels). */
const DRAG_START_PX = 3;

interface Drag {
  id: string;
  from: HandTitle;
  grip: TitleEdge;
  x0: number;
  pointer: number;
  moving: boolean;
  to: TitleTimes | null;
}

/** Shift and an arrow move a chip by a second. */
const SHOVE: Partial<Record<string, 1 | -1>> = { ArrowRight: 1, ArrowLeft: -1 };

const tenths =(seconds: number): number => Math.round(seconds * 10) / 10;

/**
 * The titles under the scene cards, each where and as long as it shows. A chip picks its title (and moves the
 * playhead to it); dragging it, or Shift and an arrow, moves it, into another scene too. The picked one has grips
 * for its start and end. With `place`, each chip sits in the row box it gives (on rows another lane draws).
 */
export function TitleLane({ context, place }: { context: LaneContext; place?: (id: string) => RowBox | null }): ReactElement | null {
  const all = useAllTitles();
  const parts = useTitleParts();
  const picked = useTitles((s) => s.picked);
  const playing = usePlayback((s) => s.playing);
  const locked = useWorking((s) => s.activity === 'working' || !editingShown(s));
  const seeks = !playing;
  const chips = useRef<(HTMLButtonElement | null)[]>([]);
  const drag = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState(false);
  const [focusAt, setFocusAt] = useState<number | null>(null);

  // A drag that the agent's turn interrupts is let go.
  useLayoutEffect(() => {
    if (!locked || drag.current === null) return;
    if (drag.current.moving) previewTitle(drag.current.id, null);
    drag.current = null;
    setDragging(false);
  }, [locked]);

  const items = all.flatMap((title) => {
    const span = titleSpan(title, parts, titlesOnScene(all, title));
    const box = place === undefined ? undefined : place(title.id);
    return span === null || box === null ? [] : [{ title, span, box }];
  });
  items.sort((a, b) => a.span.at - b.span.at);
  if (items.length === 0 || !(context.total > 0)) return null;
  const roving = focusAt !== null && focusAt < items.length ? focusAt : Math.max(0, items.findIndex(({ title }) => title.id === picked));
  const x = (t: number): number => timeToX(t, context.total, context.width);

  const moveAndSeek = (title: HandTitle, moved: TitleTimes, news?: string, soon = false): void => {
    setTitle(title.id, { scene: moved.scene, from: moved.from ?? null, to: moved.to ?? null }, news, soon);
    if (moved.scene === title.scene || !seeks) return;
    const span = titleSpan(moved, parts);
    if (span !== null) seekTo(span.at);
  };

  const grab = (event: PointerEvent<HTMLElement>, title: HandTitle, grip: TitleEdge): void => {
    if (event.button !== 0 || locked || holdLocked(event, title)) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: title.id, from: title, grip, x0: event.clientX, pointer: event.pointerId, moving: false, to: null };
  };
  const pull = (event: PointerEvent<HTMLElement>, title: HandTitle): void => {
    const held = drag.current;
    if (locked || held?.id !== title.id || held.pointer !== event.pointerId) return;
    const across = event.clientX - held.x0;
    if (!held.moving) {
      if (Math.abs(across) < DRAG_START_PX) return;
      held.moving = true;
      setDragging(true);
      if (picked !== title.id) pickTitle(title.id);
    }
    held.to = moveTitleTime(held.from, parts, held.grip, across / Math.max(1e-6, context.pxPerSecond));
    if (held.to !== null) previewTitle(title.id, { scene: held.to.scene, from: held.to.from ?? null, to: held.to.to ?? null });
  };
  const letGo = (event: PointerEvent<HTMLElement>, keep: boolean): void => {
    const held = drag.current;
    if (held === null || held.pointer !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
    if (!held.moving) return;
    event.currentTarget.dataset.dragged = '1';
    if (keep && held.to !== null && !locked) moveAndSeek(held.from, held.to);
    else previewTitle(held.id, null);
  };

  /** A title a second later (`1`) or earlier; one that already ends its scene goes on into the next scene. */
  const shovedTitle = (title: HandTitle, way: 1 | -1): TitleTimes | null => {
    const stepped = moveTitleTime(title, parts, 'body', way);
    const span = way > 0 ? titleSpan(title, parts) : null;
    if (span === null || (stepped !== null && stepped.scene !== title.scene)) return stepped;
    const run = titleRunBounds(parts, span.part);
    const following = parts[run.after];
    const atEnd = span.end >= run.hi - 1e-6;
    return atEnd && following !== undefined ? moveTitleTime(title, parts, 'body', following.p0 + 1e-6 - span.at) : stepped;
  };

  const chipKeys = (event: KeyboardEvent<HTMLButtonElement>, title: HandTitle, index: number): void => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const shove = event.shiftKey ? SHOVE[event.key] : undefined;
    if (event.shiftKey) {
      if (shove === undefined) return;
      event.preventDefault();
      if (locked || refuseIfLocked(title)) return;
      const moved = shovedTitle(title, shove);
      if (moved === null) return;
      const shown = titleSpan(moved, parts);
      moveAndSeek(title, moved, shown === null ? undefined : words.titleTimes(title.text, formatPlaybackTime(shown.at), formatPlaybackTime(shown.end)), true);
      return;
    }
    const to =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? Math.min(items.length - 1, index + 1)
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? Math.max(0, index - 1)
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : null;
    if (to === null) return;
    event.preventDefault();
    setFocusAt(to);
    chips.current[to]?.focus();
  };
  const gripKeys = (event: KeyboardEvent<HTMLElement>, title: HandTitle, grip: TitleEdge): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const step = titleKeyStep(event.key, event.shiftKey);
    if (step === null) return;
    event.preventDefault();
    if (locked || refuseIfLocked(title)) return;
    const moved = moveTitleTime(title, parts, grip, step);
    if (moved !== null) setTitle(title.id, { scene: moved.scene, from: moved.from ?? null, to: moved.to ?? null }, undefined, true);
  };

  return (
    <div role="group" aria-label={words.TITLES} data-title-lane="" data-locked={locked || undefined} className={cn('absolute inset-0', place !== undefined && 'pointer-events-none')}>
      {items.map(({ title, span, box }, index) => {
        const on = picked === title.id || (dragging && drag.current?.id === title.id);
        const bounds = titleRunBounds(parts, span.part);
        const grip = (edge: TitleEdge): ReactElement => (
          <span
            role="slider"
            tabIndex={0}
            data-grip={edge}
            aria-label={(edge === 'start' ? words.titleStart : words.titleEnd)(title.text)}
            aria-valuemin={tenths(edge === 'start' ? bounds.lo : span.at)}
            aria-valuemax={tenths(edge === 'start' ? span.end : bounds.hi)}
            aria-valuenow={tenths(edge === 'start' ? span.at : span.end)}
            aria-valuetext={words.spokenSeconds(edge === 'start' ? span.at : span.end)}
            aria-disabled={locked || undefined}
            className={cn(
              'absolute inset-y-0 z-10 w-2 touch-none outline-none focus-visible:ring-2 focus-visible:ring-chrome-focus',
              edge === 'start' ? '-left-1' : '-right-1',
              locked ? 'pointer-events-none' : 'cursor-ew-resize',
              "before:absolute before:inset-y-1 before:left-1/2 before:w-0.5 before:-translate-x-1/2 before:rounded-full before:bg-chrome-fg before:content-['']",
            )}
            onKeyDown={(event) => gripKeys(event, title, edge)}
            onPointerDown={(event) => {
              event.stopPropagation();
              grab(event, title, edge);
            }}
            onPointerMove={(event) => pull(event, title)}
            onPointerUp={(event) => letGo(event, true)}
            onPointerCancel={(event) => letGo(event, false)}
            onLostPointerCapture={(event) => letGo(event, false)}
          />
        );
        return (
          <div key={title.id} data-title-chip={title.id} data-on={on ? '' : undefined} data-hidden={title.hidden === true ? '' : undefined} data-locked={title.locked === true ? '' : undefined} className={box === undefined ? 'absolute inset-y-0.5' : 'pointer-events-auto absolute'} style={{ left: x(span.at), width: Math.max(4, x(span.end) - x(span.at)), ...(box === undefined ? {} : { top: box.top + 2, height: box.height - 4 }) }}>
            <button
              ref={(node) => {
                chips.current[index] = node;
              }}
              type="button"
              tabIndex={index === roving ? 0 : -1}
              aria-label={nameWithStates(words.titleTimes(title.text, formatPlaybackTime(span.at), formatPlaybackTime(span.end)), title)}
              aria-current={on || undefined}
              aria-keyshortcuts="Shift+ArrowLeft Shift+ArrowRight"
              className={cn(
                'absolute inset-0 touch-none select-none overflow-hidden rounded-md border bg-chrome px-1.5 text-left text-[11px] leading-none text-chrome-fg outline-none',
                'focus-visible:ring-2 focus-visible:ring-chrome-focus',
                on ? 'border-chrome-accent' : 'border-chrome-line',
                title.hidden === true && 'border-dashed',
                locked || title.locked === true ? 'cursor-default' : 'cursor-grab active:cursor-grabbing',
              )}
              onFocus={() => setFocusAt(index)}
              onBlur={(event) => {
                const next = event.relatedTarget;
                if (!(next instanceof Node && event.currentTarget.closest('[data-title-lane]')?.contains(next) === true)) setFocusAt(null);
              }}
              onKeyDown={(event) => chipKeys(event, title, index)}
              onPointerDown={(event) => {
                delete event.currentTarget.dataset.dragged;
                grab(event, title, 'body');
              }}
              onPointerMove={(event) => pull(event, title)}
              onPointerUp={(event) => letGo(event, true)}
              onPointerCancel={(event) => letGo(event, false)}
              onLostPointerCapture={(event) => letGo(event, false)}
              onClick={(event) => {
                const dragged = event.currentTarget.dataset.dragged === '1' && event.detail !== 0;
                delete event.currentTarget.dataset.dragged;
                if (dragged) return;
                pickTitle(title.id);
                if (seeks) seekTo(span.at);
              }}
            >
              <span aria-hidden="true" className="block truncate">
                {title.text}
              </span>
            </button>
            {on && title.locked !== true ? grip('start') : null}
            {on && title.locked !== true ? grip('end') : null}
          </div>
        );
      })}
    </div>
  );
}

/** Whether a lane would show anything: there are titles the film still places. */
export function laneHasTitles(titles: readonly HandTitle[], parts: readonly TitlePart[]): boolean {
  return titles.some((title) => titleSpan(title, parts, titlesOnScene(titles, title)) !== null);
}
