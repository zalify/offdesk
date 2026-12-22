/**
 * With an on-screen keyboard up, the popup or the side panel holding the field being typed in moves up clear of it,
 * and is made no taller than the room left, so the field stays in sight. Dialogs keep themselves in view already.
 */

import { MODAL_DIALOG } from '../layers/press-away.ts';
import { keyboardCover } from './sheet.ts';

/** A popup (a popover or a menu) whose box moves up. */
export const LIFTED_POPUP = `[role="dialog"]:not(${MODAL_DIALOG}), [role="menu"]`;
/** The side panel beside the film (as a sheet it rides on the keyboard already). */
export const LIFTED_PANEL = '[data-video-panel]:not([data-video-panel-sheet])';
/** Left between the lifted box and the keyboard, and the least height it is made, in px. */
export const LIFT_GAP_PX = 8;
export const LIFT_LEAST_PX = 96;

const TEXT_TYPES = /^(?:text|search|email|url|tel|password|number|)$/;

/** Whether typing in the element brings up an on-screen keyboard. */
export function takesTyping(element: Element | null): element is HTMLElement {
  if (!(element instanceof HTMLElement)) return false;
  if (element.isContentEditable) return true;
  if (element instanceof HTMLTextAreaElement) return !element.readOnly;
  return element instanceof HTMLInputElement && TEXT_TYPES.test(element.type) && !element.readOnly;
}

/** How far up the box moves (px) for its bottom, as it is now moved `by`, to clear `floor`. */
export const liftBy = (bottom: number, by: number, floor: number): number => Math.max(0, Math.round(bottom + by - floor));

/** How tall the box may be: down from where it rests (a panel) or from the top of what shows (a popup) to the floor. */
export const liftRoom = (floor: number, from: number): number => Math.max(LIFT_LEAST_PX, Math.round(floor - from));

interface Lift {
  box: HTMLElement;
  scroller: HTMLElement;
  top: number;
  by: number;
  room: number;
  stop: () => void;
}

/** Watches the keyboard and the focus in `view`, lifting as above; the returned function stops it. */
export function watchKeyboardLift(view: Window = window): () => void {
  const viewport = view.visualViewport;
  if (viewport === null) return () => undefined;
  let lift: Lift | null = null;
  const drop = (): void => {
    if (lift === null) return;
    lift.stop();
    lift.box.style.removeProperty('translate');
    lift.scroller.style.removeProperty('max-height');
    lift.scroller.style.removeProperty('overflow-y');
    lift.box.removeAttribute('data-video-lifted');
    lift = null;
  };
  const measure = (focusMoved = false): void => {
    if (lift === null) return;
    if (!lift.box.isConnected) return drop();
    const cover = keyboardCover(viewport, view.innerHeight);
    const panel = lift.box === lift.scroller;
    const floor = view.innerHeight - cover - (panel ? 0 : LIFT_GAP_PX);
    const room = liftRoom(floor, panel ? lift.top : viewport.offsetTop + LIFT_GAP_PX);
    lift.scroller.style.maxHeight = `${room}px`;
    lift.scroller.style.overflowY = 'auto';
    const by = liftBy(lift.box.getBoundingClientRect().bottom, lift.by, floor);
    if (by !== lift.by) {
      lift.by = by;
      lift.box.style.translate = `0 ${-by}px`;
    }
    const active = view.document.activeElement;
    if ((focusMoved || room < lift.room) && active !== null && lift.scroller.contains(active)) active.scrollIntoView({ block: 'nearest' });
    lift.room = room;
  };
  const update = (focusMoved = false): void => {
    if (keyboardCover(viewport, view.innerHeight) === 0) return drop();
    const active = view.document.activeElement;
    const holder = takesTyping(active) ? active.closest<HTMLElement>(`${LIFTED_POPUP}, ${LIFTED_PANEL}`) : null;
    if (holder === null) {
      if (takesTyping(active)) drop();
      return measure();
    }
    const box = holder.matches(LIFTED_PANEL) ? holder : (holder.parentElement ?? holder);
    if (lift?.box !== box) {
      drop();
      const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(() => measure()) : null;
      sizes?.observe(holder);
      box.setAttribute('data-video-lifted', holder === box ? 'panel' : 'popup');
      lift = { box, scroller: holder, top: box.getBoundingClientRect().top, by: 0, room: Infinity, stop: () => sizes?.disconnect() };
    }
    measure(focusMoved);
  };
  const onViewport = (): void => update();
  const onFocus = (): void => update(true);
  viewport.addEventListener('resize', onViewport);
  viewport.addEventListener('scroll', onViewport);
  view.addEventListener('focusin', onFocus);
  return () => {
    viewport.removeEventListener('resize', onViewport);
    viewport.removeEventListener('scroll', onViewport);
    view.removeEventListener('focusin', onFocus);
    drop();
  };
}
