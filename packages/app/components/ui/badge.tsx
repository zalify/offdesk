import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/cn";

/**
 * Coss UI neutral hairline Badge (monochrome + optional subtle status dot;
 * strictly avoids garish rainbow Tailwind pill fills).
 */
export const badgeVariants = cva(
  "inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border-outline bg-surface px-2 py-0.5 font-sans text-xs font-medium leading-4 text-foreground-secondary shadow-sm",
  {
    variants: {
      variant: {
        outline: "border-border-outline bg-surface text-foreground-secondary",
        muted: "border-transparent bg-surface-hover/70 text-foreground-secondary shadow-none",
        mono: "border-border-outline bg-background font-mono text-[11px] text-foreground-secondary shadow-none",
      },
    },
    defaultVariants: {
      variant: "outline",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {
  dot?: "idle" | "run" | "ok" | "wa" | "err";
}

const DOT_CLASSES: Record<NonNullable<BadgeProps["dot"]>, string> = {
  idle: "bg-foreground-muted",
  run: "bg-brand",
  ok: "bg-success",
  wa: "bg-warning",
  err: "bg-danger",
};

export const Badge = React.forwardRef<HTMLSpanElement, BadgeProps>(
  ({ className, variant, dot, children, ...props }, ref) => (
    <span
      ref={ref}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    >
      {dot ? (
        <span
          aria-hidden="true"
          className={cn("h-1.5 w-1.5 shrink-0 rounded-full", DOT_CLASSES[dot])}
        />
      ) : null}
      {children}
    </span>
  ),
);
Badge.displayName = "Badge";
