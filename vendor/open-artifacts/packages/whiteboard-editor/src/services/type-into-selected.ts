/**
 * Typing into the item a click picked: with one note, shape or text selected
 * by a click on the board, a character typed next starts editing it, at
 * the end of its text, and goes in as typed. Any other key pressed first
 * (Tab to another item, an arrow) ends that: keys then keep their
 * shortcuts, and Enter still starts typing.
 */

import { flushSync } from 'react-dom';
import { isComposingKey } from '@openartifactsai/ui';
import { isElementLocked, type BoardElement } from '@openartifactsai/whiteboard-core';
import { isRichTextItem } from '../elements/mark-across.ts';
import { isApplePlatform, layerOrderShortcutOf, zoomShortcutOf } from '../lib/tools.ts';
import { useBoard } from '../state/board.ts';
import { usePreferences } from '../state/preferences.ts';
import { useSelection } from '../state/selection.ts';
import { useTool } from '../state/tool.ts';
import { canEditBoard } from './actions.ts';
import { isChromeTarget, isTypingTarget } from './keyboard.ts';
import { cursorChatOpens } from '../collab/cursor-chat.ts';

/** How far (CSS pixels) a press may travel and still count as a click that picked something. */
const CLICK_SLOP_PX = 4;
/** Keys that leave the click standing: a later key still types into what it picked. */
const KEEPS_CLICK: ReadonlySet<string> = new Set(['Meta', 'Control', 'Alt', 'AltGraph', 'Shift', 'CapsLock', 'Fn']);

/** What of a key press decides whether it types a character. */
export interface TypedKey {
  key: string;
  code: string;
  repeat: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  altGraph: boolean;
}

/**
 * Whether `key` types a character into a text: not a repeat, no ⌘ (nor Ctrl on a Mac, nor Ctrl or Alt elsewhere
 * unless it is AltGr), not the space bar; a single character, a dead key or an input method's key. With single-letter
 * shortcuts on, the keys that stay shortcuts there (`/` while it opens the cursor chat, `[` and `]`, ⇧ zoom keys
 * other than digits) do not type.
 */
export function keyTypesCharacter(key: TypedKey, letterKeys: boolean, apple = isApplePlatform(), slashChats = true): boolean {
  if (key.repeat || key.metaKey || key.key === ' ' || key.code === 'Space') return false;
  if ((key.ctrlKey || key.altKey) && (apple ? key.ctrlKey : !key.altGraph)) return false;
  if ([...key.key].length !== 1 && key.key !== 'Dead' && key.key !== 'Process') return false;
  if (!letterKeys) return true;
  if ((key.key === '/' && slashChats) || layerOrderShortcutOf(key, true) !== undefined) return false;
  return zoomShortcutOf(key, true) === undefined || /^\d$/.test(key.key);
}

/** The item typing would go into: the one selected note, shape or text, when it can be edited. */
export function itemTypedInto(): BoardElement | undefined {
  const { ids, editing } = useSelection.getState();
  if (ids.length !== 1 || editing !== null || !canEditBoard()) return undefined;
  const tool = useTool.getState();
  if (tool.tool !== 'select' || tool.commentMode) return undefined;
  const [id] = ids;
  const element = id === undefined ? undefined : useBoard.getState().byId.get(id);
  return element !== undefined && isRichTextItem(element) && !isElementLocked(element) ? element : undefined;
}

/** A dialog, menu or popup over the board takes the keys. */
function overlayOpen(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"], [role="menu"], [role="listbox"]') !== null;
}

/** Starts typing into the selected item on a typed character after a click on the board; returns a stop function. */
export function installTypeIntoSelected(surface: HTMLElement): () => void {
  let press: { x: number; y: number } | undefined;
  let held = 0;
  let clicked = false;
  // Whether the key being handled came right after the click (any other key in between, such as Tab, ends that).
  let keyAfterClick = false;
  const onDown = (event: PointerEvent): void => {
    held += 1;
    press = event.button === 0 && surface.contains(event.target as Node) && !isChromeTarget(event.target) ? { x: event.clientX, y: event.clientY } : undefined;
    clicked = press !== undefined;
  };
  const onMove = (event: PointerEvent): void => {
    if (press !== undefined && event.buttons !== 0 && Math.hypot(event.clientX - press.x, event.clientY - press.y) >= CLICK_SLOP_PX) clicked = false;
  };
  const onUp = (): void => {
    held = Math.max(0, held - 1);
  };
  const onAnyKey = (event: KeyboardEvent): void => {
    keyAfterClick = clicked;
    if (event.code !== 'Space' && !KEEPS_CLICK.has(event.key)) clicked = false;
  };
  const onKey = (event: KeyboardEvent): void => {
    if (!keyAfterClick || held > 0 || event.defaultPrevented || isComposingKey(event)) return;
    if (isTypingTarget(event.target) || isChromeTarget(event.target) || overlayOpen()) return;
    const typed: TypedKey = {
      key: event.key,
      code: event.code,
      repeat: event.repeat,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      altKey: event.altKey,
      shiftKey: event.shiftKey,
      altGraph: event.getModifierState('AltGraph'),
    };
    if (!keyTypesCharacter(typed, usePreferences.getState().letterKeys, isApplePlatform(), cursorChatOpens())) return;
    const element = itemTypedInto();
    if (element === undefined) return;
    // The editor mounts and takes focus before the key's default runs, so the character goes into it.
    event.stopPropagation();
    flushSync(() => useSelection.getState().edit({ kind: 'element', id: element.id }));
  };
  window.addEventListener('pointerdown', onDown, true);
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onUp, true);
  window.addEventListener('keydown', onAnyKey, true);
  document.addEventListener('keydown', onKey);
  return () => {
    window.removeEventListener('keydown', onAnyKey, true);
    window.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onUp, true);
    document.removeEventListener('keydown', onKey);
  };
}
