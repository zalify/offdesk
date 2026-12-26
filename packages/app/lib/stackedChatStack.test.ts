import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import {
  MAX_STACKED_CHAT_DEPTH,
  popStackedChat,
  popStackedChatToIndex,
  pruneStackedChats,
  pushStackedChat,
  resolveAgentThreadId,
} from "./stackedChatStack";

describe("stackedChatStack", () => {
  it("pushes distinct threads up to MAX_STACKED_CHAT_DEPTH and trims oldest", () => {
    let stack: string[] = [];
    stack = pushStackedChat(stack, "t-b", "t-base");
    expect(stack).toEqual(["t-b"]);

    stack = pushStackedChat(stack, "t-c", "t-base");
    expect(stack).toEqual(["t-b", "t-c"]);

    stack = pushStackedChat(stack, "t-d", "t-base");
    expect(stack).toEqual(["t-b", "t-c", "t-d"]);
    expect(stack.length).toBe(MAX_STACKED_CHAT_DEPTH);

    stack = pushStackedChat(stack, "t-e", "t-base");
    expect(stack).toEqual(["t-c", "t-d", "t-e"]);
  });

  it("ignores base chat when empty and collapses stack when base chat is clicked", () => {
    expect(pushStackedChat([], "t-base", "t-base")).toEqual([]);
    expect(pushStackedChat(["t-b", "t-c"], "t-base", "t-base")).toEqual([]);
  });

  it("deduplicates by popping back when clicking an already-stacked layer", () => {
    expect(pushStackedChat(["t-b", "t-c", "t-d"], "t-b", "t-base")).toEqual(["t-b"]);
    expect(pushStackedChat(["t-b", "t-c"], "t-c", "t-base")).toEqual(["t-b", "t-c"]);
  });

  it("pops top layer and jumps to explicit index", () => {
    expect(popStackedChat(["t-b", "t-c"])).toEqual(["t-b"]);
    expect(popStackedChat(["t-b"])).toEqual([]);
    expect(popStackedChat([])).toEqual([]);

    expect(popStackedChatToIndex(["t-b", "t-c", "t-d"], 1)).toEqual(["t-b", "t-c"]);
    expect(popStackedChatToIndex(["t-b", "t-c"], 0)).toEqual(["t-b"]);
    expect(popStackedChatToIndex(["t-b", "t-c"], -1)).toEqual([]);
  });

  it("prunes deleted threads and base thread", () => {
    const valid = new Set(["t-base", "t-b", "t-d"]);
    expect(pruneStackedChats(["t-base", "t-b", "t-gone", "t-d"], valid, "t-base")).toEqual([
      "t-b",
      "t-d",
    ]);
  });

  it("resolves primary thread from terminalId or fallback sessionIds", () => {
    const threads = [
      { id: "t-1" },
      { id: "t-2" },
    ] as LocalAgentTaskRecord[];
    expect(resolveAgentThreadId({ terminalId: "t-2" }, threads)).toBe("t-2");
    expect(
      resolveAgentThreadId({ terminalId: "t-missing", sessionIds: ["t-1"] }, threads),
    ).toBe("t-1");
    expect(resolveAgentThreadId({ terminalId: "t-missing" }, threads)).toBeNull();
  });
});
