import type { ReactNode } from "react";
import { Bug, FileText, FolderTree, GitCommitHorizontal, ListChecks, MessageSquareText } from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { threadPlaceLine, threadProject } from "@/lib/imInboxModel";
import { ChatStart, ChatStartChoice } from "@/components/odk-ui";
import { AgentFigure } from "./AgentFigure.web";
import type { AgentPortraitAgent } from "./AgentPortrait.web";
import type { ConversationAgentBrand } from "./PrecisionAgentIcon.web";

type Suggestion = [icon: ReactNode, zh: string, en: string];

const TO_AGENT: readonly Suggestion[] = [
  [<MessageSquareText key="i" />, "汇报一下当前进展", "Give me a status update"],
  [<ListChecks key="i" />, "梳理接下来的待办", "Review open tasks"],
  [<FileText key="i" />, "帮我起草一份方案", "Draft a plan"],
];

const TO_TOOL: readonly Suggestion[] = [
  [<FolderTree key="i" />, "概览当前目录结构", "Explore this workspace"],
  [<GitCommitHorizontal key="i" />, "查看最近代码改动", "Review recent git changes"],
  [<Bug key="i" />, "帮我排查一个问题", "Help me debug an issue"],
];

/** A chat before its first message. The bar over it says the name; here is what this one does. */
export function PrecisionChatStart({
  thread,
  agent,
  tool,
  onSend,
  isZh,
}: {
  thread: LocalAgentTaskRecord | null;
  agent: AgentPortraitAgent | null;
  tool: ConversationAgentBrand;
  onSend: (text: string) => void;
  isZh: boolean;
}) {
  const folder = thread ? threadProject(thread) : null;
  const role = agent?.role?.trim();
  const about = agent
    ? [role && role !== agent.name ? role : null, folder].filter(Boolean).join(" · ")
    : thread
      ? threadPlaceLine(thread, isZh)
      : "";
  return (
    <ChatStart
      data-testid="precision-chat-empty-state"
      title={isZh ? "今天要做什么？" : "What should we work on?"}
      about={about || undefined}
      hint={thread?.cwd || undefined}
      figure={
        <AgentFigure agent={agent} tool={tool} className="rounded-t-2xl rounded-b-none" />
      }
    >
      {(agent ? TO_AGENT : TO_TOOL).map(([icon, zh, en]) => {
        const text = isZh ? zh : en;
        return (
          <ChatStartChoice key={en} icon={icon} onChoose={() => onSend(text)}>
            {text}
          </ChatStartChoice>
        );
      })}
    </ChatStart>
  );
}
