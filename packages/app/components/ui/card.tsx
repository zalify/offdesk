import * as React from "react";
import { cn } from "@/lib/cn";

/**
 * Coss UI CardFrame (`p-card-5` geometry):
 * Muted rounded-2xl outer frame + flush `-m-px` pure-surface rounded-xl inner panel.
 */
export const CardFrame = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      "relative flex flex-col rounded-2xl border border-border-outline bg-background shadow-sm",
      className,
    )}
    {...props}
  />
));
CardFrame.displayName = "CardFrame";

export const CardFrameHeader = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("flex flex-col gap-0.5 px-4 py-3.5", className)}
    {...props}
  />
));
CardFrameHeader.displayName = "CardFrameHeader";

export const CardFrameTitle = React.forwardRef<
  HTMLHeadingElement,
  React.HTMLAttributes<HTMLHeadingElement>
>(({ className, ...props }, ref) => (
  <h3
    ref={ref}
    className={cn("font-sans text-sm font-semibold leading-snug text-foreground", className)}
    {...props}
  />
));
CardFrameTitle.displayName = "CardFrameTitle";

export const CardFrameDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <p
    ref={ref}
    className={cn("font-sans text-sm leading-snug text-foreground-muted", className)}
    {...props}
  />
));
CardFrameDescription.displayName = "CardFrameDescription";

export const CardPanel = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      "relative -m-px rounded-xl border border-border-outline bg-surface p-4 shadow-sm",
      className,
    )}
    {...props}
  />
));
CardPanel.displayName = "CardPanel";

export const CardFrameFooter = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      "flex items-center gap-2 px-4 py-3 font-sans text-[13px] text-foreground-muted",
      className,
    )}
    {...props}
  />
));
CardFrameFooter.displayName = "CardFrameFooter";
