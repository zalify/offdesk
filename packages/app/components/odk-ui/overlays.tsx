"use client";

import * as React from "react";
import { createPortal } from "react-dom";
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
  Drawer as CossDrawer,
  DrawerContent,
  DrawerDescription,
  DrawerPopup,
  DrawerTitle,
} from "@/components/ui/drawer";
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
import { UnstyledAction } from "./patterns";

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

export interface FullscreenOverlayProps {
  open: boolean;
  onBackdropClick?: (e: React.MouseEvent<HTMLDivElement>) => void;
  role?: React.AriaRole;
  "aria-modal"?: boolean;
  "aria-label"?: string;
  "data-testid"?: string;
  className?: string;
  children: React.ReactNode;
}

/**
 * Full-viewport portal overlay primitive owned by `odk-ui`, used by immersive
 * lightboxes and centered document readers so feature components never hand-roll
 * `fixed inset-0` backdrops or manage body scroll locking directly.
 */
export function FullscreenOverlay({
  open,
  onBackdropClick,
  role = "dialog",
  "aria-modal": ariaModal = true,
  "aria-label": ariaLabel,
  "data-testid": dataTestId,
  className,
  children,
}: FullscreenOverlayProps): React.ReactElement | null {
  React.useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  if (!open) return null;

  const node = (
    <div
      role={role}
      aria-modal={ariaModal}
      aria-label={ariaLabel}
      data-testid={dataTestId}
      onClick={onBackdropClick}
      className={cn("fixed inset-0 z-[120]", className)}
    >
      {children}
    </div>
  );

  if (typeof document !== "undefined") {
    return createPortal(node, document.body);
  }
  return node;
}

export function Sheet(
  props: React.ComponentProps<typeof CossSheet>,
): React.ReactElement {
  return <CossSheet {...props} />;
}

export interface ActionSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: React.ReactNode;
  description?: React.ReactNode;
  /** Stays in view under the items, which scroll on their own above it. */
  footer?: React.ReactNode;
  /** Off when the native app already keeps the page clear of the home indicator. */
  safeArea?: boolean;
  className?: string;
  children: React.ReactNode;
  "aria-label"?: string;
  "data-testid"?: string;
}

/**
 * The menu a touch screen opens: slides up from the bottom, closes on a swipe down, a tap
 * outside or Escape. From a tablet's width up it is a card rather than the full width.
 * Fill it with `ActionSheetItem`s.
 */
export function ActionSheet({
  open,
  onOpenChange,
  title,
  description,
  footer,
  safeArea = true,
  className,
  children,
  "aria-label": ariaLabel,
  "data-testid": dataTestId,
}: ActionSheetProps): React.ReactElement {
  const popupRef = React.useRef<HTMLDivElement | null>(null);
  // Callers clear their target to close it; keep what was shown until it has slid away
  const content = (
    <>
      {title ? (
        <div className="flex shrink-0 flex-col gap-1 px-5 pt-1.5 pb-2">
          <DrawerTitle className="truncate font-sans text-base font-semibold leading-snug">
            {title}
          </DrawerTitle>
          {description ? (
            <DrawerDescription className="truncate text-xs">{description}</DrawerDescription>
          ) : null}
        </div>
      ) : null}
      <DrawerContent
        data-slot="action-sheet-items"
        className="flex min-h-0 flex-col overflow-y-auto overscroll-contain px-2.5 touch-pan-y"
      >
        {children}
      </DrawerContent>
      {footer ? (
        <div
          data-slot="action-sheet-footer"
          // Two columns on a phone held sideways, or it leaves the items no room
          className="grid shrink-0 grid-cols-1 items-center gap-x-2 border-t px-2.5 pt-2.5 [@media(max-height:480px)]:grid-cols-2"
        >
          {footer}
        </div>
      ) : null}
    </>
  );
  const shown = React.useRef(content);
  if (open) shown.current = content;
  return (
    <CossDrawer open={open} onOpenChange={onOpenChange}>
      <DrawerPopup
        ref={popupRef}
        // The sheet itself, so no item looks chosen when it opens
        initialFocus={popupRef}
        variant="inset"
        showBar
        // Only dimmed, so the row that was pressed can still be read
        portalProps={{ className: "[&_[data-slot=drawer-backdrop]]:backdrop-blur-none" }}
        aria-label={title ? undefined : ariaLabel}
        data-testid={dataTestId}
        className={cn(
          "max-h-[85dvh] pt-5! pb-3 sm:mx-auto sm:max-w-[420px]",
          safeArea && "pb-[max(12px,env(safe-area-inset-bottom))] sm:pb-3",
          !open && "pointer-events-none",
          className,
        )}
      >
        {shown.current}
      </DrawerPopup>
    </CossDrawer>
  );
}

