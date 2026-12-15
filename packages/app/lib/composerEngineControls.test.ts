import { describe, expect, it } from "vitest";
import {
  extractInlineSlashQuery,
  filterSlashCommands,
  formatShortModelLabel,
  getComposerEngineSpec,
  isDestructiveSlashCommand,
  isInstantControlSlashCommand,
  mergeSessionUsage,
  resolveEffectiveModelAndEffort,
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

describe("resolveEffectiveModelAndEffort", () => {
  const claudeSpec = getComposerEngineSpec("claude")!;

  it("prefers live CLI model over stale saved localStorage model", () => {
    const resolved = resolveEffectiveModelAndEffort({
      spec: claudeSpec,
      liveModel: "claude-fable-5-2",
      savedModel: "claude-opus-5-5",
      isZh: true,
    });
    expect(resolved.activeModelId).toBe("claude-fable-5-2");
    expect(resolved.modelDisplay).toBe("Fable 5.2");
    expect(resolved.modelSource).toBe("live");
    // Falls back to matched model's defaultEffort instead of placeholder "强度"
    expect(resolved.activeEffortId).toBe("high");
    expect(resolved.effortDisplay).toBe("High");
    expect(resolved.effortSource).toBe("default");
  });

  it("prefers pending model switch over live model until CLI catches up", () => {
    const resolved = resolveEffectiveModelAndEffort({
      spec: claudeSpec,
      liveModel: "claude-fable-5-2",
      pendingModel: "claude-opus-5-5",
      pendingEffort: "medium",
      isZh: false,
    });
    expect(resolved.activeModelId).toBe("claude-opus-5-5");
    expect(resolved.modelSource).toBe("pending");
    expect(resolved.effortDisplay).toBe("Med");
    expect(resolved.effortSource).toBe("pending");
  });
});

describe("inline slash autocomplete & destructive guard", () => {
  const claudeSpec = getComposerEngineSpec("claude")!;

  it("extracts inline slash query only at start of single-line input", () => {
    expect(extractInlineSlashQuery("/")).toBe("");
    expect(extractInlineSlashQuery("/co")).toBe("co");
    expect(extractInlineSlashQuery("/compact now")).toBeNull();
    expect(extractInlineSlashQuery("hello /compact")).toBeNull();
    expect(extractInlineSlashQuery("/compact\nline2")).toBeNull();
  });

  it("filters slash commands by English, Chinese, and command name", () => {
    expect(
      filterSlashCommands(claudeSpec.slashCommands, "comp").map((c) => c.command),
    ).toEqual(["/compact"]);
    expect(
      filterSlashCommands(claudeSpec.slashCommands, "清空").map((c) => c.command),
    ).toEqual(["/clear"]);
  });

  it("flags destructive slash commands for confirmation", () => {
    expect(isDestructiveSlashCommand("/clear")).toBe(true);
    expect(isDestructiveSlashCommand("/new")).toBe(true);
    expect(isDestructiveSlashCommand("/compact")).toBe(false);
    expect(isDestructiveSlashCommand("/effort medium")).toBe(false);
  });
});
