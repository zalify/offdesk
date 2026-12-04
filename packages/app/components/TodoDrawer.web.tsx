import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  CheckSquare,
  ChevronDown,
  FileText,
  Maximize2,
  Minimize2,
  PanelRight,
  PanelRightClose,
  Search,
  Tag,
  X,
} from "lucide-react";
import type { SpaceInfo, TodoCounts, TodoPriority } from "@offdesk/shared";

import { MONO, Popover, Sheet, smallBtn } from "./draftdb/ui.web";
import { DrawerResizeHandle, useDrawerWidth } from "./DrawerResizeHandle.web";
import { chipStyle, ellipsis } from "./drafts/chipStyle";
import { TodoQuickAdd } from "./todos/TodoQuickAdd.web";
import { TodoRow } from "./todos/TodoRow.web";
import { TodoSidebar } from "./todos/TodoSidebar.web";
import { buildTagTree, draftDisplayTitle, flattenTagPaths } from "@/lib/draftTags";
import { applyTodoSyncEvent, subscribeTodoSyncEvents } from "@/lib/todoEvents";
import {
  computeLocalTodoCounts,
  filterTodos,
  formatTodoForTerminal,
  localTodayKey,
  offsetLocalDateKey,
  type TodoSmartView,
} from "@/lib/todoHelpers";
import {
  completeTodo,
  createTodo,
  deleteTodo,
  deleteTodoAttachment,
  getTodoCounts,
  listDrafts,
  listTodos,
  patchTodo,
  reopenTodo,
  type TodoInfo,
} from "@/lib/api";
import { evictTodoAttachmentObjectUrl, uploadTodoImageFile } from "@/lib/todoImagePaste";
import { showNotice } from "@/lib/workspaceToast";
import { useMobileSheetHeight } from "@/lib/useMobileSheetHeight";
import { colors, colorAlpha } from "@/lib/colors";
import { rem } from "@/lib/rem";

const WIDE_SIDEBAR_MIN = 640;
const DOCK_MIN_VIEWPORT = 1180;

const VIEW_LABELS: Record<TodoSmartView, string> = {
  inbox: "Inbox",
  today: "Today",
  upcoming: "Upcoming",
  open: "All",
  done: "Done",
};

interface TodoDrawerProps {
  open: boolean;
  docked: boolean;
  isCompact: boolean;
  defaultProjectGroup?: string;
  spaces?: SpaceInfo[];
  activeSpaceId?: string | null;
  focusQuickAddNonce?: number;
  onClose: () => void;
  onToggleDock?: () => void;
  onSwitchToDrafts?: () => void;
  onOpenDraft?: (draftId: string) => void;
  onSendToTerminal?: (content: string) => void;
  onCountsChange?: (counts: TodoCounts) => void;
}

