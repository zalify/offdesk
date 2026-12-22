/**
 * What is laid over the picture, as boxes a person can press, drag and resize while the film is paused: the item
 * picked shows its frame, its corner handles and sides (a line or an arrow: its two ends) and its card.
 */

import { uiText } from '../i18n/labels.ts';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactElement } from 'react';
import { cn } from '@openartifactsai/ui';
import {
  isStrokeShape,
  bendAt,
  bendLine,
  laidCurve,
  lineTarget,
  lineDrawing,
  DEFAULT_LAID_WEIGHT,
  laidLineEnds,
  laidStackPictures,
  laidLineFrom,
  laidSpan,
  newLaidId,
  removeLaidItem,
  withLaidCopy,
  type LaidBox,
  type LaidItem,
  type LaidPart,
  type LaidXY,
} from '@openartifactsai/motion-core';
import type { StageOverlayContext } from '../player/overlays.ts';
import { usePlayback } from '../stores/playback.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import { useComments } from '../comments/comments.ts';
import { CORNERS, EDGES, moveBox, resizeFrom, type Handle } from './model.ts';
import { guidesOf, inPixels, snapHandle, snapPoint, snapRect } from '../snap/geometry.ts';
import { hideGuides, pictureGuides, showGuides, snapOff } from '../snap/guides.ts';
import { changeItem, changeLaid, laidEndNow, laidItem, laidName, laidNow, shownLaid, previewItem, previewLaid, selectLaid, useLaidParts, useLaidRecord, useLaidUi } from './state.ts';
import { copyLaidTo, holdLocked, nameWithStates, refuseIfLocked } from '../objects/actions.ts';
import * as words from './words.ts';

const HANDLE = 10;
/** How wide the strip along a side that resizes the box is, in pixels. */
const SIDE = 8;

const shownAt = (item: LaidItem, parts: readonly LaidPart[], t: number): boolean => {
  const span = laidSpan(item, parts, laidEndNow(shownLaid(), parts));
  return span !== null && t >= span.start && t < span.end;
};

const nameOf = (item: LaidItem): string => laidName(item);

interface Picture {
  width: number;
  height: number;
  /** The film's width in its own pixels. */
  film: number;
}

type Keys = { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean };

/** `box` moved by `dx`, `dy`, caught by the lines of the picture and of what else shows (not with Cmd or Ctrl); a copy (Alt) is caught by the box it copies too. */
function snappedMove(id: string, box: LaidBox, dx: number, dy: number, picture: Picture, keys: Keys): LaidBox {
  const plain = moveBox(box, dx, dy);
  if (snapOff(keys)) {
    hideGuides();
    return plain;
  }
  const lines = pictureGuides({ laid: id }, picture.width, picture.height, picture.film);
  const caught = snapRect(inPixels(plain, picture.width, picture.height), keys.altKey ? [...lines, ...guidesOf([inPixels(box, picture.width, picture.height)])] : lines);
  const next = caught.hits.length === 0 ? plain : moveBox(box, dx + caught.dx / picture.width, dy + caught.dy / picture.height);
  showGuides(caught.hits, inPixels(next, picture.width, picture.height), picture.width, picture.height);
  return next;
}

/**
 * How a resize keeps the box's shape: a photo or video keeps it unless Cmd or Ctrl is held (with a mouse or pen), a
 * shape only with Shift.
 */
function keptShape(item: LaidItem, keys: Keys, touch: boolean): boolean | 'picture' {
  if (item.kind === 'photo' || item.kind === 'video') return !touch && (keys.shiftKey || !(keys.metaKey || keys.ctrlKey)) ? 'picture' : keys.shiftKey;
  return keys.shiftKey;
}

