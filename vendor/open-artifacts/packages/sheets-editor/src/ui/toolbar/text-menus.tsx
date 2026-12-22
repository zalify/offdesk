import { Menu } from '../../kit/menu.tsx';
import { FONT_MARK_SHORTCUTS } from '../../editor/text-looks.ts';
import { fontSizeChoices } from '../../selection/cells-seen.ts';
import * as React from 'react';
import { fontSizesMatchingTyped, SMALLEST_FONT_SIZE, LARGEST_FONT_SIZE, VERTICAL_ALIGN_CHOICES } from '../../format/toolbar-size-choices.ts';
import { sheetMessages } from '../../i18n/sheet-messages.ts';
import { textWrappingLabel, textWrappingButtonLabel, horizontalAlignmentLabel, verticalAlignmentLabel } from '../../i18n/format-labels.ts';
import { useFontSizeField } from './font-size-field.tsx';
import { HORIZONTAL_ALIGNMENTS } from '../../format/toolbar-choices.ts';
import { translateMessage } from '../../i18n/messages.ts';
import { shortcutKeysFor } from '../../keys/shortcut-list.ts';
import { preventMouseDownDefault } from '../dom-events.ts';
import { blockRepeatedEnterOrSpace, useLayerFocusContext, Layers } from '../repeated-key-guards.tsx';
import { useCoarsePointerMedia } from '../../app/media-queries.ts';
import { InFormatMenuContext } from '../toolbar-tooltip.tsx';
import { CONTEXT_BAR_PART_ATTRIBUTE } from '../toolbar-tooltip-values.ts';
import { MENU_MAX_VISIBLE_ITEMS } from '../menu-scroll.ts';
import { TypedSearchAnnouncer } from '../search-announcer.tsx';
import { MenuWithField } from '../menu-with-field.tsx';
import { isAddressComposing } from '../address-field.tsx';
import { dispatchEscapeTo } from '../../app/page-guards.ts';
import { TEXT_WRAPPING_CHOICES, textWrappingOf, textWrappingChange } from '../../grid/text-overflow.ts';
import { Icon } from '../../kit/icon.tsx';
import { fontSizeText, fontSizeButtonLabel } from '../../i18n/menu-labels.ts';
import type { ReactNode, Ref } from 'react';
import type { HorizontalAlignment, SharedCellFormat, VerticalAlignment } from '@openartifactsai/sheets-core';
import type { IconName } from '../../kit/icon.tsx';
import type { FontMark } from '../../state/initial-state.ts';
import type { FormatCommand } from '../../format/format-commands.ts';
import type { MenuField } from '../menu-with-field.tsx';
import type { FoundWords } from '../search-announcer.tsx';
/** The format the selected cells share, and where a format chosen from a menu goes. */
export interface SharedFormatMenuProps {
  shared: SharedCellFormat;
  onChosen: (command: FormatCommand) => void;
}
export interface FontSizeItemsProps extends SharedFormatMenuProps {
  /** A size typed in the font size field, which narrows the sizes offered. */
  typed?: string;
}
export interface TextWrappingItemsProps extends SharedFormatMenuProps {
  hasHeading: boolean;
}
export interface FormatSubmenuProps extends SharedFormatMenuProps {
  hasIcon: boolean;
}
export interface AlignMenuItemsProps extends SharedFormatMenuProps {
  /** Whether the menu also offers the font size and text wrapping, which have no row of their own. */
  hasRowsWithLists: boolean;
}
/** How a submenu of a bar menu shows its row and its list. */
export interface BarSubmenuOptions {
  heardAs?: string;
  icon?: IconName;
  isTicked?: boolean;
  mostRowsInView?: number;
  rowRef?: Ref<HTMLElement>;
  listWidth?: { className: string };
  /** A field at the head of the list, whose typing narrows the rows. */
  field?: BarSubmenuField;
}
/** A field typed in at the head of a bar submenu. */
export interface TypedMenuField extends Pick<MenuField, 'name' | 'typed' | 'onTyped' | 'renderRowsFor' | 'onEntered' | 'isOverNumbers'> {
  /** The words to say for what is typed; `isCounted` says the count of rows found too. */
  saidOf: (typed: string, isCounted?: boolean) => FoundWords;
}
export interface BarSubmenuField extends TypedMenuField {
  /** Called with the list once it is drawn; what it returns is called when the list goes, so it is never called with `null`. */
  popupRef: (popup: HTMLElement) => () => void;
}
export function formatToggleShortcut(toggle: FontMark): string {
  let { letter, isWithShift } = FONT_MARK_SHORTCUTS[toggle];
  return isWithShift ? `cmd+shift+${letter}` : `cmd+${letter}`;
}
export function FontSizeItems({ shared, onChosen, typed = '' }: FontSizeItemsProps) {
  let sizeChoices = fontSizeChoices(React.use(InFormatMenuContext));
  let isTyped = typed.trim() !== '';
  let sizes = isTyped ? fontSizesMatchingTyped(typed) : sizeChoices;
  if (sizes.length === 0)
    return <p className="py-sm text-footnote text-muted px-2.5">{fontSizeRangeMessage(SMALLEST_FONT_SIZE, LARGEST_FONT_SIZE)}</p>;
  return <Menu.Group aria-label={sheetMessages.fontSize()}>{sizes.map(
      (size, index) =>
        (<Menu.Item key={size} checkedRole="radio" checked={shared.font.size === size} {...(isTyped &&
              index === 0 && {
                className: 'sheet-row-under-enter',
              })} onClick={() =>
              onChosen({
                fontSizeInPoints: size,
              })}>{size}</Menu.Item>),
    )}</Menu.Group>;
}
export function TextWrappingItems({ shared, onChosen, hasHeading }: TextWrappingItemsProps) {
  let wrapping = textWrappingOf(shared);
  return <Menu.Group {...(!hasHeading && {
      'aria-label': sheetMessages.textWrapping(),
    })}>{hasHeading &&
        <Menu.GroupLabel>{sheetMessages.textWrapping()}</Menu.GroupLabel>}{TEXT_WRAPPING_CHOICES.map(
        (choice) =>
          <Menu.Item key={choice} checkedRole="radio" checked={wrapping === choice} onClick={() => onChosen(textWrappingChange(choice))}>{textWrappingLabel(choice)}</Menu.Item>,
      )}</Menu.Group>;
}
export function TextWrappingSubmenu({ shared, onChosen, hasIcon }: FormatSubmenuProps) {
  let wrapping = textWrappingOf(shared);
  return barSubmenu(
    sheetMessages.textWrapping(),
    wrapping === null ? sheetMessages.signOfMixedTextWrappings() : textWrappingLabel(wrapping),
    <TextWrappingItems shared={shared} onChosen={onChosen} hasHeading={false} />,
    {
      heardAs: textWrappingButtonLabel(wrapping),
      ...(hasIcon && {
        icon: 'TextWrap',
      }),
    },
  );
}
export function AlignMenuItems({ shared, onChosen, hasRowsWithLists }: AlignMenuItemsProps) {
  return <><AlignMenu shared={shared} onChosen={
                  onChosen
                  } /><Menu.Separator /><Menu.Group aria-label={sheetMessages.alignVertically()}>{VERTICAL_ALIGN_CHOICES.map(
          (alignment) =>
            (<Menu.Item key={alignment} icon={VERTICAL_ALIGN_ICONS[alignment]} checkedRole="radio" checked={shared.alignment.vertical === alignment} onClick={() =>
                  onChosen({
                    verticalAlignment: alignment,
                  })}>{verticalAlignmentLabel(alignment)}</Menu.Item>),
        )}</Menu.Group>{hasRowsWithLists &&
        <><Menu.Separator /><FontSizeMenu shared={shared} onChosen={onChosen} hasIcon /><TextWrappingSubmenu shared={shared} onChosen={onChosen} hasIcon /></>}</>;
}

