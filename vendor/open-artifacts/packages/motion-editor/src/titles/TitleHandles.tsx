import { useId, useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent, type ReactElement } from 'react';
import { cn } from '@openartifactsai/ui';
import { MAX_HAND_TITLE_SIZE, MIN_HAND_TITLE_SIZE, keepTitleInFrame, type HandTitle } from '@openartifactsai/motion-core';
import type { TitleBox } from '@openartifactsai/motion-stage';
import { useComments } from '../comments/comments.ts';
import type { StageOverlayContext } from '../player/overlays.ts';
import { usePlayback } from '../stores/playback.ts';
import { useUi } from '../stores/ui.ts';
import { TWEAKS_PANEL } from '../tweaks/panel-id.ts';
import { copyTitle, pickTitle, previewTitle, removeTitle, setTitle, settleTitle } from './actions.ts';
import { guidesOf, snapPoint, snapRect, type Rect } from '../snap/geometry.ts';
import { hideGuides, pictureGuides, showGuides, snapOff } from '../snap/guides.ts';
import { useSceneTitles, useTitles } from './store.ts';
import { focusAddTitle } from './TitlesSection.tsx';
import * as words from './words.ts';
import { holdLocked, nameWithStates, refuseIfLocked } from '../objects/actions.ts';
import { directEditing } from '../layers/reader.ts';
import { useWorking } from '../stores/working.ts';
import { startTitleTyping, useTyping } from '../text/typing.ts';
import { titleRect } from './title-rect.ts';


/** A press moves a title once the pointer went this far (CSS pixels): a mouse, then a finger or pen. */
const DRAG_SLOP = { mouse: 4, other: 10 } as const;
/** An arrow key moves a title by this much of the frame; with Shift, ten times as far. */
const NUDGE = 0.01;
/** A click this soon after a drag is the drag's end, not a click. */
const CLICK_AFTER_DRAG_MS = 400;

const percent = (fraction: number): string => `${fraction * 100}%`;
const TITLE_CORNERS = ['nw', 'ne', 'sw', 'se'] as const;
type TitleCorner = (typeof TITLE_CORNERS)[number];
const titleSize = (size: number): number => Math.max(MIN_HAND_TITLE_SIZE, Math.min(MAX_HAND_TITLE_SIZE, size));
const placeSaid = (at: { x: number; y: number }): string => words.titlePlace(Math.round(at.x * 100), Math.round(at.y * 100));

