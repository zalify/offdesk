import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Hash, Pin, SendHorizontal, Type } from "lucide-react";

import { MONO, fieldStyle } from "../draftdb/ui.web";
import { ellipsis } from "./chipStyle";
import { findActiveHashTrigger, suggestTags, tagTestId } from "@/lib/draftTags";
import { useReloadBlocker } from "@/lib/reloadGuard";
import { colors, colorAlpha } from "@/lib/colors";
import { rem } from "@/lib/rem";

interface QuickComposerProps {
  allTagPaths: string[];
  activeTag?: string | null;
  compact: boolean;
  /** Incrementing this counter focuses the composer textarea immediately. */
  focusNonce?: number;
  onSubmit: (payload: { title: string; content: string; pinned: boolean }) => Promise<void>;
}

export function QuickComposer({
  allTagPaths,
  activeTag = null,
  compact,
  focusNonce = 0,
  onSubmit,
}: QuickComposerProps) {
  const [content, setContent] = useState("");
  const [title, setTitle] = useState("");
  const [showTitle, setShowTitle] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useReloadBlocker("draft-quick-composer", content.trim().length > 0 || title.trim().length > 0);

  const resize = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(compact ? 64 : 56, Math.min(el.scrollHeight, 220))}px`;
  }, [compact]);

  useEffect(() => {
    resize();
  }, [content, resize]);

  useEffect(() => {
    if (focusNonce > 0) {
      textareaRef.current?.focus();
    }
  }, [focusNonce]);

  const hashTrigger = useMemo(
    () => (focused ? findActiveHashTrigger(content, caret) : null),
    [focused, content, caret],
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
    const before = content.slice(0, hashTrigger.start);
    const after = content.slice(caret);
    const spacer = after.startsWith(" ") || after.startsWith("\n") ? "" : " ";
    const next = `${before}#${tag}${spacer}${after}`;
    const nextCaret = before.length + 1 + tag.length + spacer.length;
    setContent(next);
    setCaret(nextCaret);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      }
    });
  };

  const insertHash = () => {
    const el = textareaRef.current;
    const pos = el ? el.selectionStart ?? content.length : content.length;
    const needSpace = pos > 0 && !/\s/.test(content[pos - 1]);
    const insert = `${needSpace ? " " : ""}#`;
    const next = content.slice(0, pos) + insert + content.slice(pos);
    const nextPos = pos + insert.length;
    setContent(next);
    setCaret(nextPos);
    setFocused(true);
    requestAnimationFrame(() => {
      if (el) {
        el.focus();
        el.setSelectionRange(nextPos, nextPos);
      }
    });
  };

  const insertTagLiteral = (tag: string) => {
    const trimmedEnd = content.trimEnd();
    const sep = trimmedEnd.length === 0 ? "" : " ";
    const next = `${trimmedEnd}${sep}#${tag} `;
    setContent(next);
    setCaret(next.length);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(next.length, next.length);
      }
    });
  };

  const canSubmit = !submitting && (content.trim().length > 0 || title.trim().length > 0);

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit({
        title: showTitle ? title.trim() : "",
        content: content.trim(),
        pinned,
      });
      setContent("");
      setTitle("");
      setShowTitle(false);
      setPinned(false);
      setCaret(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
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
      if ((e.key === "Enter" || e.key === "Tab") && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) {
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
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const toolBtn = (active: boolean) => ({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    minHeight: compact ? 32 : 24,
    padding: compact ? "0 8px" : "0 6px",
    borderRadius: 5,
    border: `1px solid ${active ? colorAlpha.accentLine : "transparent"}`,
    background: active ? colorAlpha.accentSoft : "transparent",
    color: active ? colors.accent : colors.fg2,
    fontFamily: MONO,
    fontSize: rem(11.5),
    cursor: "pointer",
  });

  return (
    <div
      data-testid="draft-quick-composer"
      style={{
        position: "relative",
        margin: "8px 14px 4px",
        padding: "10px 12px 8px",
        borderRadius: 10,
        border: `1px solid ${focused ? colorAlpha.accentLine : colors.lineSoft}`,
        background: colors.bg2,
        boxShadow: focused
          ? "0 4px 16px rgb(0 0 0 / 0.07), 0 1px 3px rgb(0 0 0 / 0.04)"
          : "0 1px 3px rgb(0 0 0 / 0.03)",
        display: "flex",
        flexDirection: "column",
        gap: 6,
        flexShrink: 0,
        transition: "border-color 120ms ease, box-shadow 120ms ease",
      }}
    >
      {showTitle && (
        <input
          data-testid="draft-quick-composer-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Optional title…"
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              void handleSubmit();
            }
          }}
          style={{
            ...fieldStyle(compact),
            width: "100%",
            border: "none",
            borderBottom: `1px solid ${colors.lineSoft}`,
            borderRadius: 0,
            padding: "0 2px",
            fontFamily: "var(--font-sans)",
            fontWeight: 600,
          }}
        />
      )}

      <textarea
        ref={textareaRef}
        data-testid="draft-quick-composer-input"
        value={content}
        placeholder="Write a note… use #tag/subtag"
        aria-label="Quick note composer"
        rows={2}
        onChange={(e) => {
          setContent(e.target.value);
          setCaret(e.target.selectionStart ?? e.target.value.length);
          if (error) setError(null);
        }}
        onClick={(e) => setCaret(e.currentTarget.selectionStart ?? content.length)}
        onKeyUp={(e) => setCaret(e.currentTarget.selectionStart ?? content.length)}
        onKeyDown={onKeyDown}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={{
          width: "100%",
          resize: "none",
          border: "none",
          outline: "none",
          background: "transparent",
          color: colors.fg0,
          fontFamily: "var(--font-sans)",
          fontSize: compact ? "16px" : rem(13.5),
          lineHeight: 1.55,
          padding: "2px 2px",
          boxSizing: "border-box",
          minHeight: compact ? 64 : 56,
          maxHeight: 220,
        }}
      />

      {suggestions.length > 0 && hashTrigger && (
        <div
          role="listbox"
          data-testid="draft-composer-tag-suggestions"
          style={{
            position: "absolute",
            left: 10,
            right: 10,
            top: "100%",
            marginTop: 4,
            zIndex: 25,
            background: colors.bg1,
            border: `1px solid ${colors.line}`,
            borderRadius: 6,
            boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
            padding: 4,
          }}
        >
          {suggestions.map((s, i) => (
            <button
              key={s}
              type="button"
              role="option"
              aria-selected={i === activeIdx}
              data-testid={`draft-composer-tag-suggestion-${tagTestId(s)}`}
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
                borderRadius: 4,
                background: i === activeIdx ? colors.bg2 : "transparent",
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

      {error && (
        <div role="alert" style={{ fontFamily: MONO, fontSize: rem(11.5), color: colors.err }}>
          {error}
        </div>
      )}

      <div style={{ display: "flex", alignItems: "center", gap: 4, borderTop: `1px solid ${colors.lineSoft}`, paddingTop: 5 }}>
        <button
          type="button"
          title="Insert #tag"
          aria-label="Insert tag"
          onMouseDown={(e) => {
            e.preventDefault();
            insertHash();
          }}
          style={toolBtn(false)}
        >
          <Hash size={13} />
        </button>
        <button
          type="button"
          data-testid="draft-quick-composer-title-toggle"
          title={showTitle ? "Hide title" : "Add optional title"}
          aria-label="Toggle optional title"
          aria-pressed={showTitle}
          onClick={() => setShowTitle((v) => !v)}
          style={toolBtn(showTitle)}
        >
          <Type size={13} />
          {!compact && <span>Title</span>}
        </button>
        <button
          type="button"
          data-testid="draft-quick-composer-pin"
          title={pinned ? "Unpin memo" : "Pin memo"}
          aria-label="Pin memo"
          aria-pressed={pinned}
          onClick={() => setPinned((p) => !p)}
          style={toolBtn(pinned)}
        >
          <Pin size={13} />
        </button>
        {activeTag && !content.toLowerCase().includes(`#${activeTag.toLowerCase()}`) && (
          <button
            type="button"
            title={`Insert #${activeTag}`}
            onMouseDown={(e) => {
              e.preventDefault();
              insertTagLiteral(activeTag);
            }}
            style={{
              ...toolBtn(false),
              border: `1px dashed ${colors.line}`,
              maxWidth: 140,
              ...ellipsis,
            }}
          >
            +#{activeTag}
          </button>
        )}
        <div style={{ flex: 1 }} />
        {!compact && (
          <span style={{ fontFamily: MONO, fontSize: rem(10.5), color: colors.fg2, marginRight: 4 }}>
            ⌘↵
          </span>
        )}
        <button
          type="button"
          data-testid="draft-quick-composer-submit"
          disabled={!canSubmit}
          onClick={() => void handleSubmit()}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            minHeight: compact ? 32 : 26,
            padding: compact ? "0 12px" : "0 10px",
            borderRadius: 6,
            border: "none",
            background: colors.accent,
            color: colors.onAccent,
            fontWeight: 700,
            fontSize: rem(12),
            cursor: canSubmit ? "pointer" : "not-allowed",
            opacity: canSubmit ? 1 : 0.45,
          }}
        >
          <SendHorizontal size={12} />
          {submitting ? "Saving…" : "Memo"}
        </button>
      </div>
    </div>
  );
}
