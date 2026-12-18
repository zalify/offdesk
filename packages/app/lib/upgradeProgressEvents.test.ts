import { describe, expect, it, vi } from "vitest";
import {
  emitMachineUpgradeProgress,
  extractCliSemver,
  parseCliUpgradeCompletedMessage,
  parseCliUpgradeTarget,
  subscribeMachineUpgradeProgress,
} from "./upgradeProgressEvents";

describe("upgradeProgressEvents", () => {
  it("extracts semver cleanly from CLI version strings", () => {
    expect(extractCliSemver("2.1.307 (Claude Code)")).toBe("2.1.307");
    expect(extractCliSemver("codex-cli 0.122.0")).toBe("0.122.0");
    expect(extractCliSemver("agy v1.4.2-beta.1")).toBe("1.4.2-beta.1");
    expect(extractCliSemver("unknown")).toBeNull();
  });

  it("maps CLI target_version strings to agent keys", () => {
    expect(parseCliUpgradeTarget("claude-cli")).toBe("claude");
    expect(parseCliUpgradeTarget("codex-cli")).toBe("codex");
    expect(parseCliUpgradeTarget("agy-cli")).toBe("antigravity");
    expect(parseCliUpgradeTarget("0.52.0")).toBeNull();
  });

  it("distinguishes upgraded vs already_latest from node messages and before/after versions", () => {
    expect(
      parseCliUpgradeCompletedMessage("Updated v2.1.305 -> v2.1.307"),
    ).toEqual({
      kind: "upgraded",
      fromVersion: "2.1.305",
      toVersion: "2.1.307",
    });

    expect(
      parseCliUpgradeCompletedMessage("Already up to date (v2.1.307)"),
    ).toEqual({
      kind: "already_latest",
      version: "2.1.307",
    });

    // Older node emitting generic "claude CLI updated": fall back to before/after comparison
    expect(
      parseCliUpgradeCompletedMessage("claude CLI updated", "2.1.307", "2.1.307"),
    ).toEqual({
      kind: "already_latest",
      version: "2.1.307",
    });

    expect(
      parseCliUpgradeCompletedMessage("claude CLI updated", "2.1.305", "2.1.307"),
    ).toEqual({
      kind: "upgraded",
      fromVersion: "2.1.305",
      toVersion: "2.1.307",
    });
  });

  it("notifies and unsubscribes listeners cleanly", () => {
    const spy = vi.fn();
    const unsub = subscribeMachineUpgradeProgress(spy);
    const ev = {
      type: "machine_upgrade_progress" as const,
      machine_id: "m1",
      target_version: "claude-cli",
      stage: "completed" as const,
      message: "Already up to date (v2.1.307)",
    };
    emitMachineUpgradeProgress(ev);
    expect(spy).toHaveBeenCalledWith(ev);
    unsub();
    emitMachineUpgradeProgress(ev);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
