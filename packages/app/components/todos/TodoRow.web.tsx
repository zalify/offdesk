import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import {
  Calendar,
  CalendarPlus,
  Check,
  FileText,
  MoreHorizontal,
  Send,
  Terminal,
  Trash2,
} from "lucide-react";
import type { TodoInfo, TodoPriority } from "@offdesk/shared";

import { MONO, Sheet, fieldStyle, smallBtn } from "../draftdb/ui.web";
import { TagEditor } from "../drafts/TagEditor.web";
import { chipStyle, ellipsis } from "../drafts/chipStyle";
import {
  formatDueLabel,
  localTodayKey,
  offsetLocalDateKey,
  priorityLabel,
} from "@/lib/todoHelpers";
import { colors, colorAlpha } from "@/lib/colors";
import { rem } from "@/lib/rem";

interface TodoRowProps {
  todo: TodoInfo;
  today: string;
  compact: boolean;
  focused: boolean;
  expanded: boolean;
  allTagPaths: string[];
  availableNotes?: { id: string; label: string }[];
  selectedTag: string | null;
  onFocus: () => void;
  onToggleExpand: () => void;
  onToggleComplete: () => void;
  onSaveEdit: (patch: {
    title?: string;
    notes?: string;
    due_date?: string | null;
    priority?: TodoPriority;
  }) => Promise<void>;
  onTagsChange: (explicit: string[]) => Promise<void>;
  onSchedule: (dueDate: string | null) => void;
  onLinkNote?: (noteId: string | null) => void;
  onSelectTag: (tag: string) => void;
  onDelete: () => Promise<void>;
  onSendToTerminal?: () => void;
  onOpenDraft?: (draftId: string) => void;
}

function checkboxColor(priority: TodoPriority, done: boolean): string {
  if (done) return colors.accent;
  switch (priority) {
    case 3:
      return colors.err;
    case 2:
      return colors.warn;
    case 1:
      return colors.info;
    default:
      return colors.line;
  }
}

function hoverBtn(color?: string) {
  return {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    height: 24,
    padding: "0 6px",
    borderRadius: 5,
    border: "1px solid transparent",
    background: "transparent",
    color: color ?? colors.fg2,
    fontFamily: MONO,
    fontSize: rem(11),
    cursor: "pointer",
    flexShrink: 0,
  } as const;
}

