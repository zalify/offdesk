import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  CopyPlus,
  Folder,
  FolderInput,
  FolderMinus,
  FolderPlus,
  RotateCcw,
  Activity,
  SlidersHorizontal,
  Sparkles,
  Archive,
  Wrench,
} from "lucide-react";
import {
  ActionsDivider,
  ActionsGroup,
  ActionsItem,
  ActionsMenu,
  Button,
  ListAvatar,
  ListBody,
  ListEmpty,
  ListLink,
  ListLinks,
  ListLoading,
  ListRow,
  ListRows,
  ListSection,
  ListState,
  NameDialog,
  Spinner,
  type ActionsAt,
} from "@/components/odk-ui";
import { formatBotDueCountdown } from "@/lib/botDueStatus";
import { moveBotGroupInOrder } from "@/lib/botSidebarGrouping";
import { useI18n } from "@/lib/i18n";
import type { ImInboxCollapsedMap } from "@/lib/imInboxFolders";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import { useImInboxCollapsed } from "@/lib/useImInboxFolders";
import { AgentPortrait } from "./AgentPortrait.web";
import { PrecisionArchiveBotDialog } from "./PrecisionArchiveBotDialog.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

/** What can be done with an agent from its row; what the shell leaves out isn't offered. */
export interface AgentRowHandlers {
  onStartAgentThread?: (agent: PrecisionAgentMember) => void;
  onOpenAgentProfile?: (agent: PrecisionAgentMember) => void;
  onSetAgentGroup?: (agentId: string, group: string | null) => Promise<void> | void;
  /** The space's groups in their new order. */
  onReorderGroups?: (order: string[]) => Promise<void> | void;
  onArchiveAgent?: (
    agent: PrecisionAgentMember,
    options?: { force?: boolean },
  ) => Promise<unknown> | void;
  onLoadArchivedAgents?: () => Promise<void> | void;
  onRestoreAgent?: (agentId: string) => Promise<unknown> | void;
}

