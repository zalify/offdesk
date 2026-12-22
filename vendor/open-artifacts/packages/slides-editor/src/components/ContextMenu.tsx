/**
 * A right-click menu around any element, built on Base UI's context menu.
 * Items are the UI kit's menu items (they share Base UI's menu parts).
 */

import { ContextMenu as BaseContextMenu } from '@base-ui/react/context-menu';
import { useRef, type HTMLAttributes, type ReactNode } from 'react';
import { MenuTreeProvider, POPUP_CLASS, useMenuShortcutPopup } from '@openartifactsai/ui';

/** How a context menu closed: the Escape key, a row chosen, or anything else (an outside press, the focus leaving). */
export type MenuCloseReason = 'escape' | 'pick' | undefined;

/** Props of {@link ContextMenu}. */
export interface ContextMenuProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  /** The area that opens the menu on right-click (or long press). */
  children: ReactNode;
  /** Menu items; nothing opens when null. */
  menu: ReactNode | null;
  /** Called as the menu opens (e.g. to select what was right-clicked). */
  onOpen?: () => void;
  /** Called as the menu opens and closes. */
  onOpenChange?: (open: boolean) => void;
  /**
   * Where the focus goes as the menu closes, told how it closed: an element,
   * null to leave the focus alone, or undefined for where it was before.
   */
  finalFocus?: (reason: MenuCloseReason) => HTMLElement | null | undefined;
}

/** Wraps `children` in an area with a context menu. Its rows' chords work while it is open. */
export function ContextMenu({ children, menu, onOpen, onOpenChange, finalFocus, ...rest }: ContextMenuProps): ReactNode {
  const { tree, popupProps } = useMenuShortcutPopup();
  const closed = useRef<MenuCloseReason>(undefined);
  if (!menu) return <div {...rest}>{children}</div>;
  return (
    <BaseContextMenu.Root
      onOpenChange={(open, details) => {
        if (open) {
          closed.current = undefined;
          onOpen?.();
        } else closed.current = details.reason === 'escape-key' ? 'escape' : details.reason === 'item-press' ? 'pick' : undefined;
        onOpenChange?.(open);
      }}
    >
      <BaseContextMenu.Trigger {...rest}>{children}</BaseContextMenu.Trigger>
      <BaseContextMenu.Portal>
        <BaseContextMenu.Positioner className="z-[1000]">
          <BaseContextMenu.Popup
            className={POPUP_CLASS}
            {...popupProps}
            finalFocus={
              finalFocus
                ? () => {
                    const target = finalFocus(closed.current);
                    return target === undefined ? true : target === null ? false : target;
                  }
                : undefined
            }
          >
            <MenuTreeProvider value={tree}>{menu}</MenuTreeProvider>
          </BaseContextMenu.Popup>
        </BaseContextMenu.Positioner>
      </BaseContextMenu.Portal>
    </BaseContextMenu.Root>
  );
}
