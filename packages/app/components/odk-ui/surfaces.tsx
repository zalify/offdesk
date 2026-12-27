"use client";

import * as React from "react";
import {
  Badge as CossBadge,
  badgeVariants,
  type BadgeProps as CossBadgeProps,
} from "@/components/ui/badge";
import {
  Frame,
  FrameDescription,
  FrameFooter,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@/components/ui/frame";
import {
  Card,
  CardAction,
  CardDescription,
  CardFooter,
  CardHeader,
  CardPanel as CossCardPanel,
  CardTitle,
} from "@/components/ui/card";
import {
  Avatar,
  AvatarFallback,
  AvatarGroup,
  AvatarGroupCount,
  AvatarImage,
} from "@/components/ui/avatar";
import { Separator } from "@/components/ui/separator";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Spinner as CossSpinner } from "@/components/ui/spinner";
import { Skeleton } from "@/components/ui/skeleton";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/cn";

export type OdkBadgeVariant =
  | NonNullable<CossBadgeProps["variant"]>
  | "brand"
  | "danger"
  | "neutral"
  | "mono";

export interface BadgeProps extends Omit<CossBadgeProps, "variant"> {
  variant?: OdkBadgeVariant;
}

/**
 * ODK Badge — backed by official Coss UI Badge (`@/components/ui/badge`).
 * Maps ODK semantic aliases (`brand`, `danger`, `neutral`, `mono`) cleanly onto Coss UI variants.
 */
const ODK_BADGE_SCALE: Record<
  NonNullable<CossBadgeProps["size"]>,
  string
> = {
  sm: "h-4.5 min-w-4.5 text-[11px] sm:h-4 sm:min-w-4 sm:text-[10px]",
  default: "h-5 min-w-5 text-xs sm:h-4.5 sm:min-w-4.5 sm:text-xs",
  lg: "h-5.5 min-w-5.5 text-[13px] sm:h-5.5 sm:min-w-5.5 sm:text-sm",
};

export function Badge({
  variant = "secondary",
  size = "default",
  className,
  ...props
}: BadgeProps): React.ReactElement {
  let cossVariant: CossBadgeProps["variant"];
  let extraClass = "";
  switch (variant) {
    case "brand":
      cossVariant = "info";
      break;
    case "danger":
      cossVariant = "error";
      break;
    case "neutral":
      cossVariant = "secondary";
      break;
    case "mono":
      cossVariant = "outline";
      extraClass = "font-mono";
      break;
    default:
      cossVariant = variant;
  }
  const scaleClass = size ? ODK_BADGE_SCALE[size] : ODK_BADGE_SCALE.default;
  return (
    <CossBadge
      variant={cossVariant}
      size={size}
      className={cn(scaleClass, extraClass, className)}
      {...props}
    />
  );
}

export type StatusDotTone =
  | "run"
  | "wa"
  | "ok"
  | "err"
  | "idle"
  | "online"
  | "offline";

const STATUS_DOT_CLASSES: Record<StatusDotTone, string> = {
  run: "bg-primary",
  wa: "bg-warning",
  ok: "bg-success",
  online: "bg-success",
  err: "bg-destructive",
  idle: "bg-muted-foreground",
  offline: "bg-muted-foreground/60",
};

export interface StatusDotProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: StatusDotTone;
  size?: "xs" | "sm" | "md";
}

export function StatusDot({
  tone = "idle",
  size = "sm",
  className,
  ...props
}: StatusDotProps): React.ReactElement {
  return (
    <span
      aria-hidden="true"
      data-slot="odk-status-dot"
      data-tone={tone}
      className={cn(
        "inline-block shrink-0 rounded-full",
        size === "xs" && "size-1.5",
        size === "sm" && "size-2",
        size === "md" && "size-2.5",
        STATUS_DOT_CLASSES[tone],
        className,
      )}
      {...props}
    />
  );
}

/**
 * ODK CardFrame family — backed 1:1 by official Coss UI Frame (`@/components/ui/frame`),
 * with ODK's standardized typography scale (15px semibold title, 12px muted description & footer).
 * Screen files should fill these slots without customizing card typography or chrome.
 */
export function CardFrame({
  className,
  ...props
}: React.ComponentProps<typeof Frame>): React.ReactElement {
  // `bg-frame` in place of Coss's `bg-muted/72`: a tray has to show on the canvas too
  return <Frame className={cn("bg-frame", className)} {...props} />;
}

export function CardFrameHeader({
  className,
  ...props
}: React.ComponentProps<typeof FrameHeader>): React.ReactElement {
  return (
    <FrameHeader
      className={cn("gap-1 px-5 py-3.5", className)}
      {...props}
    />
  );
}

export function CardFrameTitle({
  className,
  ...props
}: React.ComponentProps<typeof FrameTitle>): React.ReactElement {
  return (
    <FrameTitle
      className={cn(
        "text-[15px] font-semibold leading-snug tracking-[-0.01em] text-foreground",
        className,
      )}
      {...props}
    />
  );
}

