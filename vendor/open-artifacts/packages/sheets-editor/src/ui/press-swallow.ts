import { afterNextFrameOrTimeout } from '../utils/next-frame.ts';
import { MODIFIER_KEYS } from '../state/escape.ts';
/** The press whose rest is swallowed: where and when it was made, and on what. */
export interface PressToSwallow {
  clientX: number;
  clientY: number;
  timeStamp: number;
  currentTarget: Element;
}
/** An event that may follow a press, as the tracker reads it. */
export interface PressEventSeen {
  type: string;
  clientX: number;
  clientY: number;
  timeStamp: number;
  button: number;
  ctrlKey: boolean;
  /** The event is on something that takes a press as a new one, so it ends the repeat sooner. */
  isMeantAnew: boolean;
}
/** The events that follow a pointer press. */
export type PressFollowUpEventType = 'mousedown' | 'pointerup' | 'pointercancel' | 'mouseup' | 'click' | 'dblclick' | 'auxclick' | 'contextmenu';
export const PRESS_LIFT_REPEAT_MAX_MS = 400;
