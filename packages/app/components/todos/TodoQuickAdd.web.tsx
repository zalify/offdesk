import { useEffect, useMemo, useRef, useState } from "react";
import type { ClipboardEvent, DragEvent, KeyboardEvent } from "react";
import { Calendar, CornerDownLeft, Flag, ImagePlus, Plus, X } from "lucide-react";
import type { TodoPriority } from "@offdesk/shared";

import { MONO, fieldStyle } from "../draftdb/ui.web";
import { ellipsis } from "../drafts/chipStyle";
import { findActiveHashTrigger, suggestTags, tagTestId } from "@/lib/draftTags";
import {
  localTodayKey,
  offsetLocalDateKey,
  parseQuickTodoInput,
  priorityLabel,
} from "@/lib/todoHelpers";
import {
  TODO_IMAGE_ACCEPT,
  extractClipboardImageFiles,
  resolveQuickTodoTitle,
  revokeStagedImageUrls,
  stageTodoImages,
  type StagedTodoImage,
} from "@/lib/todoImagePaste";
import { colors, colorAlpha } from "@/lib/colors";
import { rem } from "@/lib/rem";

interface TodoQuickAddProps {
  allTagPaths: string[];
  defaultDueDate: string | null;
  compact: boolean;
  /** Desktop: pinned top; mobile bottom sheet: pinned bottom thumb-zone. */
  placement: "top" | "bottom";
  focusNonce?: number;
  onAdd: (payload: {
    title: string;
    due_date: string | null;
    priority: TodoPriority;
    tags: string[];
    images?: { file: File; filename: string }[];
  }) => Promise<void>;
}

