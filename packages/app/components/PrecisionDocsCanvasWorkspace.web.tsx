import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import {
  AtSign,
  CheckSquare,
  Copy,
  Eye,
  FileText,
  Globe,
  GlobeLock,
  History,
  Layers,
  Loader2,
  Maximize2,
  MessageSquareText,
  Pencil,
  Plus,
  Share2,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  addItemComment,
  appendDraft,
  createDraftDatabase,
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
  draftDisplayTitle,
  flattenTagPaths,
  hubSupportsTags,
  isMemoDraft,
  type DraftSmartView,
} from "@/lib/draftTags";
import { useI18n } from "@/lib/i18n";
import { formatInboxTime } from "@/lib/imInboxModel";
import { useOdkUiStore } from "@/lib/odkUiStore";
import {
  createOpenArtifact,
  getOpenArtifactTypeMeta,
  listOpenArtifacts,
  type OpenArtifactInfo,
  type OpenArtifactType,
} from "@/lib/openArtifactsApi";
import { convertMarkdownToOpenArtifactDoc } from "@/lib/openArtifactsBroker";
import {
  buildOutputs,
  filterOutputs,
  outputKeyOf,
  outputCardMeta,
  outputRowMeta,
  type OutputItem,
} from "@/lib/outputsList";
import { showNotice } from "@/lib/workspaceToast";
import {
  hydrateDraft,
  mergeSummaryDraftsWithHydrated,
} from "@/lib/usePrecisionHubState";
import { ArtifactFrame } from "./ArtifactFrame.web";
import { DraftArtifactPreview } from "./DraftArtifactPreview.web";
import { ArtifactExportMenuItems, useArtifactExport } from "./ArtifactExportMenu.web";
import { OpenArtifactStage } from "./OpenArtifactStage.web";
import { OutputCover } from "./OutputCover.web";
import {
  NewOutputMenu,
  OUTPUT_FILTERS,
  OutputChatAction,
  type OutputMade,
  type OutputMaker,
  OutputPicture,
  OutputsEmpty,
} from "./PrecisionOutputsParts.web";
import { TaskCommentDock, TaskPortrait } from "./PrecisionTaskDetailParts.web";
import { TaskCommentComposer } from "./TaskCommentComposer.web";
import { DatabaseView } from "./draftdb/DatabaseView.web";
import { LazyShareButton } from "./draftdb/ShareControl.web";
import { useDraftDatabases } from "./draftdb/useDraftDatabases";
import { DraftHistoryPanel, VersionBanner } from "./draftdb/VersionHistory.web";
import { DraftsBrowser } from "./drafts/DraftsBrowser.web";
import { EmbedTableButton } from "./drafts/EmbedTableButton.web";
import { MemoDetail } from "./drafts/MemoDetail.web";
import { TagEditor } from "./drafts/TagEditor.web";
import {
  LiveCanvasStage,
  type CanvasArtboard,
} from "./LiveCanvasStage.web";
import { CloudHtmlContent } from "./CloudHtmlContent.web";
import { renderSafeMarkdownHtml } from "./PrecisionChatPane.web";
import "./PrecisionChatPane.css";
import {
  ActionChip,
  Badge,
  Button,
  ConfirmDeleteDialog,
  DetailBar,
  DetailBarAction,
  DetailBarButton,
  DetailBarMenu,
  DetailBody,
  DetailPanel,
  DetailSaveState,
  DetailTitle,
  DetailTitleField,
  Dialog,
  DialogBody,
  DialogHeader,
  DialogTitle,
  FilterChips,
  IconButton,
  ListBody,
  ListDetailPage,
  ListHeader,
  ListTile,
  ListTiles,
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
  Textarea,
  UnstyledAction,
  usePageFrame,
  useConfirmDelete,
} from "@/components/odk-ui";

/** What is open besides a doc, which `selectedId` has. */
interface OpenOutput {
  source: "memo" | "table" | "open-artifact";
  id: string;
  viewId?: string;
  /** The doc it was opened from: the way back leads there. */
  fromDocId?: string;
}

export interface PrecisionDocsCanvasWorkspaceProps {
  /** `"nav"`: the 产出 page, everything made in one list. `"stage"`: a chat's side panel, docs only. */
  surface?: "nav" | "stage";
  /** Who made it, by the conversation or the agent it came from; null when neither is there. */
  makerOf?: (terminalId: string | null, botId: string | null) => OutputMaker | null;
  /** Opens the conversation something came from (only the 产出 page; in a chat it is this one). */
  onOpenThread?: (threadId: string) => void;
  /** The side panel on a phone (`"stage"`). */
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
  /** Imperative one-shot doc focus target (e.g. clicking an in-app Cloud doc link). */
  focusedDocId?: string | null;
  focusedDocSeq?: number;
  /** Spawn a task linked back to the current Output/Doc (mirrors Cloud `sourceId`). */
  onSpawnTaskFromDoc?: (input: {
    title: string;
    notes: string;
    draftId?: string;
    cloudSourceId?: string;
  }) => Promise<void> | void;
}

