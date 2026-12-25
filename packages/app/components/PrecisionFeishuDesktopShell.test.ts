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
  DESKTOP_SHELL_MODE_STORAGE_KEY,
  PrecisionDesktopShell,
  type PrecisionAgentMember,
} from "./PrecisionDesktopShell.web";
import { PrecisionFeishuStreamColumn } from "./PrecisionFeishuRail.web";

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
  it("exports the localStorage persistence key for desktop shell mode", () => {
    expect(DESKTOP_SHELL_MODE_STORAGE_KEY).toBe("odk:desktop-shell-mode:v1");
  });

  it("renders 56px PrecisionFeishuRail with all nav testids, unread badge, utilities, and Classic toggle", () => {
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
          defaultDesktopShellMode: "feishu",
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

    expect(html).toContain('data-desktop-shell-mode="feishu"');
    expect(html).toContain('data-testid="precision-feishu-rail"');
    expect(html).toContain('data-testid="precision-nav-chat"');
    expect(html).toContain('data-testid="precision-feishu-tab-stream"');
    expect(html).toContain('data-testid="precision-feishu-tab-team"');
    expect(html).toContain('data-testid="precision-nav-bots"');
    expect(html).toContain('data-testid="precision-nav-tasks"');
    expect(html).toContain('data-testid="precision-nav-docs"');
    expect(html).toContain('data-testid="precision-nav-files"');
    expect(html).toContain('data-testid="precision-nav-chat-unread-count"');
    expect(html).toContain('data-testid="precision-relay-pill"');
    expect(html).toContain('data-testid="precision-nav-feedback"');
    expect(html).toContain('data-testid="desktop-shell-mode-toggle"');
    expect(html).toContain('data-testid="precision-nav-settings"');
    // Classic inset sidebar is NOT mounted in Feishu mode
    expect(html).not.toContain('data-testid="precision-sidebar"');
    expect(html).not.toContain('data-testid="precision-global-create-split"');
  });

  it("renders full-height PrecisionSidebarInbox in Column 2 with Bot sessions and regular chats on activeNav='chat'", () => {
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
          defaultDesktopShellMode: "feishu",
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

    expect(html).toContain('data-testid="precision-feishu-stream-column"');
    expect(html).toContain('data-testid="precision-org-space-trigger"');
    expect(html).toContain('data-testid="precision-cmdk-trigger"');
    expect(html).toContain('data-testid="precision-feishu-create-trigger"');
    expect(html).toContain('data-testid="desktop-im-inbox"');
    // All Bot primary, Bot sub-session, and regular chats are present in the unified stream
    expect(html).toContain('data-testid="desktop-im-row-term-ops-main"');
    expect(html).toContain('data-testid="desktop-im-row-term-ops-sub"');
    expect(html).toContain('data-testid="desktop-im-row-term-adhoc"');
  });

  it("omits duplicate top pinned tabs and top space strip, keeps right stage closed by default, and hides bot session tabs", () => {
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

    let receivedHideBotSessionTabs: boolean | undefined;
    let receivedStageOpen: boolean | undefined;

    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "feishu",
          activeNav: "chat",
          activeThreadId: "term-ops-main",
          defaultStageOpen: true,
          pinnedThreadIds: ["term-ops-main", "term-deploy"],
          threads: [botPrimary, deployThread],
          agents: [sampleAgent, waitingAgent],
          unifiedSpaces: sampleSpaces,
          onSelectSpace: () => {},
          renderChat: ({ activeThread, stageOpen, hideBotSessionTabs }) => {
            receivedStageOpen = stageOpen;
            receivedHideBotSessionTabs = hideBotSessionTabs;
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

    // No duplicate pinned tab strip or top space strip in Feishu mode
    expect(html).not.toContain('data-testid="precision-pinned-threads-bar"');
    expect(html).not.toContain('data-testid="pinned-thread-tab-term-ops-main"');
    expect(html).not.toContain('data-testid="pinned-thread-tab-term-deploy"');
    expect(html).not.toContain('data-testid="precision-top-space-strip"');
    // Attention jump button still available for quick unread navigation
    expect(html).toContain('data-testid="precision-next-attention-btn"');
    // Right stage panel is collapsed by default in Feishu mode
    expect(receivedStageOpen).toBe(false);
    expect(html).not.toContain('data-testid="precision-live-stage"');
    expect(html).toContain("odk-shell-chat--expanded");
    // Sub-session tab strip is hidden in Feishu mode to keep a single clean header
    expect(receivedHideBotSessionTabs).toBe(true);
    // Redundant breadcrumb bar is not rendered
    expect(html).not.toContain('data-testid="agent-thread-breadcrumb"');
  });

  it("shows Tasks sidebar in Column 2 for tasks, full Team roster for bots, and collapses Column 2 for docs/files/settings", () => {
    const tasksHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "feishu",
          activeNav: "tasks",
          threads: [],
          renderTasksSidebar: () =>
            createElement("div", { "data-slot": "tasks-nav" }, "lists"),
          renderMultiList: () =>
            createElement("div", { "data-slot": "tasks-main" }, "board"),
        }),
      }),
    );
    expect(tasksHtml).toContain('data-testid="precision-feishu-tasks-column"');
    expect(tasksHtml).toContain('data-slot="tasks-nav"');
    expect(tasksHtml).toContain('data-slot="tasks-main"');
    expect(tasksHtml).not.toContain(
      'data-testid="precision-feishu-stream-column"',
    );

    const botsHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "feishu",
          activeNav: "bots",
          threads: [],
          agents: [sampleAgent],
          renderAgentWorkspace: ({ agent }) =>
            createElement("div", null, agent.name),
        }),
      }),
    );
    expect(botsHtml).toContain('data-testid="precision-feishu-rail"');
    // Merged Messages + Team keeps Column 2 alongside Manage Team / Ops view
    expect(botsHtml).toContain('data-testid="precision-feishu-stream-column"');
    expect(botsHtml).toContain("运营助手");

    for (const nav of ["docs", "files", "settings"] as const) {
      const fullWidthHtml = renderToStaticMarkup(
        createElement(I18nProvider, {
          initialPreference: "zh-CN",
          children: createElement(PrecisionDesktopShell, {
            defaultDesktopShellMode: "feishu",
            activeNav: nav,
            threads: [],
            renderTaskDoc: () => createElement("div", null, "slot-docs"),
            renderFiles: () => createElement("div", null, "slot-files"),
            renderSettings: () => createElement("div", null, "slot-settings"),
          }),
        }),
      );
      expect(fullWidthHtml).toContain('data-testid="precision-feishu-rail"');
      expect(fullWidthHtml).not.toContain(
        'data-testid="precision-feishu-stream-column"',
      );
      expect(fullWidthHtml).not.toContain(
        'data-testid="precision-feishu-tasks-column"',
      );
      expect(fullWidthHtml).toContain(`data-testid="precision-view-${nav}"`);
    }
  });

  it("exposes the 1-click shell mode toggle in Classic mode as well", () => {
    const classicHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "classic",
          activeNav: "chat",
          threads: [],
        }),
      }),
    );
    expect(classicHtml).toContain('data-desktop-shell-mode="classic"');
    expect(classicHtml).toContain('data-testid="precision-sidebar"');
    expect(classicHtml).toContain('data-testid="desktop-shell-mode-toggle"');
    expect(classicHtml).not.toContain('data-testid="precision-feishu-rail"');
  });

  it("renders QQ collapsible Team group drawers with online/total counters and collapsed alert/due rollups", () => {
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
    };

    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionFeishuStreamColumn, {
          unifiedSpaces: sampleSpaces,
          activeSpaceId: "__all__",
          allAgents: [coreAgentOnline, coreAgentWaiting, ungroupedOffline],
          scopedAgents: [coreAgentOnline, coreAgentWaiting, ungroupedOffline],
          threads: [],
          botGroups: [],
          pinnedThreadIds: [],
          onTogglePinThread: () => {},
          activeThreadId: null,
          activeBotGroupId: null,
          selectedAgentId: null,
          onSelectThread: () => {},
          onSelectAgent: () => {},
          onSelectAgentThread: () => {},
          onSelectBotGroup: () => {},
          onTriggerCommandPalette: () => {},
          onNewBotGroup: () => {},
          defaultColumnTab: "team",
          defaultTeamCollapsedMap: {
            "team:核心中台": true,
          },
        }),
      }),
    );

    expect(html).toContain('data-testid="precision-feishu-team-roster"');
    expect(html).toContain(
      'data-testid="precision-feishu-team-group-toggle-核心中台"',
    );
    expect(html).toContain(
      'data-testid="precision-feishu-team-group-toggle-__ungrouped"',
    );
    // Collapsed group hides member rows and shows unread + approval + due rollup
    expect(html).not.toContain(
      'data-testid="precision-feishu-team-agent-bot-core-1"',
    );
    expect(html).toContain(
      'data-testid="precision-feishu-team-group-unread-核心中台"',
    );
    expect(html).toContain(
      'data-testid="precision-feishu-team-group-approval-核心中台"',
    );
    expect(html).toContain(
      'data-testid="precision-feishu-team-group-due-核心中台"',
    );
    // Expanded group shows member row & 0/1 counter
    expect(html).toContain(
      'data-testid="precision-feishu-team-agent-bot-default-1"',
    );
    expect(html).toContain("0/1");
    expect(html).toContain("2/2");
  });
});
