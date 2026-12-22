import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from './cn.ts';
import { Tooltip } from './tooltip.tsx';
import { withRepeatGuard } from './keys.ts';
import { ariaPressed } from './pressed.ts';

/** Visual weight of a button. `soft`: a light grey fill and no border, a pill beside a row. */
export type ButtonVariant = 'primary' | 'secondary' | 'soft' | 'ghost' | 'danger';
/** Height of a button: `sm` 24px, `md` 28px, `lg` 32px. */
export type ButtonSize = 'sm' | 'md' | 'lg';
/**
 * The label's colour on a `secondary`, `soft` or `ghost` button: an action that removes or stops something (`danger`),
 * or one that just worked (`success`). A colour class in `className` does not do it: the variant's own colour wins.
 */
export type ButtonTone = 'danger' | 'success';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-accent-fg hover:brightness-110 active:brightness-95',
  secondary: 'bg-surface border border-line hover:bg-hover',
  soft: 'bg-surface-2 hover:bg-hover',
  ghost: 'bg-transparent hover:bg-hover',
  danger: 'bg-danger text-white hover:brightness-110',
};

/** The label's colour on the variants that leave it to the tone. */
const TONES: Record<ButtonTone | 'none', string> = { none: 'text-fg', danger: 'text-danger', success: 'text-success' };
const TONED: ReadonlySet<ButtonVariant> = new Set(['secondary', 'soft', 'ghost']);

const SIZES: Record<ButtonSize, string> = {
  sm: 'h-6 px-2 text-xs gap-1',
  md: 'h-7 px-2.5 text-[13px] gap-1.5',
  lg: 'h-8 px-3 text-[13px] gap-2',
};

/** Props of {@link Button}. */
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** The label's colour on a `secondary`, `soft` or `ghost` button; the page's text colour when absent. */
  tone?: ButtonTone | undefined;
  /** Icon shown before the label. */
  icon?: ReactNode;
}

/** A text button. A held Enter presses it once. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', tone, icon, className, children, type = 'button', onKeyDown, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap rounded-control font-medium transition-[background,filter]',
        'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent',
        'disabled:pointer-events-none disabled:opacity-45',
        VARIANTS[variant],
        TONED.has(variant) && TONES[tone ?? 'none'],
        SIZES[size],
        className,
      )}
      {...rest}
      onKeyDown={withRepeatGuard(onKeyDown)}
    >
      {icon}
      {children}
    </button>
  );
});

/** Props of {@link IconButton}. */
export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** Accessible name; also the tooltip text. Required: icon-only buttons need a name. */
  label: string;
  /** The icon (a lucide component element). */
  icon: ReactNode;
  /** Keyboard shortcut shown in the tooltip, e.g. `⌘Z`. */
  shortcut?: string;
  /** Pressed state for toggle buttons (sets `aria-pressed`). */
  active?: boolean;
  size?: ButtonSize;
  /** Hide the tooltip (for buttons inside menus). */
  noTooltip?: boolean;
}

const ICON_SIZES: Record<ButtonSize, string> = { sm: 'size-6', md: 'size-7', lg: 'size-8' };

/** A square icon-only button with a tooltip. A held Enter presses it once. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon, shortcut, active, size = 'md', noTooltip, className, type = 'button', onKeyDown, ...rest },
  ref,
) {
  const button = (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      aria-pressed={ariaPressed(active, rest['aria-haspopup'])}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-control text-fg-muted transition-colors',
        'hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent',
        'disabled:pointer-events-none disabled:opacity-40',
        active && 'bg-accent-soft text-accent hover:bg-accent-soft hover:text-accent',
        ICON_SIZES[size],
        className,
      )}
      {...rest}
      onKeyDown={withRepeatGuard(onKeyDown)}
    >
      {icon}
    </button>
  );
  if (noTooltip) return button;
  return <Tooltip label={label} shortcut={shortcut}>{button}</Tooltip>;
});
