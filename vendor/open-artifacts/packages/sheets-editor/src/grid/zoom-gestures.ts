import * as React from 'react';
import { watchCanvasPinches } from '@openartifactsai/editor-kit';
import { IS_APPLE_SYSTEM_FONT } from '../editor/text-looks.ts';
import { isNearFullZoom, clampZoom, type ZoomStore } from './zoom.ts';
/** A zoom asked for by a run of wheel turns or a gesture, and whether the run has gone away from full zoom. */
export interface ZoomAsk {
  asked: number;
  isAway: boolean;
}
/** A run of wheel turns that zoom: what it asked for, the zoom it shows and when it last turned. */
export interface WheelZoomRun extends ZoomAsk {
  shown: number;
  lastAtMs: number;
}
/** One wheel turn that zooms: the zoom it starts from, the factor it zooms by and when it came. */
export interface WheelZoomTurn {
  zoomNow: number;
  factor: number;
  atMs: number;
}
/** The last wheel turn that scrolled, to tell whether a pinch on the trackpad goes on. */
export type LastWheel = Pick<WheelEvent, 'deltaY' | 'timeStamp'>;
/** Where a zoom gesture or wheel turn is on screen. */
export type ZoomPointer = Pick<MouseEvent, 'clientX' | 'clientY'>;
/** A pinch on a trackpad as the browser reports it in a gesture event. */
export interface PinchGestureEvent extends Event, ZoomPointer {
  scale: number;
}
export interface GridZoomGesturesProps {
  gridRef: React.RefObject<HTMLElement | null>;
  overGridRef: React.RefObject<HTMLElement | null>;
  gridZoom: ZoomStore;
  isLeftToPage: boolean;
  zoomTo: (nextZoom: number, pointer: ZoomPointer) => void;
}
export function nextWheelZoom(run: WheelZoomRun | null, { zoomNow, factor, atMs }: WheelZoomTurn): WheelZoomRun {
  let baseRun = run !== null && atMs - run.lastAtMs <= ZOOM_WHEEL_RUN_MS && run.shown === zoomNow ? run : zoomAsked(zoomNow);
  let nextRun = zoomAskedTimes(baseRun, baseRun.asked * factor);
  return {
    ...nextRun,
    shown: zoomShown(nextRun),
    lastAtMs: atMs,
  };
}
export function useGridZoomGestures({ gridRef, overGridRef, gridZoom, isLeftToPage, zoomTo }: GridZoomGesturesProps): void {
  let zoomToEvent = React.useEffectEvent(zoomTo);
  React.useEffect(() => {
    let scroller = gridRef.current?.parentElement;
    let overGrid = overGridRef.current;
    let defaultView = scroller?.ownerDocument.defaultView;
    if (scroller === null || scroller === undefined || overGrid === null) return;
    if (defaultView === null || defaultView === undefined) return;
    let targets = [scroller, overGrid];
    let zoomAtGestureStart = 1;
    let gestureRun = zoomAsked(1);
    let lastGestureAt = Number.NEGATIVE_INFINITY;
    let isWheelZooming = false;
    let wheelRun: WheelZoomRun | null = null;
    let touchPointers = new Set<number>();
    let onWheel = (event: WheelEvent) => {
      if (isLeftToPage && event.ctrlKey) return;
      let isRightAfterGesture = event.timeStamp - lastGestureAt <= GESTURE_WHEEL_GUARD_MS;
      isWheelZooming = isZoomWheel(event, isWheelZooming);
      if (!isRightAfterGesture && !isWheelZooming) return;
      event.preventDefault();
      event.stopPropagation();
      if (isRightAfterGesture) return;
      let deltaUnit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? WHEEL_LINE_PIXELS
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? defaultView.innerHeight
            : 1;
      wheelRun = nextWheelZoom(wheelRun, {
        zoomNow: gridZoom.now(),
        factor: wheelZoomFactor(event.deltaY * deltaUnit),
        atMs: event.timeStamp,
      });
      zoomToEvent(wheelRun.shown, event);
    };
    let onTouchPointer = (event: PointerEvent | TouchEvent) => {
      if ('touches' in event) return void (event.touches.length === 0 && touchPointers.clear());
      if (event.pointerType !== 'touch') return;
      if (event.type === 'pointerup') return void touchPointers.delete(event.pointerId);
      if (event.isPrimary) touchPointers.clear();
      return void touchPointers.add(event.pointerId);
    };
    let onGesture = (event: Event) => {
      if (isLeftToPage && touchPointers.size === 0) return;
      if (touchPointers.size === 0 || event.currentTarget !== overGrid) event.preventDefault();
      if (touchPointers.size > 0) {
        if (isGestureEvent(event) && event.scale > 0) zoomAtGestureStart = gridZoom.now() / event.scale;
        gestureRun = zoomAsked(gridZoom.now());
        return;
      }
      lastGestureAt = event.type === 'gestureend' ? Number.NEGATIVE_INFINITY : event.timeStamp;
      if (event.type === 'gestureend') return;
      if (event.type === 'gesturestart') {
        zoomAtGestureStart = gridZoom.now();
        gestureRun = zoomAsked(zoomAtGestureStart);
      } else if (isGestureEvent(event)) {
        gestureRun = zoomAskedTimes(gestureRun, zoomAtGestureStart * event.scale);
        zoomToEvent(zoomShown(gestureRun), event);
      }
    };
    for (let target of targets)
      target.addEventListener('wheel', onWheel, {
        capture: true,
        passive: false,
      });
    let gestureEvents = ['gesturestart', 'gesturechange', 'gestureend'];
    for (let target of targets)
      for (let eventName of gestureEvents)
        target.addEventListener(eventName, onGesture, {
          passive: false,
        });
    let pointerEvents: readonly ('pointerdown' | 'pointerup' | 'touchend' | 'touchcancel')[] = ['pointerdown', 'pointerup', 'touchend', 'touchcancel'];
    for (let eventName of pointerEvents) defaultView.addEventListener(eventName, onTouchPointer, true);
    // The top and bottom bars sit outside both grid layers. Marks live in a portal on the body.
    const sheet = scroller.closest<HTMLElement>('.sheets-root');
    const stopPinches = sheet && watchCanvasPinches(sheet.ownerDocument.body, sheet, {
      enabled: target => !isLeftToPage && !touchPointers.size && target instanceof Element &&
        !!target.closest('.sheet-formula-row, .sheet-bar, .sheet-annotate-toolbar, [data-sheet-marks]'),
      wheel: onWheel,
      gesture: onGesture,
    });
    return () => {
      stopPinches?.();
      for (let target of targets) {
        target.removeEventListener('wheel', onWheel, true);
        for (let eventName of gestureEvents) target.removeEventListener(eventName, onGesture);
      }
      for (let eventName of pointerEvents) defaultView.removeEventListener(eventName, onTouchPointer, true);
    };
  }, [gridRef, overGridRef, gridZoom, isLeftToPage]);
}