function TitleHandle({ title, box, frame, moves, hint }: { title: HandTitle; box: TitleBox; frame: { width: number; height: number }; moves: boolean; hint: string }): ReactElement {
  const picked = useTitles((s) => s.picked === title.id);
  const button = useRef<HTMLButtonElement>(null);
  const draggedAt = useRef(0);
  const endDrag = useRef<() => void>(() => undefined);
  useLayoutEffect(() => {
    const node = button.current;
    return () => {
      endDrag.current();
      if (node !== null && document.activeElement === node) queueMicrotask(() => document.activeElement === document.body && document.hasFocus() && focusAddTitle());
    };
  }, []);
  const at = keepTitleInFrame(title, box, frame);

  const press = (event: PointerEvent<HTMLButtonElement>): void => {
    event.stopPropagation();
    const target = event.currentTarget;
    if (!moves || !event.isPrimary || event.button !== 0) return;
    if (holdLocked(event, title)) return;
    const area = target.parentElement?.getBoundingClientRect();
    if (!area || !(area.width > 0)) return;
    const slop = DRAG_SLOP[event.pointerType === 'mouse' ? 'mouse' : 'other'];
    const start = { x: event.clientX, y: event.clientY };
    target.setPointerCapture(event.pointerId);
    let moved: { x: number; y: number } | null = null;
    const stop = new AbortController();
    const end = (keep: boolean, copy = false): void => {
      stop.abort();
      endDrag.current = () => undefined;
      hideGuides();
      if (moved === null) return;
      draggedAt.current = Date.now();
      if (!keep) previewTitle(title.id, null);
      else if (copy) {
        previewTitle(title.id, null);
        copyTitle(title.id, { x: moved.x - title.x, y: moved.y - title.y });
      } else setTitle(title.id, moved, placeSaid(moved));
    };
    const rectAt = (place: { x: number; y: number }): Rect => {
      const [w, h] = [(box.w / frame.width) * area.width, (box.h / frame.height) * area.height];
      return { x: place.x * area.width - w / 2, y: place.y * area.height - h / 2, w, h };
    };
    endDrag.current = () => end(false);
    target.addEventListener(
      'pointermove',
      (move: globalThis.PointerEvent) => {
        if (moved === null && Math.hypot(move.clientX - start.x, move.clientY - start.y) < slop) return;
        if (moved === null) pickTitle(title.id);
        const free = keepTitleInFrame({ x: at.x + (move.clientX - start.x) / area.width, y: at.y + (move.clientY - start.y) / area.height }, box, frame);
        if (snapOff(move)) {
          moved = free;
          hideGuides();
        } else {
          const lines = pictureGuides({ title: title.id }, area.width, area.height, frame.width);
          const caught = snapRect(rectAt(free), move.altKey ? [...lines, ...guidesOf([rectAt(at)])] : lines);
          moved = keepTitleInFrame({ x: free.x + caught.dx / area.width, y: free.y + caught.dy / area.height }, box, frame);
          showGuides(caught.hits, rectAt(moved), area.width, area.height);
        }
        previewTitle(title.id, moved);
      },
      { signal: stop.signal },
    );
    target.addEventListener('pointerup', (up: globalThis.PointerEvent) => end(true, up.altKey), { signal: stop.signal });
    target.addEventListener('pointercancel', () => end(false), { signal: stop.signal });
    window.addEventListener(
      'keydown',
      (key) => {
        if (key.key !== 'Escape') return;
        key.preventDefault();
        key.stopPropagation();
        end(false);
        draggedAt.current = Number.POSITIVE_INFINITY;
      },
      { capture: true, signal: stop.signal },
    );
  };

  /** A corner dragged: the title grows or shrinks about its middle as the corner goes from or towards it. */
  const resize = (event: PointerEvent<HTMLSpanElement>, corner: TitleCorner): void => {
    event.stopPropagation();
    const handle = button.current;
    const area = handle?.parentElement?.getBoundingClientRect();
    if (handle === null || area === undefined || event.button !== 0 || !event.isPrimary || !(area.width > 0)) return;
    const own = handle.getBoundingClientRect();
    const middle = { x: own.left + own.width / 2, y: own.top + own.height / 2 };
    const reach = (x: number, y: number): number => Math.hypot(x - middle.x, y - middle.y);
    const first = Math.max(1, reach(event.clientX, event.clientY));
    // From the middle to the corner held, in the picture's pixels.
    const half = { x: ((corner.endsWith('w') ? -1 : 1) * own.width) / 2, y: ((corner.startsWith('n') ? -1 : 1) * own.height) / 2 };
    const centre = { x: middle.x - area.left, y: middle.y - area.top };
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    let size = title.size;
    const stop = new AbortController();
    const end = (keep: boolean): void => {
      stop.abort();
      endDrag.current = () => undefined;
      hideGuides();
      handle.removeAttribute('data-live');
      draggedAt.current = Date.now();
      if (keep && size !== title.size) setTitle(title.id, { size }, words.TITLE_CHANGED);
      else previewTitle(title.id, null);
    };
    endDrag.current = () => end(false);
    target.addEventListener(
      'pointermove',
      (move: globalThis.PointerEvent) => {
        const scale = reach(move.clientX, move.clientY) / first;
        let next = titleSize(title.size * scale);
        if (snapOff(move)) hideGuides();
        else {
          const ahead = pictureGuides({ title: title.id }, area.width, area.height, frame.width).filter((guide) => (guide.at - centre[guide.axis]) * half[guide.axis] > 0);
          const caught = snapPoint({ x: centre.x + half.x * scale, y: centre.y + half.y * scale }, ahead, undefined, undefined, half);
          if (caught.hits.length > 0 && half.x !== 0) next = titleSize((title.size * (caught.x - centre.x)) / half.x);
          const grown = next / title.size;
          const rect = { x: centre.x - Math.abs(half.x) * grown, y: centre.y - Math.abs(half.y) * grown, w: Math.abs(half.x) * 2 * grown, h: Math.abs(half.y) * 2 * grown };
          showGuides(caught.hits, rect, area.width, area.height);
        }
        size = next;
        handle.setAttribute('data-live', '');
        previewTitle(title.id, { size });
      },
      { signal: stop.signal },
    );
    target.addEventListener('pointerup', () => end(true), { signal: stop.signal });
    target.addEventListener('pointercancel', () => end(false), { signal: stop.signal });
    window.addEventListener(
      'keydown',
      (key) => {
        if (key.key !== 'Escape') return;
        key.preventDefault();
        key.stopPropagation();
        end(false);
      },
      { capture: true, signal: stop.signal },
    );
  };

  const nudge = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (title.locked === true && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Delete', 'Backspace'].includes(event.key)) {
      event.preventDefault();
      refuseIfLocked(title);
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      if (!event.repeat) removeTitle(title.id);
      return;
    }
    const step = event.shiftKey ? NUDGE * 10 : NUDGE;
    const by: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const move = by[event.key];
    if (move === undefined) return;
    event.preventDefault();
    const next = keepTitleInFrame({ x: at.x + move[0], y: at.y + move[1] }, box, frame);
    setTitle(title.id, next, placeSaid(next), true);
  };

  return (
    <button
      ref={button}
      type="button"
      tabIndex={moves ? 0 : -1}
      aria-label={nameWithStates(words.moveTitle(title.text), title)}
      data-hidden={title.hidden === true ? '' : undefined}
      data-locked={title.locked === true ? '' : undefined}
      aria-describedby={moves ? hint : undefined}
      title={moves && !directEditing() ? words.MOVE_TITLE_HINT : undefined}
      data-title-handle={title.id}
      className={cn(
        'pointer-events-auto absolute min-h-6 min-w-6 -translate-x-1/2 -translate-y-1/2 cursor-text bg-transparent outline-none',
        "after:pointer-events-none after:absolute after:-inset-[3px] after:rounded-[5px] after:border-[1.5px] after:border-chrome-accent after:opacity-50 after:shadow-[0_0_0_1px_#ffffffbf,inset_0_0_0_1px_#ffffffbf] after:content-['']",
        'focus-visible:after:-inset-[5px] focus-visible:after:border-[3px] focus-visible:after:opacity-100',
        moves && (title.locked === true ? 'cursor-default touch-none' : 'cursor-move touch-none'),
        title.hidden === true && 'after:border-dashed',
        moves && picked && 'after:opacity-100',
      )}
      style={{ left: percent(at.x), top: percent(at.y), width: percent(box.w / frame.width), height: percent(box.h / frame.height) }}
      onPointerDown={press}
      onPointerUp={(event) => event.stopPropagation()}
      onFocus={() => {
        if (moves) pickTitle(title.id);
      }}
      onBlur={settleTitle}
      onKeyDown={moves ? nudge : undefined}
      onClick={(event) => {
        event.stopPropagation();
        const afterDrag = Date.now() - draggedAt.current < CLICK_AFTER_DRAG_MS;
        draggedAt.current = 0;
        if (afterDrag && event.detail !== 0) return;
        // On the picture itself a second click (or a key) types into the title where it stands.
        if (directEditing()) {
          pickTitle(title.id);
          if (event.detail !== 1) startTitleTyping(title, titleRect(title, box, frame));
          return;
        }
        if (useUi.getState().panel !== TWEAKS_PANEL) useUi.getState().openPanel(TWEAKS_PANEL);
        pickTitle(title.id, true);
      }}
    >
      {moves && picked && directEditing() && title.locked !== true
        ? TITLE_CORNERS.map((corner) => (
            <span
              key={corner}
              aria-hidden="true"
              data-title-corner={corner}
              className="pointer-events-auto absolute z-10 size-2 rounded-[2px] border border-chrome-accent bg-white"
              style={{
                left: corner.endsWith('w') ? -7 : undefined,
                right: corner.endsWith('e') ? -7 : undefined,
                top: corner.startsWith('n') ? -7 : undefined,
                bottom: corner.startsWith('s') ? -7 : undefined,
                cursor: corner === 'nw' || corner === 'se' ? 'nwse-resize' : 'nesw-resize',
              }}
              onPointerDown={(event) => resize(event, corner)}
              onClick={(event) => event.stopPropagation()}
            />
          ))
        : null}
    </button>
  );
}

