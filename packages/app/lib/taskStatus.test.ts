import { describe, expect, it } from "vitest";
import {
  describeTaskStatusError,
  isTaskEnded,
  SETTABLE_TASK_STATUSES,
  TASK_STATUSES,
  taskStatusLabel,
} from "./taskStatus";

describe("taskStatus", () => {
  it("a canceled task has ended, like a done one", () => {
    expect(TASK_STATUSES.filter(isTaskEnded)).toEqual(["done", "canceled"]);
    expect(isTaskEnded("open")).toBe(false);
  });

  it("lists canceled last and keeps it out of the statuses set in one tap", () => {
    expect(TASK_STATUSES.at(-1)).toBe("canceled");
    expect(SETTABLE_TASK_STATUSES).not.toContain("canceled");
  });

  it("names it in both languages", () => {
    expect([taskStatusLabel("canceled", true), taskStatusLabel("canceled", false)]).toEqual([
      "已取消",
      "Canceled",
    ]);
  });

  it("says to update a Hub or Cloud that doesn't know the status", () => {
    const hub = new Error(
      `400: {"error":"invalid status 'canceled' (expected open, not-started, in-progress, in-review, or done)"}`,
    );
    expect(describeTaskStatusError(hub, false, "hub")).toMatch(/Update the Hub/);
    expect(describeTaskStatusError(hub, true, "hub")).toMatch(/更新 Hub/);
    const cloud = new Error('Invalid status "canceled". Use one of: not-started, in-progress, in-review, done');
    expect(describeTaskStatusError(cloud, false, "cloud")).toMatch(/too old/);
  });

  it("passes other errors on, without the Hub's JSON around them", () => {
    expect(describeTaskStatusError(new Error('404: {"error":"todo not found"}'), false, "hub")).toBe(
      "todo not found",
    );
    expect(describeTaskStatusError(new Error("Failed to fetch"), true, "cloud")).toBe("Failed to fetch");
  });
});
