import type { KeyboardEvent, PointerEvent, ReactElement } from 'react';
import { create } from 'zustand';
import { cn } from '@openartifactsai/ui';
import { sliderKey } from '../clips/slider-keys.ts';
import { seekTo } from '../engine/actions.ts';
import { usePlayback } from '../stores/playback.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import type { LaneContext } from '../timeline/lanes.ts';
import type { PartSpan } from '../timeline/timeline-math.ts';
import { partTrim, splitPart, trimPart } from './trims.ts';
import * as words from './words.ts';

type Edge = 'start' | 'end';

/** An end on the move, with the second of its whole scene it would set. */
interface Moving {
  index: number;
  edge: Edge;
  pointer: number | null;
  startX: number;
  was: number;
  value: number;
  /** Pixels per second of the scene, fixed for the move. */
  pxPerSecond: number;
  moved: boolean;
}

const useMoving = create<{ moving: Moving | null }>()(() => ({ moving: null }));

/** Keys stop for this long before a key move is written. */
const KEY_SETTLE_MS = 400;
/** A key moves an end a tenth of a second, ten with Shift. */
const STEP = 0.1;
let keyTimer: ReturnType<typeof setTimeout> | undefined;

function clearKeyTimer(): void {
  if (keyTimer !== undefined) clearTimeout(keyTimer);
  keyTimer = undefined;
}

const toMs = (value: number): number => Math.round(value * 1000) / 1000;

function limitsOf(index: number, edge: Edge): [number, number] | null {
  const trim = partTrim(index);
  return trim === null ? null : edge === 'start' ? trim.limits.start : trim.limits.end;
}

const clampTo = (limits: [number, number], value: number): number => Math.min(limits[1], Math.max(limits[0], toMs(value)));

/** Shows the moment an end lands on: the start's first, the end's last, as played. */
function showEdge(span: PartSpan, from: number, to: number, edge: Edge, value: number): void {
  const pace = span.dur / Math.max(1e-6, to - from);
  seekTo(Math.min(span.start + span.dur - 0.001, Math.max(span.start, span.start + (value - from) * pace)));
}

function write(moving: Moving): void {
  const trim = partTrim(moving.index);
  if (trim === null || Math.abs(moving.value - moving.was) < 1e-6) return;
  trimPart(moving.index, moving.edge === 'start' ? moving.value : trim.from, moving.edge === 'end' ? moving.value : trim.to);
}

