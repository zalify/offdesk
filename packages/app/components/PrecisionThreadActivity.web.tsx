import React from "react";
import { cn } from "@/lib/cn";
import { useAgentAvatarPref } from "@/lib/agentAvatarPrefs";
import { formatCompactAgentHandle } from "@/lib/agentHandle";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import { StatusDot } from "@/components/odk-ui";
import { AgentAvatarBadge } from "./PrecisionAgentDialogs.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

/**
 * Playful 3-bar neural-wave AI activity loader (pure CSS GPU transform,
 * zero JS timers so dozens of sidebar rows stay 60fps at 0% CPU).
 */
export function AiWaveLoader({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-testid="ai-wave-loader"
      className={cn(
        "inline-flex h-2.5 shrink-0 items-end gap-[1.5px] text-brand",
        className,
      )}
    >
      <span
        className="odk-ai-wave-bar h-full w-[2px] rounded-full bg-current"
        style={{ animationDelay: "0ms" }}
      />
      <span
        className="odk-ai-wave-bar h-full w-[2px] rounded-full bg-current"
        style={{ animationDelay: "180ms" }}
      />
      <span
        className="odk-ai-wave-bar h-full w-[2px] rounded-full bg-current"
        style={{ animationDelay: "360ms" }}
      />
    </span>
  );
}

/**
 * Estimate visual character weight (CJK counts as 2, ASCII as 1) to decide
 * whether an activity summary needs gentle marquee scrolling in the sidebar.
 */
function visualTextWeight(text: string): number {
  let weight = 0;
  for (const ch of text) {
    weight += ch.charCodeAt(0) > 0x2e7f ? 2 : 1;
  }
  return weight;
}

/**
 * Displays live AI activity text cleanly: static when short, smooth seamless
 * marquee ticker when long (pauses on hover, respects prefers-reduced-motion).
 */
export function MarqueeActivityText({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  const weight = visualTextWeight(text);
  const shouldScroll = weight > 18;

  if (!shouldScroll) {
    return (
      <span className={cn("min-w-0 truncate", className)} title={text}>
        {text}
      </span>
    );
  }

  const durationSec = Math.max(7, Math.min(22, Math.round(weight * 0.24)));

  return (
    <span
      data-testid="ai-activity-marquee"
      title={text}
      className={cn(
        "odk-marquee-mask relative block min-w-0 flex-1 overflow-hidden whitespace-nowrap",
        className,
      )}
    >
      <span
        className="odk-marquee-track"
        style={{ animationDuration: `${durationSec}s` }}
      >
        <span className="pr-6">{text}</span>
        <span aria-hidden="true" className="pr-6">
          {text}
        </span>
      </span>
    </span>
  );
}

export interface SidebarThreadMetaRowProps {
  ownerAgent: PrecisionAgentMember | null;
  liveActivity: ThreadLiveActivity | null;
  /** How many conversations came straight from this one (`派生 N`). */
  derivedCount?: number;
  isZh?: boolean;
  testId?: string;
}

/**
 * Compact sub-line for sidebar conversation rows:
 * `[Mini Avatar] @handle · [AI Loader] [Live activity / marquee]`
 */
export function SidebarThreadMetaRow({
  ownerAgent,
  liveActivity,
  derivedCount = 0,
  isZh = false,
  testId,
}: SidebarThreadMetaRowProps) {
  const savedPref = useAgentAvatarPref(ownerAgent?.id ?? "");
  // The live activity wins the space; 派生 N shows when the row is otherwise quiet
  const showDerived = derivedCount > 0 && !liveActivity;
  if (!ownerAgent && !liveActivity && !showDerived) return null;

  const compactHandle = ownerAgent
    ? formatCompactAgentHandle(ownerAgent, savedPref?.handle)
    : null;

  return (
    <span
      data-testid={testId}
      className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] leading-tight text-foreground-muted"
    >
      {ownerAgent && compactHandle ? (
        <span className="inline-flex shrink-0 items-center gap-1">
          <AgentAvatarBadge
            agent={ownerAgent}
            size="xs"
            className="size-3.5 rounded-[4px] text-[8.5px]"
          />
          <span
            data-testid="sidebar-thread-handle"
            className="font-mono text-[10.5px] font-medium text-foreground-secondary"
          >
            {compactHandle}
          </span>
        </span>
      ) : null}

      {ownerAgent && liveActivity ? (
        <span aria-hidden="true" className="shrink-0 opacity-45">
          ·
        </span>
      ) : null}

      {liveActivity ? (
        <span
          data-testid="sidebar-thread-live-activity"
          data-activity-state={liveActivity.state}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden",
            liveActivity.state === "waiting"
              ? "text-amber-700 dark:text-amber-300"
              : liveActivity.state === "error"
                ? "text-danger"
                : "text-foreground-secondary",
          )}
        >
          {liveActivity.state === "working" ? (
            <AiWaveLoader />
          ) : liveActivity.state === "waiting" ? (
            <StatusDot tone="wa" size="xs" className="animate-pulse" />
          ) : (
            <StatusDot tone="err" size="xs" />
          )}
          <MarqueeActivityText text={liveActivity.summary} />
        </span>
      ) : null}

      {showDerived ? (
        <>
          {ownerAgent ? (
            <span aria-hidden="true" className="shrink-0 opacity-45">
              ·
            </span>
          ) : null}
          <span data-testid="sidebar-thread-derived-count" className="shrink-0">
            {isZh ? `派生 ${derivedCount}` : `${derivedCount} derived`}
          </span>
        </>
      ) : null}
    </span>
  );
}
