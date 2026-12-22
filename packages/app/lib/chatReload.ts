// 重载对话 (OFF-197): restart the agent on the same session so it loads its MCP
// servers again, without leaving the conversation or losing its history.

import { ApiError } from "./api";

/** The tracked-action key (`useOdkUiStore().runTrackedAction`) of a conversation's reload. */
export function chatReloadActionKey(threadId: string): string {
  return `chat-reload:${threadId}`;
}

export interface ChatReloadAvailability {
  /** Whether the menu shows 重载对话 at all. */
  shown: boolean;
  /** Why it can't run right now; null when it can. */
  disabledReason: string | null;
}

/**
 * Claude and Codex sessions can be resumed; others (Antigravity, a bare shell) get no
 * entry. While the agent is answering, the entry stays but is disabled.
 */
export function chatReloadAvailability(
  agent: string | null | undefined,
  busy: boolean,
  isZh: boolean,
): ChatReloadAvailability {
  if (agent !== "claude" && agent !== "codex") {
    return { shown: false, disabledReason: null };
  }
  if (busy) {
    return {
      shown: true,
      disabledReason: isZh ? "等这轮结束再重载" : "Wait for this turn to finish",
    };
  }
  return { shown: true, disabledReason: null };
}

/** What a failed reload says: the Hub's own words, or that the Hub is too old. */
export function chatReloadErrorText(err: unknown, isZh: boolean): string {
  if (err instanceof ApiError) {
    const body = err.message.replace(/^\d+:\s*/, "").trim();
    // A Hub without the route answers 404 with an empty body.
    if (err.status === 404 && !body) {
      return isZh
        ? "先更新 Hub 才能重载对话"
        : "Update the Hub to reload conversations";
    }
    try {
      const parsed = JSON.parse(body) as { error?: unknown };
      if (typeof parsed.error === "string" && parsed.error.trim()) {
        return parsed.error.trim();
      }
    } catch {
      // Not JSON: fall through to the raw text
    }
    if (body) return body;
  }
  if (err instanceof Error && err.message) return err.message;
  return isZh ? "重载失败，请稍后再试" : "Couldn't reload, try again";
}
