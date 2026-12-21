import React, { useState } from "react";
import { Send } from "lucide-react";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { cn } from "@/lib/cn";
import type { BotAskInfo } from "@/lib/botAsksApi";
import {
  Badge,
  Button,
  Input,
  Radio,
  RadioGroup,
  StatusDot,
} from "@/components/odk-ui";

export interface BotAskCardProps {
  ask: BotAskInfo;
  isZh: boolean;
  /** An answer or skip for this ask is in flight. */
  busy?: boolean;
  error?: string | null;
  /** Name shown when the ask carries no Bot name. */
  fallbackName?: string | null;
  testId?: string;
  onAnswer?: (ask: BotAskInfo, payload: { option_id?: string; text?: string }) => void;
  onSkip?: (ask: BotAskInfo) => void;
}

/**
 * A Bot's `offdesk ask` question card: the question, its options (the recommended one
 * marked and preselected), optional free text, and answer / skip. Used in the chat and
 * in a work item's activity; answers go through the Hub's bot-asks endpoints.
 */
export function BotAskCard({
  ask,
  isZh,
  busy = false,
  error = null,
  fallbackName,
  testId,
  onAnswer,
  onSkip,
}: BotAskCardProps) {
  const [draft, setDraft] = useState("");
  const [choice, setChoice] = useState<string | null>(null);
  const trimmedDraft = draft.trim();
  const selectedOptId = choice ?? ask.recommended ?? "";
  const canSubmit = !busy && (Boolean(trimmedDraft) || Boolean(selectedOptId));

  const submit = () => {
    if (!canSubmit || !onAnswer) return;
    if (trimmedDraft) {
      onAnswer(ask, { text: trimmedDraft });
      setDraft("");
    } else if (selectedOptId) {
      onAnswer(ask, { option_id: selectedOptId });
    }
  };

  return (
    <div
      className="flex flex-col gap-3 rounded-xl border border-border-outline bg-surface px-3.5 py-3 shadow-2xs"
      data-testid={testId}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <StatusDot tone="wa" size="xs" />
          <span className="truncate text-xs font-semibold text-foreground">
            {ask.bot_name || fallbackName || (isZh ? "智能体" : "Agent")}
          </span>
          <Badge variant="warning" size="sm">
            {isZh ? "待你拍板" : "Decision needed"}
          </Badge>
        </div>
        {onSkip ? (
          <Button variant="ghost" size="xs" disabled={busy} onClick={() => onSkip(ask)}>
            {busy ? (isZh ? "跳过中…" : "Skipping…") : isZh ? "跳过" : "Skip"}
          </Button>
        ) : null}
      </div>

      <div className="break-words text-[13.5px] font-medium leading-snug text-foreground">
        {ask.question}
      </div>

      {ask.options.length > 0 ? (
        <RadioGroup
          value={trimmedDraft ? "" : selectedOptId}
          disabled={busy}
          onValueChange={(val) => {
            if (busy || typeof val !== "string") return;
            setChoice(val);
            if (draft) setDraft("");
          }}
          className="flex min-w-0 flex-col gap-1.5"
        >
          {ask.options.map((opt) => {
            const isRec = ask.recommended === opt.id;
            const checked = !trimmedDraft && selectedOptId === opt.id;
            return (
              <label
                key={opt.id}
                className={cn(
                  "flex w-full min-w-0 items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors",
                  busy ? "cursor-default opacity-80" : "cursor-pointer hover:bg-surface-hover/50",
                  checked
                    ? "border-brand bg-card ring-1 ring-brand/20"
                    : "border-border-outline bg-background/60",
                )}
              >
                <Radio value={opt.id} disabled={busy} className="mt-0.5 shrink-0" />
                <span className="flex min-w-0 flex-1 items-start justify-between gap-2">
                  <span className="min-w-0 flex-1 whitespace-normal break-words text-[13px] leading-snug text-foreground">
                    {opt.label}
                  </span>
                  {isRec ? (
                    <Badge variant="info" size="sm" className="shrink-0">
                      {isZh ? "推荐" : "Recommended"}
                    </Badge>
                  ) : null}
                </span>
              </label>
            );
          })}
        </RadioGroup>
      ) : null}

      {onAnswer ? (
        <div className="flex items-center justify-end gap-2 pt-0.5">
          {ask.allow_free_text ? (
            <Input
              size="sm"
              value={draft}
              disabled={busy}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (isImeComposingEvent(e)) return;
                if (e.key === "Enter" && !e.shiftKey && trimmedDraft) {
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder={isZh ? "或输入自定义答复…" : "Or type a custom answer…"}
              className="min-w-0 flex-1"
            />
          ) : null}
          <Button variant="default" size="xs" disabled={!canSubmit} onClick={submit}>
            <Send size={11} />
            <span>
              {busy
                ? isZh
                  ? "提交中…"
                  : "Submitting…"
                : trimmedDraft
                  ? isZh
                    ? "发送"
                    : "Reply"
                  : isZh
                    ? "确认选择"
                    : "Submit"}
            </span>
          </Button>
        </div>
      ) : null}

      {error ? (
        <span className="text-xs text-danger" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

export default BotAskCard;
