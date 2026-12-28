import React from "react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { ConfirmDialog } from "@/components/odk-ui";
import { useI18n } from "@/lib/i18n";
import { summarizeBatchDeleteTargets } from "@/lib/inboxMultiSelect";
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

/** Asks once before ending multiple selected chats/clone sessions from the message list. */
export function PrecisionBatchDeleteChatsDialog({
  targets,
  open,
  onClose,
  onConfirm,
}: {
  targets: readonly DeleteChatTarget[];
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const summary = summarizeBatchDeleteTargets(
    targets.map((t) => ({
      title:
        cleanConversationTitle(t.thread.title) ||
        t.thread.ref ||
        t.agent?.name ||
        "",
      hasAgent: t.agent !== null,
    })),
  );

  const onlyAgents =
    summary.total > 0 && summary.agentSessionCount === summary.total;
  const mixed = summary.agentSessionCount > 0 && summary.plainChatCount > 0;

  const previewSuffix =
    summary.previewTitles.length > 0
      ? isZh
        ? `包括「${summary.previewTitles.join("」、「")}」${summary.total > summary.previewTitles.length ? `等 ${summary.total} 项` : ""}。`
        : `Includes “${summary.previewTitles.join("”, “")}”${summary.total > summary.previewTitles.length ? ` and ${summary.total - summary.previewTitles.length} more` : ""}. `
      : "";

  const detail = onlyAgents
    ? isZh
      ? `${previewSuffix}只结束这些对话，相关智能体的记忆、规则和外部嵌入都不受影响。`
      : `${previewSuffix}Only these chats end. The agents' memory, rules and embeds stay as they are.`
    : mixed
      ? isZh
        ? `${previewSuffix}其中 ${summary.plainChatCount} 个普通对话会彻底移除（无法恢复），${summary.agentSessionCount} 个智能体分身仅关闭对话、不影响记忆与规则。`
        : `${previewSuffix}${summary.plainChatCount} plain chats will be permanently removed, and ${summary.agentSessionCount} agent sessions will be closed without affecting memory or rules.`
      : isZh
        ? `${previewSuffix}这些对话会结束并从列表里移除，无法恢复。`
        : `${previewSuffix}These chats will end and leave the list. This can't be undone.`;

  return (
    <ConfirmDialog
      testId="batch-delete-chats-confirm"
      open={open && summary.total > 0}
      onClose={onClose}
      onConfirm={onConfirm}
      title={
        onlyAgents
          ? isZh
            ? `关闭已选的 ${summary.total} 个分身会话？`
            : `Close ${summary.total} selected clone sessions?`
          : isZh
            ? `删除已选的 ${summary.total} 个对话？`
            : `Delete ${summary.total} selected chats?`
      }
      description={detail}
      action={
        onlyAgents
          ? isZh
            ? `关闭 (${summary.total})`
            : `Close (${summary.total})`
          : isZh
            ? `删除 (${summary.total})`
            : `Delete (${summary.total})`
      }
    />
  );
}
