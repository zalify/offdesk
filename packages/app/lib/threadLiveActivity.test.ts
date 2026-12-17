import { describe, expect, it } from "vitest";
import type { BrowserStateSnapshot, LocalAgentTaskRecord } from "@offdesk/shared";
import {
  formatCompactAgentHandle,
  isValidCompactAgentHandle,
  normalizeCompactAgentHandle,
  suggestCompactAgentHandle,
} from "./agentHandle";
import { buildThreadLiveActivityMap } from "./threadLiveActivity";

function makeThread(id: string, title = "Test thread"): LocalAgentTaskRecord {
  return {
    id,
    ref: "ODK-1",
    title,
    cwd: "/srv/app",
    machineId: "mac-1",
    agentKind: "claude",
    status: "in-progress",
    createdAt: 1_000,
    updatedAt: 2_000,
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

    expect(map.get("t-wait")).toEqual({
      state: "waiting",
      summary: "允许运行 git push origin main？",
    });
    expect(map.get("t-work")).toEqual({
      state: "working",
      summary: "2/4 运行 pnpm typecheck && vitest",
    });
    expect(map.get("t-tool")).toEqual({
      state: "working",
      summary: "Edit: PrecisionFileToolbar.web.tsx",
    });
    expect(map.has("t-idle")).toBe(false);
  });
});
