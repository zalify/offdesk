import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import {
  Archive,
  Check,
  CheckSquare,
  Copy,
  Maximize2,
  MoreHorizontal,
  PanelRight,
  Pencil,
  Plus,
  RotateCcw,
  Send,
  Share2,
  Terminal,
  Trash2,
} from "lucide-react";
import type { KeyboardEvent } from "react";

import {
  ActionChip,
  Button,
  IconButton,
  Input,
  Textarea,
} from "@/components/odk-ui";
import { CompactMemoMarkdown } from "../DraftArtifactPreview.web";
import { LazyShareButton } from "../draftdb/ShareControl.web";
import { MONO, Sheet, smallBtn } from "../draftdb/ui.web";
import { ellipsis } from "./chipStyle";
import { cn } from "@/lib/cn";
import {
  detectArtifactBadges,
  draftDisplayTitle,
  excerptFromMarkdown,
  formatFullTimestamp,
  isShortMemo,
  relativeTime,
} from "@/lib/draftTags";
import { hasStageableArtifact } from "@/lib/artifactStage";
import type { DraftInfo } from "@/lib/api";
import { colors, colorAlpha } from "@/lib/colors";
import { rem } from "@/lib/rem";

const MAX_CHIPS = 5;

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
  onOpenStage?: () => void;
  onSend?: () => void;
}

