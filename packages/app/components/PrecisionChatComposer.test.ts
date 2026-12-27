import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import {
  PrecisionChatComposer,
  executeSerializedSwitch,
  isQueuedSwitchBlocked,
} from "./PrecisionChatComposer.web";

describe("PrecisionChatComposer queuedSwitch guard & serialization", () => {
  it("blocks queuedSwitch while status is asked, sendError is present, or thread is busy/disconnected/errored", () => {
    expect(
      isQueuedSwitchBlocked({
        busy: false,
        phase: "idle",
        structuredSessionStatus: "asked",
      }),
    ).toBe(true);

    expect(
      isQueuedSwitchBlocked({
        busy: false,
        phase: "idle",
        sendError: "Network timeout",
      }),
    ).toBe(true);

    expect(
      isQueuedSwitchBlocked({
        busy: false,
        phase: "waiting",
      }),
    ).toBe(true);

    expect(
      isQueuedSwitchBlocked({
        busy: false,
        phase: "idle",
        hasAsk: true,
      }),
    ).toBe(true);

    expect(
      isQueuedSwitchBlocked({
        busy: true,
        phase: "thinking",
      }),
    ).toBe(true);

    expect(
      isQueuedSwitchBlocked({
        busy: false,
        sending: true,
        phase: "idle",
      }),
    ).toBe(true);

    expect(
      isQueuedSwitchBlocked({
        busy: false,
        phase: "idle",
        structuredSessionStatus: "disconnected",
      }),
    ).toBe(true);

    expect(
      isQueuedSwitchBlocked({
        busy: false,
        phase: "idle",
        structuredSessionStatus: "error",
      }),
    ).toBe(true);

    // Safe when idle, not asked, no sendError, no active ask card
    expect(
      isQueuedSwitchBlocked({
        busy: false,
        sending: false,
        phase: "idle",
        sendError: null,
        structuredSessionStatus: "idle",
        hasAsk: false,
      }),
    ).toBe(false);

    expect(
      isQueuedSwitchBlocked({
        busy: false,
        phase: "idle",
      }),
    ).toBe(false);
  });

  it("serializes model switch BEFORE reasoning-effort switch so requests never race", async () => {
    const timeline: string[] = [];
    let resolveModel!: (ok: boolean) => void;
    let resolveEffort!: (ok: boolean) => void;

    const onSwitchModel = vi.fn(
      (modelId: string, command: string) =>
        new Promise<boolean>((resolve) => {
          timeline.push(`model:start:${modelId}:${command}`);
          resolveModel = (ok) => {
            timeline.push(`model:end:${modelId}`);
            resolve(ok);
          };
        }),
    );

    const onSwitchEffort = vi.fn(
      (effortId: string, command: string) =>
        new Promise<boolean>((resolve) => {
          timeline.push(`effort:start:${effortId}:${command}`);
          resolveEffort = (ok) => {
            timeline.push(`effort:end:${effortId}`);
            resolve(ok);
          };
        }),
    );

    const onSend = vi.fn();

    const runPromise = executeSerializedSwitch(
      {
        model: { id: "claude-sonnet-4-6", command: "/model claude-sonnet-4-6" },
        effort: { id: "high", command: "/effort high" },
      },
      { onSwitchModel, onSwitchEffort, onSend },
    );

    // Effort switch MUST NOT start while model switch is still awaiting
    expect(onSwitchModel).toHaveBeenCalledTimes(1);
    expect(onSwitchEffort).not.toHaveBeenCalled();
    expect(timeline).toEqual([
      "model:start:claude-sonnet-4-6:/model claude-sonnet-4-6",
    ]);

    resolveModel(true);
    // Wait a microtask tick for the awaited model switch to hand off to effort switch
    await Promise.resolve();
    await Promise.resolve();

    expect(onSwitchEffort).toHaveBeenCalledTimes(1);
    expect(onSwitchEffort).toHaveBeenCalledWith("high", "/effort high");
    expect(timeline).toEqual([
      "model:start:claude-sonnet-4-6:/model claude-sonnet-4-6",
      "model:end:claude-sonnet-4-6",
      "effort:start:high:/effort high",
    ]);

    resolveEffort(true);
    const result = await runPromise;

    expect(result).toEqual({
      modelAttempted: true,
      modelResult: true,
      effortAttempted: true,
      effortResult: true,
    });
    expect(timeline).toEqual([
      "model:start:claude-sonnet-4-6:/model claude-sonnet-4-6",
      "model:end:claude-sonnet-4-6",
      "effort:start:high:/effort high",
      "effort:end:high",
    ]);
    expect(onSend).not.toHaveBeenCalled();
  });

  it("aborts queued effort switch if model switch explicitly returns false", async () => {
    const onSwitchModel = vi.fn(async () => false);
    const onSwitchEffort = vi.fn(async () => true);
    const onSend = vi.fn();

    const result = await executeSerializedSwitch(
      {
        model: { id: "gpt-5", command: "/model gpt-5" },
        effort: { id: "max", command: "/effort max" },
      },
      { onSwitchModel, onSwitchEffort, onSend },
    );

    expect(onSwitchModel).toHaveBeenCalledTimes(1);
    expect(onSwitchEffort).not.toHaveBeenCalled();
    expect(result).toEqual({
      modelAttempted: true,
      modelResult: false,
      effortAttempted: false,
      effortResult: undefined,
    });
  });

  it("falls back sequentially to onSend when specialized switch callbacks are omitted", async () => {
    const order: string[] = [];
    const onSend = vi.fn(async (cmd: string) => {
      order.push(`start:${cmd}`);
      await Promise.resolve();
      order.push(`end:${cmd}`);
      return true;
    });

    const result = await executeSerializedSwitch(
      {
        model: { id: "m1", command: "/model m1" },
        effort: { id: "high", command: "/effort high" },
      },
      { onSend },
    );

    expect(result).toEqual({
      modelAttempted: true,
      modelResult: true,
      effortAttempted: true,
      effortResult: true,
    });
    expect(order).toEqual([
      "start:/model m1",
      "end:/model m1",
      "start:/effort high",
      "end:/effort high",
    ]);
  });

  it("renders PrecisionChatComposer cleanly with structuredSessionStatus and sendError", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(PrecisionChatComposer, {
          threadKey: "sess-1",
          machineId: "m-1",
          displayRef: "Agent",
          isZh: false,
          agentBrand: "claude",
          structuredSessionStatus: "asked",
          agentActivity: {
            busy: false,
            phase: "idle",
            sendError: "Send failed: offline",
            canRetrySend: true,
          },
          queuedPrompts: [],
          composerValue: "Hello",
          onComposerChange: () => {},
          onSend: () => {},
          onRetrySend: () => {},
          attachNotice: null,
          onAttachNoticeChange: () => {},
        }),
      ),
    );

    expect(html).toContain("Send failed: offline");
    expect(html).toContain('data-testid="coss-composer-retry-send"');
    expect(html).toContain('data-testid="coss-composer-send-btn"');
  });

  it("surfaces zero-friction Steer and Queue controls when busy on native-steerable structured sessions", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const zhHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(PrecisionChatComposer, {
          threadKey: "sess-agy",
          machineId: "m-1",
          displayRef: "Coordinator",
          isZh: true,
          agentBrand: "antigravity",
          agentActivity: {
            busy: true,
            phase: "thinking",
          },
          queuedPrompts: [],
          composerValue: "先帮我看下这个报错",
          onComposerChange: () => {},
          onSend: () => {},
          onSteerSend: () => {},
          attachNotice: null,
          onAttachNoticeChange: () => {},
        }),
      ),
    );
    expect(zhHtml).toContain('data-testid="coss-composer-steer-btn"');
    expect(zhHtml).toContain("插队发送");
    expect(zhHtml).toContain('data-testid="coss-composer-queue-btn"');
    expect(zhHtml).toContain("排队");
    expect(zhHtml).toContain('data-testid="coss-composer-steer-hint"');

    const enHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(PrecisionChatComposer, {
          threadKey: "sess-claude",
          machineId: "m-1",
          displayRef: "Claude",
          isZh: false,
          agentBrand: "claude",
          agentActivity: {
            busy: true,
            phase: "tooling",
          },
          queuedPrompts: [],
          composerValue: "Focus on auth first",
          onComposerChange: () => {},
          onSend: () => {},
          onSteerSend: () => {},
          attachNotice: null,
          onAttachNoticeChange: () => {},
        }),
      ),
    );
    expect(enHtml).toContain('data-testid="coss-composer-steer-btn"');
    expect(enHtml).toContain("Steer");
    expect(enHtml).toContain('data-testid="coss-composer-queue-btn"');
    expect(enHtml).toContain("Queue");

    // Non-steerable / omitted onSteerSend keeps standard send button
    const fallbackHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(PrecisionChatComposer, {
          threadKey: "sess-pty",
          machineId: "m-1",
          displayRef: "Terminal",
          isZh: false,
          agentBrand: "terminal",
          agentActivity: { busy: true, phase: "thinking" },
          queuedPrompts: [],
          composerValue: "Next",
          onComposerChange: () => {},
          onSend: () => {},
          attachNotice: null,
          onAttachNoticeChange: () => {},
        }),
      ),
    );
    expect(fallbackHtml).toContain('data-testid="coss-composer-send-btn"');
    expect(fallbackHtml).not.toContain('data-testid="coss-composer-steer-btn"');
  });
});
