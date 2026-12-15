import React, { useCallback, useEffect, useMemo, useState } from "react";
import { isImeComposingEvent } from "@/lib/imeGuard";
import {
  AtSign,
  Check,
  CheckSquare,
  Cloud,
  Eye,
  FileText,
  Layers,
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Send,
  Trash2,
} from "lucide-react";
import {
  addItemComment,
  deleteDraft,
  deleteItemComment,
  listDrafts,
  listItemComments,
  updateDraft,
  upsertDraft,
  type DraftInfo,
  type ItemCommentInfo,
} from "@/lib/api";
import type { CloudWorkspaceState } from "@/lib/cloudClient";
import {
  extractCloudDocId,
  isCloudOnlyDocId,
  mergeLocalAndCloudDocs,
  type UnifiedDocDraft,
} from "@/lib/cloudSyncEngine";
import { extractWireframeArtboardsFromMarkdown } from "@/lib/canvasArtifacts";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { isTauri, isTauriMobile } from "@/lib/platform";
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
  SearchInput,
  SegmentedControl,
  SegmentedControlItem,
  Textarea,
} from "@/components/odk-ui";

export interface PrecisionDocsCanvasWorkspaceProps {
  /** `"nav"` = full-page 2-column Docs & Canvas workspace; `"stage"` = compact right-stage Doc editor. */
  surface?: "nav" | "stage";
  /** Optional initial drafts hydrated from Hub bootstrap. */
  initialDrafts?: readonly DraftInfo[];
  /** Active thread id to associate newly created drafts with. */
  sourceTerminalId?: string | null;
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
  initialDrafts,
  sourceTerminalId,
  activeTaskRef = "ODK",
  onDraftsChanged,
  onReferenceDocInChat,
  onSendCanvasInstruction,
  cloudWorkspace,
  onSpawnTaskFromDoc,
}: PrecisionDocsCanvasWorkspaceProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const tauriDesktop = isTauri() && !isTauriMobile();

  const [drafts, setDrafts] = useState<DraftInfo[]>(() =>
    initialDrafts ? [...initialDrafts] : [],
  );
  const [loading, setLoading] = useState<boolean>(!initialDrafts);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(
    initialDrafts?.[0]?.id ?? null,
  );
  const [viewMode, setViewMode] = useState<DocViewMode>("preview");
  const [stageScope, setStageScope] = useState<"thread" | "all">("thread");
  const [fullscreen, setFullscreen] = useState(false);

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

  const cloudConnected = cloudWorkspace?.status === "connected";
  const unifiedDrafts: UnifiedDocDraft[] = useMemo(() => {
    const merged = mergeLocalAndCloudDocs(
      drafts,
      cloudConnected ? (cloudWorkspace?.docs ?? []) : [],
    );
    return merged.map((item) =>
      cloudFullContentById[item.id] !== undefined
        ? { ...item, content: cloudFullContentById[item.id] }
        : item,
    );
  }, [cloudConnected, cloudFullContentById, cloudWorkspace?.docs, drafts]);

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
    const sorted = [...initialDrafts].sort(
      (a, b) => b.updated_at - a.updated_at,
    );
    setDrafts(sorted);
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
      if (prev && visible.some((d) => d.id === prev)) return prev;
      return visible[0]?.id ?? null;
    });
  }, [initialDrafts, sourceTerminalId, stageScope, surface]);

  const syncDrafts = useCallback(
    async (keepSelection = true) => {
      setLoading(true);
      setError(null);
      try {
        const list = await listDrafts();
        const sorted = [...list].sort((a, b) => b.updated_at - a.updated_at);
        setDrafts(sorted);
        onDraftsChanged?.(sorted);
        const visible =
          surface === "stage" && sourceTerminalId && stageScope === "thread"
            ? (() => {
                const matched = sorted.filter(
                  (d) => d.source_terminal_id === sourceTerminalId,
                );
                return matched.length > 0 ? matched : sorted;
              })()
            : sorted;
        setSelectedId((prev) => {
          if (keepSelection && prev && visible.some((d) => d.id === prev)) {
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

  const selectedDoc = useMemo(
    () => scopedDrafts.find((d) => d.id === selectedId) ?? null,
    [scopedDrafts, selectedId],
  );

  // Sync editor buffers when switching selected doc; auto-open Canvas for wireframe docs
  useEffect(() => {
    if (!selectedDoc) {
      setTitleDraft("");
      setContentDraft("");
      return;
    }
    setTitleDraft(selectedDoc.title);
    setContentDraft(selectedDoc.content);
    setSavedAt(null);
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
  }, [selectedDoc?.id]);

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

  const isDirty =
    Boolean(selectedDoc) &&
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
    return scopedDrafts.filter(
      (d) =>
        d.title.toLowerCase().includes(q) ||
        d.content.toLowerCase().includes(q) ||
        (d.project_group || "").toLowerCase().includes(q),
    );
  }, [scopedDrafts, search]);

  const previewHtml = useMemo(
    () => renderSafeMarkdownHtml(contentDraft),
    [contentDraft],
  );

  const canvasArtboards = useMemo(
    () => buildArtboardFromDoc(titleDraft, contentDraft),
    [contentDraft, titleDraft],
  );

  // ── Editor + Preview + Canvas pane (shared by both `nav` and `stage`) ────
  const showCanvasTab = surface === "nav" || canvasArtboards.length > 0;
  const editorPane = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
      {/* Responsive action bar (wraps cleanly on narrow foldable/phone split panes) */}
      <div className="box-border flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-border-outline bg-surface px-2.5 py-1.5 sm:px-3">
        <div className="flex shrink-0 items-center gap-1">
          {/* Native Coss UI SegmentedControl for Preview / Edit / Canvas */}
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

          {selectedDoc && onSpawnTaskFromDoc ? (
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
              className="px-1.5 sm:px-2"
            >
              <CheckSquare size={12} />
              <span className="hidden sm:inline">{isZh ? "拆任务" : "Task"}</span>
            </Button>
          ) : null}

          {selectedDoc ? (
            <Button
              variant={commentsOpen ? "secondary" : "ghost"}
              size="xs"
              onClick={() => setCommentsOpen((prev) => !prev)}
              title={isZh ? "查看或添加评论" : "Comments"}
              className="px-1.5 sm:px-2"
            >
              <MessageSquare size={12} />
              <span className="hidden sm:inline">
                {isZh ? "评论" : "Comments"}
                {docComments.length > 0 ? ` (${docComments.length})` : ""}
              </span>
            </Button>
          ) : null}

          {selectedDoc && onReferenceDocInChat ? (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => onReferenceDocInChat(titleDraft || selectedDoc.title)}
              title={isZh ? "在对话中引用此文档" : "Reference doc in chat"}
              className="px-1.5 sm:px-2"
            >
              <AtSign size={12} />
              <span className="hidden sm:inline">{isZh ? "引用" : "Cite"}</span>
            </Button>
          ) : null}

          {selectedDoc ? (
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
              className={cn(!isDirty && "hidden sm:inline-flex")}
            >
              {saving ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Save size={12} strokeWidth={1.8} />
              )}
              <span>{isZh ? "保存" : "Save"}</span>
            </Button>
          ) : null}
        </div>
      </div>

      {/* Compact doc switcher strip when in `stage` mode */}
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
            <h1 className="mb-4 text-xl font-semibold text-foreground">
              {titleDraft || (isZh ? "未命名文档" : "Untitled Doc")}
            </h1>
            <div
              className="coss-chat-prose"
              dangerouslySetInnerHTML={{ __html: previewHtml }}
            />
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
              <div
                className="coss-chat-prose mx-auto max-w-[780px]"
                dangerouslySetInnerHTML={{ __html: previewHtml }}
              />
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

  // Full-page `nav` mode: Coss UI CardFrame header + 2-column split (Docs list | Editor & Canvas)
  return (
    <div
      data-testid="precision-docs-canvas-workspace"
      className="flex h-full min-h-0 flex-col bg-background font-sans text-foreground"
    >
      {/* 48px Coss CardFrame header */}
      <div
        data-tauri-drag-region={tauriDesktop ? true : undefined}
        className="flex h-12 shrink-0 select-none items-center justify-between gap-2 px-4"
        style={
          (tauriDesktop ? { WebkitAppRegion: "drag" } : undefined) as
            | React.CSSProperties
            | undefined
        }
      >
        <div className="flex min-w-0 items-center gap-2">
          <FileText size={15} strokeWidth={1.8} className="text-foreground-secondary" />
          <span className="text-sm font-semibold text-foreground">
            {isZh ? "产出" : "Artifacts"}
          </span>
          <Badge variant="mono">{unifiedDrafts.length}</Badge>
          {cloudConnected ? (
            <Badge variant="info" size="sm">
              <Cloud size={10} className="mr-1" />
              {isZh ? "云端已连接" : "Cloud synced"}
            </Badge>
          ) : null}
        </div>

        <div
          className="flex items-center gap-1.5"
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => void syncDrafts(true)}
            title={isZh ? "刷新文档" : "Refresh docs"}
          >
            <RotateCcw size={14} strokeWidth={1.8} />
          </Button>
          <Button
            variant="default"
            size="sm"
            disabled={saving}
            onClick={() => void handleCreateDoc()}
            data-testid="precision-new-doc-btn"
          >
            <Plus size={14} strokeWidth={2} />
            <span>{isZh ? "新建文档" : "New doc"}</span>
          </Button>
        </div>
      </div>

      {/* Flush inner rounded-t-xl pure white CardPanel */}
      <div className="-mx-px -mb-px flex min-h-0 flex-1 overflow-hidden rounded-t-xl border-t border-border-outline bg-surface">
        {/* Left docs list column (responsive 200px on foldable, 252px on desktop) */}
        <aside className="flex w-[200px] shrink-0 flex-col border-r border-border-outline bg-sidebar lg:w-[252px]">
          <div className="border-b border-border-outline p-2.5">
            <SearchInput
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isZh ? "搜索产出…" : "Search Artifacts…"}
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
                      "group flex cursor-pointer items-start justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors",
                      active
                        ? "border-border-outline bg-surface text-foreground shadow-xs"
                        : "border-transparent bg-transparent text-foreground-secondary hover:bg-surface-hover/50 hover:text-foreground",
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium">
                        {doc.title || (isZh ? "未命名文档" : "Untitled Doc")}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-foreground-muted">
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
                          <span className="truncate font-mono">
                            {doc.project_group}
                          </span>
                        ) : null}
                        <span>{formatShortDate(doc.updated_at)}</span>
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
                      className="h-6 w-6 shrink-0 text-foreground-muted opacity-0 transition-opacity hover:bg-danger/10 hover:text-danger group-hover:opacity-100"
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

        {editorPane}
      </div>
    </div>
  );
}

export default PrecisionDocsCanvasWorkspace;
