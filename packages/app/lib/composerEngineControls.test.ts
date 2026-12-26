import { describe, expect, it } from "vitest";
import {
  extractInlineSlashQuery,
  filterSlashCommands,
  formatModelLabel,
  formatShortModelLabel,
  getComposerEngineSpec,
  isDestructiveSlashCommand,
  isInstantControlSlashCommand,
  isModelCompatibleWithEngine,
  mergeSessionUsage,
  resolveComposerEngineBrand,
  resolveEffectiveModelAndEffort,
  splitModelEffort,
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

describe("a session that switched to Antigravity (OFF-218)", () => {
  const agyModels = [
    {
      id: "gemini-4-neon",
      label: "Gemini 4 Neon",
      short_label: "4 Neon",
      efforts: ["low", "medium", "high", "xhigh"],
      default_effort: "medium",
    },
    {
      id: "claude-opus-5-5",
      label: "Claude Opus 5.5",
      short_label: "Opus 5.5",
      efforts: ["low", "medium", "high"],
      default_effort: "medium",
    },
  ];

  it("splits the effort off the model id the session reports", () => {
    expect(splitModelEffort("gemini-4-neon-high")).toEqual({
      modelId: "gemini-4-neon",
      effort: "high",
    });
    expect(splitModelEffort("claude-fable-5-2")).toEqual({
      modelId: "claude-fable-5-2",
      effort: null,
    });
    expect(splitModelEffort("")).toEqual({ modelId: "", effort: null });
  });

  it("shows Antigravity's controls for a Gemini model listed under Claude Code", () => {
    expect(resolveComposerEngineBrand("claude", "gemini-4-neon-high")).toBe("antigravity");
    expect(resolveComposerEngineBrand("antigravity", "gemini-4-neon-high")).toBe("antigravity");
    expect(resolveComposerEngineBrand("claude", "gpt-6.3-astra")).toBe("codex");
    // Claude models run in both Claude Code and Antigravity: keep the listed engine
    expect(resolveComposerEngineBrand("antigravity", "claude-opus-5-5-high")).toBe("antigravity");
    expect(resolveComposerEngineBrand("claude", "claude-fable-5-2")).toBe("claude");
    expect(resolveComposerEngineBrand("claude", null)).toBe("claude");
    expect(resolveComposerEngineBrand("terminal", "gemini-4-neon-high")).toBe("terminal");
  });

  it("selects the model and the effort the session runs", () => {
    const spec = getComposerEngineSpec("antigravity", agyModels, "gemini-4-neon-high")!;
    expect(spec.efforts.map((e) => e.id)).toEqual(["low", "medium", "high", "xhigh"]);
    const resolved = resolveEffectiveModelAndEffort({
      spec,
      liveModel: "gemini-4-neon-high",
      savedEffort: "low",
      isZh: true,
    });
    expect(resolved.activeModelId).toBe("gemini-4-neon");
    expect(resolved.modelLabel).toBe("Gemini 4 Neon");
    expect(resolved.modelDisplay).toBe("4 Neon");
    expect(resolved.activeEffortId).toBe("high");
    expect(resolved.effortDisplay).toBe("High");
    expect(resolved.effortSource).toBe("live");
  });

  it("names a model the list doesn't have, without the effort in its name", () => {
    const resolved = resolveEffectiveModelAndEffort({
      spec: getComposerEngineSpec("antigravity")!,
      liveModel: "gemini-5-nova-high",
      isZh: true,
    });
    expect(resolved.matchedModel).toBeUndefined();
    expect(resolved.modelLabel).toBe("Gemini 5 Nova");
    expect(resolved.effortDisplay).toBe("High");
    expect(formatModelLabel("claude-fable-5-2")).toBe("Fable 5.2");
  });

  it("never displays a stale Claude model on Codex or a stale GPT model on Claude/Antigravity after runtime switch", () => {
    const codexSpec = getComposerEngineSpec("codex")!;
    const claudeSpec = getComposerEngineSpec("claude")!;
    const agySpec = getComposerEngineSpec("antigravity")!;

    expect(isModelCompatibleWithEngine("codex", "claude-opus-5-6")).toBe(false);
    expect(isModelCompatibleWithEngine("codex", "gpt-6.3-astra")).toBe(true);
    expect(isModelCompatibleWithEngine("claude", "gpt-6.3-astra")).toBe(false);
    expect(isModelCompatibleWithEngine("antigravity", "gpt-6.3-astra")).toBe(false);
    expect(isModelCompatibleWithEngine("antigravity", "claude-opus-5-5-high")).toBe(true);

    // Switched Claude -> Codex while stale `claude-opus-5-6` is still in usage/prefs:
    // MUST fall back to Codex's model (`GPT-6.3-Astra · High`), NEVER `Opus 5.6 · Default`!
    const codexResolved = resolveEffectiveModelAndEffort({
      spec: codexSpec,
      liveModel: "claude-opus-5-6",
      savedModel: "claude-opus-5-6",
      isZh: false,
    });
    expect(codexResolved.modelLabel).toBe("GPT-6.3-Astra");
    expect(codexResolved.modelLabel).not.toContain("Opus");
    expect(codexResolved.effortDisplay).toBe("High");
    expect(codexResolved.modelSource).toBe("default");

    // Switched Codex -> Claude while stale `gpt-6.3-astra` is still cached:
    const claudeResolved = resolveEffectiveModelAndEffort({
      spec: claudeSpec,
      liveModel: "gpt-6.3-astra",
      savedModel: "gpt-6.3-astra",
      isZh: false,
    });
    expect(claudeResolved.modelLabel).toBe("Opus 5.5");
    expect(claudeResolved.modelLabel).not.toContain("GPT");
    expect(claudeResolved.modelSource).toBe("default");

    // Switched Codex -> Antigravity while stale `gpt-6.3-astra` is still cached:
    const agyResolved = resolveEffectiveModelAndEffort({
      spec: agySpec,
      liveModel: "gpt-6.3-astra",
      isZh: false,
    });
    expect(agyResolved.modelLabel).toBe("Gemini 4 Neon");
    expect(agyResolved.modelSource).toBe("default");
  });

  it("keeps a switch that waits for the turn to end ahead of the live effort", () => {
    const spec = getComposerEngineSpec("antigravity", agyModels, "gemini-4-neon-high")!;
    const resolved = resolveEffectiveModelAndEffort({
      spec,
      liveModel: "gemini-4-neon-high",
      pendingEffort: "xhigh",
      isZh: false,
    });
    expect(resolved.activeModelId).toBe("gemini-4-neon");
    expect(resolved.activeEffortId).toBe("xhigh");
    expect(resolved.effortSource).toBe("pending");
  });
});
