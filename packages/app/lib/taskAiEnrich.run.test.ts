import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hub = vi.hoisted(() => ({
  startTaskAiDraftJob: vi.fn(),
  getTaskAiDraftJob: vi.fn(),
  getHubVersion: vi.fn(),
  uploadToDirectory: vi.fn(),
}));

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    startTaskAiDraftJob: hub.startTaskAiDraftJob,
    getTaskAiDraftJob: hub.getTaskAiDraftJob,
    getHubVersion: hub.getHubVersion,
  };
});
vi.mock("./fileManager", () => ({ uploadToDirectory: hub.uploadToDirectory }));

import {
  runBackgroundTaskAiEnrich,
  useTaskAiEnrichStore,
  type TaskAiCloudWriteBackParams,
} from "./taskAiEnrich";
import { odkQueryClient } from "./queryClient";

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
    // An older Hub: no capabilities
    hub.getHubVersion.mockResolvedValue({ hub: "0.56.5", latest: null, update_available: false });
    odkQueryClient.clear();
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

describe("runBackgroundTaskAiEnrich: the Hub saves the draft to Cloud (OFF-191)", () => {
  const writeBack = (overrides: Partial<TaskAiCloudWriteBackParams> = {}) => ({
    baseVersion: 1,
    baseTags: ["p1"],
    baseStartDate: null,
    baseDueDate: "2026-12-31",
    getAccess: vi.fn(async () => ({ baseUrl: "https://app.offdesk.so", token: "tok-of-this-user" })),
    onSaved: vi.fn(async () => {}),
    ...overrides,
  });
  const polls = (...states: Array<Record<string, unknown> | null>) => {
    for (const state of states) {
      hub.getTaskAiDraftJob.mockResolvedValueOnce(
        state === null
          ? { status: "running", ok: false }
          : { status: "done", ok: true, result: draft, engine: "claude", cloud_write_back: state },
      );
    }
  };

  beforeEach(() => {
    vi.useFakeTimers();
    hub.getHubVersion.mockResolvedValue({
      hub: "0.57.0",
      latest: null,
      update_available: false,
      capabilities: ["task-ai-cloud-write-back"],
    });
    hub.startTaskAiDraftJob.mockResolvedValue({
      job_id: "job-1",
      status: "running",
      cloud_write_back: { accepted: true },
    });
    hub.getTaskAiDraftJob.mockReset();
    odkQueryClient.clear();
    useTaskAiEnrichStore.setState({ enrichingMap: {}, rewriteMap: {}, errorMap: {} });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  async function runWith(
    taskId: string,
    wb: TaskAiCloudWriteBackParams,
    onApplyEnriched = vi.fn(async (_draft: unknown, _description: string) => {}),
  ) {
    const run = runBackgroundTaskAiEnrich({
      taskId,
      originalTitle: "登录老是超时",
      originalNotes: "",
      machineId: "m1",
      locale: "zh-CN",
      onApplyEnriched,
      cloudWriteBack: wb,
    });
    await vi.advanceTimersByTimeAsync(400_000);
    await run;
    return onApplyEnriched;
  }

  it("hands the Hub this person's token and the task, and waits for the Hub's save", async () => {
    polls(null, { status: "pending", attempts: 0 }, { status: "saving", attempts: 1 }, { status: "saved", attempts: 1, version: 2 });
    const wb = writeBack();
    const onApplyEnriched = await runWith("h1", wb);
    expect(hub.startTaskAiDraftJob).toHaveBeenCalledWith(
      expect.objectContaining({
        cloud_write_back: {
          task_id: "h1",
          base_version: 1,
          base_url: "https://app.offdesk.so",
          token: "tok-of-this-user",
          base_tags: ["p1"],
          base_start_date: null,
          base_due_date: "2026-12-31",
          original_note: "登录老是超时",
          locale: "zh-CN",
        },
      }),
    );
    expect(onApplyEnriched).not.toHaveBeenCalled();
    expect(wb.onSaved).toHaveBeenCalledTimes(1);
    expect(useTaskAiEnrichStore.getState().rewriteMap.h1).toBeDefined();
    expect(useTaskAiEnrichStore.getState().errorMap.h1).toBeUndefined();
    expect(useTaskAiEnrichStore.getState().enrichingMap.h1).toBeUndefined();
  });

  it("an older Hub gets no token and the device writes the draft itself", async () => {
    hub.getHubVersion.mockResolvedValue({ hub: "0.56.5", latest: null, update_available: false });
    hub.startTaskAiDraftJob.mockResolvedValue({ job_id: "job-1", status: "running" });
    hub.getTaskAiDraftJob.mockResolvedValue({ status: "done", ok: true, result: draft });
    const wb = writeBack();
    const onApplyEnriched = await runWith("h2", wb);
    expect(wb.getAccess).not.toHaveBeenCalled();
    expect(hub.startTaskAiDraftJob.mock.calls[0][0]).not.toHaveProperty("cloud_write_back");
    expect(onApplyEnriched).toHaveBeenCalledTimes(1);
    expect(useTaskAiEnrichStore.getState().rewriteMap.h2).toBeDefined();
  });

  it("without a Cloud token to hand over, the device writes it itself", async () => {
    hub.getTaskAiDraftJob.mockResolvedValue({ status: "done", ok: true, result: draft });
    const onApplyEnriched = await runWith("h3", writeBack({ getAccess: vi.fn(async () => null) }));
    expect(hub.startTaskAiDraftJob.mock.calls[0][0]).not.toHaveProperty("cloud_write_back");
    expect(onApplyEnriched).toHaveBeenCalledTimes(1);
  });

  it("when the Hub declines (another Cloud), the device writes it itself", async () => {
    hub.startTaskAiDraftJob.mockResolvedValue({
      job_id: "job-1",
      status: "running",
      cloud_write_back: { accepted: false, reason: "other-cloud" },
    });
    hub.getTaskAiDraftJob.mockResolvedValue({ status: "done", ok: true, result: draft });
    const onApplyEnriched = await runWith("h4", writeBack());
    expect(onApplyEnriched).toHaveBeenCalledTimes(1);
  });

  it("when the Hub could not save it (expired token, Cloud refused), the device writes it itself", async () => {
    polls({ status: "failed", attempts: 1, http_status: 401, error: "Cloud answered 401" });
    const wb = writeBack();
    const onApplyEnriched = await runWith("h5", wb);
    expect(onApplyEnriched).toHaveBeenCalledTimes(1);
    expect(wb.onSaved).not.toHaveBeenCalled();
    expect(useTaskAiEnrichStore.getState().rewriteMap.h5).toBeDefined();
  });

  it("a text changed meanwhile is not written over; Retry save writes the draft from the device", async () => {
    polls({ status: "conflict", attempts: 1, http_status: 409 });
    const onApplyEnriched = await runWith("h6", writeBack());
    expect(onApplyEnriched).not.toHaveBeenCalled();
    const error = useTaskAiEnrichStore.getState().errorMap.h6;
    expect(error?.kind).toBe("save");
    expect(error?.draftTitle).toBe(draft.title);
    expect(error?.message).toContain("重试保存");
    await error!.retrySave!();
    expect(onApplyEnriched).toHaveBeenCalledTimes(1);
    expect(useTaskAiEnrichStore.getState().errorMap.h6).toBeUndefined();
  });

  it("losing the Hub while it saves falls back to the device's own write, with the same draft", async () => {
    polls({ status: "saving", attempts: 1 });
    hub.getTaskAiDraftJob.mockRejectedValue(new Error("tunnel closed"));
    const onApplyEnriched = await runWith("h7", writeBack());
    expect(onApplyEnriched).toHaveBeenCalledTimes(1);
    expect(onApplyEnriched.mock.calls[0][0]).toEqual(draft);
    expect(hub.startTaskAiDraftJob).toHaveBeenCalledTimes(1);
  });
});
