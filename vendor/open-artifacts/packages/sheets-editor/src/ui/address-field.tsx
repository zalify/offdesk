import * as React from 'react';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { Menu } from '../kit/menu.tsx';
import { ToolbarMenu } from './format-toolbar.tsx';
import { Button } from '../kit/button.tsx';
import { MENU_CARETS } from './menu-trigger.tsx';
import { namedRangeMessages } from '../messages/named-ranges.ts';
import { useLayerFocusContext } from './repeated-key-guards.tsx';
import { useCoarsePointerMedia } from '../app/media-queries.ts';
import { Tooltip } from '../kit/tooltip.tsx';
import { IS_ANDROID_SHEET_BROWSER } from '../agent/changes-by-agent-marks.tsx';
import { IS_APPLE_SYSTEM_FONT } from '../editor/text-looks.ts';
import { whenBlurredToNothingChecked } from '../grid/focus-left.tsx';
import { LiveAnnouncer } from './live-announcer.tsx';
import { translateMessage } from '../i18n/messages.ts';
import type { GoToTypedResult, SheetController } from '../state/controller.ts';
import type { NamedRangeRead } from '../model/workbook.ts';
import type { MenuOpenChange } from './sheet-tabs/add-sheet.tsx';
import { isAddressKeyComposing } from './address-field-values.ts';

