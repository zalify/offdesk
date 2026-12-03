import { describe, expect, it } from "vitest";
import { buildPromptQueuePath, moveQueueItem } from "./promptQueueApi";

describe("promptQueueApi", () => {
  it("builds encoded queue paths for all endpoints", () => {
    expect(buildPromptQueuePath("term/1")).toBe("/api/terminals/term%2F1/queue");
    expect(buildPromptQueuePath("t1", "steer")).toBe("/api/terminals/t1/queue/steer");
    expect(buildPromptQueuePath("t1", "item-1/jump")).toBe(
      "/api/terminals/t1/queue/item-1/jump",
    );
  });

  it("moves queue items up and down within bounds", () => {
    const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(moveQueueItem(items, "b", "up")).toEqual(["b", "a", "c"]);
    expect(moveQueueItem(items, "b", "down")).toEqual(["a", "c", "b"]);
    expect(moveQueueItem(items, "a", "up")).toEqual(["a", "b", "c"]);
    expect(moveQueueItem(items, "c", "down")).toEqual(["a", "b", "c"]);
    expect(moveQueueItem(items, "missing", "up")).toEqual(["a", "b", "c"]);
  });
});
