import type { ReactNode } from "react";
import { Bot } from "lucide-react";
import { ChatLetter, type ChatLetterTone } from "@/components/odk-ui";
import { isFromPerson, resolveChatSender, useChatSenders } from "@/lib/chatSenders";
import type { OffdeskMailKind, OffdeskSystemNotice } from "@/lib/offdeskSystemMessages";
import { AgentPortrait } from "./AgentPortrait.web";
import { ConversationAgentLogo, resolveConversationAgent } from "./PrecisionAgentIcon.web";
import { ChatMessage } from "./PrecisionChatMessageParts.web";

export type OffdeskLetter =
  | Extract<OffdeskSystemNotice, { kind: "mail" | "question" | "handoff" | "reply" }>
  | (Extract<OffdeskSystemNotice, { kind: "notice" }> & { from: string });

/** Whether somebody wrote it: the rest of the notices are Offdesk's own. */
export function isLetter(notice: OffdeskSystemNotice): notice is OffdeskLetter {
  return (
    notice.kind === "mail" ||
    notice.kind === "question" ||
    notice.kind === "handoff" ||
    notice.kind === "reply" ||
    (notice.kind === "notice" && Boolean(notice.from))
  );
}

const PURPOSE: Record<OffdeskMailKind, { zh: string; en: string; tone: ChatLetterTone }> = {
  status: { zh: "进展", en: "Update", tone: "default" },
  question: { zh: "提问", en: "Question", tone: "info" },
  handoff: { zh: "移交", en: "Handoff", tone: "info" },
  reply: { zh: "回复", en: "Reply", tone: "default" },
  worker_done: { zh: "做完了", en: "Done", tone: "success" },
  escalation: { zh: "需要处理", en: "Needs attention", tone: "attention" },
};

/** A message in this chat from another Agent, or from the user by way of Offdesk. */
export function PrecisionChatLetter({
  letter,
  isZh,
  time,
  timeTitle,
  renderText,
}: {
  letter: OffdeskLetter;
  isZh: boolean;
  time?: string;
  timeTitle?: string;
  renderText: (text: string) => ReactNode;
}) {
  const senders = useChatSenders();
  const { from } = letter;
  const purpose =
    letter.kind === "notice"
      ? { label: letter.title, tone: "default" as const }
      : (({ zh, en, tone }) => ({ label: isZh ? zh : en, tone }))(
          PURPOSE[letter.kind === "mail" ? letter.mail : letter.kind],
        );
  const reference = letter.kind === "handoff" || letter.kind === "notice" ? letter.itemRef : undefined;
  const text =
    letter.kind === "handoff" ? [letter.title, letter.body].filter(Boolean).join("\n\n") : letter.body;
  const body = (
    <>
      {letter.kind === "handoff" ? (
        <div className="flex flex-col gap-1.5">
          <div className="font-medium">{letter.title}</div>
          {letter.body ? renderText(letter.body) : null}
          {letter.doneMeans ? (
            <div className="border-l-2 border-border-strong pl-2 text-[13px] text-foreground-muted">
              {isZh ? "验收标准：" : "Done means: "}
              {letter.doneMeans}
            </div>
          ) : null}
        </div>
      ) : (
        renderText(letter.body)
      )}
      {letter.kind === "mail" && letter.truncated ? (
        <div className="mt-1.5 text-xs text-foreground-muted">
          {isZh ? "内容较长，这里只有前面一部分" : "It was long: this is only the beginning"}
        </div>
      ) : null}
    </>
  );

  if (isFromPerson(from)) {
    return (
      <ChatMessage align="end" time={time} timeTitle={timeTitle}>
        <div
          data-testid="precision-chat-letter-own"
          className="flex max-w-[min(82%,600px)] flex-col items-end gap-1"
        >
          {letter.kind === "mail" || letter.kind === "reply" ? null : (
            <span className="px-1 text-xs text-foreground-muted">
              {[purpose.label, reference].filter(Boolean).join(" · ")}
            </span>
          )}
          <div className="max-w-full rounded-[16px_16px_5px_16px] bg-surface-hover px-3.5 py-2.5 text-sm leading-[1.55] text-foreground">
            {body}
          </div>
        </div>
      </ChatMessage>
    );
  }

  const sender = resolveChatSender(from, senders, isZh);
  const thread = sender.thread;
  return (
    <ChatMessage align="start" time={time} timeTitle={timeTitle}>
      <ChatLetter
        data-testid="precision-chat-letter"
        picture={
          sender.agent ? (
            <AgentPortrait agent={sender.agent} mood="static" />
          ) : thread ? (
            <ConversationAgentLogo
              agent={resolveConversationAgent({ agentKind: thread.agentKind, title: thread.title })}
              size={12}
            />
          ) : (
            <Bot size={13} strokeWidth={1.8} className="text-foreground-secondary" />
          )
        }
        name={sender.name}
        onOpenSender={thread && senders ? () => senders.onOpen(thread.id) : undefined}
        openLabel={isZh ? `打开「${sender.name}」` : `Open “${sender.name}”`}
        purpose={purpose.label}
        tone={purpose.tone}
        reference={reference}
        length={text.length}
        isZh={isZh}
      >
        {body}
      </ChatLetter>
    </ChatMessage>
  );
}