/** `box` resized from `handle`, the corner or side caught by lines ahead of it. */
function snappedResize(id: string, box: LaidBox, handle: Handle, dx: number, dy: number, picture: Picture, keys: Keys, keep: boolean | 'picture'): LaidBox {
  const plain = resizeFrom(box, handle, dx, dy, keep);
  if (snapOff(keys)) {
    hideGuides();
    return plain;
  }
  const pull = { x: handle.includes('w') ? -1 : handle.includes('e') ? 1 : 0, y: handle.includes('n') ? -1 : handle.includes('s') ? 1 : 0 } as const;
  const guides = pictureGuides({ laid: id }, picture.width, picture.height, picture.film);
  const caught = snapHandle(inPixels(box, picture.width, picture.height), pull, dx * picture.width, dy * picture.height, guides, undefined, keep !== false);
  const next = caught.hits.length === 0 ? plain : resizeFrom(box, handle, caught.dx / picture.width, caught.dy / picture.height, keep);
  showGuides(caught.hits, inPixels(next, picture.width, picture.height), picture.width, picture.height);
  return next;
}

/** A line's end dragged to `at`, caught by the nearest lines. */
function snappedEnd(id: string, at: LaidXY, picture: Picture, keys: Keys): LaidXY {
  if (snapOff(keys)) {
    hideGuides();
    return at;
  }
  const caught = snapPoint({ x: at.x * picture.width, y: at.y * picture.height }, pictureGuides({ laid: id }, picture.width, picture.height, picture.film));
  showGuides(caught.hits, { x: caught.x, y: caught.y, w: 0, h: 0 }, picture.width, picture.height);
  return { x: caught.x / picture.width, y: caught.y / picture.height };
}

/**
 * Follows the pointer from `event` on, calling `move` with how far it went (fractions of the picture) and `end` when
 * let go; pressing or letting go of Alt meanwhile moves it again where it is, with the keys as they are now.
 */
function track(
  event: ReactPointerEvent<HTMLElement>,
  size: { width: number; height: number },
  move: (dx: number, dy: number, keys: Keys) => void,
  end: (dx: number, dy: number, moved: boolean, keys: Keys) => void,
): void {
  if (event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();
  const target = event.currentTarget;
  target.setPointerCapture(event.pointerId);
  const x0 = event.clientX;
  const y0 = event.clientY;
  let last = { dx: 0, dy: 0 };
  let keys: Keys = { metaKey: event.metaKey, ctrlKey: event.ctrlKey, shiftKey: event.shiftKey, altKey: event.altKey };
  let moved = false;
  const onMove = (e: PointerEvent): void => {
    last = { dx: (e.clientX - x0) / size.width, dy: (e.clientY - y0) / size.height };
    keys = { metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey };
    if (!moved && Math.hypot(e.clientX - x0, e.clientY - y0) < 3) return;
    moved = true;
    move(last.dx, last.dy, keys);
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Alt' || e.altKey === keys.altKey) return;
    keys = { ...keys, altKey: e.altKey };
    if (moved) move(last.dx, last.dy, keys);
  };
  const stop = (e: PointerEvent): void => {
    hideGuides();
    target.removeEventListener('pointermove', onMove);
    target.removeEventListener('pointerup', stop);
    target.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKey, true);
    if (e.type === 'pointerup') end(last.dx, last.dy, moved, { metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey });
  };
  const cancel = (e: PointerEvent): void => {
    stop(e);
    previewLaid(null);
  };
  target.addEventListener('pointermove', onMove);
  target.addEventListener('pointerup', stop);
  target.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
}

function targetOf(item: LaidItem, size: Picture) {
  if (!isStrokeShape(item.shape)) return undefined;
  const radius = Math.max(10, (item.weight ?? DEFAULT_LAID_WEIGHT) * Math.min(size.width, size.height) * 0.5 + 6);
  const target = lineTarget(laidCurve(item, size), radius);
  return { left: target.x, top: target.y, width: target.w, height: target.h, clipPath: target.clipPath };
}

