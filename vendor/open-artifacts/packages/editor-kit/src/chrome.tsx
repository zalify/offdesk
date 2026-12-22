/**
 * Primitives of the editor chrome (Design, Slides and Whiteboard): floating
 * cards (12px radius, hairline ring, soft shadow), 28px / 32px / 36px ghost
 * controls (pressed = blue-soft), icon-only tool buttons, dark tooltips with
 * key chips, menus (14px radius, 28px rows, submenus included), popovers
 * and color swatch rows.
 *
 * Menus and popovers take a `mark` (a `data-*` attribute their popup
 * carries, e.g. so a board surface starts no gesture on it) and a
 * `popupBase` (classes in place of {@link POPUP}) for editors whose popups
 * look different.
 *
 * Styled with the editor's chrome tokens (`bg-chrome`, `text-chrome-fg`,
 * `bg-chrome-hover`, `bg-chrome-pressed`, `text-chrome-accent`,
 * `shadow-chrome`, `bg-tip`…); the focus ring is `outline-chrome-focus`, so
 * each editor picks its own focus color.
 */

import { Menu as BaseMenu } from '@base-ui/react/menu';
import { Popover as BasePopover } from '@base-ui/react/popover';
import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip';
import { Check, ChevronDown, ChevronRight } from 'lucide-react';
import { forwardRef, useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ComponentProps, type CSSProperties, type HTMLAttributes, type ReactElement, type ReactNode } from 'react';
import type { ChromeDraw, ShellConnection } from '@openartifactsai/runtime';
import {
  ariaPressed,
  cn,
  keepFocusOnTipPress,
  menuChordParts,
  MenuTreeProvider,
  onApplePlatform,
  spokenShortcut,
  swallowFollowUpClicks,
  useMenuShortcutPopup,
  useTipClosesOnDialogEscape,
  type KeyChord,
} from '@openartifactsai/ui';
import { menuFit, plannedSide, type SidePlan } from './menu-fit.ts';
import { keepMenuFocus } from './menu-refocus.ts';

/** A floating chrome card. */
export const Card = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(function Card({ className, ...rest }, ref) {
  return <div ref={ref} className={cn('pointer-events-auto flex items-center gap-1 rounded-[12px] bg-chrome text-chrome-fg shadow-chrome', className)} {...rest} />;
});

/** The 1 × 18px divider between groups of controls (`vertical: false`: a full-width 1px rule between rows). */
export function ChromeDivider({ className, vertical = true }: { className?: string; vertical?: boolean }): ReactNode {
  return <div aria-hidden="true" className={cn(vertical ? 'mx-0.5 h-[18px] w-px' : 'my-1 h-px w-full', 'shrink-0 bg-chrome-line', className)} />;
}

/** Where a tooltip or popup opens. */
export type ChromeSide = 'top' | 'bottom' | 'left' | 'right';

/** A `data-*` attribute a popup carries (see the module comment). */
export type ChromeMark = `data-${string}`;

/** The props that put `mark` on an element. */
const marked = (mark: ChromeMark | undefined): Record<string, string> => (mark ? { [mark]: '' } : {});

/** A dark tooltip; the shortcut shows as a key chip. */
export function Tip({
  label,
  shortcut,
  side = 'bottom',
  children,
  disabled,
}: {
  label: ReactNode;
  shortcut?: string;
  side?: ChromeSide;
  /** Never open (e.g. while a popup of the trigger is open). */
  disabled?: boolean;
  children: ReactElement<Record<string, unknown>>;
}): ReactNode {
  const escape = useTipClosesOnDialogEscape();
  return (
    <BaseTooltip.Root disabled={disabled} actionsRef={escape.actionsRef} onOpenChange={escape.onOpenChange}>
      <BaseTooltip.Trigger ref={escape.triggerRef} render={children} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner side={side} sideOffset={8} className="z-[1000]">
          <BaseTooltip.Popup onMouseDown={keepFocusOnTipPress} className="flex max-w-80 items-center gap-1.5 rounded-[6px] bg-tip px-2 py-[5px] text-[13px] leading-[18px] text-tip-fg shadow-[0_1px_2px_rgb(11_11_11/0.06),0_2px_8px_rgb(11_11_11/0.08)] transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0">
            <span>{label}</span>
            {shortcut ? (
              <>
                <kbd aria-hidden="true" className="rounded-[4px] bg-white/15 px-1 font-sans text-[12px] leading-4 text-tip-fg/80">
                  {shortcut}
                </kbd>
                <span className="sr-only">{spokenShortcut(shortcut, onApplePlatform())}</span>
              </>
            ) : null}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}

/** Shares hover delays between neighbouring tooltips. */
export function TipGroup({ children }: { children: ReactNode }): ReactNode {
  return (
    <BaseTooltip.Provider delay={400} closeDelay={0}>
      {children}
    </BaseTooltip.Provider>
  );
}

/** Props of {@link ChromeButton}. */
export interface ChromeButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Pressed state (tools, toggles). */
  pressed?: boolean;
  /** Icon-only: a square control. */
  square?: boolean;
  /** Control height: 28px (cards), 32px (bottom toolbars) or 36px (a board's tool bar). */
  size?: 'md' | 'lg' | 'xl';
}

