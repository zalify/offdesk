import React, { useState } from "react";
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  FileText,
  ListChecks,
  Sparkles,
} from "lucide-react";
import type { DraftInfo } from "@/lib/api";
import type { TerminalPlanStep } from "@/lib/terminalTranscriptApi";
import type { ThreadRecap } from "@/lib/threadTitleAndRecap";
import { cn } from "@/lib/cn";
import { Badge, UnstyledAction } from "@/components/odk-ui";

export interface PrecisionChatStepsPanelProps {
  steps: readonly TerminalPlanStep[];
  recap?: ThreadRecap | null;
  drafts?: readonly DraftInfo[];
  onOpenDraft?: (draft: DraftInfo) => void;
  isZh: boolean;
  /** Desktop right-rail card vs compact mobile/narrow top bar. */
  variant: "rail" | "bar";
}

function DraftsBlock({
  drafts,
  onOpenDraft,
  isZh,
  showLabel,
}: {
  drafts: readonly DraftInfo[];
  onOpenDraft?: (draft: DraftInfo) => void;
  isZh: boolean;
  showLabel: boolean;
}) {
  return (
    <div
      className="flex flex-col gap-1.5"
      data-testid="precision-chat-artifacts-block"
    >
      {showLabel ? (
        <span className="text-[11px] font-semibold tracking-[0.04em] text-foreground-muted uppercase">
          {isZh ? `产出文档 (${drafts.length})` : `Artifacts (${drafts.length})`}
        </span>
      ) : null}
      <div className="flex flex-col gap-1">
        {drafts.slice(0, 8).map((draft) => {
          const title =
            draft.title?.trim() ||
            (isZh ? `未命名文档 · ${draft.id.slice(0, 8)}` : `Untitled · ${draft.id.slice(0, 8)}`);
          return (
            <UnstyledAction
              key={draft.id}
              data-testid={`precision-chat-artifact-${draft.id}`}
              onClick={() => onOpenDraft?.(draft)}
              className="group flex w-full items-start gap-2 rounded-lg border border-border-outline/70 bg-surface px-2.5 py-2 text-left transition-colors hover:border-brand/50 hover:bg-surface-hover/50"
            >
              <FileText
                size={13}
                strokeWidth={1.8}
                className="mt-0.5 shrink-0 text-brand"
              />
              <div className="min-w-0 flex-1">
                <div className="line-clamp-2 text-[12px] font-medium leading-snug text-foreground">
                  {title}
                </div>
                <div className="mt-0.5 font-mono text-[10.5px] text-foreground-muted">
                  {draft.id.slice(0, 8)}
                </div>
              </div>
              <ArrowUpRight
                size={12}
                strokeWidth={1.8}
                className="mt-0.5 shrink-0 text-foreground-muted opacity-60 transition-opacity group-hover:opacity-100"
              />
            </UnstyledAction>
          );
        })}
      </div>
    </div>
  );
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

function RecapBlock({
  recap,
  isZh,
  showLabel,
}: {
  recap: ThreadRecap;
  isZh: boolean;
  showLabel: boolean;
}) {
  return (
    <div
      className="flex flex-col gap-1.5"
      data-testid="precision-chat-recap-block"
    >
      {showLabel ? (
        <span className="text-[11px] font-semibold tracking-[0.04em] text-foreground-muted uppercase">
          {isZh ? "进展摘要" : "Recap"}
        </span>
      ) : null}
      <p className="m-0 text-[12.5px] leading-[1.5] text-foreground break-words">
        {recap.summary}
      </p>
      {recap.highlights.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {recap.highlights.map((item, idx) => (
            <li
              key={`${idx}-${item}`}
              className="flex items-start gap-2 text-[12px] leading-[1.45] text-foreground-secondary"
            >
              <span
                className="mt-[6px] inline-block h-1 w-1 shrink-0 rounded-full bg-foreground-muted/70"
                aria-hidden="true"
              />
              <span className="min-w-0 break-words">{item}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function PrecisionChatStepsPanel({
  steps,
  recap = null,
  drafts = [],
  onOpenDraft,
  isZh,
  variant,
}: PrecisionChatStepsPanelProps) {
  const [expanded, setExpanded] = useState(variant === "rail");

  const hasSteps = steps.length > 0;
  const hasRecap = Boolean(recap?.summary);
  const hasDrafts = drafts.length > 0;

  if (!hasSteps && !hasRecap && !hasDrafts) return null;

  const completedCount = steps.filter((s) => s.status === "completed").length;
  const activeStep =
    steps.find((s) => s.status === "in_progress") ??
    steps.find((s) => s.status !== "completed") ??
    steps[steps.length - 1];
  const progressPct = hasSteps
    ? Math.round((completedCount / steps.length) * 100)
    : 100;
  const allDone = hasSteps && completedCount === steps.length;

  if (variant === "bar") {
    const barHeadline =
      hasSteps && !allDone
        ? activeStep?.title
        : hasRecap
          ? recap!.summary
          : hasDrafts
            ? drafts[0]?.title?.trim() || (isZh ? "产出文档" : "Artifacts")
            : isZh
              ? "所有步骤已完成"
              : "All steps completed";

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
            {hasSteps ? (
              <ListChecks
                size={14}
                strokeWidth={1.8}
                className={cn(
                  "shrink-0",
                  allDone ? "text-success" : "text-brand",
                )}
              />
            ) : (
              <Sparkles
                size={14}
                strokeWidth={1.8}
                className="shrink-0 text-foreground-muted"
              />
            )}
            <span className="truncate">{barHeadline}</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5">
            {hasSteps ? (
              <Badge
                variant={allDone ? "success" : "outline"}
                size="sm"
                className="font-mono"
              >
                {completedCount}/{steps.length}
              </Badge>
            ) : (
              <Badge variant="outline" size="sm">
                {isZh ? "摘要" : "Recap"}
              </Badge>
            )}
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
          <div className="mt-2.5 flex flex-col gap-3 border-t border-border-outline pt-2.5">
            {hasDrafts ? (
              <DraftsBlock
                drafts={drafts}
                onOpenDraft={onOpenDraft}
                isZh={isZh}
                showLabel
              />
            ) : null}
            {hasRecap && recap ? (
              <div className={cn(hasDrafts && "border-t border-border-outline pt-2.5")}>
                <RecapBlock
                  recap={recap}
                  isZh={isZh}
                  showLabel={hasSteps || hasDrafts}
                />
              </div>
            ) : null}
            {hasSteps ? (
              <div
                className={cn(
                  "flex flex-col gap-2",
                  (hasRecap || hasDrafts) && "border-t border-border-outline pt-2.5",
                )}
              >
                {hasRecap || hasDrafts ? (
                  <span className="text-[11px] font-semibold tracking-[0.04em] text-foreground-muted uppercase">
                    {isZh ? "执行步骤" : "Steps"}
                  </span>
                ) : null}
                {steps.map((step, idx) => (
                  <StepRow key={`${idx}-${step.title}`} step={step} />
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  const railTitle =
    hasSteps && hasRecap
      ? isZh
        ? "进展与步骤"
        : "Recap & Steps"
      : hasSteps
        ? isZh
          ? "执行步骤"
          : "Steps"
        : hasRecap
          ? isZh
            ? "进展摘要"
            : "Recap"
          : isZh
            ? "产出文档"
            : "Artifacts";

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
            {hasSteps ? (
              <ListChecks
                size={14}
                strokeWidth={1.8}
                className={cn(
                  "shrink-0",
                  allDone ? "text-success" : "text-brand",
                )}
              />
            ) : (
              <Sparkles
                size={14}
                strokeWidth={1.8}
                className="shrink-0 text-foreground-muted"
              />
            )}
            <span>{railTitle}</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5">
            {hasSteps ? (
              <Badge
                variant={allDone ? "success" : "outline"}
                size="sm"
                className="font-mono"
              >
                {completedCount}/{steps.length}
              </Badge>
            ) : recap && recap.turns > 0 ? (
              <Badge variant="outline" size="sm" className="font-mono">
                {isZh ? `${recap.turns} 轮` : `${recap.turns}t`}
              </Badge>
            ) : null}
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

        {/* Subtle progress track when steps exist */}
        {hasSteps ? (
          <div className="h-[2px] w-full bg-border-outline/70">
            <div
              className={cn(
                "h-full transition-all duration-300",
                allDone ? "bg-success" : "bg-brand",
              )}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        ) : (
          <div className="h-px w-full bg-border-outline/70" />
        )}

        {expanded ? (
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3.5 py-3">
            {hasDrafts ? (
              <DraftsBlock
                drafts={drafts}
                onOpenDraft={onOpenDraft}
                isZh={isZh}
                showLabel={hasRecap || hasSteps}
              />
            ) : null}
            {hasRecap && recap ? (
              <div className={cn(hasDrafts && "border-t border-border-outline pt-3")}>
                <RecapBlock
                  recap={recap}
                  isZh={isZh}
                  showLabel={hasSteps || hasDrafts}
                />
              </div>
            ) : null}
            {hasSteps ? (
              <div
                className={cn(
                  "flex flex-col gap-2.5",
                  (hasRecap || hasDrafts) && "border-t border-border-outline pt-3",
                )}
              >
                {hasRecap || hasDrafts ? (
                  <span className="text-[11px] font-semibold tracking-[0.04em] text-foreground-muted uppercase">
                    {isZh ? "执行步骤" : "Steps"}
                  </span>
                ) : null}
                {steps.map((step, idx) => (
                  <StepRow key={`${idx}-${step.title}`} step={step} />
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
