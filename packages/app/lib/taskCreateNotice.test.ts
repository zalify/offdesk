import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTaskWithNotice } from "./taskCreateNotice";
import { subscribeWorkspaceMessages, type WorkspaceMessage } from "./workspaceToast";

describe("createTaskWithNotice", () => {
  let messages: WorkspaceMessage[] = [];
  let unsubscribe = () => {};
  beforeEach(() => {
    messages = [];
    unsubscribe = subscribeWorkspaceMessages((m) => messages.push(m));
  });
  afterEach(() => unsubscribe());

  it("says at once that the task is being created, then links to it without opening it", async () => {
    const onView = vi.fn();
    let finish = (_: { ref: string }) => {};
    const done = createTaskWithNotice({
      title: "Write the release notes",
      isZh: true,
      create: () => new Promise<{ ref: string }>((resolve) => (finish = resolve)),
      onView,
    });
    expect(messages).toMatchObject([{ text: "正在创建任务…", progress: true, timeoutMs: 0 }]);
    finish({ ref: "OFF-9" });
    await done;
    expect(messages[1]).toMatchObject({
      key: messages[0].key,
      tone: "info",
      text: "已创建 OFF-9：Write the release notes",
      action: { label: "查看任务" },
    });
    expect(onView).not.toHaveBeenCalled();
    messages[1].action?.run();
    expect(onView).toHaveBeenCalledWith({ ref: "OFF-9" });
  });

  it("tells why it failed, offers the caller's action, and rethrows", async () => {
    const reopen = { label: "Reopen", run: vi.fn() };
    await expect(
      createTaskWithNotice({
        title: "x".repeat(60),
        isZh: false,
        create: () => Promise.reject(new Error('500: {"error":"Database busy"}')),
        onView: vi.fn(),
        failureAction: reopen,
      }),
    ).rejects.toThrow();
    expect(messages[1]).toMatchObject({
      tone: "error",
      text: `Couldn't create "${"x".repeat(40)}…": Database busy`,
      action: reopen,
    });
  });
});
