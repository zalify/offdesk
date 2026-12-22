import * as React from 'react';
import { typeASizeLabel, FontSizeItems, fontSizeRangeMessage, type SharedFormatMenuProps, type TypedMenuField } from './text-menus.tsx';
import type { MenuFieldEntered } from '../menu-with-field.tsx';
import { fontSizesMatchingTyped, SMALLEST_FONT_SIZE, LARGEST_FONT_SIZE } from '../../format/toolbar-size-choices.ts';
import { menuMatchCountChooseRowWords } from '../../messages/command-search.ts';
import { MENU_ITEM_SELECTOR, NOT_DISABLED_SELECTOR } from '../menu-with-field.tsx';
export function useFontSizeField(props: SharedFormatMenuProps): TypedMenuField {
  let [typed, setTyped] = React.useState(''),
    [isEntered, setIsEntered] = React.useState(!1);
  return {
    name: typeASizeLabel(),
    typed,
    onTyped(text: string) {
      (setIsEntered(!1), setTyped(text));
    },
    isOverNumbers: !0,
    renderRowsFor: (text: string) =>
      text.trim() === ''
        ? null
        : <FontSizeItems {...props} typed={text} />,
    onEntered(text: string): MenuFieldEntered {
      let [size] = fontSizesMatchingTyped(text);
      if (size === void 0) return 'stay';
      return (
        setIsEntered(!0),
        props.onChosen({
          fontSizeInPoints: size,
        }),
        'shut'
      );
    },
    saidOf(text: string, isCounted = !0) {
      if (text.trim() === '' || isEntered) return !1;
      let sizes = fontSizesMatchingTyped(text);
      if (sizes.length === 0) return fontSizeRangeMessage(SMALLEST_FONT_SIZE, LARGEST_FONT_SIZE);
      return isCounted && menuMatchCountChooseRowWords(sizes.length, String(sizes[0]));
    },
  };
}

export const ENABLED_MENU_ITEM_SELECTOR = `${MENU_ITEM_SELECTOR}${NOT_DISABLED_SELECTOR}`;
