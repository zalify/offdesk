import { describe, expect, it } from "vitest";
import { countTasksByList, filterCloudTasks } from "@/components/CloudMultiListView.web";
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

  it("shows the Hub's copy of a task kept on both until Cloud has something newer", () => {
    const personal: CloudTaskList = { id: "me", orgSlug: "me", key: "ME", name: "Personal", kind: "personal", openCount: 1 };
    const onCloud: CloudTaskItem = {
      id: "t1", ref: "ME-1", listKey: "ME", teamId: null, title: "On Cloud", description: "old notes",
      status: "in-progress", assigneeName: "Ada", updatedAt: new Date(2_000).toISOString(),
    };
    const todo = (over: Partial<TodoInfo>): TodoInfo => ({
      id: "t1", cloud_id: "t1", cloud_ref: "ME-1", user_id: "u", title: "On the Hub", notes: "new notes",
      status: "in-review", priority: 0, due_date: "2027-01-02", tags: ["a"], inline_tags: [],
      project_group: "~", space_id: null, draft_id: null, source_terminal_id: null, completed_at: null,
      created_at: 1, updated_at: 3_000, ...over,
    });
    const shown = (hubTodos: TodoInfo[]) =>
      deriveMergedListsAndTasks({ hubTodos, cloudLists: [personal], cloudTasks: [onCloud], recordsCount: 0, isZh: false })
        .mergedTasks;

    // Written on the Hub after Cloud's copy: the Hub's words, in Cloud's row (one row, Cloud's id)
    const newer = shown([todo({})]);
    expect(newer).toHaveLength(1);
    expect(newer[0]).toMatchObject({
      id: "t1", ref: "ME-1", title: "On the Hub", description: "new notes", status: "in-review",
      dueDate: "2027-01-02", tags: ["a"], assigneeName: "Ada", listId: "me",
    });
    // Found by its number too, when the Hub keeps it under an id of its own
    expect(shown([todo({ id: "local-9", cloud_id: null })])[0]).toMatchObject({ id: "t1", status: "in-review" });
    // Cloud changed since (the same change come round, or one made elsewhere): Cloud's copy
    expect(shown([todo({ updated_at: 1_000 })])[0]).toMatchObject({ title: "On Cloud", status: "in-progress" });
    // Without a copy on the Hub nothing changes
    expect(shown([])[0]).toMatchObject({ title: "On Cloud", status: "in-progress" });
  });

  it("puts tasks in their list by id, whatever their numbers start with", () => {
    const list = (id: string, key: string, kind: CloudTaskList["kind"]): CloudTaskList => ({
      id, key, kind, name: id, orgSlug: "acme", openCount: 0,
    });
    // OLD was renamed to NEW; another organization uses NEW too, and so did the person once
    const lists = [list("me", "ME", "personal"), list("a", "NEW", "team"), list("b", "NEW", "team")];
    const task = (ref: string, teamId: string | null): CloudTaskItem => ({
      id: `${teamId}/${ref}`, ref, teamId, listKey: ref.split("-")[0], title: ref, status: "in-progress",
    });
    const { mergedLists, mergedTasks } = deriveMergedListsAndTasks({
      hubTodos: [],
      cloudLists: lists,
      cloudTasks: [task("OLD-1", "a"), task("NEW-2", "a"), task("NEW-1", "b"), task("NEW-9", null)],
      recordsCount: 0,
      isZh: false,
    });
    expect(mergedTasks.map((t) => t.listId)).toEqual(["a", "a", "b", "me"]);
    expect(countTasksByList(mergedTasks, mergedLists)).toEqual({ ALL: 4, me: 1, a: 2, b: 1 });
    const inA = filterCloudTasks(mergedTasks, { listId: "a", lists: mergedLists });
    expect(inA.map((t) => t.ref)).toEqual(["OLD-1", "NEW-2"]);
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

    it("knows a linked Space's list while Cloud can't be reached", () => {
      const { mergedTasks } = deriveMergedListsAndTasks({
        hubTodos: [todo("OFF"), todo("notes")],
        cloudLists: [],
        cloudTasks: [],
        linkedLists: [{ id: team.id, key: "OFF" }],
        recordsCount: 0,
        isZh: false,
      });
      expect(mergedTasks.map((t) => t.listId)).toEqual([team.id, "hub:notes"]);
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
