import { describe, expect, it } from "vitest";
import {
  moveBotGroupInOrder,
  parseBotGroupOrderMap,
} from "./botSidebarGrouping";


describe("botSidebarGrouping", () => {

  it("reorders named groups up and down safely", () => {
    const order = ["核心中台", "已上线运营", "调研 / 问卷中"];
    expect(moveBotGroupInOrder(order, "已上线运营", "up")).toEqual([
      "已上线运营",
      "核心中台",
      "调研 / 问卷中",
    ]);
    expect(moveBotGroupInOrder(order, "已上线运营", "down")).toEqual([
      "核心中台",
      "调研 / 问卷中",
      "已上线运营",
    ]);
    // Boundary no-op
    expect(moveBotGroupInOrder(order, "核心中台", "up")).toEqual(order);
    expect(moveBotGroupInOrder(order, "调研 / 问卷中", "down")).toEqual(order);
  });

  it("reads each space's group order once per name", () => {
    const raw = JSON.stringify({
      "sp-ops": [
      "核心中台",
      "已上线运营",
      "核心中台",
      ],
    });
    expect(parseBotGroupOrderMap(raw)).toEqual({
      "sp-ops": ["核心中台", "已上线运营"],
    });
  });
});
