import { describe, expect, it, vi } from "vitest";
import {
  EXIT_CONFIRM_WINDOW_MS,
  USER_ACTIVATION_ARM_EVENTS,
  decideMobileBackAction,
  dispatchNativeBackButton,
  hasOpenChildOverlayInDom,
  swipeGoesBack,
  hasRegisteredMobileBackHandler,
  hasUserActivation,
  invokeTopMobileBackHandler,
  isBackForwardNavigation,
  isRemoteMobileHubOrigin,
  recordNavHistoryTransition,
  registerMobileBackHandler,
  resolveRootExitStrategy,
  startAndroidBackButtonBridge,
  type MobileBackSnapshot,
} from "./mobileBackNavigation";

function baseSnapshot(
  overrides: Partial<MobileBackSnapshot> = {},
): MobileBackSnapshot {
  return {
    openShellModal: null,
    hasOpenChildOverlay: false,
    hasSubViewHandler: false,
    stageOpen: false,
    activeNav: "chat",
    botChatOpen: false,
    agentWorkspaceOpen: false,
    navHistory: [],
    homeNav: "chat",
    lastRootBackAtMs: null,
    nowMs: 10_000,
    ...overrides,
  };
}

describe("decideMobileBackAction", () => {
  it("enforces strict top-down overlay priority", () => {
    expect(
      decideMobileBackAction(
        baseSnapshot({
          openShellModal: "edit_space",
          hasOpenChildOverlay: true,
          hasSubViewHandler: true,
          stageOpen: true,
          activeNav: "bots",
          botChatOpen: true,
        }),
      ),
    ).toEqual({ type: "close_shell_modal", modal: "edit_space" });

    expect(
      decideMobileBackAction(
        baseSnapshot({
          hasOpenChildOverlay: true,
          hasSubViewHandler: true,
          stageOpen: true,
        }),
      ),
    ).toEqual({ type: "close_child_overlay" });

    expect(
      decideMobileBackAction(
        baseSnapshot({
          hasSubViewHandler: true,
          stageOpen: true,
        }),
      ),
    ).toEqual({ type: "run_subview_handler" });

    expect(
      decideMobileBackAction(
        baseSnapshot({
          stageOpen: true,
          activeNav: "bots",
          botChatOpen: true,
        }),
      ),
    ).toEqual({ type: "close_stage" });
  });

  it("exits Agent chat/workspace back to Agents list before changing tabs", () => {
    expect(
      decideMobileBackAction(
        baseSnapshot({
          activeNav: "bots",
          botChatOpen: true,
          navHistory: ["chat"],
        }),
      ),
    ).toEqual({ type: "exit_bot_chat" });

    expect(
      decideMobileBackAction(
        baseSnapshot({
          activeNav: "bots",
          agentWorkspaceOpen: true,
          navHistory: ["chat"],
        }),
      ),
    ).toEqual({ type: "exit_bot_chat" });
  });

  it("pops tab history before falling back to home tab", () => {
    expect(
      decideMobileBackAction(
        baseSnapshot({
          activeNav: "settings",
          navHistory: ["chat", "bots"],
        }),
      ),
    ).toEqual({ type: "pop_nav_history", targetNav: "bots" });

    expect(
      decideMobileBackAction(
        baseSnapshot({
          activeNav: "tasks",
          navHistory: [],
        }),
      ),
    ).toEqual({ type: "go_home_nav", targetNav: "chat" });
  });

  it("requires double-back within window at root before exiting", () => {
    expect(decideMobileBackAction(baseSnapshot())).toEqual({
      type: "warn_exit",
    });

    expect(
      decideMobileBackAction(
        baseSnapshot({
          lastRootBackAtMs: 10_000,
          nowMs: 10_000 + EXIT_CONFIRM_WINDOW_MS - 1,
        }),
      ),
    ).toEqual({ type: "allow_exit" });

    expect(
      decideMobileBackAction(
        baseSnapshot({
          lastRootBackAtMs: 10_000,
          nowMs: 10_000 + EXIT_CONFIRM_WINDOW_MS + 1,
        }),
      ),
    ).toEqual({ type: "warn_exit" });
  });
});

describe("recordNavHistoryTransition", () => {
  it("records transitions without duplicates and stays bounded", () => {
    let h: ReturnType<typeof recordNavHistoryTransition> = [];
    h = recordNavHistoryTransition(h, "chat", "bots");
    expect(h).toEqual(["chat"]);
    h = recordNavHistoryTransition(h, "bots", "tasks");
    expect(h).toEqual(["chat", "bots"]);
    // Revisiting an earlier tab removes duplicates so Back never loops.
    h = recordNavHistoryTransition(h, "tasks", "chat");
    expect(h).toEqual(["bots", "tasks"]);
    // No-op when staying on the same tab.
    expect(recordNavHistoryTransition(h, "chat", "chat")).toEqual([
      "bots",
      "tasks",
    ]);
  });
});

