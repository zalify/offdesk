import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  Check,
  CheckSquare,
  Copy,
  Eye,
  FileText,
  Maximize2,
  Minimize2,
  PanelRight,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Send,
  Trash2,
  X,
} from "lucide-react";
import type { SpaceInfo } from "@offdesk/shared";
import { DraftArtifactPreview } from "./DraftArtifactPreview.web";
import { DatabasesPane } from "./draftdb/DatabasesPane.web";
import { useDraftDatabases } from "./draftdb/useDraftDatabases";
import { ShareControl } from "./draftdb/ShareControl.web";
import { HistoryButton, VersionBanner } from "./draftdb/VersionHistory.web";
import { DraftsBrowser } from "./drafts/DraftsBrowser.web";
import { EmbedTableButton } from "./drafts/EmbedTableButton.web";
import { LinkedTodosStrip } from "./drafts/LinkedTodosStrip.web";
import { TagEditor } from "./drafts/TagEditor.web";
import { useMobileSheetHeight } from "@/lib/useMobileSheetHeight";
import { hasStageableArtifact } from "@/lib/artifactStage";
import {
  buildTagTree,
  draftDisplayTitle,
  explicitTags,
  flattenTagPaths,
  type DraftSmartView,
} from "@/lib/draftTags";
import { showNotice } from "@/lib/workspaceToast";
import {
  applyDraftSyncEvent,
  sortDraftsByDefault,
  subscribeDraftSyncEvents,
} from "@/lib/draftEvents";
import { DEFAULT_SPACE_COLOR } from "@/lib/spaces";
import {
  appendDraft,
  createTodo,
  deleteDraft,
  listDrafts,
  updateDraft,
  upsertDraft,
  type DraftDatabase,
  type DraftInfo,
  type DraftVersion,
} from "@/lib/api";
import { colors, colorAlpha } from "@/lib/colors";
import { rem } from "@/lib/rem";

interface DraftsDrawerProps {
  open: boolean;
  isCompact: boolean;
  defaultProjectGroup?: string;
  activeTerminalLabel?: string | null;
  activeMachineId?: string | null;
  spaces?: SpaceInfo[];
  activeSpaceId?: string | null;
  /** Incrementing focuses the Quick Composer (e.g. from Cmd+Shift+D or Command Palette). */
  focusComposerNonce?: number;
  /** Opens a specific draft directly (e.g. from a Todo's Draft link badge). */
  openDraftRequest?: { id: string; nonce: number } | null;
  onClose: () => void;
  onSwitchToTodos?: () => void;
  onOpenStage?: (draft: DraftInfo) => void;
  onSendToTerminal?: (content: string) => void;
  onCountChange?: (activeCount: number) => void;
}

