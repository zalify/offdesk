import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { I18nProvider } from "@/lib/i18n";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import type { UnifiedSpace } from "@/lib/unifiedSpaces";
import { ORG_OVERVIEW_SCOPE_ID } from "@/lib/unifiedSpaces";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import { PrecisionSidebarInbox } from "./PrecisionSidebarInbox.web";
import { PrecisionSidebar } from "./PrecisionSidebar.web";

const NOW = 1_735_000_000_000;

function makeThread(
  overrides: Partial<LocalAgentTaskRecord> &
    Pick<LocalAgentTaskRecord, "id" | "ref">,
): LocalAgentTaskRecord {
  return {
    title: "Default thread",
    cwd: "/srv/offdesk",
    machineId: "mac-1",
    agentKind: "claude",
    status: "in-progress",
    createdAt: NOW - 300_000,
    updatedAt: NOW - 60_000,
    ...overrides,
  };
}

function makeAgent(
  overrides: Partial<PrecisionAgentMember> &
    Pick<PrecisionAgentMember, "id" | "terminalId" | "name">,
): PrecisionAgentMember {
  return {
    machineId: "mac-1",
    status: "idle",
    sessionIds: [overrides.terminalId],
    ...overrides,
  };
}

function makeGroup(
  overrides: Partial<BotGroupSummary> & Pick<BotGroupSummary, "id" | "name">,
): BotGroupSummary {
  return {
    user_id: "user-1",
    space_id: null,
    created_at: NOW - 600_000,
    updated_at: NOW - 30_000,
    latest_seq: 4,
    stopped_through_seq: 0,
    members: [
      {
        group_id: overrides.id,
        bot_id: "bot-ops",
        bot_name: "运维助手",
        bot_handle: "ops",
        bot_role: "运维与部署",
        sleep_state: "hibernated",
        last_seen_seq: 4,
        added_at: NOW - 600_000,
      },
      {
        group_id: overrides.id,
        bot_id: "bot-dev",
        bot_name: "全栈开发",
        bot_handle: "dev",
        bot_role: "全栈交付",
        sleep_state: "active",
        last_seen_seq: 4,
        added_at: NOW - 600_000,
      },
    ],
    last_message: {
      id: "msg-4",
      group_id: overrides.id,
      seq: 4,
      author_kind: "bot",
      author_bot_id: "bot-dev",
      author_name: "全栈开发",
      text: "构建已通过，准备灰度发布",
      root_message_id: null,
      mentioned_bot_ids: [],
      hop_depth: 0,
      status: "posted",
      created_at: NOW - 30_000,
    },
    ...overrides,
  };
}

