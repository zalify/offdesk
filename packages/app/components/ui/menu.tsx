import * as React from "react";
import { cn } from "@/lib/cn";

/**
 * Official Coss UI MenuPopup surface (`coss.com/ui/r/menu.json`):
 * - `rounded-lg` (8px) crisp popover frame with subtle 1px inner highlight
 * - `shadow-lg/5` whisper-light elevation
 * - `p-1` inner padding (pairs with `rounded-sm` menu items)
 */
export const MenuSurface = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    role="menu"
    data-slot="menu-popup"
    className={cn(
      "relative flex min-w-40 flex-col rounded-lg border border-border-outline bg-surface p-1 font-sans text-foreground shadow-[0_10px_24px_-4px_rgb(0_0_0/0.05),0_2px_6px_-2px_rgb(0_0_0/0.03)] outline-none not-dark:bg-clip-padding before:pointer-events-none before:absolute before:inset-0 before:rounded-[7px] before:shadow-[0_1px_rgb(0_0_0/0.04)] dark:before:shadow-[0_-1px_rgb(255_255_255/0.06)]",
      className,
    )}
    {...props}
  />
));
MenuSurface.displayName = "MenuSurface";

export interface MenuItemRowProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "destructive";
}

/**
 * Official Coss UI MenuItem (`coss.com/ui/r/menu.json`):
 * - `min-h-7` (28px desktop) / `rounded-sm` (4px) / `px-2 py-1`
 * - `text-sm font-normal` with `opacity-80` icons
 */
export const MenuItemRow = React.forwardRef<
  HTMLButtonElement,
  MenuItemRowProps
>(({ className, variant = "default", type = "button", ...props }, ref) => (
  <button
    ref={ref}
    type={type}
    role="menuitem"
    data-slot="menu-item"
    data-variant={variant}
    className={cn(
      "flex min-h-8 w-full cursor-default select-none items-center gap-2 rounded-sm border-0 bg-transparent px-2 py-1 text-left font-sans text-sm font-normal outline-none transition-colors sm:min-h-7 [&>svg]:pointer-events-none [&>svg]:-mx-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:opacity-80",
      variant === "destructive"
        ? "text-danger hover:bg-danger/10 focus-visible:bg-danger/10"
        : "text-foreground hover:bg-surface-hover/70 focus-visible:bg-surface-hover/70",
      className,
    )}
    {...props}
  />
));
MenuItemRow.displayName = "MenuItemRow";

export const MenuGroupLabel = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    data-slot="menu-group-label"
    className={cn(
      "px-2 py-1.5 font-sans text-xs font-medium text-foreground-muted",
      className,
    )}
    {...props}
  />
));
MenuGroupLabel.displayName = "MenuGroupLabel";

export const MenuSeparator = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    role="separator"
    data-slot="menu-separator"
    className={cn("mx-2 my-1 h-px bg-border-outline", className)}
    {...props}
  />
));
MenuSeparator.displayName = "MenuSeparator";
