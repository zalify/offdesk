import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import { I18nProvider } from "@/lib/i18n";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";
import { PrecisionLiveChatHeader } from "@/components/PrecisionLiveChatHeader.web";
import { ORG_OVERVIEW_SCOPE_ID } from "@/lib/unifiedSpaces";
import {
  cleanConversationTitle,
  isRawCliOrPathTitle,
} from "@/components/PrecisionAgentIcon.web";
import {
  deriveAgentMembers,
  stabilizeAgentMembers,
} from "@/lib/precisionLiveDerivations";
import type { TerminalBot } from "@/lib/terminalBotsApi";
import {
  chatName,
  buildImInboxRows,
  computeImInboxCounts,
  filterImInboxRows,
  formatLastMessagePreview,
  splitTaskRef,
  humanizeImStatus,
  formatChatTime,
  formatInboxTime,
  nextAttentionRowAfter,
} from "./imInboxModel";

let refSeq = 1;
const makeThread = (
  id: string,
  overrides: Partial<LocalAgentTaskRecord> = {},
): LocalAgentTaskRecord => ({
  id,
  ref: `ODK-${refSeq++}`,
  title: `Thread ${id}`,
  cwd: "/srv/offdesk",
  machineId: "m1",
  agentKind: "claude",
  status: "in-progress",
  createdAt: 1_000,
  updatedAt: 2_000,
  ...overrides,
});

const makeAgent = (
  id: string,
  name: string,
  overrides: Partial<PrecisionAgentMember> = {},
): PrecisionAgentMember => ({
  id,
  terminalId: `term-${id}`,
  machineId: "m1",
  name,
  status: "idle",
  ...overrides,
});

const makeGroup = (
  id: string,
  name: string,
  overrides: Partial<BotGroupSummary> = {},
): BotGroupSummary => ({
  id,
  user_id: "u1",
  space_id: null,
  name,
  stopped_through_seq: 0,
  latest_seq: 1,
  created_at: 1_000,
  updated_at: 3_000,
  members: [
    {
      group_id: id,
      bot_id: "b1",
      bot_name: "架构师",
      bot_handle: "arch",
      bot_role: "Architect",
      sleep_state: "active",
      last_seen_seq: 1,
      added_at: 1_000,
    },
    {
      group_id: id,
      bot_id: "b2",
      bot_name: "测试官",
      bot_handle: "qa",
      bot_role: "QA",
      sleep_state: "hibernated",
      last_seen_seq: 1,
      added_at: 1_000,
    },
  ],
  last_message: {
    id: "m1",
    group_id: id,
    seq: 1,
    author_kind: "bot",
    author_bot_id: "b1",
    author_name: "架构师",
    text: "灰度发布已就绪\n准备切流",
    root_message_id: null,
    mentioned_bot_ids: [],
    hop_depth: 0,
    status: "posted",
    created_at: 4_000,
  },
  ...overrides,
});

describe("humanizeImStatus", () => {
  it("translates all lifecycle states into natural zh/en copy and never exposes raw internal states", () => {
    const cases: Array<{
      input: Omit<Parameters<typeof humanizeImStatus>[0], "isZh">;
      zh: { tone: string; label: string };
      en: { tone: string; label: string };
    }> = [
      {
        input: { needsApproval: true, working: true, sleepState: "waking" },
        zh: { tone: "approval", label: "等你拍板" },
        en: { tone: "approval", label: "Needs you" },
      },
      {
        input: { error: true, working: true },
        zh: { tone: "error", label: "需要重试" },
        en: { tone: "error", label: "Needs retry" },
      },
      {
        input: { sleepState: "wake_failed" },
        zh: { tone: "error", label: "需要重试" },
        en: { tone: "error", label: "Needs retry" },
      },
      {
        input: { sleepState: "waking", working: true },
        zh: { tone: "waking", label: "正在启动…" },
        en: { tone: "waking", label: "Starting…" },
      },
      {
        input: { working: true, sleepState: "hibernated" },
        zh: { tone: "working", label: "思考中…" },
        en: { tone: "working", label: "Thinking…" },
      },
      {
        input: { sleepState: "hibernated" },
        zh: { tone: "sleep", label: "空闲" },
        en: { tone: "sleep", label: "Idle" },
      },
      {
        input: { sleepState: "hibernating" },
        zh: { tone: "sleep", label: "空闲" },
        en: { tone: "sleep", label: "Idle" },
      },
      {
        input: { sleepState: "active" },
        zh: { tone: "idle", label: "就绪" },
        en: { tone: "idle", label: "Ready" },
      },
      {
        input: { sleepState: null },
        zh: { tone: "idle", label: "就绪" },
        en: { tone: "idle", label: "Ready" },
      },
    ];

    for (const c of cases) {
      const zhRes = humanizeImStatus({ ...c.input, isZh: true });
      const enRes = humanizeImStatus({ ...c.input, isZh: false });
      expect(zhRes).toEqual(c.zh);
      expect(enRes).toEqual(c.en);
      for (const label of [zhRes.label, enRes.label]) {
        expect(label.toLowerCase()).not.toContain("hibernat");
        expect(label.toLowerCase()).not.toContain("waking");
        expect(label.toLowerCase()).not.toContain("wake_failed");
      }
    }
  });
});

