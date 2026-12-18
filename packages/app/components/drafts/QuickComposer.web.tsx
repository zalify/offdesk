import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import type { KeyboardEvent } from "react";
import { Hash, SendHorizontal, Type } from "lucide-react";

import {
  ActionChip,
  Button,
  IconButton,
  Input,
  InputGroup,
  InputGroupAddon,
  Textarea,
  UnstyledAction,
} from "@/components/odk-ui";
import { findActiveHashTrigger, suggestTags, tagTestId } from "@/lib/draftTags";
import { useReloadBlocker } from "@/lib/reloadGuard";
import { cn } from "@/lib/cn";

interface QuickComposerProps {
  allTagPaths: string[];
  activeTag?: string | null;
  compact: boolean;
  /** Incrementing this counter focuses the composer textarea immediately. */
  focusNonce?: number;
  onSubmit: (payload: { title: string; content: string }) => Promise<void>;
}

export function QuickComposer({
  allTagPaths,
  activeTag = null,
  compact,
  focusNonce = 0,
  onSubmit,
}: QuickComposerProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [content, setContent] = useState("");
  const [title, setTitle] = useState("");
  const [showTitle, setShowTitle] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useReloadBlocker("draft-quick-composer", content.trim().length > 0 || title.trim().length > 0);

  const expanded = focused || content.length > 0 || title.length > 0 || showTitle;

  const resize = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (!expanded) {
      el.style.height = "";
      return;
    }
    el.style.height = "auto";
    el.style.height = `${Math.max(compact ? 60 : 52, Math.min(el.scrollHeight, 220))}px`;
  }, [compact, expanded]);

  useEffect(() => {
    resize();
  }, [content, expanded, resize]);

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
      });
      setContent("");
      setTitle("");
      setShowTitle(false);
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

  return (
    <div
      data-testid="draft-quick-composer"
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(e) => {
        const next = e.relatedTarget as Node | null;
        if (next && e.currentTarget.contains(next)) return;
        setFocused(false);
      }}
      className="relative shrink-0 px-3.5 pt-2 pb-1"
    >
      <InputGroup
        className={cn(
          "flex-col items-stretch rounded-xl bg-surface",
          expanded
            ? "**:[textarea]:min-h-14 **:[textarea]:max-h-[220px] **:[textarea]:py-2.5 **:[textarea]:max-sm:min-h-15"
            : "**:[textarea]:min-h-9.5 **:[textarea]:max-h-[220px] **:[textarea]:py-2 **:[textarea]:max-sm:min-h-10",
        )}
      >
        {showTitle && (
          <div className="w-full border-b border-border/60 px-3 pt-2 pb-1">
            <Input
              size="sm"
              unstyled
              data-testid="draft-quick-composer-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={isZh ? "标题（可选）…" : "Optional title…"}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              className="w-full font-semibold"
            />
          </div>
        )}

        <Textarea
          ref={textareaRef}
          unstyled
          size={compact ? "default" : "sm"}
          data-testid="draft-quick-composer-input"
          value={content}
          placeholder={isZh ? "记一条闪念… 支持 #标签" : "Capture a memo… use #tag/subtag"}
          aria-label={isZh ? "快速记录闪念" : "Quick memo composer"}
          rows={expanded ? 2 : 1}
          onChange={(e) => {
            setContent(e.target.value);
            setCaret(e.target.selectionStart ?? e.target.value.length);
            if (error) setError(null);
          }}
          onClick={(e) => setCaret(e.currentTarget.selectionStart ?? content.length)}
          onKeyUp={(e) => setCaret(e.currentTarget.selectionStart ?? content.length)}
          onKeyDown={onKeyDown}
          className="w-full"
        />

        {error && (
          <div
            role="alert"
            className="px-3 pb-1.5 font-mono text-[11.5px] text-destructive-foreground"
          >
            {error}
          </div>
        )}

        {expanded && (
          <InputGroupAddon
            align="block-end"
            className="justify-between gap-1 border-t border-border/60 px-2 py-1.5"
          >
            <div className="flex min-w-0 items-center gap-1">
              <IconButton
                variant="ghost"
                size={compact ? "icon-sm" : "icon-xs"}
                title={isZh ? "插入 #标签" : "Insert #tag"}
                aria-label={isZh ? "插入标签" : "Insert tag"}
                onMouseDown={(e) => {
                  e.preventDefault();
                  insertHash();
                }}
              >
                <Hash className="size-3.5" />
              </IconButton>
              <Button
                variant={showTitle ? "secondary" : "ghost"}
                size={compact ? "sm" : "xs"}
                data-testid="draft-quick-composer-title-toggle"
                title={
                  showTitle
                    ? isZh
                      ? "隐藏标题"
                      : "Hide title"
                    : isZh
                      ? "添加可选标题"
                      : "Add optional title"
                }
                aria-label={isZh ? "切换可选标题" : "Toggle optional title"}
                aria-pressed={showTitle}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setShowTitle((v) => !v)}
              >
                <Type className="size-3.5" />
                {!compact && <span>{isZh ? "标题" : "Title"}</span>}
              </Button>
              {activeTag &&
                !content.toLowerCase().includes(`#${activeTag.toLowerCase()}`) && (
                  <ActionChip
                    title={`Insert #${activeTag}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      insertTagLiteral(activeTag);
                    }}
                    className="max-w-[140px] border-dashed px-2 py-0.5 text-[11.5px]"
                  >
                    <span className="truncate">+#{activeTag}</span>
                  </ActionChip>
                )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {!compact && (
                <span className="mr-0.5 font-mono text-[10.5px] text-foreground-muted">
                  ⌘↵
                </span>
              )}
              <Button
                variant="primary"
                size={compact ? "sm" : "xs"}
                data-testid="draft-quick-composer-submit"
                disabled={!canSubmit}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void handleSubmit()}
              >
                <SendHorizontal className="size-3" />
                {submitting
                  ? isZh
                    ? "保存中…"
                    : "Saving…"
                  : isZh
                    ? "记录"
                    : "Memo"}
              </Button>
            </div>
          </InputGroupAddon>
        )}
      </InputGroup>

      {suggestions.length > 0 && hashTrigger && (
        <div
          role="listbox"
          data-testid="draft-composer-tag-suggestions"
          className="absolute inset-x-3.5 top-full z-25 mt-1 flex flex-col gap-0.5 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg/5"
        >
          {suggestions.map((s, i) => (
            <UnstyledAction
              key={s}
              role="option"
              aria-selected={i === activeIdx}
              data-testid={`draft-composer-tag-suggestion-${tagTestId(s)}`}
              onMouseDown={(e) => {
                e.preventDefault();
                applySuggestion(s);
              }}
              className={cn(
                "block w-full truncate rounded-md px-2 text-left font-mono text-xs transition-colors",
                compact ? "min-h-8.5 leading-8.5" : "min-h-6.5 leading-6.5",
                i === activeIdx
                  ? "bg-accent text-primary"
                  : "text-foreground-secondary hover:bg-accent/60 hover:text-foreground",
              )}
            >
              #{s}
            </UnstyledAction>
          ))}
        </div>
      )}
    </div>
  );
}
