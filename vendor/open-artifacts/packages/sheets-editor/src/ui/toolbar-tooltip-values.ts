import * as React from 'react';
import { IS_APPLE_SYSTEM_FONT } from '../editor/text-looks.ts';
import { isTextInputOrEntryEditor } from '../dom/entry-editor.ts';
/** After focus moves into `root`, focuses the focused control again unless an input method has started, so it attaches to it. */
export function watchCompositionAfterFocus(root: Element, isNeeded = IS_APPLE_SYSTEM_FONT) {
  let doc = root.ownerDocument,
    win = doc.defaultView;
  if (!isNeeded || win === null) return;
  let focusedAt = win.performance.now(),
    isComposing = !1,
    onComposition = ({ type }: Event) => void (isComposing = type === 'compositionstart');
  for (let type of COMPOSITION_EVENTS) root.addEventListener(type, onComposition);
  let refocus = () => {
    for (let type of COMPOSITION_EVENTS) root.removeEventListener(type, onComposition);
    let focused = doc.activeElement;
    if (!(focused instanceof win.HTMLElement) || !root.contains(focused) || isComposing) return;
    if (focused.matches(':disabled,iframe') || focused.getClientRects().length === 0) return;
    if (!doc.hasFocus()) return;
    if (win.performance.now() - focusedAt > COMPOSITION_WATCH_MS) return;
    let field = isTextInputOrEntryEditor(focused) && focused.selectionStart !== null ? focused : null,
      { selectionStart, selectionEnd, selectionDirection } = field ?? {},
      isFocusVisible = focused.matches(':focus-visible');
    isHoldingFocusEvents = !0;
    try {
      (focused.blur(),
        focused.focus({
          preventScroll: !0,
          focusVisible: isFocusVisible,
        }));
    } finally {
      isHoldingFocusEvents = !1;
    }
    field?.setSelectionRange(selectionStart ?? null, selectionEnd ?? null, selectionDirection ?? void 0);
  };
  win.requestAnimationFrame(() => win.requestAnimationFrame(refocus));
}
export let isHoldingFocusEvents = !1;
export const COMPOSITION_WATCH_MS = 1000;
export const COMPOSITION_EVENTS = ['compositionstart', 'compositionend'];
/** True inside the format menu, whose rows stand in for the toolbar's tools. */
export const InFormatMenuContext = React.createContext(!1);

export const CONTEXT_BAR_PART_ATTRIBUTE = 'data-part-of-context-bar';