type StoreOfAddressField = Pick<SheetController, 'onceEventsAreFinished' | 'goToCellsTyped' | 'getView'>;
/** Goes to what was typed once the events already asked for are done, if the field is still on the same edit then. */
export function goToAddressAfterEvents(
  address: string,
  store: Pick<SheetController, 'onceEventsAreFinished' | 'goToCellsTyped'>,
  isCurrent: () => boolean,
  onResult: (result: GoToTypedResult) => void,
): void {
  store.onceEventsAreFinished(() => {
    if (isCurrent()) onResult(store.goToCellsTyped(address));
  });
}
interface NamedRangeMenuProps {
  /** Opens the named ranges pane: to name the selection when `true`, to manage them when `false`; `null` while the sheet is view-only. */
  onPaneAsked: ((isNaming: boolean) => void) | null;
  onMenuOpenChange: MenuOpenChange;
}
interface NamedRangePickerProps extends NamedRangeMenuProps {
  box: React.RefObject<HTMLElement | null>;
  namedRanges: readonly NamedRangeRead[];
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  isDisabled: boolean;
  onPicked: (name: string) => void;
}
export function NamedRangePicker({
  box,
  namedRanges,
  isOpen,
  setIsOpen,
  isDisabled: disabled,
  onPicked,
  onPaneAsked,
  onMenuOpenChange,
}: NamedRangePickerProps) {
  let triggerRef = React.useRef<HTMLButtonElement>(null);
  let rangePickedRef = React.useRef(false);
  let menuItems = React.useMemo(
    () =>
      namedRanges.map(({ namedRangeId, namedRange: { name }, address }) =>
        <Menu.Item key={namedRangeId} labelDir="auto" hint={address} hintDir="auto" onClick={() => {
              rangePickedRef.current = true;
              onPicked(name);
            }}>{name}</Menu.Item>,
      ),
    [namedRanges, onPicked],
  );
  return <ToolbarMenu isOpen={isOpen} button={<Menu.Trigger disabled={disabled} render={<Button ref={triggerRef} variant="ghost" iconOnly icon={MENU_CARETS.toolbar} aria-label={namedRangeMessages.namedRanges()} disabled={disabled} />} />} tooltip={namedRangeMessages.namedRanges()} onOpenChange={(isMenuOpen, event) => {
      if (isMenuOpen) rangePickedRef.current = false;
      setIsOpen(isMenuOpen);
      onMenuOpenChange(isMenuOpen, event);
    }} takesKeysAtPress opensListUnderCell={() => rangePickedRef.current} toolbar={triggerRef} side="bottom" placedBy={{
      align: 'start',
      anchor: box,
    }}>{menuItems.length > 0 &&
        <Menu.Group aria-label={namedRangeMessages.namedRanges()}>{menuItems}</Menu.Group>}{menuItems.length > 0 && onPaneAsked !== null && <Menu.Separator />}{onPaneAsked !== null &&
        <Menu.Item onClick={() => onPaneAsked(true)}>{namedRangeMessages.nameThisRange()}</Menu.Item>}{menuItems.length > 0 &&
        onPaneAsked !== null &&
        <Menu.Item onClick={() => onPaneAsked(false)}>{namedRangeMessages.manage()}</Menu.Item>}</ToolbarMenu>;
}
export interface AddressFieldProps extends NamedRangeMenuProps {
  /** The address of the selection, or the columns it covers in a connected table. */
  address: string;
  /** The name of a named range that is exactly the selection, shown in place of its address. */
  nameOfSelection: string | null;
  namedRanges: readonly NamedRangeRead[];
  store: StoreOfAddressField;
  isUnfinishedFormulaOpen: boolean;
  leaveEntry: () => void;
  hasKeyBroughtKeyboard: (relatedTarget: EventTarget | null) => boolean;
  /** Widens the field to show the whole address while the pointer is over it. */
  isPolishOn?: boolean;
}
/** The field left of the formula bar that shows where the selection is, and goes to an address or a named range typed into it. */
export function AddressField({
  address,
  nameOfSelection,
  namedRanges,
  store,
  isUnfinishedFormulaOpen,
  leaveEntry,
  hasKeyBroughtKeyboard,
  isPolishOn = false,
  ...menuProps
}: AddressFieldProps) {
  let { giveHome: giveKeyboardToSheet } = useLayerFocusContext();
  let boxRef = React.useRef<HTMLSpanElement>(null);
  let inputRef = React.useRef<HTMLInputElement>(null);
  let [draft, setDraft] = React.useState<string | null>(null);
  let [addressAtFocus, setAddressAtFocus] = React.useState<string | null>(null);
  let [errorNotice, setErrorNotice] = React.useState({
    isSo: false,
    times: 0,
  });
  let [tooltipOpen, setTooltipOpen] = React.useState(false);
  let [focusedByKeyboard, setFocusedByKeyboard] = React.useState(false);
  let coarsePointer = useCoarsePointerMedia();
  let pointerFocusedRef = React.useRef(false);
  let focusFromPointer = () => {
    pointerFocusedRef.current = true;
    inputRef.current?.focus();
    pointerFocusedRef.current = false;
  };
  let errorMessageId = React.useId();
  let displayedAddress = draft ?? addressAtFocus ?? nameOfSelection ?? address;
  let words = errorNotice.isSo ? addressNotFoundWords() : null;
  let clearError = () =>
    setErrorNotice(({ times }) => ({
      isSo: false,
      times,
    }));
  let inputHasFocus = React.useCallback(() => {
    let documentNode = inputRef.current?.ownerDocument;
    return documentNode !== undefined && documentNode.activeElement === inputRef.current && documentNode.hasFocus();
  }, []);
  let resetField = React.useCallback(() => {
    setTooltipOpen(false);
    setFocusedByKeyboard(false);
    setAddressAtFocus(null);
    setDraft(null);
    setErrorNotice(({ times }) => ({
      isSo: false,
      times,
    }));
  }, []);
  let [checkFocusAfterBlur, setCheckFocusAfterBlur] = React.useState(false);
  let handleDocumentFocus = React.useEffectEvent(({ target }: FocusEvent) => {
    setCheckFocusAfterBlur(false);
    if (target !== inputRef.current) resetField();
  });
  React.useEffect(() => {
    let documentNode = checkFocusAfterBlur ? inputRef.current?.ownerDocument : undefined;
    documentNode?.addEventListener('focusin', handleDocumentFocus);
    return () => documentNode?.removeEventListener('focusin', handleDocumentFocus);
  }, [checkFocusAfterBlur]);
  let returnToGrid = React.useCallback(() => {
    let hadFocus = inputHasFocus();
    resetField();
    if (hadFocus) giveKeyboardToSheet();
  }, [inputHasFocus, resetField, giveKeyboardToSheet]);
  let editRevisionRef = React.useRef(0);
  let replaceOnFirstInputRef = React.useRef(false);
  let replaceOnFirstInput = React.useEffectEvent((event: InputEvent) => {
    let current = inputRef.current;
    if (current === null || !replaceOnFirstInputRef.current || !event.inputType.startsWith('insert')) return;
    replaceOnFirstInputRef.current = false;
    if (current.selectionStart !== current.value.length) return;
    if (event.data === null || !event.cancelable) return;
    event.preventDefault();
    editRevisionRef.current += 1;
    setDraft(event.data.replaceAll(/[\r\n]/g, '').slice(0, MAX_ADDRESS_FIELD_LENGTH));
    clearError();
  });
  React.useEffect(() => {
    let current = inputRef.current;
    current?.addEventListener('beforeinput', replaceOnFirstInput);
    return () => current?.removeEventListener('beforeinput', replaceOnFirstInput);
  }, []);
  let onPicked = React.useCallback(
    (name: string) => {
      leaveEntry();
      let revision = editRevisionRef.current;
      goToAddressAfterEvents(name, store, () => editRevisionRef.current === revision, returnToGrid);
    },
    [leaveEntry, store, returnToGrid],
  );
  let submitAddress = (typed: string) => {
    let revision = editRevisionRef.current;
    goToAddressAfterEvents(
      typed,
      store,
      () => inputHasFocus() && editRevisionRef.current === revision,
      (result) => {
        if (result === 'namesNoCells') {
          setErrorNotice(({ times }) => ({ isSo: true, times: times + 1 }));
          return;
        }
        if (result === 'gone' || store.getView().mode.kind === 'editing') returnToGrid();
      },
    );
  };
  let selectWhenFocused = (input: HTMLInputElement) => {
    let revision = editRevisionRef.current;
    setTimeout(() => {
      let isAllSelected = input.selectionStart === 0 && input.selectionEnd === input.value.length;
      if (inputHasFocus() && editRevisionRef.current === revision && !isAllSelected) input.select();
    });
  };
  let [isOpen, setIsOpen] = React.useState(false);
  let isTooltipOpen =
    words !== null ||
    (tooltipOpen && (addressAtFocus === null || (focusedByKeyboard && draft === null))) ||
    (coarsePointer && !isOpen && addressAtFocus !== null && draft === null);
  let [isTooWide, setIsTooWide] = React.useState(false);
  let showRangeMenu = namedRanges.length > 0 || menuProps.onPaneAsked !== null;
  useWholeAddressOnHover(
    isPolishOn ? (displayedAddress === '' ? ADDRESS_FIELD_EXAMPLE : displayedAddress) : undefined,
    showRangeMenu,
    inputRef,
    boxRef,
  );
  React.useLayoutEffect(() => {
    if (isTooltipOpen && inputRef.current !== null) setIsTooWide(isAddressTooWide(inputRef.current, displayedAddress));
  }, [isTooltipOpen, displayedAddress]);
  let showsWholeAddress = isTooWide && words === null && draft === null;
  return <span ref={boxRef} className="sheet-address-box" data-has-arrow={showRangeMenu || undefined} data-is-focus-by-key={focusedByKeyboard || undefined}><Tooltip content={words ??
          (showsWholeAddress
            ? <span dir="auto">{displayedAddress}</span>
            : addressFieldLabel())} detail={showsWholeAddress ? addressFieldLabel() : undefined} side="bottom" multiline={words !== null} open={isTooltipOpen} onOpenChange={setTooltipOpen}><input ref={inputRef} className="sheet-address-field" aria-label={addressFieldLabel()} title={IS_ANDROID_SHEET_BROWSER && displayedAddress !== '' ? addressFieldLabel() : undefined} {...{
            [ADDRESS_FIELD_ATTRIBUTE]: '',
          }} aria-invalid={words !== null} aria-describedby={words === null ? undefined : errorMessageId} spellCheck={false} autoComplete="off" autoCorrect="off" autoCapitalize="characters" enterKeyHint="go" maxLength={MAX_ADDRESS_FIELD_LENGTH} placeholder={draft === null ? undefined : ADDRESS_FIELD_EXAMPLE} value={displayedAddress} onChange={({ target }) => {
            replaceOnFirstInputRef.current = false;
            editRevisionRef.current += 1;
            setDraft(target.value);
            clearError();
          }} onFocus={({ currentTarget, relatedTarget }) => {
            editRevisionRef.current += 1;
            setFocusedByKeyboard(!pointerFocusedRef.current && hasKeyBroughtKeyboard(relatedTarget));
            if (draft === null) setAddressAtFocus(currentTarget.value);
            if (draft === null && (pointerFocusedRef.current || !IS_APPLE_SYSTEM_FONT)) currentTarget.select();
            else if (draft === null) selectWhenFocused(currentTarget);
            replaceOnFirstInputRef.current = draft === null;
          }} onBlur={({ relatedTarget, currentTarget }) => {
            pointerFocusedRef.current = false;
            replaceOnFirstInputRef.current = false;
            if (relatedTarget !== null) return resetField();
            return whenBlurredToNothingChecked(currentTarget, (isWindowFocused) =>
              isWindowFocused || draft === null ? resetField() : setCheckFocusAfterBlur(true),
            );
          }} onMouseDown={(event) => {
            if (isUnfinishedFormulaOpen) return;
            event.stopPropagation();
            pointerFocusedRef.current = !inputHasFocus();
            if (inputHasFocus()) replaceOnFirstInputRef.current = false;
            if (inputHasFocus() && event.buttons !== 0) setFocusedByKeyboard(false);
          }} onMouseUp={(event) => {
            if (pointerFocusedRef.current) event.preventDefault();
            pointerFocusedRef.current = false;
          }} onClick={() => {
            if (!isUnfinishedFormulaOpen && !inputHasFocus()) focusFromPointer();
          }} onKeyDown={(event) => {
            if (isAddressKeyComposing(event.nativeEvent)) {
              event.stopPropagation();
              return;
            }
            if (event.ctrlKey || /^(?:Arrow|Home$|End$)/.test(event.key)) replaceOnFirstInputRef.current = false;
            if (isOpen && event.key === 'Escape') return;
            if (event.key !== 'F6' && event.key !== 'Tab') event.stopPropagation();
            if (event.repeat || (event.key !== 'Enter' && event.key !== 'Escape')) return;
            event.preventDefault();
            if (event.key === 'Enter' && draft !== null && draft.trim() !== '') submitAddress(draft);
            else returnToGrid();
          }} /></Tooltip>{showRangeMenu &&
        <NamedRangePicker {...menuProps} box={boxRef} namedRanges={namedRanges} isOpen={isOpen} setIsOpen={setIsOpen} isDisabled={isUnfinishedFormulaOpen} onPicked={onPicked} />}<LiveAnnouncer words={words} timesSaid={errorNotice.times} /><span id={errorMessageId} hidden>{words}</span></span>;
}

