import { describe, expect, it } from "vitest";
import { MCP_CARD_DISMISSED_SETTING_PREFIX, parseMcpCardDismissals } from "./mcpCardDismissals";

describe("parseMcpCardDismissals", () => {
  it("reads each conversation's dismissed card from the Hub settings", () => {
    expect(
      parseMcpCardDismissals({
        [`${MCP_CARD_DISMISSED_SETTING_PREFIX}t1`]: "msg:a1",
        [`${MCP_CARD_DISMISSED_SETTING_PREFIX}t2`]: "",
        [MCP_CARD_DISMISSED_SETTING_PREFIX]: "msg:x",
        "computer.section.m1": "mcp",
      }),
    ).toEqual({ t1: "msg:a1" });
    expect(parseMcpCardDismissals(null)).toEqual({});
  });
});
