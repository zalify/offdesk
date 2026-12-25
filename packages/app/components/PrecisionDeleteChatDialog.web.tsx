import React from "react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { ConfirmDialog } from "@/components/odk-ui";
import { useI18n } from "@/lib/i18n";
import { cleanConversationTitle } from "./PrecisionAgentIcon.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

export interface DeleteChatTarget {
  thread: LocalAgentTaskRecord;
  /** The agent it is a conversation of: closing it leaves the agent as it is. */
  agent: PrecisionAgentMember | null;
}

/** What the action is called: a chat is deleted, one of an agent's conversations is closed. */
export function deleteChatLabel(ofAgent: boolean, isZh: boolean): string {
  if (ofAgent) return isZh ? "关闭此分身" : "Close clone session";
  return isZh ? "删除对话" : "Delete chat";
}

/** Asks once before a chat ends, from the list or from the chat itself. */
export function PrecisionDeleteChatDialog({
  target,
  onClose,
  onDelete,
}: {
  target: DeleteChatTarget | null;
  onClose: () => void;
  onDelete?: (thread: LocalAgentTaskRecord) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const title = target
    ? cleanConversationTitle(target.thread.title) || target.thread.ref || ""
    : "";
  const agent = target?.agent;
  return (
    <ConfirmDialog
      testId="delete-chat-confirm"
      open={target !== null}
      onClose={onClose}
      onConfirm={() => {
        if (target) onDelete?.(target.thread);
      }}
      title={
        agent
          ? isZh
            ? `关闭「${agent.name}」的这个分身？`
            : `Close this clone of “${agent.name}”?`
          : isZh
            ? `删除「${title}」？`
            : `Delete “${title}”?`
      }
      description={
        agent
          ? isZh
            ? "只结束这个对话。智能体的记忆、规则和外部嵌入都不受影响。"
            : "Only this chat ends. The agent's memory, rules and embeds stay as they are."
          : isZh
            ? "对话会结束并从列表里移除，无法恢复。"
            : "The chat ends and leaves the list. This can't be undone."
      }
      action={agent ? (isZh ? "关闭" : "Close") : isZh ? "删除" : "Delete"}
    />
  );
}
