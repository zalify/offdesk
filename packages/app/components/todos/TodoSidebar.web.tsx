import { useCallback, useState } from "react";
import {
  Calendar,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Inbox,
  Layers,
  X,
} from "lucide-react";
import type { SpaceInfo, TodoCounts } from "@offdesk/shared";

import { MONO } from "../draftdb/ui.web";
import { ellipsis } from "../drafts/chipStyle";
import { tagTestId, type TagNode } from "@/lib/draftTags";
import type { TodoSmartView } from "@/lib/todoHelpers";
import { DEFAULT_SPACE_COLOR } from "@/lib/spaces";
import { colors, colorAlpha } from "@/lib/colors";
import { rem } from "@/lib/rem";

const COLLAPSED_KEY = "offdesk:todos-tag-collapsed";

function loadCollapsed(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]");
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

function saveCollapsed(set: Set<string>): void {
  try {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify(Array.from(set)));
  } catch {
    // ignore storage quota errors
  }
}

interface TodoSidebarProps {
  view: TodoSmartView;
  counts: TodoCounts;
  doneTotal: number;
  tree: TagNode[];
  selectedTag: string | null;
  activeSpace: SpaceInfo | null;
  viewAllSpaces: boolean;
  includeUnscoped: boolean;
  compact: boolean;
  onSelectView: (view: TodoSmartView) => void;
  onSelectTag: (tag: string | null) => void;
  onToggleAllSpaces: () => void;
  onToggleIncludeUnscoped: () => void;
}

function sectionLabel(text: string) {
  return (
    <div
      style={{
        padding: "10px 8px 4px",
        fontFamily: MONO,
        fontSize: rem(10.5),
        letterSpacing: "0.04em",
        textTransform: "uppercase",
        color: colors.fg2,
      }}
    >
      {text}
    </div>
  );
}

