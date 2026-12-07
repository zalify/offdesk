import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ClipboardEvent, FocusEvent, KeyboardEvent } from "react";
import {
  Calendar,
  CalendarPlus,
  Check,
  FileText,
  Flag,
  Hash,
  Image as ImageIcon,
  ImagePlus,
  MoreHorizontal,
  Search,
  Send,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import type { TodoInfo, TodoPriority } from "@/lib/api";

import { MONO, Popover, Sheet, fieldStyle, smallBtn } from "../draftdb/ui.web";
import { ellipsis } from "../drafts/chipStyle";
import { TodoAttachmentStrip } from "./TodoAttachmentStrip.web";
import { addExplicitTag, explicitTags, suggestTags, tagTestId } from "@/lib/draftTags";
import { useReloadBlocker } from "@/lib/reloadGuard";
import {
  displayTodoTitle,
  formatDueLabel,
  localTodayKey,
  offsetLocalDateKey,
  priorityLabel,
} from "@/lib/todoHelpers";
import {
  TODO_IMAGE_ACCEPT,
  extractClipboardImageFiles,
  normalizePastedImageFilename,
  validateTodoImageFile,
} from "@/lib/todoImagePaste";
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
  onCollapse?: () => void;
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
  onUploadAttachment?: (file: File, filename: string) => Promise<void>;
  onDeleteAttachment?: (attachmentId: string) => Promise<void>;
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
      return "rgb(var(--color-fg-2) / 0.55)";
  }
}

function ghostIconBtn(active = false, color?: string) {
  return {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    height: 26,
    minWidth: 26,
    padding: "0 5px",
    borderRadius: 6,
    border: "none",
    background: active ? "rgb(var(--color-fg-0) / 0.08)" : "transparent",
    color: color ?? (active ? colors.fg0 : colors.fg2),
    fontFamily: "var(--font-sans)",
    fontSize: rem(12),
    cursor: "pointer",
    flexShrink: 0,
    transition: "background 120ms ease, color 120ms ease",
  } as const;
}

function metaPillStyle(active = false, toneColor?: string) {
  return {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    height: 24,
    padding: "0 7px",
    borderRadius: 6,
    border: "none",
    background: active ? "rgb(var(--color-accent) / 0.12)" : "rgb(var(--color-fg-0) / 0.055)",
    color: toneColor ?? (active ? colors.accent : colors.fg1),
    fontFamily: "var(--font-sans)",
    fontSize: rem(11.5),
    fontWeight: 500,
    cursor: "pointer",
    flexShrink: 0,
    maxWidth: 160,
    transition: "background 120ms ease",
  } as const;
}

