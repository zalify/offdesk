import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Code2,
  Copy,
  ExternalLink,
  Eye,
  Hash,
  History,
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  Monitor,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Save,
  Send,
  Share2,
  Smartphone,
  Sparkles,
  Tablet,
  Trash2,
  X,
} from "lucide-react";
import {
  addItemComment,
  deleteDraft,
  deleteItemComment,
  listItemComments,
  updateDraft,
  type DraftInfo,
  type DraftVersion,
  type ItemCommentInfo,
} from "@/lib/api";
import {
  ARTIFACT_VIEWPORTS,
  buildSvgStageHtml,
  extractStageArtifact,
  formatArtifactFeedback,
  injectArtifactBridge,
  isAndroidTauri,
  parseArtifactBridgeMessage,
  type ArtifactViewport,
} from "@/lib/artifactStage";
import { extractWireframeArtboardsFromMarkdown } from "@/lib/canvasArtifacts";
import { cn } from "@/lib/cn";
import { draftDisplayTitle } from "@/lib/draftTags";
import { hydrateDraft } from "@/lib/usePrecisionHubState";
import { showNotice } from "@/lib/workspaceToast";
import {
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  IconButton,
  Input,
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
  NoticeBanner,
  SegmentedControl,
  SegmentedControlItem,
  Textarea,
  UnstyledAction,
} from "@/components/odk-ui";
import { ArtifactFrame } from "./ArtifactFrame.web";
import { DraftArtifactPreview } from "./DraftArtifactPreview.web";
import { ArtifactExportMenuItems, useArtifactExport } from "./ArtifactExportMenu.web";
import { LiveCanvasStage } from "./LiveCanvasStage.web";
import { ShareOverlay, useDraftShareActive, useDraftShares } from "./draftdb/ShareControl.web";
import { HistoryOverlay, VersionBanner, useDraftVersions } from "./draftdb/VersionHistory.web";

export interface DraftArtifactStageProps {
  draft: DraftInfo;
  isZh: boolean;
  expanded: boolean;
  /** On a phone: a page made for a desktop shows on a pan-and-zoom canvas. */
  compact?: boolean;
  activeMachineId?: string | null;
  /** Initial tab when opening this draft (e.g. `"edit"` right after creating a blank doc). */
  initialView?: "preview" | "edit" | "source";
  /** Optional switcher dropdown rendered on the left of the top bar. */
  leadingSlot?: React.ReactNode;
  /** Left out where the row of tabs above already has these buttons. */
  onToggleExpanded?: () => void;
  onClose?: () => void;
  /** Opens this draft in the full Artifacts -> Docs workspace. */
  onOpenInArtifacts?: (draft: DraftInfo) => void;
  /** Called whenever title, content, or restored version updates on the Hub. */
  onDraftUpdated?: (updated: DraftInfo) => void;
  /** Called after the draft is deleted on the Hub. */
  onDraftDeleted?: (id: string) => void;
  /** Forwards interactive prototype clicks (`window.offdesk.sendPrompt`), comments, or runtime errors back to the chat. */
  onSendToAgent?: (text: string) => void;
}

export function HtmlPreviewFrame({
  title,
  srcDoc,
  testId = "precision-file-html-rendered",
  className,
  style,
}: {
  title: string;
  srcDoc: string;
  testId?: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <ArtifactFrame
      title={title}
      sandbox="allow-scripts allow-forms allow-popups allow-modals"
      html={srcDoc}
      data-testid={testId}
      className={cn("h-full min-h-[420px] w-full flex-1 border-0 bg-white", className)}
      style={style}
    />
  );
}

/**
 * Full side-by-side Artifact Stage for Offdesk Docs & `offdesk artifact push`
 * HTML/SVG/Mermaid prototypes:
 * - Inline title editing, Markdown Edit/Preview/Source, ⌘S save
 * - Version history preview & 1-click restore
 * - Public read-only Share link management
 * - Inline comments & 1-click "Send to Agent" feedback
 * - Responsive Desktop / 768px / 390px viewports & `window.offdesk.sendPrompt` bridge
 */
