import { ApiError } from "./api";

export interface BotErrorInfo {
  /** Short, human-readable Chinese message. */
  message: string;
  /** Whether trying the same action again can reasonably succeed. */
  retryable: boolean;
}

/** Pull the `{"error": "..."}` text out of a raw API body, if present. */
function extractApiMessage(raw: string): string {
  const text = raw.trim();
  if (!text) return "";
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === "object") {
      const rec = parsed as Record<string, unknown>;
      if (typeof rec.error === "string") return rec.error;
      if (typeof rec.message === "string") return rec.message;
    }
  } catch {
    // Not JSON — fall through to the raw text.
  }
  return text;
}

/** Extract a clean error detail string from ApiError or Error without raw JSON/status prefixes. */
export function extractBotErrorDetail(err: unknown): string {
  if (err instanceof ApiError) {
    return extractApiMessage(err.message.replace(/^\d{3}:\s*/, ""));
  }
  if (err instanceof Error) {
    return extractApiMessage(err.message.replace(/^\d{3}:\s*/, ""));
  }
  return "";
}

export interface BotArchiveEmbedConflict {
  error: string;
  code: "bot_has_embed_bindings";
  embed_session_count: number;
  active_routine_count: number;
}

/**
 * Parse a 409 Conflict payload returned by `DELETE /api/terminal-bots/{id}` when
 * the Bot still has active external embed assistant bindings and `force=true` was not passed.
 */
export function parseBotArchiveEmbedConflict(
  err: unknown,
): BotArchiveEmbedConflict | null {
  if (!(err instanceof ApiError) || err.status !== 409) return null;
  const raw = err.message.replace(/^\d{3}:\s*/, "").trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (
      parsed &&
      typeof parsed === "object" &&
      (parsed as Record<string, unknown>).code === "bot_has_embed_bindings"
    ) {
      const rec = parsed as Record<string, unknown>;
      return {
        error:
          typeof rec.error === "string"
            ? rec.error
            : "Bot has active external embed bindings",
        code: "bot_has_embed_bindings",
        embed_session_count:
          typeof rec.embed_session_count === "number"
            ? rec.embed_session_count
            : 0,
        active_routine_count:
          typeof rec.active_routine_count === "number"
            ? rec.active_routine_count
            : 0,
      };
    }
  } catch {
    // Not JSON
  }
  return null;
}

/** Whether a runtime-switch failure can be resolved by retrying with `force: true`. */
export function isRuntimeSwitchForceableError(err: unknown): boolean {
  const detail = extractBotErrorDetail(err);
  if (
    /active_viewer|recent_human_input|recent_pty_output|recent_transcript_activity|no_session_id|currently busy/i.test(
      detail,
    )
  ) {
    return true;
  }
  return err instanceof ApiError && err.status === 409;
}

/** Known hub error strings (matched case-insensitively by substring). */
const KNOWN_MESSAGES: Array<{ match: RegExp; info: BotErrorInfo }> = [
  {
    match: /active_viewer/i,
    info: {
      message: "当前有终端窗口正在查看该智能体，请点击「强制立即切换」。",
      retryable: true,
    },
  },
  {
    match: /recent_human_input|recent_pty_output|recent_transcript_activity/i,
    info: {
      message: "该智能体刚刚有活动，请稍候或点击「强制立即切换」。",
      retryable: true,
    },
  },
  {
    match: /no_session_id/i,
    info: {
      message: "当前会话暂不支持无损休眠，请点击「强制立即切换」。",
      retryable: true,
    },
  },
  {
    match: /currently busy/i,
    info: {
      message: "该智能体正在执行任务，请等待空闲或点击「强制立即切换」。",
      retryable: true,
    },
  },
  {
    match: /currently hibernating/i,
    info: { message: "该智能体正在休眠中，请稍后重试。", retryable: true },
  },
  {
    match: /currently waking/i,
    info: { message: "该智能体正在唤醒中，请稍后重试。", retryable: true },
  },
  {
    match: /terminal is not reachable/i,
    info: {
      message: "该智能体所在终端暂不可达，请确认机器在线后重试。",
      retryable: true,
    },
  },
  {
    match: /not installed on machine/i,
    info: {
      message: "目标引擎 CLI 未安装在该机器上，请先到设置中检查 CLI 安装状态。",
      retryable: false,
    },
  },
  {
    match: /terminal_hibernate|does not support/i,
    info: {
      message: "该机器端 Offdesk 版本过旧，请升级机器端后再试。",
      retryable: false,
    },
  },
  {
    match: /machine not found/i,
    info: { message: "找不到这台机器，它可能已被移除或尚未上线。", retryable: false },
  },
  {
    match: /space not found/i,
    info: { message: "找不到这个 Space，它可能已被删除。", retryable: false },
  },
  {
    match: /already has a manager/i,
    info: {
      message: "目标空间已有 Manager，请先取消当前智能体的 Manager 身份后再移动空间。",
      retryable: false,
    },
  },
  {
    match: /bot session not found|session not found/i,
    info: { message: "这个 Bot 已不存在，请刷新后重新选择。", retryable: false },
  },
  {
    match: /control required/i,
    info: {
      message: "这台机器正由另一台设备控制。请先在该设备上交还控制权，再重试。",
      retryable: true,
    },
  },
  {
    match: /cwd is required|default_cwd/i,
    info: { message: "这个 Space 还没有默认目录，请先选择一个工作目录。", retryable: false },
  },
  {
    match: /not running|machine.*(offline|not connected)|offline/i,
    info: { message: "这台机器当前不在线，请确认它已开机并联网后重试。", retryable: true },
  },
  {
    match: /no online machine|没有在线的机器/i,
    info: { message: "没有在线的机器可用，请先让一台机器上线。", retryable: true },
  },
];

/**
 * Map any thrown value from the Bots workspace to a short Chinese message.
 * Never returns raw `404: {"error":...}` text.
 */
export function describeBotError(err: unknown, fallback: string): BotErrorInfo {
  if (err instanceof ApiError) {
    const detail = extractApiMessage(err.message.replace(/^\d{3}:\s*/, ""));
    for (const known of KNOWN_MESSAGES) {
      if (known.match.test(detail)) return known.info;
    }
    if (err.status === 401) {
      return { message: "登录已过期，请重新登录后再试。", retryable: false };
    }
    if (err.status === 403) {
      return { message: "没有权限执行这个操作。", retryable: false };
    }
    if (err.status === 404) {
      return { message: `${fallback}：找不到对应的资源，请刷新后重试。`, retryable: true };
    }
    if (err.status === 409) {
      return { message: `${fallback}：当前状态不允许这个操作，请稍后重试。`, retryable: true };
    }
    if (err.status === 408 || err.status === 429 || err.status >= 500) {
      return { message: `${fallback}：服务暂时不可用，请稍后重试。`, retryable: true };
    }
    return { message: `${fallback}，请检查输入后重试。`, retryable: true };
  }
  if (err instanceof Error) {
    for (const known of KNOWN_MESSAGES) {
      if (known.match.test(err.message)) return known.info;
    }
    if (/failed to fetch|networkerror|load failed|network request failed/i.test(err.message)) {
      return { message: "网络连接失败，请检查网络后重试。", retryable: true };
    }
    // Only pass through messages that are already Chinese; hide raw English.
    if (/[一-鿿]/.test(err.message)) {
      return { message: err.message, retryable: true };
    }
  }
  return { message: `${fallback}，请稍后重试。`, retryable: true };
}
