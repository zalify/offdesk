import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import {
  previewFromSessionView,
  splitThreadFeed,
  threadsToPreview,
} from "./agentThreadFeed";

function rec(id: string, updatedAt: number, status: LocalAgentTaskRecord["status"] = "in-progress"): LocalAgentTaskRecord {
  return {
    id,
    ref: `ODK-${updatedAt}`,
    title: id,
    cwd: "/w",
    machineId: "m",
    agentKind: "claude",
    status,
    createdAt: 0,
    updatedAt,
  };
}

describe("splitThreadFeed", () => {
  it("lists open threads oldest-first so the newest sits by the composer, and folds finished ones", () => {
    const feed = splitThreadFeed([rec("b", 30), rec("a", 10), rec("done", 20, "done"), rec("canceled", 25, "canceled"), rec("c", 40)]);
    expect(feed.open.map((t) => t.id)).toEqual(["a", "b", "c"]);
    expect(feed.finished.map((t) => t.id)).toEqual(["done", "canceled"]);
  });

  it("previews the newest open threads first, capped", () => {
    const feed = splitThreadFeed([rec("a", 10), rec("b", 20), rec("c", 30)]);
    expect(threadsToPreview(feed, 2).map((t) => t.id)).toEqual(["c", "b"]);
  });
});

describe("previewFromSessionView", () => {
  it("shows the agent's latest reply on one paragraph", () => {
    const preview = previewFromSessionView({
      activity: "idle",
      messages: [
        { id: "1", role: "user", text: "改一下标题" },
        { id: "2", role: "agent", text: "好的，\n\n**两版**标题：\n- A\n- B" },
        { id: "3", role: "tool", text: "Bash", tool_name: "Bash" },
      ],
    });
    expect(preview?.reply).toBe("好的， 两版标题： - A - B");
    expect(preview?.doing).toBeNull();
    expect(preview?.question).toBeNull();
  });

  it("says what the agent runs while it works", () => {
    const preview = previewFromSessionView({
      activity: "tooling",
      messages: [
        { id: "1", role: "agent", text: "我先查一下" },
        { id: "2", role: "tool", text: "which ffmpeg", tool_name: "run_command: which ffmpeg" },
      ],
    });
    expect(preview?.doing).toBe("run_command: which ffmpeg");
  });

  it("carries the open question while the agent waits on the user", () => {
    const preview = previewFromSessionView({
      activity: "waiting_user",
      messages: [
        {
          id: "1",
          role: "tool",
          text: "AskUserQuestion",
          questions: [{ question: "选哪版标题？", options: [{ label: "A" }, { label: "B" }] }],
        },
      ],
    });
    expect(preview?.question).toBe("选哪版标题？");
  });

  it("has nothing to show without a session view (older Hub, offline machine)", () => {
    expect(previewFromSessionView(null)).toBeNull();
  });
});
