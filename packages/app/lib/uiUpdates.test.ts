import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerReloadBlocker, resetReloadGuardForTests } from "./reloadGuard";
import {
  subscribeWorkspaceDismiss,
  subscribeWorkspaceMessages,
  type WorkspaceMessage,
} from "./workspaceToast";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  relaunch: vi.fn(),
  tauri: true,
  mobile: false,
  eventHandler: null as ((event: { payload: unknown }) => void) | null,
}));

vi.mock("./platform", () => ({
  isTauri: () => mocks.tauri,
  isTauriMobile: () => mocks.mobile,
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: mocks.listen.mockImplementation(
    async (_event: string, cb: (event: { payload: unknown }) => void) => {
      mocks.eventHandler = cb;
      return () => {
        if (mocks.eventHandler === cb) mocks.eventHandler = null;
      };
    },
  ),
}));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: mocks.relaunch }));

import * as ui from "./uiUpdates";

const baseStatus = (overrides: Record<string, unknown> = {}): ui.UiStatus => ({
  enabled: true,
  checking: false,
  currentVersion: "rc-2",
  pendingVersion: null,
  bridgeVersion: 1,
  channel: "rc",
  error: null,
  phase: "idle",
  targetVersion: null,
  downloadedBytes: 0,
  totalBytes: null,
  canApplyInPlace: true,
  ...(overrides as Partial<ui.UiStatus>),
});

