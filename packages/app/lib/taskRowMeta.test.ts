import { describe, expect, it } from "vitest";
import { taskRowMeta, waitsForMyReview } from "./taskRowMeta";

describe("taskRowMeta", () => {
  const agent = { name: "Dev", isAgent: true };
  const teammate = { name: "Sam" };
  const me = { name: "Alex", isMe: true };

  it("says whose move it is", () => {
    expect(taskRowMeta("in-review", agent, true)).toBe("等你审核");
    expect(taskRowMeta("in-review", me, true)).toBe("等你审核");
    expect(taskRowMeta("in-review", null, false)).toBe("Waiting for your review");
    expect(taskRowMeta("in-review", teammate, true)).toBe("Sam · 待审核");
    expect(taskRowMeta("in-progress", agent, true)).toBe("Dev 在做");
    expect(taskRowMeta("in-progress", me, true)).toBe("进行中");
  });

  it("only names who has a task that hasn't started or has ended", () => {
    expect(taskRowMeta("not-started", teammate, true)).toBe("Sam");
    expect(taskRowMeta("not-started", me, true)).toBe("");
    expect(taskRowMeta("done", agent, true)).toBe("Dev");
    expect(taskRowMeta("not-started", null, true)).toBe("");
  });

  it("waits for me when an agent did it, not when a teammate has it", () => {
    expect(waitsForMyReview("in-review", { name: "Dev", isAgent: true })).toBe(true);
    expect(waitsForMyReview("in-review", null)).toBe(true);
    expect(waitsForMyReview("in-review", { name: "Sam" })).toBe(false);
    expect(waitsForMyReview("in-progress", { name: "Dev", isAgent: true })).toBe(false);
  });
});
