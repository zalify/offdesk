import type { ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/cn";
import type { TerminalPlanStep } from "@/lib/terminalTranscriptApi";
import {
  ComposerSeat,
  MenuPopoverPopup,
  Popover,
  PopoverTrigger,
  StatusDot,
  UnstyledAction,
} from "@/components/odk-ui";
import { AgentFigure, type AgentFigurePose } from "./AgentFigure.web";
import type { AgentPortraitAgent } from "./AgentPortrait.web";
import { Elapsed } from "./PrecisionChatMessageParts.web";
import type { ConversationAgentBrand } from "./PrecisionAgentIcon.web";

/** What the seat says: who is at it is always the same. */
export type ChatSeatState =
  /** `text`: 正在改首页导航; `steps`: how far its own list is, 1/3. */
  | {
      pose: "working";
      text: string;
      steps?: string | null;
      planSteps?: readonly TerminalPlanStep[];
      startedAtMs?: number | null;
    }
  | { pose: "asking"; text: string }
  | { pose: "done"; text: string };

/** Ordered list of plan steps rendered inside the clickable step-progress popover. */
export function PlanStepsList({
  steps,
  progress,
  isZh,
}: {
  steps: readonly TerminalPlanStep[];
  progress?: string | null;
  isZh: boolean;
}) {
  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-border-outline px-2 py-1.5 text-xs font-medium text-muted-foreground">
        <span>{isZh ? "执行步骤" : "Plan steps"}</span>
        {progress ? <span className="tabular-nums">{progress}</span> : null}
      </div>
      <ol
        data-testid="chat-plan-steps-list"
        className="m-0 flex max-h-[min(55vh,320px)] list-none flex-col gap-0.5 overflow-y-auto overscroll-contain p-1"
      >
        {steps.map((step, i) => {
          const done = step.status === "completed";
          const active = step.status === "in_progress";
          return (
            <li
              key={`${i}-${step.title}`}
              data-step-status={step.status}
              className={cn(
                "flex items-start gap-2 rounded-md px-2 py-1 text-[13px] leading-5",
                done
                  ? "text-muted-foreground"
                  : active
                    ? "bg-muted/60 font-medium text-foreground"
                    : "text-foreground-secondary",
              )}
            >
              <span
                aria-hidden="true"
                className="flex h-5 w-4 shrink-0 items-center justify-center"
              >
                {done ? (
                  <Check className="size-3.5 text-muted-foreground" strokeWidth={2.2} />
                ) : active ? (
                  <StatusDot tone="run" size="xs" />
                ) : (
                  <span className="size-1.5 rounded-full bg-muted-foreground/40" />
                )}
              </span>
              <span className="min-w-0 flex-1 break-words">{step.title}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** The agent, or the tool of a chat without one, sitting in the composer. */
export function PrecisionChatSeat({
  agent,
  tool,
  state,
  helpers,
  action,
  isZh,
}: {
  agent: AgentPortraitAgent | null;
  tool: ConversationAgentBrand;
  state: ChatSeatState;
  /** While it works: a `PrecisionChatHelpers`. */
  helpers?: ReactNode;
  action?: ReactNode;
  isZh: boolean;
}) {
  const pose: AgentFigurePose = state.pose;
  const working = state.pose === "working" ? state : null;
  const hasPlanSteps = Boolean(working?.planSteps && working.planSteps.length > 0);
  return (
    <ComposerSeat
      testId="precision-chat-seat"
      figure={
        <AgentFigure agent={agent} tool={tool} pose={pose} className="rounded-t-[10px] rounded-b-none" />
      }
      action={action}
    >
      <span
        role="status"
        data-testid={working ? "coss-agent-thinking" : undefined}
        title={state.text}
        className="min-w-0 truncate font-semibold text-foreground"
      >
        {state.text}
      </span>
      {working?.steps ? (
        hasPlanSteps && working.planSteps ? (
          <Popover>
            <PopoverTrigger
              render={
                <UnstyledAction
                  data-testid="chat-plan-steps"
                  className="-mx-1 flex h-full shrink-0 items-center gap-0.5 rounded-md px-1 tabular-nums text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:text-foreground"
                />
              }
            >
              <span>{working.steps}</span>
              <ChevronDown aria-hidden="true" className="size-3.5" />
            </PopoverTrigger>
            <MenuPopoverPopup
              side="top"
              align="start"
              sideOffset={4}
              className="w-[340px] max-w-[calc(100vw-1rem)]"
            >
              <PlanStepsList
                steps={working.planSteps}
                progress={working.steps}
                isZh={isZh}
              />
            </MenuPopoverPopup>
          </Popover>
        ) : (
          <span className="shrink-0 tabular-nums text-muted-foreground">{working.steps}</span>
        )
      ) : null}
      {working ? helpers : null}
      {working?.startedAtMs ? (
        <span
          className={cn(
            "shrink-0 text-muted-foreground",
            // On a small phone what it is doing needs the room more
            helpers && "@max-[330px]/seat:hidden",
          )}
        >
          <Elapsed startedAtMs={working.startedAtMs} isZh={isZh} />
        </span>
      ) : null}
    </ComposerSeat>
  );
}