const HEIGHTS = { md: 'h-7', lg: 'h-8', xl: 'h-9' } as const;
const WIDTHS = { md: 'w-7', lg: 'w-8', xl: 'w-9' } as const;

/** A ghost control: 8px radius, 14px text, blue-soft when pressed. */
export const ChromeButton = forwardRef<HTMLButtonElement, ChromeButtonProps>(function ChromeButton(
  { pressed, square, size = 'md', className, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-pressed={ariaPressed(pressed, rest['aria-haspopup'])}
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center gap-1 whitespace-nowrap rounded-[8px] text-[14px] font-control leading-5 text-chrome-fg outline-none transition-colors duration-100 ease-out',
        'hover:bg-chrome-hover focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-chrome-focus',
        'disabled:pointer-events-none disabled:opacity-40',
        HEIGHTS[size],
        square ? WIDTHS[size] : 'px-[9px]',
        pressed && 'bg-chrome-pressed text-chrome-pressed-fg hover:bg-chrome-pressed',
        className,
      )}
      {...rest}
    />
  );
});

/** A {@link ChromeButton} with a tooltip that still shows while it is disabled. */
export const TipButton = forwardRef<HTMLButtonElement, ChromeButtonProps & { tip: ReactNode; shortcut?: string; side?: ChromeSide }>(function TipButton(
  { tip, shortcut, side, disabled, ...rest },
  ref,
) {
  const button = <ChromeButton ref={ref} disabled={disabled} {...rest} />;
  // A disabled button gets no pointer events, so the tooltip hangs on a wrapper.
  return (
    <Tip label={tip} shortcut={shortcut} side={side}>
      {disabled ? <span className="inline-flex">{button}</span> : button}
    </Tip>
  );
});

/** Props of {@link ToolButton}. */
export interface ToolButtonProps extends Omit<ChromeButtonProps, 'children' | 'square'> {
  /** Accessible name and tooltip text. */
  label: string;
  /** Longer tooltip text, when it differs from the name. */
  tip?: ReactNode;
  icon: ReactNode;
  shortcut?: string;
  tipSide?: ChromeSide;
}

/** A square, icon-only control with a tooltip (36px by default; its icon drawn at 18px). */
export const ToolButton = forwardRef<HTMLButtonElement, ToolButtonProps>(function ToolButton(
  { label, tip, icon, shortcut, tipSide = 'top', size = 'xl', className, ...rest },
  ref,
) {
  return (
    <Tip label={tip ?? label} shortcut={shortcut} side={tipSide}>
      <ChromeButton ref={ref} square size={size} aria-label={label} className={cn('[&_svg]:size-[18px] [&_svg]:shrink-0', className)} {...rest}>
        {icon}
      </ChromeButton>
    </Tip>
  );
});

/** Props of {@link SplitToolButton}. */
export interface SplitToolButtonProps extends ToolButtonProps {
  /** Name and tooltip of the caret part. */
  caretLabel: string;
  /** The menu or popover the caret opens, given the caret to use as its trigger. */
  menu: (caret: ReactElement<Record<string, unknown>>) => ReactNode;
  /** `data-*` marks of the wrapper around both parts. */
  seat?: Record<`data-${string}`, string>;
}

/**
 * A tool button split in two: the main part does what it shows (the last
 * choice), and a narrow caret beside it opens the other choices.
 */