describe("buildImInboxRows", () => {
  it("combines threads, hibernated bots without threads, and bot groups into one deduplicated deterministically sorted list", () => {
    const tPinnedSecond = makeThread("t-pin-2", {
      title: "✳ Alpha 主线",
      updatedAt: 1_500,
    });
    const tPinnedFirst = makeThread("t-pin-1", {
      title: "env OFFDESK_RUN_ID=abc claude",
      updatedAt: 1_200,
    });
    const tApproval = makeThread("t-approval", {
      title: "生产部署审批",
      updatedAt: 2_000,
    });
    const tUnread = makeThread("t-unread", {
      title: "客户催款跟进",
      updatedAt: 2_500,
    });
    const tTieB = makeThread("t-tie-b", {
      title: "常规 B",
      updatedAt: 5_000,
    });
    const tTieA = makeThread("t-tie-a", {
      title: "常规 A",
      updatedAt: 5_000,
    });

    const agents: PrecisionAgentMember[] = [
      makeAgent("a-pin-1", "架构师", {
        terminalId: "t-pin-1",
        role: "系统架构",
        sleepState: "active",
      }),
      makeAgent("a-pin-2", "前端助手", {
        terminalId: "t-pin-2",
        sleepState: "hibernated",
      }),
      makeAgent("a-approval", "发布官", {
        terminalId: "t-approval",
        status: "waiting",
        waitingCount: 2,
        unread: true,
      }),
      makeAgent("a-unread", "财务专员", {
        terminalId: "t-unread",
        status: "idle",
        unread: true,
        statusText: "等待客户回执",
      }),
      makeAgent("a-sleepy", "归档专员", {
        terminalId: "t-sleepy-hidden",
        status: "offline",
        sleepState: "hibernated",
        role: "月度归档",
      }),
      makeAgent("a-no-tid", "备用顾问", {
        terminalId: "",
        status: "offline",
        sleepState: "hibernated",
      }),
    ];

    const group = makeGroup("grp-1", "发版作战室", {
      updated_at: 3_500,
      last_message: {
        id: "gm-1",
        group_id: "grp-1",
        seq: 2,
        author_kind: "bot",
        author_bot_id: "a-pin-1",
        author_name: "架构师",
        text: "灰度已准备完毕\n可以开始",
        root_message_id: null,
        mentioned_bot_ids: [],
        hop_depth: 0,
        status: "posted",
        created_at: 6_000,
      },
    });

    const live = new Map<string, ThreadLiveActivity>([
      [
        "t-approval",
        {
          state: "waiting",
          summary: "请确认是否执行数据库迁移",
        },
      ],
    ]);

    const rows = buildImInboxRows({
      // Include duplicate thread & duplicate group to verify deduplication
      threads: [
        tTieB,
        tTieA,
        tUnread,
        tApproval,
        tPinnedSecond,
        tPinnedFirst,
        tPinnedFirst,
      ],
      agents,
      botGroups: [group, group],
      pinnedThreadIds: ["t-pin-1", "t-pin-2"],
      threadLiveActivityById: live,
      isZh: true,
    });

    // Deterministic order:
    // 1. Pinned in exact pinnedThreadIds order: t-pin-1, t-pin-2
    // 2. Latest first (tie-break by id asc); being unread doesn't move a row
    //    group:grp-1 (6000), t-tie-a (5000), t-tie-b (5000), t-unread (2500), t-approval (2000), t-sleepy-hidden (0)
    // Note: a-no-tid has empty terminalId (0 active clones) and no unread/approval, so it
    // lives cleanly in Contacts/Team instead of synthesizing a ghost inbox row.
    expect(rows.map((r) => r.id)).toEqual([
      "t-pin-1",
      "t-pin-2",
      "group:grp-1",
      "t-tie-a",
      "t-tie-b",
      "t-unread",
      "t-approval",
      "t-sleepy-hidden",
    ]);

    // Generic CLI launch title falls back to agent name
    const pin1 = rows.find((r) => r.id === "t-pin-1")!;
    expect(pin1.title).toBe("架构师");
    expect(pin1.subtitle).toBe("系统架构");
    expect(pin1.pinned).toBe(true);

    // An agent's own chat has the agent's name, whatever the terminal is called
    const pin2 = rows.find((r) => r.id === "t-pin-2")!;
    expect(pin2.title).toBe("前端助手");
    expect(pin2.primary).toBe(true);
    expect(pin2.author).toBeUndefined();
    expect(pin2.statusTone).toBe("sleep");
    expect(pin2.statusLabel).toBe("空闲");

    // Approval row uses live summary & waiting count
    const approval = rows.find((r) => r.id === "t-approval")!;
    expect(approval.needsApproval).toBe(true);
    expect(approval.statusTone).toBe("approval");
    expect(approval.statusLabel).toBe("等你拍板");
    expect(approval.preview).toBe("请确认是否执行数据库迁移");
    expect(approval.unread).toBe(true);
    expect(approval.unreadCount).toBe(2);

    // Group row has 1-line preview with author prefix and member count subtitle
    const grp = rows.find((r) => r.id === "group:grp-1")!;
    expect(grp.kind).toBe("group");
    expect(grp.subtitle).toBe("2 位成员");
    expect(grp.preview).toBe("架构师: 灰度已准备完毕 可以开始");
    expect(grp.lastActivityMs).toBe(6_000);

    // Hibernated bots WITH a primary terminalId still appear in the stream
    const sleepy = rows.find((r) => r.id === "t-sleepy-hidden")!;
    expect(sleepy.kind).toBe("thread");
    expect(sleepy.thread).toBeUndefined();
    expect(sleepy.agent?.id).toBe("a-sleepy");
    expect(sleepy.title).toBe("归档专员");
    expect(sleepy.statusTone).toBe("sleep");
    expect(sleepy.statusLabel).toBe("空闲");
    expect(sleepy.preview).toBe("月度归档");

    // 0-clone bot without urgent unread/approval does NOT synthesize a ghost row
    expect(rows.find((r) => r.id === "a-no-tid")).toBeUndefined();
  });

  it("skips 0-clone Bots from inbox stream unless they have urgent unread or approval state", () => {
    const idleZeroClone = makeAgent("bot-zero-idle", "待命助手", {
      terminalId: "",
      sessionIds: [],
      status: "idle",
      unread: false,
    });
    const urgentZeroClone = makeAgent("bot-zero-urgent", "紧急审批助手", {
      terminalId: "",
      sessionIds: [],
      status: "waiting",
      waitingCount: 1,
      unread: false,
    });
    const unreadZeroClone = makeAgent("bot-zero-unread", "未读通知助手", {
      terminalId: "",
      sessionIds: [],
      status: "offline",
      unread: true,
    });

    const rows = buildImInboxRows({
      threads: [],
      agents: [idleZeroClone, urgentZeroClone, unreadZeroClone],
      pinnedThreadIds: [],
      isZh: true,
    });

    expect(rows.map((r) => r.id)).toEqual([
      "bot-zero-unread",
      "bot-zero-urgent",
    ]);
  });

  it("computes dueBadge tones (overdue, soon, normal) from agent.dueAt and dueLabel", () => {
    const fixedNow = new Date(2026, 11, 25, 10, 0, 0); // 2026-12-25 local
    const threads = [
      makeThread("t-over", { title: "逾期项目", updatedAt: 3_000 }),
      makeThread("t-soon", { title: "临期项目", updatedAt: 2_000 }),
      makeThread("t-norm", { title: "远期项目", updatedAt: 1_000 }),
    ];
    const agents = [
      makeAgent("a-over", "A", {
        terminalId: "t-over",
        dueAt: "2026-12-23",
        dueLabel: "交期",
      }),
      makeAgent("a-soon", "B", {
        terminalId: "t-soon",
        dueAt: "2026-12-27",
        dueLabel: "发版",
      }),
      makeAgent("a-norm", "C", {
        terminalId: "t-norm",
        dueAt: "2027-01-10",
        dueLabel: "里程碑",
      }),
    ];

    const rows = buildImInboxRows({
      threads,
      agents,
      pinnedThreadIds: [],
      isZh: true,
      now: fixedNow,
    });

    expect(rows.find((r) => r.id === "t-over")?.dueBadge).toEqual({
      text: "交期 逾期 2 天",
      tone: "overdue",
    });
    expect(rows.find((r) => r.id === "t-soon")?.dueBadge).toEqual({
      text: "发版 剩 2 天",
      tone: "soon",
    });
    expect(rows.find((r) => r.id === "t-norm")?.dueBadge).toEqual({
      text: "里程碑 剩 16 天",
      tone: "normal",
    });
  });

  it("does not double-count unread across primary and sub-session threads of the same bot", () => {
    const primary = makeThread("t-main", { title: "主线", updatedAt: 5_000 });
    const sub = makeThread("t-sub", { title: "子任务", updatedAt: 4_000 });
    const bot = makeAgent("b1", "全栈开发", {
      terminalId: "t-main",
      sessionIds: ["t-main", "t-sub"],
      unread: true,
      status: "idle",
      sessionStatuses: { "t-sub": "working" },
    });

    const rows = buildImInboxRows({
      threads: [primary, sub],
      agents: [bot],
      pinnedThreadIds: [],
      isZh: false,
    });

    expect(rows).toHaveLength(2);
    const mainRow = rows.find((r) => r.id === "t-main")!;
    const subRow = rows.find((r) => r.id === "t-sub")!;
    expect(mainRow.unread).toBe(true);
    expect(subRow.unread).toBe(false);
    expect(subRow.working).toBe(true);
    expect(subRow.statusTone).toBe("working");
    expect(subRow.statusLabel).toBe("Thinking…");

    const counts = computeImInboxCounts(rows);
    expect(counts.unread).toBe(1);
    expect(counts.totalAttention).toBe(1);
  });

  it("shows what was last said in a chat without a bot, unless the agent is busy", () => {
    const threads = ["t-agent", "t-user", "t-busy", "t-shell"].map((id) =>
      makeThread(id),
    );
    const rows = buildImInboxRows({
      threads,
      agents: [],
      pinnedThreadIds: [],
      threadLiveActivityById: new Map([
        ["t-busy", { state: "working" as const, summary: "正在核对结果" }],
      ]),
      lastSaidById: new Map([
        ["t-agent", { role: "agent" as const, text: "**Merged.** See [the PR](https://example.com/1)" }],
        ["t-user", { role: "user" as const, text: "Fix the login bug" }],
        ["t-busy", { role: "user" as const, text: "Run the tests" }],
      ]),
      isZh: true,
    });
    const preview = (id: string) => rows.find((r) => r.id === id)!.preview;
    expect(preview("t-agent")).toBe("Merged. See the PR");
    expect(preview("t-user")).toBe("你：Fix the login bug");
    expect(preview("t-busy")).toBe("正在核对结果");
    expect(preview("t-shell")).not.toBe("");
  });

  it("derives group status tone from member sleep_state without leaking raw values", () => {
    const wakingGroup = makeGroup("g-wake", "启动群", {
      members: [
        {
          group_id: "g-wake",
          bot_id: "b1",
          bot_name: "Bot1",
          bot_handle: "b1",
          bot_role: "Dev",
          sleep_state: "waking",
          last_seen_seq: 1,
          added_at: 1000,
        },
      ],
      last_message: null,
    });
    const sleepGroup = makeGroup("g-sleep", "归档群", {
      members: [
        {
          group_id: "g-sleep",
          bot_id: "b2",
          bot_name: "Bot2",
          bot_handle: "b2",
          bot_role: "Ops",
          sleep_state: "hibernated",
          last_seen_seq: 1,
          added_at: 1000,
        },
      ],
      last_message: null,
    });

    const rows = buildImInboxRows({
      threads: [],
      agents: [],
      botGroups: [wakingGroup, sleepGroup],
      pinnedThreadIds: [],
      isZh: false,
    });

    const wakeRow = rows.find((r) => r.id === "group:g-wake")!;
    expect(wakeRow.statusTone).toBe("waking");
    expect(wakeRow.statusLabel).toBe("Starting…");
    expect(wakeRow.preview).toBe("1 member");

    const sleepRow = rows.find((r) => r.id === "group:g-sleep")!;
    expect(sleepRow.statusTone).toBe("sleep");
    expect(sleepRow.statusLabel).toBe("Idle");
  });
});