export function FontSizeMenu({ shared, onChosen, hasIcon }: FormatSubmenuProps) {
  let isPolishOn = React.use(InFormatMenuContext),
    [typedWhenChosen, setTypedWhenChosen] = React.useState<string | null>(null),
    sizeField = useFontSizeField({
      shared,
      onChosen(command) {
        (setTypedWhenChosen(sizeField.typed), onChosen(command));
      },
    }),
    { giveAfterClose } = useLayerFocusContext(),
    popupRef = React.useCallback(
      ({ ownerDocument }: HTMLElement) => (
        setTypedWhenChosen(null),
        () => queueMicrotask(() => ownerDocument.activeElement === ownerDocument.body && giveAfterClose())
      ),
      [giveAfterClose],
    ),
    hasField = !useCoarsePointerMedia() && isPolishOn;
  return barSubmenu(
    sheetMessages.fontSize(),
    fontSizeText(shared.font.size),
    <FontSizeItems shared={shared} onChosen={onChosen} />,
    {
      heardAs: fontSizeButtonLabel(shared.font.size),
      ...(hasIcon && {
        icon: 'TextAa',
      }),
      mostRowsInView: fontSizeChoices(isPolishOn).length,
      ...(hasField && {
        field: {
          ...sizeField,
          onTyped(typed: string) {
            if (typed !== '') setTypedWhenChosen(null);
            sizeField.onTyped(typed);
          },
          renderRowsFor: (typed: string) => sizeField.renderRowsFor(typedWhenChosen ?? typed),
          saidOf: (...said: Parameters<TypedMenuField['saidOf']>) => typedWhenChosen === null && sizeField.saidOf(...said),
          popupRef,
        },
      }),
    },
  );
}

