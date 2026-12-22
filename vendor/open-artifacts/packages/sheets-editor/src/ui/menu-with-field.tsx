import { useUiWindow } from '../kit/theme.tsx';
import type { PagePoint } from '../comments/page-comments.ts';
import type { MenuCommand } from './search-menu/matching.ts';
import * as React from 'react';
import { listenForKeysToHandOff } from './keyboard-handoff.ts';
import { useCoarsePointerMedia } from '../app/media-queries.ts';
import { Layers } from './repeated-key-guards.tsx';
import type { LayerMenuProps } from './repeated-key-guards.tsx';
import { watchCompositionAfterFocus } from './toolbar-tooltip.tsx';
import { ENABLED_MENU_ITEM_SELECTOR } from './toolbar/font-size-field.tsx';
import { isAddressKeyComposing } from './address-field.tsx';
import { MenuItemWithWhyOff } from './menu-item-why-off.tsx';
/** What Enter in a menu field did: the menu stays open, shuts, or lights the row that is out of use. */
export type MenuFieldEntered = 'stay' | 'shut' | 'lightOutOfUse';
/** The field at the top of a menu: what is typed in it, and the rows that typing finds. */
export interface MenuField {
  /** Placeholder and accessible name of the field. */
  name: string;
  typed: string;
  onTyped: (typed: string) => void;
  takesCaretAtFirst: boolean;
  /** The rows found for what is typed, or null when nothing is typed. */
  renderRowsFor: (typed: string) => React.ReactNode;
  onEntered: (typed: string) => MenuFieldEntered;
  onShutByEnter: () => void;
  hasRowsAtRest?: boolean;
  isOverNumbers?: boolean;
  /** What a screen reader says for the field, when it differs from the placeholder. */
  nameSaid?: string;
  mostUnits?: number;
  onPastedWithNothingTyped?: (event: ClipboardEvent) => void;
}
/** Where the pointer came to rest over the menu; 'somewhere' until it moves again. */
export type PointerRest = PagePoint | 'somewhere' | null;
/** What a key pressed in a menu with a field does. */
export type MenuFieldKeyAction = 'backToField' | 'typeInField' | 'typeSpace' | 'pastLitRow' | 'nothing' | 'enter';
/** What a key press in a menu with a field is read from. */
export interface MenuFieldKeyPress {
  key: string;
  isInField: boolean;
  isOnFirstRow: boolean;
  isRowAfterLitRow: boolean;
  isOnRowWithOpenList: boolean;
  isOnRowOfMenuItself: boolean;
  isWrittenFromRight: boolean;
  isAnythingTyped: boolean;
  isWithModifier: boolean;
  isShiftHeld: boolean;
  isOfInputMethod: boolean;
  isHeldDown: boolean;
}
export interface MenuFieldMaxLengthProps {
  /** Most UTF-16 units the field takes. */
  mostUnits: number;
}
export function MenuFieldMaxLength({ mostUnits }: MenuFieldMaxLengthProps) {
  const markerRef = React.useRef<HTMLSpanElement>(null);
  React.useLayoutEffect(() => {
    const field = markerRef.current?.closest('[role="menu"]')?.querySelector('input') ?? null;
    if (field !== null) field.maxLength = mostUnits;
  }, [mostUnits]);
  return <span ref={markerRef} hidden />;
}
export interface OnMenuOpenedProps {
  onOpened: () => void;
}
export function OnMenuOpened({ onOpened }: OnMenuOpenedProps) {
  React.useLayoutEffect(onOpened, [onOpened]);
  return null;
}
export interface MenuKeyboardTakerProps {
  onShut: () => void;
}
/** Gives the menu the keys pressed while the caret is still outside it, so a menu opened by pointer answers the keyboard at once. */
export function MenuKeyboardTaker({ onShut }: MenuKeyboardTakerProps) {
  let markerRef = React.useRef<HTMLSpanElement>(null);
  let shut = React.useEffectEvent(onShut);
  React.useLayoutEffect(() => {
    let menu = markerRef.current?.closest<HTMLElement>('[role="menu"]') ?? null;
    if (menu === null || menu.contains(menu.ownerDocument.activeElement)) return;
    let ownDocument = menu.ownerDocument;
    return listenForKeysToHandOff(ownDocument, {
      holds: (target) => target instanceof Element && target.closest('[role="menu"]') !== null,
      takes: (event) => !isClipboardKey(event),
      takeKeyboard() {
        menu.focus({
          preventScroll: true,
        });
        return menu.contains(ownDocument.activeElement);
      },
      shut,
    });
  }, []);
  return <span ref={markerRef} hidden />;
}
export const menuItemOf = (node: EventTarget | null): Element | null => (node instanceof Element ? node.closest('[role^="menuitem"]') : null);
export function pointerAtRest(restPoint: PointerRest, point: PagePoint, staysAtRest = false): PointerRest {
  if (restPoint === null) return null;
  if (restPoint === 'somewhere') return point;
  if (staysAtRest) return restPoint;
  return Math.hypot(point.x - restPoint.x, point.y - restPoint.y) < POINTER_REST_DISTANCE ? restPoint : null;
}
export function menuFieldKeyAction(press: MenuFieldKeyPress): MenuFieldKeyAction | null {
  if (press.isOfInputMethod) return null;
  if (press.key === (press.isWrittenFromRight ? 'ArrowRight' : 'ArrowLeft') && press.isOnRowOfMenuItself) return 'backToField';
  if (press.isWithModifier) return null;
  if (press.key === 'ArrowUp' && press.isOnFirstRow && !press.isShiftHeld) return 'backToField';
  if (press.isOnRowWithOpenList && press.key.length === 1 && press.key !== ' ') return 'typeInField';
  if (!press.isAnythingTyped) return null;
  if (press.key === ' ' && !press.isInField) return 'typeSpace';
  if (press.key === 'ArrowDown' && press.isInField && press.isRowAfterLitRow && !press.isShiftHeld) return 'pastLitRow';
  if (press.key !== 'Enter' || press.isShiftHeld) return null;
  if (!press.isInField) return null;
  return press.isHeldDown ? 'nothing' : 'enter';
}
export function rowAfterLitRow(rows: HTMLElement[]) {
  const litIndex = rows.findIndex(({ classList }) => classList.contains('sheet-row-under-enter'));
  return litIndex === -1 ? null : (rows[litIndex + 1] ?? null);
}
export function applyMenuFieldKeyAction(action: MenuFieldKeyAction, event: React.KeyboardEvent, field: HTMLInputElement | null) {
  if (action !== 'typeInField') event.preventDefault();
  event.stopPropagation();
  if (action === 'typeSpace' || action === 'typeInField' || action === 'backToField')
    field?.focus({
      preventScroll: true,
    });
}
export interface MenuWithFieldProps extends LayerMenuProps {
  field: MenuField | null;
}
/** What a menu with a field and its rows at rest look like when drawn elsewhere. */
export type MenuWithFieldRender = (menu: { field: MenuField | null; atRest: React.ReactNode }) => React.ReactNode;
/** A menu that may have a field at the top; what is typed there replaces its rows with the rows found. */
export function MenuWithField({ field, children, onKeyDownCapture, ...popupProps }: MenuWithFieldProps) {
  let focusedField = React.useRef<HTMLInputElement | null>(null),
    heldMenuRef = React.useRef<HTMLElement | null>(null),
    pointerRef = React.useRef<PagePoint | null>(null),
    restPointRef = React.useRef<PointerRest>(null),
    hasPointerLeftItemRef = React.useRef(!1),
    forgetPointer = React.useCallback(() => {
      ((pointerRef.current = null), (restPointRef.current = null));
    }, []),
    markPointerAtRest = (menu: HTMLElement, restPoint: PointerRest) => {
      ((restPointRef.current = restPoint), menu.toggleAttribute(POINTER_AT_REST_ATTRIBUTE, restPoint !== null));
    },
    markRestWherePointerIs = (menu: HTMLElement) => {
      ((hasPointerLeftItemRef.current = !1), markPointerAtRest(menu, pointerRef.current ?? 'somewhere'));
    },
    ownWindow = useUiWindow(),
    isPointerCoarse = useCoarsePointerMedia(),
    isNothingTyped = field === null || field.typed === '';
  React.useLayoutEffect(() => {
    if (!isNothingTyped) return;
    ((pointerRef.current = null),
      (restPointRef.current = null),
      heldMenuRef.current?.removeAttribute(POINTER_AT_REST_ATTRIBUTE));
  }, [isNothingTyped]);
  let renderOverride = React.use(MenuWithFieldRenderContext);
  if (renderOverride !== null)
    return renderOverride({
      field,
      atRest: children,
    });
  if (field === null)
    return <Layers.ContextMenu {...popupProps} onKeyDownCapture={onKeyDownCapture}>{children}</Layers.ContextMenu>;
  let { name, typed, onTyped, takesCaretAtFirst, renderRowsFor, onEntered, onShutByEnter } = field,
    rowsFound = renderRowsFor(typed);
  return <Layers.MenuWithSearch {...popupProps} className={`sheet-menu-with-field ${field.isOverNumbers === !0 ? 'sheet-menu-of-numbers' : ''} ${typeof popupProps.className === 'string' ? popupProps.className : ''}`} onPointerMoveCapture={(event) => {
      let { clientX: x, clientY: y } = event;
      pointerRef.current = {
        x,
        y,
      };
      let isOnHighlightedItem =
        !hasPointerLeftItemRef.current && menuItemOf(event.target)?.hasAttribute('data-highlighted') === !0;
      if (
        (markPointerAtRest(
          event.currentTarget,
          pointerAtRest(
            restPointRef.current,
            {
              x,
              y,
            },
            isOnHighlightedItem,
          ),
        ),
        restPointRef.current !== null)
      )
        event.stopPropagation();
    }} onPointerOutCapture={({ target, relatedTarget }) => {
      if (menuItemOf(target) !== menuItemOf(relatedTarget)) hasPointerLeftItemRef.current = !0;
    }} onMouseMoveCapture={(event) => {
      if (restPointRef.current !== null) event.stopPropagation();
    }} onInputCapture={({ currentTarget: menu }) => {
      (markRestWherePointerIs(menu), (heldMenuRef.current = menu));
    }} searchLabel={name} fieldFocusOnOpen={takesCaretAtFirst} onFocus={(event) => {
      popupProps.onFocus?.(event);
      let fieldElement = event.currentTarget.querySelector('input');
      if (
        event.target === fieldElement &&
        event.relatedTarget instanceof Element &&
        event.relatedTarget.closest('[role^="menuitem"]') !== null
      )
        markRestWherePointerIs(event.currentTarget);
      if (event.target === fieldElement && fieldElement !== focusedField.current)
        ((focusedField.current = fieldElement), watchCompositionAfterFocus(event.currentTarget));
      if (event.target !== event.currentTarget) return;
      let cameFromOpenPopup = event.relatedTarget instanceof Element && event.relatedTarget.hasAttribute('data-popup-open');
      if (typed !== '' && !cameFromOpenPopup && !isPointerCoarse)
        fieldElement?.focus({
          preventScroll: !0,
        });
    }} query={typed} onQueryChange={onTyped} onKeyDownCapture={(event) => {
      if ((onKeyDownCapture?.(event), event.isPropagationStopped())) return;
      let fieldElement = event.currentTarget.querySelector('input'),
        rowAfterLit =
          event.key === 'ArrowDown' && !isPointerCoarse
            ? rowAfterLitRow([...event.currentTarget.querySelectorAll<HTMLElement>(ENABLED_MENU_ITEM_SELECTOR)])
            : null,
        action = menuFieldKeyAction({
          key: event.key,
          isInField: event.target === fieldElement,
          isOnFirstRow:
            event.target === event.currentTarget.querySelector(ENABLED_MENU_ITEM_SELECTOR) ||
            event.target === event.currentTarget.querySelector(MENU_ITEM_SELECTOR),
          isRowAfterLitRow: rowAfterLit !== null,
          isOnRowWithOpenList: event.target instanceof Element && isRowWithOpenList(event.currentTarget, event.target),
          isOnRowOfMenuItself:
            event.target instanceof Element &&
            event.target !== fieldElement &&
            event.target.closest('[role="menu"]') === event.currentTarget,
          isWrittenFromRight: ownWindow?.getComputedStyle(event.currentTarget).direction === 'rtl',
          isAnythingTyped: rowsFound !== null,
          isWithModifier: event.altKey || event.ctrlKey || event.metaKey,
          isShiftHeld: event.shiftKey,
          isOfInputMethod: isAddressKeyComposing(event.nativeEvent),
          isHeldDown: event.repeat,
        }),
        isSpaceForRow =
          field.isOverNumbers === !0 ||
          (event.target instanceof Element && event.target.hasAttribute('data-is-switch'));
      if (action === null || (action === 'typeSpace' && isSpaceForRow)) return;
      if (action === 'typeSpace') onTyped(`${typed} `);
      if ((applyMenuFieldKeyAction(action, event, fieldElement), action === 'pastLitRow'))
        rowAfterLit?.focus({
          focusVisible: !0,
        });
      if (action !== 'enter') return;
      if (onEntered(typed) === 'shut') onShutByEnter();
    }}>{() =>
      (<><OnMenuOpened onOpened={forgetPointer} />{field.nameSaid !== void 0 &&
            <MenuFieldLabel name={field.nameSaid} />}{field.mostUnits !== void 0 &&
            <MenuFieldMaxLength mostUnits={field.mostUnits} />}{rowsFound ?? children}</>)}</Layers.MenuWithSearch>;
}
/** What a row of a command shows. */
export type CommandOfRow = Pick<MenuCommand, 'id' | 'label' | 'icon' | 'isUnderEnter' | 'isTicked' | 'whyNot'>;
export interface CommandRowsProps<Command extends CommandOfRow> {
  commands: readonly Command[];
  isPointerCoarse: boolean;
  /** The second line of a row, or null for none. */
  describe: (command: Command) => string | null;
  /** Called with whether the row was taken by key rather than by pointer. */
  onTaken: (command: Command, isByKey: boolean) => void;
  onPointedAt?: (command: Command, isPointedAt: boolean) => void;
  hintOf?: (command: Command) => string | null;
  /** The rows are choices of one setting, ticked as radio rows. */
  isOneChoice?: boolean;
}
/** The rows of a menu for a list of commands, each out of use with the reason it is. */
export function CommandRows<Command extends CommandOfRow>(props: CommandRowsProps<Command>) {
  let { commands, isPointerCoarse, describe, onTaken, onPointedAt } = props;
  let { hintOf = null, isOneChoice = false } = props;
  return <>{commands.map((command) => {
      let { id, label, icon, isUnderEnter, isTicked, whyNot } = command;
      let description = describe(command);
      let hint = whyNot === null ? (hintOf?.(command) ?? null) : null;
      return (<MenuItemWithWhyOff key={id} icon={icon} {...(hint !== null && {
            hint,
          })} {...(isTicked !== undefined && {
            checked: isTicked,
          })} {...(isTicked !== undefined &&
            isOneChoice && {
              checkedRole: 'radio',
            })} {...(description !== null && {
            description,
            descriptionDir: 'auto',
          })} {...(isUnderEnter === true && {
            className: 'sheet-row-under-enter',
          })} disabled={whyNot !== null} whyOff={whyNot} isPointerCoarse={isPointerCoarse} {...(onPointedAt !== undefined && {
            onFocus: () => onPointedAt(command, true),
            onBlur: () => onPointedAt(command, false),
            onPointerMove: () => onPointedAt(command, true),
            onPointerLeave: () => onPointedAt(command, false),
          })} onClick={(event) => onTaken(command, event.detail === 0)}>{label}</MenuItemWithWhyOff>);
    })}</>;
}
export interface MenuFieldLabelProps {
  name: string;
}
/** Gives the field of the menu it is in an accessible name of its own. */
export function MenuFieldLabel({ name }: MenuFieldLabelProps) {
  let markerRef = React.useRef<HTMLSpanElement>(null);
  return (
    React.useLayoutEffect(() => {
      markerRef.current?.closest('[role="menu"]')?.querySelector('input')?.setAttribute('aria-label', name);
    }),
    (<span ref={markerRef} hidden={!0} />)
  );
}
export const NOT_DISABLED_SELECTOR = ':not([aria-disabled="true"])';
export const MENU_ITEM_SELECTOR = '[role^="menuitem"]';
export const MenuWithFieldRenderContext = React.createContext<MenuWithFieldRender | null>(null);
export const isClipboardKey = (event: Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey' | 'metaKey' | 'ctrlKey' | 'altKey'>) => {
  if (/^(Paste|Copy|Cut)$/.test(event.key)) return true;
  if (event.key === 'Insert') return event.shiftKey || event.ctrlKey;
  const letter = /^[\x20-\x7e]$/.test(event.key) ? event.key.toLowerCase() : event.code.replace(/^Key/, '').toLowerCase();
  const isClipboardLetter = event.shiftKey ? letter === 'v' : /^[acvx]$/.test(letter);
  return (event.ctrlKey || event.metaKey) && !event.altKey && isClipboardLetter;
};
export const POINTER_REST_DISTANCE = 4;
export const POINTER_AT_REST_ATTRIBUTE = 'data-is-pointer-at-rest';
export const isRowWithOpenList = (menu: Element, row: Element) =>
  row.closest('[role="menu"]') === menu && row.getAttribute('aria-expanded') === 'true';

