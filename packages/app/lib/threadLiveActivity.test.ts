import { describe, expect, it } from "vitest";
import type { BrowserStateSnapshot, LocalAgentTaskRecord } from "@offdesk/shared";
import {
  formatCompactAgentHandle,
  isValidCompactAgentHandle,
  normalizeCompactAgentHandle,
  suggestCompactAgentHandle,
} from "./agentHandle";
import {
  STALE_BACKGROUND_WORK_MS,
  STALE_SWARM_MEMBER_MS,
  buildThreadLiveActivityMap,
  getActiveBackgroundWorkItems,
  getActiveWorkingSwarmMembers,
  getEarliestBackgroundWorkExpiryDeadlineMs,
  getEarliestSwarmExpiryDeadlineMs,
  resolveEffectiveStructuredStatus,
} from "./threadLiveActivity";

const TEST_NOW = 1_700_000_000_000;

function makeThread(
  id: string,
  title = "Test thread",
  updatedAt = TEST_NOW - 10_000,
): LocalAgentTaskRecord {
  return {
    id,
    ref: "ODK-1",
    title,
    cwd: "/srv/app",
    machineId: "mac-1",
    agentKind: "claude",
    status: "in-progress",
    createdAt: TEST_NOW - 60_000,
    updatedAt,
  };
}

describe("agentHandle (<= 6 char compact handle rules)", () => {
  it("normalizes and clamps handles to 6 lowercase alphanumeric chars", () => {
    expect(normalizeCompactAgentHandle(" @ODK-Dev! ")).toBe("odkdev");
    expect(normalizeCompactAgentHandle("zalify-sales-en")).toBe("zalify");
    expect(normalizeCompactAgentHandle("PM_01")).toBe("pm01");
  });

  it("validates 1-6 char lowercase ASCII handles", () => {
    expect(isValidCompactAgentHandle("odk")).toBe(true);
    expect(isValidCompactAgentHandle("@sales1")).toBe(true);
    expect(isValidCompactAgentHandle("")).toBe(false);
    expect(isValidCompactAgentHandle("toolong")).toBe(false);
    expect(isValidCompactAgentHandle("销售")).toBe(false);
  });

  it("derives readable compact @handle for ASCII, mixed, and CJK agents", () => {
    expect(
      formatCompactAgentHandle({ name: "ODK开发", handle: "odk" }),
    ).toBe("@odk");
    expect(
      formatCompactAgentHandle({ name: "app全栈工程师", handle: "app" }),
    ).toBe("@app");
    expect(
      formatCompactAgentHandle({ name: "Mogiu Dev", handle: "mogiu-dev" }),
    ).toBe("@mogiu");
    expect(
      formatCompactAgentHandle({ name: "销售", handle: "bot-9cd1" }),
    ).toBe("@销售");
    expect(
      formatCompactAgentHandle({ name: "销售", handle: "bot-9cd1" }, "sales"),
    ).toBe("@sales");
    expect(suggestCompactAgentHandle("PM 助手")).toBe("pm");
  });
});

