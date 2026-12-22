import * as React from 'react';
import { isMobileTouchDevice } from '../comments/card-places.ts';
import { isEntryEditor } from '../dom/entry-editor.ts';
import { watchCompositionAfterFocus } from './toolbar-tooltip.tsx';
/** The field the popup focuses when it opens, or `false` when the caret is in it already or stays where it is. */
export type PopupFieldToFocus = HTMLInputElement | false | null;
/** Puts the caret in the popup's field as it opens; on a phone the popup focuses the field itself, and a cell being written keeps the caret. */
export function usePopupFieldFocus(popup: React.RefObject<HTMLElement | null>): () => PopupFieldToFocus {
  let [focusField] = React.useState(() => (): PopupFieldToFocus => {
    let field = popup.current?.querySelector('input') ?? null;
    if (popup.current === null || field === null || isMobileTouchDevice(navigator)) return field;
    if (isEntryEditor(field.ownerDocument.activeElement)) return !1;
    return (
      field.focus({
        preventScroll: !0,
      }),
      watchCompositionAfterFocus(popup.current),
      field.ownerDocument.activeElement === field ? !1 : field
    );
  });
  return focusField;
}
