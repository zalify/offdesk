import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import {
  buildAgentSessionInitialPrompt,
  buildAgentTakeoverPrompt,
  buildLiveItemsFromSnapshot,
  mergeProtectedBotSessions,
  mergeProtectedThreadsIntoReconciled,
  parseCloudTaskRefBinding,
  pruneSessionFromBots,
  recordLastTranscriptMessageAt,
  resolveLaunchModelAndEffort,
  resolveSessionModelSwitch,
  subscribeLastTranscriptMessageAt,
  type ProtectedSessionEntry,
} from "./usePrecisionHubState";

describe("buildAgentSessionInitialPrompt", () => {
  it("places the task prompt first and appends dossier after a divider for non-Claude agents", () => {
    const out = buildAgentSessionInitialPrompt({
      userPrompt: "请处理任务 ODK-2：用 command+N / command+T 快捷新建对话和任务",
      agentName: "ODK开发",
      agentRole: "全栈工程师",
      engine: "antigravity",
      dossierText: "# SOUL\n严守 UI 架构边界",
      isZh: true,
    });
    expect(out).toBeDefined();
    expect(out!.startsWith("请处理任务 ODK-2：")).toBe(true);
    expect(out).toContain("\n\n---\n\n# SOUL\n严守 UI 架构边界");
  });

  it("keeps Claude prompt compact since Claude receives its dossier via SessionStart hook", () => {
    const out = buildAgentSessionInitialPrompt({
      userPrompt: "Please work on task ODK-2: add shortcuts",
      agentName: "ODK Dev",
      agentRole: "Engineer",
      engine: "claude",
      dossierText: "# HUGE DOSSIER\n".repeat(200),
      isZh: false,
    });
    expect(out).toBe(
      'Please work on task ODK-2: add shortcuts\n\n---\n\n[Agent Identity] You are "ODK Dev" (Engineer).',
    );
  });

  it("prefixes prompts that start with '-' so AgentStart::normalize_prompt accepts them", () => {
    const out = buildAgentSessionInitialPrompt({
      userPrompt: "- fix the bug",
      agentName: "Dev",
      engine: "codex",
      isZh: false,
    });
    expect(out).toBeDefined();
    expect(out!.startsWith("-")).toBe(false);
    expect(out).toContain("- fix the bug");
  });

  it("strips disallowed control characters while keeping newlines and caps UTF-8 size under 32KB", () => {
    const hugeDossier = "中文规范内容\n".repeat(3000); // > 50 KB UTF-8
    const out = buildAgentSessionInitialPrompt({
      userPrompt: "请处理任务 ODK-2\x00\x1b[31m\n第二行",
      agentName: "ODK开发",
      engine: "antigravity",
      dossierText: hugeDossier,
      isZh: true,
    });
    expect(out).toBeDefined();
    expect(out).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f]/);
    expect(out!.startsWith("请处理任务 ODK-2[31m\n第二行")).toBe(true);
    const bytes = new TextEncoder().encode(out!).length;
    expect(bytes).toBeLessThanOrEqual(28 * 1024);
  });

  it("returns undefined for empty or whitespace-only prompts", () => {
    expect(
      buildAgentSessionInitialPrompt({
        userPrompt: "   \n\t  ",
        agentName: "Dev",
        engine: "antigravity",
        isZh: true,
      }),
    ).toBeUndefined();
  });
});

describe("buildAgentTakeoverPrompt", () => {
  it("builds a localized takeover prompt with dossier context appended", () => {
    const out = buildAgentTakeoverPrompt({
      agentName: "ODK开发",
      agentRole: "全栈工程师",
      dossierText: "# SOUL\n始终使用 Coss UI 组件",
      isZh: true,
    });
    expect(out).toContain("「ODK开发」（全栈工程师）");
    expect(out).toContain("\n\n---\n\n# SOUL\n始终使用 Coss UI 组件");
  });

  it("works cleanly without dossier text in English", () => {
    const out = buildAgentTakeoverPrompt({
      agentName: "ODK Dev",
      isZh: false,
    });
    expect(out).toContain('Agent "ODK Dev"');
    expect(out).not.toContain("---");
  });
});