export function AlignMenu({ shared, onChosen }: SharedFormatMenuProps) {
  let isPolishOn = React.use(InFormatMenuContext);
  return <Menu.Group aria-label={sheetMessages.align()}>{HORIZONTAL_ALIGNMENTS.map((alignment) =>
      (<Menu.Item key={alignment} icon={HORIZONTAL_ALIGN_ICONS[alignment]} description={alignment === 'general' ? sheetMessages.alignedByWhatCellHolds() : null} checkedRole="radio" checked={shared.alignment.horizontal === alignment} {...(isPolishOn &&
            alignment !== 'general' &&
            shared.alignment.horizontal !== alignment && {
              shortcut: ALIGN_SHORTCUTS[alignment],
              [HARD_RELOAD_KEY_ROW_ATTRIBUTE]: alignment === 'right' || void 0,
            })} onClick={() =>
            onChosen({
              horizontalAlignment: alignment,
            })}>{horizontalAlignmentLabel(alignment)}</Menu.Item>),
    )}</Menu.Group>;
}
export const typeASizeLabel = (): string =>
  translateMessage({
    defaultMessage: 'Type a size',
    id: 'LzGipBZBU9',
  });
export const fontSizeRangeMessage = (smallest: number, largest: number): string =>
  translateMessage(
    {
      defaultMessage: 'Enter a whole number from {smallest} to {largest}.',
      id: '+QvZFPuqQu',
    },
    {
      smallest,
      largest,
    },
  );
export const TEXT_ALIGN_ICONS: Record<Exclude<HorizontalAlignment, 'general'>, IconName> = {
  left: 'TextAlignLeft',
  center: 'TextAlignCenter',
  right: 'TextAlignRight',
};

