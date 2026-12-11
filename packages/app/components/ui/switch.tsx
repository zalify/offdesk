import * as React from "react";
import { cn } from "@/lib/cn";

export interface SwitchProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

/**
 * Official Coss UI Switch primitive (`coss.com/ui/r/switch.json`):
 * - Compact `h-[18px] w-[30px]` desktop / `h-[22px] w-[38px]` touch track (`p-px rounded-full`)
 * - Crisp thumb with whisper-light shadow and smooth translate
 * - Full Dark + Monochrome contrast via `bg-brand` / `bg-on-brand`
 */
export const Switch = React.forwardRef<HTMLButtonElement, SwitchProps>(
  ({ checked, onCheckedChange, className, disabled, ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      role="switch"
      aria-checked={checked}
      data-slot="switch"
      data-checked={checked ? "" : undefined}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "inline-flex h-[22px] w-[38px] shrink-0 cursor-pointer items-center rounded-full border-0 p-[2px] outline-none transition-[background-color,box-shadow] duration-200 sm:h-[18px] sm:w-[30px]",
        "focus-visible:ring-2 focus-visible:ring-foreground/20 focus-visible:ring-offset-1 focus-visible:ring-offset-background",
        "disabled:cursor-not-allowed disabled:opacity-60",
        checked ? "bg-brand" : "bg-border",
        className,
      )}
      {...props}
    >
      <span
        data-slot="switch-thumb"
        aria-hidden="true"
        className={cn(
          "pointer-events-none block aspect-square h-full rounded-full shadow-xs transition-transform duration-150 will-change-transform",
          checked
            ? "translate-x-[16px] bg-on-brand sm:translate-x-[12px]"
            : "translate-x-0 bg-surface",
        )}
      />
    </button>
  ),
);
Switch.displayName = "Switch";
