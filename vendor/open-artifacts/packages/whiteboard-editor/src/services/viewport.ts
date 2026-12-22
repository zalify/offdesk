/**
 * Viewport gestures and camera moves: wheel and trackpad (pan; zoom with
 * ⌘/Ctrl or a pinch, or without a key when "Scroll to zoom" is on), two-finger touch pinch, zoom steps, fitting the board
 * or a selection, and remembering this tab's camera.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { CAMERA_GLIDE_MS, centerOn, fitRect, glideCameraAt, nextZoomStep, panBy, recallCamera, rememberCamera, sameCamera, zoomAround, zoomPercent, type Camera, type Point, type Rect } from '../lib/camera.ts';
import { useCamera, zoomRange } from '../state/camera.ts';
import { setOpenPage, useBoard } from '../state/board.ts';
import { isTouchScreenPen } from '../tools/pen-input.ts';
import { announce } from './announce.ts';
import { penOrPalmDown } from './palm-rejection.ts';
import { watchCanvasPinches, wheelZooms } from '@openartifactsai/editor-kit';
import { pageZooms } from './page-zoom.ts';

/** ⇧ with a mostly vertical wheel pans sideways (a mouse wheel has no horizontal axis). */
export function sidewaysWheel(event: Pick<WheelEvent, 'shiftKey' | 'deltaX' | 'deltaY'>): boolean {
  return event.shiftKey && Math.abs(event.deltaX) < Math.abs(event.deltaY);
}

/** Wheel zoom factor of one wheel delta (pixels), clamped per event. */
export function wheelZoomFactor(deltaY: number): number {
  return Math.min(1.25, Math.max(0.8, Math.exp(-deltaY * 0.01)));
}

/** A wheel stream pauses this long before its next event decides anew, ms. */
const WHEEL_STREAM_GAP_MS = 150;
/** Pointers silent this long no longer count toward a pinch, ms. */
const POINTER_STALE_TIMEOUT_MS = 1500;
/** Wheel events this soon after a Safari pinch event belong to the pinch and do nothing, ms. */
const SAFARI_GESTURE_WHEEL_SUPPRESSION_MS = 1000;
/** A touch silent this long is taken for one whose release never came: it no longer holds Safari's pinch, ms. */
const LOST_TOUCH_MS = 10_000;

/** Safari's pinch events, which carry the pinch's scale (not in the DOM typings). */
type SafariGestureEvent = Event & { scale?: number; clientX?: number; clientY?: number };

/**
 * Safari's trackpad pinch (`gesturestart`, `gesturechange`, `gestureend`): the
 * zoom follows the pinch's scale from where the pinch began. On iPad the same
 * events come with a two-finger touch, which the touch pinch already follows:
 * while fingers are down a change zooms nothing, it only moves the starting
 * zoom along so that the pinch carries on from where the fingers left it.
 */
export function createSafariPinch(): {
  start(time: number, zoom: number): void;
  /** The zoom a change asks for (before the zoom range), or null when it asks for none. */
  change(time: number, scale: number, zoom: number, touching: boolean): number | null;
  end(): void;
  /** Whether a wheel event at `time` comes during the pinch, which it is part of. */
  holdsWheel(time: number): boolean;
} {
  let active = false;
  let last = 0;
  let from = 1;
  return {
    start(time, zoom) {
      active = true;
      last = time;
      from = zoom;
    },
    change(time, scale, zoom, touching) {
      if (!active || !Number.isFinite(scale) || scale <= 0) return null;
      last = time;
      if (touching) {
        from = zoom / scale;
        return null;
      }
      const next = from * scale;
      return next === zoom ? null : next;
    },
    end() {
      active = false;
    },
    holdsWheel(time) {
      return active && time - last <= SAFARI_GESTURE_WHEEL_SUPPRESSION_MS;
    },
  };
}

/**
 * Decides what each wheel event of a stream does. The first event of a
 * stream decides between scrolling a scrollable child natively and moving
 * the view (panning, or zooming when `plainZooms`: "Scroll to zoom");
 * the rest of the stream follows. ⌘/Ctrl (and trackpad pinches, which
 * browsers report with Ctrl) always zoom.
 */
export function createWheelGestureDecision(gapMs = WHEEL_STREAM_GAP_MS): {
  decide(time: number, zoom: boolean, moves: boolean, native: () => boolean, plainZooms?: boolean): 'zoom' | 'pan' | 'native' | 'consume';
} {
  let decided: 'native' | 'pan' | 'zoom' | undefined;
  let last = -Infinity;
  return {
    decide(time, zoom, moves, native, plainZooms = false) {
      if (zoom) {
        decided = undefined;
        last = time;
        return 'zoom';
      }
      if (time - last > gapMs) decided = undefined;
      last = time;
      if (decided === undefined) {
        if (!moves) return 'consume';
        decided = native() ? 'native' : plainZooms ? 'zoom' : 'pan';
      }
      return decided;
    },
  };
}

