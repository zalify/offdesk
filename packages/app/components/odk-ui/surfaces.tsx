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
import { Spinner } from "@/components/ui/spinner";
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
export const CardFrame = Frame;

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

export interface SectionCardProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  panelClassName?: string;
  "data-testid"?: string;
}

/**
 * ODK SectionCard — strict slot-based card container built on CardFrame.
 * Pages pass `title`, `description`, `icon`, `action`, `footer`, and `children`
 * without hand-styling card chrome or typography.
 */
export function SectionCard({
  title,
  description,
  icon,
  action,
  footer,
  children,
  className,
  panelClassName,
  "data-testid": dataTestId,
}: SectionCardProps): React.ReactElement {
  return (
    <CardFrame className={className} data-testid={dataTestId}>
      <CardFrameHeader className="flex-col items-start gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
        <div className="flex w-full min-w-0 flex-col gap-0.5 sm:w-auto">
          <CardFrameTitle className="flex items-center gap-2">
            {icon}
            <span>{title}</span>
          </CardFrameTitle>
          {description ? (
            <CardFrameDescription>{description}</CardFrameDescription>
          ) : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </CardFrameHeader>
      <CardPanel className={panelClassName}>{children}</CardPanel>
      {footer ? <CardFrameFooter>{footer}</CardFrameFooter> : null}
    </CardFrame>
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
  Spinner,
  Skeleton,
  Kbd,
  KbdGroup,
  ScrollArea,
};
