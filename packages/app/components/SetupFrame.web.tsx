// The frame around the desktop app's first run: the step bar, the content and the status line.

import type { ReactNode } from "react";
import { AlertCircle, Check, Circle, Loader2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { useSetupText } from "@/lib/setupText";
import { AppTitleBar } from "./AppTitleBar.web";

export function StepIcon({ state }: { state: "done" | "active" | "failed" | "todo" }) {
  const tr = useSetupText();
  if (state === "done") {
    return (
      <span
        role="img"
        aria-label={tr("Done", "已完成")}
        className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-success/12 text-success-foreground"
      >
        <Check className="size-3" strokeWidth={2.5} aria-hidden="true" />
      </span>
    );
  }
  if (state === "active") {
    return (
      <span
        role="img"
        aria-label={tr("In progress", "进行中")}
        className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"
      >
        <Loader2 className="size-3 animate-spin" aria-hidden="true" />
      </span>
    );
  }
  if (state === "failed") {
    return (
      <span
        role="img"
        aria-label={tr("Needs attention", "需要处理")}
        className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-destructive/12 text-destructive-foreground"
      >
        <AlertCircle className="size-3" aria-hidden="true" />
      </span>
    );
  }
  return (
    <span
      role="img"
      aria-label={tr("Not started", "未开始")}
      className="inline-flex size-5 shrink-0 items-center justify-center text-muted-foreground/50"
    >
      <Circle className="size-3" aria-hidden="true" />
    </span>
  );
}

const HUB_STEPS = [
  ["This Mac", "这台 Mac"],
  ["Set up", "准备"],
  ["First task", "第一件事"],
  ["Your phone", "手机"],
] as const;

export function SetupFrame({
  step,
  stepDone,
  failed,
  status,
  stacked = false,
  children,
}: {
  step?: number;
  stepDone?: boolean;
  failed?: boolean;
  status?: ReactNode;
  /** One column: the heading above the content, for side-by-side cards. */
  stacked?: boolean;
  children: ReactNode;
}) {
  const tr = useSetupText();
  const framed = step !== undefined;
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background text-foreground">
      {framed ? (
        <ol
          aria-label={tr("Setup progress", "设置进度")}
          data-testid="setup-steps"
          className="m-0 flex shrink-0 list-none items-center gap-1 overflow-x-auto border-b border-border bg-sidebar px-4 py-2"
        >
          {HUB_STEPS.map(([en, zh], index) => {
            const on = index === step;
            const state =
              index < step || (on && stepDone)
                ? "done"
                : !on
                  ? "todo"
                  : failed
                    ? "failed"
                    : "active";
            return (
              <li
                key={en}
                aria-current={on ? "step" : undefined}
                className={cn(
                  "flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-1 text-xs",
                  on
                    ? "bg-card font-medium text-foreground shadow-xs/5"
                    : "text-muted-foreground",
                )}
              >
                <StepIcon state={state} />
                <span className={cn(!on && "hidden sm:inline")}>{tr(en, zh)}</span>
              </li>
            );
          })}
        </ol>
      ) : null}

      <div className="min-h-0 flex-1 overflow-auto">
        <div
          className={cn(
            "mx-auto grid min-h-full w-full grid-cols-1 gap-8 px-6 py-8 lg:px-14 lg:py-12",
            stacked
              ? "max-w-[960px] content-center"
              : "max-w-[1160px] lg:grid-cols-[360px_minmax(0,1fr)] lg:gap-14",
          )}
        >
          {children}
        </div>
      </div>

      {framed ? (
        <div
          data-testid="setup-status"
          className="flex h-9 shrink-0 items-center gap-3 border-t border-border bg-sidebar px-4 text-xs text-muted-foreground"
        >
          {status}
        </div>
      ) : null}
    </div>
  );
}

/** The whole window, under the app's title bar. */
export function DesktopSetupFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-background font-sans text-foreground">
      <AppTitleBar isMobile={false} />
      <div className="flex min-h-0 flex-1 flex-col overflow-auto">
        {children}
      </div>
    </div>
  );
}
