import type { TerminalPlanStep, TerminalTranscriptMessage } from "./terminalTranscriptApi";

/** The latest `update_steps` / `TodoWrite` plan: shown in the title and the 摘要 tab, not in the chat. */
export function extractLatestPlanSteps(
  messages: readonly TerminalTranscriptMessage[],
): readonly TerminalPlanStep[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    const plan = messages[i]?.plan;
    if (plan && plan.length > 0) {
      return plan;
    }
  }
  return [];
}
