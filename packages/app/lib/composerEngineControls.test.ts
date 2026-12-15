import { describe, expect, it } from "vitest";
import {
  formatShortModelLabel,
  isInstantControlSlashCommand,
  mergeSessionUsage,
  type SessionUsageSummary,
} from "./composerEngineControls";

describe("formatShortModelLabel", () => {
  it("formats Claude model families including Fable", () => {
    expect(formatShortModelLabel("claude-fable-5-2")).toBe("Fable 5.2");
    expect(formatShortModelLabel("claude-opus-5-5")).toBe("Opus 5.5");
    expect(formatShortModelLabel("claude-sonnet-4-6")).toBe("Sonnet 4.6");
    expect(formatShortModelLabel("claude-haiku-4-5-20251001")).toBe("Haiku 4.5");
  });
});

describe("mergeSessionUsage", () => {
  const fullSession: SessionUsageSummary = {
    model: "claude-fable-5-2",
    contextTokens: 170_000,
    contextWindow: 1_000_000,
    contextPercent: 17,
    totalInputTokens: 42_000,
    cacheReadTokens: 1_850_000,
    totalOutputTokens: 16_400,
  };

  it("preserves cumulative totals on empty incremental polls from older offdesk-node", () => {
    const singleTurnSlice: SessionUsageSummary = {
      model: "claude-fable-5-2",
      contextTokens: 170_000,
      contextWindow: 1_000_000,
      contextPercent: 17,
      totalInputTokens: 72,
      cacheReadTokens: 170_000,
      totalOutputTokens: 294,
    };

    const merged = mergeSessionUsage(fullSession, singleTurnSlice, {
      isIncremental: true,
      hasNewMessages: false,
    });

    expect(merged.totalInputTokens).toBe(42_000);
    expect(merged.cacheReadTokens).toBe(1_850_000);
    expect(merged.totalOutputTokens).toBe(16_400);
    expect(merged.contextTokens).toBe(170_000);
  });

  it("preserves cumulative totals when new backend omits them on Claude incremental reads", () => {
    const incrementalLiveOnly: SessionUsageSummary = {
      model: "claude-fable-5-2",
      contextTokens: 195_000,
      contextWindow: 1_000_000,
      contextPercent: 19.5,
      totalInputTokens: null,
      cacheReadTokens: null,
      totalOutputTokens: null,
    };

    const merged = mergeSessionUsage(fullSession, incrementalLiveOnly, {
      isIncremental: true,
      hasNewMessages: true,
    });

    expect(merged.contextTokens).toBe(195_000);
    expect(merged.contextPercent).toBe(19.5);
    expect(merged.totalInputTokens).toBe(42_000);
    expect(merged.cacheReadTokens).toBe(1_850_000);
    expect(merged.totalOutputTokens).toBe(16_400);
  });

  it("updates monotonically growing Codex cumulative totals on incremental polls", () => {
    const codexNext: SessionUsageSummary = {
      model: "gpt-6.3-astra",
      contextTokens: 210_000,
      contextWindow: 400_000,
      contextPercent: 52.5,
      totalInputTokens: 58_000,
      cacheReadTokens: 2_100_000,
      totalOutputTokens: 21_500,
    };

    const merged = mergeSessionUsage(fullSession, codexNext, {
      isIncremental: true,
      hasNewMessages: true,
    });

    expect(merged.totalInputTokens).toBe(58_000);
    expect(merged.cacheReadTokens).toBe(2_100_000);
    expect(merged.totalOutputTokens).toBe(21_500);
    expect(merged.contextTokens).toBe(210_000);
  });

  it("replaces cumulative totals on full non-incremental loads", () => {
    const freshSession: SessionUsageSummary = {
      model: "claude-fable-5-2",
      contextTokens: 12_000,
      contextWindow: 1_000_000,
      contextPercent: 1.2,
      totalInputTokens: 2_000,
      cacheReadTokens: 10_000,
      totalOutputTokens: 500,
    };

    const merged = mergeSessionUsage(fullSession, freshSession, {
      isIncremental: false,
      hasNewMessages: true,
    });

    expect(merged.totalInputTokens).toBe(2_000);
    expect(merged.cacheReadTokens).toBe(10_000);
    expect(merged.totalOutputTokens).toBe(500);
  });
});

describe("isInstantControlSlashCommand", () => {
  it("detects local CLI control slash commands that do not emit an assistant reply", () => {
    expect(isInstantControlSlashCommand("/effort medium")).toBe(true);
    expect(isInstantControlSlashCommand("  /model claude-fable-5-2  ")).toBe(true);
    expect(isInstantControlSlashCommand("/clear")).toBe(true);
    expect(isInstantControlSlashCommand("/plan")).toBe(true);
    expect(isInstantControlSlashCommand("/status")).toBe(true);
  });

  it("returns false for normal prompts and LLM-backed commands like /compact", () => {
    expect(isInstantControlSlashCommand("/compact")).toBe(false);
    expect(isInstantControlSlashCommand("好的 开工")).toBe(false);
    expect(isInstantControlSlashCommand("/effortful question")).toBe(false);
    expect(isInstantControlSlashCommand("")).toBe(false);
  });
});
