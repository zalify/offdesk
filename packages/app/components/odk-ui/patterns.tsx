"use client";

import * as React from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";
import { useOdkUiStore, type OdkActionState } from "@/lib/odkUiStore";
import { Button, type ButtonProps } from "./controls";
import { Badge, Spinner } from "./surfaces";

export interface NavRowProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  tone?: "default" | "accent";
  density?: "compact" | "default" | "comfortable";
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
}

/**
 * ODK NavRow — unified interactive list/navigation row primitive.
 * Replaces all hand-written `<button>` sidebar items, thread rows, file rows,
 * command palette rows, and task rows across desktop and mobile views.
 */
export const NavRow = React.forwardRef<HTMLButtonElement, NavRowProps>(
  (
    {
      active = false,
      tone = "default",
      density = "default",
      leading,
      trailing,
      className,
      children,
      type = "button",
      ...props
    },
    ref,
  ) => (
    <button
      ref={ref}
      type={type}
      data-slot="odk-nav-row"
      data-active={active ? "" : undefined}
      className={cn(
        "group relative flex w-full shrink-0 cursor-pointer items-center gap-2 rounded-lg border text-left font-sans outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50",
        density === "compact" && "min-h-7 px-2 py-1 text-[13px]",
        density === "default" && "min-h-8 px-2.5 py-1.5 text-[13.5px]",
        density === "comfortable" && "min-h-10 px-3 py-2 text-sm",
        tone === "accent"
          ? "border-brand/25 bg-brand/5 font-medium text-brand hover:bg-brand/10"
          : active
            ? "border-border bg-card font-medium text-foreground shadow-xs/5"
            : "border-transparent bg-transparent font-normal text-foreground-secondary hover:bg-accent hover:text-foreground",
        className,
      )}
      {...props}
    >
      {leading}
      <span className="flex min-w-0 flex-1 items-center gap-2">{children}</span>
      {trailing}
    </button>
  ),
);
NavRow.displayName = "OdkNavRow";

export interface SelectableCardProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  selected?: boolean;
}

/**
 * ODK SelectableCard — unified radio/option card primitive for settings,
 * accent themes, agent pickers, and provider cards.
 */
export const SelectableCard = React.forwardRef<
  HTMLButtonElement,
  SelectableCardProps
>(({ selected = false, className, type = "button", ...props }, ref) => (
  <button
    ref={ref}
    type={type}
    data-slot="odk-selectable-card"
    data-selected={selected ? "" : undefined}
    className={cn(
      "relative flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left font-sans outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50",
      selected
        ? "border-brand bg-card text-foreground ring-1 ring-brand/20 shadow-xs/5"
        : "border-border-outline bg-background text-foreground-secondary hover:border-border-strong hover:bg-surface-hover/50 hover:text-foreground",
      className,
    )}
    {...props}
  />
));
SelectableCard.displayName = "OdkSelectableCard";

export interface BotAvatarTileProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  avatar: React.ReactNode;
  active?: boolean;
  dashed?: boolean;
  statusIndicator?: React.ReactNode;
}

/**
 * ODK BotAvatarTile — circular Bot avatar button with optional status badge and label.
 */
export const BotAvatarTile = React.forwardRef<
  HTMLButtonElement,
  BotAvatarTileProps
