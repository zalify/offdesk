import { useRef, type KeyboardEvent, type PointerEvent, type ReactElement } from 'react';
import { selectParts, useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { centredOn, edgeMovedTo, keepView, overviewKeyPan, pannedBy, seenSeconds, useTimelineView, type TimelineView } from './view.ts';
import { shareAcross } from './timeline-math.ts';
import * as words from './words.ts';

/** Within this many pixels of the window's edge, a drag moves that edge (and so the zoom) instead of the window. */
const EDGE_GRAB_PX = 6;

interface Grab {
  pointer: number;
  /** Seconds between the window's left edge and where it was grabbed. */
  grab: number;
  edge: 'start' | 'end' | null;
  /** The edge that stays put while the other one moves. */
  still: number;
}

const percent = (share: number): string => `${share * 100}%`;

/**
 * While the timeline is zoomed in: the whole film in one thin bar, its scenes marked, the playhead as a dot and the
 * part in view as a window. Drag the window to look elsewhere, drag one of its edges to zoom, click outside it to
 * centre it there; with focus, the arrow keys, Page Up / Down, Home and End move it.
 */
export function Overview({ total }: { total: number }): ReactElement | null {
  const zoom = useTimelineView((s) => s.zoom);
  const offset = useTimelineView((s) => s.offset);
  const set = useTimelineView((s) => s.set);
  const parts = useFilm(selectParts);
  const time = usePlayback((s) => s.time);
  const grabbing = useRef<Grab | null>(null);
  const view = keepView({ zoom, offset }, total);
  if (!(total > 0) || view.zoom <= 1) return null;
  const seen = seenSeconds(total, view);
  const from = view.offset / total;
  const to = (view.offset + seen) / total;

  const shareAt = (event: PointerEvent<HTMLDivElement>): number => shareAcross(event.clientX, event.currentTarget.getBoundingClientRect());
  const down = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    const share = shareAt(event);
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const roomy = (to - from) * rect.width > 3 * EDGE_GRAB_PX;
    const edge = !roomy ? null : Math.abs(x - from * rect.width) <= EDGE_GRAB_PX ? 'start' : Math.abs(x - to * rect.width) <= EDGE_GRAB_PX ? 'end' : null;
    let next: TimelineView = view;
    if (edge === null && (share < from || share > to)) next = centredOn(view, total, share * total);
    if (next !== view) set(next);
    grabbing.current = {
      pointer: event.pointerId,
      grab: share * total - next.offset,
      edge,
      still: edge === 'start' ? next.offset + seenSeconds(total, next) : next.offset,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };
  const move = (event: PointerEvent<HTMLDivElement>): void => {
    const grab = grabbing.current;
    if (grab === null || grab.pointer !== event.pointerId) return;
    const t = shareAt(event) * total;
    set(grab.edge === null ? keepView({ zoom: view.zoom, offset: t - grab.grab }, total) : edgeMovedTo(grab.edge, grab.still, t, total));
  };
  const up = (event: PointerEvent<HTMLDivElement>): void => {
    if (grabbing.current?.pointer === event.pointerId) grabbing.current = null;
  };
  const key = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const pan = overviewKeyPan(event.key, event.shiftKey, view, total);
    if (pan === null) return;
    event.preventDefault();
    set(pannedBy(view, total, pan));
  };

  return (
    <div
      className="relative h-6 shrink-0 touch-none select-none"
      data-timeline-overview=""
      aria-label={words.OVERVIEW}
      role="group"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
    >
      <div aria-hidden="true" className="absolute inset-x-0 top-3 h-1">
        {parts.map((part, index) => (
          <span
            key={`${index}:${part.key ?? ''}`}
            className="absolute top-0 bottom-0 rounded-sm border-x border-transparent bg-[var(--vid-track)] bg-clip-padding"
            style={{ left: percent(part.playStart / total), width: percent(part.playDur / total) }}
          />
        ))}
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label={words.PART_IN_VIEW}
        aria-orientation="horizontal"
        aria-valuemin={0}
        aria-valuemax={Math.round((total - seen) * 100) / 100}
        aria-valuenow={Math.round(view.offset * 100) / 100}
        aria-valuetext={words.seenRange(view.offset, Math.min(total, view.offset + seen))}
        data-overview-window=""
        className="absolute top-0 h-6 min-w-1 cursor-grab rounded-md border border-chrome-accent/60 bg-chrome-accent/10 outline-none focus-visible:ring-2 focus-visible:ring-chrome-accent"
        style={{ left: percent(from), width: percent(to - from) }}
        onKeyDown={key}
      />
      <div aria-hidden="true" className="pointer-events-none absolute top-2.5 -ml-px h-2 w-0.5 rounded-[1px] bg-[var(--vid-played)]" style={{ left: percent(Math.min(1, time / total)) }} />
    </div>
  );
}
