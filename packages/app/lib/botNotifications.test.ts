import { describe, expect, it, vi } from "vitest";
import {
  detectBotNotificationTransitions,
  dispatchBotSystemNotification,
  resolveBotNotificationPrefs,
  shouldNotifyForBot,
  type BrowserNotificationConstructor,
  type ThreadNotificationActivityState,
} from "./botNotifications";

describe("botNotifications", () => {
  it("applies backwards-compatible defaults when notification fields are absent", () => {
    expect(resolveBotNotificationPrefs(undefined)).toEqual({
      notifyMuted: false,
      notifyOnPermission: true,
      notifyOnDone: true,
      notifyOnError: true,
    });
    expect(shouldNotifyForBot({}, "permission")).toBe(true);
    expect(shouldNotifyForBot({}, "done")).toBe(true);
    expect(shouldNotifyForBot({}, "error")).toBe(true);
  });

  it("gates notifications on notify_muted and individual snake_case / camelCase flags", () => {
    const mutedBot = {
      notify_muted: true,
      notify_on_permission: true,
      notify_on_done: true,
      notify_on_error: true,
    };
    expect(shouldNotifyForBot(mutedBot, "permission")).toBe(false);
    expect(shouldNotifyForBot(mutedBot, "done")).toBe(false);
    expect(shouldNotifyForBot(mutedBot, "error")).toBe(false);

    const selectiveBot = {
      notifyMuted: false,
      notifyOnPermission: true,
      notifyOnDone: false,
      notifyOnError: true,
    };
    expect(shouldNotifyForBot(selectiveBot, "permission")).toBe(true);
    expect(shouldNotifyForBot(selectiveBot, "done")).toBe(false);
    expect(shouldNotifyForBot(selectiveBot, "error")).toBe(true);
  });

  it("detects transitions for Bot-owned primary and sub-sessions and respects gating", () => {
    const bots = [
      {
        id: "bot-1",
        name: "Ops Bot",
        terminalId: "t-main",
        sessionIds: ["t-main", "t-sub"],
        notifyMuted: false,
        notifyOnPermission: true,
        notifyOnDone: false,
        notifyOnError: true,
      },
      {
        id: "bot-2",
        name: "Muted Bot",
        terminalId: "t-muted",
        notifyMuted: true,
        notifyOnPermission: true,
        notifyOnDone: true,
        notifyOnError: true,
      },
    ];

    const prev = new Map<string, ThreadNotificationActivityState>([
      ["t-main", "working"],
      ["t-sub", "working"],
      ["t-muted", "working"],
    ]);
    const next = new Map<string, ThreadNotificationActivityState>([
      ["t-main", "idle"], // done -> suppressed because notifyOnDone = false
      ["t-sub", "waiting"], // permission -> allowed
      ["t-muted", "error"], // error -> suppressed because notifyMuted = true
    ]);

    const events = detectBotNotificationTransitions({
      prevStates: prev,
      nextStates: next,
      bots,
      threadTitles: new Map([["t-sub", "Deploy fix"]]),
      isZh: false,
    });

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      botId: "bot-1",
      threadId: "t-sub",
      kind: "permission",
      title: "Ops Bot needs your permission",
      body: "Deploy fix",
    });
  });

  it("dispatches browser notifications only when allowed, permitted, and page hidden", () => {
    const ctorSpy = vi.fn();
    class FakeNotification {
      static permission: NotificationPermission = "granted";
      onclick: (() => void) | null = null;
      constructor(title: string, options?: NotificationOptions) {
        ctorSpy(title, options);
      }
    }

    // Muted bot never dispatches
    expect(
      dispatchBotSystemNotification({
        bot: { notify_muted: true },
        kind: "done",
        title: "Done",
        body: "Body",
        documentHidden: true,
        notificationCtor: FakeNotification as unknown as BrowserNotificationConstructor,
      }),
    ).toBe(false);
    expect(ctorSpy).not.toHaveBeenCalled();

    // Focused tab does not dispatch by default
    expect(
      dispatchBotSystemNotification({
        bot: { notify_muted: false, notify_on_done: true },
        kind: "done",
        title: "Done",
        body: "Body",
        documentHidden: false,
        notificationCtor: FakeNotification as unknown as BrowserNotificationConstructor,
      }),
    ).toBe(false);
    expect(ctorSpy).not.toHaveBeenCalled();

    // Unmuted, allowed event, hidden tab, permission granted -> dispatches
    expect(
      dispatchBotSystemNotification({
        bot: { notify_muted: false, notify_on_done: true },
        kind: "done",
        title: "Ops Bot finished",
        body: "PR ready",
        tag: "bot:1:done",
        documentHidden: true,
        notificationCtor: FakeNotification as unknown as BrowserNotificationConstructor,
      }),
    ).toBe(true);
    expect(ctorSpy).toHaveBeenCalledWith("Ops Bot finished", {
      body: "PR ready",
      tag: "bot:1:done",
    });
  });
});