describe("sub-view back handler LIFO stack", () => {
  it("invokes the most recently registered handler and cleans up on release", () => {
    const calls: string[] = [];
    expect(hasRegisteredMobileBackHandler()).toBe(false);

    const releaseOuter = registerMobileBackHandler(() => calls.push("outer"));
    const releaseInner = registerMobileBackHandler(() => calls.push("inner"));

    expect(hasRegisteredMobileBackHandler()).toBe(true);
    expect(invokeTopMobileBackHandler()).toBe(true);
    expect(calls).toEqual(["inner"]);

    releaseInner();
    expect(invokeTopMobileBackHandler()).toBe(true);
    expect(calls).toEqual(["inner", "outer"]);

    releaseOuter();
    expect(hasRegisteredMobileBackHandler()).toBe(false);
    expect(invokeTopMobileBackHandler()).toBe(false);
  });
});

describe("remote mobile Hub exit strategy", () => {
  it("keeps the back guard armed and uses process exit on remote Tauri mobile Hubs", () => {
    expect(isRemoteMobileHubOrigin(true, false)).toBe(true);
    expect(resolveRootExitStrategy(true, false)).toBe(
      "keep_guard_and_process_exit",
    );
  });

  it("uses native history pop on bundled mobile origins and web browsers", () => {
    expect(isRemoteMobileHubOrigin(true, true)).toBe(false);
    expect(resolveRootExitStrategy(true, true)).toBe("native_history_pop");
    expect(isRemoteMobileHubOrigin(false, false)).toBe(false);
    expect(resolveRootExitStrategy(false, false)).toBe("native_history_pop");
    expect(isRemoteMobileHubOrigin(false, true)).toBe(false);
    expect(resolveRootExitStrategy(false, true)).toBe("native_history_pop");
  });
});

describe("hasOpenChildOverlayInDom", () => {
  it("detects open drawer-popup (ActionSheet) overlays and ignores closed/hidden ones", () => {
    const makeNode = (attrs: Record<string, string | null>) =>
      ({
        getAttribute: (name: string) => attrs[name] ?? null,
      }) as unknown as HTMLElement;

    const fakeDoc = (nodes: HTMLElement[]) =>
      ({
        querySelectorAll: () => nodes,
      }) as unknown as Document;

    expect(
      hasOpenChildOverlayInDom(
        fakeDoc([makeNode({ "data-slot": "drawer-popup" })]),
      ),
    ).toBe(true);
    expect(
      hasOpenChildOverlayInDom(
        fakeDoc([makeNode({ "data-slot": "drawer-popup", "data-closed": "" })]),
      ),
    ).toBe(false);
    // A page is in the handler stack, so that what is open within it goes back first
    expect(
      hasOpenChildOverlayInDom(
        fakeDoc([makeNode({ "data-slot": "sheet-popup", "data-back-page": "" })]),
      ),
    ).toBe(false);
    expect(
      hasOpenChildOverlayInDom(
        fakeDoc([makeNode({ "data-slot": "drawer-popup", "aria-hidden": "true" })]),
      ),
    ).toBe(false);
  });
});

describe("swipeGoesBack", () => {
  it("leaves what is open, and doesn't go through the tabs or leave the app", () => {
    expect(swipeGoesBack({ type: "run_subview_handler" }, "chat")).toBe(true);
    expect(swipeGoesBack({ type: "close_stage" }, "chat")).toBe(true);
    expect(swipeGoesBack({ type: "pop_nav_history", targetNav: "chat" }, "tasks")).toBe(false);
    expect(swipeGoesBack({ type: "go_home_nav", targetNav: "chat" }, "files")).toBe(false);
    expect(swipeGoesBack({ type: "warn_exit" }, "chat")).toBe(false);
    // Settings is a page with a way back, not a tab
    expect(swipeGoesBack({ type: "pop_nav_history", targetNav: "tasks" }, "settings")).toBe(true);
  });
});