>(
  (
    {
      label,
      avatar,
      active = false,
      dashed = false,
      statusIndicator,
      className,
      type = "button",
      ...props
    },
    ref,
  ) => (
    <button
      ref={ref}
      type={type}
      data-slot="odk-bot-tile"
      data-active={active ? "" : undefined}
      className={cn(
        "group flex w-[50px] shrink-0 cursor-pointer flex-col items-center gap-1 rounded-lg border-0 bg-transparent p-1 font-sans outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
      {...props}
    >
      <span
        className={cn(
          "relative inline-flex size-10 items-center justify-center rounded-full border text-sm font-semibold transition-all",
          dashed
            ? "border-dashed border-border bg-transparent text-muted-foreground group-hover:border-foreground/40 group-hover:bg-accent group-hover:text-foreground"
            : active
              ? "border-primary bg-card text-foreground ring-2 ring-primary/25 shadow-xs"
              : "border-border bg-card text-foreground shadow-xs/5 group-hover:border-foreground/30",
        )}
      >
        {avatar}
        {statusIndicator}
      </span>
      <span
        className={cn(
          "w-full truncate text-center text-[11px] leading-tight",
          active
            ? "font-semibold text-foreground"
            : "font-medium text-muted-foreground group-hover:text-foreground",
        )}
      >
        {label}
      </span>
    </button>
  ),
);
BotAvatarTile.displayName = "OdkBotAvatarTile";

export interface ActionChipProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  tone?: "default" | "brand" | "danger";
}

/**
 * ODK ActionChip — compact pill/chip trigger (Relay status pill, breadcrumb item,
 * inline disclosure toggle, quick prompt chip, attachment preview tile).
 */
export const ActionChip = React.forwardRef<HTMLButtonElement, ActionChipProps>(
  (
    {
      active = false,
      tone = "default",
      className,
      type = "button",
      ...props
    },
    ref,
  ) => (
    <button
      ref={ref}
      type={type}
      data-slot="odk-action-chip"
      className={cn(
        "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 font-sans text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50",
        tone === "brand" &&
          "border-brand bg-card text-foreground ring-1 ring-brand/20 shadow-2xs hover:bg-surface-hover/40",
        tone === "danger" &&
          "border-destructive/30 bg-destructive/8 text-destructive-foreground hover:bg-destructive/14",
        tone === "default" &&
          (active
            ? "border-brand bg-card text-foreground ring-1 ring-brand/20 shadow-2xs"
            : "border-border-outline bg-surface text-foreground-secondary hover:border-border-strong hover:bg-surface-hover/50 hover:text-foreground"),
        className,
      )}
      {...props}
    />
  ),
);
ActionChip.displayName = "OdkActionChip";

export interface UnstyledActionProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {}

/**
 * ODK UnstyledAction — accessible interactive button wrapper for custom hit targets
 * (e.g. collapsible headers, inline links, file thumbnails, rename triggers) so screen
 * files never emit raw `<button>` tags directly.
 */
export const UnstyledAction = React.forwardRef<
  HTMLButtonElement,
  UnstyledActionProps
>(({ className, type = "button", ...props }, ref) => (
  <button
    ref={ref}
    type={type}
    data-slot="odk-action"
    className={cn(
      "cursor-pointer border-0 bg-transparent p-0 font-sans text-inherit outline-none focus-visible:ring-2 focus-visible:ring-ring",
      className,
    )}
    {...props}
  />
));
UnstyledAction.displayName = "OdkUnstyledAction";

export type NoticeBannerTone = "brand" | "neutral" | "success" | "danger";

export interface NoticeBannerProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  /** 15px icon shown before the title. */
  icon?: React.ReactNode;
  tone?: NoticeBannerTone;
  /** One short sentence: the state, with numbers. */
  title: React.ReactNode;
  /** Optional second line (errors, details). */
  description?: React.ReactNode;
  /** Buttons / selects. On narrow containers they wrap to their own row. */
  actions?: React.ReactNode;
}

const NOTICE_TONE: Record<NoticeBannerTone, string> = {
  brand: "border-brand/25 bg-brand/6",
  neutral: "border-border-outline bg-background-secondary/60",
  success: "border-success/25 bg-success/6",
  danger: "border-danger/30 bg-danger/6",
};

/**
 * Inline notice banner (migration prompts, sync state, warnings).
 *
 * Phone rule: the text always gets the full width. It is a container query, not
 * a viewport one, so the banner also stacks inside a narrow desktop pane:
 * - under 32rem: icon + text on the first row, actions on a second row aligned
 *   with the text (never squeezing the text into a narrow column);
 * - from 32rem: one row, actions on the right.
 */
