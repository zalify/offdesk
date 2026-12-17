import { describe, expect, it } from "vitest";
import {
  deriveFallbackTitleFromNotes,
  isPlaceholderAiTitle,
  resolveNewTaskDraftPlan,
  resolveTaskAiTargetMachineId,
} from "./taskAiEnrich";

describe("resolveNewTaskDraftPlan", () => {
  it("allows text-only AI task creation from notes alone without requiring a screenshot", () => {
    const planZh = resolveNewTaskDraftPlan({
      parsedTitle: "",
      rawNotes: "每天早上 9 点检查一次昨日 GMV 报表并同步到群里",
      imageCount: 0,
      aiEnrich: true,
      aiEnrichTouched: true,
      isZh: true,
    });
    expect(planZh.canSubmit).toBe(true);
    expect(planZh.effectiveAiEnrich).toBe(true);
    expect(planZh.resolvedTitle).toBe("✨ AI 正在整理任务…");
    expect(isPlaceholderAiTitle(planZh.resolvedTitle)).toBe(true);

    const planEn = resolveNewTaskDraftPlan({
      parsedTitle: "",
      rawNotes: "Check daily GMV report every morning at 9am",
      imageCount: 0,
      aiEnrich: true,
      aiEnrichTouched: true,
      isZh: false,
    });
    expect(planEn.canSubmit).toBe(true);
    expect(planEn.effectiveAiEnrich).toBe(true);
    expect(planEn.resolvedTitle).toBe("✨ Drafting task with AI…");
    expect(isPlaceholderAiTitle(planEn.resolvedTitle)).toBe(true);
  });

  it("auto-enables AI enrich when title is blank and user typed notes without touching toggle", () => {
    const plan = resolveNewTaskDraftPlan({
      parsedTitle: "",
      rawNotes: "修复安卓登录后回调无法跳回 App 的问题",
      imageCount: 0,
      aiEnrich: false,
      aiEnrichTouched: false,
      isZh: true,
    });
    expect(plan.canSubmit).toBe(true);
    expect(plan.effectiveAiEnrich).toBe(true);
    expect(plan.resolvedTitle).toBe("✨ AI 正在整理任务…");
  });

  it("respects explicit AI opt-out for notes-only creation and derives a clean fallback title", () => {
    const plan = resolveNewTaskDraftPlan({
      parsedTitle: "",
      rawNotes: "- 梳理 ODK 移动端菜单\n- 去掉多余的删除入口",
      imageCount: 0,
      aiEnrich: false,
      aiEnrichTouched: true,
      isZh: true,
    });
    expect(plan.canSubmit).toBe(true);
    expect(plan.effectiveAiEnrich).toBe(false);
    expect(plan.resolvedTitle).toBe("梳理 ODK 移动端菜单");
    expect(isPlaceholderAiTitle(plan.resolvedTitle)).toBe(false);
  });

  it("supports title-only AI creation without screenshots or notes", () => {
    const plan = resolveNewTaskDraftPlan({
      parsedTitle: "每天 10 点巡检线上错误日志",
      rawNotes: "",
      imageCount: 0,
      aiEnrich: true,
      aiEnrichTouched: true,
      isZh: true,
    });
    expect(plan.canSubmit).toBe(true);
    expect(plan.effectiveAiEnrich).toBe(true);
    expect(plan.resolvedTitle).toBe("每天 10 点巡检线上错误日志");
  });

  it("uses screenshot placeholder when creating from screenshots with blank title", () => {
    const plan = resolveNewTaskDraftPlan({
      parsedTitle: "",
      rawNotes: "",
      imageCount: 1,
      aiEnrich: false,
      aiEnrichTouched: false,
      isZh: true,
    });
    expect(plan.canSubmit).toBe(true);
    expect(plan.effectiveAiEnrich).toBe(true);
    expect(plan.resolvedTitle).toBe("✨ 正在分析截图…");
    expect(isPlaceholderAiTitle(plan.resolvedTitle)).toBe(true);
  });

  it("blocks submit when title, notes, and screenshots are all empty", () => {
    const plan = resolveNewTaskDraftPlan({
      parsedTitle: "   ",
      rawNotes: "\n  ",
      imageCount: 0,
      aiEnrich: true,
      aiEnrichTouched: true,
      isZh: true,
    });
    expect(plan.canSubmit).toBe(false);
  });

  it("truncates long notes cleanly in deriveFallbackTitleFromNotes", () => {
    const longLine = "a".repeat(80);
    const derived = deriveFallbackTitleFromNotes(longLine);
    expect(derived.length).toBe(60);
    expect(derived.endsWith("…")).toBe(true);
  });
});

describe("resolveTaskAiTargetMachineId", () => {
  it("prefers the configured PM bot's online machine over primaryMachine", () => {
    const target = resolveTaskAiTargetMachineId({
      pmBotMachineId: "macbook-f64",
      primaryMachine: { id: "other-5e6", online: true },
      machines: [
        { id: "other-5e6", online: true },
        { id: "macbook-f64", online: true },
      ],
    });
    expect(target).toBe("macbook-f64");
  });

  it("falls back to primaryMachine when the PM bot's machine is offline", () => {
    const target = resolveTaskAiTargetMachineId({
      pmBotMachineId: "macbook-f64",
      primaryMachine: { id: "other-5e6", online: true },
      machines: [
        { id: "other-5e6", online: true },
        { id: "macbook-f64", online: false },
      ],
    });
    expect(target).toBe("other-5e6");
  });
});
