/**
 * Shortcuts inside an open menu: a row that carries a chord (see `key-chord.ts`) is clicked when that chord is pressed
 * while its menu, or a submenu of it, is open. No React: the menus wire {@link pressMenuShortcut} to their popups.
 */
import { chordMatchesPress, editsText, parseAriaKeys, type ChordPress } from './key-chord.ts';
import { isComposingKey } from './keys.ts';

/** Marks every popup of one menu tree (a menu and its submenus) with the tree's id. */
export const MENU_TREE_ATTRIBUTE = 'data-menu-tree';
/** Marks a row whose `aria-keyshortcuts` the open menu acts on. */
export const MENU_SHORTCUT_ATTRIBUTE = 'data-menu-shortcut';

const SHORTCUT_ROWS = `[${MENU_SHORTCUT_ATTRIBUTE}][aria-keyshortcuts]:not([aria-disabled="true"]):not([data-disabled])`;
const TEXT_FIELDS = 'input, textarea, [contenteditable]:not([contenteditable="false"])';

/** The keydown as the popup's handler gets it. */
export interface MenuShortcutEvent extends ChordPress {
  target: EventTarget | null;
  repeat: boolean;
  defaultPrevented: boolean;
  nativeEvent: { isComposing?: boolean; getModifierState?(key: string): boolean };
  isPropagationStopped(): boolean;
  preventDefault(): void;
  stopPropagation(): void;
  preventBaseUIHandler?(): void;
}

function asElement(target: EventTarget | null): Element | null {
  return target !== null && typeof (target as Partial<Element>).closest === 'function' ? (target as Element) : null;
}

/** Whether a key that lands in `target` belongs to the text there rather than to the menu's shortcuts. */
function keyBelongsToText(event: MenuShortcutEvent, target: Element, popup: Element): boolean {
  const field = target.closest(TEXT_FIELDS);
  if (field !== null && popup.contains(field)) return field.matches('[contenteditable]') || editsText(event);
  const copy = (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && (event.code === 'KeyC' || event.keyCode === 67);
  return copy && target.ownerDocument.getSelection()?.isCollapsed === false;
}

/** The row of the open menu tree around `target` whose chord the keydown is, newest popup first. */
export function findMenuShortcut(event: MenuShortcutEvent): HTMLElement | null {
  const target = asElement(event.target);
  const popup = target?.closest(`[${MENU_TREE_ATTRIBUTE}]`) ?? null;
  if (target === null || popup === null) return null;
  if (event.defaultPrevented || isComposingKey({ isComposing: event.nativeEvent.isComposing, keyCode: event.keyCode })) return null;
  if (keyBelongsToText(event, target, popup)) return null;
  const tree = popup.getAttribute(MENU_TREE_ATTRIBUTE);
  const root = popup.getRootNode() as Document | ShadowRoot;
  const press: ChordPress = { ...pickPress(event), altGraph: event.nativeEvent.getModifierState?.('AltGraph') === true };
  const popups = [...root.querySelectorAll(`[${MENU_TREE_ATTRIBUTE}][data-open]`)].filter((open) => open.getAttribute(MENU_TREE_ATTRIBUTE) === tree);
  for (const open of popups.reverse()) {
    for (const row of open.querySelectorAll<HTMLElement>(SHORTCUT_ROWS)) {
      const held = parseAriaKeys(row.getAttribute('aria-keyshortcuts') ?? '');
      if (held !== null && chordMatchesPress(held, press) && row.checkVisibility?.() !== false) return row;
    }
  }
  return null;
}

function pickPress(event: MenuShortcutEvent): ChordPress {
  const { key, code, keyCode, metaKey, ctrlKey, altKey, shiftKey } = event;
  return { key, code, keyCode, metaKey, ctrlKey, altKey, shiftKey };
}

/** Swallows the auto-repeats of the key that pressed a shortcut until it, or ⌘, is released. */
function swallowRepeats(view: Window | null, code: string | undefined): void {
  if (view === null) return;
  const onKey = (event: KeyboardEvent): void => {
    const sameKey = event.code === code;
    if (event.type === 'keydown' && event.repeat) {
      if (!sameKey) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (event.type === 'keydown' || sameKey || event.key === 'Meta') {
      view.removeEventListener('keydown', onKey, true);
      view.removeEventListener('keyup', onKey, true);
    }
  };
  view.addEventListener('keydown', onKey, true);
  view.addEventListener('keyup', onKey, true);
}

/**
 * A menu popup's keydown: when the key is the chord of a row in the open menu tree, the menu's own handling is skipped
 * and that row is focused, then clicked, once per press. `focusNow` runs the focus synchronously (React's `flushSync`),
 * so the row is highlighted before its click closes the menu.
 */
export function pressMenuShortcut(event: MenuShortcutEvent, focusNow: (focus: () => void) => void): void {
  if (event.isPropagationStopped()) return;
  const row = findMenuShortcut(event);
  if (row === null) return;
  event.preventDefault();
  event.stopPropagation();
  event.preventBaseUIHandler?.();
  if (event.repeat) return;
  swallowRepeats(row.ownerDocument.defaultView, event.code);
  focusNow(() => row.focus({ preventScroll: true }));
  row.click();
}
