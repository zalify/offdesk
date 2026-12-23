import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { useI18n } from "@/lib/i18n";
import {
  Archive,
  Check,
  CheckSquare,
  Copy,
  FileText,
  MoreHorizontal,
  PanelRight,
  Pencil,
  Plus,
  RotateCcw,
  Send,
  Share2,
  Terminal,
  Trash2,
  X,
} from "lucide-react";

import {
  Badge,
  Button,
  IconButton,
  Input,
  Sheet,
  SheetPopup,
  Textarea,
  UnstyledAction,
} from "@/components/odk-ui";
import { CompactMemoMarkdown } from "../DraftArtifactPreview.web";
import { LazyShareButton } from "../draftdb/ShareControl.web";
import { cn } from "@/lib/cn";
import {
  detectArtifactBadges,
  draftDisplayTitle,
  excerptFromMarkdown,
  formatFullTimestamp,
  isRawMarkupDocument,
  isShortMemo,
  relativeTime,
} from "@/lib/draftTags";
import { hasStageableArtifact } from "@/lib/artifactStage";
import type { DraftInfo } from "@/lib/api";
import { hydrateDraft } from "@/lib/usePrecisionHubState";

const MAX_CHIPS = 4;

interface DraftCardProps {
  draft: DraftInfo;
  activeMachineId?: string | null;
  compact: boolean;
  copied: boolean;
  selectedTag: string | null;
  onOpen: () => void;
  onSelectTag: (tag: string) => void;
  onCopy: () => void;
  onArchive: () => void;
  onDelete: () => Promise<void>;
  onInlineEdit: (patch: { title: string; content: string }) => Promise<void>;
  onAppend: (content: string) => Promise<void>;
  onShareCreated?: () => void;
  onTurnIntoTodo?: () => void;
  onPromoteToDoc?: () => Promise<void> | void;
  onOpenStage?: () => void;
  onSend?: () => void;
}

/** Compact card timestamp: `20:12` today, `12-16 20:12` this year, else `2025-12-16`. */
export function formatCardTime(ms: number, now: number = Date.now()): string {
  const d = new Date(ms);
  const n = new Date(now);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const sameDay =
    d.getFullYear() === n.getFullYear() &&
    d.getMonth() === n.getMonth() &&
    d.getDate() === n.getDate();
  if (sameDay) return `${hh}:${mm}`;
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  if (d.getFullYear() === n.getFullYear()) return `${mo}-${dd} ${hh}:${mm}`;
  return `${d.getFullYear()}-${mo}-${dd}`;
}

/**
 * Tags shown in the card footer. Short memos already render inline `#tags`
 * as pills in the body, and raw HTML/SVG documents produce bogus inline tags
 * from CSS colours (`#fff`, `#eee`), so inline tags are dropped in both cases.
 */
export function resolveFooterTags(
  draft: Pick<DraftInfo, "tags" | "inline_tags" | "content" | "summary_only" | "content_preview">,
  shortMemo: boolean,
): string[] {
  const tags = draft.tags ?? [];
  const inline = new Set((draft.inline_tags ?? []).map((t) => t.toLowerCase()));
  const body = draft.summary_only ? (draft.content_preview ?? draft.content) : draft.content;
  const dropInline =
    (shortMemo && body.trim().length > 0) || isRawMarkupDocument(body);
  return dropInline ? tags.filter((t) => !inline.has(t.toLowerCase())) : tags;
}

function SheetActionRow({
  icon,
  label,
  onClick,
  destructive = false,
  disabled = false,
  testId,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  destructive?: boolean;
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={disabled}
      data-testid={testId}
      onClick={onClick}
      className={cn(
        "h-11 w-full justify-start gap-3 rounded-lg px-3 text-[14px] font-normal",
        destructive && "text-destructive-foreground hover:bg-destructive/8",
      )}
    >
      {icon}
      <span>{label}</span>
    </Button>
  );
}

