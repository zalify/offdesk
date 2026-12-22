import { redispatchKeyToFocused } from '../app/sheet-page-values.ts';
/** A key pressed while the keyboard waits to be handed to an element. */
export interface KeyPressToHandOff {
  key: string;
  /** The key was pressed inside the element that waits for the keyboard. */
  isAimedWithin: boolean;
  isTakenAlready: boolean;
}
/** What a key does to a keyboard hand-off: nothing, shut it, or bring the keyboard and type the key there. */
export type KeyHandoffAction = 'nothing' | 'shuts' | 'bringsKeyboard';
/** How keys pressed elsewhere are handed to an element that waits for the keyboard. */
export interface KeysToHandOff {
  /** Whether the target is inside the element, where keys need no hand-off. */
  holds: (target: EventTarget | null) => boolean;
  /** Whether a key is handed off at all; left out, every key is. */
  takes?: (event: KeyboardEvent) => boolean;
  shut: () => void;
  /** Gives the element the keyboard, and says whether it took it. */
  takeKeyboard: () => boolean;
}
export function keyHandoffAction(keyPress: KeyPressToHandOff): KeyHandoffAction | null {
  if (keyPress.isAimedWithin || isModifierKeyName(keyPress.key)) return null;
  if (keyPress.isTakenAlready) return 'nothing';
  return keyPress.key === 'Escape' ? 'shuts' : 'bringsKeyboard';
}
/** Hands keys pressed anywhere in the document to an element until the caret goes into it; the key that brings the keyboard is typed there again. */
export function listenForKeysToHandOff(target: Document, keysToHandOff: KeysToHandOff): () => void {
  function stopListening() {
    (target.removeEventListener('keydown', onKeyDown, !0), target.removeEventListener('focusin', onFocusIn, !0));
  }
  function onFocusIn(event: FocusEvent) {
    if (keysToHandOff.holds(event.target)) stopListening();
  }
  function onKeyDown(event: KeyboardEvent) {
    if (keysToHandOff.takes?.(event) === !1) return;
    let action = keyHandoffAction({
      key: event.key,
      isAimedWithin: keysToHandOff.holds(event.target),
      isTakenAlready: event.defaultPrevented,
    });
    if (action === null) return;
    if ((event.stopPropagation(), action === 'nothing')) return;
    if (action === 'shuts') return (event.preventDefault(), stopListening(), keysToHandOff.shut());
    if (!keysToHandOff.takeKeyboard()) return event.preventDefault();
    return redispatchKeyToFocused(event, target);
  }
  return (target.addEventListener('keydown', onKeyDown, !0), target.addEventListener('focusin', onFocusIn, !0), stopListening);
}
export function createOpeningEdgeDetector(): (isOpen: boolean, isOpenElsewhere: boolean) => boolean {
  let wasOpenBefore = false;
  return (isOpen: boolean, isOpenElsewhere: boolean): boolean => {
    let isOpeningEdge = isOpen && !wasOpenBefore;
    wasOpenBefore = isOpen || isOpenElsewhere;
    return isOpeningEdge;
  };
}
export const isModifierKeyName = (key: string): boolean => typeof key === 'string' && /^(Shift|Control|Alt|Meta)$/.test(key);
export const AWAITS_KEYBOARD_ATTRIBUTE = 'data-awaits-keyboard';
export const KEYBOARD_HANDOFF_DELAY_MS = 100;
export const KEYBOARD_HANDOFF_EVENTS: readonly ('keydown' | 'pointerdown')[] = ['keydown', 'pointerdown'];

/** Key events sent again by the page for a key a person pressed, so they count as pressed by the person. */
export const HANDED_OVER_KEY_EVENTS = new WeakSet<KeyboardEvent>();

/** A copy of a key press to send again to where the caret went, marked as handed over. */
export const copyKeyEventForHandOver = (event: KeyboardEvent): KeyboardEvent => {
  let copy = new KeyboardEvent(
    'keydown',
    Object.assign(event, {
      modifierAltGraph: event.getModifierState('AltGraph'),
    }),
  );
  return (HANDED_OVER_KEY_EVENTS.add(copy), copy);
};
