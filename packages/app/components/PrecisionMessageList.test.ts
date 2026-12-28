import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { I18nProvider } from "@/lib/i18n";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import { PrecisionMessageList } from "./PrecisionMessageList.web";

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

describe("PrecisionMessageList", () => {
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
    onReorderPinnedThreads: () => {},
    nowMs: NOW,
  };

  const render = (props: Partial<Parameters<typeof PrecisionMessageList>[0]> = {}) =>
    renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionMessageList, { ...baseProps, ...props }),
      }),
    );
  const at = (html: string, id: string) => {
    const index = html.indexOf(`data-testid="${id}"`);
    expect(index, id).toBeGreaterThan(-1);
    return index;
  };

  it("shows what waits, the Pinned list-row section in pin order, then unpinned chats by time without duplicates", () => {
    const html = render();
    const order = [
      "message-waiting-term-beta",
      "message-section-__pinned__",
      "message-section-__pinned__-heading",
      "message-row-term-gamma",
      "message-row-term-alpha",
      "message-row-term-delta",
      "message-row-term-beta",
    ].map((id) => at(html, id));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html).toContain("置顶");
    // No icon-grid pins bar and no duplicate rows for pinned chats
    expect(html).not.toContain('data-testid="message-pins"');
    expect(html.split('data-testid="message-row-term-gamma"')).toHaveLength(2);
    expect(html.split('data-testid="message-row-term-alpha"')).toHaveLength(2);
    at(html, "message-row-group:grp-release");
    // An agent that has no open conversation is listed too
    at(html, "message-row-term-sleepy-offline");
    expect(html).toContain("请确认是否执行生产部署");
    for (const raw of ["hibernated", "waking"]) expect(html.toLowerCase()).not.toContain(raw);
  });

  it("collapses the Pinned section when folded, hides it when empty, and never shows empty state when only pinned chats exist", () => {
    const collapsed = render({ defaultCollapsedMap: { __pinned__: true } });
    at(collapsed, "message-section-__pinned__-heading");
    at(collapsed, "message-section-__pinned__-heading-unread");
    expect(collapsed).toContain('aria-expanded="false"');
    expect(collapsed).not.toContain('data-testid="message-row-term-gamma"');
    expect(collapsed).not.toContain('data-testid="message-row-term-alpha"');
    at(collapsed, "message-row-term-delta");
    at(collapsed, "message-row-term-beta");

    const unpinned = render({ pinnedThreadIds: [] });
    expect(unpinned).not.toContain('data-testid="message-section-__pinned__"');
    at(unpinned, "message-row-term-gamma");
    at(unpinned, "message-row-term-alpha");

    const onlyPinned = render({
      threads: [threadC],
      agents: [agentGamma],
      botGroups: [],
      pinnedThreadIds: ["term-gamma"],
    });
    at(onlyPinned, "message-section-__pinned__");
    at(onlyPinned, "message-row-term-gamma");
    expect(onlyPinned).not.toContain('data-testid="message-list-empty"');
  });

  it("says in words which chats are being worked on, in place of the time", () => {
    const html = render({
      threadLiveActivityById: new Map<string, ThreadLiveActivity>([
        ...liveActivity,
        ["term-alpha", { state: "working", summary: "正在改首页导航" }],
      ]),
    });
    const rowOf = (id: string) => html.slice(at(html, `message-row-${id}`)).split('role="listitem"')[0];
    expect(rowOf("term-alpha")).toContain("工作中");
    expect(rowOf("term-alpha")).toContain("正在改首页导航");
    expect(rowOf("term-delta")).toContain("唤醒中");
    // Waiting for the person is not work
    expect(rowOf("term-beta")).not.toContain('data-testid="list-working"');
    expect(rowOf("term-gamma")).not.toContain('data-testid="list-working"');
  });

  it("offers answers only with what they are about", () => {
    const html = render();
    expect(html).toContain("Beta 审批官 等你");
    expect(html).toContain('data-pose="asking"');
    expect(html).not.toContain("不允许");
  });

  it("shows only unread conversations, those waiting for the user included", () => {
    const html = render({ filter: "unread" });
    expect(html).not.toContain('data-testid="message-section-__pinned__"');
    at(html, "message-row-term-beta");
    at(html, "message-row-term-gamma");
    expect(html).not.toContain('data-testid="message-row-term-alpha"');
    at(render({ filter: "unread", threads: [], agents: [], botGroups: [] }), "message-list-empty");
  });

  it("has a chip for each of the user's groups, and shows only that group", () => {
    const vip = {
      defaultCustomFolders: {
        folders: [{ id: "vip", name: "重点客户" }],
        assignments: { "term-gamma": "vip" },
      },
    };
    at(render(vip), "message-row-term-alpha");
    expect(render(vip)).toContain("重点客户");
    const html = render({ ...vip, filter: "folder:vip" });
    expect(html).not.toContain('data-testid="message-section-__pinned__"');
    at(html, "message-row-term-gamma");
    expect(html).not.toContain('data-testid="message-row-term-alpha"');
    // A search goes through everything (including pinned chats) without a separate Pinned section
    const searched = render({ ...vip, filter: "folder:vip", query: "Alpha" });
    expect(searched).not.toContain('data-testid="message-section-__pinned__"');
    at(searched, "message-row-term-alpha");
    // A group deleted on another device doesn't leave an empty list behind
    at(render({ filter: "folder:gone" }), "message-row-term-alpha");
  });

  it("has no row of filters until there is a group, or only the unread are shown", () => {
    expect(render()).not.toContain('data-testid="messages-filters"');
    const unread = render({ filter: "unread" });
    expect(unread).toMatch(/aria-pressed="true"[^>]*data-testid="messages-filter-unread"/);
    const groups = render({
      defaultCustomFolders: { folders: [{ id: "vip", name: "VIP" }], assignments: {} },
    });
    at(groups, "messages-filter-folder:vip");
    expect(groups).not.toContain('data-testid="messages-filter-all"');
    expect(groups).not.toContain('data-testid="messages-filter-unread"');
  });

  it("offers the way back from a search or 只看未读 that found nothing", () => {
    const none = { query: "没有的", onShowAll: () => {} };
    expect(render(none)).toContain("查看全部");
    expect(render({ ...none, query: "", threads: [], agents: [], botGroups: [] })).not.toContain(
      "查看全部",
    );
  });

  it("renders Group Chat V2 rooms with active selection state", () => {
    const v2Group = makeGroup({
      id: "grp-v2",
      name: "架构评审群",
      reply_mode: "mentions",
      topic: "评审 Group Chat V2 接口",
      isolate_sessions: true,
      thread_count: 2,
    });
    const html = render({
      botGroups: [groupRoom, v2Group],
      activeBotGroupId: "grp-v2",
    });
    at(html, "message-row-group:grp-release");
    at(html, "message-row-group:grp-v2");
    expect(html).toContain("架构评审群");
  });

  it("shows a clickable clone pill on Bot main rows and branch/review badges on clone rows while keeping flat ordering", () => {
    const cloneBranch = makeThread({
      id: "term-alpha-branch",
      ref: "ODK-10",
      title: "排查 OTA 问题",
      updatedAt: NOW - 20_000,
    });
    const cloneReview = makeThread({
      id: "term-alpha-review",
      ref: "ODK-11",
      title: "修复折叠屏入口",
      updatedAt: NOW - 15_000,
    });
    const agentWithClones = makeAgent({
      ...agentAlpha,
      sessionIds: ["term-alpha", "term-alpha-branch", "term-alpha-review"],
    });
    const html = render({
      threads: [threadA, cloneBranch, cloneReview, threadC],
      agents: [agentWithClones, agentGamma],
      botGroups: [],
      pinnedThreadIds: ["term-alpha"],
      threadForks: new Map([
        ["term-alpha-branch", { parentId: "term-alpha", kind: "branch" }],
        ["term-alpha-review", { parentId: "term-alpha", kind: "branch", state: "review" }],
      ]),
    });

    // Main Bot row gets a clickable `2 分身` pill (and Bot without clones gets none)
    at(html, "bot-clones-pill-bot-alpha");
    expect(html).toContain("2 分身");
    expect(html).not.toContain('data-testid="bot-clones-pill-bot-gamma"');

    // Clones stay first-class rows in the flat list with clear branch / review badges
    at(html, "message-row-term-alpha-branch");
    at(html, "clone-branch-badge-term-alpha-branch");
    expect(html).toContain("↳ 支线");
    at(html, "message-row-term-alpha-review");
    at(html, "clone-review-badge-term-alpha-review");
    expect(html).toContain("待确认");

    // Batch selection chrome is hidden at rest (zero visual clutter until entered)
    expect(html).not.toContain('data-testid="message-selection-bar"');
    expect(html).not.toContain('data-testid="message-selection-footer"');
  });
});
