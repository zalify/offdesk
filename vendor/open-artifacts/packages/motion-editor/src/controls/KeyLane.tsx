import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
  type RefObject,
} from 'react';
import { Diamond } from 'lucide-react';
import { announce } from '@openartifactsai/editor-kit';
import { controlLabel, type ControlBoard } from '@openartifactsai/motion-core';
import { useComments } from '../comments/comments.ts';
import { pause } from '../engine/actions.ts';
import { uiText } from '../i18n/labels.ts';
import { usePlayback } from '../stores/playback.ts';
import { useUi } from '../stores/ui.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import type { LaneContext } from '../timeline/lanes.ts';
import { revealed, useTimelineView, REVEAL_MARGIN_PX } from '../timeline/view.ts';
import { cancelTuning, focusField, goToKey, moveKeys, updateKey, useAxis, useBoard } from './edit.ts';
import { dragTime, markerX, nextMarker, type KeyAxis, type KeyMark } from './key-time.ts';

interface Tracks {
  axis: KeyAxis;
  board: ControlBoard;
  rows: KeyMark[][];
}

export function useKeyTracks(): Tracks {
  const board = useBoard();
  const axis = useAxis();
  const shown = useUi((s) => s.panel === 'controls');
  const editing = useWorking((s) => editingShown(s) && s.activity !== 'working');
  const comments = useComments((s) => s.on);
  const enabled = shown && editing && !comments;
  return useMemo(() => ({ board, axis, rows: enabled ? axis.layout(board) : [] }), [enabled, board, axis]);
}

interface Drag {
  board: ControlBoard;
  axis: KeyAxis;
  mark: KeyMark;
  pointer: number;
  x: number;
  scale: number;
  playhead: number;
  moved: boolean;
}

function describe(mark: KeyMark, time = mark.time): string {
  const label = mark.field.label + ', ' + controlLabel(mark.field, mark.keys[mark.index]![1]);
  return uiText('Keyframe time, {0}, {1} s', label, Number(time.toFixed(3)));
}

/** Label a run where the widest interval leaves space between the diamonds. */
function TrackLabels({ row, scale }: { row: KeyMark[]; scale: number }): ReactElement {
  const bands = new Map<KeyMark['run'], KeyMark[]>();
  for (const mark of row) {
    if (!bands.has(mark.run)) bands.set(mark.run, []);
    bands.get(mark.run)!.push(mark);
  }
  return (
    <>
      {Array.from(bands, ([run, items]) => {
        const first = items[0]!,
          tail = run.at(-1)!;
        const from = run[0]!.playStart * scale,
          to = (tail.playStart + tail.playDur) * scale;
        const coords = items.map((item) => markerX(item, scale));
        let x = from,
          width = 0,
          cursor = from;
        for (const edge of [...coords, to]) {
          if (edge - cursor > width) {
            x = cursor;
            width = edge - cursor;
          }
          cursor = edge;
        }
        return (
          <div
            key={first.id}
            aria-hidden="true"
            data-key-lane={first.scope + '/' + first.field.id}
            className="pointer-events-none absolute inset-y-px overflow-hidden rounded-md bg-[var(--vid-track)]"
            style={{ left: from + 1, width: Math.max(0, to - from - 2) }}
          >
            <div className="absolute top-1/2 h-px bg-chrome-muted/40" style={{ left: coords[0]! - from, width: coords.at(-1)! - coords[0]! }} />
            {width > 40 ? (
              <div className="absolute inset-y-0 flex items-center" style={{ left: x - from + 10, maxWidth: width - 20 }}>
                <span className="truncate bg-[var(--vid-track)] px-1 text-[10px] text-chrome-muted">{first.field.label}</span>
              </div>
            ) : null}
          </div>
        );
      })}
    </>
  );
}