/** The width `text` takes in a hidden copy put right after `element`, so it has the element's font. */
export function measureTextWidthAfter(element: Element, text: string): number {
  let copy = element.ownerDocument.createElement('span');
  ((copy.textContent = text), (copy.className = 'sheet-address-unseen-copy'), element.after(copy));
  let { width } = copy.getBoundingClientRect();
  return (copy.remove(), width);
}

export function isAddressTooWide(field: HTMLInputElement, address: string): boolean {
  let room = field.getBoundingClientRect().width - horizontalPaddingOf(getComputedStyle(field));
  return measureTextWidthAfter(field, address) > room;
}

/** What `showWholeAddress` makes room for. */
export interface WholeAddressShown {
  text: string;
  /** The box has the named ranges button beside the field. */
  hasArrow: boolean;
  isPointerCoarse: boolean;
}

/** Widens the address box in the formula row so `text` fits whole. */
export function showWholeAddress({ text, hasArrow, isPointerCoarse }: WholeAddressShown, field: HTMLInputElement | null, box: HTMLElement | null) {
  let formulaRow = box?.closest<HTMLElement>('.sheet-formula-row') ?? null;
  if (field === null || box === null || formulaRow === null) return;
  let textWidth = measureTextWidthAfter(field, text);
  if (textWidth === 0) return;
  let fieldWidth = Math.max(textWidth + horizontalPaddingOf(getComputedStyle(field)) + 1, isPointerCoarse ? ADDRESS_MIN_ROOM : 0),
    arrowWidth = (hasArrow ? box.querySelector('button') : null)?.getBoundingClientRect().width ?? 0,
    boxPadding = horizontalPaddingOf(getComputedStyle(box.closest('.sheet-address-before-formula') ?? box)),
    room = `${Math.ceil(boxPadding + fieldWidth + arrowWidth)}px`;
  if (formulaRow.style.getPropertyValue(ADDRESS_ROOM_PROPERTY) !== room) formulaRow.style.setProperty(ADDRESS_ROOM_PROPERTY, room);
}

