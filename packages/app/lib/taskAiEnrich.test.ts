import { describe, expect, it } from "vitest";
import {
  composeTaskAiDraftDescription,
  mergeTaskAiDraftFields,
  deriveFallbackTitleFromNotes,
  isPlaceholderAiTitle,
  isRetryableWriteError,
  writeWithRetry,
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

  it("names a task after its file when only a video or a file is attached", () => {
    const plan = resolveNewTaskDraftPlan({
      parsedTitle: "",
      rawNotes: "",
      imageCount: 0,
      firstFileName: "launch-demo.mp4",
      aiEnrich: false,
      aiEnrichTouched: false,
      isZh: true,
    });
    expect(plan.canSubmit).toBe(true);
    expect(plan.effectiveAiEnrich).toBe(false);
    expect(plan.resolvedTitle).toBe("launch-demo.mp4");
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

describe("isRetryableWriteError", () => {
  it("retries requests that never got an answer or met a brief server outage", () => {
    expect(
      isRetryableWriteError(
        Object.assign(new Error("Cloud request failed (…): Request timed out after 20s"), {
          isNetworkError: true,
          status: 0,
        }),
      ),
    ).toBe(true);
    expect(isRetryableWriteError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isRetryableWriteError(Object.assign(new Error("Bad gateway"), { status: 502 }))).toBe(true);
    expect(isRetryableWriteError(Object.assign(new Error("Slow down"), { status: 429 }))).toBe(true);
  });

  it("does not retry a refusal", () => {
    expect(isRetryableWriteError(Object.assign(new Error("Task not found"), { status: 404 }))).toBe(false);
    expect(isRetryableWriteError(Object.assign(new Error("Conflict"), { status: 409 }))).toBe(false);
    expect(isRetryableWriteError(Object.assign(new Error("Forbidden"), { status: 403 }))).toBe(false);
    expect(isRetryableWriteError(null)).toBe(false);
  });
});

describe("writeWithRetry", () => {
  const timeout = () =>
    Object.assign(new Error("Request timed out after 20s"), { isNetworkError: true });

  it("keeps sending the write through timeouts until it lands", async () => {
    let calls = 0;
    const waits: number[] = [];
    await writeWithRetry(
      async () => {
        calls += 1;
        if (calls < 3) throw timeout();
      },
      { delaysMs: [10, 20, 30], sleep: async (ms) => void waits.push(ms) },
    );
    expect(calls).toBe(3);
    expect(waits).toEqual([10, 20]);
  });

  it("gives up after the last delay with the last error", async () => {
    let calls = 0;
    await expect(
      writeWithRetry(
        async () => {
          calls += 1;
          throw timeout();
        },
        { delaysMs: [1, 1], sleep: async () => {} },
      ),
    ).rejects.toThrow("timed out");
    expect(calls).toBe(3);
  });

  it("stops at once on an error that won't go away", async () => {
    let calls = 0;
    await expect(
      writeWithRetry(
        async () => {
          calls += 1;
          throw Object.assign(new Error("Task not found"), { status: 404 });
        },
        { delaysMs: [1, 1], sleep: async () => {} },
      ),
    ).rejects.toThrow("Task not found");
    expect(calls).toBe(1);
  });
});

// The Hub writes the same text and fields (crates/hub/src/task_ai_writeback.rs,
// `the_patch_matches_what_the_app_writes`): the same fixture, the same answer.
describe("the AI draft's description and fields match the Hub's", () => {
  const draft = {
    title: "Fix the login timeout",
    description: "Users are logged out after 5 minutes.",
    tags: ["bug", "auth"],
    start_date: null,
    due_date: "2026-12-24",
    recurrence: "  ",
    related_files: ["src/auth.ts"],
  };

  it("composes the description like the Hub", () => {
    expect(composeTaskAiDraftDescription(draft, "login\nkeeps timing out", "zh-CN")).toBe(
      "Users are logged out after 5 minutes.\n\n### 涉及文件\n- `src/auth.ts`\n\n---\n> **原始输入**：login keeps timing out",
    );
    expect(
      composeTaskAiDraftDescription(
        { ...draft, description: "See src/auth.ts. login\nkeeps timing out" },
        "nothing in common",
        "en",
      ),
    ).toBe("See src/auth.ts. login\nkeeps timing out\n\n---\n> **Original note**：nothing in common");
  });

  it("merges tags and dates like the Hub", () => {
    expect(mergeTaskAiDraftFields(draft, { tags: ["auth", "p1"], startDate: null, dueDate: null })).toEqual({
      tags: ["auth", "p1", "bug"],
      startDate: null,
      dueDate: "2026-12-24",
      recurrence: null,
    });
    expect(
      mergeTaskAiDraftFields(
        { ...draft, start_date: "2026-12-22", recurrence: "FREQ=WEEKLY" },
        { dueDate: "2026-12-31" },
      ),
    ).toEqual({ tags: ["bug", "auth"], startDate: "2026-12-22", dueDate: "2026-12-31", recurrence: "FREQ=WEEKLY" });
  });
});
