import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/cn";

/**
 * Coss UI Button primitive (Tailwind + cva).
 * Shares exact control heights with `<Input />` (`sm` = h-8 / 32px, `default` = h-9 / 36px, `lg` = h-10 / 40px)
 * and always sets `shrink-0` so flex layouts never collapse buttons.
 */
export const buttonVariants = cva(
  [
    "box-border inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap",
    "rounded-lg border font-sans font-medium leading-none select-none cursor-pointer",
    "transition-[background-color,border-color,color,box-shadow,filter,opacity] duration-150",
    "focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-foreground/[0.12]",
    "disabled:pointer-events-none disabled:opacity-50",
  ].join(" "),
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-brand text-white shadow-sm hover:brightness-105 active:translate-y-[0.5px]",
        outline:
          "border-border-outline bg-surface text-foreground shadow-sm hover:bg-background-secondary",
        secondary:
          "border-transparent bg-surface-hover text-foreground hover:bg-surface-hover/80",
        ghost:
          "border-transparent bg-transparent text-foreground-secondary shadow-none hover:bg-surface-hover/60 hover:text-foreground",
        destructive:
          "border-transparent bg-transparent text-danger shadow-none hover:bg-danger/10",
      },
      size: {
        xs: "h-6 rounded-md px-2 text-xs",
        sm: "h-8 rounded-lg px-2.5 text-[13px]",
        default: "h-9 rounded-lg px-3.5 text-sm",
        lg: "h-10 rounded-lg px-4 text-sm",
        icon: "h-9 w-9 p-0",
        "icon-sm": "h-8 w-8 p-0",
        "icon-xs": "h-7 w-7 rounded-md p-0",
      },
    },
    defaultVariants: {
      variant: "outline",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = "button", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  ),
);

Button.displayName = "Button";
