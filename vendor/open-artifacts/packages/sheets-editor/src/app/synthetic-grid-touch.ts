/** Whether a touch pointer has no size: on iOS in a frame, the copy of a touch the browser sends again after the real one. */
export const zeroSizedTouchPointer = ({ pointerType, width, height }: Pick<PointerEvent, 'pointerType' | 'width' | 'height'>): boolean =>
  pointerType === 'touch' && width === 0 && height === 0;
const eventTouchesSheetGrid = (event: Event): boolean =>
  event.composedPath().some((target) => target instanceof Element && target.classList.contains('sheet-grid'));
const isEditableTouchTarget = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');
const SHEET_TOUCH_CAPTURE: AddEventListenerOptions = { capture: true, passive: true };
const POINTER_EVENTS_OF_TOUCH = ['pointermove', 'pointerup', 'pointercancel', 'gotpointercapture', 'lostpointercapture'] as const;
const TOUCH_EVENTS = ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const;
/** Keeps the grid from the zero-sized copies of touches, and the pointer and touch events that follow them, under `stage`. */
export function muteSyntheticGridTouch(stage: HTMLElement): void {
  let mutedPointer: number | null = null;
  stage.addEventListener(
    'pointerdown',
    (event) => {
      if (zeroSizedTouchPointer(event) && eventTouchesSheetGrid(event) && !isEditableTouchTarget(event.target)) {
        mutedPointer = event.pointerId;
        event.stopImmediatePropagation();
      } else if (event.pointerId === mutedPointer) mutedPointer = null;
    },
    SHEET_TOUCH_CAPTURE,
  );
  for (let type of POINTER_EVENTS_OF_TOUCH)
    stage.addEventListener(
      type,
      (event) => {
        let isOfTouch = event.pointerType === 'touch' || type.endsWith('capture');
        if (event.pointerId === mutedPointer && isOfTouch) event.stopImmediatePropagation();
      },
      SHEET_TOUCH_CAPTURE,
    );
  for (let type of TOUCH_EVENTS)
    stage.addEventListener(
      type,
      (event) => {
        let [touch, ...more] = event.changedTouches;
        if (touch?.identifier !== mutedPointer || more.length > 0) return;
        if (type === 'touchend' || type === 'touchcancel') mutedPointer = null;
        event.stopImmediatePropagation();
      },
      SHEET_TOUCH_CAPTURE,
    );
}