export interface ActionSheetItemProps
  extends Omit<React.ComponentProps<typeof UnstyledAction>, "children"> {
  icon?: React.ReactNode;
  /** The current value, or a mark, at the end of the row. */
  trailing?: React.ReactNode;
  destructive?: boolean;
  children: React.ReactNode;
}

export function ActionSheetItem({
  icon,
  trailing,
  destructive = false,
  className,
  children,
  ...props
}: ActionSheetItemProps): React.ReactElement {
  return (
    <UnstyledAction
      className={cn(
        "flex min-h-12 w-full shrink-0 items-center gap-3.5 rounded-xl px-2.5 text-left text-[15px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-64 [&>svg]:size-[19px] [&>svg]:shrink-0",
        destructive
          ? "text-danger hover:bg-danger/8 active:bg-danger/8"
          : "text-foreground hover:bg-accent active:bg-accent",
        className,
      )}
      {...props}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {trailing ? (
        <span className="flex min-w-0 max-w-[45%] shrink-0 items-center gap-1.5 text-[13px] text-muted-foreground">
          {trailing}
        </span>
      ) : null}
    </UnstyledAction>
  );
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

const STACKED_SHEET_OFFSET_PX = 28;
const STACKED_SHEET_INSET_Y_PX = 10;

export interface StackedSheetHostProps {
  open: boolean;
  onBackdropClick: () => void;
  children: React.ReactNode;
  "data-testid"?: string;
}

/**
 * Design-system host for multi-layer stacked peek sheets (`z-50`).
 * Renders via portal with a dim backdrop; clicking outside pops the topmost sheet.
 */
export function StackedSheetHost({
  open,
  onBackdropClick,
  children,
  "data-testid": testId,
}: StackedSheetHostProps) {
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div
      data-testid={testId}
      className="fixed inset-0 z-50 flex justify-end"
      role="presentation"
    >
      <div
        data-testid="stacked-chat-backdrop"
        className="fixed inset-0 bg-black/25 backdrop-blur-[1px] transition-opacity dark:bg-black/45"
        onClick={onBackdropClick}
        aria-hidden="true"
      />
      {children}
    </div>,
    document.body,
  );
}

export interface StackedSheetLayerProps {
  index: number;
  total: number;
  label: string;
  focusLabel: string;
  onFocus?: () => void;
  header: React.ReactNode;
  children: React.ReactNode;
}

/** One sheet inside `StackedSheetHost`, offsetting buried layers cleanly on wider screens. */
export function StackedSheetLayer({
  index,
  total,
  label,
  focusLabel,
  onFocus,
  header,
  children,
}: StackedSheetLayerProps) {
  const depthFromTop = total - 1 - index;
  const isTop = depthFromTop === 0;
  const rightOffset = depthFromTop * STACKED_SHEET_OFFSET_PX;
  const verticalInset = depthFromTop * STACKED_SHEET_INSET_Y_PX;

  return (
    <section
      role="dialog"
      aria-modal={isTop}
      aria-label={label}
      data-stacked-chat-layer="true"
      data-stacked-chat-depth={index}
      data-testid={isTop ? "stacked-chat-top-sheet" : `stacked-chat-sheet-${index}`}
      style={{
        zIndex: 51 + index,
        right: isTop ? 0 : `${rightOffset}px`,
        ...(depthFromTop > 0
          ? {
              top: `${verticalInset}px`,
              bottom: `${verticalInset}px`,
            }
          : undefined),
      }}
      className={cn(
        "fixed inset-y-0 right-0 flex w-full flex-col overflow-hidden bg-background-secondary text-foreground shadow-2xl transition-all duration-200 ease-out",
        "sm:w-[min(780px,calc(100vw-56px))] sm:rounded-l-2xl sm:border-l sm:border-border",
        !isTop && "hidden sm:flex sm:rounded-l-2xl sm:border sm:border-border/80",
      )}
    >
      {header}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {children}
        {!isTop && onFocus ? (
          <UnstyledAction
            data-testid={`stacked-chat-focus-${index}`}
            aria-label={focusLabel}
            onClick={onFocus}
            className="absolute inset-0 z-20 cursor-pointer bg-background/45 transition-colors hover:bg-background/25"
          />
        ) : null}
      </div>
    </section>
  );
}
