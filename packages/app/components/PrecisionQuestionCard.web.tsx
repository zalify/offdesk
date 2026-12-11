import React from "react";
import type { TerminalTranscriptQuestion } from "@/lib/terminalTranscriptApi";
import { Button } from "@/components/odk-ui";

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
  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-border-outline bg-background px-3.5 py-3">
      {questions.map((q, qIdx) => {
        const qKey = `${messageId}:${qIdx}`;
        const chosen = answeredQuestions[qKey];
        return (
          <div key={qKey} className="flex flex-col gap-2">
            <div className="text-sm font-medium text-foreground">
              {q.question}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {q.options.map((opt) => {
                const isSelected = chosen === opt.label;
                return (
                  <Button
                    key={opt.label}
                    variant={isSelected ? "default" : "outline"}
                    size="sm"
                    disabled={Boolean(chosen)}
                    onClick={() => onAnswerQuestion(messageId, qIdx, opt.label)}
                  >
                    {opt.label}
                  </Button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
