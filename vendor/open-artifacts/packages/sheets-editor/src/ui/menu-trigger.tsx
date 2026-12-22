import { Menu } from '../kit/menu.tsx';
import { Icon } from '../kit/icon.tsx';
import { Button } from '../kit/button.tsx';
import type { ButtonProps } from '../kit/button.tsx';
import { sheetMessages } from '../i18n/sheet-messages.ts';
import { zoomPercent } from '../grid/zoom.ts';
import * as React from 'react';
import { InFormatMenuContext } from './toolbar-tooltip-values.ts';
export interface MenuCaretProps {
  /** Width and height of the caret, in pixels at the base rem. */
  room: number;
  className: string;
}
export function MenuCaret({ room, className }: MenuCaretProps) {
  const size = `calc(${room / 16}rem * var(--ui-rem-scale, 1))`;
  return <span className={`inline-flex shrink-0 items-center justify-center ${className}`} style={{
      width: size,
      height: size,
    }}><Icon customIcon={{
        name: 'caretDownSmall',
        viewBox: 16,
        paths: [
          {
            d: 'M6 7L8 9L10 7',
            strokeWidth: 1.25,
          },
        ],
      }} size="sm" /></span>;
}
export interface MenuTriggerButtonProps extends ButtonProps {
  ref?: React.Ref<HTMLElement>;
  children?: React.ReactNode;
  /** The caret after the button's words, or null for none; with an icon and no caret the button shows the icon alone. */
  chevron: keyof typeof MENU_CARETS | null;
}
export function MenuTriggerButton({ ref, id, children, chevron, ...buttonProps }: MenuTriggerButtonProps) {
  let icon = buttonProps.icon ?? !1;
  return <Menu.Trigger id={id} disabled={buttonProps.disabled} render={chevron === null && icon !== !1
        ? <Button ref={ref} {...buttonProps} icon={icon} aria-label={buttonProps['aria-label'] ?? ''} iconOnly={!0} tooltip={!1} />
        : <Button ref={ref} {...buttonProps}>{children}{chevron !== null && MENU_CARETS[chevron]}</Button>} />;
}
export interface ZoomPercentProps {
  zoom: number;
}
export function ZoomPercent({ zoom }: ZoomPercentProps) {
  return <span className="sheet-zoom-percent tabular-nums" data-widest={sheetMessages.zoomPercent(100)}>{sheetMessages.zoomPercent(zoomPercent(zoom))}</span>;
}

export interface ToolbarMenuCaretProps {
  className?: string;
}
/** The caret of a toolbar menu's button, stronger once the page is polished. */
export function ToolbarMenuCaret({ className = '' }: ToolbarMenuCaretProps) {
  let tone = React.useContext(InFormatMenuContext) ? 'text-secondary' : 'text-muted';
  return MenuCaret({
    room: 12,
    className: `${className} ${tone}`,
  });
}
export const MENU_CARETS = {
  toolbar: <ToolbarMenuCaret className="-mx-0.5" />,
  barAtSelection: MenuCaret({
    room: 16,
    className: 'opacity-60',
  }),
  closeToIcon: MenuCaret({
    room: 16,
    className: 'opacity-60 not-pointer-coarse:[@media(hover:hover)]:-ms-1.75',
  }),
  tab: <ToolbarMenuCaret />,
  headingOfColumn: MenuCaret({
    room: 12,
    className: 'sheet-records-caret',
  }),
  chipInCell: MenuCaret({
    room: 12,
    className: 'sheet-chip-caret align-top',
  }),
};