export function keepFocusOrBlur(element: HTMLElement, blur: () => void, waitsForFocus: boolean = IS_APPLE_SYSTEM_FONT): void {
  let ownerDocument = element.ownerDocument;
  if (!waitsForFocus || !ownerDocument.hasFocus()) return blur();
  setTimeout(() => {
    if (ownerDocument.activeElement !== element || !ownerDocument.hasFocus()) blur();
  });
}
export function readZoomLeftToPage(): boolean {
  try {
    return localStorage.getItem('sheets-zoom-left-to-page') === 'true';
  } catch {
    return !1;
  }
}
export function writeZoomLeftToPage(isLeftToPage: boolean): void {
  try {
    localStorage.setItem('sheets-zoom-left-to-page', String(isLeftToPage));
  } catch {}
}
export function runFramesUntilDone(whenMenuGone: () => void, onTab?: () => void): () => void {
  let abort = new AbortController(),
    frameId = 0,
    runFrames = (step: () => boolean) => {
      (cancelAnimationFrame(frameId), (frameId = requestAnimationFrame(() => void (step() || runFrames(step)))));
    },
    stop = () => (cancelAnimationFrame(frameId), abort.abort()),
    framesToFocus = 60;
  runFrames(() => {
    if (--framesToFocus === 0) return (stop(), !0);
    let active = document.activeElement;
    if (active?.matches('[role="menu"]') === !0) active.querySelector<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])')?.focus();
    return active?.closest('[role="menu"]') != null;
  });
  let onKeyDown = (event: KeyboardEvent) => {
    if (!event.isTrusted || event.repeat || ['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return;
    if ((cancelAnimationFrame(frameId), (event.target as Element).closest('[role="menu"]') === null)) return stop();
    if (event.key === 'Tab' && onTab !== void 0) (event.preventDefault(), onTab());
    let isLeaving = event.key === 'Escape' || event.key === 'Tab',
      framesToClose = 60;
    if (isLeaving || event.key === 'Enter' || event.key === ' ')
      runFrames(
        () =>
          --framesToClose === 0 ||
          (document.querySelector('[role="menu"]') === null &&
            (stop(), (isLeaving || document.activeElement === document.body) && whenMenuGone(), !0)),
      );
  };
  window.addEventListener('keydown', onKeyDown, {
    capture: !0,
    signal: abort.signal,
  });
  for (let eventName of ['pointerdown', 'blur'])
    window.addEventListener(eventName, stop, {
      signal: abort.signal,
      capture: eventName !== 'blur',
    });
  return stop;
}
export const wheelZoomFactor = (wheelDelta: number): number => Math.min(1.25, Math.max(0.8, Math.exp(-wheelDelta * 0.01)));
export const isZoomModifier = ({ ctrlKey, metaKey, altKey, shiftKey }: Pick<MouseEvent, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): boolean =>
  (ctrlKey || metaKey) && !altKey && !shiftKey;
export const WHEEL_LINE_PIXELS = 16;
export const GESTURE_WHEEL_GUARD_MS = 1000;
export const ZOOM_WHEEL_RUN_MS = 200;
export const zoomAsked = (askedZoom: number): ZoomAsk => ({
  asked: askedZoom,
  isAway: !isNearFullZoom(askedZoom),
});
export const zoomAskedTimes = ({ isAway }: ZoomAsk, nextZoom: number): ZoomAsk => {
  let clampedZoom = clampZoom(nextZoom);
  return {
    asked: clampedZoom,
    isAway: isAway || !isNearFullZoom(clampedZoom),
  };
};
export const zoomShown = ({ asked, isAway }: ZoomAsk): number => (isAway && isNearFullZoom(asked) ? 1 : asked);

export const isMomentumWheel = (wheelEvent: WheelEvent): boolean => 'momentum' in wheelEvent && wheelEvent.momentum === true;
export const isZoomWheel = (wheelEvent: WheelEvent, wasZooming: boolean): boolean =>
  isZoomModifier(wheelEvent) && (wasZooming || !isMomentumWheel(wheelEvent));
export const isGestureEvent = (gestureEvent: Event): gestureEvent is PinchGestureEvent =>
  'scale' in gestureEvent &&
  typeof gestureEvent.scale === 'number' &&
  'clientX' in gestureEvent &&
  typeof gestureEvent.clientX === 'number' &&
  'clientY' in gestureEvent &&
  typeof gestureEvent.clientY === 'number';
