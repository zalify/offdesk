import { sheetMessages } from '../i18n/sheet-messages.ts';
import { USE_MOBILE_KEYBOARD_HIDE } from '../agent/added-to-message-notices.tsx';
import { IS_ANDROID_SHEET_BROWSER } from '../agent/changes-by-agent-marks.tsx';
import { LAYER_ATTRIBUTE } from '../editor/text-looks.ts';
import { dispatchEscapeTo } from '../app/page-guards.ts';
import * as React from 'react';
import { watchCompositionAfterFocus } from './toolbar-tooltip-values.ts';
import { Popover } from '../kit/popover.tsx';
import type { PopoverPopupProps } from '../kit/popover.tsx';
import { wrapTabFocusInBar } from './dom-events.ts';
import { Menu } from '../kit/menu.tsx';
import type { MenuPopupProps, MenuSearchablePopupProps } from '../kit/menu.tsx';
import { ContextMenu } from '../kit/context-menu.tsx';
import { Dialog, AlertDialog } from '../kit/dialog.tsx';
import type { DialogPopupProps } from '../kit/dialog.tsx';
import type { PopupFinalFocus } from '../kit/popup-frame.tsx';
import type { CaretTarget } from '../tables/own-filter-bar-view.tsx';
import { TOOLTIP_TEXT_BREAK_CLASSES } from '../kit/tooltip-text.ts';
import {
  TOOLTIP_SURFACE_CLASSES,
  TOOLTIP_WRAP_CLASSES,
  TOOLTIP_ANIMATION_CLASSES,
  TOOLTIP_PADDING_CLASSES,
} from '../kit/tooltip.tsx';
/** The parts of a key press that tell whether it is a held key repeating. */
export type RepeatableKeyPress = Pick<KeyboardEvent, 'key' | 'repeat'>;
/** How a layer sits over the page: it takes the keys, sits beside what has them, or assists while they stay put. */
export type LayerMode = 'takes' | 'beside' | 'assists';
export interface LayerFocusOptions {
  /** The layer closed because something in it was chosen. */
  isAfterChoiceToo?: boolean;
  isDialog?: boolean;
}
/** Hands the caret back to the page after a layer; gives what should have it, or `false` to leave focus be. */
export type LayerFocusGiveBack = (options?: LayerFocusOptions) => CaretTarget;
/** Where focus goes when a layer closes: as for any popup, or worked out with the page's way of giving the caret back. */
export type LayerFinalFocus =
  | boolean
  | React.RefObject<HTMLElement | null>
  | ((giveBack: LayerFocusGiveBack) => boolean | HTMLElement | null | void);
