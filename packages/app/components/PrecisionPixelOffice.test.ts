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
import {
  PIXEL_OFFICE_ALL_SPACE_ID,
  PIXEL_OFFICE_UNASSIGNED_SPACE_ID,
  PrecisionPixelOffice,
  computeOfficeAgentCounts,
  computePixelAgentSeat,
  filterAgentsBySpace,
  sortAgentsByPriority,
} from "./PrecisionPixelOffice.web";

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

describe("PrecisionPixelOffice pure helpers", () => {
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

  it("places working/waiting agents at desks and idle/offline agents in the lounge", () => {
    const workingSeat = computePixelAgentSeat(0, "working");
    const waitingSeat = computePixelAgentSeat(1, "waiting");
    const idleSeat = computePixelAgentSeat(2, "idle");
    const offlineSeat = computePixelAgentSeat(3, "offline");

    expect(workingSeat.inLounge).toBe(false);
    expect(waitingSeat.inLounge).toBe(false);
    expect(idleSeat.inLounge).toBe(true);
    expect(offlineSeat.inLounge).toBe(true);
    expect(idleSeat.agentX).toBeGreaterThan(workingSeat.deskX);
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

describe("PrecisionPixelOffice SSR rendering", () => {
  it("renders Space chips, status summary, Master-Detail roster, and embedded workspace", () => {
    const html = renderToStaticMarkup(
      createElement(TestProviders, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionPixelOffice, {
          agents: AGENTS,
          spaces: SPACES,
          renderAgentWorkspace: ({ agent }) =>
            createElement("div", { "data-testid": `ws-${agent.id}` }, agent.name),
          onOpenAgentWorkspace: () => {},
          onOpenAgentChat: () => {},
        }),
      }),
    );

    expect(html).toContain('data-testid="precision-pixel-office"');
    expect(html).toContain('data-testid="pixel-office-space-all"');
    expect(html).toContain('data-testid="pixel-office-space-space-odk"');
    expect(html).toContain('data-testid="pixel-office-space-space-zalify"');
    expect(html).toContain('data-testid="pixel-office-ops-toggle"');
    expect(html).toContain('data-testid="agents-workbench-roster"');
    expect(html).toContain('data-testid="agents-workbench-divider"');
    expect(html).toContain('data-testid="agents-workbench-detail"');
    expect(html).toContain('data-testid="ws-bot-pm"');
    expect(html).toContain("ODK开发");
    expect(html).toContain("销售");
    expect(html).toContain("离线");
    expect(html).not.toContain("bg-emerald-500/12");
  });

  it("omits right detail column in compact phone mode", () => {
    const html = renderToStaticMarkup(
      createElement(TestProviders, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionPixelOffice, {
          compact: true,
          agents: AGENTS,
          spaces: SPACES,
          onOpenAgentWorkspace: () => {},
          onOpenAgentChat: () => {},
        }),
      }),
    );

    expect(html).toContain('data-testid="pixel-office-roster-bot-pm"');
    expect(html).toContain('data-testid="pixel-office-ops-toggle"');
    expect(html).not.toContain('data-testid="agents-workbench-detail"');
  });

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

  it("aligns roster chat count with rendered threads and displays Sleeping badge for hibernated bots", () => {
    const sleepingAgent: PrecisionAgentMember = {
      id: "bot-webmux",
      terminalId: "term-webmux-primary",
      machineId: "mac-1",
      name: "webmux 开发",
      handle: "webmux",
      role: "核心研发",
      status: "idle",
      sleepState: "hibernated",
      machineOnline: true,
      spaceId: "space-odk",
      sessionIds: ["term-webmux-primary", "term-stale-ghost"],
    };
    const renderedThreads: LocalAgentTaskRecord[] = [
      {
        id: "term-webmux-primary",
        ref: "ODK-12",
        title: "New chat",
        cwd: "/srv/webmux",
        machineId: "mac-1",
        agentKind: "claude",
        status: "not-started",
        createdAt: 1_000,
        updatedAt: 2_000,
      },
    ];

    const officeHtml = renderToStaticMarkup(
      createElement(TestProviders, {
        initialPreference: "en-US",
        children: createElement(PrecisionPixelOffice, {
          agents: [sleepingAgent],
          spaces: SPACES,
          threads: renderedThreads,
          renderAgentWorkspace: ({ agent }) =>
            createElement(PrecisionAgentWorkspace, {
              agent,
              threads: renderedThreads,
              onOpenThread: () => {},
              onStartNewSession: () => {},
            }),
          onOpenAgentWorkspace: () => {},
          onOpenAgentChat: () => {},
        }),
      }),
    );

    // Roster count must strictly match rendered threads (1 chat), NOT sessionIds.length (2 chats)
    expect(officeHtml).toContain("1 chat");
    expect(officeHtml).not.toContain("2 chats");
    // Hibernated bot on online machine shows Sleeping (not Offline) in both roster & workspace card
    expect(officeHtml).toContain("Sleeping");
    expect(officeHtml).toContain(
      'data-testid="agent-session-sleeping-term-webmux-primary"',
    );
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
