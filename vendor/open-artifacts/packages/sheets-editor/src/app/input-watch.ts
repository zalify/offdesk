import { MODIFIER_KEYS } from '../state/escape.ts';
/** Hears whether, and how, the person has used keys, pointer or wheel in the page. */
export interface PersonInputWatch {
  hasAnyCome(): boolean;
  /** Whether no key, press or wheel has come for a while. */
  isAtRest(): boolean;
  notePointerPressedLast(isPointer: boolean): void;
  wasPointerPressedLast(): boolean;
}
export function watchInputOfPerson(win: Window, now: () => number): PersonInputWatch {
  let hasInputCome = !1,
    lastInputAt = -1 / 0,
    lastWheelAt = -1 / 0,
    wasPointerPressedLast = !1,
    onInput = (event: Event) => {
      if (((hasInputCome = !0), MODIFIER_KEYS.has(String(Reflect.get(event, 'key'))))) return;
      lastInputAt = Math.max(lastInputAt, Math.min(event.timeStamp, now()));
    };
  for (let eventType of PERSON_INPUT_EVENTS) win.addEventListener(eventType, onInput, !0);
  return (
    win.addEventListener('wheel', () => void (lastWheelAt = now()), {
      capture: !0,
      passive: !0,
    }),
    {
      hasAnyCome: () => hasInputCome || win.navigator.userActivation?.hasBeenActive !== !1,
      isAtRest: () => now() - Math.max(lastInputAt, lastWheelAt) >= INPUT_REST_MS,
      notePointerPressedLast: (isPointer) => void (wasPointerPressedLast = isPointer),
      wasPointerPressedLast: () => wasPointerPressedLast,
    }
  );
}
export const PERSON_INPUT_EVENTS = ['keydown', 'pointerdown', 'mousedown'];
export const INPUT_REST_MS = 1000;
