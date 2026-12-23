import { hubPrefsStorage } from "@/lib/hubPrefs";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import {
  AtSign,
  Check,
  CheckSquare,
  ChevronLeft,
  Cloud,
  Copy,
  Eye,
  FileText,
  Globe,
  Layers,
  Lightbulb,
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Send,
  Share2,
  Sparkles,
  Table2,
  Trash2,
} from "lucide-react";
import {
  addItemComment,
  appendDraft,
  createTodo,
  deleteDraft,
  deleteItemComment,
  listDrafts,
  listItemComments,
  updateDraft,
  upsertDraft,
  type DraftDatabase,
  type DraftInfo,
  type DraftVersion,
  type ItemCommentInfo,
} from "@/lib/api";
import type { CloudFullCanvas, CloudWorkspaceState } from "@/lib/cloudClient";
import {
  extractCloudDocId,
  isCloudOnlyDocId,
  mergeLocalAndCloudDocs,
  type UnifiedDocDraft,
} from "@/lib/cloudSyncEngine";
import {
  extractCloudCanvasRefsFromMarkdown,
  extractWireframeArtboardsFromMarkdown,
  stripCloudCanvasEmbedsFromMarkdown,
  type CloudCanvasEmbedRef,
} from "@/lib/canvasArtifacts";
import { isCanvasDocument } from "@/lib/artifactStage";
import { cn } from "@/lib/cn";
import { subscribeDraftSyncEvents } from "@/lib/draftEvents";
import {
  buildPromotedDocPatch,
  buildTagTree,
  excerptFromMarkdown,
  flattenTagPaths,
  hubSupportsTags,
  isMemoDraft,
  type DraftSmartView,
} from "@/lib/draftTags";
import { useI18n } from "@/lib/i18n";
import { isTauri, isTauriMobile } from "@/lib/platform";
import { useHidePhoneDock } from "@/lib/useHidePhoneDock";
import { useMobileBackHandler } from "@/lib/mobileBackNavigation";
import {
  hydrateDraft,
  mergeSummaryDraftsWithHydrated,
} from "@/lib/usePrecisionHubState";
import { DraftArtifactPreview } from "./DraftArtifactPreview.web";
import { ArtifactExportMenu } from "./ArtifactExportMenu.web";
import { OpenArtifactsPane } from "./OpenArtifactsPane.web";
import { DatabasesPane } from "./draftdb/DatabasesPane.web";
import { LazyShareButton } from "./draftdb/ShareControl.web";
import { useDraftDatabases } from "./draftdb/useDraftDatabases";
import { HistoryButton, VersionBanner } from "./draftdb/VersionHistory.web";
import { DraftsBrowser } from "./drafts/DraftsBrowser.web";
import { EmbedTableButton } from "./drafts/EmbedTableButton.web";
import { TagEditor } from "./drafts/TagEditor.web";
import {
  LiveCanvasStage,
  type CanvasArtboard,
} from "./LiveCanvasStage.web";
import { renderSafeMarkdownHtml } from "./PrecisionChatPane.web";
import "./PrecisionChatPane.css";
import {
  ActionChip,
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogHeader,
  DialogTitle,
  IconButton,
  Input,
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
  SearchInput,
  SegmentedControl,
  SegmentedControlItem,
  Textarea,
  UnstyledAction,
  HtmlContent,
} from "@/components/odk-ui";

export type ArtifactsWorkspaceMode = "notes" | "docs" | "tables" | "open-artifacts";
export const ARTIFACTS_WORKSPACE_MODE_STORAGE_KEY = "odk:artifacts-workspace-mode";

