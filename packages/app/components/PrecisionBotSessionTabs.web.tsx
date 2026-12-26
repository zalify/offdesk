import React, { useState } from "react";
import { Plus, X } from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import {
  dormantPtyTerminalIdForBot,
  resolveBotActiveThreadId,
} from "@/lib/botRuntimeMode";
import type { TerminalBot } from "@/lib/terminalBotsApi";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import { cn } from "@/lib/cn";
import {
  Button,
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  IconButton,
  Spinner,
  StatusDot,
  type StatusDotTone,
  UnstyledAction,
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
 * An agent's conversations:
 * - Primary session (`agent.terminalId`) is always first, labeled "主对话" / "Main chat".
 * - Additional 1:N sub-sessions follow, ordered by most recently active/created,
 *   labeled by their task_ref or cleaned conversation title.
 */
export function buildBotSessionTabs(params: {
  agent: Pick<
    PrecisionAgentMember,
    | "terminalId"
    | "name"
    | "sessionIds"
    | "sessionTaskRefs"
    | "sessionStatuses"
    | "runtimeMode"
    | "structuredSessionId"
  >;
  bot?: Partial<
    Pick<
      TerminalBot,
      "sessions" | "terminal_id" | "runtime_mode" | "structured_session_id"
    >
  > | null;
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

  const primaryId = resolveBotActiveThreadId(agent);
  const dormantPtyId =
    dormantPtyTerminalIdForBot(agent) ?? dormantPtyTerminalIdForBot(bot);
  const orderedIds: string[] = [];
  const seen = new Set<string>();

  if (primaryId) {
    orderedIds.push(primaryId);
    seen.add(primaryId);
  }

  const secondaryIds: string[] = [];
  for (const sid of agent.sessionIds ?? []) {
    if (!sid || sid === dormantPtyId || seen.has(sid)) continue;
    seen.add(sid);
    secondaryIds.push(sid);
  }
  for (const link of bot?.sessions ?? []) {
    if (!link.terminal_id || link.terminal_id === dormantPtyId || seen.has(link.terminal_id)) {
      continue;
    }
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
        label: isZh ? "主对话" : "Main chat",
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
    const fallbackLabel = isZh ? `对话 ${subIdx}` : `Chat ${subIdx}`;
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
  onDeleteSession?: (terminalId: string) => void;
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
  onDeleteSession,
}: PrecisionBotSessionTabsProps) {
  const [confirmTab, setConfirmTab] = useState<BotSessionTabItem | null>(null);
  if (tabs.length === 0) return null;

  return (
    <>
      <div
        data-testid="precision-bot-session-tabs"
        className="flex h-8 shrink-0 items-center gap-1 border-b border-border-outline/70 bg-background-secondary/40 px-2.5"
      >
        <div
          role="tablist"
          aria-label={isZh ? "智能体会话标签" : "Bot sessions"}
          className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {tabs.map((tab) => {
            const active = tab.terminalId === activeTerminalId;
            const canDelete = Boolean(onDeleteSession);
            return (
              <div
                key={tab.terminalId}
                className={cn(
                  "group/bottab inline-flex h-6 max-w-[180px] shrink-0 items-center rounded-md transition-colors",
                  active
                    ? "bg-surface text-foreground shadow-2xs ring-1 ring-border-outline/80"
                    : "text-foreground-muted hover:bg-surface-hover/70 hover:text-foreground",
                )}
              >
                <UnstyledAction
                  role="tab"
                  aria-selected={active}
                  data-testid={
                    tab.isPrimary
                      ? "precision-bot-session-tab-main"
                      : `precision-bot-session-tab-${tab.terminalId}`
                  }
                  title={tab.label}
                  onClick={() => onSelectSession(tab.terminalId)}
                  onContextMenu={
                    canDelete
                      ? (e) => {
                          e.preventDefault();
                          setConfirmTab(tab);
                        }
                      : undefined
                  }
                  className={cn(
                    "inline-flex h-full min-w-0 flex-1 items-center gap-1.5 px-2 text-[11.5px]",
                    active && "font-medium",
                    canDelete && "pr-1",
                  )}
                >
                  {tab.tone ? <StatusDot tone={tab.tone} size="xs" /> : null}
                  <span className="truncate">{tab.label}</span>
                </UnstyledAction>
                {canDelete ? (
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    data-testid={`precision-bot-session-delete-${tab.terminalId}`}
                    aria-label={
                      isZh
                        ? `关闭分身会话 ${tab.label}`
                        : `Close clone session ${tab.label}`
                    }
                    title={isZh ? "关闭此分身" : "Close clone session"}
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmTab(tab);
                    }}
                    className={cn(
                      "mr-0.5 size-4 shrink-0 rounded text-foreground-muted hover:bg-surface-hover hover:text-destructive",
                      active
                        ? "opacity-75 hover:opacity-100"
                        : "opacity-0 group-hover/bottab:opacity-100 group-focus-within/bottab:opacity-100",
                    )}
                  >
                    <X size={10.5} strokeWidth={2.2} />
                  </IconButton>
                ) : null}
              </div>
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

      <Dialog
        open={Boolean(confirmTab)}
        onOpenChange={(open) => {
          if (!open) setConfirmTab(null);
        }}
        className="max-w-[380px]"
        data-testid="precision-bot-session-delete-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            {isZh ? "关闭此分身" : "Close clone session"}
          </DialogTitle>
          <DialogDescription>
            {isZh
              ? `确定要关闭会话分身「${confirmTab?.label ?? ""}」吗？仅关闭当前对话，智能体本体（记忆、规则与外部嵌入绑定）完全不受影响。`
              : `Close clone session "${confirmTab?.label ?? ""}"? Only this conversation will close — the Agent entity (memory, rules, and external embed bindings) remains completely intact.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setConfirmTab(null)}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            autoFocus
            data-testid="precision-bot-session-delete-confirm"
            onClick={() => {
              if (!confirmTab) return;
              const tid = confirmTab.terminalId;
              setConfirmTab(null);
              onDeleteSession?.(tid);
            }}
          >
            {isZh ? "确认关闭" : "Close clone"}
          </Button>
        </DialogFooter>
      </Dialog>
    </>
  );
}