/** True when the target (or an ancestor up to `root`) scrolls or takes text. */
export function scrollsNatively(target: EventTarget | null, root: Element): boolean {
  let node = target instanceof Element ? target : null;
  while (node && node !== root) {
    const tag = node.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || (node as HTMLElement).isContentEditable) return true;
    const style = getComputedStyle(node);
    const scrollsY = (style.overflowY === 'auto' || style.overflowY === 'scroll') && node.scrollHeight > node.clientHeight;
    const scrollsX = (style.overflowX === 'auto' || style.overflowX === 'scroll') && node.scrollWidth > node.clientWidth;
    if (scrollsY || scrollsX) return true;
    node = node.parentElement;
  }
  return false;
}

/** Sets the camera. */
export function setCamera(camera: Camera): void {
  useCamera.getState().setCamera(camera);
}

/** The glide under way, if any. */
let glide: number | null = null;

/**
 * Moves the camera to `target` over a moment (at once when the viewer
 * prefers less motion), then calls `arrived`. Any other camera move during
 * the glide ends it, and `arrived` is not called.
 */
export function glideCamera(target: Camera, arrived?: () => void): void {
  if (glide !== null) cancelAnimationFrame(glide);
  glide = null;
  const from = useCamera.getState().camera;
  if (sameCamera(from, target)) {
    arrived?.();
    return;
  }
  if (typeof requestAnimationFrame !== 'function' || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)) {
    setCamera(target);
    arrived?.();
    return;
  }
  const start = performance.now();
  let shown = from;
  const step = (now: number): void => {
    if (!sameCamera(useCamera.getState().camera, shown)) {
      glide = null;
      return;
    }
    const t = (now - start) / CAMERA_GLIDE_MS;
    shown = t >= 1 ? target : glideCameraAt(from, target, t);
    setCamera(shown);
    // The store may round what it was given; follow what it shows.
    shown = useCamera.getState().camera;
    glide = t >= 1 ? null : requestAnimationFrame(step);
    if (t >= 1) arrived?.();
  };
  glide = requestAnimationFrame(step);
}

/** Ends the glide under way, leaving the camera where it is. */
export function stopCameraGlide(): void {
  if (glide !== null) cancelAnimationFrame(glide);
  glide = null;
}

/** Said when the person's own move ends a glide under way. */
export const VIEW_STOPPED_MESSAGE = uiText('Your view stopped moving.');

/** How soon after that a zoom said joins it, ms. */
const VIEW_STOPPED_JOINS_MS = 350;
let stoppedAloudAt = -Infinity;

/** Ends the glide under way and, when there was one, says the view stopped (the person moved it themselves). */
export function stopCameraGlideAloud(): void {
  if (glide === null) return;
  stopCameraGlide();
  stoppedAloudAt = performance.now();
  announce(VIEW_STOPPED_MESSAGE);
}

/** Says the zoom the view shows now; right after the view stopped, both in one. */
export function announceZoom(): void {
  const percent = zoomPercent(useCamera.getState().camera.zoom);
  const joined = performance.now() - stoppedAloudAt < VIEW_STOPPED_JOINS_MS;
  if (joined) stoppedAloudAt = performance.now();
  announce(joined ? uiFormat`${VIEW_STOPPED_MESSAGE} Zoom ${percent}` : uiFormat`Zoom ${percent}`);
}

/** Whether a glide is under way. */
export function cameraGliding(): boolean {
  return glide !== null;
}

/** Zooms around a screen point (default: the viewport center). */
export function zoomTo(zoom: number, anchor?: Point): void {
  const state = useCamera.getState();
  const { min, max } = zoomRange();
  const clamped = Math.min(max, Math.max(min, zoom));
  setCamera(zoomAround(state.camera, clamped, anchor ?? { x: state.width / 2, y: state.height / 2 }));
}

/** Zooms one step in or out around the viewport center. */
export function zoomStep(direction: 1 | -1): void {
  const state = useCamera.getState();
  const { min, max } = zoomRange();
  zoomTo(nextZoomStep(state.camera.zoom, direction, min, max));
}

/**
 * Shows a board rectangle, fitted (never past 100%); `bottomRoom` keeps that
 * many more screen pixels free below it, and `glide` moves there over a
 * moment instead of at once.
 */
