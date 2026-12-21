import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { buildAgentRosterRows, filterAgentRosterRows } from "./PrecisionAgentRoster.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

function agent(id: string, patch: Partial<PrecisionAgentMember> = {}): PrecisionAgentMember {
  return { id, terminalId: `${id}-t1`, machineId: "m", name: id, status: "idle", ...patch };
}

function thread(id: string, updatedAt: number): LocalAgentTaskRecord {
  return { id, ref: "ODK-1", title: id, cwd: "/", machineId: "m", agentKind: "claude", status: "in-progress", createdAt: 0, updatedAt };
}

describe("buildAgentRosterRows", () => {
  it("counts each Agent's threads and takes its newest activity", () => {
    const rows = buildAgentRosterRows(
      [agent("a", { sessionIds: ["a-t1", "a-t2"] }), agent("b")],
      [thread("a-t1", 10), thread("a-t2", 30), thread("other", 99)],
    );
    expect(rows[0]).toMatchObject({ threadCount: 2, lastActivityAt: 30 });
    expect(rows[1]).toMatchObject({ threadCount: 0, lastActivityAt: null });
  });

  it("ranks an open decision over running work, and an offline machine over both", () => {
    const [waiting, working, offline] = buildAgentRosterRows(
      [
        agent("w", { status: "working", waitingCount: 1 }),
        agent("r", { runningCount: 2 }),
        agent("o", { status: "working", machineOnline: false }),
      ],
      [],
    );
    expect([waiting.state, working.state, offline.state]).toEqual(["waiting", "working", "offline"]);
  });
});

describe("filterAgentRosterRows", () => {
  it("filters by state and by name, handle or role", () => {
    const rows = buildAgentRosterRows(
      [agent("写手", { role: "公众号", runningCount: 1 }), agent("dev", { handle: "odk" })],
      [],
    );
    expect(filterAgentRosterRows(rows, "working", "").map((r) => r.agent.id)).toEqual(["写手"]);
    expect(filterAgentRosterRows(rows, "all", "ODK").map((r) => r.agent.id)).toEqual(["dev"]);
    expect(filterAgentRosterRows(rows, "all", "公众").map((r) => r.agent.id)).toEqual(["写手"]);
  });
});