export function TodoRow({
  todo: t,
  today,
  compact,
  focused,
  expanded,
  allTagPaths,
  availableNotes = [],
  selectedTag,
  onFocus,
  onToggleExpand,
  onToggleComplete,
  onSaveEdit,
  onTagsChange,
  onSchedule,
  onLinkNote,
  onSelectTag,
  onDelete,
  onSendToTerminal,
  onOpenDraft,
}: TodoRowProps) {
  const [hovered, setHovered] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const [editTitle, setEditTitle] = useState(t.title);
  const [editNotes, setEditNotes] = useState(t.notes);
  const [editDue, setEditDue] = useState<string | null>(t.due_date);
  const [editPriority, setEditPriority] = useState<TodoPriority>(t.priority);
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (expanded) {
      setEditTitle(t.title);
      setEditNotes(t.notes);
      setEditDue(t.due_date);
      setEditPriority(t.priority);
      setSaveErr(null);
      requestAnimationFrame(() => titleInputRef.current?.focus());
    }
  }, [expanded, t.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const done = t.status === "done";
  const dueBadge = useMemo(() => formatDueLabel(t.due_date, today), [t.due_date, today]);
  const priLabel = priorityLabel(t.priority);
  const inlineSet = useMemo(() => new Set(t.inline_tags.map((x) => x.toLowerCase())), [t.inline_tags]);
  const todayKey = localTodayKey();
  const tomorrowKey = offsetLocalDateKey(1);

  const dirty =
    editTitle.trim() !== t.title.trim() ||
    editNotes !== t.notes ||
    editDue !== t.due_date ||
    editPriority !== t.priority;

  const commitEdit = async () => {
    if (saving) return;
    if (!editTitle.trim()) {
      setSaveErr("Title cannot be empty.");
      return;
    }
    setSaving(true);
    setSaveErr(null);
    try {
      await onSaveEdit({
        title: editTitle.trim(),
        notes: editNotes,
        due_date: editDue,
        priority: editPriority,
      });
      onToggleExpand();
    } catch (err) {
      setSaveErr(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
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

  const onEditKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void commitEdit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onToggleExpand();
    }
  };

  const borderColor = expanded
    ? colorAlpha.accentLine
    : focused
      ? colors.accent
      : hovered
        ? colors.line
        : colors.lineSoft;

  const dueColor =
    dueBadge?.tone === "overdue"
      ? colors.err
      : dueBadge?.tone === "today"
        ? colors.accent
        : colors.fg2;

  return (
    <div
      data-testid={`todo-row-${t.id}`}
      data-status={t.status}
      data-expanded={expanded ? "true" : "false"}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => {
        setHovered(false);
        setConfirmDelete(false);
      }}
      onClick={() => {
        onFocus();
        if (!expanded) onToggleExpand();
      }}
      style={{
        borderRadius: 7,
        border: `1px solid ${borderColor}`,
        background: expanded ? colors.bg0 : focused ? colors.bg0 : "transparent",
        transition: "border-color 120ms ease, background 120ms ease",
        minWidth: 0,
        flexShrink: 0,
      }}
    >
      {/* Collapsed / header line (~40px) */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          minHeight: compact ? 44 : 38,
          padding: compact ? "6px 8px 6px 4px" : "5px 10px 5px 8px",
          cursor: "pointer",
          minWidth: 0,
        }}
      >
        <button
          type="button"
          data-testid={`todo-checkbox-${t.id}`}
          role="checkbox"
          aria-checked={done}
          aria-label={done ? `Reopen ${t.title}` : `Complete ${t.title}`}
          onClick={(e) => {
            e.stopPropagation();
            onToggleComplete();
          }}
          style={{
            width: compact ? 36 : 24,
            height: compact ? 36 : 24,
            border: "none",
            background: "transparent",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
            padding: 0,
            flexShrink: 0,
          }}
        >
          <span
            style={{
              width: 17,
              height: 17,
              borderRadius: 5,
              border: `1.5px solid ${checkboxColor(t.priority, done)}`,
              background: done ? colors.accent : "transparent",
              color: colors.onAccent,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              transition: "background 120ms ease, border-color 120ms ease",
            }}
          >
            {done && <Check size={11} strokeWidth={3} />}
          </span>
        </button>

        {/* Title + inline metadata */}
        <div
          style={{
            flex: 1,
            minWidth: 0,
            display: "flex",
            alignItems: "center",
            gap: 6,
            flexWrap: "wrap",
          }}
        >
          <span
            style={{
              fontSize: rem(13.5),
              lineHeight: 1.35,
              color: done ? colors.fg2 : colors.fg0,
              textDecoration: done ? "line-through" : "none",
              overflowWrap: "anywhere",
            }}
          >
            {t.title}
          </span>
          {priLabel && !done && (
            <span
              data-testid={`todo-priority-${t.id}`}
              style={{
                fontFamily: MONO,
                fontSize: rem(10),
                fontWeight: 600,
                padding: "0 4px",
                borderRadius: 3,
                color: checkboxColor(t.priority, false),
                border: `1px solid ${checkboxColor(t.priority, false)}`,
                lineHeight: 1.45,
                flexShrink: 0,
              }}
            >
              {priLabel}
            </span>
          )}
          {t.notes.trim().length > 0 && !expanded && (
            <FileText size={11} color={colors.fg2} aria-label="Has notes" style={{ flexShrink: 0 }} />
          )}
          {!expanded &&
            t.tags.slice(0, 3).map((tag) => (
              <button
                key={tag}
                type="button"
                data-testid={`todo-row-tag-${t.id}-${tag}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectTag(tag);
                }}
                style={{
                  ...chipStyle({
                    compact: false,
                    inline: inlineSet.has(tag.toLowerCase()),
                    active: selectedTag?.toLowerCase() === tag.toLowerCase(),
                  }),
                  minHeight: 18,
                  fontSize: rem(10.5),
                  padding: "0 5px",
                }}
              >
                <span style={ellipsis}>#{tag}</span>
              </button>
            ))}
        </div>

        {/* Right badges + quick actions */}
        <div
          onClick={(e) => e.stopPropagation()}
          style={{ display: "inline-flex", alignItems: "center", gap: 5, flexShrink: 0 }}
        >
          {t.draft_id && (
            <button
              type="button"
              data-testid={`todo-row-draft-${t.id}`}
              title="Open linked Note"
              onClick={() => onOpenDraft?.(t.draft_id!)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 3,
                fontFamily: MONO,
                fontSize: rem(10),
                padding: "1px 5px",
                borderRadius: 4,
                border: `1px solid ${colors.lineSoft}`,
                background: colors.bg2,
                color: colors.fg2,
                cursor: onOpenDraft ? "pointer" : "default",
              }}
            >
              <FileText size={9} />
              Note
            </button>
          )}
          {t.source_terminal_id && (
            <span
              data-testid={`todo-row-cli-${t.id}`}
              title={`Captured from terminal ${t.source_terminal_id}`}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 3,
                fontFamily: MONO,
                fontSize: rem(10),
                padding: "1px 5px",
                borderRadius: 4,
                border: `1px solid ${colors.lineSoft}`,
                background: colors.bg2,
                color: colors.fg2,
              }}
            >
              <Terminal size={9} />
              CLI
            </span>
          )}
          {dueBadge && !done && (
            <span
              data-testid={`todo-row-due-${t.id}`}
              style={{
                fontFamily: MONO,
                fontSize: rem(11),
                color: dueColor,
                fontWeight: dueBadge.tone === "overdue" ? 600 : 400,
                whiteSpace: "nowrap",
              }}
            >
              {dueBadge.text}
            </span>
          )}

          {compact ? (
            <button
              type="button"
              data-testid={`todo-row-more-${t.id}`}
              aria-label="Todo actions"
              onClick={() => setMenuOpen(true)}
              style={{
                width: 30,
                height: 28,
                borderRadius: 5,
                border: `1px solid ${colors.lineSoft}`,
                background: colors.bg1,
                color: colors.fg2,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <MoreHorizontal size={14} />
            </button>
          ) : (
            (hovered || confirmDelete) && (
              <div style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
                {!done && t.due_date !== todayKey && (
                  <button
                    type="button"
                    data-testid={`todo-row-today-${t.id}`}
                    title="Schedule Today (t)"
                    onClick={() => onSchedule(todayKey)}
                    style={hoverBtn()}
                  >
                    <Calendar size={12} />
                  </button>
                )}
                {!done && (
                  <button
                    type="button"
                    data-testid={`todo-row-tomorrow-${t.id}`}
                    title="Defer to Tomorrow (m)"
                    onClick={() => onSchedule(tomorrowKey)}
                    style={hoverBtn()}
                  >
                    <CalendarPlus size={12} />
                  </button>
                )}
                {onSendToTerminal && (
                  <button
                    type="button"
                    data-testid={`todo-row-send-${t.id}`}
                    title="Send to active terminal"
                    onClick={onSendToTerminal}
                    style={hoverBtn()}
                  >
                    <Send size={12} />
                  </button>
                )}
                {confirmDelete ? (
                  <>
                    <button
                      type="button"
                      data-testid={`todo-row-delete-confirm-${t.id}`}
                      disabled={deleting}
                      onClick={() => void handleDelete()}
                      style={hoverBtn(colors.err)}
                    >
                      {deleting ? "…" : "Delete"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      style={hoverBtn()}
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    data-testid={`todo-row-delete-${t.id}`}
                    title="Delete"
                    aria-label="Delete todo"
                    onClick={() => setConfirmDelete(true)}
                    style={hoverBtn()}
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
            )
          )}
        </div>
      </div>

      {/* Smooth Inline Accordion Editor (no separate detail view) */}
      {expanded && (
        <div
          data-testid={`todo-row-expanded-${t.id}`}
          onClick={(e) => e.stopPropagation()}
          style={{
            padding: "4px 12px 12px 36px",
            display: "flex",
            flexDirection: "column",
            gap: 8,
            borderTop: `1px solid ${colors.lineSoft}`,
          }}
        >
          <input
            ref={titleInputRef}
            data-testid={`todo-edit-title-${t.id}`}
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            onKeyDown={onEditKeyDown}
            placeholder="Todo title"
            style={{
              ...fieldStyle(compact),
              width: "100%",
              fontFamily: "var(--font-sans)",
              fontWeight: 600,
              marginTop: 6,
            }}
          />

          <textarea
            data-testid={`todo-edit-notes-${t.id}`}
            value={editNotes}
            onChange={(e) => setEditNotes(e.target.value)}
            onKeyDown={onEditKeyDown}
            placeholder="Notes (Markdown & #tags supported)…"
            rows={3}
            style={{
              width: "100%",
              resize: "vertical",
              minHeight: 68,
              padding: 8,
              borderRadius: 6,
              border: `1px solid ${colors.line}`,
              background: colors.bg1,
              color: colors.fg0,
              fontFamily: "var(--font-sans)",
              fontSize: compact ? "16px" : rem(12.5),
              lineHeight: 1.5,
              boxSizing: "border-box",
            }}
          />

          {/* Due Date & Priority Controls */}
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
            <button
              type="button"
              onClick={() => setEditDue(todayKey)}
              style={smallBtn({ compact: false, active: editDue === todayKey })}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => setEditDue(tomorrowKey)}
              style={smallBtn({ compact: false, active: editDue === tomorrowKey })}
            >
              Tomorrow
            </button>
            <input
              type="date"
              data-testid={`todo-edit-due-${t.id}`}
              aria-label="Edit due date"
              value={editDue ?? ""}
              onChange={(e) => setEditDue(e.target.value || null)}
              style={{ ...fieldStyle(false), height: 26, fontSize: rem(11.5), width: 128 }}
            />
            {editDue && (
              <button type="button" onClick={() => setEditDue(null)} style={smallBtn({ compact: false })}>
                Clear date
              </button>
            )}
            <div style={{ width: 6 }} />
            {([0, 3, 2, 1] as const).map((p) => (
              <button
                key={p}
                type="button"
                data-testid={`todo-edit-priority-${t.id}-${p}`}
                onClick={() => setEditPriority(p)}
                style={{
                  ...smallBtn({ compact: false, active: editPriority === p }),
                  color:
                    editPriority === p && p > 0
                      ? checkboxColor(p, false)
                      : editPriority === p
                        ? colors.accent
                        : colors.fg2,
                }}
              >
                {priorityLabel(p) ?? "None"}
              </button>
            ))}
          </div>

          <TagEditor
            tags={t.tags}
            inlineTags={t.inline_tags}
            allPaths={allTagPaths}
            compact={compact}
            onChange={onTagsChange}
          />

          {onLinkNote && availableNotes.length > 0 && (
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontFamily: MONO,
                fontSize: rem(11.5),
                color: colors.fg2,
              }}
            >
              <FileText size={12} />
              <span>Link Note</span>
              <select
                data-testid={`todo-link-note-${t.id}`}
                value={t.draft_id ?? ""}
                onChange={(e) => onLinkNote(e.target.value || null)}
                style={{ ...fieldStyle(compact), flex: 1, maxWidth: 260 }}
              >
                <option value="">None</option>
                {availableNotes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.label}
                  </option>
                ))}
              </select>
            </label>
          )}

          {saveErr && (
            <div role="alert" style={{ fontFamily: MONO, fontSize: rem(11), color: colors.err }}>
              {saveErr}
            </div>
          )}

          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            {onSendToTerminal && (
              <button type="button" onClick={onSendToTerminal} style={smallBtn({ compact })}>
                <Send size={12} />
                Send to Terminal
              </button>
            )}
            {t.draft_id && onOpenDraft && (
              <button type="button" onClick={() => onOpenDraft(t.draft_id!)} style={smallBtn({ compact })}>
                <FileText size={12} />
                Open Note
              </button>
            )}
            <div style={{ flex: 1 }} />
            <button type="button" onClick={onToggleExpand} style={smallBtn({ compact })}>
              Close
            </button>
            <button
              type="button"
              data-testid={`todo-edit-save-${t.id}`}
              disabled={saving || !dirty}
              onClick={() => void commitEdit()}
              style={{
                ...smallBtn({ compact, active: true }),
                opacity: saving || !dirty ? 0.5 : 1,
                cursor: saving || !dirty ? "not-allowed" : "pointer",
              }}
            >
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      )}

      {/* Mobile overflow actions sheet */}
      {compact && menuOpen && (
        <Sheet
          title={t.title}
          onClose={() => {
            setMenuOpen(false);
            setConfirmDelete(false);
          }}
          testId={`todo-row-menu-${t.id}`}
        >
          <div onClick={(e) => e.stopPropagation()} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {!done && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onSchedule(todayKey);
                  }}
                  style={{ ...smallBtn({ compact: true }), justifyContent: "flex-start" }}
                >
                  <Calendar size={14} />
                  Schedule Today
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onSchedule(tomorrowKey);
                  }}
                  style={{ ...smallBtn({ compact: true }), justifyContent: "flex-start" }}
                >
                  <CalendarPlus size={14} />
                  Defer to Tomorrow
                </button>
              </>
            )}
            {onSendToTerminal && (
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onSendToTerminal();
                }}
                style={{ ...smallBtn({ compact: true }), justifyContent: "flex-start" }}
              >
                <Send size={14} />
                Send to Terminal
              </button>
            )}
            {t.draft_id && onOpenDraft && (
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenDraft(t.draft_id!);
                }}
                style={{ ...smallBtn({ compact: true }), justifyContent: "flex-start" }}
              >
                <FileText size={14} />
                Open linked Note
              </button>
            )}
            {confirmDelete ? (
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void handleDelete()}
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
