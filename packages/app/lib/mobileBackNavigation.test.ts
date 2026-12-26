import { describe, expect, it } from "vitest";
import {
  EXIT_CONFIRM_WINDOW_MS,
  chooseGuardRearmMethod,
  decideMobileBackAction,
  hasOpenChildOverlayInDom,
  hasRegisteredMobileBackHandler,
  hasUserActivation,
  invokeTopMobileBackHandler,
  isBackForwardNavigation,
  isRemoteMobileHubOrigin,
  recordNavHistoryTransition,
  registerMobileBackHandler,
  resolveRootExitStrategy,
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
    expect(
      hasOpenChildOverlayInDom(
        fakeDoc([makeNode({ "data-slot": "drawer-popup", "aria-hidden": "true" })]),
      ),
    ).toBe(false);
  });
});

describe("Chromium History Manipulation Intervention guards", () => {
  it("defers initial pushState until user activation when userActivation API is present", () => {
    expect(hasUserActivation({ userActivation: { hasBeenActive: false } })).toBe(false);
    expect(hasUserActivation({ userActivation: { hasBeenActive: true } })).toBe(true);
    expect(hasUserActivation({})).toBe(true);
    expect(hasUserActivation(null)).toBe(true);
  });

  it("uses history.forward() instead of pushState when re-arming from popstate", () => {
    expect(
      chooseGuardRearmMethod({ fromPopstate: true, hasGuardState: false }),
    ).toBe("forward");
    expect(
      chooseGuardRearmMethod({ fromPopstate: false, hasGuardState: false }),
    ).toBe("push");
    expect(
      chooseGuardRearmMethod({ fromPopstate: true, hasGuardState: true }),
    ).toBe("none");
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
});
