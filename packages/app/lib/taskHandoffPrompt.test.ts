import { describe, expect, it } from "vitest";

import {
  buildTaskHandoffPrompt,
  hasChecklist,
  TASK_HANDOFF_DESCRIPTION_MAX_CHARS,
} from "./taskHandoffPrompt";

const description = "## 验收标准\n- [ ] 状态自动更新\n- [x] 已有的保持不变";

describe("buildTaskHandoffPrompt", () => {
  it("gives a Cloud task its description and how to report and tick its checklist", () => {
    const prompt = buildTaskHandoffPrompt({
      ref: "OFF-193",
      title: "派生对话同步任务",
      description,
      cloud: true,
      isZh: true,
    });
    expect(prompt.startsWith("请处理任务 OFF-193：派生对话同步任务\n\n任务描述：")).toBe(true);
    expect(prompt).toContain("- [ ] 状态自动更新");
    expect(prompt).toContain("offdesk run note");
    expect(prompt).toContain("offdesk cloud check OFF-193 <序号或条目文字>");
    expect(prompt).toContain("offdesk run done");
  });

  it("leaves the checklist command out when the task has no checklist", () => {
    const prompt = buildTaskHandoffPrompt({
      ref: "OFF-1",
      title: "Fix it",
      description: "Just text\n```\n- [ ] in a code block\n```",
      cloud: true,
      isZh: false,
    });
    expect(prompt).toContain("offdesk run done");
    expect(prompt).not.toContain("offdesk cloud check");
  });

  it("keeps a local todo's prompt as it was: the title and its notes", () => {
    expect(
      buildTaskHandoffPrompt({ ref: "ODK-2", title: "快捷键", description: "notes", cloud: false, isZh: true }),
    ).toBe("请处理任务 ODK-2：快捷键\n\nnotes");
    expect(
      buildTaskHandoffPrompt({ ref: "ODK-2", title: "快捷键", description: null, cloud: false, isZh: true }),
    ).toBe("请处理任务 ODK-2：快捷键");
  });

  it("caps a long description", () => {
    const prompt = buildTaskHandoffPrompt({
      ref: "OFF-2",
      title: "Long",
      description: "a".repeat(TASK_HANDOFF_DESCRIPTION_MAX_CHARS + 500),
      cloud: true,
      isZh: false,
    });
    expect(prompt).toContain("a".repeat(TASK_HANDOFF_DESCRIPTION_MAX_CHARS));
    expect(prompt).not.toContain("a".repeat(TASK_HANDOFF_DESCRIPTION_MAX_CHARS + 1));
  });
});

describe("hasChecklist", () => {
  it("sees task-list items, not ones in code fences", () => {
    expect(hasChecklist("- [ ] one")).toBe(true);
    expect(hasChecklist("  * [x] done")).toBe(true);
    expect(hasChecklist("```md\n- [ ] sample\n```")).toBe(false);
    expect(hasChecklist("[ ] not a list item")).toBe(false);
  });
});
