/**
 * The frame round the picked layer on the paused picture: a drag inside it moves the layer, a corner scales it, a side
 * stretches it and the knob turns it, the far side held still. Each handle is also a button the arrow keys work.
 */

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from 'react';
import { cn, toast } from '@openartifactsai/ui';
import type { RetouchProperty } from '@openartifactsai/motion-core';
import type { LayerRow } from '@openartifactsai/motion-stage/protocol';
import { snapHandle, snapRect, type Rect as SnapRect } from '../snap/geometry.ts';
import { hideGuides, pictureGuides, showGuides, snapOff } from '../snap/guides.ts';
import { showLockedToast } from '../objects/locked.ts';
import { heldWithin, pressLost } from '../objects/press.ts';
import { PictureSwatches, useRetouchState } from './AppearanceGroup.tsx';
import { useLayers } from './store.ts';
import { stretchTakesRetouch } from './stretch.ts';
import { useFilm } from '../stores/film.ts';
import { takesEntries } from './entry.ts';
import { isLocked, placeChanges, placeReader, writePlace } from './place-edit.ts';
import {
  CORNERS,
  SIDES,
  alongLayer,
  boxAt,
  cornerScale,
  isSide,
  middleAt,
  moveTo,
  outward,
  scaleTo,
  shownTurn,
  showsOnPicture,
  snapTurn,
  standOf,
  stretchTo,
  turnTo,
  turnedBounds,
  type FilmSize,
  type Grip,
  type Handle,
  type Placed,
  type Stand,
  writeMove,
} from './place.ts';
import { copiedRow, dropDuplicate, duplicateLayer } from './copies.ts';
import { cancelLive, commitLive, showLayerDrag } from './retouch.ts';
import { resizeCursor, turnCursor } from './cursors.ts';
import * as words from './words.ts';

/** Below this many screen pixels on its short side, a frame shows only its bottom right corner. */
const FEW_HANDLES_BELOW = 32;
/** A side handle shows only on a side at least this long on screen. */
const SIDE_HANDLE_FROM = 48;
/** Room the knob needs above or below the frame. */
const KNOB_ROOM = 40;
/** An arrow key moves or scales by this part of the picture (ten times with Shift), and turns 1 degree (15). */
const KEY_STEP = 0.01;
const TURN_KEY_STEP = 15;
/** How far a press inside the frame goes before it is a move rather than a click. */
const SLOP_PX = { touch: 16, other: 5 } as const;

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function arrowStep(event: { key: string; shiftKey: boolean }, step: number, big: number): [number, number] | null {
  const way = ARROWS[event.key];
  if (way === undefined) return null;
  const by = event.shiftKey ? big : step;
  return [way[0] * by, way[1] * by];
}

interface Drag {
  id: number;
  x: number;
  y: number;
  grip: Grip;
  slop: number;
  from: Stand;
  to: Stand | null;
  /** Option (Alt) is held on a move: the drag lays out a duplicate, the layer itself stays. */
  copies: boolean;
}

const toScreen = (rect: SnapRect, k: number): SnapRect => ({ x: rect.x / k, y: rect.y / k, w: rect.w / k, h: rect.h / k });

