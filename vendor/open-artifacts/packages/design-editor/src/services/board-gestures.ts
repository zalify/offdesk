/** Gestures over a playing artboard and over the backdrop around a full-window preview. */
import { spacePressesTarget } from '@openartifactsai/canvas-engine';
import { isTextField } from '@openartifactsai/editor-kit';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { controlTakesKey, DIALOG_SELECTOR } from '../lib/dialog-keys.ts';
import { spacePanAfter, type HeldKeyEvent } from '../lib/held-keys.ts';
import { scrollsToward } from '../lib/swipe.ts';
import { useView } from '../state/view.ts';
import { frameTouched } from './follow.ts';

export interface BoardGestures {
  /** Anchors are client coordinates in the editor window, even for a scaled frame. */
  wheel(event: WheelEvent, x: number, y: number): void;
  gesture(phase: 'start' | 'change' | 'end', scale: number, x: number, y: number): void;
  /** How far the pointer moved on screen. */
  pan(dx: number, dy: number): void;
}

/** A list, a sideways scroller or the page itself can take the wheel in this direction. */
function canScroll(doc: Document, event: WheelEvent): boolean {
  const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY) || (event.shiftKey && !event.deltaX);
  const delta = horizontal ? event.deltaX || event.deltaY : event.deltaY;
  const axis = horizontal ? 'overflowX' : 'overflowY';
  for (const node of event.composedPath()) {
    // Elements from another window have their own constructors.
    const el = node as Element;
    if (el.nodeType !== 1) continue;
    const style = getComputedStyle(el);
    if (el === doc.scrollingElement) {
      // With overflow visible on the root, the body's overflow applies to the viewport.
      const overflow = style[axis] === 'visible' && doc.body ? getComputedStyle(doc.body)[axis] : style[axis];
      if (overflow === 'hidden' || overflow === 'clip') continue;
    } else if (style[axis] !== 'auto' && style[axis] !== 'scroll') continue;
    if (horizontal) {
      if (scrollsToward(el, delta > 0 ? 1 : -1, style.direction === 'rtl')) return true;
    } else if (delta > 0 ? el.scrollHeight - el.clientHeight - el.scrollTop > 0.5 : el.scrollTop > 0.5) return true;
  }
  return false;
}

function keepsSpace(target: EventTarget | null): boolean {
  return isTextField(target) || spacePressesTarget(target) || controlTakesKey(' ', target)
    || Boolean((target as Element | null)?.closest?.(`dialog, ${DIALOG_SELECTOR}, [role="slider"], [role="textbox"]`));
}