describe("PrecisionSidebarInbox", () => {
  const threadA = makeThread({
    id: "term-alpha",
    ref: "ODK-1",
    title: "Alpha 主线",
    updatedAt: NOW - 120_000,
  });
  const threadB = makeThread({
    id: "term-beta",
    ref: "ODK-2",
    title: "Beta 审批发布",
    updatedAt: NOW - 60_000,
    status: "in-review",
  });
  const threadC = makeThread({
    id: "term-gamma",
    ref: "ODK-3",
    title: "Gamma 日常巡检",
    updatedAt: NOW - 10_000,
  });
  const threadD = makeThread({
    id: "term-delta",
    ref: "ODK-4",
    title: "Delta 启动测试",
    updatedAt: NOW - 5_000,
  });

  const agentAlpha = makeAgent({
    id: "bot-alpha",
    terminalId: "term-alpha",
    name: "Alpha 助手",
    status: "idle",
    sleepState: "hibernated",
    unread: false,
  });
  const agentBeta = makeAgent({
    id: "bot-beta",
    terminalId: "term-beta",
    name: "Beta 审批官",
    status: "waiting",
    waitingCount: 1,
    unread: true,
  });
  const agentGamma = makeAgent({
    id: "bot-gamma",
    terminalId: "term-gamma",
    name: "Gamma 巡检",
    status: "idle",
    unread: true,
  });
  const agentDelta = makeAgent({
    id: "bot-delta",
    terminalId: "term-delta",
    name: "Delta 启动器",
    status: "working",
    sleepState: "waking",
    unread: false,
  });
  const agentHibernatedNoThread = makeAgent({
    id: "bot-sleepy",
    terminalId: "term-sleepy-offline",
    name: "休眠归档专员",
    status: "offline",
    sleepState: "hibernated",
    unread: false,
  });

  const groupRoom = makeGroup({
    id: "grp-release",
    name: "发布作战室",
  });

  const liveActivity = new Map<string, ThreadLiveActivity>([
    [
      "term-beta",
      {
        state: "waiting",
        summary: "请确认是否执行生产部署",
      },
    ],
  ]);

  const baseProps = {
    threads: [threadA, threadB, threadC, threadD],
    agents: [
      agentAlpha,
      agentBeta,
      agentGamma,
      agentDelta,
      agentHibernatedNoThread,
    ],
    botGroups: [groupRoom],
    pinnedThreadIds: ["term-gamma", "term-alpha"],
    threadLiveActivityById: liveActivity,
    onSelectThread: () => {},
    onSelectAgent: () => {},
    onSelectBotGroup: () => {},
    onTogglePinThread: () => {},
    nowMs: NOW,
  };

  it("renders pinned rows first in exact pin order, shows filter counts, renders group 群 badge, and never leaks raw hibernated/waking strings", () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionSidebarInbox, baseProps),
      }),
    );

    expect(html).toContain('data-testid="desktop-im-inbox-search"');
    expect(html).toContain('data-testid="desktop-im-filter-all"');
    expect(html).toContain('data-testid="desktop-im-filter-unread"');
    expect(html).toContain('data-testid="desktop-im-filter-approval"');
    expect(html).toContain('data-testid="desktop-im-filter-pinned"');

    // Section split: 「置顶主线」 and 「最近对话」
    expect(html).toContain('data-testid="desktop-im-section-pinned"');
    expect(html).toContain("置顶主线");
    expect(html).toContain('data-testid="desktop-im-section-recent"');
    expect(html).toContain("最近对话");

    // Exact pin order: term-gamma pinned before term-alpha, and both before unpinned term-beta
    const gammaPos = html.indexOf('data-testid="desktop-im-row-term-gamma"');
    const alphaPos = html.indexOf('data-testid="desktop-im-row-term-alpha"');
    const betaPos = html.indexOf('data-testid="desktop-im-row-term-beta"');
    expect(gammaPos).toBeGreaterThan(-1);
    expect(alphaPos).toBeGreaterThan(gammaPos);
    expect(betaPos).toBeGreaterThan(alphaPos);

    // Accurate filter counts: pinned=2, approval=1, unread=2
    expect(html).toContain('data-testid="desktop-im-filter-count-pinned"');
    expect(html).toContain('data-testid="desktop-im-filter-count-approval"');
    expect(html).toContain('data-testid="desktop-im-filter-count-unread"');
    expect(html).toMatch(
      /data-testid="desktop-im-filter-count-pinned"[^>]*>2</,
    );
    expect(html).toMatch(
      /data-testid="desktop-im-filter-count-approval"[^>]*>1</,
    );
    expect(html).toMatch(
      /data-testid="desktop-im-filter-count-unread"[^>]*>2</,
    );

    // Bot group row renders with 群 badge
    expect(html).toContain('data-testid="desktop-im-row-group:grp-release"');
    expect(html).toContain('data-testid="desktop-im-group-badge-grp-release"');
    expect(html).toContain(">群<");
    expect(html).toContain("发布作战室");

    // Hibernated bot without an active thread still appears in the stream
    expect(html).toContain(
      'data-testid="desktop-im-row-term-sleepy-offline"',
    );
    expect(html).toContain("休眠归档专员");

    // Raw internal lifecycle states must NEVER leak into rendered HTML
    expect(html.toLowerCase()).not.toContain("hibernated");
    expect(html.toLowerCase()).not.toContain("waking");
  });

  it("filters accurately for approval, unread, pinned, and empty search states", () => {
    const approvalHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionSidebarInbox, {
          ...baseProps,
          defaultFilter: "approval",
        }),
      }),
    );
    expect(approvalHtml).toContain('data-testid="desktop-im-row-term-beta"');
    expect(approvalHtml).not.toContain(
      'data-testid="desktop-im-row-term-alpha"',
    );
    expect(approvalHtml).not.toContain(
      'data-testid="desktop-im-row-term-gamma"',
    );

    const unreadHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionSidebarInbox, {
          ...baseProps,
          defaultFilter: "unread",
        }),
      }),
    );
    expect(unreadHtml).toContain('data-testid="desktop-im-row-term-beta"');
    expect(unreadHtml).toContain('data-testid="desktop-im-row-term-gamma"');
    expect(unreadHtml).not.toContain(
      'data-testid="desktop-im-row-term-alpha"',
    );

    const pinnedHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionSidebarInbox, {
          ...baseProps,
          defaultFilter: "pinned",
        }),
      }),
    );
    expect(pinnedHtml).toContain('data-testid="desktop-im-row-term-gamma"');
    expect(pinnedHtml).toContain('data-testid="desktop-im-row-term-alpha"');
    expect(pinnedHtml).not.toContain('data-testid="desktop-im-row-term-beta"');
    expect(pinnedHtml).not.toContain(
      'data-testid="desktop-im-section-recent"',
    );

    const emptyHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionSidebarInbox, {
          ...baseProps,
          defaultQuery: "不存在的会话关键词",
        }),
      }),
    );
    expect(emptyHtml).toContain('data-testid="desktop-im-inbox-empty"');
    expect(emptyHtml).toContain("没有匹配的对话");
  });

  it("integrates into PrecisionSidebar with 消息流 / 团队树 toggle and preserves Manage Agents + New Group actions", () => {
    const inboxSidebarHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionSidebar, {
          tauriDesktop: false,
          isMacTauri: false,
          navItems: [
            { id: "chat", labelKey: "nav.chat" },
            { id: "bots", labelKey: "nav.bots" },
          ],
          activeNav: "bots",
          onSelectNav: () => {},
          agents: [agentAlpha, agentBeta],
          botGroups: [groupRoom],
          activeThread: threadA,
          pinnedThreadIds: ["term-alpha"],
          regularThreads: [threadA, threadB],
          formatThreadRef: (r) => r.ref,
          onTriggerCommandPalette: () => {},
          onSelectAgent: () => {},
          onOpenAgentProfile: () => {},
          onOpenPixelOffice: () => {},
          onNewBotGroup: () => {},
          onSelectThread: () => {},
          onDeleteThread: () => {},
          relayLabel: "Mac · 直连",
          relayDotVariant: "ok",
          resolvedTheme: "dark",
          accent: "blue",
          defaultAgentsListMode: "inbox",
        }),
      }),
    );

    expect(inboxSidebarHtml).toContain('data-testid="precision-agents-list"');
    expect(inboxSidebarHtml).toContain(
      'data-testid="precision-sidebar-mode-inbox"',
    );
    expect(inboxSidebarHtml).toContain(
      'data-testid="precision-sidebar-mode-tree"',
    );
    expect(inboxSidebarHtml).toContain('data-testid="desktop-im-inbox"');
    expect(inboxSidebarHtml).toContain(
      'data-testid="precision-pixel-office-nav"',
    );
    expect(inboxSidebarHtml).toContain(
      'data-testid="precision-bot-groups-new"',
    );
    expect(inboxSidebarHtml.toLowerCase()).not.toContain("hibernated");
    expect(inboxSidebarHtml.toLowerCase()).not.toContain("waking");
  });

  it("renders QQ collapsible drawers, grouping/new-folder controls, custom folders, collapsed alert badges, and search auto-expand", () => {
    const spaces: UnifiedSpace[] = [
      {
        id: "sp-alpha",
        name: "增长空间",
        kind: "local",
        color: "#2563eb",
        localSpaceId: "sp-alpha",
        cloudListId: null,
        cloudListKey: null,
        orgId: null,
        orgName: null,
        orgSlug: null,
        openTaskCount: 1,
      },
    ];
    const spaceThread = makeThread({
      id: "term-beta",
      ref: "ODK-2",
      title: "Beta 审批发布",
      spaceId: "sp-alpha",
      updatedAt: NOW - 60_000,
    });
    const spaceAgent = makeAgent({
      id: "bot-beta",
      terminalId: "term-beta",
      name: "Beta 审批官",
      spaceId: "sp-alpha",
      status: "waiting",
      waitingCount: 1,
      unread: true,
      dueAt: "2020-01-01",
      dueLabel: "交期",
    });

    const groupedCollapsedHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionSidebarInbox, {
          ...baseProps,
          threads: [threadA, spaceThread, threadC],
          agents: [agentAlpha, spaceAgent, agentGamma],
          unifiedSpaces: spaces,
          activeSpaceId: ORG_OVERVIEW_SCOPE_ID,
          defaultViewMode: "grouped",
          defaultCustomFolders: {
            folders: [{ id: "vip", name: "重点客户" }],
            assignments: { "term-gamma": "vip" },
          },
          defaultCollapsedMap: {
            "space:sp-alpha": true,
            __pinned__: true,
          },
        }),
      }),
    );

    // Grouping toggle + new folder button + drawer toggles
    expect(groupedCollapsedHtml).toContain(
      'data-testid="desktop-im-grouping-toggle"',
    );
    expect(groupedCollapsedHtml).toContain(
      'data-testid="desktop-im-new-folder"',
    );
    expect(groupedCollapsedHtml).toContain(
      'data-testid="desktop-im-section-toggle-__pinned__"',
    );
    expect(groupedCollapsedHtml).toContain(
      'data-testid="desktop-im-section-toggle-custom:vip"',
    );
    expect(groupedCollapsedHtml).toContain(
      'data-testid="desktop-im-section-toggle-space:sp-alpha"',
    );
    expect(groupedCollapsedHtml).toContain("重点客户");
    expect(groupedCollapsedHtml).toContain("增长空间");

    // Collapsed space drawer hides its rows but surfaces unread, approval, and overdue badges
    expect(groupedCollapsedHtml).not.toContain(
      'data-testid="desktop-im-row-term-beta"',
    );
    expect(groupedCollapsedHtml).toContain(
      'data-testid="desktop-im-section-unread-space:sp-alpha"',
    );
    expect(groupedCollapsedHtml).toContain(
      'data-testid="desktop-im-section-approval-space:sp-alpha"',
    );
    expect(groupedCollapsedHtml).toContain(
      'data-testid="desktop-im-section-due-space:sp-alpha"',
    );

    // Custom folder exposes rename & delete controls
    expect(groupedCollapsedHtml).toContain(
      'data-testid="desktop-im-folder-rename-vip"',
    );
    expect(groupedCollapsedHtml).toContain(
      'data-testid="desktop-im-folder-delete-vip"',
    );

    // Search auto-expands collapsed sections so matching rows are immediately visible
    const searchExpandedHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionSidebarInbox, {
          ...baseProps,
          threads: [threadA, spaceThread, threadC],
          agents: [agentAlpha, spaceAgent, agentGamma],
          unifiedSpaces: spaces,
          activeSpaceId: ORG_OVERVIEW_SCOPE_ID,
          defaultViewMode: "grouped",
          defaultCollapsedMap: { "space:sp-alpha": true },
          defaultQuery: "Beta",
        }),
      }),
    );
    expect(searchExpandedHtml).toContain(
      'data-testid="desktop-im-row-term-beta"',
    );
    expect(searchExpandedHtml).toContain(
      'data-testid="desktop-im-folder-menu-term-beta"',
    );
  });
});