/** Keeps the address box wide enough for `text` (none when `undefined`), except while a press in the formula row is held. */
export function useWholeAddressOnHover(
  text: string | undefined,
  hasArrow: boolean,
  fieldRef: React.RefObject<HTMLInputElement | null>,
  boxRef: React.RefObject<HTMLElement | null>,
) {
  let isPressHeldRef = React.useRef(!1),
    isPointerCoarse = useCoarsePointerMedia(),
    makeRoom = React.useCallback(() => {
      if (text === void 0 || isPressHeldRef.current) return;
      showWholeAddress(
        {
          text,
          hasArrow,
          isPointerCoarse,
        },
        fieldRef.current,
        boxRef.current,
      );
    }, [text, hasArrow, isPointerCoarse, fieldRef, boxRef]);
  React.useLayoutEffect(makeRoom, [makeRoom]);
  let makeRoomLater = React.useEffectEvent(makeRoom),
    isShown = text !== void 0;
  React.useEffect(() => {
    let formulaRow = isShown ? boxRef.current?.closest('.sheet-formula-row') : null;
    if (formulaRow === null || formulaRow === void 0) return;
    let doc = formulaRow.ownerDocument,
      controller = new AbortController(),
      { signal } = controller,
      captured = {
        capture: !0,
        signal,
      },
      onPointerDown = ({ button, ctrlKey, target }: PointerEvent) => {
        let isMainPress = button === 0 && !ctrlKey;
        isPressHeldRef.current = isMainPress && target instanceof Node && formulaRow.contains(target);
      },
      onPressEnd = () => {
        ((isPressHeldRef.current = !1), makeRoomLater());
      };
    (doc.addEventListener('pointerdown', onPointerDown, captured),
      doc.addEventListener('pointerup', onPressEnd, captured),
      doc.addEventListener('pointercancel', onPressEnd, captured),
      doc.defaultView?.addEventListener('blur', onPressEnd, {
        signal,
      }),
      doc.defaultView?.addEventListener('resize', () => makeRoomLater(), {
        signal,
      }),
      doc.fonts.addEventListener('loadingdone', () => makeRoomLater(), {
        signal,
      }));
    let fontWatch = new MutationObserver(() => makeRoomLater());
    return (
      fontWatch.observe(doc.documentElement, {
        attributeFilter: ['data-font'],
        subtree: !0,
      }),
      () => {
        (controller.abort(), fontWatch.disconnect());
      }
    );
  }, [isShown, boxRef]);
}

