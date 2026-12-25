"use client";

import * as React from "react";
import {
  Command,
  CommandCollection,
  CommandDialog as CossCommandDialog,
  CommandDialogPopup,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
  CommandPanel,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import {
  Dialog as CossDialog,
  DialogBackdrop,
  DialogClose,
  DialogDescription as CossDialogDescription,
  DialogFooter as CossDialogFooter,
  DialogHeader as CossDialogHeader,
  DialogPanel as CossDialogPanel,
  DialogPopup,
  DialogPortal,
  DialogTitle as CossDialogTitle,
  DialogTrigger,
  DialogViewport,
} from "@/components/ui/dialog";
import {
  Sheet as CossSheet,
  SheetBackdrop,
  SheetClose,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetPanel,
  SheetPopup,
  SheetPortal,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuLinkItem,
  MenuPopup,
  MenuPortal,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuShortcut,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "@/components/ui/menu";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuGroup,
  ContextMenuGroupLabel,
  ContextMenuItem,
  ContextMenuPopup,
  ContextMenuPortal,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubPopup,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  Popover,
  PopoverClose,
  PopoverDescription,
  PopoverPopup,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab as CossTabsTab,
} from "@/components/ui/tabs";
import {
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
  SelectSeparator,
  SelectTrigger as CossSelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipPopup,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
  maxWidth?: "sm" | "md" | "lg" | "xl";
  showCloseButton?: boolean;
  /** Fill the whole screen, clear of the notch and the home indicator. */
  fullscreen?: boolean;
  className?: string;
  style?: React.CSSProperties;
  "aria-label"?: string;
  "data-testid"?: string;
}

const DIALOG_WIDTH: Record<NonNullable<DialogProps["maxWidth"]>, string> = {
  sm: "max-w-[420px]",
  md: "max-w-[520px]",
  lg: "max-w-[680px]",
  xl: "max-w-[820px]",
};

/**
 * ODK Dialog — ergonomic controlled modal backed 100% by official Coss UI Dialog (`@base-ui/react/dialog`).
 * Provides accessible portal, backdrop blur, Escape dismissal, and focus management automatically.
 */
export function Dialog({
  open,
  onOpenChange,
  children,
  maxWidth = "md",
  showCloseButton = true,
  fullscreen = false,
  className,
  style,
  "aria-label": ariaLabel,
  "data-testid": dataTestId,
}: DialogProps): React.ReactElement {
  return (
    <CossDialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup
        aria-label={ariaLabel}
        data-testid={dataTestId}
        showCloseButton={showCloseButton}
        data-fullscreen={fullscreen ? "" : undefined}
        style={style}
        className={cn(
          DIALOG_WIDTH[maxWidth],
          className,
          fullscreen &&
            "fixed inset-0 h-auto max-h-none w-auto max-w-none rounded-none border-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] before:hidden max-sm:rounded-none max-sm:border-0 sm:max-w-none",
        )}
      >
        {children}
      </DialogPopup>
    </CossDialog>
  );
}

export function Sheet(
  props: React.ComponentProps<typeof CossSheet>,
): React.ReactElement {
  return <CossSheet {...props} />;
}

export function CommandDialog(
  props: React.ComponentProps<typeof CossCommandDialog>,
): React.ReactElement {
  return <CossCommandDialog {...props} />;
}

export function DialogHeader({
  className,
  ...props
}: React.ComponentProps<typeof CossDialogHeader>): React.ReactElement {
  return (
    <CossDialogHeader
      className={cn("gap-1.5 ps-6 pe-12 pt-6 pb-4 max-sm:ps-4 max-sm:pe-12 max-sm:pt-5 max-sm:pb-3", className)}
      {...props}
    />
  );
}

export function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof CossDialogTitle>): React.ReactElement {
  return (
    <CossDialogTitle
      className={cn(
        "text-base font-semibold leading-snug tracking-[-0.01em] text-foreground",
        className,
      )}
      {...props}
    />
  );
}

export function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof CossDialogDescription>): React.ReactElement {
  return (
    <CossDialogDescription
      className={cn("text-xs leading-relaxed text-muted-foreground", className)}
      {...props}
    />
  );
}

export function DialogBody({
  className,
  children,
  flush = false,
  ...props
}: React.ComponentProps<typeof CossDialogPanel> & { flush?: boolean }): React.ReactElement {
  return (
    <CossDialogPanel
      className={flush ? "p-0" : "px-6 pt-1 pb-5 max-sm:px-4 max-sm:pb-4"}
      {...props}
    >
      <div className={cn(flush ? "flex flex-col" : "flex flex-col gap-4 max-sm:gap-3.5", className)}>
        {children}
      </div>
    </CossDialogPanel>
  );
}

