import { describe, expect, it } from "vitest";
import type { AgentRunInfo, LocalAgentTaskRecord } from "@offdesk/shared";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";
import { isFromPerson, resolveChatSender, type ChatSenders } from "./chatSenders";

const thread = (id: string, title: string) => ({ id, title }) as LocalAgentTaskRecord;
const dev = { id: "bot-dev", name: "开发", handle: "dev", terminalId: "t-dev" } as PrecisionAgentMember;
const senders: ChatSenders = {
  threadId: "t-worker",
  agentId: null,
  parentId: "t-main",
  threads: [thread("t-main", "首页改版"), thread("t-dev", "接口"), thread("t-worker", "切图")],
  runs: [
    { id: "5767d2c0-9e82-4a82", terminal_id: "t-dev" },
    { id: "aaaaaaaa-9e82-4a82", terminal_id: "t-main", label: "planner" },
  ] as AgentRunInfo[],
  agents: [dev],
  agentOf: (t) => (t.id === "t-dev" ? dev : null),
  titleOf: (t) => t.title,
  onOpen: () => {},
};

describe("resolveChatSender", () => {
  it("names the chat that started this one, whatever the CLI calls it", () => {
    for (const from of ["orchestrator", "root", "parent"]) {
      expect(resolveChatSender(from, senders, true)).toMatchObject({ name: "首页改版", thread: { id: "t-main" } });
    }
    expect(resolveChatSender("orchestrator", { ...senders, parentId: null }, true).name).toBe("主对话");
  });

  it("finds a run by its short id or its name, and its Agent", () => {
    expect(resolveChatSender("5767d2c0", senders, true)).toMatchObject({ name: "开发", agent: dev });
    expect(resolveChatSender("planner", senders, true).name).toBe("首页改版");
    // Another chat of this chat's own Agent: its name would say nothing
    expect(resolveChatSender("5767d2c0", { ...senders, agentId: "bot-dev" }, true).name).toBe("接口");
    // Gone from the Hub: never a bare id
    expect(resolveChatSender("deadbeef", senders, true).name).toBe("另一个智能体");
    expect(resolveChatSender("deadbeef", null, false).name).toBe("Another agent");
  });

  it("finds an Agent by its handle and resolves its live thread", () => {
    expect(resolveChatSender("@dev", senders, true)).toMatchObject({
      name: "开发",
      agent: dev,
      thread: { id: "t-dev" },
    });
    expect(resolveChatSender("@gone", senders, true)).toMatchObject({
      name: "gone",
      agent: null,
      thread: null,
    });
  });

  it("knows the person", () => {
    expect(["human", "用户"].every(isFromPerson)).toBe(true);
    expect(isFromPerson("@dev")).toBe(false);
  });
});
