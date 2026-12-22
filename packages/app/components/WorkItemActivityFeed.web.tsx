import { AgentPortrait } from "./AgentPortrait.web";
import React from "react";
import { GitPullRequest } from "lucide-react";
import type { BotAskInfo } from "@/lib/botAsksApi";
import { botAvatarColor, botInitial } from "@/lib/botsModel";
import { cn } from "@/lib/cn";
import { openExternalUrl } from "@/lib/openExternalUrl";
import type { WorkItemEvent } from "@/lib/terminalBotsApi";
import {
  prLinkLabel,
  workItemEventView,
  type WorkItemActorView,
  type WorkItemEventView,
} from "@/lib/workItemEvents";
import {
  ActionChip,
  Avatar,
  AvatarFallback,
  AvatarImage,
  Badge,
} from "@/components/odk-ui";
import { BotAskCard } from "./BotAskCard.web";

export interface WorkItemActivityFeedProps {
  events: readonly WorkItemEvent[];
  isZh: boolean;
  /** The ask whose answer is in flight. */
  answeringAskId?: string | null;
  askError?: string | null;
  onAnswerAsk?: (ask: BotAskInfo, payload: { option_id?: string; text?: string }) => void;
  onSkipAsk?: (ask: BotAskInfo) => void;
}

function formatEventTime(ms: number): string {
  if (!ms) return "";
  return new Date(ms).toLocaleString([], {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function ActorAvatar({ actor }: { actor: WorkItemActorView }) {
  if (actor.kind === "bot") {
    return (
      <span
        className="inline-flex size-5 shrink-0 overflow-hidden rounded-full"
        data-testid="work-item-event-avatar"
      >
        <AgentPortrait agent={{ name: actor.name }} />
      </span>
    );
  }
  const background =
    actor.kind === "owner" ? botAvatarColor(actor.avatarSeed) : undefined;
  return (
    <Avatar className="size-5 shrink-0" data-testid="work-item-event-avatar">
      {actor.avatarUrl ? <AvatarImage src={actor.avatarUrl} alt={actor.name} /> : null}
      <AvatarFallback
        className={cn("text-[10px] font-semibold", background ? "text-white" : "")}
        style={background ? { background } : undefined}
      >
        {actor.kind === "unknown" ? "?" : botInitial(actor.name)}
      </AvatarFallback>
    </Avatar>
  );
}

function PrLinks({ links }: { links: string[] }) {
  if (links.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5 pt-0.5">
      {links.map((url) => (
        <ActionChip
          key={url}
          tone="brand"
          title={url}
          data-testid="work-item-event-pr"
          onClick={() => openExternalUrl(url)}
        >
          <GitPullRequest size={11} strokeWidth={2} />
          <span className="font-mono">{prLinkLabel(url)}</span>
        </ActionChip>
      ))}
    </div>
  );
}

function EventRow({
  view,
  isZh,
  answering,
  askError,
  onAnswerAsk,
  onSkipAsk,
}: {
  view: WorkItemEventView;
  isZh: boolean;
  answering: boolean;
  askError: string | null;
  onAnswerAsk?: WorkItemActivityFeedProps["onAnswerAsk"];
  onSkipAsk?: WorkItemActivityFeedProps["onSkipAsk"];
}) {
  return (
    <div
      data-testid={`work-item-event-${view.kind}`}
      className={cn(
        "flex flex-col gap-1 rounded-lg bg-background px-3 py-2 text-[12.5px]",
        view.kind === "progress" && "border-l-2 border-brand/50",
      )}
    >
      <div className="flex items-center justify-between gap-2 text-[11px] text-foreground-muted">
        <span className="flex min-w-0 items-center gap-1.5">
          <ActorAvatar actor={view.actor} />
          <span className="truncate font-medium text-foreground-secondary" data-testid="work-item-event-actor">
            {view.actor.name}
          </span>
          <span className="shrink-0">{view.label}</span>
        </span>
        <span className="shrink-0 font-mono">{formatEventTime(view.at)}</span>
      </div>

      {view.headline ? (
        <div className="break-words font-medium leading-snug text-foreground">{view.headline}</div>
      ) : null}
      {view.text ? (
        <div className="whitespace-pre-wrap break-words leading-relaxed text-foreground">{view.text}</div>
      ) : null}

      {view.openAsk ? (
        <div className="pt-1">
          <BotAskCard
            ask={view.openAsk}
            isZh={isZh}
            busy={answering}
            error={answering ? null : askError}
            testId={`work-item-ask-${view.openAsk.id}`}
            onAnswer={onAnswerAsk}
            onSkip={onSkipAsk}
          />
        </div>
      ) : view.options.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 pt-0.5" data-testid="work-item-event-options">
          {view.options.map((opt) => (
            <Badge key={opt.label} variant={opt.recommended ? "info" : "outline"} size="sm">
              {opt.label}
            </Badge>
          ))}
        </div>
      ) : null}

      {view.answer ? (
        <div className="text-foreground-secondary" data-testid="work-item-event-answer">
          {isZh ? "答复：" : "Answer: "}
          <span className="text-foreground">{view.answer}</span>
        </div>
      ) : null}

      <PrLinks links={view.prLinks} />
    </div>
  );
}

/**
 * A Bot work item's 「动态与评论」: each event with its author (name + avatar), what it
 * says (the item made, a question with its options, the progress the agent reported),
 * PR links as chips, and an open question answerable in place.
 */
export function WorkItemActivityFeed({
  events,
  isZh,
  answeringAskId = null,
  askError = null,
  onAnswerAsk,
  onSkipAsk,
}: WorkItemActivityFeedProps) {
  return (
    <div className="flex flex-col gap-1.5" data-testid="work-item-activity">
      {events.map((ev) => {
        const view = workItemEventView(ev, isZh);
        return (
          <EventRow
            key={ev.id}
            view={view}
            isZh={isZh}
            answering={Boolean(view.openAsk && answeringAskId === view.openAsk.id)}
            askError={askError}
            onAnswerAsk={onAnswerAsk}
            onSkipAsk={onSkipAsk}
          />
        );
      })}
    </div>
  );
}

export default WorkItemActivityFeed;
