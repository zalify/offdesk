import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  readLedgerDocked,
  readTeamCollapsed,
  readTerminalsCollapsed,
  resolveTeamCollapsed,
  teamCollapsedKey,
  writeLedgerDocked,
  writeTeamCollapsed,
  writeTerminalsCollapsed,
} from "./teamHome";

describe("teamHome persisted state", () => {
  beforeEach(() => {
    const store: Record<string, string> = {};
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => (k in store ? store[k] : null),
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
    });
  });

  it("keys the Team collapse state per Space, with the default Space distinct", () => {
    expect(teamCollapsedKey("a")).not.toBe(teamCollapsedKey("b"));
    expect(teamCollapsedKey(null)).not.toBe(teamCollapsedKey("a"));
  });

  it("returns null until a choice is stored, then round-trips per Space", () => {
    expect(readTeamCollapsed("a")).toBeNull();
    writeTeamCollapsed("a", true);
    writeTeamCollapsed("b", false);
    expect(readTeamCollapsed("a")).toBe(true);
    expect(readTeamCollapsed("b")).toBe(false);
    expect(readTeamCollapsed(null)).toBeNull();
  });

  it("defaults to expanded with Bots and collapsed without, unless the user chose", () => {
    expect(resolveTeamCollapsed(null, true)).toBe(false);
    expect(resolveTeamCollapsed(null, false)).toBe(true);
    expect(resolveTeamCollapsed(true, true)).toBe(true);
    expect(resolveTeamCollapsed(false, false)).toBe(false);
  });

  it("persists the terminals section and the docked ledger", () => {
    expect(readTerminalsCollapsed()).toBe(false);
    writeTerminalsCollapsed(true);
    expect(readTerminalsCollapsed()).toBe(true);
    expect(readLedgerDocked()).toBe(false);
    writeLedgerDocked(true);
    expect(readLedgerDocked()).toBe(true);
    writeLedgerDocked(false);
    expect(readLedgerDocked()).toBe(false);
  });
});
