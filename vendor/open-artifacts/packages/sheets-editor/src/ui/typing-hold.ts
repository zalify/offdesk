import type { SheetController } from '../state/controller.ts';
import * as React from 'react';
import { isBrowserReservedKey } from '../keys/key-press.ts';
/** Where a key or text came: in the pane that holds typing back, or anywhere else. */
export type TypingHoldWhere = 'inPane' | 'elsewhere';
export interface TypingHoldOptions {
  store: Pick<SheetController, 'lookOnceEventsAreFinished' | 'isEventUnfinished'>;
  /** Calls back after a delay, and returns a way to clear the timer. */
  afterMs: (delayMs: number, callback: () => void) => () => void;
  onChange: (isHolding: boolean) => void;
}
/** Holds typing back while the sheet is still busy with what came before, until it has settled. */
export interface TypingHold {
  /** Notes a key or text, and tells whether to swallow it. */
  keyOrTextCame(where: TypingHoldWhere): boolean;
  keyThatMovesOrLeavesCame(where: TypingHoldWhere): boolean;
  keyRepeated(where: TypingHoldWhere): boolean;
  pressBegan(): void;
  stop(): void;
}
export interface TypingHoldForPanesOptions {
  store: TypingHoldOptions['store'];
  paneRef: React.RefObject<HTMLElement | null>;
  /** An element that is always on the page, for its document. */
  always: React.RefObject<HTMLElement | null>;
  /** Whether a field in the pane is still to come and should get the typing. */
  isFieldToCome: () => boolean;
}
export const MODIFIER_ONLY_KEY_PATTERN =
  /^(?:Shift|Control|Meta|Alt|AltGraph|CapsLock|NumLock|ScrollLock|Fn|FnLock|Insert|Dead|Process|Unidentified)$/;
