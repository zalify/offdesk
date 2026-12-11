import type { AgentRunInfo, MachineInfo, TerminalInfo, WorkspaceGroupInfo } from "@offdesk/shared";
import { describe, expect, it } from "vitest";

import type { TerminalBot } from "./terminalBotsApi";
import {
  buildAutoSoulBootstrapPrompt,
  detectTerminalAgentLabel,
  eligibleTerminalsForImport,
  findExistingManager,
  resolveTabBarBotTarget,
  resolveTerminalSpaceId,
} from "./terminalToBot";

function terminal(patch: Partial<TerminalInfo> & { id: string }): TerminalInfo {
  return {
    machine_id: "m1",
    title: patch.id,
    cwd: "/srv/app",
    cols: 80,
    rows: 24,
    reachable: true,
    ...patch,
  };
}

function bot(patch: Partial<TerminalBot> & { id: string; terminal_id: string }): TerminalBot {
  return {
    space_id: null,
    machine_id: "m1",
    name: patch.id,
    handle: patch.id,
    role: "",
    created_at: 1,
    updated_at: 1,
    ...patch,
  };
}

describe("resolveTerminalSpaceId", () => {
  const groups: WorkspaceGroupInfo[] = [
    { id: "g1", machine_id: "m1", name: "Main", sort_order: 0, space_id: "s1" },
    { id: "g2", machine_id: "m1", name: "Default", sort_order: 1, space_id: null },
  ];

  it("maps workspace_group_id to its Space and returns null otherwise", () => {
    expect(resolveTerminalSpaceId({ workspace_group_id: "g1" }, groups)).toBe("s1");
    expect(resolveTerminalSpaceId({ workspace_group_id: "g2" }, groups)).toBeNull();
    expect(resolveTerminalSpaceId({ workspace_group_id: "missing" }, groups)).toBeNull();
    expect(resolveTerminalSpaceId({ workspace_group_id: null }, groups)).toBeNull();
  });
});

describe("detectTerminalAgentLabel", () => {
  it("prefers live AgentRunInfo and falls back to title heuristics", () => {
    const runs: Pick<AgentRunInfo, "terminal_id" | "agent" | "status">[] = [
      { terminal_id: "t1", agent: "antigravity", status: "working" },
      { terminal_id: "t2", agent: "codex", status: "idle" },
    ];
    expect(detectTerminalAgentLabel(terminal({ id: "t1", title: "fish" }), runs)).toBe("Agy");
    expect(detectTerminalAgentLabel(terminal({ id: "t2", title: "fish" }), runs)).toBe("Codex");
    expect(detectTerminalAgentLabel(terminal({ id: "t3", title: "claude — webmux" }), runs)).toBe("Claude");
    expect(detectTerminalAgentLabel(terminal({ id: "t4", title: "agy session" }), runs)).toBe("Agy");
    expect(detectTerminalAgentLabel(terminal({ id: "t5", title: "fish" }), runs)).toBeNull();
  });
});

