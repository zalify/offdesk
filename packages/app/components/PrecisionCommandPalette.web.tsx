import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckSquare,
  FileText,
  Folder,
  MessageSquare,
  Plus,
  Search,
  Settings,
} from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import {
  cleanConversationTitle,
  ConversationAgentLogo,
  resolveConversationAgent,
  type ConversationAgentBrand,
} from "./PrecisionAgentIcon.web";
import { Dialog, Input, Kbd, NavRow } from "@/components/odk-ui";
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
  onSelectNav: (nav: PrecisionPrimaryView) => void;
}

interface PaletteItem {
  id: string;
  group: "actions" | "agents" | "chats";
  label: string;
  subtitle?: string;
  badge?: string;
  icon: "plus" | "chat" | "tasks" | "docs" | "files" | "settings" | "agent" | "thread";
  initial?: string;
  agentBrand?: ConversationAgentBrand;
  onSelect: () => void;
}

export function PrecisionCommandPalette({
  open,
  onClose,
  agents,
  threads,
  onSelectAgent,
  onSelectThread,
  onNewChat,
  onSelectNav,
}: PrecisionCommandPaletteProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const agentTermIds = new Set(agents.map((a) => a.terminalId));

    const actionItems: PaletteItem[] = [
      {
        id: "action:new-chat",
        group: "actions",
        label: isZh ? "新对话" : "New chat",
        subtitle: isZh ? "开启一个新的 ODK 对话" : "Start a new ODK conversation",
        icon: "plus",
        onSelect: () => {
          onNewChat();
          onSelectNav("chat");
        },
      },
      {
        id: "action:tasks",
        group: "actions",
        label: isZh ? "任务列表" : "Tasks",
        subtitle: isZh ? "查看本地与云端任务" : "View local & cloud tasks",
        icon: "tasks",
        onSelect: () => onSelectNav("tasks"),
      },
      {
        id: "action:docs",
        group: "actions",
        label: "Artifacts",
        icon: "docs",
        onSelect: () => onSelectNav("docs"),
      },
      {
        id: "action:files",
        group: "actions",
        label: isZh ? "文件浏览" : "Files",
        icon: "files",
        onSelect: () => onSelectNav("files"),
      },
      {
        id: "action:settings",
        group: "actions",
        label: isZh ? "设置" : "Settings",
        icon: "settings",
        onSelect: () => onSelectNav("settings"),
      },
    ];

    const agentItems: PaletteItem[] = agents.map((agent) => ({
      id: `agent:${agent.id}`,
      group: "agents",
      label: agent.name,
      subtitle: agent.role || (agent.handle ? `@${agent.handle}` : undefined),
      badge: "Bot",
      icon: "agent",
      initial: (agent.name.trim()[0] ?? "A").toUpperCase(),
      onSelect: () => {
        onSelectAgent(agent);
        onSelectNav("chat");
      },
    }));

    const chatItems: PaletteItem[] = threads
      .filter((t) => !agentTermIds.has(t.id))
      .map((rec) => {
        const ref = formatThreadDisplayRef(rec);
        return {
          id: `thread:${rec.id}`,
          group: "chats",
          label: cleanConversationTitle(rec.title),
          subtitle: rec.cwd,
          badge: ref,
          icon: "thread",
          agentBrand: resolveConversationAgent(rec),
          onSelect: () => {
            onSelectThread(rec);
            onSelectNav("chat");
          },
        };
      });

    const all = [...agentItems, ...chatItems, ...actionItems];
    if (!q) {
      return [
        ...actionItems.slice(0, 1),
        ...agentItems,
        ...chatItems.slice(0, 12),
        ...actionItems.slice(1),
      ];
    }
    return all.filter((item) => {
      const hay = `${item.label} ${item.subtitle ?? ""} ${item.badge ?? ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [agents, isZh, onNewChat, onSelectAgent, onSelectNav, onSelectThread, query, threads]);

  useEffect(() => {
    setActiveIndex((prev) =>
      items.length === 0 ? 0 : Math.min(prev, items.length - 1),
    );
  }, [items.length]);

  const runSelected = (item: PaletteItem | undefined) => {
    if (!item) return;
    onClose();
    item.onSelect();
  };

  const renderIcon = (item: PaletteItem) => {
    if (item.icon === "agent") {
      return (
        <span className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-brand-soft text-[11px] font-semibold text-brand">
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
      className: "shrink-0 text-foreground-secondary",
    };
    switch (item.icon) {
      case "plus":
        return <Plus {...iconProps} />;
      case "tasks":
        return <CheckSquare {...iconProps} />;
      case "docs":
        return <FileText {...iconProps} />;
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
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      showCloseButton={false}
      data-testid="precision-command-palette"
      className="max-w-[540px] overflow-hidden"
    >
      <div className="flex items-center gap-2.5 border-b border-border-outline px-3.5 py-3">
        <Search size={16} strokeWidth={1.8} className="shrink-0 text-foreground-muted" />
        <Input
          ref={inputRef}
          unstyled
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActiveIndex((prev) =>
                items.length === 0 ? 0 : (prev + 1) % items.length,
              );
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActiveIndex((prev) =>
                items.length === 0 ? 0 : (prev - 1 + items.length) % items.length,
              );
            } else if (e.key === "Enter") {
              e.preventDefault();
              runSelected(items[activeIndex]);
            }
          }}
          placeholder={
            isZh
              ? "搜索 Bot、ODK 对话或命令…"
              : "Search Bots, ODK chats, or commands…"
          }
          className="min-w-0 flex-1 [&_input]:h-auto [&_input]:px-0 [&_input]:font-sans [&_input]:text-sm [&_input]:leading-normal [&_input]:text-foreground [&_input]:placeholder:text-foreground-muted"
        />
        <Kbd>ESC</Kbd>
      </div>

      <div className="flex max-h-[360px] flex-col gap-1 overflow-y-auto p-2">
        {items.length === 0 ? (
          <div className="px-3 py-6 text-center text-[13px] text-foreground-muted">
            {isZh
              ? "没有匹配的 Bot、对话或命令"
              : "No matching Bots, chats, or commands"}
          </div>
        ) : (
          items.map((item, idx) => {
            const selected = idx === activeIndex;
            return (
              <NavRow
                key={item.id}
                active={selected}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => runSelected(item)}
                leading={renderIcon(item)}
                trailing={
                  item.badge ? (
                    <span className="shrink-0 font-mono text-[11px] text-foreground-muted">
                      {item.badge}
                    </span>
                  ) : undefined
                }
                className={cn(
                  "gap-2.5 rounded-lg border-0 px-2.5 py-2 text-[13.5px] text-foreground",
                  selected
                    ? "bg-accent shadow-none"
                    : "bg-transparent hover:bg-accent/60",
                )}
              >
                <span className="flex min-w-0 flex-1 flex-col gap-0.5 leading-snug">
                  <span className="truncate font-medium">{item.label}</span>
                  {item.subtitle ? (
                    <span className="truncate text-xs text-foreground-muted">
                      {item.subtitle}
                    </span>
                  ) : null}
                </span>
              </NavRow>
            );
          })
        )}
      </div>

      <div className="flex items-center justify-between border-t border-border-outline bg-background px-3.5 py-2 text-[11.5px] text-foreground-muted">
        <span>{isZh ? "↑↓ 选择 · Enter 打开" : "↑↓ Navigate · Enter to open"}</span>
        <span>⌘K</span>
      </div>
    </Dialog>
  );
}

export default PrecisionCommandPalette;
