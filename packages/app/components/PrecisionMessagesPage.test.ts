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

describe("the messages page in PrecisionMobileShell", () => {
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

  const at = (html: string, id: string) => {
    const index = html.indexOf(`data-testid="${id}"`);
    expect(index, id).toBeGreaterThan(-1);
    return index;
  };

  it("shows the phone four pages, a count on 消息, and the account menu", () => {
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
    expect(html).toContain('data-testid="messages-create"');
    for (const id of ["chat", "tasks", "docs", "files"]) at(html, `precision-nav-${id}`);
    expect(html).not.toContain('data-testid="precision-nav-bots"');
    at(html, "precision-nav-chat-badge");
    at(html, "messages-segment-bots");
  });

  it("shows the list beside the chat on a foldable", () => {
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
    expect(html).toContain('data-testid="message-list"');
    expect(html).toContain('data-testid="foldable-detail-pane"');
    expect(html).toContain("foldable-live-chat");
  });
});
