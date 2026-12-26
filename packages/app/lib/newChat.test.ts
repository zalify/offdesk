import { describe, expect, it } from "vitest";
import { errorDetail } from "./api";
import { folderName, lastNewChatTool, newChatFolders, newChatTitle, newChatTools } from "./newChat";

const chat = (id: string, createdAt: number, extra = {}) => ({
  id,
  createdAt,
  agentKind: "claude",
  machineId: "m1",
  cwd: `/work/${id}`,
  ...extra,
});

describe("new chat suggestions", () => {
  it("offers the tools of the computer, and all of them until it answers", () => {
    expect(newChatTools([{ agent: "codex" }, { agent: "other" }] as never).map((t) => t.id)).toEqual([
      "codex",
    ]);
    expect(newChatTools(undefined)).toHaveLength(3);
    expect(newChatTools([])).toHaveLength(3);
  });

  it("goes on with the tool of the last chat that had no Agent", () => {
    const chats = [
      chat("a", 1, { agentKind: "claude" }),
      chat("b", 3, { agentKind: "terminal" }),
      chat("c", 2, { agentKind: "codex" }),
      chat("agent", 4, { agentKind: "antigravity" }),
    ];
    expect(lastNewChatTool(chats, new Set(["agent"]))).toBe("codex");
    expect(lastNewChatTool([], new Set())).toBeNull();
  });

  it("lists that computer's folders once, the last used first", () => {
    const chats = [
      chat("a", 1),
      chat("b", 5, { cwd: "/work/shop/" }),
      chat("c", 4, { cwd: "/work/shop" }),
      chat("d", 9, { machineId: "m2" }),
      chat("e", 8, { cwd: "" }),
    ];
    expect(newChatFolders(chats, "m1")).toEqual(["/work/shop", "/work/a"]);
    expect(newChatFolders(chats, "m1", 1)).toEqual(["/work/shop"]);
  });

  it("names folders and chats", () => {
    expect(folderName("/Users/sam/shop", true)).toBe("shop");
    expect(folderName("~", true)).toBe("主目录");
    expect(folderName("/", false)).toBe("Home");
    expect(newChatTitle("把首页导航改成四个入口")).toBe("把首页导航改成四个入口");
    expect(newChatTitle("好")).toBe("好");
    expect(newChatTitle("  ")).toBeUndefined();
  });
});

describe("errorDetail", () => {
  it("keeps only the Hub's words", () => {
    expect(errorDetail(new Error('503: {"error":"machine offline"}'))).toBe("machine offline");
    expect(errorDetail(new Error("404: not found"))).toBe("not found");
    expect(errorDetail(new Error("Failed to fetch"))).toBe("Failed to fetch");
  });
});