/** Where a drag of the grip from `from` goes, caught by the picture's lines unless Cmd or Ctrl is held. */
function dragTo(row: LayerRow, placed: Placed, drag: Drag & { from: Stand }, event: PointerEvent, frame: DOMRect, film: FilmSize): Stand {
  const k = film.width / frame.width;
  const dx = (event.clientX - drag.x) * k;
  const dy = (event.clientY - drag.y) * k;
  const { from, grip } = drag;
  const box = boxAt(placed, from);
  const middle = middleAt(placed, from);
  const along = alongLayer(placed, from, dx, dy);
  const angle = (x: number, y: number): number => (Math.atan2((y - frame.top) * k - middle.y, (x - frame.left) * k - middle.x) * 180) / Math.PI;
  const lengthOf = (side: Handle): number => (side === 'n' || side === 's' ? box.h : box.w);
  let next: Stand;
  if (grip === 'move') next = moveTo(placed, from, box.x + dx, box.y + dy, film);
  else if (grip === 'turn') {
    const turn = shownTurn(placed, from.turn) + angle(event.clientX, event.clientY) - angle(drag.x, drag.y);
    next = turnTo(placed, from, event.shiftKey ? snapTurn(turn, true) : turn);
  } else if (isSide(grip)) next = stretchTo(placed, from, grip, lengthOf(grip) + outward(grip, along.x, along.y), film);
  else next = scaleTo(placed, from, grip, cornerScale(placed, from, grip, along.x, along.y), film);

  if (snapOff(event) || grip === 'turn' || (grip !== 'move' && (from.turn !== 0 || !placed.moves))) {
    hideGuides();
    return next;
  }
  const guides = pictureGuides({ layer: row.id }, frame.width, frame.height, film.width);
  if (grip === 'move') {
    const caught = snapRect(toScreen(turnedBounds(placed, next), k), guides);
    if (caught.hits.length > 0) next = moveTo(placed, from, box.x + dx + caught.dx * k, box.y + dy + caught.dy * k, film);
    showGuides(caught.hits, toScreen(turnedBounds(placed, next), k), frame.width, frame.height);
    return next;
  }
  const pull = { x: grip.includes('w') ? -1 : grip.includes('e') ? 1 : 0, y: grip.includes('n') ? -1 : grip.includes('s') ? 1 : 0 } as const;
  const caught = snapHandle(toScreen(turnedBounds(placed, from), k), pull, dx / k, dy / k, guides, undefined, !isSide(grip));
  if (caught.hits.length > 0)
    next = isSide(grip)
      ? stretchTo(placed, from, grip, lengthOf(grip) + outward(grip, caught.dx * k, caught.dy * k), film, true)
      : scaleTo(placed, from, grip, from.size * (1 + outward(grip, caught.dx * k, 0) / box.w), film, true);
  showGuides(caught.hits, toScreen(turnedBounds(placed, next), k), frame.width, frame.height);
  return next;
}