export const ALIGN_SHORTCUTS: Record<Exclude<HorizontalAlignment, 'general'>, string> = {
  left: shortcutKeysFor('alignLeft'),
  center: shortcutKeysFor('alignCenter'),
  right: shortcutKeysFor('alignRight'),
};
export const GENERAL_ALIGN_ICON: { icon: IconName } = {
  icon: 'Automatic',
};
export const HORIZONTAL_ALIGN_ICONS: Record<HorizontalAlignment, IconName> = {
  ...TEXT_ALIGN_ICONS,
  general: GENERAL_ALIGN_ICON.icon,
};
export const VERTICAL_ALIGN_ICONS: Record<VerticalAlignment, IconName> = {
  top: 'AlignStart',
  center: 'AlignCenter',
  bottom: 'AlignEnd',
};
export const BAR_SUBMENU_POPUP_PROPS = {
  onMouseDown: preventMouseDownDefault,
  [CONTEXT_BAR_PART_ATTRIBUTE]: !0,
};
export const BAR_SUBMENU_LIST_WIDTH = {
  className: 'data-[side=bottom]:min-w-[var(--anchor-width)] data-[side=top]:min-w-[var(--anchor-width)]',
};
export const SUBMENU_TICK = <span className="flex size-icon shrink-0 items-center justify-center" style={{
    color: 'var(--ui-fill-accent)',
  }}><Icon name="Check" size="auto" /></span>;
export const barSubmenu = (
  label: string,
  hint: string | null,
  items: ReactNode,
  { heardAs, icon, isTicked = !1, mostRowsInView = MENU_MAX_VISIBLE_ITEMS, rowRef, listWidth, field }: BarSubmenuOptions = {},
) =>
  <Menu.Submenu><Menu.SubmenuTrigger {...(rowRef !== void 0 && {
          ref: rowRef,
        })} {...(icon !== void 0 && {
          icon,
        })} {...(isTicked && {
          trailing: SUBMENU_TICK,
        })} {...(hint !== null && {
          hint,
        })} {...(heardAs !== void 0 && {
          'aria-label': heardAs,
        })}>{label}</Menu.SubmenuTrigger>{field !== void 0 &&
        <TypedSearchAnnouncer typed={field.typed} found={(isNotComposing) => field.saidOf(field.typed, isNotComposing)} />}{field === void 0
        ? <Layers.Submenu {...BAR_SUBMENU_POPUP_PROPS} className={`${BAR_SUBMENU_LIST_WIDTH.className} ${listWidth?.className ?? ''}`} maxVisibleItems={mostRowsInView}>{items}</Layers.Submenu>
        : (<MenuWithField {...BAR_SUBMENU_POPUP_PROPS} ref={field.popupRef as React.RefCallback<HTMLDivElement>} className="sheet-list-beside-menu" onKeyDownCapture={(event: React.KeyboardEvent<HTMLElement>) => {
              if ((blockRepeatedEnterOrSpace(event), isAddressComposing(event.nativeEvent))) return;
              let isEmpty = field.typed.trim() === '',
                isRtl = getComputedStyle(event.currentTarget).direction === 'rtl',
                isEscapeToEmpty = event.key === 'Escape' && !isEmpty,
                isArrowBack = event.key === (isRtl ? 'ArrowRight' : 'ArrowLeft') && isEmpty;
              if (!isEscapeToEmpty && !isArrowBack) return;
              if ((event.preventDefault(), event.stopPropagation(), isArrowBack)) return dispatchEscapeTo(event.currentTarget);
              (field.onTyped(''),
                event.currentTarget.querySelector('input')?.focus({
                  preventScroll: !0,
                }));
            }} field={{
              ...field,
              takesCaretAtFirst: !0,
              onEntered: () => (document.querySelector<HTMLElement>('.sheet-row-under-enter')?.click(), 'stay'),
              onShutByEnter: () => {},
            }} onMouseDownCapture={(event: React.MouseEvent) => {
              if (event.target instanceof HTMLInputElement) event.stopPropagation();
            }}>{items}</MenuWithField>)}</Menu.Submenu>;
export const isWrapTextOn = (format: Pick<SharedCellFormat, 'alignment'>): boolean => format.alignment.wrap === !0;
export const wrapTextToggled = (format: Pick<SharedCellFormat, 'alignment'>): { wrapText: boolean } => ({
  wrapText: !isWrapTextOn(format),
});

export const HARD_RELOAD_KEY_ROW_ATTRIBUTE = 'data-is-row-of-hard-reload-key';
