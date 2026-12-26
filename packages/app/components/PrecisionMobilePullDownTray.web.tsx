import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ListFilter,
  MessageSquarePlus,
  Search,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import {
  ActionChip,
  Badge,
  IconButton,
  Input,
  Sheet,
  SheetPopup,
  UnstyledAction,
} from "@/components/odk-ui";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { useMobileBackHandler } from "@/lib/mobileBackNavigation";
import {
  computePullDownOffset,
  filterPullDownResults,
  resolveRecentMobileItems,
  type StoredRecentEntry,
} from "@/lib/mobilePullDown";
import { AgentPortrait } from "./AgentPortrait.web";
import {
  cleanConversationTitle,
  ConversationAgentLogo,
  resolveConversationAgent,
} from "./PrecisionAgentIcon.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

export interface PrecisionMobilePullDownAreaProps {
  enabled: boolean;
  onTrigger: () => void;
  children: React.ReactNode;
}

/**
 * Wraps the mobile list column to detect WeChat-style downward pull-to-reveal when
 * the inner scroll container is at `scrollTop <= 1`. Never interferes with normal
 * scrolling or pinned-row drag-to-reorder.
 */
export function PrecisionMobilePullDownArea({
  enabled,
  onTrigger,
  children,
}: PrecisionMobilePullDownAreaProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const hostRef = useRef<HTMLDivElement | null>(null);
  const gestureRef = useRef<{
    startX: number;
    startY: number;
    tracking: boolean;
    locked: boolean;
    armed: boolean;
  } | null>(null);
  const [pullState, setPullState] = useState<{ offset: number; armed: boolean }>({
    offset: 0,
    armed: false,
  });

  const isAtTop = (target: EventTarget | null): boolean => {
    const host = hostRef.current;
    if (!host) return false;
    let node = target instanceof HTMLElement ? target : null;
    while (node && node !== host) {
      if (node.dataset.pinnedReordering === "true") return false;
      if (node.scrollTop > 1) return false;
      node = node.parentElement;
    }
    return host.scrollTop <= 1;
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!enabled || e.touches.length !== 1) return;
    const t = e.touches[0];
    if (!isAtTop(e.target)) return;
    gestureRef.current = {
      startX: t.clientX,
      startY: t.clientY,
      tracking: true,
      locked: false,
      armed: false,
    };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || !g.tracking || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - g.startX;
    const dy = t.clientY - g.startY;
    if (!g.locked) {
      if (dy <= 0 || Math.abs(dx) > dy * 0.75) {
        g.tracking = false;
        setPullState({ offset: 0, armed: false });
        return;
      }
      if (!isAtTop(e.target)) {
        g.tracking = false;
        setPullState({ offset: 0, armed: false });
        return;
      }
      if (dy > 12) {
        g.locked = true;
      }
    }
    if (g.locked) {
      const next = computePullDownOffset(dy);
      g.armed = next.armed;
      setPullState(next);
    }
  };

  const finishGesture = (allowTrigger: boolean) => {
    const g = gestureRef.current;
    gestureRef.current = null;
    setPullState({ offset: 0, armed: false });
    if (allowTrigger && g?.locked && g.armed) {
      onTrigger();
    }
  };

  const indicatorHeight = pullState.offset;

  return (
    <div
      ref={hostRef}
      data-testid="mobile-pulldown-area"
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={() => finishGesture(true)}
      onTouchCancel={() => finishGesture(false)}
    >
      {/* Elastic pull-down hint strip */}
      <div
        aria-hidden={indicatorHeight === 0}
        data-testid="mobile-pulldown-indicator"
        style={{
          height: `${indicatorHeight}px`,
          transition: gestureRef.current?.locked ? "none" : "height 180ms ease-out",
        }}
        className="flex shrink-0 items-center justify-center overflow-hidden bg-background-secondary/80 text-xs text-foreground-muted"
      >
        {indicatorHeight > 14 ? (
          <div className="flex items-center gap-1.5 px-3">
            <ChevronDown
              size={14}
              className={cn(
                "transition-transform duration-150",
                pullState.armed && "rotate-180 text-foreground",
              )}
            />
            <span className={cn(pullState.armed && "font-medium text-foreground")}>
              {pullState.armed
                ? isZh
                  ? "松开打开搜索与最近使用"
                  : "Release for search & recents"
                : isZh
                  ? "下拉打开搜索与最近使用"
                  : "Pull down for search & recents"}
            </span>
          </div>
        ) : null}
      </div>
      {children}
    </div>
  );
}

export interface PrecisionMobilePullDownTrayProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agents: readonly PrecisionAgentMember[];
  threads: readonly LocalAgentTaskRecord[];
  botGroups: readonly BotGroupSummary[];
  recentEntries: readonly StoredRecentEntry[];
  unreadOnly: boolean;
  onSelectAgent: (agent: PrecisionAgentMember) => void;
  onSelectThread: (thread: LocalAgentTaskRecord) => void;
  onSelectBotGroup?: (group: BotGroupSummary) => void;
  onNewChat?: () => void;
  onNewBotGroup?: () => void;
  onNewAgent?: () => void;
  onManageAgents?: () => void;
  onToggleUnreadOnly?: () => void;
  nativeSafeAreaHandled?: boolean;
}

export function PrecisionMobilePullDownTray(
  props: PrecisionMobilePullDownTrayProps,
) {
  const { open, onOpenChange, nativeSafeAreaHandled = false } = props;

  useMobileBackHandler(open, () => onOpenChange(false));

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetPopup
        side="top"
        showCloseButton={false}
        initialFocus={false}
        data-testid="precision-mobile-pulldown-tray"
        className={cn(
          "max-h-[82dvh] w-full overflow-hidden rounded-b-2xl border-b border-border-outline bg-surface p-0 shadow-xl",
          !nativeSafeAreaHandled && "pt-[env(safe-area-inset-top)]",
        )}
      >
        <PrecisionMobilePullDownTrayContent {...props} />
      </SheetPopup>
    </Sheet>
  );
}