function TrimEnd({ edge, span, context }: { edge: Edge; span: PartSpan; context: LaneContext }): ReactElement | null {
  const playing = usePlayback((s) => s.playing);
  const moving = useMoving((s) => (s.moving?.index === span.index && s.moving.edge === edge ? s.moving : null));
  const trim = partTrim(span.index);
  if (trim === null) return null;
  const { from, to } = trim;
  const value = moving?.value ?? (edge === 'start' ? from : to);
  const pxPerSecond = context.width > 0 && context.total > 0 ? (context.width / context.total) * (span.dur / Math.max(1e-6, to - from)) : 0;
  const offset = (value - (edge === 'start' ? from : to)) * pxPerSecond;
  const limits = edge === 'start' ? trim.limits.start : trim.limits.end;

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || playing || !(pxPerSecond > 0)) return;
    event.preventDefault();
    event.stopPropagation();
    clearKeyTimer();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus({ preventScroll: true });
    useMoving.setState({ moving: { index: span.index, edge, pointer: event.pointerId, startX: event.clientX, was: value, value, pxPerSecond, moved: false } });
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const current = useMoving.getState().moving;
    if (current === null || current.pointer !== event.pointerId) return;
    const next = clampTo(limits, current.was + (event.clientX - current.startX) / current.pxPerSecond);
    const moved = current.moved || Math.abs(event.clientX - current.startX) > 2;
    if (next === current.value && moved === current.moved) return;
    useMoving.setState({ moving: { ...current, value: next, moved } });
    if (next !== current.value) showEdge(span, from, to, edge, next);
  };
  const onPointerEnd = (event: PointerEvent<HTMLDivElement>, cancel: boolean): void => {
    const current = useMoving.getState().moving;
    if (current === null || current.pointer !== event.pointerId) return;
    useMoving.setState({ moving: null });
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (cancel) return;
    if (!current.moved) showEdge(span, from, to, edge, current.was);
    else write(current);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (playing) return;
    const current = useMoving.getState().moving;
    if (event.key === 'Escape') {
      if (current === null) return;
      event.preventDefault();
      event.stopPropagation();
      clearKeyTimer();
      useMoving.setState({ moving: null });
      return;
    }
    if ((event.key === 's' || event.key === 'S') && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      event.stopPropagation();
      splitPart(span.index);
      return;
    }
    const key = sliderKey(event.key);
    if (key === null) return;
    event.preventDefault();
    event.stopPropagation();
    const base = current !== null && current.index === span.index && current.edge === edge ? current : { index: span.index, edge, pointer: null, startX: 0, was: value, value, pxPerSecond, moved: true };
    if (base.pointer !== null) return;
    const next = 'to' in key ? (key.to === 'min' ? limits[0] : limits[1]) : clampTo(limits, base.value + key.step * STEP * (event.shiftKey ? 10 : 1));
    useMoving.setState({ moving: { ...base, value: next } });
    showEdge(span, from, to, edge, next);
    clearKeyTimer();
    keyTimer = setTimeout(() => {
      keyTimer = undefined;
      const settled = useMoving.getState().moving;
      if (settled === null || settled.pointer !== null || settled.index !== span.index || settled.edge !== edge) return;
      useMoving.setState({ moving: null });
      write(settled);
    }, KEY_SETTLE_MS);
  };

  const label = `${edge === 'start' ? words.TRIM_START : words.TRIM_END}, ${span.label}`;
  return (
    <>
      {moving !== null ? (
        <div className="pointer-events-none absolute top-0 bottom-0 z-10" style={edge === 'start' ? { left: offset } : { left: span.width - 2 + offset }}>
          <div className="absolute top-0 bottom-0 -left-px w-0.5 rounded-full bg-chrome-accent" />
          <div className="absolute -top-6 left-0 -translate-x-1/2 rounded-md bg-[var(--vid-tip)] px-1.5 py-0.5 text-[11px] tabular-nums whitespace-nowrap text-[var(--vid-tip-fg)]">
            {words.secondsIn(value)}
          </div>
        </div>
      ) : null}
      <div
        role="slider"
        tabIndex={playing ? -1 : 0}
        aria-label={label}
        aria-description={words.TRIM_NOTE}
        aria-valuenow={toMs(value)}
        aria-valuemin={toMs(limits[0])}
        aria-valuemax={toMs(limits[1])}
        aria-valuetext={words.secondsIn(value)}
        aria-disabled={playing || undefined}
        title={words.TRIM_NOTE_SHORT}
        data-recut-trim={edge}
        className={cn('group absolute top-0 bottom-0 z-10 flex w-3 justify-center outline-none', edge === 'start' ? '-left-1' : 'right-0.5', playing ? 'pointer-events-none' : 'cursor-ew-resize')}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => onPointerEnd(event, false)}
        onPointerCancel={(event) => onPointerEnd(event, true)}
        onKeyDown={onKeyDown}
      >
        <span className={cn('my-1.5 w-1 rounded-full bg-chrome-accent opacity-40 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100', moving !== null && 'opacity-100')} />
      </div>
    </>
  );
}

/** A drawn scene's two ends on the timeline, in place of the length grip, while trimming is set to `edges`. */
export function TrimEnds({ span, context }: { span: PartSpan; context: LaneContext }): ReactElement | null {
  const readOnly = useWorking((s) => !editingShown(s));
  if (readOnly || span.width < 16 || limitsOf(span.index, 'start') === null) return null;
  return (
    <>
      <TrimEnd edge="start" span={span} context={context} />
      <TrimEnd edge="end" span={span} context={context} />
    </>
  );
}