/** What the page tells layers about where the caret goes and how the last press came. */
export interface LayerFocus {
  /** Puts the caret back where typing goes. */
  giveHome: () => void;
  /** What should have the caret after a layer closes, or `false`. */
  afterClose: () => CaretTarget;
  /** As `afterClose`, given what has focus as the popup closes. */
  afterPopup: (focused: Element | null, options: LayerFocusOptions) => CaretTarget;
  /** Focuses what `afterClose` gives. */
  giveAfterClose: () => void;
  wasPointerPressedLast: () => boolean;
  /** Whether focusing a field now would bring up the on-screen keyboard unasked. */
  wouldFocusFetchKeyboard: () => boolean;
}
export interface KeyboardHideButtonProps {
  name?: string;
  at?: 'top' | 'foot';
  /** Called instead of closing the layer the button is in. */
  onShut?: () => void;
}
export interface CaretGivingPopupProps extends React.ComponentPropsWithRef<'div'> {
  isOpen: boolean;
  /** Read once the popup closes; an element it gives gets the caret. */
  whatGetsCaret: () => unknown;
}
export interface LayerFocusAsked {
  finalFocus?: LayerFinalFocus;
  onFocusCapture?: React.FocusEventHandler<HTMLElement>;
}
/** The props a layer's popup takes to give the caret back when it closes. */
export interface LayerFocusProps {
  onFocusCapture: (event: React.FocusEvent<HTMLElement>) => void;
  finalFocus: PopupFinalFocus;
  render?: (props: React.ComponentPropsWithRef<'div'>, state: { open: boolean }) => React.ReactElement;
}
export interface LayerCardProps extends Omit<PopoverPopupProps, 'finalFocus'> {
  ref?: React.Ref<HTMLDivElement>;
  mode: LayerMode;
  /** Leaves the card's controls in the page's tab order while it is beside the page. */
  keepsTabStops?: boolean;
  isDialog?: boolean;
  finalFocus?: LayerFinalFocus;
}
export interface LayerMenuProps extends Omit<MenuPopupProps, 'finalFocus'> {
  ref?: React.Ref<HTMLDivElement>;
  finalFocus?: LayerFinalFocus;
}
export interface LayerMenuWithSearchProps extends Omit<MenuSearchablePopupProps, 'finalFocus'> {
  ref?: React.Ref<HTMLDivElement>;
  finalFocus?: LayerFinalFocus;
}
export interface LayerDialogProps extends Omit<DialogPopupProps, 'finalFocus'> {
  ref?: React.Ref<HTMLDivElement>;
  finalFocus?: LayerFinalFocus;
}
export function blockRepeatedEnterOrSpace(event: React.KeyboardEvent) {
  if (!isRepeatedEnterOrSpace(event)) return;
  event.preventDefault();
  event.stopPropagation();
}
export function blockRepeatedTyping(event: React.KeyboardEvent) {
  if (!event.repeat || event.key.length > 1) return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  event.preventDefault();
  event.stopPropagation();
}
export function KeyboardHideButton({ name = sheetMessages.close(), at = 'foot', onShut }: KeyboardHideButtonProps) {
  if (!(onShut === void 0 ? USE_MOBILE_KEYBOARD_HIDE : IS_ANDROID_SHEET_BROWSER)) return null;
  return <button type="button" tabIndex={-1} className={`sr-only [[data-presentation=sheet]_&]:hidden ${at === 'top' ? 'top-px' : 'bottom-px'}`} {...{
      [SHUTS_LAYER_ATTRIBUTE]: '',
    }} onClick={({ currentTarget }) => {
      let layer = currentTarget.closest(`[${LAYER_ATTRIBUTE}]`);
      if (onShut !== void 0) onShut();
      else if (layer !== null) dispatchEscapeTo(layer);
    }}>{name}</button>;
}
export function CaretGivingPopup({ isOpen, whatGetsCaret, ...divProps }: CaretGivingPopupProps) {
  let giveCaret = React.useEffectEvent(() => {
    let target = whatGetsCaret();
    if (!(target instanceof HTMLElement)) return;
    (queueMicrotask(() =>
      target.focus({
        preventScroll: !0,
      }),
    ),
      watchCompositionAfterFocus(target));
  });
  return (
    React.useLayoutEffect(() => (isOpen ? void 0 : giveCaret()), [isOpen]),
    (<div {...divProps} inert={!isOpen} />)
  );
}
export function useLayerFocus({ finalFocus, onFocusCapture }: LayerFocusAsked, isDialog = !1): LayerFocusProps {
  let { afterPopup } = useLayerFocusContext(),
    focusedInsideRef = React.useRef<EventTarget | null>(null),
    focusMovedTo = ({ activeElement, body }: Document = document): Element | null =>
      activeElement === body || activeElement === focusedInsideRef.current || activeElement?.matches('[data-base-ui-focus-guard]') === !0 ? null : activeElement,
    giveFocusBack = () =>
      typeof finalFocus === 'function' &&
      finalFocus((options) =>
        afterPopup(focusMovedTo(), {
          isDialog,
          ...options,
        }),
      );
  return {
    onFocusCapture: (event) => {
      ((focusedInsideRef.current = event.target), onFocusCapture?.(event));
    },
    finalFocus: typeof finalFocus === 'function' ? () => (!isDialog || focusMovedTo() === null) && giveFocusBack() : finalFocus,
    ...(isDialog && {
      render: (props: React.ComponentPropsWithRef<'div'>, { open }: { open: boolean }) =>
        <CaretGivingPopup {...props} isOpen={open} whatGetsCaret={giveFocusBack} />,
    }),
  };
}
export function LayerCard({ mode, keepsTabStops, isDialog, ...popupProps }: LayerCardProps) {
  let focusProps = useLayerFocus(
      {
        finalFocus: callFocusGetter,
        ...popupProps,
      },
      isDialog,
    ),
    children = mode === 'takes' ? withKeyboardHide(popupProps.children, popupProps.closeLabel) : popupProps.children,
    layerProps = {
      ...popupProps,
      children,
      [LAYER_ATTRIBUTE]: mode,
    };
  if (mode === 'takes')
    return <Popover.Popup onKeyDown={wrapTabFocusInBar} {...layerProps} {...focusProps} />;
  let popup = <Popover.Popup {...layerProps} data-has-tab-stops-hidden={keepsTabStops === !0 ? void 0 : ''} initialFocus={!1} finalFocus={!1} keepFocus={!0} />;
  if (keepsTabStops === !0) return popup;
  return <div className="contents" data-holds-tab-stops-to-hide={!0}>{popup}</div>;
}
export const isRepeatedEnterOrSpace = ({ key, repeat }: RepeatableKeyPress) => repeat && (key === 'Enter' || key === ' ');

