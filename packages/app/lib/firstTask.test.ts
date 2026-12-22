import { describe, expect, it } from "vitest";

import type { HubOnboarding } from "./api";
import {
  CONNECT_PHONE_TIP,
  FIRST_TASK_SHOWN_TIP,
  FIRST_TASK_TIP,
  firstTaskOptions,
  phonePanelShowsItself,
  phoneStepPending,
  preferredAgent,
  recentProjectFolders,
  shortPath,
  shouldOfferFirstTask,
} from "./firstTask";

const onboarding = (
  tips: string[] = [],
  done: Partial<HubOnboarding["done"]> = {},
): HubOnboarding => ({
  done: { phone: false, session: false, machine: false, remote: false, ...done },
  hidden: false,
  tips_seen: tips,
});

describe("the first task", () => {
  it("is offered once, and never to someone who already used Offdesk", () => {
    expect(shouldOfferFirstTask(onboarding())).toBe(true);
    expect(shouldOfferFirstTask(onboarding([], { session: true }))).toBe(false);
    expect(shouldOfferFirstTask(onboarding([FIRST_TASK_TIP]))).toBe(false);
    expect(shouldOfferFirstTask(undefined)).toBe(false);
    expect(shouldOfferFirstTask({} as HubOnboarding)).toBe(false);
  });

  it("comes back after quitting halfway through installing an agent", () => {
    const installing = onboarding([FIRST_TASK_SHOWN_TIP], { session: true });
    expect(shouldOfferFirstTask(installing)).toBe(true);
    expect(shouldOfferFirstTask(onboarding([FIRST_TASK_SHOWN_TIP, FIRST_TASK_TIP]))).toBe(false);
  });

  it("asks before it changes anything, in both languages", () => {
    for (const option of firstTaskOptions(false)) {
      expect(option.prompt).toMatch(/multiple-choice question/);
      expect(option.prompt).toMatch(/Don't (change|move)/);
    }
    for (const option of firstTaskOptions(true)) {
      expect(option.prompt).toContain("选择题");
      expect(option.prompt).toContain("先不要");
    }
  });
});

describe("the phone step", () => {
  it("follows the first task until a phone is paired", () => {
    expect(phonePanelShowsItself(onboarding())).toBe(false);
    expect(phonePanelShowsItself(onboarding([FIRST_TASK_TIP]))).toBe(true);
    expect(phonePanelShowsItself(onboarding([FIRST_TASK_TIP], { phone: true }))).toBe(false);
  });

  it("stays reachable after 'later', without opening itself again", () => {
    const later = onboarding([FIRST_TASK_TIP, CONNECT_PHONE_TIP]);
    expect(phonePanelShowsItself(later)).toBe(false);
    expect(phoneStepPending(later)).toBe(true);
  });
});

describe("what the step suggests", () => {
  it("offers project folders, not the home, temporary or hidden ones", () => {
    const cwds = [
      "/Users/a/Code/shop",
      "/Users/a",
      "/Users/a/Code/shop/",
      "/private/tmp/x",
      "/Users/a/Code/shop/.claude/worktrees/b",
      "/Users/a/Documents/plan",
      "/Users/a/site",
      "/Users/a/fourth",
    ].map((cwd) => ({ cwd }));
    expect(recentProjectFolders(cwds, "/Users/a")).toEqual([
      "/Users/a/Code/shop",
      "/Users/a/Documents/plan",
      "/Users/a/site",
    ]);
  });

  it("shortens the home folder only at a folder boundary", () => {
    expect(shortPath("/Users/a/Code", "/Users/a/")).toBe("~/Code");
    expect(shortPath("/Users/a", "/Users/a")).toBe("~");
    expect(shortPath("/Users/abc/x", "/Users/a")).toBe("/Users/abc/x");
  });

  it("prefers the agent used last, when it is installed", () => {
    const installed = [{ agent: "codex" }, { agent: "claude" }];
    expect(preferredAgent(installed, [])).toBe("claude");
    expect(preferredAgent(installed, [{ agent: "codex" }])).toBe("codex");
    expect(preferredAgent([{ agent: "claude" }], [{ agent: "codex" }])).toBe("claude");
    expect(preferredAgent([], [{ agent: "codex" }])).toBeNull();
  });
});