export const SplitToolButton = forwardRef<HTMLButtonElement, SplitToolButtonProps>(function SplitToolButton({ caretLabel, menu, seat, size = 'xl', ...main }, ref) {
  const caret = <ToolButton size={size} label={caretLabel} tipSide={main.tipSide} className="!w-4" icon={<ChevronDown aria-hidden="true" className="!size-3 opacity-70" />} />;
  return (
    <span data-split-tool="" {...seat} className="me-0.5 inline-flex shrink-0 items-center gap-px">
      <ToolButton ref={ref} size={size} {...main} />
      {menu(caret)}
    </span>
  );
});

/* ---------------------------------- menus --------------------------------- */

/** Classes of a chrome menu's popup. */
export const POPUP =
  'min-w-[128px] max-w-[320px] rounded-[14px] bg-chrome p-1.5 text-[14px] leading-5 font-control text-chrome-fg shadow-chrome-popup outline-none origin-[var(--transform-origin)] transition-[opacity,transform] duration-100 motion-reduce:transition-none data-[starting-style]:scale-95 data-[starting-style]:opacity-0 data-[ending-style]:opacity-0';
const ITEM =
  'flex h-7 cursor-default select-none items-center gap-2 rounded-[8px] px-2.5 outline-none data-[highlighted]:bg-chrome-hover data-[popup-open]:bg-chrome-hover data-[disabled]:opacity-40';