function SelectedFrame({ item, size }: { item: LaidItem; size: Picture }): ReactElement {
  const box = item.box ?? { x: 0, y: 0, w: 1, h: 1 };
  const left = box.x * size.width;
  const top = box.y * size.height;
  const width = box.w * size.width;
  const height = box.h * size.height;
  const name = nameOf(item);
  const stroke = item.kind === 'shape' && isStrokeShape(item.shape);

  const onKey = (event: ReactKeyboardEvent): void => {
    if (item.locked === true && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', uiText('Delete'), 'Backspace'].includes(event.key)) {
      event.preventDefault();
      refuseIfLocked(item);
      return;
    }
    const step = event.shiftKey ? 0.1 : 0.01;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const move = event.altKey || event.ctrlKey || event.metaKey ? undefined : moves[event.key];
    if (move !== undefined) {
      event.preventDefault();
      const next = moveBox(box, move[0], move[1]);
      changeItem(item.id, words.MOVE_LAID, (now) => ({ ...now, box: next }), words.movedTo(next.x, next.y));
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      if (changeLaid(words.DELETE_LAID, (record) => removeLaidItem(record, item.id), words.deleted(item), words.restored(item)) !== null) selectLaid(null);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      selectLaid(null);
    }
  };

  const startMove = (event: ReactPointerEvent<HTMLElement>): void => {
    if (event.button === 0 && holdLocked(event, item)) {
      event.stopPropagation();
      return;
    }
    let next = box;
    const frame = event.currentTarget;
    // Alt while dragging lays a copy where it is let go; the item itself stays.
    const base = laidNow();
    const copyId = newLaidId(base.items.map((each) => each.id));
    track(
      event,
      size,
      (dx, dy, keys) => {
        next = snappedMove(item.id, box, dx, dy, size, keys);
        frame.style.cursor = keys.altKey ? 'copy' : '';
        if (keys.altKey) previewLaid(withLaidCopy(base, { ...item, id: copyId, box: next }, item.id));
        else previewItem(item.id, (now) => ({ ...now, box: next }));
      },
      (_dx, _dy, moved, keys) => {
        frame.style.cursor = '';
        if (!moved) return;
        if (keys.altKey) {
          previewLaid(null);
          copyLaidTo(item, next);
        } else changeItem(item.id, words.MOVE_LAID, (now) => ({ ...now, box: next }), words.movedTo(next.x, next.y));
      },
    );
  };

  const startResize = (event: ReactPointerEvent<HTMLElement>, handle: Handle): void => {
    let next = box;
    const touch = event.pointerType === 'touch';
    track(
      event,
      size,
      (dx, dy, keys) => {
        next = snappedResize(item.id, box, handle, dx, dy, size, keys, keptShape(item, keys, touch));
        previewItem(item.id, (now) => ({ ...now, box: next }));
      },
      (_dx, _dy, moved) => {
        if (moved) changeItem(item.id, words.RESIZE_LAID, (now) => ({ ...now, box: next }), words.resizedTo(next.w, next.h));
      },
    );
  };

  const ends = stroke ? laidLineEnds(box, item.points ?? ['w', 'e']) : null;
  const curve = stroke ? laidCurve(item, size) : null;
  const handle = curve && (item.bend || Math.hypot(curve.a.x - curve.b.x, curve.a.y - curve.b.y) > 34) ? curve.middle : null;
  const bendLabel = uiText('Curve on the picture');
  const setBend = (x: number, y: number, snap = 3) => {
    if (!curve) return;
    const bend = bendAt(curve, { x, y }, snap);
    changeItem(item.id, bendLabel, (now) => bendLine(now, bend), bend ? uiText('Line curved') : uiText('Line straightened'));
  };
  return (
    <>
      {curve && (
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-visible text-chrome-accent"
          width={size.width}
          height={size.height}
        >
          <path
            d={lineDrawing(curve, false, 1).d}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeDasharray={item.hidden ? '5 4' : undefined}
          />
        </svg>
      )}
      <button
        type="button"
        aria-label={item.locked === true ? nameWithStates(words.onPicture(name), item) : `${nameWithStates(words.onPicture(name), item)}. ${words.MOVE_ON_PICTURE}`}
        data-laid-box={item.id}
        data-laid-move=""
        data-hidden={item.hidden === true ? '' : undefined}
        data-locked={item.locked === true ? '' : undefined}
        className={cn(
          'absolute outline-2 outline-chrome-accent focus-visible:outline-offset-2',
          item.hidden === true ? 'outline-dashed' : 'outline-solid',
          item.locked === true ? 'cursor-default' : 'cursor-move',
        )}
        style={{ left, top, width, height, ...targetOf(item, size), pointerEvents: 'auto', touchAction: 'none' }}
        onKeyDown={onKey}
        onPointerDown={startMove}
      />
      {handle && curve && !item.locked && (
        <button
          type="button"
          aria-label={uiText('Move the middle')}
          title={uiText('Move the middle')}
          data-laid-bend=""
          className="absolute size-3.5 -translate-x-1/2 -translate-y-1/2 cursor-move rounded-full border-2 border-white bg-chrome-accent shadow-sm outline-1 outline-chrome-accent before:absolute before:-inset-1.5"
          style={{ left: handle.x, top: handle.y, pointerEvents: 'auto', touchAction: 'none' }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            changeItem(item.id, bendLabel, (now) => bendLine(now), uiText('Line straightened'));
          }}
          onKeyDown={(event) => {
            const dir: Record<string, [number, number]> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
            const delta = dir[event.key];
            if (delta) {
              event.preventDefault();
              event.stopPropagation();
              const amount = event.shiftKey ? 10 : 1;
              setBend(handle.x + amount * delta[0], handle.y + amount * delta[1], 0);
            } else if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              event.stopPropagation();
              changeItem(item.id, bendLabel, (now) => bendLine(now, item.bend ? undefined : { u: 0.5, v: -0.2 }));
            } else onKey(event);
          }}
          onPointerDown={(event) => {
            const point = (dx: number, dy: number) => ({ x: handle.x + dx * size.width, y: handle.y + dy * size.height });
            track(
              event,
              size,
              (dx, dy, keys) => {
                const bend = bendAt(curve, point(dx, dy), keys.altKey ? 0 : 3);
                previewItem(item.id, (now) => bendLine(now, bend));
              },
              (dx, dy, moved, keys) => {
                if (moved) {
                  const p = point(dx, dy);
                  setBend(p.x, p.y, keys.altKey ? 0 : 3);
                }
              },
            );
          }}
        />
      )}
      {item.locked === true || ends !== null
        ? null
        : EDGES.map((edge) => {
            const across = edge === 'n' || edge === 's';
            // A strip along the side, short of the corners' handles; a touch on it moves the box.
            return (
              <div
                key={edge}
                aria-hidden="true"
                data-laid-side={edge}
                className="absolute"
                style={{
                  left: across ? left + HANDLE : left + (edge === 'w' ? 0 : width) - SIDE / 2,
                  top: across ? top + (edge === 'n' ? 0 : height) - SIDE / 2 : top + HANDLE,
                  width: across ? Math.max(0, width - 2 * HANDLE) : SIDE,
                  height: across ? SIDE : Math.max(0, height - 2 * HANDLE),
                  cursor: across ? 'ns-resize' : 'ew-resize',
                  pointerEvents: 'auto',
                  touchAction: 'none',
                }}
                onPointerDown={(event) => {
                  if (event.pointerType === 'touch') startMove(event);
                  else startResize(event, edge);
                }}
                onClick={(event) => event.stopPropagation()}
              />
            );
          })}
      {item.locked === true
        ? null
        : ends === null
        ? CORNERS.map((corner) => (
            <button
              key={corner}
              type="button"
              aria-label={words.HANDLES[corner]}
              data-laid-handle={corner}
              className="absolute rounded-sm border border-chrome-accent bg-white"
              style={{
                left: left + (corner.includes('w') ? 0 : width) - HANDLE / 2,
                top: top + (corner.includes('n') ? 0 : height) - HANDLE / 2,
                width: HANDLE,
                height: HANDLE,
                cursor: corner === 'nw' || corner === 'se' ? 'nwse-resize' : 'nesw-resize',
                pointerEvents: 'auto',
                touchAction: 'none',
              }}
              onPointerDown={(event) => startResize(event, corner)}
            />
          ))
        : ends.map((end, index) => (
            <button
              key={index}
              type="button"
              aria-label={index === 0 ? words.MOVE_START : words.MOVE_END}
              data-laid-end={index === 0 ? 'start' : 'end'}
              className="absolute rounded-full border border-chrome-accent bg-white"
              style={{
                left: end.x * size.width - HANDLE / 2,
                top: end.y * size.height - HANDLE / 2,
                width: HANDLE,
                height: HANDLE,
                cursor: 'crosshair',
                pointerEvents: 'auto',
                touchAction: 'none',
              }}
              onPointerDown={(event) => {
                const other = ends[1 - index]!;
                const lineTo = (at: LaidXY) => (index === 0 ? laidLineFrom(at, other) : laidLineFrom(other, at));
                let next = lineTo(end);
                track(
                  event,
                  size,
                  (dx, dy, keys) => {
                    next = lineTo(snappedEnd(item.id, { x: end.x + dx, y: end.y + dy }, size, keys));
                    previewItem(item.id, (now) => ({ ...now, ...next }));
                  },
                  (_dx, _dy, moved) => {
                    if (moved) changeItem(item.id, words.RESIZE_LAID, (now) => ({ ...now, ...next }));
                  },
                );
              }}
            />
          ))}
    </>
  );
}

