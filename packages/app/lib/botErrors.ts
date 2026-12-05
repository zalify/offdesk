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

/** Known hub error strings (matched case-insensitively by substring). */
const KNOWN_MESSAGES: Array<{ match: RegExp; info: BotErrorInfo }> = [
  {
    match: /machine not found/i,
    info: { message: "找不到这台机器，它可能已被移除或尚未上线。", retryable: false },
  },
  {
    match: /space not found/i,
    info: { message: "找不到这个 Space，它可能已被删除。", retryable: false },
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
