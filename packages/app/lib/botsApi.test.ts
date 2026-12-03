import { describe, expect, it } from "vitest";
import {
  countNeedsYouItems,
  filterBotItems,
  formatBotHandle,
  sortBotItems,
  type BotItemInfo,
} from "./botsApi";

function makeItem(overrides: Partial<BotItemInfo>): BotItemInfo {
  return {
    id: "i1",
    user_id: "u1",
    space_id: null,
    bot_session_id: "s1",
    kind: "task",
    title: "Default",
    body: "",
    status: "open",
    metadata_json: "{}",
    draft_id: null,
    todo_id: null,
    created_at: 100,
    updated_at: 100,
    ...overrides,
  };
}

describe("botsApi helpers", () => {
  it("counts and sorts needs_you items ahead of other statuses", () => {
    const items: BotItemInfo[] = [
      makeItem({ id: "done-1", status: "done", updated_at: 500 }),
      makeItem({ id: "open-1", status: "open", updated_at: 300 }),
      makeItem({ id: "needs-1", status: "needs_you", updated_at: 200 }),
      makeItem({ id: "working-1", status: "working", updated_at: 400 }),
      makeItem({ id: "needs-2", status: "needs_you", updated_at: 600 }),
    ];

    expect(countNeedsYouItems(items)).toBe(2);
    const sorted = sortBotItems(items);
    expect(sorted.map((i) => i.id)).toEqual([
      "needs-2",
      "needs-1",
      "working-1",
      "open-1",
      "done-1",
    ]);
  });

  it("filters items by status", () => {
    const items: BotItemInfo[] = [
      makeItem({ id: "a", status: "open" }),
      makeItem({ id: "b", status: "needs_you" }),
      makeItem({ id: "c", status: "done" }),
    ];
    expect(filterBotItems(items, "needs_you").map((i) => i.id)).toEqual(["b"]);
    expect(filterBotItems(items, "all")).toHaveLength(3);
  });

  it("formats bot handles with fallback to slugified title", () => {
    expect(formatBotHandle("Atlas_01", "Ignored")).toBe("@atlas_01");
    expect(formatBotHandle("@Backend", "Ignored")).toBe("@backend");
    expect(formatBotHandle(null, "Release Manager!")).toBe("@release-manager");
    expect(formatBotHandle("", "")).toBe("@bot");
  });
});
