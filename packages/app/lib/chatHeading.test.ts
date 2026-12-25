import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { chatHeading } from "./chatHeading";

const thread = (title: string, more: Partial<LocalAgentTaskRecord> = {}): LocalAgentTaskRecord => ({
  id: "t1",
  ref: "ODK-1",
  title,
  cwd: "/Users/dev/acme",
  machineId: "m1",
  agentKind: "claude",
  status: "in-progress",
  createdAt: 1,
  updatedAt: 1,
  ...more,
});
const agent = { name: "Acme Dev", role: "Frontend" };

describe("chatHeading", () => {
  it("names the chat, then the agent and its role", () => {
    expect(chatHeading({ thread: thread("Fix the cart"), agent, isZh: false })).toEqual({
      title: "Fix the cart",
      agentName: "Acme Dev",
      detail: "Frontend",
    });
  });

  it("says the agent's name once", () => {
    for (const title of ["Acme Dev", "agy --conversation 4 ~/p/acme", ""]) {
      const heading = chatHeading({ thread: thread(title), agent, displayRef: "ACM-1", isZh: true });
      expect(heading).toEqual({ title: "Acme Dev", agentName: null, detail: "Frontend" });
    }
  });

  it("puts what it is doing now, and how far the plan is, before the role", () => {
    const live = { state: "working" as const, summary: "正在执行 pnpm test" };
    const steps = [{ status: "completed" }, { status: "in_progress" }, { status: "pending" }];
    const base = { thread: thread("购物车"), agent, live, isZh: true };
    expect(chatHeading(base).detail).toBe("正在运行命令");
    expect(chatHeading({ ...base, steps }).detail).toBe("1/3 · 正在运行命令");
    expect(chatHeading({ ...base, steps: [{ status: "completed" }] }).detail).toBe("正在运行命令");
  });

  it("with no agent, says what runs there and in which folder", () => {
    expect(chatHeading({ thread: thread("Fix the cart"), agent: null, isZh: false }).detail).toBe(
      "Claude Code · acme",
    );
    expect(chatHeading({ thread: thread(""), agent: null, isZh: true }).title).toBe("新对话");
  });

  it("adds the task's ref unless the title starts with it", () => {
    const title = (t: string) =>
      chatHeading({ thread: thread(t), agent, displayRef: "ACM-12", isZh: false }).title;
    expect(title("Fix the cart")).toBe("ACM-12 Fix the cart");
    expect(title("ACM-12 Fix the cart")).toBe("ACM-12 Fix the cart");
  });
});