/** The boxes over the picture: pressable while paused and the page may write. */
export function LaidBoxes({ context }: { context: StageOverlayContext }): ReactElement | null {
  const record = useLaidRecord();
  const parts = useLaidParts();
  const time = usePlayback((s) => s.time);
  const playing = usePlayback((s) => s.playing);
  const selected = useLaidUi((s) => s.selected);
  const writable = useWorking(editingShown);
  const commenting = useComments((s) => s.on);
  if (playing || !writable || commenting || record.items.length === 0) return null;
  const size: Picture = { width: context.box.width, height: context.box.height, film: context.filmWidth };
  const picked = laidItem(record, selected);
  const shown = laidStackPictures(record).filter((item) => item.id !== selected && shownAt(item, parts, time));
  return (
    <div className="absolute inset-0" style={{ pointerEvents: 'none' }} data-laid-boxes="">
      {shown.reverse().map((item) => {
        const box = item.box ?? { x: 0, y: 0, w: 1, h: 1 };
        return (
          <button
            key={item.id}
            type="button"
            aria-label={words.select(nameOf(item))}
            data-laid-pick={item.id}
            className={cn(
              'absolute outline-1 outline-transparent hover:outline-chrome-accent/70 hover:outline-dashed focus-visible:outline-chrome-accent',
              item.layer === 'front' ? 'z-[8]' : 'z-[2]',
            )}
            style={{
              left: box.x * size.width,
              top: box.y * size.height,
              width: box.w * size.width,
              height: box.h * size.height,
              ...targetOf(item, size),
              pointerEvents: 'auto',
            }}
            onClick={(event) => {
              event.stopPropagation();
              selectLaid(item.id);
            }}
          />
        );
      })}
      {picked !== undefined && picked.kind !== 'sound' && shownAt(picked, parts, time) ? (
        <div className="absolute inset-0 z-[9]">
          <SelectedFrame key={picked.id} item={picked} size={size} />
        </div>
      ) : null}
    </div>
  );
}
