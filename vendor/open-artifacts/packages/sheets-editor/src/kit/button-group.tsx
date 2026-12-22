import * as React from 'react';
import { Button, type ButtonProps, type ButtonSize, type ButtonVariant } from './button.tsx';
import { cn } from './cn.ts';
import type { IconName, IconSize } from './icon.tsx';
import { Menu, type MenuPopupProps } from './menu.tsx';

/** Where a button sits in a joined group: its corners on the inside are square. */
export type JoinedPlace = 'start' | 'middle' | 'end';
/** What a button group tells the buttons in it. */
export interface ButtonGroupShared {
  size?: ButtonSize;
  buttonVariant: ButtonVariant;
  /** Whether every button takes the group's variant, whatever its own. */
  enforceVariant: boolean;
  joined?: JoinedPlace;
}
export const ButtonGroupContext = React.createContext<ButtonGroupShared | null>(null);

/** Keeps a button no wider than the room it is in. */
export const BUTTON_CAP_CLASS = 'max-w-full';
/** Lets a button that sets its own height grow past the room it is in. */
export const BUTTON_WRAP_OFF_CLASS = 'max-w-none';
const BUTTON_HEIGHT_UTILITY =
  /^(?:h-|max-h-|size-|p[ytb]?-|aspect-|whitespace-|border(?:-[ytb])?(?:$|-(?:[1-9]|0\.|\[[\d.]|[[(]length))|truncate$|text-ellipsis$|line-clamp-|text-nowrap$|sr-only$|\[(?:height|block-size|padding(?:-block|-top|-bottom)?|border(?:-width)?|aspect-ratio|white-space):)/;
const BUTTON_HEIGHT_STYLE =
  /^(?:height|blockSize|padding(?:Block|Top|Bottom|$)|border(?:Block(?:Start|End)?|Top|Bottom)?(?:Width)?$|aspectRatio|whiteSpace)/;
const BUTTON_POSITION_UTILITY = /^(?:-m[xselr]?-|m[xselr]?-[[(]|absolute$|fixed$|\[(?:margin|position))/;
const BUTTON_POSITION_STYLE = /^(?:margin(?:Inline|Left|Right|$)|position)/;
/** Variants that style something other than the button itself. */
const DECORATION_VARIANT_PATTERN = /^(?:before|after|placeholder|\*\*?|ui-.*|\[&(?:[_>+~]|::).*)$/;
const JOINED_CLASSES: Readonly<Record<JoinedPlace, string>> = {
  start: 'rounded-e-none',
  middle: 'rounded-none',
  end: 'rounded-s-none',
};

/** The `data-size` a control of this size carries; none at the usual size. */
export function getSizeAttribute(size: ButtonSize | undefined): { 'data-size'?: ButtonSize } {
  return size
    ? {
        'data-size': size,
      }
    : {};
}
/** The variants of a utility class and the utility itself, split at colons outside brackets. */
function classVariants(className: string): string[] {
  let parts = [''],
    depth = 0;
  for (let character of className)
    if (((depth += '[('.includes(character) ? 1 : '])'.includes(character) ? -1 : 0), character === ':' && depth === 0)) parts.push('');
    else parts[parts.length - 1] += character;
  return parts;
}
function hasButtonLayoutOverride(
  utility: RegExp,
  styleKey: RegExp,
  className: string | undefined,
  style: React.CSSProperties | undefined,
): boolean {
  return (
    (className ?? '').split(/\s+/).some((name) => {
      let variants = name.includes(':') ? classVariants(name) : [name],
        last = variants.pop() ?? '';
      return utility.test(last.replace(/^!|!$/g, '')) && !variants.some((variant) => DECORATION_VARIANT_PATTERN.test(variant));
    }) || Object.entries(style ?? {}).some(([key, value]) => value !== void 0 && value !== null && styleKey.test(key))
  );
}
/** Whether a class name or style sets a button's height. */
export function overridesButtonHeight(className: string | undefined, style: React.CSSProperties | undefined): boolean {
  return hasButtonLayoutOverride(BUTTON_HEIGHT_UTILITY, BUTTON_HEIGHT_STYLE, className, style);
}
/** Whether a class name or style places a button by margin or position. */
export function overridesButtonPosition(className: string | undefined, style: React.CSSProperties | undefined): boolean {
  return hasButtonLayoutOverride(BUTTON_POSITION_UTILITY, BUTTON_POSITION_STYLE, className, style);
}
/** The size of the caret on a menu button of this size. */
export function menuCaretSize(size: ButtonSize | undefined): IconSize {
  return size === undefined || size === 'lg' ? 'sm' : 'xs';
}

export type GroupButtonProps = ButtonProps;
/** A button that takes its size, variant and joined corners from the group it is in. */
export const GroupButton = React.forwardRef<HTMLElement, GroupButtonProps>(function GroupButton(
  { variant, size, pressed, className, ...props },
  ref,
) {
  const group = React.useContext(ButtonGroupContext);
  const shown = (group?.enforceVariant === true ? group.buttonVariant : (variant ?? group?.buttonVariant)) ?? 'secondary';
  return (
    <Button
      {...props}
      ref={ref}
      pressed={pressed}
      size={size ?? group?.size}
      variant={shown}
      className={cn(group?.joined === undefined ? null : JOINED_CLASSES[group.joined], className)}
    />
  );
});

/** A row of a menu given as data: an action, a checkbox row, or a submenu of more rows. */
export interface ItemsMenuItem {
  icon?: IconName | React.ReactNode;
  /** Unnamed rows are left for the icon to tell. */
  label: string | undefined;
  disabled?: boolean;
  onSelect?(event: React.MouseEvent<HTMLElement>): void;
  shortcut?: string;
  checked?: boolean;
  checkedRole?: 'checkbox' | 'radio';
  keepOpen?: boolean;
  items?: ItemsMenuItem[];
}
export interface ItemsMenuProps {
  items: readonly ItemsMenuItem[];
  /** What the trigger shows. */
  icon: React.ReactNode;
  iconOnly?: boolean;
  'aria-label': string;
  /** Announced while the trigger is busy. */
  busyLabel?: string;
  tooltip?: boolean | string;
  disabled?: boolean;
  className?: string;
  style?: React.CSSProperties;
  side?: MenuPopupProps['side'];
  align?: MenuPopupProps['align'];
  collisionPadding?: MenuPopupProps['collisionPadding'];
  finalFocus?: MenuPopupProps['finalFocus'];
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}
function ItemsMenuRows({ items }: { items: readonly ItemsMenuItem[] }) {
  return (
    <>
      {items.map((item, index) =>
        item.items === undefined ? (
          <Menu.Item
            key={index}
            icon={item.icon}
            disabled={item.disabled}
            shortcut={item.shortcut}
            checked={item.checked}
            checkedRole={item.checkedRole}
            keepOpen={item.keepOpen}
            onClick={(event) => item.onSelect?.(event)}
          >
            {item.label}
          </Menu.Item>
        ) : (
          <Menu.Submenu key={index}>
            <Menu.SubmenuTrigger icon={item.icon} disabled={item.disabled}>
              {item.label}
            </Menu.SubmenuTrigger>
            <Menu.Popup>
              <ItemsMenuRows items={item.items} />
            </Menu.Popup>
          </Menu.Submenu>
        ),
      )}
    </>
  );
}
/** A button that opens a menu of the rows it is given. */
export function ItemsMenu({
  items,
  icon,
  iconOnly = false,
  'aria-label': label,
  busyLabel,
  tooltip,
  disabled,
  className,
  style,
  side,
  align,
  collisionPadding,
  finalFocus,
  open,
  onOpenChange,
}: ItemsMenuProps) {
  return (
    <Menu.Root open={open} onOpenChange={(isOpen) => onOpenChange?.(isOpen)}>
      <Menu.Trigger
        disabled={disabled}
        render={
          <GroupButton
            icon={icon}
            iconOnly={iconOnly}
            aria-label={label}
            busyLabel={busyLabel}
            tooltip={tooltip}
            disabled={disabled}
            className={className}
            style={style}
          />
        }
      />
      <Menu.Popup side={side} align={align} collisionPadding={collisionPadding} finalFocus={finalFocus}>
        <ItemsMenuRows items={items} />
      </Menu.Popup>
    </Menu.Root>
  );
}
