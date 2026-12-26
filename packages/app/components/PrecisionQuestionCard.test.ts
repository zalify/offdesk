import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../lib/i18n";
import { PrecisionQuestionCard } from "./PrecisionQuestionCard.web";

describe("PrecisionQuestionCard", () => {
  const atComposer = (questions: { question: string; multi_select: boolean }[]) =>
    renderToStaticMarkup(
      createElement(
        I18nProvider,
        null,
        createElement(PrecisionQuestionCard, {
          messageId: "msg-ask",
          resolved: false,
          atComposer: true,
          answeredQuestions: {},
          questions: questions.map((q) => ({
            ...q,
            options: [{ label: "Yes", description: "The usual" }, { label: "No" }],
          })),
          onSubmitQuestions: () => {},
        }),
      ),
    );

  it("takes one press at the composer for one choice, and a button for more", () => {
    const one = atComposer([{ question: "Ship it?", multi_select: false }]);
    expect(one).toContain('data-testid="question-option-0"');
    expect(one).toContain("The usual");
    expect(one).not.toContain('data-testid="question-submit-0"');
    const many = atComposer([{ question: "Which ones?", multi_select: true }]);
    expect(many).toContain('data-testid="question-submit-0"');
    const batch = atComposer([
      { question: "Ship it?", multi_select: false },
      { question: "Where?", multi_select: false },
    ]);
    expect(batch).toContain('data-testid="question-submit-all"');
  });

  it("renders resolved single-select and multi-select cards safely when answeredQuestions is empty", () => {
    const html = renderToStaticMarkup(
      createElement(
        I18nProvider,
        null,
        createElement(PrecisionQuestionCard, {
          messageId: "msg-1",
          resolved: true,
          answeredQuestions: {},
          questions: [
            {
              question: "Single select question?",
              multi_select: false,
              options: [{ label: "Option A" }, { label: "Option B" }],
            },
            {
              question: "Multi select question?",
              multi_select: true,
              options: [{ label: "Tag 1" }, { label: "Tag 2" }],
            },
          ],
          onSubmitQuestions: () => {},
        }),
      ),
    );
    expect(html).toContain("Single select question?");
    expect(html).toContain("Multi select question?");
    expect(html).not.toContain('data-testid="question-submit-0"');
    expect(html).not.toContain('data-testid="question-submit-all"');
  });

  it("renders active submit button when unresolved and unanswered", () => {
    const html = renderToStaticMarkup(
      createElement(
        I18nProvider,
        null,
        createElement(PrecisionQuestionCard, {
          messageId: "msg-2",
          resolved: false,
          answeredQuestions: {},
          questions: [
            {
              question: "Active question?",
              multi_select: false,
              options: [{ label: "Yes" }, { label: "No" }],
            },
          ],
          onSubmitQuestions: () => {},
        }),
      ),
    );
    expect(html).toContain("Active question?");
    expect(html).toContain('data-testid="question-submit-0"');
    expect(html).not.toContain('data-testid="question-nudge-confirm"');
  });

  it("shows both Resend and Send Enter buttons when answered but still unresolved past stall threshold", () => {
    const html = renderToStaticMarkup(
      createElement(
        I18nProvider,
        null,
        createElement(PrecisionQuestionCard, {
          messageId: "msg-3",
          resolved: false,
          answeredQuestions: { "msg-3:0": "Yes" },
          questions: [
            {
              question: "Stuck question?",
              multi_select: false,
              options: [{ label: "Yes" }, { label: "No" }],
            },
          ],
          onSubmitQuestions: () => {},
          onNudgeConfirm: () => {},
          nudgeDelayMs: 0,
        }),
      ),
    );
    expect(html).toContain('data-testid="question-resend-answer"');
    expect(html).toContain('data-testid="question-nudge-confirm"');
  });

  it("shows recovery bar immediately on remount when answeredAt is already older than stall threshold", () => {
    const html = renderToStaticMarkup(
      createElement(
        I18nProvider,
        null,
        createElement(PrecisionQuestionCard, {
          messageId: "msg-3b",
          resolved: false,
          answeredQuestions: { "msg-3b:0": "Yes" },
          answeredAt: Date.now() - 30_000,
          questions: [
            {
              question: "Remounted stuck question?",
              multi_select: false,
              options: [{ label: "Yes" }, { label: "No" }],
            },
          ],
          onSubmitQuestions: () => {},
          onNudgeConfirm: () => {},
        }),
      ),
    );
    expect(html).toContain('data-testid="question-resend-answer"');
    expect(html).toContain('data-testid="question-nudge-confirm"');
  });

  it("keeps recovery bar hidden right after answering before stall threshold elapses", () => {
    const html = renderToStaticMarkup(
      createElement(
        I18nProvider,
        null,
        createElement(PrecisionQuestionCard, {
          messageId: "msg-3c",
          resolved: false,
          answeredQuestions: { "msg-3c:0": "Yes" },
          answeredAt: Date.now(),
          questions: [
            {
              question: "Just answered question?",
              multi_select: false,
              options: [{ label: "Yes" }, { label: "No" }],
            },
          ],
          onSubmitQuestions: () => {},
          onNudgeConfirm: () => {},
        }),
      ),
    );
    expect(html).not.toContain('data-testid="question-resend-answer"');
    expect(html).not.toContain('data-testid="question-nudge-confirm"');
  });

  it("hides recovery buttons once subsequent agent progress resolves the question", () => {
    const html = renderToStaticMarkup(
      createElement(
        I18nProvider,
        null,
        createElement(PrecisionQuestionCard, {
          messageId: "msg-4",
          resolved: true,
          answeredQuestions: { "msg-4:0": "Yes" },
          answeredAt: Date.now() - 30_000,
          questions: [
            {
              question: "Resolved question?",
              multi_select: false,
              options: [{ label: "Yes" }, { label: "No" }],
            },
          ],
          onSubmitQuestions: () => {},
          onNudgeConfirm: () => {},
          nudgeDelayMs: 0,
        }),
      ),
    );
    expect(html).not.toContain('data-testid="question-resend-answer"');
    expect(html).not.toContain('data-testid="question-nudge-confirm"');
  });

  it("surfaces deliveryError immediately in the recovery bar", () => {
    const html = renderToStaticMarkup(
      createElement(
        I18nProvider,
        null,
        createElement(PrecisionQuestionCard, {
          messageId: "msg-5",
          resolved: false,
          answeredQuestions: { "msg-5:0": "Yes" },
          answeredAt: Date.now(),
          deliveryError: "Terminal WebSocket closed",
          questions: [
            {
              question: "Failed delivery question?",
              multi_select: false,
              options: [{ label: "Yes" }, { label: "No" }],
            },
          ],
          onSubmitQuestions: () => {},
          onNudgeConfirm: () => {},
        }),
      ),
    );
    expect(html).toContain("Terminal WebSocket closed");
    expect(html).toContain('data-testid="question-resend-answer"');
    expect(html).toContain('data-testid="question-nudge-confirm"');
  });
});
