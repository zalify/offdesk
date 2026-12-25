import { describe, expect, test } from "vitest";

import { ApiError } from "./api";
import {
  describeBotError,
  extractBotErrorDetail,
  isRuntimeSwitchForceableError,
  parseBotArchiveEmbedConflict,
} from "./botErrors";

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

  test("maps runtime switch preflight & busy errors to clear Chinese", () => {
    expect(
      describeBotError(new ApiError(409, '{"error":"active_viewer"}'), "切换引擎失败").message,
    ).toContain("强制立即切换");
    expect(
      describeBotError(new ApiError(409, '{"error":"recent_human_input"}'), "切换引擎失败").message,
    ).toContain("强制立即切换");
    expect(
      describeBotError(
        new ApiError(409, '{"error":"Bot is currently busy; wait until idle or pass force: true"}'),
        "切换引擎失败",
      ).message,
    ).toContain("正在执行任务");
    expect(
      describeBotError(
        new ApiError(400, '{"error":"Agent claude is not installed on machine"}'),
        "切换引擎失败",
      ).message,
    ).toContain("未安装");
    expect(
      describeBotError(
        new ApiError(
          409,
          '{"error":"that Space already has a manager; make this Bot a regular Bot or change the manager first"}',
        ),
        "保存失败",
      ).message,
    ).toContain("目标空间已有 Manager");
  });

  test("extractBotErrorDetail and isRuntimeSwitchForceableError", () => {
    const activeViewer = new ApiError(409, '{"error":"active_viewer"}');
    expect(extractBotErrorDetail(activeViewer)).toBe("active_viewer");
    expect(isRuntimeSwitchForceableError(activeViewer)).toBe(true);

    const uninstalled = new ApiError(400, '{"error":"Agent claude is not installed on machine"}');
    expect(extractBotErrorDetail(uninstalled)).toBe("Agent claude is not installed on machine");
    expect(isRuntimeSwitchForceableError(uninstalled)).toBe(false);
  });

  test("parseBotArchiveEmbedConflict parses 409 bot_has_embed_bindings payloads", () => {
    const conflict = new ApiError(
      409,
      JSON.stringify({
        error: "Bot has active external embed bindings",
        code: "bot_has_embed_bindings",
        embed_session_count: 3,
        active_routine_count: 2,
      }),
    );
    expect(parseBotArchiveEmbedConflict(conflict)).toEqual({
      error: "Bot has active external embed bindings",
      code: "bot_has_embed_bindings",
      embed_session_count: 3,
      active_routine_count: 2,
    });
    expect(
      parseBotArchiveEmbedConflict(new ApiError(409, '{"error":"other"}')),
    ).toBeNull();
    expect(
      parseBotArchiveEmbedConflict(new ApiError(500, '{"code":"bot_has_embed_bindings"}')),
    ).toBeNull();
  });
});
