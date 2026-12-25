import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";
import { ORG_OVERVIEW_SCOPE_ID } from "@/lib/unifiedSpaces";
import {
  buildImInboxRows,
  computeImInboxCounts,
  filterImInboxRows,
  humanizeImStatus,
  resolveNextAttentionRow,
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
    // 2. needsApproval: t-approval
    // 3. unread: t-unread
    // 4. lastActivityMs desc (tie-break by id asc):
    //    group:grp-1 (6000), t-tie-a (5000), t-tie-b (5000), a-no-tid (0), t-sleepy-hidden (0)
    expect(rows.map((r) => r.id)).toEqual([
      "t-pin-1",
      "t-pin-2",
      "t-approval",
      "t-unread",
      "group:grp-1",
      "t-tie-a",
      "t-tie-b",
      "a-no-tid",
      "t-sleepy-hidden",
    ]);

    // Generic CLI launch title falls back to agent name
    const pin1 = rows.find((r) => r.id === "t-pin-1")!;
    expect(pin1.title).toBe("架构师");
    expect(pin1.subtitle).toBe("系统架构");
    expect(pin1.pinned).toBe(true);

    // Cleaned thread title keeps agent name as subtitle when distinct
    const pin2 = rows.find((r) => r.id === "t-pin-2")!;
    expect(pin2.title).toBe("Alpha 主线");
    expect(pin2.subtitle).toBe("前端助手");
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

    // Hibernated bots without threads are synthesized with id = terminalId || agent.id
    const sleepy = rows.find((r) => r.id === "t-sleepy-hidden")!;
    expect(sleepy.kind).toBe("thread");
    expect(sleepy.thread).toBeUndefined();
    expect(sleepy.agent?.id).toBe("a-sleepy");
    expect(sleepy.title).toBe("归档专员");
    expect(sleepy.statusTone).toBe("sleep");
    expect(sleepy.statusLabel).toBe("空闲");
    expect(sleepy.preview).toBe("月度归档");

    const noTid = rows.find((r) => r.id === "a-no-tid")!;
    expect(noTid.title).toBe("备用顾问");
    expect(noTid.preview).toBe("空闲");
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
    ).toEqual(["t1", "t2", "group:g1"]);

    expect(
      filterImInboxRows({
        rows,
        filter: "all",
        spaceId: ORG_OVERVIEW_SCOPE_ID,
      }),
    ).toHaveLength(4);

    expect(
      filterImInboxRows({ rows, filter: "approval" }).map((r) => r.id),
    ).toEqual(["t2"]);

    expect(
      filterImInboxRows({ rows, filter: "unread" }).map((r) => r.id),
    ).toEqual(["t1", "t2"]);

    expect(
      filterImInboxRows({ rows, filter: "pinned" }).map((r) => r.id),
    ).toEqual(["t1"]);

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

describe("resolveNextAttentionRow", () => {
  it("prefers needsApproval over unread, excludes activeRowId, and returns null when none left", () => {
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

    // Even though t-pin-unread is first in sorted rows, needsApproval (t-approval) wins
    expect(resolveNextAttentionRow(rows, "t-idle")?.id).toBe("t-approval");
    expect(resolveNextAttentionRow(rows, null)?.id).toBe("t-approval");

    // Excluding active approval row falls back to first unread row (t-pin-unread)
    expect(resolveNextAttentionRow(rows, "t-approval")?.id).toBe(
      "t-pin-unread",
    );

    // When only one attention row exists and it is active, returns null
    const single = rows.filter((r) => r.id === "t-approval" || r.id === "t-idle");
    expect(resolveNextAttentionRow(single, "t-approval")).toBeNull();
  });
});
