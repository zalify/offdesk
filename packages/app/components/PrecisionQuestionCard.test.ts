import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../lib/i18n";
import { PrecisionQuestionCard } from "./PrecisionQuestionCard.web";

describe("PrecisionQuestionCard", () => {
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

  it("shows fallback Send Enter button when answered but still unresolved past stall threshold", () => {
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
    expect(html).toContain('data-testid="question-nudge-confirm"');
  });

  it("hides fallback Send Enter button once subsequent agent progress resolves the question", () => {
    const html = renderToStaticMarkup(
      createElement(
        I18nProvider,
        null,
        createElement(PrecisionQuestionCard, {
          messageId: "msg-4",
          resolved: true,
          answeredQuestions: { "msg-4:0": "Yes" },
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
    expect(html).not.toContain('data-testid="question-nudge-confirm"');
  });
});
