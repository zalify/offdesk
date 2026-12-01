import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Calendar, CornerDownLeft, Flag, Plus } from "lucide-react";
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
  const inputRef = useRef<HTMLInputElement>(null);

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

  const handleSubmit = async () => {
    if (busy || !hasText) return;
    const parsed = parseQuickTodoInput(text);
    if (!parsed.title.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await onAdd({
        title: parsed.title,
        due_date: parsed.due_date ?? dueDate,
        priority: parsed.priority ?? priority,
        tags: parsed.tags,
      });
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
    } else if (e.key === "Escape" && text) {
      e.preventDefault();
      e.stopPropagation();
      setText("");
    }
  };

  const showChips = focused || hasText || priority !== 0 || dueTouched;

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

      {/* Single calm, lightweight input pill — inline compact ↵ appears only when typing */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "0 8px 0 11px",
          height: compact ? 40 : 36,
          borderRadius: 9,
          border: `1px solid ${focused ? colorAlpha.accentLine : "transparent"}`,
          background: focused ? colors.bg2 : "rgb(var(--color-fg-0) / 0.045)",
          boxShadow: focused ? "0 2px 10px rgb(0 0 0 / 0.06)" : "none",
          transition: "background 120ms ease, border-color 120ms ease, box-shadow 120ms ease",
          minWidth: 0,
        }}
      >
        <Plus size={15} color={focused ? colors.accent : colors.fg2} style={{ flexShrink: 0 }} />
        <input
          ref={inputRef}
          data-testid="todo-quick-add-input"
          value={text}
          placeholder="New todo…"
          aria-label="Add a todo"
          onChange={(e) => {
            setText(e.target.value);
            setCaret(e.target.selectionStart ?? e.target.value.length);
            if (error) setError(null);
          }}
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
        {hasText && (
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
