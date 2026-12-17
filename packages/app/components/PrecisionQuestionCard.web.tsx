import React, { useEffect, useState } from "react";
import { Check, CornerDownLeft, Loader2, Send } from "lucide-react";
import type { TerminalTranscriptQuestion } from "@/lib/terminalTranscriptApi";
import type { QuestionAnswerSelection } from "@/lib/questionKeystrokes";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import {
  Badge,
  Button,
  Checkbox,
  Radio,
  RadioGroup,
} from "@/components/odk-ui";

export interface PrecisionQuestionCardProps {
  messageId: string;
  questions: readonly TerminalTranscriptQuestion[];
  answeredQuestions: Record<string, string>;
  /** True when subsequent messages/tool calls already exist in the transcript after this question. */
  resolved?: boolean;
  onSubmitQuestions: (
    messageId: string,
    questions: readonly TerminalTranscriptQuestion[],
    answers: QuestionAnswerSelection[],
  ) => void;
  /** Sends a clean bare Enter to unstick a TUI modal if the final Submit Enter was lost over Relay/5G. */
  onNudgeConfirm?: () => Promise<void> | void;
  /** Override stall threshold (ms) before showing the fallback confirm button. Defaults to 10_000. */
  nudgeDelayMs?: number;
}

export function PrecisionQuestionCard({
  messageId,
  questions,
  answeredQuestions,
  resolved = false,
  onSubmitQuestions,
  onNudgeConfirm,
  nudgeDelayMs = 10_000,
}: PrecisionQuestionCardProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [singleDraftByKey, setSingleDraftByKey] = useState<
    Record<string, string>
  >({});
  const [multiDraftByKey, setMultiDraftByKey] = useState<
    Record<string, string[]>
  >({});
  const isBatch = questions.length > 1;
  const allAnswered =
    resolved ||
    (questions.length > 0 &&
      questions.every((_, qIdx) =>
        Boolean(answeredQuestions[`${messageId}:${qIdx}`]),
      ));
  const waitingAfterSubmit = allAnswered && !resolved && Boolean(onNudgeConfirm);
  const [showNudge, setShowNudge] = useState(
    () => waitingAfterSubmit && nudgeDelayMs <= 0,
  );
  const [nudging, setNudging] = useState(false);
  const [nudgeSentCount, setNudgeSentCount] = useState(0);

  useEffect(() => {
    if (!waitingAfterSubmit) {
      setShowNudge(false);
      return;
    }
    if (nudgeDelayMs <= 0) {
      setShowNudge(true);
      return;
    }
    const timer = window.setTimeout(() => {
      setShowNudge(true);
    }, nudgeDelayMs);
    return () => window.clearTimeout(timer);
  }, [waitingAfterSubmit, nudgeDelayMs, nudgeSentCount]);

  const handleNudgeConfirm = async () => {
    if (!onNudgeConfirm || nudging) return;
    setNudging(true);
    try {
      await onNudgeConfirm();
      setNudgeSentCount((c) => c + 1);
    } finally {
      setNudging(false);
    }
  };

  const resolveSelection = (
    q: TerminalTranscriptQuestion,
    qIdx: number,
  ): QuestionAnswerSelection | null => {
    const qKey = `${messageId}:${qIdx}`;
    const chosen = answeredQuestions[qKey];
    const isMulti = Boolean(q.multi_select);

    if (isMulti) {
      const labels = chosen
        ? chosen
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : (multiDraftByKey[qKey] ?? []);
      if (labels.length === 0) return null;
      const indices = labels
        .map((lbl) => q.options.findIndex((o) => o.label === lbl))
        .filter((idx) => idx >= 0);
      return {
        selectedIndices: indices,
        label: labels.join(", "),
      };
    }

    const label = (chosen ?? singleDraftByKey[qKey] ?? "").trim();
    if (!label) return null;
    const idx = q.options.findIndex((o) => o.label === label);
    return {
      selectedIndices: idx >= 0 ? [idx] : [0],
      label,
    };
  };

  const resolvedAll = questions.map((q, qIdx) => resolveSelection(q, qIdx));
  const readyCount = resolvedAll.filter(Boolean).length;
  const canSubmitBatch = !allAnswered && readyCount === questions.length;

  const handleSubmitAll = () => {
    if (!canSubmitBatch) return;
    const answers = resolvedAll.filter(
      (item): item is QuestionAnswerSelection => item !== null,
    );
    if (answers.length !== questions.length) return;
    onSubmitQuestions(messageId, questions, answers);
  };

  return (
    <div className="flex w-full min-w-0 flex-col gap-3 rounded-xl border border-border-outline bg-surface px-3.5 py-3 shadow-2xs">
      {questions.map((q, qIdx) => {
        const qKey = `${messageId}:${qIdx}`;
        const chosen = answeredQuestions[qKey];
        const isAnswered = Boolean(chosen) || resolved;
        const isMulti = Boolean(q.multi_select);

        const selectedSingle = isAnswered
          ? (chosen ?? "")
          : (singleDraftByKey[qKey] ?? "");
        const selectedMulti = isAnswered
          ? (chosen ?? "")
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : (multiDraftByKey[qKey] ?? []);

        const canSubmitSingle = isMulti
          ? selectedMulti.length > 0
          : selectedSingle.trim().length > 0;

        const handleSubmitSingle = () => {
          if (isAnswered || !canSubmitSingle) return;
          const sel = resolveSelection(q, qIdx);
          if (!sel) return;
          onSubmitQuestions(messageId, [q], [sel]);
        };

        return (
          <div
            key={qKey}
            className={cn(
              "flex min-w-0 flex-col gap-2.5",
              qIdx > 0 && "border-t border-border-outline/60 pt-3",
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1 break-words text-[13.5px] font-medium leading-snug text-foreground">
                {isBatch ? (
                  <span className="mr-1.5 font-mono text-[12px] text-foreground-muted">
                    {qIdx + 1}/{questions.length}
                  </span>
                ) : null}
                {q.question}
              </div>
              {isAnswered ? (
                <Badge
                  variant={chosen ? "success" : "secondary"}
                  size="sm"
                  className="shrink-0"
                >
                  <Check size={10} className="mr-0.5" />
                  {chosen
                    ? isZh
                      ? "已回复"
                      : "Answered"
                    : isZh
                      ? "已处理"
                      : "Resolved"}
                </Badge>
              ) : isMulti ? (
                <Badge variant="outline" size="sm" className="shrink-0">
                  {isZh ? "多选" : "Multi"}
                </Badge>
              ) : null}
            </div>

            {isMulti ? (
              <div className="flex min-w-0 flex-col gap-1.5">
                {q.options.map((opt) => {
                  const checked = selectedMulti.includes(opt.label);
                  return (
                    <label
                      key={opt.label}
                      className={cn(
                        "flex w-full min-w-0 items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors",
                        isAnswered
                          ? "cursor-default opacity-80"
                          : "cursor-pointer hover:bg-surface-hover/50",
                        checked
                          ? "border-brand bg-card ring-1 ring-brand/20"
                          : "border-border-outline bg-background/60",
                      )}
                    >
                      <Checkbox
                        checked={checked}
                        disabled={isAnswered}
                        onCheckedChange={(next) => {
                          if (isAnswered) return;
                          setMultiDraftByKey((prev) => {
                            const cur = prev[qKey] ?? [];
                            const updated = next
                              ? Array.from(new Set([...cur, opt.label]))
                              : cur.filter((item) => item !== opt.label);
                            return { ...prev, [qKey]: updated };
                          });
                        }}
                        className="mt-0.5 shrink-0"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block whitespace-normal break-words text-[13px] leading-snug text-foreground">
                          {opt.label}
                        </span>
                        {opt.description ? (
                          <span className="mt-0.5 block whitespace-normal break-words text-[11.5px] leading-snug text-foreground-muted">
                            {opt.description}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  );
                })}
              </div>
            ) : (
              <RadioGroup
                value={selectedSingle}
                disabled={isAnswered}
                onValueChange={(val) => {
                  if (isAnswered || typeof val !== "string") return;
                  setSingleDraftByKey((prev) => ({ ...prev, [qKey]: val }));
                }}
                className="flex min-w-0 flex-col gap-1.5"
              >
                {q.options.map((opt) => {
                  const checked = selectedSingle === opt.label;
                  return (
                    <label
                      key={opt.label}
                      className={cn(
                        "flex w-full min-w-0 items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors",
                        isAnswered
                          ? "cursor-default opacity-80"
                          : "cursor-pointer hover:bg-surface-hover/50",
                        checked
                          ? "border-brand bg-card ring-1 ring-brand/20"
                          : "border-border-outline bg-background/60",
                      )}
                    >
                      <Radio
                        value={opt.label}
                        disabled={isAnswered}
                        className="mt-0.5 shrink-0"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block whitespace-normal break-words text-[13px] leading-snug text-foreground">
                          {opt.label}
                        </span>
                        {opt.description ? (
                          <span className="mt-0.5 block whitespace-normal break-words text-[11.5px] leading-snug text-foreground-muted">
                            {opt.description}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  );
                })}
              </RadioGroup>
            )}

            {!isBatch && !isAnswered ? (
              <div className="flex justify-end pt-0.5">
                <Button
                  variant="default"
                  size="xs"
                  disabled={!canSubmitSingle}
                  onClick={handleSubmitSingle}
                  data-testid={`question-submit-${qIdx}`}
                >
                  <Send size={11} />
                  <span>{isZh ? "确认选择" : "Submit"}</span>
                </Button>
              </div>
            ) : null}
          </div>
        );
      })}

      {isBatch && !allAnswered ? (
        <div className="flex items-center justify-between gap-2 border-t border-border-outline/70 pt-2.5">
          <span className="font-mono text-[11px] text-foreground-muted">
            {isZh
              ? `已选择 ${readyCount} / ${questions.length} 题`
              : `${readyCount} / ${questions.length} selected`}
          </span>
          <Button
            variant="default"
            size="xs"
            disabled={!canSubmitBatch}
            onClick={handleSubmitAll}
            data-testid="question-submit-all"
          >
            <Send size={11} />
            <span>{isZh ? "提交全部回答" : "Submit answers"}</span>
          </Button>
        </div>
      ) : null}

      {waitingAfterSubmit && showNudge ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-outline/60 pt-2">
          <span className="text-[11.5px] text-foreground-muted">
            {nudgeSentCount > 0
              ? isZh
                ? "已补发回车，若终端仍停在最后一题可再试一次"
                : "Enter sent. Tap again if the prompt is still waiting."
              : isZh
                ? "长时间无响应？可能漏掉了最后一次回车确认"
                : "Still waiting? The final Enter confirmation may have been dropped."}
          </span>
          <Button
            variant="outline"
            size="xs"
            disabled={nudging}
            onClick={() => void handleNudgeConfirm()}
            data-testid="question-nudge-confirm"
          >
            {nudging ? (
              <Loader2 size={11} className="animate-spin" />
            ) : (
              <CornerDownLeft size={11} />
            )}
            <span>{isZh ? "补发回车确认" : "Send Enter"}</span>
          </Button>
        </div>
      ) : null}
    </div>
  );
}
