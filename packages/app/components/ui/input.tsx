import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/cn";

/**
 * Coss UI Input primitive — exact same height scale as `<Button />`
 * (`sm` = h-8 / 32px, `default` = h-9 / 36px, `lg` = h-10 / 40px).
 */
export const inputVariants = cva(
  [
    "box-border flex w-full min-w-0 rounded-lg border border-border-outline bg-surface not-dark:bg-clip-padding",
    "font-sans text-foreground placeholder:text-foreground-muted/75 shadow-xs",
    "transition-[border-color,box-shadow] duration-150",
    "focus-visible:outline-none focus-visible:border-foreground/35 focus-visible:ring-[3px] focus-visible:ring-foreground/[0.08]",
    "disabled:cursor-not-allowed disabled:opacity-60",
    "[&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none",
  ].join(" "),
  {
    variants: {
      inputSize: {
        sm: "h-8 px-2.5 text-[13px]",
        default: "h-9 px-3 text-sm",
        lg: "h-10 px-3.5 text-sm",
      },
    },
    defaultVariants: {
      inputSize: "default",
    },
  },
);

export interface InputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "size">,
    VariantProps<typeof inputVariants> {}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, inputSize, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(inputVariants({ inputSize }), className)}
      {...props}
    />
  ),
);

Input.displayName = "Input";

export type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement>;

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, ...props }, ref) => (
    <textarea
      ref={ref}
      className={cn(
        "box-border flex w-full min-w-0 rounded-xl border border-border-outline bg-surface px-3 py-2.5",
        "font-sans text-sm leading-relaxed text-foreground placeholder:text-foreground-muted shadow-sm",
        "transition-[border-color,box-shadow] duration-150",
        "focus-visible:outline-none focus-visible:border-foreground/35 focus-visible:ring-[3px] focus-visible:ring-foreground/[0.08]",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  ),
);

Textarea.displayName = "Textarea";
