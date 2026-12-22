/**
 * The zoomed timeline's window, beyond the wheel: Safari's two-finger pinch zooms about the fingers; a drag held near
 * the window's side scrolls it, and what is dragged follows; and a part reached with Tab off the window's side is
 * scrolled into view.
 */

import { useEffect, type RefObject } from 'react';
import { watchTrackpadZoom } from '@openartifactsai/editor-kit';
import { usePlayback } from '../stores/playback.ts';
import { EDGE_REACH_PX, EDGE_SLOP_PX, REVEAL_MARGIN_PX, anchorShare, boxNeedsReveal, edgeScrollStep, keepView, pannedBy, revealed, useTimelineView, wheelZoom, zoomViewBy, type TimelineView } from './view.ts';

/** Zoom about the pointer across the timeline and its overview. On the separate zoom control use the playhead,
 * as its buttons do. */
export function useTimelinePinches(area: RefObject<HTMLElement | null>, total: number, windowRef?: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = area.current;
    if (!element || !(total > 0)) return;
    return watchTrackpadZoom(element, element,
      event => wheelZoom(event.deltaY, event.ctrlKey && !event.metaKey),
      (factor, x) => {
        const { zoom, offset, set } = useTimelineView.getState();
        const view = keepView({ zoom, offset }, total);
        const box = windowRef?.current?.getBoundingClientRect();
        const anchor = box?.width ? (x - box.left) / box.width : anchorShare(view, total, usePlayback.getState().time);
        set(zoomViewBy(view, total, factor, anchor));
      },
    );
  }, [area, total, windowRef]);
}

interface Hold {
  id: number;
  target: Element | null;
  onRail: boolean;
  startX: number;
  x: number;
  /** How far the window has scrolled under the pointer since the press, in pixels: added to the moves passed on. */
  shift: number;
  moved: boolean;
  last: number;
  frame: number;
  press: PointerEvent;
}

const passedOn = (from: PointerEvent, type: string, clientX: number): PointerEvent =>
  new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    composed: true,
    pointerId: from.pointerId,
    pointerType: from.pointerType,
    isPrimary: from.isPrimary,
    clientX,
    clientY: from.clientY,
    screenX: from.screenX + (clientX - from.clientX),
    screenY: from.screenY,
    button: from.button,
    buttons: from.buttons,
    shiftKey: from.shiftKey,
    altKey: from.altKey,
    ctrlKey: from.ctrlKey,
    metaKey: from.metaKey,
  });

