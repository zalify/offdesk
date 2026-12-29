import type { ReactNode } from "react";
import {
  Bug,
  FileText,
  FolderTree,
  GitCommitHorizontal,
  ListChecks,
  MessageSquareText,
  SquareTerminal,
} from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { threadPlaceLine, threadProject } from "@/lib/imInboxModel";
import {
  Button,
  ChatStart,
  ChatStartChoice,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyState,
  EmptyTitle,
} from "@/components/odk-ui";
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

/**
 * A chat before its first message. The bar over it says the name; here is what this one does.
 * A terminal with no agent known in it is nobody to ask: what is sent there is typed into it, so it
 * gets no suggestions, only the way to what it shows.
 */
export function PrecisionChatStart({
  thread,
  agent,
  tool,
  onSend,
  onOpenTerminal,
  isZh,
}: {
  thread: LocalAgentTaskRecord | null;
  agent: AgentPortraitAgent | null;
  tool: ConversationAgentBrand;
  onSend: (text: string) => void;
  onOpenTerminal?: () => void;
  isZh: boolean;
}) {
  if (!agent && tool === "terminal") {
    return (
      <EmptyState data-testid="precision-chat-empty-terminal" className="gap-5 py-4 md:py-4">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <SquareTerminal aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle className="text-row">{isZh ? "还没有对话" : "No chat yet"}</EmptyTitle>
          <EmptyDescription className="text-sub">
            {isZh
              ? "终端里没有发现智能体，打开看看。"
              : "No agent was found in this terminal."}
          </EmptyDescription>
        </EmptyHeader>
        {onOpenTerminal ? (
          <EmptyContent>
            <Button
              variant="outline"
              data-testid="precision-chat-empty-open-terminal"
              onClick={onOpenTerminal}
            >
              {isZh ? "打开终端" : "Open terminal"}
            </Button>
          </EmptyContent>
        ) : null}
      </EmptyState>
    );
  }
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