export const NoticeBanner = React.forwardRef<HTMLDivElement, NoticeBannerProps>(
  (
    { icon, tone = "brand", title, description, actions, className, ...props },
    ref,
  ) => (
    <div ref={ref} className={cn("@container", className)} {...props}>
      <div
        data-slot="odk-notice-banner"
        className={cn(
          "flex flex-col gap-2.5 rounded-xl border px-3.5 py-3 text-xs @lg:flex-row @lg:items-center @lg:py-2.5",
          NOTICE_TONE[tone],
        )}
      >
        <div className="flex min-w-0 flex-1 items-start gap-2 @lg:items-center">
          {icon ? (
            <span className="mt-px flex size-[15px] shrink-0 items-center justify-center @lg:mt-0">
              {icon}
            </span>
          ) : null}
          <div className="odk-selectable min-w-0 flex-1">
            <div className="text-[13px] leading-snug font-medium text-foreground @lg:text-xs">
              {title}
            </div>
            {description ? (
              <div className="mt-0.5 text-[11.5px] leading-snug text-foreground-muted">
                {description}
              </div>
            ) : null}
          </div>
        </div>
        {actions ? (
          <div
            className={cn(
              "flex flex-wrap items-center gap-2 @lg:shrink-0 @lg:flex-nowrap",
              icon ? "pl-[23px] @lg:pl-0" : undefined,
            )}
          >
            {actions}
          </div>
        ) : null}
      </div>
    </div>
  ),
);
NoticeBanner.displayName = "OdkNoticeBanner";

export interface NoticeBannerActionProps
  extends Omit<ButtonProps, "onClick" | "children"> {
  /**
   * Where the tap is recorded in the Zustand UI store (`actionStates`): name the action
   * and its subject, e.g. "task-ai:retry-save:<taskId>". Views showing the same key
   * show the same state.
   */
  actionKey: string;
  onAction: () => unknown;
  /** 11px icon shown before the label (replaced by a spinner while it runs). */
  icon?: React.ReactNode;
  children: React.ReactNode;
  /** The label while it runs, e.g. "重试中…". */
  runningLabel?: React.ReactNode;
  /**
   * Stay disabled once it has run fine (default): the banner is about to go away or
   * change, and a second tap would only repeat it.
   */
  disableWhenDone?: boolean;
}

/**
 * A button in a `NoticeBanner`'s `actions`. A tap is recorded in the Zustand UI store
 * (`runTrackedAction`): while it runs the button shows a spinner and ignores more taps,
 * and the state outlives the banner re-rendering.
 */
export function NoticeBannerAction({
  actionKey,
  onAction,
  ...props
}: NoticeBannerActionProps) {
  const status = useOdkUiStore((s) => s.actionStates[actionKey]?.status);
  const runTrackedAction = useOdkUiStore((s) => s.runTrackedAction);
  return (
    <NoticeBannerActionButton
      status={status ?? "idle"}
      onClick={() => void runTrackedAction(actionKey, onAction)}
      {...props}
    />
  );
}

export interface NoticeBannerActionButtonProps
  extends Omit<NoticeBannerActionProps, "actionKey" | "onAction"> {
  status: OdkActionState["status"] | "idle";
  onClick: () => void;
}

/** What `NoticeBannerAction` shows for a given state (no store; for tests and previews). */
export function NoticeBannerActionButton({
  status,
  onClick,
  icon,
  children,
  runningLabel,
  disableWhenDone = true,
  variant = "outline",
  size = "xs",
  disabled,
  ...props
}: NoticeBannerActionButtonProps) {
  const running = status === "running";
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      data-action-state={status}
      aria-busy={running || undefined}
      disabled={disabled || running || (disableWhenDone && status === "done")}
      onClick={onClick}
      {...props}
    >
      {running ? <Spinner className="size-3" /> : icon}
      <span>{running && runningLabel ? runningLabel : children}</span>
    </Button>
  );
}
