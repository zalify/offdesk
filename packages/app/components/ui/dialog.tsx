import * as React from "react";
import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { cn } from "@/lib/cn";

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
  align?: "center" | "top";
  className?: string;
  testId?: string;
}

/**
 * Coss UI Dialog primitive powered by `@base-ui/react/dialog`
 * (focus trap, Escape dismiss, backdrop click, ARIA dialog semantics).
 */
export function Dialog({
  open,
  onOpenChange,
  children,
  align = "center",
  className,
  testId,
}: DialogProps) {
  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="fixed inset-0 z-[1200] bg-black/32 backdrop-blur-sm transition-all duration-200" />
        <div
          className={cn(
            "pointer-events-none fixed inset-0 z-[1201] flex justify-center p-4",
            align === "top" ? "items-start pt-[12vh]" : "items-center",
          )}
        >
          <BaseDialog.Popup
            data-testid={testId}
            className={cn(
              "pointer-events-auto relative flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-border-outline bg-surface font-sans text-foreground shadow-lg outline-none not-dark:bg-clip-padding before:pointer-events-none before:absolute before:inset-0 before:rounded-[15px] before:shadow-[0_1px_rgb(0_0_0/0.04)] dark:before:shadow-[0_-1px_rgb(255_255_255/0.06)]",
              className,
            )}
          >
            {children}
          </BaseDialog.Popup>
        </div>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

export function DialogHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("flex flex-col gap-1 px-5 pt-5", className)}
      {...props}
    />
  );
}

export function DialogTitle({
  className,
  ...props
}: React.HTMLAttributes<HTMLHeadingElement>) {
  return (
    <BaseDialog.Title
      className={cn(
        "m-0 font-sans text-[15px] font-semibold leading-snug text-foreground",
        className,
      )}
      {...props}
    />
  );
}

export function DialogDescription({
  className,
  ...props
}: React.HTMLAttributes<HTMLParagraphElement>) {
  return (
    <BaseDialog.Description
      className={cn(
        "m-0 font-sans text-[13px] leading-relaxed text-foreground-secondary",
        className,
      )}
      {...props}
    />
  );
}

export function DialogBody({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4",
        className,
      )}
      {...props}
    />
  );
}

export function DialogFooter({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex items-center justify-end gap-2 border-t border-border-outline bg-background-secondary/80 px-5 py-3",
        className,
      )}
      {...props}
    />
  );
}