export function DialogFooter({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<typeof CossDialogFooter>): React.ReactElement {
  return (
    <CossDialogFooter
      variant={variant}
      className={cn(
        "px-6 py-3.5 max-sm:px-4 max-sm:pt-3 max-sm:pb-[max(16px,env(safe-area-inset-bottom))]",
        className,
      )}
      {...props}
    />
  );
}

/**
 * Floating context-menu surface styled identically to official Coss UI MenuPopup,
 * for coordinate-positioned right-click menus (`{ x, y }`).
 */
export const FloatingMenuSurface = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    role="menu"
    data-slot="menu-popup"
    className={cn(
      "relative flex min-w-40 flex-col rounded-lg border border-border bg-popover p-1 font-sans text-popover-foreground shadow-lg/5 outline-none not-dark:bg-clip-padding before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-lg)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
      className,
    )}
    {...props}
  />
));
FloatingMenuSurface.displayName = "FloatingMenuSurface";

export interface FloatingMenuItemProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "destructive";
}

export const FloatingMenuItem = React.forwardRef<
  HTMLButtonElement,
  FloatingMenuItemProps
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
        ? "text-destructive-foreground hover:bg-destructive/10 focus-visible:bg-destructive/10"
        : "text-foreground hover:bg-accent focus-visible:bg-accent",
      className,
    )}
    {...props}
  />
));
FloatingMenuItem.displayName = "FloatingMenuItem";

/**
 * ODK TabsTab — normalizes mobile font & icon scale (`13px` instead of Coss UI's
 * 16px `text-base` below 640px) so tab bars stay proportional to 14px headings.
 */
export function TabsTab({
  className,
  size,
  ...props
}: React.ComponentProps<typeof CossTabsTab>): React.ReactElement {
  return (
    <CossTabsTab
      size={size}
      className={cn(
        size === "sm"
          ? "h-7 text-xs sm:h-6.5 sm:text-xs [&_svg:not([class*='size-'])]:size-3.5"
          : "h-8 text-[13px] sm:h-7 sm:text-[13px] [&_svg:not([class*='size-'])]:size-3.5",
        className,
      )}
      {...props}
    />
  );
}

/**
 * ODK SelectTrigger — normalizes mobile font & icon scale so selects stay
 * proportional to surrounding card copy on phones and foldables.
 */
export function SelectTrigger({
  className,
  size,
  ...props
}: React.ComponentProps<typeof CossSelectTrigger>): React.ReactElement {
  return (
    <CossSelectTrigger
      size={size}
      className={cn(
        size === "sm"
          ? "text-[13px] sm:text-[13px] [&_svg:not([class*='size-'])]:size-3.5"
          : "text-sm sm:text-sm [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    />
  );
}

/**
 * A popover that holds a menu-like list (space switchers and the like). The popover's
 * viewport comes with 16px of its own padding, so padding on the popup adds to it
 * instead of replacing it: this one has a single 6px inset, for rows with `px-2`.
 */
export function MenuPopoverPopup({
  className,
  ...props
}: React.ComponentProps<typeof PopoverPopup>) {
  return (
    <PopoverPopup
      className={cn(
        "p-0 [&_[data-slot=popover-viewport]]:p-1.5 [&_[data-slot=popover-viewport]]:[--viewport-inline-padding:0.375rem]",
        className,
      )}
      {...props}
    />
  );
}

export {
  Command,
  CommandCollection,
  CommandDialogPopup,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
  CommandPanel,
  CommandSeparator,
  CommandShortcut,
  CossDialog as RawDialog,
  DialogBackdrop,
  DialogClose,
  DialogPopup,
  DialogPortal,
  DialogTrigger,
  DialogViewport,
  SheetBackdrop,
  SheetClose,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetPanel,
  SheetPopup,
  SheetPortal,
  SheetTitle,
  SheetTrigger,
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuLinkItem,
  MenuPopup,
  MenuPortal,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuShortcut,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuGroup,
  ContextMenuGroupLabel,
  ContextMenuItem,
  ContextMenuPopup,
  ContextMenuPortal,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubPopup,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  Popover,
  PopoverClose,
  PopoverDescription,
  PopoverPopup,
  PopoverTitle,
  PopoverTrigger,
  Tabs,
  TabsList,
  TabsPanel,
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
  SelectSeparator,
  SelectValue,
  Tooltip,
  TooltipPopup,
  TooltipProvider,
  TooltipTrigger,
};