export function watchBoardGestures(root: HTMLIFrameElement | HTMLElement, gestures: BoardGestures): () => void {
  const frame = root instanceof HTMLIFrameElement ? root : null;
  const doc = frame ? frame.contentDocument : root.ownerDocument;
  const win = doc?.defaultView;
  if (!doc || !win) return () => {};
  const controller = new AbortController();
  const { signal } = controller;
  const capture = { signal, capture: true, passive: false };
  // Only bare backdrop. The preview's notices and controls receive their own events.
  const here = (event: Event): boolean => Boolean(frame) || event.target === root;
  const point = (event: { clientX: number; clientY: number }): [number, number] => {
    if (!frame) return [event.clientX, event.clientY];
    const box = frame.getBoundingClientRect();
    return [box.left + event.clientX * box.width / (frame.offsetWidth || 1), box.top + event.clientY * box.height / (frame.offsetHeight || 1)];
  };

  let pinchAt = -Infinity;
  const pinch = (event: Event): void => {
    const phase = event.type === 'gesturestart' ? 'start' : event.type === 'gesturechange' ? 'change' : 'end';
    if (phase === 'start' ? !here(event) : pinchAt === -Infinity) return;
    event.preventDefault();
    pinchAt = phase === 'end' ? -Infinity : event.timeStamp;
    if (frame && phase === 'start') frameTouched();
    const { scale, clientX, clientY } = event as Event & { scale?: number; clientX?: number; clientY?: number };
    gestures.gesture(phase, scale ?? 1, ...point({ clientX: clientX ?? 0, clientY: clientY ?? 0 }));
  };
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) win.addEventListener(type, pinch, capture);

  // Let the prototype handle ordinary scrolling first. Once it takes a scroll,
  // keep the rest of that burst inside, even after a list reaches its edge.
  let pageScroll = false;
  let lastWheel = -Infinity;
  const wheel = (event: WheelEvent): void => {
    if (!here(event)) return;
    // Safari also sends wheels during a pinch, including over scrollable lists.
    if (event.timeStamp - pinchAt <= 1000) {
      event.preventDefault();
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      event.stopPropagation();
      lastWheel = -Infinity;
    } else if (frame) {
      if (!event.deltaX && !event.deltaY) return;
      if (event.timeStamp - lastWheel > 200) pageScroll = false;
      lastWheel = event.timeStamp;
      pageScroll ||= event.defaultPrevented || canScroll(doc, event);
      if (pageScroll) return;
    }
    event.preventDefault();
    if (frame) frameTouched();
    gestures.wheel(event, ...point(event));
  };
  win.addEventListener('wheel', (e) => { if (e.ctrlKey || e.metaKey) wheel(e); }, capture);
  win.addEventListener('wheel', (e) => { if (!e.ctrlKey && !e.metaKey) wheel(e); }, { signal, passive: false });

  // Space can go down in one window and the drag begin in the other.
  let held = false;
  const key = (event: KeyboardEvent): void => {
    if (event.key === ' ' && event.type === 'keydown') {
      if (event.defaultPrevented || isComposingKey(event) || keepsSpace(event.composedPath()[0])) return;
    } else if (!held) return;
    held = spacePanAfter(held, event as KeyboardEvent & HeldKeyEvent);
    if (held && event.key === ' ') event.preventDefault();
    useView.getState().setSpacePan(held);
  };
  if (frame) {
    win.addEventListener('keydown', key, { signal });
    win.addEventListener('keyup', key, capture);
  }

  const surface = frame ? doc.documentElement : root;
  let drag: { id: number; mask: number; x: number; y: number; cursor: string } | null = null;
  let skipClick = -1;
  const release = (): void => {
    if (!drag) return;
    const { id, cursor } = drag;
    drag = null;
    surface.style.cursor = cursor;
    if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
  };
  win.addEventListener('pointerdown', (e) => {
    if (drag) return;
    skipClick = -1;
    if (!here(e) || e.pointerType === 'touch' || isTextField(e.target)) return;
    const focus = root.ownerDocument.activeElement;
    const space = e.button === 0 && useView.getState().spacePan && !keepsSpace(focus === frame ? doc.activeElement : focus);
    if (e.button !== 1 && !space) return;
    e.preventDefault();
    e.stopPropagation();
    if (frame) frameTouched();
    skipClick = e.button;
    drag = { id: e.pointerId, mask: e.button === 1 ? 4 : 1, x: e.screenX, y: e.screenY, cursor: surface.style.cursor };
    surface.style.cursor = 'grabbing';
    try {
      surface.setPointerCapture(e.pointerId);
    } catch {
      // The pointer has already gone away.
      release();
    }
  }, capture);
  win.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    if (!(e.buttons & drag.mask)) return release();
    e.stopPropagation();
    // The frame moves under the pointer, so client deltas would feed that movement back into the pan.
    const dx = e.screenX - drag.x;
    const dy = e.screenY - drag.y;
    drag.x = e.screenX;
    drag.y = e.screenY;
    if (dx || dy) gestures.pan(dx, dy);
  }, capture);
  const end = (e: PointerEvent): void => {
    if (drag?.id !== e.pointerId) return;
    e.stopPropagation();
    release();
  };
  win.addEventListener('pointerup', end, capture);
  win.addEventListener('pointercancel', end, capture);
  win.addEventListener('lostpointercapture', end, capture);
  // Cancelling pointerdown alone doesn't cancel a button or link click after the drag.
  const click = (e: MouseEvent): void => {
    if (e.button !== skipClick || !e.detail) return;
    skipClick = -1;
    e.preventDefault();
    e.stopPropagation();
  };
  win.addEventListener('click', click, capture);
  win.addEventListener('auxclick', click, capture);
  const reset = (): void => {
    release();
    skipClick = -1;
    if (held) useView.getState().setSpacePan(false);
    held = false;
    if (pinchAt !== -Infinity) gestures.gesture('end', 1, 0, 0);
    pinchAt = lastWheel = -Infinity;
  };
  win.addEventListener('blur', reset, { signal });
  return () => { controller.abort(); reset(); };
}