type DocViewMode = "edit" | "preview" | "canvas";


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
            <ArtifactFrame
              title={activeBoard?.label || embedRef.title}
              html={activeBoard?.srcDoc}
              src={activeRawBoard?.url}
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
  makerOf,
  onOpenThread,
  compact: compactStage = false,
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
  focusedDocId,
  focusedDocSeq = 0,
  onSpawnTaskFromDoc,
}: PrecisionDocsCanvasWorkspaceProps) {
  const { locale, t } = useI18n();
  const isZh = locale === "zh-CN";
  const onPage = surface === "nav";
  const { density: pageDensity } = usePageFrame();
  const density = onPage ? pageDensity : compactStage ? "touch" : "dense";
  /** Sized for a finger, with sheets in place of popovers. */
  const compact = density === "touch";
  const filter = useOdkUiStore((s) => s.outputsFilter);
  const setFilter = useOdkUiStore((s) => s.setOutputsFilter);

  // The memos' own filters
  const [notesSmartView, setNotesSmartView] = useState<DraftSmartView>("all");
  const [notesProject, setNotesProject] = useState<string | null>(null);
  const [notesTag, setNotesTag] = useState<string | null>(null);
  const [notesDate, setNotesDate] = useState<string | null>(null);
  const [composerFocusNonce, setComposerFocusNonce] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const [openOther, setOpenOther] = useState<OpenOutput | null>(null);
  const [creating, setCreating] = useState(false);
  const lastFocusedDocSeqRef = useRef<number>(0);
  const [viewingVersion, setViewingVersion] = useState<DraftVersion | null>(null);

  const [drafts, setDrafts] = useState<DraftInfo[]>(() =>
    initialDrafts ? [...initialDrafts] : [],
  );
  const [loading, setLoading] = useState<boolean>(!initialDrafts);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(
    onPage ? null : (initialDrafts?.[0]?.id ?? null),
  );
  const [pickedViewMode, setViewMode] = useState<DocViewMode>("preview");
  const [stageScope, setStageScope] = useState<"thread" | "all">("thread");
  const [fullscreen, setFullscreen] = useState(false);
  const [deletingDoc, setDeletingDoc] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [upgradingToDoc, setUpgradingToDoc] = useState(false);
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);

  const dbState = useDraftDatabases(onPage, undefined, activeSpaceId);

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
      .filter((d) => !d.archived)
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
      return onPage ? null : (visible[0]?.id ?? null);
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
            : activeOnly;
        setSelectedId((prev) => {
          if (
            keepSelection &&
            prev &&
            (isCloudOnlyDocId(prev) || visible.some((d) => d.id === prev))
          ) {
            return prev;
          }
          return onPage ? null : (visible[0]?.id ?? null);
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

  const openDocRef = useRef<(id: string) => void>(() => {});
  useEffect(() => {
    if (!focusedDocId || !focusedDocSeq) return;
    if (focusedDocSeq === lastFocusedDocSeqRef.current) return;
    lastFocusedDocSeqRef.current = focusedDocSeq;
    openDocRef.current(focusedDocId);
  }, [focusedDocId, focusedDocSeq]);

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
      openDocRef.current(updated.id);
    },
    [isZh, onDraftsChanged],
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

  const selectedDoc = useMemo((): UnifiedDocDraft | null => {
    if (!selectedId) return null;
    const listed = scopedDrafts.find((d) => d.id === selectedId);
    if (listed) return listed;
    // One cut down to a line counts as a memo in the list; it stays open as the doc it was
    const cut = activeHubDrafts.find((d) => d.id === selectedId);
    return cut ? { ...cut, origin: cut.cloud_id ? "synced" : "local" } : null;
  }, [activeHubDrafts, scopedDrafts, selectedId]);
  const selectedDocIdRef = useRef<string | null>(null);
  selectedDocIdRef.current = selectedDoc?.id ?? null;

  const [cloudShareBusy, setCloudShareBusy] = useState(false);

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
        const copied = await navigator.clipboard.writeText(res.shareUrl).then(
          () => true,
          () => false,
        );
        showNotice(
          copied
            ? isZh
              ? "已公开，链接已复制"
              : "Public now, link copied"
            : isZh
              ? "已公开"
              : "Public now",
        );
      }
    } finally {
      setCloudShareBusy(false);
    }
  }, [cloudShareBusy, cloudWorkspace, isZh, selectedCloudDocSummary]);

  const handleCopyCloudDocShareUrl = useCallback(async () => {
    if (!cloudWorkspace || !selectedCloudDocSummary?.publicToken) return;
    const url = `${cloudWorkspace.baseUrl}/s/${encodeURIComponent(selectedCloudDocSummary.publicToken)}`;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(url).then(
        () => showNotice(isZh ? "链接已复制" : "Link copied"),
        () => {},
      );
    }
  }, [cloudWorkspace, isZh, selectedCloudDocSummary]);

  // Sync editor buffers when switching selected doc; auto-open Canvas for wireframe docs
  useEffect(() => {
    setViewingVersion(null);
    setHistoryOpen(false);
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

  const { confirmDelete, confirmDeleteDialog } = useConfirmDelete();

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
      if (selectedDocIdRef.current === selectedDoc.id) setSavedAt(Date.now());
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      const message = isZh
        ? `「${titleDraft.trim() || selectedDoc.title}」没有保存：${reason}`
        : `“${titleDraft.trim() || selectedDoc.title}” was not saved: ${reason}`;
      // The doc may have been left: then its own page can't say so
      if (selectedDocIdRef.current === selectedDoc.id) setError(message);
      else showNotice(message, { tone: "error" });
    } finally {
      setSaving(false);
    }
  }, [contentDraft, isDirty, isZh, onDraftsChanged, saving, selectedDoc, titleDraft]);

  // Leaving a doc keeps what was typed
  const saveBeforeLeaving = useRef(() => {});
  saveBeforeLeaving.current = () => {
    if (isDirty) void handleSave();
  };
  useEffect(() => () => saveBeforeLeaving.current(), []);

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
      if (onPage) openDocRef.current(created.id);
      else setSelectedId(created.id);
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
          setSelectedId(onPage ? null : (next[0]?.id ?? null));
        }
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };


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

  const handleUpgradeMarkdownToOpenArtifactDoc = useCallback(async () => {
    if (!selectedLocalDraft || upgradingToDoc) return;
    setUpgradingToDoc(true);
    setError(null);
    try {
      const md = contentDraft || selectedLocalDraft.content || "";
      const docTitle =
        (titleDraft || selectedLocalDraft.title || "").trim() ||
        (isZh ? "协作文档" : "Collaborative Doc");
      const created = await convertMarkdownToOpenArtifactDoc({
        title: docTitle,
        markdown: md,
        spaceId: selectedLocalDraft.space_id || activeSpaceId || undefined,
        tags: selectedLocalDraft.tags,
        projectGroup: selectedLocalDraft.project_group,
      });
      await refreshOpenArtifacts();
      showNotice(
        isZh
          ? `已生成协作文档「${created.title}」（原 Markdown 笔记保留）`
          : `Created collaborative doc "${created.title}" (original Markdown note kept)`,
      );
      openOtherOutput({
        source: "open-artifact",
        id: created.id,
        fromDocId: selectedLocalDraft.id,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isZh
            ? "转为协作文档失败"
            : "Failed to upgrade to collaborative doc",
      );
    } finally {
      setUpgradingToDoc(false);
    }
  }, [
    activeSpaceId,
    contentDraft,
    isZh,
    selectedLocalDraft,
    titleDraft,
    upgradingToDoc,
  ]);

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

  const openArtifactsQuery = useQuery<OpenArtifactInfo[], Error>(
    {
      queryKey: odkQueryKeys.openArtifacts(activeSpaceId),
      queryFn: () => listOpenArtifacts({ spaceId: activeSpaceId || undefined }),
      enabled: onPage,
      refetchInterval: 30_000,
    },
    odkQueryClient,
  );
  const refreshOpenArtifacts = () =>
    odkQueryClient.invalidateQueries({ queryKey: odkQueryKeys.openArtifacts(activeSpaceId) });

  const openDoc = (id: string) => {
    if (id === selectedId && !openOther) return;
    saveBeforeLeaving.current();
    setError(null);
    setOpenOther(null);
    setSelectedId(id);
    setCommentsOpen(false);
    setViewMode("preview");
  };
  openDocRef.current = openDoc;
  const openOtherOutput = (next: OpenOutput) => {
    saveBeforeLeaving.current();
    setError(null);
    setSelectedId(null);
    setOpenOther(next);
  };
  const openTable = (id: string, viewId?: string) =>
    openOtherOutput({ source: "table", id, viewId, fromDocId: selectedId ?? undefined });
  const closeOutput = () => {
    const fromDocId = openOther?.fromDocId;
    saveBeforeLeaving.current();
    setError(null);
    setOpenOther(null);
    setSelectedId(fromDocId ?? null);
  };
  const openOutput = (item: OutputItem) => {
    if (item.source === "doc") openDoc(item.id);
    else openOtherOutput({ source: item.source, id: item.id });
  };
  const showMemosTagged = (tag: string) => {
    closeOutput();
    setSearch("");
    setNotesSmartView("all");
    setNotesTag(tag);
    setFilter("memo");
  };

  const startMemo = () => {
    closeOutput();
    setNotesSmartView("all");
    setFilter("memo");
    setComposerFocusNonce((n) => n + 1);
  };
  const create = async (make: () => Promise<OpenOutput>) => {
    if (creating) return;
    setCreating(true);
    try {
      openOtherOutput(await make());
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      showNotice(isZh ? `新建失败：${reason}` : `Could not create it: ${reason}`, { tone: "error" });
    } finally {
      setCreating(false);
    }
  };
  const handleCreateTable = () =>
    create(async () => {
      const table = await createDraftDatabase({
        name: isZh ? "未命名表格" : "Untitled table",
        project_group: defaultProject || "~",
        ...(activeSpaceId ? { space_id: activeSpaceId } : {}),
      });
      void dbState.refresh();
      return { source: "table", id: table.id };
    });
  const handleCreateArtifact = (type: OpenArtifactType) =>
    create(async () => {
      const meta = getOpenArtifactTypeMeta(type);
      const artifact = await createOpenArtifact({
        artifact_type: type,
        title: isZh ? `未命名${meta.labelZh}` : `Untitled ${meta.labelEn}`,
        space_id: activeSpaceId || undefined,
      });
      void refreshOpenArtifacts();
      return { source: "open-artifact", id: artifact.id };
    });

  const outputs = useMemo(
    () =>
      onPage
        ? buildOutputs({
            docs: unifiedDrafts,
            memos: activeMemoHubDrafts,
            tables: dbState.databases,
            openArtifacts: openArtifactsQuery.data ?? [],
            isZh,
          })
        : [],
    [activeMemoHubDrafts, dbState.databases, isZh, onPage, openArtifactsQuery.data, unifiedDrafts],
  );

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
          onOpenDatabase={openTable}
          onOpenStage={() => setViewMode("canvas")}
          onSelectTag={(clickedTag) => {
            showMemosTagged(clickedTag);
          }}
        />
      ) : (
        <CloudHtmlContent
          className="coss-chat-prose"
          html={previewHtml}
          cloudWorkspace={cloudWorkspace}
          isZh={isZh}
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

  const docExport = useArtifactExport({
    kind: "doc",
    title:
      (viewingVersion ? viewingVersion.title : titleDraft) ||
      selectedDoc?.title ||
      (isZh ? "未命名文档" : "Untitled"),
    getContent: async () => {
      if (viewingVersion) return viewingVersion.content;
      if (contentDraft) return contentDraft;
      if (!selectedDoc) return "";
      if (!isCloudOnlyDocId(selectedDoc.id) && selectedDoc.summary_only) {
        return (await hydrateDraft(selectedDoc)).content;
      }
      return selectedDoc.content || "";
    },
    isZh,
  });
  const handleSpawnTask = async () => {
    if (!selectedDoc || !onSpawnTaskFromDoc) return;
    const title = titleDraft.trim() || selectedDoc.title;
    setSpawningTask(true);
    try {
      await onSpawnTaskFromDoc({
        title,
        notes: isZh ? `来源于产出文档「${title}」` : `Spawned from doc "${title}"`,
        draftId: isCloudOnlyDocId(selectedDoc.id) ? undefined : selectedDoc.id,
        cloudSourceId: selectedDoc.cloud_id ?? undefined,
      });
    } finally {
      setSpawningTask(false);
    }
  };

  // ── Editor + Preview + Canvas pane (shared by both `nav` and `stage`) ────
  const barButton = compact ? "icon-lg" : "icon-sm";
  const barIcon = compact ? 19 : 16;
  const showCanvasTab = canvasArtboards.length > 0;
  const madeOf = (item: OutputItem | undefined): OutputMade | null => {
    if (!item) return null;
    const maker = makerOf?.(item.terminalId, item.botId) ?? null;
    const threadId = maker?.threadId;
    return {
      picture: <OutputPicture icon={item.icon} maker={maker} />,
      meta: outputRowMeta(item, maker?.name ?? null, Date.now(), isZh),
      onOpenChat: onOpenThread && threadId ? () => onOpenThread(threadId) : undefined,
    };
  };
  const selectedMade = selectedDoc
    ? madeOf(
        buildOutputs({ docs: [selectedDoc], memos: [], tables: [], openArtifacts: [], isZh })[0],
      )
    : null;
  const embedTable =
    viewMode === "edit" && selectedLocalDraft && dbState.available === true ? (
      <EmbedTableButton
        databases={dbState.databases}
        defaultProject={selectedLocalDraft.project_group || defaultProject || "~"}
        defaultSpaceId={activeSpaceId}
        compact={compact}
        iconOnly
        onEmbed={handleEmbedTableInDoc}
        onDatabaseCreated={() => void dbState.refresh()}
      />
    ) : null;
  const editorPane = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
      <DetailBar
        actions={
          selectedDoc ? (
          <>
            {isDirty || saving ? (
              <DetailBarButton
                primary
                busy={saving}
                disabled={saving}
                onClick={() => void handleSave()}
                data-testid="doc-save"
              >
                {isZh ? "保存" : "Save"}
              </DetailBarButton>
            ) : savedAt ? (
              <DetailSaveState state="saved" />
            ) : null}
            {compact ? null : embedTable}
            {isCanvasFile ? null : (
              <DetailBarAction
                label={
                  viewMode === "preview" ? (isZh ? "编辑" : "Edit") : isZh ? "看成稿" : "Read"
                }
                data-testid={viewMode === "preview" ? "doc-view-edit" : "doc-view-preview"}
                onClick={() => setViewMode(viewMode === "preview" ? "edit" : "preview")}
              >
                {viewMode === "preview" ? <Pencil /> : <Eye />}
              </DetailBarAction>
            )}
            {showCanvasTab && !isCanvasFile && viewMode !== "canvas" ? (
              <DetailBarAction
                label={isZh ? "看画布" : "Canvas"}
                data-testid="doc-view-canvas"
                onClick={() => setViewMode("canvas")}
              >
                <Layers />
              </DetailBarAction>
            ) : null}
            {compact ? null : (
              <DetailBarAction
                label={isZh ? "评论" : "Comments"}
                active={commentsOpen}
                aria-pressed={commentsOpen}
                data-testid="doc-comments"
                onClick={() => setCommentsOpen((prev) => !prev)}
              >
                <MessageSquareText />
              </DetailBarAction>
            )}
            <OutputChatAction made={selectedMade} />
            {selectedLocalDraft ? (
              <LazyShareButton
                targetId={selectedLocalDraft.id}
                compact={compact}
                size={barButton}
                testId="doc-share-button"
                onCreated={() => void syncDrafts(true)}
              >
                <Share2 size={barIcon} strokeWidth={1.8} />
              </LazyShareButton>
            ) : selectedCloudDocSummary && cloudWorkspace ? (
              <Menu>
                <MenuTrigger
                  render={
                    <IconButton
                      variant="ghost"
                      size={barButton}
                      disabled={cloudShareBusy}
                      aria-label={isZh ? "分享" : "Share"}
                      title={isZh ? "分享" : "Share"}
                      data-testid="cloud-doc-public-share-toggle"
                      className={cn(selectedCloudDocSummary.publicToken && "text-brand")}
                    />
                  }
                >
                  <Share2 size={barIcon} strokeWidth={1.8} />
                </MenuTrigger>
                <MenuPopup align="end">
                  {selectedCloudDocSummary.publicToken ? (
                    <>
                      <MenuItem onClick={() => void handleCopyCloudDocShareUrl()}>
                        <Copy />
                        <span>{isZh ? "复制公开链接" : "Copy public link"}</span>
                      </MenuItem>
                      <MenuItem onClick={() => void handleToggleCloudDocShare()}>
                        <GlobeLock />
                        <span>{isZh ? "停止公开" : "Stop sharing"}</span>
                      </MenuItem>
                    </>
                  ) : (
                    <MenuItem onClick={() => void handleToggleCloudDocShare()}>
                      <Globe />
                      <span>{isZh ? "公开并复制链接" : "Make public and copy link"}</span>
                    </MenuItem>
                  )}
                </MenuPopup>
              </Menu>
            ) : null}
          </>
          ) : null
        }
        menu={
          selectedDoc ? (
            <DetailBarMenu testId="doc-more" anchorRef={setMoreAnchor}>
                {compact ? (
                  <MenuItem onClick={() => setCommentsOpen(true)} data-testid="doc-comments">
                    <MessageSquareText />
                    <span>{isZh ? "评论" : "Comments"}</span>
                  </MenuItem>
                ) : null}
                {onReferenceDocInChat ? (
                  <MenuItem onClick={() => onReferenceDocInChat(titleDraft || selectedDoc.title)}>
                    <AtSign />
                    <span>{isZh ? "在对话中引用" : "Cite in chat"}</span>
                  </MenuItem>
                ) : null}
                {onSpawnTaskFromDoc ? (
                  <MenuItem disabled={spawningTask} onClick={() => void handleSpawnTask()}>
                    <CheckSquare />
                    <span>{isZh ? "建一个任务" : "Make a task of it"}</span>
                  </MenuItem>
                ) : null}
                {selectedLocalDraft ? (
                  <MenuItem onClick={() => setHistoryOpen(true)} data-testid="doc-history">
                    <History />
                    <span>{isZh ? "历史版本" : "Version history"}</span>
                  </MenuItem>
                ) : null}
                {selectedLocalDraft && !isCanvasFile && onPage ? (
                  <MenuItem
                    disabled={upgradingToDoc}
                    onClick={() => void handleUpgradeMarkdownToOpenArtifactDoc()}
                    data-testid="doc-upgrade-oa-docs"
                  >
                    {upgradingToDoc ? <Loader2 className="animate-spin" /> : <Sparkles />}
                    <span>{isZh ? "转为协作文档" : "Upgrade to Collaborative Doc"}</span>
                  </MenuItem>
                ) : null}
                <MenuSeparator />
                <ArtifactExportMenuItems
                  kind="doc"
                  isZh={isZh}
                  busy={docExport.busy}
                  runExport={docExport.runExport}
                />
                <MenuSeparator />
                <MenuItem
                  variant="destructive"
                  onClick={() => setDeletingDoc(true)}
                  data-testid="doc-delete"
                >
                  <Trash2 />
                  <span>{isZh ? "删除" : "Delete"}</span>
                </MenuItem>
            </DetailBarMenu>
          ) : null
        }
      >
        {selectedDoc ? (
          <DetailTitle
            testId="doc-title"
            value={titleDraft || (isZh ? "未命名" : "Untitled")}
            meta={selectedMade?.meta}
            picture={selectedMade?.picture}
          />
        ) : null}
        {onPage ? null : (
          <DetailBarAction
            label={isZh ? "新建文档" : "New doc"}
            onClick={() => void handleCreateDoc()}
          >
            <Plus />
          </DetailBarAction>
        )}
      </DetailBar>
      {historyOpen && selectedLocalDraft ? (
        <DraftHistoryPanel
          draftId={selectedLocalDraft.id}
          currentTitle={titleDraft}
          compact={compact}
          anchor={moreAnchor}
          onClose={() => setHistoryOpen(false)}
          onView={(version) => {
            setViewingVersion(version);
            setViewMode("preview");
          }}
        />
      ) : null}
      {selectedDoc ? (
        <ConfirmDeleteDialog
          open={deletingDoc}
          name={selectedDoc.title || (isZh ? "未命名文档" : "Untitled Doc")}
          onClose={() => setDeletingDoc(false)}
          onDelete={() => handleDeleteDoc(selectedDoc.id)}
        />
      ) : null}
      {confirmDeleteDialog}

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
                ? "正在加载…"
                : "Loading…"
              : isZh
                  ? `当前对话（${activeTaskRef}）暂无关联产出`
                  : `No Artifacts linked to ${activeTaskRef}`}
          </div>
          <div className="max-w-xs text-xs leading-relaxed text-foreground-muted">
            {isZh
              ? "为当前对话新建文档或方案，它会自动关联到此对话。"
              : "Create a doc or spec here and it will stay linked to this conversation."}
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
        <DetailBody>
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
        </DetailBody>
      ) : (
        <DetailBody className="gap-3">
          <DetailTitleField
            value={titleDraft}
            onChange={setTitleDraft}
            placeholder={isZh ? "文档标题" : "Document title"}
          />
          {selectedLocalDraft && (tagsSupported || (compact && embedTable)) ? (
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                {tagsSupported ? (
                  <TagEditor
                    tags={selectedLocalDraft.tags ?? []}
                    inlineTags={selectedLocalDraft.inline_tags ?? []}
                    allPaths={allTagPaths}
                    compact={compact}
                    onChange={handleSelectedDocTagsChange}
                  />
                ) : null}
              </div>
              {/* On a phone the bar has no room for it */}
              {compact ? embedTable : null}
            </div>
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
        </DetailBody>
      )}
      {/* The side panel's full screen */}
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
      {selectedDoc && commentsOpen ? (
        <section
          data-testid="doc-comments-panel"
          aria-label={isZh ? "评论" : "Comments"}
          className="flex max-h-[55%] shrink-0 flex-col border-t border-border bg-surface"
        >
          <div className="flex h-10 shrink-0 items-center gap-1.5 pr-2 pl-4 text-sm font-semibold text-foreground">
            <span>{isZh ? "评论" : "Comments"}</span>
            {docComments.length > 0 ? (
              <span className="font-normal tabular-nums text-muted-foreground">
                {docComments.length}
              </span>
            ) : null}
            <IconButton
              variant="ghost"
              size="icon-sm"
              onClick={() => setCommentsOpen(false)}
              aria-label={isZh ? "收起评论" : "Close comments"}
              className="ml-auto"
            >
              <X size={16} strokeWidth={1.8} />
            </IconButton>
          </div>
          {docComments.length > 0 ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 pb-3">
              <div className="mx-auto flex w-full max-w-[728px] flex-col gap-4">
                {docComments.map((c) => {
                  const author = c.author_name || (isZh ? "我" : "Me");
                  return (
                    <div key={c.id} className="group flex items-start gap-2.5">
                      <TaskPortrait name={author} className="mt-0.5 size-7 rounded-full text-xs" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-medium text-foreground">
                            {author}
                          </span>
                          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                            {formatInboxTime(c.created_at, Date.now(), isZh)}
                          </span>
                          <UnstyledAction
                            onClick={() =>
                              confirmDelete({
                                title: isZh ? "删除这条评论？" : "Delete this comment?",
                                onDelete: () => void handleDeleteDocComment(c.id),
                              })
                            }
                            aria-label={isZh ? "删除评论" : "Delete comment"}
                            title={isZh ? "删除评论" : "Delete comment"}
                            className="ml-auto shrink-0 rounded p-1 text-muted-foreground transition-opacity hover:bg-danger/10 hover:text-danger focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-60 pointer-fine:opacity-0"
                          >
                            <Trash2 size={12} />
                          </UnstyledAction>
                        </div>
                        <p className="odk-selectable m-0 mt-0.5 text-sm leading-relaxed break-words whitespace-pre-wrap text-foreground">
                          {c.body}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
          <TaskCommentDock>
            <TaskCommentComposer
              value={commentInput}
              onChange={setCommentInput}
              onSubmit={() => void handleSubmitDocComment()}
              busy={commentBusy}
              agents={[]}
              members={[]}
              isZh={isZh}
            />
          </TaskCommentDock>
        </section>
      ) : null}
    </div>
  );

  // A chat's side panel is the doc alone
  if (surface === "stage") {
    return (
      <DetailPanel
        density={density}
        onToggleExpanded={compact ? undefined : () => setFullscreen(true)}
      >
        <div
          data-testid="precision-docs-stage"
          className="flex h-full min-h-0 flex-col bg-surface font-sans text-foreground"
        >
          {editorPane}
        </div>
      </DetailPanel>
    );
  }

  const now = Date.now();
  const openKey = openOther
    ? outputKeyOf(openOther.source, openOther.id)
    : selectedId
      ? outputKeyOf("doc", selectedId)
      : null;
  const listed = filterOutputs(outputs, filter, search);
  const listLoading =
    outputs.length === 0 && (loading || dbState.loading || openArtifactsQuery.isLoading);
  const openMemo =
    openOther?.source === "memo" ? (drafts.find((d) => d.id === openOther.id) ?? null) : null;
  let detail: React.ReactNode = null;
  if (openOther?.source === "table") {
    detail = (
      <DatabaseView
        key={`${openOther.id}|${openOther.viewId ?? ""}`}
        dbId={openOther.id}
        initialViewId={openOther.viewId}
        compact={compact}
        onChanged={() => void dbState.refresh()}
        onDeleted={() => {
          closeOutput();
          void dbState.refresh();
        }}
      />
    );
  } else if (openOther?.source === "open-artifact") {
    detail = (
      <OpenArtifactStage
        key={openOther.id}
        artifactId={openOther.id}
        isZh={isZh}
        made={(artifact) =>
          madeOf(buildOutputs({ docs: [], memos: [], tables: [], openArtifacts: [artifact], isZh })[0])
        }
        onSendToAgent={
          onSendCanvasInstruction
            ? (text) => onSendCanvasInstruction(text, "Open Artifact")
            : undefined
        }
        onArtifactUpdated={() => void refreshOpenArtifacts()}
        onArtifactDeleted={() => {
          closeOutput();
          void refreshOpenArtifacts();
        }}
      />
    );
  } else if (openMemo) {
    detail = (
      <MemoDetail
        key={openMemo.id}
        memo={openMemo}
        made={madeOf(
          buildOutputs({ docs: [], memos: [openMemo], tables: [], openArtifacts: [], isZh })[0],
        )}
        activeMachineId={activeMachineId}
        onSave={handleInlineEditNote}
        onCopy={handleCopyNote}
        onArchive={(draft) => {
          handleArchiveNote(draft);
          closeOutput();
        }}
        onDelete={async (draft) => {
          await handleDeleteDoc(draft.id);
          closeOutput();
        }}
        onSelectTag={showMemosTagged}
        onShareCreated={() => void syncDrafts(true)}
        onPromoteToDoc={handlePromoteMemoToDoc}
        onTurnIntoTodo={handleTurnNoteIntoTodo}
        onSend={
          onReferenceDocInChat
            ? (draft) => onReferenceDocInChat(draftDisplayTitle(draft, 60))
            : undefined
        }
      />
    );
  } else if (selectedDoc) {
    detail = editorPane;
  }

  // The 产出 page: everything made in one list, and what's picked in it
  return (
    <ListDetailPage
      testId="precision-docs-canvas-workspace"
      label={t("nav.docsCanvas")}
      placeholder={isZh ? "选一个产出，在这里看内容" : "Pick an output to see it here"}
      detail={detail}
      onCloseDetail={closeOutput}
      // A table opened from a doc leads back to the doc
      alwaysBack={Boolean(openOther?.fromDocId)}
      list={
        <>
          <ListHeader
            testId="outputs"
            title={t("nav.docsCanvas")}
            search={{
              label: isZh ? "搜索产出" : "Search outputs",
              query: search,
              onQueryChange: setSearch,
            }}
          >
            <NewOutputMenu
              tablesAvailable={dbState.available !== false}
              creating={creating || saving}
              onNewDoc={() => void handleCreateDoc()}
              onNewMemo={startMemo}
              onNewTable={() => void handleCreateTable()}
              onNewArtifact={(type) => void handleCreateArtifact(type)}
            />
          </ListHeader>
          <FilterChips
            testId="outputs"
            label={isZh ? "类型" : "Kind"}
            items={OUTPUT_FILTERS.map(({ id, zh, en }) => ({ id, label: isZh ? zh : en }))}
            value={filter}
            onChange={setFilter}
          />
          {error && !detail ? (
            <div role="alert" className="mx-3 mb-2 rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">
              {error}
            </div>
          ) : null}
          {filter === "memo" ? (
            <DraftsBrowser
              drafts={memoHubDrafts}
              loading={loading}
              smartView={notesSmartView}
              compact={compact}
              activeMachineId={activeMachineId}
              activeId={openMemo?.id ?? null}
              project={notesProject}
              tag={notesTag}
              selectedDate={notesDate}
              query={search}
              onClearQuery={() => setSearch("")}
              composerFocusNonce={composerFocusNonce}
              onSmartViewChange={setNotesSmartView}
              onProjectChange={setNotesProject}
              onTagChange={setNotesTag}
              onDateChange={setNotesDate}
              copiedId={copiedId}
              onQuickCreate={handleQuickCreateNote}
              onOpen={(draft) => openOtherOutput({ source: "memo", id: draft.id })}
              onCopy={handleCopyNote}
              onArchive={handleArchiveNote}
              onDelete={(draft) => handleDeleteDoc(draft.id)}
              onInlineEdit={handleInlineEditNote}
              onAppend={handleAppendNote}
              onShareCreated={() => void syncDrafts(true)}
              onTurnIntoTodo={handleTurnNoteIntoTodo}
              onPromoteToDoc={handlePromoteMemoToDoc}
            />
          ) : (
            <ListBody testId="outputs-list">
              {listed.length === 0 ? (
                <OutputsEmpty
                  loading={listLoading}
                  searching={search.trim().length > 0}
                  filter={filter}
                  creating={creating || saving}
                  onNewDoc={() => void handleCreateDoc()}
                />
              ) : (
                <ListTiles>
                  {listed.map((item) => {
                    const maker = makerOf?.(item.terminalId, item.botId) ?? null;
                    return (
                      <ListTile
                        key={item.key}
                        testId={`output-row-${item.key}`}
                        cover={<OutputCover item={item} agent={maker?.agent} />}
                        picture={<OutputPicture size="xs" icon={item.icon} maker={maker} />}
                        title={
                          // Its cover already reads what it says
                          item.kind === "memo" && item.untitled
                            ? isZh
                              ? "闪念"
                              : "Memo"
                            : item.title
                        }
                        meta={outputCardMeta(item, now, isZh)}
                        hint={`${item.title}\n${outputRowMeta(item, maker?.name ?? null, now, isZh)}`}
                        active={item.key === openKey}
                        onOpen={() => openOutput(item)}
                      />
                    );
                  })}
                </ListTiles>
              )}
            </ListBody>
          )}
        </>
      }
    />
  );
}

export default PrecisionDocsCanvasWorkspace;
