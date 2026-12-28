import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord, SpaceInfo } from "@offdesk/shared";
import { TestProviders } from "@/lib/testProviders";
import { mergeTranscriptMessages } from "@/lib/terminalTranscriptApi";
import {
  getAgentAvatarPref,
  setAgentAvatarPref,
} from "@/lib/agentAvatarPrefs";
import { PrecisionAgentWorkspace } from "./PrecisionAgentWorkspace.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import { agentStateLabel, PrecisionAgentPage } from "./PrecisionAgentPage.web";
import {
  PIXEL_OFFICE_ALL_SPACE_ID,
  PIXEL_OFFICE_UNASSIGNED_SPACE_ID,
  computeOfficeAgentCounts,
  filterAgentsBySpace,
  sortAgentsByPriority,
} from "@/lib/agentThreads";

const SPACES: SpaceInfo[] = [
  {
    id: "space-odk",
    name: "ODK",
    color: "#2563eb",
    sort_order: 0,
    created_at: 1000,
    updated_at: 1000,
  },
  {
    id: "space-zalify",
    name: "Zalify",
    color: "#059669",
    sort_order: 1,
    created_at: 1000,
    updated_at: 1000,
  },
];

const AGENTS: PrecisionAgentMember[] = [
  {
    id: "bot-odk",
    terminalId: "term-1",
    machineId: "mac-1",
    name: "ODK开发",
    handle: "odk",
    role: "全栈主程",
    status: "working",
    spaceId: "space-odk",
  },
  {
    id: "bot-pm",
    terminalId: "term-2",
    machineId: "mac-1",
    name: "ODK PM",
    handle: "odk-pm",
    role: "产品经理",
    status: "waiting",
    spaceId: "space-odk",
  },
  {
    id: "bot-sales",
    terminalId: "term-3",
    machineId: "mac-1",
    name: "销售",
    handle: "zalify-sales-en",
    role: "独立站增长报价",
    status: "idle",
    spaceId: "space-zalify",
  },
  {
    id: "bot-free",
    terminalId: "term-4",
    machineId: "mac-1",
    name: "临时助手",
    status: "offline",
    spaceId: null,
  },
];

describe("agents and their conversations", () => {
  it("isolates agents by Space ID, All Spaces, and Unassigned", () => {
    expect(filterAgentsBySpace(AGENTS, PIXEL_OFFICE_ALL_SPACE_ID)).toHaveLength(4);
    expect(
      filterAgentsBySpace(AGENTS, "space-odk").map((a) => a.id),
    ).toEqual(["bot-odk", "bot-pm"]);
    expect(
      filterAgentsBySpace(AGENTS, "space-zalify").map((a) => a.id),
    ).toEqual(["bot-sales"]);
    expect(
      filterAgentsBySpace(AGENTS, PIXEL_OFFICE_UNASSIGNED_SPACE_ID).map((a) => a.id),
    ).toEqual(["bot-free"]);
  });

  it("computes working, waiting, idle, and offline agent counts", () => {
    expect(computeOfficeAgentCounts(AGENTS)).toEqual({
      working: 1,
      waiting: 1,
      idle: 1,
      offline: 1,
      total: 4,
    });
  });

  it("sorts agents by waiting > working > idle > offline priority", () => {
    const ordered = sortAgentsByPriority(AGENTS);
    expect(ordered.map((a) => a.id)).toEqual([
      "bot-pm",
      "bot-odk",
      "bot-sales",
      "bot-free",
    ]);
  });
});

describe("PrecisionAgentWorkspace", () => {
  it("renders unified workspace header with edit, archive, and custom avatar emoji", () => {
    setAgentAvatarPref("bot-odk", { emoji: "🚀", color: "blue" });
    expect(getAgentAvatarPref("bot-odk")).toEqual({ emoji: "🚀", color: "blue" });
    const html = renderToStaticMarkup(
      createElement(TestProviders, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionAgentWorkspace, {
          agent: AGENTS[0],
          threads: [],
          onOpenThread: () => {},
          onStartNewSession: () => {},
          onAgentUpdated: () => {},
          onArchiveAgent: () => {},
        }),
      }),
    );

    expect(html).toContain('data-testid="agent-workspace-edit-btn"');
    expect(html).toContain('data-testid="agent-workspace-archive-btn"');
    expect(html).toContain("🚀");
    setAgentAvatarPref("bot-odk", null);
  });
});

describe("PrecisionAgentPage", () => {
  const render = (agent: PrecisionAgentMember, threads: LocalAgentTaskRecord[]) =>
    renderToStaticMarkup(
      createElement(TestProviders, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionAgentPage, {
          agent,
          threads,
          onOpenChat: () => {},
          onOpenThread: () => {},
          onOpenProfile: () => {},
        }),
      }),
    );
  const thread = (id: string, title: string): LocalAgentTaskRecord =>
    ({ id, ref: `ODK-${id}`, title, status: "in-progress", createdAt: 1000, updatedAt: 2000 }) as LocalAgentTaskRecord;

  it("lists only the agent's own conversations, its main one first, and says what it is doing", () => {
    const agent = { ...AGENTS[0], sessionIds: ["term-1", "term-9"], sessionTaskRefs: { "term-9": "OFF-9" } };
    const html = render(agent, [thread("term-9", "修任务列表"), thread("term-1", "主线"), thread("term-2", "别人的")]);
    expect(html).toContain('data-testid="agent-page-chat-term-1"');
    expect(html).toContain('data-testid="agent-page-chat-term-9"');
    expect(html).not.toContain('data-testid="agent-page-chat-term-2"');
    expect(html.indexOf("agent-page-chat-term-1")).toBeLessThan(html.indexOf("agent-page-chat-term-9"));
    expect(html).toContain("主对话");
    expect(html).toContain("OFF-9");
    expect(html).toContain("1 件在做");
    expect(html).toContain('data-testid="agent-page-open-chat"');
  });

  it("says in words when it waits, sleeps or is offline", () => {
    expect(agentStateLabel(AGENTS[1], 0, true).text).toBe("等你拍板");
    expect(agentStateLabel({ ...AGENTS[2], sleepState: "hibernated" }, 0, true).text).toBe("休眠，发消息会唤醒");
    expect(agentStateLabel(AGENTS[3], 0, false).text).toBe("Offline");
    expect(agentStateLabel(AGENTS[2], 0, true).text).toBe("空闲");
  });
});

describe("mergeTranscriptMessages optimistic assign pruning", () => {
  it("prunes optimistic task-assign user bubble when confirmed message appends Bot dossier", () => {
    const prompt = "请处理任务 ODK-1：用 Cmd+N / Cmd+T 快捷新建对话和新建任务";
    const merged = mergeTranscriptMessages(
      [
        {
          id: "optimistic-assign-1000",
          role: "user",
          text: prompt,
          at_ms: 1000,
        },
      ],
      [
        {
          id: "128:0",
          role: "user",
          text: `${prompt}\n\n---\n\n# 你是 Bot「ODK开发」（@odk）`,
          at_ms: 1200,
        },
      ],
    );

    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe("128:0");
  });
});
