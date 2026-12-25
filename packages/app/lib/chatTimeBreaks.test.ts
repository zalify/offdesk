import { describe, expect, it } from "vitest";
import { chatTimeBreaks } from "./chatTimeBreaks";

const t = (h: number, m: number, d = 20) => new Date(2026, 11, d, h, m).getTime();

describe("chatTimeBreaks", () => {
  it("marks the first message and those after a pause", () => {
    const rows = [
      { id: "a", atMs: t(9, 0) },
      { id: "b", atMs: t(9, 5) },
      { id: "c", atMs: t(9, 14) },
      { id: "d", atMs: t(9, 24) },
    ];
    expect([...chatTimeBreaks(rows).keys()]).toEqual(["a", "d"]);
    // More messages leave the earlier lines alone
    expect([...chatTimeBreaks([...rows, { id: "e", atMs: t(11, 0) }]).keys()]).toEqual(["a", "d", "e"]);
  });

  it("marks a new day even without a pause, and skips messages without a time", () => {
    const rows = [
      { id: "a", atMs: t(23, 58) },
      { id: "b" },
      { id: "c", atMs: t(0, 1, 21) },
    ];
    expect([...chatTimeBreaks(rows).keys()]).toEqual(["a", "c"]);
  });

  it("counts a long run of tool calls as activity, not as a pause", () => {
    const rows = [
      { id: "a", atMs: t(9, 0) },
      { id: "tools", atMs: t(9, 1), endMs: t(9, 40) },
      { id: "b", atMs: t(9, 41) },
    ];
    expect([...chatTimeBreaks(rows).keys()]).toEqual(["a"]);
  });
});