export function useTimelineGestures(windowRef: RefObject<HTMLElement | null>, railRef: RefObject<HTMLElement | null>, total: number): void {
  useEffect(() => {
    const element = windowRef.current;
    if (element === null || !(total > 0)) return;
    const view = (): TimelineView => {
      const { zoom, offset } = useTimelineView.getState();
      return keepView({ zoom, offset }, total);
    };
    const show = (next: TimelineView): void => {
      const now = view();
      if (next.zoom !== now.zoom || next.offset !== now.offset) useTimelineView.getState().set(next);
    };
    // A sideways turn, or Shift and the wheel, scrolls only the rows.
    const pan = (event: WheelEvent): void => {
      if (event.ctrlKey || event.metaKey) return;
      const current = view();
      const sideways = event.shiftKey ? event.deltaY : event.deltaX;
      if (current.zoom <= 1 || Math.abs(sideways) < Math.abs(event.shiftKey ? 0 : event.deltaY) || sideways === 0) return;
      event.preventDefault();
      show(pannedBy(current, total, (sideways / Math.max(1, element.clientWidth)) * (total / current.zoom)));
    };

    /** The seconds under each side of a box on screen, read off the rail (the whole film's length end to end). */
    const secondsUnder = (box: DOMRect): { from: number; to: number; margin: number } | null => {
      const rail = railRef.current?.getBoundingClientRect();
      if (rail === undefined || !(rail.width > 0)) return null;
      const perPixel = total / rail.width;
      return { from: (box.left - rail.left) * perPixel, to: (box.right - rail.left) * perPixel, margin: REVEAL_MARGIN_PX * perPixel };
    };
    const reveal = (event: FocusEvent): void => {
      const target = event.target;
      if (!(target instanceof Element) || target === railRef.current || !element.contains(target)) return;
      const shown = view();
      if (shown.zoom <= 1 || !target.matches(':focus-visible')) return;
      const box = target.getBoundingClientRect();
      if (!boxNeedsReveal(box, element.getBoundingClientRect())) return;
      const span = secondsUnder(box);
      if (span !== null) show(revealed(shown, total, span.from, span.to, span.margin));
    };

    let hold: Hold | null = null;
    const letGo = (): void => {
      const held = hold;
      hold = null;
      if (held !== null) cancelAnimationFrame(held.frame);
    };
    /** The pointer is close enough to what it drags (or drags the rail) for the window to scroll. */
    const draggingNear = (held: Hold): boolean => {
      if (held.onRail || held.target === null) return true;
      const { left, right } = held.target.getBoundingClientRect();
      return held.x >= left - EDGE_REACH_PX && held.x <= right + EDGE_REACH_PX;
    };
    const passMove = (held: Hold): void => {
      if (hold === held && held.target?.isConnected === true) held.target.dispatchEvent(passedOn(held.press, 'pointermove', held.x + held.shift));
    };
    const tick = (time: number): void => {
      const held = hold;
      if (held === null) return;
      held.frame = requestAnimationFrame(tick);
      const elapsed = held.last > 0 ? time - held.last : 16;
      held.last = time;
      if (!held.moved || !draggingNear(held)) return;
      const side = element.getBoundingClientRect();
      const before = view();
      const step = edgeScrollStep(before, total, held.x - side.left, side.width, elapsed);
      const after = step === 0 ? before : pannedBy(before, total, step);
      if (after.offset === before.offset) return;
      if (!held.onRail) held.shift += ((after.offset - before.offset) * (railRef.current?.getBoundingClientRect().width ?? 0)) / total;
      show(after);
      requestAnimationFrame(() => passMove(held));
    };
    const press = (event: PointerEvent): void => {
      if (!event.isTrusted || event.button !== 0) return;
      letGo();
      hold = { id: event.pointerId, target: null, onRail: false, startX: event.clientX, x: event.clientX, shift: 0, moved: false, last: 0, frame: 0, press: event };
    };
    const captured = (event: PointerEvent): void => {
      if (hold === null || event.pointerId !== hold.id || !(event.target instanceof Element)) return;
      hold.target = event.target;
      hold.onRail = event.target === railRef.current;
      hold.frame = requestAnimationFrame(tick);
    };
    const move = (event: PointerEvent): void => {
      const held = hold;
      if (held === null || !event.isTrusted || event.pointerId !== held.id) return;
      held.x = event.clientX;
      held.press = event;
      held.moved ||= Math.abs(event.clientX - held.startX) >= EDGE_SLOP_PX;
      if (held.shift === 0 || held.target === null) return;
      event.stopPropagation();
      held.target.dispatchEvent(passedOn(event, event.type, event.clientX + held.shift));
    };
    const release = (event: PointerEvent): void => {
      const held = hold;
      if (held === null || !event.isTrusted || event.pointerId !== held.id) return;
      letGo();
      if (held.shift === 0 || held.target === null || event.type === 'lostpointercapture') return;
      event.stopPropagation();
      held.target.dispatchEvent(passedOn(event, event.type, event.clientX + held.shift));
    };

    element.addEventListener('wheel', pan, { passive: false });
    element.addEventListener('focusin', reveal);
    element.addEventListener('pointerdown', press, true);
    element.addEventListener('gotpointercapture', captured, true);
    element.addEventListener('pointermove', move, true);
    element.addEventListener('pointerup', release, true);
    element.addEventListener('pointercancel', release, true);
    element.addEventListener('lostpointercapture', release, true);
    return () => {
      letGo();
      element.removeEventListener('wheel', pan);
      element.removeEventListener('focusin', reveal);
      element.removeEventListener('pointerdown', press, true);
      element.removeEventListener('gotpointercapture', captured, true);
      element.removeEventListener('pointermove', move, true);
      element.removeEventListener('pointerup', release, true);
      element.removeEventListener('pointercancel', release, true);
      element.removeEventListener('lostpointercapture', release, true);
    };
  }, [windowRef, railRef, total]);
}