export function DraftCard({
  draft: d,
  activeMachineId = null,
  compact,
  copied,
  selectedTag,
  onOpen,
  onSelectTag,
  onCopy,
  onArchive,
  onDelete,
  onInlineEdit,
  onAppend,
  onShareCreated,
  onTurnIntoTodo,
  onPromoteToDoc,
  onOpenStage,
  onSend,
}: DraftCardProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const t = (zh: string, en: string) => (isZh ? zh : en);

  const previewContent = d.summary_only ? (d.content_preview ?? d.content) : d.content;
  const shortMemo = useMemo(() => isShortMemo(d), [d]);
  const stageable = useMemo(() => hasStageableArtifact(previewContent), [previewContent]);
  const excerpt = useMemo(() => (shortMemo ? "" : excerptFromMarkdown(previewContent)), [shortMemo, previewContent]);
  const badges = useMemo(() => (shortMemo ? [] : detectArtifactBadges(previewContent)), [shortMemo, previewContent]);
  const displayTitle = useMemo(() => draftDisplayTitle(d), [d]);

  const inline = useMemo(() => new Set((d.inline_tags ?? []).map((tag) => tag.toLowerCase())), [d.inline_tags]);
  const footerTags = useMemo(
    () => resolveFooterTags(d, shortMemo),
    [d, shortMemo],
  );
  const shown = footerTags.slice(0, MAX_CHIPS);
  const hidden = footerTags.length - shown.length;

  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(d.title);
  const [editContent, setEditContent] = useState(previewContent);
  const [editBusy, setEditBusy] = useState(false);
  const [editErr, setEditErr] = useState<string | null>(null);

  const [appending, setAppending] = useState(false);
  const [appendText, setAppendText] = useState("");
  const [appendBusy, setAppendBusy] = useState(false);
  const [appendErr, setAppendErr] = useState<string | null>(null);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const editAreaRef = useRef<HTMLTextAreaElement>(null);
  const appendAreaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (editing) editAreaRef.current?.focus();
  }, [editing]);

  useEffect(() => {
    if (appending) appendAreaRef.current?.focus();
  }, [appending]);

  const startEdit = () => {
    setAppending(false);
    setConfirmDelete(false);
    setEditTitle(d.title);
    setEditContent(previewContent);
    setEditErr(null);
    setEditing(true);
    if (d.summary_only) {
      setEditBusy(true);
      void hydrateDraft(d)
        .then((full) => {
          setEditTitle(full.title);
          setEditContent(full.content);
        })
        .catch(() => {})
        .finally(() => {
          setEditBusy(false);
        });
    }
  };

  const cancelEdit = () => {
    setEditing(false);
    setEditErr(null);
  };

  const saveEdit = async () => {
    if (editBusy) return;
    if (!editTitle.trim() && !editContent.trim()) {
      setEditErr(t("闪念内容不能为空", "Memo cannot be completely empty."));
      return;
    }
    setEditBusy(true);
    setEditErr(null);
    try {
      await onInlineEdit({ title: editTitle.trim(), content: editContent });
      setEditing(false);
    } catch (err) {
      setEditErr(err instanceof Error ? err.message : String(err));
    } finally {
      setEditBusy(false);
    }
  };

  const startAppend = () => {
    setEditing(false);
    setConfirmDelete(false);
    setAppendText("");
    setAppendErr(null);
    setAppending(true);
  };

  const submitAppend = async () => {
    if (appendBusy || !appendText.trim()) return;
    setAppendBusy(true);
    setAppendErr(null);
    try {
      await onAppend(appendText.trim());
      setAppendText("");
      setAppending(false);
    } catch (err) {
      setAppendErr(err instanceof Error ? err.message : String(err));
    } finally {
      setAppendBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    try {
      await onDelete();
      setConfirmDelete(false);
      setMenuOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (editing || appending) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onOpen();
    }
  };

  const busyInline = editing || appending;
  const hasExplicitTitle = d.title.trim().length > 0;
  const showTitleRow = !shortMemo || hasExplicitTitle;

  // ── Actions (desktop hover toolbar / mobile overflow trigger) ─────────────
  const actions = compact ? (
    <IconButton
      variant="ghost"
      size="icon-sm"
      data-testid={`draft-card-more-${d.id}`}
      aria-label={t("更多操作", "More actions")}
      onClick={(e) => {
        e.stopPropagation();
        setMenuOpen(true);
      }}
      className="-mr-1.5 -mt-1 shrink-0 text-foreground-muted hover:text-foreground"
    >
      <MoreHorizontal className="size-4" />
    </IconButton>
  ) : (
    <div
      onClick={(e) => e.stopPropagation()}
      className={cn(
        "-mr-1 -mt-0.5 flex shrink-0 items-center gap-0.5 transition-opacity duration-150",
        busyInline || confirmDelete
          ? "opacity-100"
          : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100",
      )}
    >
      <IconButton
        variant="ghost"
        size="icon-xs"
        active={editing}
        data-testid={`draft-card-edit-${d.id}`}
        title={t("编辑", "Edit")}
        aria-label={t("编辑", "Edit")}
        onClick={startEdit}
      >
        <Pencil className="size-3.5" />
      </IconButton>
      <IconButton
        variant="ghost"
        size="icon-xs"
        active={appending}
        data-testid={`draft-card-append-${d.id}`}
        title={t("追加", "Append")}
        aria-label={t("追加", "Append")}
        onClick={startAppend}
      >
        <Plus className="size-3.5" />
      </IconButton>
      {onOpenStage && stageable ? (
        <IconButton
          variant="ghost"
          size="icon-xs"
          data-testid={`draft-card-stage-${d.id}`}
          title={t("在画布中打开", "Open in Stage")}
          aria-label={t("在画布中打开", "Open in Stage")}
          onClick={onOpenStage}
        >
          <PanelRight className="size-3.5" />
        </IconButton>
      ) : null}
      {onPromoteToDoc ? (
        <IconButton
          variant="ghost"
          size="icon-xs"
          data-testid={`draft-card-promote-doc-${d.id}`}
          title={t("转为文档", "Promote to doc")}
          aria-label={t("转为文档", "Promote to doc")}
          onClick={() => void onPromoteToDoc()}
        >
          <FileText className="size-3.5" />
        </IconButton>
      ) : null}
      {onTurnIntoTodo ? (
        <IconButton
          variant="ghost"
          size="icon-xs"
          data-testid={`draft-card-to-todo-${d.id}`}
          title={t("转为任务", "Turn into task")}
          aria-label={t("转为任务", "Turn into task")}
          onClick={onTurnIntoTodo}
        >
          <CheckSquare className="size-3.5" />
        </IconButton>
      ) : null}
      <IconButton
        variant="ghost"
        size="icon-xs"
        title={t("复制", "Copy")}
        aria-label={t("复制", "Copy")}
        onClick={onCopy}
        className={copied ? "text-success-foreground" : undefined}
      >
        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      </IconButton>
      {onSend ? (
        <IconButton
          variant="ghost"
          size="icon-xs"
          title={t("发送到终端", "Send to terminal")}
          aria-label={t("发送到终端", "Send to terminal")}
          onClick={onSend}
        >
          <Send className="size-3.5" />
        </IconButton>
      ) : null}
      <LazyShareButton
        targetId={d.id}
        compact={false}
        testId={`draft-card-share-${d.id}`}
        buttonStyle={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          width: 24,
          height: 24,
          borderRadius: 6,
          border: 0,
          background: "transparent",
          color: "inherit",
          cursor: "pointer",
          opacity: 0.8,
        }}
        onCreated={onShareCreated}
      >
        <Share2 size={13} />
      </LazyShareButton>
      <IconButton
        variant="ghost"
        size="icon-xs"
        data-testid={`draft-card-archive-${d.id}`}
        title={d.archived ? t("恢复", "Restore") : t("归档", "Archive")}
        aria-label={d.archived ? t("恢复", "Restore") : t("归档", "Archive")}
        onClick={onArchive}
      >
        {d.archived ? <RotateCcw className="size-3.5" /> : <Archive className="size-3.5" />}
      </IconButton>
      {confirmDelete ? (
        <>
          <Button
            variant="destructive-outline"
            size="xs"
            data-testid={`draft-card-delete-confirm-${d.id}`}
            disabled={deleting}
            onClick={() => void handleConfirmDelete()}
          >
            {deleting ? "…" : t("删除", "Delete")}
          </Button>
          <Button variant="ghost" size="xs" onClick={() => setConfirmDelete(false)}>
            {t("取消", "Cancel")}
          </Button>
        </>
      ) : (
        <IconButton
          variant="ghost"
          size="icon-xs"
          data-testid={`draft-card-delete-${d.id}`}
          title={t("删除", "Delete")}
          aria-label={t("删除", "Delete")}
          onClick={() => setConfirmDelete(true)}
          className="hover:text-destructive-foreground"
        >
          <Trash2 className="size-3.5" />
        </IconButton>
      )}
    </div>
  );

  const projectLabel = d.project_group && d.project_group !== "~" ? d.project_group : null;
  const hasFooter = !editing;

  return (
    <div
      data-testid={`draft-card-${d.id}`}
      data-card-kind={shortMemo ? "memo" : "document"}
      role="article"
      tabIndex={0}
      aria-label={displayTitle}
      onClick={() => {
        if (busyInline) return;
        onOpen();
      }}
      onKeyDown={onKeyDown}
      onMouseLeave={() => setConfirmDelete(false)}
      className={cn(
        "group relative flex min-w-0 shrink-0 flex-col gap-2 rounded-xl border border-border-outline bg-card px-3.5 py-3 text-left shadow-xs/5 outline-none transition-[border-color,box-shadow] duration-150",
        "focus-visible:ring-2 focus-visible:ring-ring/40",
        busyInline ? "cursor-default" : "cursor-pointer hover:border-border hover:shadow-sm/5",
      )}
    >
      {/* Title row (documents & titled memos) with actions on the right */}
      {editing ? null : showTitleRow ? (
        <div className="flex min-w-0 items-start gap-2">
          <h3
            className={cn(
              "m-0 min-w-0 flex-1 break-words text-[14px] font-semibold leading-snug text-foreground",
              shortMemo ? "" : "line-clamp-2",
            )}
          >
            {shortMemo ? d.title : displayTitle}
          </h3>
          {actions}
        </div>
      ) : null}

      {/* Body */}
      {editing ? (
        <div
          data-testid={`draft-card-inline-editor-${d.id}`}
          onClick={(e) => e.stopPropagation()}
          className="flex flex-col gap-2"
        >
          <Input
            size={compact ? "default" : "sm"}
            data-testid={`draft-card-edit-title-${d.id}`}
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            placeholder={t("标题（可选）", "Optional title…")}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void saveEdit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                cancelEdit();
              }
            }}
            className="font-semibold"
          />
          <Textarea
            ref={editAreaRef}
            size={compact ? "default" : "sm"}
            data-testid={`draft-card-edit-input-${d.id}`}
            value={editContent}
            onChange={(e) => setEditContent(e.target.value)}
            rows={4}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void saveEdit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                cancelEdit();
              }
            }}
            className="min-h-[84px] resize-y"
          />
          {editErr ? (
            <div role="alert" className="text-xs text-destructive-foreground">
              {editErr}
            </div>
          ) : null}
          <div className="flex items-center gap-2">
            <span className="hidden font-mono text-[11px] text-foreground-muted sm:inline">
              {t("⌘↵ 保存 · Esc 取消", "⌘↵ save · Esc cancel")}
            </span>
            <div className="flex-1" />
            <Button variant="outline" size={compact ? "sm" : "xs"} onClick={cancelEdit}>
              {t("取消", "Cancel")}
            </Button>
            <Button
              variant="primary"
              size={compact ? "sm" : "xs"}
              data-testid={`draft-card-edit-save-${d.id}`}
              disabled={editBusy}
              onClick={() => void saveEdit()}
            >
              {editBusy ? t("保存中…", "Saving…") : t("保存", "Save")}
            </Button>
          </div>
        </div>
      ) : shortMemo ? (
        previewContent.trim() ? (
          <div className="flex min-w-0 items-start gap-2">
            <div className="max-h-80 min-w-0 flex-1 overflow-hidden text-foreground">
              <CompactMemoMarkdown
                content={previewContent}
                sourceMachineId={d.source_machine_id}
                activeMachineId={activeMachineId}
                onSelectTag={onSelectTag}
              />
            </div>
            {!showTitleRow ? actions : null}
          </div>
        ) : !hasExplicitTitle ? (
          <div className="flex items-start gap-2">
            <span className="flex-1 text-xs text-foreground-muted">{t("（空闪念）", "(empty memo)")}</span>
            {actions}
          </div>
        ) : null
      ) : (
        <p
          className={cn(
            "m-0 break-words text-[13px] leading-relaxed text-foreground-muted",
            compact ? "line-clamp-2" : "line-clamp-3",
          )}
        >
          {excerpt || t("（空）", "(empty)")}
        </p>
      )}

      {/* Quick append box */}
      {appending ? (
        <div
          data-testid={`draft-card-append-box-${d.id}`}
          onClick={(e) => e.stopPropagation()}
          className="flex flex-col gap-2 rounded-lg border border-border-outline bg-background p-2"
        >
          <Textarea
            ref={appendAreaRef}
            unstyled
            size={compact ? "default" : "sm"}
            data-testid={`draft-card-append-input-${d.id}`}
            value={appendText}
            onChange={(e) => setAppendText(e.target.value)}
            placeholder={t("追加一段想法…（⌘↵）", "Append a follow-up thought… (⌘↵)")}
            rows={2}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void submitAppend();
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setAppending(false);
              }
            }}
            className="resize-none p-0"
          />
          {appendErr ? (
            <div role="alert" className="text-xs text-destructive-foreground">
              {appendErr}
            </div>
          ) : null}
          <div className="flex items-center justify-end gap-2">
            <Button variant="outline" size={compact ? "sm" : "xs"} onClick={() => setAppending(false)}>
              {t("取消", "Cancel")}
            </Button>
            <Button
              variant="primary"
              size={compact ? "sm" : "xs"}
              data-testid={`draft-card-append-submit-${d.id}`}
              disabled={appendBusy || !appendText.trim()}
              onClick={() => void submitAppend()}
            >
              {appendBusy ? t("追加中…", "Appending…") : t("追加", "Append")}
            </Button>
          </div>
        </div>
      ) : null}

      {/* Footer: meta · artifact badges · tags (single quiet line that wraps) */}
      {hasFooter ? (
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 text-[11.5px] leading-none text-foreground-muted">
          <span
            title={`${formatFullTimestamp(d.created_at)} · ${t("更新于", "updated")} ${relativeTime(d.updated_at)}`}
            className="shrink-0 tabular-nums"
          >
            {formatCardTime(d.created_at)}
          </span>
          {d.source_terminal_id ? (
            <span
              data-testid={`draft-card-cli-badge-${d.id}`}
              title={t(`来自终端 ${d.source_terminal_id}`, `Captured from terminal ${d.source_terminal_id}`)}
              className="inline-flex shrink-0 items-center gap-1"
            >
              <Terminal className="size-3 opacity-70" />
              CLI
            </span>
          ) : null}
          {projectLabel ? (
            <span className="min-w-0 max-w-[40%] truncate" title={projectLabel}>
              {projectLabel}
            </span>
          ) : null}
          {d.archived ? (
            <Badge variant="outline" size="sm">
              {t("已归档", "Archived")}
            </Badge>
          ) : null}
          {badges.length > 0 ? (
            <span data-testid={`draft-card-badges-${d.id}`} className="inline-flex flex-wrap items-center gap-1">
              {badges.map((b) => (
                <Badge key={b} variant="secondary" size="sm" className="font-mono">
                  {b}
                </Badge>
              ))}
            </span>
          ) : null}
          {shown.map((tag) => {
            const isActive = selectedTag?.toLowerCase() === tag.toLowerCase();
            const isInline = inline.has(tag.toLowerCase());
            return (
              <UnstyledAction
                key={tag}
                data-testid={`draft-card-tag-${d.id}-${tag}`}
                title={isInline ? t(`#${tag}（来自正文）`, `#${tag} (from the body)`) : `#${tag}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectTag(tag);
                }}
                className={cn(
                  "inline-flex h-5 max-w-full items-center rounded-md px-1.5 text-[11.5px] transition-colors",
                  isActive
                    ? "bg-primary/10 text-primary"
                    : "bg-secondary text-secondary-foreground hover:bg-secondary/80",
                )}
              >
                <span className="truncate">#{tag}</span>
              </UnstyledAction>
            );
          })}
          {hidden > 0 ? <span className="shrink-0">+{hidden}</span> : null}
        </div>
      ) : null}

      {/* Mobile overflow actions (Coss bottom Sheet) */}
      {compact ? (
        <Sheet
          open={menuOpen}
          onOpenChange={(next) => {
            setMenuOpen(next);
            if (!next) setConfirmDelete(false);
          }}
        >
          <SheetPopup
            side="bottom"
            showCloseButton={false}
            data-testid={`draft-card-menu-${d.id}`}
            className="flex w-full flex-col gap-1 rounded-t-2xl border-t border-border-outline bg-background p-3 pb-[max(12px,env(safe-area-inset-bottom))]"
          >
            <div onClick={(e) => e.stopPropagation()} className="flex flex-col gap-1">
              <div className="flex items-center gap-2 px-2 pb-2 pt-1">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-foreground">{displayTitle}</div>
                  <div className="truncate text-[11.5px] text-foreground-muted">
                    {formatFullTimestamp(d.created_at)}
                    {projectLabel ? ` · ${projectLabel}` : ""}
                  </div>
                </div>
                <IconButton
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setMenuOpen(false)}
                  aria-label={t("关闭", "Close")}
                >
                  <X className="size-4" />
                </IconButton>
              </div>

              <SheetActionRow
                icon={<Pencil className="size-4" />}
                label={t("编辑", "Edit")}
                onClick={() => {
                  setMenuOpen(false);
                  startEdit();
                }}
              />
              <SheetActionRow
                icon={<Plus className="size-4" />}
                label={t("追加内容", "Append")}
                onClick={() => {
                  setMenuOpen(false);
                  startAppend();
                }}
              />
              {onOpenStage && stageable ? (
                <SheetActionRow
                  testId={`draft-card-stage-${d.id}`}
                  icon={<PanelRight className="size-4" />}
                  label={t("在画布中打开", "Open in Stage")}
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenStage();
                  }}
                />
              ) : null}
              {onPromoteToDoc ? (
                <SheetActionRow
                  testId={`draft-card-promote-doc-${d.id}`}
                  icon={<FileText className="size-4" />}
                  label={t("转为文档", "Promote to doc")}
                  onClick={() => {
                    setMenuOpen(false);
                    void onPromoteToDoc();
                  }}
                />
              ) : null}
              {onTurnIntoTodo ? (
                <SheetActionRow
                  testId={`draft-card-to-todo-${d.id}`}
                  icon={<CheckSquare className="size-4" />}
                  label={t("转为任务", "Turn into task")}
                  onClick={() => {
                    setMenuOpen(false);
                    onTurnIntoTodo();
                  }}
                />
              ) : null}
              <SheetActionRow
                icon={copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                label={copied ? t("已复制", "Copied") : t("复制内容", "Copy")}
                onClick={() => {
                  onCopy();
                  setMenuOpen(false);
                }}
              />
              {onSend ? (
                <SheetActionRow
                  icon={<Send className="size-4" />}
                  label={t("发送到终端", "Send to terminal")}
                  onClick={() => {
                    setMenuOpen(false);
                    onSend();
                  }}
                />
              ) : null}
              <LazyShareButton
                targetId={d.id}
                compact
                testId={`draft-card-share-${d.id}`}
                buttonStyle={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  width: "100%",
                  height: 44,
                  padding: "0 12px",
                  borderRadius: 8,
                  border: 0,
                  background: "transparent",
                  color: "inherit",
                  fontSize: 14,
                  cursor: "pointer",
                  justifyContent: "flex-start",
                }}
                onCreated={onShareCreated}
              >
                <Share2 size={16} />
                {t("分享", "Share")}
              </LazyShareButton>
              <SheetActionRow
                icon={d.archived ? <RotateCcw className="size-4" /> : <Archive className="size-4" />}
                label={d.archived ? t("恢复", "Restore") : t("归档", "Archive")}
                onClick={() => {
                  setMenuOpen(false);
                  onArchive();
                }}
              />

              <div className="my-1 h-px bg-border-outline" />

              {confirmDelete ? (
                <div className="flex gap-2 px-1">
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={deleting}
                    onClick={() => void handleConfirmDelete()}
                    className="h-10 flex-1"
                  >
                    {deleting ? t("删除中…", "Deleting…") : t("确认删除", "Confirm delete")}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setConfirmDelete(false)}
                    className="h-10 flex-1"
                  >
                    {t("取消", "Cancel")}
                  </Button>
                </div>
              ) : (
                <SheetActionRow
                  destructive
                  icon={<Trash2 className="size-4" />}
                  label={t("删除", "Delete")}
                  onClick={() => setConfirmDelete(true)}
                />
              )}
            </div>
          </SheetPopup>
        </Sheet>
      ) : null}
    </div>
  );
}