/** A chrome menu. `trigger` is rendered as the menu's trigger. */
export function ChromeMenu({
  trigger,
  children,
  side = 'bottom',
  align = 'start',
  className,
  tip,
  open,
  onOpenChange,
  sideOffset = 6,
  mark,
  popupBase = POPUP,
  tabCloses = false,
  onClosed,
  finalFocus,
  label,
}: {
  trigger: ReactElement<Record<string, unknown>>;
  children: ReactNode;
  side?: ChromeSide;
  align?: 'start' | 'center' | 'end';
  className?: string;
  /** Tooltip of the trigger. */
  tip?: { label: ReactNode; shortcut?: string; side?: ChromeSide };
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Gap between the trigger and the popup (default 6px). */
  sideOffset?: number;
  /** A `data-*` attribute the popup carries. */
  mark?: ChromeMark;
  /** Popup classes in place of {@link POPUP}. */
  popupBase?: string;
  /** Tab closes the menu as Escape does, the focus going back to the trigger (a controlled menu only). */
  tabCloses?: boolean;
  /** Called once the menu has closed and given the focus back: a row that opens something focused waits for it. */
  onClosed?: () => void;
  /** Where the focus goes once the menu closes (default: the trigger). */
  finalFocus?: ComponentProps<typeof BaseMenu.Popup>['finalFocus'];
  /** The menu's name, for a menu opened from something that names it no other way. */
  label?: string;
}): ReactNode {
  const triggerElement = <BaseMenu.Trigger render={trigger} />;
  const { tree, popupProps } = useMenuShortcutPopup();
  const stopKeeping = useRef<(() => void) | null>(null);
  const keepFocus = (popup: HTMLDivElement | null): void => {
    stopKeeping.current?.();
    stopKeeping.current = popup === null ? null : keepMenuFocus(popup);
  };
  return (
    <BaseMenu.Root
      open={open}
      onOpenChange={onOpenChange ? (next) => onOpenChange(next) : undefined}
      onOpenChangeComplete={onClosed ? (next) => void (next || onClosed()) : undefined}
    >
      {tip ? (
        <Tip label={tip.label} shortcut={tip.shortcut} side={tip.side ?? (side === 'top' ? 'top' : 'bottom')}>
          {triggerElement}
        </Tip>
      ) : (
        triggerElement
      )}
      <BaseMenu.Portal>
        <BaseMenu.Positioner side={side} align={align} sideOffset={sideOffset} className="z-[1000]">
          <BaseMenu.Popup
            ref={keepFocus}
            {...(finalFocus === undefined ? {} : { finalFocus })}
            {...marked(mark)}
            {...(label === undefined ? {} : { 'aria-label': label })}
            {...popupProps}
            onKeyDown={(event) => {
              if (tabCloses && open === true && event.key === 'Tab' && !event.metaKey && !event.ctrlKey) {
                event.preventDefault();
                event.preventBaseUIHandler();
                event.stopPropagation();
                onOpenChange?.(false);
                return;
              }
              popupProps.onKeyDown(event);
            }}
            className={cn(popupBase, className)}
            style={menuFit(className)}
          >
            <MenuTreeProvider value={tree}>{children}</MenuTreeProvider>
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

/** Props of {@link ChromeMenuItem}. */
export interface ChromeMenuItemProps {
  children: ReactNode;
  /** A second, muted line under the label. */
  description?: ReactNode;
  /** Why the row is disabled: announced with the row, not shown. */
  reason?: string;
  /** Keep the menu open after a click (default: close). */
  closeOnClick?: boolean;
  onSelect?: () => void;
  /** Text shown at the end of the row (display only). */
  shortcut?: string;
  /** The row's key chord: shown at the end of the row, announced, and pressed while the menu is open. */
  keys?: KeyChord;
  /** Shows a check column; `true` draws the mark. */
  checked?: boolean;
  /** Where the mark goes: a column before the label (default), or after the label, before the shortcut, with no room kept for it. */
  checkAt?: 'start' | 'end';
  disabled?: boolean;
  danger?: boolean;
  icon?: ReactNode;
  title?: string;
  /** Told when the row gets and loses the menu's highlight (pointer or keyboard). */
  onHighlight?: (on: boolean) => void;
}

/** One menu row. A row that closes the menu keeps the rest of a double click from reaching what the menu uncovers. */
export function ChromeMenuItem({ children, onSelect, shortcut, keys, checked, checkAt = 'start', disabled, danger, icon, title, description, reason, closeOnClick, onHighlight }: ChromeMenuItemProps): ReactNode {
  const chord = menuChordParts(keys);
  const reasonId = useId();
  const atEnd = checkAt === 'end';
  const wraps = checked !== undefined && !atEnd && description === undefined;
  const cell = wraps ? 'flex h-5 w-4 shrink-0 items-center justify-center' : 'flex size-4 shrink-0 items-center justify-center';
  const row = (
    <BaseMenu.Item
      className={cn(
        ITEM,
        description !== undefined && 'h-auto min-h-7 items-start py-1.5',
        wraps && 'h-auto min-h-7 items-start py-1',
        danger && 'text-danger data-[highlighted]:bg-danger data-[highlighted]:text-white',
      )}
      disabled={disabled}
      onClick={(event) => {
        if (closeOnClick !== false) swallowFollowUpClicks(event.nativeEvent);
        onSelect?.();
      }}
      closeOnClick={closeOnClick}
      title={title}
      {...(onHighlight ? { onFocus: () => onHighlight(true), onBlur: () => onHighlight(false) } : {})}
      aria-describedby={reason === undefined ? undefined : reasonId}
      {...chord?.rowProps}
    >
      {checked !== undefined && !atEnd ? <span className={cell}>{checked ? <Check className="size-4 text-chrome-accent" strokeWidth={2.25} /> : null}</span> : null}
      {icon ? (
        <span data-chrome-icon="" className={cn(cell, 'text-chrome-muted')}>
          {icon}
        </span>
      ) : null}
      {description !== undefined ? (
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate">{children}</span>
          <span className="truncate text-[12px] leading-4 text-chrome-muted">{description}</span>
        </span>
      ) : (
        <span className={cn('min-w-0 flex-1', wraps ? 'line-clamp-2 break-words' : 'truncate')}>{children}</span>
      )}
      {atEnd && checked ? (
        <span className="ml-4 flex size-4 shrink-0 items-center justify-center">
          <Check className="size-4 text-chrome-accent" strokeWidth={2.25} />
        </span>
      ) : null}
      {chord ? (
        <span className="ml-6 max-w-40 shrink-0 truncate text-[13px] text-chrome-muted">
          <span aria-hidden="true">{chord.label}</span>
          <span className="sr-only">{chord.spoken}</span>
        </span>
      ) : shortcut ? (
        <span className="ml-6 max-w-40 shrink-0 truncate text-[13px] text-chrome-muted">{shortcut}</span>
      ) : null}
    </BaseMenu.Item>
  );
  if (reason === undefined) return row;
  return (
    <>
      {row}
      <span id={reasonId} hidden>
        {reason}
      </span>
    </>
  );
}

/** Props of {@link ChromeMenuCheckboxItem}. */
export interface ChromeMenuCheckboxItemProps {
  children: ReactNode;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  title?: string;
}

/** A menu row that turns a setting on or off; announced as a checkbox and keeps the menu open. */
export function ChromeMenuCheckboxItem({ children, checked, onCheckedChange, disabled, title }: ChromeMenuCheckboxItemProps): ReactNode {
  return (
    <BaseMenu.CheckboxItem
      className={cn(ITEM, 'h-auto min-h-7 items-start py-1')}
      checked={checked}
      onCheckedChange={(next) => onCheckedChange(next)}
      closeOnClick={false}
      disabled={disabled}
      title={title}
    >
      <span className="flex h-5 w-4 shrink-0 items-center justify-center">{checked ? <Check className="size-4 text-chrome-accent" strokeWidth={2.25} /> : null}</span>
      <span className="line-clamp-2 min-w-0 flex-1 break-words">{children}</span>
    </BaseMenu.CheckboxItem>
  );
}

/**
 * A small icon-only menu row (a − or + beside a value): named by `label`, shown in a tip, and the menu stays open so it
 * can be pressed again. Left and Right move between the icon rows next to it.
 */
export function ChromeMenuIconItem({
  label,
  onSelect,
  disabled,
  describedBy,
  shortcut,
  keyShortcuts,
  children,
  testId,
}: {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  /** The id of what the row changes (the value it sits beside). */
  describedBy?: string;
  /** Shown in the tip. */
  shortcut?: string;
  /** `aria-keyshortcuts`. */
  keyShortcuts?: string;
  children: ReactNode;
  testId?: string;
}): ReactNode {
  return (
    <Tip label={label} shortcut={shortcut} side="top">
      <BaseMenu.Item
        className={cn(ITEM, 'w-auto min-w-0 shrink-0 justify-center px-1.5')}
        aria-label={label}
        aria-describedby={describedBy}
        aria-keyshortcuts={keyShortcuts}
        label={label}
        disabled={disabled}
        closeOnClick={false}
        data-testid={testId}
        onClick={() => onSelect()}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          const items = event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="menuitem"]');
          const forward = (event.key === 'ArrowRight') === (getComputedStyle(event.currentTarget).direction !== 'rtl');
          items?.[forward ? 1 : 0]?.focus();
          event.preventDefault();
        }}
      >
        {children}
      </BaseMenu.Item>
    </Tip>
  );
}