export function DraftsDrawer({
  open,
  isCompact,
  defaultProjectGroup = "~",
  activeTerminalLabel = null,
  activeMachineId = null,
  spaces = [],
  activeSpaceId = null,
  focusComposerNonce = 0,
  openDraftRequest = null,
  onClose,
  onSwitchToTodos,
  onOpenStage,
  onSendToTerminal,
  onCountChange,
}: DraftsDrawerProps) {
  const [drafts, setDrafts] = useState<DraftInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [smartView, setSmartView] = useState<DraftSmartView>("all");
  const [viewAllSpaces, setViewAllSpaces] = useState(false);
  const [includeUnscoped, setIncludeUnscoped] = useState(true);
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createTags, setCreateTags] = useState<string[]>([]);
  const [mode, setMode] = useState<"preview" | "edit">("preview");
  const [wide, setWide] = useState(false);
  const [section, setSection] = useState<"drafts" | "databases">("drafts");
  const [dbOpen, setDbOpen] = useState(false);
  const [dbOpenRequest, setDbOpenRequest] = useState<{ id: string; viewId?: string; nonce: number } | null>(null);
  const [customWidth, setCustomWidth] = useState<number | null>(() => {
    try {
      const raw = Number(localStorage.getItem("offdesk:drafts-drawer-width"));
      return Number.isFinite(raw) && raw >= 360 ? raw : null;
    } catch {
      return null;
    }
  });
  const [resizing, setResizing] = useState(false);
  const [resizeHover, setResizeHover] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth : 1024,
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  // Narrow phones use a bottom sheet; unfolded foldables (>= 680px) & desktop dock on the right.
  const isBottomSheet = isCompact && viewportWidth < 680;
  const sheet = useMobileSheetHeight({
    storageKey: "offdesk:notes-sheet-snap",
    open,
    onClose,
  });

  const startResize = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setResizing(true);
    const onMove = (ev: MouseEvent) => {
      const maxW = Math.max(420, Math.floor(window.innerWidth * 0.95));
      const next = Math.max(360, Math.min(maxW, Math.round(window.innerWidth - ev.clientX)));
      setCustomWidth(next);
    };
    const onUp = (ev: MouseEvent) => {
      setResizing(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      const maxW = Math.max(420, Math.floor(window.innerWidth * 0.95));
      const finalW = Math.max(360, Math.min(maxW, Math.round(window.innerWidth - ev.clientX)));
      try {
        localStorage.setItem("offdesk:drafts-drawer-width", String(finalW));
      } catch {
        // ignore storage quota errors
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }, []);

  const resetWidth = useCallback(() => {
    setCustomWidth(null);
    try {
      localStorage.removeItem("offdesk:drafts-drawer-width");
    } catch {
      // ignore
    }
  }, []);

  const [editTitle, setEditTitle] = useState("");
  const [editContent, setEditContent] = useState("");
  const [editProject, setEditProject] = useState(defaultProjectGroup);
  const [saving, setSaving] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDetailDelete, setConfirmDetailDelete] = useState(false);
  // An earlier version being viewed read-only in the preview.
  const [viewing, setViewing] = useState<DraftVersion | null>(null);

  useEffect(() => {
    setViewAllSpaces(false);
  }, [activeSpaceId]);

  const activeSpace = useMemo(
    () => (activeSpaceId ? spaces.find((s) => s.id === activeSpaceId) ?? null : null),
    [activeSpaceId, spaces],
  );
  const effectiveSpaceId = activeSpaceId && !viewAllSpaces ? activeSpaceId : null;

  useEffect(() => {
    setViewing(null);
    setConfirmDetailDelete(false);
  }, [selectedId]);

  // Focusing Quick Composer (e.g. Cmd+Shift+D) exits detail/databases view cleanly.
  useEffect(() => {
    if (focusComposerNonce > 0) {
      setSection("drafts");
      setCreating(false);
      setSelectedId(null);
      if (smartView === "archived") setSmartView("all");
    }
  }, [focusComposerNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // Deep-link from a Todo row's Draft badge.
  useEffect(() => {
    if (!openDraftRequest || !open) return;
    setSection("drafts");
    setCreating(false);
    const match = drafts.find((d) => d.id === openDraftRequest.id);
    if (match) {
      setSelectedId(match.id);
      setMode("preview");
      setEditTitle(match.title);
      setEditContent(match.content);
      setEditProject(match.project_group);
    } else {
      setSelectedId(openDraftRequest.id);
    }
  }, [openDraftRequest, open, drafts]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await listDrafts({
        includeArchived: true,
        spaceId: effectiveSpaceId,
        includeUnscoped: effectiveSpaceId ? includeUnscoped : undefined,
      });
      setDrafts(rows);
      onCountChange?.(rows.filter((d) => !d.archived).length);
    } catch {
      // Keep previous list if offline/transient.
    } finally {
      setLoading(false);
    }
  }, [onCountChange, effectiveSpaceId, includeUnscoped]);

  useEffect(() => {
    if (!open) return;
    void refresh();
  }, [open, refresh]);

  // Live WebSocket sync for draft_created / draft_updated / draft_deleted.
  const scopeRef = useRef({ spaceId: effectiveSpaceId, includeUnscoped });
  scopeRef.current = { spaceId: effectiveSpaceId, includeUnscoped };
  const openRef = useRef(open);
  openRef.current = open;
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const modeRef = useRef(mode);
  modeRef.current = mode;

  useEffect(() => {
    return subscribeDraftSyncEvents((ev) => {
      setDrafts((prev) => {
        const next = applyDraftSyncEvent(prev, ev, scopeRef.current);
        onCountChange?.(next.filter((d) => !d.archived).length);
        return next;
      });
      if (ev.type === "draft_deleted" && selectedIdRef.current === ev.draft_id) {
        setSelectedId(null);
      }
      if (
        ev.type === "draft_updated" &&
        selectedIdRef.current === ev.draft.id &&
        modeRef.current === "preview"
      ) {
        setEditTitle(ev.draft.title);
        setEditContent(ev.draft.content);
        setEditProject(ev.draft.project_group);
      }
      // If closed and drafts haven't been hydrated yet, refresh count accurately.
      if (!openRef.current) {
        void listDrafts({
          includeArchived: false,
          spaceId: activeSpaceId ?? null,
          includeUnscoped: activeSpaceId ? true : undefined,
        })
          .then((rows) => onCountChange?.(rows.length))
          .catch(() => undefined);
      }
    });
  }, [onCountChange, activeSpaceId]);

  // Background poll for badge count (safety net if WS reconnects).
  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const rows = await listDrafts({
          includeArchived: false,
          spaceId: activeSpaceId ?? null,
          includeUnscoped: activeSpaceId ? includeUnscoped : undefined,
        });
        if (active) onCountChange?.(rows.length);
      } catch {
        /* ignore */
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [onCountChange, activeSpaceId, includeUnscoped]);

  const dbs = useDraftDatabases(
    open,
    projectFilter !== "all" ? projectFilter : undefined,
    effectiveSpaceId,
  );
  const dbAvailable = dbs.available !== false;
  const inDatabases = section === "databases" && dbAvailable;

  const projects = useMemo(() => {
    const set = new Set<string>();
    for (const d of drafts) {
      if (d.project_group) set.add(d.project_group);
    }
    for (const d of dbs.databases) {
      if (d.project_group) set.add(d.project_group);
    }
    return Array.from(set).sort();
  }, [drafts, dbs.databases]);

  const selected = useMemo(
    () => drafts.find((d) => d.id === selectedId) ?? null,
    [drafts, selectedId],
  );

  const allTagPaths = useMemo(() => flattenTagPaths(buildTagTree(drafts)), [drafts]);

  const upsertLocalDraft = useCallback(
    (saved: DraftInfo) => {
      setDrafts((prev) => {
        const exists = prev.some((r) => r.id === saved.id);
        const next = sortDraftsByDefault(
          exists ? prev.map((r) => (r.id === saved.id ? saved : r)) : [saved, ...prev],
        );
        onCountChange?.(next.filter((d) => !d.archived).length);
        return next;
      });
    },
    [onCountChange],
  );

  const openEditorFor = (draft: DraftInfo) => {
    setCreating(false);
    setCreateTags([]);
    setSelectedId(draft.id);
    setMode("preview");
    setEditTitle(draft.title);
    setEditContent(draft.content);
    setEditProject(draft.project_group);
  };

  const startNewDraft = () => {
    setSelectedId(null);
    setCreating(true);
    setCreateTags(tagFilter ? [tagFilter] : []);
    setMode("edit");
    setEditTitle("");
    setEditContent("");
    setEditProject(projectFilter !== "all" ? projectFilter : defaultProjectGroup || "~");
  };

  const handleQuickCreate = async (payload: {
    title: string;
    content: string;
    pinned: boolean;
  }) => {
    const created = await upsertDraft({
      title: payload.title,
      content: payload.content,
      project_group: projectFilter !== "all" ? projectFilter : defaultProjectGroup || "~",
      space_id: effectiveSpaceId,
      pinned: payload.pinned,
      force_new: true,
    });
    upsertLocalDraft(created);
  };

  const canSaveDetail = !saving && (editTitle.trim().length > 0 || editContent.trim().length > 0);

  const handleSave = async () => {
    const title = editTitle.trim();
    const content = editContent;
    if (!title && !content.trim()) return;
    setSaving(true);
    try {
      if (creating || !selected) {
        const created = await upsertDraft({
          title,
          content,
          project_group: editProject.trim() || "~",
          space_id: effectiveSpaceId,
          force_new: true,
          tags: createTags.length > 0 ? createTags : undefined,
        });
        upsertLocalDraft(created);
        setCreating(false);
        setCreateTags([]);
        setSelectedId(created.id);
      } else {
        const updated = await updateDraft(selected.id, {
          title,
          content,
          project_group: editProject.trim() || "~",
        });
        upsertLocalDraft(updated);
      }
      await refresh();
    } finally {
      setSaving(false);
    }
  };

  const handleInlineEdit = async (draft: DraftInfo, patch: { title: string; content: string }) => {
    const updated = await updateDraft(draft.id, {
      title: patch.title,
      content: patch.content,
    });
    upsertLocalDraft(updated);
  };

  const handleAppend = async (draft: DraftInfo, content: string) => {
    const updated = await appendDraft(draft.id, { content });
    upsertLocalDraft(updated);
  };

  const handleEmbedTable = async (db: DraftDatabase) => {
    const fence = `\`\`\`database\n${db.id}\n\`\`\``;
    if (selected && !creating && mode === "preview") {
      const updated = await appendDraft(selected.id, { content: fence });
      upsertLocalDraft(updated);
      setEditContent(updated.content);
      return;
    }
    setEditContent((cur) => (cur.trim().length > 0 ? `${cur.trimEnd()}\n\n${fence}\n` : `${fence}\n`));
  };

  const handleTurnIntoTodo = async (draft: DraftInfo) => {
    const title = draftDisplayTitle(draft, 120);
    const notes = draft.title.trim() ? draft.content : "";
    const explicit = explicitTags(draft.tags ?? [], draft.inline_tags ?? []);
    try {
      const created = await createTodo({
        title,
        notes,
        draft_id: draft.id,
        project_group: draft.project_group || "~",
        space_id: draft.space_id ?? effectiveSpaceId,
        tags: explicit.length > 0 ? explicit : undefined,
      });
      showNotice(`Added todo "${created.title}"`, {
        action: onSwitchToTodos
          ? {
              label: "Open",
              run: () => onSwitchToTodos(),
            }
          : undefined,
        timeoutMs: 6000,
      });
    } catch (err) {
      showNotice(
        `Could not create todo: ${err instanceof Error ? err.message : String(err)}`,
        { tone: "error", timeoutMs: 4000 },
      );
    }
  };

  const handleCopy = async (draft: DraftInfo) => {
    try {
      await navigator.clipboard.writeText(draft.content);
      setCopiedId(draft.id);
      window.setTimeout(() => setCopiedId((cur) => (cur === draft.id ? null : cur)), 1600);
    } catch {
      /* ignore */
    }
  };

  const handleTogglePin = async (draft: DraftInfo) => {
    const updated = await updateDraft(draft.id, { pinned: !draft.pinned });
    upsertLocalDraft(updated);
  };

  const handleToggleArchive = async (draft: DraftInfo) => {
    const updated = await updateDraft(draft.id, { archived: !draft.archived });
    if (selectedId === draft.id) setSelectedId(null);
    upsertLocalDraft(updated);
  };

  // Optimistic: patch the row now, revert just that row's tags if the PATCH fails.
  const handleTagsChange = async (draft: DraftInfo, explicit: string[]) => {
    const inline = draft.inline_tags ?? [];
    const prevTags = draft.tags;
    const prevInline = draft.inline_tags;
    const patchRow = (tags: string[] | undefined, inlineTags: string[] | undefined) =>
      setDrafts((rows) => rows.map((r) => (r.id === draft.id ? { ...r, tags, inline_tags: inlineTags } : r)));
    patchRow([...explicit, ...inline.filter((t) => !explicit.some((e) => e.toLowerCase() === t.toLowerCase()))], inline);
    try {
      const updated = await updateDraft(draft.id, { tags: explicit });
      patchRow(updated.tags, updated.inline_tags);
    } catch (e) {
      patchRow(prevTags, prevInline);
      throw e;
    }
  };

  const handleDelete = async (draft: DraftInfo) => {
    await deleteDraft(draft.id);
    if (selectedId === draft.id) setSelectedId(null);
    setConfirmDetailDelete(false);
    setDrafts((prev) => {
      const next = prev.filter((r) => r.id !== draft.id);
      onCountChange?.(next.filter((d) => !d.archived).length);
      return next;
    });
  };

  if (!open) return null;

  const inDetail = !inDatabases && (creating || selected !== null);

  return (
    <div
      data-testid="drafts-drawer-backdrop"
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
      <div
        data-testid="drafts-drawer"
        data-sheet-snap={isBottomSheet ? sheet.snap : undefined}
        onClick={(e) => e.stopPropagation()}
        style={{
          position: "relative",
          width: isBottomSheet
            ? "100%"
            : isCompact
              ? "min(440px, 52vw)"
              : customWidth !== null
                ? `min(${customWidth}px, 95vw)`
                : wide || (inDatabases && dbOpen)
                  ? "min(960px, 94vw)"
                  : "min(700px, 92vw)",
          height: isBottomSheet ? `${sheet.heightPct}dvh` : "100%",
          maxHeight: isBottomSheet ? "100dvh" : undefined,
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
            data-testid="drafts-sheet-handle"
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
        {/* Left-edge drag handle to resize drawer width */}
        {!isCompact && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize notes drawer"
            title="Drag to resize width · Double-click to reset"
            onMouseDown={startResize}
            onDoubleClick={resetWidth}
            onMouseEnter={() => setResizeHover(true)}
            onMouseLeave={() => setResizeHover(false)}
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              bottom: 0,
              width: 8,
              cursor: "col-resize",
              zIndex: 12,
              display: "flex",
              alignItems: "center",
              justifyContent: "flex-start",
            }}
          >
            <div
              style={{
                width: resizing || resizeHover ? 3 : 0,
                height: "100%",
                background: resizing ? colors.accent : colorAlpha.accentLine,
                transition: "width 120ms ease, background 120ms ease",
              }}
            />
          </div>
        )}
        {/* Header */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: isBottomSheet ? "4px 14px 10px" : "12px 14px",
            borderBottom: `1px solid ${colors.lineSoft}`,
            flexShrink: 0,
          }}
        >
          <FileText size={16} color={colors.accent} />
          <span style={{ fontWeight: 600, fontSize: rem(14), flex: 1 }}>
            Notes · 笔记
          </span>
          {isCompact && onSwitchToTodos && (
            <button
              type="button"
              data-testid="mobile-switch-to-todos"
              onClick={onSwitchToTodos}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "4px 9px",
                borderRadius: 999,
                border: `1px solid ${colors.line}`,
                background: colors.bg2,
                color: colors.fg1,
                fontFamily: "var(--font-display)",
                fontSize: rem(11),
                cursor: "pointer",
              }}
            >
              <CheckSquare size={12} />
              Todos
            </button>
          )}
          {!isCompact && (
            <button
              type="button"
              aria-label={wide ? "Narrow panel" : "Expand panel"}
              title={wide ? "Narrow panel" : "Expand panel for tables & diagrams"}
              onClick={() => {
                resetWidth();
                setWide((w) => !w);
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
              }}
            >
              {wide ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
          )}
          {!inDatabases && (
            <button
              type="button"
              data-testid="drafts-new-btn"
              title="New long-form document"
              onClick={startNewDraft}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "5px 10px",
                borderRadius: 6,
                border: `1px solid ${colorAlpha.accentLine}`,
                background: colorAlpha.accentSoft,
                color: colors.accent,
                fontSize: rem(12),
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              <Plus size={13} />
              New
            </button>
          )}
          {isBottomSheet && (
            <button
              type="button"
              data-testid="drafts-sheet-expand"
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
              }}
            >
              {sheet.isFull ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
          )}
          <button
            type="button"
            aria-label="Close notes"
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

        {/* Filter bar */}
        {!inDetail && !(inDatabases && dbOpen) && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              padding: "8px 14px",
              borderBottom: `1px solid ${colors.lineSoft}`,
              overflowX: "auto",
              flexShrink: 0,
            }}
          >
            {inDatabases && (
              <button
                type="button"
                data-testid="drafts-mode-drafts"
                onClick={() => setSection("drafts")}
                style={{
                  padding: "3px 9px",
                  borderRadius: 6,
                  border: `1px solid ${colors.line}`,
                  background: colors.bg2,
                  color: colors.fg1,
                  fontSize: rem(11.5),
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                }}
              >
                ← Notes
              </button>
            )}
            {activeSpace && (
              <>
                <button
                  type="button"
                  data-testid="drafts-space-toggle"
                  onClick={() => setViewAllSpaces((cur) => !cur)}
                  title={
                    viewAllSpaces
                      ? `Showing all spaces · Click to filter to ${activeSpace.name}`
                      : `Filtered to ${activeSpace.name} · Click to view all spaces`
                  }
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 5,
                    padding: "3px 9px",
                    borderRadius: 999,
                    border: `1px solid ${!viewAllSpaces ? colors.accent : colors.line}`,
                    background: !viewAllSpaces ? colorAlpha.accentSoft : "transparent",
                    color: !viewAllSpaces ? colors.fg0 : colors.fg2,
                    fontSize: rem(11.5),
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                    flexShrink: 0,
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
                      }}
                    />
                  )}
                  <span>
                    {viewAllSpaces
                      ? "All Spaces"
                      : `${activeSpace.icon ? `${activeSpace.icon} ` : ""}${activeSpace.name}`}
                  </span>
                </button>
                {!viewAllSpaces && !inDatabases && (
                  <button
                    type="button"
                    data-testid="drafts-include-unscoped-toggle"
                    onClick={() => setIncludeUnscoped((cur) => !cur)}
                    title={
                      includeUnscoped
                        ? "Including unscoped CLI memos · Click to show only this space"
                        : "Showing only this space · Click to also show unscoped CLI memos"
                    }
                    style={{
                      padding: "3px 9px",
                      borderRadius: 999,
                      border: `1px solid ${includeUnscoped ? colorAlpha.accentLine : colors.line}`,
                      background: includeUnscoped ? colorAlpha.accentSoft : "transparent",
                      color: includeUnscoped ? colors.accent : colors.fg2,
                      fontSize: rem(11),
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                    }}
                  >
                    {includeUnscoped ? "+ CLI unscoped" : "Space only"}
                  </button>
                )}
              </>
            )}
            {!inDatabases && (
              <>
                <button
                  type="button"
                  onClick={() => setSmartView("all")}
                  style={{
                    padding: "3px 9px",
                    borderRadius: 999,
                    border: `1px solid ${smartView !== "archived" ? colors.accent : colors.line}`,
                    background: smartView !== "archived" ? colorAlpha.accentSoft : "transparent",
                    color: smartView !== "archived" ? colors.accent : colors.fg2,
                    fontSize: rem(11.5),
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                  }}
                >
                  Active
                </button>
                <button
                  type="button"
                  onClick={() => setSmartView("archived")}
                  style={{
                    padding: "3px 9px",
                    borderRadius: 999,
                    border: `1px solid ${smartView === "archived" ? colors.accent : colors.line}`,
                    background: smartView === "archived" ? colorAlpha.accentSoft : "transparent",
                    color: smartView === "archived" ? colors.accent : colors.fg2,
                    fontSize: rem(11.5),
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                  }}
                >
                  Archived
                </button>
              </>
            )}
            {/* In drafts mode projects live in the sidebar; databases still filter by project here. */}
            {inDatabases && projects.length > 0 && (
              <button
                type="button"
                onClick={() => setProjectFilter("all")}
                style={{
                  padding: "3px 9px",
                  borderRadius: 999,
                  border: `1px solid ${projectFilter === "all" ? colors.fg1 : colors.lineSoft}`,
                  background: projectFilter === "all" ? colors.bg2 : "transparent",
                  color: projectFilter === "all" ? colors.fg0 : colors.fg2,
                  fontSize: rem(11.5),
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                All
              </button>
            )}
            {inDatabases &&
              projects.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setProjectFilter((cur) => (cur === p ? "all" : p))}
                  style={{
                    padding: "3px 9px",
                    borderRadius: 999,
                    border: `1px solid ${projectFilter === p ? colors.fg1 : colors.lineSoft}`,
                    background: projectFilter === p ? colors.bg2 : "transparent",
                    color: projectFilter === p ? colors.fg0 : colors.fg2,
                    fontSize: rem(11.5),
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                  }}
                >
                  {p}
                </button>
              ))}
          </div>
        )}

        {/* Body: Databases, or Drafts Browser (kept mounted to preserve search/scroll) + Detail view */}
        {inDatabases ? (
          <DatabasesPane
            databases={dbs.databases}
            loading={dbs.loading}
            error={dbs.error}
            defaultProject={projectFilter !== "all" ? projectFilter : defaultProjectGroup || "~"}
            defaultSpaceId={effectiveSpaceId}
            compact={isCompact}
            onRefresh={dbs.refresh}
            openRequest={dbOpenRequest}
            onOpenChange={setDbOpen}
          />
        ) : (
          <>
            <div
              style={{
                display: inDetail ? "none" : "flex",
                flex: 1,
                minHeight: 0,
                minWidth: 0,
              }}
            >
              <DraftsBrowser
                drafts={drafts}
                loading={loading}
                smartView={smartView}
                compact={isCompact}
                activeMachineId={activeMachineId}
                dbAvailable={dbAvailable}
                dbCount={dbs.databases.length}
                project={projectFilter === "all" ? null : projectFilter}
                tag={tagFilter}
                selectedDate={selectedDate}
                composerFocusNonce={focusComposerNonce}
                onOpenTables={() => setSection("databases")}
                onSmartViewChange={setSmartView}
                onProjectChange={(p) => setProjectFilter(p ?? "all")}
                onTagChange={setTagFilter}
                onDateChange={setSelectedDate}
                copiedId={copiedId}
                onQuickCreate={handleQuickCreate}
                onOpen={openEditorFor}
                onCopy={(d) => void handleCopy(d)}
                onPin={(d) => void handleTogglePin(d)}
                onArchive={(d) => void handleToggleArchive(d)}
                onDelete={handleDelete}
                onInlineEdit={handleInlineEdit}
                onAppend={handleAppend}
                onShareCreated={() => void refresh()}
                onTurnIntoTodo={(d) => void handleTurnIntoTodo(d)}
                onOpenStage={
                  onOpenStage
                    ? (d) => {
                        onOpenStage(d);
                        onClose();
                      }
                    : undefined
                }
                onSend={
                  onSendToTerminal
                    ? (d) => {
                        onSendToTerminal(d.content);
                        onClose();
                      }
                    : undefined
                }
              />
            </div>

            {inDetail && (
              <div
                style={{
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  padding: "12px 16px 14px",
                  gap: 10,
                  overflow: "hidden",
                }}
              >
                {/* Calm single-row detail header: ghost ← Back + subtle project + pill Preview/Edit + ghost action icons */}
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    onClick={() => {
                      setCreating(false);
                      setSelectedId(null);
                    }}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      height: 28,
                      padding: "0 8px",
                      borderRadius: 6,
                      border: "none",
                      background: "transparent",
                      color: colors.fg1,
                      fontSize: rem(12.5),
                      fontWeight: 500,
                      cursor: "pointer",
                    }}
                  >
                    ← Back
                  </button>
                  <input
                    value={editProject}
                    onChange={(e) => setEditProject(e.target.value)}
                    placeholder="project"
                    aria-label="Project group"
                    style={{
                      width: 96,
                      height: 26,
                      padding: "0 8px",
                      borderRadius: 6,
                      border: "none",
                      background: "rgb(var(--color-fg-0) / 0.045)",
                      color: colors.fg2,
                      fontFamily: "var(--font-mono)",
                      fontSize: rem(11.5),
                      outline: "none",
                    }}
                  />
                  <div style={{ flex: 1 }} />
                  {selected && (
                    <div
                      style={{
                        display: "inline-flex",
                        padding: 2,
                        borderRadius: 7,
                        background: "rgb(var(--color-fg-0) / 0.055)",
                      }}
                    >
                      <button
                        type="button"
                        data-testid="draft-mode-preview"
                        onClick={() => setMode("preview")}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          height: 24,
                          padding: "0 8px",
                          border: "none",
                          borderRadius: 5,
                          background: mode === "preview" ? colors.bg2 : "transparent",
                          boxShadow: mode === "preview" ? "0 1px 2px rgb(0 0 0 / 0.06)" : "none",
                          color: mode === "preview" ? colors.fg0 : colors.fg2,
                          fontSize: rem(11.5),
                          fontWeight: mode === "preview" ? 600 : 500,
                          cursor: "pointer",
                        }}
                      >
                        <Eye size={12} />
                        Preview
                      </button>
                      <button
                        type="button"
                        data-testid="draft-mode-edit"
                        onClick={() => setMode("edit")}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          height: 24,
                          padding: "0 8px",
                          border: "none",
                          borderRadius: 5,
                          background: mode === "edit" ? colors.bg2 : "transparent",
                          boxShadow: mode === "edit" ? "0 1px 2px rgb(0 0 0 / 0.06)" : "none",
                          color: mode === "edit" ? colors.fg0 : colors.fg2,
                          fontSize: rem(11.5),
                          fontWeight: mode === "edit" ? 600 : 500,
                          cursor: "pointer",
                        }}
                      >
                        <Pencil size={12} />
                        Edit
                      </button>
                    </div>
                  )}
                  <div style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
                    {dbAvailable && (
                      <EmbedTableButton
                        databases={dbs.databases}
                        defaultProject={editProject.trim() || defaultProjectGroup || "~"}
                        defaultSpaceId={effectiveSpaceId}
                        compact={isCompact}
                        iconOnly
                        onDatabaseCreated={() => dbs.refresh()}
                        onEmbed={handleEmbedTable}
                      />
                    )}
                    {selected && (
                      <>
                        {onOpenStage && (
                          <button
                            type="button"
                            data-testid="note-open-stage-btn"
                            title="Open in Artifact Stage"
                            aria-label="Open in Artifact Stage"
                            onClick={() => {
                              onOpenStage({
                                ...selected,
                                title: editTitle,
                                content: editContent,
                                project_group: editProject.trim() || selected.project_group,
                              });
                              onClose();
                            }}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              gap: 4,
                              height: 28,
                              padding: hasStageableArtifact(editContent) ? "0 8px" : "0 6px",
                              borderRadius: 6,
                              border: "none",
                              background: hasStageableArtifact(editContent)
                                ? colorAlpha.accentSoft
                                : "transparent",
                              color: hasStageableArtifact(editContent)
                                ? colors.accent
                                : colors.fg2,
                              fontSize: rem(11.5),
                              fontWeight: 500,
                              cursor: "pointer",
                            }}
                          >
                            <PanelRight size={13} />
                            {hasStageableArtifact(editContent) ? "Stage" : null}
                          </button>
                        )}
                        <button
                          type="button"
                          data-testid="draft-detail-to-todo"
                          title="Turn into Todo"
                          aria-label="Turn into Todo"
                          onClick={() => void handleTurnIntoTodo(selected)}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            width: 28,
                            height: 28,
                            borderRadius: 6,
                            border: "none",
                            background: "transparent",
                            color: colors.fg2,
                            cursor: "pointer",
                          }}
                        >
                          <CheckSquare size={14} />
                        </button>
                        <ShareControl
                          kind="draft"
                          targetId={selected.id}
                          compact={isCompact}
                          iconOnly
                          onCreated={() => void refresh()}
                        />
                        <HistoryButton
                          draftId={selected.id}
                          currentTitle={selected.title}
                          compact={isCompact}
                          iconOnly
                          refreshKey={selected.updated_at}
                          onView={setViewing}
                        />
                        <button
                          type="button"
                          title={copiedId === selected.id ? "Copied" : "Copy content"}
                          aria-label="Copy content"
                          onClick={() => void handleCopy(selected)}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            width: 28,
                            height: 28,
                            borderRadius: 6,
                            border: "none",
                            background: "transparent",
                            color: copiedId === selected.id ? colors.ok : colors.fg2,
                            cursor: "pointer",
                          }}
                        >
                          {copiedId === selected.id ? <Check size={14} /> : <Copy size={14} />}
                        </button>
                        {onSendToTerminal && (
                          <button
                            type="button"
                            title={
                              activeTerminalLabel
                                ? `Send to ${activeTerminalLabel}`
                                : "Send to active terminal"
                            }
                            aria-label="Send to active terminal"
                            onClick={() => {
                              onSendToTerminal(editContent);
                              onClose();
                            }}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              width: 28,
                              height: 28,
                              borderRadius: 6,
                              border: "none",
                              background: "transparent",
                              color: colors.accent,
                              cursor: "pointer",
                            }}
                          >
                            <Send size={14} />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {creating ? (
                  <TagEditor
                    tags={createTags}
                    inlineTags={[]}
                    allPaths={allTagPaths}
                    compact={isCompact}
                    onChange={async (explicit) => {
                      setCreateTags(explicit);
                    }}
                  />
                ) : (
                  selected &&
                  Array.isArray(selected.tags) && (
                    <TagEditor
                      tags={selected.tags}
                      inlineTags={selected.inline_tags ?? []}
                      allPaths={allTagPaths}
                      compact={isCompact}
                      onChange={(explicit) => handleTagsChange(selected, explicit)}
                    />
                  )
                )}

                {selected && viewing && !creating && (
                  <VersionBanner
                    draftId={selected.id}
                    version={viewing}
                    currentTitle={selected.title}
                    compact={isCompact}
                    onBack={() => setViewing(null)}
                    onRestored={(d) => {
                      setViewing(null);
                      openEditorFor(d);
                      void refresh();
                    }}
                  />
                )}

                {(mode === "preview" || viewing) && !creating ? (
                  <div
                    data-testid="draft-artifact-preview"
                    style={{
                      flex: 1,
                      overflowY: "auto",
                      padding: "16px 18px",
                      borderRadius: 10,
                      border: `1px solid ${colors.lineSoft}`,
                      background: colors.bg2,
                      boxShadow: "0 1px 4px rgb(0 0 0 / 0.04)",
                    }}
                  >
                    {(viewing ? viewing.title : editTitle).trim() && (
                      <div
                        style={{
                          fontSize: rem(17),
                          fontWeight: 700,
                          color: colors.fg0,
                          marginBottom: 12,
                          paddingBottom: 8,
                          borderBottom: `1px solid ${colors.lineSoft}`,
                        }}
                      >
                        {viewing
                          ? viewing.title
                          : draftDisplayTitle({ title: editTitle, content: editContent })}
                      </div>
                    )}
                    <DraftArtifactPreview
                      content={viewing ? viewing.content : editContent}
                      projectGroup={editProject.trim() || undefined}
                      sourceMachineId={selected?.source_machine_id}
                      activeMachineId={activeMachineId}
                      compact={isCompact}
                      onOpenStage={
                        selected && onOpenStage
                          ? () => {
                              onOpenStage({
                                ...selected,
                                title: editTitle,
                                content: editContent,
                                project_group: editProject.trim() || selected.project_group,
                              });
                              onClose();
                            }
                          : undefined
                      }
                      onSelectTag={(t) => {
                        setSelectedId(null);
                        setCreating(false);
                        setTagFilter(t);
                      }}
                      onOpenDatabase={(id, viewId) => {
                        setDbOpenRequest({ id, viewId, nonce: Date.now() });
                        setSection("databases");
                      }}
                    />
                  </div>
                ) : (
                  /* Clean unified borderless document canvas (no stacked heavy boxes) */
                  <div
                    style={{
                      flex: 1,
                      minHeight: 0,
                      display: "flex",
                      flexDirection: "column",
                      padding: "14px 18px",
                      borderRadius: 10,
                      border: `1px solid ${colors.lineSoft}`,
                      background: colors.bg2,
                      boxShadow: "0 1px 4px rgb(0 0 0 / 0.04)",
                    }}
                  >
                    <input
                      data-testid="draft-title-input"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      placeholder="Untitled note"
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                          e.preventDefault();
                          void handleSave();
                        }
                      }}
                      style={{
                        width: "100%",
                        padding: "2px 0 10px",
                        border: "none",
                        borderBottom: `1px solid ${colors.lineSoft}`,
                        outline: "none",
                        background: "transparent",
                        color: colors.fg0,
                        fontFamily: "var(--font-sans)",
                        fontSize: rem(18),
                        fontWeight: 700,
                        boxSizing: "border-box",
                      }}
                    />

                    <textarea
                      data-testid="draft-content-input"
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                          e.preventDefault();
                          void handleSave();
                        }
                      }}
                      placeholder="Write Markdown, #tag/subtag, GFM tables, ```mermaid diagrams, or ```svg / ```html artifacts…"
                      style={{
                        flex: 1,
                        resize: "none",
                        padding: "12px 0 4px",
                        border: "none",
                        outline: "none",
                        background: "transparent",
                        color: colors.fg0,
                        fontFamily: "var(--font-mono)",
                        fontSize: rem(13),
                        lineHeight: 1.6,
                        boxSizing: "border-box",
                      }}
                    />
                  </div>
                )}

                {selected && !creating && (
                  <LinkedTodosStrip
                    noteId={selected.id}
                    projectGroup={selected.project_group}
                    spaceId={selected.space_id ?? effectiveSpaceId}
                    compact={isCompact}
                    onOpenTodos={onSwitchToTodos}
                  />
                )}

                {/* Quiet borderless footer bar */}
                <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  {selected && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleTogglePin(selected)}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          height: 28,
                          padding: "0 8px",
                          borderRadius: 6,
                          border: "none",
                          background: selected.pinned ? colorAlpha.accentSoft : "transparent",
                          color: selected.pinned ? colors.accent : colors.fg2,
                          fontSize: rem(12),
                          cursor: "pointer",
                        }}
                      >
                        <Pin size={13} />
                        {selected.pinned ? "Pinned" : "Pin"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleArchive(selected)}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          height: 28,
                          padding: "0 8px",
                          borderRadius: 6,
                          border: "none",
                          background: "transparent",
                          color: colors.fg2,
                          fontSize: rem(12),
                          cursor: "pointer",
                        }}
                      >
                        {selected.archived ? <RotateCcw size={13} /> : <Archive size={13} />}
                        {selected.archived ? "Restore" : "Archive"}
                      </button>
                      {confirmDetailDelete ? (
                        <>
                          <button
                            type="button"
                            data-testid="draft-detail-delete-confirm"
                            onClick={() => void handleDelete(selected)}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 4,
                              height: 28,
                              padding: "0 9px",
                              borderRadius: 6,
                              border: "none",
                              background: colorAlpha.dangerSoft,
                              color: colors.err,
                              fontSize: rem(12),
                              fontWeight: 600,
                              cursor: "pointer",
                            }}
                          >
                            Confirm delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDetailDelete(false)}
                            style={{
                              height: 28,
                              padding: "0 8px",
                              borderRadius: 6,
                              border: "none",
                              background: "transparent",
                              color: colors.fg2,
                              fontSize: rem(12),
                              cursor: "pointer",
                            }}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          data-testid="draft-detail-delete"
                          aria-label="Delete draft"
                          title="Delete note"
                          onClick={() => setConfirmDetailDelete(true)}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            width: 28,
                            height: 28,
                            borderRadius: 6,
                            border: "none",
                            background: "transparent",
                            color: colors.fg2,
                            cursor: "pointer",
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </>
                  )}
                  <div style={{ flex: 1 }} />
                  <button
                    type="button"
                    data-testid="draft-save-btn"
                    disabled={!canSaveDetail}
                    onClick={() => void handleSave()}
                    style={{
                      height: 30,
                      padding: "0 14px",
                      borderRadius: 7,
                      border: "none",
                      background: canSaveDetail ? colors.accent : "rgb(var(--color-fg-0) / 0.06)",
                      color: canSaveDetail ? colors.onAccent : colors.fg2,
                      fontWeight: 600,
                      fontSize: rem(12.5),
                      cursor: canSaveDetail ? "pointer" : "default",
                      opacity: canSaveDetail ? 1 : 0.6,
                      transition: "background 120ms ease, color 120ms ease",
                    }}
                  >
                    {saving ? "Saving…" : "Save"}
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
