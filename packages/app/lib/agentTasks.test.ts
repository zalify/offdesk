import { describe, expect, it } from "vitest";
import type { CloudTaskItem } from "@offdesk/shared";
import { tasksForAgent } from "./agentTasks";

const task = (ref: string, workedOnBy?: string): CloudTaskItem => ({
  id: ref,
  ref,
  listKey: "ADA",
  title: ref,
  status: "in-progress",
  workedOnBy,
});

describe("tasksForAgent", () => {
  it("lists what the agent works on, then what nobody does, not what other agents do", () => {
    const { own, free } = tasksForAgent(
      [task("ODK-3", "Alex"), task("ODK-4", "Sam"), task("ADA-1"), task("OFF-2", "Claude Code"), task("ADA-5")],
      { name: "Alex", taskRefs: new Set(["OFF-2"]) },
    );
    expect(own.map((t) => t.ref)).toEqual(["ODK-3", "OFF-2"]);
    expect(free.map((t) => t.ref)).toEqual(["ADA-1", "ADA-5"]);
  });
});
