import { describe, expect, it } from "vitest";
import type { CloudTaskItem, CloudTaskList, LocalAgentTaskRecord, SpaceInfo } from "@offdesk/shared";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";
import type { ThreadLiveActivity } from "./threadLiveActivity";
import { PERSONAL_PROJECT_ID, countOpenTasks, deriveProjects } from "./projects";
import { deriveUnifiedSpaces } from "./unifiedSpaces";

const HUB_SPACES: SpaceInfo[] = [
  { id: "sp-store", name: "Acme Store", color: "#2563eb", sort_order: 0, created_at: 1, updated_at: 1, cloud_list_id: "team-store" },
  { id: "sp-lab", name: "Lab", color: "#7c3aed", sort_order: 1, created_at: 1, updated_at: 1 },
] as SpaceInfo[];

const LISTS: CloudTaskList[] = [
  { id: "personal", orgSlug: "me", key: "ME", name: "Personal", kind: "personal", openCount: 1, org: null },
  { id: "team-store", orgSlug: "acme", key: "ACM", name: "Acme Store", kind: "team", openCount: 5, org: null },
] as CloudTaskList[];

const agent = (id: string, spaceId: string | null, terminalId: string) =>
  ({ id, name: id, spaceId, terminalId, sessionIds: [terminalId] }) as unknown as PrecisionAgentMember;
const thread = (id: string, updatedAt: number, spaceId?: string) =>
  ({ id, title: id, updatedAt, spaceId }) as unknown as LocalAgentTaskRecord;
const task = (id: string, status: string, extra: Partial<CloudTaskItem> = {}) =>
  ({ id, ref: id, title: id, status, ...extra }) as CloudTaskItem;

const spaces = deriveUnifiedSpaces(HUB_SPACES, LISTS);
const agents = [agent("helper", "sp-store", "t-helper"), agent("lab-bot", "sp-lab", "t-lab"), agent("loose", null, "t-loose")];
const threads = [thread("t-helper", 30), thread("t-side", 50, "sp-store"), thread("t-lab", 20), thread("t-loose", 10), thread("t-plain", 40)];
const tasks = [
  task("ACM-1", "in-progress", { teamId: "team-store" }),
  task("ACM-2", "done", { teamId: "team-store" }),
  task("ME-1", "not-started"),
  task("ME-2", "not-started", { agentId: "lab-bot" }),
];
const live = new Map<string, ThreadLiveActivity>([
  ["t-helper", { state: "working", summary: "" }],
  ["t-side", { state: "waiting", summary: "" }],
]);

describe("deriveProjects", () => {
  const projects = deriveProjects({ spaces, agents, threads, lists: LISTS, tasks, personalListId: "personal", live });
  const byId = new Map(projects.map((p) => [p.id, p]));

  it("makes one project per Space, then the personal one", () => {
    expect(projects.map((p) => p.id)).toEqual(["sp-store", "sp-lab", PERSONAL_PROJECT_ID]);
  });

  it("gives a project its Space's AI employees and chats, newest first", () => {
    const store = byId.get("sp-store")!;
    expect(store.agents.map((a) => a.id)).toEqual(["helper"]);
    expect(store.threads.map((t) => t.id)).toEqual(["t-side", "t-helper"]);
    expect(store.working).toBe(1);
    expect(store.waiting).toBe(1);
    expect(store.lastActiveAt).toBe(50);
  });

  it("takes a linked project's tasks from its list and counts what Cloud says is open", () => {
    const store = byId.get("sp-store")!;
    expect(store.listId).toBe("team-store");
    expect(store.tasks.map((t) => t.id)).toEqual(["ACM-1", "ACM-2"]);
    expect(store.openTaskCount).toBe(5);
  });

  it("gives a project with no list the tasks its AI employees have", () => {
    const lab = byId.get("sp-lab")!;
    expect(lab.listId).toBeNull();
    expect(lab.tasks.map((t) => t.id)).toEqual(["ME-2"]);
    expect(lab.openTaskCount).toBe(1);
  });

  it("puts what is in no Space in the personal project, once", () => {
    const personal = byId.get(PERSONAL_PROJECT_ID)!;
    expect(personal.agents.map((a) => a.id)).toEqual(["loose"]);
    expect(personal.threads.map((t) => t.id)).toEqual(["t-plain", "t-loose"]);
    expect(personal.tasks.map((t) => t.id)).toEqual(["ME-1"]);
  });
});

describe("countOpenTasks", () => {
  it("adds up every list, trusting the larger of what is loaded and what Cloud counts", () => {
    expect(countOpenTasks(LISTS, tasks, "personal")).toBe(2 + 5);
  });
});
