import { describe, expect, it } from "vitest";

import { decideNativeTerminalResize } from "./nativeTerminalFitDecision";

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
