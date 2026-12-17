import type { TerminalTranscriptQuestion } from "./terminalTranscriptApi";

export interface QuestionAnswerSelection {
  /** 0-based indices of selected options within `question.options`. */
  selectedIndices: number[];
  /** Human-readable answer text (used for UI state and non-PTY fallback). */
  label: string;
}

export interface KeystrokeStep {
  data: string;
  /** Delay in ms to wait AFTER sending `data` before sending the next step. */
  delayAfterMs: number;
}

export interface BuildQuestionKeystrokesOptions {
  /** Agent engine kind (e.g. `"claude"`, `"agy"`, `"codex"`). */
  agentKind?: string | null;
}

const ARROW_DOWN = "\x1b[B";
const ARROW_RIGHT = "\x1b[C";
const ENTER = "\r";
const SPACE = " ";

const MOVE_DELAY_MS = 70;
const TOGGLE_DELAY_MS = 90;
// Generous spacing between question transitions so mobile 5G / Cloud Relay
// network jitter cannot coalesce two Enter frames into the same TUI render
// tick (which can swallow the final "Submit All" Enter in agy/claude).
const ADVANCE_DELAY_MS = 480;
const FINAL_SUBMIT_DELAY_MS = 520;

/**
 * Builds the exact PTY keystroke sequence to answer Claude Code's interactive
 * `AskUserQuestion` TUI (both single-select and multi-select, single-question
 * and multi-question batches):
 *
 * - Single-select: `idx` × Down Arrow + Enter (selects option and advances).
 * - Multi-select: walk Down Arrow to each selected index + Space to toggle;
 *   if part of a multi-question batch, Right Arrow advances to the next tab
 *   (or the Review/Submit tab); if standalone, walk Down past "Type something."
 *   to "Submit" and press Enter.
 * - Multi-question batch (`questions.length > 1`): sends a final Enter on the
 *   "Ready to submit your answers? → 1. Submit answers" confirmation screen.
 */
export function buildQuestionKeystrokes(
  questions: readonly TerminalTranscriptQuestion[],
  selections: readonly QuestionAnswerSelection[],
  options?: BuildQuestionKeystrokesOptions,
): KeystrokeStep[] {
  const steps: KeystrokeStep[] = [];
  const total = questions.length;
  if (total === 0) return steps;

  const normalizedAgent = (options?.agentKind ?? "").trim().toLowerCase();
  const isAgy =
    normalizedAgent === "agy" ||
    normalizedAgent === "antigravity" ||
    normalizedAgent.includes("antigravity");

  for (let qIdx = 0; qIdx < total; qIdx++) {
    const q = questions[qIdx];
    const sel = selections[qIdx];
    if (!q || !sel) continue;

    const optionCount = q.options.length;
    const validIndices = Array.from(
      new Set(
        sel.selectedIndices.filter(
          (i) => Number.isInteger(i) && i >= 0 && i < optionCount,
        ),
      ),
    ).sort((a, b) => a - b);

    if (q.multi_select) {
      let cursor = 0;
      for (const idx of validIndices) {
        const downs = idx - cursor;
        for (let d = 0; d < downs; d++) {
          steps.push({ data: ARROW_DOWN, delayAfterMs: MOVE_DELAY_MS });
        }
        steps.push({ data: SPACE, delayAfterMs: TOGGLE_DELAY_MS });
        cursor = idx;
      }

      if (isAgy) {
        // Antigravity CLI (`agy`) multi-select confirms checked items and advances on Enter
        // (Right Arrow skips the current question as "User Skipped").
        steps.push({ data: ENTER, delayAfterMs: ADVANCE_DELAY_MS });
      } else if (total > 1) {
        // Claude Code multi-question TUI has a tab bar (`← ☐ Q1 ☐ Q2 ... ✔ Submit →`);
        // Right Arrow advances cleanly to the next tab without depending on
        // footer row counts below the checkboxes.
        steps.push({ data: ARROW_RIGHT, delayAfterMs: ADVANCE_DELAY_MS });
      } else {
        // Standalone Claude Code multi-select: row `optionCount` is "Type something.",
        // row `optionCount + 1` is "Submit".
        const downsToSubmit = Math.max(0, optionCount + 1 - cursor);
        for (let d = 0; d < downsToSubmit; d++) {
          steps.push({ data: ARROW_DOWN, delayAfterMs: MOVE_DELAY_MS });
        }
        steps.push({ data: ENTER, delayAfterMs: ADVANCE_DELAY_MS });
      }
    } else {
      const targetIdx = validIndices[0] ?? 0;
      for (let d = 0; d < targetIdx; d++) {
        steps.push({ data: ARROW_DOWN, delayAfterMs: MOVE_DELAY_MS });
      }
      steps.push({ data: ENTER, delayAfterMs: ADVANCE_DELAY_MS });
    }
  }

  // Claude Code shows a final "Ready to submit your answers? → 1. Submit answers"
  // confirmation screen whenever a question batch has more than 1 question.
  // Antigravity CLI (`agy`) submits immediately on the final question's Enter.
  if (total > 1 && !isAgy) {
    steps.push({ data: ENTER, delayAfterMs: FINAL_SUBMIT_DELAY_MS });
  }

  return steps;
}