describe("buildLiveItemsFromSnapshot", () => {
  it("takes a terminal's engine from its open run, not from an ended one (OFF-218)", () => {
    const run = (id: string, agent: "claude" | "antigravity", started: number, ended?: number) => ({
      id,
      terminal_id: "term-1",
      machine_id: "m-1",
      agent,
      cwd: "/home/user/projects/acme",
      status: ended ? ("done" as const) : ("idle" as const),
      started_at_ms: started,
      updated_at_ms: ended ?? started + 500,
      ...(ended ? { ended_at_ms: ended } : null),
    });
    const { liveItems } = buildLiveItemsFromSnapshot({
      snapshot: {
        workspace_groups: [],
        agent_sessions: [],
        terminals: [
          {
            id: "term-1",
            machine_id: "m-1",
            title: "env OFFDESK_RUN_ID=run-3 agy",
            cwd: "/home/user/projects/acme",
            cols: 120,
            rows: 40,
            reachable: true,
            last_activity_ms: 9_000,
          },
        ],
        // The Hub lists the open run first and the ended ones after it
        agent_runs: [
          run("run-3", "antigravity", 8_000),
          run("run-2", "claude", 5_000, 7_900),
          run("run-1", "claude", 1_000, 4_900),
        ],
      },
    });
    expect(liveItems.find((i) => i.id === "term-1")?.agentKind).toBe("antigravity");
  });

  it("preserves live terminals even when legacy/disconnected agent_sessions exist", () => {
    const { liveItems, lastActivityByTerminalId } = buildLiveItemsFromSnapshot({
      snapshot: {
        workspace_groups: [
          {
            id: "grp-1",
            machine_id: "m-1",
            name: "Dev",
            sort_order: 0,
            space_id: "space-dev",
          },
        ],
        agent_sessions: [
          {
            id: "legacy-acp-1",
            machine_id: "m-1",
            agent_kind: "claude",
            cwd: "/home/user/old-repo",
            title: "Offdesk Bot",
            status: "disconnected",
            auto_run: true,
            last_event_seq: 10,
            created_at_ms: 1_000,
          },
        ],
        terminals: [
          {
            id: "term-1",
            machine_id: "m-1",
            title: "✳ tenon-arch",
            cwd: "/home/user/projects/tenon",
            workspace_group_id: "grp-1",
            cols: 120,
            rows: 40,
            reachable: true,
            last_activity_ms: 5_000,
          },
          {
            id: "term-2",
            machine_id: "m-1",
            title: "zsh",
            custom_title: "My Shell",
            cwd: "/home/user/projects/webmux",
            cols: 120,
            rows: 40,
            reachable: true,
            last_activity_ms: 6_000,
          },
        ],
        agent_runs: [
          {
            id: "run-1",
            terminal_id: "term-1",
            machine_id: "m-1",
            agent: "claude",
            cwd: "/home/user/projects/tenon",
            status: "working",
            started_at_ms: 4_000,
            updated_at_ms: 7_000,
          },
        ],
      },
    });

    expect(liveItems.map((i) => i.id).sort()).toEqual([
      "legacy-acp-1",
      "term-1",
      "term-2",
    ]);

    const term1 = liveItems.find((i) => i.id === "term-1")!;
    expect(term1).toMatchObject({
      title: "✳ tenon-arch",
      cwd: "/home/user/projects/tenon",
      machineId: "m-1",
      agentKind: "claude",
      status: "in-progress",
      spaceId: "space-dev",
      groupId: "grp-1",
    });

    const term2 = liveItems.find((i) => i.id === "term-2")!;
    expect(term2).toMatchObject({
      title: "My Shell",
      cwd: "/home/user/projects/webmux",
      agentKind: "terminal",
      status: "in-progress",
    });

    const legacy = liveItems.find((i) => i.id === "legacy-acp-1")!;
    expect(legacy).toMatchObject({
      title: "Offdesk Bot",
      status: "not-started",
    });

    expect(lastActivityByTerminalId.get("term-1")).toBe(7_000);
    expect(lastActivityByTerminalId.get("term-2")).toBe(6_000);
  });

  it("deduplicates entries when an agent_session and terminal share the same id", () => {
    const { liveItems } = buildLiveItemsFromSnapshot({
      snapshot: {
        workspace_groups: [],
        agent_sessions: [
          {
            id: "shared-1",
            machine_id: "m-1",
            agent_kind: "codex",
            cwd: "",
            title: "Original Session",
            status: "working",
            auto_run: false,
            last_event_seq: 3,
            created_at_ms: 2_000,
          },
        ],
        terminals: [
          {
            id: "shared-1",
            machine_id: "m-1",
            title: "codex",
            custom_title: "Renamed Thread",
            cwd: "/home/user/repo",
            cols: 120,
            rows: 40,
            reachable: true,
          },
        ],
        agent_runs: [],
      },
    });

    expect(liveItems).toHaveLength(1);
    expect(liveItems[0]).toMatchObject({
      id: "shared-1",
      title: "Renamed Thread",
      cwd: "/home/user/repo",
      agentKind: "codex",
      status: "in-progress",
    });
  });

  it("uses bot.last_at and live PTY activity for actively working runs without letting restarts bump idle threads", () => {
    const fiveHoursAgo = 1_700_000_000_000;
    const nowMs = fiveHoursAgo + 5 * 3_600_000;

    const { lastActivityByTerminalId } = buildLiveItemsFromSnapshot({
      snapshot: {
        agent_sessions: [],
        workspace_groups: [],
        terminals: [
          {
            id: "working-bot-term",
            machine_id: "m1",
            title: "app全栈工程师",
            cwd: "/repo",
            cols: 80,
            rows: 24,
            reachable: true,
            last_activity_ms: nowMs,
          },
          {
            id: "idle-term",
            machine_id: "m1",
            title: "idle chat",
            cwd: "/repo",
            cols: 80,
            rows: 24,
            reachable: true,
            last_activity_ms: nowMs,
          },
        ],
        agent_runs: [
          {
            id: "r1",
            machine_id: "m1",
            terminal_id: "working-bot-term",
            agent: "claude",
            cwd: "/repo",
            status: "working",
            started_at_ms: fiveHoursAgo,
            updated_at_ms: fiveHoursAgo,
          },
          {
            id: "r2",
            machine_id: "m1",
            terminal_id: "idle-term",
            agent: "claude",
            cwd: "/repo",
            status: "idle",
            started_at_ms: fiveHoursAgo,
            updated_at_ms: fiveHoursAgo,
          },
        ],
      },
      bots: [
        {
          id: "bot-1",
          space_id: null,
          terminal_id: "working-bot-term",
          machine_id: "m1",
          name: "app全栈工程师",
          handle: "app",
          role: "",
          created_at: fiveHoursAgo,
          updated_at: nowMs - 10_000,
          last_at: nowMs - 10_000,
        },
      ],
      lastTranscriptMessageAtById: new Map(),
      nowMs,
    });

    expect(lastActivityByTerminalId.get("working-bot-term")).toBe(nowMs);
    expect(lastActivityByTerminalId.get("idle-term")).toBe(fiveHoursAgo);
  });

  it("ignores Hub-restart mass timestamp clusters (>=4 terminals stamped together) and preserves real transcript/start times", () => {
    const restartMs = 1_797_527_450_000;
    const threeDaysAgo = restartMs - 3 * 86_400_000;
    const oneDayAgo = restartMs - 86_400_000;
    const fiveMinAfter = restartMs + 5 * 60_000;

    const { lastActivityByTerminalId } = buildLiveItemsFromSnapshot({
      snapshot: {
        agent_sessions: [],
        workspace_groups: [],
        terminals: ["t1", "t2", "t3", "t4", "t-active"].map((id) => ({
          id,
          machine_id: "m1",
          title: id,
          cwd: "/repo",
          cols: 80,
          rows: 24,
          reachable: true,
          last_activity_ms: id === "t-active" ? fiveMinAfter : restartMs,
        })),
        agent_runs: [
          {
            id: "r1",
            machine_id: "m1",
            terminal_id: "t1",
            agent: "antigravity",
            cwd: "/repo",
            status: "idle",
            started_at_ms: threeDaysAgo,
            updated_at_ms: restartMs,
          },
          {
            id: "r2",
            machine_id: "m1",
            terminal_id: "t2",
            agent: "antigravity",
            cwd: "/repo",
            status: "idle",
            started_at_ms: oneDayAgo,
            updated_at_ms: restartMs + 100,
          },
          {
            id: "r3",
            machine_id: "m1",
            terminal_id: "t3",
            agent: "claude",
            cwd: "/repo",
            status: "idle",
            started_at_ms: threeDaysAgo,
            updated_at_ms: restartMs + 200,
          },
          {
            id: "r4",
            machine_id: "m1",
            terminal_id: "t4",
            agent: "claude",
            cwd: "/repo",
            status: "idle",
            started_at_ms: oneDayAgo,
            updated_at_ms: restartMs + 300,
          },
          {
            id: "r-active",
            machine_id: "m1",
            terminal_id: "t-active",
            agent: "antigravity",
            cwd: "/repo",
            status: "idle",
            started_at_ms: threeDaysAgo,
            updated_at_ms: fiveMinAfter,
          },
        ],
      },
      lastTranscriptMessageAtById: new Map([["t1", oneDayAgo + 3_600_000]]),
      nowMs: restartMs + 60 * 60_000,
    });

    // t1 uses real cached transcript timestamp instead of restartMs
    expect(lastActivityByTerminalId.get("t1")).toBe(oneDayAgo + 3_600_000);
    // t2/t3/t4 fall back to their real started_at_ms instead of all showing the same restartMs
    expect(lastActivityByTerminalId.get("t2")).toBe(oneDayAgo);
    expect(lastActivityByTerminalId.get("t3")).toBe(threeDaysAgo);
    expect(lastActivityByTerminalId.get("t4")).toBe(oneDayAgo);
    // genuinely active thread after restart keeps its fresh timestamp
    expect(lastActivityByTerminalId.get("t-active")).toBe(fiveMinAfter);
  });

  // OFF-206: on 2026-12-22 a restart closed every run and opened a new one in each
  // terminal within the same second, so every conversation showed the same age.
  describe("after a restart opened a new run in every terminal", () => {
    const restartMs = 1_797_924_218_000;
    const nowMs = restartMs + 13 * 60_000;
    const day = 86_400_000;
    const ids = ["t1", "t2", "t3", "t4", "t5"];
    const snapshotWith = (lastMessage?: (i: number) => number) => ({
      agent_sessions: [],
      workspace_groups: [],
      terminals: ids.map((id, i) => ({
        id,
        machine_id: "m1",
        title: id,
        cwd: "/repo",
        cols: 80,
        rows: 24,
        reachable: true,
        last_activity_ms: restartMs + i * 100,
        ...(lastMessage ? { last_message_ms: lastMessage(i) } : null),
      })),
      agent_runs: ids.flatMap((id, i) => [
        {
          id: `old-${id}`,
          machine_id: "m1",
          terminal_id: id,
          agent: "claude" as const,
          cwd: "/repo",
          status: "done" as const,
          started_at_ms: restartMs - (i + 1) * day,
          updated_at_ms: restartMs - 23_000,
          ended_at_ms: restartMs - 23_000,
        },
        {
          id: `new-${id}`,
          machine_id: "m1",
          terminal_id: id,
          agent: "claude" as const,
          cwd: "/repo",
          status: "working" as const,
          started_at_ms: restartMs,
          updated_at_ms: restartMs,
        },
      ]),
    });

    it("keeps the Hub's stored last message times, and their order", () => {
      const at = (i: number) => restartMs - (i + 1) * 3_600_000;
      const { lastActivityByTerminalId } = buildLiveItemsFromSnapshot({
        snapshot: snapshotWith(at),
        // A message this app just saw is ahead of the Hub's
        lastTranscriptMessageAtById: new Map([["t5", nowMs - 1_000]]),
        nowMs,
      });
      expect(ids.slice(0, 4).map((id) => lastActivityByTerminalId.get(id))).toEqual(
        [0, 1, 2, 3].map(at),
      );
      expect(lastActivityByTerminalId.get("t5")).toBe(nowMs - 1_000);
    });

    it("keeps them with too few conversations to look like a restart wave", () => {
      const at = (i: number) => restartMs - (i + 1) * day;
      const full = snapshotWith(at);
      const { lastActivityByTerminalId } = buildLiveItemsFromSnapshot({
        snapshot: {
          ...full,
          terminals: full.terminals.slice(0, 2),
          agent_runs: full.agent_runs.slice(0, 4),
        },
        lastTranscriptMessageAtById: new Map(),
        nowMs: restartMs + 60_000,
      });
      expect(lastActivityByTerminalId.get("t1")).toBe(at(0));
      expect(lastActivityByTerminalId.get("t2")).toBe(at(1));
    });

    it("doesn't take the new runs' start for activity with an older Hub", () => {
      const { lastActivityByTerminalId } = buildLiveItemsFromSnapshot({
        snapshot: snapshotWith(),
        lastTranscriptMessageAtById: new Map(),
        nowMs,
      });
      expect(ids.map((id) => lastActivityByTerminalId.get(id))).toEqual(
        ids.map((_, i) => restartMs - (i + 1) * day),
      );
    });
  });

  it("ignores stale working runs stamped at Hub restart even when their PTY emitted a slightly later last_activity_ms", () => {
    const restartMs = 1_797_527_445_000;
    const oneHourLater = restartMs + 60 * 60_000;
    const twoDaysAgo = restartMs - 2 * 86_400_000;

    const { lastActivityByTerminalId } = buildLiveItemsFromSnapshot({
      snapshot: {
        agent_sessions: [],
        workspace_groups: [],
        terminals: ["w1", "w2", "w3", "w4"].map((id, i) => ({
          id,
          machine_id: "m1",
          title: id,
          cwd: "/repo",
          cols: 80,
          rows: 24,
          reachable: true,
          // Emitted 20s after restart — outside the old 15s bucket!
          last_activity_ms: restartMs + 20_000 + i * 500,
        })),
        agent_runs: ["w1", "w2", "w3", "w4"].map((id, i) => ({
          id: `run-${id}`,
          machine_id: "m1",
          terminal_id: id,
          agent: "antigravity" as const,
          cwd: "/repo",
          status: "working" as const,
          started_at_ms: twoDaysAgo + i * 3_600_000,
          updated_at_ms: restartMs,
        })),
      },
      lastTranscriptMessageAtById: new Map(),
      nowMs: oneHourLater,
    });

    ["w1", "w2", "w3", "w4"].forEach((id, i) => {
      expect(lastActivityByTerminalId.get(id)).toBe(twoDaysAgo + i * 3_600_000);
    });
  });

  it("retains hibernated and waking Bots in liveItems even when their terminal is absent from snapshot.terminals", () => {
    const { liveItems } = buildLiveItemsFromSnapshot({
      snapshot: {
        agent_sessions: [],
        workspace_groups: [],
        terminals: [],
        agent_runs: [],
      },
      bots: [
        {
          id: "bot-hib",
          space_id: "space-site",
          terminal_id: "term-hib",
          machine_id: "mac-1",
          name: "Wowei",
          handle: "wowei",
          role: "Builder coordinator",
          engine: "antigravity",
          cwd: "/work/site",
          sleep_state: "hibernated",
          hibernated_at: 1_700_000_000_000,
          reachable: false,
          machine_online: true,
          created_at: 1_699_000_000_000,
          updated_at: 1_699_500_000_000,
          last_at: 1_699_500_000_000,
        },
        {
          id: "bot-archived",
          space_id: null,
          terminal_id: "term-arch",
          machine_id: "mac-1",
          name: "Archived",
          handle: "arch",
          role: "",
          engine: "claude",
          cwd: "/work/old",
          archived_at: 1_700_000_000_100,
          sleep_state: "hibernated",
          reachable: false,
          machine_online: true,
          created_at: 1_699_000_000_000,
          updated_at: 1_700_000_000_100,
        },
        {
          id: "bot-dead-active",
          space_id: null,
          terminal_id: "term-dead",
          machine_id: "mac-1",
          name: "DeadPrimary",
          handle: "dead",
          role: "",
          engine: "antigravity",
          cwd: "/work/dead",
          sleep_state: "active",
          reachable: false,
          machine_online: true,
          created_at: 1_699_000_000_000,
          updated_at: 1_700_000_000_200,
        },
      ],
    });

    expect(liveItems.map((item) => item.id)).toEqual(["term-hib"]);
    expect(liveItems[0]).toMatchObject({
      id: "term-hib",
      title: "Wowei",
      cwd: "/work/site",
      machineId: "mac-1",
      agentKind: "antigravity",
      spaceId: "space-site",
    });
  });

  it("retains independently hibernated Bot sub-sessions in liveItems with preserved title and timestamp", () => {
    const { liveItems, lastActivityByTerminalId } = buildLiveItemsFromSnapshot({
      snapshot: {
        workspace_groups: [],
        agent_sessions: [],
        terminals: [
          {
            id: "term-primary",
            machine_id: "mac-1",
            title: "自动回复",
            cwd: "/work/auto",
            cols: 120,
            rows: 36,
            reachable: true,
            last_activity_ms: 1_700_000_010_000,
          },
        ],
        agent_runs: [],
      },
      bots: [
        {
          id: "bot-auto",
          space_id: "space-sales",
          terminal_id: "term-primary",
          machine_id: "mac-1",
          name: "自动回复",
          handle: "auto-reply",
          role: "",
          engine: "antigravity",
          cwd: "/work/auto",
          sleep_state: "active",
          reachable: true,
          machine_online: true,
          created_at: 1_699_000_000_000,
          updated_at: 1_700_000_010_000,
          sessions: [
            {
              terminal_id: "term-sub-hib",
              task_ref: null,
              created_at: 1_699_500_000_000,
              hibernated_at: 1_700_000_005_000,
              title: "Alex",
              last_message_at: 1_699_900_000_000,
            },
            {
              terminal_id: "term-sub-destroyed",
              task_ref: null,
              created_at: 1_699_600_000_000,
              hibernated_at: null,
              title: "Gone",
              last_message_at: null,
            },
          ],
        },
      ],
    });

    expect(liveItems.map((item) => item.id)).toEqual([
      "term-primary",
      "term-sub-hib",
    ]);
    expect(liveItems.find((item) => item.id === "term-sub-hib")).toMatchObject({
      id: "term-sub-hib",
      title: "Alex",
      cwd: "/work/auto",
      machineId: "mac-1",
      agentKind: "antigravity",
      spaceId: "space-sales",
      status: "not-started",
    });
    expect(lastActivityByTerminalId.get("term-sub-hib")).toBe(
      1_699_900_000_000,
    );
  });
});

