import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildQuestionKeystrokes,
  deliverTerminalKeystrokes,
  keystrokeStepsToAgentKeys,
  type KeystrokeSocketLike,
} from "./questionKeystrokes";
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

class FakeKeystrokeSocket implements KeystrokeSocketLike {
  binaryType = "";
  bufferedAmount = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  sent: string[] = [];
  closed = false;

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.closed = true;
  }

  emitOpen() {
    this.onopen?.({});
  }

  emitBinary() {
    this.onmessage?.({ data: new ArrayBuffer(8) });
  }

  emitJson(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  emitClose() {
    this.onclose?.({});
  }
}

describe("deliverTerminalKeystrokes", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits for initial tmux attach binary burst to go quiet before sending command_input", async () => {
    vi.useFakeTimers();
    const socket = new FakeKeystrokeSocket();

    const promise = deliverTerminalKeystrokes({
      steps: [{ data: "\r", delayAfterMs: 480 }],
      openSocket: () => socket,
      quietAfterOutputMs: 320,
      maxSettleAfterFirstOutputMs: 1200,
      drainQuietMs: 200,
    });

    await Promise.resolve();
    socket.emitOpen();
    socket.emitBinary();
    await vi.advanceTimersByTimeAsync(200);
    // Another redraw frame resets the quiet timer so attach-init burst is not interrupted.
    socket.emitBinary();
    await vi.advanceTimersByTimeAsync(200);
    expect(socket.sent).toEqual([]);

    // Once quiet window passes after the last initial binary frame, keystroke is sent.
    await vi.advanceTimersByTimeAsync(150);
    expect(socket.sent).toEqual([
      JSON.stringify({ type: "command_input", data: "\r" }),
    ]);

    await vi.advanceTimersByTimeAsync(1200);
    await promise;
    expect(socket.closed).toBe(true);
  });

  it("retries automatically with fresh control lease if the first socket drops prematurely", async () => {
    vi.useFakeTimers();
    const sockets: FakeKeystrokeSocket[] = [];
    const prepareControl = vi.fn(async () => {});

    const promise = deliverTerminalKeystrokes({
      steps: [{ data: "\r", delayAfterMs: 480 }],
      prepareControl,
      openSocket: () => {
        const ws = new FakeKeystrokeSocket();
        sockets.push(ws);
        return ws;
      },
      maxAttempts: 2,
      retryDelayMs: 300,
      quietAfterOutputMs: 100,
      drainQuietMs: 100,
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(sockets).toHaveLength(1);
    sockets[0]!.emitOpen();
    // Cloud Relay / bridge disconnects before keystrokes could be delivered.
    sockets[0]!.emitClose();

    await vi.advanceTimersByTimeAsync(350);
    expect(sockets).toHaveLength(2);
    expect(prepareControl).toHaveBeenCalledTimes(2);

    sockets[1]!.emitOpen();
    sockets[1]!.emitBinary();
    await vi.advanceTimersByTimeAsync(1500);
    await promise;

    expect(sockets[0]!.sent).toEqual([]);
    expect(sockets[1]!.sent).toEqual([
      JSON.stringify({ type: "command_input", data: "\r" }),
    ]);
  });

  it("rejects when Hub returns an error frame and all attempts fail", async () => {
    vi.useFakeTimers();
    const sockets: FakeKeystrokeSocket[] = [];

    const promise = deliverTerminalKeystrokes({
      steps: [{ data: "\r", delayAfterMs: 300 }],
      openSocket: () => {
        const ws = new FakeKeystrokeSocket();
        sockets.push(ws);
        return ws;
      },
      maxAttempts: 2,
      retryDelayMs: 200,
    });
    const rejection = expect(promise).rejects.toThrow(/Not controller/);

    await Promise.resolve();
    sockets[0]!.emitJson({ type: "error", message: "Not controller" });

    await vi.advanceTimersByTimeAsync(250);
    expect(sockets).toHaveLength(2);
    sockets[1]!.emitJson({ type: "error", message: "Not controller" });

    await rejection;
  });

  it("waits for bufferedAmount to drain before closing socket", async () => {
    vi.useFakeTimers();
    const socket = new FakeKeystrokeSocket();
    socket.bufferedAmount = 64;

    let resolved = false;
    const promise = deliverTerminalKeystrokes({
      steps: [{ data: "\r", delayAfterMs: 300 }],
      openSocket: () => socket,
      quietAfterOutputMs: 50,
      drainQuietMs: 100,
    }).then(() => {
      resolved = true;
    });

    await Promise.resolve();
    socket.emitOpen();
    socket.emitBinary();
    await vi.advanceTimersByTimeAsync(1500);
    expect(socket.sent).toHaveLength(1);
    expect(resolved).toBe(false);
    expect(socket.closed).toBe(false);

    socket.bufferedAmount = 0;
    await vi.advanceTimersByTimeAsync(200);
    await promise;
    expect(resolved).toBe(true);
    expect(socket.closed).toBe(true);
  });
});

describe("keystrokeStepsToAgentKeys", () => {
  it("maps arrow/space/enter steps and inter-step delays to AgentKey payloads", () => {
    const keys = keystrokeStepsToAgentKeys([
      { data: "\x1b[B", delayAfterMs: 70 },
      { data: " ", delayAfterMs: 90 },
      { data: "\r", delayAfterMs: 480 },
    ]);
    expect(keys).toEqual([
      { key: "down" },
      { key: "pause_ms", value: 70 },
      { key: "space" },
      { key: "pause_ms", value: 90 },
      { key: "enter" },
    ]);
  });

  it("returns null for unrepresentable raw bytes", () => {
    expect(
      keystrokeStepsToAgentKeys([{ data: "\x07", delayAfterMs: 50 }]),
    ).toBeNull();
  });
});
