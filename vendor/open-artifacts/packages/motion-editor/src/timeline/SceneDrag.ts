/**
 * Moving a video scene by dragging its card along the strip: the other cards slide aside while it moves, a line marks
 * where it lands, and letting go moves it there as one undo step (the same move as Move earlier / later). Dragged
 * below the strip, it goes to a row of its own when let go (as Move to its own row). A click without a drag puts the
 * playhead there; Escape, or losing the pointer, puts the card back.
 */

import { videoFlags } from '../host/flags.ts';
import type { PointerEvent } from 'react';
import { create } from 'zustand';
import { seekTo } from '../engine/actions.ts';
import { pickScene } from './scene-pick.ts';
import type { LaneContext } from './lanes.ts';
import { moveSceneToPlace } from './move-scene.ts';
import { mayMoveToOwnRow, moveToOwnRow } from './own-row.ts';
import { pastStripBottom } from './own-row-plan.ts';
import { dropPlace, shareAcross, type PartSpan } from './timeline-math.ts';

/** A press turns into a drag once the pointer has gone this far. */
const DRAG_FROM_PX = 4;

export interface SceneDrag {
  from: number;
  key: string;
  pointer: number;
  x0: number;
  dx: number;
  /** Where the card would land among the others. */
  to: number;
  moving: boolean;
  /** The strip's bottom edge on the page, when the scene can go to its own row; else `null`. */
  bottom: number | null;
  /** Let go now, the scene goes to its own row. */
  ownRow: boolean;
}

export const useSceneDrag = create<{ drag: SceneDrag | null }>()(() => ({ drag: null }));

export const cancelSceneDrag = (): void => useSceneDrag.setState({ drag: null });

/** The card can be dragged: while scenes can be moved and the page can write. */
export const draggableScene = (span: PartSpan, writable: boolean): boolean => videoFlags().moveScenes && writable && span.key !== null;

/** Controls on or over the card keep their own presses: its menu button, its ends, and anything drawn from it elsewhere. */
const CARD_CONTROLS = 'button, input, a, [role="slider"], [role="menu"], [role="menuitem"], [role="dialog"]';

/**
 * The press landed on the element listening itself, not on a control in it (`own`: one that does not count) or on
 * something it renders elsewhere (a menu).
 */
export function pressedOnSurface(event: PointerEvent<HTMLElement>, own: Element | null = null): boolean {
  const target = event.target;
  if (!(target instanceof Element) || !event.currentTarget.contains(target)) return false;
  const control = target.closest(CARD_CONTROLS);
  return control === null || control === own || !event.currentTarget.contains(control) || control === event.currentTarget;
}

/** Goes to the point of the scene that was pressed, and picks the scene. */
function seekAndPick(span: PartSpan, x: number, card: HTMLElement): void {
  seekTo(span.start + shareAcross(x, card.getBoundingClientRect()) * span.dur);
  pickSpan(span);
}

/** Picks the scene of a card. */
export const pickSpan = (span: PartSpan): void => pickScene(span.key ?? `#${span.index}`);

export function sceneDragHandlers(span: PartSpan, context: LaneContext) {
  return {
    onPointerDown(event: PointerEvent<HTMLDivElement>): void {
      if (event.button !== 0 || span.key === null || !pressedOnSurface(event)) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      const bottom = mayMoveToOwnRow(span.index) ? event.currentTarget.getBoundingClientRect().bottom : null;
      useSceneDrag.setState({ drag: { from: span.index, key: span.key, pointer: event.pointerId, x0: event.clientX, dx: 0, to: span.index, moving: false, bottom, ownRow: false } });
    },
    onPointerMove(event: PointerEvent<HTMLDivElement>): void {
      const drag = useSceneDrag.getState().drag;
      if (drag === null || drag.pointer !== event.pointerId || !(context.pxPerSecond > 0)) return;
      const dx = event.clientX - drag.x0;
      const ownRow = drag.bottom !== null && pastStripBottom(event.clientY, drag.bottom);
      const moving = drag.moving || ownRow || Math.abs(dx) >= DRAG_FROM_PX;
      const to = moving && !ownRow ? dropPlace(context.spans, span.index, span.start + span.dur / 2 + dx / context.pxPerSecond) : span.index;
      useSceneDrag.setState({ drag: { ...drag, dx, moving, to, ownRow } });
    },
    onPointerUp(event: PointerEvent<HTMLDivElement>): void {
      const drag = useSceneDrag.getState().drag;
      if (drag === null || drag.pointer !== event.pointerId) return;
      cancelSceneDrag();
      if (drag.key !== span.key) return;
      if (!drag.moving) {
        seekAndPick(span, event.clientX, event.currentTarget);
        return;
      }
      if (drag.ownRow) moveToOwnRow(drag.from);
      else if (drag.to !== drag.from) moveSceneToPlace(drag.from, drag.to);
    },
    onPointerCancel: cancelSceneDrag,
    onLostPointerCapture: cancelSceneDrag,
  };
}
