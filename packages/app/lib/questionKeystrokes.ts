import type { AgentKeyPayload } from "./promptQueueApi";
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

/**
 * Converts a `KeystrokeStep[]` sequence into structured `AgentKeyPayload[]` for
 * `POST /api/terminals/{id}/keys` (`HubToMachine::SendAgentKeys` -> `tmux send-keys`).
 * Returns `null` if any step cannot be represented as an allowed `AgentKey`.
 */
export function keystrokeStepsToAgentKeys(
  steps: readonly KeystrokeStep[],
): AgentKeyPayload[] | null {
  if (steps.length === 0) return [];
  const keys: AgentKeyPayload[] = [];
  let totalPauseMs = 0;

  for (let idx = 0; idx < steps.length; idx++) {
    const step = steps[idx];
    if (!step) continue;
    let mapped: AgentKeyPayload | null = null;
    switch (step.data) {
      case "\x1b[A":
        mapped = { key: "up" };
        break;
      case "\x1b[B":
        mapped = { key: "down" };
        break;
      case "\x1b[C":
        mapped = { key: "right" };
        break;
      case "\x1b[D":
        mapped = { key: "left" };
        break;
      case " ":
        mapped = { key: "space" };
        break;
      case "\r":
      case "\n":
        mapped = { key: "enter" };
        break;
      case "\x1b":
        mapped = { key: "escape" };
        break;
      default:
        return null;
    }
    keys.push(mapped);
    const isLast = idx === steps.length - 1;
    if (!isLast && step.delayAfterMs >= 10) {
      const clamped = Math.min(2000, Math.round(step.delayAfterMs));
      totalPauseMs += clamped;
      if (totalPauseMs > 10_000) return null;
      keys.push({ key: "pause_ms", value: clamped });
    }
  }

  if (keys.length === 0 || keys.length > 64) return null;
  return keys;
}

export interface KeystrokeSocketLike {
  binaryType: string;
  readonly bufferedAmount: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onopen: ((event: any) => void) | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onmessage: ((event: any) => void) | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onerror: ((event: any) => void) | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onclose: ((event: any) => void) | null;
  send(data: string): void;
  close(): void;
}

export interface DeliverTerminalKeystrokesOptions {
  steps: readonly KeystrokeStep[];
  openSocket: () => KeystrokeSocketLike;
  /** Optional hook called before each attempt (e.g. to claim Hub control lease). */
  prepareControl?: () => Promise<unknown>;
  /** Total attempts before failing (defaults to 2: initial try + 1 automatic retry). */
  maxAttempts?: number;
  /** Backoff delay between failed attempts in ms (defaults to 450). */
  retryDelayMs?: number;
  /** Quiet window after initial PTY output burst before sending keys (defaults to 320). */
  quietAfterOutputMs?: number;
  /** Max wait after the first PTY output frame so a live spinner cannot block forever (defaults to 1200). */
  maxSettleAfterFirstOutputMs?: number;
  /** Fallback delay after ws.onopen if the terminal emits no output frame (defaults to 1600). */
  silentFallbackMs?: number;
  /** How long ws.bufferedAmount must remain 0 after the final keystroke before closing (defaults to 350). */
  drainQuietMs?: number;
}