describe("uiUpdates", () => {
  beforeEach(() => {
    mocks.invoke.mockReset();
    mocks.listen.mockClear();
    mocks.relaunch.mockReset();
    mocks.tauri = true;
    mocks.mobile = false;
    mocks.eventHandler = null;
    ui.resetUiUpdatesForTests();
    resetReloadGuardForTests();
    vi.stubGlobal("window", {});
  });

  afterEach(() => {
    ui.resetUiUpdatesForTests();
    resetReloadGuardForTests();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("old shells do not break when the UI update bridge is absent", async () => {
    mocks.invoke.mockRejectedValue(new Error("Unknown command"));
    await ui.acknowledgeUiReady();
    expect(ui.getUiUpdateState().status).toBeNull();
  });

  it("acknowledges the actual rendered version and reports ready status", async () => {
    vi.stubGlobal("window", { __OFFDESK_UI_VERSION__: "rc-2" });
    mocks.invoke.mockResolvedValue(baseStatus({ pendingVersion: "rc-3", phase: "ready" }));
    await ui.acknowledgeUiReady();
    await ui.checkUiUpdate();
    expect(mocks.invoke).toHaveBeenCalledWith("ui_ready", { version: "rc-2" });
    expect(ui.getUiUpdateState().message).toContain("ready to reload");
    expect(mocks.invoke.mock.calls.map((c) => c[0])).not.toContain("ui_recover");
  });

  it("reports download failures without losing current interface state", async () => {
    mocks.invoke.mockResolvedValue(baseStatus({ currentVersion: "rc-1" }));
    await ui.refreshUiStatus();
    mocks.invoke.mockRejectedValue(new Error("offline"));
    await ui.checkUiUpdate();
    expect(ui.getUiUpdateState().status?.currentVersion).toBe("rc-1");
    expect(ui.getUiUpdateState().busy).toBe(false);
    expect(ui.getUiUpdateState().message).toContain("offline");
  });

  it("does not call native code in browsers", async () => {
    mocks.tauri = false;
    await ui.acknowledgeUiReady();
    await ui.checkUiUpdate();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("formats MB, KB, and unknown-total download progress accurately", () => {
    const mbStatus = baseStatus({
      phase: "downloading",
      downloadedBytes: Math.round(1.2 * 1024 * 1024),
      totalBytes: Math.round(2.8 * 1024 * 1024),
    });
    expect(ui.getUiDownloadPercent(mbStatus)).toBe(43);
    expect(ui.formatUiProgress(mbStatus)).toBe("Updating UI 43% (1.2 / 2.8 MB)…");

    const kbStatus = baseStatus({
      phase: "downloading",
      downloadedBytes: 256 * 1024,
      totalBytes: 512 * 1024,
    });
    expect(ui.formatUiProgress(kbStatus)).toBe("Updating UI 50% (256 / 512 KB)…");

    const unknownStatus = baseStatus({
      phase: "downloading",
      downloadedBytes: 0,
      totalBytes: null,
    });
    expect(ui.getUiDownloadPercent(unknownStatus)).toBeNull();
    expect(ui.formatUiProgress(unknownStatus)).toBe("Updating UI…");
  });

  it("streams live progress events, runs 3s countdown, and invokes ui_apply", async () => {
    vi.useFakeTimers();
    mocks.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "ui_status") return baseStatus();
      if (cmd === "ui_apply") return true;
      return null;
    });

    const notices: WorkspaceMessage[] = [];
    const unsubMsg = subscribeWorkspaceMessages((msg) => notices.push(msg));

    const stop = ui.startUiUpdateLifecycle();
    await vi.advanceTimersByTimeAsync(0);

    expect(mocks.eventHandler).not.toBeNull();

    // 1. Downloading progress event
    mocks.eventHandler!({
      payload: baseStatus({
        phase: "downloading",
        targetVersion: "rc-3",
        downloadedBytes: Math.round(1.2 * 1024 * 1024),
        totalBytes: Math.round(2.8 * 1024 * 1024),
      }),
    });
    expect(notices.at(-1)?.text).toBe("Updating UI 43% (1.2 / 2.8 MB)…");
    expect(notices.at(-1)?.timeoutMs).toBe(0);

    // 2. Verifying phase
    mocks.eventHandler!({
      payload: baseStatus({ phase: "verifying", targetVersion: "rc-3" }),
    });
    expect(notices.at(-1)?.text).toBe("Verifying UI update…");

    // 3. Ready -> starts 3s cancellable countdown
    mocks.eventHandler!({
      payload: baseStatus({ phase: "ready", pendingVersion: "rc-3", canApplyInPlace: true }),
    });
    expect(notices.at(-1)?.text).toBe("UI updated · reloading in 3s…");
    expect(notices.at(-1)?.action?.label).toBe("Cancel");
    expect(ui.getUiUpdateState().countdownSec).toBe(3);

    await vi.advanceTimersByTimeAsync(1000);
    expect(notices.at(-1)?.text).toBe("UI updated · reloading in 2s…");

    await vi.advanceTimersByTimeAsync(1000);
    expect(notices.at(-1)?.text).toBe("UI updated · reloading in 1s…");

    await vi.advanceTimersByTimeAsync(1000);
    expect(mocks.invoke).toHaveBeenCalledWith("ui_apply", undefined);
    expect(notices.at(-1)?.text).toBe("Reloading UI…");

    stop();
    unsubMsg();
  });

  it("defers auto-reload when user clicks Cancel and does not nag again for that version", async () => {
    vi.useFakeTimers();
    mocks.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "ui_status") {
        return baseStatus({ phase: "ready", pendingVersion: "rc-3", canApplyInPlace: true });
      }
      if (cmd === "ui_apply") return true;
      return null;
    });

    const notices: WorkspaceMessage[] = [];
    const dismissed: Array<string | undefined> = [];
    const unsubMsg = subscribeWorkspaceMessages((msg) => notices.push(msg));
    const unsubDismiss = subscribeWorkspaceDismiss((key) => dismissed.push(key));

    const stop = ui.startUiUpdateLifecycle();
    await vi.advanceTimersByTimeAsync(0);

    expect(notices.at(-1)?.text).toBe("UI updated · reloading in 3s…");
    notices.at(-1)!.action!.run();

    expect(ui.getUiUpdateState().cancelledVersion).toBe("rc-3");
    expect(ui.getUiUpdateState().countdownSec).toBeNull();
    expect(dismissed).toContain("ui-ota");

    // Even after time passes and another poll returns the same pendingVersion, do NOT auto-apply
    await vi.advanceTimersByTimeAsync(5000);
    await ui.refreshUiStatus();
    expect(mocks.invoke).not.toHaveBeenCalledWith("ui_apply", undefined);

    stop();
    unsubMsg();
    unsubDismiss();
  });

  it("pauses countdown when a dirty blocker appears and auto-resumes when cleared", async () => {
    vi.useFakeTimers();
    mocks.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "ui_status") {
        return baseStatus({ phase: "ready", pendingVersion: "rc-3", canApplyInPlace: true });
      }
      if (cmd === "ui_apply") return true;
      return null;
    });

    const notices: WorkspaceMessage[] = [];
    const unsubMsg = subscribeWorkspaceMessages((msg) => notices.push(msg));

    const stop = ui.startUiUpdateLifecycle();
    await vi.advanceTimersByTimeAsync(0);

    expect(ui.getUiUpdateState().countdownSec).toBe(3);
    await vi.advanceTimersByTimeAsync(1000);
    expect(ui.getUiUpdateState().countdownSec).toBe(2);

    // User begins editing a file/note -> pauses immediately
    const release = registerReloadBlocker("draft-detail-edit");
    expect(ui.getUiUpdateState().deferredByBlocker).toBe(true);
    expect(ui.getUiUpdateState().countdownSec).toBeNull();

    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.invoke).not.toHaveBeenCalledWith("ui_apply", undefined);

    // User saves/closes editor -> countdown resumes cleanly
    release();
    expect(ui.getUiUpdateState().deferredByBlocker).toBe(false);
    expect(ui.getUiUpdateState().countdownSec).toBe(3);

    await vi.advanceTimersByTimeAsync(3000);
    expect(mocks.invoke).toHaveBeenCalledWith("ui_apply", undefined);

    stop();
    unsubMsg();
  });

  it("falls back to relaunch() on older Desktop shells without ui_apply", async () => {
    vi.useFakeTimers();
    mocks.mobile = false;
    mocks.relaunch.mockResolvedValue(undefined);
    mocks.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "ui_status") {
        // Older v0.38/v0.39 shell: no `canApplyInPlace`, no `phase`
        return {
          enabled: true,
          checking: false,
          currentVersion: "rc-2",
          pendingVersion: "rc-3",
          bridgeVersion: 1,
          channel: "rc",
          error: null,
        };
      }
      return null;
    });

    const stop = ui.startUiUpdateLifecycle();
    await vi.advanceTimersByTimeAsync(0);

    expect(ui.getUiUpdateState().countdownSec).toBe(3);
    await vi.advanceTimersByTimeAsync(3000);
    expect(mocks.relaunch).toHaveBeenCalledTimes(1);
    expect(mocks.invoke).not.toHaveBeenCalledWith("ui_apply", undefined);

    stop();
  });

  it("shows passive restart notice without auto-reloading on older Mobile shells", async () => {
    vi.useFakeTimers();
    mocks.mobile = true;
    mocks.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "ui_status") {
        return {
          enabled: true,
          checking: false,
          currentVersion: "rc-2",
          pendingVersion: "rc-3",
          bridgeVersion: 1,
          channel: "rc",
          error: null,
        };
      }
      return null;
    });

    const notices: WorkspaceMessage[] = [];
    const unsubMsg = subscribeWorkspaceMessages((msg) => notices.push(msg));

    const stop = ui.startUiUpdateLifecycle();
    await vi.advanceTimersByTimeAsync(0);

    expect(ui.getUiUpdateState().countdownSec).toBeNull();
    expect(notices.at(-1)?.text).toContain("Interface rc-3 is ready.");
    expect(notices.at(-1)?.action?.label).toBe("Got it");

    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.relaunch).not.toHaveBeenCalled();
    expect(mocks.invoke).not.toHaveBeenCalledWith("ui_apply", undefined);

    stop();
    unsubMsg();
  });

  it("auto-checks for OTA updates on foreground resume/focus with cooldown and periodic interval", async () => {
    vi.useFakeTimers();
    const docListeners = new Map<string, Set<() => void>>();
    const winListeners = new Map<string, Set<() => void>>();
    let visibilityState: "visible" | "hidden" = "visible";

    vi.stubGlobal("document", {
      get visibilityState() {
        return visibilityState;
      },
      getElementById: () => null,
      addEventListener: (event: string, fn: () => void) => {
        if (!docListeners.has(event)) docListeners.set(event, new Set());
        docListeners.get(event)!.add(fn);
      },
      removeEventListener: (event: string, fn: () => void) => {
        docListeners.get(event)?.delete(fn);
      },
    });
    vi.stubGlobal("window", {
      addEventListener: (event: string, fn: () => void) => {
        if (!winListeners.has(event)) winListeners.set(event, new Set());
        winListeners.get(event)!.add(fn);
      },
      removeEventListener: (event: string, fn: () => void) => {
        winListeners.get(event)?.delete(fn);
      },
    });

    let uiCheckCalls = 0;
    mocks.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "ui_status") return baseStatus();
      if (cmd === "ui_check") {
        uiCheckCalls += 1;
        return baseStatus();
      }
      return null;
    });

    const stop = ui.startUiUpdateLifecycle();
    await vi.advanceTimersByTimeAsync(0);
    expect(uiCheckCalls).toBe(0);

    // Focus immediately after boot is throttled by the 2-minute cooldown.
    for (const fn of winListeners.get("focus") ?? []) fn();
    await vi.advanceTimersByTimeAsync(0);
    expect(uiCheckCalls).toBe(0);

    // After 2 minutes, returning to foreground triggers a silent ui_check.
    await vi.advanceTimersByTimeAsync(ui.AUTO_CHECK_COOLDOWN_MS);
    visibilityState = "visible";
    for (const fn of docListeners.get("visibilitychange") ?? []) fn();
    await vi.advanceTimersByTimeAsync(0);
    expect(uiCheckCalls).toBe(1);

    // Immediate focus right after is throttled again.
    for (const fn of winListeners.get("focus") ?? []) fn();
    await vi.advanceTimersByTimeAsync(0);
    expect(uiCheckCalls).toBe(1);

    // Staying in foreground for 5 minutes triggers the periodic background check.
    await vi.advanceTimersByTimeAsync(ui.AUTO_CHECK_INTERVAL_MS);
    expect(uiCheckCalls).toBe(2);

    stop();
  });

  it("manual checkUiUpdate re-arms auto-reload and shows feedback toast when already up to date", async () => {
    vi.useFakeTimers();
    mocks.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "ui_status") return baseStatus({ phase: "ready", pendingVersion: "rc-3" });
      if (cmd === "ui_check") return baseStatus({ phase: "idle", pendingVersion: null });
      return null;
    });

    const notices: WorkspaceMessage[] = [];
    const unsubMsg = subscribeWorkspaceMessages((msg) => notices.push(msg));

    const stop = ui.startUiUpdateLifecycle();
    await vi.advanceTimersByTimeAsync(0);

    // User cancels rc-3 countdown
    notices.at(-1)!.action!.run();
    expect(ui.getUiUpdateState().cancelledVersion).toBe("rc-3");

    // Manual check clears cancelledVersion and displays an up-to-date toast
    await ui.checkUiUpdate();
    expect(ui.getUiUpdateState().cancelledVersion).toBeNull();
    expect(notices.at(-1)?.text).toContain("up to date");

    stop();
    unsubMsg();
  });
});