export function PrecisionMobilePullDownTrayContent({
  open,
  onOpenChange,
  agents,
  threads,
  botGroups,
  recentEntries,
  unreadOnly,
  onSelectAgent,
  onSelectThread,
  onSelectBotGroup,
  onNewChat,
  onNewBotGroup,
  onNewAgent,
  onManageAgents,
  onToggleUnreadOnly,
}: PrecisionMobilePullDownTrayProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  const recentItems = useMemo(
    () =>
      resolveRecentMobileItems({
        stored: recentEntries,
        agents,
        threads,
      }),
    [agents, recentEntries, threads],
  );

  const searchResults = useMemo(
    () =>
      filterPullDownResults({
        query,
        agents,
        threads,
        botGroups,
      }),
    [agents, botGroups, query, threads],
  );

  const hasQuery = query.trim().length > 0;
  const totalMatches =
    searchResults.agents.length +
    searchResults.threads.length +
    searchResults.groups.length;

  const closeAnd = (fn: () => void) => {
    onOpenChange(false);
    fn();
  };

  return (
        <div className="flex max-h-[82dvh] flex-col">
          {/* Search bar header */}
          <div className="flex shrink-0 items-center gap-2 border-b border-border px-3.5 py-3">
            <div className="relative flex min-w-0 flex-1 items-center">
              <Search
                size={15}
                className="pointer-events-none absolute left-2.5 z-10 text-foreground-muted"
              />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  isZh ? "搜索智能体、对话或群聊..." : "Search agents, chats, or groups..."
                }
                aria-label={isZh ? "搜索智能体与对话" : "Search agents and chats"}
                data-testid="mobile-pulldown-search"
                className="pl-8 pr-8"
              />
              {hasQuery ? (
                <div className="absolute right-1 z-10">
                  <IconButton
                    size="icon-xs"
                    variant="ghost"
                    aria-label={isZh ? "清空搜索" : "Clear search"}
                    onClick={() => setQuery("")}
                  >
                    <X size={13} />
                  </IconButton>
                </div>
              ) : null}
            </div>
            <IconButton
              size="icon-sm"
              variant="ghost"
              data-testid="mobile-pulldown-close"
              aria-label={isZh ? "收起下拉面板" : "Close quick tray"}
              onClick={() => onOpenChange(false)}
            >
              <X size={16} />
            </IconButton>
          </div>

          {/* Scrollable content */}
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3.5">
            {hasQuery ? (
              totalMatches === 0 ? (
                <div className="py-8 text-center text-xs text-foreground-muted">
                  {isZh ? `没有找到与「${query.trim()}」匹配的内容` : `No matches for "${query.trim()}"`}
                </div>
              ) : (
                <div className="flex flex-col gap-4">
                  {searchResults.agents.length > 0 ? (
                    <section className="flex flex-col gap-1.5">
                      <div className="text-[11px] font-medium text-foreground-muted">
                        {isZh ? "智能体" : "Agents"}
                      </div>
                      <div className="flex flex-col gap-1">
                        {searchResults.agents.map((agent) => (
                          <UnstyledAction
                            key={agent.id}
                            data-testid={`pulldown-search-agent-${agent.id}`}
                            onClick={() => closeAnd(() => onSelectAgent(agent))}
                            className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-surface-hover active:bg-surface-hover"
                          >
                            <div className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface-hover">
                              <AgentPortrait agent={agent} mood="static" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-sm font-medium text-foreground">
                                  {agent.name}
                                </span>
                                {agent.handle ? (
                                  <span className="truncate text-xs text-foreground-muted">
                                    @{agent.handle.replace(/^@/, "")}
                                  </span>
                                ) : null}
                              </div>
                              {agent.role ? (
                                <div className="truncate text-xs text-foreground-muted">
                                  {agent.role}
                                </div>
                              ) : null}
                            </div>
                          </UnstyledAction>
                        ))}
                      </div>
                    </section>
                  ) : null}

                  {searchResults.threads.length > 0 ? (
                    <section className="flex flex-col gap-1.5">
                      <div className="text-[11px] font-medium text-foreground-muted">
                        {isZh ? "对话" : "Chats"}
                      </div>
                      <div className="flex flex-col gap-1">
                        {searchResults.threads.map((thread) => (
                          <UnstyledAction
                            key={thread.id}
                            data-testid={`pulldown-search-thread-${thread.id}`}
                            onClick={() => closeAnd(() => onSelectThread(thread))}
                            className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-surface-hover active:bg-surface-hover"
                          >
                            <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-surface-hover">
                              <ConversationAgentLogo
                                agent={resolveConversationAgent({
                                  agentKind: thread.agentKind,
                                  title: thread.title,
                                })}
                                size={15}
                              />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-sm font-medium text-foreground">
                                {cleanConversationTitle(
                                  thread.title,
                                  isZh ? "对话" : "Chat",
                                )}
                              </div>
                              {thread.cwd ? (
                                <div className="truncate text-xs text-foreground-muted">
                                  {thread.cwd}
                                </div>
                              ) : null}
                            </div>
                          </UnstyledAction>
                        ))}
                      </div>
                    </section>
                  ) : null}

                  {searchResults.groups.length > 0 && onSelectBotGroup ? (
                    <section className="flex flex-col gap-1.5">
                      <div className="text-[11px] font-medium text-foreground-muted">
                        {isZh ? "群聊" : "Groups"}
                      </div>
                      <div className="flex flex-col gap-1">
                        {searchResults.groups.map((group) => (
                          <UnstyledAction
                            key={group.id}
                            data-testid={`pulldown-search-group-${group.id}`}
                            onClick={() => closeAnd(() => onSelectBotGroup(group))}
                            className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-surface-hover active:bg-surface-hover"
                          >
                            <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-surface-hover text-foreground-secondary">
                              <Users size={15} />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-sm font-medium text-foreground">
                                {group.name}
                              </div>
                              <div className="truncate text-xs text-foreground-muted">
                                {group.topic?.trim()
                                  ? group.topic.trim()
                                  : isZh
                                    ? `${group.members.length} 位成员`
                                    : `${group.members.length} members`}
                              </div>
                            </div>
                          </UnstyledAction>
                        ))}
                      </div>
                    </section>
                  ) : null}
                </div>
              )
            ) : (
              <div className="flex flex-col gap-5">
                {/* Recently Used Grid (WeChat-style 4-column quick tiles) */}
                {recentItems.length > 0 ? (
                  <section className="flex flex-col gap-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-foreground-muted">
                        {isZh ? "最近使用" : "Recently used"}
                      </span>
                      <Badge variant="outline" className="text-[10px]">
                        {recentItems.length}
                      </Badge>
                    </div>
                    <div className="grid grid-cols-4 gap-x-2 gap-y-3">
                      {recentItems.map((item) => {
                        const label =
                          item.kind === "agent"
                            ? item.agent.name
                            : cleanConversationTitle(
                                item.thread.title,
                                isZh ? "对话" : "Chat",
                              );
                        return (
                          <UnstyledAction
                            key={item.key}
                            data-testid={`pulldown-recent-${item.key}`}
                            onClick={() =>
                              closeAnd(() => {
                                if (item.kind === "agent") {
                                  onSelectAgent(item.agent);
                                } else {
                                  onSelectThread(item.thread);
                                }
                              })
                            }
                            className="flex flex-col items-center gap-1.5 rounded-xl px-1 py-1.5 text-center transition-colors hover:bg-surface-hover active:bg-surface-hover"
                          >
                            <div className="relative flex size-11 items-center justify-center overflow-hidden rounded-2xl bg-surface-hover shadow-xs">
                              {item.kind === "agent" ? (
                                <AgentPortrait agent={item.agent} mood="static" />
                              ) : (
                                <ConversationAgentLogo
                                  agent={resolveConversationAgent({
                                    agentKind: item.thread.agentKind,
                                    title: item.thread.title,
                                  })}
                                  size={20}
                                />
                              )}
                              {item.unread ? (
                                <span
                                  aria-hidden="true"
                                  className="absolute right-1 top-1 size-2 rounded-full bg-brand ring-2 ring-surface"
                                />
                              ) : null}
                            </div>
                            <span className="w-full truncate text-[11px] font-medium text-foreground-secondary">
                              {label}
                            </span>
                          </UnstyledAction>
                        );
                      })}
                    </div>
                  </section>
                ) : null}

                {/* Quick Actions */}
                <section className="flex flex-col gap-2">
                  <span className="text-xs font-medium text-foreground-muted">
                    {isZh ? "快捷入口" : "Quick actions"}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {onNewChat ? (
                      <ActionChip
                        data-testid="pulldown-action-new-chat"
                        onClick={() => closeAnd(onNewChat)}
                      >
                        <MessageSquarePlus size={14} />
                        <span>{isZh ? "新建对话" : "New chat"}</span>
                      </ActionChip>
                    ) : null}
                    {onNewBotGroup ? (
                      <ActionChip
                        data-testid="pulldown-action-new-group"
                        onClick={() => closeAnd(onNewBotGroup)}
                      >
                        <Users size={14} />
                        <span>{isZh ? "新建群聊" : "New group"}</span>
                      </ActionChip>
                    ) : null}
                    {onNewAgent ? (
                      <ActionChip
                        data-testid="pulldown-action-new-agent"
                        onClick={() => closeAnd(onNewAgent)}
                      >
                        <Sparkles size={14} />
                        <span>{isZh ? "新建智能体" : "New agent"}</span>
                      </ActionChip>
                    ) : null}
                    {onManageAgents ? (
                      <ActionChip
                        data-testid="pulldown-action-manage-agents"
                        onClick={() => closeAnd(onManageAgents)}
                      >
                        <Users size={14} />
                        <span>{isZh ? "管理智能体" : "Manage agents"}</span>
                      </ActionChip>
                    ) : null}
                    {onToggleUnreadOnly ? (
                      <ActionChip
                        data-testid="pulldown-action-unread"
                        onClick={() => closeAnd(onToggleUnreadOnly)}
                      >
                        <ListFilter size={14} />
                        <span>
                          {unreadOnly
                            ? isZh
                              ? "显示全部消息"
                              : "Show all messages"
                            : isZh
                              ? "只看未读"
                              : "Unread only"}
                        </span>
                      </ActionChip>
                    ) : null}
                  </div>
                </section>
              </div>
            )}
          </div>

          {/* Subtle bottom drag handle bar */}
          <div className="flex shrink-0 justify-center py-2">
            <UnstyledAction
              aria-label={isZh ? "收起下拉面板" : "Collapse quick tray"}
              onClick={() => onOpenChange(false)}
              className="h-1 w-10 rounded-full bg-border-strong/70"
            />
          </div>
        </div>
  );
}