/** Highlights all the text of the active cell while `isOn`, where the browser has custom highlights. */
export function useActiveCellHighlight(cellsRef: React.RefObject<HTMLElement | null>, isOn: boolean) {
  React.useLayoutEffect(() => {
    let activeCell = isOn ? (cellsRef.current?.querySelector('.sheet-cell[data-is-active]') ?? null) : null,
      win = activeCell?.ownerDocument.defaultView ?? null;
    if (activeCell === null || win === null || !('highlights' in win.CSS)) return;
    let range = win.document.createRange();
    return (
      range.selectNodeContents(activeCell),
      win.CSS.highlights.set(ALL_TEXT_OF_CELL_CLASS, new win.Highlight(range)),
      () => void win.CSS.highlights.delete(ALL_TEXT_OF_CELL_CLASS)
    );
  });
}
export const addressFieldLabel = () =>
  translateMessage({
    defaultMessage: 'Go to cell or range',
    id: 'RNY/XAvKSR',
  });
export const addressNotFoundWords = () =>
  translateMessage({
    defaultMessage: 'Can’t find those cells. Check the address, like B4 or A1:C9, or the name of the named range.',
    id: '67fGi0G2GT',
  });
export const MAX_ADDRESS_FIELD_LENGTH = 255;
export const ADDRESS_FIELD_EXAMPLE = 'B3:D6';
export const ADDRESS_FIELD_ATTRIBUTE = 'data-is-address-field';
export const isAddressField = (target: EventTarget | null): boolean => target instanceof Element && target.hasAttribute(ADDRESS_FIELD_ATTRIBUTE);

export const horizontalPaddingOf = ({ paddingLeft, paddingRight }: Pick<CSSStyleDeclaration, 'paddingLeft' | 'paddingRight'>): number =>
  parseFloat(paddingLeft) + parseFloat(paddingRight);

export const ADDRESS_ROOM_PROPERTY = '--sheet-address-room-that-fits';

export const ADDRESS_MIN_ROOM = 40;

export const ALL_TEXT_OF_CELL_CLASS = 'sheet-all-text-of-cell';
export { isAddressComposing, isAddressKeyComposing } from './address-field-values.ts';