describe("recordLastTranscriptMessageAt", () => {
  it("only moves a thread's activity forward (OFF-177)", () => {
    const seen: number[] = [];
    const stop = subscribeLastTranscriptMessageAt((id, at) => {
      if (id === "off177") seen.push(at);
    });
    recordLastTranscriptMessageAt("off177", 2_000);
    recordLastTranscriptMessageAt("off177", 1_000); // older: ignored
    recordLastTranscriptMessageAt("off177", 2_000); // same: ignored
    recordLastTranscriptMessageAt("off177", 3_000);
    stop();
    expect(seen).toEqual([2_000, 3_000]);
  });
});

describe("session stability guards (prevent sync wipes and bounce-backs)", () => {
  const existingOld: LocalAgentTaskRecord = {
    id: "term-old",
    ref: "ODK-1",
    title: "Old chat",
    cwd: "/work",
    machineId: "mac-1",
    agentKind: "antigravity",
    status: "in-progress",
    createdAt: 1_000,
    updatedAt: 2_000,
  };
  const createdNew: LocalAgentTaskRecord = {
    id: "term-new",
    ref: "ODK-2",
    title: "New chat",
    cwd: "/work",
    machineId: "mac-1",
    agentKind: "antigravity",
    status: "in-progress",
    createdAt: 3_000,
    updatedAt: 3_000,
  };

  it("preserves newly created protected sessions when a behind Hub snapshot omits them", () => {
    const protectedEntries = new Map<string, ProtectedSessionEntry>([
      [
        createdNew.id,
        {
          record: createdNew,
          botId: "bot-1",
          link: { terminal_id: createdNew.id, task_ref: null, created_at: 3_000 },
          expiresAt: 10_000,
        },
      ],
    ]);

    const merged = mergeProtectedThreadsIntoReconciled({
      reconciled: [existingOld],
      protectedEntries,
      existingById: new Map([
        [existingOld.id, existingOld],
        [createdNew.id, createdNew],
      ]),
      activeThreadId: createdNew.id,
      nowMs: 5_000,
    });
    expect(merged.map((r) => r.id)).toEqual(["term-old", "term-new"]);

    // Once expired, a stale protected entry is no longer injected
    const expired = mergeProtectedThreadsIntoReconciled({
      reconciled: [existingOld],
      protectedEntries,
      existingById: new Map([[existingOld.id, existingOld]]),
      activeThreadId: createdNew.id,
      nowMs: 12_000,
    });
    expect(expired.map((r) => r.id)).toEqual(["term-old"]);
  });

  it("preserves activeThreadId when a reconnect produces a transiently empty snapshot", () => {
    const merged = mergeProtectedThreadsIntoReconciled({
      reconciled: [],
      protectedEntries: new Map(),
      existingById: new Map([[existingOld.id, existingOld]]),
      activeThreadId: existingOld.id,
      transientEmptySnapshot: true,
      nowMs: 5_000,
    });
    expect(merged.map((r) => r.id)).toEqual(["term-old"]);
  });

  it("preserves newly attached bot session links when listTerminalBots lags behind", () => {
    const bot = {
      id: "bot-1",
      user_id: "u1",
      space_id: null,
      terminal_id: "term-old",
      machine_id: "mac-1",
      name: "自动回复",
      handle: "auto-reply",
      role: "",
      cwd: "/home/chareice",
      engine: "antigravity",
      keep_awake: false,
      is_manager: false,
      archived_at: null,
      created_at: 1_000,
      updated_at: 1_000,
      sessions: [],
    };
    const protectedEntries = new Map<string, ProtectedSessionEntry>([
      [
        createdNew.id,
        {
          record: createdNew,
          botId: "bot-1",
          link: { terminal_id: createdNew.id, task_ref: null, created_at: 3_000 },
          expiresAt: 10_000,
        },
      ],
    ]);

    const mergedBots = mergeProtectedBotSessions([bot], protectedEntries, 5_000);
    expect(mergedBots[0]?.sessions?.map((s) => s.terminal_id)).toEqual(["term-new"]);
  });
});

