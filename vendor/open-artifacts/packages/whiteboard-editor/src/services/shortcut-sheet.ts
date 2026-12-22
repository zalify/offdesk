/**
 * The keyboard shortcuts sheet (⌘/, or Keyboard shortcuts in the zoom
 * menu). ⌘/ opens and closes it from anywhere, a text field included, and
 * Escape closes it; the board takes no keys while it is open. A text field
 * it opens over keeps its edit: the sheet closes back into it with the
 * selection as it was, and ⌘Z, ⇧⌘Z, ⌘Y, ⌘X and ⌘V close the sheet and act
 * in the field. Otherwise the focus goes back to the control that had it
 * (for a menu item, the menu's button), else to the board.
 */

import { flushSync } from 'react-dom';
import { create } from 'zustand';
import { isApplePlatform } from '@openartifactsai/editor-kit';
import { isComposingKey, shortcutLetter } from '@openartifactsai/ui/keys';
import { focusBoardHome } from '../elements/embed-control.ts';
import { isHelpPress } from '../lib/shortcut-sheet.ts';

interface ShortcutSheetState {
  open: boolean;
}

export const useShortcutSheet = create<ShortcutSheetState>()(() => ({ open: false }));

/** A text field the sheet opened over, with its selection. */
interface HeldField {
  field: HTMLElement;
  range: Range | null;
  start: number | null;
  end: number | null;
}

let held: HeldField | null = null;
let opener: HTMLElement | null = null;
/** The sheet was opened and has not given the focus back yet. */
let owesFocus = false;

const OPEN_DIALOG = '[role="dialog"][data-open], [role="alertdialog"][data-open]';
const FOCUS_LEAVE = ['blur', 'focusout'];
const INPUT = ['beforeinput', 'copy', 'cut', 'paste'];

function isTextField(element: Element | null): boolean {
  return element instanceof HTMLElement && (element.isContentEditable || element.matches('input, textarea'));
}

function inSheet(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[role="dialog"]')?.querySelector('[data-shortcuts-sheet]') != null;
}

/** A modal dialog other than the sheet is open (it hides the board): ⌘/ leaves it alone. */
function otherModalOpen(): boolean {
  if (document.querySelector('.wb-root')?.closest('[aria-hidden="true"]') == null) return false;
  return [...document.querySelectorAll(OPEN_DIALOG)].some((dialog) => dialog.closest('[data-wb-chrome]') === null && dialog.querySelector('[data-shortcuts-sheet]') === null);
}

/** Notes what has the focus as the sheet opens, to give it back on close. */
function noteFocus(): void {
  const active = document.activeElement;
  held = null;
  opener = null;
  if (!(active instanceof HTMLElement) || active === document.body) return;
  if (isTextField(active)) {
    const selection = document.getSelection();
    const plain = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ? active : null;
    held = {
      field: active,
      range: active.isContentEditable && selection !== null && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null,
      start: plain?.selectionStart ?? null,
      end: plain?.selectionEnd ?? null,
    };
    return;
  }
  const menu = active.closest('[role="menu"]');
  const button = menu === null ? null : document.getElementById(menu.getAttribute('aria-labelledby') ?? '');
  opener = menu === null ? active : button;
}

/** Gives the focus back (see the file comment); false, so the dialog moves it no further. */
export function returnSheetFocus(): false {
  if (!owesFocus || useShortcutSheet.getState().open) return false;
  owesFocus = false;
  const [field, control] = [held, opener];
  held = null;
  opener = null;
  if (field !== null && field.field.isConnected) {
    field.field.focus({ preventScroll: true });
    if ((field.field instanceof HTMLInputElement || field.field instanceof HTMLTextAreaElement) && field.start !== null) field.field.setSelectionRange(field.start, field.end);
    if (field.range !== null) {
      const selection = document.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(field.range);
    }
  } else if (control !== null && control.isConnected) control.focus({ preventScroll: true });
  else focusBoardHome();
  return false;
}

export function setShortcutSheet(open: boolean): void {
  if (open === useShortcutSheet.getState().open) return;
  if (open) {
    noteFocus();
    owesFocus = true;
  }
  useShortcutSheet.setState({ open });
}

/** Closes the sheet and gives the focus back at once, so the next keys go where the focus was. */
function closeNow(): void {
  flushSync(() => useShortcutSheet.setState({ open: false }));
  returnSheetFocus();
}

/** Keys that close the sheet over a text field and act in it: ⌘Z, ⌘Y, ⌘X, ⌘V (⇧ only with Z and V). */
function goesToField(event: KeyboardEvent): boolean {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return false;
  return (event.shiftKey ? /^[zv]$/ : /^[zyxv]$/).test(shortcutLetter(event));
}

/** The sheet's keys and the field it holds; returns a function that removes them. */
export function installShortcutSheet(): () => void {
  const onKeyDown = (event: KeyboardEvent): void => {
    if (isComposingKey(event)) return;
    const open = useShortcutSheet.getState().open;
    if (open && held !== null && goesToField(event)) {
      event.stopImmediatePropagation();
      closeNow();
      // The field's own handlers see the key; its default (the browser's undo or paste) then lands there.
      if (document.activeElement?.dispatchEvent(new KeyboardEvent(event.type, event)) === false) event.preventDefault();
      return;
    }
    if (open && event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      closeNow();
      return;
    }
    if (!isHelpPress(event, isApplePlatform()) || (!open && otherModalOpen())) return;
    event.preventDefault();
    if (event.repeat) return;
    if (open) closeNow();
    else setShortcutSheet(true);
  };
  // The field it opened over does not hear the focus leave, so its edit goes on.
  const onFocusLeave = (event: Event): void => {
    if (useShortcutSheet.getState().open && held !== null && event.target === held.field) event.stopImmediatePropagation();
  };
  // In the sheet, copying copies its words and the board does not cut or paste under it; typing, cutting or pasting
  // anywhere else closes it.
  const onInput = (event: Event): void => {
    if (!useShortcutSheet.getState().open) return;
    if (inSheet(event.target)) event.stopImmediatePropagation();
    else if (event.type !== 'copy') closeNow();
  };
  const watched: readonly WindowWatch[] = [
    {
      types: ['keydown'],
      listener: (event) => {
        if (event instanceof KeyboardEvent) onKeyDown(event);
      },
    },
    { types: FOCUS_LEAVE, listener: onFocusLeave },
    { types: INPUT, listener: onInput },
  ];
  watchWindow(watched, true);
  return () => {
    watchWindow(watched, false);
    useShortcutSheet.setState({ open: false });
  };
}

/** Event types on the window and what hears them (in the capture phase). */
interface WindowWatch {
  types: readonly string[];
  listener: (event: Event) => void;
}

function watchWindow(watched: readonly WindowWatch[], on: boolean): void {
  for (const { types, listener } of watched) {
    for (const type of types) {
      if (on) window.addEventListener(type, listener, true);
      else window.removeEventListener(type, listener, true);
    }
  }
}