export interface PrecisionAgentListProps extends AgentRowHandlers {
  /** The agents aren't here yet. */
  loading?: boolean;
  /** Already limited to the space being shown. */
  agents: readonly PrecisionAgentMember[];
  archivedAgents?: readonly PrecisionAgentMember[];
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  selectedAgentId?: string | null;
  /** The space's own order of the agents' groups; others follow by name. */
  groupOrder?: readonly string[] | null;
  query?: string;
  onSelectAgent: (agent: PrecisionAgentMember) => void;
  onNewAgent?: () => void;
  /** Draft a new agent conversationally via @botfather. */
  onDraftAgentWithBotFather?: () => void;
  /** Pinned BotFather Studio entry at the top of the Agents list. */
  botfather?: { active: boolean; onOpen: () => void; badgeCount?: number };
  /** 运营看板, shown where an agent's page is. */
  ops?: { active: boolean; onOpen: () => void };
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

const ARCHIVED = "team:__archived";

function archivedOn(at: number | null | undefined, isZh: boolean): string {
  const date = at ? new Date(at < 1e12 ? at * 1000 : at) : null;
  if (!date || Number.isNaN(date.getTime())) return isZh ? "已归档" : "Archived";
  const day = date.toLocaleDateString(isZh ? "zh-CN" : "en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
  return isZh ? `${day}归档` : `Archived ${day}`;
}

/** 智能体: who there is, what each does, and who is busy. */
export function PrecisionAgentList({
  loading = false,
  agents,
  archivedAgents = [],
  threadLiveActivityById,
  selectedAgentId,
  groupOrder,
  query = "",
  onSelectAgent,
  onNewAgent,
  onDraftAgentWithBotFather,
  botfather,
  ops,
  defaultCollapsedMap,
  onStartAgentThread,
  onOpenAgentProfile,
  onSetAgentGroup,
  onReorderGroups,
  onArchiveAgent,
  onLoadArchivedAgents,
  onRestoreAgent,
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
  /** In the order they show, whether or not they have an agent now. */
  const groupNames = useMemo(() => {
    const shown = groupAgentList(agents, groupOrder).flatMap((g) => (g.name ? [g.name] : []));
    const empty = (groupOrder ?? []).map((n) => n.trim()).filter((n) => n && !shown.includes(n));
    return { shown, all: [...shown, ...new Set(empty)] };
  }, [agents, groupOrder]);
  const named = groups.some((g) => g.name);

  const [actions, setActions] = useState<{ agent: PrecisionAgentMember; at: ActionsAt } | null>(
    null,
  );
  const [groupActions, setGroupActions] = useState<{ name: string; at: ActionsAt } | null>(null);
  const [newGroupFor, setNewGroupFor] = useState<PrecisionAgentMember | null>(null);
  const [archiving, setArchiving] = useState<PrecisionAgentMember | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  useEffect(() => {
    void onLoadArchivedAgents?.();
  }, [onLoadArchivedAgents]);

  const hasActions = Boolean(
    onStartAgentThread || onOpenAgentProfile || onSetAgentGroup || onArchiveAgent,
  );
  const target = actions?.agent ?? null;
  const targetGroup = target?.group?.trim() || null;
  const at = groupActions ? groupNames.shown.indexOf(groupActions.name) : -1;

  const renderAgent = (agent: PrecisionAgentMember) => {
    const working = countAgentWork(agent, threadLiveActivityById);
    const waiting = agent.status === "waiting" || (agent.waitingCount ?? 0) > 0;
    const due = agent.dueAt ? formatBotDueCountdown(agent.dueAt, agent.dueLabel, isZh) : null;
    const dueSoon = due && (due.severity === "overdue" || due.severity === "soon") ? due : null;
    const role = agent.role?.trim();
    return (
      <ListRow
        key={agent.id}
        testId={`agent-row-${agent.id}`}
        picture={
          <ListAvatar working={working > 0}>
            <AgentPortrait agent={agent} />
          </ListAvatar>
        }
        title={agent.name}
        meta={
          dueSoon ? (
            <>
              <ListState
                tone={dueSoon.severity === "overdue" ? "danger" : "attention"}
                testId={`agent-due-${agent.id}`}
              >
                {dueSoon.pillText}
              </ListState>
              {role ? ` · ${role}` : null}
            </>
          ) : (
            role
          )
        }
        trailing={
          waiting ? (
            <ListState tone="attention">{isZh ? "等你拍板" : "Needs you"}</ListState>
          ) : working > 0 ? (
            <ListState tone="live">
              {isZh ? `${working} 件在做` : `${working} in progress`}
            </ListState>
          ) : (
            <ListState>{isZh ? "空闲" : "Idle"}</ListState>
          )
        }
        active={agent.id === selectedAgentId}
        marked={agent.id === target?.id}
        onOpen={() => onSelectAgent(agent)}
        onOpenActions={hasActions ? (pressed) => setActions({ agent, at: pressed }) : undefined}
      />
    );
  };

  if (loading) {
    return (
      <ListBody testId="agent-list">
        <ListLoading />
      </ListBody>
    );
  }

  return (
    <>
      <ListBody testId="agent-list">
        {botfather && !needle ? (
          <ListLinks label={isZh ? "调试工坊" : "BotFather Studio"}>
            <ListLink
              testId="agents-botfather"
              icon={<Wrench />}
              title={isZh ? "BotFather · 调试工坊" : "BotFather Studio"}
              value={
                botfather.badgeCount && botfather.badgeCount > 0
                  ? isZh
                    ? `${botfather.badgeCount} 项待整理`
                    : `${botfather.badgeCount} to tidy`
                  : undefined
              }
              tone={botfather.badgeCount && botfather.badgeCount > 0 ? "danger" : "default"}
              active={botfather.active}
              onOpen={botfather.onOpen}
            />
          </ListLinks>
        ) : null}
        {groups.length === 0 ? (
          <ListEmpty
            action={
              !needle && (onNewAgent || onDraftAgentWithBotFather) ? (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {onNewAgent ? (
                    <Button variant="outline" size="sm" onClick={onNewAgent}>
                      <Sparkles />
                      {isZh ? "新建智能体" : "New agent"}
                    </Button>
                  ) : null}
                  {onDraftAgentWithBotFather ? (
                    <Button
                      variant="outline"
                      size="sm"
                      data-testid="agents-draft-botfather"
                      onClick={onDraftAgentWithBotFather}
                    >
                      <Sparkles />
                      {isZh ? "✨ 对话式起草 (@botfather)" : "✨ Draft with @botfather"}
                    </Button>
                  ) : null}
                </div>
              ) : undefined
            }
          >
            {needle
              ? isZh
                ? "没有找到相关智能体"
                : "No matching agents"
              : isZh
                ? "这个项目还没有智能体"
                : "No agents in this space yet"}
          </ListEmpty>
        ) : null}
        {named
          ? groups.map((group) => {
              const id = `team:${group.name || "__ungrouped"}`;
              return (
                <ListSection
                  key={id}
                  testId={`agent-group-${group.name || "__ungrouped"}`}
                  label={group.name || (isZh ? "其他" : "Others")}
                  named
                  count={group.agents.length}
                  collapsed={!needle && Boolean(collapsedMap[id])}
                  onToggle={() => toggleCollapsed(id)}
                  onOpenActions={
                    group.name && onReorderGroups && groupNames.shown.length > 1
                      ? (pressed) => setGroupActions({ name: group.name, at: pressed })
                      : undefined
                  }
                >
                  {group.agents.map(renderAgent)}
                </ListSection>
              );
            })
          : <ListRows>{groups.flatMap((group) => group.agents.map(renderAgent))}</ListRows>}
        {archivedAgents.length > 0 && !needle ? (
          <ListSection
            testId="agent-group-archived"
            label={isZh ? "已归档" : "Archived"}
            count={archivedAgents.length}
            collapsed={collapsedMap[ARCHIVED] ?? true}
            onToggle={() => toggleCollapsed(ARCHIVED, collapsedMap[ARCHIVED] ?? true)}
          >
            {archivedAgents.map((agent) => (
              <ListRow
                key={agent.id}
                testId={`agent-archived-${agent.id}`}
                picture={
                  <ListAvatar>
                    <AgentPortrait agent={agent} />
                  </ListAvatar>
                }
                title={agent.name}
                meta={archivedOn(agent.archivedAt, isZh)}
                action={
                  onRestoreAgent ? (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={restoringId === agent.id}
                      data-testid={`agent-restore-${agent.id}`}
                      onClick={() => {
                        setRestoringId(agent.id);
                        void Promise.resolve(onRestoreAgent(agent.id)).finally(() =>
                          setRestoringId((prev) => (prev === agent.id ? null : prev)),
                        );
                      }}
                    >
                      {restoringId === agent.id ? <Spinner className="size-3.5" /> : <RotateCcw />}
                      {isZh ? "恢复" : "Restore"}
                    </Button>
                  ) : undefined
                }
              />
            ))}
          </ListSection>
        ) : null}
        {/* In the list, after the agents: on a phone the tab bar lies over the column's foot */}
        {ops ? (
          <ListLinks label={isZh ? "更多" : "More"}>
            <ListLink
              testId="agents-ops"
              icon={<Activity />}
              title={isZh ? "运营看板" : "Ops"}
              active={ops.active}
              onOpen={ops.onOpen}
            />
          </ListLinks>
        ) : null}
      </ListBody>

      <ActionsMenu
        testId="agent-actions"
        at={actions?.at ?? null}
        onClose={() => setActions(null)}
        title={target?.name ?? ""}
        description={target?.role?.trim() || undefined}
      >
        {target ? (
          <>
            {onStartAgentThread ? (
              <ActionsItem
                icon={<CopyPlus />}
                testId="agent-new-clone"
                onSelect={() => onStartAgentThread(target)}
              >
                {isZh ? "新建分身" : "New clone"}
              </ActionsItem>
            ) : null}
            {onOpenAgentProfile ? (
              <ActionsItem
                icon={<SlidersHorizontal />}
                testId="agent-profile"
                onSelect={() => onOpenAgentProfile(target)}
              >
                {isZh ? "档案与记忆" : "Profile and memory"}
              </ActionsItem>
            ) : null}
            {onSetAgentGroup ? (
              <ActionsGroup
                icon={<FolderInput />}
                label={isZh ? "移入分组" : "Move to group"}
                value={targetGroup ?? undefined}
                testId="agent-move"
              >
                {groupNames.all.map((name) => (
                  <ActionsItem
                    key={name}
                    icon={<Folder />}
                    checked={name === targetGroup}
                    testId={`agent-move-${name}`}
                    onSelect={() => {
                      if (name !== targetGroup) void onSetAgentGroup(target.id, name);
                    }}
                  >
                    {name}
                  </ActionsItem>
                ))}
                <ActionsItem
                  icon={<FolderPlus />}
                  testId="agent-move-new"
                  onSelect={() => setNewGroupFor(target)}
                >
                  {isZh ? "新建分组…" : "New group…"}
                </ActionsItem>
                {targetGroup ? (
                  <ActionsItem
                    icon={<FolderMinus />}
                    testId="agent-move-out"
                    onSelect={() => void onSetAgentGroup(target.id, null)}
                  >
                    {isZh ? "移出分组" : "Remove from group"}
                  </ActionsItem>
                ) : null}
              </ActionsGroup>
            ) : null}
            {onArchiveAgent ? (
              <>
                <ActionsDivider />
                <ActionsItem
                  icon={<Archive />}
                  destructive
                  testId="agent-archive"
                  onSelect={() => setArchiving(target)}
                >
                  {isZh ? "归档智能体…" : "Archive agent…"}
                </ActionsItem>
              </>
            ) : null}
          </>
        ) : null}
      </ActionsMenu>
      <ActionsMenu
        testId="agent-group-actions"
        at={groupActions?.at ?? null}
        onClose={() => setGroupActions(null)}
        title={groupActions?.name ?? ""}
      >
        {(["up", "down"] as const).map((direction) => (
          <ActionsItem
            key={direction}
            icon={direction === "up" ? <ArrowUp /> : <ArrowDown />}
            testId={`agent-group-${direction}`}
            disabled={direction === "up" ? at <= 0 : at === groupNames.shown.length - 1}
            onSelect={() => {
              if (!groupActions) return;
              const order = moveBotGroupInOrder(groupNames.shown, groupActions.name, direction);
              const rest = groupNames.all.filter((name) => !order.includes(name));
              void onReorderGroups?.([...order, ...rest]);
            }}
          >
            {direction === "up" ? (isZh ? "上移" : "Move up") : isZh ? "下移" : "Move down"}
          </ActionsItem>
        ))}
      </ActionsMenu>
      <NameDialog
        testId="agent-group-name"
        open={newGroupFor !== null}
        onClose={() => setNewGroupFor(null)}
        title={isZh ? "新建分组" : "New group"}
        label={isZh ? "分组名称" : "Group name"}
        placeholder={isZh ? "例如：核心研发" : "e.g. Core team"}
        action={isZh ? "创建" : "Create"}
        onSubmit={(name) => {
          if (newGroupFor) void onSetAgentGroup?.(newGroupFor.id, name);
        }}
      />
      {onArchiveAgent ? (
        <PrecisionArchiveBotDialog
          open={archiving !== null}
          onOpenChange={(open) => {
            if (!open) setArchiving(null);
          }}
          agent={archiving}
          onConfirmArchive={onArchiveAgent}
        />
      ) : null}
    </>
  );
}
