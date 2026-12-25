import { useMemo, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { X } from "lucide-react";
import type { KeyboardEvent } from "react";

import { Badge, Input, UnstyledAction } from "@/components/odk-ui";
import { addExplicitTag, explicitTags, suggestTags, tagTestId } from "@/lib/draftTags";
import { cn } from "@/lib/cn";

interface TagEditorProps {
  tags: string[];
  inlineTags: string[];
  /** Every known tag path, for type-ahead. */
  allPaths: string[];
  compact: boolean;
  /** Saves the new EXPLICIT set. Rejects on failure (the caller reverts the optimistic change). */
  onChange: (explicit: string[]) => Promise<void>;
}

export function TagEditor({ tags, inlineTags, allPaths, compact, onChange }: TagEditorProps) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(-1);

  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const explicit = useMemo(() => explicitTags(tags, inlineTags), [tags, inlineTags]);
  const inlineSet = useMemo(() => new Set(inlineTags.map((t) => t.toLowerCase())), [inlineTags]);
  const suggestions = useMemo(
    () => (focused && text.trim() ? suggestTags(allPaths, text, tags) : []),
    [focused, text, allPaths, tags],
  );

  const save = async (next: string[]) => {
    setBusy(true);
    setError(null);
    try {
      await onChange(next);
    } catch (e) {
      setError(`Could not save tags: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const submit = async (raw: string) => {
    const result = addExplicitTag(explicit, tags, raw);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setText("");
    setActive(-1);
    await save(result.explicit);
  };

  const remove = async (tag: string) => {
    await save(explicit.filter((t) => t.toLowerCase() !== tag.toLowerCase()));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" && suggestions.length > 0) {
      e.preventDefault();
      setActive((i) => (i + 1) % suggestions.length);
    } else if (e.key === "ArrowUp" && suggestions.length > 0) {
      e.preventDefault();
      setActive((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (e.nativeEvent.isComposing) return;
      void submit(active >= 0 && suggestions[active] ? suggestions[active] : text);
    } else if (e.key === "Escape" && text) {
      e.preventDefault();
      e.stopPropagation();
      setText("");
      setError(null);
    }
  };

  const hasInline = tags.some((t) => inlineSet.has(t.toLowerCase()));

  return (
    <div data-testid="draft-tag-editor" className="flex shrink-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {tags.map((t) => {
          const isInline = inlineSet.has(t.toLowerCase());
          return (
            <Badge
              key={t}
              variant={isInline ? "outline" : "secondary"}
              size={compact ? "lg" : "default"}
              data-testid={`draft-tag-chip-${t}`}
              data-inline={isInline ? "true" : undefined}
              title={isInline ? (isZh ? `#${t} 来自正文，改正文就能去掉` : `#${t} comes from the text; edit it to remove the tag`) : `#${t}`}
              className={cn(
                "max-w-full gap-1 font-mono font-normal",
                isInline && "border-dashed text-muted-foreground",
                !isInline && "pr-1",
              )}
            >
              <span className="truncate">#{t}</span>
              {!isInline && (
                <UnstyledAction
                  data-testid={`draft-tag-remove-${t}`}
                  aria-label={isZh ? `去掉标签 ${t}` : `Remove tag ${t}`}
                  disabled={busy}
                  onClick={() => void remove(t)}
                  className={cn(
                    "inline-flex shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50",
                    compact ? "size-5" : "size-4",
                  )}
                >
                  <X className="size-3" />
                </UnstyledAction>
              )}
            </Badge>
          );
        })}
        <div className="relative w-[112px] max-w-[180px] focus-within:w-[172px] transition-[width]">
          <Input
            size="sm"
            data-testid="draft-tag-input"
            value={text}
            readOnly={busy}
            placeholder={isZh ? "+ 标签" : "+ Tag"}
            aria-label={isZh ? "添加标签" : "Add tag"}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => {
              setText(e.target.value);
              setActive(-1);
              if (error) setError(null);
            }}
            onKeyDown={onKeyDown}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            className="text-xs"
          />
          {suggestions.length > 0 && (
            <div
              role="listbox"
              data-testid="draft-tag-suggestions"
              className="absolute inset-x-0 top-full z-10 mt-1 flex flex-col gap-0.5 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg/5"
            >
              {suggestions.map((s, i) => (
                <UnstyledAction
                  key={s}
                  role="option"
                  aria-selected={i === active}
                  data-testid={`draft-tag-suggestion-${tagTestId(s)}`}
                  // mousedown (not click) so the input keeps focus and the pick lands before blur.
                  onMouseDown={(e) => {
                    e.preventDefault();
                    void submit(s);
                  }}
                  className={cn(
                    "block w-full truncate rounded-md px-2 text-left font-mono text-xs transition-colors",
                    compact ? "min-h-9 leading-9" : "min-h-6 leading-6",
                    i === active
                      ? "bg-accent text-foreground"
                      : "text-foreground-secondary hover:bg-accent/60 hover:text-foreground",
                  )}
                >
                  #{s}
                </UnstyledAction>
              ))}
            </div>
          )}
        </div>
      </div>
      {error && (
        <div
          role="alert"
          data-testid="draft-tag-error"
          className="font-mono text-xs text-destructive-foreground"
        >
          {error}
        </div>
      )}
      {hasInline && (
        <div className="text-[11px] leading-snug text-muted-foreground">
          {isZh ? "虚线标签来自正文里的 #标签，改正文就能去掉。" : "Dashed tags come from #tags in the text; edit the text to remove them."}
        </div>
      )}
    </div>
  );
}
