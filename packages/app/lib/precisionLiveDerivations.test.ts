import { describe, expect, it } from "vitest";
import { MOCK_CLOUD_TASK_LISTS } from "./cloudMockData";
import { deriveMergedListsAndTasks } from "./precisionLiveDerivations";
import type { TodoInfo } from "./api";
import { findPersonalTaskList } from "./personalTaskList";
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

  describe("with to-dos in a group on this Hub", () => {
    const personal: CloudTaskList = {
      id: "personal",
      orgSlug: "me",
      key: "ME",
      name: "Personal",
      kind: "personal",
      openCount: 0,
    };
    const team = { ...MOCK_CLOUD_TASK_LISTS.find((l) => l.key === "OFF")!, openCount: 0 };
    const todo = (project_group: string, cloud_id: string | null = null) =>
      ({ id: `t-${project_group}`, title: "Plan", status: "open", project_group, cloud_id }) as TodoInfo;
    const derive = (hubTodos: TodoInfo[], cloudLists: CloudTaskList[]) =>
      deriveMergedListsAndTasks({ hubTodos, cloudLists, cloudTasks: [], recordsCount: 0, isZh: false });

    it("shows one made for a team while offline in that team, and keeps the personal key", () => {
      const { mergedLists, mergedTasks } = derive([todo("OFF")], [personal, team]);
      expect(mergedLists.map((l) => [l.key, l.openCount])).toEqual([["ME", 0], ["OFF", 1]]);
      expect(mergedTasks[0]).toMatchObject({ listKey: "OFF", teamId: team.id });
      expect(findPersonalTaskList(mergedLists)?.key).toBe("ME");
    });

    it("makes no list of one that is on Cloud already", () => {
      const { mergedLists } = derive([todo("notes", "cloud-1")], [personal, team]);
      expect(mergedLists.map((l) => l.key)).toEqual(["ME", "OFF"]);
    });

    it("never takes a group for the personal list, on Cloud or not", () => {
      expect(findPersonalTaskList(derive([todo("notes")], [personal]).mergedLists)?.key).toBe("ME");
      expect(findPersonalTaskList(derive([todo("OFF")], []).mergedLists)?.key).toBe("ODK");
    });
  });
});