/**
 * A row of choices at the top of a menu that switch what the menu shows (Styles or Custom): picking one keeps the menu
 * open, and Left and Right move between them.
 */
export function ChromeMenuSegments<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
}): ReactNode {
  return (
    <BaseMenu.RadioGroup aria-label={label} value={value} onValueChange={(next) => onChange(next as T)} className="mb-1 flex gap-1 px-1 pt-0.5" data-menu-segments="">
      {options.map((option) => (
        <BaseMenu.RadioItem
          key={option.value}
          value={option.value}
          closeOnClick={false}
          className="flex h-6 cursor-default select-none items-center rounded-[6px] px-2 text-[12px] font-medium text-chrome-muted outline-none data-[checked]:bg-chrome-hover data-[checked]:text-chrome-fg data-[highlighted]:text-chrome-fg"
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            const items = [...(event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])];
            const at = items.indexOf(event.currentTarget);
            const forward = (event.key === 'ArrowRight') === (getComputedStyle(event.currentTarget).direction !== 'rtl');
            items[(at + (forward ? 1 : items.length - 1)) % items.length]?.focus();
            event.preventDefault();
          }}
        >
          {option.label}
        </BaseMenu.RadioItem>
      ))}
    </BaseMenu.RadioGroup>
  );
}

/** A submenu row and its popup. */
export function ChromeSubmenu({
  label,
  icon,
  children,
  disabled,
  className,
  mark,
  popupBase = POPUP,
  compact = false,
  triggerLabel,
  chevronDown = false,
}: {
  label: ReactNode;
  icon?: ReactNode;
  children: ReactNode;
  disabled?: boolean;
  /** Extra classes of the popup. */
  className?: string;
  /** A `data-*` attribute the popup carries. */
  mark?: ChromeMark;
  /** Popup classes in place of {@link POPUP}. */
  popupBase?: string;
  /** A small trigger with a down chevron, to sit at the end of another row (a unit beside a field). */
  compact?: boolean;
  /** The trigger's accessible name, when its text alone doesn't say it. */
  triggerLabel?: string;
  /** A down chevron in place of the right one, for a row that picks a value (a font) rather than leading on. */
  chevronDown?: boolean;
}): ReactNode {
  const { popupProps } = useMenuShortcutPopup();
  return (
    <BaseMenu.SubmenuRoot>
      <BaseMenu.SubmenuTrigger
        className={compact ? cn(ITEM, 'w-auto shrink-0 gap-0.5 px-1 text-[12px] text-chrome-muted') : ITEM}
        disabled={disabled}
        aria-label={triggerLabel}
      >
        {icon ? <span data-chrome-icon="" className="flex size-4 shrink-0 items-center justify-center text-chrome-muted">{icon}</span> : null}
        <span className={compact ? 'shrink-0' : 'min-w-0 flex-1 truncate'}>{label}</span>
        {compact || chevronDown ? (
          <ChevronDown className="size-3.5 shrink-0 text-chrome-muted" strokeWidth={1.5} />
        ) : (
          <ChevronRight className="size-4 shrink-0 text-chrome-muted" strokeWidth={1.5} />
        )}
      </BaseMenu.SubmenuTrigger>
      <BaseMenu.Portal>
        <BaseMenu.Positioner sideOffset={4} className="z-[1000]">
          <BaseMenu.Popup {...marked(mark)} {...popupProps} className={cn(popupBase, className)} style={menuFit(className)}>
            {children}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.SubmenuRoot>
  );
}

