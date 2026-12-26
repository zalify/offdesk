import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord, TerminalInfo } from "@offdesk/shared";
import {
  computerAgents,
  formatUsed,
  groupComputerTerminals,
  normalizeTerminalLaunchCwd,
  parseComputerSectionSettings,
  summarizeResources,
} from "./computerView";
import type { TerminalBot } from "./terminalBotsApi";

function term(id: string, extra: Partial<TerminalInfo> = {}): TerminalInfo {
  return {
    id,
    machine_id: "m1",
    title: `title-${id}`,
    cwd: "/Users/someone/work/app",
    cols: 80,
    rows: 24,
    reachable: true,
    ...extra,
  };
}

describe("computerView", () => {
  it("groups a machine's terminals into agents, conversations and background", () => {
    const groups = groupComputerTerminals({
      machineId: "m1",
      terminals: [
        term("a", { last_activity_ms: 3 }),
        term("c", { last_activity_ms: 2, attention: "confirmation" }),
        term("b", { last_activity_ms: 1 }),
        term("x", { machine_id: "m2" }),
      ],
      bots: [{ terminal_id: "a", machine_id: "m1", name: "ODK开发", role: "" } as TerminalBot],
      threads: [{ id: "c", title: "ZAL-103 OAuth" } as LocalAgentTaskRecord],
    });
    expect(groups.agents.map((r) => r.name)).toEqual(["ODK开发"]);
    expect(groups.chats.map((r) => [r.name, r.waiting, r.threadId])).toEqual([
      ["ZAL-103 OAuth", true, "c"],
    ]);
    expect(groups.background.map((r) => [r.name, r.threadId, r.cwd])).toEqual([
      ["title-b", null, "~/work/app"],
    ]);
    expect(groups.total).toBe(3);
    expect(groups.waiting).toBe(1);
  });

  it("reads the last section per machine and ignores unknown values", () => {
    expect(
      parseComputerSectionSettings({
        "computer.section.m1": "terminals",
        "computer.section.m2": "nope",
        "thread.fork.t": "{}",
      }),
    ).toEqual({ m1: "terminals" });
  });

  it("summarizes CPU, memory and the largest disk", () => {
    const gb = 1024 ** 3;
    expect(
      summarizeResources({
        cpu_percent: 23.4,
        memory_total: 16 * gb,
        memory_used: 8 * gb,
        disks: [
          { mount_point: "/Volumes/x", total_bytes: 10 * gb, used_bytes: 1 * gb },
          { mount_point: "/", total_bytes: 500 * gb, used_bytes: 400 * gb },
        ],
      }),
    ).toMatchObject({ cpuPercent: 23, memoryPercent: 50, diskPercent: 80, diskTotal: 500 * gb });
  });

  it("puts the agents at work first, then the ones who spoke last", () => {
    const bot = (id: string, extra: Partial<TerminalBot> = {}) =>
      ({ id, name: id, machine_id: "m1", terminal_id: `t-${id}`, ...extra }) as TerminalBot;
    const agents = computerAgents({
      machineId: "m1",
      bots: [
        bot("quiet", { last_at: 1 }),
        bot("lately", { last_at: 9 }),
        bot("busy", { sessions: [{ terminal_id: "side" }] as TerminalBot["sessions"] }),
        bot("elsewhere", { machine_id: "m2" }),
        bot("gone", { archived_at: 5 }),
      ],
      isWorking: (id) => id === "side",
    });
    expect(agents.map((a) => [a.bot.id, a.working])).toEqual([
      ["busy", true],
      ["lately", false],
      ["quiet", false],
    ]);
  });

  it("writes the unit once when both amounts have it", () => {
    const gb = 1024 ** 3;
    expect(formatUsed(41 * gb, 64 * gb)).toBe("41 / 64 GB");
    expect(formatUsed(7.5 * gb, 994 * gb)).toBe("7.5 / 994 GB");
    expect(formatUsed(0.5 * gb, 8 * gb)).toBe("512 MB / 8 GB");
  });

  it("normalizes terminal launch working directory", () => {
    expect(normalizeTerminalLaunchCwd(undefined)).toBe("~");
    expect(normalizeTerminalLaunchCwd("   ")).toBe("~");
    expect(normalizeTerminalLaunchCwd("  ~/projects/webmux  ")).toBe("~/projects/webmux");
  });
});
