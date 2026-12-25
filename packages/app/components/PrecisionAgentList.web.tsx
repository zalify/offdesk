import React, { useMemo, useRef } from "react";
import { MoreHorizontal, Sparkles } from "lucide-react";
import { Button, IconButton, UnstyledAction } from "@/components/odk-ui";
import { formatBotDueCountdown } from "@/lib/botDueStatus";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import type { ImInboxCollapsedMap } from "@/lib/imInboxFolders";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import { useImInboxCollapsed } from "@/lib/useImInboxFolders";
import { useLongPress } from "@/lib/useLongPress";
import { AgentPortrait } from "./AgentPortrait.web";
import {
  AgentWorkLabel,
  InboxAvatar,
  InboxSectionHeading,
  inboxRowActionClassName,
  inboxRowClassName,
  type InboxDensity,
} from "./PrecisionInboxParts.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

export interface PrecisionAgentListProps {
  density: InboxDensity;
  /** Already limited to the space being shown. */
  agents: readonly PrecisionAgentMember[];
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  selectedAgentId?: string | null;
  /** The space's own order of the agents' groups; others follow by name. */
  groupOrder?: readonly string[] | null;
  query?: string;
  onSelectAgent: (agent: PrecisionAgentMember) => void;
  /** Right click, a long press, or the row's 更多 button. */
  onOpenActions?: (agent: PrecisionAgentMember, at: { x: number; y: number }) => void;
  onNewAgent?: () => void;
  defaultCollapsedMap?: ImInboxCollapsedMap;
}

/** How many of the agent's conversations are working now. */
export function countAgentWork(
  agent: PrecisionAgentMember,
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>,
): number {
  const ids = new Set([agent.terminalId, ...(agent.sessionIds ?? [])].filter(Boolean) as string[]);
  let working = 0;
  for (const id of ids) {
    if (threadLiveActivityById?.get(id)?.state === "working") working += 1;
  }
  return Math.max(working, agent.runningCount ?? 0, agent.status === "working" ? 1 : 0);
}

/** Agents in their groups: the space's order first, then by name, ungrouped last. */
export function groupAgentList(
  agents: readonly PrecisionAgentMember[],
  groupOrder: readonly string[] | null | undefined,
): { name: string; agents: PrecisionAgentMember[] }[] {
  const byName = new Map<string, PrecisionAgentMember[]>();
  for (const agent of agents) {
    const name = agent.group?.trim() ?? "";
    byName.set(name, [...(byName.get(name) ?? []), agent]);
  }
  const order = (groupOrder ?? []).map((n) => n.trim());
  const rank = (name: string) => {
    if (!name) return Number.POSITIVE_INFINITY;
    const at = order.indexOf(name);
    return at === -1 ? order.length : at;
  };
  return [...byName]
    .map(([name, members]) => ({ name, agents: members }))
    .sort((a, b) => {
      const byRank = rank(a.name) - rank(b.name);
      return byRank || a.name.localeCompare(b.name, "zh-CN");
    });
}

