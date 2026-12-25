import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord, TerminalInfo } from "@offdesk/shared";
import {
  closeComputerTerminalTab,
  EMPTY_COMPUTER_TERMINAL_TABS,
  groupComputerTerminals,
  normalizeTerminalLaunchCwd,
  openComputerTerminalTab,
  parseComputerSectionSettings,
  reconcileComputerTerminalTabs,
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

  it("opens, closes, and reconciles direct terminal tabs", () => {
    let tabs = openComputerTerminalTab(EMPTY_COMPUTER_TERMINAL_TABS, "t1");
    tabs = openComputerTerminalTab(tabs, "t2");
    tabs = openComputerTerminalTab(tabs, "t1");
    expect(tabs).toEqual({ openIds: ["t1", "t2"], activeId: "t1" });

    // Closing the active first tab falls forward to the neighbor
    tabs = closeComputerTerminalTab(tabs, "t1");
    expect(tabs).toEqual({ openIds: ["t2"], activeId: "t2" });

    // Closing the last tab returns to list view (activeId: null)
    tabs = closeComputerTerminalTab(tabs, "t2");
    expect(tabs).toEqual({ openIds: [], activeId: null });

    // Reconcile drops dead terminals and falls back cleanly
    const reconciled = reconcileComputerTerminalTabs(
      { openIds: ["t1", "t2", "t3"], activeId: "t2" },
      new Set(["t1", "t3"]),
    );
    expect(reconciled).toEqual({ openIds: ["t1", "t3"], activeId: "t3" });

    // When list view is intentionally open, reconcile preserves activeId: null
    expect(
      reconcileComputerTerminalTabs(
        { openIds: ["t1", "t2"], activeId: null },
        new Set(["t1"]),
      ),
    ).toEqual({ openIds: ["t1"], activeId: null });
  });

  it("normalizes terminal launch working directory", () => {
    expect(normalizeTerminalLaunchCwd(undefined)).toBe("~");
    expect(normalizeTerminalLaunchCwd("   ")).toBe("~");
    expect(normalizeTerminalLaunchCwd("  ~/projects/webmux  ")).toBe("~/projects/webmux");
  });
});
