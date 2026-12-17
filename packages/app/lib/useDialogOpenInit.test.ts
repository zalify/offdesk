import { describe, expect, it } from "vitest";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";
import { stabilizeAgentMembers } from "./precisionLiveDerivations";
import { shouldRunDialogInit } from "./useDialogOpenInit";

function makeAgent(
  overrides: Partial<PrecisionAgentMember> = {},
): PrecisionAgentMember {
  return {
    id: "bot-1",
    terminalId: "term-1",
    machineId: "mac-1",
    name: "Mogiu Dev",
    handle: "mogiu-dev",
    role: "Developer",
    engine: "claude",
    isManager: false,
    keepAwake: false,
    status: "working",
    unread: false,
    cwd: "/workspace/mogiu",
    spaceId: "space-mogiu",
    sessionIds: ["term-1"],
    sessionTaskRefs: {},
    sessionStatuses: { "term-1": "working" },
    runningCount: 1,
    waitingCount: 0,
    ...overrides,
  };
}

describe("shouldRunDialogInit", () => {
  it("runs only on false -> true open transition and ignores re-renders while open for the same entity", () => {
    // Closed -> closed: never
    expect(shouldRunDialogInit(false, false, null, "bot-1")).toBe(false);
    // Closed -> open: initialize once
    expect(shouldRunDialogInit(false, true, null, "bot-1")).toBe(true);
    // Open -> open (same entity, e.g. background Hub WS snapshot / polling tick): NEVER reset!
    expect(shouldRunDialogInit(true, true, "bot-1", "bot-1")).toBe(false);
    expect(shouldRunDialogInit(true, true, null, null)).toBe(false);
    // Open -> open (user switched to a different entity ID): re-initialize
    expect(shouldRunDialogInit(true, true, "bot-1", "bot-2")).toBe(true);
    // Open -> closed: do not initialize
    expect(shouldRunDialogInit(true, false, "bot-2", "bot-2")).toBe(false);
  });
});

describe("stabilizeAgentMembers", () => {
  it("reuses identical array & item references when a live Hub snapshot has no actual agent changes", () => {
    const prev = [
      makeAgent({ id: "bot-1", name: "Mogiu Dev" }),
      makeAgent({ id: "bot-2", name: "ODK开发" }),
    ];
    const next = [
      makeAgent({ id: "bot-1", name: "Mogiu Dev" }),
      makeAgent({ id: "bot-2", name: "ODK开发" }),
    ];

    const stabilized = stabilizeAgentMembers(prev, next);
    expect(stabilized).toBe(prev);
    expect(stabilized[0]).toBe(prev[0]);
    expect(stabilized[1]).toBe(prev[1]);
  });

  it("reuses unchanged agent objects when only another agent's status changes", () => {
    const prev = [
      makeAgent({ id: "bot-1", name: "Mogiu Dev", status: "idle" }),
      makeAgent({ id: "bot-2", name: "ODK开发", status: "working" }),
    ];
    const next = [
      makeAgent({ id: "bot-1", name: "Mogiu Dev", status: "idle" }),
      makeAgent({ id: "bot-2", name: "ODK开发", status: "waiting" }),
    ];

    const stabilized = stabilizeAgentMembers(prev, next);
    expect(stabilized).not.toBe(prev);
    // Mogiu Dev stayed identical -> exact same JS reference preserved
    expect(stabilized[0]).toBe(prev[0]);
    // ODK开发 changed status -> new object
    expect(stabilized[1]).not.toBe(prev[1]);
    expect(stabilized[1].status).toBe("waiting");
  });
});
