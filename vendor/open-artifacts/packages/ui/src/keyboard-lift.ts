/**
 * Keeps a popup above an on-screen keyboard while a field in it is being
 * typed in: the popup (a popover or a menu placed next to its anchor, or a
 * panel docked over the page that carries {@link KEYBOARD_LIFT_ATTRIBUTE})
 * moves up until it ends just above the keyboard, holds to the height left
 * there, and the field is scrolled back into view as that room shrinks.
 * Dialogs in the middle of the window make room their own way
 * (`dialog-room.ts`).
 */
import { DIALOG_EDGE_PX, TYPING_FIELD, measureKeyboardRoom, type KeyboardRoom } from './dialog-room.ts';

/** A lifted popup is never held shorter than this, pixels. */
export const LIFT_ROOM_MIN_PX = 96;
/** Marks the box a popup is lifted by (its positioner, or a docked panel itself). */
const LIFTED = 'data-ui-lifted';
/** Marks a panel docked over the page that a keyboard lifts like a popup. */
export const KEYBOARD_LIFT_ATTRIBUTE = 'data-ui-keyboard-lift';

/** How a popup sits over a keyboard: how far up it moves and how tall it may be, pixels. */
export interface PopupLift {
  lift: number;
  room: number;
}

/**
 * The lift of a popup whose bottom edge, where it would be without a lift,
 * is `restingBottom`: up far enough to end {@link DIALOG_EDGE_PX} above what
 * the keyboard leaves visible, and no taller than that visible part (less
 * the same edge above and below), {@link LIFT_ROOM_MIN_PX} at the least.
 */
export function popupLift(room: KeyboardRoom, restingBottom: number): PopupLift {
  const floor = room.offset + room.visible - DIALOG_EDGE_PX;
  return {
    lift: Math.max(0, Math.round(restingBottom - floor)),
    room: Math.max(LIFT_ROOM_MIN_PX, Math.round(room.visible - 2 * DIALOG_EDGE_PX)),
  };
}

/** The popup a focused field is in and the box that moves it: a docked panel moves itself, a popup its positioner. */
function liftablePopupOf(field: Element): { popup: HTMLElement; box: HTMLElement } | null {
  const panel = field.closest<HTMLElement>(`[${KEYBOARD_LIFT_ATTRIBUTE}]`);
  if (panel !== null) return { popup: panel, box: panel };
  const popup = field.closest<HTMLElement>('[role="dialog"], [role="menu"]');
  const box = popup?.parentElement;
  return popup && box?.hasAttribute('data-side') ? { popup, box } : null;
}

/** Watches a page's focus and visual viewport and lifts popups as the module note says; returns a function that stops. */
export function watchKeyboardLift(doc: Document): () => void {
  const view = doc.defaultView;
  const viewport = view?.visualViewport;
  if (!view || !viewport) return () => undefined;
  let lifted: { popup: HTMLElement; box: HTMLElement; lift: number; room: number; stop(): void } | null = null;

  const drop = (): void => {
    if (lifted === null) return;
    lifted.stop();
    lifted.box.style.removeProperty('translate');
    lifted.box.removeAttribute(LIFTED);
    lifted.popup.style.removeProperty('max-height');
    lifted.popup.style.removeProperty('overflow-y');
    lifted = null;
  };

  const place = (scrollField: boolean): void => {
    if (lifted === null) return;
    const room = measureKeyboardRoom(view);
    if (!lifted.box.isConnected || room === null) return drop();
    const fit = popupLift(room, 0).room;
    lifted.popup.style.setProperty('max-height', `${fit}px`);
    lifted.popup.style.setProperty('overflow-y', 'auto');
    const { lift } = popupLift(room, lifted.box.getBoundingClientRect().bottom + lifted.lift);
    if (lift !== lifted.lift) {
      lifted.lift = lift;
      lifted.box.style.setProperty('translate', `0 ${-lift}px`);
    }
    const focused = doc.activeElement;
    if ((scrollField || fit < lifted.room) && focused instanceof HTMLElement && lifted.popup.contains(focused)) focused.scrollIntoView({ block: 'nearest' });
    lifted.room = fit;
  };

  const update = (scrollField: boolean): void => {
    const focused = doc.activeElement;
    const found = measureKeyboardRoom(view) !== null && focused !== null && focused.matches(TYPING_FIELD) ? liftablePopupOf(focused) : null;
    if (found === null) return drop();
    const { popup, box } = found;
    if (lifted?.popup !== popup) {
      drop();
      const resized = new ResizeObserver(() => place(false));
      resized.observe(popup);
      box.setAttribute(LIFTED, '');
      lifted = { popup, box, lift: 0, room: Infinity, stop: () => resized.disconnect() };
    }
    place(scrollField);
  };

  const onFocusIn = (): void => update(true);
  const onChange = (): void => update(false);
  doc.addEventListener('focusin', onFocusIn);
  view.addEventListener('blur', onChange);
  viewport.addEventListener('resize', onChange);
  viewport.addEventListener('scroll', onChange);
  return () => {
    doc.removeEventListener('focusin', onFocusIn);
    view.removeEventListener('blur', onChange);
    viewport.removeEventListener('resize', onChange);
    viewport.removeEventListener('scroll', onChange);
    drop();
  };
}