describe("buildThreadLiveActivityMap", () => {
  const now = 1_700_000_000_000;

  it("surfaces waiting prompt, progress.current, and live tool call summaries", () => {
    const snapshot: BrowserStateSnapshot = {
      snapshot_seq: 1,
      machines: [],
      terminals: [],
      machine_stats: [],
      control_leases: [],
      agent_runs: [
        {
          id: "run-wait",
          machine_id: "mac-1",
          terminal_id: "t-wait",
          agent: "claude",
          cwd: "/srv/app",
          status: "waiting",
          request: {
            id: "req-1",
            kind: "approval",
            prompt: "允许运行 git push origin main？",
            source: "hooks",
            created_at_ms: now - 5_000,
          },
          started_at_ms: now - 20_000,
          updated_at_ms: now - 1_000,
        },
        {
          id: "run-work",
          machine_id: "mac-1",
          terminal_id: "t-work",
          agent: "claude",
          cwd: "/srv/app",
          status: "working",
          progress: {
            done: 2,
            total: 4,
            current: "运行 pnpm typecheck && vitest",
          },
          started_at_ms: now - 10_000,
          updated_at_ms: now - 500,
        },
        {
          id: "run-idle",
          machine_id: "mac-1",
          terminal_id: "t-idle",
          agent: "claude",
          cwd: "/srv/app",
          status: "idle",
          started_at_ms: now - 50_000,
          updated_at_ms: now - 30_000,
        },
      ],
    };

    const map = buildThreadLiveActivityMap({
      threads: [
        makeThread("t-wait"),
        makeThread("t-work"),
        makeThread("t-tool"),
        makeThread("t-idle"),
      ],
      hubSnapshot: snapshot,
      transcriptsByThread: {
        "t-tool": [
          {
            id: "m1",
            role: "tool",
            tool_name: "Edit",
            text: "PrecisionFileToolbar.web.tsx",
            at_ms: now - 4_000,
          },
        ],
      },
      isZh: true,
      nowMs: now,
    });

    expect(map.get("t-wait")).toMatchObject({
      state: "waiting",
      summary: "允许运行 git push origin main？",
    });
    expect(map.get("t-work")).toMatchObject({
      state: "working",
      summary: "2/4 运行 pnpm typecheck && vitest",
      isTooling: true,
    });
    expect(map.get("t-tool")).toMatchObject({
      state: "working",
      summary: "正在编辑 PrecisionFileToolbar.web.tsx",
      isTooling: true,
    });
    expect(map.has("t-idle")).toBe(false);
  });

  it("ignores stale working runs (>3m idle) and uses backgroundTail + dynamic terminal titles", () => {
    const snapshot: BrowserStateSnapshot = {
      snapshot_seq: 2,
      machines: [],
      terminals: [
        {
          id: "t-stale",
          machine_id: "mac-1",
          title: "ZAL-36",
          cwd: "/srv/app",
          cols: 120,
          rows: 30,
          reachable: true,
          last_activity_ms: now - 36 * 60_000,
        },
        {
          id: "t-bg-tool",
          machine_id: "mac-1",
          title: "claude",
          cwd: "/srv/app",
          cols: 120,
          rows: 30,
          reachable: true,
          last_activity_ms: now - 8_000,
        },
        {
          id: "t-title",
          machine_id: "mac-1",
          title: "✳ Checking Shopify metafield cache",
          cwd: "/srv/app",
          cols: 120,
          rows: 30,
          reachable: true,
          last_activity_ms: now - 5_000,
        },
        {
          id: "t-finished",
          machine_id: "mac-1",
          title: "acme theme update",
          cwd: "/srv/app",
          cols: 120,
          rows: 30,
          reachable: true,
          last_activity_ms: now - 60_000,
        },
      ],
      machine_stats: [],
      control_leases: [],
      agent_runs: [
        {
          id: "r-stale",
          machine_id: "mac-1",
          terminal_id: "t-stale",
          agent: "claude",
          cwd: "/srv/app",
          status: "working",
          started_at_ms: now - 40 * 60_000,
          updated_at_ms: now - 36 * 60_000,
        },
        {
          id: "r-bg-tool",
          machine_id: "mac-1",
          terminal_id: "t-bg-tool",
          agent: "claude",
          cwd: "/srv/app",
          status: "working",
          started_at_ms: now - 30_000,
          updated_at_ms: now - 8_000,
        },
        {
          id: "r-title",
          machine_id: "mac-1",
          terminal_id: "t-title",
          agent: "codex",
          cwd: "/srv/app",
          status: "working",
          started_at_ms: now - 25_000,
          updated_at_ms: now - 5_000,
        },
        {
          id: "r-finished",
          machine_id: "mac-1",
          terminal_id: "t-finished",
          agent: "claude",
          cwd: "/srv/app",
          status: "working",
          started_at_ms: now - 120_000,
          updated_at_ms: now - 60_000,
        },
      ],
    };

    const map = buildThreadLiveActivityMap({
      threads: [
        makeThread("t-stale", "ZAL-36", now - 36 * 60_000),
        makeThread("t-bg-tool", "Background task", now - 8_000),
        makeThread("t-title", "acme theme update", now - 5_000),
        makeThread("t-finished", "acme theme update", now - 59_000),
      ],
      hubSnapshot: snapshot,
      transcriptsByThread: {
        "t-finished": [
          {
            id: "m-done",
            role: "agent",
            text: "还没好，metafield 还没写入。",
            at_ms: now - 59_000,
          },
        ],
      },
      backgroundTailByThread: {
        "t-bg-tool": [
          {
            id: "m-bg",
            role: "tool",
            tool_name: "Bash",
            text: "curl -s https://app.zalify.com/health",
            at_ms: now - 6_000,
          },
        ],
      },
      isZh: true,
      nowMs: now,
    });

    // 36-minute-old stale `working` run is NOT falsely marked working
    expect(map.has("t-stale")).toBe(false);
    // Finished agent reply newer than run.updated_at_ms is NOT falsely marked working
    expect(map.has("t-finished")).toBe(false);
    // Background non-active thread gets humanized tool summary from backgroundTail
    expect(map.get("t-bg-tool")).toMatchObject({
      state: "working",
      summary: "正在执行 curl -s https://app.zalify.com/health",
      isTooling: true,
    });
    // Live CLI terminal title surfaces cleanly (with spinner glyph stripped)
    expect(map.get("t-title")).toMatchObject({
      state: "working",
      summary: "Checking Shopify metafield cache",
    });
  });

  it("never shows Claude Code's session topic as what it is doing now", () => {
    const snapshot: BrowserStateSnapshot = {
      snapshot_seq: 4,
      machines: [],
      terminals: [
        {
          id: "t-fork",
          machine_id: "mac-1",
          title: "✳ Offdesk 升格为智能体",
          cwd: "/srv/app",
          cols: 120,
          rows: 30,
          reachable: true,
          last_activity_ms: now - 2_000,
        },
      ],
      machine_stats: [],
      control_leases: [],
      agent_runs: [
        {
          id: "r-fork",
          machine_id: "mac-1",
          terminal_id: "t-fork",
          agent: "claude",
          cwd: "/srv/app",
          status: "working",
          title: "✳ Offdesk 升格为智能体",
          started_at_ms: now - 60_000,
          updated_at_ms: now - 2_000,
        },
      ],
    };
    const map = buildThreadLiveActivityMap({
      threads: [makeThread("t-fork", "连接路由、列表与发版拆线", now - 2_000)],
      hubSnapshot: snapshot,
      transcriptsByThread: {},
      isZh: true,
      nowMs: now,
    });
    const activity = map.get("t-fork");
    expect(activity?.state).toBe("working");
    expect(activity?.summary).not.toContain("升格为智能体");
  });

  it("filters out raw env OFFDESK_RUN_ID / CLI launch titles and humanizes JSON tool args", () => {
    const snapshot: BrowserStateSnapshot = {
      snapshot_seq: 3,
      machines: [],
      terminals: [
        {
          id: "t-raw-env",
          machine_id: "mac-1",
          title:
            "env OFFDESK_RUN_ID=ccc50db3-7e38-440c-934d-17789199664e agy -i",
          cwd: "/srv/app",
          cols: 120,
          rows: 30,
          reachable: true,
          last_activity_ms: now - 3_000,
        },
        {
          id: "t-json-tool",
          machine_id: "mac-1",
          title: "agy --model gemini --effort high",
          cwd: "/srv/app",
          cols: 120,
          rows: 30,
          reachable: true,
          last_activity_ms: now - 2_000,
        },
      ],
      machine_stats: [],
      control_leases: [],
      agent_runs: [
        {
          id: "r-raw-env",
          machine_id: "mac-1",
          terminal_id: "t-raw-env",
          agent: "antigravity",
          cwd: "/srv/app",
          status: "working",
          title:
            "env OFFDESK_RUN_ID=ccc50db3-7e38-440c-934d-17789199664e agy -i",
          started_at_ms: now - 15_000,
          updated_at_ms: now - 3_000,
        },
        {
          id: "r-json-tool",
          machine_id: "mac-1",
          terminal_id: "t-json-tool",
          agent: "antigravity",
          cwd: "/srv/app",
          status: "working",
          started_at_ms: now - 15_000,
          updated_at_ms: now - 2_000,
        },
      ],
    };

    const map = buildThreadLiveActivityMap({
      threads: [
        makeThread("t-raw-env", "OFF-173", now - 3_000),
        makeThread("t-json-tool", "AI 助手", now - 2_000),
      ],
      hubSnapshot: snapshot,
      transcriptsByThread: {
        "t-json-tool": [
          {
            id: "m-json",
            role: "tool",
            tool_name: "read_file",
            text: JSON.stringify({ Path: "/Users/dev/app/PrecisionSidebar.web.tsx" }),
            at_ms: now - 2_000,
          },
        ],
      },
      isZh: true,
      nowMs: now,
    });

    expect(map.get("t-raw-env")).toMatchObject({
      state: "working",
      summary: "正在思考与执行…",
    });
    expect(map.get("t-json-tool")).toMatchObject({
      state: "working",
      summary: "正在读取 PrecisionSidebar.web.tsx",
      isTooling: true,
    });
  });

  it("marks unanswered trailing ask_question card as waiting instead of spinning working", () => {
    const snapshot: BrowserStateSnapshot = {
      snapshot_seq: 4,
      machines: [],
      terminals: [
        {
          id: "t-ask",
          machine_id: "mac-1",
          title: "agy",
          cwd: "/srv/app",
          cols: 120,
          rows: 30,
          reachable: true,
          last_activity_ms: now - 2_000,
        },
      ],
      machine_stats: [],
      control_leases: [],
      agent_runs: [
        {
          id: "r-ask",
          machine_id: "mac-1",
          terminal_id: "t-ask",
          agent: "antigravity",
          cwd: "/srv/app",
          status: "working",
          started_at_ms: now - 20_000,
          updated_at_ms: now - 2_000,
        },
      ],
    };

    const map = buildThreadLiveActivityMap({
      threads: [makeThread("t-ask", "ODK重构", now - 2_000)],
      hubSnapshot: snapshot,
      transcriptsByThread: {
        "t-ask": [
          {
            id: "m-ask",
            role: "tool",
            tool_name: "ask_question",
            text: "ask_question",
            at_ms: now - 5_000,
            questions: [
              {
                question: "Pick one",
                options: [{ label: "A" }, { label: "B" }],
              },
            ],
          },
        ],
      },
      isZh: true,
      nowMs: now,
    });

    expect(map.get("t-ask")).toMatchObject({
      state: "waiting",
      summary: "Pick one",
      asks: "question",
    });
  });

  it("does not spin working on an unconfirmed optimistic-send message after pendingTurnSince is cleared", () => {
    const map = buildThreadLiveActivityMap({
      threads: [makeThread("t-unconfirmed", "Wowei", now - 16_000)],
      hubSnapshot: {
        snapshot_seq: 5,
        machines: [],
        terminals: [],
        machine_stats: [],
        control_leases: [],
        agent_runs: [],
      },
      transcriptsByThread: {
        "t-unconfirmed": [
          {
            id: "optimistic-send-1",
            role: "user",
            text: "wowei 现在是什么情况了",
            at_ms: now - 16_000,
          },
        ],
      },
      pendingTurnSinceByThread: {},
      isZh: false,
      nowMs: now,
    });

    expect(map.has("t-unconfirmed")).toBe(false);
  });

  it("never shows Antigravity directory-shorthand terminal title like `a ~/p/site-machine` as working detail", () => {
    const map = buildThreadLiveActivityMap({
      threads: [
        {
          ...makeThread("t-agy-dir", "AGY 运营", now - 4_000),
          agentKind: "antigravity",
        },
      ],
      hubSnapshot: {
        snapshot_seq: 6,
        machines: [],
        terminals: [
          {
            id: "t-agy-dir",
            machine_id: "mac-1",
            title: "a ~/p/site-machine",
            cwd: "/Users/me/p/site-machine",
            cols: 120,
            rows: 40,
            reachable: true,
          },
        ],
        machine_stats: [],
        control_leases: [],
        agent_runs: [
          {
            id: "r-agy-dir",
            machine_id: "mac-1",
            terminal_id: "t-agy-dir",
            agent: "antigravity",
            cwd: "/Users/me/p/site-machine",
            title: "a ~/p/site-machine",
            status: "working",
            started_at_ms: now - 4_000,
            updated_at_ms: now - 1_000,
          },
        ],
      },
      isZh: false,
      nowMs: now,
    });

    expect(map.get("t-agy-dir")).toMatchObject({
      state: "working",
      summary: "Thinking & working…",
    });
    expect(map.get("t-agy-dir")?.summary).not.toContain("~/p/site-machine");
  });

  it("does not spin multi-day stale unhooked Codex working run when terminal has recent PTY activity or Bot was just created", () => {
    const eightDaysAgo = now - 706_327 * 1000;
    const map = buildThreadLiveActivityMap({
      threads: [
        {
          ...makeThread("t-codex-stale", "问卷机器人", now - 2_000),
          agentKind: "codex",
        },
      ],
      hubSnapshot: {
        snapshot_seq: 7,
        machines: [],
        terminals: [
          {
            id: "t-codex-stale",
            machine_id: "mac-1",
            title: "按最新主线检查站点状态 | site-machine",
            cwd: "/home/u/projects/site-machine",
            cols: 86,
            rows: 48,
            reachable: true,
            last_activity_ms: now - 1_000,
          },
        ],
        machine_stats: [],
        control_leases: [],
        agent_runs: [
          {
            id: "r-codex-stale",
            machine_id: "mac-1",
            terminal_id: "t-codex-stale",
            agent: "codex",
            cwd: "/home/u/projects/site-machine",
            title: "按最新主线检查站点状态 | site-machine",
            status: "working",
            started_at_ms: eightDaysAgo,
            updated_at_ms: eightDaysAgo,
          },
        ],
      },
      transcriptsByThread: {},
      isZh: false,
      nowMs: now,
    });

    expect(map.has("t-codex-stale")).toBe(false);
  });

  it("never quotes a stale previous-turn agent reply inside the activity pill while waking or starting a new turn", () => {
    const oldReplyAt = now - 102 * 60_000;
    const map = buildThreadLiveActivityMap({
      threads: [makeThread("t-wake", "源群项目", now - 2_000)],
      hubSnapshot: {
        snapshot_seq: 8,
        machines: [],
        terminals: [
          {
            id: "t-wake",
            machine_id: "mac-1",
            title: "源群项目",
            cwd: "/srv/app",
            cols: 120,
            rows: 30,
            reachable: true,
            last_activity_ms: now - 1_000,
          },
        ],
        machine_stats: [],
        control_leases: [],
        agent_runs: [
          {
            id: "r-wake",
            machine_id: "mac-1",
            terminal_id: "t-wake",
            agent: "antigravity",
            cwd: "/srv/app",
            status: "working",
            started_at_ms: now - 3_000,
            updated_at_ms: now - 1_000,
          },
        ],
      },
      transcriptsByThread: {
        "t-wake": [
          {
            id: "m-old",
            role: "agent",
            text: "已合入：`yunzhua/site-emb#24` 已按精确 SHA (`871e4df9`) squash 合入 `main` → **`bb7d19e`**",
            at_ms: oldReplyAt,
          },
        ],
      },
      isZh: true,
      nowMs: now,
    });

    const activity = map.get("t-wake");
    expect(activity?.state).toBe("working");
    expect(activity?.summary).not.toContain("yunzhua/site-emb#24");
    expect(activity?.summary).not.toContain("`");
    expect(activity?.summary).toBe("正在思考与执行…");
  });

  it("clears stale Thinking & working state once a runtime switch settles the old run to done and opens an idle run on the new engine", () => {
    const thread = makeThread("t-geo", "GEO 实验室", now - 2_000);
    // Before switch settles: open Claude working run shows Thinking & working.
    const before = buildThreadLiveActivityMap({
      threads: [thread],
      hubSnapshot: {
        snapshot_seq: 9,
        machines: [],
        terminals: [
          {
            id: "t-geo",
            machine_id: "mac-1",
            title: "GEO 实验室",
            cwd: "/home/chareice/Offdesk/outputs/geo-research",
            cols: 120,
            rows: 36,
            reachable: true,
            last_activity_ms: now - 1_000,
          },
        ],
        machine_stats: [],
        control_leases: [],
        agent_runs: [
          {
            id: "r-old-claude",
            machine_id: "mac-1",
            terminal_id: "t-geo",
            agent: "claude",
            cwd: "/home/chareice/Offdesk/outputs/geo-research",
            status: "working",
            started_at_ms: now - 162_000,
            updated_at_ms: now - 1_000,
          },
        ],
      },
      transcriptsByThread: {},
      isZh: false,
      nowMs: now,
    });
    expect(before.get("t-geo")?.state).toBe("working");

    // After runtime switch: old Claude run is `done` (`ended_at_ms` set) and new Codex run is `idle`
    // (with cleared pendingTurnSince & cleared stale transcript).
    const after = buildThreadLiveActivityMap({
      threads: [{ ...thread, agentKind: "codex" }],
      hubSnapshot: {
        snapshot_seq: 10,
        machines: [],
        terminals: [
          {
            id: "t-geo",
            machine_id: "mac-1",
            title: "GEO 实验室",
            cwd: "/home/chareice/Offdesk/outputs/geo-research",
            cols: 120,
            rows: 36,
            reachable: true,
            last_activity_ms: now - 500,
          },
        ],
        machine_stats: [],
        control_leases: [],
        agent_runs: [
          {
            id: "r-old-claude",
            machine_id: "mac-1",
            terminal_id: "t-geo",
            agent: "claude",
            cwd: "/home/chareice/Offdesk/outputs/geo-research",
            status: "done",
            started_at_ms: now - 162_000,
            updated_at_ms: now - 2_000,
            ended_at_ms: now - 2_000,
          },
          {
            id: "r-new-codex",
            machine_id: "mac-1",
            terminal_id: "t-geo",
            agent: "codex",
            cwd: "/home/chareice/Offdesk/outputs/geo-research",
            status: "idle",
            started_at_ms: now - 1_000,
            updated_at_ms: now - 500,
          },
        ],
      },
      transcriptsByThread: {},
      pendingTurnSinceByThread: {},
      isZh: false,
      nowMs: now,
    });
    expect(after.has("t-geo")).toBe(false);
  });

  it("reflects structured agent_sessions working/asked/idle transitions immediately and strips oai-mem-citation from interim summaries", () => {
    const thread = makeThread("sess-structured", "GEO", now - 2_000);
    const makeSnap = (status: "working" | "starting" | "asked" | "idle"): BrowserStateSnapshot => ({
      snapshot_seq: 11,
      machines: [],
      terminals: [],
      machine_stats: [],
      control_leases: [],
      agent_runs: [],
      agent_sessions: [
        {
          id: "sess-structured",
          machine_id: "mac-1",
          agent_kind: "codex",
          cwd: "/work/geo",
          title: "GEO",
          status,
          auto_run: true,
          last_event_seq: 12,
          created_at_ms: now - 60_000,
        },
      ],
    });

    const working = buildThreadLiveActivityMap({
      threads: [thread],
      hubSnapshot: makeSnap("working"),
      transcriptsByThread: {
        "sess-structured": [
          {
            id: "live-tool-t1",
            role: "tool",
            tool_name: "read_file",
            text: JSON.stringify({ Path: "/work/geo/report.md" }),
            at_ms: now - 500,
          },
        ],
      },
      isZh: true,
      nowMs: now,
    });
    expect(working.get("sess-structured")).toMatchObject({
      state: "working",
      summary: "正在读取 report.md",
      isTooling: true,
    });

    const asked = buildThreadLiveActivityMap({
      threads: [thread],
      hubSnapshot: makeSnap("asked"),
      transcriptsByThread: {},
      isZh: true,
      nowMs: now,
    });
    expect(asked.get("sess-structured")).toMatchObject({
      state: "waiting",
      asks: "question",
    });

    const idle = buildThreadLiveActivityMap({
      threads: [thread],
      hubSnapshot: makeSnap("idle"),
      transcriptsByThread: {
        "sess-structured": [
          {
            id: "live-seq-5",
            role: "user",
            text: "hi",
            at_ms: now - 2_000,
          },
        ],
      },
      isZh: true,
      nowMs: now,
    });
    expect(idle.has("sess-structured")).toBe(false);
  });

  it("prioritizes active in_progress plan step when genuinely working with no fresh tool (<=120s)", () => {
    const thread = makeThread("t-plan", "Long Goal", now - 5_000);
    const snapshot: BrowserStateSnapshot = {
      snapshot_seq: 12,
      machines: [],
      terminals: [],
      machine_stats: [],
      control_leases: [],
      agent_runs: [
        {
          id: "r-plan",
          machine_id: "mac-1",
          terminal_id: "t-plan",
          agent: "antigravity",
          cwd: "/srv/app",
          status: "working",
          started_at_ms: now - 600_000,
          updated_at_ms: now - 5_000,
        },
      ],
    };

    const map = buildThreadLiveActivityMap({
      threads: [thread],
      hubSnapshot: snapshot,
      transcriptsByThread: {
        "t-plan": [
          { id: "u1", role: "user", text: "/goal ship swarm UI", at_ms: now - 600_000 },
          {
            id: "p1",
            role: "tool",
            tool_name: "update_steps",
            text: "update_steps",
            at_ms: now - 300_000,
            plan: [
              { title: "Wire backend API", status: "completed" },
              { title: "Upgrade Swarm progress popover", status: "in_progress" },
              { title: "Run verification suite", status: "pending" },
            ],
          },
          {
            id: "t1",
            role: "tool",
            tool_name: "Bash",
            text: "cargo test --workspace",
            at_ms: now - 180_000,
          },
        ],
      },
      isZh: false,
      nowMs: now,
    });

    expect(map.get("t-plan")).toMatchObject({
      state: "working",
      summary: "Upgrade Swarm progress popover",
      isTooling: false,
    });
  });

  it("surfaces >120s in-turn tool call as Last / 最近活动 without misreporting fresh execution", () => {
    const thread = makeThread("t-long-wait", "Build", now - 5_000);
    const snapshot: BrowserStateSnapshot = {
      snapshot_seq: 13,
      machines: [],
      terminals: [],
      machine_stats: [],
      control_leases: [],
      agent_runs: [
        {
          id: "r-long-wait",
          machine_id: "mac-1",
          terminal_id: "t-long-wait",
          agent: "antigravity",
          cwd: "/srv/app",
          status: "working",
          started_at_ms: now - 400_000,
          updated_at_ms: now - 3_000,
        },
      ],
    };

    const transcript = [
      { id: "u1", role: "user" as const, text: "Run full build", at_ms: now - 400_000 },
      {
        id: "t1",
        role: "tool" as const,
        tool_name: "Bash",
        text: "cargo test --workspace",
        at_ms: now - 185_000, // > 120s, <= 30m
      },
    ];

    const enMap = buildThreadLiveActivityMap({
      threads: [thread],
      hubSnapshot: snapshot,
      transcriptsByThread: { "t-long-wait": transcript },
      isZh: false,
      nowMs: now,
    });
    expect(enMap.get("t-long-wait")).toMatchObject({
      state: "working",
      summary: "Last: Running cargo test --workspace",
      isTooling: false,
    });

    const zhMap = buildThreadLiveActivityMap({
      threads: [thread],
      hubSnapshot: snapshot,
      transcriptsByThread: { "t-long-wait": transcript },
      isZh: true,
      nowMs: now,
    });
    expect(zhMap.get("t-long-wait")).toMatchObject({
      state: "working",
      summary: "最近活动：正在执行 cargo test --workspace",
      isTooling: false,
    });
  });

  it("never leaks prior-turn plan steps or >120s tool calls across a new user message or pendingSince", () => {
    const thread = makeThread("t-new-turn", "Next turn", now - 2_000);
    const snapshot: BrowserStateSnapshot = {
      snapshot_seq: 14,
      machines: [],
      terminals: [],
      machine_stats: [],
      control_leases: [],
      agent_runs: [
        {
          id: "r-new-turn",
          machine_id: "mac-1",
          terminal_id: "t-new-turn",
          agent: "antigravity",
          cwd: "/srv/app",
          status: "working",
          started_at_ms: now - 10_000,
          updated_at_ms: now - 2_000,
        },
      ],
    };

    // Case 1: newer user message cuts off prior-turn plan & tool
    const afterUserMap = buildThreadLiveActivityMap({
      threads: [thread],
      hubSnapshot: snapshot,
      transcriptsByThread: {
        "t-new-turn": [
          { id: "u1", role: "user", text: "Old turn", at_ms: now - 300_000 },
          {
            id: "p1",
            role: "tool",
            tool_name: "update_steps",
            text: "update_steps",
            at_ms: now - 290_000,
            plan: [{ title: "Stale prior step", status: "in_progress" }],
          },
          {
            id: "t1",
            role: "tool",
            tool_name: "Bash",
            text: "rm -rf old-cache",
            at_ms: now - 280_000,
          },
          { id: "a1", role: "agent", text: "Done with old turn.", at_ms: now - 270_000 },
          { id: "u2", role: "user", text: "Start fresh task", at_ms: now - 5_000 },
        ],
      },
      isZh: false,
      nowMs: now,
    });
    expect(afterUserMap.get("t-new-turn")).toMatchObject({
      state: "working",
      summary: "Thinking & working…",
      isTooling: false,
    });

    // Case 2: pendingSince is newer than prior-turn plan/tool even before user msg lands
    const pendingMap = buildThreadLiveActivityMap({
      threads: [thread],
      hubSnapshot: snapshot,
      transcriptsByThread: {
        "t-new-turn": [
          {
            id: "p1",
            role: "tool",
            tool_name: "update_steps",
            text: "update_steps",
            at_ms: now - 200_000,
            plan: [{ title: "Stale pending step", status: "in_progress" }],
          },
          {
            id: "t1",
            role: "tool",
            tool_name: "Edit",
            text: "old.ts",
            at_ms: now - 190_000,
          },
        ],
      },
      pendingTurnSinceByThread: { "t-new-turn": now - 4_000 },
      isZh: false,
      nowMs: now,
    });
    expect(pendingMap.get("t-new-turn")).toMatchObject({
      state: "working",
      summary: "Thinking & working…",
      isTooling: false,
    });
  });

  it("stops sidebar spinner immediately on disconnected and error structured sessions even with recent tool/user/question messages", () => {
    const snapshot: BrowserStateSnapshot = {
      snapshot_seq: 10,
      machines: [],
      terminals: [],
      machine_stats: [],
      control_leases: [],
      agent_runs: [],
      agent_sessions: [
        {
          id: "sess-disc",
          machine_id: "mac-1",
          agent_kind: "claude",
          cwd: "/srv/app",
          title: "Disconnected bot",
          status: "disconnected",
          auto_run: true,
          last_event_seq: 5,
          created_at_ms: now - 60_000,
        },
        {
          id: "sess-err",
          machine_id: "mac-1",
          agent_kind: "claude",
          cwd: "/srv/app",
          title: "Errored bot",
          status: "error",
          auto_run: true,
          last_event_seq: 6,
          created_at_ms: now - 60_000,
        },
      ],
    };

    const map = buildThreadLiveActivityMap({
      threads: [makeThread("sess-disc"), makeThread("sess-err")],
      hubSnapshot: snapshot,
      transcriptsByThread: {
        "sess-disc": [
          {
            id: "t1",
            role: "tool",
            tool_name: "Bash",
            text: "npm test",
            at_ms: now - 2_000,
          },
        ],
        "sess-err": [
          {
            id: "q1",
            role: "tool",
            tool_name: "AskUserQuestion",
            text: "Pick one",
            at_ms: now - 2_000,
            questions: [{ question: "Pick one", options: [{ label: "A" }] }],
          },
        ],
      },
      pendingTurnSinceByThread: {
        "sess-disc": now - 5_000,
      },
      isZh: false,
      nowMs: now,
    });

    // Disconnected must NOT spin for 60-90s on a recent tool or pendingTurnSince
    expect(map.has("sess-disc")).toBe(false);
    // Error must surface `error` state rather than stale waiting/working spinner
    expect(map.get("sess-err")).toMatchObject({
      state: "error",
      summary: "Session error",
    });
  });

  it("fences structuredStatusByThread against hubSnapshotFetchedAtMs so stale local working never shadows a fresher snapshot", () => {
    expect(
      resolveEffectiveStructuredStatus({
        liveEntry: { status: "working", updatedAtMs: now - 10_000 },
        snapshotStatus: "idle",
        hubSnapshotFetchedAtMs: now - 1_000,
      }),
    ).toBe("idle");

    expect(
      resolveEffectiveStructuredStatus({
        liveEntry: { status: "working", updatedAtMs: now },
        snapshotStatus: "idle",
        hubSnapshotFetchedAtMs: now - 1_000,
      }),
    ).toBe("working");

    const snapshot: BrowserStateSnapshot = {
      snapshot_seq: 11,
      machines: [],
      terminals: [],
      machine_stats: [],
      control_leases: [],
      agent_runs: [],
      agent_sessions: [
        {
          id: "sess-fenced",
          machine_id: "mac-1",
          agent_kind: "claude",
          cwd: "/srv/app",
          title: "Fenced",
          status: "idle",
          auto_run: true,
          last_event_seq: 8,
          created_at_ms: now - 60_000,
        },
      ],
    };

    const staleLocal = buildThreadLiveActivityMap({
      threads: [makeThread("sess-fenced")],
      hubSnapshot: snapshot,
      structuredStatusByThread: {
        "sess-fenced": { status: "working", updatedAtMs: now - 5_000 },
      },
      hubSnapshotFetchedAtMs: now - 1_000,
      isZh: false,
      nowMs: now,
    });
    expect(staleLocal.has("sess-fenced")).toBe(false);

    const freshLocal = buildThreadLiveActivityMap({
      threads: [makeThread("sess-fenced")],
      hubSnapshot: snapshot,
      structuredStatusByThread: {
        "sess-fenced": { status: "working", updatedAtMs: now },
      },
      hubSnapshotFetchedAtMs: now - 1_000,
      isZh: false,
      nowMs: now,
    });
    expect(freshLocal.get("sess-fenced")?.state).toBe("working");
  });

  it("integrates active working swarmMembers into sidebar activity and expires stale swarm members past deadline", () => {
    const freshMembers = [
      {
        name: "builder",
        conversation_id: "conv-1",
        state: "working" as const,
        activity: "Running tests",
        activity_at_ms: now - 10_000,
      },
    ];
    const staleMembers = [
      {
        name: "builder",
        conversation_id: "conv-1",
        state: "working" as const,
        activity: "Running tests",
        activity_at_ms: now - STALE_SWARM_MEMBER_MS - 1_000,
      },
    ];

    expect(getActiveWorkingSwarmMembers(freshMembers, now)).toHaveLength(1);
    expect(getActiveWorkingSwarmMembers(staleMembers, now)).toHaveLength(0);
    expect(
      getEarliestSwarmExpiryDeadlineMs({ "t-swarm": freshMembers }, {}, now),
    ).toBe(now - 10_000 + STALE_SWARM_MEMBER_MS);
    expect(
      getEarliestSwarmExpiryDeadlineMs({ "t-swarm": staleMembers }, {}, now),
    ).toBeNull();

    const activeMap = buildThreadLiveActivityMap({
      threads: [makeThread("t-swarm")],
      hubSnapshot: null,
      swarmMembersByThread: { "t-swarm": freshMembers },
      isZh: false,
      nowMs: now,
    });
    expect(activeMap.get("t-swarm")).toMatchObject({
      state: "working",
      summary: "builder: Running tests",
    });

    const expiredMap = buildThreadLiveActivityMap({
      threads: [makeThread("t-swarm")],
      hubSnapshot: null,
      swarmMembersByThread: { "t-swarm": staleMembers },
      isZh: false,
      nowMs: now,
    });
    expect(expiredMap.has("t-swarm")).toBe(false);
  });

  it("surfaces active unified BackgroundWork items in sidebar live activity across Claude/Codex/AGY", () => {
    const now = TEST_NOW;
    const runningBg = [
      {
        id: "sub-1",
        kind: "subagent",
        label: "Audit API",
        status: "running",
        started_at_ms: now - 15_000,
        detail: "Checking handlers",
      },
      {
        id: "task-1",
        kind: "task",
        label: "Run tests",
        status: "running",
        started_at_ms: now - 8_000,
      },
    ];
    const staleBg = [
      {
        id: "task-old",
        kind: "task",
        label: "Old command",
        status: "running",
        started_at_ms: now - STALE_BACKGROUND_WORK_MS - 5_000,
      },
    ];
    const recurringCron = [
      {
        id: "cron-1",
        kind: "cron",
        label: "Monitor CI",
        status: "running",
        started_at_ms: now - STALE_BACKGROUND_WORK_MS - 60_000,
      },
    ];

    expect(getActiveBackgroundWorkItems(runningBg, now)).toHaveLength(2);
    expect(getActiveBackgroundWorkItems(staleBg, now)).toHaveLength(0);
    expect(getActiveBackgroundWorkItems(recurringCron, now)).toHaveLength(1);
    expect(
      getEarliestBackgroundWorkExpiryDeadlineMs(
        { "t-claude": [...runningBg, ...recurringCron] },
        {},
        now,
      ),
    ).toBe(now - 15_000 + STALE_BACKGROUND_WORK_MS);
    expect(
      getEarliestBackgroundWorkExpiryDeadlineMs(
        { "t-claude": recurringCron },
        {},
        now,
      ),
    ).toBeNull();

    // Even when structured session status is idle, running subagents/tasks keep sidebar activity alive.
    const activeMap = buildThreadLiveActivityMap({
      threads: [makeThread("t-claude")],
      hubSnapshot: null,
      structuredStatusByThread: {
        "t-claude": { status: "idle", updatedAtMs: now - 5_000 },
      },
      backgroundWorkByThread: { "t-claude": runningBg },
      isZh: false,
      nowMs: now,
    });
    expect(activeMap.get("t-claude")).toMatchObject({
      state: "working",
      summary: "1 subagent · 1 bg task",
      startedAtMs: now - 15_000,
    });

    const expiredMap = buildThreadLiveActivityMap({
      threads: [makeThread("t-claude")],
      hubSnapshot: null,
      structuredStatusByThread: {
        "t-claude": { status: "idle", updatedAtMs: now - 5_000 },
      },
      backgroundWorkByThread: { "t-claude": staleBg },
      isZh: false,
      nowMs: now,
    });
    expect(expiredMap.has("t-claude")).toBe(false);
  });
});
