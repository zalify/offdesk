import { describe, expect, it } from "vitest";

import {
  decideNativeTerminalResize,
  shouldAutoFitOnPointerEnter,
} from "./nativeTerminalFitDecision";

describe("decideNativeTerminalResize", () => {
  it("sends immediately on manual fit when phone shrank remote PTY even if container did not change", () => {
    const decision = decideNativeTerminalResize({
      target: { cols: 160, rows: 48 },
      remotePty: { cols: 42, rows: 34 },
      lastSent: { cols: 160, rows: 48 },
      canResizeTerminal: true,
      skipIfUnchanged: false,
      immediate: false,
    });
    expect(decision).toEqual({ send: true, immediate: true });
  });

  it("sends on tab-switch refit after remote PTY change invalidated lastSent", () => {
    const decision = decideNativeTerminalResize({
      target: { cols: 160, rows: 48 },
      remotePty: { cols: 42, rows: 34 },
      lastSent: null,
      canResizeTerminal: true,
      skipIfUnchanged: true,
      immediate: false,
    });
    expect(decision).toEqual({ send: true, immediate: false });
  });

  it("suppresses no-op resize when remote PTY already matches target (anti-SIGWINCH)", () => {
    const decision = decideNativeTerminalResize({
      target: { cols: 160, rows: 48 },
      remotePty: { cols: 160, rows: 48 },
      lastSent: null,
      canResizeTerminal: true,
      skipIfUnchanged: false,
      immediate: true,
    });
    expect(decision).toEqual({ send: false, syncLastSentToTarget: true });
  });

  it("suppresses duplicate in-flight resize when skipIfUnchanged and lastSent matches", () => {
    const decision = decideNativeTerminalResize({
      target: { cols: 160, rows: 48 },
      remotePty: { cols: 42, rows: 34 },
      lastSent: { cols: 160, rows: 48 },
      canResizeTerminal: true,
      skipIfUnchanged: true,
      immediate: false,
    });
    expect(decision).toEqual({ send: false, syncLastSentToTarget: false });
  });

  it("never sends when viewer cannot resize terminal", () => {
    const decision = decideNativeTerminalResize({
      target: { cols: 160, rows: 48 },
      remotePty: { cols: 42, rows: 34 },
      lastSent: null,
      canResizeTerminal: false,
      skipIfUnchanged: false,
      immediate: true,
    });
    expect(decision).toEqual({ send: false, syncLastSentToTarget: false });
  });
});

describe("shouldAutoFitOnPointerEnter", () => {
  const base = {
    pointerType: "mouse",
    isVisible: true,
    canResizeTerminal: true,
    socketOpen: true,
    hasInitialFrame: true,
    target: { cols: 105, rows: 25 },
    remotePty: { cols: 60, rows: 12 },
    nowMs: 5000,
    lastAttempt: null,
  };

  it("triggers when mouse enters a visible controllable pane with mismatched remote PTY size", () => {
    expect(shouldAutoFitOnPointerEnter(base)).toBe(true);
  });

  it("does nothing when remote PTY already matches container size", () => {
    expect(
      shouldAutoFitOnPointerEnter({
        ...base,
        remotePty: { cols: 105, rows: 25 },
      }),
    ).toBe(false);
  });

  it("ignores touch, hidden panes, non-controllers, closed sockets, and pre-snapshot panes", () => {
    expect(shouldAutoFitOnPointerEnter({ ...base, pointerType: "touch" })).toBe(false);
    expect(shouldAutoFitOnPointerEnter({ ...base, isVisible: false })).toBe(false);
    expect(shouldAutoFitOnPointerEnter({ ...base, canResizeTerminal: false })).toBe(false);
    expect(shouldAutoFitOnPointerEnter({ ...base, socketOpen: false })).toBe(false);
    expect(shouldAutoFitOnPointerEnter({ ...base, hasInitialFrame: false })).toBe(false);
  });

  it("throttles repeated hovers for the same target within cooldown and retries after cooldown", () => {
    expect(
      shouldAutoFitOnPointerEnter({
        ...base,
        nowMs: 5500,
        lastAttempt: { cols: 105, rows: 25, atMs: 5000 },
      }),
    ).toBe(false);
    expect(
      shouldAutoFitOnPointerEnter({
        ...base,
        nowMs: 6100,
        lastAttempt: { cols: 105, rows: 25, atMs: 5000 },
      }),
    ).toBe(true);
  });
});
