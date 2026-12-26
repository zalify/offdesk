import { describe, expect, it } from "vitest";
import type { CloudTaskList } from "@offdesk/shared";
import { deriveUnifiedSpaces, ORG_OVERVIEW_SCOPE_ID } from "./unifiedSpaces";
import { spaceIdForTaskList, taskListIdForSpace } from "./useTaskListSelection";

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
      const id = taskListIdForSpace(space.id, spaces, lists, "personal");
      expect(id).toBe(space.cloudListId);
      expect(spaceIdForTaskList(id, spaces, "personal")).toBe(space.id);
    }
  });

  it("shows every list in the overview, and the overview for every list", () => {
    expect(taskListIdForSpace(ORG_OVERVIEW_SCOPE_ID, spaces, lists, "personal")).toBe("ALL");
    expect(taskListIdForSpace(undefined, spaces, lists, "personal")).toBe("ALL");
    expect(spaceIdForTaskList("ALL", spaces, "personal")).toBe(ORG_OVERVIEW_SCOPE_ID);
  });

  it("finds the list of a Cloud Space before the Spaces have loaded", () => {
    expect(taskListIdForSpace("cloud:team-vid", [], lists, "personal")).toBe("team-vid");
  });

  it("stays in the Space for the personal list", () => {
    expect(spaceIdForTaskList("personal", spaces, "personal")).toBeNull();
  });

  it("tells apart lists of two organizations with the same key", () => {
    const twins = [lists[0], team("team-a", "OFF", "Office"), team("team-b", "OFF", "Offsite")];
    const twinSpaces = deriveUnifiedSpaces([], twins);
    for (const space of twinSpaces) {
      const id = taskListIdForSpace(space.id, twinSpaces, twins, "personal");
      expect(spaceIdForTaskList(id, twinSpaces, "personal")).toBe(space.id);
    }
  });
});
