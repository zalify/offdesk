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

  // Chats of the person's own, with no agent in them
  const ownA = makeThread({ id: "term-own-a", ref: "ODK-21", title: "临时脚本调试", updatedAt: NOW - 90_000 });
  const ownB = makeThread({ id: "term-own-b", ref: "ODK-22", title: "构建日志排查", updatedAt: NOW - 30_000 });
  const withOwn = {
    threads: [...baseProps.threads, ownA, ownB],
    pinnedThreadIds: ["term-own-a", "term-alpha", "term-own-b"],
  };

  it("shows the agents over the list, then what waits, the Pinned section in pin order, then chats by day", () => {
    const html = render({ ...withOwn, pinnedThreadIds: ["term-own-a", "term-alpha"] });
    const order = [
      "message-agents",
      "message-agents-bot-alpha",
      "message-agents-bot-beta",
      "message-waiting",
      "message-row-term-beta",
      "message-section-__pinned__",
      "message-section-__pinned__-heading",
      "message-row-term-own-a",
      "message-row-term-own-b",
    ].map((id) => at(html, id));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html).toContain("置顶");
    // An agent's own chat is its picture, pinned or not, and a row only while it waits
    at(html, "message-agents-bot-beta");
    expect(html.split('data-testid="message-row-term-beta"')).toHaveLength(2);
    for (const id of ["alpha", "gamma", "delta"]) {
      at(html, `message-agents-bot-${id}`);
      expect(html).not.toContain(`data-testid="message-row-term-${id}"`);
    }
    expect(html.split('data-testid="message-row-term-own-a"')).toHaveLength(2);
    at(html, "message-row-group:grp-release");
    // The fifth agent, one with no open conversation, is behind 展开
    expect(html).not.toContain('data-testid="message-agents-bot-sleepy"');
    expect(html).not.toContain('data-testid="message-row-term-sleepy-offline"');
    expect(html).toContain("请确认是否执行生产部署");
    for (const raw of ["hibernated", "waking"]) expect(html.toLowerCase()).not.toContain(raw);
    // Four pictures and a way to the rest; unfolded, all five and 新增
    at(html, "message-agents-toggle");
    const open = render({ ...withOwn, defaultCollapsedMap: { __agents__: false }, onNewAgent: () => {} });
    at(open, "message-agents-bot-sleepy");
    at(open, "message-agents-action-new");
  });

  it("keeps the agents out of a search, a group and 只看未读, where their chats are rows again", () => {
    const searched = render({ query: "Alpha" });
    expect(searched).not.toContain('data-testid="message-agents"');
    at(searched, "message-row-term-alpha");
    const unread = render({ filter: "unread" });
    expect(unread).not.toContain('data-testid="message-agents"');
    at(unread, "message-row-term-gamma");
  });

  it("collapses the Pinned section when folded, hides it when empty, and never shows empty state when only pinned chats exist", () => {
    const collapsed = render({ ...withOwn, defaultCollapsedMap: { __pinned__: true } });
    at(collapsed, "message-section-__pinned__-heading");
    expect(collapsed).toContain('aria-expanded="false"');
    expect(collapsed).not.toContain('data-testid="message-row-term-own-a"');
    expect(collapsed).not.toContain('data-testid="message-row-term-own-b"');
    at(collapsed, "message-row-group:grp-release");

    const unpinned = render({ ...withOwn, pinnedThreadIds: [] });
    expect(unpinned).not.toContain('data-testid="message-section-__pinned__"');
    at(unpinned, "message-row-term-own-a");

    const onlyPinned = render({
      threads: [ownA],
      agents: [],
      botGroups: [],
      pinnedThreadIds: ["term-own-a"],
    });
    at(onlyPinned, "message-section-__pinned__");
    at(onlyPinned, "message-row-term-own-a");
    expect(onlyPinned).not.toContain('data-testid="message-list-empty"');

    // Only agents, none of them talked to yet: their pictures are the page, not an empty list
    const onlyAgents = render({ threads: [threadC], agents: [agentGamma], botGroups: [], pinnedThreadIds: [] });
    at(onlyAgents, "message-agents-bot-gamma");
    expect(onlyAgents).not.toContain('data-testid="message-list-empty"');
  });

  it("says in words which chats are being worked on, in place of the time", () => {
    const html = render({
      ...withOwn,
      threadLiveActivityById: new Map<string, ThreadLiveActivity>([
        ...liveActivity,
        ["term-alpha", { state: "working", summary: "正在改首页导航" }],
        ["term-own-a", { state: "working", summary: "正在跑脚本" }],
      ]),
    });
    const rowOf = (id: string) => html.slice(at(html, `message-row-${id}`)).split('role="listitem"')[0];
    expect(rowOf("term-own-a")).toContain("工作中");
    expect(rowOf("term-own-a")).toContain("正在跑脚本");
    expect(rowOf("term-own-b")).not.toContain('data-testid="list-working"');
    // An agent says it at its picture's corner, and in words to a screen reader; waiting for the person is not work
    const faceOf = (id: string) => html.slice(at(html, `message-agents-${id}`)).split("</button>")[0];
    expect(faceOf("bot-alpha")).toContain("工作中");
    expect(faceOf("bot-delta")).toContain("唤醒中");
    expect(faceOf("bot-beta")).toContain("等你确认");
    expect(faceOf("bot-gamma")).not.toContain("工作中");
  });

  it("offers answers only with what they are about", () => {
    const html = render();
    const row = html.slice(at(html, "message-row-term-beta")).split('role="listitem"')[0];
    expect(row).toContain("请确认是否执行生产部署");
    expect(html).not.toContain("不允许");
  });

  it("has a chat once: one that waits is not in the list or among the pinned too", () => {
    const html = render({
      ...withOwn,
      threadLiveActivityById: new Map<string, ThreadLiveActivity>([
        ["term-own-a", { state: "waiting", summary: "要删掉旧的脚本吗？" }],
        ["term-own-b", { state: "waiting", summary: "用哪一版？" }],
      ]),
      pinnedThreadIds: ["term-own-a"],
    });
    const group = html.slice(at(html, "message-waiting")).split("</section>")[0];
    for (const id of ["term-own-a", "term-own-b"]) {
      expect(group).toContain(`data-testid="message-row-${id}"`);
      expect(html.split(`data-testid="message-row-${id}"`)).toHaveLength(2);
    }
    expect(html).not.toContain('data-testid="message-section-__pinned__"');
    // Searched, it is among what was found
    expect(render({ ...withOwn, query: "脚本" })).not.toContain('data-testid="message-waiting"');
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
    at(render(vip), "message-agents-bot-alpha");
    expect(render(vip)).toContain("重点客户");
    const html = render({ ...vip, filter: "folder:vip" });
    expect(html).not.toContain('data-testid="message-section-__pinned__"');
    at(html, "message-row-term-gamma");
    expect(html).not.toContain('data-testid="message-row-term-alpha"');
    // Nor one that waits but is not in the group
    expect(html).not.toContain('data-testid="message-waiting"');
    // A search goes through everything (including pinned chats) without a separate Pinned section
    const searched = render({ ...vip, filter: "folder:vip", query: "Alpha" });
    expect(searched).not.toContain('data-testid="message-section-__pinned__"');
    at(searched, "message-row-term-alpha");
    // A group deleted on another device doesn't leave an empty list behind
    at(render({ filter: "folder:gone" }), "message-agents-bot-alpha");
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

  it("keeps an agent's other chats as rows that say whose they are and where they came from", () => {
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

    // The agent is over the list, and each of its other chats shows the agent's face small
    at(html, "message-agents-bot-alpha");
    expect(html).not.toContain('data-testid="message-row-term-alpha"');
    expect(html).not.toContain('data-testid="bot-clones-pill-bot-alpha"');
    const cloneRow = html.slice(at(html, "message-row-term-alpha-branch")).split('role="listitem"')[0];
    expect(cloneRow).toContain("data-avatar=");

    // It names the chat it came from; one that was handed back waits for the person
    expect(cloneRow).toContain("↳ Alpha 助手 · ");
    const waiting = html.slice(at(html, "message-waiting")).split("</section>")[0];
    expect(waiting).toContain('data-testid="message-row-term-alpha-review"');
    expect(waiting).toContain("做完了，等你确认");
    expect(waiting).not.toContain('data-testid="message-row-term-alpha-branch"');

    // Batch selection chrome is hidden at rest (zero visual clutter until entered)
    expect(html).not.toContain('data-testid="message-selection-bar"');
    expect(html).not.toContain('data-testid="message-selection-footer"');
  });

  it("has the agents' own chats as rows too when agents exceed the top-bar threshold or user prefers list mode", () => {
    const extraAgents = Array.from({ length: 6 }, (_, i) =>
      makeAgent({
        id: `bot-extra-${i}`,
        terminalId: `term-extra-${i}`,
        name: `额外员工 ${i + 1}`,
        status: "idle",
      }),
    );
    const cloneBranch = makeThread({
      id: "term-alpha-branch",
      ref: "ODK-10",
      title: "排查 OTA 问题",
      updatedAt: NOW - 20_000,
    });
    const agentWithClone = makeAgent({
      ...agentAlpha,
      sessionIds: ["term-alpha", "term-alpha-branch"],
    });

    // 10 agents (> 8) under default "auto": classic chronological rows, no top picture grid
    const manyHtml = render({
      threads: [threadA, threadB, threadC, threadD, cloneBranch],
      agents: [agentWithClone, agentBeta, agentGamma, agentDelta, ...extraAgents],
      botGroups: [groupRoom],
      pinnedThreadIds: ["term-gamma", "term-alpha"],
      threadForks: new Map([["term-alpha-branch", { parentId: "term-alpha", kind: "branch" }]]),
    });
    expect(manyHtml).not.toContain('data-testid="message-agents"');
    at(manyHtml, "message-section-__pinned__");
    at(manyHtml, "message-row-term-gamma");
    at(manyHtml, "message-row-term-alpha");
    at(manyHtml, "message-row-term-delta");
    const cloneRow = manyHtml
      .slice(at(manyHtml, "message-row-term-alpha-branch"))
      .split('role="listitem"')[0];
    expect(cloneRow).toContain("↳ Alpha 助手 · ");

    // Explicit "list" preference also restores classic rows for smaller teams
    const listPrefHtml = render({
      agentsLayoutPref: "list",
      pinnedThreadIds: ["term-gamma", "term-alpha"],
    });
    expect(listPrefHtml).not.toContain('data-testid="message-agents"');
    at(listPrefHtml, "message-section-__pinned__");
    at(listPrefHtml, "message-row-term-gamma");
    at(listPrefHtml, "message-row-term-alpha");

    // Explicit "top" preference still allows showing the picture bar for larger teams
    const topPrefHtml = render({
      agentsLayoutPref: "top",
      threads: [threadA, threadB, threadC, threadD, cloneBranch],
      agents: [agentWithClone, agentBeta, agentGamma, agentDelta, ...extraAgents],
    });
    at(topPrefHtml, "message-agents");
    at(topPrefHtml, "message-agents-bot-alpha");
    expect(topPrefHtml).not.toContain('data-testid="message-row-term-alpha"');
  });
});