export const LayerFocusContext = React.createContext<LayerFocus>({
  giveHome: () => {},
  afterClose: () => !1,
  afterPopup: () => !1,
  giveAfterClose: () => {},
  wasPointerPressedLast: () => !1,
  wouldFocusFetchKeyboard: () => !1,
});

export const useLayerFocusContext = (): LayerFocus => React.useContext(LayerFocusContext);

export const SHUTS_LAYER_ATTRIBUTE = 'data-shuts-layer';

export const withKeyboardHide = (children: React.ReactNode, closeLabel?: string): React.ReactElement =>
  <>{children}<KeyboardHideButton name={closeLabel} /></>;

export const callFocusGetter = (giveBack: LayerFocusGiveBack): CaretTarget => giveBack();

export const TAKES_KEYS_PROPS = {
  [LAYER_ATTRIBUTE]: 'takes',
};

export const TAKES_KEYS_BACKDROP_PROPS = {
  ...TAKES_KEYS_PROPS,
  backdropClassName: 'data-[closed]:pointer-events-none',
};

export const layerPopupProps = <Props extends LayerFocusAsked>(props: Props) => ({
  onKeyDownCapture: blockRepeatedEnterOrSpace,
  ...props,
  ...useLayerFocus(props),
  ...TAKES_KEYS_PROPS,
});

export const Layers = {
  Card: LayerCard,
  Menu: function (props: LayerMenuProps) {
    return <Menu.Popup {...layerPopupProps(props)}>{withKeyboardHide(props.children)}</Menu.Popup>;
  },
  Submenu: (props: MenuPopupProps) =>
    <Menu.Popup onKeyDownCapture={blockRepeatedEnterOrSpace} {...props} />,
  MenuWithSearch: function (props: LayerMenuWithSearchProps) {
    return <Menu.SearchablePopup {...layerPopupProps(props)}>{(...query) => withKeyboardHide(props.children(...query))}</Menu.SearchablePopup>;
  },
  ContextMenu: function (props: LayerMenuProps) {
    return <ContextMenu.Popup {...layerPopupProps(props)}>{withKeyboardHide(props.children)}</ContextMenu.Popup>;
  },
  Dialog: function (props: LayerDialogProps) {
    let focusProps = useLayerFocus(
      {
        finalFocus: callFocusGetter,
        ...props,
      },
      !0,
    );
    return <Dialog.Popup {...props} {...focusProps} {...TAKES_KEYS_BACKDROP_PROPS} />;
  },
  AlertDialog: function (props: LayerDialogProps) {
    let focusProps = useLayerFocus(
      {
        finalFocus: callFocusGetter,
        ...props,
      },
      !0,
    );
    return <AlertDialog.Popup {...props} {...focusProps} {...TAKES_KEYS_BACKDROP_PROPS} />;
  },
};

export const INFO_TIP_POPUP_CLASS = `${TOOLTIP_SURFACE_CLASSES} ${TOOLTIP_WRAP_CLASSES} ${TOOLTIP_ANIMATION_CLASSES}`;

export const INFO_TIP_TEXT_CLASS = `block text-pretty outline-none focus-visible:outline-hidden forced-colors:focus-visible:-outline-offset-2 ${TOOLTIP_PADDING_CLASSES} ${TOOLTIP_TEXT_BREAK_CLASSES}`;
