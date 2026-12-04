import { describe, expect, test } from "vitest";

import { ApiError } from "./api";
import { describeBotError } from "./botErrors";

describe("describeBotError", () => {
  test("maps the raw 404 machine error to Chinese without leaking JSON", () => {
    const info = describeBotError(
      new ApiError(404, '{"error":"Machine not found"}'),
      "启用经理失败",
    );
    expect(info.message).toContain("找不到这台机器");
    expect(info.message).not.toContain("{");
    expect(info.message).not.toContain("404");
  });

  test("control conflicts are retryable", () => {
    const info = describeBotError(new ApiError(403, '{"error":"Control required"}'), "发送失败");
    expect(info.message).toContain("控制");
    expect(info.retryable).toBe(true);
  });

  test("unknown server errors use the fallback label", () => {
    const info = describeBotError(new ApiError(500, "DB error: disk I/O"), "发送失败");
    expect(info.message).toBe("发送失败：服务暂时不可用，请稍后重试。");
    expect(info.retryable).toBe(true);
  });

  test("network failures are retryable", () => {
    expect(describeBotError(new TypeError("Failed to fetch"), "x").message).toContain("网络");
  });

  test("raw English errors are hidden behind the fallback", () => {
    const info = describeBotError(new Error("something odd happened"), "发送失败");
    expect(info.message).toBe("发送失败，请稍后重试。");
  });
});