export function LayerFrame({ row, placed, scale, film, area }: { row: LayerRow; placed: Placed; scale: number; film: FilmSize; area: HTMLDivElement | null }): ReactElement {
  useRetouchState();
  const self = useRef<HTMLDivElement>(null);
  const [turning, setTurning] = useState(false);
  const stretch = useLayers((s) => s.stretch);
  const scenes = useFilm((s) => s.meta?.scenes ?? null);
  // A text row's words have their own bar; others show their colours over the picture once their scene is final.
  const swatchesShow = row.kind !== 'text' && !turning && stretch !== null && stretchTakesRetouch(stretch, scenes);
  const latest = useRef({ row, placed, film });
  latest.current = { row, placed, film };

  // Focus that was in the frame goes back to the layer's row when the frame goes.
  useLayoutEffect(() => {
    const frame = self.current;
    return () => {
      if (frame?.contains(document.activeElement) !== true) return;
      setTimeout(() => {
        if (document.activeElement !== document.body || document.querySelector('[data-layer-box]') !== null) return;
        document.querySelector<HTMLElement>('[data-layers-tree] [role="treeitem"][tabindex="0"]')?.focus({ preventScroll: true });
      }, 0);
    };
  }, []);

  useEffect(() => {
    if (area === null) return;
    let drag: Drag | null = null;
    let dragged = false;
    const gripAt = (event: PointerEvent): Grip | null => {
      const target = event.target instanceof Element ? event.target : null;
      const pull = target?.closest('[data-layer-box] [data-layer-pull]')?.getAttribute('data-layer-pull');
      if (pull !== null && pull !== undefined) return pull as Grip;
      if (target?.matches('[data-layer-box] [data-turn-zone]') === true) return 'turn';
      const rect = self.current?.getBoundingClientRect();
      return target === area && latest.current.placed.moves && rect !== undefined && event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom
        ? 'move'
        : null;
    };
    const end = (keep: boolean): void => {
      const was = drag;
      drag = null;
      if (was === null || was.to === null) return;
      self.current?.removeAttribute('data-live');
      setTurning(false);
      area.style.cursor = '';
      hideGuides();
      if (area.hasPointerCapture(was.id)) area.releasePointerCapture(was.id);
      const { row: now, placed: at, film: size } = latest.current;
      if (keep && was.copies) duplicateLayer(now, size, writeMove(was.to.by));
      else if (keep) writePlace(now, at, was.grip, was.to);
      else if (was.copies) dropDuplicate();
      else cancelLive();
    };
    const down = (event: PointerEvent): void => {
      end(false);
      dragged = false;
      const grip = event.button === 0 && event.isPrimary ? gripAt(event) : null;
      if (grip === null) return;
      if (grip !== 'move') event.stopPropagation();
      const { row: now, placed: at } = latest.current;
      if (!takesEntries(now, now.look)) return;
      commitLive();
      drag = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        grip,
        slop: grip !== 'move' ? 0 : event.pointerType === 'touch' ? SLOP_PX.touch : SLOP_PX.other,
        from: standOf(now, at, placeReader(now)),
        to: null,
        copies: false,
      };
      // A handle or a turn zone can stand past the picture's edge: the moves that follow are kept here wherever they go.
      if (grip !== 'move') area.setPointerCapture(event.pointerId);
    };
    const move = (event: PointerEvent): void => {
      const { row: now, placed: at, film: size } = latest.current;
      area.toggleAttribute('data-layer-grab', drag !== null ? drag.grip === 'move' : gripAt(event) === 'move' && takesEntries(now, now.look) && !isLocked(now));
      if (drag === null || drag.id !== event.pointerId) return;
      if (pressLost(event)) return end(false);
      const starting = drag.to === null;
      if (starting && heldWithin(event, drag, drag.slop)) return;
      if (starting && isLocked(now)) {
        drag = null;
        dragged = true;
        showLockedToast();
        return;
      }
      if (starting) {
        if (!area.hasPointerCapture(drag.id)) area.setPointerCapture(drag.id);
        self.current?.setAttribute('data-live', '');
        setTurning(drag.grip === 'turn');
      }
      event.stopPropagation();
      dragged = true;
      const copies = event.altKey && drag.grip === 'move';
      if (copies && copiedRow(now).look?.copy !== 0) {
        end(false);
        toast.add({ title: words.CANT_DUPLICATE });
        return;
      }
      drag.to = dragTo(now, at, drag, event, area.getBoundingClientRect(), size);
      area.style.cursor = copies ? 'copy' : '';
      if (copies) {
        if (!drag.copies) cancelLive();
        duplicateLayer(now, size, writeMove(drag.to.by), true);
      } else {
        if (drag.copies) dropDuplicate();
        showLayerDrag(placeChanges(now, at, drag.grip, drag.to));
      }
      drag.copies = copies;
    };
    const up = (event: PointerEvent): void => {
      if (drag?.id !== event.pointerId) return;
      if (drag.to !== null) event.stopPropagation();
      end(true);
    };
    const cancel = (event: PointerEvent): void => {
      if (drag?.id === event.pointerId) end(false);
    };
    const click = (event: MouseEvent): void => {
      if (dragged && event.detail !== 0) {
        event.stopPropagation();
        event.preventDefault();
      }
      dragged = false;
    };
    const key = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || drag?.to == null) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      end(false);
    };
    area.addEventListener('pointerdown', down, true);
    area.addEventListener('pointermove', move, true);
    area.addEventListener('pointerup', up, true);
    area.addEventListener('pointercancel', cancel, true);
    area.addEventListener('click', click, true);
    window.addEventListener('keydown', key, true);
    return () => {
      area.removeEventListener('pointerdown', down, true);
      area.removeEventListener('pointermove', move, true);
      area.removeEventListener('pointerup', up, true);
      area.removeEventListener('pointercancel', cancel, true);
      area.removeEventListener('click', click, true);
      window.removeEventListener('keydown', key, true);
      area.removeAttribute('data-layer-grab');
      end(false);
    };
  }, [area]);

  const stand = standOf(row, placed, placeReader(row));
  const box = boxAt(placed, stand);
  const middle = middleAt(placed, stand);
  const turn = shownTurn(placed, stand.turn);
  const refused = !takesEntries(row, row.look);
  const locked = isLocked(row);
  const short = Math.min(box.w, box.h) * scale < FEW_HANDLES_BELOW;
  const focused = self.current?.querySelector('[data-layer-pull]:focus')?.getAttribute('data-layer-pull') ?? null;
  const knob = box.y * scale > KNOB_ROOM ? 'over' : (film.height - box.y - box.h) * scale > KNOB_ROOM ? 'under' : 'in';
  const onPicture = showsOnPicture(placed, stand, film);

  // A handle that was focused when the layer was locked hands focus to the frame itself.
  useLayoutEffect(() => {
    if (locked && focused !== null) self.current?.querySelector<HTMLElement>('[data-layer-move]')?.focus({ preventScroll: true });
  }, [locked, focused]);

  const onKey = (event: ReactKeyboardEvent, grip: Grip): void => {
    const step = grip === 'turn' ? arrowStep(event, 1, TURN_KEY_STEP) : arrowStep(event, KEY_STEP, KEY_STEP * 10);
    if (step === null || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (refused) return;
    const [sx, sy] = step;
    const next =
      grip === 'move'
        ? moveTo(placed, stand, box.x + sx * film.width, box.y + sy * film.height, film)
        : grip === 'turn'
          ? turnTo(placed, stand, turn + sx + sy)
          : isSide(grip)
            ? stretchTo(placed, stand, grip, (grip === 'n' || grip === 's' ? box.h : box.w) + outward(grip, sx * film.width, sy * film.height), film)
            : scaleTo(placed, stand, grip, stand.size + outward(grip, sx, sy), film);
    writePlace(row, placed, grip, next);
  };

  const handle = (grip: Handle | 'turn', label: string): ReactElement => (
    <button
      key={grip}
      type="button"
      data-layer-pull={grip}
      data-knob={grip === 'turn' ? knob : undefined}
      data-shown={grip === 'turn' && !onPicture ? '' : undefined}
      aria-label={label}
      title={label}
      aria-disabled={refused || undefined}
      className={cn(
        'group pointer-events-auto absolute -m-3 size-6 rounded outline-none focus-visible:bg-white/35 focus-visible:ring-2 focus-visible:ring-chrome-accent',
        refused && 'cursor-default',
      )}
      style={{ ...handleSpot(grip, knob), ...(grip !== 'turn' && !refused ? { cursor: resizeCursor(grip, turn) } : null), touchAction: 'none' }}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => onKey(event, grip)}
      onBlur={commitLive}
    >
      <span aria-hidden className={cn('absolute left-[7.5px] top-[7.5px] size-[9px] border-[1.5px] border-chrome-accent bg-white', grip === 'turn' ? 'rounded-full' : 'rounded-[2px]')} />
    </button>
  );

  return (
    <div
      ref={self}
      role="application"
      aria-label={words.FRAME_LABEL}
      data-layer-box=""
      data-locked={refused ? '' : undefined}
      className="pointer-events-none absolute z-[7] rounded border-[1.5px] border-chrome-accent shadow-[0_0_0_1px_#ffffff8c,0_0_0_2px_#00000040] data-[live]:bg-chrome-accent/15"
      style={{
        left: box.x * scale,
        top: box.y * scale,
        width: box.w * scale,
        height: box.h * scale,
        rotate: `${turn}deg`,
        transformOrigin: box.w > 0 && box.h > 0 ? `${((middle.x - box.x) / box.w) * 100}% ${((middle.y - box.y) / box.h) * 100}%` : undefined,
      }}
    >
      {placed.moves ? (
        <button
          type="button"
          data-layer-move=""
          aria-label={words.FRAME_MOVE}
          aria-disabled={refused || undefined}
          className="absolute inset-0 cursor-move rounded-[3px] outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--color-chrome-accent),inset_0_0_0_4px_#ffffffe6]"
          onKeyDown={(event) => onKey(event, 'move')}
          onBlur={commitLive}
        />
      ) : null}
      {(placed.turns && !locked ? TURN_CORNERS : []).map((corner) => (
        <span
          key={`turn-${corner}`}
          aria-hidden="true"
          data-turn-zone={corner}
          className="pointer-events-auto absolute size-7"
          style={{ ...TURN_ZONE_SPOTS[corner], cursor: refused ? 'default' : turnCursor(corner, turn), touchAction: 'none' }}
          onClick={(event) => event.stopPropagation()}
        />
      ))}
      {(placed.scales && !locked ? CORNERS : []).filter((corner) => !short || corner === 'se' || corner === focused).map((corner) => handle(corner, words.CORNER_LABELS[corner]))}
      {(placed.stretches && !locked ? SIDES : [])
        .filter((side) => side === focused || (!short && (side === 'n' || side === 's' ? box.w : box.h) * scale >= SIDE_HANDLE_FROM))
        .map((side) => handle(side, words.STRETCH_LABELS[side]))}
      {placed.turns && !locked ? handle('turn', words.FRAME_ROTATE) : null}
      {swatchesShow ? (
        <div className="absolute left-1/2" style={{ bottom: 'calc(100% + 14px)', translate: '-50% 0', rotate: `${-turn}deg` }} onClick={(event) => event.stopPropagation()}>
          <PictureSwatches layer={row} />
        </div>
      ) : null}
      {turning ? (
        <span
          aria-hidden="true"
          data-turn-angle=""
          className="absolute left-1/2 whitespace-nowrap rounded-full bg-chrome-accent px-1.5 text-xs font-medium text-white"
          style={{ top: 'calc(100% + 20.5px)', translate: '-50% -50%', rotate: `${-turn}deg` }}
        >
          {words.turnDegrees(Math.round(turn))}
        </span>
      ) : null}
    </div>
  );
}