export function KeyLane({
  context,
  tracks,
  rail,
}: {
  context: LaneContext;
  tracks: Tracks;
  rail: RefObject<HTMLDivElement | null>;
}): ReactElement {
  const { rows, board, axis } = tracks;
  const { pxPerSecond: scale, total } = context;
  const held = useRef<Drag | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const container = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const playhead = usePlayback((s) => (s.playing ? null : s.time));
  const current = useMemo(() => {
    const result = new Set<string>();
    if (playhead === null) return result;
    for (const row of rows)
      for (const mark of row) {
        const part = mark.run.find(
          (p) => p.playStart <= playhead && (playhead < p.playStart + p.playDur || (playhead === total && p.playStart + p.playDur === total)),
        );
        if (part && axis.current(part, mark.keys, axis.second(part, playhead)) === mark.index) result.add(mark.id);
      }
    return result;
  }, [axis, rows, playhead, total]);
  const tab = focus && rows.some((row) => row.some((m) => m.id === focus)) ? focus : (current.values().next().value ?? rows[0]?.[0]?.id);
  const cancel = (): void => {
    if (!held.current) return;
    held.current = null;
    setDragging(null);
    cancelTuning();
  };
  useEffect(() => {
    const escape = (e: globalThis.KeyboardEvent): void => {
      if (e.key === 'Escape' && held.current) {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }
    };
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', cancel);
      cancel();
    };
  }, [axis]);
  useLayoutEffect(() => {
    const node = container.current;
    return () => {
      if (node?.contains(document.activeElement)) rail.current?.focus({ preventScroll: true });
    };
  }, [rail]);
  const reveal = (time: number): void => {
    const view = useTimelineView.getState();
    view.set(revealed(view, total, time, time, REVEAL_MARGIN_PX / scale));
  };
  const jump = (id?: string): void => ((id && buttons.current.get(id)) || rail.current)?.focus({ preventScroll: true });
  const keysDown = (e: KeyboardEvent, mark: KeyMark): void => {
    if (e.altKey || e.ctrlKey || e.metaKey || held.current) return;
    const { keys, index, scope, field } = mark;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      const row = rows[mark.row]!.filter((m) => m.scope === scope);
      const i = row.indexOf(mark);
      const neighbor = row[i + 1] ?? row[i - 1] ?? nextMarker(rows, mark, 'ArrowUp') ?? nextMarker(rows, mark, 'ArrowDown');
      const [at, v] = keys[index]!;
      if (updateKey(board, scope, field, keys, at, index, v, 'toggle')) {
        const nextId =
          neighbor?.scope === scope && neighbor.field === field && neighbor.index > index
            ? scope + '/' + field.id + '/' + (neighbor.index - 1)
            : neighbor?.id;
        requestAnimationFrame(() => jump(neighbor?.scope === scope ? nextId : undefined));
      }
    } else if (e.shiftKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      const to = mark.time + (e.key === 'ArrowRight' ? 0.1 : -0.1);
      const actual = axis.project(scope, axis.move(mark, to))?.time ?? mark.time;
      moveKeys(board, axis, [mark], to, 'commit');
      reveal(actual);
      announce(describe(mark, actual));
    } else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
      const to = nextMarker(rows, mark, e.key);
      if (to) jump(to.id);
    } else return;
    e.stopPropagation();
    e.preventDefault();
  };
  const gesture = (e: PointerEvent, finish: boolean): void => {
    const d = held.current;
    if (!d || e.pointerId !== d.pointer) return;
    const dx = e.clientX - d.x;
    if (finish) {
      held.current = null;
      setDragging(null);
    }
    if (!d.moved && Math.abs(dx) < 3) {
      if (finish) goToKey(d.mark.seek);
      return;
    }
    if (!d.moved) {
      pause();
      d.moved = true;
      setDragging(d.mark.id);
    }
    moveKeys(d.board, d.axis, [d.mark], dragTime(d.mark.time + dx / d.scale, d.playhead, d.scale), finish ? 'commit' : 'preview');
  };
  return (
    <div
      ref={container}
      role="toolbar"
      data-timeline-lane="keyframes"
      aria-label={uiText('Keyframes, {0}', uiText('Whole animation'))}
      className="relative max-h-24 overflow-x-clip overflow-y-auto"
    >
      {rows.map((row, i) => (
        <div key={i} className="relative h-6">
          <TrackLabels row={row} scale={scale} />
          {row.map((mark) => {
            const name = describe(mark),
              active = current.has(mark.id);
            return (
              <button
                type="button"
                key={mark.id}
                ref={(node) => {
                  if (node) buttons.current.set(mark.id, node);
                  else buttons.current.delete(mark.id);
                }}
                aria-label={name}
                aria-current={active || undefined}
                title={name}
                data-keyframe={mark.index}
                data-key-id={mark.id}
                tabIndex={tab === mark.id ? 0 : -1}
                className="absolute top-1/2 flex size-4 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize touch-none items-center justify-center rounded-sm outline-none hover:z-10 hover:bg-chrome-hover focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-chrome-focus"
                style={{ left: markerX(mark, scale), ...(dragging === mark.id ? { zIndex: 20 } : {}) }}
                onFocus={(event) => {
                  setFocus(mark.id);
                  focusField(mark.scope, mark.field.id);
                  const lane = container.current,
                    row = event.currentTarget.parentElement;
                  if (lane && row)
                    lane.scrollTop = Math.max(row.offsetTop + row.offsetHeight - lane.clientHeight, Math.min(row.offsetTop, lane.scrollTop));
                  if (event.currentTarget.matches(':focus-visible')) reveal(mark.time);
                }}
                onPointerDown={(e) => {
                  if (e.button || held.current) return;
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  held.current = { board, axis, mark, pointer: e.pointerId, x: e.clientX, scale, playhead: playhead ?? Infinity, moved: false };
                }}
                onPointerMove={(e) => gesture(e, false)}
                onPointerUp={(e) => gesture(e, true)}
                onLostPointerCapture={cancel}
                onPointerCancel={cancel}
                onClick={(e) => {
                  if (!e.detail) goToKey(mark.seek);
                }}
                onKeyDown={(e) => keysDown(e, mark)}
              >
                <Diamond className={'size-3.5 fill-current ' + (active || dragging === mark.id ? 'text-chrome-focus' : 'text-chrome-muted')} />
                {dragging === mark.id ? (
                  <span className="pointer-events-none absolute left-full rounded bg-chrome-fg px-1.5 text-xs whitespace-nowrap text-chrome-bg">
                    {mark.time.toFixed(2)} s
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
