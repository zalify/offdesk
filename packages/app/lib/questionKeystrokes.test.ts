import { describe, expect, it } from "vitest";
import { buildQuestionKeystrokes } from "./questionKeystrokes";
import type { TerminalTranscriptQuestion } from "./terminalTranscriptApi";

describe("buildQuestionKeystrokes", () => {
  it("selects option 0 on a single-question single-select with a single Enter", () => {
    const questions: TerminalTranscriptQuestion[] = [
      {
        question: "Continue?",
        options: [{ label: "Yes" }, { label: "No" }],
      },
    ];
    const steps = buildQuestionKeystrokes(questions, [
      { selectedIndices: [0], label: "Yes" },
    ]);
    expect(steps.map((s) => s.data)).toEqual(["\r"]);
  });

  it("navigates down to non-first option on single-select before pressing Enter", () => {
    const questions: TerminalTranscriptQuestion[] = [
      {
        question: "Pick one",
        options: [{ label: "A" }, { label: "B" }, { label: "C" }],
      },
    ];
    const steps = buildQuestionKeystrokes(questions, [
      { selectedIndices: [2], label: "C" },
    ]);
    expect(steps.map((s) => s.data)).toEqual(["\x1b[B", "\x1b[B", "\r"]);
  });

  it("handles standalone multi-select by toggling checkboxes then walking down to Submit", () => {
    const questions: TerminalTranscriptQuestion[] = [
      {
        question: "Pick features",
        multi_select: true,
        options: [{ label: "A" }, { label: "B" }, { label: "C" }],
      },
    ];
    // Select indices 0 and 2 out of 3 options (0..2); "Type something." is 3, "Submit" is 4.
    const steps = buildQuestionKeystrokes(questions, [
      { selectedIndices: [2, 0], label: "A, C" },
    ]);
    expect(steps.map((s) => s.data)).toEqual([
      " ", // toggle 0
      "\x1b[B", // -> 1
      "\x1b[B", // -> 2
      " ", // toggle 2
      "\x1b[B", // -> 3 (Type something)
      "\x1b[B", // -> 4 (Submit)
      "\r", // confirm Submit
    ]);
  });

  it("handles a 4-question batch (single + multi + single + single) and sends final Submit answers Enter", () => {
    const questions: TerminalTranscriptQuestion[] = [
      {
        question: "Q1 audience",
        options: [{ label: "Team" }, { label: "Agency" }],
      },
      {
        question: "Q2 roadmap",
        multi_select: true,
        options: [
          { label: "Creative" },
          { label: "Auto" },
          { label: "TikTok" },
          { label: "Multi-brand" },
        ],
      },
      {
        question: "Q3 autonomy",
        options: [{ label: "Tiered" }, { label: "Full" }],
      },
      {
        question: "Q4 pixel",
        options: [{ label: "Lite" }, { label: "Full" }],
      },
    ];

    const steps = buildQuestionKeystrokes(questions, [
      { selectedIndices: [0], label: "Team" },
      { selectedIndices: [0, 1, 2, 3], label: "Creative, Auto, TikTok, Multi-brand" },
      { selectedIndices: [0], label: "Tiered" },
      { selectedIndices: [1], label: "Full" },
    ]);

    expect(steps.map((s) => s.data)).toEqual([
      // Q1: idx 0 + Enter
      "\r",
      // Q2 (multi): toggle 0, down+toggle 1, down+toggle 2, down+toggle 3, Right Arrow to Q3
      " ",
      "\x1b[B",
      " ",
      "\x1b[B",
      " ",
      "\x1b[B",
      " ",
      "\x1b[C",
      // Q3: idx 0 + Enter
      "\r",
      // Q4: idx 1 (Down + Enter) -> lands on Submit tab
      "\x1b[B",
      "\r",
      // Final "1. Submit answers" confirmation Enter
      "\r",
    ]);
  });

  it("handles Antigravity CLI (agy) multi-question batches using Enter for multi-select and no extra final Submit Enter", () => {
    const questions: TerminalTranscriptQuestion[] = [
      {
        question: "Q1",
        options: [{ label: "Both" }, { label: "Desktop" }, { label: "Mobile" }],
      },
      {
        question: "Q2",
        multi_select: true,
        options: [
          { label: "Time" },
          { label: "Questions" },
          { label: "Cloud" },
          { label: "Pixel" },
        ],
      },
      {
        question: "Q3",
        options: [{ label: "OTA" }, { label: "Local" }],
      },
    ];

    const steps = buildQuestionKeystrokes(
      questions,
      [
        { selectedIndices: [0], label: "Both" },
        { selectedIndices: [0, 1], label: "Time, Questions" },
        { selectedIndices: [0], label: "OTA" },
      ],
      { agentKind: "agy" },
    );

    expect(steps.map((s) => s.data)).toEqual([
      // Q1: idx 0 + Enter
      "\r",
      // Q2 (multi on agy): toggle 0, down+toggle 1, Enter to confirm & advance
      " ",
      "\x1b[B",
      " ",
      "\r",
      // Q3: idx 0 + Enter (submits immediately, no extra Enter)
      "\r",
    ]);
    // Every question-transition Enter must wait >= 400ms so 5G/Relay jitter
    // does not coalesce consecutive Enters in Ink TUI prompts.
    const enterSteps = steps.filter((s) => s.data === "\r");
    expect(enterSteps.every((s) => s.delayAfterMs >= 400)).toBe(true);
  });
});
