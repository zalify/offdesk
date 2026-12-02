import { useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  Check,
  CheckSquare,
  Copy,
  Maximize2,
  MoreHorizontal,
  PanelRight,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Send,
  Share2,
  Terminal,
  Trash2,
} from "lucide-react";
import type { KeyboardEvent } from "react";

import { CompactMemoMarkdown } from "../DraftArtifactPreview.web";
import { LazyShareButton } from "../draftdb/ShareControl.web";
import { MONO, Sheet, fieldStyle, smallBtn } from "../draftdb/ui.web";
import { chipStyle, ellipsis } from "./chipStyle";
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
  onPin: () => void;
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
  onPin,
  onArchive,
  onDelete,
  onInlineEdit,
  onAppend,
  onShareCreated,
  onTurnIntoTodo,
  onOpenStage,
  onSend,
}: DraftCardProps) {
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

  const showActions = hovered || editing || appending || confirmDelete || d.pinned;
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
        border: `1px solid ${d.pinned ? colorAlpha.accentLine : hovered ? colors.lineSoft : "rgb(var(--color-fg-0) / 0.05)"}`,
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
        {d.pinned && <Pin size={11} color={colors.accent} style={{ flexShrink: 0 }} />}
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
          <button
            type="button"
            data-testid={`draft-card-more-${d.id}`}
            aria-label="Memo actions"
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen(true);
            }}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: 30,
              height: 26,
              borderRadius: 5,
              border: `1px solid ${colors.lineSoft}`,
              background: colors.bg1,
              color: colors.fg2,
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            <MoreHorizontal size={14} />
          </button>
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
            <button
              type="button"
              data-testid={`draft-card-pin-${d.id}`}
              title={d.pinned ? "Unpin" : "Pin"}
              aria-label={d.pinned ? "Unpin" : "Pin"}
              onClick={onPin}
              style={iconActionBtn(d.pinned)}
            >
              <Pin size={12} />
            </button>
            <button
              type="button"
              data-testid={`draft-card-edit-${d.id}`}
              title="Inline edit"
              aria-label="Inline edit"
              onClick={startEdit}
              style={iconActionBtn(editing)}
            >
              <Pencil size={12} />
            </button>
            <button
              type="button"
              data-testid={`draft-card-append-${d.id}`}
              title="Quick append"
              aria-label="Quick append"
              onClick={startAppend}
              style={iconActionBtn(appending)}
            >
              <Plus size={12} />
            </button>
            {onOpenStage && stageable && (
              <button
                type="button"
                data-testid={`draft-card-stage-${d.id}`}
                title="Open in Artifact Stage"
                aria-label="Open in Artifact Stage"
                onClick={onOpenStage}
                style={iconActionBtn(false, colors.accent)}
              >
                <PanelRight size={12} />
              </button>
            )}
            {onTurnIntoTodo && (
              <button
                type="button"
                data-testid={`draft-card-to-todo-${d.id}`}
                title="Turn into Todo"
                aria-label="Turn into Todo"
                onClick={onTurnIntoTodo}
                style={iconActionBtn(false)}
              >
                <CheckSquare size={12} />
              </button>
            )}
            <button
              type="button"
              title="Copy content"
              aria-label="Copy content"
              onClick={onCopy}
              style={iconActionBtn(false, copied ? colors.ok : colors.fg2)}
            >
              {copied ? <Check size={12} /> : <Copy size={12} />}
            </button>
            {onSend && (
              <button
                type="button"
                title="Send to active terminal"
                aria-label="Send to active terminal"
                onClick={onSend}
                style={iconActionBtn(false)}
              >
                <Send size={12} />
              </button>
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
            <button
              type="button"
              data-testid={`draft-card-archive-${d.id}`}
              title={d.archived ? "Restore" : "Archive"}
              aria-label={d.archived ? "Restore" : "Archive"}
              onClick={onArchive}
              style={iconActionBtn(false)}
            >
              {d.archived ? <RotateCcw size={12} /> : <Archive size={12} />}
            </button>
            {confirmDelete ? (
              <>
                <button
                  type="button"
                  data-testid={`draft-card-delete-confirm-${d.id}`}
                  disabled={deleting}
                  onClick={() => void handleConfirmDelete()}
                  style={iconActionBtn(false, colors.err)}
                >
                  {deleting ? "…" : "Delete"}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  style={iconActionBtn(false)}
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                data-testid={`draft-card-delete-${d.id}`}
                title="Delete"
                aria-label="Delete"
                onClick={() => setConfirmDelete(true)}
                style={iconActionBtn(false, colors.fg2)}
              >
                <Trash2 size={12} />
              </button>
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
          <input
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
            style={{
              ...fieldStyle(compact),
              width: "100%",
              fontFamily: "var(--font-sans)",
              fontWeight: 600,
            }}
          />
          <textarea
            ref={editAreaRef}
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
            style={{
              width: "100%",
              minHeight: 84,
              resize: "vertical",
              padding: 8,
              borderRadius: 6,
              border: `1px solid ${colors.line}`,
              background: colors.bg1,
              color: colors.fg0,
              fontFamily: "var(--font-sans)",
              fontSize: compact ? "16px" : rem(13),
              lineHeight: 1.55,
              boxSizing: "border-box",
            }}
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
            <button type="button" onClick={cancelEdit} style={smallBtn({ compact })}>
              Cancel
            </button>
            <button
              type="button"
              data-testid={`draft-card-edit-save-${d.id}`}
              disabled={editBusy}
              onClick={() => void saveEdit()}
              style={smallBtn({ compact, active: true })}
            >
              {editBusy ? "Saving…" : "Save"}
            </button>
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
              Open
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
          <textarea
            ref={appendAreaRef}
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
            style={{
              width: "100%",
              resize: "none",
              border: "none",
              outline: "none",
              background: "transparent",
              color: colors.fg0,
              fontFamily: "var(--font-sans)",
              fontSize: compact ? "16px" : rem(12.5),
              lineHeight: 1.5,
              boxSizing: "border-box",
            }}
          />
          {appendErr && (
            <div role="alert" style={{ fontFamily: MONO, fontSize: rem(11), color: colors.err }}>
              {appendErr}
            </div>
          )}
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <div style={{ flex: 1 }} />
            <button type="button" onClick={() => setAppending(false)} style={smallBtn({ compact })}>
              Cancel
            </button>
            <button
              type="button"
              data-testid={`draft-card-append-submit-${d.id}`}
              disabled={appendBusy || !appendText.trim()}
              onClick={() => void submitAppend()}
              style={smallBtn({ compact, active: true })}
            >
              {appendBusy ? "Appending…" : "Append"}
            </button>
          </div>
        </div>
      )}

      {/* Tag chips */}
      {footerTags.length > 0 && !editing && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
          {shown.map((t) => (
            <button
              key={t}
              type="button"
              data-testid={`draft-card-tag-${d.id}-${t}`}
              title={inline.has(t.toLowerCase()) ? `#${t} (from the body)` : `#${t}`}
              onClick={(e) => {
                e.stopPropagation();
                onSelectTag(t);
              }}
              style={chipStyle({
                compact,
                inline: inline.has(t.toLowerCase()),
                active: selectedTag?.toLowerCase() === t.toLowerCase(),
              })}
            >
              <span style={ellipsis}>#{t}</span>
            </button>
          ))}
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
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onPin();
              }}
              style={{ ...smallBtn({ compact: true, active: d.pinned }), justifyContent: "flex-start" }}
            >
              <Pin size={14} />
              {d.pinned ? "Unpin" : "Pin"}
            </button>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                startEdit();
              }}
              style={{ ...smallBtn({ compact: true }), justifyContent: "flex-start" }}
            >
              <Pencil size={14} />
              Inline edit
            </button>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                startAppend();
              }}
              style={{ ...smallBtn({ compact: true }), justifyContent: "flex-start" }}
            >
              <Plus size={14} />
              Quick append
            </button>
            {onOpenStage && stageable && (
              <button
                type="button"
                data-testid={`draft-card-stage-${d.id}`}
                onClick={() => {
                  setMenuOpen(false);
                  onOpenStage();
                }}
                style={{ ...smallBtn({ compact: true }), justifyContent: "flex-start" }}
              >
                <PanelRight size={14} />
                Open in Artifact Stage
              </button>
            )}
            {onTurnIntoTodo && (
              <button
                type="button"
                data-testid={`draft-card-to-todo-${d.id}`}
                onClick={() => {
                  setMenuOpen(false);
                  onTurnIntoTodo();
                }}
                style={{ ...smallBtn({ compact: true }), justifyContent: "flex-start" }}
              >
                <CheckSquare size={14} />
                Turn into Todo
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onCopy();
                setMenuOpen(false);
              }}
              style={{ ...smallBtn({ compact: true }), justifyContent: "flex-start" }}
            >
              <Copy size={14} />
              {copied ? "Copied" : "Copy"}
            </button>
            {onSend && (
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onSend();
                }}
                style={{ ...smallBtn({ compact: true }), justifyContent: "flex-start" }}
              >
                <Send size={14} />
                Send to terminal
              </button>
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
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onArchive();
              }}
              style={{ ...smallBtn({ compact: true }), justifyContent: "flex-start" }}
            >
              {d.archived ? <RotateCcw size={14} /> : <Archive size={14} />}
              {d.archived ? "Restore" : "Archive"}
            </button>
            {confirmDelete ? (
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void handleConfirmDelete()}
                  style={{ ...smallBtn({ compact: true, danger: true }), flex: 1 }}
                >
                  {deleting ? "Deleting…" : "Confirm delete"}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  style={{ ...smallBtn({ compact: true }), flex: 1 }}
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                style={{ ...smallBtn({ compact: true, danger: true }), justifyContent: "flex-start" }}
              >
                <Trash2 size={14} />
                Delete
              </button>
            )}
          </div>
        </Sheet>
      )}
    </div>
  );
}
