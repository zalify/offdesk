import { useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { type BootStep } from "@/lib/bootScreen";
import { Logo } from "@/components/odk-ui";

/**
 * Offdesk Plan 1 Minimal Breathing BootScreen:
 * - Centered 48px C2 Precision Glass Bevel Logo with subtle breathing pulse
 * - Clean `Offdesk` wordmark
 * - 112px sleek indeterminate scanning progress bar
 * - Single muted status line
 */
export function BootScreen({
  step,
  detail,
  leaving = false,
  onLeft,
  overlay = false,
}: {
  step: BootStep;
  detail?: string;
  /** Fade out (an overlay lifting off the view it waited for). */
  leaving?: boolean;
  onLeft?: () => void;
  /** Cover the parent area rather than fill the screen. */
  overlay?: boolean;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const rootRef = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState(0);

  useLayoutEffect(() => {
    if (!overlay || !rootRef.current) return;
    const rect = rootRef.current.getBoundingClientRect();
    setShift(
      document.documentElement.clientHeight / 2 - (rect.top + rect.height / 2),
    );
  }, [overlay]);

  const statusText =
    detail ??
    (isZh ? STEP_LABEL_ZH[step] : STEP_LABEL_EN[step]);

  return (
    <div
      ref={rootRef}
      data-testid="boot-screen"
      data-step={step}
      role="status"
      aria-live="polite"
      onAnimationEnd={(event) => {
        if (leaving && event.target === event.currentTarget) onLeft?.();
      }}
      className={cn(
        "flex items-center justify-center overflow-hidden bg-sidebar font-sans text-foreground select-none",
        overlay ? "absolute inset-0 z-20" : "min-h-0 w-full flex-1",
      )}
      style={{
        animation: leaving ? "offdeskFadeOut 200ms ease-out both" : undefined,
      }}
    >
      <div
        className="flex w-full flex-col items-center px-6"
        style={{
          transform: shift ? `translateY(${shift}px)` : undefined,
        }}
      >
        <div
          aria-label="Offdesk"
          role="img"
          className="flex flex-col items-center gap-3.5"
        >
          <div
            style={{
              animation: "odkBootBreath 2.2s ease-in-out infinite",
            }}
          >
            <Logo size={48} title="Offdesk" />
          </div>
          <span
            aria-hidden="true"
            className="font-heading text-[17px] leading-none font-bold tracking-[-0.02em] text-foreground"
          >
            Offdesk
          </span>
        </div>

        <div
          aria-hidden="true"
          className="relative mt-4 h-[2.5px] w-28 overflow-hidden rounded-full bg-border"
        >
          <span
            className="absolute inset-y-0 left-0 w-11 rounded-full bg-foreground/85"
            style={{
              animation: "odkBootScan 1.35s cubic-bezier(0.4, 0, 0.2, 1) infinite",
            }}
          />
        </div>

        <div className="mt-3 min-h-4 text-center text-xs text-muted-foreground">
          {statusText}
        </div>
      </div>
    </div>
  );
}

const STEP_LABEL_ZH: Record<BootStep, string> = {
  signin: "正在验证身份…",
  hub: "正在连接 Hub…",
  terminal: "正在打开工作区…",
};

const STEP_LABEL_EN: Record<BootStep, string> = {
  signin: "Signing in…",
  hub: "Connecting to Hub…",
  terminal: "Opening workspace…",
};