describe("filterImInboxRows & computeImInboxCounts", () => {
  const rows = buildImInboxRows({
    threads: [
      makeThread("t1", {
        title: "Frontend Refactor",
        spaceId: "space-a",
        updatedAt: 4_000,
      }),
      makeThread("t2", {
        title: "Deploy Production",
        spaceId: "space-a",
        updatedAt: 3_000,
      }),
      makeThread("t3", {
        title: "Invoice Follow-up",
        spaceId: "space-b",
        updatedAt: 2_000,
      }),
    ],
    agents: [
      makeAgent("a1", "Alice Dev", {
        terminalId: "t1",
        spaceId: "space-a",
        unread: true,
      }),
      makeAgent("a2", "Bob Ops", {
        terminalId: "t2",
        spaceId: "space-a",
        status: "waiting",
        waitingCount: 1,
        unread: true,
      }),
      makeAgent("a3", "Carol Finance", {
        terminalId: "t3",
        spaceId: "space-b",
        statusText: "Checking Q4 receipts",
      }),
    ],
    botGroups: [
      makeGroup("g1", "Release Squad", {
        space_id: "space-a",
      }),
    ],
    pinnedThreadIds: ["t1"],
    isZh: false,
  });

  it("computes counts without double-counting rows that are both approval and unread", () => {
    // t1: pinned + unread; t2: approval + unread; t3: idle; group:g1: idle
    expect(computeImInboxCounts(rows)).toEqual({
      all: 4,
      unread: 2,
      approval: 1,
      pinned: 1,
      totalAttention: 2,
    });
  });

  it("filters by spaceId, filter tab, and case-insensitive query across title/subtitle/preview/agent/group", () => {
    expect(
      filterImInboxRows({ rows, filter: "all", spaceId: "space-a" }).map(
        (r) => r.id,
      ),
    ).toEqual(["t1", "group:g1", "t2"]);

    expect(
      filterImInboxRows({
        rows,
        filter: "all",
        spaceId: ORG_OVERVIEW_SCOPE_ID,
      }),
    ).toHaveLength(4);

    expect(
      filterImInboxRows({ rows, filter: "unread" }).map((r) => r.id),
    ).toEqual(["t1", "t2"]);

    // Query matching agent.name / subtitle
    expect(
      filterImInboxRows({ rows, filter: "all", query: "bob ops" }).map(
        (r) => r.id,
      ),
    ).toEqual(["t2"]);

    // Query matching preview
    expect(
      filterImInboxRows({ rows, filter: "all", query: "q4 receipts" }).map(
        (r) => r.id,
      ),
    ).toEqual(["t3"]);

    // Query matching group.name
    expect(
      filterImInboxRows({ rows, filter: "all", query: "release squad" }).map(
        (r) => r.id,
      ),
    ).toEqual(["group:g1"]);
  });
});