export function TodoQuickAdd({
  allTagPaths,
  defaultDueDate,
  compact,
  placement,
  focusNonce = 0,
  onAdd,
}: TodoQuickAddProps) {
  const [text, setText] = useState("");
  const [dueDate, setDueDate] = useState<string | null>(defaultDueDate);
  const [dueTouched, setDueTouched] = useState(false);
  const [priority, setPriority] = useState<TodoPriority>(0);
  const [focused, setFocused] = useState(false);
  const [caret, setCaret] = useState(0);
  const [activeIdx, setActiveIdx] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stagedImages, setStagedImages] = useState<StagedTodoImage[]>([]);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const stagedRef = useRef<StagedTodoImage[]>([]);
  stagedRef.current = stagedImages;

  useEffect(() => {
    return () => {
      revokeStagedImageUrls(stagedRef.current);
    };
  }, []);

  useEffect(() => {
    if (!dueTouched) {
      setDueDate(defaultDueDate);
    }
  }, [defaultDueDate, dueTouched]);

  useEffect(() => {
    if (focusNonce > 0) {
      inputRef.current?.focus();
    }
  }, [focusNonce]);

  const hashTrigger = useMemo(
    () => (focused ? findActiveHashTrigger(text, caret) : null),
    [focused, text, caret],
  );

  const suggestions = useMemo(() => {
    if (!hashTrigger) return [];
    return suggestTags(allTagPaths, hashTrigger.query, [], 6);
  }, [hashTrigger, allTagPaths]);

  useEffect(() => {
    setActiveIdx(0);
  }, [hashTrigger?.query]);

  const applySuggestion = (tag: string) => {
    if (!hashTrigger) return;
    const before = text.slice(0, hashTrigger.start);
    const after = text.slice(caret);
    const spacer = after.startsWith(" ") ? "" : " ";
    const next = `${before}#${tag}${spacer}${after}`;
    const nextCaret = before.length + 1 + tag.length + spacer.length;
    setText(next);
    setCaret(nextCaret);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      }
    });
  };

  const today = localTodayKey();
  const tomorrow = offsetLocalDateKey(1);
  const hasText = text.trim().length > 0;
  const hasImages = stagedImages.length > 0;
  const canSubmit = hasText || hasImages;

  const addImageFiles = (files: File[]) => {
    if (files.length === 0) return;
    const { next, added, errors } = stageTodoImages(stagedRef.current, files);
    if (added.length > 0) {
      setStagedImages(next);
    }
    if (errors.length > 0) {
      setError(errors[0]);
    } else if (added.length > 0) {
      setError(null);
    }
  };

  const removeStagedImage = (id: string) => {
    setStagedImages((prev) => {
      const target = prev.find((img) => img.id === id);
      if (target) revokeStagedImageUrls([target]);
      return prev.filter((img) => img.id !== id);
    });
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const files = extractClipboardImageFiles(e.clipboardData);
    if (files.length === 0) return;
    e.preventDefault();
    addImageFiles(files);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (Array.from(e.dataTransfer.types).includes("Files")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      if (!dragging) setDragging(true);
    }
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setDragging(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    setDragging(false);
    const files = extractClipboardImageFiles(e.dataTransfer);
    if (files.length === 0) return;
    e.preventDefault();
    addImageFiles(files);
    inputRef.current?.focus();
  };

  const handleSubmit = async () => {
    if (busy || !canSubmit) return;
    const parsed = parseQuickTodoInput(text);
    const title = resolveQuickTodoTitle(parsed.title, stagedImages.length);
    if (!title) return;
    const imagesToUpload = stagedImages.map((img) => ({ file: img.file, filename: img.filename }));
    const toRevoke = stagedImages;
    setBusy(true);
    setError(null);
    try {
      await onAdd({
        title,
        due_date: parsed.due_date ?? dueDate,
        priority: parsed.priority ?? priority,
        tags: parsed.tags,
        images: imagesToUpload.length > 0 ? imagesToUpload : undefined,
      });
      revokeStagedImageUrls(toRevoke);
      setStagedImages([]);
      setText("");
      setCaret(0);
      setPriority(0);
      setDueTouched(false);
      setDueDate(defaultDueDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (suggestions.length > 0 && hashTrigger) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIdx((i) => (i + 1) % suggestions.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIdx((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
        return;
      }
      if ((e.key === "Enter" || e.key === "Tab") && !e.nativeEvent.isComposing) {
        e.preventDefault();
        const picked = suggestions[activeIdx] ?? suggestions[0];
        if (picked) applySuggestion(picked);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setFocused(false);
        return;
      }
    }
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleSubmit();
    } else if (e.key === "Escape" && (text || hasImages)) {
      e.preventDefault();
      e.stopPropagation();
      if (text) {
        setText("");
      } else if (hasImages) {
        revokeStagedImageUrls(stagedImages);
        setStagedImages([]);
      }
    }
  };

  const showChips = focused || hasText || hasImages || priority !== 0 || dueTouched;

  const chipBtn = (active: boolean, activeColor?: string) => ({
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    minHeight: compact ? 28 : 22,
    padding: compact ? "0 9px" : "0 7px",
    borderRadius: 6,
    border: "none",
    background: active ? colorAlpha.accentSoft : "rgb(var(--color-fg-0) / 0.055)",
    color: active ? (activeColor ?? colors.accent) : colors.fg2,
    fontFamily: "var(--font-sans)",
    fontSize: rem(11.5),
    fontWeight: active ? 500 : 400,
    cursor: "pointer",
    whiteSpace: "nowrap" as const,
    flexShrink: 0,
  });

  const cyclePriority = () => {
    setPriority((cur) => (cur === 0 ? 3 : cur === 3 ? 2 : cur === 2 ? 1 : 0));
  };

  const priColor =
    priority === 3 ? colors.err : priority === 2 ? colors.warn : priority === 1 ? colors.info : undefined;

  return (
    <div
      data-testid="todo-quick-add"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      style={{
        position: "relative",
        padding: placement === "bottom" ? "8px 14px 12px" : "10px 14px 6px",
        borderTop: placement === "bottom" ? `1px solid ${colors.lineSoft}` : undefined,
        background: colors.bg1,
        display: "flex",
        flexDirection: "column",
        gap: 6,
        flexShrink: 0,
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept={TODO_IMAGE_ACCEPT}
        multiple
        style={{ display: "none" }}
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = "";
          if (files.length > 0) {
            addImageFiles(files);
            inputRef.current?.focus();
          }
        }}
      />
      {suggestions.length > 0 && hashTrigger && (
        <div
          role="listbox"
          data-testid="todo-quick-add-tag-suggestions"
          style={{
            position: "absolute",
            left: 14,
            right: 14,
            ...(placement === "bottom"
              ? { bottom: "100%", marginBottom: 4 }
              : { top: "100%", marginTop: 2 }),
            zIndex: 30,
            background: colors.bg2,
            border: `1px solid ${colors.lineSoft}`,
            borderRadius: 8,
            boxShadow: "0 8px 24px rgb(0 0 0 / 0.18)",
            padding: 4,
          }}
        >
          {suggestions.map((s, i) => (
            <button
              key={s}
              type="button"
              role="option"
              aria-selected={i === activeIdx}
              data-testid={`todo-quick-add-tag-suggestion-${tagTestId(s)}`}
              onMouseDown={(e) => {
                e.preventDefault();
                applySuggestion(s);
              }}
              style={{
                display: "block",
                width: "100%",
                minHeight: compact ? 34 : 26,
                padding: "0 8px",
                border: "none",
                borderRadius: 5,
                background: i === activeIdx ? colorAlpha.accentSoft : "transparent",
                color: i === activeIdx ? colors.accent : colors.fg1,
                fontFamily: MONO,
                fontSize: rem(12),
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

      {/* Single calm, lightweight input pill — inline compact ↵ appears only when typing or staging images */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "0 8px 0 11px",
          height: compact ? 40 : 36,
          borderRadius: 9,
          border: `1px solid ${dragging || focused ? colorAlpha.accentLine : "transparent"}`,
          background: dragging
            ? colorAlpha.accentSoft
            : focused
              ? colors.bg2
              : "rgb(var(--color-fg-0) / 0.045)",
          boxShadow: focused ? "0 2px 10px rgb(0 0 0 / 0.06)" : "none",
          transition: "background 120ms ease, border-color 120ms ease, box-shadow 120ms ease",
          minWidth: 0,
        }}
      >
        <Plus size={15} color={focused || dragging ? colors.accent : colors.fg2} style={{ flexShrink: 0 }} />
        <input
          ref={inputRef}
          data-testid="todo-quick-add-input"
          value={text}
          placeholder={hasImages ? "Add a title (optional)…" : "New todo…"}
          aria-label="Add a todo"
          onChange={(e) => {
            setText(e.target.value);
            setCaret(e.target.selectionStart ?? e.target.value.length);
            if (error) setError(null);
          }}
          onPaste={handlePaste}
          onClick={(e) => setCaret(e.currentTarget.selectionStart ?? text.length)}
          onKeyUp={(e) => setCaret(e.currentTarget.selectionStart ?? text.length)}
          onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={{
            flex: 1,
            minWidth: 0,
            border: "none",
            outline: "none",
            background: "transparent",
            color: colors.fg0,
            fontFamily: "var(--font-sans)",
            fontSize: compact ? "16px" : rem(13.5),
          }}
        />
        {(focused || canSubmit) && (
          <button
            type="button"
            data-testid="todo-quick-add-attach-image"
            title="Attach image (or paste with Ctrl/Cmd+V)"
            aria-label="Attach image"
            disabled={busy}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => fileInputRef.current?.click()}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: 24,
              height: 24,
              padding: 0,
              borderRadius: 6,
              border: "none",
              background: "transparent",
              color: hasImages ? colors.accent : colors.fg2,
              cursor: busy ? "default" : "pointer",
              opacity: busy ? 0.5 : 1,
              flexShrink: 0,
            }}
          >
            <ImagePlus size={14} />
          </button>
        )}
        {canSubmit && (
          <button
            type="button"
            data-testid="todo-quick-add-submit"
            aria-label="Add todo"
            disabled={busy}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void handleSubmit()}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              height: 24,
              padding: "0 8px",
              borderRadius: 6,
              border: "none",
              background: colors.accent,
              color: colors.onAccent,
              fontWeight: 600,
              fontSize: rem(11.5),
              cursor: busy ? "default" : "pointer",
              opacity: busy ? 0.6 : 1,
              flexShrink: 0,
            }}
          >
            {busy ? "…" : <CornerDownLeft size={12} />}
          </button>
        )}
      </div>

      {/* Staged pasted/attached image preview chips */}
      {hasImages && (
        <div
          data-testid="todo-quick-add-images"
          onMouseDown={(e) => e.preventDefault()}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            flexWrap: "wrap",
            padding: "2px 2px 0",
          }}
        >
          {stagedImages.map((img) => (
            <div
              key={img.id}
              data-testid={`todo-quick-add-image-${img.id}`}
              title={img.filename}
              style={{
                position: "relative",
                width: 48,
                height: 48,
                borderRadius: 7,
                border: `1px solid ${colors.lineSoft}`,
                background: colors.bg2,
                overflow: "hidden",
                flexShrink: 0,
              }}
            >
              <img
                src={img.previewUrl}
                alt={img.filename}
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  display: "block",
                }}
              />
              <button
                type="button"
                data-testid={`todo-quick-add-image-remove-${img.id}`}
                aria-label={`Remove ${img.filename}`}
                title="Remove image"
                disabled={busy}
                onClick={() => removeStagedImage(img.id)}
                style={{
                  position: "absolute",
                  top: 2,
                  right: 2,
                  width: 16,
                  height: 16,
                  borderRadius: "50%",
                  border: "none",
                  background: "rgb(0 0 0 / 0.65)",
                  color: "#fff",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: 0,
                  cursor: busy ? "default" : "pointer",
                }}
              >
                <X size={10} strokeWidth={2.5} />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Subtle scheduling chips & syntax hint revealed ONLY while focused */}
      {showChips && (
        <div
          onMouseDown={(e) => {
            if ((e.target as HTMLElement).tagName !== "INPUT") e.preventDefault();
          }}
          style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap", padding: "0 2px" }}
        >
          <button
            type="button"
            data-testid="todo-quick-add-today"
            onClick={() => {
              setDueTouched(true);
              setDueDate((cur) => (cur === today ? null : today));
            }}
            style={chipBtn(dueDate === today)}
          >
            <Calendar size={11} />
            Today
          </button>
          <button
            type="button"
            data-testid="todo-quick-add-tomorrow"
            onClick={() => {
              setDueTouched(true);
              setDueDate((cur) => (cur === tomorrow ? null : tomorrow));
            }}
            style={chipBtn(dueDate === tomorrow)}
          >
            Tomorrow
          </button>
          <input
            type="date"
            data-testid="todo-quick-add-date"
            aria-label="Due date"
            value={dueDate ?? ""}
            onChange={(e) => {
              setDueTouched(true);
              setDueDate(e.target.value || null);
            }}
            style={{
              ...fieldStyle(false),
              border: "none",
              background: "rgb(var(--color-fg-0) / 0.055)",
              borderRadius: 6,
              height: compact ? 28 : 22,
              fontSize: rem(11),
              padding: "0 6px",
              width: 112,
              color: dueDate ? colors.fg0 : colors.fg2,
            }}
          />
          <button
            type="button"
            data-testid="todo-quick-add-priority"
            title="Cycle priority (P1 / P2 / P3)"
            onClick={cyclePriority}
            style={chipBtn(priority > 0, priColor)}
          >
            <Flag size={11} />
            {priorityLabel(priority) ?? "Priority"}
          </button>
          {!compact && (
            <span style={{ marginLeft: "auto", fontFamily: MONO, fontSize: rem(10.5), color: colors.fg3 }}>
              #tag · @today · !1
            </span>
          )}
        </div>
      )}

      {error && (
        <div role="alert" style={{ fontFamily: MONO, fontSize: rem(11), color: colors.err }}>
          {error}
        </div>
      )}
    </div>
  );
}