/** A menu separator. */
export function ChromeMenuSeparator(): ReactNode {
  return <BaseMenu.Separator className="mx-2.5 my-1 h-px bg-chrome-line" />;
}

/** A muted group label inside a menu. */
export function ChromeMenuLabel({ children }: { children: ReactNode }): ReactNode {
  return <div className="px-2.5 py-1 text-[13px] font-medium text-chrome-muted">{children}</div>;
}

/* --------------------------------- popovers -------------------------------- */

/** Props of {@link ChromePopover}. */
export interface ChromePopoverProps {
  trigger: ReactElement<Record<string, unknown>>;
  children: ReactNode;
  side?: ChromeSide;
  align?: 'start' | 'center' | 'end';
  open?: boolean;
  onOpenChange?: (open: boolean, details: ChromePopoverChange) => void;
  className?: string;
  /** Accessible name of the popup. */
  label?: string;
  /** Element the popup is positioned against instead of the trigger. */
  anchor?: Element | null | (() => Element | null);
  /** Gap between the anchor and the popup (default 8px). */
  gap?: number;
  /**
   * Move focus into the popup when it opens (default: true). A function is
   * told how it was opened (`''` when not by a press) and names the element
   * to focus, `false` to leave focus where it is, or `null` for the first one.
   */
  initialFocus?: boolean | ((openedBy: 'mouse' | 'touch' | 'pen' | 'keyboard' | '') => HTMLElement | false | null);
  /** A `data-*` attribute the popup carries. */
  mark?: ChromeMark;
  /** Popup classes in place of {@link POPUP}. */
  popupBase?: string;
  style?: CSSProperties;
  /**
   * Once something has been typed into a field of the popup (other than a
   * search field), a press outside no longer closes it: Escape, or the
   * popup's own buttons, do.
   */
  holdWhileTyped?: boolean;
  /**
   * The height (px) the panel plans for, on a side above or below: it opens where there is room for that height (or
   * where there is more room), scrolls within the room it gets, and never moves beside its trigger.
   */
  planHeight?: number;
}

/** Why a {@link ChromePopover} opens or closes; `cancel()` keeps it as it is. */
export type ChromePopoverChange = BasePopover.Root.ChangeEventDetails;

/** True for a field whose typing is a search (a filter, not an edit worth keeping). */
function isSearchField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return true;
  if (!target.matches('input, textarea, [contenteditable="true"]')) return true;
  return target.matches('[type="search"], [role="searchbox"], [role="combobox"]');
}