function deliverKeystrokesOnce(
  options: Required<
    Pick<
      DeliverTerminalKeystrokesOptions,
      | "steps"
      | "openSocket"
      | "quietAfterOutputMs"
      | "maxSettleAfterFirstOutputMs"
      | "silentFallbackMs"
      | "drainQuietMs"
    >
  >,
): Promise<void> {
  const {
    steps,
    openSocket,
    quietAfterOutputMs,
    maxSettleAfterFirstOutputMs,
    silentFallbackMs,
    drainQuietMs,
  } = options;

  const totalDelayMs = steps.reduce((acc, s) => acc + s.delayAfterMs, 0);
  const lastDelayMs = steps[steps.length - 1]?.delayAfterMs ?? 300;
  const postSendFlushMs = Math.max(700, lastDelayMs + 350);

  return new Promise<void>((resolve, reject) => {
    const ws = openSocket();
    ws.binaryType = "arraybuffer";

    let started = false;
    let done = false;
    let drainedAt: number | null = null;
    let drainInterval: ReturnType<typeof setInterval> | undefined;
    let quietTimer: ReturnType<typeof setTimeout> | undefined;
    let firstFrameCapTimer: ReturnType<typeof setTimeout> | undefined;
    let silentFallbackTimer: ReturnType<typeof setTimeout> | undefined;
    const timers: Array<ReturnType<typeof setTimeout>> = [];

    const clearSettleTimers = () => {
      if (quietTimer !== undefined) {
        clearTimeout(quietTimer);
        quietTimer = undefined;
      }
      if (firstFrameCapTimer !== undefined) {
        clearTimeout(firstFrameCapTimer);
        firstFrameCapTimer = undefined;
      }
      if (silentFallbackTimer !== undefined) {
        clearTimeout(silentFallbackTimer);
        silentFallbackTimer = undefined;
      }
    };

    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(hardTimer);
      clearSettleTimers();
      if (drainInterval !== undefined) clearInterval(drainInterval);
      for (const t of timers) clearTimeout(t);
      ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
      try {
        ws.close();
      } catch {
        // Ignore close errors.
      }
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    };

    const runSequence = () => {
      if (started || done) return;
      started = true;
      clearSettleTimers();

      let offsetMs = 0;
      for (const step of steps) {
        const sendStep = () => {
          if (done) return;
          try {
            ws.send(JSON.stringify({ type: "command_input", data: step.data }));
          } catch (err) {
            finish(
              err instanceof Error
                ? err
                : new Error("Failed to send terminal keystroke"),
            );
          }
        };
        if (offsetMs === 0) {
          sendStep();
          if (done) return;
        } else {
          timers.push(setTimeout(sendStep, offsetMs));
        }
        offsetMs += step.delayAfterMs;
      }

      // Wait generously after the final keystroke and until SecureSocket / WS
      // buffer stays drained so the last Enter over mobile 5G / Cloud Relay
      // is never truncated by an early ws.close().
      timers.push(
        setTimeout(() => {
          if (done) return;
          drainInterval = setInterval(() => {
            if (done) return;
            if (ws.bufferedAmount !== 0) {
              drainedAt = null;
              return;
            }
            drainedAt ??= Date.now();
            if (Date.now() - drainedAt >= drainQuietMs) {
              finish();
            }
          }, 25);
        }, Math.max(0, offsetMs - lastDelayMs + postSendFlushMs)),
      );
    };

    const hardTimer = setTimeout(
      () => finish(new Error("Terminal keystroke delivery timed out")),
      Math.max(12_000, totalDelayMs + postSendFlushMs + 6000),
    );

    ws.onerror = () =>
      finish(new Error("Terminal WebSocket error during keystroke delivery"));
    ws.onclose = () =>
      finish(
        new Error(
          "Terminal WebSocket closed before keystroke delivery finished",
        ),
      );

    ws.onmessage = (event) => {
      if (done) return;
      if (typeof event.data === "string") {
        try {
          const parsed = JSON.parse(event.data) as {
            type?: string;
            message?: string;
          };
          if (parsed?.type === "error") {
            finish(
              new Error(
                parsed.message || "Terminal rejected keystroke command_input",
              ),
            );
          }
        } catch {
          // Ignore non-JSON control messages.
        }
        return;
      }

      if (started) return;

      // Binary PTY output confirms the Node attached the PTY writer. Wait for
      // tmux attach-session's initial screen redraw / DA query burst to settle
      // (quietAfterOutputMs) before injecting keystrokes so they are not
      // swallowed during client attach initialization.
      if (silentFallbackTimer !== undefined) {
        clearTimeout(silentFallbackTimer);
        silentFallbackTimer = undefined;
      }
      if (quietTimer !== undefined) {
        clearTimeout(quietTimer);
      }
      quietTimer = setTimeout(runSequence, quietAfterOutputMs);
      if (firstFrameCapTimer === undefined) {
        firstFrameCapTimer = setTimeout(
          runSequence,
          maxSettleAfterFirstOutputMs,
        );
      }
    };

    ws.onopen = () => {
      if (started || done) return;
      // Fallback if the terminal is silent and emits no initial binary frame.
      silentFallbackTimer = setTimeout(runSequence, silentFallbackMs);
    };
  });
}

/**
 * Reliably delivers a sequence of TUI keystrokes over a short-lived terminal
 * WebSocket:
 * - Waits for `tmux attach-session`'s initial binary redraw burst to go quiet
 *   before injecting keys (prevents swallowed Enter during client attach).
 * - Sends `command_input` frames and rejects on WS error, premature close,
 *   Hub `{ type: "error" }` frame, or timeout.
 * - Retries automatically on transient Relay/bridge disconnects.
 */
export async function deliverTerminalKeystrokes(
  options: DeliverTerminalKeystrokesOptions,
): Promise<void> {
  const {
    steps,
    openSocket,
    prepareControl,
    maxAttempts = 2,
    retryDelayMs = 450,
    quietAfterOutputMs = 320,
    maxSettleAfterFirstOutputMs = 1200,
    silentFallbackMs = 1600,
    drainQuietMs = 350,
  } = options;

  if (steps.length === 0) return;

  const attempts = Math.max(1, maxAttempts);
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      await prepareControl?.().catch(() => undefined);
      await deliverKeystrokesOnce({
        steps,
        openSocket,
        quietAfterOutputMs,
        maxSettleAfterFirstOutputMs,
        silentFallbackMs,
        drainQuietMs,
      });
      return;
    } catch (err) {
      lastError =
        err instanceof Error
          ? err
          : new Error(String(err || "Terminal keystroke delivery failed"));
      if (attempt < attempts) {
        await new Promise<void>((resolve) => setTimeout(resolve, retryDelayMs));
      }
    }
  }

  throw lastError ?? new Error("Terminal keystroke delivery failed");
}
