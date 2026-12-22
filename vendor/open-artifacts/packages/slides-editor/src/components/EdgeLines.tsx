/**
 * A list drawn as short lines at the stage's left edge, one per row, the
 * current one darker. Resting the pointer on the lines, focusing them and
 * pressing Enter or ↓, or tapping them opens them into a floating card that
 * holds the list itself; the lines morph into the card and back (see
 * `lib/edge-lines.ts` for the geometry).
 *
 * The card closes when the pointer leaves it, on Escape, on a press outside
 * it, or when the focus moves away, unless `hold` keeps it open (a menu or a
 * drag inside it). Buttons may sit above and below the lines (`ends`).
 *
 * The layer itself lets pointer events through; only the lines' button, the
 * end buttons and the open card take them.
 */

import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type FocusEvent as ReactFocusEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type WheelEvent as ReactWheelEvent } from 'react';
import { flushSync } from 'react-dom';
import { cn } from '@openartifactsai/ui';
import {
  EDGE_ANIMATION_MS, EDGE_CLOSE_DELAY_MS, EDGE_DOOR_LEFT, EDGE_DOOR_REACH, EDGE_EASING, EDGE_LINE_STEP, EDGE_LINE_THICKNESS, EDGE_LINES_LEFT, EDGE_MOVE_SLOP,
  EDGE_NEAR_REACH, EDGE_OPEN_DELAY_MS, EDGE_OPEN_FROM_END_DELAY_MS, EMPTY_EDGE_LAYOUT,
  easedTimeAt, edgeFadeKeyframes, edgeFadeTimings, edgeLineOpacity, edgeLinesGeometry, edgeLinesLayout, edgeOpenScrollTop,
  type EdgeLayer, type EdgeLinesLayout,
} from '../lib/edge-lines.ts';

/** A row of the list as the lines show it: its box on screen and how its line looks. */
export interface EdgeLineRow {
  box: DOMRect;
  /** The line's length, px. */
  length: number;
  current: boolean;
}

/** Where the card is in its life. */
type Phase = 'closed' | 'opening' | 'open' | 'closing';

/** What opened the card: the pointer resting on the lines, the keyboard, or a tap. */
type Via = 'mouse' | 'key' | 'touch';

/** Marks an end button's wrapper (the pointer coming from one waits longer before opening). */
const END_ATTRIBUTE = 'data-edge-lines-end';
const END = `[${END_ATTRIBUTE}]`;

/** What the owner can do with the lines. */
export interface EdgeLinesHandle {
  /** Closes the card; `refocus` returns keyboard focus to the lines when the card had it. */
  close(refocus?: boolean): void;
}

/** Props of {@link EdgeLines}. */
export interface EdgeLinesProps {
  /** The lines' accessible name. */
  label: string;
  /** Where the viewer is in the list (read after the label). */
  place?: ReactNode;
  /** Buttons above and below the lines. */
  ends?: readonly [ReactNode, ReactNode];
  /** The card's width, px. */
  width: number;
  /** How far from the edge the lines react to the pointer, px. */
  reach: number;
  /** The rows of the list inside the card. */
  read(card: HTMLElement): EdgeLineRow[];
  /** The element the list scrolls in. */
  scroller?(card: HTMLElement): HTMLElement | null;
  /** Keep the card open (a menu or a drag inside it is in progress). */
  hold?: boolean;
  /** Stay out of the way: hidden and unfocusable while closed. */
  giveWay?: boolean;
  /** Invisible while closed until hovered or focused (something else reaches the edge). */
  quiet?: boolean;
  /** Focuses the current row when the card opened from the keyboard. */
  focusCurrent?(card: HTMLElement): void;
  /** Where keyboard focus goes when it can't go back to the lines. */
  focusInstead?(): void;
  onOpenChange?(open: boolean): void;
  style?: CSSProperties;
  /** The list. */
  children: ReactNode;
}

