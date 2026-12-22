import type * as React from 'react';
import type { PressGuardStand } from '../../formulas/from-words/offer-list.tsx';
/** The box whose presses are guarded, its field, and what stands in it now. */
export interface SpentInputGuardOptions {
  box: React.RefObject<HTMLElement | null>;
  field: React.RefObject<Element | null>;
  stands: PressGuardStand;
}
/** The Enter or the presses meant for what stood in the box before the agent's answer took its place. */
export interface SpentInput {
  isEnter: boolean;
  /** Where the buttons that went stood: a press inside one was meant for it. */
  isPressIn: DOMRect[];
  hasAnswer: boolean;
}
/** A button while the agent writes, and where it stands. */
interface StandingButton {
  button: Element;
  stands: DOMRect;
}
/** Where the pointer is, in client pixels. */
export interface PointerPlace {
  clientX: number;
  clientY: number;
}
/** A press to judge, with when it went down and when what it landed on was shown. */
export interface PressInBox extends PointerPlace {
  isByMouse: boolean;
  wentDownAtMs: number;
  shownAtMs: number;
}
/** What stood in the box before and what stands now, once the agent wrote. */
export interface StandsChange {
  stoodBefore: PressGuardStand;
  stands: PressGuardStand;
  wasCaretOnWhatWent: boolean;
  whereButtonsStood: DOMRect[];
}
export interface SpentInputGuard {
  isEnterSpent: () => boolean;
  isPressSpent: (press: PressInBox) => boolean;
  forget: () => void;
  onWheel: (event: Pick<React.SyntheticEvent, 'timeStamp'>) => void;
  onScrolled: (event: Pick<React.SyntheticEvent, 'timeStamp'>) => void;
  onCaretLeft: (event: { relatedTarget: EventTarget | null }) => void;
  onPointerMoved: (event: Pick<React.PointerEvent, 'pointerType' | 'clientX' | 'clientY'>) => void;
  onButtonsMoved: () => void;
}
export const hasPointerMoved = (lastPointer: PointerPlace | null, event: PointerPlace): boolean =>
  lastPointer !== null && (lastPointer.clientX !== event.clientX || lastPointer.clientY !== event.clientY);
