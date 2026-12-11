import React, { useState } from "react";
import { ChevronDown, ChevronRight, ListChecks } from "lucide-react";
import type { TerminalPlanStep } from "@/lib/terminalTranscriptApi";
import { cn } from "@/lib/cn";
import { Badge, UnstyledAction } from "@/components/odk-ui";

export interface PrecisionChatStepsPanelProps {
  steps: readonly TerminalPlanStep[];
  isZh: boolean;
  /** Desktop right-rail card vs compact mobile/narrow top bar. */
  variant: "rail" | "bar";
}

function StepRow({ step }: { step: TerminalPlanStep }) {
  const isCompleted = step.status === "completed";
  const isActive = step.status === "in_progress";
  return (
    <div
      className={cn(
        "flex items-start gap-2.5 text-[12.5px] leading-[1.45]",
        isCompleted
          ? "text-foreground-muted line-through"
          : isActive
            ? "font-medium text-foreground"
            : "text-foreground-secondary",
      )}
    >
      <span
        className={cn(
          "mt-[5px] inline-block h-1.5 w-1.5 shrink-0 rounded-full",
          isCompleted
            ? "bg-success"
            : isActive
              ? "bg-brand animate-pulse"
              : "bg-foreground-muted/50",
        )}
        aria-hidden="true"
      />
      <span className="min-w-0 break-words">{step.title}</span>
    </div>
  );
}

export function PrecisionChatStepsPanel({
  steps,
  isZh,
  variant,
}: PrecisionChatStepsPanelProps) {
  const [expanded, setExpanded] = useState(variant === "rail");

  if (steps.length === 0) return null;

  const completedCount = steps.filter((s) => s.status === "completed").length;
  const activeStep =
    steps.find((s) => s.status === "in_progress") ??
    steps.find((s) => s.status !== "completed") ??
    steps[steps.length - 1];
  const progressPct = Math.round((completedCount / steps.length) * 100);
  const allDone = completedCount === steps.length;

  if (variant === "bar") {
    return (
      <div
        className="shrink-0 border-b border-border-outline bg-background/85 px-3.5 py-2 @[900px]:hidden"
        data-testid="precision-chat-steps-bar"
      >
        <UnstyledAction
          className="flex w-full items-center justify-between gap-2 text-left"
          onClick={() => setExpanded((prev) => !prev)}
        >
          <span className="inline-flex min-w-0 items-center gap-2 text-xs font-medium text-foreground">
            <ListChecks
              size={14}
              strokeWidth={1.8}
              className={cn(
                "shrink-0",
                allDone ? "text-success" : "text-brand",
              )}
            />
            <span className="truncate">
              {allDone
                ? isZh
                  ? "所有步骤已完成"
                  : "All steps completed"
                : activeStep?.title}
            </span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5">
            <Badge
              variant={allDone ? "success" : "outline"}
              size="sm"
              className="font-mono"
            >
              {completedCount}/{steps.length}
            </Badge>
            {expanded ? (
              <ChevronDown
                size={14}
                strokeWidth={1.75}
                className="text-foreground-muted"
              />
            ) : (
              <ChevronRight
                size={14}
                strokeWidth={1.75}
                className="text-foreground-muted"
              />
            )}
          </span>
        </UnstyledAction>

        {expanded ? (
          <div className="mt-2.5 flex flex-col gap-2 border-t border-border-outline pt-2.5">
            {steps.map((step, idx) => (
              <StepRow key={`${idx}-${step.title}`} step={step} />
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <aside
      className="hidden w-[280px] shrink-0 flex-col border-l border-border-outline bg-surface px-4 py-5 @[900px]:flex"
      data-testid="precision-chat-steps-rail"
    >
      <div className="flex max-h-full flex-col overflow-hidden rounded-xl border border-border-outline bg-background">
        <UnstyledAction
          className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-surface-hover/40"
          onClick={() => setExpanded((prev) => !prev)}
        >
          <span className="inline-flex min-w-0 items-center gap-2 text-xs font-semibold tracking-tight text-foreground">
            <ListChecks
              size={14}
              strokeWidth={1.8}
              className={cn(
                "shrink-0",
                allDone ? "text-success" : "text-brand",
              )}
            />
            <span>{isZh ? "执行步骤" : "Steps"}</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5">
            <Badge
              variant={allDone ? "success" : "outline"}
              size="sm"
              className="font-mono"
            >
              {completedCount}/{steps.length}
            </Badge>
            {expanded ? (
              <ChevronDown
                size={13}
                strokeWidth={1.75}
                className="text-foreground-muted"
              />
            ) : (
              <ChevronRight
                size={13}
                strokeWidth={1.75}
                className="text-foreground-muted"
              />
            )}
          </span>
        </UnstyledAction>

        {/* Subtle progress track */}
        <div className="h-[2px] w-full bg-border-outline/70">
          <div
            className={cn(
              "h-full transition-all duration-300",
              allDone ? "bg-success" : "bg-brand",
            )}
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {expanded ? (
          <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-3.5 py-3">
            {steps.map((step, idx) => (
              <StepRow key={`${idx}-${step.title}`} step={step} />
            ))}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