export function TodoDrawer({
  open,
  docked,
  isCompact,
  defaultProjectGroup = "~",
  spaces = [],
  activeSpaceId = null,
  focusQuickAddNonce = 0,
  onClose,
  onToggleDock,
  onSwitchToDrafts,
  onOpenDraft,
  onSendToTerminal,
  onCountsChange,
}: TodoDrawerProps) {
  const [todos, setTodos] = useState<TodoInfo[]>([]);
  const [availableNotes, setAvailableNotes] = useState<{ id: string; label: string }[]>([]);
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState<TodoSmartView>("today");
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [viewAllSpaces, setViewAllSpaces] = useState(false);
  const [includeUnscoped, setIncludeUnscoped] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [localQuickAddFocus, setLocalQuickAddFocus] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarAnchor, setSidebarAnchor] = useState<HTMLElement | null>(null);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [viewMenuAnchor, setViewMenuAnchor] = useState<HTMLElement | null>(null);

  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth : 1024,
  );
  const bodyRef = useRef<HTMLDivElement>(null);
  const [bodyWidth, setBodyWidth] = useState(0);
  const {
    customWidth,
    resizing,
    handleProps: resizeHandleProps,
  } = useDrawerWidth({
    storageKey: "offdesk:todos-drawer-width",
    panelRef: bodyRef,
    minWidth: 320,
    maxFraction: 0.96,
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    setBodyWidth(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w !== undefined) setBodyWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, docked]);

  const isBottomSheet = isCompact && viewportWidth < 680;
  const sheet = useMobileSheetHeight({
    storageKey: "offdesk:todos-sheet-snap",
    open,
    onClose,
  });
  const canDock = !isCompact && viewportWidth >= DOCK_MIN_VIEWPORT && Boolean(onToggleDock);
  const effectiveDocked = docked && canDock;
  const showDesktopSidebar = !isCompact && !effectiveDocked && bodyWidth >= WIDE_SIDEBAR_MIN;

  useEffect(() => {
    if (showDesktopSidebar) setSidebarOpen(false);
  }, [showDesktopSidebar]);

  useEffect(() => {
    setViewAllSpaces(false);
  }, [activeSpaceId]);

  const activeSpace = useMemo(
    () => (activeSpaceId ? spaces.find((s) => s.id === activeSpaceId) ?? null : null),
    [activeSpaceId, spaces],
  );
  const effectiveSpaceId = activeSpaceId && !viewAllSpaces ? activeSpaceId : null;
  const today = localTodayKey();

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await listTodos({
        view: "all",
        today,
        spaceId: effectiveSpaceId,
        includeUnscoped: effectiveSpaceId ? includeUnscoped : undefined,
      });
      setTodos(rows);
      onCountsChange?.(computeLocalTodoCounts(rows, today));
    } catch {
      // Keep previous list if offline/transient.
    } finally {
      setLoading(false);
    }
  }, [today, effectiveSpaceId, includeUnscoped, onCountsChange]);

  useEffect(() => {
    if (!open) return;
    void refresh();
    void listDrafts({ includeArchived: false })
      .then((rows) =>
        setAvailableNotes(rows.slice(0, 60).map((d) => ({ id: d.id, label: draftDisplayTitle(d, 56) }))),
      )
      .catch(() => undefined);
  }, [open, refresh]);

  // Live WS sync for todo_created / todo_updated / todo_deleted.
  const scopeRef = useRef({ spaceId: effectiveSpaceId, includeUnscoped });
  scopeRef.current = { spaceId: effectiveSpaceId, includeUnscoped };
  const openRef = useRef(open);
  openRef.current = open;
  const todayRef = useRef(today);
  todayRef.current = today;

  useEffect(() => {
    return subscribeTodoSyncEvents((ev) => {
      setTodos((prev) => {
        const next = applyTodoSyncEvent(prev, ev, scopeRef.current);
        onCountsChange?.(computeLocalTodoCounts(next, todayRef.current));
        return next;
      });
      if (ev.type === "todo_deleted") {
        setExpandedId((cur) => (cur === ev.todo_id ? null : cur));
      }
      if (!openRef.current) {
        void getTodoCounts({
          today: todayRef.current,
          spaceId: activeSpaceId ?? null,
          includeUnscoped: activeSpaceId ? true : undefined,
        })
          .then((c) => {
            if (c) onCountsChange?.(c);
          })
          .catch(() => undefined);
      }
    });
  }, [onCountsChange, activeSpaceId]);

  // Background poll for Today badge count when closed (safety net).
  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const c = await getTodoCounts({
          today: localTodayKey(),
          spaceId: activeSpaceId ?? null,
          includeUnscoped: activeSpaceId ? includeUnscoped : undefined,
        });
        if (active && c) onCountsChange?.(c);
      } catch {
        // ignore
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [onCountsChange, activeSpaceId, includeUnscoped]);

  // Focusing Quick Add switches out of Done view so the Quick Add bar is visible.
  useEffect(() => {
    if (focusQuickAddNonce > 0 && view === "done") {
      setView("today");
    }
  }, [focusQuickAddNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  const counts = useMemo(() => computeLocalTodoCounts(todos, today), [todos, today]);
  const doneTotal = useMemo(() => todos.filter((t) => t.status === "done").length, [todos]);
  const openTodos = useMemo(() => todos.filter((t) => t.status === "open"), [todos]);
  const tagTree = useMemo(() => buildTagTree(view === "done" ? todos : openTodos), [view, todos, openTodos]);
  const allTagPaths = useMemo(() => flattenTagPaths(buildTagTree(todos)), [todos]);

  const visible = useMemo(
    () => filterTodos(todos, { view, today, tag: selectedTag, query }),
    [todos, view, today, selectedTag, query],
  );

  const upsertLocal = useCallback(
    (saved: TodoInfo) => {
      setTodos((prev) => {
        const exists = prev.some((t) => t.id === saved.id);
        const next = exists ? prev.map((t) => (t.id === saved.id ? saved : t)) : [saved, ...prev];
        onCountsChange?.(computeLocalTodoCounts(next, today));
        return next;
      });
    },
    [onCountsChange, today],
  );

  const handleAdd = async (payload: {
    title: string;
    due_date: string | null;
    priority: TodoPriority;
    tags: string[];
    images?: { file: File; filename: string }[];
  }) => {
    const mergedTags =
      selectedTag && !payload.tags.some((t) => t.toLowerCase() === selectedTag.toLowerCase())
        ? [...payload.tags, selectedTag]
        : payload.tags;
    const created = await createTodo({
      title: payload.title,
      due_date: payload.due_date,
      priority: payload.priority,
      tags: mergedTags.length > 0 ? mergedTags : undefined,
      project_group: defaultProjectGroup || "~",
      space_id: effectiveSpaceId,
    });
    upsertLocal(created);

    if (payload.images && payload.images.length > 0) {
      const uploaded = [...(created.attachments ?? [])];
      let failed = 0;
      for (const img of payload.images) {
        try {
          const att = await uploadTodoImageFile(created.id, img.file, img.filename);
          uploaded.push(att);
        } catch {
          failed += 1;
        }
      }
      if (uploaded.length > (created.attachments?.length ?? 0)) {
        upsertLocal({ ...created, attachments: uploaded });
      }
      if (failed > 0) {
        showNotice(
          failed === payload.images.length
            ? "Todo created, but image upload failed."
            : `Todo created, but ${failed} image${failed === 1 ? "" : "s"} failed to upload.`,
        );
      }
    }
  };

  const handleUploadAttachment = useCallback(
    async (todo: TodoInfo, file: File, filename: string) => {
      const saved = await uploadTodoImageFile(todo.id, file, filename);
      setTodos((prev) =>
        prev.map((item) => {
          if (item.id !== todo.id) return item;
          const existing = item.attachments ?? [];
          if (existing.some((a) => a.id === saved.id)) return item;
          return { ...item, attachments: [...existing, saved] };
        }),
      );
    },
    [],
  );

  const handleDeleteAttachment = useCallback(
    async (todo: TodoInfo, attachmentId: string) => {
      await deleteTodoAttachment(todo.id, attachmentId);
      evictTodoAttachmentObjectUrl(attachmentId);
      setTodos((prev) =>
        prev.map((item) =>
          item.id === todo.id
            ? { ...item, attachments: (item.attachments ?? []).filter((a) => a.id !== attachmentId) }
            : item,
        ),
      );
    },
    [],
  );

  const handleToggleComplete = useCallback(
    async (todo: TodoInfo) => {
      const wasDone = todo.status === "done";
      const optimistic: TodoInfo = {
        ...todo,
        status: wasDone ? "open" : "done",
        completed_at: wasDone ? null : Date.now(),
      };
      upsertLocal(optimistic);
      try {
        const updated = wasDone ? await reopenTodo(todo.id) : await completeTodo(todo.id);
        upsertLocal(updated);
        if (!wasDone) {
          showNotice(`Completed "${todo.title}"`, {
            action: {
              label: "Undo",
              run: () => {
                void reopenTodo(todo.id).then(upsertLocal).catch(() => void refresh());
              },
            },
            timeoutMs: 6000,
          });
        }
      } catch {
        upsertLocal(todo);
      }
    },
    [upsertLocal, refresh],
  );

  const handleSchedule = useCallback(
    async (todo: TodoInfo, dueDate: string | null) => {
      const optimistic = { ...todo, due_date: dueDate };
      upsertLocal(optimistic);
      try {
        const updated = await patchTodo(todo.id, { due_date: dueDate });
        upsertLocal(updated);
      } catch {
        upsertLocal(todo);
      }
    },
    [upsertLocal],
  );

  const handleLinkNote = useCallback(
    async (todo: TodoInfo, noteId: string | null) => {
      const optimistic = { ...todo, draft_id: noteId };
      upsertLocal(optimistic);
      try {
        const updated = await patchTodo(todo.id, { draft_id: noteId });
        upsertLocal(updated);
      } catch {
        upsertLocal(todo);
      }
    },
    [upsertLocal],
  );

  const handleSaveEdit = async (
    todo: TodoInfo,
    patch: { title?: string; notes?: string; due_date?: string | null; priority?: TodoPriority },
  ) => {
    const updated = await patchTodo(todo.id, patch);
    upsertLocal(updated);
  };

  const handleTagsChange = async (todo: TodoInfo, explicit: string[]) => {
    const inline = todo.inline_tags ?? [];
    const prev = todo;
    upsertLocal({
      ...todo,
      tags: [...explicit, ...inline.filter((x) => !explicit.some((e) => e.toLowerCase() === x.toLowerCase()))],
    });
    try {
      const updated = await patchTodo(todo.id, { tags: explicit });
      upsertLocal(updated);
    } catch (e) {
      upsertLocal(prev);
      throw e;
    }
  };

  const handleDelete = async (todo: TodoInfo) => {
    await deleteTodo(todo.id);
    if (expandedId === todo.id) setExpandedId(null);
    setTodos((prev) => {
      const next = prev.filter((t) => t.id !== todo.id);
      onCountsChange?.(computeLocalTodoCounts(next, today));
      return next;
    });
  };

  // Keyboard shortcuts inside open drawer: j/k, Space, Enter, t, m, n, Esc.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (inEditable) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // Only intercept keyboard navigation when overlay is open, or focus is inside docked panel.
      if (effectiveDocked && !bodyRef.current?.contains(document.activeElement)) return;

      const key = e.key;
      if (key === "Escape") {
        e.preventDefault();
        if (expandedId) setExpandedId(null);
        else if (!effectiveDocked) onClose();
        return;
      }
      if (key === "n") {
        e.preventDefault();
        if (view === "done") setView("today");
        setLocalQuickAddFocus((c) => c + 1);
        return;
      }
      if (key === "/") {
        e.preventDefault();
        setSearchOpen(true);
        requestAnimationFrame(() => searchInputRef.current?.focus());
        return;
      }
      if (visible.length === 0) return;

      const curIdx = focusedId ? visible.findIndex((t) => t.id === focusedId) : -1;
      if (key === "j" || key === "ArrowDown") {
        e.preventDefault();
        const nextIdx = curIdx < 0 ? 0 : Math.min(visible.length - 1, curIdx + 1);
        setFocusedId(visible[nextIdx].id);
        return;
      }
      if (key === "k" || key === "ArrowUp") {
        e.preventDefault();
        const nextIdx = curIdx <= 0 ? 0 : curIdx - 1;
        setFocusedId(visible[nextIdx].id);
        return;
      }

      const active = curIdx >= 0 ? visible[curIdx] : null;
      if (!active) return;

      if (key === " ") {
        e.preventDefault();
        void handleToggleComplete(active);
      } else if (key === "Enter") {
        e.preventDefault();
        setExpandedId((cur) => (cur === active.id ? null : active.id));
      } else if (key === "t" && active.status === "open") {
        e.preventDefault();
        void handleSchedule(active, localTodayKey());
      } else if (key === "m" && active.status === "open") {
        e.preventDefault();
        void handleSchedule(active, offsetLocalDateKey(1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, effectiveDocked, expandedId, focusedId, visible, view, onClose, handleToggleComplete, handleSchedule]);

  if (!open) return null;

  const combinedFocusNonce = focusQuickAddNonce + localQuickAddFocus;
  const defaultQuickDue = view === "today" ? today : null;

  const sidebarEl = (afterSelect?: () => void) => (
    <TodoSidebar
      view={view}
      counts={counts}
      doneTotal={doneTotal}
      tree={tagTree}
      selectedTag={selectedTag}
      activeSpace={activeSpace}
      viewAllSpaces={viewAllSpaces}
      includeUnscoped={includeUnscoped}
      compact={isCompact}
      onSelectView={(v) => {
        setView(v);
        afterSelect?.();
      }}
      onSelectTag={(t) => {
        setSelectedTag(t);
        afterSelect?.();
      }}
      onToggleAllSpaces={() => setViewAllSpaces((c) => !c)}
      onToggleIncludeUnscoped={() => setIncludeUnscoped((c) => !c)}
    />
  );

  const panelContent = (
    <div
      ref={bodyRef}
      data-testid="todos-drawer"
      data-docked={effectiveDocked ? "true" : "false"}
      data-sheet-snap={isBottomSheet ? sheet.snap : undefined}
      onClick={(e) => e.stopPropagation()}
      style={{
        position: "relative",
        width: effectiveDocked
          ? customWidth !== null
            ? `min(${customWidth}px, calc(100vw - 340px))`
            : 380
          : isBottomSheet
            ? "100%"
            : customWidth !== null
              ? `min(${customWidth}px, 96vw)`
              : isCompact
                ? "min(440px, 52vw)"
                : "min(680px, 92vw)",
        height: effectiveDocked ? "100%" : isBottomSheet ? `${sheet.heightPct}dvh` : "100%",
        maxHeight: isBottomSheet ? "100dvh" : undefined,
        flexShrink: 0,
        transition:
          resizing || sheet.dragging
            ? "none"
            : isBottomSheet
              ? "height 180ms cubic-bezier(0.2, 0.8, 0.2, 1), border-radius 180ms ease"
              : "width 160ms ease",
        background: colors.bg1,
        borderLeft: isBottomSheet ? undefined : `1px solid ${colors.line}`,
        borderTop: isBottomSheet && !sheet.isFull ? `1px solid ${colors.line}` : undefined,
        borderRadius: isBottomSheet ? (sheet.isFull ? 0 : "14px 14px 0 0") : 0,
        paddingTop: isBottomSheet && sheet.isFull ? "env(safe-area-inset-top, 0px)" : undefined,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        color: colors.fg0,
        fontFamily: "var(--font-sans)",
        userSelect: resizing || sheet.dragging ? "none" : undefined,
        boxSizing: "border-box",
      }}
    >
      {/* Mobile top-center drag handle (drag to resize / swipe down to dismiss / tap to cycle snap) */}
      {isBottomSheet && (
        <div
          role="slider"
          tabIndex={0}
          aria-label="Resize sheet"
          aria-valuemin={52}
          aria-valuemax={100}
          aria-valuenow={Math.round(sheet.heightPct)}
          data-testid="todos-sheet-handle"
          {...sheet.handleProps}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              sheet.cycleSnap();
            }
          }}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            minHeight: 24,
            paddingTop: 6,
            paddingBottom: 2,
            cursor: sheet.dragging ? "grabbing" : "grab",
            touchAction: "none",
            flexShrink: 0,
          }}
        >
          <span
            style={{
              width: 36,
              height: 4,
              borderRadius: 999,
              background: sheet.dragging ? colors.accent : colors.line,
              transition: "background 120ms ease",
            }}
          />
        </div>
      )}

      {/* Left-edge touch + mouse horizontal resize handle (desktop docked/overlay + foldable/tablet) */}
      {!isBottomSheet && (
        <DrawerResizeHandle
          testId="todos-drawer-resize-handle"
          ariaLabel="Resize todos drawer"
          resizing={resizing}
          handleProps={resizeHandleProps}
        />
      )}

      {/* Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: isBottomSheet ? "4px 14px 10px" : "10px 14px",
          borderBottom: `1px solid ${colors.lineSoft}`,
          flexShrink: 0,
        }}
      >
        <CheckSquare size={16} color={colors.accent} style={{ flexShrink: 0 }} />
        {effectiveDocked ? (
          <button
            type="button"
            ref={setViewMenuAnchor}
            data-testid="todos-dock-view-switcher"
            onClick={() => setViewMenuOpen((o) => !o)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "3px 8px",
              borderRadius: 6,
              border: "none",
              background: "rgb(var(--color-fg-0) / 0.055)",
              color: colors.fg0,
              fontWeight: 600,
              fontSize: rem(13),
              cursor: "pointer",
            }}
          >
            <span>{VIEW_LABELS[view]}</span>
            <ChevronDown size={13} color={colors.fg2} />
          </button>
        ) : !(isCompact && (searchOpen || query.length > 0)) ? (
          <span style={{ fontWeight: 600, fontSize: rem(14), whiteSpace: "nowrap" }}>Todos · 待办</span>
        ) : null}

        {/* Inline header search pill (revealed via magnifying glass or `/`) */}
        {searchOpen || query.length > 0 ? (
          <div
            style={{
              position: "relative",
              flex: 1,
              minWidth: 110,
              maxWidth: 280,
              marginLeft: 4,
              display: "flex",
              alignItems: "center",
            }}
          >
            <Search
              size={12}
              color={colors.fg2}
              style={{ position: "absolute", left: 8, top: "50%", transform: "translateY(-50%)", pointerEvents: "none" }}
            />
            <input
              ref={searchInputRef}
              autoFocus
              data-testid="todos-search-input"
              value={query}
              placeholder="Search todos…"
              aria-label="Search todos"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  setQuery("");
                  setSearchOpen(false);
                }
              }}
              onBlur={() => {
                if (!query.trim()) setSearchOpen(false);
              }}
              style={{
                width: "100%",
                height: 28,
                paddingLeft: 26,
                paddingRight: 26,
                borderRadius: 7,
                border: `1px solid ${colorAlpha.accentLine}`,
                background: colors.bg2,
                color: colors.fg0,
                fontFamily: "var(--font-sans)",
                fontSize: isCompact ? "15px" : rem(12.5),
                outline: "none",
                boxSizing: "border-box",
              }}
            />
            <button
              type="button"
              aria-label="Close search"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setQuery("");
                setSearchOpen(false);
              }}
              style={{
                position: "absolute",
                right: 4,
                top: "50%",
                transform: "translateY(-50%)",
                width: 20,
                height: 20,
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
              <X size={12} />
            </button>
          </div>
        ) : (
          <div style={{ flex: 1 }} />
        )}

        {(searchOpen || query.length > 0) && <div style={{ flex: 1 }} />}

        {/* Narrow / mobile tags trigger compactly in header */}
        {!showDesktopSidebar && (
          <button
            type="button"
            ref={setSidebarAnchor}
            data-testid="todos-tags-button"
            title="Filter by tags"
            onClick={() => setSidebarOpen((o) => !o)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              height: 28,
              padding: "0 8px",
              borderRadius: 6,
              border: "none",
              background: selectedTag !== null ? colorAlpha.accentSoft : "transparent",
              color: selectedTag !== null ? colors.accent : colors.fg2,
              fontFamily: MONO,
              fontSize: rem(11.5),
              cursor: "pointer",
              maxWidth: 110,
              minWidth: 0,
            }}
          >
            <Tag size={13} style={{ flexShrink: 0 }} />
            {selectedTag && <span style={ellipsis}>#{selectedTag}</span>}
          </button>
        )}

        {/* Quiet header search toggle icon */}
        {!searchOpen && query.length === 0 && (
          <button
            type="button"
            data-testid="todos-search-toggle"
            aria-label="Search todos"
            title="Search todos (/)"
            onClick={() => {
              setSearchOpen(true);
              requestAnimationFrame(() => searchInputRef.current?.focus());
            }}
            style={{
              width: 28,
              height: 28,
              borderRadius: 6,
              border: "none",
              background: "transparent",
              color: colors.fg2,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <Search size={15} />
          </button>
        )}

        {/* Mobile 1-tap Todos ↔ Notes pill switcher */}
        {isCompact && onSwitchToDrafts && (
          <button
            type="button"
            data-testid="mobile-switch-to-drafts"
            onClick={onSwitchToDrafts}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "4px 9px",
              borderRadius: 999,
              border: "none",
              background: "rgb(var(--color-fg-0) / 0.06)",
              color: colors.fg1,
              fontFamily: MONO,
              fontSize: rem(11),
              cursor: "pointer",
            }}
          >
            <FileText size={12} />
            Notes
          </button>
        )}

        {/* Desktop dock side-by-side toggle (>=1180px) */}
        {canDock && (
          <button
            type="button"
            data-testid="todos-dock-toggle"
            aria-label={effectiveDocked ? "Undock to overlay" : "Dock side-by-side"}
            title={effectiveDocked ? "Undock to overlay" : "Pin side-by-side beside terminals"}
            onClick={onToggleDock}
            style={{
              width: 28,
              height: 28,
              borderRadius: 6,
              border: `1px solid ${effectiveDocked ? colorAlpha.accentLine : "transparent"}`,
              background: effectiveDocked ? colorAlpha.accentSoft : "transparent",
              color: effectiveDocked ? colors.accent : colors.fg2,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {effectiveDocked ? <PanelRightClose size={15} /> : <PanelRight size={15} />}
          </button>
        )}

        {isBottomSheet && (
          <button
            type="button"
            data-testid="todos-sheet-expand"
            aria-label={sheet.isFull ? "Restore sheet height" : "Expand to full screen"}
            title={sheet.isFull ? "Restore sheet height" : "Expand to full screen"}
            onClick={sheet.toggleFullscreen}
            style={{
              width: 28,
              height: 28,
              borderRadius: 6,
              border: "none",
              background: "transparent",
              color: colors.fg2,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            {sheet.isFull ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
        )}

        <button
          type="button"
          aria-label="Close todos"
          onClick={onClose}
          style={{
            width: 28,
            height: 28,
            borderRadius: 6,
            border: "none",
            background: "transparent",
            color: colors.fg2,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <X size={16} />
        </button>
      </div>

      {/* Mobile horizontal view pills */}
      {isCompact && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "8px 12px 6px",
            borderBottom: `1px solid ${colors.lineSoft}`,
            overflowX: "auto",
            flexShrink: 0,
          }}
        >
          {(["inbox", "today", "upcoming", "open", "done"] as const).map((v) => {
            const count =
              v === "inbox"
                ? counts.inbox
                : v === "today"
                  ? counts.today
                  : v === "upcoming"
                    ? counts.upcoming
                    : v === "open"
                      ? counts.open
                      : doneTotal;
            const active = view === v;
            return (
              <button
                key={v}
                type="button"
                data-testid={`todos-mobile-view-${v}`}
                onClick={() => setView(v)}
                style={{
                  padding: "4px 10px",
                  borderRadius: 999,
                  border: "none",
                  background: active ? colorAlpha.accentSoft : "rgb(var(--color-fg-0) / 0.05)",
                  color: active ? colors.accent : colors.fg2,
                  fontFamily: "var(--font-sans)",
                  fontWeight: active ? 600 : 450,
                  fontSize: rem(12),
                  whiteSpace: "nowrap",
                  cursor: "pointer",
                  flexShrink: 0,
                }}
              >
                {VIEW_LABELS[v]}
                {count > 0 ? ` ${count}` : ""}
              </button>
            );
          })}
        </div>
      )}

      {/* Main Split Body */}
      <div style={{ flex: 1, minHeight: 0, display: "flex", minWidth: 0 }}>
        {showDesktopSidebar && (
          <div
            style={{
              width: 204,
              flexShrink: 0,
              overflowY: "auto",
              padding: "4px 6px",
              borderRight: `1px solid ${colors.lineSoft}`,
            }}
          >
            {sidebarEl()}
          </div>
        )}

        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
          {/* Active tag filter chip when sidebar hidden */}
          {!showDesktopSidebar && selectedTag && (
            <div style={{ display: "flex", gap: 6, padding: "6px 14px 0", flexShrink: 0 }}>
              <span
                data-testid="todos-active-filter-tag"
                style={{ ...chipStyle({ compact: isCompact, active: true }), cursor: "default", paddingRight: 0 }}
              >
                <span style={ellipsis}>#{selectedTag}</span>
                <button
                  type="button"
                  aria-label="Remove tag filter"
                  onClick={() => setSelectedTag(null)}
                  style={{
                    width: isCompact ? 32 : 20,
                    height: isCompact ? 32 : 20,
                    border: "none",
                    background: "transparent",
                    color: "inherit",
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: 0,
                  }}
                >
                  <X size={11} />
                </button>
              </span>
            </div>
          )}

          {/* Desktop Quick Add at top (hidden in Done view) */}
          {!isBottomSheet && view !== "done" && (
            <TodoQuickAdd
              allTagPaths={allTagPaths}
              defaultDueDate={defaultQuickDue}
              compact={isCompact}
              placement="top"
              focusNonce={combinedFocusNonce}
              onAdd={handleAdd}
            />
          )}

          {/* Scannable Things-3-Style Todo List */}
          <div
            data-testid="todos-list"
            style={{
              flex: 1,
              overflowY: "auto",
              padding: "4px 12px 16px",
              display: "flex",
              flexDirection: "column",
              gap: 0,
              minHeight: 0,
            }}
          >
            {loading && todos.length === 0 ? (
              <div style={{ color: colors.fg2, fontSize: rem(13), padding: 16 }}>Loading todos…</div>
            ) : visible.length === 0 ? (
              <div style={{ color: colors.fg2, fontSize: rem(13), padding: 24, textAlign: "center", lineHeight: 1.6 }}>
                {query || selectedTag
                  ? "No todos match this filter."
                  : view === "today"
                    ? "All clear for today."
                    : view === "inbox"
                      ? "Inbox is empty."
                      : view === "upcoming"
                        ? "Nothing scheduled ahead."
                        : view === "done"
                          ? "No completed todos yet."
                          : "No open todos."}
              </div>
            ) : (
              visible.map((t) => (
                <TodoRow
                  key={t.id}
                  todo={t}
                  today={today}
                  compact={isCompact}
                  focused={focusedId === t.id}
                  expanded={expandedId === t.id}
                  allTagPaths={allTagPaths}
                  availableNotes={availableNotes}
                  selectedTag={selectedTag}
                  onFocus={() => setFocusedId(t.id)}
                  onToggleExpand={() => setExpandedId((cur) => (cur === t.id ? null : t.id))}
                  onCollapse={() => setExpandedId((cur) => (cur === t.id ? null : cur))}
                  onToggleComplete={() => void handleToggleComplete(t)}
                  onSaveEdit={(patch) => handleSaveEdit(t, patch)}
                  onTagsChange={(explicit) => handleTagsChange(t, explicit)}
                  onSchedule={(due) => void handleSchedule(t, due)}
                  onLinkNote={(noteId) => void handleLinkNote(t, noteId)}
                  onSelectTag={(tag) => setSelectedTag((cur) => (cur === tag ? null : tag))}
                  onDelete={() => handleDelete(t)}
                  onUploadAttachment={(file, filename) => handleUploadAttachment(t, file, filename)}
                  onDeleteAttachment={(attachmentId) => handleDeleteAttachment(t, attachmentId)}
                  onOpenDraft={onOpenDraft}
                  onSendToTerminal={
                    onSendToTerminal
                      ? () => {
                          onSendToTerminal(formatTodoForTerminal(t));
                          if (!effectiveDocked) onClose();
                        }
                      : undefined
                  }
                />
              ))
            )}
          </div>

          {/* Mobile Bottom Thumb-Zone Quick Add */}
          {isBottomSheet && view !== "done" && (
            <TodoQuickAdd
              allTagPaths={allTagPaths}
              defaultDueDate={defaultQuickDue}
              compact
              placement="bottom"
              focusNonce={combinedFocusNonce}
              onAdd={handleAdd}
            />
          )}
        </div>
      </div>

      {/* Narrow / mobile tags & filters overlay */}
      {sidebarOpen && !showDesktopSidebar && isCompact && (
        <Sheet title="Views & Tags" onClose={() => setSidebarOpen(false)} testId="todos-tag-sheet">
          {sidebarEl(() => setSidebarOpen(false))}
        </Sheet>
      )}
      {sidebarOpen && !showDesktopSidebar && !isCompact && (
        <Popover anchor={sidebarAnchor} onClose={() => setSidebarOpen(false)} width={240} testId="todos-tag-popover">
          {sidebarEl(() => setSidebarOpen(false))}
        </Popover>
      )}

      {/* Docked view dropdown */}
      {viewMenuOpen && effectiveDocked && (
        <Popover anchor={viewMenuAnchor} onClose={() => setViewMenuOpen(false)} width={220} testId="todos-dock-view-menu">
          {sidebarEl(() => setViewMenuOpen(false))}
        </Popover>
      )}
    </div>
  );

  if (effectiveDocked) {
    return panelContent;
  }

  return (
    <div
      data-testid="todos-drawer-backdrop"
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 90,
        background: "rgba(0, 0, 0, 0.48)",
        display: "flex",
        justifyContent: isBottomSheet ? "stretch" : "flex-end",
        alignItems: isBottomSheet ? "flex-end" : "stretch",
      }}
    >
      {panelContent}
    </div>
  );
}