describe("eligibleTerminalsForImport", () => {
  const machines: MachineInfo[] = [
    { id: "m1", name: "9950", os: "linux", home_dir: "/home/u" },
    { id: "m2", name: "mac", os: "macos", home_dir: "/Users/u" },
  ];
  const groups: WorkspaceGroupInfo[] = [
    { id: "g-s1", machine_id: "m1", name: "S1", sort_order: 0, space_id: "s1" },
    { id: "g-s2", machine_id: "m1", name: "S2", sort_order: 1, space_id: "s2" },
  ];

  it("excludes active Bots, keeps archived Bots' terminals, and sorts selectable -> active space -> agent -> recent", () => {
    const candidates = eligibleTerminalsForImport({
      terminals: [
        terminal({ id: "t-bot", title: "already bot", workspace_group_id: "g-s1" }),
        terminal({ id: "t-archived", title: "claude old", workspace_group_id: "g-s1", last_activity_ms: 100 }),
        terminal({ id: "t-shell", title: "fish", workspace_group_id: "g-s1", last_activity_ms: 900 }),
        terminal({ id: "t-other-space", title: "agy other", workspace_group_id: "g-s2", last_activity_ms: 500 }),
        terminal({ id: "t-offline", machine_id: "m2", title: "claude mac", workspace_group_id: "g-s1" }),
      ],
      bots: [
        bot({ id: "b1", terminal_id: "t-bot" }),
        bot({ id: "b2", terminal_id: "t-archived", archived_at: 999 }),
      ],
      machines,
      machineOnline: { m1: true, m2: false },
      workspaceGroups: groups,
      activeSpaceId: "s1",
    });

    expect(candidates.map((c) => c.terminal.id)).toEqual([
      "t-archived",
      "t-shell",
      "t-other-space",
      "t-offline",
    ]);
    expect(candidates[0]).toMatchObject({ selectable: true, agentLabel: "Claude", spaceId: "s1", machineName: "9950" });
    expect(candidates[1]).toMatchObject({ selectable: true, agentLabel: null, spaceId: "s1" });
    expect(candidates[2]).toMatchObject({ selectable: true, agentLabel: "Agy", spaceId: "s2" });
    expect(candidates[3]).toMatchObject({ selectable: false, machineOnline: false, machineName: "mac" });
  });
});

describe("findExistingManager", () => {
  it("finds active manager in the target Space and ignores archived or excluded Bots", () => {
    const bots = [
      bot({ id: "d1", terminal_id: "t1", name: "旧调度", space_id: "s1", is_manager: true }),
      bot({ id: "d2", terminal_id: "t2", name: "已归档", space_id: "s2", is_manager: true, archived_at: 1 }),
    ];
    expect(findExistingManager(bots, "s1")?.name).toBe("旧调度");
    expect(findExistingManager(bots, "s1", "d1")).toBeNull();
    expect(findExistingManager(bots, "s2")).toBeNull();
    expect(findExistingManager(bots, null)).toBeNull();
  });
});

describe("buildAutoSoulBootstrapPrompt", () => {
  it("formats Chinese SOUL + memory onboarding prompt with optional role", () => {
    const withRole = buildAutoSoulBootstrapPrompt("网关助手", "负责网关重构");
    expect(withRole).toContain("Bot「网关助手」（角色：负责网关重构）");
    expect(withRole).toContain("offdesk dossier");
    expect(withRole).toContain("offdesk soul propose");
    expect(withRole).toContain("offdesk memory add");

    const noRole = buildAutoSoulBootstrapPrompt("  助手  ", "   ");
    expect(noRole).toContain("Bot「助手」。");
    expect(noRole).not.toContain("角色：");
  });
});

describe("resolveTabBarBotTarget (split-pane fix)", () => {
  const tBot = terminal({ id: "t-bot", title: "Bot Pane" });
  const tPlain = terminal({ id: "t-plain", title: "Plain Pane" });
  const map = new Map([
    [tBot.id, tBot],
    [tPlain.id, tPlain],
  ]);
  const bots = [bot({ id: "b1", terminal_id: "t-bot", name: "ann" })];

  it("returns the plain terminal when the focused pane in a split tab is NOT a Bot, even if a sibling pane is a Bot", () => {
    expect(resolveTabBarBotTarget(["t-bot", "t-plain"], "t-plain", map, bots)).toEqual({
      kind: "terminal",
      terminal: tPlain,
    });
  });

  it("returns the Bot when the focused pane IS a Bot", () => {
    expect(resolveTabBarBotTarget(["t-bot", "t-plain"], "t-bot", map, bots)).toEqual({
      kind: "bot",
      bot: bots[0],
    });
  });

  it("falls back to the first pane when activeTerminalId is in another tab", () => {
    expect(resolveTabBarBotTarget(["t-plain", "t-bot"], "t-elsewhere", map, bots)).toEqual({
      kind: "terminal",
      terminal: tPlain,
    });
  });
});