describe("Chromium History Manipulation Intervention guards", () => {
  it("defers initial pushState until user activation when userActivation API is present", () => {
    expect(hasUserActivation({ userActivation: { hasBeenActive: false } })).toBe(false);
    expect(hasUserActivation({ userActivation: { hasBeenActive: true } })).toBe(true);
    expect(hasUserActivation({})).toBe(true);
    expect(hasUserActivation(null)).toBe(true);
  });

  it("detects back_forward navigation entries cleanly", () => {
    expect(
      isBackForwardNavigation({
        getEntriesByType: () => [{ type: "back_forward" }],
      }),
    ).toBe(true);
    expect(
      isBackForwardNavigation({
        getEntriesByType: () => [{ type: "navigate" }],
      }),
    ).toBe(false);
    expect(isBackForwardNavigation(null)).toBe(false);
  });

  it("only arms on real user-activation events (never touchstart or pointerdown)", () => {
    expect(USER_ACTIVATION_ARM_EVENTS).not.toContain("touchstart");
    expect(USER_ACTIVATION_ARM_EVENTS).not.toContain("pointerdown");
    expect(USER_ACTIVATION_ARM_EVENTS).toEqual(
      expect.arrayContaining(["click", "touchend", "pointerup", "keydown"]),
    );
  });
});

describe("Tauri 2.13+ Android AppPlugin back-button bridge", () => {
  it("keeps handled back presses in JS and only exits on explicit exit", () => {
    const onExit = vi.fn();
    expect(
      dispatchNativeBackButton({
        handleNativeBack: () => "handled",
        onExit,
      }),
    ).toBe("handled");
    expect(onExit).not.toHaveBeenCalled();

    expect(
      dispatchNativeBackButton({
        handleNativeBack: () => "exit",
        onExit,
      }),
    ).toBe("exit");
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it("falls back to overlay/subview dismissal then clean exit when shell handler is not mounted", () => {
    const dismissOverlay = vi.fn();
    const invokeSubViewHandler = vi.fn(() => true);
    const onExit = vi.fn();

    expect(
      dispatchNativeBackButton({
        hasOpenOverlay: () => true,
        dismissOverlay,
        hasSubViewHandler: () => true,
        invokeSubViewHandler,
        onExit,
      }),
    ).toBe("handled");
    expect(dismissOverlay).toHaveBeenCalledTimes(1);
    expect(invokeSubViewHandler).not.toHaveBeenCalled();
    expect(onExit).not.toHaveBeenCalled();

    expect(
      dispatchNativeBackButton({
        hasOpenOverlay: () => false,
        dismissOverlay,
        hasSubViewHandler: () => true,
        invokeSubViewHandler,
        onExit,
      }),
    ).toBe("handled");
    expect(invokeSubViewHandler).toHaveBeenCalledTimes(1);
    expect(onExit).not.toHaveBeenCalled();

    expect(
      dispatchNativeBackButton({
        hasOpenOverlay: () => false,
        hasSubViewHandler: () => false,
        onExit,
      }),
    ).toBe("exit");
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it("subscribes only on Android Tauri, dispatches to __odkHandleNativeBack, and cleans up safely", async () => {
    const noopSubscribe = vi.fn();
    const stopNonAndroid = startAndroidBackButtonBridge({
      isAndroid: () => false,
      subscribeBackButton: noopSubscribe,
    });
    stopNonAndroid();
    expect(noopSubscribe).not.toHaveBeenCalled();

    let capturedHandler: (() => void) | null = null;
    const unregister = vi.fn(async () => {});
    const exitApp = vi.fn();
    const handleNativeBack = vi
      .fn<() => "handled" | "exit" | "unhandled">()
      .mockReturnValueOnce("handled")
      .mockReturnValueOnce("exit");

    const stop = startAndroidBackButtonBridge({
      isAndroid: () => true,
      subscribeBackButton: async (handler) => {
        capturedHandler = handler;
        return { unregister };
      },
      exitApp,
      getWindow: () => ({ __odkHandleNativeBack: handleNativeBack }) as unknown as Window,
    });

    await Promise.resolve();
    await Promise.resolve();
    expect(capturedHandler).not.toBeNull();

    capturedHandler!();
    expect(handleNativeBack).toHaveBeenCalledTimes(1);
    expect(exitApp).not.toHaveBeenCalled();

    capturedHandler!();
    expect(handleNativeBack).toHaveBeenCalledTimes(2);
    expect(exitApp).toHaveBeenCalledTimes(1);

    stop();
    expect(unregister).toHaveBeenCalledTimes(1);
  });

  it("unregisters immediately if disposed before async subscription resolves", async () => {
    let resolveSub!: (value: { unregister: () => Promise<void> }) => void;
    const unregister = vi.fn(async () => {});

    const stop = startAndroidBackButtonBridge({
      isAndroid: () => true,
      subscribeBackButton: () =>
        new Promise((resolve) => {
          resolveSub = resolve;
        }),
    });

    stop();
    resolveSub({ unregister });
    await Promise.resolve();
    await Promise.resolve();
    expect(unregister).toHaveBeenCalledTimes(1);
  });
});