export function CardFrameDescription({
  className,
  ...props
}: React.ComponentProps<typeof FrameDescription>): React.ReactElement {
  return (
    <FrameDescription
      className={cn("text-xs leading-relaxed text-muted-foreground", className)}
      {...props}
    />
  );
}

export const CardPanel = FramePanel;

export function CardFrameFooter({
  className,
  ...props
}: React.ComponentProps<typeof FrameFooter>): React.ReactElement {
  return (
    <FrameFooter
      className={cn(
        "px-5 py-3 text-xs leading-relaxed text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

export interface SectionCardProps
  extends Omit<React.ComponentProps<typeof Frame>, "title"> {
  /** Header, left: what this card is about. */
  title: React.ReactNode;
  /** Header, under the title at full width: one sentence. */
  description?: React.ReactNode;
  /** Header, before the title: a 15–16px icon. */
  icon?: React.ReactNode;
  /** Header, right: one small thing about the whole card (a status badge, a count, "Refresh all"). */
  action?: React.ReactNode;
  /** Body: content and fields. */
  children: React.ReactNode;
  /**
   * The body is a list of rows with hairlines between them. Each row brings its own
   * `px-4 py-3`, which lines its text up with the title.
   */
  rows?: boolean;
  /** Footer, left: a hint or state in words ("Unsaved changes"). */
  footer?: React.ReactNode;
  /** Footer, right: the buttons that act on the card (save, check, switch, delete), main one last. */
  actions?: React.ReactNode;
  /** Layout inside the body only (gap, text). Padding belongs to the card. */
  panelClassName?: string;
}

/**
 * ODK SectionCard — the one card layout: header / body / footer, filled through slots.
 *
 * It lays itself out by its own width, never the screen's: on a foldable or in a split
 * pane the card is much narrower than the viewport, so `sm:` / `md:` would put text and
 * buttons side by side with no room for the text. Title and `action`, and hint and
 * `actions`, share a row while both fit and wrap when they don't. The card is a
 * container, so its content uses `@md:` / `@lg:` in the same way.
 */
export function SectionCard({
  title,
  description,
  icon,
  action,
  children,
  rows = false,
  footer,
  actions,
  className,
  panelClassName,
  ...props
}: SectionCardProps): React.ReactElement {
  return (
    <CardFrame className={cn("@container", className)} {...props}>
      <CardFrameHeader>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          <CardFrameTitle className="flex min-w-0 flex-auto items-center gap-2">
            {icon}
            <span className="min-w-0">{title}</span>
          </CardFrameTitle>
          {action ? (
            <div className="flex max-w-full shrink-0 items-center gap-2">{action}</div>
          ) : null}
        </div>
        {description ? (
          <CardFrameDescription>{description}</CardFrameDescription>
        ) : null}
      </CardFrameHeader>
      <CardPanel
        className={cn(
          "flex flex-col",
          rows ? "divide-y divide-border p-1" : "gap-3",
          panelClassName,
        )}
      >
        {children}
      </CardPanel>
      {footer || actions ? (
        <CardFrameFooter className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {footer ? <div className="min-w-0 flex-[1_1_12rem]">{footer}</div> : null}
          {actions ? (
            <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
              {actions}
            </div>
          ) : null}
        </CardFrameFooter>
      ) : null}
    </CardFrame>
  );
}

/**
 * The size comes from `className` ("size-4"). There is no `size` prop: the icon would
 * write it to the SVG's width and height, where a name like "md" is invalid and the
 * spinner grows to fill its parent.
 */
export function Spinner(
  props: Omit<React.ComponentProps<typeof CossSpinner>, "size">,
): React.ReactElement {
  return <CossSpinner {...props} />;
}

/**
 * What a pane shows while its code loads (the `Suspense` fallback of a `React.lazy`
 * pane). The spinner appears after a second, so a pane that loads sooner doesn't flash one.
 */
export function PaneLoading({ className }: { className?: string }): React.ReactElement {
  return (
    <div
      data-testid="pane-loading"
      className={cn(
        "flex h-full min-h-40 w-full flex-1 items-center justify-center text-foreground-muted",
        className,
      )}
    >
      <span className="flex animate-[offdeskFadeIn_150ms_ease-out_1s_both]">
        <Spinner className="size-5" />
      </span>
    </div>
  );
}

export {
  badgeVariants,
  Card,
  CardAction,
  CardDescription,
  CardFooter,
  CardHeader,
  CossCardPanel as CardBody,
  CardTitle,
  Avatar,
  AvatarFallback,
  AvatarGroup,
  AvatarGroupCount,
  AvatarImage,
  Separator,
  Separator as Divider,
  Empty as EmptyState,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
  Skeleton,
  Kbd,
  KbdGroup,
  ScrollArea,
};