describe("nextAttentionRowAfter", () => {
  it("visits every row that waits for the user, in list order, then starts over", () => {
    const rows = buildImInboxRows({
      threads: [
        makeThread("t-pin-unread", { title: "Pinned Unread", updatedAt: 5_000 }),
        makeThread("t-approval", { title: "Needs Approval", updatedAt: 3_000 }),
        makeThread("t-other-unread", { title: "Other Unread", updatedAt: 4_000 }),
        makeThread("t-idle", { title: "Idle", updatedAt: 1_000 }),
      ],
      agents: [
        makeAgent("a1", "PinBot", { terminalId: "t-pin-unread", unread: true }),
        makeAgent("a2", "AppBot", {
          terminalId: "t-approval",
          status: "waiting",
          waitingCount: 1,
          unread: true,
        }),
        makeAgent("a3", "UnreadBot", {
          terminalId: "t-other-unread",
          unread: true,
        }),
      ],
      pinnedThreadIds: ["t-pin-unread"],
      isZh: true,
    });

    // In the list's own order, round and round
    const visited: (string | undefined)[] = [];
    let row = nextAttentionRowAfter(rows, null);
    for (let i = 0; i < 4; i += 1) {
      visited.push(row?.id);
      row = nextAttentionRowAfter(rows, row?.id ?? null);
    }
    expect(visited).toEqual(["t-pin-unread", "t-other-unread", "t-approval", "t-pin-unread"]);
    expect(nextAttentionRowAfter(rows.filter((r) => r.id === "t-idle"), null)).toBeNull();
  });
});

