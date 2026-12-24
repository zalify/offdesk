import React from "react";
import { Plus } from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { cn } from "@/lib/cn";
import type { TerminalBot } from "@/lib/terminalBotsApi";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import {
  IconButton,
  Spinner,
  StatusDot,
  UnstyledAction,
  type StatusDotTone,
} from "@/components/odk-ui";
import { cleanConversationTitle } from "./PrecisionAgentIcon.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

export interface BotSessionTabItem {
  terminalId: string;
  label: string;
  isPrimary: boolean;
  tone: StatusDotTone | null;
}

/**
 * Build the ordered list of top tabs for a Bot's conversations:
 * - Primary session (`agent.terminalId`) is always first, labeled "主聊天" / "Main".
 * - Additional 1:N sub-sessions follow, ordered by most recently active/created,
 *   labeled by their task_ref or cleaned conversation title.
 */
export function buildBotSessionTabs(params: {
  agent: Pick<
    PrecisionAgentMember,
    "terminalId" | "name" | "sessionIds" | "sessionTaskRefs" | "sessionStatuses"
  >;
  bot?: Pick<TerminalBot, "sessions"> | null;
  threads: readonly LocalAgentTaskRecord[];
  liveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  isZh: boolean;
}): BotSessionTabItem[] {
  const { agent, bot, threads, liveActivityById, isZh } = params;
  const threadById = new Map<string, LocalAgentTaskRecord>();
  for (const rec of threads) {
    threadById.set(rec.id, rec);
  }
  const linkById = new Map<
    string,
    NonNullable<TerminalBot["sessions"]>[number]
  >();
  for (const link of bot?.sessions ?? []) {
    linkById.set(link.terminal_id, link);
  }

  const primaryId = agent.terminalId;
  const orderedIds: string[] = [];
  const seen = new Set<string>();

  if (primaryId) {
    orderedIds.push(primaryId);
    seen.add(primaryId);
  }

  const secondaryIds: string[] = [];
  for (const sid of agent.sessionIds ?? []) {
    if (!sid || seen.has(sid)) continue;
    seen.add(sid);
    secondaryIds.push(sid);
  }
  for (const link of bot?.sessions ?? []) {
    if (!link.terminal_id || seen.has(link.terminal_id)) continue;
    seen.add(link.terminal_id);
    secondaryIds.push(link.terminal_id);
  }

  // Sort secondary sessions chronologically (oldest first so tab positions stay stable as new ones are added).
  secondaryIds.sort((a, b) => {
    const aTime =
      linkById.get(a)?.created_at ?? threadById.get(a)?.updatedAt ?? 0;
    const bTime =
      linkById.get(b)?.created_at ?? threadById.get(b)?.updatedAt ?? 0;
    return aTime - bTime;
  });

  orderedIds.push(...secondaryIds);

  const resolveTone = (tid: string): StatusDotTone | null => {
    const live = liveActivityById?.get(tid);
    if (live?.state === "waiting") return "wa";
    if (live?.state === "working") return "run";
    const status = agent.sessionStatuses?.[tid];
    if (status === "waiting") return "wa";
    if (status === "working") return "run";
    return null;
  };

  let subIdx = 0;
  return orderedIds.map((terminalId) => {
    const isPrimary = terminalId === primaryId;
    if (isPrimary) {
      return {
        terminalId,
        label: isZh ? "主聊天" : "Main",
        isPrimary: true,
        tone: resolveTone(terminalId),
      };
    }

    subIdx += 1;
    const rec = threadById.get(terminalId);
    const link = linkById.get(terminalId);
    const taskRef = agent.sessionTaskRefs?.[terminalId] ?? link?.task_ref;
    const rawTitle = rec?.title ?? link?.title ?? "";
    const cleaned = rawTitle
      ? cleanConversationTitle(rawTitle, "").trim()
      : "";
    const fallbackLabel = isZh ? `子会话 ${subIdx}` : `Chat ${subIdx}`;
    const isSameAsBotName =
      cleaned.toLowerCase() === agent.name.trim().toLowerCase();
    const label =
      cleaned && !isSameAsBotName
        ? cleaned
        : taskRef
          ? taskRef
          : fallbackLabel;

    return {
      terminalId,
      label,
      isPrimary: false,
      tone: resolveTone(terminalId),
    };
  });
}

export interface PrecisionBotSessionTabsProps {
  tabs: readonly BotSessionTabItem[];
  activeTerminalId: string | null;
  creating?: boolean;
  isZh: boolean;
  onSelectSession: (terminalId: string) => void;
  onCreateSession?: () => void;
}

/**
 * Compact top sub-session tab bar for a Bot thread (`[主聊天] [子会话1] [子会话2] [+]`).
 * Keeps single-pane Bot workflows snappy without cluttering Stacked Panes.
 */
export function PrecisionBotSessionTabs({
  tabs,
  activeTerminalId,
  creating = false,
  isZh,
  onSelectSession,
  onCreateSession,
}: PrecisionBotSessionTabsProps) {
  if (tabs.length === 0) return null;

  return (
    <div
      data-testid="precision-bot-session-tabs"
      className="flex h-8 shrink-0 items-center gap-1 border-b border-border-outline/70 bg-background-secondary/40 px-2.5"
    >
      <div
        role="tablist"
        aria-label={isZh ? "智能体会话标签" : "Bot sessions"}
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((tab) => {
          const active = tab.terminalId === activeTerminalId;
          return (
            <UnstyledAction
              key={tab.terminalId}
              role="tab"
              aria-selected={active}
              data-testid={
                tab.isPrimary
                  ? "precision-bot-session-tab-main"
                  : `precision-bot-session-tab-${tab.terminalId}`
              }
              title={tab.label}
              onClick={() => onSelectSession(tab.terminalId)}
              className={cn(
                "inline-flex h-6 max-w-[160px] shrink-0 items-center gap-1.5 rounded-md px-2 text-[11.5px] transition-colors",
                active
                  ? "bg-surface font-medium text-foreground shadow-2xs ring-1 ring-border-outline/80"
                  : "text-foreground-muted hover:bg-surface-hover/70 hover:text-foreground",
              )}
            >
              {tab.tone ? <StatusDot tone={tab.tone} size="xs" /> : null}
              <span className="truncate">{tab.label}</span>
            </UnstyledAction>
          );
        })}
      </div>

      {onCreateSession ? (
        <IconButton
          variant="ghost"
          size="icon-xs"
          disabled={creating}
          onClick={onCreateSession}
          data-testid="precision-bot-session-new"
          aria-label={isZh ? "与该智能体发起新会话" : "New chat with this Bot"}
          title={isZh ? "新会话" : "New chat"}
          className="h-6 w-6 shrink-0 rounded-md text-foreground-muted hover:bg-surface hover:text-foreground"
        >
          {creating ? (
            <Spinner className="size-3" />
          ) : (
            <Plus size={13} strokeWidth={2} />
          )}
        </IconButton>
      ) : null}
    </div>
  );
}
