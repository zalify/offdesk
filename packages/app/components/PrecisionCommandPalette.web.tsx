import React, { useMemo, useState } from "react";
import {
  CheckSquare,
  CornerDownLeft,
  FlaskConical,
  Folder,
  MessageSquare,
  Plus,
  Settings,
  Shapes,
  MessageSquareWarning,
} from "lucide-react";
import type { CloudTaskItem, LocalAgentTaskRecord } from "@offdesk/shared";
import { tryOpenInAppCloudLink } from "@/lib/cloudDeepLinks";
import {
  matchesPaletteQuery,
  normalizeRef,
  refFromQuery,
} from "@/lib/paletteSearch";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { taskStatusLabel } from "@/lib/taskStatus";
import { openFeedback } from "@/lib/feedbackOpen";
import { useAgentAvatarStore } from "@/lib/agentAvatarPrefs";
import { resolveBotActiveThreadId } from "@/lib/botRuntimeMode";
import { formatCompactAgentHandle } from "@/lib/agentHandle";
import { useOdkUiStore } from "@/lib/odkUiStore";
import {
  cleanConversationTitle,
  ConversationAgentLogo,
  resolveConversationAgent,
  type ConversationAgentBrand,
} from "./PrecisionAgentIcon.web";
import { AgentAvatarBadge } from "./PrecisionAgentDialogs.web";
import {
  Badge,
  Command,
  CommandCollection,
  CommandDialog,
  CommandDialogPopup,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
  CommandPanel,
  CommandSeparator,
  CommandShortcut,
  Kbd,
} from "@/components/odk-ui";
import {
  formatThreadDisplayRef,
  type PrecisionAgentMember,
  type PrecisionPrimaryView,
} from "./PrecisionDesktopShell.web";

export interface PrecisionCommandPaletteProps {
  open: boolean;
  onClose: () => void;
  agents: readonly PrecisionAgentMember[];
  threads: readonly LocalAgentTaskRecord[];
  /** Synced Offdesk Cloud tasks of every list, searched by ref, title, tags and notes. */
  tasks?: readonly CloudTaskItem[];
  onSelectAgent: (agent: PrecisionAgentMember) => void;
  onSelectThread: (record: LocalAgentTaskRecord) => void;
  onNewChat: () => void;
  onNewTask?: () => void;
  onOpenAgentDebug?: () => void;
  onSelectNav: (nav: PrecisionPrimaryView) => void;
}

interface PaletteItem {
  value: string;
  label: string;
  searchText: string;
  subtitle?: string;
  badge?: string;
  /** A canceled task: struck through, after the others. */
  canceled?: boolean;
  icon: "plus" | "chat" | "tasks" | "task" | "docs" | "files" | "debug" | "settings" | "feedback" | "agent" | "thread";
  initial?: string;
  agent?: PrecisionAgentMember;
  agentBrand?: ConversationAgentBrand;
  onSelect: () => void;
}

interface PaletteGroup {
  value: string;
  items: PaletteItem[];
}

