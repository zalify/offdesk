import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hub = vi.hoisted(() => ({
  startTaskAiDraftJob: vi.fn(),
  getTaskAiDraftJob: vi.fn(),
  uploadToDirectory: vi.fn(),
}));

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    startTaskAiDraftJob: hub.startTaskAiDraftJob,
    getTaskAiDraftJob: hub.getTaskAiDraftJob,
  };
});
vi.mock("./fileManager", () => ({ uploadToDirectory: hub.uploadToDirectory }));

import {
  runBackgroundTaskAiEnrich,
  useTaskAiEnrichStore,
} from "./taskAiEnrich";

const draft = {
  title: "对话里给读写 Offdesk 任务和文档的操作显示资源卡片",
  description: "### 背景\n…",
  tags: ["ui"],
};

function cloudTimeout() {
  return Object.assign(
    new Error("Cloud request failed (https://app.offdesk.so/api/tasks): Request timed out after 20s"),
    { isNetworkError: true, status: 0 },
  );
}

describe("runBackgroundTaskAiEnrich (OFF-191)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    hub.startTaskAiDraftJob.mockResolvedValue({ job_id: "job-1", status: "running" });
    hub.getTaskAiDraftJob.mockResolvedValue({ status: "done", ok: true, result: draft, engine: "claude" });
    hub.uploadToDirectory.mockResolvedValue({ path: "/tmp/shot.jpg" });
    useTaskAiEnrichStore.setState({ enrichingMap: {}, rewriteMap: {}, errorMap: {} });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  const shot = () => new File([new Uint8Array([1, 2, 3])], "shot.jpg", { type: "image/jpeg" });

  it("starts the analysis without waiting for the Cloud attachment upload", async () => {
    // A Cloud upload that never answers (the phone's link to Cloud stalled)
    const onUploadTaskAttachment = vi.fn(() => new Promise<void>(() => {}));
    const onApplyEnriched = vi.fn(async () => {});
    const run = runBackgroundTaskAiEnrich({
      taskId: "t1",
      originalTitle: "✨ 正在分析截图…",
      originalNotes: "",
      attachments: [shot()],
      machineId: "m1",
      locale: "zh-CN",
      onUploadTaskAttachment,
      onApplyEnriched,
    });
    await vi.advanceTimersByTimeAsync(1_000);
    await run;
    expect(onUploadTaskAttachment).toHaveBeenCalledTimes(1);
    expect(hub.startTaskAiDraftJob).toHaveBeenCalledWith(
      expect.objectContaining({ image_paths: ["/tmp/shot.jpg"] }),
    );
    expect(onApplyEnriched).toHaveBeenCalledTimes(1);
    expect(useTaskAiEnrichStore.getState().rewriteMap.t1).toBeDefined();
  });

  it("retries the write-back through Cloud timeouts instead of failing the analysis", async () => {
    let writes = 0;
    const onApplyEnriched = vi.fn(async (_draft: unknown, _description: string) => {
      writes += 1;
      if (writes < 3) throw cloudTimeout();
    });
    const run = runBackgroundTaskAiEnrich({
      taskId: "t2",
      originalTitle: "✨ 正在分析截图…",
      originalNotes: "",
      machineId: "m1",
      locale: "zh-CN",
      onApplyEnriched,
    });
    await vi.advanceTimersByTimeAsync(60_000);
    await run;
    expect(writes).toBe(3);
    // The model ran once: retries re-send the same draft
    expect(hub.startTaskAiDraftJob).toHaveBeenCalledTimes(1);
    expect(onApplyEnriched.mock.calls.every(([d]) => d === onApplyEnriched.mock.calls[0][0])).toBe(true);
    expect(useTaskAiEnrichStore.getState().errorMap.t2).toBeUndefined();
    expect(useTaskAiEnrichStore.getState().rewriteMap.t2).toBeDefined();
  });

  it("keeps the draft when Cloud stays out of reach, and Retry save sends it without running the AI again", async () => {
    let reachable = false;
    const onApplyEnriched = vi.fn(async () => {
      if (!reachable) throw cloudTimeout();
    });
    const run = runBackgroundTaskAiEnrich({
      taskId: "t3",
      originalTitle: "✨ 正在分析截图…",
      originalNotes: "",
      machineId: "m1",
      locale: "zh-CN",
      onApplyEnriched,
    });
    await vi.advanceTimersByTimeAsync(120_000);
    await run;
    const error = useTaskAiEnrichStore.getState().errorMap.t3;
    expect(error?.kind).toBe("save");
    expect(error?.draftTitle).toBe(draft.title);
    expect(error?.message).toContain("timed out");
    expect(useTaskAiEnrichStore.getState().enrichingMap.t3).toBeUndefined();

    reachable = true;
    await error!.retrySave!();
    expect(hub.startTaskAiDraftJob).toHaveBeenCalledTimes(1);
    expect(useTaskAiEnrichStore.getState().errorMap.t3).toBeUndefined();
    expect(useTaskAiEnrichStore.getState().rewriteMap.t3).toBeDefined();
  });
});