/** A floating chrome panel anchored to a trigger (or to `anchor`). A press outside that closes it does not double-click what is under it. */
export function ChromePopover({
  trigger,
  children,
  side = 'top',
  align = 'center',
  open,
  onOpenChange,
  className,
  label,
  anchor,
  gap = 8,
  initialFocus = true,
  mark,
  popupBase = POPUP,
  style,
  holdWhileTyped = false,
  planHeight,
}: ChromePopoverProps): ReactNode {
  const typed = useRef(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [openHere, setOpenHere] = useState(false);
  const shown = open ?? openHere;
  const [plan, setPlan] = useState<SidePlan | null>(null);
  const planned = planHeight !== undefined && (side === 'top' || side === 'bottom');
  // Planned as it opens (and kept while it closes, so it leaves from where it was).
  useLayoutEffect(() => {
    if (!shown) return;
    if (planHeight === undefined || (side !== 'top' && side !== 'bottom')) return setPlan(null);
    const at = (typeof anchor === 'function' ? anchor() : anchor) ?? triggerRef.current;
    setPlan(at === null ? null : plannedSide(at.getBoundingClientRect(), window.innerHeight, planHeight, side));
  }, [shown, planned]);
  const change = (next: boolean, details: ChromePopoverChange) => {
    if (!next && details.reason === 'outside-press') {
      if (holdWhileTyped && typed.current) {
        details.cancel();
        return;
      }
      if (details.event instanceof MouseEvent) swallowFollowUpClicks(details.event);
    }
    setOpenHere(next);
    onOpenChange?.(next, details);
  };
  return (
    <BasePopover.Root
      open={open}
      onOpenChange={change}
      onOpenChangeComplete={(done) => {
        if (!done) typed.current = false;
      }}
    >
      <BasePopover.Trigger ref={triggerRef} render={trigger} />
      <BasePopover.Portal>
        <BasePopover.Positioner
          side={plan?.side ?? side}
          align={align}
          sideOffset={gap}
          anchor={anchor ?? undefined}
          {...(planned ? { collisionAvoidance: { fallbackAxisSide: 'none' as const } } : {})}
          className="z-[1000]"
        >
          <BasePopover.Popup
            {...marked(mark)}
            aria-label={label}
            initialFocus={typeof initialFocus === 'function' ? (openedBy) => initialFocus(openedBy) ?? true : initialFocus ? undefined : false}
            className={cn(popupBase, className)}
            style={plan?.maxHeight === undefined ? style : { ...style, maxHeight: `min(${plan.maxHeight}px, var(--available-height))`, overflowY: 'auto' }}
            onInput={(event) => {
              if (!isSearchField(event.target)) typed.current = true;
            }}
          >
            {children}
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  );
}

/* --------------------------------- swatches -------------------------------- */

/** One color choice of a {@link SwatchRow}. */
export interface Swatch {
  /** The value stored (a palette name or `#rrggbb`). */
  name: string;
  /** CSS color drawn. */
  value: string;
  label: string;
}

/** A row of round color swatches (radio semantics); the current one is ringed in the chrome accent. */
export function SwatchRow({
  label,
  swatches,
  current,
  onPick,
  size = 20,
  className,
}: {
  label: string;
  swatches: readonly Swatch[];
  current: string | undefined;
  onPick: (name: string) => void;
  /** Diameter of a swatch, px (its hit area is 8px larger). */
  size?: number;
  className?: string;
}): ReactNode {
  return (
    <div role="radiogroup" aria-label={label} className={cn('flex items-center gap-1', className)}>
      {swatches.map((swatch) => {
        const on = swatch.name === current;
        return (
          <Tip key={swatch.name} label={swatch.label} side="top">
            <button
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={swatch.label}
              onClick={() => onPick(swatch.name)}
              className="grid shrink-0 place-items-center rounded-full outline-none transition-shadow focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-chrome-focus"
              style={{ width: size + 8, height: size + 8 }}
            >
              <span
                className={cn('block rounded-full ring-1 ring-inset ring-black/10 dark:ring-white/15', on && 'ring-2 ring-chrome-accent ring-offset-2 ring-offset-chrome')}
                style={{ width: size, height: size, background: swatch.value }}
              />
            </button>
          </Tip>
        );
      })}
    </div>
  );
}

/**
 * Whether the Shell framing the page draws `draw` (its save state, its export formats): the page then hides its own
 * copy, so there is one of each. False outside a Shell and for Shells older than `draws`.
 */
export function useShellDraw(shell: ShellConnection | null | undefined, draw: ChromeDraw): boolean {
  const [draws, setDraws] = useState(() => shell?.draws.has(draw) ?? false);
  useEffect(() => {
    if (!shell) return undefined;
    setDraws(shell.draws.has(draw));
    return shell.onHello((next) => setDraws(next.has(draw)));
  }, [shell, draw]);
  return draws;
}