export function fitTo(rect: Rect | null, options: { maxZoom?: number; bottomRoom?: number; glide?: boolean } = {}): void {
  const state = useCamera.getState();
  if (!rect) {
    setCamera(centerOn({ x: 0, y: 0 }, 1, state.width, state.height));
    return;
  }
  const { min } = zoomRange();
  const insets = options.bottomRoom ? { ...state.insets, bottom: state.insets.bottom + options.bottomRoom } : state.insets;
  const target = fitRect(rect, state.width, state.height, { insets, minZoom: min, ...(options.maxZoom !== undefined ? { maxZoom: options.maxZoom } : {}) });
  if (options.glide) glideCamera(target);
  else setCamera(target);
}

/** Centers a board point at the current zoom. */
export function panToPoint(point: Point): void {
  const state = useCamera.getState();
  setCamera(centerOn(point, state.camera.zoom, state.width, state.height));
}

/** Restore the view on the first snapshot. A deleted page's camera cannot frame its replacement. */
export function restoreCamera(key: string): boolean {
  const saved = recallCamera(key);
  if (!saved) return false;
  if (saved.page !== undefined) {
    setOpenPage(saved.page);
    if (useBoard.getState().page !== saved.page) return false;
  }
  setCamera(saved.camera);
  return true;
}

/** Remembers the camera on every change (debounced); returns a stop function. */
export function keepCameraRemembered(key: string): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = (): void => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    rememberCamera(key, useCamera.getState().camera, useBoard.getState().page);
  };
  const schedule = (): void => {
    clearTimeout(timer);
    timer = setTimeout(flush, 250);
  };
  const unsubscribe = useCamera.subscribe((state, previous) => {
    if (state.camera !== previous.camera) schedule();
  });
  const stopPage = useBoard.subscribe((state, previous) => {
    if (state.page !== previous.page) schedule();
  });
  window.addEventListener('pagehide', flush);
  window.addEventListener('beforeunload', flush);
  return () => {
    flush();
    window.removeEventListener('pagehide', flush);
    window.removeEventListener('beforeunload', flush);
    unsubscribe();
    stopPage();
  };
}

/** What {@link attachViewportGestures} needs. */
export interface ViewportGestureOptions {
  element: HTMLElement;
  /** Called when a two-finger gesture starts (cancel any one-finger gesture in progress). */
  onGestureStart?(): void;
  onGestureEnd?(): void;
}

/**
 * Wires wheel, trackpad and two-finger touch gestures to the camera.
 * One-finger and mouse presses are left to the board's own pointer handling.
 * Returns a detach function.
 */