export function readInitialArtifactsWorkspaceMode(): ArtifactsWorkspaceMode {
  try {
    const saved = hubPrefsStorage.getItem(ARTIFACTS_WORKSPACE_MODE_STORAGE_KEY);
    if (
      saved === "notes" ||
      saved === "docs" ||
      saved === "tables" ||
      saved === "open-artifacts"
    ) {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return "docs";
}

export interface PrecisionDocsCanvasWorkspaceProps {
  /** `"nav"` = full-page workspace (Notes / Docs & Canvas / Tables); `"stage"` = compact right-stage Doc editor. */
  surface?: "nav" | "stage";
  /** Compact phone layout (switches Notes/Tables/Docs into touch-friendly single-column mode). */
  compact?: boolean;
  /** Optional initial drafts hydrated from Hub bootstrap. */
  initialDrafts?: readonly DraftInfo[];
  /** Active thread id to associate newly created drafts with. */
  sourceTerminalId?: string | null;
  /** Active machine id for resolving remote file embeds inside Notes/Docs. */
  activeMachineId?: string | null;
  /** Active Space id for scoping new notes and draft databases. */
  activeSpaceId?: string | null;
  /** Default project group for new notes and databases. */
  defaultProject?: string;
  /** Active thread ref for Canvas header. */
  activeTaskRef?: string;
  /** Called when drafts are created/updated/deleted so parent stays in sync. */
  onDraftsChanged?: (drafts: DraftInfo[]) => void;
  /** Optional callback to reference the current doc in the active chat composer. */
  onReferenceDocInChat?: (title: string) => void;
  /** Called when the user submits a change request against a Canvas artboard. */
  onSendCanvasInstruction?: (instruction: string, artboardLabel: string) => void;
  /** Optional live Offdesk Cloud workspace for seamless Cloud Docs & Comments sync. */
  cloudWorkspace?: CloudWorkspaceState;
  /** Imperative one-shot create request from the global sidebar Split Create button. */
  createRequest?: { kind: "memo" | "doc" | "table"; seq: number } | null;
  /** Imperative one-shot doc focus target (e.g. clicking an in-app Cloud doc link). */
  focusedDocId?: string | null;
  focusedDocSeq?: number;
  /** Notifies parent when the user switches between 闪念 / 文档 / 表格 so sidebar stays in sync. */
  onWorkspaceModeChange?: (mode: ArtifactsWorkspaceMode) => void;
  /** Spawn a task linked back to the current Output/Doc (mirrors Cloud `sourceId`). */
  onSpawnTaskFromDoc?: (input: {
    title: string;
    notes: string;
    draftId?: string;
    cloudSourceId?: string;
  }) => Promise<void> | void;
}

type DocViewMode = "edit" | "preview" | "canvas";

function formatShortDate(ms: number): string {
  if (!ms) return "";
  return new Date(ms).toLocaleDateString([], {
    month: "2-digit",
    day: "2-digit",
  });
}

/**
 * Extract real HTML / SVG / Claude-Artifact wireframe artboards from a doc's
 * Markdown or raw HTML/SVG content for sandboxed iframe rendering in LiveCanvasStage.
 */
function cloudCanvasToArtboards(canvas: CloudFullCanvas): CanvasArtboard[] {
  return canvas.boards
    .filter((b) => Boolean(b.html?.trim() || b.url?.trim()))
    .map((b, idx) => {
      const width = b.w && b.w > 0 ? b.w : 1440;
      const height = b.h && b.h > 0 ? b.h : 900;
      return {
        id: `cloud-${canvas.id}-${idx + 1}`,
        label: b.title?.trim() || b.name.replace(/\.html?$/i, "") || `Artboard ${idx + 1}`,
        width,
        height,
        dimensions: `${width}×${height}`,
        viewport: width <= 500 ? "mobile" : "desktop",
        srcDoc: b.html?.trim() || undefined,
        // Boards pushed as files (offdesk artifact push) come as a URL, not inline HTML.
        src: b.html?.trim() ? undefined : b.url?.trim() || undefined,
      };
    });
}

function CloudCanvasEmbedCard({
  embedRef,
  canvas,
  loading,
  isZh,
  onOpenCanvas,
}: {
  embedRef: CloudCanvasEmbedRef;
  canvas?: CloudFullCanvas;
  loading: boolean;
  isZh: boolean;
  onOpenCanvas: () => void;
}) {
  const artboards = useMemo(
    () => (canvas ? cloudCanvasToArtboards(canvas) : []),
    [canvas],
  );
  const [activeIdx, setActiveIdx] = useState(0);
  const frameBoxRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(680);

  useEffect(() => {
    setActiveIdx(0);
  }, [embedRef.id]);

  useEffect(() => {
    const el = frameBoxRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const w = el.clientWidth;
      if (w > 0) setContainerWidth(w);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const activeBoard = artboards[activeIdx] ?? artboards[0];
  const activeRawBoard = canvas?.boards[activeIdx] ?? canvas?.boards[0];
  const boardW = activeBoard?.width ?? 1440;
  const boardH = activeBoard?.height ?? 900;
  const scale = Math.min(1, containerWidth / boardW);
  const scaledHeight = Math.max(220, Math.round(boardH * scale));

  return (
    <div
      data-testid={`cloud-canvas-embed-${embedRef.id}`}
      className="mt-5 overflow-hidden rounded-xl border border-border-outline bg-background-secondary/50"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-outline/80 bg-surface px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <Layers size={14} strokeWidth={1.9} className="shrink-0 text-brand" />
          <span className="truncate text-[13px] font-semibold text-foreground">
            {canvas?.title || embedRef.title}
          </span>
          {artboards.length > 0 ? (
            <Badge variant="secondary" size="sm" className="shrink-0 font-mono text-[10.5px]">
              {isZh ? `${artboards.length} 个画板` : `${artboards.length} boards`}
              {canvas?.version ? ` · v${canvas.version}` : ""}
            </Badge>
          ) : null}
        </div>
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={onOpenCanvas}
          className="shrink-0 gap-1"
        >
          <Maximize2 size={11} strokeWidth={1.9} />
          <span>{isZh ? "在画布中查看" : "Open Canvas"}</span>
        </Button>
      </div>

      {artboards.length > 1 ? (
        <div className="flex items-center gap-1.5 overflow-x-auto border-b border-border-outline/70 bg-surface/60 px-3 py-2">
          {artboards.map((board, idx) => (
            <ActionChip
              key={board.id}
              active={idx === activeIdx}
              onClick={() => setActiveIdx(idx)}
              className="h-7 shrink-0 rounded-lg px-2.5 text-[11.5px]"
            >
              <span className="max-w-[200px] truncate">{board.label}</span>
            </ActionChip>
          ))}
        </div>
      ) : null}

      <div ref={frameBoxRef} className="relative w-full overflow-hidden bg-surface">
        {loading && artboards.length === 0 ? (
          <div className="flex h-[240px] items-center justify-center gap-2 text-xs text-foreground-muted">
            <Loader2 size={14} className="animate-spin" />
            <span>{isZh ? "正在加载 Wireframe 画布…" : "Loading wireframe canvas…"}</span>
          </div>
        ) : activeBoard?.srcDoc || activeRawBoard?.url ? (
          <div
            className="relative w-full overflow-hidden"
            style={{ height: `${scaledHeight}px` }}
          >
            <iframe
              title={activeBoard?.label || embedRef.title}
              {...(activeBoard?.srcDoc
                ? { srcDoc: activeBoard.srcDoc }
                : { src: activeRawBoard?.url ?? undefined })}
              sandbox="allow-scripts allow-same-origin"
              className="pointer-events-none origin-top-left border-0 bg-white"
              style={{
                width: `${boardW}px`,
                height: `${boardH}px`,
                transform: `scale(${scale})`,
              }}
            />
          </div>
        ) : (
          <div className="flex h-[160px] flex-col items-center justify-center gap-2 px-4 text-center text-xs text-foreground-muted">
            <span>
              {isZh
                ? "暂未获取到云端 Wireframe 画板内容"
                : "Cloud wireframe artboards are unavailable."}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

function buildArtboardFromDoc(
  title: string,
  markdown: string,
): CanvasArtboard[] {
  return extractWireframeArtboardsFromMarkdown(
    markdown,
    title || "Wireframe",
  );
}

export function PrecisionDocsCanvasWorkspace({
  surface = "nav",
  compact = false,
  initialDrafts,
  sourceTerminalId,
  activeMachineId = null,
  activeSpaceId = null,
  defaultProject = "~",
  activeTaskRef = "ODK",
  onDraftsChanged,
  onReferenceDocInChat,
  onSendCanvasInstruction,
  cloudWorkspace,
  createRequest,
  focusedDocId,
  focusedDocSeq = 0,
  onWorkspaceModeChange,
  onSpawnTaskFromDoc,
}: PrecisionDocsCanvasWorkspaceProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const tauriDesktop = isTauri() && !isTauriMobile();

  const [workspaceMode, setWorkspaceMode] = useState<ArtifactsWorkspaceMode>(
    readInitialArtifactsWorkspaceMode,
  );
  const handleSelectWorkspaceMode = useCallback(
    (next: ArtifactsWorkspaceMode) => {
      setWorkspaceMode(next);
      onWorkspaceModeChange?.(next);
      hubPrefsStorage.setItem(ARTIFACTS_WORKSPACE_MODE_STORAGE_KEY, next);
    },
    [onWorkspaceModeChange],
  );

  // Flomo Notes filter & interaction state
  const [notesSmartView, setNotesSmartView] = useState<DraftSmartView>("all");
  const [notesProject, setNotesProject] = useState<string | null>(null);
  const [notesTag, setNotesTag] = useState<string | null>(null);
  const [notesDate, setNotesDate] = useState<string | null>(null);
  const [composerFocusNonce, setComposerFocusNonce] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const [dbOpenRequest, setDbOpenRequest] = useState<{
    id: string;
    viewId?: string;
    nonce: number;
  } | null>(null);
  const [tableCreateNonce, setTableCreateNonce] = useState(0);
  const [tableDetailOpen, setTableDetailOpen] = useState(false);
  const [oaRefreshNonce, setOaRefreshNonce] = useState(0);
  const lastCreateSeqRef = useRef<number>(0);
  const lastFocusedDocSeqRef = useRef<number>(0);
  const [viewingVersion, setViewingVersion] = useState<DraftVersion | null>(null);

  const [drafts, setDrafts] = useState<DraftInfo[]>(() =>
    initialDrafts ? [...initialDrafts] : [],
  );
  const [loading, setLoading] = useState<boolean>(!initialDrafts);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(
    initialDrafts?.[0]?.id ?? null,
  );
  const [pickedViewMode, setViewMode] = useState<DocViewMode>("preview");
  const [stageScope, setStageScope] = useState<"thread" | "all">("thread");
  const [fullscreen, setFullscreen] = useState(false);
  const [mobileDocOpen, setMobileDocOpen] = useState(false);

  const dbState = useDraftDatabases(surface === "nav", undefined, activeSpaceId);

  // Editor state for the active draft
  const [titleDraft, setTitleDraft] = useState("");
  const [contentDraft, setContentDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cloudFullContentById, setCloudFullContentById] = useState<
    Record<string, string>
  >({});
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [docComments, setDocComments] = useState<ItemCommentInfo[]>([]);
  const [commentInput, setCommentInput] = useState("");
  const [commentBusy, setCommentBusy] = useState(false);
  const [spawningTask, setSpawningTask] = useState(false);
  const [hydratingDocId, setHydratingDocId] = useState<string | null>(null);

  const activeHubDrafts = useMemo(
    () => drafts.filter((d) => !d.archived),
    [drafts],
  );
  // Proposal A split: local quick memos (闪念) vs formal docs (文档) with zero overlap.
  const memoHubDrafts = useMemo(
    () => drafts.filter((d) => isMemoDraft(d)),
    [drafts],
  );
  const activeMemoHubDrafts = useMemo(
    () => memoHubDrafts.filter((d) => !d.archived),
    [memoHubDrafts],
  );
  const activeDocHubDrafts = useMemo(
    () => activeHubDrafts.filter((d) => !isMemoDraft(d)),
    [activeHubDrafts],
  );
  const allTagPaths = useMemo(
    () => flattenTagPaths(buildTagTree(activeHubDrafts)),
    [activeHubDrafts],
  );
  const tagsSupported = useMemo(() => hubSupportsTags(drafts), [drafts]);

  const cloudConnected = cloudWorkspace?.status === "connected";
  const unifiedDrafts: UnifiedDocDraft[] = useMemo(() => {
    const localSource = surface === "nav" ? activeDocHubDrafts : activeHubDrafts;
    const merged = mergeLocalAndCloudDocs(
      localSource,
      cloudConnected ? (cloudWorkspace?.docs ?? []) : [],
    );
    return merged.map((item) =>
      cloudFullContentById[item.id] !== undefined
        ? { ...item, content: cloudFullContentById[item.id] }
        : item,
    );
  }, [
    activeDocHubDrafts,
    activeHubDrafts,
    cloudConnected,
    cloudFullContentById,
    cloudWorkspace?.docs,
    surface,
  ]);

  const threadDrafts = useMemo(() => {
    if (!sourceTerminalId) return [];
    return unifiedDrafts.filter((d) => d.source_terminal_id === sourceTerminalId);
  }, [unifiedDrafts, sourceTerminalId]);

  const scopedDrafts = useMemo(() => {
    if (surface === "stage" && sourceTerminalId && stageScope === "thread") {
      return threadDrafts.length > 0 ? threadDrafts : unifiedDrafts;
    }
    return unifiedDrafts;
  }, [unifiedDrafts, sourceTerminalId, stageScope, surface, threadDrafts]);

  // Keep local drafts in sync when live Hub drafts arrive over /ws/events.
  useEffect(() => {
    if (!initialDrafts || initialDrafts.length === 0) return;
    setDrafts((prev) => {
      const archivedPrev = prev.filter((d) => d.archived);
      const incomingIds = new Set(initialDrafts.map((d) => d.id));
      const mergedIncoming = mergeSummaryDraftsWithHydrated(prev, initialDrafts);
      const merged = [
        ...mergedIncoming,
        ...archivedPrev.filter((d) => !incomingIds.has(d.id)),
      ].sort((a, b) => b.updated_at - a.updated_at);
      return merged;
    });
    const sorted = [...initialDrafts]
      .filter((d) => !d.archived && (surface !== "nav" || !isMemoDraft(d)))
      .sort((a, b) => b.updated_at - a.updated_at);
    setSelectedId((prev) => {
      const visible =
        surface === "stage" && sourceTerminalId && stageScope === "thread"
          ? (() => {
              const matched = sorted.filter(
                (d) => d.source_terminal_id === sourceTerminalId,
              );
              return matched.length > 0 ? matched : sorted;
            })()
          : sorted;
      if (prev && (isCloudOnlyDocId(prev) || visible.some((d) => d.id === prev))) return prev;
      return visible[0]?.id ?? null;
    });
  }, [initialDrafts, sourceTerminalId, stageScope, surface]);

  const syncDrafts = useCallback(
    async (keepSelection = true) => {
      setLoading(true);
      setError(null);
      try {
        const list = await listDrafts({ archived: "all", summaryOnly: true });
        const sorted = [...list].sort((a, b) => b.updated_at - a.updated_at);
        const activeOnly = sorted.filter((d) => !d.archived);
        setDrafts((prev) => {
          const merged = mergeSummaryDraftsWithHydrated(prev, sorted);
          onDraftsChanged?.(merged.filter((d) => !d.archived));
          return merged;
        });
        const visible =
          surface === "stage" && sourceTerminalId && stageScope === "thread"
            ? (() => {
                const matched = activeOnly.filter(
                  (d) => d.source_terminal_id === sourceTerminalId,
                );
                return matched.length > 0 ? matched : activeOnly;
              })()
            : surface === "nav"
              ? activeOnly.filter((d) => !isMemoDraft(d))
              : activeOnly;
        setSelectedId((prev) => {
          if (
            keepSelection &&
            prev &&
            (isCloudOnlyDocId(prev) || visible.some((d) => d.id === prev))
          ) {
            return prev;
          }
          return visible[0]?.id ?? null;
        });
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : isZh
              ? "无法同步 Hub 文档"
              : "Failed to sync Hub docs",
        );
      } finally {
        setLoading(false);
      }
    },
    [isZh, onDraftsChanged, sourceTerminalId, stageScope, surface],
  );

  useEffect(() => {
    void syncDrafts(true);
  }, [syncDrafts]);

  useEffect(() => {
    if (!focusedDocId || !focusedDocSeq) return;
    if (focusedDocSeq === lastFocusedDocSeqRef.current) return;
    lastFocusedDocSeqRef.current = focusedDocSeq;
    handleSelectWorkspaceMode("docs");
    setSearch("");
    setSelectedId(focusedDocId);
    setViewMode("preview");
    setMobileDocOpen(true);
  }, [focusedDocId, focusedDocSeq, handleSelectWorkspaceMode]);

  useEffect(() => {
    return subscribeDraftSyncEvents(() => {
      void syncDrafts(true);
    });
  }, [syncDrafts]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const openDatabaseById = useCallback(
    (id: string, viewId?: string) => {
      setDbOpenRequest({ id, viewId, nonce: Date.now() });
      handleSelectWorkspaceMode("tables");
    },
    [handleSelectWorkspaceMode],
  );

  const handleQuickCreateNote = useCallback(
    async (payload: { title: string; content: string }) => {
      const created = await upsertDraft({
        title: payload.title,
        content: payload.content,
        project_group: notesProject ?? (defaultProject || "~"),
        source_terminal_id: sourceTerminalId ?? undefined,
        source_machine_id: activeMachineId ?? undefined,
        ...(activeSpaceId ? { space_id: activeSpaceId } : {}),
        force_new: true,
      });
      setDrafts((prev) => {
        const next = [created, ...prev.filter((d) => d.id !== created.id)].sort(
          (a, b) => b.updated_at - a.updated_at,
        );
        onDraftsChanged?.(next.filter((d) => !d.archived));
        return next;
      });
    },
    [
      activeMachineId,
      activeSpaceId,
      defaultProject,
      notesProject,
      onDraftsChanged,
      sourceTerminalId,
    ],
  );

  const handleInlineEditNote = useCallback(
    async (draft: DraftInfo, patch: { title: string; content: string }) => {
      const updated = await updateDraft(draft.id, {
        title: patch.title,
        content: patch.content,
      });
      setDrafts((prev) => {
        const next = [updated, ...prev.filter((d) => d.id !== updated.id)].sort(
          (a, b) => b.updated_at - a.updated_at,
        );
        onDraftsChanged?.(next.filter((d) => !d.archived));
        return next;
      });
    },
    [onDraftsChanged],
  );

  const handleAppendNote = useCallback(
    async (draft: DraftInfo, content: string) => {
      const updated = await appendDraft(draft.id, { content });
      setDrafts((prev) => {
        const next = [updated, ...prev.filter((d) => d.id !== updated.id)].sort(
          (a, b) => b.updated_at - a.updated_at,
        );
        onDraftsChanged?.(next.filter((d) => !d.archived));
        return next;
      });
    },
    [onDraftsChanged],
  );

  const handlePromoteMemoToDoc = useCallback(
    async (draft: DraftInfo) => {
      const fullDraft = draft.summary_only ? await hydrateDraft(draft) : draft;
      const patch = buildPromotedDocPatch(
        fullDraft,
        isZh ? "未命名文档" : "Untitled Doc",
      );
      const updated = await updateDraft(fullDraft.id, patch);
      setDrafts((prev) => {
        const next = [updated, ...prev.filter((d) => d.id !== updated.id)].sort(
          (a, b) => b.updated_at - a.updated_at,
        );
        onDraftsChanged?.(next.filter((d) => !d.archived));
        return next;
      });
      setSelectedId(updated.id);
      setMobileDocOpen(true);
      setViewMode("preview");
      handleSelectWorkspaceMode("docs");
    },
    [handleSelectWorkspaceMode, isZh, onDraftsChanged],
  );

  const handleArchiveNote = useCallback(
    (draft: DraftInfo) => {
      void updateDraft(draft.id, { archived: !draft.archived })
        .then((updated) => {
          setDrafts((prev) => {
            const next = [
              updated,
              ...prev.filter((d) => d.id !== updated.id),
            ].sort((a, b) => b.updated_at - a.updated_at);
            onDraftsChanged?.(next.filter((d) => !d.archived));
            return next;
          });
        })
        .catch((err) => {
          setError(err instanceof Error ? err.message : String(err));
        });
    },
    [onDraftsChanged],
  );

  const handleCopyNote = useCallback((draft: DraftInfo) => {
    void (async () => {
      const full = draft.summary_only
        ? await hydrateDraft(draft).catch(() => draft)
        : draft;
      const body = full.summary_only ? (full.content_preview ?? full.content) : full.content;
      const text = full.title ? `${full.title}\n\n${body}` : body;
      await navigator.clipboard?.writeText(text).catch(() => {});
      setCopiedId(draft.id);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setCopiedId(null), 1500);
    })();
  }, []);

  const handleTurnNoteIntoTodo = useCallback(
    (draft: DraftInfo) => {
      void (async () => {
        const full = draft.summary_only
          ? await hydrateDraft(draft).catch(() => draft)
          : draft;
        const body = full.summary_only ? (full.content_preview ?? full.content) : full.content;
        const title =
          full.title.trim() ||
          body.split(/\r?\n/)[0]?.replace(/^#+\s*/, "").trim().slice(0, 80) ||
          (isZh ? "来自笔记的任务" : "Note follow-up");
        if (onSpawnTaskFromDoc) {
          await onSpawnTaskFromDoc({
            title,
            notes: body,
            draftId: full.id,
          });
          return;
        }
        await createTodo({
          title,
          notes: body,
          draft_id: full.id,
          ...(activeSpaceId ? { space_id: activeSpaceId } : {}),
        }).catch((err) => {
          setError(err instanceof Error ? err.message : String(err));
        });
      })();
    },
    [activeSpaceId, isZh, onSpawnTaskFromDoc],
  );

  const selectedDoc = useMemo(
    () => scopedDrafts.find((d) => d.id === selectedId) ?? null,
    [scopedDrafts, selectedId],
  );

  const [cloudShareBusy, setCloudShareBusy] = useState(false);
  const [cloudShareCopied, setCloudShareCopied] = useState(false);

  const selectedCloudDocSummary = useMemo(() => {
    if (!selectedDoc || !cloudConnected || !isCloudOnlyDocId(selectedDoc.id)) {
      return null;
    }
    const cloudId = extractCloudDocId(selectedDoc.id);
    return (cloudWorkspace?.docs ?? []).find((d) => d.id === cloudId) ?? null;
  }, [cloudConnected, cloudWorkspace?.docs, selectedDoc]);

  const handleToggleCloudDocShare = useCallback(async () => {
    if (!cloudWorkspace || !selectedCloudDocSummary || cloudShareBusy) return;
    setCloudShareBusy(true);
    try {
      const res = await cloudWorkspace.setTaskPublic(
        selectedCloudDocSummary.id,
        !selectedCloudDocSummary.publicToken,
      );
      if (
        res.shareUrl &&
        typeof navigator !== "undefined" &&
        navigator.clipboard
      ) {
        await navigator.clipboard.writeText(res.shareUrl).catch(() => {});
        setCloudShareCopied(true);
        window.setTimeout(() => setCloudShareCopied(false), 2000);
      }
    } finally {
      setCloudShareBusy(false);
    }
  }, [cloudShareBusy, cloudWorkspace, selectedCloudDocSummary]);

  const handleCopyCloudDocShareUrl = useCallback(async () => {
    if (!cloudWorkspace || !selectedCloudDocSummary?.publicToken) return;
    const url = `${cloudWorkspace.baseUrl}/s/${encodeURIComponent(selectedCloudDocSummary.publicToken)}`;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(url).catch(() => {});
      setCloudShareCopied(true);
      window.setTimeout(() => setCloudShareCopied(false), 2000);
    }
  }, [cloudWorkspace, selectedCloudDocSummary]);

  // Sync editor buffers when switching selected doc; auto-open Canvas for wireframe docs
  useEffect(() => {
    setViewingVersion(null);
    if (!selectedDoc) {
      setTitleDraft("");
      setContentDraft("");
      setHydratingDocId(null);
      return;
    }
    setTitleDraft(selectedDoc.title);
    setContentDraft(selectedDoc.content);
    setSavedAt(null);

    // Lazily hydrate full body when opening a local `summary_only` draft from Hub
    if (!isCloudOnlyDocId(selectedDoc.id) && selectedDoc.summary_only) {
      const targetId = selectedDoc.id;
      let cancelled = false;
      setHydratingDocId(targetId);
      void hydrateDraft(selectedDoc)
        .then((full) => {
          if (cancelled) return;
          setDrafts((prev) => {
            const next = prev.map((d) => (d.id === full.id ? full : d));
            onDraftsChanged?.(next.filter((d) => !d.archived));
            return next;
          });
          setTitleDraft(full.title);
          setContentDraft(full.content);
          const hasArtboards =
            buildArtboardFromDoc(full.title, full.content).length > 0;
          if (hasArtboards) {
            setViewMode("canvas");
          } else if (full.content.trim().length > 0) {
            setViewMode((prev) => (prev === "canvas" ? "preview" : prev));
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) {
            setHydratingDocId((cur) => (cur === targetId ? null : cur));
          }
        });
      return () => {
        cancelled = true;
      };
    }

    setHydratingDocId((cur) => (cur === selectedDoc.id ? null : cur));
    const hasArtboards =
      buildArtboardFromDoc(selectedDoc.title, selectedDoc.content).length > 0;
    if (hasArtboards) {
      setViewMode("canvas");
    } else if (selectedDoc.content.trim().length > 0) {
      setViewMode((prev) => (prev === "canvas" ? "preview" : prev));
    }
    // Lazily hydrate full Markdown body when opening a Cloud-only doc (list endpoint returns excerpt)
    if (
      cloudConnected &&
      cloudWorkspace &&
      isCloudOnlyDocId(selectedDoc.id) &&
      cloudFullContentById[selectedDoc.id] === undefined
    ) {
      const cloudId = extractCloudDocId(selectedDoc.id);
      let cancelled = false;
      void cloudWorkspace
        .fetchFullDoc(cloudId)
        .then((full) => {
          if (cancelled) return;
          setCloudFullContentById((prev) => ({
            ...prev,
            [selectedDoc.id]: full.content,
          }));
          setTitleDraft(full.title);
          setContentDraft(full.content);
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }
  }, [selectedDoc?.id, selectedDoc?.summary_only, selectedDoc?.updated_at]);

  // Load comments whenever comments drawer is open for the selected doc
  useEffect(() => {
    if (!commentsOpen || !selectedDoc) {
      setDocComments([]);
      return;
    }
    let cancelled = false;
    const isCloud = isCloudOnlyDocId(selectedDoc.id);
    if (isCloud && cloudConnected && cloudWorkspace) {
      void cloudWorkspace
        .listComments(extractCloudDocId(selectedDoc.id))
        .then((rows) => {
          if (cancelled) return;
          setDocComments(
            rows.map((r) => ({
              id: r.id,
              target_kind: "draft",
              target_id: selectedDoc.id,
              body: r.body,
              author_name: r.authorName,
              via: r.via,
              created_at: r.createdAt,
            })),
          );
        })
        .catch(() => {});
    } else if (!isCloud) {
      void listItemComments("draft", selectedDoc.id)
        .then((rows) => {
          if (!cancelled) setDocComments(rows);
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [cloudConnected, cloudWorkspace, commentsOpen, selectedDoc?.id]);

  const handleSubmitDocComment = async () => {
    const trimmed = commentInput.trim();
    if (!trimmed || !selectedDoc || commentBusy) return;
    setCommentBusy(true);
    try {
      if (isCloudOnlyDocId(selectedDoc.id) && cloudConnected && cloudWorkspace) {
        const created = await cloudWorkspace.addComment(
          extractCloudDocId(selectedDoc.id),
          trimmed,
        );
        setDocComments((prev) => [
          ...prev,
          {
            id: created.id,
            target_kind: "draft",
            target_id: selectedDoc.id,
            body: created.body,
            author_name: created.authorName,
            via: created.via,
            created_at: created.createdAt,
          },
        ]);
      } else {
        const created = await addItemComment("draft", selectedDoc.id, {
          body: trimmed,
        });
        setDocComments((prev) => [...prev, created]);
      }
      setCommentInput("");
    } finally {
      setCommentBusy(false);
    }
  };

  const handleDeleteDocComment = async (commentId: string) => {
    if (!selectedDoc) return;
    setDocComments((prev) => prev.filter((c) => c.id !== commentId));
    if (isCloudOnlyDocId(selectedDoc.id) && cloudConnected && cloudWorkspace) {
      await cloudWorkspace
        .deleteComment(extractCloudDocId(selectedDoc.id), commentId)
        .catch(() => {});
    } else {
      await deleteItemComment("draft", selectedDoc.id, commentId).catch(() => {});
    }
  };

  const isHydratingSelectedDoc = Boolean(
    selectedDoc &&
      !isCloudOnlyDocId(selectedDoc.id) &&
      selectedDoc.summary_only &&
      hydratingDocId === selectedDoc.id,
  );
  const isDirty =
    Boolean(selectedDoc) &&
    !selectedDoc!.summary_only &&
    (titleDraft !== selectedDoc!.title || contentDraft !== selectedDoc!.content);

  const handleSave = useCallback(async () => {
    if (!selectedDoc || saving || !isDirty) return;
    setSaving(true);
    setError(null);
    try {
      const nextTitle =
        titleDraft.trim() || (isZh ? "未命名文档" : "Untitled Doc");
      if (isCloudOnlyDocId(selectedDoc.id) && cloudConnected && cloudWorkspace) {
        const cloudId = extractCloudDocId(selectedDoc.id);
        await cloudWorkspace.updateDoc(cloudId, {
          title: nextTitle,
          content: contentDraft,
        });
        setCloudFullContentById((prev) => ({
          ...prev,
          [selectedDoc.id]: contentDraft,
        }));
      } else {
        const updated = await updateDraft(selectedDoc.id, {
          title: nextTitle,
          content: contentDraft,
        });
        setDrafts((prev) => {
          const next = [
            updated,
            ...prev.filter((d) => d.id !== updated.id),
          ].sort((a, b) => b.updated_at - a.updated_at);
          onDraftsChanged?.(next);
          return next;
        });
        // Keep Cloud mirror updated seamlessly if this local draft is already synced
        if (updated.cloud_id && cloudConnected && cloudWorkspace) {
          void cloudWorkspace
            .updateDoc(updated.cloud_id, {
              title: nextTitle,
              content: contentDraft,
            })
            .catch(() => {});
        }
      }
      setSavedAt(Date.now());
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isZh
            ? "保存失败"
            : "Failed to save doc",
      );
    } finally {
      setSaving(false);
    }
  }, [contentDraft, isDirty, isZh, onDraftsChanged, saving, selectedDoc, titleDraft]);

  // ⌘S / Ctrl+S keyboard shortcut to save active doc
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        if (!selectedDoc || !isDirty) return;
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSave, isDirty, selectedDoc]);

  const handleCreateDoc = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const created = await upsertDraft({
        title: isZh ? "未命名文档" : "Untitled Doc",
        content: isZh
          ? "# 新文档\n\n在这里记录需求、方案或架构草图。\n"
          : "# New Doc\n\nWrite specs, notes, or architecture outlines here.\n",
        source_terminal_id: sourceTerminalId ?? undefined,
        force_new: true,
      });
      setDrafts((prev) => {
        const next = [created, ...prev];
        onDraftsChanged?.(next);
        return next;
      });
      setSelectedId(created.id);
      setMobileDocOpen(true);
      setViewMode("edit");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isZh
            ? "新建文档失败"
            : "Failed to create doc",
      );
    } finally {
      setSaving(false);
    }
  };

  // Handle imperative create requests dispatched from the global sidebar Split Create button
  const handleCreateDocRef = useRef<() => Promise<void>>(() => Promise.resolve());
  handleCreateDocRef.current = handleCreateDoc;
  useEffect(() => {
    if (!createRequest?.seq || createRequest.seq === lastCreateSeqRef.current) return;
    lastCreateSeqRef.current = createRequest.seq;
    if (createRequest.kind === "memo") {
      setNotesSmartView("all");
      handleSelectWorkspaceMode("notes");
      setComposerFocusNonce((n) => n + 1);
    } else if (createRequest.kind === "doc") {
      handleSelectWorkspaceMode("docs");
      void handleCreateDocRef.current();
    } else if (createRequest.kind === "table") {
      setTableDetailOpen(false);
      handleSelectWorkspaceMode("tables");
      setTableCreateNonce((n) => n + 1);
    }
  }, [createRequest?.kind, createRequest?.seq, handleSelectWorkspaceMode]);

  const handleDeleteDoc = async (docId: string) => {
    setError(null);
    try {
      if (isCloudOnlyDocId(docId) && cloudConnected && cloudWorkspace) {
        await cloudWorkspace.deleteDoc(extractCloudDocId(docId));
        if (selectedId === docId) setSelectedId(null);
        return;
      }
      await deleteDraft(docId);
      setDrafts((prev) => {
        const next = prev.filter((d) => d.id !== docId);
        onDraftsChanged?.(next);
        if (selectedId === docId) {
          setSelectedId(next[0]?.id ?? null);
        }
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const filteredDrafts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return scopedDrafts;
    return scopedDrafts.filter((d) => {
      const bodyText = d.summary_only ? (d.content_preview ?? d.content) : d.content;
      return (
        d.title.toLowerCase().includes(q) ||
        bodyText.toLowerCase().includes(q) ||
        (d.project_group || "").toLowerCase().includes(q)
      );
    });
  }, [scopedDrafts, search]);

  // A pushed HTML / SVG page is a canvas file: it only shows as a canvas, with no 预览 / 编辑
  const isCanvasFile = isCanvasDocument(
    selectedDoc?.summary_only
      ? (selectedDoc.content_preview ?? selectedDoc.content ?? "")
      : (selectedDoc?.content ?? ""),
  );
  const viewMode: DocViewMode = isCanvasFile ? "canvas" : pickedViewMode;

  const selectedLocalDraft = useMemo(
    () =>
      selectedDoc && !isCloudOnlyDocId(selectedDoc.id)
        ? (drafts.find((d) => d.id === selectedDoc.id) ?? null)
        : null,
    [drafts, selectedDoc],
  );

  const handleSelectedDocTagsChange = useCallback(
    async (explicit: string[]) => {
      if (!selectedLocalDraft) return;
      const updated = await updateDraft(selectedLocalDraft.id, { tags: explicit });
      setDrafts((prev) => {
        const next = [updated, ...prev.filter((d) => d.id !== updated.id)].sort(
          (a, b) => b.updated_at - a.updated_at,
        );
        onDraftsChanged?.(next.filter((d) => !d.archived));
        return next;
      });
    },
    [onDraftsChanged, selectedLocalDraft],
  );

  const handleEmbedTableInDoc = useCallback(
    async (db: DraftDatabase) => {
      if (!selectedLocalDraft) return;
      const snippet = `\n\n[[db:${db.id}]]\n`;
      const nextContent = `${contentDraft.trimEnd()}${snippet}`;
      setContentDraft(nextContent);
      const updated = await updateDraft(selectedLocalDraft.id, {
        title: titleDraft.trim() || selectedLocalDraft.title,
        content: nextContent,
      });
      setDrafts((prev) => {
        const next = [updated, ...prev.filter((d) => d.id !== updated.id)].sort(
          (a, b) => b.updated_at - a.updated_at,
        );
        onDraftsChanged?.(next.filter((d) => !d.archived));
        return next;
      });
      setSavedAt(Date.now());
    },
    [contentDraft, onDraftsChanged, selectedLocalDraft, titleDraft],
  );

  const activePreviewTitle =
    (viewingVersion ? viewingVersion.title : titleDraft) || "";
  const activePreviewMarkdown = useMemo(() => {
    const raw = viewingVersion ? viewingVersion.content : contentDraft;
    const normalizedTitle = activePreviewTitle.trim().toLowerCase();
    if (!normalizedTitle) return raw;
    const lines = raw.split(/\r?\n/);
    const firstIdx = lines.findIndex((line) => line.trim().length > 0);
    if (firstIdx === -1) return raw;
    const m = lines[firstIdx].trim().match(/^#\s+(.+?)\s*#*$/);
    if (m && m[1].trim().toLowerCase() === normalizedTitle) {
      return lines.slice(firstIdx + 1).join("\n").replace(/^\s+/, "");
    }
    return raw;
  }, [activePreviewTitle, contentDraft, viewingVersion]);

  const cloudCanvasRefs = useMemo(
    () => extractCloudCanvasRefsFromMarkdown(activePreviewMarkdown),
    [activePreviewMarkdown],
  );
  const cloudCanvasKey = useMemo(
    () => cloudCanvasRefs.map((r) => r.id).join(","),
    [cloudCanvasRefs],
  );

  const cloudCanvasesQuery = useQuery<CloudFullCanvas[], Error>(
    {
      queryKey: odkQueryKeys.cloudCanvas(
        cloudWorkspace?.baseUrl ?? "",
        cloudCanvasKey,
      ),
      queryFn: async () => {
        if (!cloudWorkspace?.fetchCanvas) return [];
        const results = await Promise.all(
          cloudCanvasRefs.map((ref) =>
            cloudWorkspace.fetchCanvas(ref.id).catch(() => null),
          ),
        );
        return results.filter((c): c is CloudFullCanvas => c !== null);
      },
      enabled: Boolean(
        cloudCanvasRefs.length > 0 &&
          cloudWorkspace &&
          cloudWorkspace.status === "connected" &&
          typeof cloudWorkspace.fetchCanvas === "function",
      ),
      staleTime: 5 * 60_000,
      gcTime: 30 * 60_000,
    },
    odkQueryClient,
  );

  const cloudCanvasById = useMemo(() => {
    const map = new Map<string, CloudFullCanvas>();
    for (const c of cloudCanvasesQuery.data ?? []) {
      map.set(c.id, c);
    }
    return map;
  }, [cloudCanvasesQuery.data]);

  const cleanedPreviewMarkdown = useMemo(
    () =>
      cloudCanvasRefs.length > 0
        ? stripCloudCanvasEmbedsFromMarkdown(activePreviewMarkdown)
        : activePreviewMarkdown,
    [activePreviewMarkdown, cloudCanvasRefs.length],
  );

  const previewHtml = useMemo(
    () => renderSafeMarkdownHtml(cleanedPreviewMarkdown),
    [cleanedPreviewMarkdown],
  );

  const canvasArtboards = useMemo(() => {
    const cloudBoards = (cloudCanvasesQuery.data ?? []).flatMap(
      cloudCanvasToArtboards,
    );
    const inlineBoards = buildArtboardFromDoc(
      titleDraft,
      viewingVersion ? viewingVersion.content : contentDraft,
    );
    if (cloudBoards.length > 0) {
      return [...cloudBoards, ...inlineBoards];
    }
    return inlineBoards;
  }, [cloudCanvasesQuery.data, contentDraft, titleDraft, viewingVersion]);

  const isMobileNavReader =
    compact && surface === "nav" && workspaceMode === "docs" && mobileDocOpen;
  // A doc's canvas on a phone gets the whole screen: the bottom dock steps aside
  useHidePhoneDock(isMobileNavReader && viewMode === "canvas");
  useMobileBackHandler(isMobileNavReader, () => {
    if (viewMode === "canvas") {
      setViewMode("preview");
      return;
    }
    setMobileDocOpen(false);
  });

  // Shared by the preview pane and the fullscreen dialog, so both show the
  // same artifacts and Cloud canvas embeds.
  const previewBody = (
    <>
      {selectedLocalDraft ? (
        <DraftArtifactPreview
          content={cleanedPreviewMarkdown}
          projectGroup={selectedLocalDraft.project_group}
          sourceMachineId={selectedLocalDraft.source_machine_id}
          activeMachineId={activeMachineId}
          compact={compact}
          onOpenDatabase={openDatabaseById}
          onOpenStage={() => setViewMode("canvas")}
          onSelectTag={(clickedTag) => {
            setNotesSmartView("all");
            setNotesTag(clickedTag);
            handleSelectWorkspaceMode("notes");
          }}
        />
      ) : (
        <HtmlContent
          className="coss-chat-prose"
          html={previewHtml}
        />
      )}
      {cloudCanvasRefs.map((ref) => (
        <CloudCanvasEmbedCard
          key={ref.id}
          embedRef={ref}
          canvas={cloudCanvasById.get(ref.id)}
          loading={cloudCanvasesQuery.isLoading}
          isZh={isZh}
          onOpenCanvas={() => setViewMode("canvas")}
        />
      ))}
    </>
  );

  // ── Editor + Preview + Canvas pane (shared by both `nav` and `stage`) ────
  const showCanvasTab = surface === "nav" || canvasArtboards.length > 0;
  const editorPane = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
      {/* Clean single-row action bar */}
      <div className="box-border flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border-outline/80 bg-surface px-2.5 sm:px-3.5">
        <div className="flex min-w-0 items-center gap-1.5">
          {isMobileNavReader ? (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setMobileDocOpen(false)}
              data-testid="artifacts-mobile-back-to-list"
              className="-ml-1 shrink-0 gap-0.5 px-1.5 text-foreground-secondary"
            >
              <ChevronLeft size={15} strokeWidth={2} />
              <span>{isZh ? "文档" : "Docs"}</span>
            </Button>
          ) : null}

          {/* Native Coss UI SegmentedControl for Preview / Edit / Canvas */}
          {!isCanvasFile ? (
            <SegmentedControl size="sm" className="shrink-0">
              {(
                [
                  { id: "preview", icon: Eye, label: isZh ? "预览" : "Preview" },
                  { id: "edit", icon: Pencil, label: isZh ? "编辑" : "Edit" },
                  ...(showCanvasTab
                    ? ([{ id: "canvas", icon: Layers, label: isZh ? "画布" : "Canvas" }] as const)
                    : []),
                ] as const
              ).map(({ id, icon: Icon, label }) => (
                <SegmentedControlItem
                  key={id}
                  aria-pressed={viewMode === id}
                  onClick={() => setViewMode(id)}
                  className="gap-1 px-2 text-xs sm:gap-1.5 sm:px-2.5"
                >
                  <Icon size={12} strokeWidth={1.8} />
                  <span>{label}</span>
                </SegmentedControlItem>
              ))}
            </SegmentedControl>
          ) : (
            <span className="truncate text-[13px] font-medium text-foreground">
              {titleDraft || (isZh ? "未命名画布" : "Untitled canvas")}
            </span>
          )}

          {surface === "stage" ? (
            <IconButton
              variant="ghost"
              size="icon-xs"
              onClick={() => {
                setViewMode("edit");
                void handleCreateDoc();
              }}
              aria-label={isZh ? "新建文档" : "New doc"}
              title={isZh ? "新建文档" : "New doc"}
              className="shrink-0"
            >
              <Plus size={13} />
            </IconButton>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {savedAt && !isDirty ? (
            <span className="hidden items-center gap-1 text-xs text-foreground-muted sm:inline-flex">
              <Check size={12} className="text-success" />
              <span>{isZh ? "已保存" : "Saved"}</span>
            </span>
          ) : null}

          {!compact && selectedDoc && onSpawnTaskFromDoc ? (
            <Button
              variant="ghost"
              size="xs"
              disabled={spawningTask}
              onClick={async () => {
                setSpawningTask(true);
                try {
                  await onSpawnTaskFromDoc({
                    title: titleDraft.trim() || selectedDoc.title,
                    notes: isZh
                      ? `来源于产出文档「${titleDraft.trim() || selectedDoc.title}」`
                      : `Spawned from doc "${titleDraft.trim() || selectedDoc.title}"`,
                    draftId: isCloudOnlyDocId(selectedDoc.id)
                      ? undefined
                      : selectedDoc.id,
                    cloudSourceId: selectedDoc.cloud_id ?? undefined,
                  });
                } finally {
                  setSpawningTask(false);
                }
              }}
              title={isZh ? "从当前产出拆出一条任务" : "Spawn a task from this doc"}
              className="hidden px-2 xl:inline-flex"
            >
              <CheckSquare size={12} />
              <span>{isZh ? "拆任务" : "Task"}</span>
            </Button>
          ) : null}

          {selectedDoc ? (
            <Button
              variant={commentsOpen ? "secondary" : "ghost"}
              size="xs"
              onClick={() => setCommentsOpen((prev) => !prev)}
              title={isZh ? "查看或添加评论" : "Comments"}
              className="gap-1 px-1.5 sm:px-2"
            >
              <MessageSquare size={12} />
              {docComments.length > 0 ? (
                <span className="font-mono text-[11px]">{docComments.length}</span>
              ) : (
                <span className="hidden xl:inline">{isZh ? "评论" : "Comments"}</span>
              )}
            </Button>
          ) : null}

          {!compact && selectedDoc && onReferenceDocInChat ? (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => onReferenceDocInChat(titleDraft || selectedDoc.title)}
              title={isZh ? "在对话中引用此文档" : "Reference doc in chat"}
              className="hidden px-2 xl:inline-flex"
            >
              <AtSign size={12} />
              <span>{isZh ? "引用" : "Cite"}</span>
            </Button>
          ) : null}

          {!compact && selectedLocalDraft && dbState.available === true ? (
            <span className="hidden xl:inline-flex">
              <EmbedTableButton
                databases={dbState.databases}
                defaultProject={selectedLocalDraft.project_group || defaultProject || "~"}
                defaultSpaceId={activeSpaceId}
                compact={compact}
                iconOnly
                onEmbed={handleEmbedTableInDoc}
                onDatabaseCreated={() => void dbState.refresh()}
              />
            </span>
          ) : null}

          {!compact && selectedLocalDraft ? (
            <span className="hidden xl:inline-flex">
              <LazyShareButton
                targetId={selectedLocalDraft.id}
                compact={compact}
                testId="doc-share-button"
                onCreated={() => void syncDrafts(true)}
              >
                <Share2 size={13} strokeWidth={1.8} />
              </LazyShareButton>
            </span>
          ) : !compact && selectedCloudDocSummary && cloudWorkspace ? (
            <div className="hidden items-center gap-0.5 xl:inline-flex">
              <Button
                type="button"
                variant={selectedCloudDocSummary.publicToken ? "secondary" : "ghost"}
                size="xs"
                disabled={cloudShareBusy}
                onClick={() => void handleToggleCloudDocShare()}
                data-testid="cloud-doc-public-share-toggle"
                title={
                  selectedCloudDocSummary.publicToken
                    ? isZh
                      ? "关闭公开只读链接"
                      : "Stop public sharing"
                    : isZh
                      ? "开启公开只读链接并复制"
                      : "Share public read-only link"
                }
                className={cn(
                  "gap-1 px-2",
                  selectedCloudDocSummary.publicToken
                    ? "text-brand"
                    : "text-foreground-muted hover:text-foreground",
                )}
              >
                <Globe size={12} strokeWidth={1.8} />
                <span>
                  {selectedCloudDocSummary.publicToken
                    ? isZh
                      ? "已公开"
                      : "Public"
                    : isZh
                      ? "分享"
                      : "Share"}
                </span>
              </Button>
              {selectedCloudDocSummary.publicToken ? (
                <IconButton
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => void handleCopyCloudDocShareUrl()}
                  aria-label={isZh ? "复制公开链接" : "Copy public link"}
                  title={isZh ? "复制公开链接" : "Copy public link"}
                >
                  {cloudShareCopied ? (
                    <Check size={12} className="text-success" />
                  ) : (
                    <Copy size={12} />
                  )}
                </IconButton>
              ) : null}
            </div>
          ) : null}

          {!compact && selectedLocalDraft ? (
            <span className="hidden xl:inline-flex">
              <HistoryButton
                draftId={selectedLocalDraft.id}
                currentTitle={titleDraft}
                compact={compact}
                iconOnly
                refreshKey={selectedLocalDraft.updated_at}
                onView={(v) => setViewingVersion(v)}
              />
            </span>
          ) : null}

          {selectedDoc ? (
            <ArtifactExportMenu
              kind="doc"
              title={
                (viewingVersion ? viewingVersion.title : titleDraft) ||
                selectedDoc.title ||
                (isZh ? "未命名文档" : "Untitled")
              }
              getContent={async () => {
                if (viewingVersion) return viewingVersion.content;
                if (contentDraft) return contentDraft;
                if (!isCloudOnlyDocId(selectedDoc.id) && selectedDoc.summary_only) {
                  return (await hydrateDraft(selectedDoc)).content;
                }
                return selectedDoc.content || "";
              }}
              isZh={isZh}
              size={compact ? "icon-sm" : "icon-xs"}
              testId="docs-workspace-export-btn"
            />
          ) : null}

          {!compact && selectedDoc ? (
            <IconButton
              variant="ghost"
              size="icon-xs"
              data-testid="docs-workspace-fullscreen-btn"
              onClick={() => setFullscreen((prev) => !prev)}
              aria-label={
                fullscreen
                  ? isZh
                    ? "退出全屏"
                    : "Exit fullscreen"
                  : isZh
                    ? "全屏查看"
                    : "Fullscreen"
              }
              title={
                fullscreen
                  ? isZh
                    ? "退出全屏 (Esc)"
                    : "Exit fullscreen (Esc)"
                  : isZh
                    ? "全屏查看"
                    : "Fullscreen"
              }
            >
              {fullscreen ? (
                <Minimize2 size={13} strokeWidth={1.8} />
              ) : (
                <Maximize2 size={13} strokeWidth={1.8} />
              )}
            </IconButton>
          ) : null}

          {selectedDoc ? (
            <Button
              variant={isDirty ? "default" : "outline"}
              size="xs"
              disabled={!isDirty || saving}
              onClick={() => void handleSave()}
              className={cn(!isDirty && "hidden xl:inline-flex")}
            >
              {saving ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Save size={12} strokeWidth={1.8} />
              )}
              <span>{isZh ? "保存" : "Save"}</span>
            </Button>
          ) : null}

          {/* Consolidated overflow menu on phone, foldable, and narrow desktop panes (< xl) */}
          {selectedDoc ? (
            <Menu>
              <MenuTrigger
                aria-label={isZh ? "更多操作" : "More actions"}
                className={cn(
                  "inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-foreground-muted transition-colors hover:bg-surface-hover hover:text-foreground",
                  !compact && "xl:hidden",
                )}
                data-testid="artifacts-mobile-more-menu"
              >
                <MoreHorizontal size={16} strokeWidth={1.8} />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem onClick={() => setCommentsOpen((prev) => !prev)}>
                  <MessageSquare size={13} />
                  <span>
                    {isZh ? "评论" : "Comments"}
                    {docComments.length > 0 ? ` (${docComments.length})` : ""}
                  </span>
                </MenuItem>
                {onReferenceDocInChat ? (
                  <MenuItem
                    onClick={() =>
                      onReferenceDocInChat(titleDraft || selectedDoc.title)
                    }
                  >
                    <AtSign size={13} />
                    <span>{isZh ? "在对话中引用" : "Cite in chat"}</span>
                  </MenuItem>
                ) : null}
                {onSpawnTaskFromDoc ? (
                  <MenuItem
                    onClick={() =>
                      void onSpawnTaskFromDoc({
                        title: titleDraft.trim() || selectedDoc.title,
                        notes: isZh
                          ? `来源于产出文档「${titleDraft.trim() || selectedDoc.title}」`
                          : `Spawned from doc "${titleDraft.trim() || selectedDoc.title}"`,
                        draftId: isCloudOnlyDocId(selectedDoc.id)
                          ? undefined
                          : selectedDoc.id,
                        cloudSourceId: selectedDoc.cloud_id ?? undefined,
                      })
                    }
                  >
                    <CheckSquare size={13} />
                    <span>{isZh ? "基于文档建任务" : "Spawn task"}</span>
                  </MenuItem>
                ) : null}
                {selectedCloudDocSummary && cloudWorkspace ? (
                  <>
                    <MenuSeparator />
                    <MenuItem onClick={() => void handleToggleCloudDocShare()}>
                      <Globe size={13} />
                      <span>
                        {selectedCloudDocSummary.publicToken
                          ? isZh
                            ? "关闭公开分享"
                            : "Stop public sharing"
                          : isZh
                            ? "开启公开分享并复制"
                            : "Share public link"}
                      </span>
                    </MenuItem>
                    {selectedCloudDocSummary.publicToken ? (
                      <MenuItem onClick={() => void handleCopyCloudDocShareUrl()}>
                        <Copy size={13} />
                        <span>{isZh ? "复制公开链接" : "Copy public link"}</span>
                      </MenuItem>
                    ) : null}
                  </>
                ) : null}
                <MenuSeparator />
                <MenuItem
                  variant="destructive"
                  onClick={() => {
                    void handleDeleteDoc(selectedDoc.id);
                    setMobileDocOpen(false);
                  }}
                >
                  <Trash2 size={13} />
                  <span>{isZh ? "删除文档" : "Delete doc"}</span>
                </MenuItem>
              </MenuPopup>
            </Menu>
          ) : null}
        </div>
      </div>

      {/* Compact doc switcher strip ONLY in desktop `stage` mode (never on phone `nav` mode) */}
      {surface === "stage" && scopedDrafts.length > 0 ? (
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border-outline bg-background px-3 py-1.5">
          {sourceTerminalId &&
          threadDrafts.length > 0 &&
          drafts.length > threadDrafts.length ? (
            <ActionChip
              active={stageScope === "all"}
              onClick={() => {
                const nextScope = stageScope === "thread" ? "all" : "thread";
                setStageScope(nextScope);
                const nextList = nextScope === "all" ? drafts : threadDrafts;
                if (!nextList.some((d) => d.id === selectedId)) {
                  setSelectedId(nextList[0]?.id ?? null);
                }
              }}
              className="shrink-0 rounded-md px-2 py-0.5 text-[11px]"
            >
              {stageScope === "all"
                ? isZh
                  ? `仅当前 (${threadDrafts.length})`
                  : `Thread (${threadDrafts.length})`
                : isZh
                  ? `全部 (${drafts.length})`
                  : `All (${drafts.length})`}
            </ActionChip>
          ) : null}
          {scopedDrafts.slice(0, 8).map((doc) => {
            const active = doc.id === selectedId;
            return (
              <ActionChip
                key={doc.id}
                active={active}
                onClick={() => setSelectedId(doc.id)}
                className={cn(
                  "max-w-[160px] shrink-0 truncate rounded-md px-2 py-0.5",
                  active
                    ? "border-border-outline bg-surface text-foreground shadow-xs"
                    : "border-transparent bg-transparent text-foreground-muted hover:bg-transparent hover:text-foreground",
                )}
              >
                {doc.title || (isZh ? "未命名文档" : "Untitled")}
              </ActionChip>
            );
          })}
        </div>
      ) : null}

      {selectedLocalDraft && viewingVersion ? (
        <div className="shrink-0 px-3 pt-2">
          <VersionBanner
            draftId={selectedLocalDraft.id}
            version={viewingVersion}
            currentTitle={titleDraft}
            compact={compact}
            onBack={() => setViewingVersion(null)}
            onRestored={(restored) => {
              setViewingVersion(null);
              setTitleDraft(restored.title);
              setContentDraft(restored.content);
              setDrafts((prev) => {
                const next = [
                  restored,
                  ...prev.filter((d) => d.id !== restored.id),
                ].sort((a, b) => b.updated_at - a.updated_at);
                onDraftsChanged?.(next.filter((d) => !d.archived));
                return next;
              });
            }}
          />
        </div>
      ) : null}

      {error ? (
        <div className="mx-4 mt-3 rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">
          {error}
        </div>
      ) : null}

      {/* Main editor / preview / canvas content */}
      {!selectedDoc ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-background text-foreground-muted">
            <FileText size={20} strokeWidth={1.6} />
          </div>
          <div className="text-sm font-medium text-foreground">
            {loading
              ? isZh
                ? "正在同步产出…"
                : "Syncing Artifacts…"
              : surface === "stage"
                ? isZh
                  ? `当前对话（${activeTaskRef}）暂无关联产出`
                  : `No Artifacts linked to ${activeTaskRef}`
                : isZh
                  ? "还没有产出"
                  : "No Artifacts yet"}
          </div>
          <div className="max-w-xs text-xs leading-relaxed text-foreground-muted">
            {surface === "stage"
              ? isZh
                ? "为当前对话新建文档或方案，它会自动关联到此对话。"
                : "Create a doc or spec here and it will stay linked to this conversation."
              : isZh
                ? "创建一个 Markdown 文档记录方案、规格或会议纪要，并可随时切到画布视图预览结构。"
                : "Create a Markdown doc for specs, plans, or notes, and switch to Canvas anytime to inspect its structure."}
          </div>
          {!loading ? (
            <Button variant="default" size="sm" onClick={() => void handleCreateDoc()}>
              <Plus size={14} strokeWidth={2} />
              <span>{isZh ? "新建产出" : "New Artifact"}</span>
            </Button>
          ) : null}
        </div>
      ) : isHydratingSelectedDoc && !viewingVersion ? (
        <div
          data-testid="docs-workspace-hydrating"
          className="flex min-h-0 flex-1 items-center justify-center gap-2 text-xs text-foreground-muted"
        >
          <Loader2 size={14} className="animate-spin" />
          <span>{isZh ? "正在加载完整内容…" : "Loading full content…"}</span>
        </div>
      ) : viewMode === "canvas" ? (
        <div className="min-h-0 flex-1">
          <LiveCanvasStage
            taskRef={activeTaskRef}
            version={selectedDoc.project_group || "Doc"}
            artboards={canvasArtboards}
            syncState={isDirty ? "updating" : "synced"}
            onSendInstruction={onSendCanvasInstruction}
          />
        </div>
      ) : viewMode === "preview" ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
          <div className="mx-auto max-w-[740px]">
            <h1 className="odk-selectable mb-3 text-xl font-semibold text-foreground">
              {(viewingVersion ? viewingVersion.title : titleDraft) ||
                (isZh ? "未命名文档" : "Untitled Doc")}
            </h1>
            {selectedLocalDraft && tagsSupported && !viewingVersion ? (
              <div className="mb-4">
                <TagEditor
                  tags={selectedLocalDraft.tags ?? []}
                  inlineTags={selectedLocalDraft.inline_tags ?? []}
                  allPaths={allTagPaths}
                  compact={compact}
                  onChange={handleSelectedDocTagsChange}
                />
              </div>
            ) : null}
            {previewBody}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3.5 py-3 sm:px-5 sm:py-4">
          <Input
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            placeholder={isZh ? "文档标题…" : "Document title…"}
            className="border-transparent bg-transparent px-1 text-base font-semibold shadow-none focus-visible:border-border-outline focus-visible:bg-surface"
          />
          {selectedLocalDraft && tagsSupported ? (
            <TagEditor
              tags={selectedLocalDraft.tags ?? []}
              inlineTags={selectedLocalDraft.inline_tags ?? []}
              allPaths={allTagPaths}
              compact={compact}
              onChange={handleSelectedDocTagsChange}
            />
          ) : null}
          <Textarea
            value={contentDraft}
            onChange={(e) => setContentDraft(e.target.value)}
            placeholder={
              isZh
                ? "使用 Markdown 编写文档内容（⌘S 保存到 Hub）…"
                : "Write Markdown content (⌘S to save to Hub)…"
            }
            className="min-h-[320px] flex-1 resize-none border-border-outline bg-background/50 font-mono text-[13px] leading-relaxed"
          />
        </div>
      )}
      {/* Fullscreen review dialog (accessible from both stage and nav modes) */}
      <Dialog
        open={fullscreen}
        onOpenChange={setFullscreen}
        className="w-[96vw] max-w-[96vw]"
        data-testid="docs-workspace-fullscreen-dialog"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {viewMode === "canvas" ? (
              <Layers size={15} strokeWidth={1.75} className="text-foreground-muted" />
            ) : (
              <FileText size={15} strokeWidth={1.75} className="text-foreground-muted" />
            )}
            <span className="truncate">
              {titleDraft || selectedDoc?.title || (isZh ? "未命名文档" : "Untitled Doc")}
            </span>
          </DialogTitle>
        </DialogHeader>
        <DialogBody flush className="flex h-[82dvh] flex-col overflow-hidden sm:h-[86vh]">
          {viewMode === "canvas" ? (
            <LiveCanvasStage
              title={titleDraft || selectedDoc?.title || (isZh ? "线稿画布" : "Wireframe Canvas")}
              taskRef={activeTaskRef}
              artboards={canvasArtboards}
              onSendInstruction={onSendCanvasInstruction}
              hideFullscreenButton
              className="h-full"
            />
          ) : (
            <div className="h-full overflow-y-auto px-5 py-5 sm:px-8 sm:py-6">
              <div className="mx-auto max-w-[780px]">{previewBody}</div>
            </div>
          )}
        </DialogBody>
      </Dialog>
      {/* Collapsible Comments Drawer for current Output/Doc */}
      {selectedDoc && commentsOpen ? (
        <div className="shrink-0 border-t border-border-outline bg-background px-4 py-3">
          <div className="mb-2 flex items-center justify-between text-xs font-medium text-foreground-secondary">
            <span>
              {isZh ? `评论 (${docComments.length})` : `Comments (${docComments.length})`}
            </span>
            {selectedDoc.origin !== "local" ? (
              <Badge variant="info" size="sm">
                <Cloud size={10} className="mr-1" />
                {selectedDoc.origin === "cloud"
                  ? isZh
                    ? "云端文档"
                    : "Cloud Doc"
                  : isZh
                    ? "已同步云端"
                    : "Synced"}
              </Badge>
            ) : null}
          </div>
          {docComments.length > 0 ? (
            <div className="mb-2.5 flex max-h-[140px] flex-col gap-1.5 overflow-y-auto">
              {docComments.map((c) => (
                <div
                  key={c.id}
                  className="flex items-start justify-between gap-2 rounded-lg border border-border-outline bg-surface px-2.5 py-1.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-medium text-foreground">
                      {c.author_name || (isZh ? "我" : "Me")}
                    </span>
                    <p className="mt-0.5 whitespace-pre-wrap text-foreground-secondary">
                      {c.body}
                    </p>
                  </div>
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => void handleDeleteDocComment(c.id)}
                    aria-label={isZh ? "删除评论" : "Delete comment"}
                  >
                    <Trash2 size={11} />
                  </IconButton>
                </div>
              ))}
            </div>
          ) : null}
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <Input
                size="sm"
                value={commentInput}
                onChange={(e) => setCommentInput(e.target.value)}
                onKeyDown={(e) => {
                  if (isImeComposingEvent(e)) return;
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void handleSubmitDocComment();
                  }
                }}
                placeholder={isZh ? "写一条评论，回车发送…" : "Add a comment…"}
              />
            </div>
            <Button
              variant="default"
              size="xs"
              disabled={commentBusy || !commentInput.trim()}
              onClick={() => void handleSubmitDocComment()}
            >
              <Send size={11} />
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );

  // Compact stage mode: return editor directly
  if (surface === "stage") {
    return (
      <div
        data-testid="precision-docs-stage"
        className="flex h-full min-h-0 flex-col bg-surface font-sans text-foreground"
      >
        {editorPane}
      </div>
    );
  }

  // Full-page `nav` mode: Coss UI CardFrame muted header with Notes / Docs / Tables switcher
  return (
    <div
      data-testid="precision-docs-canvas-workspace"
      className="flex h-full min-h-0 flex-col bg-background-secondary font-sans text-foreground"
    >
      {/* 48px Coss CardFrame header (hidden while reading a doc full-screen on mobile) */}
      {!isMobileNavReader ? (
      <div
        data-testid="artifacts-workspace-header"
        data-tauri-drag-region={tauriDesktop ? true : undefined}
        className="flex h-12 shrink-0 select-none items-center justify-between gap-2 px-3 sm:px-4"
        style={
          (tauriDesktop ? { WebkitAppRegion: "drag" } : undefined) as
            | React.CSSProperties
            | undefined
        }
      >
        <div
          className="scrollbar-hidden flex min-w-0 items-center gap-2 overflow-x-auto"
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          <SegmentedControl size="sm" className="shrink-0">
            <SegmentedControlItem
              data-testid="artifacts-mode-notes"
              aria-pressed={workspaceMode === "notes"}
              onClick={() => handleSelectWorkspaceMode("notes")}
              className="gap-1.5 px-2.5 text-xs"
            >
              <Lightbulb size={12.5} strokeWidth={1.85} />
              <span>{isZh ? "闪念" : "Memos"}</span>
              <span className="font-mono text-[11px] opacity-65">
                {activeMemoHubDrafts.length}
              </span>
            </SegmentedControlItem>
            <SegmentedControlItem
              data-testid="artifacts-mode-docs"
              aria-pressed={workspaceMode === "docs"}
              onClick={() => handleSelectWorkspaceMode("docs")}
              className="gap-1.5 px-2.5 text-xs"
            >
              <FileText size={12.5} strokeWidth={1.85} />
              <span>{isZh ? "文档" : "Docs"}</span>
              <span className="font-mono text-[11px] opacity-65">
                {unifiedDrafts.length}
              </span>
            </SegmentedControlItem>
            {dbState.available !== false ? (
              <SegmentedControlItem
                data-testid="artifacts-mode-tables"
                aria-pressed={workspaceMode === "tables"}
                onClick={() => handleSelectWorkspaceMode("tables")}
                className="gap-1.5 px-2.5 text-xs"
              >
                <Table2 size={12.5} strokeWidth={1.85} />
                <span>{isZh ? "多维表" : "Databases"}</span>
                {dbState.databases.length > 0 ? (
                  <span className="font-mono text-[11px] opacity-65">
                    {dbState.databases.length}
                  </span>
                ) : null}
              </SegmentedControlItem>
            ) : null}
            <SegmentedControlItem
              data-testid="artifacts-mode-open-artifacts"
              aria-pressed={workspaceMode === "open-artifacts"}
              onClick={() => handleSelectWorkspaceMode("open-artifacts")}
              className="gap-1.5 px-2.5 text-xs"
            >
              <Sparkles size={12.5} strokeWidth={1.85} />
              <span>{isZh ? "PPT 与画布" : "Studio"}</span>
            </SegmentedControlItem>
          </SegmentedControl>
        </div>

        <div
          className="flex shrink-0 items-center gap-1.5"
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          {cloudConnected && !compact ? (
            <span
              data-testid="artifacts-cloud-status"
              className="hidden items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium text-foreground-muted sm:inline-flex"
            >
              <Cloud size={12} className="shrink-0 text-brand" />
              <span>{isZh ? "云端已连接" : "Cloud synced"}</span>
            </span>
          ) : null}
          <IconButton
            variant="ghost"
            size="icon-sm"
            onClick={() => {
              void syncDrafts(true);
              if (dbState.available !== false) void dbState.refresh();
              setOaRefreshNonce((n) => n + 1);
            }}
            aria-label={isZh ? "刷新" : "Refresh"}
            title={isZh ? "刷新" : "Refresh"}
            className="text-foreground-muted hover:text-foreground"
          >
            <RotateCcw size={14} strokeWidth={1.8} />
          </IconButton>
          {compact && workspaceMode === "docs" ? (
            <Button
              variant="primary"
              size="xs"
              disabled={saving}
              onClick={() => void handleCreateDoc()}
              data-testid="precision-new-doc-btn"
              aria-label={isZh ? "新建文档" : "New doc"}
              className="h-8 w-8 gap-1 px-0 sm:w-auto sm:px-2.5"
            >
              <Plus size={14} strokeWidth={2.1} />
              <span className="hidden sm:inline">
                {isZh ? "新建文档" : "New doc"}
              </span>
            </Button>
          ) : compact && workspaceMode === "tables" && !tableDetailOpen ? (
            <Button
              variant="primary"
              size="xs"
              onClick={() => setTableCreateNonce((n) => n + 1)}
              data-testid="precision-new-table-btn"
              aria-label={isZh ? "新建表格" : "New table"}
              className="h-8 w-8 gap-1 px-0 sm:w-auto sm:px-2.5"
            >
              <Plus size={14} strokeWidth={2.1} />
              <span className="hidden sm:inline">
                {isZh ? "新建表格" : "New table"}
              </span>
            </Button>
          ) : null}
        </div>
      </div>
      ) : null}

      {/* Flush inner rounded-t-xl pure white CardPanel (matches Chat & Tasks frame) */}
      <div className="-mx-px -mb-px flex min-h-0 flex-1 overflow-hidden rounded-t-xl border-t border-border-outline bg-surface shadow-xs">
        {workspaceMode === "notes" ? (
          <div
            data-testid="precision-notes-browser"
            className="flex min-h-0 min-w-0 flex-1 overflow-hidden"
          >
            <DraftsBrowser
              drafts={memoHubDrafts}
              loading={loading}
              smartView={notesSmartView}
              compact={compact}
              activeMachineId={activeMachineId}
              dbAvailable={dbState.available === true}
              dbCount={dbState.databases.length}
              project={notesProject}
              tag={notesTag}
              selectedDate={notesDate}
              composerFocusNonce={composerFocusNonce}
              onOpenTables={() => handleSelectWorkspaceMode("tables")}
              onSmartViewChange={setNotesSmartView}
              onProjectChange={setNotesProject}
              onTagChange={setNotesTag}
              onDateChange={setNotesDate}
              copiedId={copiedId}
              onQuickCreate={handleQuickCreateNote}
              onCopy={handleCopyNote}
              onArchive={handleArchiveNote}
              onDelete={(draft) => handleDeleteDoc(draft.id)}
              onInlineEdit={handleInlineEditNote}
              onAppend={handleAppendNote}
              onShareCreated={() => void syncDrafts(true)}
              onTurnIntoTodo={handleTurnNoteIntoTodo}
              onPromoteToDoc={handlePromoteMemoToDoc}
              onOpenStage={(draft) => {
                setSelectedId(draft.id);
                setMobileDocOpen(true);
                setViewMode("canvas");
                handleSelectWorkspaceMode("docs");
              }}
              onSend={
                onReferenceDocInChat
                  ? (draft) =>
                      onReferenceDocInChat(
                        draft.title ||
                          (draft.summary_only
                            ? (draft.content_preview ?? draft.content)
                            : draft.content
                          ).slice(0, 60),
                      )
                  : undefined
              }
            />
          </div>
        ) : workspaceMode === "tables" ? (
          <div
            data-testid="precision-tables-pane"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            <DatabasesPane
              databases={dbState.databases}
              loading={dbState.loading}
              error={dbState.error}
              defaultProject={defaultProject || "~"}
              defaultSpaceId={activeSpaceId}
              compact={compact}
              createNonce={tableCreateNonce}
              hideCreateButton
              onRefresh={() => void dbState.refresh()}
              openRequest={dbOpenRequest}
              onOpenChange={setTableDetailOpen}
            />
          </div>
        ) : workspaceMode === "open-artifacts" ? (
          <div
            data-testid="precision-open-artifacts-pane"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            <OpenArtifactsPane
              isZh={isZh}
              activeSpaceId={activeSpaceId}
              sourceTerminalId={sourceTerminalId}
              refreshNonce={oaRefreshNonce}
              onSendToAgent={
                onSendCanvasInstruction
                  ? (text) => onSendCanvasInstruction(text, "Open Artifact")
                  : undefined
              }
            />
          </div>
        ) : compact && !mobileDocOpen ? (
          /* Mobile list-first searchable document browser (replaces cramped horizontal chip strip) */
          <div
            data-testid="artifacts-mobile-doc-list"
            className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface"
          >
            <div className="shrink-0 border-b border-border-outline/70 px-3 py-2">
              <SearchInput
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  isZh
                    ? `搜索 ${unifiedDrafts.length} 篇文档…`
                    : `Search ${unifiedDrafts.length} docs…`
                }
              />
            </div>
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
              {loading && filteredDrafts.length === 0 ? (
                <div className="flex items-center justify-center gap-2 py-12 text-xs text-foreground-muted">
                  <Loader2 size={14} className="animate-spin" />
                  <span>{isZh ? "正在同步文档…" : "Syncing docs…"}</span>
                </div>
              ) : filteredDrafts.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-xs text-foreground-muted">
                  <span>
                    {search.trim()
                      ? isZh
                        ? "没有匹配的文档"
                        : "No matching docs"
                      : isZh
                        ? "暂无文档"
                        : "No docs yet"}
                  </span>
                </div>
              ) : (
                filteredDrafts.map((doc) => {
                  const snippet = excerptFromMarkdown(
                    doc.summary_only
                      ? (doc.content_preview ?? doc.content ?? "")
                      : (doc.content || ""),
                    90,
                  );
                  return (
                    <UnstyledAction
                      key={doc.id}
                      onClick={() => {
                        setSelectedId(doc.id);
                        setViewMode("preview");
                        setMobileDocOpen(true);
                      }}
                      className="flex w-full flex-col gap-1 border-b border-border-outline/70 px-4 py-3 text-left transition-colors hover:bg-surface-hover/40 active:bg-surface-hover/60"
                    >
                      <div className="line-clamp-1 font-sans text-[14px] font-medium leading-snug text-foreground">
                        {doc.title || (isZh ? "未命名文档" : "Untitled Doc")}
                      </div>
                      {snippet ? (
                        <div className="line-clamp-1 text-[12px] leading-snug text-foreground-muted">
                          {snippet}
                        </div>
                      ) : null}
                      <div className="mt-0.5 flex items-center gap-2 text-[11px] text-foreground-muted">
                        {doc.origin !== "local" ? (
                          <span className="inline-flex shrink-0 items-center gap-0.5 text-brand">
                            <Cloud size={10} />
                            <span>
                              {doc.origin === "cloud"
                                ? isZh
                                  ? "云端"
                                  : "Cloud"
                                : isZh
                                  ? "已同步"
                                  : "Synced"}
                            </span>
                          </span>
                        ) : null}
                        {doc.project_group ? (
                          <span className="max-w-[120px] truncate rounded bg-surface-muted px-1.5 py-0 font-mono text-[10px] text-foreground-secondary">
                            {doc.project_group}
                          </span>
                        ) : null}
                        <span className="ml-auto shrink-0 font-mono text-[10.5px]">
                          {formatShortDate(doc.updated_at)}
                        </span>
                      </div>
                    </UnstyledAction>
                  );
                })
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Left docs list column (hidden on phone compact; crisp divider & generous width) */}
            {!compact ? (
              <aside className="flex w-[248px] shrink-0 flex-col border-r border-border bg-background-secondary/45 md:w-[268px] lg:w-[296px]">
          <div className="border-b border-border/70 p-2.5">
            <SearchInput
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isZh ? "搜索文档…" : "Search docs…"}
            />
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2">
            {loading && drafts.length === 0 ? (
              <div className="flex items-center gap-2 px-2 py-4 text-xs text-foreground-muted">
                <Loader2 size={13} className="animate-spin" />
                <span>{isZh ? "正在加载…" : "Loading…"}</span>
              </div>
            ) : filteredDrafts.length === 0 ? (
              <div className="px-2 py-6 text-center text-xs text-foreground-muted">
                {search.trim()
                  ? isZh
                    ? "没有匹配的文档"
                    : "No matching docs"
                  : isZh
                    ? "暂无文档"
                    : "No docs yet"}
              </div>
            ) : (
              filteredDrafts.map((doc) => {
                const active = doc.id === selectedId;
                return (
                  <div
                    key={doc.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedId(doc.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedId(doc.id);
                      }
                    }}
                    className={cn(
                      "group relative flex w-full cursor-pointer flex-col rounded-lg border px-2.5 py-2 text-left transition-colors",
                      active
                        ? "border-border-outline bg-surface text-foreground shadow-xs"
                        : "border-transparent bg-transparent text-foreground-secondary hover:bg-surface-hover/50 hover:text-foreground",
                    )}
                  >
                    <div className="min-w-0 w-full">
                      <div className="line-clamp-2 text-[13px] font-medium leading-snug">
                        {doc.title || (isZh ? "未命名文档" : "Untitled Doc")}
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-[11px] text-foreground-muted">
                        {doc.origin !== "local" ? (
                          <span
                            className="inline-flex shrink-0 items-center text-brand"
                            title={
                              doc.origin === "cloud"
                                ? isZh
                                  ? "云端文档"
                                  : "Cloud doc"
                                : isZh
                                  ? "已同步云端"
                                  : "Synced to Cloud"
                            }
                          >
                            <Cloud size={11} />
                          </span>
                        ) : null}
                        {doc.project_group ? (
                          <span className="min-w-0 truncate">
                            {doc.project_group}
                          </span>
                        ) : null}
                        <span className="ml-auto shrink-0 font-mono text-[10.5px]">
                          {formatShortDate(doc.updated_at)}
                        </span>
                      </div>
                    </div>
                    <IconButton
                      variant="ghost"
                      size="icon-xs"
                      aria-label={isZh ? "删除文档" : "Delete doc"}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteDoc(doc.id);
                      }}
                      className="absolute right-1.5 top-1.5 hidden h-6 w-6 bg-surface/95 text-foreground-muted shadow-2xs transition-opacity hover:bg-danger/10 hover:text-danger [@media(hover:hover)]:group-hover:inline-flex"
                      title={isZh ? "删除文档" : "Delete doc"}
                    >
                      <Trash2 size={12} />
                    </IconButton>
                  </div>
                );
              })
            )}
          </div>
              </aside>
            ) : null}

            {editorPane}
          </>
        )}
      </div>
    </div>
  );
}

export default PrecisionDocsCanvasWorkspace;
