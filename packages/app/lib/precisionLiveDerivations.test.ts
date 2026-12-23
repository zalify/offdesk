import { describe, expect, it } from "vitest";
import { MOCK_CLOUD_TASK_LISTS } from "./cloudMockData";
import { deriveMergedListsAndTasks } from "./precisionLiveDerivations";
import type { CloudTaskItem, CloudTaskList } from "@offdesk/shared";

describe("deriveMergedListsAndTasks", () => {
  it("keeps the agents' ODK-* tasks from Cloud in the person's own list", () => {
    const personal: CloudTaskList = {
      id: "personal",
      orgSlug: "me",
      key: "ADA",
      name: "Personal",
      kind: "personal",
      openCount: 2,
    };
    const team = MOCK_CLOUD_TASK_LISTS.find((list) => list.kind === "team")!;
    const task = (ref: string, teamId: string | null): CloudTaskItem => ({
      id: ref,
      ref,
      listKey: ref.split("-")[0],
      teamId,
      title: ref,
      status: "in-progress",
      isLocalOnly: false,
    });
    const { mergedLists, mergedTasks } = deriveMergedListsAndTasks({
      hubTodos: [],
      cloudLists: [personal, team],
      cloudTasks: [task("ADA-1", null), task("ODK-61", null), task(`${team.key}-3`, team.id)],
      recordsCount: 0,
      primaryMachineName: "studio",
      isZh: false,
    });
    expect(mergedLists.map((list) => list.key)).toEqual(["ADA", team.key]);
    expect(mergedTasks.map((t) => [t.ref, t.listKey])).toEqual([
      ["ADA-1", "ADA"],
      ["ODK-61", "ADA"],
      [`${team.key}-3`, team.key],
    ]);
  });
});
