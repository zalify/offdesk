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

  it("collapses search bar in compact phone mode by default and respects hideCompactNewButton & compactSearchOpen", () => {
    // Default compact mode with onNewAgent: hides full search row, shows inline search toggle + New inside status strip
    const collapsedHtml = renderToStaticMarkup(
      createElement(TestProviders, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionPixelOffice, {
          compact: true,
          agents: AGENTS,
          spaces: SPACES,
          onNewAgent: () => {},
          onOpenAgentWorkspace: () => {},
          onOpenAgentChat: () => {},
        }),
      }),
    );
    expect(collapsedHtml).not.toContain('data-testid="agents-roster-search-row"');
    expect(collapsedHtml).toContain('data-testid="pixel-office-compact-search-toggle"');
    expect(collapsedHtml).toContain('data-testid="pixel-office-new-agent"');
    expect(collapsedHtml).toContain("h-10");
    expect(collapsedHtml).toContain("pr-2");
    expect(collapsedHtml).toContain(">看板<");

    // When hideCompactNewButton is true (parent mobile header hosts Search & + New): omits both search row and inline buttons
    const headerHostedHtml = renderToStaticMarkup(
      createElement(TestProviders, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionPixelOffice, {
          compact: true,
          hideCompactNewButton: true,
          compactSearchOpen: false,
          agents: AGENTS,
          spaces: SPACES,
          onNewAgent: () => {},
          onOpenAgentWorkspace: () => {},
          onOpenAgentChat: () => {},
        }),
      }),
    );
    expect(headerHostedHtml).not.toContain('data-testid="agents-roster-search-row"');
    expect(headerHostedHtml).not.toContain('data-testid="pixel-office-compact-search-toggle"');
    expect(headerHostedHtml).not.toContain('data-testid="pixel-office-new-agent"');

    // When compactSearchOpen is true: reveals search input row (still respecting hideCompactNewButton)
    const searchOpenHtml = renderToStaticMarkup(
      createElement(TestProviders, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionPixelOffice, {
          compact: true,
          hideCompactNewButton: true,
          compactSearchOpen: true,
          agents: AGENTS,
          spaces: SPACES,
          onNewAgent: () => {},
          onOpenAgentWorkspace: () => {},
          onOpenAgentChat: () => {},
        }),
      }),
    );
    expect(searchOpenHtml).toContain('data-testid="agents-roster-search-row"');
    expect(searchOpenHtml).toContain('data-testid="agents-roster-search"');
    expect(searchOpenHtml).not.toContain('data-testid="pixel-office-new-agent"');
  });

  it("renders Focus chip, pin/unread badges, and folds older sub-sessions behind a 1-line expand toggle in compact mode", () => {
    const busyBot: PrecisionAgentMember = {
      id: "bot-busy",
      terminalId: "t-1",
      machineId: "mac-1",
      name: "架构主程",
      role: "核心开发",
      status: "working",
      unread: true,
      spaceId: "space-odk",
      sessionIds: ["t-1", "t-2", "t-3", "t-4", "t-5", "t-6", "t-7", "t-8", "t-9"],
    };
    const manyThreads: LocalAgentTaskRecord[] = Array.from(
      { length: 9 },
      (_, i) => ({
        id: `t-${i + 1}`,
        ref: `ODK-${i + 1}`,
        title: `Topic ${i + 1}`,
        cwd: "/srv/webmux",
        machineId: "mac-1",
        agentKind: "claude" as const,
        status: i === 0 ? ("in-progress" as const) : ("done" as const),
        createdAt: 10_000 - i * 1_000,
        updatedAt: 10_000 - i * 1_000,
      }),
    );

    const html = renderToStaticMarkup(
      createElement(TestProviders, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionPixelOffice, {
          compact: true,
          agents: [busyBot, AGENTS[2]],
          spaces: SPACES,
          selectedSpaceId: "space-odk",
          threads: manyThreads,
          pinnedThreadIds: ["t-1", "t-6"],
          onTogglePinThread: () => {},
          onOpenAgentWorkspace: () => {},
          onOpenAgentChat: () => {},
        }),
      }),
    );

    // Focus chip appears because we have pinned + unread bots
    expect(html).toContain('data-testid="pixel-office-status-focus"');
    expect(html).toContain("聚焦");
    // Pinned Bot & Unread dot rendered
    expect(html).toContain('data-testid="pixel-office-agent-pinned-bot-busy"');
    expect(html).toContain('data-testid="pixel-office-agent-unread-bot-busy"');
    // Expanded tree keeps primary (t-1), pinned (t-6), and top recent up to 3 (t-2) -> 3 visible, 6 hidden
    expect(html).toContain('data-testid="pixel-office-tree-bot-busy"');
    expect(html).toContain('data-testid="pixel-office-tree-thread-t-1"');
    expect(html).toContain('data-testid="pixel-office-tree-thread-t-2"');
    expect(html).toContain('data-testid="pixel-office-tree-thread-t-6"');
    expect(html).toContain('data-testid="pixel-office-tree-pinned-t-6"');
    expect(html).not.toContain('data-testid="pixel-office-tree-thread-t-9"');
    expect(html).toContain('data-testid="pixel-office-tree-more-bot-busy"');
    expect(html).toContain("展开其余 6 条历史会话");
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