/** True when the user asks for less motion: the morph jumps to its end. */
function reducesMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** The card's transform while closed. */
function closedTransform(layout: EdgeLinesLayout): string {
  const { nudge, shift, scale } = edgeLinesGeometry(layout);
  return `translate(${nudge}px, ${shift}px) scale(${scale})`;
}

/** The lines, and the card they open into. */
export const EdgeLines = forwardRef<EdgeLinesHandle, EdgeLinesProps>(function EdgeLines(
  { label, place, ends, width, reach, read, scroller, hold = false, giveWay = false, quiet = false, focusCurrent, focusInstead, onOpenChange, style, children },
  handle,
) {
  const placeId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const doorRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const linesRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<EdgeLinesLayout>(EMPTY_EDGE_LAYOUT);
  const [phase, setPhase] = useState<Phase>('closed');
  const [via, setVia] = useState<Via>('mouse');
  // The pointer left the lines' button for the card: the button stops taking it, so the card's left part works.
  const [leftDoor, setLeftDoor] = useState(false);
  const animations = useRef<Animation[]>([]);
  const timer = useRef<number | undefined>(undefined);
  const hovering = useRef(false);
  const pointer = useRef({ x: -1, y: -1 });
  // The card closed under the pointer: it does not open again until the pointer leaves the lines.
  const closedUnderPointer = useRef(false);
  // Where the pointer came in from an end button (it waits for the pointer to rest), else null.
  const restFrom = useRef<number | null>(null);
  const hasEnds = ends !== undefined;

  // Reads the rows inside the card, unscaled, and keeps the layout when nothing changed.
  const measure = useCallback((): void => {
    const card = cardRef.current;
    if (!card || card.offsetWidth === 0) return;
    const cardBox = card.getBoundingClientRect();
    const zoom = cardBox.width / card.offsetWidth;
    const list = scroller?.(card) ?? null;
    const scrolled = list?.scrollTop ?? 0;
    const hidden = list ? Math.max(0, list.scrollHeight - list.clientHeight) : 0;
    const next = edgeLinesLayout({
      rows: read(card).map((row) => ({
        mid: (row.box.top + row.box.height / 2 - cardBox.top) / zoom + scrolled,
        left: (row.box.left - cardBox.left) / zoom,
        length: row.length,
        current: row.current,
      })),
      tall: card.offsetHeight,
      hidden,
      scrolled,
      height: rootRef.current?.clientHeight ?? 0,
      ends: hasEnds,
    });
    setLayout((previous) => (JSON.stringify(previous) === JSON.stringify(next) ? previous : next));
  }, [read, scroller, hasEnds]);

  // Measure again as rows come and go, the current row changes, anything resizes or the list scrolls.
  useLayoutEffect(() => {
    measure();
    const list = listRef.current;
    if (!list || typeof ResizeObserver !== 'function') return;
    let frame = 0;
    const measureSoon = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const mutations = new MutationObserver((records) => (records.some((record) => record.type === 'attributes') ? measure() : measureSoon()));
    const sizes = new ResizeObserver(measure);
    mutations.observe(list, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-current', 'aria-selected'] });
    sizes.observe(list);
    if (rootRef.current) sizes.observe(rootRef.current);
    // While closing, the list keeps the scroll it was opened with until the card is small again.
    const onScroll = (): void => {
      if (rootRef.current?.dataset.edgeLines !== 'closing') measure();
    };
    list.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(frame);
      mutations.disconnect();
      sizes.disconnect();
      list.removeEventListener('scroll', onScroll, { capture: true });
    };
  }, [measure]);

  const geometry = edgeLinesGeometry(layout);
  const transform = closedTransform(layout);
  const transformRef = useRef(transform);
  const direction = useRef<'opening' | 'closing'>('closing');
  const cardKeyframes = (): Keyframe[] => {
    const frames: Keyframe[] = [{ transform: transformRef.current }, { transform: 'translate(0px, 0px) scale(1)' }];
    return direction.current === 'opening' ? frames : frames.reverse();
  };
  // A layout change during the morph (the list scrolled to open at the pointer) retargets it in place.
  useLayoutEffect(() => {
    transformRef.current = transform;
    const effect = animations.current[0]?.effect;
    if (effect instanceof KeyframeEffect) effect.setKeyframes(cardKeyframes());
  }, [transform]);

  // Plays the card's transform and the layers' fades one way, picking up from where a reversed morph is.
  const morph = (to: 'opening' | 'closing'): void => {
    window.clearTimeout(timer.current);
    const previous = animations.current;
    const progress = previous[0]?.effect?.getComputedTiming().progress ?? 1;
    const from = direction.current === to ? progress : 1 - progress;
    direction.current = to;
    const timings = edgeFadeTimings(geometry.scale, to);
    const layers: [HTMLElement | null, EdgeLayer][] = [[surfaceRef.current, 'surface'], [linesRef.current, 'lines'], [listRef.current, 'list']];
    const parts: [HTMLElement | null, Keyframe[]][] = [
      [cardRef.current, cardKeyframes()],
      ...layers.map(([element, layer]): [HTMLElement | null, Keyframe[]] => [
        element,
        element ? edgeFadeKeyframes(Number(getComputedStyle(element).opacity), from, timings[layer]) : [],
      ]),
    ];
    const reduced = reducesMotion();
    animations.current = parts.flatMap(([element, frames]) =>
      element ? [element.animate(frames, { duration: EDGE_ANIMATION_MS, easing: EDGE_EASING, fill: 'both' })] : [],
    );
    for (const animation of previous) animation.cancel();
    for (const animation of animations.current) {
      animation.currentTime = easedTimeAt(from) * EDGE_ANIMATION_MS;
      if (reduced) animation.finish();
    }
    setPhase(to);
    animations.current[0]?.finished.then(
      () => setPhase((now) => (now !== to ? now : to === 'opening' ? 'open' : 'closed')),
      () => {},
    );
  };

  const opened = phase === 'opening' || phase === 'open';

  const open = (how: Via): void => {
    setVia(how);
    setLeftDoor(false);
    closedUnderPointer.current = false;
    // A long list opens scrolled to the row under the pointer (or the current row), so the card grows out of the lines.
    const list = cardRef.current && scroller?.(cardRef.current);
    const rootBox = rootRef.current?.getBoundingClientRect();
    if (list && rootBox && layout.hidden > 0) {
      list.scrollTo({ top: edgeOpenScrollTop(layout, how === 'mouse' ? pointer.current.y - rootBox.top - rootBox.height / 2 : null), behavior: 'instant' });
      flushSync(measure);
    }
    morph('opening');
  };

  const close = (refocus = true): void => {
    if (!opened) return;
    // Focus in the closing card goes back to the lines when it came from the keyboard, else it is let go.
    const active = document.activeElement;
    if (active instanceof HTMLElement && listRef.current?.contains(active)) {
      const keyboard = refocus && active.matches(':focus-visible');
      if (keyboard && !giveWay) doorRef.current?.focus();
      else {
        active.blur();
        if (keyboard) focusInstead?.();
      }
    }
    const door = doorRef.current?.getBoundingClientRect();
    const { x, y } = pointer.current;
    closedUnderPointer.current = hovering.current && door !== undefined && x >= door.left && x < door.right && y >= door.top && y < door.bottom;
    morph('closing');
  };

  useImperativeHandle(handle, () => ({ close }));

  // The timers and window listeners call the latest open, close and hold.
  const latest = useRef({ open, close, hold });
  useLayoutEffect(() => {
    latest.current = { open, close, hold };
  });

  const closeSoon = (): void => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (!latest.current.hold && cardRef.current?.matches(':hover') !== true) latest.current.close();
    }, EDGE_CLOSE_DELAY_MS);
  };

  // The pointer on the lines or the card: opens after a short rest; brings a closing card back.
  const onPointerIn = (event: ReactPointerEvent<HTMLElement>): void => {
    if (!(event.target instanceof Node && event.currentTarget.contains(event.target))) return;
    pointer.current = { x: event.clientX, y: event.clientY };
    if (event.pointerType === 'touch') {
      hovering.current = false;
      return;
    }
    const entering = event.type === 'pointerenter' || !hovering.current;
    hovering.current = true;
    if (opened && event.clientX >= (rootRef.current?.getBoundingClientRect().left ?? 0) + EDGE_NEAR_REACH) setLeftDoor(true);
    const moved = restFrom.current !== null && phase === 'closed' && Math.abs(event.clientY - restFrom.current) > EDGE_MOVE_SLOP;
    if (entering) restFrom.current = event.relatedTarget instanceof Element && event.relatedTarget.closest(END) ? event.clientY : null;
    else if (moved) restFrom.current = event.clientY;
    if ((!entering && !moved) || closedUnderPointer.current) return;
    window.clearTimeout(timer.current);
    // A button held down (a drag passing by) opens nothing.
    if (event.buttons !== 0) return;
    if (phase === 'closed') {
      timer.current = window.setTimeout(() => latest.current.open('mouse'), restFrom.current === null ? EDGE_OPEN_DELAY_MS : EDGE_OPEN_FROM_END_DELAY_MS);
    } else if (phase === 'closing') {
      setVia('mouse');
      setLeftDoor(false);
      morph('opening');
    }
  };

  const onPointerOut = (event: ReactPointerEvent<HTMLElement>): void => {
    if (event.pointerType === 'touch') return;
    hovering.current = false;
    if (event.currentTarget === doorRef.current && phase === 'closed') closedUnderPointer.current = false;
    window.clearTimeout(timer.current);
    if (opened && via === 'mouse') closeSoon();
  };

  // A hold ends (a menu closed, a drag dropped) with the pointer elsewhere: the card goes.
  useEffect(() => {
    if (hold || !opened || via !== 'mouse') return;
    hovering.current = cardRef.current?.matches(':hover') === true || doorRef.current?.matches(':hover') === true;
    if (!hovering.current) closeSoon();
  }, [hold]);

  useEffect(() => {
    if (phase === 'closed') {
      measure();
      requestAnimationFrame(() => {
        hovering.current = doorRef.current?.matches(':hover') === true;
        closedUnderPointer.current &&= hovering.current;
      });
    }
    if (phase === 'open' && via === 'key' && cardRef.current) focusCurrent?.(cardRef.current);
  }, [phase]);

  const closed = phase === 'closed';
  useEffect(() => {
    onOpenChange?.(!closed);
    return () => onOpenChange?.(false);
  }, [closed]);

  // While open: a press elsewhere, the window losing focus, or Escape anywhere closes the card.
  useEffect(() => {
    if (!opened) return;
    const listening = new AbortController();
    const { signal } = listening;
    document.addEventListener('pointerdown', (event) => {
      const inside = event.target instanceof Node && (cardRef.current?.contains(event.target) || doorRef.current?.contains(event.target));
      if (!latest.current.hold && !inside) latest.current.close(false);
    }, { capture: true, signal });
    window.addEventListener('blur', () => {
      if (!latest.current.hold && !hovering.current) latest.current.close(!(document.activeElement instanceof HTMLIFrameElement));
    }, { signal });
    // Escape with the focus elsewhere (the card opened under the pointer) closes the card and does nothing else.
    window.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || latest.current.hold || rootRef.current?.contains(document.activeElement)) return;
      event.preventDefault();
      event.stopPropagation();
      latest.current.close();
    }, { capture: true, signal });
    return () => listening.abort();
  }, [opened]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  // Escape inside closes the card, and the editor's own Escape (leaving a selection, a view) does not run.
  const onRootKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape' || !opened || hold || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };

  // The focus left a card the keyboard opened: it closes.
  const onRootBlur = (event: ReactFocusEvent<HTMLDivElement>): void => {
    const to = event.relatedTarget;
    if (via === 'key' && phase === 'open' && !hold && to !== null && (!event.currentTarget.contains(to) || to.closest(END) !== null)) close(false);
  };

  // The wheel over the open card's edge (or the lines) scrolls the list.
  const onRootWheel = (event: ReactWheelEvent<HTMLDivElement>): void => {
    const card = cardRef.current;
    if (!opened || event.ctrlKey || !card || !(event.target instanceof Node) || !event.currentTarget.contains(event.target) || listRef.current?.contains(event.target)) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? layout.tall : 1;
    scroller?.(card)?.scrollBy({ top: event.deltaY * unit, behavior: 'instant' });
  };

  const onDoorKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    if (opened || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') || event.altKey || event.metaKey || event.ctrlKey) return;
    // ↓ or ↑ on the lines opens them, as on a menu button; the editor does not also turn the slide.
    event.preventDefault();
    event.stopPropagation();
    open('key');
  };

  // Closed with nothing to show (a list of one, or nothing measured yet): the lines are not there.
  const unseen = closed && (giveWay || layout.lines.length === 0);
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (unseen && (active === doorRef.current || active?.closest(END))) focusInstead?.();
  }, [unseen]);

  // While the pointer opened the card and stays near the edge, the lines' button keeps it; past that, the card does.
  const near = via === 'mouse' && !leftDoor;
  const contentHeight = Math.min(geometry.whole * geometry.scale, layout.room);
  const doorHeight = hasEnds ? contentHeight + EDGE_LINE_STEP : Math.max(44, contentHeight + 3 * EDGE_LINE_STEP);

  const endControl = (child: ReactNode, edge: 'top' | 'bottom'): ReactNode => (
    <div
      {...{ [END_ATTRIBUTE]: unseen || quiet || !closed ? 'unseen' : '' }}
      inert={unseen}
      className={cn(
        'absolute z-10 flex transition-opacity duration-150 motion-reduce:transition-none',
        quiet || !closed ? 'opacity-0 has-[:focus-visible]:pointer-events-auto has-[:focus-visible]:opacity-100' : 'pointer-events-auto',
      )}
      style={{ left: EDGE_DOOR_LEFT, [edge]: `calc(50% + ${doorHeight / 2}px)` }}
      // A press keeps the focus where it was (on the slide), as the editor's other turning buttons do.
      onMouseDown={(event) => event.preventDefault()}
    >
      {child}
    </div>
  );

  return (
    <div
      ref={rootRef}
      data-edge-lines={phase}
      className={cn(
        'pointer-events-none absolute inset-0 transition-opacity duration-150 [clip-path:inset(-1.5rem_0)] [contain:layout] [container-type:size] motion-reduce:transition-none',
        unseen && 'opacity-0',
        closed && quiet && 'opacity-0 has-[:focus-visible]:opacity-100',
      )}
      style={style}
      onKeyDown={onRootKeyDown}
      onBlur={onRootBlur}
      onWheel={onRootWheel}
    >
      {/* Opened by a tap: a tap anywhere else closes it (the document listener sees it). */}
      {!closed && via === 'touch' ? <div className="pointer-events-auto absolute inset-0" /> : null}
      {ends ? endControl(ends[0], 'bottom') : null}
      <button
        ref={doorRef}
        type="button"
        data-edge-lines-door={unseen || (closed && quiet) ? 'unseen' : ''}
        aria-label={label}
        aria-describedby={place === undefined ? undefined : placeId}
        aria-expanded={opened}
        aria-hidden={unseen || undefined}
        tabIndex={unseen ? -1 : 0}
        onFocus={unseen ? focusInstead : undefined}
        className={cn('group absolute top-1/2 z-10 -translate-y-1/2 cursor-default outline-hidden', !unseen && (phase !== 'open' || near) && 'pointer-events-auto')}
        style={{ left: EDGE_DOOR_LEFT, width: Math.min(reach, EDGE_NEAR_REACH) - EDGE_DOOR_LEFT, height: doorHeight }}
        onPointerEnter={onPointerIn}
        onPointerMove={onPointerIn}
        onPointerDown={onPointerIn}
        onPointerLeave={onPointerOut}
        // The focus stays where it was when the lines are pressed.
        onMouseDown={(event) => event.preventDefault()}
        onKeyDown={onDoorKeyDown}
        onClick={(event) => {
          const how: Via = event.detail === 0 ? 'key' : hovering.current ? 'mouse' : 'touch';
          if (!opened) open(how);
          else if (how !== 'mouse') close();
        }}
      >
        <span id={placeId} hidden>{place}</span>
        {/* Without hover, the whole gutter takes the tap. */}
        {closed ? <span className="absolute inset-y-0 left-full hidden [@media(any-hover:none)]:block" style={{ width: Math.max(0, reach - EDGE_NEAR_REACH) }} /> : null}
        <span
          className="pointer-events-none absolute inset-y-0 rounded-[6px] group-focus-visible:outline-2 group-focus-visible:outline-chrome-focus"
          style={{ left: EDGE_LINES_LEFT - EDGE_DOOR_LEFT - EDGE_LINE_STEP, width: Math.max(0, ...layout.lines.map((line) => line.length)) + 2 * EDGE_LINE_STEP }}
        />
      </button>
      <div className="absolute top-1/2 -translate-y-1/2" style={{ left: EDGE_DOOR_REACH, width }}>
        <div
          ref={cardRef}
          data-edge-lines-card=""
          className={cn('relative isolate flex max-h-[min(70vh,100cqh_-_1.5rem)] origin-left flex-col text-chrome-fg will-change-transform', !closed && 'pointer-events-auto')}
          style={{ transform }}
          onPointerEnter={onPointerIn}
          onPointerMove={onPointerIn}
          onPointerLeave={onPointerOut}
        >
          <div ref={surfaceRef} aria-hidden="true" className="absolute inset-0 -z-10 rounded-[12px] bg-chrome opacity-0 shadow-chrome-popup" />
          <div ref={linesRef} aria-hidden="true" className="pointer-events-none absolute inset-0">
            {layout.lines.map((line, index) => (
              <span
                key={index}
                data-edge-line={line.current ? 'current' : ''}
                className={cn('absolute rounded-full', line.current ? 'bg-chrome-fg forced-colors:bg-[Highlight]' : 'bg-chrome-fg/45 forced-colors:bg-[CanvasText]')}
                style={{
                  left: layout.start,
                  top: line.mid - layout.scrolled - EDGE_LINE_THICKNESS / geometry.scale / 2,
                  width: line.length / geometry.scale,
                  height: EDGE_LINE_THICKNESS / geometry.scale,
                  opacity: edgeLineOpacity(layout, line.mid),
                }}
              />
            ))}
          </div>
          {/* The open card's strip along the edge: a click there closes it, as on the lines. */}
          <div
            aria-hidden="true"
            data-edge-lines-margin=""
            className="absolute inset-y-0 z-10"
            style={{ left: EDGE_DOOR_LEFT - EDGE_DOOR_REACH, width: (near ? EDGE_NEAR_REACH : EDGE_DOOR_REACH) - EDGE_DOOR_LEFT }}
            onMouseDown={(event) => event.preventDefault()}
            onClick={hold ? undefined : () => close()}
          />
          <div
            ref={listRef}
            inert={closed}
            className="pointer-events-auto flex min-h-0 flex-col opacity-0"
            // Focus reaching a closing card goes back to the lines (or on, when they give way).
            onFocus={phase === 'closing' ? (event) => {
              if (giveWay) {
                event.target.blur();
                focusInstead?.();
              } else doorRef.current?.focus();
            } : undefined}
          >
            {children}
          </div>
        </div>
      </div>
      {ends ? endControl(ends[1], 'top') : null}
    </div>
  );
});