export function DraftArtifactStage({
  draft,
  isZh,
  expanded,
  compact = false,
  activeMachineId,
  initialView = "preview",
  leadingSlot,
  onToggleExpanded,
  onClose,
  onOpenInArtifacts,
  onDraftUpdated,
  onDraftDeleted,
  onSendToAgent,
}: DraftArtifactStageProps) {
  const instanceId = useId();
  const [hydratedDraft, setHydratedDraft] = useState<DraftInfo | null>(null);
  const [hydrating, setHydrating] = useState<boolean>(Boolean(draft.summary_only));

  const effectiveDraft = useMemo(() => {
    if (
      hydratedDraft &&
      hydratedDraft.id === draft.id &&
      !hydratedDraft.summary_only &&
      hydratedDraft.updated_at >= draft.updated_at
    ) {
      return hydratedDraft;
    }
    return draft;
  }, [draft, hydratedDraft]);

  const isSummaryLoading = Boolean(effectiveDraft.summary_only && hydrating);

  useEffect(() => {
    if (!draft.summary_only) {
      setHydrating(false);
      return;
    }
    if (
      hydratedDraft &&
      hydratedDraft.id === draft.id &&
      !hydratedDraft.summary_only &&
      hydratedDraft.updated_at >= draft.updated_at
    ) {
      setHydrating(false);
      return;
    }
    let cancelled = false;
    setHydrating(true);
    void hydrateDraft(draft)
      .then((full) => {
        if (cancelled) return;
        setHydratedDraft(full);
        setTitleDraft(full.title || "");
        setContentDraft(full.content || "");
        setHydrating(false);
        onDraftUpdated?.(full);
      })
      .catch(() => {
        if (!cancelled) setHydrating(false);
      });
    return () => {
      cancelled = true;
    };
  }, [draft.id, draft.summary_only, draft.updated_at]);

  const [view, setView] = useState<"preview" | "edit" | "source">(initialView);
  const [viewport, setViewport] = useState<ArtifactViewport>("desktop");
  const [runtimeError, setRuntimeError] = useState<string | null>(null);

  // Inline title & content editing state
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(effectiveDraft.title || "");
  const [contentDraft, setContentDraft] = useState(effectiveDraft.content || "");
  const [saving, setSaving] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Version history state
  const [viewingVersion, setViewingVersion] = useState<DraftVersion | null>(null);

  // ⋯ menu: history and share open from it, under the same button
  const moreRef = useRef<HTMLButtonElement>(null);
  const [morePanel, setMorePanel] = useState<"history" | "share" | null>(null);
  const versionsState = useDraftVersions(draft.id, draft.updated_at);
  const sharesState = useDraftShares(draft.id);
  const shareActive = useDraftShareActive(draft.id, sharesState);
  useEffect(() => setMorePanel(null), [draft.id]);

  // Inline comments state
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [comments, setComments] = useState<ItemCommentInfo[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentBody, setCommentBody] = useState("");
  const [commentBusy, setCommentBusy] = useState(false);

  const displayedContent = viewingVersion
    ? viewingVersion.content
    : effectiveDraft.content;
  const stage = useMemo(
    () => extractStageArtifact(displayedContent),
    [displayedContent],
  );
  const title =
    (viewingVersion ? viewingVersion.title : draftDisplayTitle(effectiveDraft)) ||
    (isZh ? "未命名产物" : "Artifact");
  const exporter = useArtifactExport({
    kind: "doc",
    title,
    isZh,
    getContent: async () => {
      if (viewingVersion) return viewingVersion.content;
      if (!effectiveDraft.summary_only) return effectiveDraft.content;
      return (await hydrateDraft(effectiveDraft)).content;
    },
  });
  const scriptsBlocked = isAndroidTauri();
  const isCanvasFile = stage.kind === "html" || stage.kind === "svg";
  const showCanvas = isCanvasFile && (compact || scriptsBlocked);
  const isDirty = !effectiveDraft.summary_only && contentDraft !== effectiveDraft.content;

  // Reset per-draft local UI state when switching drafts
  useEffect(() => {
    setRuntimeError(null);
    setEditingTitle(false);
    setTitleDraft(effectiveDraft.title || "");
    setContentDraft(effectiveDraft.content || "");
    setViewingVersion(null);
    setView(isCanvasFile ? "preview" : initialView);
  }, [effectiveDraft.id, initialView, isCanvasFile]);

  // Keep contentDraft synced when external agent edits arrive (unless user has unsaved local edits)
  useEffect(() => {
    setRuntimeError(null);
    setTitleDraft((prev) => (editingTitle ? prev : effectiveDraft.title || ""));
    setContentDraft((prev) =>
      view === "edit" && !effectiveDraft.summary_only && prev !== effectiveDraft.content
        ? prev
        : effectiveDraft.content || "",
    );
  }, [
    effectiveDraft.updated_at,
    effectiveDraft.content,
    effectiveDraft.summary_only,
    effectiveDraft.title,
    editingTitle,
    view,
  ]);

  // Load comments count & list when switching drafts
  const loadComments = useCallback(async () => {
    setCommentsLoading(true);
    try {
      const list = await listItemComments("draft", draft.id);
      setComments(list);
    } catch {
      setComments([]);
    } finally {
      setCommentsLoading(false);
    }
  }, [draft.id]);

  useEffect(() => {
    void loadComments();
  }, [loadComments]);

  useEffect(() => {
    if (stage.kind !== "html") return;
    const onMessage = (ev: MessageEvent) => {
      const msg = parseArtifactBridgeMessage(ev.data, instanceId);
      if (!msg) return;
      if (msg.type === "prompt" && msg.text?.trim()) {
        const formatted = formatArtifactFeedback(draft, msg.text);
        if (onSendToAgent) {
          onSendToAgent(formatted);
          showNotice(isZh ? "已将选择发给 Agent" : "Sent feedback to agent");
        }
      } else if (msg.type === "notify" && msg.text?.trim()) {
        showNotice(msg.text.trim());
      } else if (msg.type === "error" && msg.message?.trim()) {
        setRuntimeError(msg.message.trim());
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [draft, instanceId, isZh, onSendToAgent, stage.kind]);

  const handleSaveTitle = useCallback(async () => {
    setEditingTitle(false);
    const clean = titleDraft.trim();
    if (clean === (draft.title || "").trim()) {
      setTitleDraft(draft.title || "");
      return;
    }
    try {
      const updated = await updateDraft(draft.id, { title: clean });
      onDraftUpdated?.(updated);
      showNotice(isZh ? "标题已更新" : "Title updated");
    } catch {
      setTitleDraft(draft.title || "");
      showNotice(isZh ? "保存标题失败" : "Failed to save title");
    }
  }, [draft.id, draft.title, isZh, onDraftUpdated, titleDraft]);

  const handleSaveContent = useCallback(async () => {
    if (saving || !isDirty || effectiveDraft.summary_only) return;
    setSaving(true);
    try {
      const updated = await updateDraft(effectiveDraft.id, { content: contentDraft });
      setHydratedDraft(updated);
      onDraftUpdated?.(updated);
      showNotice(isZh ? "已保存" : "Saved");
    } catch {
      showNotice(isZh ? "保存失败，请重试" : "Save failed, please retry");
    } finally {
      setSaving(false);
    }
  }, [contentDraft, effectiveDraft.id, effectiveDraft.summary_only, isDirty, isZh, onDraftUpdated, saving]);

  const handleCopy = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        showNotice(isZh ? "已复制" : "Copied");
      } catch {
        showNotice(isZh ? "复制失败" : "Copy failed");
      }
    },
    [isZh],
  );

  const handleDelete = useCallback(async () => {
    if (deleting) return;
    setDeleting(true);
    try {
      await deleteDraft(draft.id);
      setDeleteOpen(false);
      onDraftDeleted?.(draft.id);
      onClose?.();
      showNotice(isZh ? "已删除产物" : "Artifact deleted");
    } catch {
      showNotice(isZh ? "删除失败" : "Failed to delete");
    } finally {
      setDeleting(false);
    }
  }, [deleting, draft.id, isZh, onClose, onDraftDeleted]);

  const handleAddComment = useCallback(
    async (alsoSendToAgent: boolean) => {
      const body = commentBody.trim();
      if (!body || commentBusy) return;
      setCommentBusy(true);
      try {
        const created = await addItemComment("draft", draft.id, { body });
        setComments((prev) => [...prev, created]);
        setCommentBody("");
        if (alsoSendToAgent && onSendToAgent) {
          onSendToAgent(formatArtifactFeedback(draft, body));
          showNotice(isZh ? "已保存评论并发送给 Agent" : "Comment saved & sent to Agent");
        }
      } catch {
        showNotice(isZh ? "添加评论失败" : "Failed to add comment");
      } finally {
        setCommentBusy(false);
      }
    },
    [commentBody, commentBusy, draft, isZh, onSendToAgent],
  );

  const handleDeleteComment = useCallback(
    async (commentId: string) => {
      try {
        await deleteItemComment("draft", draft.id, commentId);
        setComments((prev) => prev.filter((c) => c.id !== commentId));
      } catch {
        showNotice(isZh ? "删除评论失败" : "Failed to delete comment");
      }
    },
    [draft.id, isZh],
  );

  const iframeSrcDoc = useMemo(() => {
    if (stage.kind === "html") {
      // The bridge is a script too: without it, only a page with its own offers a full preview
      if (scriptsBlocked) return stage.source;
      return injectArtifactBridge(stage.source, instanceId);
    }
    if (stage.kind === "svg") {
      return buildSvgStageHtml(stage.source);
    }
    return null;
  }, [instanceId, stage.kind, stage.source]);

  const canvasArtboards = useMemo(() => {
    if (!iframeSrcDoc) return [];
    const [board] = extractWireframeArtboardsFromMarkdown(displayedContent, title);
    return [{ ...(board ?? { id: draft.id, label: title }), srcDoc: iframeSrcDoc }];
  }, [displayedContent, draft.id, iframeSrcDoc, title]);

  const viewportWidth = ARTIFACT_VIEWPORTS[viewport].width;
  const commentsLabel = isZh ? "评论与批注" : "Comments";
  const expandLabel = expanded
    ? isZh
      ? "还原宽度"
      : "Restore width"
    : isZh
      ? "加宽预览"
      : "Expand";
  const moreLabel = shareActive
    ? isZh
      ? "更多操作（分享链接生效中）"
      : "More actions (share link active)"
    : isZh
      ? "更多操作"
      : "More actions";
  const toggleComments = () => setCommentsOpen((prev) => !prev);

  return (
    <div
      data-testid="draft-artifact-stage"
      data-draft-id={draft.id}
      className="@container flex h-full min-h-0 flex-col bg-surface text-foreground"
    >
      {/* Top bar */}
      <div
        data-testid="draft-artifact-stage-header"
        className="flex shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-background-secondary px-3 py-2"
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
          {leadingSlot}
          {!leadingSlot ? (
            <Sparkles size={14} strokeWidth={1.85} className="shrink-0 text-brand" />
          ) : null}

          {editingTitle && !viewingVersion ? (
            <div className="w-48 min-w-0 shrink">
              <Input
                size="sm"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => void handleSaveTitle()}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleSaveTitle();
                  if (e.key === "Escape") {
                    setTitleDraft(draft.title || "");
                    setEditingTitle(false);
                  }
                }}
                autoFocus
              />
            </div>
          ) : (
            <UnstyledAction
              data-testid="draft-artifact-stage-title"
              onClick={() => {
                if (!viewingVersion) setEditingTitle(true);
              }}
              title={isZh ? `${title}（点击重命名）` : `${title} (click to rename)`}
              className="group inline-flex min-w-0 flex-1 items-center gap-1 overflow-hidden rounded px-1 py-0.5 text-left transition-colors hover:bg-surface-hover/70"
            >
              <span className="truncate text-[13px] font-semibold">{title}</span>
              {!viewingVersion ? (
                <Pencil
                  size={11}
                  className="shrink-0 text-foreground-muted opacity-0 transition-opacity group-hover:opacity-80"
                />
              ) : null}
            </UnstyledAction>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {stage.kind === "html" && !showCanvas && view === "preview" ? (
            <SegmentedControl size="sm">
              <SegmentedControlItem
                aria-pressed={viewport === "desktop"}
                aria-label="Desktop"
                title={ARTIFACT_VIEWPORTS.desktop.label}
                onClick={() => setViewport("desktop")}
                className="px-1.5"
              >
                <Monitor size={12} />
              </SegmentedControlItem>
              <SegmentedControlItem
                aria-pressed={viewport === "tablet"}
                aria-label="Tablet"
                title={ARTIFACT_VIEWPORTS.tablet.label}
                onClick={() => setViewport("tablet")}
                className="px-1.5"
              >
                <Tablet size={12} />
              </SegmentedControlItem>
              <SegmentedControlItem
                aria-pressed={viewport === "mobile"}
                aria-label="Mobile"
                title={ARTIFACT_VIEWPORTS.mobile.label}
                onClick={() => setViewport("mobile")}
                className="px-1.5"
              >
                <Smartphone size={12} />
              </SegmentedControlItem>
            </SegmentedControl>
          ) : null}

          {!isCanvasFile ? (
            <SegmentedControl size="sm">
              <SegmentedControlItem
                aria-pressed={view === "preview"}
                onClick={() => setView("preview")}
                aria-label={isZh ? "预览" : "Preview"}
                title={isZh ? "预览" : "Preview"}
                data-testid="draft-artifact-stage-preview"
                className="gap-1 px-2 text-xs"
              >
                <Eye size={12} />
                <span className="hidden @min-[540px]:inline">{isZh ? "预览" : "Preview"}</span>
              </SegmentedControlItem>
              {!viewingVersion ? (
                <SegmentedControlItem
                  aria-pressed={view === "edit"}
                  onClick={() => setView("edit")}
                  aria-label={isZh ? "编辑" : "Edit"}
                  title={isZh ? "编辑正文" : "Edit content"}
                  data-testid="draft-artifact-stage-edit"
                  className="gap-1 px-2 text-xs"
                >
                  <Pencil size={12} />
                  <span className="hidden @min-[540px]:inline">{isZh ? "编辑" : "Edit"}</span>
                </SegmentedControlItem>
              ) : null}
              <SegmentedControlItem
                aria-pressed={view === "source"}
                onClick={() => setView("source")}
                aria-label={isZh ? "源码" : "Source"}
                title={isZh ? "源码" : "Source"}
                data-testid="draft-artifact-stage-source"
                className="gap-1 px-2 text-xs"
              >
                <Code2 size={12} />
                <span className="hidden @min-[540px]:inline">{isZh ? "源码" : "Source"}</span>
              </SegmentedControlItem>
            </SegmentedControl>
          ) : null}

          {/* On a phone comments and full screen move into ⋯, so the title keeps its room */}
          {!compact ? (
            <IconButton
              variant="ghost"
              size="icon-sm"
              active={commentsOpen}
              aria-label={commentsLabel}
              title={comments.length > 0 ? `${commentsLabel} (${comments.length})` : commentsLabel}
              onClick={toggleComments}
              data-testid="draft-artifact-stage-comments-btn"
              className="relative"
            >
              <MessageSquare size={14} />
              {comments.length > 0 ? (
                <span className="absolute -top-0.5 -right-0.5 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-brand px-0.5 font-mono text-[9px] font-semibold text-white">
                  {comments.length}
                </span>
              ) : null}
            </IconButton>
          ) : null}

          <Menu>
            <MenuTrigger
              render={
                <IconButton
                  ref={moreRef}
                  variant="ghost"
                  size="icon-sm"
                  active={morePanel !== null}
                  aria-label={moreLabel}
                  title={moreLabel}
                  data-testid="draft-artifact-stage-more"
                  className="relative"
                />
              }
            >
              {exporter.busy ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <MoreHorizontal size={15} />
              )}
              {shareActive ? (
                <span
                  data-testid="draft-share-marker"
                  className="absolute top-1 right-1 size-1.5 rounded-full bg-brand"
                />
              ) : null}
            </MenuTrigger>
            <MenuPopup align="end" className="min-w-[200px]">
              {compact ? (
                <>
                  <MenuItem
                    data-testid="draft-artifact-stage-comments-item"
                    onClick={toggleComments}
                  >
                    <MessageSquare size={14} />
                    <span className="flex-1">{commentsLabel}</span>
                    {comments.length > 0 ? (
                      <span className="text-[11px] text-foreground-muted">{comments.length}</span>
                    ) : null}
                  </MenuItem>
                  {onToggleExpanded ? (
                    <MenuItem
                      data-testid="draft-artifact-stage-expand-item"
                      onClick={onToggleExpanded}
                    >
                      {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                      <span>
                        {expanded
                          ? isZh
                            ? "退出全屏"
                            : "Exit full screen"
                          : isZh
                            ? "全屏"
                            : "Full screen"}
                      </span>
                    </MenuItem>
                  ) : null}
                  <MenuSeparator />
                </>
              ) : null}
              {sharesState.available !== false ? (
                <MenuItem data-testid="draft-share-button" onClick={() => setMorePanel("share")}>
                  <Share2 size={14} />
                  <span className="flex-1">{isZh ? "分享链接" : "Share link"}</span>
                  {shareActive ? (
                    <span className="text-[11px] text-brand">{isZh ? "生效中" : "Active"}</span>
                  ) : null}
                </MenuItem>
              ) : null}
              {versionsState.available !== false ? (
                <MenuItem
                  data-testid="draft-history-button"
                  onClick={() => {
                    setMorePanel("history");
                    void versionsState.load();
                  }}
                >
                  <History size={14} />
                  <span>{isZh ? "历史版本" : "Version history"}</span>
                </MenuItem>
              ) : null}
              {onOpenInArtifacts ? (
                <MenuItem
                  onClick={() => onOpenInArtifacts(draft)}
                  data-testid="draft-artifact-stage-open-full"
                >
                  <ExternalLink size={14} />
                  <span>{isZh ? "在产出中打开" : "Open in Artifacts"}</span>
                </MenuItem>
              ) : null}
              <MenuSeparator />
              <ArtifactExportMenuItems
                kind="doc"
                isZh={isZh}
                busy={exporter.busy}
                runExport={exporter.runExport}
              />
              <MenuSeparator />
              <MenuItem
                data-testid="draft-artifact-stage-copy"
                onClick={() => void handleCopy(displayedContent)}
              >
                <Copy size={14} />
                <span>{isZh ? "复制内容" : "Copy content"}</span>
              </MenuItem>
              <MenuItem onClick={() => void handleCopy(draft.id)}>
                <Hash size={14} />
                <span className="flex-1">{isZh ? "复制 ID" : "Copy ID"}</span>
                <span className="font-mono text-[11px] text-foreground-muted">
                  {draft.id.slice(0, 8)}
                </span>
              </MenuItem>
              {onDraftDeleted ? (
                <>
                  <MenuSeparator />
                  <MenuItem
                    variant="destructive"
                    data-testid="draft-artifact-stage-delete"
                    onClick={() => setDeleteOpen(true)}
                  >
                    <Trash2 size={14} />
                    <span>{isZh ? "删除产物" : "Delete artifact"}</span>
                  </MenuItem>
                </>
              ) : null}
            </MenuPopup>
          </Menu>

          {!compact && onToggleExpanded ? (
            <IconButton
              variant="ghost"
              size="icon-sm"
              aria-label={expandLabel}
              title={expandLabel}
              onClick={onToggleExpanded}
              data-testid="draft-artifact-stage-expand"
            >
              {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </IconButton>
          ) : null}

          {onClose ? (
            <IconButton
              variant="ghost"
              size="icon-sm"
              aria-label={isZh ? "关闭预览" : "Close preview"}
              title={isZh ? "关闭预览" : "Close preview"}
              onClick={onClose}
              data-testid="draft-artifact-stage-close"
            >
              <X size={14} />
            </IconButton>
          ) : null}

          {morePanel === "share" ? (
            <ShareOverlay
              kind="draft"
              targetId={draft.id}
              compact={compact}
              state={sharesState}
              anchor={moreRef.current}
              onClose={() => setMorePanel(null)}
            />
          ) : morePanel === "history" ? (
            <HistoryOverlay
              draftId={draft.id}
              currentTitle={draft.title}
              compact={compact}
              state={versionsState}
              anchor={moreRef.current}
              onClose={() => setMorePanel(null)}
              onView={(ver) => {
                setViewingVersion(ver);
                setView("preview");
              }}
            />
          ) : null}
        </div>
      </div>

      {/* Historical version banner */}
      {viewingVersion ? (
        <div className="shrink-0 px-3 pt-2">
          <VersionBanner
            draftId={draft.id}
            version={viewingVersion}
            currentTitle={draft.title}
            compact={compact}
            onBack={() => setViewingVersion(null)}
            onRestored={(restored) => {
              setViewingVersion(null);
              setContentDraft(restored.content);
              setTitleDraft(restored.title);
              onDraftUpdated?.(restored);
              showNotice(isZh ? "已恢复到所选版本" : "Restored version");
            }}
          />
        </div>
      ) : null}

      {/* Edit toolbar when in edit mode */}
      {view === "edit" && !viewingVersion ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-background-secondary/60 px-3 py-1.5 text-xs">
          <span className="text-foreground-muted">
            {isDirty
              ? isZh
                ? "有未保存更改 · ⌘S 保存"
                : "Unsaved changes · ⌘S to save"
              : isZh
                ? "已同步 · Markdown / HTML"
                : "Saved · Markdown / HTML"}
          </span>
          <div className="flex items-center gap-1.5">
            {isDirty ? (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setContentDraft(draft.content)}
                disabled={saving}
              >
                <RotateCcw size={12} />
                <span>{isZh ? "还原" : "Revert"}</span>
              </Button>
            ) : null}
            <Button
              variant="primary"
              size="xs"
              onClick={() => void handleSaveContent()}
              disabled={!isDirty || saving}
              data-testid="draft-artifact-stage-save"
            >
              {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
              <span>{isZh ? "保存" : "Save"}</span>
            </Button>
          </div>
        </div>
      ) : null}

      {runtimeError ? (
        <div className="shrink-0 px-3 pt-2">
          <NoticeBanner
            tone="danger"
            icon={<AlertTriangle size={14} className="text-destructive" />}
            title={isZh ? "原型运行报错" : "Artifact runtime error"}
            description={runtimeError}
            actions={
              onSendToAgent ? (
                <Button
                  size="xs"
                  variant="primary"
                  onClick={() => {
                    onSendToAgent(
                      formatArtifactFeedback(
                        draft,
                        `Runtime error in preview: ${runtimeError}`,
                      ),
                    );
                    setRuntimeError(null);
                  }}
                >
                  {isZh ? "发给 Agent 修复" : "Send error to Agent"}
                </Button>
              ) : null
            }
          />
        </div>
      ) : null}

      {/* Main stage body */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
        {isSummaryLoading && !viewingVersion ? (
          <div
            data-testid="draft-artifact-stage-loading"
            className="flex min-h-0 flex-1 items-center justify-center gap-2 text-xs text-foreground-muted"
          >
            <Loader2 size={14} className="animate-spin" />
            <span>{isZh ? "正在加载完整内容…" : "Loading full content…"}</span>
          </div>
        ) : view === "edit" && !viewingVersion ? (
          <div className="flex min-h-0 flex-1 flex-col p-3">
            <Textarea
              value={contentDraft}
              onChange={(e) => setContentDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
                  e.preventDefault();
                  void handleSaveContent();
                }
              }}
              placeholder={
                isZh
                  ? "在此编写 Markdown 文档或 HTML 内容…"
                  : "Write Markdown or HTML content here…"
              }
              data-testid="draft-artifact-stage-editor"
              className="min-h-0 flex-1 resize-none font-mono text-[13px] leading-[1.6]"
            />
          </div>
        ) : view === "source" ? (
          <div className="min-h-0 flex-1 overflow-auto p-3.5">
            <pre className="m-0 whitespace-pre-wrap break-words font-mono text-xs leading-[19px] text-foreground">
              {displayedContent}
            </pre>
          </div>
        ) : showCanvas ? (
          <LiveCanvasStage
            key={draft.id}
            version={draft.project_group || undefined}
            artboards={canvasArtboards}
            hideFullscreenButton
          />
        ) : isCanvasFile ? (
          <div
            className={cn(
              "flex min-h-0 flex-1 overflow-auto bg-background-secondary/50",
              viewportWidth ? "justify-center p-3" : "flex-col",
            )}
          >
            <ArtifactFrame
              key={`${draft.id}:${viewingVersion?.id ?? draft.updated_at}`}
              title={title}
              sandbox="allow-scripts allow-forms allow-popups allow-modals"
              html={iframeSrcDoc}
              data-testid="draft-artifact-stage-iframe"
              className={cn(
                "border-0 bg-white",
                viewportWidth
                  ? "h-full rounded-xl border border-border-outline shadow-md"
                  : "h-full w-full flex-1",
              )}
              style={viewportWidth ? { width: viewportWidth, maxWidth: "100%" } : undefined}
            />
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
            <DraftArtifactPreview
              content={displayedContent}
              projectGroup={draft.project_group}
              sourceMachineId={draft.source_machine_id}
              activeMachineId={activeMachineId}
            />
          </div>
        )}
      </div>

      {/* Collapsible Comments & Agent Feedback Drawer */}
      {commentsOpen ? (
        <div
          data-testid="draft-artifact-stage-comments"
          className="flex max-h-[42%] shrink-0 flex-col border-t border-border-outline bg-background-secondary/80"
        >
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-outline/70 px-3 py-1.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <MessageSquare size={12} className="text-brand" />
              <span>
                {isZh ? `评论与批注 (${comments.length})` : `Comments (${comments.length})`}
              </span>
            </span>
            <IconButton
              variant="ghost"
              size="icon-xs"
              aria-label={isZh ? "收起评论" : "Close comments"}
              onClick={() => setCommentsOpen(false)}
            >
              <X size={12} />
            </IconButton>
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 py-2">
            {commentsLoading ? (
              <div className="flex items-center gap-1.5 py-2 text-xs text-foreground-muted">
                <Loader2 size={12} className="animate-spin" />
                <span>{isZh ? "加载评论中…" : "Loading comments…"}</span>
              </div>
            ) : comments.length === 0 ? (
              <div className="py-2 text-xs text-foreground-muted">
                {isZh
                  ? "还没有评论。写下修改意见，可以直接保存或一键发给 Agent 修改。"
                  : "No comments yet. Leave notes here or send feedback straight to the Agent."}
              </div>
            ) : (
              comments.map((c) => (
                <div
                  key={c.id}
                  className="group flex flex-col gap-1 rounded-lg border border-border-outline/70 bg-surface px-2.5 py-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-foreground-secondary">
                      {c.author_name || (isZh ? "我" : "Me")}
                    </span>
                    <div className="flex items-center gap-1 opacity-75 transition-opacity group-hover:opacity-100">
                      {onSendToAgent ? (
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => {
                            onSendToAgent(formatArtifactFeedback(draft, c.body));
                            showNotice(isZh ? "已发给 Agent" : "Sent to Agent");
                          }}
                        >
                          <Send size={11} />
                          <span>{isZh ? "发给 Agent" : "Send"}</span>
                        </Button>
                      ) : null}
                      <IconButton
                        variant="ghost"
                        size="icon-xs"
                        aria-label={isZh ? "删除评论" : "Delete comment"}
                        onClick={() => void handleDeleteComment(c.id)}
                      >
                        <Trash2 size={11} />
                      </IconButton>
                    </div>
                  </div>
                  <p className="m-0 whitespace-pre-wrap break-words text-foreground">
                    {c.body}
                  </p>
                </div>
              ))
            )}
          </div>

          <div className="flex shrink-0 flex-col gap-1.5 border-t border-border-outline/70 bg-surface p-2.5">
            <Textarea
              value={commentBody}
              onChange={(e) => setCommentBody(e.target.value)}
              rows={2}
              placeholder={
                isZh
                  ? "写下批注或让 Agent 修改的具体要求…"
                  : "Add a comment or revision note for the Agent…"
              }
              className="min-h-[54px] text-xs"
            />
            <div className="flex items-center justify-end gap-1.5">
              <Button
                variant="outline"
                size="xs"
                disabled={!commentBody.trim() || commentBusy}
                onClick={() => void handleAddComment(false)}
              >
                {isZh ? "仅记录评论" : "Save comment"}
              </Button>
              {onSendToAgent ? (
                <Button
                  variant="primary"
                  size="xs"
                  disabled={!commentBody.trim() || commentBusy}
                  onClick={() => void handleAddComment(true)}
                >
                  <Send size={11} />
                  <span>{isZh ? "评论并发给 Agent" : "Comment & Send"}</span>
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* Delete confirmation dialog */}
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen} className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{isZh ? "确认删除产物？" : "Delete artifact?"}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <p className="m-0 text-xs leading-relaxed text-foreground-secondary">
            {isZh
              ? `将永久删除「${title}」，此操作无法撤销。`
              : `This will permanently delete "${title}". This action cannot be undone.`}
          </p>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => setDeleteOpen(false)}>
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={deleting}
            onClick={() => void handleDelete()}
          >
            {deleting ? <Loader2 size={13} className="animate-spin" /> : null}
            <span>{isZh ? "删除" : "Delete"}</span>
          </Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
}
