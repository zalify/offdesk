import { describe, expect, it } from "vitest";
import { buildAgentSessionInitialPrompt } from "./usePrecisionHubState";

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
