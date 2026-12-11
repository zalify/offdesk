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
        <BaseDialog.Backdrop className="fixed inset-0 z-[1200] bg-black/35 backdrop-blur-[1px] transition-opacity" />
        <div
          className={cn(
            "pointer-events-none fixed inset-0 z-[1201] flex justify-center p-4",
            align === "top" ? "items-start pt-[12vh]" : "items-center",
          )}
        >
          <BaseDialog.Popup
            data-testid={testId}
            className={cn(
              "pointer-events-auto flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-border-outline bg-surface font-sans text-foreground shadow-2xl outline-none",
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
        "flex items-center justify-end gap-2 border-t border-border-outline bg-background px-5 py-3",
        className,
      )}
      {...props}
    />
  );
}
