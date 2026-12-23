import { describe, expect, it } from "vitest";

import {
  buildTaskHandoffPrompt,
  handoffStartsTask,
  hasChecklist,
  TASK_HANDOFF_DESCRIPTION_MAX_CHARS,
} from "./taskHandoffPrompt";

const description = "## 验收标准\n- [ ] 状态自动更新\n- [x] 已有的保持不变";

describe("buildTaskHandoffPrompt", () => {
  it("gives a linked task its description and how to report and tick its checklist", () => {
    const prompt = buildTaskHandoffPrompt({
      ref: "OFF-193",
      title: "派生对话同步任务",
      description,
      linked: true,
      isZh: true,
    });
    expect(prompt.startsWith("请处理任务 OFF-193：派生对话同步任务\n\n任务描述：")).toBe(true);
    expect(prompt).toContain("- [ ] 状态自动更新");
    expect(prompt).toContain("offdesk run note");
    expect(prompt).toContain("offdesk run check <序号或条目文字>");
    expect(prompt).toContain("offdesk run done");
  });

  it("leaves the checklist command out when the task has no checklist", () => {
    const prompt = buildTaskHandoffPrompt({
      ref: "OFF-1",
      title: "Fix it",
      description: "Just text\n```\n- [ ] in a code block\n```",
      linked: true,
      isZh: false,
    });
    expect(prompt).toContain("offdesk run done");
    expect(prompt).not.toContain("offdesk run check");
  });

  it("keeps the old prompt when the run isn't linked to the task: the title and its notes", () => {
    expect(
      buildTaskHandoffPrompt({ ref: "ODK-2", title: "快捷键", description: "notes", linked: false, isZh: true }),
    ).toBe("请处理任务 ODK-2：快捷键\n\nnotes");
    expect(
      buildTaskHandoffPrompt({ ref: "ODK-2", title: "快捷键", description: null, linked: false, isZh: true }),
    ).toBe("请处理任务 ODK-2：快捷键");
  });

  it("puts the comment that @-mentioned the Agent before the description", () => {
    const prompt = buildTaskHandoffPrompt({
      ref: "OFF-198",
      title: "评论 @",
      description,
      comment: "@odk 看下这个\n\n顺便补测试",
      linked: true,
      isZh: true,
    });
    expect(prompt).toContain(
      "请处理任务 OFF-198：评论 @\n\n任务评论里 @ 了你：\n\n> @odk 看下这个\n>\n> 顺便补测试\n\n任务描述：",
    );
    expect(
      buildTaskHandoffPrompt({ ref: "ODK-3", title: "x", comment: "@odk go", linked: false, isZh: false }),
    ).toBe("Please work on task ODK-3: x\n\nA comment on the task mentioned you:\n\n> @odk go");
  });

  it("caps a long description", () => {
    const prompt = buildTaskHandoffPrompt({
      ref: "OFF-2",
      title: "Long",
      description: "a".repeat(TASK_HANDOFF_DESCRIPTION_MAX_CHARS + 500),
      linked: true,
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

describe("handoffStartsTask", () => {
  it("follows Cloud for its tasks and the Hub for local ones", () => {
    expect(handoffStartsTask("not-started", true)).toBe(true);
    expect(handoffStartsTask("in-review", true)).toBe(true);
    expect(handoffStartsTask("in-progress", true)).toBe(false);
    expect(handoffStartsTask("not-started", false)).toBe(true);
    expect(handoffStartsTask("in-review", false)).toBe(false);
    expect(handoffStartsTask("canceled", true)).toBe(false);
    expect(handoffStartsTask("canceled", false)).toBe(false);
  });
});