/**
 * A handle over each title of the scene on show, while the picture holds still: with Tweaks open it moves the title
 * (drag, or the arrow keys; it snaps to the middle) and Delete removes it; a click opens Tweaks at its words.
 */
export function TitleHandles({ filmWidth, filmHeight }: StageOverlayContext): ReactElement | null {
  const hint = useId();
  const { on, mine } = useSceneTitles();
  const boxes = useTitles((s) => s.boxes);
  const playing = usePlayback((s) => s.playing);
  const commenting = useComments((s) => s.on);
  const moves = useUi((s) => s.panel === TWEAKS_PANEL);
  const typed = useTyping((s) => s.session?.title ?? null);
  // Read with the stores it depends on, so the hint follows them.
  useWorking((s) => s.activity);
  useUi((s) => s.fullscreen);
  const direct = directEditing();
  if (!on || playing || commenting || !(filmWidth > 0) || !(filmHeight > 0)) return null;
  const frame = { width: filmWidth, height: filmHeight };
  return (
    // Inline, so the overlay's rule that its children take presses does not make this whole layer catch them.
    <div className="absolute inset-0" style={{ pointerEvents: 'none', zIndex: 7 }} data-title-handles="">
      <span id={hint} hidden>
        {direct ? words.MOVE_TITLE_KEYS_HINT : words.MOVE_TITLE_HINT}
      </span>
      {mine.map((title) => {
        const box = boxes.get(title.id);
        return box === undefined || typed === title.id ? null : <TitleHandle key={title.id} title={title} box={box} frame={frame} moves={moves} hint={hint} />;
      })}
    </div>
  );
}
