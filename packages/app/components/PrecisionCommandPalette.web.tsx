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
import { useI18n } from "@/lib/i18n";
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
        label: isZh ? "文档与画布" : "Docs & Canvas",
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
      badge: "Agent",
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
          label: rec.title,
          subtitle: rec.cwd,
          badge: ref,
          icon: "thread",
          onSelect: () => {
            onSelectThread(rec);
            onSelectNav("chat");
          },
        };
      });

    const all = [...agentItems, ...chatItems, ...actionItems];
    if (!q) return [...actionItems.slice(0, 1), ...agentItems, ...chatItems.slice(0, 12), ...actionItems.slice(1)];
    return all.filter((item) => {
      const hay = `${item.label} ${item.subtitle ?? ""} ${item.badge ?? ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [agents, isZh, onNewChat, onSelectAgent, onSelectNav, onSelectThread, query, threads]);

  useEffect(() => {
    setActiveIndex((prev) => (items.length === 0 ? 0 : Math.min(prev, items.length - 1)));
  }, [items.length]);

  if (!open) return null;

  const runSelected = (item: PaletteItem | undefined) => {
    if (!item) return;
    onClose();
    item.onSelect();
  };

  const renderIcon = (item: PaletteItem) => {
    if (item.icon === "agent") {
      return (
        <span
          style={{
            width: 22,
            height: 22,
            borderRadius: 9999,
            background: "var(--color-brand-soft, rgb(79 70 229 / 0.12))",
            color: "var(--color-brand, #4F46E5)",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 11,
            fontWeight: 600,
            flexShrink: 0,
          }}
        >
          {item.initial ?? "A"}
        </span>
      );
    }
    const iconProps = { size: 15, strokeWidth: 1.8, style: { color: "rgb(var(--color-fg-2))", flexShrink: 0 } };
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
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isZh ? "快速搜索与命令" : "Command palette"}
      data-testid="precision-command-palette"
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1200,
        background: "rgb(0 0 0 / 0.35)",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        padding: "12vh 16px 16px",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: 540,
          borderRadius: 16,
          border: "1px solid rgb(var(--color-line-soft))",
          background: "rgb(var(--color-bg-2))",
          color: "rgb(var(--color-fg-0))",
          boxShadow: "0 24px 64px rgb(0 0 0 / 0.24)",
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          fontFamily: "var(--font-sans)",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "12px 14px",
            borderBottom: "1px solid rgb(var(--color-line-soft))",
          }}
        >
          <Search size={16} strokeWidth={1.8} style={{ color: "rgb(var(--color-fg-3))", flexShrink: 0 }} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "ArrowDown") {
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
                ? "搜索 Agent、ODK 对话或命令…"
                : "Search Agents, ODK chats, or commands…"
            }
            style={{
              flex: 1,
              minWidth: 0,
              border: 0,
              outline: "none",
              background: "transparent",
              color: "rgb(var(--color-fg-0))",
              fontSize: 14,
              fontFamily: "var(--font-sans)",
            }}
          />
          <kbd
            style={{
              padding: "2px 6px",
              borderRadius: 5,
              border: "1px solid rgb(var(--color-line-soft))",
              background: "rgb(var(--color-bg-0))",
              color: "rgb(var(--color-fg-3))",
              fontSize: 11,
              fontFamily: "var(--font-mono)",
            }}
          >
            ESC
          </kbd>
        </div>

        <div
          style={{
            maxHeight: 360,
            overflowY: "auto",
            padding: 6,
            display: "flex",
            flexDirection: "column",
            gap: 2,
          }}
        >
          {items.length === 0 ? (
            <div
              style={{
                padding: "24px 12px",
                textAlign: "center",
                fontSize: 13,
                color: "rgb(var(--color-fg-3))",
              }}
            >
              {isZh ? "没有匹配的 Agent、对话或命令" : "No matching Agents, chats, or commands"}
            </div>
          ) : (
            items.map((item, idx) => {
              const selected = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => runSelected(item)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    width: "100%",
                    padding: "8px 10px",
                    border: 0,
                    borderRadius: 9,
                    background: selected ? "rgb(var(--color-bg-0))" : "transparent",
                    color: "rgb(var(--color-fg-0))",
                    fontFamily: "var(--font-sans)",
                    fontSize: 13.5,
                    textAlign: "left",
                    cursor: "pointer",
                  }}
                >
                  <span style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, flex: 1 }}>
                    {renderIcon(item)}
                    <span
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        minWidth: 0,
                        flex: 1,
                      }}
                    >
                      <span
                        style={{
                          fontWeight: 500,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {item.label}
                      </span>
                      {item.subtitle ? (
                        <span
                          style={{
                            fontSize: 12,
                            color: "rgb(var(--color-fg-3))",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {item.subtitle}
                        </span>
                      ) : null}
                    </span>
                  </span>
                  {item.badge ? (
                    <span
                      style={{
                        fontFamily: "var(--font-mono)",
                        fontSize: 11,
                        color: "rgb(var(--color-fg-3))",
                        flexShrink: 0,
                      }}
                    >
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })
          )}
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "8px 14px",
            borderTop: "1px solid rgb(var(--color-line-soft))",
            background: "rgb(var(--color-bg-0))",
            fontSize: 11.5,
            color: "rgb(var(--color-fg-3))",
          }}
        >
          <span>{isZh ? "↑↓ 选择 · Enter 打开" : "↑↓ Navigate · Enter to open"}</span>
          <span>⌘K</span>
        </div>
      </div>
    </div>
  );
}

export default PrecisionCommandPalette;
