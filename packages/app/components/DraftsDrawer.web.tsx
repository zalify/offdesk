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
  MoreHorizontal,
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
import { DrawerResizeHandle, useDrawerWidth } from "./DrawerResizeHandle.web";
import { DatabasesPane } from "./draftdb/DatabasesPane.web";
import { useDraftDatabases } from "./draftdb/useDraftDatabases";
import { ShareControl } from "./draftdb/ShareControl.web";
import { Sheet, smallBtn } from "./draftdb/ui.web";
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
  stripDuplicateLeadingH1,
  type DraftSmartView,
} from "@/lib/draftTags";
import { useReloadBlocker } from "@/lib/reloadGuard";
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
  const panelRef = useRef<HTMLDivElement>(null);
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
  const {
    customWidth,
    resizing,
    resetWidth,
    handleProps: resizeHandleProps,
  } = useDrawerWidth({
    storageKey: "offdesk:drafts-drawer-width",
    panelRef,
    minWidth: 320,
    maxFraction: 0.96,
  });

  const [editTitle, setEditTitle] = useState("");
  const [editContent, setEditContent] = useState("");
  const [editProject, setEditProject] = useState(defaultProjectGroup);
  const [saving, setSaving] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDetailDelete, setConfirmDetailDelete] = useState(false);
  // An earlier version being viewed read-only in the preview.
  const [viewing, setViewing] = useState<DraftVersion | null>(null);
  // Mobile ··· overflow action sheet in detail view.
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);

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
    setMobileMoreOpen(false);
  }, [selectedId, open]);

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

  const hasUnsavedDetail =
    open &&
    ((creating && (editTitle.trim().length > 0 || editContent.trim().length > 0)) ||
      (mode === "edit" &&
        selected !== null &&
        (editTitle !== selected.title ||
          editContent !== selected.content ||
          editProject !== selected.project_group)));
  useReloadBlocker("draft-detail-edit", hasUnsavedDetail);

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
  const mobileDetail = isCompact && inDetail;
  const isPreviewBody = (mode === "preview" || Boolean(viewing)) && !creating;
  const mobilePreview = mobileDetail && isPreviewBody;
  const shownPreviewTitle = viewing
    ? viewing.title
    : editTitle.trim()
      ? draftDisplayTitle({ title: editTitle, content: editContent })
      : "";
  const shownPreviewRaw = viewing ? viewing.content : editContent;
  const shownPreviewContent = shownPreviewTitle.trim()
    ? stripDuplicateLeadingH1(shownPreviewTitle, shownPreviewRaw)
    : shownPreviewRaw;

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
        ref={panelRef}
        data-testid="drafts-drawer"
        data-sheet-snap={isBottomSheet ? sheet.snap : undefined}
        onClick={(e) => e.stopPropagation()}
        style={{
          position: "relative",
          width: isBottomSheet
            ? "100%"
            : customWidth !== null
              ? `min(${customWidth}px, 96vw)`
              : isCompact
                ? "min(440px, 52vw)"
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
        {/* Left-edge touch + mouse drag handle to resize drawer width (desktop + foldable/tablet) */}
        {!isBottomSheet && (
          <DrawerResizeHandle
            testId="drafts-drawer-resize-handle"
            ariaLabel="Resize notes drawer"
            resizing={resizing}
            handleProps={resizeHandleProps}
          />
        )}
        {/* List-level Header (hidden in mobile detail view so mobile reader gets ONE single 44px bar) */}
        {!mobileDetail && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: isBottomSheet ? "4px 14px 8px" : "12px 14px",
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
        )}

        {/* Filter bar */}
        {!inDetail && !(inDatabases && dbOpen) && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              padding: isCompact ? "5px 12px" : "8px 14px",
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

            {inDetail && mobileDetail && (
              <div
                style={{
                  flex: 1,
                  minHeight: 0,
                  display: "flex",
                  flexDirection: "column",
                  overflow: "hidden",
                }}
              >
                {/* Single-row 44px mobile detail bar directly under the drag handle */}
                <div
                  data-testid="drafts-mobile-detail-header"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 4,
                    padding: isBottomSheet ? "2px 10px 6px" : "6px 10px",
                    minHeight: 42,
                    borderBottom: `1px solid ${colors.lineSoft}`,
                    flexShrink: 0,
                  }}
                >
                  <button
                    type="button"
                    data-testid="drafts-detail-back"
                    aria-label="Back to notes"
                    onClick={() => {
                      setCreating(false);
                      setSelectedId(null);
                      setMobileMoreOpen(false);
                    }}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      height: 32,
                      padding: "0 8px",
                      borderRadius: 6,
                      border: "none",
                      background: "transparent",
                      color: colors.fg1,
                      fontSize: rem(13.5),
                      fontWeight: 500,
                      cursor: "pointer",
                    }}
                  >
                    ←
                  </button>
                  <div style={{ flex: 1 }} />
                  {mobilePreview ? (
                    <>
                      {selected && (
                        <button
                          type="button"
                          data-testid="draft-mode-edit"
                          aria-label="Edit note"
                          onClick={() => {
                            setViewing(null);
                            setMode("edit");
                          }}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                            height: 28,
                            padding: "0 10px",
                            borderRadius: 999,
                            border: "none",
                            background: "rgb(var(--color-fg-0) / 0.07)",
                            color: colors.fg0,
                            fontSize: rem(12),
                            fontWeight: 500,
                            cursor: "pointer",
                          }}
                        >
                          <Pencil size={12} />
                          Edit
                        </button>
                      )}
                      {selected && (
                        <ShareControl
                          kind="draft"
                          targetId={selected.id}
                          compact
                          iconOnly
                          onCreated={() => void refresh()}
                        />
                      )}
                      {selected && (
                        <button
                          type="button"
                          data-testid="drafts-mobile-more"
                          aria-label="More actions"
                          title="More actions"
                          onClick={() => setMobileMoreOpen(true)}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            width: 30,
                            height: 30,
                            borderRadius: 6,
                            border: "none",
                            background: "transparent",
                            color: colors.fg2,
                            cursor: "pointer",
                          }}
                        >
                          <MoreHorizontal size={16} />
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
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            width: 30,
                            height: 30,
                            borderRadius: 6,
                            border: "none",
                            background: "transparent",
                            color: colors.fg2,
                            cursor: "pointer",
                          }}
                        >
                          {sheet.isFull ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      {selected && (
                        <button
                          type="button"
                          data-testid="draft-mode-preview"
                          aria-label="Preview note"
                          onClick={() => setMode("preview")}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                            height: 28,
                            padding: "0 10px",
                            borderRadius: 999,
                            border: "none",
                            background: "rgb(var(--color-fg-0) / 0.07)",
                            color: colors.fg0,
                            fontSize: rem(12),
                            fontWeight: 500,
                            cursor: "pointer",
                          }}
                        >
                          <Eye size={12} />
                          Preview
                        </button>
                      )}
                      {dbAvailable && (
                        <EmbedTableButton
                          databases={dbs.databases}
                          defaultProject={editProject.trim() || defaultProjectGroup || "~"}
                          defaultSpaceId={effectiveSpaceId}
                          compact
                          iconOnly
                          onDatabaseCreated={() => dbs.refresh()}
                          onEmbed={handleEmbedTable}
                        />
                      )}
                      <button
                        type="button"
                        data-testid="draft-save-btn"
                        disabled={!canSaveDetail}
                        onClick={() => void handleSave()}
                        style={{
                          height: 28,
                          padding: "0 12px",
                          borderRadius: 999,
                          border: "none",
                          background: canSaveDetail ? colors.accent : "rgb(var(--color-fg-0) / 0.06)",
                          color: canSaveDetail ? colors.onAccent : colors.fg2,
                          fontWeight: 600,
                          fontSize: rem(12),
                          cursor: canSaveDetail ? "pointer" : "default",
                          opacity: canSaveDetail ? 1 : 0.6,
                        }}
                      >
                        {saving ? "Saving…" : "Save"}
                      </button>
                      {selected && (
                        <button
                          type="button"
                          data-testid="drafts-mobile-more"
                          aria-label="More actions"
                          title="More actions"
                          onClick={() => setMobileMoreOpen(true)}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            width: 30,
                            height: 30,
                            borderRadius: 6,
                            border: "none",
                            background: "transparent",
                            color: colors.fg2,
                            cursor: "pointer",
                          }}
                        >
                          <MoreHorizontal size={16} />
                        </button>
                      )}
                    </>
                  )}
                  <button
                    type="button"
                    aria-label="Close notes"
                    onClick={onClose}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: 30,
                      height: 30,
                      borderRadius: 6,
                      border: "none",
                      background: "transparent",
                      color: colors.fg2,
                      cursor: "pointer",
                    }}
                  >
                    <X size={16} />
                  </button>
                </div>

                {selected && viewing && !creating && (
                  <div style={{ padding: "8px 14px 0", flexShrink: 0 }}>
                    <VersionBanner
                      draftId={selected.id}
                      version={viewing}
                      currentTitle={selected.title}
                      compact
                      onBack={() => setViewing(null)}
                      onRestored={(d) => {
                        setViewing(null);
                        openEditorFor(d);
                        void refresh();
                      }}
                    />
                  </div>
                )}

                {mobilePreview ? (
                  /* Full-bleed calm mobile reading body (~90% of sheet height) */
                  <div
                    data-testid="draft-artifact-preview"
                    style={{
                      flex: 1,
                      minHeight: 0,
                      overflowY: "auto",
                      padding: "12px 18px 32px",
                      WebkitOverflowScrolling: "touch",
                    }}
                  >
                    {shownPreviewTitle.trim() && (
                      <div
                        data-testid="draft-preview-title"
                        style={{
                          fontSize: rem(20),
                          fontWeight: 700,
                          lineHeight: 1.32,
                          letterSpacing: "-0.015em",
                          color: colors.fg0,
                          marginBottom: 8,
                          wordBreak: "break-word",
                        }}
                      >
                        {shownPreviewTitle}
                      </div>
                    )}
                    {selected &&
                      ((editProject.trim() && editProject.trim() !== "~") ||
                        (selected.tags && selected.tags.length > 0)) && (
                        <div
                          data-testid="draft-preview-meta"
                          style={{
                            display: "flex",
                            alignItems: "center",
                            flexWrap: "wrap",
                            gap: 6,
                            marginBottom: 14,
                            paddingBottom: 10,
                            borderBottom: `1px solid ${colors.lineSoft}`,
                          }}
                        >
                          {editProject.trim() && editProject.trim() !== "~" && (
                            <span
                              style={{
                                fontFamily: "var(--font-mono)",
                                fontSize: rem(11),
                                color: colors.fg2,
                              }}
                            >
                              {editProject.trim()}
                            </span>
                          )}
                          {editProject.trim() &&
                            editProject.trim() !== "~" &&
                            selected.tags &&
                            selected.tags.length > 0 && (
                              <span style={{ color: colors.fg3, fontSize: rem(11) }}>·</span>
                            )}
                          {(selected.tags ?? []).map((t) => (
                            <button
                              key={t}
                              type="button"
                              onClick={() => {
                                setSelectedId(null);
                                setCreating(false);
                                setTagFilter(t);
                              }}
                              style={{
                                padding: "1px 6px",
                                borderRadius: 4,
                                border: "none",
                                background: colorAlpha.accentSoft,
                                color: colors.accent,
                                fontFamily: "var(--font-display)",
                                fontSize: rem(11),
                                lineHeight: 1.45,
                                cursor: "pointer",
                              }}
                            >
                              #{t}
                            </button>
                          ))}
                        </div>
                      )}
                    <DraftArtifactPreview
                      content={shownPreviewContent}
                      projectGroup={editProject.trim() || undefined}
                      sourceMachineId={selected?.source_machine_id}
                      activeMachineId={activeMachineId}
                      compact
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
                    {selected && !creating && (
                      <LinkedTodosStrip
                        noteId={selected.id}
                        projectGroup={selected.project_group}
                        spaceId={selected.space_id ?? effectiveSpaceId}
                        compact
                        inline
                        onOpenTodos={onSwitchToTodos}
                      />
                    )}
                  </div>
                ) : (
                  /* Mobile Edit mode: full-bleed scrollable editor with inline project + TagEditor */
                  <div
                    style={{
                      flex: 1,
                      minHeight: 0,
                      display: "flex",
                      flexDirection: "column",
                      overflowY: "auto",
                      padding: "10px 16px 20px",
                      gap: 10,
                    }}
                  >
                    <input
                      data-testid="draft-title-input"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      placeholder="Untitled note"
                      style={{
                        width: "100%",
                        padding: "2px 0 8px",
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
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      <input
                        value={editProject}
                        onChange={(e) => setEditProject(e.target.value)}
                        placeholder="project"
                        aria-label="Project group"
                        style={{
                          alignSelf: "flex-start",
                          width: 120,
                          height: 28,
                          padding: "0 8px",
                          borderRadius: 6,
                          border: "none",
                          background: "rgb(var(--color-fg-0) / 0.055)",
                          color: colors.fg2,
                          fontFamily: "var(--font-mono)",
                          fontSize: rem(12),
                          outline: "none",
                        }}
                      />
                      {creating ? (
                        <TagEditor
                          tags={createTags}
                          inlineTags={[]}
                          allPaths={allTagPaths}
                          compact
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
                            compact
                            onChange={(explicit) => handleTagsChange(selected, explicit)}
                          />
                        )
                      )}
                    </div>
                    <textarea
                      data-testid="draft-content-input"
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      placeholder="Write Markdown, #tag/subtag, GFM tables, ```mermaid diagrams, or ```svg / ```html artifacts…"
                      style={{
                        flex: 1,
                        minHeight: 260,
                        resize: "none",
                        padding: "8px 0 4px",
                        border: "none",
                        outline: "none",
                        background: "transparent",
                        color: colors.fg0,
                        fontFamily: "var(--font-mono)",
                        fontSize: "15px",
                        lineHeight: 1.6,
                        boxSizing: "border-box",
                      }}
                    />
                  </div>
                )}

                {mobileMoreOpen && selected && (
                  <Sheet
                    title="Note actions"
                    onClose={() => {
                      setMobileMoreOpen(false);
                      setConfirmDetailDelete(false);
                    }}
                    testId="drafts-mobile-more-sheet"
                  >
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      <button
                        type="button"
                        data-testid="draft-detail-to-todo"
                        onClick={() => {
                          setMobileMoreOpen(false);
                          void handleTurnIntoTodo(selected);
                        }}
                        style={{ ...smallBtn({ compact: true }), minHeight: 44, justifyContent: "flex-start", gap: 10 }}
                      >
                        <CheckSquare size={15} />
                        Turn into Todo
                      </button>
                      {onOpenStage && hasStageableArtifact(editContent) && (
                        <button
                          type="button"
                          data-testid="note-open-stage-btn"
                          onClick={() => {
                            setMobileMoreOpen(false);
                            onOpenStage({
                              ...selected,
                              title: editTitle,
                              content: editContent,
                              project_group: editProject.trim() || selected.project_group,
                            });
                            onClose();
                          }}
                          style={{ ...smallBtn({ compact: true }), minHeight: 44, justifyContent: "flex-start", gap: 10, color: colors.accent }}
                        >
                          <PanelRight size={15} />
                          Open in Artifact Stage
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid="draft-mobile-copy"
                        onClick={() => {
                          setMobileMoreOpen(false);
                          void handleCopy(selected);
                        }}
                        style={{ ...smallBtn({ compact: true }), minHeight: 44, justifyContent: "flex-start", gap: 10 }}
                      >
                        {copiedId === selected.id ? <Check size={15} /> : <Copy size={15} />}
                        {copiedId === selected.id ? "Copied" : "Copy content"}
                      </button>
                      {onSendToTerminal && (
                        <button
                          type="button"
                          data-testid="draft-mobile-send"
                          onClick={() => {
                            setMobileMoreOpen(false);
                            onSendToTerminal(editContent);
                            onClose();
                          }}
                          style={{ ...smallBtn({ compact: true }), minHeight: 44, justifyContent: "flex-start", gap: 10, color: colors.accent }}
                        >
                          <Send size={15} />
                          {activeTerminalLabel ? `Send to ${activeTerminalLabel}` : "Send to terminal"}
                        </button>
                      )}
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", padding: "2px 0" }}>
                        <HistoryButton
                          draftId={selected.id}
                          currentTitle={selected.title}
                          compact
                          refreshKey={selected.updated_at}
                          onView={(v) => {
                            setViewing(v);
                            setMobileMoreOpen(false);
                          }}
                        />
                        {dbAvailable && (
                          <EmbedTableButton
                            databases={dbs.databases}
                            defaultProject={editProject.trim() || defaultProjectGroup || "~"}
                            defaultSpaceId={effectiveSpaceId}
                            compact
                            onDatabaseCreated={() => dbs.refresh()}
                            onEmbed={(snippet) => {
                              handleEmbedTable(snippet);
                              setMobileMoreOpen(false);
                            }}
                          />
                        )}
                      </div>
                      <button
                        type="button"
                        data-testid="draft-mobile-pin"
                        onClick={() => {
                          setMobileMoreOpen(false);
                          void handleTogglePin(selected);
                        }}
                        style={{
                          ...smallBtn({ compact: true, active: selected.pinned }),
                          minHeight: 44,
                          justifyContent: "flex-start",
                          gap: 10,
                        }}
                      >
                        <Pin size={15} />
                        {selected.pinned ? "Unpin note" : "Pin note"}
                      </button>
                      <button
                        type="button"
                        data-testid="draft-mobile-archive"
                        onClick={() => {
                          setMobileMoreOpen(false);
                          void handleToggleArchive(selected);
                        }}
                        style={{ ...smallBtn({ compact: true }), minHeight: 44, justifyContent: "flex-start", gap: 10 }}
                      >
                        {selected.archived ? <RotateCcw size={15} /> : <Archive size={15} />}
                        {selected.archived ? "Restore from archive" : "Archive note"}
                      </button>
                      {confirmDetailDelete ? (
                        <div style={{ display: "flex", gap: 8 }}>
                          <button
                            type="button"
                            data-testid="draft-detail-delete-confirm"
                            onClick={() => {
                              setMobileMoreOpen(false);
                              void handleDelete(selected);
                            }}
                            style={{ ...smallBtn({ compact: true, danger: true }), flex: 1, minHeight: 44 }}
                          >
                            Confirm delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDetailDelete(false)}
                            style={{ ...smallBtn({ compact: true }), minHeight: 44 }}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          data-testid="draft-detail-delete"
                          onClick={() => setConfirmDetailDelete(true)}
                          style={{
                            ...smallBtn({ compact: true, danger: true }),
                            minHeight: 44,
                            justifyContent: "flex-start",
                            gap: 10,
                          }}
                        >
                          <Trash2 size={15} />
                          Delete note
                        </button>
                      )}
                    </div>
                  </Sheet>
                )}
              </div>
            )}

            {inDetail && !mobileDetail && (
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
                    data-testid="drafts-detail-back"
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
                        compact={false}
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
                          compact={false}
                          iconOnly
                          onCreated={() => void refresh()}
                        />
                        <HistoryButton
                          draftId={selected.id}
                          currentTitle={selected.title}
                          compact={false}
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
                    compact={false}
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
                      compact={false}
                      onChange={(explicit) => handleTagsChange(selected, explicit)}
                    />
                  )
                )}

                {selected && viewing && !creating && (
                  <VersionBanner
                    draftId={selected.id}
                    version={viewing}
                    currentTitle={selected.title}
                    compact={false}
                    onBack={() => setViewing(null)}
                    onRestored={(d) => {
                      setViewing(null);
                      openEditorFor(d);
                      void refresh();
                    }}
                  />
                )}

                {isPreviewBody ? (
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
                    {shownPreviewTitle.trim() && (
                      <div
                        data-testid="draft-preview-title"
                        style={{
                          fontSize: rem(17),
                          fontWeight: 700,
                          color: colors.fg0,
                          marginBottom: 12,
                          paddingBottom: 8,
                          borderBottom: `1px solid ${colors.lineSoft}`,
                        }}
                      >
                        {shownPreviewTitle}
                      </div>
                    )}
                    <DraftArtifactPreview
                      content={shownPreviewContent}
                      projectGroup={editProject.trim() || undefined}
                      sourceMachineId={selected?.source_machine_id}
                      activeMachineId={activeMachineId}
                      compact={false}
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
