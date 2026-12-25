import React, { useEffect } from "react";
import { FileAudio, FileText, PanelRight, X } from "lucide-react";
import { FullscreenOverlay, UnstyledAction } from "@/components/odk-ui";
import { cn } from "@/lib/cn";

export interface DocumentReaderModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  mode: "document" | "audio";
  isZh: boolean;
  onClose: () => void;
  onDockToSide?: () => void;
  headerActions?: React.ReactNode;
  children: React.ReactNode;
  testId?: string;
}

export function DocumentReaderModal({
  open,
  title,
  subtitle,
  mode,
  isZh,
  onClose,
  onDockToSide,
  headerActions,
  children,
  testId = "document-reader-modal",
}: DocumentReaderModalProps): React.ReactElement | null {
  // Escape to close
  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <FullscreenOverlay
      open={open}
      aria-label={title}
      data-testid={testId}
      onBackdropClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="z-[115] flex items-center justify-center bg-black/60 p-3 backdrop-blur-[2px] sm:p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={cn(
          "flex flex-col overflow-hidden rounded-2xl border border-border-outline bg-background text-foreground shadow-2xl",
          mode === "audio"
            ? "w-[min(92vw,480px)] max-h-[85vh]"
            : "h-[min(90vh,860px)] w-[min(94vw,1120px)]",
        )}
        data-testid={`${testId}-panel`}
        data-mode={mode}
      >
        {/* Single-row header */}
        <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border-outline bg-surface/70 px-4">
          <div className="flex min-w-0 items-center gap-2">
            {mode === "audio" ? (
              <FileAudio
                size={15}
                strokeWidth={1.85}
                className="shrink-0 text-foreground-muted"
              />
            ) : (
              <FileText
                size={15}
                strokeWidth={1.85}
                className="shrink-0 text-foreground-muted"
              />
            )}
            <span
              className="truncate text-sm font-medium text-foreground"
              title={subtitle || title}
            >
              {title}
            </span>
            {subtitle && subtitle !== title ? (
              <span
                className="hidden min-w-0 truncate font-mono text-[11px] text-foreground-muted sm:inline"
                title={subtitle}
              >
                {subtitle}
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {headerActions ? (
              <div className="flex items-center gap-1">{headerActions}</div>
            ) : null}
            {onDockToSide ? (
              <UnstyledAction
                onClick={onDockToSide}
                title={isZh ? "停靠到右侧面板" : "Dock to right side panel"}
                data-testid={`${testId}-dock`}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border-outline bg-surface px-2.5 text-xs font-medium text-foreground-secondary transition-colors hover:bg-surface-hover hover:text-foreground"
              >
                <PanelRight size={13} strokeWidth={1.85} />
                <span className="max-sm:hidden">
                  {isZh ? "停靠右侧" : "Dock to side"}
                </span>
              </UnstyledAction>
            ) : null}
            <UnstyledAction
              onClick={onClose}
              aria-label={isZh ? "关闭" : "Close"}
              title={isZh ? "关闭 (Esc)" : "Close (Esc)"}
              data-testid={`${testId}-close`}
              className="inline-flex size-7 items-center justify-center rounded-lg text-foreground-muted transition-colors hover:bg-surface-hover hover:text-foreground"
            >
              <X size={16} strokeWidth={2} />
            </UnstyledAction>
          </div>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-hidden">{children}</div>
      </div>
    </FullscreenOverlay>
  );
}
