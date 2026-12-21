import { describe, expect, it } from "vitest";
import { matchesPaletteQuery, normalizeRef, refFromQuery } from "./paletteSearch";

describe("palette search", () => {
  it("reads a ref however it is typed", () => {
    expect(refFromQuery("ZAL-384")).toBe("ZAL-384");
    expect(refFromQuery("zal 384")).toBe("ZAL-384");
    expect(refFromQuery("zal384")).toBe("ZAL-384");
    expect(refFromQuery("zal")).toBeNull();
    expect(refFromQuery("登录问题")).toBeNull();
    expect(normalizeRef("off-0195")).toBe("OFF-195");
  });

  it("matches every word, case aside", () => {
    expect(matchesPaletteQuery("Zalify后台用户登录问题", "登录")).toBe(true);
    expect(matchesPaletteQuery("Reload chat MCP", "mcp reload")).toBe(true);
    expect(matchesPaletteQuery("Reload chat MCP", "mcp sync")).toBe(false);
  });

  it("finds a ref written without its dash, but not a longer number", () => {
    expect(matchesPaletteQuery("ZAL-384 用户登录", "zal384")).toBe(true);
    expect(matchesPaletteQuery("ZAL-3841 用户登录", "zal 384")).toBe(false);
    expect(matchesPaletteQuery("Hub v2026.1221.2", "v2")).toBe(true);
  });
});
