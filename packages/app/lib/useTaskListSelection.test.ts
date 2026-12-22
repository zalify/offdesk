import { describe, expect, it } from "vitest";
import type { CloudTaskList } from "@offdesk/shared";
import { deriveUnifiedSpaces, ORG_OVERVIEW_SCOPE_ID } from "./unifiedSpaces";
import { spaceIdForTaskList, taskListKeyForSpace } from "./useTaskListSelection";

const team = (id: string, key: string, name: string): CloudTaskList => ({
  id,
  key,
  name,
  orgSlug: "zalify",
  openCount: 0,
  kind: "team",
});
const lists: CloudTaskList[] = [
  { id: "personal", key: "RYA", name: "Personal", orgSlug: "me", openCount: 0, kind: "personal" },
  team("team-off", "OFF", "Offdesk"),
  team("team-vid", "VID", "Videos"),
];
const spaces = deriveUnifiedSpaces([], lists);

describe("a Space and its task list", () => {
  it("goes both ways for every Cloud Space", () => {
    for (const space of spaces) {
      const key = taskListKeyForSpace(space.id, spaces, lists, "RYA");
      expect(key).toBe(space.cloudListKey);
      expect(spaceIdForTaskList(key, spaces, "RYA")).toBe(space.id);
    }
  });

  it("shows every list in the overview, and the overview for every list", () => {
    expect(taskListKeyForSpace(ORG_OVERVIEW_SCOPE_ID, spaces, lists, "RYA")).toBe("ALL");
    expect(taskListKeyForSpace(undefined, spaces, lists, "RYA")).toBe("ALL");
    expect(spaceIdForTaskList("ALL", spaces, "RYA")).toBe(ORG_OVERVIEW_SCOPE_ID);
  });

  it("finds the list of a Cloud Space before the Spaces have loaded", () => {
    expect(taskListKeyForSpace("cloud:team-vid", [], lists, "RYA")).toBe("VID");
  });

  it("stays in the Space for the personal list", () => {
    expect(spaceIdForTaskList("RYA", spaces, "RYA")).toBeNull();
    expect(spaceIdForTaskList("ODK", spaces, "RYA")).toBeNull();
  });
});