const POPOVER_ROW: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  width: "100%",
  padding: "6px 8px",
  borderRadius: 6,
  border: "none",
  background: "transparent",
  color: colors.fg0,
  fontFamily: "var(--font-sans)",
  fontSize: rem(12.5),
  textAlign: "left",
  cursor: "pointer",
};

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
  onCollapse,
  onToggleComplete,
  onSaveEdit,
  onTagsChange,
  onSchedule,
  onLinkNote,
  onSelectTag,
  onDelete,
  onUploadAttachment,
  onDeleteAttachment,
  onSendToTerminal,
  onOpenDraft,
}: TodoRowProps) {
  const [hovered, setHovered] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const [editTitle, setEditTitle] = useState(t.title);
  const [editNotes, setEditNotes] = useState(t.notes);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingCount, setUploadingCount] = useState(0);
  const attachmentInputRef = useRef<HTMLInputElement>(null);

  // Lightweight on-demand popovers inside expanded card.
  const [dateOpen, setDateOpen] = useState(false);
  const [dateAnchor, setDateAnchor] = useState<HTMLElement | null>(null);
  const [priOpen, setPriOpen] = useState(false);
  const [priAnchor, setPriAnchor] = useState<HTMLElement | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteAnchor, setNoteAnchor] = useState<HTMLElement | null>(null);
  const [noteSearch, setNoteSearch] = useState("");

  // On-demand inline tag input (toggled by tiny ghost `#` button).
  const [addingTag, setAddingTag] = useState(false);
  const [tagText, setTagText] = useState("");
  const [tagActiveIdx, setTagActiveIdx] = useState(-1);
  const [tagBusy, setTagBusy] = useState(false);
  const [tagErr, setTagErr] = useState<string | null>(null);

  const cardRef = useRef<HTMLDivElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const notesInputRef = useRef<HTMLTextAreaElement>(null);
  const tagInputRef = useRef<HTMLInputElement>(null);
  const savingRef = useRef(false);
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const anyPopoverOpenRef = useRef(false);
  anyPopoverOpenRef.current = dateOpen || priOpen || noteOpen;
  const draftRef = useRef({ title: t.title, notes: t.notes });
  draftRef.current = { title: editTitle, notes: editNotes };
  const lastSavedRef = useRef({ title: t.title, notes: t.notes });

  useEffect(() => {
    lastSavedRef.current = { title: t.title, notes: t.notes };
  }, [t.id, t.title, t.notes]);

  const collapseCard = useCallback(() => {
    if (!expandedRef.current) return;
    if (onCollapse) onCollapse();
    else onToggleExpand();
  }, [onCollapse, onToggleExpand]);

  // Sync local inputs when expanding or when server updates while not actively dirty.
  useEffect(() => {
    if (expanded) {
      setEditTitle(t.title);
      setEditNotes(t.notes);
      setSaveErr(null);
      setConfirmDelete(false);
      setAddingTag(false);
      setTagText("");
      setTagErr(null);
      requestAnimationFrame(() => titleInputRef.current?.focus());
    } else {
      setDateOpen(false);
      setPriOpen(false);
      setNoteOpen(false);
      setAddingTag(false);
      setConfirmDelete(false);
    }
  }, [expanded, t.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-grow borderless Notes textarea cleanly to content height.
  const autoResizeNotes = useCallback(() => {
    const el = notesInputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(24, Math.min(el.scrollHeight, 240))}px`;
  }, []);

  useEffect(() => {
    if (expanded) autoResizeNotes();
  }, [expanded, editNotes, autoResizeNotes]);

  useEffect(() => {
    if (addingTag) {
      requestAnimationFrame(() => tagInputRef.current?.focus());
    }
  }, [addingTag]);

  const done = t.status === "done";
  useReloadBlocker(
    `todo-row-edit:${t.id}`,
    expanded && (editTitle.trim() !== t.title.trim() || editNotes !== t.notes),
  );
  const dueBadge = useMemo(() => formatDueLabel(t.due_date, today), [t.due_date, today]);
  const priLabel = priorityLabel(t.priority);
  const inlineSet = useMemo(() => new Set(t.inline_tags.map((x) => x.toLowerCase())), [t.inline_tags]);
  const explicit = useMemo(() => explicitTags(t.tags, t.inline_tags), [t.tags, t.inline_tags]);
  const todayKey = localTodayKey();
  const tomorrowKey = offsetLocalDateKey(1);
  const nextWeekKey = offsetLocalDateKey(7);

  const linkedNoteLabel = useMemo(() => {
    if (!t.draft_id) return null;
    const found = availableNotes.find((n) => n.id === t.draft_id);
    return found?.label ?? "Linked note";
  }, [t.draft_id, availableNotes]);

  const filteredNotes = useMemo(() => {
    const q = noteSearch.trim().toLowerCase();
    if (!q) return availableNotes.slice(0, 20);
    return availableNotes.filter((n) => n.label.toLowerCase().includes(q)).slice(0, 20);
  }, [availableNotes, noteSearch]);

  const tagSuggestions = useMemo(
    () => (addingTag && tagText.trim() ? suggestTags(allTagPaths, tagText, t.tags, 6) : []),
    [addingTag, tagText, allTagPaths, t.tags],
  );

  // Auto-save helper: persists title/notes if changed, deduplicated across blur / outside-click / Done.
  const flushTextEdits = useCallback(
    async (collapseAfter: boolean) => {
      const { title, notes } = draftRef.current;
      const { title: savedTitle, notes: savedNotes } = lastSavedRef.current;
      const trimmed = title.trim();
      const hasChanges = trimmed !== savedTitle.trim() || notes !== savedNotes;
      if (!hasChanges) {
        if (collapseAfter) collapseCard();
        return;
      }
      if (!trimmed) {
        setSaveErr("Title cannot be empty.");
        return;
      }
      if (savingRef.current) return;
      savingRef.current = true;
      setSaving(true);
      setSaveErr(null);
      try {
        await onSaveEdit({ title: trimmed, notes });
        lastSavedRef.current = { title: trimmed, notes };
        if (collapseAfter) collapseCard();
      } catch (err) {
        setSaveErr(err instanceof Error ? err.message : String(err));
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    },
    [onSaveEdit, collapseCard],
  );

  // Things 3 click-outside: save & collapse whenever user clicks/taps outside the expanded card.
  useEffect(() => {
    if (!expanded) return;
    let pendingButtonCollapse: (() => void) | null = null;
    const cleanupPending = () => {
      if (pendingButtonCollapse) {
        document.removeEventListener("click", pendingButtonCollapse, true);
        pendingButtonCollapse = null;
      }
    };

    const onDocPointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      // 1. Inside this expanded card -> stay expanded.
      if (cardRef.current?.contains(target)) return;
      const el = target instanceof Element ? target : target.parentElement;
      // 2. Inside one of this card's own Popover / Sheet portals -> stay expanded.
      if (
        el?.closest(
          '[data-todo-editor-popover="true"], [data-testid^="todo-date-popover-"], [data-testid^="todo-priority-popover-"], [data-testid^="todo-link-note-panel-"]',
        )
      ) {
        return;
      }
      // 3. If a popover/sheet of this card is open and the user clicked outside BOTH,
      //    let that popover/sheet close cleanly without collapsing the card or losing edits.
      if (anyPopoverOpenRef.current) return;

      // 4. Clicked another TodoRow: flush edits now without collapsing on pointerdown (avoids
      //    shifting the target row under the pointer before click lands). Clicking its body
      //    atomically switches expandedId; clicking a button inside it collapses this card after.
      const otherRow = el?.closest('[data-testid^="todo-row-"]');
      if (otherRow && otherRow !== cardRef.current) {
        void flushTextEdits(false);
        if (el?.closest("button")) {
          cleanupPending();
          pendingButtonCollapse = () => {
            cleanupPending();
            queueMicrotask(() => {
              if (expandedRef.current) collapseCard();
            });
          };
          document.addEventListener("click", pendingButtonCollapse, true);
        }
        return;
      }

      // 5. Clicked anywhere else outside (whitespace, header, sidebar, QuickAdd, backdrop, terminal):
      //    save any pending edits and collapse cleanly.
      void flushTextEdits(true);
    };

    document.addEventListener("pointerdown", onDocPointerDown, true);
    return () => {
      document.removeEventListener("pointerdown", onDocPointerDown, true);
      cleanupPending();
    };
  }, [expanded, flushTextEdits, collapseCard]);

  const handleCardBlur = (e: FocusEvent<HTMLDivElement>) => {
    const next = e.relatedTarget as Node | null;
    if (next && cardRef.current?.contains(next)) return;
    // Don't interrupt while a popover is open.
    if (anyPopoverOpenRef.current) return;
    void flushTextEdits(false);
  };

  const handleSetDue = async (due: string | null) => {
    setDateOpen(false);
    try {
      await onSaveEdit({ due_date: due });
    } catch (err) {
      setSaveErr(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSetPriority = async (priority: TodoPriority) => {
    setPriOpen(false);
    try {
      await onSaveEdit({ priority });
    } catch (err) {
      setSaveErr(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSubmitTag = async (raw: string) => {
    const result = addExplicitTag(explicit, t.tags, raw);
    if (!result.ok) {
      setTagErr(result.error);
      return;
    }
    setTagText("");
    setTagActiveIdx(-1);
    setTagErr(null);
    setTagBusy(true);
    try {
      await onTagsChange(result.explicit);
    } catch (err) {
      setTagErr(err instanceof Error ? err.message : String(err));
    } finally {
      setTagBusy(false);
    }
  };

  const handleRemoveTag = async (tag: string) => {
    setTagBusy(true);
    try {
      await onTagsChange(explicit.filter((x) => x.toLowerCase() !== tag.toLowerCase()));
    } finally {
      setTagBusy(false);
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

  const handleUploadImageFiles = useCallback(
    async (files: File[]) => {
      if (!onUploadAttachment || files.length === 0) return;
      const valid: { file: File; filename: string }[] = [];
      let firstErr: string | null = null;
      const baseCount = t.attachments?.length ?? 0;
      for (const file of files) {
        const err = validateTodoImageFile(file);
        if (err) {
          if (!firstErr) firstErr = err;
        } else {
          valid.push({
            file,
            filename: normalizePastedImageFilename(file, baseCount + valid.length + 1),
          });
        }
      }
      if (firstErr) setSaveErr(firstErr);
      if (valid.length === 0) return;
      if (!firstErr) setSaveErr(null);

      setUploadingCount((c) => c + valid.length);
      try {
        for (const item of valid) {
          try {
            await onUploadAttachment(item.file, item.filename);
          } catch (err) {
            setSaveErr(err instanceof Error ? err.message : String(err));
          } finally {
            setUploadingCount((c) => Math.max(0, c - 1));
          }
        }
      } finally {
        // Count decremented per item above.
      }
    },
    [onUploadAttachment, t.attachments?.length],
  );

  const handleEditPaste = (e: ClipboardEvent<HTMLElement>) => {
    if (!onUploadAttachment) return;
    const files = extractClipboardImageFiles(e.clipboardData);
    if (files.length === 0) return;
    e.preventDefault();
    void handleUploadImageFiles(files);
  };

  const onEditKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void flushTextEdits(true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      void flushTextEdits(true);
    }
  };

  const onTagKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" && tagSuggestions.length > 0) {
      e.preventDefault();
      setTagActiveIdx((i) => (i + 1) % tagSuggestions.length);
    } else if (e.key === "ArrowUp" && tagSuggestions.length > 0) {
      e.preventDefault();
      setTagActiveIdx((i) => (i <= 0 ? tagSuggestions.length - 1 : i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (e.nativeEvent.isComposing) return;
      if (!tagText.trim()) {
        setAddingTag(false);
        return;
      }
      void handleSubmitTag(tagActiveIdx >= 0 && tagSuggestions[tagActiveIdx] ? tagSuggestions[tagActiveIdx] : tagText);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setTagText("");
      setTagErr(null);
      setAddingTag(false);
    }
  };

  const dueColor =
    dueBadge?.tone === "overdue"
      ? colors.err
      : dueBadge?.tone === "today"
        ? colors.accent
        : colors.fg2;

  const checkboxEl = (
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
        width: compact ? 32 : 24,
        height: compact ? 32 : 24,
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
  );

  // ── EXPANDED: 3-Line Things 3 Elevated Card ──────────────────────────────
  if (expanded) {
    const datePopoverContent = (
      <div data-todo-editor-popover="true" style={{ display: "flex", flexDirection: "column", gap: 3 }}>
        <button
          type="button"
          onClick={() => void handleSetDue(todayKey)}
          style={{
            ...POPOVER_ROW,
            background: t.due_date === todayKey ? colorAlpha.accentSoft : "transparent",
            color: t.due_date === todayKey ? colors.accent : colors.fg0,
          }}
        >
          <Calendar size={13} />
          <span>Today</span>
        </button>
        <button
          type="button"
          onClick={() => void handleSetDue(tomorrowKey)}
          style={{
            ...POPOVER_ROW,
            background: t.due_date === tomorrowKey ? colorAlpha.accentSoft : "transparent",
            color: t.due_date === tomorrowKey ? colors.accent : colors.fg0,
          }}
        >
          <CalendarPlus size={13} />
          <span>Tomorrow</span>
        </button>
        <button
          type="button"
          onClick={() => void handleSetDue(nextWeekKey)}
          style={{
            ...POPOVER_ROW,
            background: t.due_date === nextWeekKey ? colorAlpha.accentSoft : "transparent",
            color: t.due_date === nextWeekKey ? colors.accent : colors.fg0,
          }}
        >
          <Calendar size={13} />
          <span>+1 week</span>
        </button>
        <div style={{ padding: "4px 6px 2px", borderTop: `1px solid ${colors.lineSoft}`, marginTop: 2 }}>
          <input
            type="date"
            data-testid={`todo-edit-due-${t.id}`}
            aria-label="Edit due date"
            value={t.due_date ?? ""}
            onChange={(e) => void handleSetDue(e.target.value || null)}
            style={{ ...fieldStyle(false), width: "100%", height: 28, fontSize: rem(12) }}
          />
        </div>
        {t.due_date && (
          <button
            type="button"
            onClick={() => void handleSetDue(null)}
            style={{ ...POPOVER_ROW, color: colors.fg2, marginTop: 2 }}
          >
            <X size={13} />
            <span>Clear date</span>
          </button>
        )}
      </div>
    );

    const priorityPopoverContent = (
      <div data-todo-editor-popover="true" style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        {([0, 3, 2, 1] as const).map((p) => {
          const active = t.priority === p;
          const label = priorityLabel(p) ?? "None";
          const c = p > 0 ? checkboxColor(p, false) : colors.fg2;
          return (
            <button
              key={p}
              type="button"
              data-testid={`todo-edit-priority-${t.id}-${p}`}
              onClick={() => void handleSetPriority(p)}
              style={{
                ...POPOVER_ROW,
                background: active ? "rgb(var(--color-fg-0) / 0.07)" : "transparent",
                color: p > 0 ? c : colors.fg1,
                fontWeight: active ? 600 : 400,
              }}
            >
              <Flag size={12} color={c} />
              <span>{label}</span>
              <span style={{ flex: 1 }} />
              {active && <Check size={12} color={colors.accent} />}
            </button>
          );
        })}
      </div>
    );

    const notePickerContent = (
      <div data-todo-editor-popover="true" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div style={{ position: "relative" }}>
          <Search
            size={12}
            color={colors.fg2}
            style={{ position: "absolute", left: 8, top: "50%", transform: "translateY(-50%)", pointerEvents: "none" }}
          />
          <input
            autoFocus
            value={noteSearch}
            onChange={(e) => setNoteSearch(e.target.value)}
            placeholder="Find a note…"
            aria-label="Filter notes"
            style={{
              ...fieldStyle(compact),
              width: "100%",
              paddingLeft: 26,
              height: compact ? 34 : 28,
              borderRadius: 6,
            }}
          />
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 2, maxHeight: 200, overflowY: "auto" }}>
          {filteredNotes.length === 0 ? (
            <div style={{ fontSize: rem(12), color: colors.fg2, padding: "8px 6px", textAlign: "center" }}>
              No matching notes
            </div>
          ) : (
            filteredNotes.map((n) => (
              <button
                key={n.id}
                type="button"
                data-testid={`todo-link-note-option-${n.id}`}
                onClick={() => {
                  setNoteOpen(false);
                  setNoteSearch("");
                  onLinkNote?.(n.id);
                }}
                style={{
                  ...POPOVER_ROW,
                  background: t.draft_id === n.id ? colorAlpha.accentSoft : "transparent",
                }}
              >
                <FileText size={12} color={colors.fg2} style={{ flexShrink: 0 }} />
                <span style={{ ...ellipsis, flex: 1 }}>{n.label}</span>
              </button>
            ))
          )}
        </div>
      </div>
    );

    return (
      <div
        ref={cardRef}
        data-testid={`todo-row-${t.id}`}
        data-status={t.status}
        data-expanded="true"
        onClick={(e) => e.stopPropagation()}
        onBlur={handleCardBlur}
        style={{
          margin: "6px 0",
          padding: compact ? "12px 12px 10px" : "12px 14px 10px",
          borderRadius: 10,
          border: `1px solid ${colors.lineSoft}`,
          background: colors.bg2,
          boxShadow: "0 4px 18px rgb(0 0 0 / 0.08), 0 1px 3px rgb(0 0 0 / 0.04)",
          display: "flex",
          flexDirection: "column",
          gap: 4,
          minWidth: 0,
          flexShrink: 0,
        }}
      >
        <div data-testid={`todo-row-expanded-${t.id}`} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          {/* Line 1: Checkbox + Borderless Inline Title (ZERO duplicate title) */}
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            {checkboxEl}
            <input
              ref={titleInputRef}
              data-testid={`todo-edit-title-${t.id}`}
              value={editTitle}
              onChange={(e) => {
                setEditTitle(e.target.value);
                if (saveErr) setSaveErr(null);
              }}
              onPaste={handleEditPaste}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  notesInputRef.current?.focus();
                  return;
                }
                onEditKeyDown(e);
              }}
              placeholder="Todo title"
              style={{
                flex: 1,
                minWidth: 0,
                border: "none",
                outline: "none",
                background: "transparent",
                color: done ? colors.fg2 : colors.fg0,
                textDecoration: done ? "line-through" : "none",
                fontFamily: "var(--font-sans)",
                fontSize: compact ? "16px" : rem(14.5),
                fontWeight: 600,
                lineHeight: 1.35,
                padding: "2px 0",
              }}
            />
          </div>

          {/* Line 2: Borderless Auto-Growing Notes aligned with Title */}
          <div style={{ paddingLeft: compact ? 40 : 32 }}>
            <textarea
              ref={notesInputRef}
              data-testid={`todo-edit-notes-${t.id}`}
              value={editNotes}
              onChange={(e) => setEditNotes(e.target.value)}
              onPaste={handleEditPaste}
              onKeyDown={onEditKeyDown}
              placeholder="Notes (paste images with Ctrl/Cmd+V)"
              rows={1}
              style={{
                width: "100%",
                resize: "none",
                overflow: "hidden",
                minHeight: 24,
                padding: "2px 0",
                border: "none",
                outline: "none",
                background: "transparent",
                color: colors.fg1,
                fontFamily: "var(--font-sans)",
                fontSize: compact ? "15px" : rem(13),
                lineHeight: 1.5,
                boxSizing: "border-box",
              }}
            />
            <TodoAttachmentStrip
              todoId={t.id}
              attachments={t.attachments ?? []}
              uploadingCount={uploadingCount}
              onDelete={onDeleteAttachment}
            />
          </div>

          {(saveErr || tagErr) && (
            <div role="alert" style={{ paddingLeft: compact ? 40 : 32, fontFamily: MONO, fontSize: rem(11), color: colors.err }}>
              {saveErr || tagErr}
            </div>
          )}

          {/* Line 3: ONE Single Quiet Bottom Metadata & Action Bar */}
          <div
            style={{
              paddingLeft: compact ? 40 : 32,
              marginTop: 6,
              paddingTop: 6,
              borderTop: "1px solid rgb(var(--color-fg-0) / 0.06)",
              display: "flex",
              alignItems: "center",
              gap: 5,
              flexWrap: "wrap",
            }}
          >
            {/* 1. Date pill or quiet ghost calendar icon */}
            {dueBadge ? (
              <span
                style={{
                  ...metaPillStyle(dueBadge.tone === "today", dueColor),
                  paddingRight: 2,
                }}
              >
                <button
                  type="button"
                  data-testid={`todo-edit-date-trigger-${t.id}`}
                  onClick={(e) => {
                    setDateAnchor(e.currentTarget);
                    setDateOpen((o) => !o);
                  }}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    border: "none",
                    background: "transparent",
                    color: "inherit",
                    fontSize: "inherit",
                    fontWeight: "inherit",
                    padding: 0,
                    cursor: "pointer",
                  }}
                >
                  <Calendar size={12} />
                  <span>{dueBadge.text}</span>
                </button>
                <button
                  type="button"
                  aria-label="Clear due date"
                  onClick={() => void handleSetDue(null)}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    width: 18,
                    height: 18,
                    border: "none",
                    background: "transparent",
                    color: "inherit",
                    opacity: 0.7,
                    cursor: "pointer",
                    padding: 0,
                  }}
                >
                  <X size={10} />
                </button>
              </span>
            ) : (
              <button
                type="button"
                data-testid={`todo-edit-date-trigger-${t.id}`}
                title="Set due date"
                aria-label="Set due date"
                onClick={(e) => {
                  setDateAnchor(e.currentTarget);
                  setDateOpen((o) => !o);
                }}
                style={ghostIconBtn(dateOpen)}
              >
                <Calendar size={14} />
              </button>
            )}

            {/* 2. Priority pill or quiet ghost flag icon */}
            {priLabel ? (
              <button
                type="button"
                data-testid={`todo-edit-priority-trigger-${t.id}`}
                title="Change priority"
                onClick={(e) => {
                  setPriAnchor(e.currentTarget);
                  setPriOpen((o) => !o);
                }}
                style={metaPillStyle(false, checkboxColor(t.priority, false))}
              >
                <Flag size={11} />
                <span>{priLabel}</span>
              </button>
            ) : (
              <button
                type="button"
                data-testid={`todo-edit-priority-trigger-${t.id}`}
                title="Set priority"
                aria-label="Set priority"
                onClick={(e) => {
                  setPriAnchor(e.currentTarget);
                  setPriOpen((o) => !o);
                }}
                style={ghostIconBtn(priOpen)}
              >
                <Flag size={14} />
              </button>
            )}

            {/* 3. Inline tag pills + on-demand `#` tag input */}
            {t.tags.map((tag) => {
              const isInline = inlineSet.has(tag.toLowerCase());
              return (
                <span
                  key={tag}
                  data-testid={`draft-tag-chip-${tag}`}
                  style={{
                    ...metaPillStyle(false, colors.fg2),
                    paddingRight: isInline ? 7 : 3,
                    cursor: "default",
                  }}
                >
                  <span style={ellipsis}>#{tag}</span>
                  {!isInline && (
                    <button
                      type="button"
                      data-testid={`draft-tag-remove-${tag}`}
                      aria-label={`Remove tag ${tag}`}
                      disabled={tagBusy}
                      onClick={() => void handleRemoveTag(tag)}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        width: 16,
                        height: 16,
                        border: "none",
                        background: "transparent",
                        color: colors.fg2,
                        cursor: "pointer",
                        padding: 0,
                      }}
                    >
                      <X size={10} />
                    </button>
                  )}
                </span>
              );
            })}

            {addingTag ? (
              <div style={{ position: "relative", width: 124 }}>
                <input
                  ref={tagInputRef}
                  data-testid="draft-tag-input"
                  value={tagText}
                  disabled={tagBusy}
                  placeholder="tag…"
                  aria-label="Add tag"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  onChange={(e) => {
                    setTagText(e.target.value);
                    setTagActiveIdx(-1);
                    if (tagErr) setTagErr(null);
                  }}
                  onKeyDown={onTagKeyDown}
                  onBlur={() => {
                    if (!tagText.trim()) setAddingTag(false);
                  }}
                  style={{
                    width: "100%",
                    height: 24,
                    padding: "0 7px",
                    borderRadius: 6,
                    border: `1px solid ${colorAlpha.accentLine}`,
                    background: colors.bg1,
                    color: colors.fg0,
                    fontFamily: MONO,
                    fontSize: rem(11.5),
                    outline: "none",
                    boxSizing: "border-box",
                  }}
                />
                {tagSuggestions.length > 0 && (
                  <div
                    role="listbox"
                    data-testid="draft-tag-suggestions"
                    style={{
                      position: "absolute",
                      left: 0,
                      right: 0,
                      top: "100%",
                      marginTop: 3,
                      zIndex: 30,
                      background: colors.bg2,
                      border: `1px solid ${colors.lineSoft}`,
                      borderRadius: 8,
                      boxShadow: "0 8px 24px rgb(0 0 0 / 0.18)",
                      padding: 3,
                    }}
                  >
                    {tagSuggestions.map((s, i) => (
                      <button
                        key={s}
                        type="button"
                        role="option"
                        aria-selected={i === tagActiveIdx}
                        data-testid={`draft-tag-suggestion-${tagTestId(s)}`}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          void handleSubmitTag(s);
                        }}
                        style={{
                          display: "block",
                          width: "100%",
                          padding: "4px 7px",
                          border: "none",
                          borderRadius: 5,
                          background: i === tagActiveIdx ? colorAlpha.accentSoft : "transparent",
                          color: i === tagActiveIdx ? colors.accent : colors.fg1,
                          fontFamily: MONO,
                          fontSize: rem(11.5),
                          textAlign: "left",
                          cursor: "pointer",
                          ...ellipsis,
                        }}
                      >
                        #{s}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                data-testid={`todo-edit-tag-trigger-${t.id}`}
                title="Add tag"
                aria-label="Add tag"
                onClick={() => setAddingTag(true)}
                style={ghostIconBtn(false)}
              >
                <Hash size={13} />
              </button>
            )}

            {/* 4. Link Note chip or quiet ghost page icon */}
            {t.draft_id ? (
              <span style={{ ...metaPillStyle(false, colors.fg1), paddingRight: onLinkNote ? 2 : 7 }}>
                <button
                  type="button"
                  data-testid={`todo-row-draft-${t.id}`}
                  title={`Open linked note: ${linkedNoteLabel}`}
                  onClick={() => onOpenDraft?.(t.draft_id!)}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    border: "none",
                    background: "transparent",
                    color: "inherit",
                    fontSize: "inherit",
                    padding: 0,
                    cursor: onOpenDraft ? "pointer" : "default",
                    maxWidth: 120,
                  }}
                >
                  <FileText size={11} style={{ flexShrink: 0 }} />
                  <span style={ellipsis}>{linkedNoteLabel}</span>
                </button>
                {onLinkNote && (
                  <button
                    type="button"
                    data-testid={`todo-unlink-note-${t.id}`}
                    aria-label="Unlink note"
                    title="Unlink note"
                    onClick={() => onLinkNote(null)}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: 18,
                      height: 18,
                      border: "none",
                      background: "transparent",
                      color: colors.fg2,
                      cursor: "pointer",
                      padding: 0,
                    }}
                  >
                    <X size={10} />
                  </button>
                )}
              </span>
            ) : (
              onLinkNote &&
              availableNotes.length > 0 && (
                <button
                  type="button"
                  data-testid={`todo-link-note-${t.id}`}
                  title="Link a Note"
                  aria-label="Link a Note"
                  onClick={(e) => {
                    setNoteAnchor(e.currentTarget);
                    setNoteSearch("");
                    setNoteOpen((o) => !o);
                  }}
                  style={ghostIconBtn(noteOpen)}
                >
                  <FileText size={14} />
                </button>
              )
            )}

            {onUploadAttachment && (
              <>
                <input
                  ref={attachmentInputRef}
                  type="file"
                  accept={TODO_IMAGE_ACCEPT}
                  multiple
                  style={{ display: "none" }}
                  onChange={(e) => {
                    const files = e.target.files ? Array.from(e.target.files) : [];
                    e.target.value = "";
                    if (files.length > 0) void handleUploadImageFiles(files);
                  }}
                />
                <button
                  type="button"
                  data-testid={`todo-attach-image-${t.id}`}
                  title="Attach image"
                  aria-label="Attach image"
                  onClick={() => attachmentInputRef.current?.click()}
                  style={ghostIconBtn((t.attachments?.length ?? 0) > 0)}
                >
                  <ImagePlus size={14} />
                </button>
              </>
            )}

            <div style={{ flex: 1, minWidth: 8 }} />

            {/* Right cluster: quiet ghost icons + subtle Done collapse */}
            {onSendToTerminal && (
              <button
                type="button"
                data-testid={`todo-row-send-${t.id}`}
                title="Send to active terminal"
                aria-label="Send to active terminal"
                onClick={onSendToTerminal}
                style={ghostIconBtn(false)}
              >
                <Send size={13} />
              </button>
            )}

            {confirmDelete ? (
              <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <button
                  type="button"
                  data-testid={`todo-row-delete-confirm-${t.id}`}
                  disabled={deleting}
                  onClick={() => void handleDelete()}
                  style={{
                    ...ghostIconBtn(false, colors.err),
                    background: colorAlpha.dangerSoft,
                    padding: "0 8px",
                    fontWeight: 600,
                  }}
                >
                  {deleting ? "…" : "Delete"}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  style={{ ...ghostIconBtn(false), padding: "0 6px" }}
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                data-testid={`todo-row-delete-${t.id}`}
                title="Delete todo"
                aria-label="Delete todo"
                onClick={() => setConfirmDelete(true)}
                style={ghostIconBtn(false)}
              >
                <Trash2 size={13} />
              </button>
            )}

            <button
              type="button"
              data-testid={`todo-edit-save-${t.id}`}
              disabled={saving}
              onClick={() => void flushTextEdits(true)}
              style={{
                border: "none",
                background: "transparent",
                color: colors.accent,
                fontFamily: "var(--font-sans)",
                fontSize: rem(12),
                fontWeight: 600,
                padding: "3px 6px",
                borderRadius: 6,
                cursor: saving ? "default" : "pointer",
                opacity: saving ? 0.5 : 1,
                flexShrink: 0,
              }}
            >
              {saving ? "Saving…" : "Done"}
            </button>
          </div>
        </div>

        {/* On-demand Popovers / Mobile Sheets */}
        {dateOpen &&
          (compact ? (
            <Sheet title="Schedule" onClose={() => setDateOpen(false)} testId={`todo-date-popover-${t.id}`}>
              {datePopoverContent}
            </Sheet>
          ) : (
            <Popover anchor={dateAnchor} onClose={() => setDateOpen(false)} width={210} testId={`todo-date-popover-${t.id}`}>
              {datePopoverContent}
            </Popover>
          ))}

        {priOpen &&
          (compact ? (
            <Sheet title="Priority" onClose={() => setPriOpen(false)} testId={`todo-priority-popover-${t.id}`}>
              {priorityPopoverContent}
            </Sheet>
          ) : (
            <Popover anchor={priAnchor} onClose={() => setPriOpen(false)} width={144} testId={`todo-priority-popover-${t.id}`}>
              {priorityPopoverContent}
            </Popover>
          ))}

        {noteOpen &&
          (compact ? (
            <Sheet title="Link Note" onClose={() => setNoteOpen(false)} testId={`todo-link-note-panel-${t.id}`}>
              {notePickerContent}
            </Sheet>
          ) : (
            <Popover anchor={noteAnchor} onClose={() => setNoteOpen(false)} width={260} testId={`todo-link-note-panel-${t.id}`}>
              {notePickerContent}
            </Popover>
          ))}
      </div>
    );
  }

  // ── COLLAPSED: Whisper-Quiet Borderless Hairline List Row ────────────────
  return (
    <div
      data-testid={`todo-row-${t.id}`}
      data-status={t.status}
      data-expanded="false"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => {
        setHovered(false);
        setConfirmDelete(false);
      }}
      onClick={() => {
        onFocus();
        onToggleExpand();
      }}
      style={{
        borderRadius: 8,
        background: focused
          ? "rgb(var(--color-fg-0) / 0.06)"
          : hovered
            ? "rgb(var(--color-fg-0) / 0.035)"
            : "transparent",
        boxShadow: focused || hovered ? "none" : "inset 0 -1px 0 rgb(var(--color-fg-0) / 0.055)",
        transition: "background 120ms ease",
        minWidth: 0,
        flexShrink: 0,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          minHeight: compact ? 44 : 40,
          padding: compact ? "6px 6px 6px 4px" : "6px 8px 6px 6px",
          cursor: "pointer",
          minWidth: 0,
        }}
      >
        {checkboxEl}

        {/* Title + subtle inline badges */}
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
              fontSize: rem(14),
              fontWeight: 450,
              lineHeight: 1.35,
              color: done ? colors.fg2 : colors.fg0,
              textDecoration: done ? "line-through" : "none",
              overflowWrap: "anywhere",
            }}
          >
            {displayTodoTitle(t)}
          </span>
          {priLabel && !done && (
            <span
              data-testid={`todo-priority-${t.id}`}
              style={{
                fontFamily: MONO,
                fontSize: rem(10),
                fontWeight: 600,
                padding: "1px 5px",
                borderRadius: 4,
                color: checkboxColor(t.priority, false),
                background: "rgb(var(--color-fg-0) / 0.055)",
                lineHeight: 1.4,
                flexShrink: 0,
              }}
            >
              {priLabel}
            </span>
          )}
          {t.notes.trim().length > 0 && (
            <FileText size={11} color={colors.fg3} aria-label="Has notes" style={{ flexShrink: 0 }} />
          )}
          {(t.attachments?.length ?? 0) > 0 && (
            <span
              data-testid={`todo-row-images-${t.id}`}
              title={`${t.attachments!.length} attached ${t.attachments!.length === 1 ? "image" : "images"}`}
              aria-label={`Has ${t.attachments!.length} ${t.attachments!.length === 1 ? "image" : "images"}`}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 2,
                color: colors.fg3,
                fontFamily: MONO,
                fontSize: rem(10),
                flexShrink: 0,
              }}
            >
              <ImageIcon size={11} />
              {t.attachments!.length > 1 && <span>{t.attachments!.length}</span>}
            </span>
          )}
          {t.tags.slice(0, 3).map((tag) => (
            <button
              key={tag}
              type="button"
              data-testid={`todo-row-tag-${t.id}-${tag}`}
              onClick={(e) => {
                e.stopPropagation();
                onSelectTag(tag);
              }}
              style={{
                display: "inline-flex",
                alignItems: "center",
                border: "none",
                borderRadius: 4,
                background:
                  selectedTag?.toLowerCase() === tag.toLowerCase()
                    ? colorAlpha.accentSoft
                    : "rgb(var(--color-fg-0) / 0.05)",
                color: selectedTag?.toLowerCase() === tag.toLowerCase() ? colors.accent : colors.fg2,
                fontFamily: MONO,
                fontSize: rem(10.5),
                padding: "1px 5px",
                cursor: "pointer",
                maxWidth: 120,
              }}
            >
              <span style={ellipsis}>#{tag}</span>
            </button>
          ))}
        </div>

        {/* Quiet right-aligned metadata & hover ghost actions */}
        <div
          onClick={(e) => e.stopPropagation()}
          style={{ display: "inline-flex", alignItems: "center", gap: 4, flexShrink: 0 }}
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
                fontFamily: "var(--font-sans)",
                fontSize: rem(11),
                padding: "2px 6px",
                borderRadius: 5,
                border: "none",
                background: "rgb(var(--color-fg-0) / 0.05)",
                color: colors.fg2,
                cursor: onOpenDraft ? "pointer" : "default",
              }}
            >
              <FileText size={10} />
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
                padding: "2px 5px",
                borderRadius: 4,
                background: "rgb(var(--color-fg-0) / 0.05)",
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
                fontFamily: "var(--font-sans)",
                fontSize: rem(12),
                color: dueColor,
                fontWeight: dueBadge.tone === "overdue" ? 600 : 450,
                whiteSpace: "nowrap",
                padding: "0 2px",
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
              style={ghostIconBtn(false)}
            >
              <MoreHorizontal size={15} />
            </button>
          ) : (
            (hovered || confirmDelete) && (
              <div style={{ display: "inline-flex", alignItems: "center", gap: 1, marginLeft: 2 }}>
                {!done && t.due_date !== todayKey && (
                  <button
                    type="button"
                    data-testid={`todo-row-today-${t.id}`}
                    title="Schedule Today (t)"
                    onClick={() => onSchedule(todayKey)}
                    style={ghostIconBtn(false)}
                  >
                    <Calendar size={13} />
                  </button>
                )}
                {!done && (
                  <button
                    type="button"
                    data-testid={`todo-row-tomorrow-${t.id}`}
                    title="Defer to Tomorrow (m)"
                    onClick={() => onSchedule(tomorrowKey)}
                    style={ghostIconBtn(false)}
                  >
                    <CalendarPlus size={13} />
                  </button>
                )}
                {onSendToTerminal && (
                  <button
                    type="button"
                    data-testid={`todo-row-send-${t.id}`}
                    title="Send to active terminal"
                    onClick={onSendToTerminal}
                    style={ghostIconBtn(false)}
                  >
                    <Send size={13} />
                  </button>
                )}
                {confirmDelete ? (
                  <>
                    <button
                      type="button"
                      data-testid={`todo-row-delete-confirm-${t.id}`}
                      disabled={deleting}
                      onClick={() => void handleDelete()}
                      style={{ ...ghostIconBtn(false, colors.err), padding: "0 6px", fontWeight: 600 }}
                    >
                      {deleting ? "…" : "Delete"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      style={{ ...ghostIconBtn(false), padding: "0 5px" }}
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
                    style={ghostIconBtn(false)}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            )
          )}
        </div>
      </div>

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
