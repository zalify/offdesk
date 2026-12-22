import type { SheetController } from '../state/controller.ts';
import type { PageView } from '../view/page-view.ts';
import * as React from 'react';
/** Swallows a press that lands just after the view moved by itself, when it was most likely aimed at what was there before. */
export interface PressGuardAfterViewMove {
  viewMovedByItself(): void;
  /** Notes a press going down, and tells whether it is swallowed. */
  isPressSwallowed(isPressing: boolean, isOfFinger: boolean): boolean;
  isRestOfPressSwallowed(): boolean;
  isClickSwallowed(isPartOfPress: boolean): boolean;
  isDoubleClickSwallowed(): boolean;
  isMenuSwallowed(): boolean;
}
interface SwallowedPress {
  atMs: number;
  isSoonAfterMove: boolean;
  isOfFinger: boolean;
}
