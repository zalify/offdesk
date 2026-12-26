import React, { useState } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";
import type {
  SwarmMemberInfo,
  SwarmMemberState,
} from "@/lib/terminalTranscriptApi";
import {
  Badge,
  Spinner,
  StatusDot,
  type StatusDotTone,
  UnstyledAction,
} from "@/components/odk-ui";

export interface SwarmStatusSummary {
  total: number;
  working: number;
  idle: number;
  stopped: number;
}

export function summarizeSwarmMembers(
  members: readonly SwarmMemberInfo[] | null | undefined,
): SwarmStatusSummary {
  let working = 0;
  let idle = 0;
  let stopped = 0;
  if (members) {
    for (const member of members) {
      if (member.state === "working") working += 1;
      else if (member.state === "idle") idle += 1;
      else stopped += 1;
    }
  }
  return {
    total: working + idle + stopped,
    working,
    idle,
    stopped,
  };
}

export function formatSwarmStripHeadline(
  members: readonly SwarmMemberInfo[],
  isZh: boolean,
): string {
  const counts = summarizeSwarmMembers(members);
  const parts: string[] = [];
  if (counts.working > 0) {
    parts.push(isZh ? `${counts.working} 运行中` : `${counts.working} working`);
  }
  if (counts.idle > 0) {
    parts.push(isZh ? `${counts.idle} 空闲` : `${counts.idle} idle`);
  }
  if (counts.stopped > 0 && parts.length === 0) {
    parts.push(isZh ? `${counts.stopped} 已结束` : `${counts.stopped} stopped`);
  }
  return parts.length > 0 ? `Swarm · ${parts.join(" · ")}` : "Swarm";
}

function swarmMemberDotTone(state: SwarmMemberState): StatusDotTone {
  if (state === "working") return "run";
  if (state === "idle") return "ok";
  return "offline";
}

function swarmMemberStateLabel(state: SwarmMemberState, isZh: boolean): string {
  if (state === "working") return isZh ? "运行中" : "working";
  if (state === "idle") return isZh ? "空闲" : "idle";
  return isZh ? "已结束" : "stopped";
}

export interface SwarmStatusStripProps {
  members?: readonly SwarmMemberInfo[] | null;
  isZh: boolean;
  className?: string;
}

export function SwarmStatusStrip({
  members,
  isZh,
  className,
}: SwarmStatusStripProps) {
  const [expanded, setExpanded] = useState(false);

  if (!members || members.length === 0) {
    return null;
  }

  const summary = summarizeSwarmMembers(members);
  const headline = formatSwarmStripHeadline(members, isZh);

  return (
    <div
      data-testid="swarm-status-strip"
      data-working-count={summary.working}
      role="status"
      aria-live="polite"
      className={cn(
        "mx-auto mb-1.5 flex w-full max-w-[780px] flex-col items-start gap-1.5 px-3",
        className,
      )}
    >
      <div className="inline-flex min-w-0 max-w-full items-center rounded-full border border-border-outline bg-background-secondary/80 px-2.5 py-0.5 text-xs text-foreground-secondary">
        <UnstyledAction
          aria-expanded={expanded}
          data-testid="swarm-status-toggle"
          onClick={() => setExpanded((prev) => !prev)}
          className="flex min-w-0 items-center gap-1.5 py-0.5 text-left text-xs text-foreground-secondary transition-colors hover:text-foreground"
        >
          {summary.working > 0 ? (
            <Spinner className="size-3 shrink-0 text-brand" />
          ) : (
            <StatusDot
              tone={summary.idle > 0 ? "ok" : "offline"}
              size="xs"
            />
          )}
          <span className="min-w-0 truncate font-medium">{headline}</span>
          <ChevronRight
            size={13}
            strokeWidth={1.9}
            aria-hidden="true"
            className={cn(
              "shrink-0 text-foreground-muted transition-transform duration-150",
              expanded && "rotate-90",
            )}
          />
        </UnstyledAction>
      </div>

      {expanded ? (
        <div
          data-testid="swarm-status-members"
          className="flex w-full flex-wrap items-center gap-1.5 rounded-xl border border-border-outline bg-background px-3 py-2 text-xs text-foreground-secondary shadow-2xs"
        >
          {members.map((member) => (
            <div
              key={member.conversation_id || member.name}
              data-testid={`swarm-member-${member.name}`}
              className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border-outline bg-background-secondary/60 px-2.5 py-0.5"
            >
              <StatusDot tone={swarmMemberDotTone(member.state)} size="xs" />
              <span className="truncate font-medium text-foreground">
                {member.name}
              </span>
              {member.model ? (
                <Badge variant="mono" size="sm">
                  {member.model}
                </Badge>
              ) : null}
              <span className="text-[11px] text-foreground-muted">
                {swarmMemberStateLabel(member.state, isZh)}
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
