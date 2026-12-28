import { describe, expect, it } from "vitest";
import type { CloudTaskList, LocalAgentTaskRecord, SpaceInfo } from "@offdesk/shared";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";
import {
  ORG_OVERVIEW_SCOPE_ID,
  cloudTeamIdOfSpace,
  deriveActiveOrgName,
  deriveUnifiedSpaces,
  filterAgentsByUnifiedScope,
  filterThreadsByUnifiedScope,
} from "./unifiedSpaces";

const HUB_SPACES: SpaceInfo[] = [
  {
    id: "sp-odk",
    name: "ODK",
    color: "#2563eb",
    sort_order: 0,
    created_at: 1000,
    updated_at: 1000,
  },
  {
    id: "sp-lab",
    name: "个人实验",
    color: "#7c3aed",
    sort_order: 1,
    created_at: 1000,
    updated_at: 1000,
  },
];

const CLOUD_LISTS: CloudTaskList[] = [
  {
    id: "personal",
    orgSlug: "me",
    key: "ME",
    name: "Personal",
    kind: "personal",
    openCount: 3,
    org: null,
  },
  {
    id: "team-odk",
    orgSlug: "zalify",
    key: "ODK",
    name: "ODK",
    kind: "team",
    openCount: 5,
    org: { id: "org-1", name: "Zalify", slug: "zalify" },
  },
  {
    id: "team-growth",
    orgSlug: "zalify",
    key: "ZAL",
    name: "独立站增长",
    kind: "team",
    openCount: 8,
    org: { id: "org-1", name: "Zalify", slug: "zalify" },
  },
];

describe("deriveUnifiedSpaces & deriveActiveOrgName", () => {
  it("merges matching local Hub spaces with Better Auth Cloud teams and skips personal list", () => {
    const spaces = deriveUnifiedSpaces(HUB_SPACES, CLOUD_LISTS);
    expect(spaces.map((s) => ({ id: s.id, name: s.name, kind: s.kind }))).toEqual([
      { id: "sp-odk", name: "ODK", kind: "cloud" },
      { id: "sp-lab", name: "个人实验", kind: "local" },
      { id: "cloud:team-growth", name: "独立站增长", kind: "cloud" },
    ]);
    expect(spaces[0]).toMatchObject({
      localSpaceId: "sp-odk",
      cloudListId: "team-odk",
      cloudListKey: "ODK",
      orgName: "Zalify",
    });
  });

  it("names a linked Space after its Cloud team, so a rename on Cloud shows everywhere", () => {
    const team = CLOUD_LISTS.find((l) => l.kind === "team")!;
    const linked = deriveUnifiedSpaces(
      [{ ...HUB_SPACES[1]!, name: "旧名字", cloud_list_id: team.id }],
      [team],
    );
    expect(linked).toHaveLength(1);
    expect(linked[0]).toMatchObject({ name: team.name, localSpaceId: "sp-lab", cloudListId: team.id });
  });

  it("finds a Space's Cloud team: the linked one, else the team of the same name", () => {
    const [odk, lab] = HUB_SPACES;
    const team = CLOUD_LISTS.find((list) => list.kind === "team" && list.name.trim().toLowerCase() === "odk");
    expect(team).toBeTruthy();
    expect(cloudTeamIdOfSpace(odk, CLOUD_LISTS)).toBe(team!.id);
    expect(cloudTeamIdOfSpace({ ...odk, cloud_list_id: "team-linked" }, CLOUD_LISTS)).toBe("team-linked");
    expect(cloudTeamIdOfSpace(lab, CLOUD_LISTS)).toBeNull();
    expect(cloudTeamIdOfSpace(odk, [])).toBeNull();
  });

  it("derives Org name from the Cloud Org, then the Hub's name, then localized default", () => {
    expect(
      deriveActiveOrgName({
        customOrgName: "我的工作室",
        cloudLists: CLOUD_LISTS,
        isZh: true,
      }),
    ).toBe("Zalify");
    expect(
      deriveActiveOrgName({
        customOrgName: "我的工作室",
        cloudLists: [],
        isZh: true,
      }),
    ).toBe("我的工作室");
    expect(
      deriveActiveOrgName({
        customOrgName: null,
        cloudLists: CLOUD_LISTS,
        isZh: true,
      }),
    ).toBe("Zalify");
    expect(
      deriveActiveOrgName({
        customOrgName: null,
        cloudLists: [],
        isZh: true,
      }),
    ).toBe("我的总部");
  });

  it("filters agents by Org overview or UnifiedSpace", () => {
    const spaces = deriveUnifiedSpaces(HUB_SPACES, CLOUD_LISTS);
    const agents: PrecisionAgentMember[] = [
      {
        id: "a1",
        terminalId: "t1",
        machineId: "m1",
        name: "ODK开发",
        status: "working",
        spaceId: "sp-odk",
      },
      {
        id: "a2",
        terminalId: "t2",
        machineId: "m1",
        name: "实验助手",
        status: "idle",
        spaceId: "sp-lab",
      },
    ];
    expect(filterAgentsByUnifiedScope(agents, ORG_OVERVIEW_SCOPE_ID, spaces)).toHaveLength(2);
    expect(filterAgentsByUnifiedScope(agents, "sp-odk", spaces).map((a) => a.id)).toEqual(["a1"]);
  });

  it("includes task-assigned conversations matching the Cloud Space key even when the Bot belongs to another Space", () => {
    const spaces = deriveUnifiedSpaces(HUB_SPACES, CLOUD_LISTS);
    const threads: LocalAgentTaskRecord[] = [
      {
        id: "t-zal-binding",
        ref: "ODK-60",
        title: "Acme",
        cwd: "~/Zalify",
        machineId: "m1",
        agentKind: "claude",
        status: "in-progress",
        createdAt: 1000,
        updatedAt: 2000,
        cloudBinding: { cloudRef: "ZAL-363", listKey: "ZAL", taskId: "t-zal-binding" },
      },
      {
        id: "t-zal-title",
        ref: "ODK-61",
        title: "ZAL-365 排查 flow 编辑器",
        cwd: "~/Zalify",
        machineId: "m1",
        agentKind: "claude",
        status: "in-progress",
        createdAt: 1000,
        updatedAt: 2000,
      },
      {
        id: "t-can",
        ref: "ODK-62",
        title: "CAN-45 提取视频提示词",
        cwd: "~/Canvas",
        machineId: "m1",
        agentKind: "claude",
        status: "in-progress",
        createdAt: 1000,
        updatedAt: 2000,
        cloudBinding: { cloudRef: "CAN-45", listKey: "CAN", taskId: "t-can" },
      },
    ];
    const filtered = filterThreadsByUnifiedScope(
      threads,
      "cloud:team-growth",
      [],
      spaces,
    );
    expect(filtered.map((t) => t.id)).toEqual(["t-zal-binding", "t-zal-title"]);
  });
});
