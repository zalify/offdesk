import React, { useState } from "react";
import { Check, Send } from "lucide-react";
import type { TerminalTranscriptQuestion } from "@/lib/terminalTranscriptApi";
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
  onAnswerQuestion: (
    messageId: string,
    qIndex: number,
    optionLabel: string,
  ) => void;
}

export function PrecisionQuestionCard({
  messageId,
  questions,
  answeredQuestions,
  onAnswerQuestion,
}: PrecisionQuestionCardProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [singleDraftByKey, setSingleDraftByKey] = useState<
    Record<string, string>
  >({});
  const [multiDraftByKey, setMultiDraftByKey] = useState<
    Record<string, string[]>
  >({});

  return (
    <div className="flex w-full min-w-0 flex-col gap-3 rounded-xl border border-border-outline bg-surface px-3.5 py-3 shadow-2xs">
      {questions.map((q, qIdx) => {
        const qKey = `${messageId}:${qIdx}`;
        const chosen = answeredQuestions[qKey];
        const isAnswered = Boolean(chosen);
        const isMulti = Boolean(q.multi_select);

        const selectedSingle = isAnswered
          ? chosen
          : (singleDraftByKey[qKey] ?? "");
        const selectedMulti = isAnswered
          ? chosen
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : (multiDraftByKey[qKey] ?? []);

        const canSubmit = isMulti
          ? selectedMulti.length > 0
          : selectedSingle.trim().length > 0;

        const handleSubmit = () => {
          if (isAnswered || !canSubmit) return;
          const answer = isMulti
            ? selectedMulti.join(", ")
            : selectedSingle.trim();
          onAnswerQuestion(messageId, qIdx, answer);
        };

        return (
          <div key={qKey} className="flex min-w-0 flex-col gap-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1 break-words text-[13.5px] font-medium leading-snug text-foreground">
                {q.question}
              </div>
              {isAnswered ? (
                <Badge variant="success" size="sm" className="shrink-0">
                  <Check size={10} className="mr-0.5" />
                  {isZh ? "已回复" : "Answered"}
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
                          ? "border-brand/50 bg-brand-soft/35"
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
                          ? "border-brand/50 bg-brand-soft/35"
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

            {!isAnswered ? (
              <div className="flex justify-end pt-0.5">
                <Button
                  variant="default"
                  size="xs"
                  disabled={!canSubmit}
                  onClick={handleSubmit}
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
    </div>
  );
}
