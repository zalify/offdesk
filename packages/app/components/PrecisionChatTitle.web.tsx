import React, { useEffect, useRef, useState } from "react";
import { ChevronDown, Sparkles } from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { isStructuredBot } from "@/lib/botRuntimeMode";
import type { ChatHeading } from "@/lib/chatHeading";
import { cn } from "@/lib/cn";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { threadProject } from "@/lib/imInboxModel";
import {
  Badge,
  Input,
  ListAvatar,
  MenuPopoverPopup,
  Popover,
  PopoverTrigger,
  UnstyledAction,
} from "@/components/odk-ui";
import { AgentPortrait } from "./AgentPortrait.web";
import { ConversationAgentLogo, resolveConversationAgent } from "./PrecisionAgentIcon.web";
import { ChatTitleMenu, type ChatOverview } from "./PrecisionChatSummary.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

export interface PrecisionChatTitleProps {
  thread: LocalAgentTaskRecord;
  agent: PrecisionAgentMember | null;
  heading: ChatHeading;
  /** What the menu lists; without it the title is plain text. */
  overview?: ChatOverview | null;
  onRename?: (nextTitle: string) => void;
  onShowSummary?: () => void;
  isZh: boolean;
}

const NO_DRAG = { WebkitAppRegion: "no-drag" } as React.CSSProperties;

/**
 * An open conversation's title, the same on phone, foldable and desktop: who it is with and
 * what they are doing. Tapped, it opens everything about the conversation that used to sit
 * in bars around the chat: the agent's other chats, related ones, the outputs and progress.
 */
export function PrecisionChatTitle({
  thread,
  agent,
  heading,
  overview,
  onRename,
  onShowSummary,
  isZh,
}: PrecisionChatTitleProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  /** From tapping 重命名 to leaving the field, which shows once the menu has closed. */
  const renamingRef = useRef(false);

  useEffect(() => {
    setOpen(false);
    setDraft(null);
    renamingRef.current = false;
  }, [thread.id]);

  const finish = (save: boolean) => {
    // Enter blurs the input too: only the first of the two counts
    if (!renamingRef.current) return;
    renamingRef.current = false;
    const next = draft?.trim();
    setDraft(null);
    if (save && next && next !== thread.title) onRename?.(next);
  };

  const logo = <ConversationAgentLogo agent={resolveConversationAgent(thread)} size={16} />;
  const project = threadProject(thread);
  const avatar = agent ? (
    <ListAvatar size="sm">
      <AgentPortrait agent={agent} />
    </ListAvatar>
  ) : project ? (
    <ListAvatar size="sm" text={project} mark={logo} />
  ) : (
    <ListAvatar size="sm" plain>
      {logo}
    </ListAvatar>
  );

  if (draft !== null) {
    return (
      <div className="flex min-w-0 flex-1 items-center gap-2.5" style={NO_DRAG}>
        {avatar}
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => finish(true)}
          onKeyDown={(e) => {
            if (isImeComposingEvent(e)) return;
            if (e.key === "Enter" || e.key === "Escape") {
              e.preventDefault();
              finish(e.key === "Enter");
            }
          }}
          onFocus={(e) => e.currentTarget.select()}
          autoFocus
          aria-label={isZh ? "对话名称" : "Chat name"}
          className="min-w-0 max-w-[360px] flex-1 font-semibold"
          data-testid="precision-header-rename-input"
        />
      </div>
    );
  }

  const showStructuredBadge = Boolean(
    agent &&
      isStructuredBot(agent) &&
      agent.structuredSessionId === thread.id,
  );
  // The button to the task says its number already
  const linked = overview?.tasks.length === 1 && overview.tasks[0].ref === heading.taskRef;
  const under = [linked ? null : heading.taskRef, heading.agentName, heading.place].filter(
    (part): part is string => Boolean(part),
  );
  const text = (
    <>
      {avatar}
      <span className="flex min-w-0 flex-col">
        <span className="flex min-w-0 items-center gap-1.5">
          <span
            data-testid="precision-header-thread-title"
            className="min-w-0 truncate text-[14.5px] font-semibold leading-5 text-foreground"
          >
            {heading.title}
          </span>
          {showStructuredBadge ? (
            <Badge
              variant="outline"
              size="sm"
              data-testid="precision-header-runtime-mode-badge"
              className="shrink-0 gap-1 px-1.5 text-[10.5px] font-normal text-foreground-secondary"
            >
              <Sparkles size={10} aria-hidden="true" />
              <span>{isZh ? "结构化" : "Structured"}</span>
            </Badge>
          ) : null}
          {overview ? (
            <ChevronDown
              size={14}
              strokeWidth={2}
              aria-hidden="true"
              className={cn(
                "shrink-0 text-foreground-muted transition-transform",
                open && "rotate-180",
              )}
            />
          ) : null}
        </span>
        {under.length > 0 ? (
          <span className="truncate text-xs leading-4 text-foreground-muted">
            {under.map((part, index) => (
              <React.Fragment key={part}>
                {index > 0 ? " · " : null}
                {part === heading.agentName ? (
                  <span data-testid="precision-header-agent-name">{part}</span>
                ) : (
                  part
                )}
              </React.Fragment>
            ))}
          </span>
        ) : null}
      </span>
    </>
  );

  if (!overview) return <div className="flex min-w-0 items-center gap-2.5">{text}</div>;

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={(next) => {
        if (!next && renamingRef.current) setDraft(thread.title);
      }}
    >
      <PopoverTrigger
        render={
          <UnstyledAction
            data-testid="precision-chat-title"
            title={heading.title}
            style={NO_DRAG}
            className="-ml-1.5 flex min-h-11 min-w-0 items-center gap-2.5 rounded-lg px-1.5 text-left hover:bg-accent active:bg-accent data-popup-open:bg-accent"
          />
        }
      >
        {text}
      </PopoverTrigger>
      <MenuPopoverPopup
        side="bottom"
        align="start"
        sideOffset={4}
        // The field takes the focus, so the closing menu mustn't hand it to something else
        finalFocus={() => !renamingRef.current}
        className="w-[300px] max-w-[calc(100vw-1rem)]"
      >
        <ChatTitleMenu
          overview={overview}
          isZh={isZh}
          onClose={() => setOpen(false)}
          onRename={
            // An agent's own chat has the agent's name, which is changed in its profile
            onRename && !heading.isPrimary
              ? () => {
                  renamingRef.current = true;
                }
              : undefined
          }
          onShowSummary={() => onShowSummary?.()}
        />
      </MenuPopoverPopup>
    </Popover>
  );
}
