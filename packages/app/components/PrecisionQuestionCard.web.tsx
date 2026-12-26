import React, { useEffect, useState } from "react";
import { Check, CornerDownLeft, Loader2, RotateCw, Send } from "lucide-react";
import type { TerminalTranscriptQuestion } from "@/lib/terminalTranscriptApi";
import type { QuestionAnswerSelection } from "@/lib/questionKeystrokes";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import {
  Badge,
  Button,
  Checkbox,
  ComposerAsk,
  ComposerAskOption,
  ComposerAskOptions,
  Radio,
  RadioGroup,
} from "@/components/odk-ui";

export interface PrecisionQuestionCardProps {
  messageId: string;
  questions: readonly TerminalTranscriptQuestion[];
  answeredQuestions: Record<string, string>;
  /** Epoch ms when this question card was answered (used so recovery bar survives tab remounts). */
  answeredAt?: number;
  /** Non-empty when keystroke delivery threw an error (surfaces immediately in recovery bar). */
  deliveryError?: string | null;
  /** True when subsequent messages/tool calls already exist in the transcript after this question. */
  resolved?: boolean;
  onSubmitQuestions: (
    messageId: string,
    questions: readonly TerminalTranscriptQuestion[],
    answers: QuestionAnswerSelection[],
  ) => Promise<void> | void;
  /** Sends a clean bare Enter to unstick a TUI modal if the final Submit Enter was lost over Relay/5G. */
  onNudgeConfirm?: () => Promise<void> | void;
  /** On top of the composer, whose card is around it: one question is answered by pressing an option. */
  atComposer?: boolean;
  /** Override stall threshold (ms) before showing the fallback recovery bar. Defaults to 4_500. */
  nudgeDelayMs?: number;
}

function shouldShowRecoveryImmediately(
  waiting: boolean,
  delayMs: number,
  answeredAt?: number,
): boolean {
  if (!waiting) return false;
  if (delayMs <= 0) return true;
  if (typeof answeredAt === "number" && answeredAt > 0) {
    return Date.now() - answeredAt >= delayMs;
  }
  return false;
}

