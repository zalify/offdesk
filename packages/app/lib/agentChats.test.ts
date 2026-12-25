import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { orderAgentChats, shortAgentChats } from "./agentChats";

const tab = (terminalId: string, isPrimary = false) => ({
  terminalId,
  label: terminalId,
  isPrimary,
  tone: null,
});
const threads = [
  ["main", 1],
  ["old", 2],
  ["mid", 3],
  ["new", 4],
].map(([id, updatedAt]) => ({ id, updatedAt }) as LocalAgentTaskRecord);
const tabs = [tab("old"), tab("main", true), tab("mid"), tab("new")];
const ids = (list: { terminalId: string }[]) => list.map((t) => t.terminalId);

describe("an agent's chats in the title menu", () => {
  it("puts the main one first, then the latest, without the ones listed elsewhere", () => {
    expect(ids(orderAgentChats(tabs, threads))).toEqual(["main", "new", "mid", "old"]);
    expect(ids(orderAgentChats(tabs, threads, new Set(["new"])))).toEqual(["main", "mid", "old"]);
  });

  it("always keeps the open one in the short list", () => {
    const chats = orderAgentChats(tabs, threads);
    expect(ids(shortAgentChats(chats, "new", 2))).toEqual(["main", "new"]);
    expect(ids(shortAgentChats(chats, "old", 2))).toEqual(["main", "old"]);
    expect(ids(shortAgentChats(chats, "old", 9))).toEqual(["main", "new", "mid", "old"]);
  });
});
