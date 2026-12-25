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

  const render = (props: Partial<Parameters<typeof PrecisionMobileInbox>[0]> = {}) =>
    renderToStaticMarkup(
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
          ...props,
        }),
      }),
    );
  const at = (html: string, id: string) => {
    const index = html.indexOf(`data-testid="${id}"`);
    expect(index, id).toBeGreaterThan(-1);
    return index;
  };

  it("lists what waits for the user first, then pinned, then the rest, and never leaks sleep states", () => {
    const html = render();
    const order = [
      "mobile-im-section-approval",
      "mobile-im-row-t-approval",
      "mobile-im-section-pinned",
      "mobile-im-row-t-pin",
      "mobile-im-section-recent",
      "mobile-im-row-t-plain",
    ].map((id) => at(html, id));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    at(html, "mobile-im-row-group:grp-release");
    expect(html).toContain("请确认是否执行生产迁移");
    at(html, "mobile-im-unread-t-approval");

    // Search only shows once asked for
    expect(html).not.toContain('data-testid="mobile-im-inbox-search"');
    at(render({ searchOpen: true }), "mobile-im-inbox-search");

    for (const raw of ["hibernated", "hibernating", "waking"]) {
      expect(html.toLowerCase()).not.toContain(raw);
    }
  });

  it("only shows unread conversations when asked, and says so when there are none", () => {
    const html = render({ searchOpen: true, initialUnreadOnly: true });
    at(html, "mobile-im-row-t-approval");
    expect(html).not.toContain('data-testid="mobile-im-row-t-plain"');
    const empty = render({
      threads: [plainThread],
      agents: [],
      botGroups: [],
      searchOpen: true,
      initialUnreadOnly: true,
    });
    at(empty, "mobile-im-inbox-empty");
  });

  it("shows the user's groups; a folded one keeps its count, and searching opens it", () => {
    const props = {
      defaultCustomFolders: {
        folders: [{ id: "vip", name: "重点客户" }],
        assignments: { "t-boot": "vip" },
      },
      defaultCollapsedMap: { "custom:vip": true },
    };
    const html = render(props);
    at(html, "mobile-im-section-toggle-custom:vip");
    expect(html).toContain("重点客户");
    expect(html).not.toContain('data-testid="mobile-im-row-t-boot"');
    at(html, "mobile-im-section-unread-custom:vip");
    at(render({ ...props, searchOpen: true, initialQuery: "构建日志" }), "mobile-im-row-t-boot");
    // Pinning and groups are in the long-press sheet, not on the row
    expect(html).not.toContain("移入分组");
  });

  it("integrates into PrecisionMobileShell Phone inbox mode with four pages, a count on 消息, and the account menu", () => {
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
    expect(html).toContain('data-testid="precision-org-space-trigger"');
    expect(html).toContain('data-testid="phone-inbox-new-chat-btn"');
    for (const id of ["chat", "tasks", "docs", "files"]) at(html, `precision-nav-${id}`);
    expect(html).not.toContain('data-testid="precision-nav-bots"');
    expect(html).not.toContain('data-testid="mobile-im-mode-toggle"');
    at(html, "precision-nav-chat-badge");
    at(html, "precision-seg-bots");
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
    expect(html).toContain('data-testid="foldable-detail-pane"');
    expect(html).toContain("foldable-live-chat");
  });
});
