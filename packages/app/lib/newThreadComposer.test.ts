import { describe, expect, it } from "vitest";
import {
  DEFAULT_MODEL_ID,
  agentStartEngine,
  getComposerEngineSpec,
  newThreadComposerKey,
  newThreadEngineSpec,
  resolveEffectiveModelAndEffort,
  startOptionsFromPrefs,
} from "./composerEngineControls";
import {
  MAX_FIRST_PROMPT_BYTES,
  isTooLongForFirstPrompt,
  isTooLongForPrompt,
} from "./precisionChatAttachments";

describe("message box for a new thread", () => {
  it("keeps the choice per Agent and engine, so a Claude model never reaches Codex", () => {
    expect(agentStartEngine("Claude Code")).toBe("claude");
    expect(agentStartEngine("agy")).toBe("antigravity");
    expect(agentStartEngine(null)).toBe("claude");
    expect(newThreadComposerKey("a1", "claude")).not.toBe(newThreadComposerKey("a1", "codex"));
    expect(newThreadComposerKey("a1", "claude")).not.toBe(newThreadComposerKey("a2", "claude"));
  });

  it("starts on the CLI's default model, without naming one, and has no session commands", () => {
    const base = getComposerEngineSpec("claude")!;
    const spec = newThreadEngineSpec(base, true);
    expect(spec.slashCommands).toEqual([]);
    expect(spec.models.map((m) => m.id)).toEqual([
      DEFAULT_MODEL_ID,
      ...base.models.map((m) => m.id),
    ]);
    const shown = resolveEffectiveModelAndEffort({ spec, isZh: true });
    expect(shown.modelLabel).toBe("默认模型");
    expect(shown.effortSource).toBe("none");
    expect(newThreadEngineSpec(spec, true).models).toHaveLength(spec.models.length);
  });

  it("passes a picked model and effort on, and nothing for the default", () => {
    expect(startOptionsFromPrefs({})).toEqual({});
    expect(startOptionsFromPrefs({ model: DEFAULT_MODEL_ID })).toEqual({});
    expect(startOptionsFromPrefs({ effort: "low" })).toEqual({ effort: "low" });
    expect(startOptionsFromPrefs({ model: "claude-opus-5-5", effort: "high" })).toEqual({
      model: "claude-opus-5-5",
      effort: "high",
    });
  });

  it("counts the first message in bytes: Chinese text reaches the Hub's limit sooner", () => {
    const zh = "字".repeat(Math.ceil(MAX_FIRST_PROMPT_BYTES / 3) + 1);
    expect(isTooLongForPrompt(zh)).toBe(false);
    expect(isTooLongForFirstPrompt(zh)).toBe(true);
    expect(isTooLongForFirstPrompt("a".repeat(1000))).toBe(false);
  });
});