/** 智能体: who there is, what each does, and who is busy. */
export function PrecisionAgentList({
  density,
  agents,
  threadLiveActivityById,
  selectedAgentId,
  groupOrder,
  query = "",
  onSelectAgent,
  onOpenActions,
  onNewAgent,
  defaultCollapsedMap,
}: PrecisionAgentListProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const { collapsedMap, toggleCollapsed } = useImInboxCollapsed(defaultCollapsedMap);
  const needle = query.trim().toLowerCase();
  const groups = useMemo(() => {
    const matching = needle
      ? agents.filter((a) =>
          [a.name, a.role, a.group].some((text) => text?.toLowerCase().includes(needle)),
        )
      : agents;
    return groupAgentList(matching, groupOrder);
  }, [agents, groupOrder, needle]);
  const named = groups.some((g) => g.name);
  const touch = density === "touch";
  const pressedAt = useRef({ x: 0, y: 0 });
  const bindPress = useLongPress<PrecisionAgentMember>((agent) =>
    onOpenActions?.(agent, pressedAt.current),
  );

  const renderAgent = (agent: PrecisionAgentMember) => {
    const workingCount = countAgentWork(agent, threadLiveActivityById);
    const active = agent.id === selectedAgentId;
    const due = agent.dueAt ? formatBotDueCountdown(agent.dueAt, agent.dueLabel, isZh) : null;
    const dueSoon = due && (due.severity === "overdue" || due.severity === "soon") ? due : null;
    return (
      <div
        key={agent.id}
        role="listitem"
        data-active={active ? "" : undefined}
        className={cn(
          inboxRowClassName(density, active),
          touch && "select-none [-webkit-touch-callout:none]",
        )}
        onContextMenuCapture={(e) => {
          pressedAt.current = { x: e.clientX, y: e.clientY };
        }}
      >
        <UnstyledAction
          data-testid={`precision-agent-list-agent-${agent.id}`}
          {...bindPress(agent, () => onSelectAgent(agent))}
          className={inboxRowActionClassName(density)}
        >
          <InboxAvatar density={density} working={workingCount > 0}>
            <AgentPortrait agent={agent} />
          </InboxAvatar>
          <span className={cn("flex min-w-0 flex-1 flex-col", touch ? "gap-1" : "gap-[3px]")}>
            <span
              className={cn(
                "truncate font-medium leading-tight text-foreground",
                touch ? "text-[15px]" : "text-[13.5px]",
              )}
            >
              {agent.name}
            </span>
            {agent.role?.trim() || dueSoon ? (
              <span
                className={cn(
                  "truncate leading-tight text-muted-foreground",
                  touch ? "text-[13px]" : "text-xs",
                )}
              >
                {dueSoon ? (
                  <span
                    data-testid={`precision-agent-list-due-${agent.id}`}
                    className={
                      dueSoon.severity === "overdue"
                        ? "text-danger"
                        : "text-amber-700 dark:text-amber-400"
                    }
                  >
                    {dueSoon.pillText}
                  </span>
                ) : null}
                {dueSoon && agent.role?.trim() ? " · " : null}
                {agent.role?.trim()}
              </span>
            ) : null}
          </span>
          <span className={cn(onOpenActions && !touch && "group-hover/imrow:invisible")}>
            <AgentWorkLabel agent={agent} workingCount={workingCount} density={density} />
          </span>
        </UnstyledAction>
        {onOpenActions && !touch ? (
          <IconButton
            variant="ghost"
            size="icon-xs"
            data-testid={`precision-agent-list-more-${agent.id}`}
            aria-label={isZh ? `${agent.name} 更多操作` : `More actions for ${agent.name}`}
            onClick={(e) => {
              e.stopPropagation();
              const rect = e.currentTarget.getBoundingClientRect();
              onOpenActions(agent, { x: rect.right, y: rect.bottom + 4 });
            }}
            className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover/imrow:opacity-100"
          >
            <MoreHorizontal size={14} strokeWidth={2} />
          </IconButton>
        ) : null}
      </div>
    );
  };

  if (groups.length === 0) {
    return (
      <div
        data-testid="precision-agent-list"
        className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center text-sm text-muted-foreground"
      >
        <p>
          {needle
            ? isZh
              ? "没有找到相关智能体"
              : "No matching agents"
            : isZh
              ? "这个空间还没有智能体"
              : "No agents in this space yet"}
        </p>
        {!needle && onNewAgent ? (
          <Button variant="outline" size="sm" onClick={onNewAgent}>
            <Sparkles size={14} />
            {isZh ? "新建智能体" : "New agent"}
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <div
      data-testid="precision-agent-list"
      className={cn(
        "flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain pb-2",
        !named && "pt-1",
      )}
    >
      {groups.map((group) => {
        const id = `team:${group.name || "__ungrouped"}`;
        const collapsed = named && !needle && Boolean(collapsedMap[id]);
        return (
          <section
            key={id}
            aria-label={group.name || (isZh ? "其他" : "Others")}
            data-testid={`precision-agent-list-group-${group.name || "__ungrouped"}`}
            data-collapsed={collapsed ? "true" : "false"}
            className="flex shrink-0 flex-col"
          >
            {named ? (
              <InboxSectionHeading
                section={{
                  id,
                  title: group.name || (isZh ? "其他" : "Others"),
                  kind: "custom",
                  rows: group.agents,
                  unreadCount: 0,
                }}
                density={density}
                collapsed={collapsed}
                onToggle={toggleCollapsed}
                testIdPrefix={touch ? "mobile-im" : "desktop-im"}
              />
            ) : null}
            {collapsed ? null : (
              <div role="list" className="flex flex-col">
                {group.agents.map(renderAgent)}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