describe("resolveSessionModelSwitch", () => {
  it("adds nothing to an Antigravity model that already carries its effort", () => {
    expect(resolveSessionModelSwitch("antigravity", "gemini-4-carbon-high", "high")).toEqual({
      model: "gemini-4-carbon-high",
      persisted: "gemini-4-carbon-high",
    });
    expect(resolveSessionModelSwitch("agy", "gemini-4-neon-xhigh", "high").model).toBe("gemini-4-neon-xhigh");
  });
  it("puts an effort into an Antigravity model id, never after ::", () => {
    expect(resolveSessionModelSwitch("antigravity", "gemini-4-neon", "xhigh")).toEqual({
      model: "gemini-4-neon-xhigh",
      persisted: "gemini-4-neon-xhigh",
    });
    expect(resolveSessionModelSwitch("antigravity", "gemini-4-neon", null).model).toBe("gemini-4-neon");
  });
  it("keeps model and effort apart for the other engines", () => {
    expect(resolveSessionModelSwitch("claude", "claude-opus-5-6", "high")).toEqual({
      model: "claude-opus-5-6",
      effort: "high",
      persisted: "claude-opus-5-6::high",
    });
    expect(resolveSessionModelSwitch("codex", "gpt-6.3-astra", undefined)).toEqual({
      model: "gpt-6.3-astra",
      effort: undefined,
      persisted: "gpt-6.3-astra",
    });
  });
});