export function TodoSidebar({
  view,
  counts,
  doneTotal,
  tree,
  selectedTag,
  activeSpace,
  viewAllSpaces,
  includeUnscoped,
  compact,
  onSelectView,
  onSelectTag,
  onToggleAllSpaces,
  onToggleIncludeUnscoped,
}: TodoSidebarProps) {
  const [collapsed, setCollapsed] = useState<Set<string>>(loadCollapsed);

  const toggle = useCallback((key: string) => {
    setCollapsed((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      saveCollapsed(next);
      return next;
    });
  }, []);

  const todayTotal = counts.today + counts.done_today;
  const pct = todayTotal > 0 ? Math.min(100, Math.round((counts.done_today / todayTotal) * 100)) : 0;
  const selLower = selectedTag?.toLowerCase() ?? null;
  const rowH = compact ? 36 : 28;

  const navItems: {
    id: TodoSmartView;
    label: string;
    count: number;
    icon: React.ReactNode;
    alert?: boolean;
  }[] = [
    { id: "inbox", label: "Inbox", count: counts.inbox, icon: <Inbox size={13} /> },
    {
      id: "today",
      label: "Today",
      count: counts.today,
      icon: <Calendar size={13} />,
      alert: counts.overdue > 0,
    },
    { id: "upcoming", label: "Upcoming", count: counts.upcoming, icon: <CalendarClock size={13} /> },
    { id: "open", label: "All", count: counts.open, icon: <Layers size={13} /> },
    { id: "done", label: "Done", count: doneTotal, icon: <CheckCircle2 size={13} /> },
  ];

  const renderNodes = (nodes: TagNode[], depth: number) =>
    nodes.map((n) => {
      const hasChildren = n.children.length > 0;
      const holdsSelection = selLower !== null && selLower.startsWith(`${n.key}/`);
      const isCollapsed = hasChildren && collapsed.has(n.key) && !holdsSelection;
      const selected = selLower === n.key;
      return (
        <div key={n.key}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              minHeight: compact ? 36 : 26,
              paddingLeft: 2 + depth * 14,
              borderRadius: 4,
              background: selected ? colorAlpha.accentSoft : "transparent",
            }}
          >
            {hasChildren ? (
              <button
                type="button"
                data-testid={`todos-tag-toggle-${tagTestId(n.path)}`}
                aria-label={isCollapsed ? `Expand ${n.name}` : `Collapse ${n.name}`}
                aria-expanded={!isCollapsed}
                onClick={() => toggle(n.key)}
                style={{
                  width: compact ? 36 : 20,
                  height: compact ? 36 : 26,
                  flexShrink: 0,
                  border: "none",
                  background: "transparent",
                  color: colors.fg2,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: 0,
                }}
              >
                {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
              </button>
            ) : (
              <span style={{ width: compact ? 28 : 20, flexShrink: 0 }} />
            )}
            <button
              type="button"
              data-testid={`todos-tag-node-${tagTestId(n.path)}`}
              data-count={n.total}
              aria-pressed={selected}
              onClick={() => onSelectTag(selected ? null : n.path)}
              style={{
                flex: 1,
                minWidth: 0,
                height: compact ? 36 : 26,
                display: "flex",
                alignItems: "center",
                gap: 6,
                padding: "0 8px 0 2px",
                border: "none",
                background: "transparent",
                color: selected ? colors.accent : colors.fg1,
                fontFamily: MONO,
                fontSize: rem(12),
                textAlign: "left",
                cursor: "pointer",
              }}
            >
              <span style={{ ...ellipsis, flex: 1 }}>#{n.name}</span>
              <span style={{ color: colors.fg2, fontSize: rem(11), flexShrink: 0 }}>{n.total}</span>
            </button>
          </div>
          {hasChildren && !isCollapsed && renderNodes(n.children, depth + 1)}
        </div>
      );
    });

  return (
    <div data-testid="todos-sidebar" style={{ display: "flex", flexDirection: "column", paddingBottom: 12 }}>
      {/* Subtle Today Progress Strip */}
      <div
        data-testid="todos-today-progress"
        style={{
          padding: "8px 8px 10px",
          borderBottom: `1px solid ${colors.lineSoft}`,
          marginBottom: 6,
          display: "flex",
          flexDirection: "column",
          gap: 6,
        }}
      >
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 6 }}>
          <span style={{ fontFamily: MONO, fontSize: rem(11), color: colors.fg2, textTransform: "uppercase", letterSpacing: "0.04em" }}>
            Today
          </span>
          <span style={{ fontFamily: MONO, fontSize: rem(11.5), color: colors.fg0 }}>
            {counts.done_today}
            <span style={{ color: colors.fg2 }}> / {todayTotal}</span>
          </span>
        </div>
        <div
          style={{
            height: 3,
            borderRadius: 999,
            background: colors.bg2,
            overflow: "hidden",
          }}
        >
          <div
            style={{
              height: "100%",
              width: `${pct}%`,
              background: colors.accent,
              borderRadius: 999,
              transition: "width 180ms ease",
            }}
          />
        </div>
      </div>

      {/* 5 Clean Smart Views */}
      {navItems.map((item) => {
        const selected = view === item.id;
        return (
          <button
            key={item.id}
            type="button"
            data-testid={`todos-view-${item.id}`}
            data-count={item.count}
            aria-pressed={selected}
            onClick={() => onSelectView(item.id)}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              minHeight: rowH,
              padding: "0 8px",
              borderRadius: 5,
              border: "none",
              background: selected ? colorAlpha.accentSoft : "transparent",
              color: selected ? colors.accent : colors.fg1,
              fontFamily: MONO,
              fontSize: rem(12),
              fontWeight: selected ? 600 : 400,
              textAlign: "left",
              cursor: "pointer",
            }}
          >
            <span style={{ color: selected ? colors.accent : colors.fg2, display: "inline-flex" }}>
              {item.icon}
            </span>
            <span style={{ flex: 1, ...ellipsis }}>{item.label}</span>
            {item.count > 0 && (
              <span
                style={{
                  fontSize: rem(11),
                  color: item.alert ? colors.err : selected ? colors.accent : colors.fg2,
                  fontWeight: item.alert ? 600 : 400,
                }}
              >
                {item.count}
              </span>
            )}
          </button>
        );
      })}

      {/* Space Scope Toggle */}
      {activeSpace && (
        <div style={{ padding: "8px 6px 2px", display: "flex", flexDirection: "column", gap: 4 }}>
          {sectionLabel("space")}
          <button
            type="button"
            data-testid="todos-space-toggle"
            onClick={onToggleAllSpaces}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "4px 8px",
              borderRadius: 6,
              border: `1px solid ${!viewAllSpaces ? colorAlpha.accentLine : colors.line}`,
              background: !viewAllSpaces ? colorAlpha.accentSoft : "transparent",
              color: !viewAllSpaces ? colors.fg0 : colors.fg2,
              fontFamily: MONO,
              fontSize: rem(11),
              cursor: "pointer",
              textAlign: "left",
            }}
          >
            {!viewAllSpaces && (
              <span
                aria-hidden="true"
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 999,
                  background: activeSpace.color || DEFAULT_SPACE_COLOR,
                  flexShrink: 0,
                }}
              />
            )}
            <span style={ellipsis}>
              {viewAllSpaces
                ? "All Spaces"
                : `${activeSpace.icon ? `${activeSpace.icon} ` : ""}${activeSpace.name}`}
            </span>
          </button>
          {!viewAllSpaces && (
            <button
              type="button"
              data-testid="todos-include-unscoped-toggle"
              onClick={onToggleIncludeUnscoped}
              style={{
                padding: "3px 8px",
                borderRadius: 5,
                border: `1px solid ${colors.lineSoft}`,
                background: "transparent",
                color: includeUnscoped ? colors.accent : colors.fg2,
                fontFamily: MONO,
                fontSize: rem(10.5),
                cursor: "pointer",
                textAlign: "left",
              }}
            >
              {includeUnscoped ? "+ CLI unscoped" : "Space only"}
            </button>
          )}
        </div>
      )}

      {/* Collapsible #Tags Tree */}
      {sectionLabel("tags")}
      {selectedTag && (
        <button
          type="button"
          data-testid="todos-tag-clear"
          onClick={() => onSelectTag(null)}
          style={{
            alignSelf: "flex-start",
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            margin: "0 0 4px 6px",
            padding: "2px 6px",
            border: "none",
            background: "transparent",
            color: colors.fg2,
            fontFamily: MONO,
            fontSize: rem(11),
            cursor: "pointer",
          }}
        >
          <X size={11} />
          clear #{selectedTag}
        </button>
      )}
      {tree.length === 0 ? (
        <div style={{ padding: "2px 8px", fontSize: rem(11.5), color: colors.fg2, lineHeight: 1.45 }}>
          Use <code style={{ fontFamily: MONO }}>#tag</code> when adding a todo.
        </div>
      ) : (
        renderNodes(tree, 0)
      )}
    </div>
  );
}
