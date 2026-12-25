import React, { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronLeft } from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { ChatHeading } from "@/lib/chatHeading";
import { cn } from "@/lib/cn";
import { isImeComposingEvent } from "@/lib/imeGuard";
import {
  Input,
  MenuPopoverPopup,
  Popover,
  PopoverTrigger,
  UnstyledAction,
} from "@/components/odk-ui";
import { AgentAvatarBadge } from "./PrecisionAgentDialogs.web";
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

  const avatar = agent ? (
    <AgentAvatarBadge agent={agent} size="sm" className="size-8" />
  ) : (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
      <ConversationAgentLogo agent={resolveConversationAgent(thread)} size={16} />
    </span>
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

  const text = (
    <>
      {avatar}
      <span className="flex min-w-0 flex-col">
        <span className="flex min-w-0 items-center gap-1">
          <span
            data-testid="precision-header-thread-title"
            className="min-w-0 truncate text-[14.5px] font-semibold leading-5 text-foreground"
          >
            {heading.title}
          </span>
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
        {heading.agentName || heading.detail ? (
          <span className="truncate text-xs leading-4 text-foreground-muted">
            {heading.agentName ? (
              <span data-testid="precision-header-agent-name">{heading.agentName}</span>
            ) : null}
            {heading.agentName && heading.detail ? " · " : null}
            {heading.detail}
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
            onRename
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

/** Back from an open conversation on a phone, with how many others wait for you. */
export function PhoneChatBack({
  count,
  label,
  isZh,
  onClick,
  "data-testid": testId,
}: {
  count: number;
  label: string;
  isZh: boolean;
  onClick: () => void;
  "data-testid": string;
}) {
  return (
    <UnstyledAction
      data-testid={testId}
      onClick={onClick}
      aria-label={
        count > 0 ? (isZh ? `${label}，${count} 个对话等你看` : `${label}, ${count} need you`) : label
      }
      className="flex h-11 min-w-9 shrink-0 items-center justify-center rounded-lg text-foreground active:opacity-60"
    >
      <ChevronLeft size={24} strokeWidth={2} />
      {count > 0 ? (
        <span className="-ml-0.5 mr-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-muted px-1.5 text-xs font-medium tabular-nums text-foreground">
          {count > 99 ? "99+" : count}
        </span>
      ) : null}
    </UnstyledAction>
  );
}