describe("resolveLaunchModelAndEffort", () => {
  it("combines model and effort into canonical Antigravity model id and omits effort flag", () => {
    expect(
      resolveLaunchModelAndEffort("antigravity", "gemini-4-neon", "low"),
    ).toEqual({ model: "gemini-4-neon-low", effort: undefined });
    expect(
      resolveLaunchModelAndEffort("antigravity", "claude-opus-5-5", "medium"),
    ).toEqual({ model: "claude-opus-5-5-medium", effort: undefined });
    // Already-suffixed model IDs stay intact and never emit a conflicting effort flag
    expect(
      resolveLaunchModelAndEffort("antigravity", "gemini-4-neon-xhigh", "low"),
    ).toEqual({ model: "gemini-4-neon-xhigh", effort: undefined });
  });

  it("keeps separate model and effort for Claude and Codex", () => {
    expect(
      resolveLaunchModelAndEffort("claude", "claude-opus-5-5", "high"),
    ).toEqual({ model: "claude-opus-5-5", effort: "high" });
    expect(
      resolveLaunchModelAndEffort("codex", "gpt-6.3-astra", "xhigh"),
    ).toEqual({ model: "gpt-6.3-astra", effort: "xhigh" });
  });

  it("preserves confirmed/hibernated done side chats from snapshot.side_chats even when their terminal is not live", () => {
    const result = buildLiveItemsFromSnapshot({
      snapshot: {
        terminals: [
          {
            id: "term-main",
            machine_id: "m1",
            title: "运营主会话",
            cwd: "/work/ops",
            cols: 80,
            rows: 24,
            reachable: true,
          },
        ],
        workspace_groups: [],
        side_chats: [
          {
            terminal_id: "term-side-done",
            parent_terminal_id: "term-main",
            state: "done",
            summary: "完成问卷并回收 24 份样本",
            title: "客户问卷调研",
            machine_id: "m1",
            created_at_ms: 2000,
            updated_at_ms: 5000,
          },
        ],
      },
    });
    const doneSide = result.liveItems.find((t) => t.id === "term-side-done");
    expect(doneSide).toBeDefined();
    expect(doneSide?.title).toBe("客户问卷调研");
    expect(doneSide?.status).toBe("done");
    expect(doneSide?.machineId).toBe("m1");
    expect(result.lastActivityByTerminalId.get("term-side-done")).toBe(5000);
  });
});

