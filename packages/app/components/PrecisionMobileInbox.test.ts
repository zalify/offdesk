import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import { I18nProvider } from "@/lib/i18n";

vi.mock("@/lib/odkUiStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/odkUiStore")>();
  const useOdkUiStore = Object.assign(
    <T,>(
      selector?: (
        state: ReturnType<typeof actual.useOdkUiStore.getState>,
      ) => T,
    ) => {
      const state = actual.useOdkUiStore.getState();
      return selector ? selector(state) : state;
    },
    actual.useOdkUiStore,
  );
  return { ...actual, useOdkUiStore };
});

import { useOdkUiStore } from "@/lib/odkUiStore";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import { PrecisionMobileInbox } from "./PrecisionMobileInbox.web";
import { PrecisionMobileShell } from "./PrecisionMobileShell.web";

const NOW_MS = 1_700_000_600_000;

function makeThread(
  overrides: Partial<LocalAgentTaskRecord> &
    Pick<LocalAgentTaskRecord, "id" | "ref">,
): LocalAgentTaskRecord {
  return {
    title: "Main thread",
    cwd: "/srv/offdesk",
    machineId: "mac-studio",
    agentKind: "claude",
    status: "in-progress",
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_100_000,
    ...overrides,
  };
}

function makeAgent(
  overrides: Partial<PrecisionAgentMember> &
    Pick<PrecisionAgentMember, "id" | "name">,
): PrecisionAgentMember {
  return {
    terminalId: "",
    machineId: "mac-studio",
    status: "idle",
    ...overrides,
  };
}

function makeBotGroup(
  overrides: Partial<BotGroupSummary> & Pick<BotGroupSummary, "id" | "name">,
): BotGroupSummary {
  return {
    user_id: "u-1",
    space_id: null,
    stopped_through_seq: 0,
    latest_seq: 3,
    created_at: 1_700_000_000_000,
    updated_at: 1_700_000_450_000,
    members: [
      {
        group_id: overrides.id,
        bot_id: "a-pin",
        bot_name: "架构师",
        bot_handle: "arch",
        bot_role: "Architect",
        sleep_state: "active",
        last_seen_seq: 3,
        added_at: 1_700_000_000_000,
      },
      {
        group_id: overrides.id,
        bot_id: "a-sleep",
        bot_name: "测试助手",
        bot_handle: "qa",
        bot_role: "QA",
        sleep_state: "hibernated",
        last_seen_seq: 2,
        added_at: 1_700_000_000_000,
      },
    ],
    last_message: {
      id: "msg-1",
      group_id: overrides.id,
      seq: 3,
      author_kind: "bot",
      author_bot_id: "a-pin",
      author_name: "架构师",
      text: "移动端 IM 方案已评审通过",
      root_message_id: null,
      mentioned_bot_ids: [],
      hop_depth: 0,
      status: "posted",
      created_at: 1_700_000_450_000,
    },
    ...overrides,
  };
}

const initialStoreState = {
  activeNav: useOdkUiStore.getState().activeNav,
  stageOpen: useOdkUiStore.getState().stageOpen,
  selectedAgentId: useOdkUiStore.getState().selectedAgentId,
  pinnedThreadIds: useOdkUiStore.getState().pinnedThreadIds,
  foldableArtifactSplitCount:
    useOdkUiStore.getState().foldableArtifactSplitCount,
};

beforeEach(() => {
  useOdkUiStore.setState({
    activeNav: "chat",
    stageOpen: false,
    selectedAgentId: null,
    pinnedThreadIds: [],
    foldableArtifactSplitCount: 0,
  });
});

afterEach(() => {
  useOdkUiStore.setState(initialStoreState);
});