describe("chatName", () => {
  const agent = { name: "网站开发", sessionTaskRefs: { t2: "OFF-241" } };
  const name = (id: string, title: string, isPrimary = false, who: typeof agent | null = agent) =>
    chatName({ thread: { id, title }, agent: who, isPrimary, isZh: true });

  it("gives an agent's own chat the agent's name", () => {
    expect(name("t1", "随便什么标题", true)).toEqual({ title: "网站开发", isTask: false });
  });
  it("keeps a task's number apart from its name", () => {
    expect(name("t2", "首页改版")).toMatchObject({ title: "首页改版", taskRef: "OFF-241" });
    expect(name("t3", "OFF-242 结账流程")).toMatchObject({ title: "结账流程", taskRef: "OFF-242" });
  });
  it("falls back for a chat that has no name of its own", () => {
    expect(name("t2", "claude --resume abc").title).toBe("OFF-241");
    expect(name("t4", "claude --resume abc").title).toBe("支线会话");
    expect(name("t5", "zsh", false, null)).toEqual({ title: "", isTask: false });
    expect(name("t5", "升级依赖", false, null).title).toBe("升级依赖");
  });
});

describe("formatChatTime", () => {
  const now = new Date(2026, 11, 25, 0, 30).getTime();
  const at = (day: number, h: number, m: number) => new Date(2026, 11, day, h, m).getTime();
  it("is the clock for today and a day before that, just after midnight too", () => {
    expect(formatChatTime(at(25, 0, 9), now, true)).toBe("00:09");
    expect(formatChatTime(at(25, 0, 9), now, false)).toBe("12:09 AM");
    expect(formatChatTime(at(24, 23, 50), now, true)).toBe("昨天");
    expect(formatChatTime(at(24, 9, 0), now, true)).toBe("昨天");
    expect(formatChatTime(at(23, 23, 50), now, true)).toBe("周三");
    expect(formatChatTime(at(3, 9, 0), now, true)).toBe("12/3");
    expect(formatChatTime(0, now, true)).toBe("");
  });
});

describe("formatInboxTime", () => {
  const now = new Date(2026, 11, 25, 15, 0).getTime();
  const ago = (ms: number) => formatInboxTime(now - ms, now, true);
  const HOUR = 3_600_000;
  it("is a clock for today, then a day, a weekday and a date", () => {
    expect([ago(5_000), ago(3 * 60_000), ago(2 * HOUR)]).toEqual(["刚刚", "3 分钟", "2 小时"]);
    expect([ago(24 * HOUR), ago(48 * HOUR), ago(22 * 24 * HOUR)]).toEqual(["昨天", "周三", "12/3"]);
    expect(formatInboxTime(new Date(2025, 11, 3).getTime(), now, false)).toBe("Dec 3, 2025");
    expect(formatInboxTime(0, now, true)).toBe("");
  });
});

