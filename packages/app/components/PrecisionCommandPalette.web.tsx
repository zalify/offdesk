import React, { useMemo } from "react";
import {
  CheckSquare,
  CornerDownLeft,
  Folder,
  MessageSquare,
  Plus,
  Settings,
  Shapes,
} from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { useI18n } from "@/lib/i18n";
import {
  cleanConversationTitle,
  ConversationAgentLogo,
  resolveConversationAgent,
  type ConversationAgentBrand,
} from "./PrecisionAgentIcon.web";
import {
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
  onSelectAgent: (agent: PrecisionAgentMember) => void;
  onSelectThread: (record: LocalAgentTaskRecord) => void;
  onNewChat: () => void;
  onNewTask?: () => void;
  onSelectNav: (nav: PrecisionPrimaryView) => void;
}

interface PaletteItem {
  value: string;
  label: string;
  searchText: string;
  subtitle?: string;
  badge?: string;
  icon: "plus" | "chat" | "tasks" | "docs" | "files" | "settings" | "agent" | "thread";
  initial?: string;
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
  onSelectAgent,
  onSelectThread,
  onNewChat,
  onNewTask,
  onSelectNav,
}: PrecisionCommandPaletteProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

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
      {
        value: "action:settings",
        label: isZh ? "设置" : "Settings",
        searchText: "设置 settings preferences theme",
        icon: "settings",
        onSelect: () => onSelectNav("settings"),
      },
    ];

    const botItems: PaletteItem[] = agents.map((agent) => ({
      value: `bot:${agent.id}`,
      label: agent.name,
      searchText: `${agent.name} ${agent.role ?? ""} ${agent.handle ?? ""} bot`,
      subtitle: agent.role || (agent.handle ? `@${agent.handle}` : undefined),
      badge: "Bot",
      icon: "agent",
      initial: (agent.name.trim()[0] ?? "B").toUpperCase(),
      onSelect: () => {
        onSelectAgent(agent);
        onSelectNav("chat");
      },
    }));

    const chatItems: PaletteItem[] = threads
      .filter((t) => !agentTermIds.has(t.id))
      .slice(0, 20)
      .map((rec) => {
        const ref = formatThreadDisplayRef(rec);
        const title = cleanConversationTitle(rec.title);
        return {
          value: `thread:${rec.id}`,
          label: title,
          searchText: `${title} ${ref} ${rec.cwd ?? ""}`,
          badge: ref,
          icon: "thread",
          agentBrand: resolveConversationAgent(rec),
          onSelect: () => {
            onSelectThread(rec);
            onSelectNav("chat");
          },
        };
      });

    const groups: PaletteGroup[] = [];
    if (botItems.length > 0) {
      groups.push({ value: "Bots", items: botItems });
    }
    if (chatItems.length > 0) {
      groups.push({ value: isZh ? "对话" : "Chats", items: chatItems });
    }
    groups.push({
      value: isZh ? "导航与操作" : "Navigation",
      items: quickItems,
    });
    return groups;
  }, [agents, isZh, onNewChat, onNewTask, onSelectAgent, onSelectNav, onSelectThread, threads]);

  const renderIcon = (item: PaletteItem) => {
    if (item.icon === "agent") {
      return (
        <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-brand-soft text-[11px] font-semibold text-brand">
          {item.initial ?? "B"}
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
        return <CheckSquare {...iconProps} />;
      case "docs":
        return <Shapes {...iconProps} />;
      case "files":
        return <Folder {...iconProps} />;
      case "settings":
        return <Settings {...iconProps} />;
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
        if (!next) onClose();
      }}
    >
      <CommandDialogPopup data-testid="precision-command-palette">
        <Command
          items={groupedItems}
          itemToStringValue={(item) => (item as PaletteItem).searchText}
        >
          <CommandInput
            placeholder={
              isZh
                ? "搜索 Bot、Offdesk 对话或命令…"
                : "Search Bots, Offdesk chats, or commands…"
            }
          />
          <CommandPanel>
            <CommandEmpty>
              {isZh
                ? "没有匹配的 Bot、对话或命令"
                : "No matching Bots, chats, or commands"}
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
                            onClose();
                            item.onSelect();
                          }}
                          className="gap-2.5"
                        >
                          {renderIcon(item)}
                          <span className="min-w-0 flex-1 truncate">
                            {item.label}
                          </span>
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