describe("PrecisionMobileInbox", () => {
  const pinnedThread = makeThread({
    id: "t-pin",
    ref: "ODK-201",
    title: "发版审批主线",
    updatedAt: 1_700_000_200_000,
  });
  const approvalThread = makeThread({
    id: "t-approval",
    ref: "ODK-202",
    title: "生产部署确认",
    updatedAt: 1_700_000_550_000,
  });
  const wakingThread = makeThread({
    id: "t-boot",
    ref: "ODK-203",
    title: "构建日志排查",
    updatedAt: 1_700_000_400_000,
  });
  const plainThread = makeThread({
    id: "t-plain",
    ref: "ODK-204",
    title: "临时脚本调试",
    updatedAt: 1_700_000_300_000,
  });

  const pinnedAgent = makeAgent({
    id: "a-pin",
    name: "架构师",
    terminalId: "t-pin",
    status: "idle",
    unread: false,
    sleepState: "active",
  });
  const approvalAgent = makeAgent({
    id: "a-approval",
    name: "发布官",
    terminalId: "t-approval",
    status: "waiting",
    unread: true,
    waitingCount: 2,
    sleepState: "active",
  });
  const wakingAgent = makeAgent({
    id: "a-boot",
    name: "后端开发",
    terminalId: "t-boot",
    status: "working",
    unread: true,
    sleepState: "waking",
  });
  const hibernatedAgent = makeAgent({
    id: "a-sleep",
    name: "归档助手",
    terminalId: "t-sleep",
    status: "offline",
    unread: false,
    sleepState: "hibernated",
  });

  const group = makeBotGroup({
    id: "grp-release",
    name: "发版作战群",
  });

  const liveActivity = new Map<string, ThreadLiveActivity>([
    [
      "t-approval",
      {
        state: "waiting",
        summary: "请确认是否执行生产迁移",
      },
    ],
  ]);

  it("renders pinned rows before non-pinned rows, accurate filter pill counts, group badge, and never leaks raw hibernated/waking strings", () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionMobileInbox, {
          threads: [approvalThread, wakingThread, plainThread, pinnedThread],
          agents: [pinnedAgent, approvalAgent, wakingAgent, hibernatedAgent],
          botGroups: [group],
          pinnedThreadIds: ["t-pin"],
          threadLiveActivityById: liveActivity,
          onOpenRowActions: () => {},
          nowMs: NOW_MS,
        }),
      }),
    );

    // Search & filter pills with accurate counts
    expect(html).toContain('data-testid="mobile-im-inbox-search"');
    expect(html).toContain('data-testid="mobile-im-filter-all"');
    expect(html).toContain('data-testid="mobile-im-filter-unread"');
    expect(html).toContain('data-testid="mobile-im-filter-approval"');
    expect(html).toContain('data-testid="mobile-im-filter-pinned"');
    expect(html).toContain("全部");
    expect(html).toContain("未读 (2)");
    expect(html).toContain("等你拍板 (1)");
    expect(html).toContain("置顶 (1)");

    // Grouped sections: 「置顶主线」 before 「最近对话」
    expect(html).toContain("置顶主线");
    expect(html).toContain("最近对话");
    const pinnedIdx = html.indexOf('data-testid="mobile-im-row-t-pin"');
    const approvalIdx = html.indexOf('data-testid="mobile-im-row-t-approval"');
    const plainIdx = html.indexOf('data-testid="mobile-im-row-t-plain"');
    expect(pinnedIdx).toBeGreaterThan(-1);
    expect(approvalIdx).toBeGreaterThan(pinnedIdx);
    expect(plainIdx).toBeGreaterThan(approvalIdx);

    // Group row shows mini 「群」 badge
    expect(html).toContain('data-testid="mobile-im-row-group:grp-release"');
    expect(html).toContain('data-testid="mobile-im-group-badge-group:grp-release"');
    expect(html).toContain(">群<");
    expect(html).toContain("发版作战群");

    // Status prefix & unread pill
    expect(html).toContain("[等你拍板]");
    expect(html).toContain('data-testid="mobile-im-unread-t-approval"');

    // Never leak raw sleep states anywhere into rendered HTML
    expect(html.toLowerCase()).not.toContain("hibernated");
    expect(html.toLowerCase()).not.toContain("hibernating");
    expect(html.toLowerCase()).not.toContain("waking");
  });

  it("renders the 全部清空 empty state when filtered list has no rows", () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionMobileInbox, {
          threads: [plainThread],
          agents: [],
          botGroups: [],
          pinnedThreadIds: [],
          initialFilter: "approval",
          nowMs: NOW_MS,
        }),
      }),
    );

    expect(html).toContain('data-testid="mobile-im-inbox-empty"');
    expect(html).toContain("全部清空");
  });

  it("integrates into PrecisionMobileShell Phone inbox mode with dock labels, attention badge, and mode toggle", () => {
    useOdkUiStore.setState({
      activeNav: "chat",
      pinnedThreadIds: ["t-pin"],
    });

    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionMobileShell, {
          viewportWidth: 390,
          viewportHeight: 844,
          defaultImMode: "inbox",
          threads: [pinnedThread, approvalThread],
          agents: [pinnedAgent, approvalAgent],
          botGroups: [group],
          activeThreadId: "t-pin",
          onSelectThread: () => {},
          onNewChat: () => {},
          renderChat: () => createElement("div", null, "chat-body"),
        }),
      }),
    );

    expect(html).toContain('data-testid="precision-mobile-inbox"');
    expect(html).toContain('data-testid="mobile-im-mode-toggle"');
    expect(html).toContain('data-testid="phone-inbox-space-switcher-trigger"');
    expect(html).toContain('data-testid="phone-inbox-new-chat-btn"');
    // All existing nav testids preserved + updated labels
    expect(html).toContain('data-testid="precision-nav-chat"');
    expect(html).toContain('data-testid="precision-nav-bots"');
    expect(html).toContain('data-testid="precision-nav-tasks"');
    expect(html).toContain('data-testid="precision-nav-docs"');
    expect(html).toContain('data-testid="precision-nav-files"');
    expect(html).toContain('data-testid="precision-nav-chat-attention"');
    expect(html).toContain(">消息<");
    expect(html).toContain(">团队<");
  });

  it("integrates into PrecisionMobileShell Foldable split-pane inbox mode", () => {
    useOdkUiStore.setState({
      activeNav: "chat",
      stageOpen: false,
      pinnedThreadIds: ["t-pin"],
    });

    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionMobileShell, {
          viewportWidth: 840,
          viewportHeight: 900,
          defaultImMode: "inbox",
          threads: [pinnedThread, approvalThread],
          agents: [pinnedAgent, approvalAgent],
          botGroups: [group],
          activeThreadId: "t-pin",
          onSelectThread: () => {},
          onNewChat: () => {},
          renderChat: () => createElement("div", null, "foldable-live-chat"),
        }),
      }),
    );

    expect(html).toContain('data-testid="foldable-master-pane"');
    expect(html).toContain('data-testid="precision-mobile-inbox"');
    expect(html).toContain('data-testid="mobile-im-mode-toggle"');
    expect(html).toContain('data-testid="foldable-detail-pane"');
    expect(html).toContain("foldable-live-chat");
  });

  it("supports QQ collapsible drawers, grouping toggle, custom folders, and collapsed alert pills on mobile", () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionMobileInbox, {
          threads: [approvalThread, plainThread, pinnedThread],
          agents: [
            { ...pinnedAgent, group: "核心中台" },
            { ...approvalAgent, group: "核心中台" },
          ],
          botGroups: [group],
          pinnedThreadIds: ["t-pin"],
          threadLiveActivityById: liveActivity,
          defaultViewMode: "grouped",
          defaultCustomFolders: {
            folders: [{ id: "vip", name: "重点客户" }],
            assignments: { "t-plain": "vip" },
          },
          defaultCollapsedMap: {
            "botgroup:核心中台": true,
          },
          nowMs: NOW_MS,
        }),
      }),
    );

    expect(html).toContain('data-testid="mobile-im-grouping-toggle"');
    expect(html).toContain('data-testid="mobile-im-new-folder"');
    expect(html).toContain('data-testid="mobile-im-section-toggle-__pinned__"');
    expect(html).toContain('data-testid="mobile-im-section-toggle-custom:vip"');
    expect(html).toContain(
      'data-testid="mobile-im-section-toggle-botgroup:核心中台"',
    );
    expect(html).toContain("重点客户");
    expect(html).not.toContain('data-testid="mobile-im-row-t-approval"');
    expect(html).toContain(
      'data-testid="mobile-im-section-unread-botgroup:核心中台"',
    );
    expect(html).toContain(
      'data-testid="mobile-im-section-approval-botgroup:核心中台"',
    );
    expect(html).toContain('data-testid="mobile-im-row-t-plain"');
    // Pinning and folders are in the long-press sheet, not on the row
    expect(html).not.toContain("移入分组");
  });
});
