import type { MouseEventHandler } from 'react';
import type { Menu } from '../state/initial-state.ts';
import type { KeyWithModifiers } from './key-press.ts';
import { useCoarseBarIconSize, BarIconButton } from '../ui/bar-buttons.tsx';
import { sheetMessages } from '../i18n/sheet-messages.ts';
import { latinKeyOf } from './key-press.ts';
/** A press of the key that opens and shuts the menu of all commands, with what the page holds when it comes. */
export interface AllCommandsMenuKeyPress {
  isPointerCoarse: boolean;
  canPersonEdit: boolean;
  /** The key was pressed in the cells, not in a field of its own. */
  isFromCells: boolean;
  menu: Menu | null;
  isRepeat: boolean;
}
/** What the key does to the menu of all commands: nothing, shut it, or open it. */
export type AllCommandsMenuKeyOutcome = 'nothing' | 'shuts' | 'opens';
export interface HideKeyboardButtonProps {
  onPressed: MouseEventHandler<HTMLButtonElement>;
}
export function HideKeyboardButton({ onPressed }: HideKeyboardButtonProps) {
  return <span className="sheet-hide-keyboard -my-1 flex flex-none border-s border-divider py-1 ps-1 transition-opacity duration-base ease-out motion-reduce:transition-none starting:opacity-0" data-size={useCoarseBarIconSize()}><BarIconButton icon="Keyboard" label={sheetMessages.hideKeyboard()} tooltipSide="top" whyNot={null} onClick={onPressed} /></span>;
}
/** Ctrl+G goes to a cell; off a Mac it is find-next while find is open, so it is left to find then. */
export const isGoToCellKey = (event: KeyWithModifiers, isMac: boolean, isFindOpen: boolean): boolean =>
  event.ctrlKey &&
  !event.metaKey &&
  !event.altKey &&
  !event.shiftKey &&
  latinKeyOf(event, !0).toLowerCase() === 'g' &&
  (isMac || !isFindOpen);
