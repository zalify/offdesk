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
export function Badge({
  variant = "secondary",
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
  return (
    <CossBadge
      variant={cossVariant}
      className={cn(extraClass, className)}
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
 * ODK CardFrame family — backed 1:1 by official Coss UI Frame (`@/components/ui/frame`).
 */
export const CardFrame = Frame;
export const CardFrameHeader = FrameHeader;
export const CardFrameTitle = FrameTitle;
export const CardFrameDescription = FrameDescription;
export const CardPanel = FramePanel;
export const CardFrameFooter = FrameFooter;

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