export function attachViewportGestures(options: ViewportGestureOptions): () => void {
  const { element } = options;
  const wheel = createWheelGestureDecision();
  const local = (clientX: number, clientY: number): Point => {
    const bounds = element.getBoundingClientRect();
    return { x: clientX - bounds.left, y: clientY - bounds.top };
  };

  const safari = createSafariPinch();

  const onWheel = (event: WheelEvent): void => {
    if (safari.holdsWheel(event.timeStamp)) {
      event.preventDefault();
      return;
    }
    const decision = wheel.decide(event.timeStamp, event.ctrlKey || event.metaKey, event.deltaX !== 0 || event.deltaY !== 0, () => scrollsNatively(event.target, element), wheelZooms());
    if (decision === 'native') return;
    event.preventDefault();
    if (decision === 'consume') return;
    const lineY = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1;
    const lineX = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerWidth : 1;
    const state = useCamera.getState();
    if (decision === 'zoom') {
      const { min, max } = zoomRange();
      const zoom = Math.min(max, Math.max(min, state.camera.zoom * wheelZoomFactor(event.deltaY * lineY)));
      setCamera(zoomAround(state.camera, zoom, local(event.clientX, event.clientY)));
    } else if (sidewaysWheel(event)) {
      setCamera(panBy(state.camera, -event.deltaY * lineY, 0));
    } else {
      setCamera(panBy(state.camera, -event.deltaX * lineX, -event.deltaY * lineY));
    }
  };

  // Two-finger touch: pinch zoom and pan together.
  const touches = new Map<number, { x: number; y: number; at: number }>();
  let pinch: { distance: number; center: Point; camera: Camera } | null = null;
  const activeTouches = (now: number): [Point, Point] | null => {
    const fresh = [...touches.values()].filter((touch) => now - touch.at <= POINTER_STALE_TIMEOUT_MS);
    return fresh.length >= 2 ? [fresh[0]!, fresh[1]!] : null;
  };
  const startPinch = (now: number): void => {
    if (penOrPalmDown()) return;
    const pair = activeTouches(now);
    if (!pair) return;
    const [a, b] = pair;
    pinch = { distance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)), center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, camera: useCamera.getState().camera };
    element.dataset.wbPinching = '';
    options.onGestureStart?.();
  };
  const endPinch = (): void => {
    if (!pinch) return;
    pinch = null;
    delete element.dataset.wbPinching;
    options.onGestureEnd?.();
  };
  const onPointerDown = (event: PointerEvent): void => {
    // A stylus going down takes over from the fingers.
    if (isTouchScreenPen(event)) {
      touches.clear();
      endPinch();
      return;
    }
    if (event.pointerType !== 'touch') return;
    const point = local(event.clientX, event.clientY);
    touches.set(event.pointerId, { ...point, at: event.timeStamp });
    if (touches.size === 2) startPinch(event.timeStamp);
  };
  const onPointerMove = (event: PointerEvent): void => {
    if (event.pointerType !== 'touch' || !touches.has(event.pointerId)) return;
    touches.set(event.pointerId, { ...local(event.clientX, event.clientY), at: event.timeStamp });
    if (!pinch) return;
    const pair = activeTouches(event.timeStamp);
    if (!pair) return;
    const [a, b] = pair;
    const distance = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
    const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const { min, max } = zoomRange();
    const zoom = Math.min(max, Math.max(min, pinch.camera.zoom * (distance / pinch.distance)));
    const zoomed = zoomAround(pinch.camera, zoom, pinch.center);
    setCamera(panBy(zoomed, center.x - pinch.center.x, center.y - pinch.center.y));
  };
  const onPointerEnd = (event: PointerEvent): void => {
    if (event.pointerType !== 'touch') return;
    touches.delete(event.pointerId);
    if (touches.size < 2) endPinch();
  };
  // Safari's pinch events: a trackpad pinch in Safari comes only as these (other
  // browsers send Ctrl+wheel, above); on iPad they come along with the touch pinch.
  const touching = (now: number): boolean => pinch !== null || [...touches.values()].some((touch) => now - touch.at <= LOST_TOUCH_MS);
  const onGestureStart = (event: Event): void => {
    event.preventDefault();
    safari.start(event.timeStamp, useCamera.getState().camera.zoom);
    // A pinch is a zoom: the wheel stream after it decides anew.
    wheel.decide(event.timeStamp, true, true, () => false);
  };
  const onGestureChange = (event: Event): void => {
    event.preventDefault();
    const { scale = 0, clientX = 0, clientY = 0 } = event as SafariGestureEvent;
    const state = useCamera.getState();
    const next = safari.change(event.timeStamp, scale, state.camera.zoom, touching(event.timeStamp));
    if (next === null) return;
    const { min, max } = zoomRange();
    const zoom = Math.min(max, Math.max(min, next));
    if (zoom === state.camera.zoom) return;
    setCamera(zoomAround(state.camera, zoom, local(clientX, clientY)));
  };
  const onGestureEnd = (event: Event): void => {
    event.preventDefault();
    safari.end();
  };

  element.addEventListener('wheel', onWheel, { passive: false });
  element.addEventListener('pointerdown', onPointerDown, { capture: true });
  window.addEventListener('pointermove', onPointerMove, { capture: true });
  window.addEventListener('pointerup', onPointerEnd, { capture: true });
  window.addEventListener('pointercancel', onPointerEnd, { capture: true });
  element.addEventListener('gesturestart', onGestureStart, { passive: false });
  element.addEventListener('gesturechange', onGestureChange, { passive: false });
  element.addEventListener('gestureend', onGestureEnd, { passive: false });
  const area = element.closest<HTMLElement>('.wb-root');
  const stopPinches = area && watchCanvasPinches(area, element, {
    enabled: target => !pageZooms() && target instanceof Element && !!target.closest('[data-wb-chrome]'),
    wheel: onWheel,
    gesture(event) {
      if (event.type === 'gesturestart') onGestureStart(event);
      else if (event.type === 'gesturechange') onGestureChange(event);
      else onGestureEnd(event);
    },
  });
  return () => {
    stopPinches?.();
    element.removeEventListener('wheel', onWheel);
    element.removeEventListener('pointerdown', onPointerDown, { capture: true });
    window.removeEventListener('pointermove', onPointerMove, { capture: true });
    window.removeEventListener('pointerup', onPointerEnd, { capture: true });
    window.removeEventListener('pointercancel', onPointerEnd, { capture: true });
    element.removeEventListener('gesturestart', onGestureStart);
    element.removeEventListener('gesturechange', onGestureChange);
    element.removeEventListener('gestureend', onGestureEnd);
  };
}

/** True while a two-finger gesture runs on the viewport element. */
export function isPinching(element: HTMLElement | null): boolean {
  return element?.dataset.wbPinching !== undefined;
}