export function PrecisionCommandPalette({
  open,
  onClose,
  agents,
  threads,
  tasks,
  onSelectAgent,
  onSelectThread,
  onNewChat,
  onNewTask,
  onOpenAgentDebug,
  onSelectNav,
}: PrecisionCommandPaletteProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const avatarPrefs = useAgentAvatarStore((s) => s.prefs);
  const [query, setQuery] = useState("");

  const groupedItems = useMemo<PaletteGroup[]>(() => {
    const agentTermIds = new Set(agents.map((a) => a.terminalId));

    const quickItems: PaletteItem[] = [
      {
        value: "action:new-chat",
        label: isZh ? "新对话" : "New chat",
        searchText: "新对话 new chat start conversation",
        badge: "⌘N",
        icon: "plus",
        onSelect: () => {
          onNewChat();
          onSelectNav("chat");
        },
      },
      {
        value: "action:new-task",
        label: isZh ? "新建任务" : "New task",
        searchText: "新建任务 new task create todo",
        badge: "⌘T",
        icon: "tasks",
        onSelect: () => {
          if (onNewTask) {
            onNewTask();
          } else {
            onSelectNav("tasks");
          }
        },
      },
      {
        value: "action:tasks",
        label: isZh ? "任务列表" : "Tasks",
        searchText: "任务列表 tasks todo",
        icon: "tasks",
        onSelect: () => onSelectNav("tasks"),
      },
      {
        value: "action:docs",
        label: isZh ? "产出" : "Artifacts",
        searchText: "artifacts docs canvas 文档 画布",
        icon: "docs",
        onSelect: () => onSelectNav("docs"),
      },
      {
        value: "action:files",
        label: isZh ? "文件浏览" : "Files",
        searchText: "文件浏览 files explorer",
        icon: "files",
        onSelect: () => onSelectNav("files"),
      },
      ...(onOpenAgentDebug
        ? [
            {
              value: "action:agent-debug",
              label: isZh ? "智能体调试" : "Agent debug",
              searchText:
                "智能体调试 调试 沙盒 试考 纠偏 运营看板 agent debug sandbox ops",
              icon: "debug" as const,
              onSelect: onOpenAgentDebug,
            },
          ]
        : []),
      {
        value: "action:settings",
        label: isZh ? "设置" : "Settings",
        searchText: "设置 settings preferences theme",
        icon: "settings",
        onSelect: () => onSelectNav("settings"),
      },
      {
        value: "action:feedback",
        label: isZh ? "问题反馈" : "Report a problem",
        searchText: "问题反馈 反馈 bug 报错 feedback report problem issue",
        icon: "feedback",
        onSelect: () => openFeedback("palette"),
      },
    ];

    const agentItems: PaletteItem[] = agents.map((agent) => {
      const compactHandle = formatCompactAgentHandle(
        agent,
        avatarPrefs[agent.id]?.handle,
      );
      return {
        value: `agent:${agent.id}`,
        label: agent.name,
        searchText: `${agent.name} ${agent.role ?? ""} ${agent.handle ?? ""} ${compactHandle} agent 智能体`,
        subtitle: agent.role || compactHandle,
        badge: compactHandle,
        icon: "agent",
        agent,
        initial: (agent.name.trim()[0] ?? "A").toUpperCase(),
        onSelect: () => {
          onSelectAgent(agent);
          onSelectNav("chat");
          useOdkUiStore
            .getState()
            .locateInboxRow(resolveBotActiveThreadId(agent) || agent.id);
        },
      };
    });

    const searching = query.trim().length > 0;
    const searchRef = refFromQuery(query);
    const matches = (item: PaletteItem) => matchesPaletteQuery(item.searchText, query);

    // Without a query: the 20 latest chats. With one: every chat that matches.
    const chatItems: PaletteItem[] = threads
      .filter((t) => !agentTermIds.has(t.id))
      .map((rec) => {
        const ref = formatThreadDisplayRef(rec);
        const title = cleanConversationTitle(rec.title);
        return {
          value: `thread:${rec.id}`,
          label: title,
          searchText: `${title} ${ref} ${rec.cloudBinding?.cloudRef ?? ""} ${rec.cwd ?? ""}`,
          badge: ref,
          icon: "thread",
          agentBrand: resolveConversationAgent(rec),
          onSelect: () => {
            onSelectThread(rec);
            onSelectNav("chat");
            useOdkUiStore.getState().locateInboxRow(rec.id);
          },
        };
      });

    const openRef = (ref: string) => {
      tryOpenInAppCloudLink(`/p/${encodeURIComponent(ref)}`);
    };

    // Tasks only once something is typed: a ref, then the title, then the notes
    const taskItems: PaletteItem[] = [];
    if (searching && tasks) {
      const ranked: Array<{ rank: number; item: PaletteItem }> = [];
      for (const task of tasks) {
        const head = `${task.ref} ${task.title} ${(task.tags ?? []).join(" ")}`;
        const rank =
          searchRef && normalizeRef(task.ref) === searchRef
            ? 0
            : matchesPaletteQuery(head, query)
              ? 1
              : task.description && matchesPaletteQuery(task.description, query)
                ? 2
                : -1;
        if (rank < 0) continue;
        ranked.push({
          rank,
          item: {
            value: `task:${task.id}`,
            label: task.title || task.ref,
            searchText: head,
            badge: task.ref,
            icon: "task",
            canceled: task.status === "canceled",
            onSelect: () => openRef(task.ref),
          },
        });
      }
      // An exact ref stays first even when that task was canceled
      const order = (r: { rank: number; item: PaletteItem }) =>
        r.item.canceled && r.rank > 0 ? r.rank + 2 : r.rank;
      ranked.sort((a, b) => order(a) - order(b));
      taskItems.push(...ranked.slice(0, 20).map((r) => r.item));
    }
    // A ref nothing synced has (archived, or a list not loaded yet): look it up in Cloud
    if (searchRef && !taskItems.some((item) => item.badge && normalizeRef(item.badge) === searchRef)) {
      taskItems.push({
        value: `ref:${searchRef}`,
        label: isZh ? `打开 ${searchRef}` : `Open ${searchRef}`,
        searchText: searchRef,
        icon: "task",
        onSelect: () => openRef(searchRef),
      });
    }

    const groups: PaletteGroup[] = [];
    const push = (value: string, items: PaletteItem[]) => {
      if (items.length > 0) groups.push({ value, items });
    };
    const tasksLabel = isZh ? "任务" : "Tasks";
    const chatsLabel = isZh ? "对话" : "Chats";
    const agentsLabel = isZh ? "智能体" : "Agents";
    const navLabel = isZh ? "导航与操作" : "Navigation";
    if (!searching) {
      push(agentsLabel, agentItems);
      push(chatsLabel, chatItems.slice(0, 20));
      push(navLabel, quickItems);
      return groups;
    }
    const chatHits = chatItems.filter(matches).slice(0, 30);
    if (searchRef) {
      push(tasksLabel, taskItems);
      push(chatsLabel, chatHits);
    } else {
      push(chatsLabel, chatHits);
      push(tasksLabel, taskItems);
    }
    push(agentsLabel, agentItems.filter(matches));
    push(navLabel, quickItems.filter(matches));
    return groups;
  }, [agents, avatarPrefs, isZh, onNewChat, onNewTask, onSelectAgent, onSelectNav, onSelectThread, query, tasks, threads]);

  const renderIcon = (item: PaletteItem) => {
    if (item.icon === "agent") {
      if (item.agent) {
        return (
          <AgentAvatarBadge
            agent={item.agent}
            size="xs"
            className="size-5 rounded-md text-[10.5px]"
          />
        );
      }
      return (
        <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-brand-soft text-[11px] font-semibold text-brand">
          {item.initial ?? "A"}
        </span>
      );
    }
    if (item.icon === "thread" && item.agentBrand) {
      return <ConversationAgentLogo agent={item.agentBrand} size={15} />;
    }
    const iconProps = {
      size: 15,
      strokeWidth: 1.8,
      className: "shrink-0 text-muted-foreground",
    };
    switch (item.icon) {
      case "plus":
        return <Plus {...iconProps} />;
      case "tasks":
      case "task":
        return <CheckSquare {...iconProps} />;
      case "docs":
        return <Shapes {...iconProps} />;
      case "files":
        return <Folder {...iconProps} />;
      case "debug":
        return <FlaskConical {...iconProps} />;
      case "settings":
        return <Settings {...iconProps} />;
      case "feedback":
        return <MessageSquareWarning {...iconProps} />;
      case "thread":
      case "chat":
      default:
        return <MessageSquare {...iconProps} />;
    }
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setQuery("");
          onClose();
        }
      }}
    >
      <CommandDialogPopup data-testid="precision-command-palette">
        <Command
          items={groupedItems}
          filteredItems={groupedItems}
          value={query}
          onValueChange={setQuery}
          itemToStringValue={(item) => (item as PaletteItem).searchText}
        >
          <CommandInput
            placeholder={
              isZh
                ? "搜索对话、任务（如 ZAL-384）、智能体或命令…"
                : "Search chats, tasks (e.g. ZAL-384), Agents, or commands…"
            }
          />
          <CommandPanel>
            <CommandEmpty>
              {isZh
                ? "没有匹配的对话、任务、智能体或命令"
                : "No matching chats, tasks, Agents, or commands"}
            </CommandEmpty>
            <CommandList>
              {(group: PaletteGroup, groupIndex: number) => (
                <React.Fragment key={group.value}>
                  {groupIndex > 0 ? <CommandSeparator /> : null}
                  <CommandGroup items={group.items}>
                    <CommandGroupLabel>{group.value}</CommandGroupLabel>
                    <CommandCollection>
                      {(item: PaletteItem) => (
                        <CommandItem
                          key={item.value}
                          value={item}
                          onClick={() => {
                            setQuery("");
                            onClose();
                            item.onSelect();
                          }}
                          className="gap-2.5"
                        >
                          {renderIcon(item)}
                          <span
                            className={cn(
                              "min-w-0 flex-1 truncate",
                              item.canceled && "text-muted-foreground line-through",
                            )}
                          >
                            {item.label}
                          </span>
                          {item.canceled ? (
                            <Badge variant="secondary" size="sm">
                              {taskStatusLabel("canceled", isZh)}
                            </Badge>
                          ) : null}
                          {item.badge ? (
                            <CommandShortcut className="font-mono tracking-normal">
                              {item.badge}
                            </CommandShortcut>
                          ) : null}
                        </CommandItem>
                      )}
                    </CommandCollection>
                  </CommandGroup>
                </React.Fragment>
              )}
            </CommandList>
          </CommandPanel>
          <CommandFooter>
            <div className="flex items-center gap-2">
              <span>{isZh ? "打开选中项" : "Open selected"}</span>
              <Kbd>
                <CornerDownLeft className="size-3" />
              </Kbd>
            </div>
            <div className="flex items-center gap-1.5">
              <Kbd>ESC</Kbd>
            </div>
          </CommandFooter>
        </Command>
      </CommandDialogPopup>
    </CommandDialog>
  );
}

export default PrecisionCommandPalette;
