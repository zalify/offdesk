import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { ComposerSeat } from "@/components/odk-ui";
import { AgentFigure, type AgentFigurePose } from "./AgentFigure.web";
import type { AgentPortraitAgent } from "./AgentPortrait.web";
import { Elapsed } from "./PrecisionChatMessageParts.web";
import type { ConversationAgentBrand } from "./PrecisionAgentIcon.web";

/** What the seat says: who is at it is always the same. */
export type ChatSeatState =
  /** `text`: 正在改首页导航; `steps`: how far its own list is, 1/3. */
  | { pose: "working"; text: string; steps?: string | null; startedAtMs?: number | null }
  | { pose: "asking"; text: string }
  | { pose: "done"; text: string };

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
        <span className="shrink-0 tabular-nums text-muted-foreground">{working.steps}</span>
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