export function PrecisionQuestionCard({
  messageId,
  questions,
  answeredQuestions,
  answeredAt,
  deliveryError = null,
  resolved = false,
  onSubmitQuestions,
  onNudgeConfirm,
  atComposer = false,
  nudgeDelayMs = 4_500,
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
  const pressToAnswer = atComposer && !isBatch && !questions[0]?.multi_select;
  const allAnswered =
    resolved ||
    (questions.length > 0 &&
      questions.every((_, qIdx) =>
        Boolean(answeredQuestions[`${messageId}:${qIdx}`]),
      ));
  const waitingAfterSubmit = allAnswered && !resolved && Boolean(onNudgeConfirm);
  const [showNudge, setShowNudge] = useState(() =>
    shouldShowRecoveryImmediately(waitingAfterSubmit, nudgeDelayMs, answeredAt),
  );
  const [nudging, setNudging] = useState(false);
  const [resending, setResending] = useState(false);
  const [lastRecoveryKind, setLastRecoveryKind] = useState<
    "resent" | "nudged" | null
  >(null);

  useEffect(() => {
    if (!waitingAfterSubmit) {
      setShowNudge(false);
      setLastRecoveryKind(null);
      return;
    }
    if (showNudge) return;
    const elapsedMs =
      typeof answeredAt === "number" && answeredAt > 0
        ? Math.max(0, Date.now() - answeredAt)
        : 0;
    const remainingMs = Math.max(0, nudgeDelayMs - elapsedMs);
    if (remainingMs <= 0) {
      setShowNudge(true);
      return;
    }
    const timer = window.setTimeout(() => {
      setShowNudge(true);
    }, remainingMs);
    return () => window.clearTimeout(timer);
  }, [waitingAfterSubmit, answeredAt, nudgeDelayMs, showNudge]);

  const handleNudgeConfirm = async () => {
    if (!onNudgeConfirm || nudging || resending) return;
    setNudging(true);
    try {
      await onNudgeConfirm();
      setLastRecoveryKind("nudged");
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
  const answeredSelections = resolvedAll.filter(
    (item): item is QuestionAnswerSelection => item !== null,
  );
  const readyCount = answeredSelections.length;
  const canSubmitBatch = !allAnswered && readyCount === questions.length;
  const canResend =
    waitingAfterSubmit && answeredSelections.length === questions.length;

  const handleSubmitAll = () => {
    if (!canSubmitBatch) return;
    if (answeredSelections.length !== questions.length) return;
    void onSubmitQuestions(messageId, questions, answeredSelections);
  };

  const handleResendAnswers = async () => {
    if (!canResend || resending || nudging) return;
    setResending(true);
    try {
      await onSubmitQuestions(messageId, questions, answeredSelections);
      setLastRecoveryKind("resent");
    } finally {
      setResending(false);
    }
  };

  if (pressToAnswer && !allAnswered && questions[0]) {
    const [question] = questions;
    return (
      <ComposerAsk testId="chat-ask" title={question.question}>
        <ComposerAskOptions>
          {question.options.map((opt, index) => (
            <ComposerAskOption
              key={opt.label}
              testId={`question-option-${index}`}
              label={opt.label}
              detail={opt.description ?? undefined}
              onChoose={() =>
                void onSubmitQuestions(
                  messageId,
                  [question],
                  [{ selectedIndices: [index], label: opt.label }],
                )
              }
            />
          ))}
        </ComposerAskOptions>
      </ComposerAsk>
    );
  }

  const submitAll =
    isBatch && !allAnswered ? (
        <div
          className={cn(
            "flex w-full items-center justify-between gap-2",
            !atComposer && "border-t border-border-outline/70 pt-2.5",
          )}
        >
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
    ) : null;
  const body = (
    <>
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

      {atComposer ? null : submitAll}

      {waitingAfterSubmit && (showNudge || Boolean(deliveryError)) ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-outline/60 pt-2">
          <span
            className={cn(
              "text-[11.5px]",
              deliveryError ? "text-danger" : "text-foreground-muted",
            )}
          >
            {deliveryError
              ? isZh
                ? `终端按键发送失败（${deliveryError}），请点击重新发送或补发回车`
                : `Failed to deliver answer (${deliveryError}). Tap Resend or Send Enter.`
              : lastRecoveryKind === "resent"
                ? isZh
                  ? "已重新发送所选答案，若终端仍等待确认可补发回车"
                  : "Answer re-sent. Tap Send Enter if the prompt is still waiting."
                : lastRecoveryKind === "nudged"
                  ? isZh
                    ? "已补发回车，若终端仍停留在选项页可重新发送"
                    : "Enter sent. Tap Resend if the option selection was missed."
                  : isZh
                    ? "终端暂未收到确认？可重新发送选择或补发回车"
                    : "No response yet? Resend your answer or send Enter."}
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            {canResend ? (
              <Button
                variant="outline"
                size="xs"
                disabled={resending || nudging}
                onClick={() => void handleResendAnswers()}
                data-testid="question-resend-answer"
              >
                {resending ? (
                  <Loader2 size={11} className="animate-spin" />
                ) : (
                  <RotateCw size={11} />
                )}
                <span>{isZh ? "重新发送" : "Resend"}</span>
              </Button>
            ) : null}
            <Button
              variant="outline"
              size="xs"
              disabled={nudging || resending}
              onClick={() => void handleNudgeConfirm()}
              data-testid="question-nudge-confirm"
            >
              {nudging ? (
                <Loader2 size={11} className="animate-spin" />
              ) : (
                <CornerDownLeft size={11} />
              )}
              <span>{isZh ? "补发回车" : "Send Enter"}</span>
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
  return atComposer ? (
    <ComposerAsk testId="chat-ask" footer={submitAll}>
      {body}
    </ComposerAsk>
  ) : (
    <div className="flex w-full min-w-0 flex-col gap-3 rounded-xl border border-border-outline bg-surface px-3.5 py-3 shadow-2xs">
      {body}
    </div>
  );
}
