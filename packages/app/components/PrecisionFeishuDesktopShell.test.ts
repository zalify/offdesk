import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { I18nProvider } from "@/lib/i18n";
import {
  createLocalTaskRefStore,
  createMemoryStorage,
} from "@/lib/localTaskRefs";
import {
  PrecisionDesktopShell,
  type PrecisionAgentMember,
} from "./PrecisionDesktopShell.web";
import { PrecisionAgentList } from "./PrecisionAgentList.web";

function makeRecord(
  overrides: Partial<LocalAgentTaskRecord> &
    Pick<LocalAgentTaskRecord, "id" | "ref">,
): LocalAgentTaskRecord {
  return {
    title: "Build 3-column Feishu shell",
    cwd: "/srv/offdesk",
    machineId: "mac-studio",
    agentKind: "claude",
    status: "in-progress",
    createdAt: 1_000,
    updatedAt: 2_000,
    ...overrides,
  };
}

const sampleAgent: PrecisionAgentMember = {
  id: "bot-ops",
  terminalId: "term-ops-main",
  sessionIds: ["term-ops-main", "term-ops-sub"],
  machineId: "mac-studio",
  name: "运营助手",
  role: "独立站增长与复盘",
  status: "working",
  unread: true,
  spaceId: "sp-growth",
};

const waitingAgent: PrecisionAgentMember = {
  id: "bot-deploy",
  terminalId: "term-deploy",
  sessionIds: ["term-deploy"],
  machineId: "mac-studio",
  name: "发布管家",
  status: "waiting",
  waitingCount: 1,
  unread: false,
  spaceId: "sp-infra",
};

const sampleSpaces = [
  {
    id: "sp-growth",
    name: "独立站增长",
    kind: "local" as const,
    color: "#2563eb",
    localSpaceId: "sp-growth",
    cloudListId: null,
    cloudListKey: null,
    orgId: null,
    orgName: null,
    orgSlug: null,
    openTaskCount: 2,
  },
  {
    id: "sp-infra",
    name: "基础架构",
    kind: "local" as const,
    color: "#059669",
    localSpaceId: "sp-infra",
    cloudListId: null,
    cloudListKey: null,
    orgId: null,
    orgName: null,
    orgSlug: null,
    openTaskCount: 1,
  },
];