function iconActionBtn(active = false, color?: string) {
  return {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    height: 24,
    padding: "0 6px",
    borderRadius: 5,
    border: `1px solid ${active ? colorAlpha.accentLine : "transparent"}`,
    background: active ? colorAlpha.accentSoft : "transparent",
    color: color ?? (active ? colors.accent : colors.fg2),
    fontFamily: MONO,
    fontSize: rem(11),
    cursor: "pointer",
    flexShrink: 0,
  } as const;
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
  onOpenStage,
  onSend,
}: DraftCardProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const shortMemo = useMemo(() => isShortMemo(d), [d.title, d.content]);
  const stageable = useMemo(() => hasStageableArtifact(d.content), [d.content]);
  const excerpt = useMemo(() => (shortMemo ? "" : excerptFromMarkdown(d.content)), [shortMemo, d.content]);
  const badges = useMemo(() => (shortMemo ? [] : detectArtifactBadges(d.content)), [shortMemo, d.content]);
  const displayTitle = useMemo(() => draftDisplayTitle(d), [d.title, d.content]);

  const tags = d.tags ?? [];
  const inline = useMemo(() => new Set((d.inline_tags ?? []).map((t) => t.toLowerCase())), [d.inline_tags]);
  // Short memo cards already render inline #tags as clickable pills inside CompactMemoMarkdown;
  // only show explicit tags in the footer to avoid repeating inline tags underneath.
  const footerTags = useMemo(
    () => (shortMemo && d.content.trim().length > 0 ? tags.filter((t) => !inline.has(t.toLowerCase())) : tags),
    [shortMemo, d.content, tags, inline],
  );
  const shown = footerTags.slice(0, MAX_CHIPS);
  const hidden = footerTags.length - shown.length;

  const [hovered, setHovered] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(d.title);
  const [editContent, setEditContent] = useState(d.content);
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
    if (editing) {
      editAreaRef.current?.focus();
    }
  }, [editing]);

  useEffect(() => {
    if (appending) {
      appendAreaRef.current?.focus();
    }
  }, [appending]);

  const startEdit = () => {
    setAppending(false);
    setConfirmDelete(false);
    setEditTitle(d.title);
    setEditContent(d.content);
    setEditErr(null);
    setEditing(true);
  };

  const cancelEdit = () => {
    setEditing(false);
    setEditErr(null);
  };

  const saveEdit = async () => {
    if (editBusy) return;
    if (!editTitle.trim() && !editContent.trim()) {
      setEditErr("Memo cannot be completely empty.");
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

  const showActions = hovered || editing || appending || confirmDelete;
  const hasExplicitTitle = d.title.trim().length > 0;

  return (
    <div
      data-testid={`draft-card-${d.id}`}
      data-card-kind={shortMemo ? "memo" : "document"}
      role="article"
      tabIndex={0}
      aria-label={displayTitle}
      onClick={() => {
        if (editing || appending) return;
        onOpen();
      }}
      onKeyDown={onKeyDown}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => {
        setHovered(false);
        setConfirmDelete(false);
      }}
      style={{
        padding: "12px 14px",
        borderRadius: 10,
        border: `1px solid ${hovered ? colors.lineSoft : "rgb(var(--color-fg-0) / 0.05)"}`,
        background: colors.bg2,
        boxShadow: hovered
          ? "0 3px 12px rgb(0 0 0 / 0.06), 0 1px 2px rgb(0 0 0 / 0.03)"
          : "0 1px 2px rgb(0 0 0 / 0.03)",
        cursor: editing || appending ? "default" : "pointer",
        display: "flex",
        flexDirection: "column",
        gap: 6,
        minWidth: 0,
        flexShrink: 0,
        transition: "border-color 120ms ease, box-shadow 120ms ease",
      }}
    >
      {/* Top metadata + quick actions bar */}
      <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
        <span
          title={`Created ${formatFullTimestamp(d.created_at)} · Updated ${relativeTime(d.updated_at)}`}
          style={{ fontFamily: MONO, fontSize: rem(11), color: colors.fg2, flexShrink: 0 }}
        >
          {formatFullTimestamp(d.created_at)}
        </span>
        {d.source_terminal_id && (
          <span
            data-testid={`draft-card-cli-badge-${d.id}`}
            title={`Captured from terminal ${d.source_terminal_id}`}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 3,
              fontFamily: MONO,
              fontSize: rem(10),
              padding: "0 5px",
              borderRadius: 4,
              border: `1px solid ${colors.lineSoft}`,
              background: colors.bg2,
              color: colors.fg2,
              flexShrink: 0,
            }}
          >
            <Terminal size={9} />
            CLI
          </span>
        )}
        {d.archived && (
          <span
            style={{
              fontFamily: MONO,
              fontSize: rem(10),
              color: colors.fg2,
              border: `1px solid ${colors.lineSoft}`,
              borderRadius: 4,
              padding: "0 5px",
              flexShrink: 0,
            }}
          >
            archived
          </span>
        )}
        {d.project_group && d.project_group !== "~" && (
          <span
            style={{
              fontFamily: MONO,
              fontSize: rem(10.5),
              padding: "0 5px",
              borderRadius: 4,
              background: colors.bg2,
              color: colors.fg2,
              ...ellipsis,
              maxWidth: "30%",
              flexShrink: 1,
            }}
          >
            {d.project_group}
          </span>
        )}
        <div style={{ flex: 1 }} />

        {/* Desktop hover quick actions / Mobile overflow trigger */}
        {compact ? (
          <IconButton
            variant="outline"
            size="icon-xs"
            data-testid={`draft-card-more-${d.id}`}
            aria-label="Memo actions"
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen(true);
            }}
          >
            <MoreHorizontal className="size-3.5" />
          </IconButton>
        ) : (
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 2,
              opacity: showActions ? 1 : 0,
              transition: "opacity 120ms ease",
              flexShrink: 0,
            }}
          >
            <IconButton
              variant="ghost"
              size="icon-xs"
              active={editing}
              data-testid={`draft-card-edit-${d.id}`}
              title="Inline edit"
              aria-label="Inline edit"
              onClick={startEdit}
            >
              <Pencil className="size-3" />
            </IconButton>
            <IconButton
              variant="ghost"
              size="icon-xs"
              active={appending}
              data-testid={`draft-card-append-${d.id}`}
              title="Quick append"
              aria-label="Quick append"
              onClick={startAppend}
            >
              <Plus className="size-3" />
            </IconButton>
            {onOpenStage && stageable && (
              <IconButton
                variant="ghost"
                size="icon-xs"
                data-testid={`draft-card-stage-${d.id}`}
                title="Open in Artifact Stage"
                aria-label="Open in Artifact Stage"
                onClick={onOpenStage}
                className="text-primary"
              >
                <PanelRight className="size-3" />
              </IconButton>
            )}
            {onTurnIntoTodo && (
              <IconButton
                variant="ghost"
                size="icon-xs"
                data-testid={`draft-card-to-todo-${d.id}`}
                title="Turn into Todo"
                aria-label="Turn into Todo"
                onClick={onTurnIntoTodo}
              >
                <CheckSquare className="size-3" />
              </IconButton>
            )}
            <IconButton
              variant="ghost"
              size="icon-xs"
              title="Copy content"
              aria-label="Copy content"
              onClick={onCopy}
              className={copied ? "text-success" : undefined}
            >
              {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
            </IconButton>
            {onSend && (
              <IconButton
                variant="ghost"
                size="icon-xs"
                title="Send to active terminal"
                aria-label="Send to active terminal"
                onClick={onSend}
              >
                <Send className="size-3" />
              </IconButton>
            )}
            <LazyShareButton
              targetId={d.id}
              compact={false}
              testId={`draft-card-share-${d.id}`}
              buttonStyle={iconActionBtn(false)}
              onCreated={onShareCreated}
            >
              <Share2 size={12} />
            </LazyShareButton>
            <IconButton
              variant="ghost"
              size="icon-xs"
              data-testid={`draft-card-archive-${d.id}`}
              title={d.archived ? "Restore" : "Archive"}
              aria-label={d.archived ? "Restore" : "Archive"}
              onClick={onArchive}
            >
              {d.archived ? <RotateCcw className="size-3" /> : <Archive className="size-3" />}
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
                  {deleting ? "…" : "Delete"}
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => setConfirmDelete(false)}
                >
                  Cancel
                </Button>
              </>
            ) : (
              <IconButton
                variant="ghost"
                size="icon-xs"
                data-testid={`draft-card-delete-${d.id}`}
                title="Delete"
                aria-label="Delete"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 className="size-3" />
              </IconButton>
            )}
          </div>
        )}
      </div>

      {/* Body: inline edit OR hybrid memo/document view */}
      {editing ? (
        <div
          data-testid={`draft-card-inline-editor-${d.id}`}
          onClick={(e) => e.stopPropagation()}
          style={{ display: "flex", flexDirection: "column", gap: 6 }}
        >
          <Input
            size={compact ? "default" : "sm"}
            data-testid={`draft-card-edit-title-${d.id}`}
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            placeholder="Optional title…"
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
            style={{ minHeight: 84, resize: "vertical" }}
          />
          {editErr && (
            <div role="alert" style={{ fontFamily: MONO, fontSize: rem(11.5), color: colors.err }}>
              {editErr}
            </div>
          )}
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontFamily: MONO, fontSize: rem(10.5), color: colors.fg2 }}>
              ⌘↵ save · Esc cancel
            </span>
            <div style={{ flex: 1 }} />
            <Button variant="outline" size={compact ? "sm" : "xs"} onClick={cancelEdit}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size={compact ? "sm" : "xs"}
              data-testid={`draft-card-edit-save-${d.id}`}
              disabled={editBusy}
              onClick={() => void saveEdit()}
            >
              {editBusy ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
      ) : shortMemo ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          {hasExplicitTitle && (
            <div
              style={{
                fontWeight: 600,
                fontSize: rem(13.5),
                color: colors.fg0,
                overflowWrap: "anywhere",
              }}
            >
              {d.title}
            </div>
          )}
          {d.content.trim() ? (
            <div style={{ maxHeight: 320, overflow: "hidden", color: colors.fg0 }}>
              <CompactMemoMarkdown
                content={d.content}
                sourceMachineId={d.source_machine_id}
                activeMachineId={activeMachineId}
                onSelectTag={onSelectTag}
              />
            </div>
          ) : (
            !hasExplicitTitle && (
              <div style={{ fontSize: rem(12), color: colors.fg2 }}>(empty note)</div>
            )
          )}
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
            <span
              style={{
                ...ellipsis,
                fontWeight: 650,
                fontSize: rem(14),
                color: colors.fg0,
                flex: 1,
              }}
            >
              {displayTitle}
            </span>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 3,
                fontFamily: MONO,
                fontSize: rem(10.5),
                color: colors.fg2,
                flexShrink: 0,
              }}
            >
              <Maximize2 size={10} />
              {isZh ? "打开" : "Open"}
            </span>
          </div>
          <div
            style={{
              fontSize: rem(12.5),
              color: colors.fg2,
              lineHeight: 1.5,
              display: "-webkit-box",
              WebkitLineClamp: 3,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
              overflowWrap: "anywhere",
            }}
          >
            {excerpt || "(empty)"}
          </div>
          {badges.length > 0 && (
            <div data-testid={`draft-card-badges-${d.id}`} style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
              {badges.map((b) => (
                <span
                  key={b}
                  style={{
                    fontFamily: MONO,
                    fontSize: rem(10.5),
                    padding: "1px 6px",
                    borderRadius: 4,
                    border: `1px solid ${colors.lineSoft}`,
                    background: colors.bg1,
                    color: colors.fg2,
                  }}
                >
                  {b}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Quick append box */}
      {appending && (
        <div
          data-testid={`draft-card-append-box-${d.id}`}
          onClick={(e) => e.stopPropagation()}
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 6,
            padding: 8,
            borderRadius: 6,
            border: `1px solid ${colorAlpha.accentLine}`,
            background: colors.bg1,
          }}
        >
          <Textarea
            ref={appendAreaRef}
            unstyled
            size={compact ? "default" : "sm"}
            data-testid={`draft-card-append-input-${d.id}`}
            value={appendText}
            onChange={(e) => setAppendText(e.target.value)}
            placeholder="Append a follow-up thought… (⌘↵)"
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
            style={{ resize: "none", padding: 0 }}
          />
          {appendErr && (
            <div role="alert" style={{ fontFamily: MONO, fontSize: rem(11), color: colors.err }}>
              {appendErr}
            </div>
          )}
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <div style={{ flex: 1 }} />
            <Button variant="outline" size={compact ? "sm" : "xs"} onClick={() => setAppending(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size={compact ? "sm" : "xs"}
              data-testid={`draft-card-append-submit-${d.id}`}
              disabled={appendBusy || !appendText.trim()}
              onClick={() => void submitAppend()}
            >
              {appendBusy ? "Appending…" : "Append"}
            </Button>
          </div>
        </div>
      )}

      {/* Tag chips */}
      {footerTags.length > 0 && !editing && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
          {shown.map((t) => {
            const isActive = selectedTag?.toLowerCase() === t.toLowerCase();
            const isInline = inline.has(t.toLowerCase());
            return (
              <ActionChip
                key={t}
                active={isActive}
                tone={isActive ? "brand" : "default"}
                data-testid={`draft-card-tag-${d.id}-${t}`}
                title={isInline ? `#${t} (from the body)` : `#${t}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectTag(t);
                }}
                className={cn(
                  "max-w-full rounded-md px-2 font-mono text-[11.5px] font-normal",
                  compact ? "min-h-8" : "min-h-5",
                  isInline && "border-dashed text-muted-foreground",
                )}
              >
                <span className="truncate">#{t}</span>
              </ActionChip>
            );
          })}
          {hidden > 0 && (
            <span style={{ fontSize: rem(11), color: colors.fg2, alignSelf: "center" }}>+{hidden}</span>
          )}
        </div>
      )}

      {/* Mobile overflow actions sheet */}
      {compact && menuOpen && (
        <Sheet
          title={displayTitle}
          onClose={() => {
            setMenuOpen(false);
            setConfirmDelete(false);
          }}
          testId={`draft-card-menu-${d.id}`}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ display: "flex", flexDirection: "column", gap: 8 }}
          >
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setMenuOpen(false);
                startEdit();
              }}
              className="justify-start"
            >
              <Pencil className="size-3.5" />
              Inline edit
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setMenuOpen(false);
                startAppend();
              }}
              className="justify-start"
            >
              <Plus className="size-3.5" />
              Quick append
            </Button>
            {onOpenStage && stageable && (
              <Button
                variant="outline"
                size="sm"
                data-testid={`draft-card-stage-${d.id}`}
                onClick={() => {
                  setMenuOpen(false);
                  onOpenStage();
                }}
                className="justify-start"
              >
                <PanelRight className="size-3.5" />
                Open in Artifact Stage
              </Button>
            )}
            {onTurnIntoTodo && (
              <Button
                variant="outline"
                size="sm"
                data-testid={`draft-card-to-todo-${d.id}`}
                onClick={() => {
                  setMenuOpen(false);
                  onTurnIntoTodo();
                }}
                className="justify-start"
              >
                <CheckSquare className="size-3.5" />
                Turn into Todo
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                onCopy();
                setMenuOpen(false);
              }}
              className="justify-start"
            >
              <Copy className="size-3.5" />
              {copied ? "Copied" : "Copy"}
            </Button>
            {onSend && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setMenuOpen(false);
                  onSend();
                }}
                className="justify-start"
              >
                <Send className="size-3.5" />
                Send to terminal
              </Button>
            )}
            <LazyShareButton
              targetId={d.id}
              compact
              testId={`draft-card-share-${d.id}`}
              buttonStyle={{ ...smallBtn({ compact: true }), justifyContent: "flex-start" }}
              onCreated={onShareCreated}
            >
              <Share2 size={14} />
              Share
            </LazyShareButton>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setMenuOpen(false);
                onArchive();
              }}
              className="justify-start"
            >
              {d.archived ? <RotateCcw className="size-3.5" /> : <Archive className="size-3.5" />}
              {d.archived ? "Restore" : "Archive"}
            </Button>
            {confirmDelete ? (
              <div style={{ display: "flex", gap: 8 }}>
                <Button
                  variant="destructive-outline"
                  size="sm"
                  disabled={deleting}
                  onClick={() => void handleConfirmDelete()}
                  className="flex-1"
                >
                  {deleting ? "Deleting…" : "Confirm delete"}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmDelete(false)}
                  className="flex-1"
                >
                  Cancel
                </Button>
              </div>
            ) : (
              <Button
                variant="destructive-outline"
                size="sm"
                onClick={() => setConfirmDelete(true)}
                className="justify-start"
              >
                <Trash2 className="size-3.5" />
                Delete
              </Button>
            )}
          </div>
        </Sheet>
      )}
    </div>
  );
}