describe("parseCloudTaskRefBinding", () => {
  it("binds a conversation to any task of Cloud, the agents' own ODK-* among them", () => {
    expect(parseCloudTaskRefBinding("odk-161", "t1")).toEqual({ cloudRef: "ODK-161", listKey: "ODK", taskId: "t1" });
    expect(parseCloudTaskRefBinding("OFF-216", "t1")?.cloudRef).toBe("OFF-216");
    // A local task's run is linked by the task's id
    expect(parseCloudTaskRefBinding("todo:abc", "t1")).toBeUndefined();
    expect(parseCloudTaskRefBinding("", "t1")).toBeUndefined();
  });
});

describe("pruneSessionFromBots (Clone-as-Entity)", () => {
  const baseBot = {
    id: "bot-1",
    space_id: null,
    terminal_id: "t-1",
    machine_id: "m1",
    name: "webmux 开发",
    handle: "webmux",
    role: "全栈工程师",
    created_at: 1000,
    updated_at: 2000,
    sessions: [
      { terminal_id: "t-1", created_at: 1000 },
      { terminal_id: "t-2", created_at: 2000 },
    ],
  };

  it("promotes terminal_id to the next remaining clone when destroying the primary session and keeps the Bot entity", () => {
    const next = pruneSessionFromBots([baseBot], "t-1");
    expect(next).toHaveLength(1);
    expect(next[0]?.id).toBe("bot-1");
    expect(next[0]?.terminal_id).toBe("t-2");
    expect(next[0]?.sessions?.map((s) => s.terminal_id)).toEqual(["t-2"]);
  });

  it("sets terminal_id to empty string when destroying the last remaining clone without removing the Bot entity", () => {
    const afterFirst = pruneSessionFromBots([baseBot], "t-1");
    const afterLast = pruneSessionFromBots(afterFirst, "t-2");
    expect(afterLast).toHaveLength(1);
    expect(afterLast[0]?.id).toBe("bot-1");
    expect(afterLast[0]?.terminal_id).toBe("");
    expect(afterLast[0]?.sessions).toEqual([]);
  });

  it("removes only the targeted sub-session while preserving primary terminal_id", () => {
    const next = pruneSessionFromBots([baseBot], "t-2");
    expect(next).toHaveLength(1);
    expect(next[0]?.terminal_id).toBe("t-1");
    expect(next[0]?.sessions?.map((s) => s.terminal_id)).toEqual(["t-1"]);
  });
});