describe("PrecisionDesktopShell Feishu 3-column mode", () => {
  it("has the account and four pages in the rail, a count on 消息, and settings behind the avatar", () => {
    const store = createLocalTaskRefStore({ storage: createMemoryStorage() });
    store.allocate({
      sessionId: "term-ops-main",
      title: "运营助手主会话",
      cwd: "/srv/offdesk",
      machineId: "mac-studio",
      agentKind: "claude",
      status: "in-progress",
    });

    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDesktopShell, {
          taskRefStore: store,
          activeNav: "chat",
          agents: [sampleAgent, waitingAgent],
          unifiedSpaces: sampleSpaces,
          onSelectSpace: () => {},
          onNewChat: () => {},
          onNewAgent: () => {},
          onCreateSpace: async () => undefined,
          renderChat: () => createElement("div", { "data-slot": "chat" }, "ok"),
        }),
      }),
    );

    expect(html).toContain('data-testid="precision-sidebar"');
    expect(html).toContain('data-testid="precision-nav-chat"');
    expect(html).not.toContain('data-testid="messages-agents"');
    expect(html).not.toContain('data-testid="message-pins"');
    expect(html).not.toContain('data-testid="messages-filters"');
    expect(html).toContain('data-testid="precision-nav-tasks"');
    expect(html).toContain('data-testid="precision-nav-docs"');
    expect(html).toContain('data-testid="precision-nav-files"');
    expect(html).toContain('data-testid="precision-nav-chat-badge"');
    // Settings and feedback open from the avatar
    expect(html).toContain('data-testid="precision-org-space-trigger"');
    expect(html).not.toContain('data-testid="precision-nav-settings"');
  });

  it("lists agents' conversations and regular chats on activeNav='chat'", () => {
    const botPrimary = makeRecord({
      id: "term-ops-main",
      ref: "ODK-1",
      title: "运营助手",
      updatedAt: 5_000,
    });
    const botSubSession = makeRecord({
      id: "term-ops-sub",
      ref: "ODK-2",
      title: "黑五落地页复盘",
      updatedAt: 4_500,
    });
    const regularChat = makeRecord({
      id: "term-adhoc",
      ref: "ODK-3",
      title: "临时排查 Nginx 502",
      updatedAt: 4_000,
    });

    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDesktopShell, {
          activeNav: "chat",
          threads: [botPrimary, botSubSession, regularChat],
          agents: [sampleAgent],
          unifiedSpaces: sampleSpaces,
          onSelectSpace: () => {},
          onNewChat: () => {},
          onNewAgent: () => {},
          onCreateSpace: async () => undefined,
          renderChat: ({ activeThread }) =>
            createElement(
              "div",
              { "data-slot": "chat" },
              activeThread?.id ?? "none",
            ),
        }),
      }),
    );

    expect(html).toContain('data-testid="precision-message-column"');
    expect(html).toContain('data-testid="precision-org-space-trigger"');
    expect(html).toContain('data-testid="precision-cmdk-trigger"');
    expect(html).toContain('data-testid="messages-more"');
    expect(html).toContain('data-testid="message-list"');
    // The agent is over the list; its other chat and regular chats are rows in one stream
    expect(html).toContain('data-testid="message-agents-bot-ops"');
    expect(html).not.toContain('data-testid="message-row-term-ops-main"');
    // Its side chat, long quiet, is put away under the list
    expect(html).toContain('data-testid="message-section-__older__"');
    expect(html).not.toContain('data-testid="message-row-term-ops-sub"');
    expect(html).toContain('data-testid="message-row-term-adhoc"');
  });

  it("starts with the side panel closed", () => {
    const botPrimary = makeRecord({
      id: "term-ops-main",
      ref: "ODK-1",
      title: "运营助手",
      updatedAt: 5_000,
    });
    const deployThread = makeRecord({
      id: "term-deploy",
      ref: "ODK-2",
      title: "生产发版审批",
      updatedAt: 4_000,
    });

    let receivedStageOpen: boolean | undefined;

    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDesktopShell, {
          activeNav: "chat",
          activeThreadId: "term-ops-main",
          pinnedThreadIds: ["term-ops-main", "term-deploy"],
          threads: [botPrimary, deployThread],
          agents: [sampleAgent, waitingAgent],
          unifiedSpaces: sampleSpaces,
          onSelectSpace: () => {},
          renderChat: ({ activeThread, stageOpen }) => {
            receivedStageOpen = stageOpen;
            return createElement(
              "div",
              { "data-slot": "chat" },
              activeThread?.id ?? "none",
            );
          },
          renderTaskDoc: () =>
            createElement("div", { "data-slot": "stage-doc" }, "stage"),
        }),
      }),
    );

    // The side panel starts closed, and the chat has the width
    expect(receivedStageOpen).toBe(false);
    // Agents are over the list, so pinning their own chats makes no section
    expect(html).toContain('data-testid="message-agents-bot-ops"');
    expect(html).not.toContain('data-testid="message-section-__pinned__"');
    expect(html).not.toContain('data-testid="precision-live-stage"');
    expect(html).toContain("odk-shell-chat--expanded");
  });

  it("leaves Column 2 to the tasks page itself, shows the full Team roster for bots, and collapses Column 2 for docs/files/settings", () => {
    const tasksHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDesktopShell, {
          activeNav: "tasks",
          threads: [],
          renderMultiList: () => createElement("div", { "data-slot": "tasks-main" }, "tasks"),
        }),
      }),
    );
    expect(tasksHtml).toContain('data-slot="tasks-main"');
    expect(tasksHtml).not.toContain(
      'data-testid="precision-message-column"',
    );

    const botsHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDesktopShell, {
          activeNav: "bots",
          threads: [],
          agents: [sampleAgent],
          renderAgentWorkspace: ({ agent }) =>
            createElement("div", null, agent.name),
        }),
      }),
    );
    expect(botsHtml).toContain('data-testid="precision-sidebar"');
    // Merged Messages + Team keeps Column 2 alongside Manage Team / Ops view
    expect(botsHtml).toContain('data-testid="precision-message-column"');
    expect(botsHtml).toContain("运营助手");

    for (const nav of ["docs", "files", "settings"] as const) {
      const fullWidthHtml = renderToStaticMarkup(
        createElement(I18nProvider, {
          initialPreference: "zh-CN",
          children: createElement(PrecisionDesktopShell, {
            activeNav: nav,
            threads: [],
            renderTaskDoc: () => createElement("div", null, "slot-docs"),
            renderFiles: () => createElement("div", null, "slot-files"),
            renderSettings: () => createElement("div", null, "slot-settings"),
          }),
        }),
      );
      expect(fullWidthHtml).toContain('data-testid="precision-sidebar"');
      expect(fullWidthHtml).not.toContain(
        'data-testid="precision-message-column"',
      );
      expect(fullWidthHtml).toContain(`data-testid="precision-view-${nav}"`);
    }
  });

  it("lists agents in their groups, each with what it is doing", () => {
    const coreAgentOnline: PrecisionAgentMember = {
      ...sampleAgent,
      id: "bot-core-1",
      name: "架构总控",
      group: "核心中台",
      status: "working",
      unread: true,
    };
    const coreAgentWaiting: PrecisionAgentMember = {
      ...waitingAgent,
      id: "bot-core-2",
      name: "发版官",
      group: "核心中台",
      status: "waiting",
      waitingCount: 1,
      unread: true,
      dueAt: "2020-01-01",
      dueLabel: "交期",
    };
    const ungroupedOffline: PrecisionAgentMember = {
      id: "bot-default-1",
      terminalId: "term-default-1",
      machineId: "mac-studio",
      name: "默认归档员",
      status: "offline",
      sleepState: "hibernated",
      unread: false,
      dueAt: "2020-01-01",
      dueLabel: "交期",
    };

    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionAgentList, {
          agents: [coreAgentOnline, coreAgentWaiting, ungroupedOffline],
          onSelectAgent: () => {},
          defaultCollapsedMap: { "team:核心中台": true },
        }),
      }),
    );

    expect(html).toContain('data-testid="agent-list"');
    expect(html).toContain('data-testid="agent-group-核心中台-heading"');
    expect(html).not.toContain('data-testid="agent-row-bot-core-1"');
    expect(html).toContain('data-testid="agent-row-bot-default-1"');
    expect(html).toContain("空闲");
    // An agent's deadline shows once it is near or past
    expect(html).toContain('data-testid="agent-due-bot-default-1"');
    expect(html).not.toContain("hibernated");
  });

  it("keeps archived agents at the end of the list, each with a way back", () => {
    const archivedBot: PrecisionAgentMember = {
      id: "bot-archived-1",
      terminalId: "",
      machineId: "mac-studio",
      name: "旧版客服助手",
      handle: "legacy-cs",
      role: "客服",
      status: "offline",
      archivedAt: 1_766_620_800_000,
    };

    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionAgentList, {
          agents: [sampleAgent],
          onSelectAgent: () => {},
          archivedAgents: [archivedBot],
          onRestoreAgent: async () => {},
          defaultCollapsedMap: { "team:__archived": false },
        }),
      }),
    );

    expect(html).toContain('data-testid="agent-group-archived"');
    expect(html).toContain(
      'data-testid="agent-archived-bot-archived-1"',
    );
    expect(html).toContain("旧版客服助手");
    expect(html).toContain(
      'data-testid="agent-restore-bot-archived-1"',
    );
    expect(html).toContain("恢复");
  });
});