describe("IM data hygiene (raw CLI/path titles & real latest message previews)", () => {
  it("detects raw CLI launches, session flags, and filesystem paths via isRawCliOrPathTitle", () => {
    expect(isRawCliOrPathTitle("agy --conversation 4 ~/p/webmux")).toBe(true);
    expect(isRawCliOrPathTitle("agy --conversation 9 ~/...")).toBe(true);
    expect(isRawCliOrPathTitle("claude --resume sess-1")).toBe(true);
    expect(isRawCliOrPathTitle("codex --dangerously-skip-permissions")).toBe(
      true,
    );
    expect(isRawCliOrPathTitle("zsh")).toBe(true);
    expect(isRawCliOrPathTitle("python3 script.py")).toBe(true);
    expect(isRawCliOrPathTitle("~/p/webmux")).toBe(true);
    expect(isRawCliOrPathTitle("/Users/me/projects/webmux")).toBe(true);
    expect(isRawCliOrPathTitle("./packages/app")).toBe(true);
    expect(isRawCliOrPathTitle("C:\\Users\\me\\webmux")).toBe(true);

    expect(isRawCliOrPathTitle("催款跟进")).toBe(false);
    expect(isRawCliOrPathTitle("业务回复 · 接入KIT")).toBe(false);
    expect(isRawCliOrPathTitle("市场调研与问卷")).toBe(false);
    expect(isRawCliOrPathTitle("")).toBe(false);
    expect(isRawCliOrPathTitle(null)).toBe(false);

    // cleanConversationTitle returns fallback when fallback is non-empty, keeps compatibility when empty
    expect(
      cleanConversationTitle("agy --conversation 4 ~/p/webmux", "webmux 开发"),
    ).toBe("webmux 开发");
    expect(cleanConversationTitle("~/p/webmux", "webmux 开发")).toBe(
      "webmux 开发",
    );
    expect(cleanConversationTitle("agy --conversation 4 ~/p/webmux")).toBe(
      "agy --conversation 4 ~/p/webmux",
    );
  });

  it("replaces raw CLI commands and paths with agent.name (or agentName · taskRef for sub-sessions) and keeps meaningful titles", () => {
    const primaryCli = makeThread("t-cli", {
      title: "agy --conversation 4 ~/p/webmux",
      updatedAt: 5_000,
    });
    const primaryPath = makeThread("t-path", {
      title: "~/p/webmux",
      updatedAt: 4_000,
    });
    const subWithRef = makeThread("t-sub-ref", {
      title: "agy --conversation 9 ~/p/webmux",
      updatedAt: 3_000,
    });
    const subNoRef = makeThread("t-sub-noref", {
      title: "/home/me/webmux",
      updatedAt: 2_500,
    });
    const meaningful = makeThread("t-real", {
      title: "催款跟进",
      updatedAt: 2_000,
    });

    const agents: PrecisionAgentMember[] = [
      makeAgent("bot-1", "webmux 开发", {
        terminalId: "t-cli",
        sessionIds: ["t-cli", "t-sub-ref", "t-sub-noref"],
        sessionTaskRefs: { "t-sub-ref": "ODK-350" },
        role: "全栈开发工程师",
      }),
      makeAgent("bot-2", "webmux 开发", {
        terminalId: "t-path",
        role: "全栈开发工程师",
      }),
      makeAgent("bot-3", "外贸助理", {
        terminalId: "t-real",
        role: "专职伽顺服饰与 YogaSew 外贸跟单",
      }),
    ];

    const rows = buildImInboxRows({
      threads: [primaryCli, primaryPath, subWithRef, subNoRef, meaningful],
      agents,
      pinnedThreadIds: [],
      isZh: true,
    });

    const cliRow = rows.find((r) => r.id === "t-cli")!;
    expect(cliRow.title).toBe("webmux 开发");
    expect(cliRow.title).not.toContain("agy --conversation");

    const pathRow = rows.find((r) => r.id === "t-path")!;
    expect(pathRow.title).toBe("webmux 开发");
    expect(pathRow.title).not.toContain("~/p/webmux");

    const subRefRow = rows.find((r) => r.id === "t-sub-ref")!;
    expect(subRefRow.title).toBe("ODK-350");
    // Its number isn't said twice, and who is on it comes with the second line
    expect(subRefRow.taskRef).toBeUndefined();
    expect(subRefRow.author).toBe("webmux 开发");

    const subNoRefRow = rows.find((r) => r.id === "t-sub-noref")!;
    expect(subNoRefRow.title).toBe("支线会话");

    const realRow = rows.find((r) => r.id === "t-real")!;
    expect(realRow.title).toBe("外贸助理");
  });

  it("tells an agent's own chat, a task it is on and a plain chat apart", () => {
    const rows = buildImInboxRows({
      threads: [
        makeThread("t-own", { title: "主线", updatedAt: 5_000 }),
        makeThread("t-task", { title: "OFF-240 · 12 月月报", updatedAt: 4_000 }),
        makeThread("t-asked", { title: "圣诞广告", updatedAt: 3_000 }),
        makeThread("t-plain", {
          title: "OFF-9 升级依赖",
          cwd: "/Users/dev/workspaces/acme-shop",
          updatedAt: 2_000,
        }),
        makeThread("t-home", { title: "随便问问", cwd: "/Users/dev", updatedAt: 1_000 }),
      ],
      agents: [
        makeAgent("bot-1", "数据分析", {
          terminalId: "t-own",
          sessionIds: ["t-own", "t-task", "t-asked"],
          sessionTaskRefs: { "t-asked": "OFF-244" },
          lastText: "记住了",
          lastRole: "assistant",
        }),
      ],
      pinnedThreadIds: [],
      lastSaidById: new Map([
        ["t-task", { text: "月报做好了", role: "agent", at_ms: 1 }],
        ["t-asked", { text: "预算再看一眼", role: "user", at_ms: 1 }],
      ]) as never,
      isZh: true,
    });
    const row = (id: string) => rows.find((r) => r.id === id)!;
    expect(row("t-own")).toMatchObject({ title: "数据分析", primary: true, preview: "记住了" });
    expect(row("t-own").author).toBeUndefined();
    expect(row("t-task")).toMatchObject({
      title: "12 月月报",
      taskRef: "OFF-240",
      author: "数据分析",
      preview: "月报做好了",
      primary: false,
    });
    // 你：… already says who
    expect(row("t-asked")).toMatchObject({ title: "圣诞广告", taskRef: "OFF-244", preview: "你：预算再看一眼" });
    expect(row("t-asked").author).toBeUndefined();
    // Without an agent the title stays as it is, and the folder stands in for a picture
    expect(row("t-plain")).toMatchObject({ title: "OFF-9 升级依赖", project: "acme-shop" });
    expect(row("t-plain").taskRef).toBeUndefined();
    expect(row("t-home").project).toBe("~");
    // What is no longer in the title can still be searched for
    for (const query of ["主线", "OFF-240", "acme-shop"]) {
      expect(filterImInboxRows({ rows, filter: "all", query })).toHaveLength(1);
    }
  });

  it("doesn't call an agent's own chat busy or waiting because of a task", () => {
    const rows = buildImInboxRows({
      threads: [makeThread("t-own", { title: "主线" }), makeThread("t-task", { title: "OFF-240 · 月报" })],
      agents: [
        makeAgent("bot-1", "数据分析", {
          terminalId: "t-own",
          sessionIds: ["t-own", "t-task"],
          sessionStatuses: { "t-own": "idle", "t-task": "waiting" },
          status: "waiting",
          waitingCount: 1,
          lastText: "记住了",
          lastRole: "assistant",
        }),
      ],
      pinnedThreadIds: [],
      isZh: true,
    });
    const row = (id: string) => rows.find((r) => r.id === id)!;
    expect(row("t-own")).toMatchObject({ needsApproval: false, working: false, preview: "记住了" });
    expect(row("t-task").needsApproval).toBe(true);
  });

  it("splits a task's number from its name", () => {
    expect(splitTaskRef("OFF-240 · 12 月月报")).toEqual({ title: "12 月月报", ref: "OFF-240" });
    expect(splitTaskRef("OFF-229：修复空间菜单")).toEqual({ title: "修复空间菜单", ref: "OFF-229" });
    expect(splitTaskRef("首页改版 · OFF-241")).toEqual({ title: "首页改版", ref: "OFF-241" });
    expect(splitTaskRef("OFF-240")).toEqual({ title: "OFF-240", ref: null });
    expect(splitTaskRef("GPT-4 的价格")).toEqual({ title: "GPT-4 的价格", ref: null });
  });

  it("renders agent.lastText as Line 2 preview (with 你：/You: prefix for user role) instead of agent.role and obeys priority order", () => {
    expect(
      formatLastMessagePreview(
        "[Offdesk] 用户：请把最新报价单发给客户",
        "user",
        true,
      ),
    ).toBe("你：请把最新报价单发给客户");
    // Another Agent's message isn't the user's own
    expect(
      formatLastMessagePreview("[offdesk orch 646635bd reply from orchestrator | thread 27645dce] 先别发布", "user"),
    ).toBe("先别发布");
    expect(
      formatLastMessagePreview("Send latest quote", "user", false),
    ).toBe("You: Send latest quote");
    expect(
      formatLastMessagePreview(
        "**报价单已发出** [查看](https://example.com)\n后续继续跟进",
        "assistant",
        true,
      ),
    ).toBe("报价单已发出 查看");
    expect(
      formatLastMessagePreview(
        "[Offdesk] 你是 Bot「调研助手」。运行 offdesk dossier 读取你的档案（v7）",
        "user",
        true,
      ),
    ).toBe("");

    const tAssistant = makeThread("t-asst", {
      title: "agy --conversation 4 ~/p/webmux",
      updatedAt: 1_000,
    });
    const tUser = makeThread("t-user", {
      title: "催款跟进",
      updatedAt: 1_000,
    });
    const tLiveWins = makeThread("t-live", {
      title: "发版任务",
      updatedAt: 1_000,
    });
    const tFallbackRole = makeThread("t-norole", {
      title: "~/p/webmux",
      updatedAt: 1_000,
    });

    const agents: PrecisionAgentMember[] = [
      makeAgent("b-asst", "webmux 开发", {
        terminalId: "t-asst",
        role: "专职伽顺服饰与 YogaSew...",
        lastText: "已完成 Feishu 壳体数据清洗并跑通测试",
        lastRole: "assistant",
        lastAt: 9_000,
        statusText: "旧状态",
      }),
      makeAgent("b-user", "外贸助理", {
        terminalId: "t-user",
        role: "专职伽顺服饰与 YogaSew...",
        lastText: "催一下 JJ 的尾款什么时候打",
        lastRole: "user",
        lastAt: 10_000,
      }),
      makeAgent("b-live", "发布官", {
        terminalId: "t-live",
        role: "自动化发布",
        status: "working",
        lastText: "上一条历史消息",
        lastRole: "assistant",
        lastAt: 8_000,
      }),
      makeAgent("b-empty", "新入职助手", {
        terminalId: "t-norole",
        role: "负责资料归档",
        lastText: null,
        lastRole: null,
        lastAt: null,
      }),
      makeAgent("b-hibernated", "休眠助手", {
        terminalId: "t-hibernated-only",
        status: "offline",
        sleepState: "hibernated",
        role: "老的岗位描述",
        lastText: "昨天已经同步完毕",
        lastRole: "assistant",
        lastAt: 9_500,
      }),
    ];

    const live = new Map<string, ThreadLiveActivity>([
      [
        "t-live",
        {
          state: "working",
          summary: "正在执行 vitest 单元测试",
        },
      ],
    ]);

    const rows = buildImInboxRows({
      threads: [tAssistant, tUser, tLiveWins, tFallbackRole],
      agents,
      pinnedThreadIds: [],
      threadLiveActivityById: live,
      isZh: true,
    });

    // lastActivityMs incorporates agent.lastAt and sorts newest first:
    // t-user (10_000) > t-hibernated-only (9_500) > t-asst (9_000) > t-live (8_000) > t-norole (1_000)
    expect(rows.map((r) => r.id)).toEqual([
      "t-user",
      "t-hibernated-only",
      "t-asst",
      "t-live",
      "t-norole",
    ]);

    const asstRow = rows.find((r) => r.id === "t-asst")!;
    expect(asstRow.preview).toBe("已完成 Feishu 壳体数据清洗并跑通测试");
    expect(asstRow.preview).not.toContain("专职伽顺服饰");
    expect(asstRow.lastActivityMs).toBe(9_000);

    const userRow = rows.find((r) => r.id === "t-user")!;
    expect(userRow.preview).toBe("你：催一下 JJ 的尾款什么时候打");
    expect(userRow.lastActivityMs).toBe(10_000);

    const liveRow = rows.find((r) => r.id === "t-live")!;
    // What it is doing, not the command line
    expect(liveRow.preview).toBe("正在运行命令");

    const fallbackRow = rows.find((r) => r.id === "t-norole")!;
    expect(fallbackRow.preview).toBe("负责资料归档");

    const hibernatedRow = rows.find((r) => r.id === "t-hibernated-only")!;
    expect(hibernatedRow.preview).toBe("昨天已经同步完毕");
    expect(hibernatedRow.lastActivityMs).toBe(9_500);
  });

  it("propagates lastText/lastRole/lastAt/embedSessionCount/activeRoutineCount through deriveAgentMembers and detects changes in stabilizeAgentMembers", () => {
    const baseBot: TerminalBot = {
      id: "bot-1",
      space_id: null,
      terminal_id: "term-1",
      machine_id: "m1",
      name: "webmux 开发",
      handle: "webmux",
      role: "工程师",
      created_at: 1_000,
      updated_at: 2_000,
      last_text: "第一条消息",
      last_role: "assistant",
      last_at: 5_000,
      embed_session_count: 2,
      active_routine_count: 1,
    };

    const derived1 = deriveAgentMembers([baseBot]);
    expect(derived1[0]).toMatchObject({
      lastText: "第一条消息",
      lastRole: "assistant",
      lastAt: 5_000,
      embedSessionCount: 2,
      activeRoutineCount: 1,
    });

    const sameRef = stabilizeAgentMembers(derived1, deriveAgentMembers([baseBot]));
    expect(sameRef).toBe(derived1);

    const updatedBot: TerminalBot = {
      ...baseBot,
      last_text: "第二条最新消息",
      last_role: "user",
      last_at: 6_000,
    };
    const updated = stabilizeAgentMembers(
      derived1,
      deriveAgentMembers([updatedBot]),
    );
    expect(updated).not.toBe(derived1);
    expect(updated[0]).toMatchObject({
      lastText: "第二条最新消息",
      lastRole: "user",
      lastAt: 6_000,
    });
  });
});
