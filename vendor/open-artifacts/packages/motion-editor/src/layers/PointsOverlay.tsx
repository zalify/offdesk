/**
 * The points of the picked shape on the picture while Edit points is on: each a handle that a drag or the arrow keys
 * move, a curve's handles shown about the current point with lines to the points they belong to.
 */

import { useRef, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactElement } from 'react';
import { cn, toast } from '@openartifactsai/ui';
import type { LayerOutline, LayerRow } from '@openartifactsai/motion-stage/protocol';
import { ON_OUTLINE, handleOwners, movePoint, pointOnFilm, shownPoints, type PointsAt, type Pulls } from './points.ts';
import { dropPullsDrag, pointsValue, pullsNow, setPointsAt, showPulls, takesPoints, writePulls } from './points-edit.ts';
import { setNear } from './store.ts';
import * as words from './words.ts';

/** An arrow key moves a point this many film pixels (ten times with Shift). */
const KEY_STEP = 2;
/** How far a press goes, in screen pixels, before it is a drag. */
const DRAG_FROM_PX = 3;

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

interface PointDrag {
  index: number;
  x: number;
  y: number;
  from: Pulls;
  /** What the pulls were held to when the drag began: a new reading of another outline ends it. */
  points: string | null | undefined;
  key: string;
  /** The thing's pulls of all its outlines when the drag began. */
  value: string;
  to: Pulls | null;
}

const percent = (part: number): string => `${part * 100}%`;

export function PointsOverlay({ layer, on, film }: { layer: LayerRow; on: PointsAt; film: { width: number; height: number } }): ReactElement {
  const outlines = layer.look?.outlines ?? [];
  const outline: LayerOutline = outlines[on.shape]!;
  const area = useRef<HTMLDivElement>(null);
  const drag = useRef<PointDrag | null>(null);
  const pulls = pullsNow(layer, outline.key);
  const waits = !takesPoints(layer);
  const stale = (d: PointDrag): boolean => layer.look?.points !== d.points || outline.key !== d.key;
  const choose = (at: number): void => setPointsAt({ ...on, at });

  const end = (keep: boolean): void => {
    const d = drag.current;
    drag.current = null;
    if (d?.to == null) return;
    if (keep && !stale(d)) writePulls(layer, outline.key, d.to);
    else {
      dropPullsDrag();
      if (keep) toast.add({ title: words.CHANGE_STALE });
    }
  };
  const down = (event: ReactPointerEvent<HTMLButtonElement>, index: number): void => {
    event.stopPropagation();
    if (event.button !== 0 || !event.isPrimary) return;
    choose(index);
    event.currentTarget.focus({ preventScroll: true });
    if (waits) return;
    dropPullsDrag();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { index, x: event.clientX, y: event.clientY, from: pulls, points: layer.look?.points, key: outline.key, value: pointsValue(layer), to: null };
  };
  const move = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    const d = drag.current;
    const box = area.current?.getBoundingClientRect();
    if (d === null || box === undefined || (d.to === null && Math.hypot(event.clientX - d.x, event.clientY - d.y) < DRAG_FROM_PX)) return;
    if (stale(d)) return end(true);
    const k = film.width / box.width;
    d.to = movePoint(outline, d.from, d.index, (event.clientX - d.x) * k, (event.clientY - d.y) * k);
    showPulls(layer, outline.key, d.to, d.value);
  };
  const key = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (drag.current?.to != null) return end(false);
      dropPullsDrag();
      setPointsAt(null);
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-points-edit]')?.focus({ preventScroll: true }));
      return;
    }
    const way = ARROWS[event.key];
    if (way === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    const by = event.shiftKey ? KEY_STEP * 10 : KEY_STEP;
    if (!waits) writePulls(layer, outline.key, movePoint(outline, pulls, index, way[0] * by, way[1] * by));
  };

  const shown = shownPoints(outline, on.at);
  return (
    <div ref={area} role="application" aria-label={words.SHAPE_POINTS} data-points="" className="pointer-events-none absolute inset-0 z-[8]">
      <svg aria-hidden className="absolute inset-0 size-full overflow-visible" viewBox={`0 0 ${film.width} ${film.height}`} preserveAspectRatio="none">
        {outlines.map((each, index) =>
          each.d === '' ? null : (
            <path
              key={each.key}
              data-outline={index}
              data-open={each.d.includes('Z') ? undefined : ''}
              d={each.d}
              transform={`matrix(${each.m.join(' ')})`}
              className={cn('cursor-pointer fill-transparent stroke-transparent [vector-effect:non-scaling-stroke] hover:stroke-accent', each.d.includes('Z') ? '[pointer-events:all] stroke-[1.5px]' : '[pointer-events:stroke] stroke-[10px] hover:[stroke-opacity:0.5]')}
              onPointerEnter={() => setNear(null)}
              onPointerDown={(event) => event.stopPropagation()}
              onPointerMove={(event) => event.stopPropagation()}
              onPointerUp={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                if (index !== on.shape) setPointsAt({ ...on, shape: index, at: 0 });
              }}
            />
          ),
        )}
        {shown.flatMap((index) =>
          handleOwners(outline, index).map((owner) => {
            const a = pointOnFilm(outline, pulls, index);
            const b = pointOnFilm(outline, pulls, owner);
            return <line key={`${index}-${owner}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="stroke-accent [stroke-width:1px] [vector-effect:non-scaling-stroke]" />;
          }),
        )}
      </svg>
      {shown.map((index) => {
        const at = pointOnFilm(outline, pulls, index);
        const curve = outline.pts[index]!.of !== ON_OUTLINE;
        const current = index === on.at;
        return (
          <button
            key={outline.key + String(index)}
            type="button"
            data-point={index}
            data-curve={curve ? '' : undefined}
            aria-label={(curve ? words.curveHandleN : words.pointN)(index + 1, outline.pts.length)}
            aria-current={current || undefined}
            aria-disabled={waits || undefined}
            className={cn(
              'pointer-events-auto absolute -m-3 size-6 touch-none rounded outline-none focus-visible:bg-white/35 focus-visible:ring-2 focus-visible:ring-accent',
              'after:absolute after:left-[7.5px] after:top-[7.5px] after:size-[9px] after:border-[1.5px] after:border-accent after:shadow-[0_0_0_1px_#ffffff8c] after:content-[""]',
              curve ? 'after:rounded-full' : 'after:rounded-[2px]',
              current ? 'after:bg-accent' : 'after:bg-white',
              waits ? 'cursor-progress opacity-50' : 'cursor-move',
            )}
            style={{ left: percent(at.x / film.width), top: percent(at.y / film.height) }}
            onPointerEnter={() => setNear(null)}
            onPointerDown={(event) => down(event, index)}
            onPointerMove={move}
            onPointerUp={(event) => {
              event.stopPropagation();
              end(true);
            }}
            onPointerCancel={() => end(false)}
            onClick={(event) => event.stopPropagation()}
            onFocus={() => choose(index)}
            onKeyDown={(event) => key(event, index)}
            onBlur={dropPullsDrag}
          />
        );
      })}
    </div>
  );
}