const TURN_CORNERS = ['nw', 'ne', 'se', 'sw'] as const;
/** Each turn zone sits just outside its corner. */
const TURN_ZONE_SPOTS: Record<(typeof TURN_CORNERS)[number], { top?: string; bottom?: string; left?: string; right?: string }> = {
  nw: { bottom: '100%', right: '100%' },
  ne: { bottom: '100%', left: '100%' },
  se: { top: '100%', left: '100%' },
  sw: { top: '100%', right: '100%' },
};

function handleSpot(grip: Handle | 'turn', knob: 'over' | 'under' | 'in'): { top?: number | string; left?: number | string; right?: number; bottom?: number; cursor: string } {
  switch (grip) {
    case 'nw':
      return { top: 0, left: 0, cursor: 'nwse-resize' };
    case 'ne':
      return { top: 0, right: 0, cursor: 'nesw-resize' };
    case 'sw':
      return { bottom: 0, left: 0, cursor: 'nesw-resize' };
    case 'se':
      return { bottom: 0, right: 0, cursor: 'nwse-resize' };
    case 'n':
      return { top: 0, left: '50%', cursor: 'ns-resize' };
    case 's':
      return { bottom: 0, left: '50%', cursor: 'ns-resize' };
    case 'w':
      return { top: '50%', left: 0, cursor: 'ew-resize' };
    case 'e':
      return { top: '50%', right: 0, cursor: 'ew-resize' };
    case 'turn':
      return { top: knob === 'over' ? -26 : knob === 'under' ? 'calc(100% + 26px)' : 26, left: '50%', cursor: 'grab' };
  }
}
